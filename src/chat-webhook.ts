import { randomUUID } from 'node:crypto'
import { lookup } from 'node:dns/promises'
import { addAbortListener } from 'node:events'
import { request as httpRequest } from 'node:http'
import { request as httpsRequest, type RequestOptions } from 'node:https'
import { BlockList, isIP } from 'node:net'
import type { DatabaseSync } from 'node:sqlite'
import type { ChatMessage } from './chat.ts'
import { retryBusy, transaction } from './storage.ts'
import { ApiError } from './resilience.ts'

type WebhookMessage = Pick<ChatMessage, 'id' | 'chatJid' | 'sender' | 'timestamp' | 'type' | 'text' | 'mediaMime' | 'mediaName'>
type Delivery = {
  id: string, owner: string, url: string, body: string,
  attempts: number, next_at: number, expires_at: number
}
type Attempt = { at: number, result: 'delivered' | 'failed', status: number | null, error: 'network' | 'timeout' | 'destination' | null }
type WebhookSettings = { url: string, enabled: boolean }
type SettingsRow = { url: string, enabled: number, last_attempt: string | null, pending: number }

const lifetime = 24 * 60 * 60 * 1000
const timeout = 10000
const parallel = 4
export const webhookMaxUrl = 4096

// IANA special-purpose, multicast and reserved ranges. Permit global IPv6 unicast only.
const nonPublic = new BlockList()
for (const [prefix, bits] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],
  ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24],
  ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24],
  ['203.0.113.0', 24], ['224.0.0.0', 3]
] as const) nonPublic.addSubnet(prefix, bits, 'ipv4')
for (const [prefix, bits] of [
  ['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['3fff::', 20]
] as const) nonPublic.addSubnet(prefix, bits, 'ipv6')
const globalIPv6 = new BlockList()
globalIPv6.addSubnet('2000::', 3, 'ipv6')

function publicAddress(address: string, family: number) {
  if (family === 4) return !nonPublic.check(address, 'ipv4')
  return family === 6 && globalIPv6.check(address, 'ipv6') && !nonPublic.check(address, 'ipv6')
}

class InvalidDestination extends Error {}

function parseUrl(value: string) {
  if (value.length > webhookMaxUrl || /[\s\u0000-\u001f\u007f\\#]/u.test(value) || !/^https?:\/\/[^/]/i.test(value)) throw new InvalidDestination()
  const url = URL.parse(value)
  if (!url || url.username || url.password || url.href.length > webhookMaxUrl) throw new InvalidDestination()
  return url
}

function hostnameOf(url: URL) {
  return url.hostname.replace(/^\[|\]$/g, '')
}

function checkUrl(value: string, allowedOrigins: Set<string>) {
  const url = parseUrl(value)
  if (!allowedOrigins.has(url.origin)) {
    const hostname = hostnameOf(url)
    const family = isIP(hostname)
    if (url.protocol !== 'https:' || (family ? !publicAddress(hostname, family)
      : !hostname.replace(/\.$/, '').includes('.') || /\.(localhost|local|internal|home\.arpa)\.?$/i.test(hostname))) {
      throw new InvalidDestination()
    }
  }
  return url
}

async function addressesFor(url: URL, allowedOrigins: Set<string>, signal: AbortSignal) {
  signal.throwIfAborted()
  const hostname = hostnameOf(url)
  const family = isIP(hostname)
  if (family) return [{ address: hostname, family }]
  const { promise, reject } = Promise.withResolvers<never>()
  const subscription = addAbortListener(signal, () => reject(signal.reason))
  try {
    const addresses = await Promise.race([lookup(hostname, { all: true }), promise])
    if (!addresses.length) throw new Error('DNS returned no addresses')
    if (!allowedOrigins.has(url.origin) && addresses.some(({ address, family }) => !publicAddress(address, family))) {
      throw new InvalidDestination()
    }
    return addresses
  } finally { subscription[Symbol.dispose]() }
}

async function post(delivery: Delivery, allowedOrigins: Set<string>, signal: AbortSignal) {
  const url = checkUrl(delivery.url, allowedOrigins)
  const addresses = await addressesFor(url, allowedOrigins, signal)
  signal.throwIfAborted()
  const request = url.protocol === 'https:' ? httpsRequest : httpRequest
  return new Promise<number>((resolve, reject) => {
    const options: RequestOptions & { autoSelectFamily: boolean } = {
      method: 'POST', signal, agent: false, autoSelectFamily: true, rejectUnauthorized: true,
      // Reuse the checked addresses while retaining the URL hostname for Host, SNI and TLS verification.
      lookup: (_host, options, done) => {
        if (options.all) done(null, addresses)
        else done(null, addresses[0].address, addresses[0].family)
      },
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(delivery.body),
        'Idempotency-Key': delivery.id
      }
    }
    const req = request(url, options, res => {
      resolve(res.statusCode!)
      res.destroy()
    })
    req.on('error', reject)
    req.end(delivery.body)
  })
}

export class ChatWebhook {
  private allowedOrigins: Set<string>
  private active = new Map<string, { owner: string, controller: AbortController }>()
  private timer?: NodeJS.Timeout
  private closed = false

  constructor(private db: DatabaseSync, origins: readonly string[]) {
    try {
      this.allowedOrigins = new Set(origins.map(origin => {
        const url = parseUrl(origin)
        if (url.href !== url.origin + '/') throw new InvalidDestination()
        return url.origin
      }))
    } catch { throw new Error('CHAT_WEBHOOK_ALLOWED_ORIGINS inválido.') }
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS chat_webhook_settings (
        owner TEXT PRIMARY KEY, url TEXT NOT NULL, enabled INTEGER NOT NULL, last_attempt TEXT
      );
      CREATE TABLE IF NOT EXISTS chat_webhook_queue (
        id TEXT PRIMARY KEY, owner TEXT NOT NULL, body TEXT NOT NULL,
        attempts INTEGER NOT NULL DEFAULT 0, next_at INTEGER NOT NULL, expires_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS chat_webhook_due ON chat_webhook_queue(next_at);
      CREATE INDEX IF NOT EXISTS chat_webhook_owner ON chat_webhook_queue(owner);
    `)
  }

  get(owner: string) {
    const row = this.db.prepare(`SELECT url,enabled,last_attempt,
      (SELECT COUNT(*) FROM chat_webhook_queue WHERE owner=? AND expires_at>?) AS pending
      FROM chat_webhook_settings WHERE owner=?`).get(owner, Date.now(), owner) as SettingsRow | undefined
    return { enabled: !!row?.enabled, url: row?.url ?? '', pending: row?.pending ?? 0,
      lastAttempt: row?.last_attempt ? JSON.parse(row.last_attempt) as Attempt : null }
  }

  async validate(owner: string, { url, enabled }: WebhookSettings) {
    url = url.trim()
    if (!enabled && (!url || url === this.get(owner).url)) return url
    try {
      const parsed = checkUrl(url, this.allowedOrigins)
      if (!this.allowedOrigins.has(parsed.origin)) {
        // An unresolved host can be saved. Any subsequent connection still requires validated addresses.
        await addressesFor(parsed, this.allowedOrigins, AbortSignal.timeout(timeout)).catch(error => {
          if (error instanceof InvalidDestination) throw error
        })
      }
      return parsed.href
    } catch (error) {
      if (!(error instanceof InvalidDestination)) throw error
      const invalid = new ApiError(400, 'Indique um URL HTTPS público ou uma origem autorizada pelo servidor.')
      invalid.errorKey = 'chatWebhookInvalidUrl'
      throw invalid
    }
  }

  save(owner: string, { url, enabled }: WebhookSettings) {
    const cancelled = transaction(this.db, () => {
      const previous = this.get(owner)
      const changedUrl = previous.url !== url
      this.db.prepare(`INSERT INTO chat_webhook_settings(owner,url,enabled) VALUES (?,?,?)
        ON CONFLICT(owner) DO UPDATE SET url=excluded.url, enabled=excluded.enabled,
        last_attempt=CASE WHEN chat_webhook_settings.url=excluded.url THEN last_attempt ELSE NULL END`)
        .run(owner, url, Number(enabled))
      if (changedUrl || !enabled) this.db.prepare('DELETE FROM chat_webhook_queue WHERE owner=?').run(owner)
      return changedUrl || !enabled
    })
    if (cancelled) {
      for (const active of this.active.values()) if (active.owner === owner) active.controller.abort()
      this.wake()
    }
    return this.get(owner)
  }

  // Called within the transaction that inserts the chat message.
  enqueue(owner: string, message: WebhookMessage) {
    if (!this.db.prepare('SELECT 1 FROM chat_webhook_settings WHERE owner=? AND enabled=1').get(owner)) return false
    const id = randomUUID()
    const body = JSON.stringify({ type: 'chat.message.received', id, message })
    const now = Date.now()
    this.db.prepare('INSERT INTO chat_webhook_queue(id,owner,body,next_at,expires_at) VALUES (?,?,?,?,?)')
      .run(id, owner, body, now, now + lifetime)
    return true
  }

  wake(delay = 0) {
    if (this.closed) return
    clearTimeout(this.timer)
    this.timer = setTimeout(() => {
      try { this.process() } catch {
        console.error('Falha ao consultar a fila do webhook das conversas.')
        this.wake(1000)
      }
    }, delay).unref()
  }

  close() {
    this.closed = true
    clearTimeout(this.timer)
    for (const { controller } of this.active.values()) controller.abort()
  }

  private process() {
    const now = Date.now()
    const rows = this.db.prepare(`SELECT q.*, s.url FROM chat_webhook_queue q
      JOIN chat_webhook_settings s ON s.owner=q.owner AND s.enabled=1
      ORDER BY q.next_at, q.rowid LIMIT ?`).all(parallel * 2) as unknown as Delivery[]
    for (const delivery of rows) {
      if (this.active.has(delivery.id)) continue
      if (delivery.next_at > now) {
        this.wake(delivery.next_at - now)
        return
      }
      if (delivery.expires_at <= now) {
        this.db.prepare('DELETE FROM chat_webhook_queue WHERE id=?').run(delivery.id)
        continue
      }
      if (this.active.size >= parallel) return
      const controller = new AbortController()
      this.active.set(delivery.id, { owner: delivery.owner, controller })
      void this.deliver(delivery, controller.signal).then(() => {
        this.active.delete(delivery.id)
        this.wake()
      }, () => {
        this.active.delete(delivery.id)
        console.error('Falha ao guardar o resultado do webhook das conversas.')
        this.wake(1000)
      })
    }
    if (rows.length === parallel * 2 && this.active.size < parallel) this.wake()
  }

  private async deliver(delivery: Delivery, cancelled: AbortSignal) {
    const duration = Math.max(1, Math.min(timeout, delivery.expires_at - Date.now()))
    const deadline = AbortSignal.timeout(duration)
    const signal = AbortSignal.any([cancelled, deadline])
    let status: number | null = null
    let error: Attempt['error'] = null
    try { status = await post(delivery, this.allowedOrigins, signal) } catch (failure) {
      if (cancelled.aborted) return
      error = failure instanceof InvalidDestination ? 'destination' : deadline.aborted ? 'timeout' : 'network'
    }
    const delivered = status !== null && status >= 200 && status < 300
    const retry = error === 'network' || error === 'timeout' ||
      status === 408 || status === 429 || (status !== null && status >= 500 && status <= 599)
    const at = Date.now()
    const attempt: Attempt = { at, result: delivered ? 'delivered' : 'failed', status, error }
    await retryBusy(() => {
      if (cancelled.aborted) return
      transaction(this.db, () => {
        if (retry && at < delivery.expires_at) {
          const next = at + Math.min(5000 * 2 ** delivery.attempts, 3600000)
          this.db.prepare('UPDATE chat_webhook_queue SET attempts=attempts+1,next_at=? WHERE id=?')
            .run(Math.min(next, delivery.expires_at), delivery.id)
        } else {
          this.db.prepare('DELETE FROM chat_webhook_queue WHERE id=?').run(delivery.id)
        }
        this.db.prepare('UPDATE chat_webhook_settings SET last_attempt=? WHERE owner=?')
          .run(JSON.stringify(attempt), delivery.owner)
      })
    })
  }
}
