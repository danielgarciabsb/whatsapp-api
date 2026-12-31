// Copyright (c) 2026 https://github.com/danielgarciabsb
import { createHmac, randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import { isUtf8 } from 'node:buffer'
import type { IncomingHttpHeaders } from 'node:http'
import type { DatabaseSync } from 'node:sqlite'
import { promisify } from 'node:util'
import { retryBusy, transaction } from './storage.ts'
import type { SaveApiToken } from './api-token-file.ts'
import { ApiError } from './whatsapp.ts'

export const credentialLimit = 256
const lifetime = 8 * 60 * 60 * 1000
const entryLifetime = 10 * 60 * 1000
const derive = promisify(scrypt) as (value: string, salt: Buffer, length: number, options: {
  N: number, r: number, p: number, maxmem: number
}) => Promise<Buffer>
const scryptOptions = { N: 2 ** 15, r: 8, p: 3, maxmem: 40 * 1024 * 1024 }
const verifier = (value: string, salt: Buffer) => derive(value, salt, 32, scryptOptions)
type Verifier = { salt: string, hash: string }
type BasicCredential = { enabled: boolean, secret: Verifier, username: Verifier }
type AccessSettings = { apiKey: boolean, basic?: BasicCredential }
export type PanelAuthInput = { apiKey: { enabled: boolean }, basic: { enabled: boolean, secret?: string, username?: string }, currentApiToken?: string }

const invalidCredentialsForToken = () => new ApiError(403, 'Chave de API ausente ou inválida.')
const invalidCredentials = () => new ApiError(401, 'Credenciais inválidas.')
export const invalidPanelSession = () => new ApiError(401, 'Sessão do painel inválida ou expirada.')
const validBasic = (value: string) => value.length > 0 && value.length <= credentialLimit &&
  !/[\x00-\x1f\x7f]/.test(value) && Buffer.from(value).toString('utf8') === value
const authorizationParts = (authorization: string | undefined) => {
  const [, scheme, value] = /^([a-z]+) ([^ ]+)$/i.exec(authorization ?? '') ?? []
  return { scheme: scheme?.toLowerCase(), value }
}

function basicCredentials(value: string) {
  if (value.length > 2052) throw invalidCredentials()
  const decoded = Buffer.from(value, 'base64')
  if (decoded.toString('base64') !== value || !isUtf8(decoded)) throw invalidCredentials()
  const pair = decoded.toString('utf8')
  const colon = pair.indexOf(':')
  if (colon < 1) throw invalidCredentials()
  const username = pair.slice(0, colon)
  const secret = pair.slice(colon + 1)
  if (!validBasic(username) || !validBasic(secret)) throw invalidCredentials()
  return { username, secret }
}

async function hash(value: string): Promise<Verifier> {
  const salt = randomBytes(16)
  return { salt: salt.toString('hex'), hash: (await verifier(value, salt)).toString('hex') }
}

async function matches(value: string, stored: Verifier) {
  return timingSafeEqual(await verifier(value, Buffer.from(stored.salt, 'hex')), Buffer.from(stored.hash, 'hex'))
}

export class PanelCredentials {
  constructor(private db: DatabaseSync) {
    db.exec(`CREATE TABLE IF NOT EXISTS panel_credentials (
      method TEXT PRIMARY KEY, credential TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS panel_access_settings (
      id INTEGER PRIMARY KEY CHECK (id = 1)
    )`)
  }

  read(): AccessSettings {
    const rows = this.db.prepare('SELECT method, credential FROM panel_credentials').all()
    const stored = Object.fromEntries(rows.map(row => [row.method, JSON.parse(String(row.credential))]))
    const saved = this.db.prepare('SELECT id FROM panel_access_settings WHERE id = 1').get()
    // Preserve explicit choices in existing installations. Legacy API keys
    // are replaced by the installation token without storing its value.
    const apiKey = stored.apiToken?.enabled ??
      (stored.apiKey?.enabled === true || stored.bearer?.enabled === true || (!saved && !stored.basic && !stored.apiKey))
    const result = { apiKey, basic: stored.basic as BasicCredential | undefined }
    if (stored.apiKey || stored.bearer) this.save(result)
    return result
  }

  save(settings: AccessSettings) {
    transaction(this.db, () => {
      const upsert = this.db.prepare(`INSERT INTO panel_credentials(method, credential) VALUES (?, ?)
        ON CONFLICT(method) DO UPDATE SET credential = excluded.credential`)
      upsert.run('apiToken', JSON.stringify({ enabled: settings.apiKey }))
      if (settings.basic) upsert.run('basic', JSON.stringify(settings.basic))
      this.db.exec("DELETE FROM panel_credentials WHERE method IN ('bearer', 'apiKey')")
      this.db.exec('INSERT OR IGNORE INTO panel_access_settings (id) VALUES (1)')
    })
  }
}

type Session = { authenticated: boolean, expiresAt: number, controller: AbortController, timer: ReturnType<typeof setTimeout> }

export class PanelAuth {
  private access: AccessSettings
  private sessions = new Map<string, Session>()
  private entries = new Map<string, number>()
  private hashing = 0
  private closed = false
  private apiToken: Buffer
  private apiAccess = new AbortController()

  constructor(private store: PanelCredentials, apiToken: string, private recovery: boolean) {
    this.access = store.read()
    this.apiToken = Buffer.from(apiToken)
  }

  // Após limpar os dados, manter a autenticação e os prazos das sessões existentes.
  rebind(store: PanelCredentials) {
    store.save(this.access)
    this.store = store
    this.entries.clear()
  }

  restAuthorized(apiKey: string | string[] | undefined) {
    if (typeof apiKey !== 'string') return false
    const provided = Buffer.from(apiKey)
    return provided.length === this.apiToken.length && timingSafeEqual(provided, this.apiToken)
  }

  restSession(apiKey: string | string[] | undefined) {
    if (!this.closed && this.restAuthorized(apiKey)) return this.apiAccess.signal
  }

  methods() {
    if (this.isOpen()) return []
    const methods: ('apiToken' | 'basic')[] = []
    if (this.access.apiKey && !this.recovery) methods.push('apiToken')
    if (this.access.basic?.enabled) methods.push('basic')
    if (this.recovery) methods.push('apiToken')
    return methods
  }

  isOpen() {
    return !this.access.apiKey && !this.access.basic?.enabled
  }

  status() {
    return {
      apiKey: { enabled: this.access.apiKey, configured: true },
      basic: { enabled: this.access.basic?.enabled ?? false, configured: !!this.access.basic }
    }
  }

  requiresBasicGate() {
    return !!this.access.basic?.enabled && !this.recovery
  }

  async admitLoginPage(authorization: string | undefined) {
    const { scheme, value } = authorizationParts(authorization)
    if (scheme !== 'basic') return
    const current = this.access
    try {
      await this.verifyBasic(value, current.basic)
    } catch (error) {
      if (error instanceof ApiError && error.statusCode === 401) return
      throw error
    }
    if (current !== this.access) return
    if (this.closed) throw invalidPanelSession()

    const now = Date.now()
    for (const [entry, expires] of this.entries) if (expires <= now) this.entries.delete(entry)
    if (this.entries.size >= 1024) throw new ApiError(429, 'Limite de pedidos atingido.')
    const entry = randomBytes(32).toString('base64url')
    this.entries.set(entry, now + entryLifetime)
    return entry
  }

  private async withHashing<T>(work: () => Promise<T>) {
    if (this.hashing >= 2) throw new ApiError(429, 'Limite de pedidos atingido.', 1)
    this.hashing++
    try { return await work() } finally { this.hashing-- }
  }

  private async verifyBasic(value: string, credential?: BasicCredential) {
    if (!credential?.enabled) throw invalidCredentials()
    const { username, secret } = basicCredentials(value)
    const valid = await this.withHashing(async () => {
      const secretMatches = await matches(secret, credential.secret)
      const usernameMatches = await matches(username, credential.username)
      return secretMatches && usernameMatches
    })
    if (!valid || this.restAuthorized(secret)) throw invalidCredentials()
  }

  private requireEntry(entry: string | undefined) {
    if (!entry || (this.entries.get(entry) ?? 0) <= Date.now()) {
      throw new ApiError(401, 'Atualize a página para confirmar o acesso Basic Auth.')
    }
    return entry
  }

  async login(headers: IncomingHttpHeaders, signedOut = false) {
    const authorization = headers.authorization || undefined
    const apiKey = headers['x-api-key']
    const entry = typeof headers['x-panel-entry'] === 'string' ? headers['x-panel-entry'] : undefined
    const current = this.access
    if (apiKey !== undefined && authorization !== undefined) throw invalidCredentials()
    const { scheme, value } = authorizationParts(authorization)
    if (signedOut && (entry !== undefined || (scheme === 'basic' && headers['x-panel-login'] !== 'password'))) {
      throw invalidCredentials()
    }

    const anonymous = this.isOpen() && authorization === undefined && apiKey === undefined && entry === undefined
    const basicGate = this.requiresBasicGate() && !signedOut
    let verifiedEntry: string | undefined
    if (entry !== undefined && authorization === undefined && apiKey === undefined && basicGate) {
      verifiedEntry = this.requireEntry(entry)
    } else if (apiKey !== undefined && this.methods().includes('apiToken')) {
      if (basicGate) verifiedEntry = this.requireEntry(entry)
      if (!this.restAuthorized(apiKey)) throw invalidCredentials()
    } else if (!anonymous) {
      if (scheme !== 'basic' || apiKey !== undefined) throw invalidCredentials()
      if (basicGate && entry !== undefined) verifiedEntry = this.requireEntry(entry)
      await this.verifyBasic(value, current.basic)
      if (current !== this.access) throw invalidCredentials()
    }

    if (this.closed) throw invalidPanelSession()
    if (this.sessions.size >= 1024) throw new ApiError(429, 'Limite de pedidos atingido.')
    if (verifiedEntry) this.entries.delete(this.requireEntry(verifiedEntry))
    const token = randomBytes(32).toString('base64url')
    const expiresAt = Date.now() + lifetime
    const timer = setTimeout(() => this.revoke(token), lifetime)
    timer.unref()
    this.sessions.set(token, { authenticated: !anonymous, expiresAt, timer, controller: new AbortController() })
    return { token, expiresAt }
  }

  private findSession(authorization: string | undefined) {
    const token = /^Panel ([\w-]{43})$/i.exec(authorization ?? '')?.[1]
    const session = token && this.sessions.get(token)
    if (!session) return
    if (session.expiresAt <= Date.now()) {
      this.revoke(token)
      return
    }
    return session
  }

  session(authorization: string | undefined) {
    return this.findSession(authorization)?.controller.signal
  }

  canManageApiToken(authorization: string | undefined) {
    return this.findSession(authorization)?.authenticated === true
  }

  revealApiToken(authorization: string | undefined) {
    this.requireTokenAccess(authorization)
    return this.apiToken.toString()
  }

  async rotateApiToken(authorization: string | undefined, next: string, save: SaveApiToken) {
    this.requireTokenAccess(authorization)
    const current = this.access
    const previous = this.apiToken.toString()
    if (previous === next) return false
    if (current.basic && await this.withHashing(() => matches(next, current.basic!.secret))) {
      throw new ApiError(400, 'Escolha uma credencial diferente do API_TOKEN.')
    }
    this.requireTokenAccess(authorization)
    if (current !== this.access || previous !== this.apiToken.toString()) throw invalidPanelSession()
    save(previous, next)
    this.apiToken = Buffer.from(next)
    this.apiAccess.abort()
    this.apiAccess = new AbortController()
    this.revokeAll()
    return true
  }

  private requireTokenAccess(authorization: string | undefined) {
    if (!this.canManageApiToken(authorization)) {
      throw new ApiError(403, 'Inicie sessão com uma credencial para gerir o token da API.')
    }
  }

  private signSignedOut(id: string) {
    // Preserve signed-out cookies issued before the REST authentication change.
    const key = Buffer.concat([Buffer.from('Bearer '), this.apiToken])
    return createHmac('sha256', key).update('panel-sign-out:' + id).digest()
  }

  hasSignedOutMarker(marker: string | undefined) {
    const parts = /^([\w-]{22})\.([\w-]{43})$/.exec(marker ?? '')
    return !!parts && timingSafeEqual(this.signSignedOut(parts[1]), Buffer.from(parts[2], 'base64url'))
  }

  logout(authorization: string | undefined) {
    if (!this.session(authorization)) throw invalidPanelSession()
    this.revoke(authorization!.slice(6))
    const id = randomBytes(16).toString('base64url')
    return id + '.' + this.signSignedOut(id).toString('base64url')
  }

  async update(input: PanelAuthInput, authorization: string | undefined) {
    if (!this.session(authorization)) throw invalidPanelSession()
    const current = this.access
    const { enabled, secret, username } = input.basic
    const previous = current.basic
    const basicChanged = !!secret || !!username || enabled !== (previous?.enabled ?? false)
    if (!basicChanged && input.apiKey.enabled === current.apiKey) return false
    if (!this.canManageApiToken(authorization) && !this.restAuthorized(input.currentApiToken)) {
      throw invalidCredentialsForToken()
    }
    if ((secret && !validBasic(secret)) || (username && (!validBasic(username) || username.includes(':')))) {
      throw new ApiError(400, 'Verifique o formato das credenciais do painel.')
    }
    if (secret && this.restAuthorized(secret)) {
      throw new ApiError(400, 'Escolha uma credencial diferente do API_TOKEN.')
    }
    if ((enabled || secret || username) && ((!secret && !previous?.secret) || (!username && !previous?.username))) {
      throw new ApiError(400, 'Preencha a credencial de cada método que pretende configurar.')
    }
    const updated: AccessSettings = { apiKey: input.apiKey.enabled, basic: previous }
    if (basicChanged) {
      const prepare = async () => {
        updated.basic = {
          enabled, secret: secret ? await hash(secret) : previous!.secret,
          username: username ? await hash(username) : previous!.username
        }
      }
      if (secret || username) await this.withHashing(prepare)
      else await prepare()
    }
    await retryBusy(() => {
      if (current !== this.access || !this.session(authorization)) throw invalidPanelSession()
      this.store.save(updated)
      this.access = updated
      this.revokeAll()
    })
    return true
  }

  private revoke(token: string) {
    const session = this.sessions.get(token)
    if (!session) return
    this.sessions.delete(token)
    clearTimeout(session.timer)
    session.controller.abort()
  }

  private revokeAll() {
    this.entries.clear()
    for (const token of this.sessions.keys()) this.revoke(token)
  }

  close() {
    this.closed = true
    this.apiAccess.abort()
    this.revokeAll()
  }
}
