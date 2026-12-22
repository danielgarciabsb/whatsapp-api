import { setTimeout as sleep } from 'node:timers/promises'
import type { Settings } from './config.ts'
import type { WhatsApp } from './whatsapp.ts'

export class ApiError extends Error {
  constructor(public statusCode: number, message: string, public retryAfter?: number) {
    super(message)
  }
}

export type Account = ReturnType<WhatsApp['account']>
export const timeoutError = () => new ApiError(504, 'Tempo de espera esgotado.')
export const unavailable = () => new ApiError(503, 'Serviço temporariamente indisponível.')

export function bounded<T>(work: () => Promise<T>, ms: number, signal: AbortSignal): Promise<T> {
  if (ms <= 0) return Promise.reject(timeoutError())
  if (signal.aborted) return Promise.reject(unavailable())
  let cleanup: () => void
  return new Promise<T>((resolve, reject) => {
    const abort = () => reject(unavailable())
    const timer = setTimeout(() => reject(timeoutError()), ms)
    signal.addEventListener('abort', abort, { once: true })
    try { Promise.resolve(work()).then(resolve, reject) } catch (error) { reject(error) }
    cleanup = () => {
      signal.removeEventListener('abort', abort)
      clearTimeout(timer)
    }
  }).finally(() => cleanup())
}

function classify(error: unknown) {
  const e = error as { statusCode?: number, output?: { statusCode?: number, headers?: Record<string, string> },
    response?: { status?: number, headers?: Record<string, string> }, retryAfter?: number }
  const code = e?.statusCode ?? e?.output?.statusCode ?? e?.response?.status
  const headers = e?.output?.headers ?? e?.response?.headers
  const hint = e?.retryAfter ?? headers?.['retry-after'] ?? headers?.['Retry-After']
  const wait = hint == null ? 0 : Number.isFinite(Number(hint))
    ? Number(hint) * 1000 : Date.parse(String(hint)) - Date.now()
  return { transient: !code || code >= 500 || code === 408 || code === 429, wait: Math.max(0, wait || 0) }
}

export class Gateway {
  private owner?: string
  private failures = { read: 0, send: 0 }
  private until = 0
  private probing = false
  private epoch = 0
  private reads = new WeakMap<AbortSignal, Map<string, Promise<unknown>>>()
  retries = 0

  constructor(private config: Settings) {}

  select(owner: string) {
    if (owner === this.owner) return
    this.owner = owner
    this.reset()
  }

  clearSession() {
    this.owner = undefined
    this.reset()
  }

  private reset() {
    this.epoch++
    this.failures = { read: 0, send: 0 }
    this.until = 0
    this.probing = false
  }

  get state() { return !this.until ? 'closed' : this.until > Date.now() ? 'open' : 'half_open' }
  get delay() { return this.probing ? 100 : Math.max(0, this.until - Date.now()) }

  shared<T>(account: Account, key: string, work: () => Promise<T>) {
    let calls = this.reads.get(account.signal)
    if (!calls) this.reads.set(account.signal, calls = new Map())
    const previous = calls.get(key)
    if (previous) return previous as Promise<T>
    const call = this.call(account, 'read', work, Date.now() + this.config.timeout).finally(() => calls.delete(key))
    calls.set(key, call)
    return call
  }

  async call<T>(account: Account, kind: 'read' | 'send', work: () => Promise<T>, deadline = Infinity): Promise<T> {
    const { signal } = account
    if (signal.aborted) throw unavailable()
    this.select(account.owner)
    const config = this.config
    for (let attempt = 0; ; attempt++) {
      if (signal.aborted || this.owner !== account.owner) throw unavailable()
      if (Date.now() >= deadline) throw timeoutError()
      if (this.delay) throw new ApiError(503, 'Circuito suspenso.', Math.ceil(this.delay / 1000))
      const probe = this.state === 'half_open'
      this.probing = probe
      const epoch = this.epoch
      try {
        const result = await bounded(work, Math.min(config.timeout, deadline - Date.now()), signal)
        if (signal.aborted) throw unavailable()
        if (epoch === this.epoch) {
          if (probe) this.reset()
          else this.failures[kind] = 0
        }
        return result
      } catch (error) {
        const { transient, wait } = classify(error)
        if (epoch !== this.epoch || signal.aborted) {
          if (epoch === this.epoch) this.probing = false
          throw error
        }
        if (!transient) {
          if (probe) this.reset()
          else this.failures[kind] = 0
          throw error
        }
        const open = ++this.failures[kind] >= config.threshold || probe
        if (open || wait) {
          this.until = Date.now() + Math.max(wait, open ? config.cooldown : 0)
          this.epoch++
          this.probing = false
          if (wait && kind === 'read') throw new ApiError(503, 'Serviço em pausa.', Math.ceil(this.delay / 1000))
          throw error
        }
        if (kind === 'send' || attempt >= config.retries) throw error
        const delay = Math.min(config.backoff * 2 ** attempt * (1 + Math.random() / 4), 2147483647)
        if (Date.now() + delay >= deadline) throw timeoutError()
        await sleep(delay, undefined, { signal }).catch(() => { throw unavailable() })
        this.retries++
      }
    }
  }
}
