// Copyright (c) 2026 https://github.com/danielgarciabsb
import { randomUUID } from 'node:crypto'
import { lookup } from 'node:dns/promises'
import { addAbortListener } from 'node:events'
import { request as httpRequest } from 'node:http'
import { request as httpsRequest, type RequestOptions } from 'node:https'
import { BlockList, isIP } from 'node:net'
import type { DatabaseSync } from 'node:sqlite'
import { setTimeout as sleep } from 'node:timers/promises'
import type { ChatMessage } from './chat.ts'
import { isBusy, retryBusy, transaction } from './storage.ts'
import { ApiError, isStorageError, retryAfterDelay } from './resilience.ts'
import { WebhookCredentials, WebhookCredentialsUnavailable, webhookDeliveryMetadata, type WebhookDeliveryInput } from './chat-webhook-delivery.ts'

type WebhookMessage = Pick<ChatMessage, 'id' | 'chatJid' | 'sender' | 'timestamp' | 'type' | 'text' | 'mediaMime' | 'mediaName'>
type Delivery = {
  id: string, owner: string, url: string, body: string, config: string | null,
  attempts: number, next_at: number, expires_at: number
}
type ActiveDelivery = { owner: string, controller: AbortController, acknowledged: boolean }
type DeliveryResult = { status: number | null, error: 'network' | 'timeout' | 'destination' | 'credentials' | null }
type Attempt = DeliveryResult & { at: number, result: 'delivered' | 'failed' }
type QueueRow = Pick<Delivery, 'id' | 'attempts' | 'next_at' | 'expires_at'> & {
  message_type: WebhookMessage['type'], last_error: string | null
}
export type WebhookSettings = { url: string, enabled: boolean, delivery?: WebhookDeliveryInput }
type SettingsRow = { url: string, enabled: number, last_attempt: string | null, pending: number, config: string | null }

const lifetime = 24 * 60 * 60 * 1000
const timeout = 10000
const parallel = 4
export const webhookMaxUrl = 4096
const webhookEventIdPattern = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'
const queueCursorPattern = new RegExp(`^(\\d+):(${webhookEventIdPattern})$`)

function queueCursor(value: string) {
  const decoded = Buffer.from(value, 'base64url')
  const match = queueCursorPattern.exec(decoded.toString('utf8'))
  const expiresAt = Number(match?.[1])
  if (!match || decoded.toString('base64url') !== value || !Number.isSafeInteger(expiresAt) || expiresAt <= 0) {
    throw new ApiError(400, 'Cursor inválido.')
  }
  return { expiresAt, id: match[2] }
}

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

async function post(delivery: Delivery, allowedOrigins: Set<string>, headers: Record<string, string>, signal: AbortSignal) {
  const url = checkUrl(delivery.url, allowedOrigins)
  const addresses = await addressesFor(url, allowedOrigins, signal)
  signal.throwIfAborted()
  const request = url.protocol === 'https:' ? httpsRequest : httpRequest
  return new Promise<{ status: number, retryAfter?: string }>((resolve, reject) => {
    const options: RequestOptions & { autoSelectFamily: boolean } = {
      method: 'POST', signal, agent: false, autoSelectFamily: true, rejectUnauthorized: true,
      // Reuse the checked addresses while retaining the URL hostname for Host, SNI and TLS verification.
      lookup: (_host, options, done) => {
        if (options.all) done(null, addresses)
        else done(null, addresses[0].address, addresses[0].family)
      },
      headers: {
        ...headers,
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(delivery.body),
        'Idempotency-Key': delivery.id
      }
    }
    const req = request(url, options, res => {
      resolve({ status: res.statusCode!, retryAfter: res.headers['retry-after'] })
      res.destroy()
    })
    req.on('error', reject)
    req.end(delivery.body)
  })
}

export class ChatWebhook {
  private allowedOrigins: Set<string>
  private credentials: WebhookCredentials
  private active = new Map<string, ActiveDelivery>()
  private timer?: NodeJS.Timeout
  private closed = false

  constructor(private db: DatabaseSync, origins: readonly string[], databasePath: string) {
    this.credentials = new WebhookCredentials(databasePath)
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
      CREATE TABLE IF NOT EXISTS chat_webhook_delivery (
        owner TEXT PRIMARY KEY, config TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS chat_webhook_queue (
        id TEXT PRIMARY KEY, owner TEXT NOT NULL, body TEXT NOT NULL,
        attempts INTEGER NOT NULL DEFAULT 0, next_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, last_error TEXT
      );
      CREATE INDEX IF NOT EXISTS chat_webhook_due ON chat_webhook_queue(next_at);
      CREATE INDEX IF NOT EXISTS chat_webhook_owner_expiry ON chat_webhook_queue(owner,expires_at,id);
      CREATE INDEX IF NOT EXISTS chat_webhook_message
        ON chat_webhook_queue(owner,json_extract(body,'$.message.id'));
      DROP INDEX IF EXISTS chat_webhook_owner;
    `)
    if (!this.db.prepare('PRAGMA table_info(chat_webhook_queue)').all().some(column => column.name === 'last_error')) {
      this.db.exec('ALTER TABLE chat_webhook_queue ADD COLUMN last_error TEXT')
    }
  }

  get(owner: string) {
    const row = this.db.prepare(`SELECT s.url,s.enabled,s.last_attempt,d.config,
      (SELECT COUNT(*) FROM chat_webhook_queue WHERE owner=? AND expires_at>?) AS pending
      FROM chat_webhook_settings s LEFT JOIN chat_webhook_delivery d ON d.owner=s.owner
      WHERE s.owner=?`).get(owner, Date.now(), owner) as SettingsRow | undefined
    const delivery = webhookDeliveryMetadata(row?.config ?? null)
    return { enabled: !!row?.enabled, url: row?.url ?? '', pending: row?.pending ?? 0,
      lastAttempt: row?.last_attempt ? JSON.parse(row.last_attempt) as Attempt : null,
      ...(delivery && { delivery }) }
  }

  listQueue(owner: string, limit: number, after?: string) {
    const now = Date.now()
    const cursor = after === undefined ? { expiresAt: now, id: '' } : queueCursor(after)
    const { total } = this.db.prepare('SELECT COUNT(*) AS total FROM chat_webhook_queue WHERE owner=? AND expires_at>?')
      .get(owner, now) as { total: number }
    const rows = this.db.prepare(`SELECT id, attempts, next_at, expires_at, last_error,
      json_extract(body, '$.message.type') AS message_type FROM chat_webhook_queue
      WHERE owner=? AND expires_at>? AND (expires_at,id)>(?,?) ORDER BY expires_at,id LIMIT ?`)
      .all(owner, now, cursor.expiresAt, cursor.id, limit + 1) as unknown as QueueRow[]
    const items = rows.slice(0, limit).map(row => {
      const state = this.active.has(row.id) ? 'in_flight' : row.next_at > now ? 'waiting' : 'ready'
      return { id: row.id, messageType: row.message_type, state, attempts: row.attempts,
        nextAttemptAt: state === 'in_flight' ? null : row.next_at,
        lastError: row.last_error ? JSON.parse(row.last_error) as DeliveryResult : null }
    })
    const last = rows[limit - 1]
    return { total, items, next: rows.length > limit ? Buffer.from(`${last.expires_at}:${last.id}`).toString('base64url') : null }
  }

  cancelQueue(owner: string, id?: string) {
    const now = Date.now()
    const { changes } = id === undefined
      ? this.db.prepare('DELETE FROM chat_webhook_queue WHERE owner=? AND expires_at>?').run(owner, now)
      : this.db.prepare('DELETE FROM chat_webhook_queue WHERE owner=? AND id=? AND expires_at>?').run(owner, id, now)
    if (id !== undefined && !changes) throw new ApiError(404, 'Entrega pendente indisponível.')
    for (const [activeId, active] of this.active) {
      if (active.owner === owner && (id === undefined || activeId === id)) active.controller.abort()
    }
    this.wake()
    return { cancelled: Number(changes) }
  }

  retryDelivery(owner: string, id: string) {
    const nextAttemptAt = transaction(this.db, () => {
      const now = Date.now()
      const row = this.db.prepare('SELECT next_at FROM chat_webhook_queue WHERE owner=? AND id=? AND expires_at>?')
        .get(owner, id, now) as { next_at: number } | undefined
      if (!row) throw new ApiError(404, 'Entrega pendente indisponível.')
      if (this.active.has(id) || row.next_at <= now) throw new ApiError(409, 'A entrega já está pronta ou em curso.')
      this.db.prepare('UPDATE chat_webhook_queue SET next_at=? WHERE owner=? AND id=?').run(now, owner, id)
      return now
    })
    this.wake()
    return { nextAttemptAt }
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

  save(owner: string, { url, enabled, delivery }: WebhookSettings) {
    const { discardQueue, changedCredentials } = transaction(this.db, () => {
      const previous = this.db.prepare(`SELECT s.url, d.config FROM chat_webhook_settings s
        LEFT JOIN chat_webhook_delivery d ON d.owner=s.owner WHERE s.owner=?`).get(owner) as
        Pick<SettingsRow, 'url' | 'config'> | undefined
      const previousConfig = previous?.config ?? null
      const config = this.credentials.save(owner, previous?.url ?? '', url, previousConfig, delivery)
      const changedUrl = (previous?.url ?? '') !== url
      const discardQueue = changedUrl || !enabled
      const changedCredentials = config !== previousConfig
      this.db.prepare(`INSERT INTO chat_webhook_settings(owner,url,enabled) VALUES (?,?,?)
        ON CONFLICT(owner) DO UPDATE SET url=excluded.url, enabled=excluded.enabled,
        last_attempt=CASE WHEN chat_webhook_settings.url=excluded.url THEN last_attempt ELSE NULL END`)
        .run(owner, url, Number(enabled))
      if (config !== null && changedCredentials) {
        this.db.prepare(`INSERT INTO chat_webhook_delivery(owner,config) VALUES (?,?)
          ON CONFLICT(owner) DO UPDATE SET config=excluded.config`).run(owner, config)
      }
      if (discardQueue) this.db.prepare('DELETE FROM chat_webhook_queue WHERE owner=?').run(owner)
      return { discardQueue, changedCredentials }
    })
    if (discardQueue || changedCredentials) {
      for (const active of this.active.values()) {
        if (active.owner === owner && (discardQueue || !active.acknowledged)) active.controller.abort()
      }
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

  redactMessage(owner: string, jid: string, id: string) {
    const updated = this.db.prepare(`UPDATE chat_webhook_queue
      SET body=json_set(body,'$.message.text','','$.message.mediaMime',NULL,'$.message.mediaName',NULL)
      WHERE owner=? AND json_extract(body,'$.message.id')=? AND (
        json_extract(body,'$.message.chatJid')=? OR json_extract(body,'$.message.chatJid') IN (
          SELECT jid FROM chat_aliases WHERE owner=? AND canonical=?
        )
      ) AND (json_extract(body,'$.message.text')<>'' OR json_extract(body,'$.message.mediaMime') IS NOT NULL
        OR json_extract(body,'$.message.mediaName') IS NOT NULL)
      RETURNING id`).all(owner, id, jid, owner, jid)
    return () => {
      for (const { id } of updated) {
        const active = this.active.get(String(id))
        if (active && !active.acknowledged) active.controller.abort()
      }
    }
  }

  removeMessages(owner: string, jid?: string, id?: string) {
    const conditions = ['owner=?']
    const args: string[] = [owner]
    if (jid !== undefined) {
      conditions.push(`(json_extract(body,'$.message.chatJid')=? OR json_extract(body,'$.message.chatJid') IN (
        SELECT jid FROM chat_aliases WHERE owner=? AND canonical=?
      ))`)
      args.push(jid, owner, jid)
    }
    if (id !== undefined) {
      conditions.push("json_extract(body,'$.message.id')=?")
      args.push(id)
    }
    const where = conditions.join(' AND ')
    const ids = new Set((this.db.prepare(`SELECT id FROM chat_webhook_queue WHERE ${where}`).all(...args) as { id: string }[])
      .map(row => String(row.id)))
    if (!ids.size) return 0
    const { changes } = this.db.prepare(`DELETE FROM chat_webhook_queue WHERE ${where}`).run(...args)
    for (const [activeId, active] of this.active) {
      if (active.owner === owner && ids.has(activeId)) active.controller.abort()
    }
    this.wake()
    return Number(changes)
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
    const rows = this.db.prepare(`SELECT q.id,q.owner,q.body,q.attempts,q.next_at,q.expires_at,s.url,d.config FROM chat_webhook_queue q
      JOIN chat_webhook_settings s ON s.owner=q.owner AND s.enabled=1
      LEFT JOIN chat_webhook_delivery d ON d.owner=q.owner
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
      const active = { owner: delivery.owner, controller: new AbortController(), acknowledged: false }
      this.active.set(delivery.id, active)
      void this.deliver(delivery, active).then(() => {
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

  private async deliver(delivery: Delivery, active: ActiveDelivery) {
    const cancelled = active.controller.signal
    const duration = Math.max(1, Math.min(timeout, delivery.expires_at - Date.now()))
    const deadline = AbortSignal.timeout(duration)
    const signal = AbortSignal.any([cancelled, deadline])
    let status: number | null = null
    let retryAfter: string | undefined
    let error: Attempt['error'] = null
    try {
      const headers = this.credentials.headers(delivery.owner, delivery.url, delivery.config)
      const response = await post(delivery, this.allowedOrigins, headers, signal)
      status = response.status
      retryAfter = response.retryAfter
    } catch (failure) {
      if (cancelled.aborted) return
      error = failure instanceof WebhookCredentialsUnavailable ? 'credentials'
        : failure instanceof InvalidDestination ? 'destination' : deadline.aborted ? 'timeout' : 'network'
    }
    const delivered = status !== null && status >= 200 && status < 300
    active.acknowledged = delivered
    const retry = error === 'network' || error === 'timeout' ||
      status === 408 || status === 429 || (status !== null && status >= 500 && status <= 599)
    const at = Date.now()
    const attempt: Attempt = { at, result: delivered ? 'delivered' : 'failed', status, error }
    const persist = () => {
      if (cancelled.aborted) return
      transaction(this.db, () => {
        if (retry && at < delivery.expires_at) {
          const backoff = Math.min(5000 * 2 ** delivery.attempts, 3600000)
          const next = at + Math.max(backoff, retryAfterDelay(retryAfter, at))
          this.db.prepare('UPDATE chat_webhook_queue SET attempts=attempts+1,next_at=?,last_error=? WHERE id=?')
            .run(Math.min(next, delivery.expires_at), JSON.stringify({ status, error }), delivery.id)
        } else {
          this.db.prepare('DELETE FROM chat_webhook_queue WHERE id=?').run(delivery.id)
        }
        this.db.prepare(`UPDATE chat_webhook_settings SET last_attempt=?
          WHERE owner=? AND (last_attempt IS NULL OR json_extract(last_attempt,'$.at')<=?)`)
          .run(JSON.stringify(attempt), delivery.owner, at)
      })
    }
    // O resultado HTTP já é conhecido. Repetir apenas a gravação local.
    let logged = false
    while (!cancelled.aborted) {
      try {
        await retryBusy(persist)
        return
      } catch (failure) {
        if (!isStorageError(failure)) throw failure
        if (!logged && !isBusy(failure)) {
          logged = true
          console.error('Falha ao guardar o resultado do webhook das conversas.')
        }
        await sleep(1000, undefined, { signal: cancelled, ref: false }).catch(() => {})
      }
    }
  }
}
