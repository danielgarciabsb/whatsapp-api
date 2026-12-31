// Copyright (c) 2026 https://github.com/danielgarciabsb
function integer(key: string, fallback: number, min = 1) {
  const raw = process.env[key]
  if (raw !== undefined && !/^[0-9]+$/.test(raw)) throw new Error(`${key} inválido.`)
  const value = raw === undefined ? fallback : Number(raw)
  if (!Number.isSafeInteger(value) || value < min || value > 2147483647) {
    throw new Error(`${key} inválido.`)
  }
  return value
}

type Interval = { start: string, end: string }
export type SendWindow = {
  enabled: boolean, days: number[], allDay: boolean, timeZone: string
} & (Interval | { intervals: Interval[] })

export const clockPattern = /^([01][0-9]|2[0-3]):[0-5][0-9]$/

const minutes = (clock: string) => Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3))

export function dailyRanges(win: SendWindow): [number, number][] {
  if (win.allDay) return [[0, 1440]]
  return ('intervals' in win ? win.intervals : [win]).map<[number, number]>(({ start, end }) =>
    [minutes(start), minutes(end) + (end < start ? 1440 : 0)])
    .sort(([a], [b]) => a - b)
}

export function serializeWindow(win: SendWindow) {
  return JSON.stringify('intervals' in win
    ? { ...win, intervals: [...win.intervals].sort((a, b) => a.start.localeCompare(b.start)) }
    : win)
}

export function validWindow(win: SendWindow) {
  const { days, timeZone, allDay } = win
  if (!days.length || new Set(days).size !== days.length ||
      days.some(d => !Number.isInteger(d) || d < 1 || d > 7) ||
      !/^[A-Za-z]/.test(timeZone)) return false
  if ('intervals' in win && ('start' in win || 'end' in win || !Array.isArray(win.intervals))) return false
  const rows = 'intervals' in win ? win.intervals : [win]
  if (!rows.length || rows.some(row => !row || !clockPattern.test(row.start) || !clockPattern.test(row.end) ||
      (row.start === row.end && (!allDay || 'intervals' in win)))) return false

  // Só há conflito entre dias se dois dias de abertura forem consecutivos.
  if ('intervals' in win) {
    const ranges = dailyRanges({ ...win, allDay: false })
    if (ranges.some(([start], i) => i > 0 && start < ranges[i - 1][1])) return false
    if (ranges.at(-1)![1] > 1440 + ranges[0][0] && days.some(d => days.includes(d % 7 + 1))) return false
  }
  try {
    new Intl.DateTimeFormat('en', { timeZone })
    return true
  } catch { return false }
}

function flag(key: string, fallback: boolean) {
  const value = process.env[key]
  if (value === undefined) return fallback
  if (value !== 'true' && value !== 'false') throw new Error(`${key} inválido.`)
  return value === 'true'
}

function defaultWindow(): SendWindow {
  const sendWindow = {
    enabled: flag('SEND_WINDOW_ENABLED', false),
    days: (process.env.SEND_WINDOW_DAYS ?? '1,2,3,4,5').split(',').map(Number),
    start: process.env.SEND_WINDOW_START ?? '09:00',
    end: process.env.SEND_WINDOW_END ?? '18:00',
    allDay: flag('SEND_WINDOW_ALL_DAY', false),
    timeZone: process.env.SEND_WINDOW_TIME_ZONE ?? 'Europe/Lisbon'
  }
  if (!validWindow(sendWindow)) throw new Error('Horário de envio inválido (SEND_WINDOW_*).')
  return sendWindow
}

export function settings() {
  const concurrency = integer('SEND_CONCURRENCY', 1)
  return {
    queries: integer('HTTP_PER_MINUTE', 600),
    panelLogin: 10,
    uiAuthRecovery: flag('UI_AUTH_RECOVERY', false),
    ipSends: integer('SEND_IP_PER_MINUTE', 10),
    accountSends: integer('SEND_ACCOUNT_PER_MINUTE', 30),
    admin: integer('ADMIN_PER_MINUTE', 30),
    logout: integer('LOGOUT_PER_MINUTE', 5),
    groups: integer('GROUPS_PER_MINUTE', 15),
    concurrency,
    readConcurrency: integer('READ_CONCURRENCY', concurrency),
    blockedTimeout: integer('BLOCKED_TIMEOUT_MS', 60000),
    interval: integer('SEND_INTERVAL_MS', 120000, 0),
    hourly: integer('SEND_HOURLY_LIMIT', 20),
    daily: integer('SEND_DAILY_LIMIT', 50),
    sendWindow: defaultWindow(),
    duplicateWindow: 600000,
    batchSize: integer('BATCH_LIMIT', 1000),
    capacity: integer('QUEUE_CAPACITY', 1000),
    ttl: integer('QUEUE_TTL_MS', 1800000),
    timeout: integer('EXTERNAL_TIMEOUT_MS', 20000),
    syncTimeout: integer('SYNC_TIMEOUT_MS', 20000),
    retention: integer('IDEMPOTENCY_TTL_MS', 86400000),
    imageCacheLimit: integer('IMAGE_CACHE_LIMIT', 50),
    imageCacheDirectory: process.env.IMAGE_CACHE_DIR?.trim() || undefined,
    chatWebhookAllowedOrigins: (process.env.CHAT_WEBHOOK_ALLOWED_ORIGINS ?? '').split(',').map(origin => origin.trim()).filter(Boolean),
    threshold: integer('CIRCUIT_FAILURES', 5),
    cooldown: integer('CIRCUIT_COOLDOWN_MS', 30000),
    retries: integer('READ_RETRIES', 3, 0),
    backoff: integer('RETRY_BASE_MS', 1000)
  }
}
export type Settings = ReturnType<typeof settings>
