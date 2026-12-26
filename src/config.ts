function integer(key: string, fallback: number, min = 1) {
  const value = Number(process.env[key] ?? fallback)
  if (!Number.isSafeInteger(value) || value < min || value > 2147483647) {
    throw new Error(`${key} inválido.`)
  }
  return value
}

export type SendWindow = {
  enabled: boolean, days: number[], start: string, end: string, allDay: boolean, timeZone: string
}

export const clockPattern = /^([01][0-9]|2[0-3]):[0-5][0-9]$/

export function validWindow({ days, start, end, allDay, timeZone }: SendWindow) {
  if (!days.length || new Set(days).size !== days.length ||
      days.some(d => !Number.isInteger(d) || d < 1 || d > 7) ||
      !clockPattern.test(start) || !clockPattern.test(end) || (!allDay && start === end) ||
      !/^[A-Za-z]/.test(timeZone)) return false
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

export function settings() {
  const sendWindow: SendWindow = {
    enabled: flag('SEND_WINDOW_ENABLED', true),
    days: (process.env.SEND_WINDOW_DAYS ?? '1,2,3,4,5').split(',').map(Number),
    start: process.env.SEND_WINDOW_START ?? '09:00',
    end: process.env.SEND_WINDOW_END ?? '18:00',
    allDay: flag('SEND_WINDOW_ALL_DAY', false),
    timeZone: process.env.SEND_WINDOW_TIME_ZONE ?? 'Europe/Lisbon'
  }
  if (!validWindow(sendWindow)) throw new Error('Horário de envio inválido (SEND_WINDOW_*).')
  const concurrency = integer('SEND_CONCURRENCY', 1)
  return {
    queries: integer('HTTP_PER_MINUTE', 120),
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
    sendWindow,
    duplicateWindow: 600000,
    requireConsent: true,
    batchSize: integer('BATCH_LIMIT', 1000),
    capacity: integer('QUEUE_CAPACITY', 1000),
    ttl: integer('QUEUE_TTL_MS', 1800000),
    timeout: integer('EXTERNAL_TIMEOUT_MS', 20000),
    syncTimeout: integer('SYNC_TIMEOUT_MS', 20000),
    retention: integer('IDEMPOTENCY_TTL_MS', 86400000),
    threshold: integer('CIRCUIT_FAILURES', 5),
    cooldown: integer('CIRCUIT_COOLDOWN_MS', 30000),
    retries: integer('READ_RETRIES', 3, 0),
    backoff: integer('RETRY_BASE_MS', 1000)
  }
}
export type Settings = ReturnType<typeof settings>
