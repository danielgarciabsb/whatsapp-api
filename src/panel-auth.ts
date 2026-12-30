import { createHmac, randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import { isUtf8 } from 'node:buffer'
import type { IncomingHttpHeaders } from 'node:http'
import type { DatabaseSync } from 'node:sqlite'
import { promisify } from 'node:util'
import { retryBusy, transaction } from './storage.ts'
import { ApiError } from './whatsapp.ts'

export const panelMethods = ['apiKey', 'basic'] as const
type Method = typeof panelMethods[number]
export const credentialLimit = 256
const lifetime = 8 * 60 * 60 * 1000
const entryLifetime = 10 * 60 * 1000
const derive = promisify(scrypt) as (value: string, salt: Buffer, length: number, options: {
  N: number, r: number, p: number, maxmem: number
}) => Promise<Buffer>
const scryptOptions = { N: 2 ** 15, r: 8, p: 3, maxmem: 40 * 1024 * 1024 }
const verifier = (value: string, salt: Buffer) => derive(value, salt, 32, scryptOptions)
type Verifier = { salt: string, hash: string }
type Credential = { enabled: boolean, secret: Verifier, username?: Verifier }
type Credentials = Partial<Record<Method, Credential>>
export type PanelAuthInput = Record<Method, { enabled: boolean, secret?: string, username?: string }>

const invalidCredentials = () => new ApiError(401, 'Credenciais inválidas.')
export const invalidPanelSession = () => new ApiError(401, 'Sessão do painel inválida ou expirada.')
const validBasic = (value: string) => value.length > 0 && value.length <= credentialLimit &&
  !/[\x00-\x1f\x7f]/.test(value) && Buffer.from(value).toString('utf8') === value
const validKey = (value: string) => /^[!-~]{1,256}$/.test(value) && !value.includes(',')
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

  hasSavedSettings() {
    return !!this.db.prepare('SELECT id FROM panel_access_settings WHERE id = 1').get()
  }

  read() {
    const stored = Object.fromEntries(this.db.prepare('SELECT method, credential FROM panel_credentials').all()
      .map(row => [row.method, JSON.parse(String(row.credential)) as Credential]))
    const credentials: Credentials = Object.fromEntries(panelMethods
      .filter(method => stored[method]).map(method => [method, stored[method]]))
    return { credentials, legacyEnabled: stored.bearer?.enabled === true }
  }

  save(credentials: Credentials) {
    transaction(this.db, () => {
      const upsert = this.db.prepare(`INSERT INTO panel_credentials(method, credential) VALUES (?, ?)
        ON CONFLICT(method) DO UPDATE SET credential = excluded.credential`)
      for (const [method, credential] of Object.entries(credentials)) upsert.run(method, JSON.stringify(credential))
      this.db.exec("DELETE FROM panel_credentials WHERE method = 'bearer'")
      this.db.exec('INSERT OR IGNORE INTO panel_access_settings (id) VALUES (1)')
    })
  }
}

type Session = { expiresAt: number, controller: AbortController, timer: ReturnType<typeof setTimeout> }

export class PanelAuth {
  private credentials: Credentials
  private savedSettings: boolean
  private sessions = new Map<string, Session>()
  private entries = new Map<string, number>()
  private hashing = 0
  private closed = false
  private apiToken: Buffer

  constructor(private store: PanelCredentials, apiToken: string, private recovery: boolean) {
    const { credentials, legacyEnabled } = store.read()
    this.credentials = credentials
    // Keep the first-access API key available if the only active method was removed.
    this.savedSettings = !legacyEnabled && (store.hasSavedSettings() || Object.keys(credentials).length > 0)
    this.apiToken = Buffer.from(apiToken)
  }

  restAuthorized(apiKey: string | string[] | undefined) {
    if (typeof apiKey !== 'string') return false
    const provided = Buffer.from(apiKey)
    return provided.length === this.apiToken.length && timingSafeEqual(provided, this.apiToken)
  }

  methods() {
    const methods: (Method | 'apiToken')[] = panelMethods.filter(method => this.credentials[method]?.enabled)
    if (this.isOpen()) return methods
    if (!methods.length || this.recovery) methods.push('apiToken')
    return methods
  }

  isOpen() {
    return this.savedSettings && !panelMethods.some(method => this.credentials[method]?.enabled)
  }

  status() {
    return Object.fromEntries(panelMethods.map(method => [method, {
      enabled: this.credentials[method]?.enabled ?? false, configured: !!this.credentials[method]
    }]))
  }

  requiresBasicGate() {
    return !!this.credentials.basic?.enabled && !this.recovery
  }

  async admitLoginPage(authorization: string | undefined) {
    const { scheme, value } = authorizationParts(authorization)
    if (scheme !== 'basic') return
    const current = this.credentials
    try {
      await this.verifyCredential('basic', value, current)
    } catch (error) {
      if (error instanceof ApiError && error.statusCode === 401) return
      throw error
    }
    if (current !== this.credentials) return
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

  private async verifyCredential(method: Method, value: string, current: Credentials) {
    const credential = current[method]
    if (!credential?.enabled) throw invalidCredentials()
    const { username, secret } = method === 'basic' ? basicCredentials(value) : { username: '', secret: value }
    if (method === 'apiKey' && !validKey(secret)) throw invalidCredentials()
    const valid = await this.withHashing(async () => {
      const secretMatches = await matches(secret, credential.secret)
      const usernameMatches = !credential.username || await matches(username, credential.username)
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
    const current = this.credentials
    if (apiKey !== undefined && authorization !== undefined) throw invalidCredentials()
    const { scheme, value } = authorizationParts(authorization)
    if (signedOut && (entry !== undefined || (scheme === 'basic' && headers['x-panel-login'] !== 'password'))) {
      throw invalidCredentials()
    }

    const bootstrap = this.methods().includes('apiToken') && this.restAuthorized(apiKey)
    const anonymous = this.isOpen() && authorization === undefined && apiKey === undefined && entry === undefined
    const basicGate = this.requiresBasicGate() && !signedOut
    let verifiedEntry: string | undefined
    if (entry !== undefined && authorization === undefined && apiKey === undefined && basicGate) {
      verifiedEntry = this.requireEntry(entry)
    } else if (!bootstrap && !anonymous) {
      const method = typeof apiKey === 'string' ? 'apiKey' : scheme === 'basic' ? 'basic' : undefined
      if (!method || !current[method]?.enabled) throw invalidCredentials()
      if (basicGate && (method !== 'basic' || entry !== undefined)) verifiedEntry = this.requireEntry(entry)
      await this.verifyCredential(method, typeof apiKey === 'string' ? apiKey : value, current)
      if (current !== this.credentials) throw invalidCredentials()
    }

    if (this.closed) throw invalidPanelSession()
    if (this.sessions.size >= 1024) throw new ApiError(429, 'Limite de pedidos atingido.')
    if (verifiedEntry) this.entries.delete(this.requireEntry(verifiedEntry))
    const token = randomBytes(32).toString('base64url')
    const expiresAt = Date.now() + lifetime
    const timer = setTimeout(() => this.revoke(token), lifetime)
    timer.unref()
    this.sessions.set(token, { expiresAt, timer, controller: new AbortController() })
    return { token, expiresAt }
  }

  session(authorization: string | undefined) {
    const token = /^Panel ([\w-]{43})$/i.exec(authorization ?? '')?.[1]
    const session = token && this.sessions.get(token)
    if (!session) return
    if (session.expiresAt <= Date.now()) {
      this.revoke(token)
      return
    }
    return session.controller.signal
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
    const current = this.credentials
    for (const method of panelMethods) {
      const { enabled, secret, username } = input[method]
      const previous = current[method]
      const validSecret = method === 'basic' ? validBasic : validKey
      if ((secret && !validSecret(secret)) || (username && (!validBasic(username) || username.includes(':')))) {
        throw new ApiError(400, 'Verifique o formato das credenciais do painel.')
      }
      if (secret && this.restAuthorized(secret)) {
        throw new ApiError(400, 'Escolha uma credencial diferente do API_TOKEN.')
      }
      const needsCredential = enabled || secret || username
      if (needsCredential && ((!secret && !previous?.secret) ||
          (method === 'basic' && !username && !previous?.username))) {
        throw new ApiError(400, 'Preencha a credencial de cada método que pretende configurar.')
      }
    }
    const changes = panelMethods.filter(method => {
      const { enabled, secret, username } = input[method]
      return secret || username || enabled !== (current[method]?.enabled ?? false)
    })
    if (!changes.length && this.savedSettings) return false
    const updated = { ...current }
    const prepare = async () => {
      for (const method of changes) {
        const { enabled, secret, username } = input[method]
        const previous = current[method]
        updated[method] = {
          enabled, secret: secret ? await hash(secret) : previous!.secret,
          username: username ? await hash(username) : previous?.username
        }
      }
    }
    if (changes.some(method => input[method].secret || input[method].username)) await this.withHashing(prepare)
    else await prepare()
    await retryBusy(() => {
      if (current !== this.credentials || !this.session(authorization)) throw invalidPanelSession()
      this.store.save(updated)
      this.credentials = updated
      this.savedSettings = true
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
    this.revokeAll()
  }
}
