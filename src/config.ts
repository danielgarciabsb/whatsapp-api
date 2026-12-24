function integer(key: string, fallback: number, min = 1) {
  const value = Number(process.env[key] ?? fallback)
  if (!Number.isSafeInteger(value) || value < min || value > 2147483647) {
    throw new Error(`${key} inválido.`)
  }
  return value
}

export function settings() {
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
    interval: integer('SEND_INTERVAL_MS', 1000, 0),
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
