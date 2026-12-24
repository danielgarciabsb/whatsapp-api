import { createHash, randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { setTimeout as sleep } from 'node:timers/promises'
import { retryBusy, isBusy, transaction } from './storage.ts'
import type { Settings } from './config.ts'
import { ApiError, Gateway, isStorageError, timeoutError, unavailable, type Account } from './resilience.ts'
import { MessageLibrary, type MessageSource } from './library.ts'
import { fallback } from './i18n.ts'
import { defaultZone, resolveMessage, type Personalization } from './placeholders.ts'
import type { WhatsApp } from './whatsapp.ts'

type Task = {
  id: string, owner: string, recipient: string, direct: number, sync: number,
  expires: number, scheduled: number | null, phase: string, message: string, personalization: string | null
}
type Result = { id: string, name?: string }
type Receipt = { sendId: string, status: 'pending', total: number, scheduledAt?: string }
type Outcome = { status: 'sent' | 'interrupted' | 'failed', result?: Result, error?: ApiError }
type Admission = {
  key?: string, replayOnly?: boolean, content: unknown[], body: MessageSource & Personalization, direct?: boolean, deadline?: number,
  scheduledAt?: number,
  expand: () => { recipients: string[], channel?: string, sources?: string[] }
}
const taskKey = (id: string, recipient: string) => JSON.stringify([id, recipient])
const uncertain = 'Resultado incerto. Verifique a conversa antes de repetir.'
const interrupted = 'Envio interrompido antes da submissão.'
const busy = (seconds = 1) => new ApiError(429, 'Sem capacidade para iniciar o envio.', seconds)
const digest = (data: unknown) => createHash('sha256').update(JSON.stringify(data)).digest('hex')

export class SendQueue {
  readonly library: MessageLibrary
  readonly gateway: Gateway
  readonly counts = { sent: 0, failed: 0, interrupted: 0 }
  storageFailures = 0
  editConflicts = 0
  receiptRecoveries = 0
  reconnects = 0
  private recoveryTimer?: NodeJS.Timeout
  private recovering = false
  private recoveryAttempt = 0
  uncertain = 0
  get totalStorageFailures() { return this.storageFailures + (this.wa.storageFailures ?? 0) }
  private active = new Map<string, AbortController>()
  private waiting = new Map<string, { promise: Promise<Result>, resolve: (value: Result) => void,
    reject: (error: Error) => void, timer: NodeJS.Timeout, submitted: boolean }>()
  private timer?: NodeJS.Timeout
  private stopped = false
  private draining = false
  private submissions = new Map<string, { id: string, promise: Promise<Result> }>()
  private preferDirect = true
  private nextSend = 0
  private resetPending = false
  private storageFault = false

  constructor(private db: DatabaseSync, private wa: WhatsApp, private config: Settings) {
    this.library = new MessageLibrary(db, wa)
    this.gateway = new Gateway(config, this.capacityChanged)
    db.function('submission_pending', id => Number(this.submitting(String(id))))
    db.exec(`
      CREATE TABLE IF NOT EXISTS tasks (
        id TEXT NOT NULL, owner TEXT NOT NULL, recipient TEXT NOT NULL,
        direct INTEGER NOT NULL, sync INTEGER NOT NULL, created INTEGER NOT NULL,
        expires INTEGER NOT NULL, scheduled INTEGER, phase TEXT NOT NULL DEFAULT 'queued',
        PRIMARY KEY(id,recipient)
      );
      CREATE INDEX IF NOT EXISTS tasks_owner ON tasks(owner,created);
      CREATE TABLE IF NOT EXISTS send_sources (
        id TEXT REFERENCES channel_sends ON DELETE CASCADE, channel TEXT,
        PRIMARY KEY(id,channel)
      );
      CREATE TABLE IF NOT EXISTS receipts (
        owner TEXT, key TEXT, hash TEXT NOT NULL, id TEXT UNIQUE NOT NULL, expires INTEGER NOT NULL,
        response TEXT, code INTEGER, PRIMARY KEY(owner,key)
      );
      CREATE INDEX IF NOT EXISTS receipts_expiry ON receipts(expires);
      CREATE TABLE IF NOT EXISTS admissions (owner TEXT, created INTEGER);
      CREATE INDEX IF NOT EXISTS admissions_time ON admissions(created);
      CREATE TABLE IF NOT EXISTS readiness (id INTEGER PRIMARY KEY, checked INTEGER);
    `)
    transaction(db, () => {
      for (const [table, column] of [
        ['direct_sends', 'personalization'], ['channel_sends', 'personalization'],
        ['direct_sends', 'submitted_message'], ['channel_send_results', 'submitted_message']
      ]) {
        if (!db.prepare(`PRAGMA table_info(${table})`).all().some(item => item.name === column)) {
          db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} TEXT`)
        }
      }
      if (!db.prepare('PRAGMA table_info(tasks)').all().some(column => column.name === 'session_id')) {
        db.exec('ALTER TABLE tasks ADD COLUMN session_id TEXT')
      }
      if (!db.prepare('PRAGMA table_info(tasks)').all().some(column => column.name === 'scheduled')) {
        db.exec('ALTER TABLE tasks ADD COLUMN scheduled INTEGER')
      }
      if (!db.prepare('PRAGMA table_info(receipts)').all().some(column => column.name === 'submission')) {
        db.exec('ALTER TABLE receipts ADD COLUMN submission TEXT')
      }
      if (!db.prepare('PRAGMA table_info(channel_send_results)').all().some(column => column.name === 'name')) {
        db.exec('ALTER TABLE channel_send_results ADD COLUMN name TEXT')
      }
      if (!db.prepare('PRAGMA table_info(channel_send_results)').all().some(column => column.name === 'finished_at')) {
        // Antes desta coluna só se guardava a hora de conclusão do lote.
        db.exec(`ALTER TABLE channel_send_results ADD COLUMN finished_at TEXT;
          UPDATE channel_send_results SET finished_at=(
            SELECT coalesce(finished_at,scheduled_at,created_at) FROM channel_sends WHERE id=send_id
          ) WHERE status<>'pending'`)
      }
      db.exec(`CREATE INDEX IF NOT EXISTS result_finished ON channel_send_results(finished_at,send_id)
        WHERE finished_at IS NOT NULL`)
      if (!db.prepare('PRAGMA table_info(send_sources)').all().some(column => column.name === 'name')) {
        db.exec(`ALTER TABLE send_sources ADD COLUMN name TEXT;
          UPDATE send_sources SET name=(SELECT name FROM channels WHERE id=send_sources.channel)`)
      }
      // Históricos anteriores à fila não permitem distinguir uma tentativa já submetida.
      db.exec(`UPDATE channel_send_results SET status='interrupted',finished_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE status='pending'
          AND NOT EXISTS (SELECT 1 FROM tasks t WHERE t.id=send_id AND t.recipient=channel_send_results.recipient);
        UPDATE channel_sends SET status='interrupted',finished_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')
          WHERE finished_at IS NULL AND id NOT IN (SELECT id FROM tasks);
        UPDATE direct_sends SET status='interrupted',finished_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')
          WHERE finished_at IS NULL AND id NOT IN (SELECT id FROM tasks);`)
      this.cancelWhere("sync=1 OR phase='submitting' OR expires<=?", Date.now())
      db.exec("UPDATE tasks SET phase='queued'")
    })
    wa.session.on('online', this.wake)
    wa.session.on('offline', this.wake)
    wa.session.on('reset', this.reset)
    this.wake()
  }

  submitting(id: string) {
    for (const submission of this.submissions.values()) if (submission.id === id) return true
    return false
  }

  private capacityChanged = () => {
    this.wake()
    if (!this.gateway.stalled) {
      clearTimeout(this.recoveryTimer)
      this.recoveryTimer = undefined
    } else if (!this.recovering && !this.recoveryTimer) this.scheduleRecovery()
  }

  private scheduleRecovery() {
    if (this.draining || this.stopped || !this.wa.reconnect) return
    const delay = Math.min(this.config.blockedTimeout * 2 ** Math.min(this.recoveryAttempt, 4), 2147483647)
    this.recoveryTimer = setTimeout(async () => {
      this.recoveryTimer = undefined
      if (this.stopped || this.draining) return
      this.recovering = true
      this.reconnects++
      this.recoveryAttempt++
      let failed = false
      try {
        await this.wa.reconnect()
      } catch {
        failed = true
        console.error('Falha ao restabelecer a ligação bloqueada.')
      } finally {
        this.recovering = false
        if (failed || this.gateway.stalled) this.scheduleRecovery()
        this.wake()
      }
    }, delay)
  }

  receipt(rawKey: string) {
    const { owner } = this.wa.account()
    const row = this.db.prepare(`SELECT id,code,response,submission FROM receipts WHERE owner=? AND key=?
      AND (expires>? OR EXISTS (SELECT 1 FROM tasks WHERE tasks.id=receipts.id) OR submission_pending(id))`)
      .get(owner, digest(rawKey), Date.now())
    if (!row) throw new ApiError(404, 'Recibo inexistente ou expirado.')
    this.receiptRecoveries++
    const status = !row.code ? 'pending' : row.code === 202 ? 'accepted'
      : row.submission === 'not_submitted' ? 'not_submitted' : 'unknown'
    const messageId = row.code === 202 ? JSON.parse(String(row.response)).id ?? null : null
    return { sendId: row.id, status, messageId, code: row.code }
  }

  ready() {
    this.db.prepare('INSERT OR REPLACE INTO readiness VALUES(1,?)').run(Date.now())
    return !this.stopped && !this.storageFault && (this.wa.storageReady?.() ?? true)
  }

  private get occupied() {
    // Uma submissão expirada ainda pode estar a usar o socket.
    return new Set([...this.active.keys(), ...this.submissions.keys()]).size
  }

  status() {
    const now = Date.now()
    const row = this.db.prepare(`SELECT count(*) AS pending,
      count(*) FILTER (WHERE scheduled IS NOT NULL AND scheduled>?) AS scheduled,
      min(coalesce(scheduled, created)) FILTER (WHERE scheduled IS NULL OR scheduled<=?) AS oldest
      FROM tasks`).get(now, now)!
    const active = this.occupied
    const pendingReads = this.gateway.pendingReads
    const blocked = this.gateway.blocked.read + this.gateway.blocked.send
    const paused = this.draining || this.stopped || this.storageFault || this.recovering || this.gateway.stalled ||
      this.wa.getStatus().status !== 'connected' || !!this.gateway.delay ||
      (active > this.active.size && active >= this.config.concurrency)
    return {
      pending: Number(row.pending), scheduled: Number(row.scheduled), capacity: this.config.capacity, active, pendingReads, blocked,
      oldestSeconds: row.oldest !== null ? Math.max(0, (now - Number(row.oldest)) / 1000) : 0,
      state: paused ? 'paused' : row.oldest !== null || active || pendingReads ? 'processing' : 'idle', circuit: this.gateway.state
    }
  }

  // Remove uma mensagem agendada ainda não recolhida pela fila. Devolve false se já em processamento.
  cancel(id: string) {
    if (this.db.prepare("SELECT 1 FROM tasks WHERE id=? AND phase<>'queued'").get(id)) return false
    // Manter o recibo impede que uma repetição do pedido recrie o agendamento cancelado.
    return this.db.prepare('DELETE FROM tasks WHERE id=?').run(id).changes > 0
  }

  // Os agendamentos ocupam capacidade desde a admissão. Só disputam uma vaga
  // quando chegam à hora marcada, inclusive durante a espera do novo envio.
  private nextDirectSlot(owner: string, available: number, checking: number) {
    const { interval } = this.config
    if (!interval) return available
    const waiting = this.db.prepare(`SELECT direct, scheduled FROM tasks
      WHERE owner=? AND phase='queued' ORDER BY scheduled`).all(owner)
    let slot = available + checking * interval
    let preferDirect = this.preferDirect
    let singles = 0, batches = 0, index = 0
    // Reproduzir a alternância da fila até chegar ao novo direto, que é o último.
    for (;;) {
      while (index < waiting.length && Number(waiting[index].scheduled) <= slot) {
        if (waiting[index++].direct) singles++
        else batches++
      }
      if (!preferDirect && batches) {
        batches--
        preferDirect = true
      } else if (singles) {
        singles--
        preferDirect = false
      } else return slot
      slot += interval
    }
  }

  admit(input: Admission & { deadline: number }): Promise<Result>
  admit(input: Admission): Receipt
  admit(input: Admission): Receipt | Promise<Result> {
    const { owner, sessionId } = this.wa.account()
    const { body, direct = false, deadline, scheduledAt } = input
    const { locale = fallback, resolvePlaceholders = body.templateId !== undefined, timeZone = defaultZone } = body
    // Omitir o idioma predefinido conserva os recibos de integrações anteriores.
    const options = { resolvePlaceholders, timeZone, locale: locale === fallback ? undefined : locale }
    const content = resolvePlaceholders ? [...input.content, options] : input.content
    const key = input.key && digest(input.key)
    const config = this.config
    const now = Date.now()
    const schedule = scheduledAt && scheduledAt > now ? scheduledAt : undefined
    const db = this.db
    if (this.draining || this.stopped || this.storageFault || this.resetPending) throw unavailable()
    this.gateway.select(owner)
    const admission = transaction<{ id: string, recipient?: string, response?: Receipt | Result, replay?: boolean }>(db, () => {
      db.prepare('DELETE FROM receipts WHERE expires<=? AND id NOT IN (SELECT id FROM tasks) AND NOT submission_pending(id)').run(now)
      if (key) {
        const old = db.prepare('SELECT * FROM receipts WHERE owner=? AND key=?').get(owner, key)
        if (old) {
          if (old.hash !== digest(content)) throw new ApiError(409, 'Chave de idempotência já usada com outro conteúdo.')
          if (!old.response) return { id: String(old.id), replay: true }
          if (old.code !== 202) {
            const error = new ApiError(Number(old.code), String(old.response))
            if (old.submission === 'not_submitted' || old.submission === 'unknown') error.submission = old.submission
            throw error
          }
          return { id: String(old.id), response: JSON.parse(String(old.response)) }
        }
      }
      if (input.replayOnly) throw new ApiError(409, 'Recibo indisponível. Confirme a conversa.')
      if (scheduledAt !== undefined && !schedule) throw new ApiError(400, 'A data de agendamento tem de ser no futuro.')
      const message = this.library.text(body)
      if (!resolvePlaceholders && Array.from(message).length > 4096) throw new ApiError(400, 'Máximo de 4096 caracteres.')
      if (resolvePlaceholders && body.placeholderRevisions !== undefined) {
        this.library.checkPlaceholderRevisions(message, body.placeholderRevisions)
      }
      const { recipients, channel, sources } = input.expand()
      const total = recipients.length
      if (total > config.batchSize) {
        const error = new ApiError(400, `Máximo de ${config.batchSize} destinos por envio.`)
        error.total = total
        throw error
      }
      const personalization = resolvePlaceholders
        ? JSON.stringify(this.library.snapshot(message, timeZone, recipients, locale)) : null
      db.prepare('DELETE FROM admissions WHERE created<=?').run(now - 60000)
      const quota = db.prepare('SELECT count(*) AS n,min(created) AS first FROM admissions WHERE owner=?').get(owner)!
      if (Number(quota.n) >= config.accountSends) throw busy(Math.max(1, Math.ceil((Number(quota.first) + 60000 - now) / 1000)))
      const available = Math.max(this.nextSend, now + this.gateway.delay)
      const size = db.prepare(`SELECT count(*) AS n,
        count(*) FILTER (WHERE phase='checking') AS checking FROM tasks WHERE owner=?`).get(owner)!
      const retryAfter = (start: number) => Math.max(1, Math.ceil((start - now) / 1000))
      const excess = Number(size.n) + total - config.capacity
      if (excess > 0) throw busy(retryAfter(available + (excess - 1) * config.interval))
      if (deadline) {
        if (this.gateway.delay) throw new ApiError(503, 'Circuito suspenso.', retryAfter(available))
        if (this.gateway.stalled || this.recovering) throw busy(retryAfter(available))
        const start = this.nextDirectSlot(owner, available, Number(size.checking))
        if (start >= deadline) throw busy(retryAfter(start))
      }
      const id = randomUUID()
      const date = new Date(now).toISOString()
      const scheduledDate = schedule ? new Date(schedule).toISOString() : null
      db.prepare('INSERT INTO admissions VALUES (?,?)').run(owner, now)
      if (direct) {
        db.prepare(`INSERT INTO direct_sends(id,owner,recipient,message,status,created_at,scheduled_at,personalization)
          VALUES (?,?,?,?,'pending',?,?,?)`).run(id, owner, recipients[0], message, date, scheduledDate, personalization)
      } else {
        if (!channel) db.prepare(`INSERT INTO channels(id,owner,name,created_at,updated_at,is_batch)
          VALUES (?,?,'Seleção múltipla',?,?,1)`).run(id, owner, date, date)
        db.prepare(`INSERT INTO channel_sends(id,channel_id,status,total,created_at,scheduled_at,message,personalization,channel_name)
          SELECT ?,id,'pending',?,?,?,?,?,name FROM channels WHERE id=?`).run(id, total, date, scheduledDate, message, personalization, channel ?? id)
        const add = db.prepare("INSERT INTO channel_send_results(send_id,recipient,status) VALUES (?,?,'pending')")
        for (const to of recipients) add.run(id, to)
        if (sources?.length) {
          const saveSource = db.prepare('INSERT INTO send_sources(id,channel,name) SELECT ?,id,name FROM channels WHERE id=? AND owner=?')
          for (const source of new Set(sources)) saveSource.run(id, source, owner)
        }
      }
      const expires = schedule ? schedule + config.ttl : (deadline ?? now + config.ttl)
      const insert = db.prepare('INSERT INTO tasks(id,owner,recipient,direct,sync,created,expires,scheduled,session_id) VALUES (?,?,?,?,?,?,?,?,?)')
      for (const to of recipients) insert.run(id, owner, to, +direct, Number(!!deadline), now, expires, schedule ?? null, sessionId)
      const response: Receipt | undefined = deadline ? undefined
        : { sendId: id, status: 'pending', total, ...(schedule ? { scheduledAt: new Date(schedule).toISOString() } : {}) }
      if (key) db.prepare('INSERT INTO receipts(owner,key,hash,id,expires,response,code) VALUES (?,?,?,?,?,?,?)').run(owner, key, digest(content), id,
        now + config.retention, response ? JSON.stringify(response) : null, response ? 202 : null)
      return { id, recipient: recipients[0], response }
    })
    this.wake()
    if (admission.response) {
      return 'sendId' in admission.response ? admission.response : Promise.resolve(admission.response)
    }
    const id = admission.id
    if (admission.replay) return this.waiting.get(id)?.promise ?? Promise.reject(unavailable())
    const { promise, resolve, reject } = Promise.withResolvers<Result>()
    const timer = setTimeout(() => {
      this.active.get(taskKey(id, admission.recipient!))?.abort(timeoutError())
      try {
        transaction(db, () => this.cancelWhere('id=?', id))
      } catch { this.fault() }
      this.notify(id, { status: 'interrupted', error: timeoutError() })
      this.wake()
    }, Math.max(0, deadline! - Date.now()))
    this.waiting.set(id, { promise, resolve, reject, timer, submitted: false })
    return promise
  }

  private notify(id: string, outcome: Outcome) {
    const waiter = this.waiting.get(id)
    if (!waiter) return
    clearTimeout(waiter.timer)
    this.waiting.delete(id)
    if (outcome.result) waiter.resolve(outcome.result)
    else waiter.reject(outcome.error ?? unavailable())
  }

  // A alteração da fase, do histórico e do recibo é indivisível.
  private finish(task: Task, outcome: Outcome) {
    const { id, recipient } = task
    const { status, result, error } = outcome
    const db = this.db
    if (!db.prepare('DELETE FROM tasks WHERE id=? AND recipient=?').run(id, recipient).changes) return
    if (error) error.submission = task.phase === 'submitting' ? 'unknown' : 'not_submitted'
    const date = new Date().toISOString()
    if (task.direct) {
      db.prepare('UPDATE direct_sends SET status=?,message_id=?,error=?,name=?,finished_at=? WHERE id=?')
        .run(status, result?.id ?? null, error?.message ?? null, result?.name ?? null, date, id)
      if (task.sync) db.prepare('UPDATE receipts SET response=?,code=?,submission=? WHERE id=?')
        .run(error?.message ?? JSON.stringify({ id: result!.id }), error?.statusCode ?? 202, error?.submission ?? null, id)
    } else {
      db.prepare('UPDATE channel_send_results SET status=?,message_id=?,error=?,name=?,finished_at=? WHERE send_id=? AND recipient=?')
        .run(status, result?.id ?? null, error?.message ?? null, result?.name ?? null, date, id, recipient)
      db.prepare(`UPDATE channel_sends SET finished_at=?,status=CASE
        WHEN EXISTS(SELECT 1 FROM channel_send_results WHERE send_id=? AND status='interrupted') THEN 'interrupted'
        WHEN EXISTS(SELECT 1 FROM channel_send_results WHERE send_id=? AND status='failed') THEN 'completed_with_errors'
        ELSE 'completed' END WHERE id=? AND NOT EXISTS (SELECT 1 FROM tasks WHERE id=?)`).run(date, id, id, id, id)
    }
    return true
  }

  private cancelWhere(condition: string, ...args: (string | number)[]) {
    for (const task of this.db.prepare('SELECT * FROM tasks WHERE ' + condition).all(...args) as Task[]) {
      const error = new ApiError(504, task.phase === 'submitting' ? uncertain : interrupted)
      const outcome: Outcome = { status: 'interrupted', error }
      if (this.finish(task, outcome)) {
        if (error.submission === 'unknown') this.uncertain++
        this.counts.interrupted++
        this.notify(task.id, outcome)
      }
    }
  }

  private reset = () => {
    clearTimeout(this.recoveryTimer)
    this.recoveryTimer = undefined
    this.recoveryAttempt = 0
    this.resetPending = true
    this.gateway.clearSession()
    for (const controller of this.active.values()) controller.abort()
    this.wake()
  }

  private fault() {
    this.storageFailures++
    this.storageFault = true
    for (const controller of this.active.values()) controller.abort()
    for (const [id, waiter] of this.waiting) {
      const error = unavailable()
      error.submission = waiter.submitted ? 'unknown' : 'not_submitted'
      this.notify(id, { status: 'interrupted', error })
    }
    console.error(JSON.stringify({ event: 'queue', category: 'storage' }))
    this.schedule(1000)
  }

  private schedule(ms: number) {
    clearTimeout(this.timer)
    if (!this.stopped) this.timer = setTimeout(this.wake, Math.min(ms, 2147483647))
  }

  private busyAttempts = 0
  private scheduled = false
  private wake = () => {
    if (this.stopped || this.scheduled || this.draining) return
    this.scheduled = true
    queueMicrotask(() => {
      this.scheduled = false
      if (this.stopped) return
      try { this.pump() } catch (error) {
        if (isBusy(error) && this.busyAttempts++ < 5) this.schedule(10 * 2 ** this.busyAttempts)
        else this.fault()
        return
      }
      this.busyAttempts = 0
    })
  }

  private pump() {
    clearTimeout(this.timer)
    const db = this.db
    if (this.draining) return
    const status = this.wa.getStatus()
    const account = status.status === 'connected' && status.paired ? this.wa.account() : undefined
    if (this.resetPending || this.storageFault) {
      // As operações abortadas libertam as suas chaves em finally e voltam a acordar a fila.
      if (this.active.size) return
      transaction(db, () => {
        this.cancelWhere(this.resetPending ? '1' : "sync=1 OR phase='submitting'")
        db.exec("UPDATE tasks SET phase='queued'")
      })
      this.resetPending = this.storageFault = false
    }
    if (account) {
      this.gateway.select(account.owner)
      const stale = 'owner<>? OR (session_id IS NOT NULL AND session_id IS NOT ?)'
      const args = [account.owner, account.sessionId]
      if (db.prepare('SELECT 1 FROM tasks WHERE ' + stale).get(...args)) {
        transaction(db, () => this.cancelWhere(stale, ...args))
      }
    }
    const now = Date.now()
    if (db.prepare("SELECT 1 FROM tasks WHERE phase='queued' AND expires<=?").get(now)) {
      transaction(db, () => this.cancelWhere("phase='queued' AND expires<=?", now))
    }
    const next = db.prepare(`SELECT min(expires) AS expiry,
        min(CASE WHEN scheduled IS NOT NULL AND scheduled>? THEN scheduled END) AS due
      FROM tasks WHERE phase='queued'`).get(now)!
    if (next.expiry == null) return
    const expiry = Math.max(1, Number(next.expiry) - now)
    const due = next.due == null ? Infinity : Math.max(1, Number(next.due) - now)
    if (!account || this.recovering || this.gateway.full || this.occupied >= this.config.concurrency) return this.schedule(Math.min(expiry, due))
    const delay = Math.max(this.gateway.delay, this.nextSend - now)
    if (delay) return this.schedule(Math.min(expiry, due, delay))
    const task = db.prepare(`SELECT t.*,coalesce(d.message,s.message) AS message,
        coalesce(d.personalization,s.personalization) AS personalization FROM tasks t
      LEFT JOIN direct_sends d ON d.id=t.id LEFT JOIN channel_sends s ON s.id=t.id
      WHERE t.phase='queued' AND t.owner=? AND (t.scheduled IS NULL OR t.scheduled<=?) AND NOT EXISTS
        (SELECT 1 FROM tasks a WHERE a.id=t.id AND a.phase<>'queued')
      ORDER BY (t.direct=?) DESC,t.rowid LIMIT 1`).get(account.owner, now, +this.preferDirect) as Task | undefined
    if (!task) return this.schedule(Math.min(expiry, due))
    this.preferDirect = !task.direct
    transaction(db, () => {
      db.prepare("UPDATE tasks SET phase='checking' WHERE id=? AND recipient=?").run(task.id, task.recipient)
      db.prepare(`UPDATE ${task.direct ? 'direct_sends' : 'channel_sends'} SET status='running' WHERE id=?`).run(task.id)
    })
    const controller = new AbortController()
    const key = taskKey(task.id, task.recipient)
    this.active.set(key, controller)
    const signal = AbortSignal.any([controller.signal, account.signal])
    void this.process(task, { ...account, signal }, account.signal, key).catch(() => this.fault()).finally(() => {
      this.active.delete(key)
      this.wake()
    })
    if (this.occupied < this.config.concurrency) this.wake()
    else this.schedule(expiry)
  }

  private async process(task: Task, account: Account, session: AbortSignal, key: string) {
    const { signal, owner } = account
    let outcome: Outcome
    try {
      const submit = await this.gateway.call(account, 'read',
        () => this.wa.prepare(task.recipient, task.message, account), task.expires, session)
      while (this.nextSend > Date.now()) {
        await sleep(Math.min(this.nextSend, task.expires) - Date.now(), undefined, { signal })
        if (Date.now() >= task.expires) throw timeoutError()
      }
      const result = await this.gateway.call(account, 'send', () => {
        if (this.draining || this.stopped || signal.aborted || this.wa.account().owner !== owner) throw unavailable()
        const text = transaction(this.db, () => {
          const message = task.personalization
            ? resolveMessage(task.message, JSON.parse(task.personalization), task.recipient, submit.recipientName)
            : task.message
          const change = this.db.prepare("UPDATE tasks SET phase='submitting' WHERE id=? AND recipient=? AND phase='checking'")
            .run(task.id, task.recipient)
          if (!change.changes || Date.now() >= task.expires) throw timeoutError()
          if (task.direct) this.db.prepare('UPDATE direct_sends SET submitted_message=? WHERE id=?').run(message, task.id)
          else this.db.prepare('UPDATE channel_send_results SET submitted_message=? WHERE send_id=? AND recipient=?')
            .run(message, task.id, task.recipient)
          return message
        })
        task.phase = 'submitting'
        const waiter = this.waiting.get(task.id)
        if (waiter) waiter.submitted = true
        this.nextSend = Date.now() + this.config.interval
        const pending = submit(text)
        this.submissions.set(key, { id: task.id, promise: pending })
        // O timeout da API não cancela uma operação já entregue ao Baileys.
        const release = () => {
          this.submissions.delete(key)
          session.removeEventListener('abort', release)
          this.wake()
        }
        if (session.aborted) release()
        else session.addEventListener('abort', release, { once: true })
        void pending.then(release, release)
        return pending
      }, task.expires, session)
      this.recoveryAttempt = 0
      outcome = { status: 'sent', result }
    } catch (error) {
      if (this.stopped || this.storageFault || this.resetPending) return
      if (isStorageError(error) && (task.sync || !isBusy(error))) throw error
      if (task.phase !== 'submitting' && !task.sync && Date.now() < task.expires && (this.draining || signal.aborted || this.gateway.delay || this.gateway.full || isBusy(error))) {
        await retryBusy(() => {
          if (!this.stopped) this.db.prepare("UPDATE tasks SET phase='queued' WHERE id=? AND recipient=?").run(task.id, task.recipient)
        })
        return
      }
      if (task.phase === 'submitting') {
        const code = error instanceof ApiError && error.statusCode === 504 ? 504 : 502
        outcome = { status: 'interrupted', error: new ApiError(code, uncertain) }
      } else if (signal.aborted || Date.now() >= task.expires) {
        outcome = { status: 'interrupted', error: new ApiError(504, interrupted) }
      } else {
        outcome = { status: 'failed', error: error instanceof ApiError ? error : new ApiError(502, 'Falha ao consultar o WhatsApp.') }
      }
    }
    if (this.stopped || this.storageFault || this.resetPending) return
    if (await retryBusy(() => !this.stopped && !this.resetPending && !this.storageFault &&
      transaction(this.db, () => this.finish(task, outcome)))) {
      if (outcome.error?.submission === 'unknown') this.uncertain++
      this.counts[outcome.status]++
      this.notify(task.id, outcome)
    }
  }

  async drain() {
    this.draining = true
    const pending = [...this.submissions].filter(([key]) => this.active.has(key)).map(([, entry]) => entry.promise)
    if (pending.length) {
      const controller = new AbortController()
      await Promise.race([Promise.allSettled(pending), sleep(21000, undefined, { signal: controller.signal })])
      controller.abort()
      await new Promise(resolve => setImmediate(resolve))
    }
    this.stop()
  }

  stop() {
    if (this.stopped) return
    this.stopped = true
    clearTimeout(this.recoveryTimer)
    clearTimeout(this.timer)
    this.wa.session.off('online', this.wake)
    this.wa.session.off('offline', this.wake)
    this.wa.session.off('reset', this.reset)
    for (const controller of this.active.values()) controller.abort()
    try {
      transaction(this.db, () => this.cancelWhere(this.resetPending ? '1' : "sync=1 OR phase='submitting'"))
    } catch { this.fault() }
  }
}
