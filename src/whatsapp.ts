import { EventEmitter } from 'node:events'
import { Contacts } from './contacts.ts'
import { rmSync } from 'node:fs'
import {
  DisconnectReason, jidNormalizedUser, makeWASocket, useSqliteAuthState,
  type Contact, type GroupMetadata, type ReconnectPolicy, type WASocket
} from '@whiskeysockets/baileys'
import { pino } from 'pino'
import QRCode from 'qrcode'
import { settings } from './config.ts'
import { ApiError, bounded } from './resilience.ts'
export { ApiError }

function statusCode(error: unknown) {
  return (error as { output?: { statusCode?: number } })?.output?.statusCode
}

function retryDelay(statusCode: number | undefined, attempt: number) {
  switch (statusCode) {
    case DisconnectReason.loggedOut:
    case DisconnectReason.connectionReplaced:
    case DisconnectReason.forbidden:
    case DisconnectReason.badSession:
    case DisconnectReason.multideviceMismatch:
      return false
    case DisconnectReason.restartRequired:
      return 0
    default:
      return Math.min(1000 * 2 ** (attempt - 1), 30000)
  }
}

const reconnect: ReconnectPolicy = ({ statusCode, attempt }) => retryDelay(statusCode, attempt)

function identities(contact: Contact) {
  return [contact.id, contact.lid, contact.phoneNumber]
    .filter((id): id is string => !!id).map(jidNormalizedUser).filter(Boolean)
}

function canSend(group: GroupMetadata, user?: Contact) {
  if (!user || group.suspended || group.isCommunity) return false
  const ids = identities(user)
  const member = group.participants.find(p => identities(p).some(id => ids.includes(id)))
  if (!member) return false
  return !group.announce || member.admin === 'admin' || member.admin === 'superadmin'
    || !!member.isAdmin || !!member.isSuperAdmin
}

type Status = 'connecting' | 'disconnected' | 'connected' | 'reconnecting'
type Store = Awaited<ReturnType<typeof useSqliteAuthState>>

export class WhatsApp {
  readonly session = new EventEmitter()
  private timeout = settings().timeout
  private connection = new AbortController()

  private identity?: { owner: string, sessionId: string }
  private renewSession = false
  storageFailures = 0

  account() {
    const id = this.connected().user?.id
    if (!id) throw new ApiError(503, 'Conta indisponível.')
    const owner = jidNormalizedUser(id)
    if (this.identity?.owner !== owner) {
      if (this.identity) this.invalidate(true)
      const sessionId = this.people!.sessionId(owner, this.renewSession)
      this.identity = { owner, sessionId }
      this.renewSession = false
    }
    return { ...this.identity, signal: this.connection.signal }
  }

  private invalidate(reset = false) {
    if (reset) {
      this.identity = undefined
      this.renewSession = true
      try {
        this.people?.forgetSession()
      } catch {
        this.storageFailures++
        console.error('Não foi possível invalidar a associação guardada.')
      }
    }
    this.connection.abort()
    this.connection = new AbortController()
    this.session.emit(reset ? 'reset' : 'offline')
  }

  private people?: Contacts
  private socket?: WASocket
  private store?: Store
  private status: Status = 'connecting'
  private qr?: string
  private image?: Promise<string>
  private resetting?: Promise<boolean>
  private retiring?: Promise<void>

  constructor(private dbPath: string, private makeSocket = makeWASocket) {}

  async start() {
    try {
      await this.retiring
      await this.openSession()
    } catch (error) {
      this.status = 'disconnected'
      await this.release()
      throw error
    }
  }

  private async openSession() {
    const store = await useSqliteAuthState({ dbPath: this.dbPath, driver: 'node:sqlite' })
    this.store = store
    const socket = this.makeSocket({
      auth: store.state,
      autoConnect: false,
      reconnect,
      logger: pino({ level: 'silent' }),
      markOnlineOnConnect: false,
      syncFullHistory: false,
      shouldSyncHistoryMessage: () => false,
      defaultQueryTimeoutMs: this.timeout,
      connectTimeoutMs: this.timeout
    })
    this.socket = socket
    const people = this.people = new Contacts(this.dbPath)
    const owner = () => this.socket === socket && socket.user?.id && jidNormalizedUser(socket.user.id)
    const update = (changes: Partial<Contact>[], partial: boolean) => {
      const account = owner()
      if (!account) return
      try {
        people.update(account, changes, partial)
      } catch {
        this.storageFailures++
        console.error('Não foi possível guardar os contactos.')
      }
    }
    socket.ev.on('contacts.upsert', contacts => update(contacts, false))
    socket.ev.on('contacts.update', contacts => update(contacts, true))
    socket.ev.on('lid-mapping.update', mapping => {
      const account = owner()
      if (!account) return
      try {
        people.map(account, mapping)
      } catch {
        this.storageFailures++
        console.error('Não foi possível guardar o número do contacto.')
      }
    })
    const syncContacts = () => {
      if (this.status === 'connected' && store.state.creds.myAppStateKeyId) {
        void socket.resyncAppState(['critical_unblock_low'], true)
          .catch(() => console.error('Não foi possível sincronizar os contactos.'))
      }
    }
    this.status = 'connecting'
    socket.ev.on('creds.update', changes => {
      if (this.socket !== socket) return
      if (changes.myAppStateKeyId) syncContacts()
      void store.saveCreds().catch(() => {
        if (this.socket !== socket) return
        this.sessionFailure()
      })
    })
    socket.ev.on('connection.update', update => {
      if (this.socket !== socket) return
      if ('qr' in update || update.connection === 'open' || update.connection === 'close') {
        this.qr = update.qr
        this.image = undefined
      }
      if (update.qr) {
        this.status = 'disconnected'
        this.invalidate(true)
      }
      if (update.connection === 'open') {
        this.status = 'connected'
        try {
          this.account()
        } catch {
          this.sessionFailure()
          return
        }
        this.session.emit('online')
        syncContacts()
      }
      if (update.connection === 'close') {
        const code = statusCode(update.lastDisconnect?.error)
        this.status = 'reconnecting'
        if (code === DisconnectReason.loggedOut) {
          void this.reset(false).catch(() => console.error('Falha ao renovar a sessão.'))
        } else {
          const terminal = retryDelay(code, 1) === false
          if (terminal) this.status = 'disconnected'
          this.invalidate(terminal)
        }
      }
    })
    void socket.connect().catch(() => {
      if (this.socket === socket && this.status === 'connecting') this.status = 'disconnected'
    })
  }

  private sessionFailure() {
    this.storageFailures++
    console.error('Não foi possível guardar a sessão.')
    this.status = 'disconnected'
    this.invalidate(true)
    this.retiring = this.release()
  }

  getStatus() {
    const sessionId = this.status === 'connected' ? this.account().sessionId : this.identity?.sessionId ?? null
    return { status: this.status, sessionId, qrAvailable: !!this.qr, paired: !!this.socket?.user }
  }

  async qrcode() {
    const qr = this.qr
    if (!qr) return { qrcode: null }
    this.image ??= QRCode.toDataURL(qr, { width: 360, margin: 4 })
    const image = await this.image
    return { qrcode: qr === this.qr ? image : null }
  }

  private connected() {
    if (!this.socket || this.status !== 'connected') {
      throw new ApiError(503, 'O WhatsApp não está conectado.')
    }
    return this.socket
  }

  async contacts() {
    const socket = this.connected()
    const people = this.people
    if (!socket.user || !people) return []
    const owner = jidNormalizedUser(socket.user.id)
    const signal = this.connection.signal
    const missing = people.missing(owner)
    if (missing.length) {
      const mappings = await socket.signalRepository.lidMapping.getPNsForLIDs(missing)
      if (signal.aborted || this.account().owner !== owner) throw new ApiError(409, 'A conta mudou. Tente novamente.')
      for (const mapping of mappings ?? []) people.map(owner, mapping)
    }
    return people.list(owner)
  }

  async groups() {
    const socket = this.connected()
    const { owner, signal } = this.account()
    const groups = await socket.groupFetchAllParticipating()
    if (signal.aborted || this.account().owner !== owner) throw new ApiError(409, 'A conta mudou. Tente novamente.')
    return Object.values(groups).map(group => ({
      id: group.id, name: group.subject, canSend: canSend(group, socket.user)
    })).sort((a, b) => a.name.localeCompare(b.name, 'pt'))
  }

  async prepare(to: string, message: string, account = this.account()) {
    const socket = this.connected()
    let jid = to
    let name: string | undefined
    if (to.endsWith('@g.us')) {
      const group = await socket.groupMetadata(to).catch(error => {
        if ([403, 404].includes(statusCode(error) ?? 0)) {
          throw new ApiError(403, 'Grupo inacessível.')
        }
        throw error
      })
      name = group.subject
      if (group.id !== to || !canSend(group, socket.user)) {
        throw new ApiError(403, 'Sem permissão para enviar mensagens neste grupo.')
      }
    } else {
      const matches = await socket.onWhatsApp(to)
      if (!matches) throw new ApiError(502, 'Não foi possível verificar o número.')
      const contact = matches.find(match => match.exists)
      if (!contact) throw new ApiError(404, 'Número não registado no WhatsApp.')
      jid = contact.jid
      if (!account.signal.aborted) name = this.people?.name(account.owner, to)
    }
    const check = () => {
      if (account.signal.aborted || this.socket !== socket || this.account().owner !== account.owner) {
        throw new ApiError(409, 'A conta mudou.')
      }
    }
    check()
    return async () => {
      check()
      const result = await socket.sendMessage(jid, { text: message, linkPreview: null })
      if (!result?.key.id) throw new ApiError(502, 'Envio sem identificador. Verifique a conversa.')
      return { id: result.key.id, name }
    }
  }

  async logout() {
    if (this.resetting) throw new ApiError(409, 'Desconexão em curso.')
    const remoteLogoutRequested = await this.reset(this.status === 'connected')
    return { remoteLogoutRequested }
  }

  private reset(remote: boolean) {
    this.resetting = this.replaceSession(remote).finally(() => { this.resetting = undefined })
    return this.resetting
  }

  private async replaceSession(remote: boolean) {
    const old = this.socket
    this.invalidate(true)
    this.socket = undefined
    this.status = 'disconnected'
    this.qr = this.image = undefined
    let requested = false
    if (remote && old) {
      // A falha do pedido remoto não impede a remoção local solicitada.
      requested = await bounded(() => old.logout(), this.timeout, this.connection.signal).then(() => true, () => false)
    }
    await this.retiring
    await this.release(old)
    for (const suffix of ['', '-wal', '-shm', '-journal']) {
      rmSync(this.dbPath + suffix, { force: true })
    }
    await this.start()
    return requested
  }

  private async release(socket = this.socket) {
    const { people, store } = this
    this.socket = this.people = this.store = undefined
    try {
      if (socket) await bounded(() => socket.destroy(), this.timeout, new AbortController().signal)
    } catch {
      console.error('Falha ao encerrar a ligação.')
    } finally {
      for (const resource of [people, store]) {
        try {
          resource?.close()
        } catch {
          this.storageFailures++
          console.error('Falha ao fechar o armazenamento da sessão.')
        }
      }
    }
  }

  async stop() {
    try {
      await this.resetting
      await this.retiring
    } finally {
      this.status = 'disconnected'
      this.invalidate()
      this.identity = undefined
      this.qr = this.image = undefined
      await this.release()
    }
  }
}
