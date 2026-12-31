// Copyright (c) 2026 https://github.com/danielgarciabsb
import { setTimeout as sleep } from 'node:timers/promises'
import type { Settings } from './config.ts'
import type { WhatsApp } from './whatsapp.ts'

export class ApiError extends Error {
  errorKey?: string
  submission?: 'not_submitted' | 'unknown'
  total?: number
  local?: boolean
  sessionChanged?: boolean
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
    const abort = () => reject(signal.reason instanceof ApiError ? signal.reason : unavailable())
    const timer = setTimeout(() => reject(timeoutError()), ms)
    signal.addEventListener('abort', abort, { once: true })
    try { Promise.resolve(work()).then(resolve, reject) } catch (error) { reject(error) }
    cleanup = () => {
      signal.removeEventListener('abort', abort)
      clearTimeout(timer)
    }
  }).finally(() => cleanup())
}

export function retryAfterDelay(hint: string | number | undefined, now = Date.now()) {
  if (hint == null) return 0
  const value = String(hint).trim()
  if (/^[0-9]+$/.test(value)) {
    const ms = Number(value) * 1000
    return Number.isSafeInteger(now + ms) ? ms : 0
  }
  // Date.parse também aceita entradas que não são datas HTTP, como "1.2".
  if (!/^(?:[a-z]{3,9}, .+ GMT|[a-z]{3} [a-z]{3} [ 0-9]\d \d\d:\d\d:\d\d \d{4})$/i.test(value)) return 0
  const deadline = Date.parse(value)
  return deadline > now ? deadline - now : 0
}

type ResponseHeaders = Headers | Record<string, string>

function classify(error: unknown) {
  const e = error as { statusCode?: number, output?: { statusCode?: number, headers?: ResponseHeaders },
    response?: { status?: number, headers?: ResponseHeaders }, retryAfter?: number }
  const code = e?.statusCode ?? e?.output?.statusCode ?? e?.response?.status
  const headers = e?.output?.headers ?? e?.response?.headers
  const hint = e?.retryAfter ?? (headers instanceof Headers ? headers.get('retry-after') ?? undefined
    : Object.entries(headers ?? {}).find(([name]) => name.toLowerCase() === 'retry-after')?.[1])
  return { transient: !code || code >= 500 || code === 408 || code === 429, wait: retryAfterDelay(hint) }
}

export function isStorageError(error: unknown) {
  return (error as NodeJS.ErrnoException)?.code?.startsWith('ERR_SQLITE')
}

class Circuit {
  failures = 0
  probing = false
  epoch = 0
  transitions = 0
  private until = 0
  private previous = 'closed'

  get state() {
    const current = !this.until ? 'closed' : this.until > Date.now() ? 'open' : 'half_open'
    if (this.previous !== current) this.transitions++
    this.previous = current
    return current
  }

  get delay() { return this.probing ? 100 : Math.max(0, this.until - Date.now()) }

  reset(until = 0) {
    this.epoch++
    this.failures = 0
    this.probing = false
    this.until = until
    void this.state
  }
}

export class Gateway {
  private owner?: string
  readonly circuits = { read: new Circuit(), send: new Circuit() }
  private reads = new WeakMap<AbortSignal, Map<string, Promise<unknown>>>()
  retries = 0

  pendingReads = 0
  blocked = { read: 0, send: 0 }

  constructor(private config: Settings, private changed: () => void) {}

  get full() { return this.pendingReads >= this.config.readConcurrency }
  get stalled() {
    return this.blocked.read >= this.config.readConcurrency || this.blocked.send >= this.config.concurrency
  }

  private external(kind: 'read' | 'send', error: unknown) {
    if (error instanceof ApiError || isStorageError(error)) return error
    return new ApiError(502, kind === 'read'
      ? 'Falha ao consultar o WhatsApp.'
      : 'Falha ao comunicar com o WhatsApp. Confirme o resultado antes de repetir.')
  }

  // O prazo limita a espera local. Só o socket pode libertar a operação externa.
  private async observe<T>(kind: 'read' | 'send', work: () => Promise<T>, ms: number,
    signal: AbortSignal, connection: AbortSignal) {
    let pending = false
    let blocked = false
    const release = () => {
      if (!pending) return
      pending = false
      connection.removeEventListener('abort', release)
      if (kind === 'read') this.pendingReads--
      if (blocked) this.blocked[kind]--
      if (blocked || kind === 'read') this.changed()
    }
    try {
      return await bounded(() => {
        const operation = Promise.resolve(work())
        pending = true
        if (kind === 'read') this.pendingReads++
        if (connection.aborted) release()
        else connection.addEventListener('abort', release, { once: true })
        void operation.then(release, release)
        return operation
      }, ms, signal)
    } finally {
      if (pending) {
        blocked = true
        this.blocked[kind]++
        this.changed()
      }
    }
  }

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
    this.circuits.read.reset()
    this.circuits.send.reset()
  }

  get state() {
    const states = [this.circuits.read.state, this.circuits.send.state]
    return states.includes('open') ? 'open' : states.includes('half_open') ? 'half_open' : 'closed'
  }

  get delay() { return Math.max(this.circuits.read.delay, this.circuits.send.delay) }

  shared<T>(account: Account, key: string, work: () => Promise<T>) {
    let calls = this.reads.get(account.signal)
    if (!calls) this.reads.set(account.signal, calls = new Map())
    const previous = calls.get(key)
    if (previous) return previous as Promise<T>
    const call = this.call(account, 'read', work, Date.now() + this.config.timeout).finally(() => calls.delete(key))
    calls.set(key, call)
    return call
  }

  async call<T>(account: Account, kind: 'read' | 'send', work: () => Promise<T>, deadline = Infinity, connection = account.signal): Promise<T> {
    const { signal } = account
    if (signal.aborted) throw unavailable()
    this.select(account.owner)
    const config = this.config
    const circuit = this.circuits[kind]
    for (let attempt = 0; ; attempt++) {
      if (signal.aborted || this.owner !== account.owner) throw unavailable()
      if (Date.now() >= deadline) throw timeoutError()
      if (circuit.delay) throw new ApiError(503, 'Circuito suspenso.', Math.ceil(circuit.delay / 1000))
      if (kind === 'read' && this.full) throw new ApiError(503, 'Consultas ocupadas.', 1)
      const probe = circuit.state === 'half_open'
      circuit.probing = probe
      const epoch = circuit.epoch
      try {
        const result = await this.observe(kind, work, Math.min(config.timeout, deadline - Date.now()), signal, connection)
        if (signal.aborted) throw unavailable()
        if (epoch === circuit.epoch) {
          if (probe) circuit.reset()
          else circuit.failures = 0
        }
        return result
      } catch (error) {
        if (error instanceof ApiError && error.local) {
          if (epoch === circuit.epoch) circuit.probing = false
          throw error
        }
        const { transient, wait } = classify(error)
        const expired = signal.aborted && signal.reason instanceof ApiError && signal.reason.statusCode === 504
        if (epoch !== circuit.epoch || (signal.aborted && !expired) || isStorageError(error)) {
          if (epoch === circuit.epoch) circuit.probing = false
          throw this.external(kind, error)
        }
        if (!transient) {
          if (probe) circuit.reset()
          else circuit.failures = 0
          throw this.external(kind, error)
        }
        const open = ++circuit.failures >= config.threshold || probe
        if (open || wait) {
          circuit.reset(Date.now() + Math.max(wait, open ? config.cooldown : 0))
          if (wait && kind === 'read') throw new ApiError(503, 'Serviço em pausa.', Math.ceil(circuit.delay / 1000))
          throw this.external(kind, error)
        }
        if (kind === 'send' || expired || this.full || attempt >= config.retries) throw this.external(kind, error)
        const delay = Math.min(config.backoff * 2 ** attempt * (1 + Math.random() / 4), 2147483647)
        if (Date.now() + delay >= deadline) throw timeoutError()
        await sleep(delay, undefined, { signal }).catch(() => { throw unavailable() })
        this.retries++
      }
    }
  }
}
