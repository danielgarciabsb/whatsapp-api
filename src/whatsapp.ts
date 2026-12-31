// Copyright (c) 2026 https://github.com/danielgarciabsb
import { restricted } from './send-controls.ts'
import type { SendImage } from './images.ts'
import { EventEmitter } from 'node:events'
import { inflate } from 'node:zlib'
import { promisify } from 'node:util'
import { addAbortSignal } from 'node:stream'
import { Contacts, phoneOf } from './contacts.ts'
import { rmSync, existsSync, writeFileSync } from 'node:fs'
import { retryBusy, isBusy, openPrivateDatabase } from './storage.ts'
import {
  decodeMessageNode, DisconnectReason, downloadHistory, getHistoryMsg, processHistoryMessage,
  getBinaryNodeChild, getBinaryNodeChildren, getStatusFromReceiptType,
  isJidGroup, jidNormalizedUser, makeWASocket, useSqliteAuthState,
  type AnyMessageContent, type BaileysEventMap, type BinaryNode, type ChatModification, type Contact, type GroupMetadata, type ReconnectPolicy, type WASocket, type WAMessage, type WAMessageKey, BufferJSON, proto
} from '@whiskeysockets/baileys'
import { pino } from 'pino'
import QRCode from 'qrcode'
import { settings } from './config.ts'
import { ApiError, bounded, timeoutError } from './resilience.ts'
export { ApiError }
export const maxMediaBytes = 25 * 1024 * 1024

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
const contactsCollection = 'critical_unblock_low'
const inflateHistory = promisify(inflate)

// O Baileys 7.3 conhece o pedido de conversas recentes, mas ainda não processa
// a resposta de tipo 9. Reutilizar o importador de histórico sob demanda.
async function recentHistory(notification: proto.Message.IHistorySyncNotification, signal: AbortSignal) {
  const limit = 32 * 1024 * 1024
  const inline = notification.initialHistBootstrapInlinePayload
  const history = inline
    ? proto.HistorySync.decode(await inflateHistory(inline, { maxOutputLength: limit }))
    : await downloadHistory(notification, { signal }, undefined, limit)
  history.syncType = proto.HistorySync.HistorySyncType.ON_DEMAND
  return processHistoryMessage(history)
}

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
type ChatPresence = BaileysEventMap['presence.update']

export class WhatsApp {
  readonly session = new EventEmitter()
  private timeout = settings().timeout
  private connection = new AbortController()
  private chatEvents = new EventEmitter()
  private syncChatHistory = false
  private socketSyncHistory = false
  private chatHistoryResolver?: (owner: string) => boolean

  private restrictionCheck?: Promise<void>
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
    this.restrictionCheck = undefined
    clearTimeout(this.presenceLease?.timer)
    this.presenceLease = undefined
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
  private reconnecting?: Promise<void>
  private saving?: Promise<void>
  private presenceLease?: { available: Promise<void>, timer: ReturnType<typeof setTimeout>, updates: Map<string, ChatPresence> }

  storageReady() {
    return this.people?.ready() ?? false
  }

  reconnect() {
    if (this.reconnecting) return this.reconnecting
    if (this.resetting) return Promise.resolve()
    this.reconnecting = this.restartConnection().finally(() => { this.reconnecting = undefined })
    return this.reconnecting
  }

  private async restartConnection() {
    this.status = 'reconnecting'
    this.invalidate()
    await this.release()
    await this.start()
  }

  constructor(readonly dbPath: string, private makeSocket = makeWASocket) {}

  async start() {
    try {
      await this.retiring
      if (existsSync(this.dbPath + '.logout')) await this.removeSession()
      await this.openSession()
    } catch (error) {
      this.status = 'disconnected'
      await this.release()
      throw error
    }
  }

  private async openSession() {
    const store = await retryBusy(async () => {
      const database = openPrivateDatabase(this.dbPath)
      try {
        database.exec('PRAGMA busy_timeout=5')
        return await useSqliteAuthState({ dbPath: this.dbPath, database })
      } catch (error) {
        database.close()
        throw error
      }
    })
    const keys = store.state.keys
    const set = keys.set.bind(keys)
    let writes = Promise.resolve()
    keys.set = data => {
      const result = writes.then(() => retryBusy(() => set(data)))
      writes = result.catch(() => {})
      return result
    }
    this.store = store
    const savedId = store.state.creds.me?.id
    let savedOwner: string | undefined
    try { savedOwner = savedId ? jidNormalizedUser(savedId) : undefined } catch {}
    const people = this.people = await retryBusy(() => new Contacts(this.dbPath))
    // Sem a agenda local, a versão anterior só traria alterações posteriores à limpeza.
    // Pedir a lista completa antes de abrir o socket, preservando as chaves de sincronização.
    if (savedOwner && !people.hasContacts(savedOwner)) {
      await keys.set({ 'app-state-sync-version': { [contactsCollection]: null } })
    }
    const syncHistory = this.chatHistoryResolver
      ? (savedOwner ? this.chatHistoryResolver(savedOwner) : false)
      : this.syncChatHistory
    const socket = this.makeSocket({
      auth: store.state,
      autoConnect: false,
      reconnect,
      logger: pino({ level: 'silent' }),
      markOnlineOnConnect: false,
      syncFullHistory: syncHistory,
      shouldSyncHistoryMessage: () => syncHistory,
      defaultQueryTimeoutMs: this.timeout,
      connectTimeoutMs: this.timeout
    })
    this.socket = socket
    this.socketSyncHistory = syncHistory
    const owner = () => this.socket === socket && socket.user?.id && jidNormalizedUser(socket.user.id)
    if (syncHistory) socket.ev.on('messages.upsert', ({ messages }) => {
      const account = owner()
      if (!account || account !== savedOwner) return
      for (const message of messages) {
        if (!message.key?.fromMe || !message.message) continue
        const notification = getHistoryMsg(message.message)
        if (notification?.syncType !== proto.Message.HistorySyncType.RECENT_CONVERSATIONS_ON_DEMAND) continue
        const signal = this.connection.signal
        void recentHistory(notification, AbortSignal.any([signal, AbortSignal.timeout(this.timeout)])).then(data => {
          if (signal.aborted || owner() !== account) return
          this.chatEvents.emit('event', { owner: account, event: 'messaging-history.set', data: { ...data, recent: true } })
        }).catch(() => console.error('Não foi possível importar as conversas recentes.'))
      }
    })
    for (const event of ['messages.upsert', 'messaging-history.set', 'messaging-history.status',
      'messages.update', 'messages.reaction', 'message-receipt.update', 'messages.delete', 'chats.upsert', 'chats.update',
      'contacts.upsert', 'contacts.update', 'lid-mapping.update', 'presence.update', 'groups.upsert', 'groups.update']) {
      socket.ev.on(event as any, (data: any) => {
        if (this.socket !== socket) return
        const account = owner()
        if (!account) return
        if (event === 'presence.update') this.rememberChatPresence(data)
        if (event === 'message-receipt.update' && socket.ws) {
          data = data.filter((item: BaileysEventMap['message-receipt.update'][number]) => !isJidGroup(item.key.remoteJid ?? undefined))
          if (!data.length) return
        }
        this.chatEvents.emit('event', { owner: account, event, data })
      })
    }
    // O Baileys 7.3 confirma este aviso do WhatsApp sem emitir messages.upsert.
    socket.ws?.on('CB:message', (node: BinaryNode) => {
      const account = owner()
      const user = socket.user
      if (!account || !user || getBinaryNodeChild(node, 'unavailable')?.attrs.type !== 'view_once_unavailable_fanout' ||
          getBinaryNodeChild(node, 'enc') || getBinaryNodeChild(node, 'plaintext')) return
      let message: WAMessage
      try { message = decodeMessageNode(node, user.id, user.lid ?? '').fullMessage }
      catch { return }
      message.key.isViewOnce = true
      this.chatEvents.emit('event', {
        owner: account, event: 'messages.upsert',
        data: { messages: [message], type: node.attrs.offline ? 'append' : 'notify' }
      })
    })
    // Baileys 7.3 emits played group receipts as readTimestamp. Preserve the receipt type from the group stanza.
    socket.ws?.on('CB:receipt', (node: BinaryNode) => {
      const account = owner()
      const { from, participant, recipient, id, type, t } = node.attrs
      if (!account || !isJidGroup(from) || !participant || recipient || !id || type === 'read-self') return
      const status = getStatusFromReceiptType(type)
      const { DELIVERY_ACK, READ, PLAYED } = proto.WebMessageInfo.Status
      const field = status === DELIVERY_ACK ? 'receiptTimestamp' : status === READ ? 'readTimestamp' : status === PLAYED ? 'playedTimestamp' : null
      const timestamp = Number(t)
      if (!field) return
      const list = Array.isArray(node.content) ? node.content[0] : undefined
      const ids = [id, ...getBinaryNodeChildren(list, 'item').map(item => item.attrs.id)].filter(Boolean)
      const data = ids.map(id => ({
        key: { remoteJid: from, fromMe: true, id, participant },
        receipt: { userJid: participant, [field]: timestamp },
        status
      }))
      this.chatEvents.emit('event', { owner: account, event: 'message-receipt.update', data })
    })
    const save = (work: (account: string) => void) => {
      const account = owner()
      if (!account) return
      const run = () => { if (account === owner()) work(account) }
      const previous = this.saving
      const pending = (previous ? previous.then(() => retryBusy(run)) : retryBusy(run))
        .catch(() => {
          this.storageFailures++
          console.error('Não foi possível guardar os contactos.')
        }).finally(() => { if (this.saving === pending) this.saving = undefined })
      this.saving = pending
    }
    socket.ev.on('contacts.upsert', contacts => save(account => people.update(account, contacts, false)))
    socket.ev.on('contacts.update', contacts => save(account => people.update(account, contacts, true)))
    socket.ev.on('lid-mapping.update', mapping => save(account => people.map(account, mapping)))
    const syncContacts = () => {
      if (this.status === 'connected' && store.state.creds.myAppStateKeyId) {
        void socket.resyncAppState([contactsCollection], true)
          .catch(() => console.error('Não foi possível sincronizar os contactos.'))
      }
    }
    this.status = 'connecting'
    let credsSaved = Promise.resolve()
    socket.ev.on('creds.update', changes => {
      if (this.socket !== socket) return
      if (changes.myAppStateKeyId) syncContacts()
      credsSaved = retryBusy(() => this.socket === socket ? store.saveCreds() : undefined).catch(() => {
        if (this.socket !== socket) return
        this.sessionFailure()
      })
    })
    const restrict = (end?: Date) => {
      const account = owner()
      if (account) this.session.emit('restricted', account, end?.getTime() || 0)
    }
    socket.ev.on('messages.update', updates => {
      if (updates.some(({ key, update }) => key.fromMe && update.status === 0 &&
          ['429', '463'].includes(String(update.messageStubParameters?.[0])))) restrict()
    })
    socket.ev.on('connection.update', update => {
      if (update.reachoutTimeLock?.isActive) restrict(update.reachoutTimeLock.timeEnforcementEnds)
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
        } catch (error) {
          if (!isBusy(error)) return this.sessionFailure()
          this.status = 'connecting'
          const signal = this.connection.signal
          void retryBusy(() => {
            if (signal.aborted || this.socket !== socket) return
            this.status = 'connected'
            try { this.account() } catch (error) {
              this.status = 'connecting'
              throw error
            }
            this.session.emit('online')
            syncContacts()
          }).catch(() => this.sessionFailure())
          return
        }
        if (this.chatHistoryResolver && !syncHistory) {
          const currentOwner = owner()
          if (currentOwner && this.chatHistoryResolver(currentOwner)) {
            void credsSaved.finally(() => {
              if (this.socket !== socket || this.status !== 'connected' || this.resetting) return
              const latestOwner = owner()
              if (latestOwner && this.chatHistoryResolver?.(latestOwner) && !syncHistory) {
                void this.reconnect().catch(() => console.error('Falha ao ativar o histórico das conversas.'))
              }
            })
          }
        }
        this.session.emit('online')
        syncContacts()
      }
      if (update.connection === 'close') {
        const code = statusCode(update.lastDisconnect?.error)
        if (code === DisconnectReason.forbidden || code === 429) restrict()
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
      if (this.socket !== socket) return
      if (this.status === 'connecting') this.status = 'disconnected'
      this.invalidate(true)
      this.retiring = this.release()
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

  async checkRestriction() {
    const socket = this.connected()
    const { signal, owner } = this.account()
    const state = await bounded(() => socket.fetchAccountReachoutTimelock(), this.timeout, signal)
    if (signal.aborted || this.socket !== socket || this.account().owner !== owner) throw new ApiError(409, 'A conta mudou.')
    if (state.isActive !== false) {
      this.session.emit('restricted', owner, state.timeEnforcementEnds?.getTime() || 0)
      throw restricted()
    }
  }

  async contacts() {
    const socket = this.connected()
    const people = this.people
    if (!socket.user || !people) return []
    const owner = jidNormalizedUser(socket.user.id)
    const signal = this.connection.signal
    await this.saving
    if (signal.aborted) throw new ApiError(409, 'A conta mudou.')
    const missing = people.missing(owner)
    if (missing.length) {
      const mappings = await socket.signalRepository.lidMapping.getPNsForLIDs(missing)
      if (signal.aborted || this.account().owner !== owner) throw new ApiError(409, 'A conta mudou. Tente novamente.')
      for (const mapping of mappings ?? []) await retryBusy(() => {
        if (!signal.aborted) people.map(owner, mapping, true)
      })
      if (signal.aborted) throw new ApiError(409, 'A conta mudou.')
    }
    return people.list(owner)
  }

  // Bloquear não deve esperar por uma consulta de rede.
  private groupNames?: { owner: string, names: Map<string, string> }

  recipientName(id: string) {
    const { owner } = this.account()
    if (!id.endsWith('@g.us')) return this.people?.name(owner, id)
    return this.groupNames?.owner === owner ? this.groupNames.names.get(id) : undefined
  }

  async groups() {
    const socket = this.connected()
    const { owner, signal } = this.account()
    const groups = await socket.groupFetchAllParticipating()
    if (signal.aborted || this.account().owner !== owner) throw new ApiError(409, 'A conta mudou. Tente novamente.')
    this.groupNames = { owner, names: new Map(Object.values(groups).map(group => [group.id, group.subject])) }
    return Object.values(groups).map(group => ({
      id: group.id, name: group.subject, canSend: canSend(group, socket.user)
    })).sort((a, b) => a.name.localeCompare(b.name, 'pt'))
  }

  chatOwner() {
    const id = this.identity?.owner ?? (this.socket?.user?.id ? jidNormalizedUser(this.socket.user.id) : undefined)
    return id ?? null
  }

  chatSelfIds() {
    const ids = [this.chatOwner()]
    if (this.socket?.user?.lid) ids.push(jidNormalizedUser(this.socket.user.lid))
    return [...new Set(ids.filter((id): id is string => !!id))]
  }

  onChatEvent(listener: (event: { owner: string, event: string, data: any }) => void) {
    this.chatEvents.on('event', listener)
    return () => this.chatEvents.off('event', listener)
  }

  setChatHistoryRequested(enabled: boolean) {
    this.syncChatHistory = enabled
  }

  setChatHistoryResolver(resolver: (owner: string) => boolean) {
    this.chatHistoryResolver = resolver
  }

  canRequestRecentChats(owner: string) {
    return this.socketSyncHistory && this.status === 'connected' && this.chatOwner() === owner &&
      typeof this.socket?.sendPeerDataOperationMessage === 'function'
  }

  async requestRecentChats(owner: string) {
    if (!this.canRequestRecentChats(owner)) return
    const socket = this.connected()
    await bounded(() => socket.sendPeerDataOperationMessage({
      peerDataOperationRequestType: proto.Message.PeerDataOperationRequestType.RECENT_CONVERSATIONS_ON_DEMAND_REQUEST,
      recentConversationsOnDemandRequest: { conversationCount: 100, messagesPerConversation: 10 }
    }), this.timeout, this.connection.signal)
  }

  async enableChatHistory(owner?: string) {
    if (this.chatHistoryResolver) {
      if (!owner || !this.chatHistoryResolver(owner)) return false
      if (this.socketSyncHistory) return false
    } else {
      if (this.syncChatHistory) return false
      this.syncChatHistory = true
    }
    if (this.status === 'connected') {
      void this.reconnect().catch(() => console.error('Falha ao ativar o histórico das conversas.'))
      return true
    }
    return true
  }

  async chatTarget(to: string) {
    const socket = this.connected()
    const account = this.account()
    const stale = () => account.signal.aborted || this.socket !== socket || this.account().owner !== account.owner
    try {
      if (/^[0-9-]+@g\.us$/.test(to)) {
        const group = await bounded(() => socket.groupMetadata(to), this.timeout, account.signal)
        if (stale()) throw new ApiError(409, 'A conta mudou.')
        if (!group?.id) throw new ApiError(404, 'Grupo não encontrado.')
        return { jid: group.id, name: group.subject || '', kind: 'group' as const }
      }
      if (!/^[1-9][0-9]{7,14}$/.test(to)) throw new ApiError(400, 'Número inválido. Use o indicativo internacional.')
      const matches = await bounded(() => socket.onWhatsApp(to), this.timeout, account.signal)
      if (stale()) throw new ApiError(409, 'A conta mudou.')
      const match = matches?.find(item => item.exists && (item.jid === to + '@s.whatsapp.net' || item.jid?.startsWith(to + '@')))
      if (!match?.jid) throw new ApiError(404, 'Número não registado no WhatsApp.')
      return { jid: match.jid, name: '', kind: 'person' as const }
    } catch (error) {
      if (error instanceof ApiError) throw error
      throw new ApiError(502, 'Não foi possível consultar o WhatsApp.')
    }
  }

  private chatAccount() {
    const socket = this.connected()
    const account = this.account()
    return { socket, account }
  }

  async chatBlocklist(owner: string, sessionId: string) {
    return this.chatBlockRequest(owner, sessionId, socket => socket.fetchBlocklist())
  }

  async updateChatBlock(owner: string, sessionId: string, jid: string, blocked: boolean) {
    await this.chatBlockRequest(owner, sessionId, socket => socket.updateBlockStatus(jid, blocked ? 'block' : 'unblock'))
  }

  private async chatBlockRequest<T>(owner: string, sessionId: string, work: (socket: WASocket) => Promise<T>) {
    const { socket, account } = this.chatAccount()
    const assertSession = () => {
      if (account.signal.aborted || this.socket !== socket || this.getStatus().sessionId !== sessionId || account.owner !== owner) {
        const error = new ApiError(409, 'A sessão mudou.')
        error.sessionChanged = true
        throw error
      }
    }
    assertSession()
    try {
      const result = await bounded(() => work(socket), this.timeout, account.signal)
      assertSession()
      return result
    } catch (error) {
      assertSession()
      if (error instanceof ApiError) throw error
      throw new ApiError(502, 'Não foi possível consultar ou alterar o bloqueio no WhatsApp.')
    }
  }

  async sendChat(jid: string, content: AnyMessageContent, quoted?: WAMessage) {
    const { socket, account } = this.chatAccount()
    try {
      const result = await bounded(() => socket.sendMessage(jid, content, quoted ? { quoted } : undefined),
        this.timeout, account.signal)
      if (account.signal.aborted || this.socket !== socket || this.account().owner !== account.owner) {
        throw new ApiError(409, 'A conta mudou.')
      }
      if (!result?.key?.id) throw new ApiError(502, 'Resultado incerto. Verifique a conversa antes de tentar novamente.')
      return result
    } catch (error) {
      if (!account.signal.aborted && [429, 463].includes(Number(statusCode(error)))) {
        this.session.emit('restricted', account.owner)
      }
      if (error instanceof ApiError) throw error
      throw new ApiError(502, 'Resultado incerto. Verifique a conversa antes de tentar novamente.')
    }
  }

  async readChat(keys: WAMessageKey[]) {
    const { socket, account } = this.chatAccount()
    try {
      await bounded(() => socket.readMessages(keys), this.timeout, account.signal)
      if (account.signal.aborted || this.socket !== socket || this.account().owner !== account.owner) {
        throw new ApiError(409, 'A conta mudou.')
      }
    } catch (error) {
      if (error instanceof ApiError) throw error
      throw new ApiError(502, 'Não foi possível marcar a conversa como lida.')
    }
  }

  async modifyChat(jid: string, modification: ChatModification) {
    const { socket, account } = this.chatAccount()
    try {
      await bounded(() => socket.chatModify(modification, jid), this.timeout, account.signal)
      if (account.signal.aborted || this.socket !== socket || this.account().owner !== account.owner) {
        throw new ApiError(409, 'A conta mudou.')
      }
    } catch (error) {
      if (error instanceof ApiError) throw error
      throw new ApiError(502, 'Não foi possível aplicar a alteração no WhatsApp.')
    }
  }

  async chatPresence(jid: string, value: 'composing' | 'paused') {
    const { socket, account } = this.chatAccount()
    try {
      await bounded(() => socket.sendPresenceUpdate(value, jid), this.timeout, account.signal)
    } catch {
      // Presença é opcional e nunca deve impedir uma resposta.
    }
  }

  async subscribeChatPresence(owner: string, jid: string, conversationJid = jid) {
    const { socket, account } = this.chatAccount()
    if (account.owner !== owner) throw new ApiError(409, 'A conta mudou.')
    const timeout = Math.min(this.timeout, 5000)
    try {
      if (!jid.endsWith('@g.us')) {
        await this.keepChatPresenceAvailable(socket, account.signal, timeout)
        const updates = this.presenceLease?.updates
        const update = updates && [...updates.values()].findLast(item => item.id === jid || item.id === conversationJid)
        if (update && !account.signal.aborted) {
          this.chatEvents.emit('event', { owner, event: 'presence.update', data: { ...update, snapshot: true } })
        }
      }
      await bounded(() => socket.presenceSubscribe(jid), timeout, account.signal)
    } catch (error) {
      if (error instanceof ApiError) throw error
      throw new ApiError(502, 'Não foi possível consultar a presença.')
    }
  }

  private rememberChatPresence(update: ChatPresence) {
    const updates = this.presenceLease?.updates
    const jid = jidNormalizedUser(update.id)
    if (!updates || !jid || jid.endsWith('@g.us')) return
    const presences = Object.fromEntries(Object.entries(update.presences).filter(([, state]) =>
      state.lastKnownPresence === 'unavailable' || (state.lastKnownPresence === 'available' && Object.hasOwn(state, 'lastSeen'))))
    if (!Object.keys(presences).length) return
    updates.delete(jid)
    updates.set(jid, { id: jid, presences })
    if (updates.size > 128) updates.delete(updates.keys().next().value!)
  }

  private keepChatPresenceAvailable(socket: WASocket, signal: AbortSignal, timeout: number) {
    const previous = this.presenceLease
    clearTimeout(previous?.timer)
    // O WhatsApp só entrega presença individual enquanto a sessão vinculada está disponível.
    const available = previous?.available ?? bounded(() => socket.sendPresenceUpdate('available'), timeout, signal)
    const timer = setTimeout(() => {
      this.presenceLease = undefined
      void bounded(() => socket.sendPresenceUpdate('unavailable'), timeout, signal).catch(() => {})
    }, 35000).unref()
    this.presenceLease = { available, timer, updates: previous?.updates ?? new Map() }
    return available.catch(error => {
      if (this.presenceLease?.available === available) {
        clearTimeout(this.presenceLease.timer)
        this.presenceLease = undefined
      }
      throw error
    })
  }

  async chatContactInfo(owner: string, jid: string) {
    const { socket, account } = this.chatAccount()
    if (account.owner !== owner) throw new ApiError(409, 'A conta mudou.')
    const timeout = Math.min(this.timeout, 5000)
    const [status, business] = await Promise.all([
      bounded(() => socket.fetchStatus(jid), timeout, account.signal).catch(() => undefined),
      bounded(() => socket.getBusinessProfile(jid), timeout, account.signal).catch(() => undefined)
    ])
    if (account.signal.aborted || this.socket !== socket) throw new ApiError(409, 'A conta mudou.')
    const about = status?.[0]?.status as { status?: unknown } | undefined
    return {
      about: typeof about?.status === 'string' ? about.status : '',
      business: business ? {
        description: business.description,
        category: business.category,
        website: business.website,
        email: business.email,
        address: business.address,
        hours: business.business_hours
      } : null
    }
  }

  async chatGroupParticipants(owner: string, jid: string) {
    const { socket, account } = this.chatAccount()
    if (account.owner !== owner) throw new ApiError(409, 'A conta mudou.')
    const group = await bounded(() => socket.groupMetadata(jid), Math.min(this.timeout, 5000), account.signal)
      .catch(() => undefined)
    if (account.signal.aborted || this.socket !== socket) throw new ApiError(409, 'A conta mudou.')
    return group?.id === jid && Array.isArray(group.participants) ? group.participants : null
  }

  isDirectoryTarget(owner: string, jid: string) {
    if (jid.endsWith('@g.us')) return this.groupNames?.owner === owner && this.groupNames.names.has(jid)
    return !!this.chatSavedContact(owner, jid)?.phone
  }

  chatContactIds(owner: string) {
    return this.people?.ids(owner) ?? new Set<string>()
  }

  chatSavedContact(owner: string, jid: string) {
    return this.people?.byJid(owner, jid) ?? null
  }

  async chatPhoneMappings(owner: string, lids: string[]) {
    const socket = this.socket
    if (!socket?.signalRepository || this.chatOwner() !== owner) return []
    const signal = this.connection.signal
    const repository = socket.signalRepository
    const mappings = await bounded(() => repository.lidMapping.getPNsForLIDs(lids), this.timeout, signal)
      .catch(() => null)
    if (signal.aborted || this.socket !== socket || this.chatOwner() !== owner) return []
    return mappings ?? []
  }

  async chatAvatar(owner: string, jid: string, type: 'preview' | 'image' = 'preview') {
    const { socket, account } = this.chatAccount()
    if (account.owner !== owner) throw new ApiError(409, 'A conta mudou.')
    const missing = () => new ApiError(404, 'Foto de perfil indisponível.')
    const timeout = Math.min(this.timeout, 5000)
    const signal = AbortSignal.any([account.signal, AbortSignal.timeout(timeout)])
    const maxBytes = (type === 'image' ? 2048 : 512) * 1024
    try {
      const location = await bounded(() => socket.profilePictureUrl(jid, type, timeout), timeout, signal)
      if (!location) throw missing()
      const url = new URL(location)
      if (url.protocol !== 'https:' || url.port || url.username || url.password ||
          !/\.(?:whatsapp\.net|fbcdn\.net)$/.test(url.hostname)) throw missing()

      const response = await fetch(url, { signal, redirect: 'error' })
      const mime = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase()
      if (!response.ok || !response.body || !mime || !/^image\/(?:jpeg|png|webp)$/.test(mime)) {
        await response.body?.cancel()
        if (response.status >= 500) throw new ApiError(502, 'Não foi possível carregar a foto de perfil.')
        throw missing()
      }
      const reader = response.body.getReader()
      const chunks: Uint8Array[] = []
      let size = 0
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        size += value.byteLength
        if (size > maxBytes) {
          await reader.cancel()
          throw missing()
        }
        chunks.push(value)
      }
      if (account.signal.aborted || this.socket !== socket) throw new ApiError(409, 'A conta mudou.')
      if (!size) throw missing()
      return { buffer: Buffer.concat(chunks, size), mime }
    } catch (error) {
      if (account.signal.aborted || this.socket !== socket) throw new ApiError(409, 'A conta mudou.')
      if (signal.aborted) throw timeoutError()
      if (error instanceof ApiError) throw error
      if ([401, 403, 404].includes(Number(statusCode(error)))) throw missing()
      throw new ApiError(502, 'Não foi possível carregar a foto de perfil.')
    }
  }

  async chatMedia(key: WAMessageKey, raw: string, viewOnce = false) {
    const { socket, account } = this.chatAccount()
    const deadline = AbortSignal.timeout(this.timeout)
    const signal = AbortSignal.any([account.signal, deadline])
    try {
      const message = JSON.parse(raw, BufferJSON.reviver) as proto.IMessage
      const waMessage: WAMessage = { key, message }
      const buffer = await bounded(async () => {
        const context = viewOnce ? undefined : { logger: pino({ level: 'silent' }), reuploadRequest: socket.updateMediaMessage }
        const stream = await socket.downloadMediaMessage(waMessage, 'stream', { options: { signal } }, context)
        const chunks: Buffer[] = []
        let size = 0
        for await (const chunk of addAbortSignal(signal, stream)) {
          size += chunk.length
          if (size > maxMediaBytes) throw new ApiError(413, 'Multimédia demasiado grande.')
          chunks.push(chunk)
        }
        return Buffer.concat(chunks, size)
      }, this.timeout, account.signal)
      if (account.signal.aborted || this.socket !== socket || this.account().owner !== account.owner) {
        throw new ApiError(409, 'A conta mudou.')
      }
      return buffer
    } catch (error) {
      if (error instanceof ApiError) throw error
      if (deadline.aborted) throw timeoutError()
      if ([404, 410].includes(statusCode(error) ?? 0)) throw new ApiError(404, 'Multimédia indisponível.')
      throw new ApiError(502, 'Não foi possível descarregar a multimédia. Tente novamente.')
    }
  }

  async prepare(to: string, message: string, account = this.account()) {
    const socket = this.connected()
    // Uma restrição anterior à ligação pode não gerar uma nova notificação.
    const preflight = this.restrictionCheck ??= this.checkRestriction()
    try { await preflight } catch (error) {
      if (this.restrictionCheck === preflight) this.restrictionCheck = undefined
      if (account.signal.aborted || socket !== this.socket) throw new ApiError(409, 'A conta mudou.')
      throw error
    }
    if (account.signal.aborted || socket !== this.socket) throw new ApiError(409, 'A conta mudou.')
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
      const contact = matches.find(match => match.exists && phoneOf(match.jid) === to)
      if (!contact) {
        if (matches.some(match => match.exists)) throw new ApiError(502, 'Não foi possível verificar o número.')
        throw new ApiError(404, 'Número não registado no WhatsApp.')
      }
      jid = contact.jid
      if (!account.signal.aborted) name = this.people?.name(account.owner, to)
    }
    const check = () => {
      if (account.signal.aborted || this.socket !== socket || this.account().owner !== account.owner) {
        throw new ApiError(409, 'A conta mudou.')
      }
    }
    check()
    const send = async (content: AnyMessageContent) => {
      check()
      const result = await socket.sendMessage(jid, content).catch(error => {
        if (!account.signal.aborted && [429, 463].includes(Number(statusCode(error)))) {
          this.session.emit('restricted', account.owner)
        }
        throw error
      })
      if (!result?.key.id) throw new ApiError(502, 'Envio sem identificador. Verifique a conversa.')
      // Uma submissão antiga pode ser confirmada depois de recriar o serviço de conversas.
      if (this.socket === socket) {
        this.chatEvents.emit('event', { owner: account.owner, event: 'messages.sent', data: { jid, result, content } })
      }
      return { key: result.key, id: result.key.id }
    }
    const submit = async (text = message, images: SendImage[] = [], deadline = Infinity) => {
      if (images.length < 2) {
        const image = images[0]
        const { id } = await send(image
          ? { image: image.data, mimetype: image.mimetype, caption: text || undefined }
          : { text, linkPreview: null })
        return { id, name }
      }
      const { key, id } = await send({ album: { expectedImageCount: images.length, expectedVideoCount: 0 } })
      for (const [index, image] of images.entries()) {
        if (Date.now() >= deadline) throw timeoutError()
        await send({ image: image.data, mimetype: image.mimetype, caption: index === 0 && text ? text : undefined,
          association: { type: 'MEDIA_ALBUM', parent: key } })
      }
      return { id, name }
    }
    return Object.assign(submit, { recipientName: name })
  }

  async logout() {
    // A falha ao reabrir a ligação não dispensa a limpeza da sessão local.
    await this.reconnecting?.catch(() => {})
    if (this.resetting) throw new ApiError(409, 'Desconexão em curso.')
    const remoteLogoutRequested = await this.reset(this.status === 'connected')
    return { remoteLogoutRequested }
  }

  private reset(remote: boolean) {
    this.resetting = this.replaceSession(remote).finally(() => { this.resetting = undefined })
    return this.resetting
  }

  private async replaceSession(remote: boolean) {
    writeFileSync(this.dbPath + '.logout', '', { mode: 0o600 })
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
    await this.start()
    return requested
  }

  private async removeSession() {
    // Se outro escritor bloquear a limpeza, o marcador impede reabrir a sessão antiga.
    if (existsSync(this.dbPath)) await retryBusy(() => {
      const db = openPrivateDatabase(this.dbPath)
      try { db.exec('BEGIN EXCLUSIVE; ROLLBACK') } finally { db.close() }
    })
    for (const suffix of ['', '-wal', '-shm', '-journal', '.logout']) {
      rmSync(this.dbPath + suffix, { force: true })
    }
  }

  private async release(socket = this.socket) {
    const { people, store } = this
    this.socket = this.people = this.store = this.saving = undefined
    this.socketSyncHistory = false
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

  async stop(factoryReset = false) {
    try {
      await this.reconnecting
      await this.resetting
      await this.retiring
    } catch (error) {
      // A falha da ligação antiga não deve impedir a remoção dos dados locais.
      if (!factoryReset) throw error
    } finally {
      const socket = this.socket
      const remote = factoryReset && this.status === 'connected'
      this.socket = undefined
      this.status = 'disconnected'
      this.invalidate()
      this.identity = undefined
      this.groupNames = undefined
      this.qr = this.image = undefined
      if (remote && socket) {
        await bounded(() => socket.logout(), Math.min(this.timeout, 8000), this.connection.signal).catch(() => {})
      }
      await this.release(socket)
      if (factoryReset) {
        this.syncChatHistory = this.renewSession = false
        this.storageFailures = 0
      }
    }
  }
}
