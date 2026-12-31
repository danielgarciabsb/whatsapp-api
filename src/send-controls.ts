// Copyright (c) 2026 https://github.com/danielgarciabsb
import { createHash } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { Temporal } from '@js-temporal/polyfill'
import { dailyRanges, serializeWindow, validWindow, type Settings, type SendWindow } from './config.ts'
import { ApiError } from './resilience.ts'

const hour = 3600000
const day = 24 * hour
const duplicate = () => new ApiError(409, 'Envio repetido. Confira o histórico antes de voltar a enviar.')
export const restricted = () => new ApiError(409, 'Envios suspensos. Verifique a conta em Configurações.')
export class OutsideWindow extends ApiError {
  constructor(until: number, now = Date.now()) {
    super(429, 'Fora do horário de envio.', Math.max(1, Math.ceil((until - now) / 1000)))
    this.local = true
  }
}
export type Limits = { intervalMs: number, hourly: number, daily: number, sendWindow?: SendWindow, duplicateAlert?: boolean, partialChannelSend?: boolean }

export type ControlAction = 'pause' | 'resume' | 'cancel'

export class SendControls {
  constructor(private db: DatabaseSync, private config: Settings) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS send_limits (
        owner TEXT PRIMARY KEY, interval_ms INTEGER NOT NULL, hourly INTEGER NOT NULL, daily INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS send_holds (owner TEXT PRIMARY KEY, until_ms INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS send_usage (
        owner TEXT NOT NULL, started INTEGER NOT NULL, recipient_hash TEXT NOT NULL, fingerprint TEXT
      );
      CREATE INDEX IF NOT EXISTS usage_time ON send_usage(owner,started);
      CREATE INDEX IF NOT EXISTS usage_duplicate ON send_usage(owner,recipient_hash,fingerprint,started);
    `)
    const columns = db.prepare('PRAGMA table_info(send_limits)').all().map(column => column.name)
    if (!columns.includes('interval_enabled')) {
      db.exec('ALTER TABLE send_limits ADD COLUMN interval_enabled INTEGER NOT NULL DEFAULT 1')
    }
    if (!columns.includes('send_window')) {
      db.exec('ALTER TABLE send_limits ADD COLUMN send_window TEXT')
    }
    if (!columns.includes('partial_channel_send')) {
      db.exec('ALTER TABLE send_limits ADD COLUMN partial_channel_send INTEGER NOT NULL DEFAULT 0')
    }
    if (!columns.includes('duplicate_alert')) {
      db.exec('ALTER TABLE send_limits ADD COLUMN duplicate_alert INTEGER NOT NULL DEFAULT 0')
    }
  }

  limits(owner: string) {
    const row = this.db.prepare('SELECT * FROM send_limits WHERE owner=?').get(owner)
    return {
      intervalEnabled: row?.interval_enabled !== 0,
      intervalMs: row ? Number(row.interval_ms) : this.config.interval,
      hourly: row ? Number(row.hourly) : this.config.hourly,
      daily: row ? Number(row.daily) : this.config.daily,
      sendWindow: row?.send_window ? JSON.parse(String(row.send_window)) as SendWindow : this.config.sendWindow,
      partialChannelSend: row?.partial_channel_send === 1,
      duplicateAlert: Number(row?.duplicate_alert ?? 0) === 1
    }
  }

  save(owner: string, { intervalMs, hourly, daily, sendWindow, duplicateAlert, partialChannelSend }: Partial<Limits>) {
    if (sendWindow && !validWindow(sendWindow)) throw new ApiError(400, 'Horário de envio inválido.')
    const current = this.limits(owner)
    this.db.prepare(`INSERT INTO send_limits(owner,interval_ms,hourly,daily,send_window,duplicate_alert,partial_channel_send) VALUES (?,?,?,?,?,?,?)
      ON CONFLICT(owner) DO UPDATE SET interval_ms=excluded.interval_ms,hourly=excluded.hourly,
        daily=excluded.daily,send_window=coalesce(excluded.send_window,send_limits.send_window),
        duplicate_alert=excluded.duplicate_alert,partial_channel_send=excluded.partial_channel_send`)
      .run(owner, intervalMs ?? current.intervalMs, hourly ?? current.hourly, daily ?? current.daily,
        sendWindow ? serializeWindow(sendWindow) : null,
        Number(duplicateAlert ?? current.duplicateAlert), Number(partialChannelSend ?? current.partialChannelSend))
  }

  setIntervalEnabled(owner: string, enabled: boolean) {
    this.db.prepare(`INSERT INTO send_limits(owner,interval_ms,hourly,daily,interval_enabled) VALUES (?,?,?,?,?)
      ON CONFLICT(owner) DO UPDATE SET interval_enabled=excluded.interval_enabled`)
      .run(owner, this.config.interval, this.config.hourly, this.config.daily, Number(enabled))
  }

  static effectiveInterval(limits: { intervalMs: number, intervalEnabled: boolean }) {
    return limits.intervalEnabled ? limits.intervalMs : 0
  }

  static nextAllowed(at: number, window: SendWindow): number {
    if (!window.enabled) return at
    const { days, timeZone } = window
    const ranges = dailyRanges(window)
    let local = Temporal.Instant.fromEpochMilliseconds(at).toZonedDateTimeISO(timeZone)
    for (;;) {
      const minute = local.hour * 60 + local.minute
      const today = days.includes(local.dayOfWeek)
      const yesterday = days.includes(local.dayOfWeek === 1 ? 7 : local.dayOfWeek - 1)
      // A parte depois da meia-noite pertence ao dia de abertura.
      if (today && ranges.some(([start, end]) => minute >= start && minute < end) ||
          yesterday && minute + 1440 < ranges.at(-1)![1]) return local.epochMilliseconds

      const later = today && ranges.find(([start]) => start > minute)
      const start = later ? later[0] : ranges[0][0]
      let ahead = later ? 0 : 1
      while (!days.includes((local.dayOfWeek - 1 + ahead) % 7 + 1)) ahead++
      // Avançar até à abertura ou à primeira mudança de fuso. Reavaliar no
      // instante da mudança também cobre horas repetidas e inexistentes.
      const delta = ((ahead * 1440 + start - minute) * 60 - local.second) * 1000 - local.millisecond
      const candidate = local.add({ milliseconds: delta })
      local = candidate.offset === local.offset ? candidate : local.getTimeZoneTransition('next')!
    }
  }

  // Entre mudanças de fuso, cada horário repete-se exatamente a cada sete dias.
  // Intersetar intervalos absolutos e recomeçar no instante da mudança cobre
  // tanto horas repetidas como horas inexistentes.
  static nextCommon(at: number, windows: SendWindow[]): number {
    const active = windows.filter(win => win.enabled)
    if (!active.length) return at
    if (active.length === 1) return this.nextAllowed(at, active[0])
    const horizon = at + 400 * day
    while (at < horizon) {
      const instant = Temporal.Instant.fromEpochMilliseconds(at)
      const zones = new Map<string, Temporal.ZonedDateTime>()
      let common = [[at, at + 7 * day]]
      for (const win of active) {
        const local = zones.get(win.timeZone) ?? instant.toZonedDateTimeISO(win.timeZone)
        zones.set(win.timeZone, local)
        const midnight = at - local.hour * hour - local.minute * 60000 - local.second * 1000 - local.millisecond
        const ranges = dailyRanges(win)
        const overlap: number[][] = []
        let index = 0
        for (let d = -1; d <= 7 && index < common.length; d++) {
          if (!win.days.includes((local.dayOfWeek + d + 6) % 7 + 1)) continue
          const date = midnight + d * day
          for (const [start, end] of ranges) {
            const from = date + start * 60000
            const to = date + end * 60000
            while (index < common.length && common[index][0] < to) {
              const [left, right] = common[index]
              if (right > from) overlap.push([Math.max(left, from), Math.min(right, to)])
              if (right > to) break
              index++
            }
          }
        }
        common = overlap
        if (!common.length) break
      }
      const candidate = common[0]?.[0] ?? Infinity
      if (candidate === at) return at
      if (!common.length && zones.size === 1) return Infinity
      let transition = Infinity
      for (const local of zones.values()) {
        transition = Math.min(transition, local.getTimeZoneTransition('next')?.epochMilliseconds ?? Infinity)
      }
      if (candidate < transition) return candidate
      at = transition
    }
    return Infinity
  }

  // Carregar cada canal usado uma vez por ciclo, com as origens atuais da tarefa.
  schedule(owner: string, global = this.limits(owner).sendWindow) {
    const query = this.db.prepare('SELECT send_window FROM channels WHERE owner=? AND id=?')
    const windows = new Map<string, SendWindow | null>()
    const cache = new Map<string, { from: number, next: number, applicable: SendWindow[] }>()
    return (at: number, origins: string) => {
      let entry = cache.get(origins)
      if (!entry) {
        const applicable = [global]
        for (const id of JSON.parse(origins) as string[]) {
          if (!windows.has(id)) {
            const raw = query.get(owner, id)?.send_window
            windows.set(id, raw ? JSON.parse(String(raw)) : null)
          }
          const win = windows.get(id)
          if (win?.enabled) applicable.push(win)
        }
        entry = { from: Infinity, next: -Infinity, applicable }
        cache.set(origins, entry)
      }
      if (at < entry.from || at > entry.next) {
        entry.from = at
        entry.next = SendControls.nextCommon(at, entry.applicable)
      }
      return entry.next
    }
  }

  hold(owner: string) {
    return this.db.prepare('SELECT until_ms FROM send_holds WHERE owner=?').get(owner)
  }

  block(owner: string, until: number) {
    this.db.prepare(`INSERT INTO send_holds VALUES (?,?) ON CONFLICT(owner) DO UPDATE
      SET until_ms=max(until_ms,excluded.until_ms)`).run(owner, until)
  }

  checkRelease(owner: string) {
    if (Number(this.hold(owner)?.until_ms) > Date.now()) throw restricted()
  }

  release(owner: string) {
    this.checkRelease(owner)
    this.db.prepare('DELETE FROM send_holds WHERE owner=?').run(owner)
  }

  // O registo persiste antes da chamada. Durante a execução, incluir também
  // o tempo da confirmação da transação SQLite no intervalo entre chamadas.
  private latest?: { owner: string, time: number }

  submitted(owner: string) {
    this.latest = { owner, time: Date.now() }
  }

  private submittedUntil(owner: string, intervalMs: number) {
    return this.latest?.owner === owner ? this.latest.time + intervalMs : 0
  }

  // A tentativa N mais recente liberta uma vaga quando sai da janela móvel.
  // O índice evita carregar todo o dia de atividade em cada passagem da fila.
  availability(owner: string, limits = this.limits(owner), now = Date.now()) {
    const query = this.db.prepare('SELECT started FROM send_usage WHERE owner=? ORDER BY started DESC LIMIT 1 OFFSET ?')
    const after = (n: number, duration: number) => {
      const row = query.get(owner, n - 1)
      return row ? Number(row.started) + duration : 0
    }
    const intervalMs = SendControls.effectiveInterval(limits)
    const interval = Math.max(after(1, intervalMs), this.submittedUntil(owner, intervalMs))
    const hourly = after(limits.hourly, hour)
    const daily = after(limits.daily, day)
    const at = SendControls.nextAllowed(Math.max(now, interval, hourly, daily),
      limits.sendWindow ?? this.config.sendWindow)
    return { at, hourly, daily }
  }

  // Previsão isolada. As vagas simuladas nunca alteram os contadores reais.
  projection(owner: string, now: number) {
    const limits = this.limits(owner)
    const intervalMs = SendControls.effectiveInterval(limits)
    const { hourly, daily, sendWindow } = limits
    const submittedUntil = this.submittedUntil(owner, intervalMs)
    const starts = this.db.prepare('SELECT started FROM send_usage WHERE owner=? AND started>? ORDER BY started')
      .all(owner, now - Math.max(day, intervalMs)).map(row => Number(row.started))
    return (earliest: number, commit = true) => {
      const after = (n: number, duration: number) => starts.length < n ? 0 : starts[starts.length - n] + duration
      const next = SendControls.nextAllowed(
        Math.max(earliest, submittedUntil, after(1, intervalMs), after(hourly, hour), after(daily, day)), sendWindow)
      if (commit) starts.push(next)
      return next
    }
  }

  private usage(owner: string, at: number) {
    const row = this.db.prepare(`SELECT count(*) AS dailyUsed,count(*) FILTER (WHERE started>?) AS hourlyUsed
      FROM send_usage WHERE owner=? AND started>?`).get(at - hour, owner, at - day)!
    return { hourlyUsed: Number(row.hourlyUsed), dailyUsed: Number(row.dailyUsed) }
  }

  status(owner: string) {
    const now = Date.now()
    const limits = this.limits(owner)
    const hold = this.hold(owner)
    const ahead = this.db.prepare(`SELECT count(*) AS n FROM tasks WHERE owner=? AND phase<>'submitting'
      AND paused_at IS NULL AND (scheduled IS NULL OR scheduled<=?)`).get(owner, now)!
    return { ...limits, scheduleLimit: this.config.accountSends, queueCapacity: this.config.capacity,
      batchLimit: this.config.batchSize, ...this.usage(owner, now), pending: Number(ahead.n),
      waitMs: Math.max(0, this.availability(owner, limits, now).at - now),
      restricted: !!hold, until: hold?.until_ms ? new Date(Number(hold.until_ms)).toISOString() : null }
  }

  private checkQuota(limits: Limits, hourly: number, daily: number) {
    if (hourly > limits.hourly || daily > limits.daily) {
      throw new ApiError(429, 'Limite de destinatários por hora ou dia excedido. Consulte Configurações.')
    }
  }

  private recipientHash(to: string) {
    return createHash('sha256').update(to).digest('hex')
  }

  // Dentro da transação de admissão, depois de resolver a lista e o modelo.
  admit(owner: string, recipients: string[], at: number, fingerprint: string, allowDuplicate = false, editingId?: string) {
    if (this.hold(owner)) throw restricted()
    const limits = this.limits(owner)
    const targets = new Set(recipients)
    if (limits.duplicateAlert && !allowDuplicate) {
      const pending = this.db.prepare(`SELECT id,recipient,fingerprint,coalesce(scheduled,?) AS due FROM tasks
        WHERE owner=? AND phase<>'submitting' AND (scheduled IS NULL OR scheduled<?)`).all(Date.now(), owner, at + day)
      for (const task of pending) {
        if (task.id === editingId) continue
        const distance = Math.abs(Math.max(Date.now(), Number(task.due)) - at)
        if (distance < this.config.duplicateWindow && task.fingerprint === fingerprint && targets.has(String(task.recipient))) throw duplicate()
      }
    }
    if (limits.duplicateAlert && !allowDuplicate && this.config.duplicateWindow) {
      const recent = this.db.prepare('SELECT 1 FROM send_usage WHERE owner=? AND recipient_hash=? AND fingerprint=? AND started>?')
      for (const to of targets) {
        if (recent.get(owner, this.recipientHash(to), fingerprint, at - this.config.duplicateWindow)) throw duplicate()
      }
    }
    return limits
  }

  // A tentativa conta mesmo quando se perde a resposta do WhatsApp.
  record(owner: string, to: string, fingerprint: string | null, origins = '[]', allowDuplicate = false) {
    if (this.hold(owner)) throw restricted()
    const now = Date.now()
    const limits = this.limits(owner)
    const until = origins === '[]' ? SendControls.nextAllowed(now, limits.sendWindow) : this.schedule(owner, limits.sendWindow)(now, origins)
    if (until > now) throw new OutsideWindow(until, now)
    const { hourlyUsed, dailyUsed } = this.usage(owner, now)
    this.checkQuota(limits, hourlyUsed + 1, dailyUsed + 1)
    const recipient = this.recipientHash(to)
    if (limits.duplicateAlert && !allowDuplicate && this.config.duplicateWindow && this.db.prepare(`SELECT 1 FROM send_usage WHERE owner=? AND
        recipient_hash=? AND fingerprint=? AND started>?`).get(owner, recipient, fingerprint, now - this.config.duplicateWindow)) throw duplicate()
    this.db.prepare('DELETE FROM send_usage WHERE owner=? AND started<=?').run(owner, now - day)
    this.db.prepare('INSERT INTO send_usage VALUES (?,?,?,?)').run(owner, now, recipient, fingerprint)
  }
}
