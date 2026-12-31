// Copyright (c) 2026 https://github.com/danielgarciabsb
import { createHash, randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { setTimeout as sleep } from 'node:timers/promises'
import { retryBusy, isBusy, transaction } from './storage.ts'
import type { Settings } from './config.ts'
import { ApiError, Gateway, isStorageError, timeoutError, unavailable, type Account } from './resilience.ts'
import { Blocks, blockedError, type Recipient } from './blocks.ts'
import { MessageLibrary, type MessageSource } from './library.ts'
import { failureDetails, fallback } from './i18n.ts'
import { defaultZone, resolveMessage, validateRecipients, type Personalization } from './placeholders.ts'
import { SendControls, OutsideWindow, restricted, type ControlAction, type Limits } from './send-controls.ts'
import type { SendImage } from './images.ts'
import type { ImageCache } from './image-cache.ts'
import type { WhatsApp } from './whatsapp.ts'

export type SendBody = MessageSource & Personalization & { images?: SendImage[], allowDuplicate?: boolean }
const incompatible = () => new ApiError(409, 'Sem horário comum. Reveja as janelas de envio da conta e dos canais.')
function requireFuture(times: (number | undefined)[], now: number) {
  if (times.some(time => time !== undefined && time <= now)) {
    throw new ApiError(400, 'A data de agendamento tem de ser no futuro.')
  }
}

type Task = {
  origins: string,
  id: string, owner: string, recipient: string, direct: number, sync: number,
  expires: number, scheduled: number | null, phase: string, message: string, fingerprint: string | null, imageCount: number, personalization: string | null,
  allow_duplicate: number, selected_direct?: number, paused_at?: number | null
}
type Result = { id: string, name?: string }
type Receipt = { sendId: string, status: 'pending', total: number, scheduledAt?: string }
type AdmissionReceipt = Receipt & { receipts?: Receipt[] }
type Outcome = { status: 'sent' | 'interrupted' | 'failed', result?: Result, error?: ApiError }
type Admission = {
  key?: string, replayOnly?: boolean, content: unknown[], body: SendBody, direct?: boolean, deadline?: number,
  scheduledAt?: number | number[],
  expand: () => { recipients: string[], channel?: string, sources?: string[], origins?: Map<string, string[]>,
    individuallySelected?: ReadonlySet<string> }
}
// A chave continua válida enquanto qualquer ocorrência estiver pendente.
const receiptActive = `(EXISTS (SELECT 1 FROM tasks WHERE tasks.id=receipts.id) OR submission_pending(id)
  OR EXISTS (SELECT 1 FROM json_each(CASE WHEN code=202 THEN response END, '$.receipts') AS item
    WHERE json_extract(item.value,'$.sendId') IN (SELECT id FROM tasks)
       OR submission_pending(json_extract(item.value,'$.sendId'))))`
const taskKey = (id: string, recipient: string) => JSON.stringify([id, recipient])
const uncertain = 'Resultado incerto. Verifique a conversa antes de repetir.'
const interrupted = 'Envio interrompido antes da submissão.'
const busy = (seconds = 1) => new ApiError(429, 'Sem capacidade para iniciar o envio.', seconds)
const digest = (data: unknown) => createHash('sha256').update(JSON.stringify(data)).digest('hex')

function imageFingerprint(images: SendImage[]) {
  const hashes = images.map(image => createHash('sha256').update(image.data).digest('hex'))
  return hashes.length > 1 ? hashes : hashes[0]
}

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
  readonly blocks: Blocks
  readonly controls: SendControls
  private holds = new Map<string, number>()
  private resetPending = false
  private storageFault = false

  constructor(private db: DatabaseSync, private wa: WhatsApp, private config: Settings, private images?: ImageCache) {
    this.library = new MessageLibrary(db, wa)
    this.blocks = new Blocks(db)
    this.controls = new SendControls(db, config)
    this.gateway = new Gateway(config, this.capacityChanged)
    db.function('submission_pending', id => Number(this.submitting(String(id))))
    db.exec(`
      CREATE TABLE IF NOT EXISTS tasks (
        id TEXT NOT NULL, owner TEXT NOT NULL, recipient TEXT NOT NULL,
        direct INTEGER NOT NULL, sync INTEGER NOT NULL, created INTEGER NOT NULL,
        expires INTEGER NOT NULL, scheduled INTEGER, phase TEXT NOT NULL DEFAULT 'queued',
        allow_duplicate INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY(id,recipient)
      );
      CREATE INDEX IF NOT EXISTS tasks_owner ON tasks(owner,created);
      CREATE INDEX IF NOT EXISTS tasks_active ON tasks(id) WHERE phase<>'queued';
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
        ['tasks', 'fingerprint'],
        ['direct_sends', 'personalization'], ['channel_sends', 'personalization'],
        ['direct_sends', 'submitted_message'], ['channel_send_results', 'submitted_message']
      ]) {
        if (!db.prepare(`PRAGMA table_info(${table})`).all().some(item => item.name === column)) {
          db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} TEXT`)
        }
      }
      for (const table of ['direct_sends', 'channel_sends']) {
        const columns = db.prepare(`PRAGMA table_info(${table})`).all()
        if (!columns.some(column => column.name === 'image_count')) {
          db.exec(`ALTER TABLE ${table} ADD COLUMN image_count INTEGER NOT NULL DEFAULT 0`)
          if (columns.some(column => column.name === 'image_type')) {
            db.exec(`UPDATE ${table} SET image_count=1 WHERE image_type IS NOT NULL`)
          }
        }
      }
      // Os agendamentos antigos guardavam o tipo da única imagem no histórico.
      const columns = db.prepare('PRAGMA table_info(send_images)').all()
      const legacy = columns.length > 0 && !columns.some(column => column.name === 'position')
      if (legacy) db.exec('DROP TRIGGER IF EXISTS release_image; ALTER TABLE send_images RENAME TO old_images')
      db.exec(`CREATE TABLE IF NOT EXISTS send_images (
        id TEXT NOT NULL, position INTEGER NOT NULL, mimetype TEXT NOT NULL, data BLOB NOT NULL,
        PRIMARY KEY(id,position)
      );
      CREATE TRIGGER IF NOT EXISTS release_image AFTER DELETE ON tasks
        WHEN NOT EXISTS (SELECT 1 FROM tasks WHERE id=OLD.id)
        BEGIN DELETE FROM send_images WHERE id=OLD.id; END;`)
      if (legacy) db.exec(`INSERT INTO send_images(id,position,mimetype,data)
        SELECT i.id,0,coalesce(d.image_type,s.image_type),i.data FROM old_images i
        LEFT JOIN direct_sends d ON d.id=i.id LEFT JOIN channel_sends s ON s.id=i.id;
        DROP TABLE old_images`)
      if (!db.prepare('PRAGMA table_info(tasks)').all().some(column => column.name === 'paused_at')) {
        db.exec('ALTER TABLE tasks ADD COLUMN paused_at INTEGER')
      }
      if (!db.prepare('PRAGMA table_info(tasks)').all().some(column => column.name === 'allow_duplicate')) {
        db.exec('ALTER TABLE tasks ADD COLUMN allow_duplicate INTEGER NOT NULL DEFAULT 0')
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
      if (!db.prepare('PRAGMA table_info(tasks)').all().some(column => column.name === 'origins')) {
        db.exec(`ALTER TABLE tasks ADD COLUMN origins TEXT NOT NULL DEFAULT '[]';
          UPDATE tasks SET origins=(
            SELECT CASE WHEN c.is_batch THEN (
              SELECT json_group_array(src.channel) FROM send_sources src
              JOIN channel_recipients r ON r.channel_id=src.channel
              WHERE src.id=tasks.id AND r.recipient=tasks.recipient
            ) ELSE json_array(c.id) END
            FROM channel_sends s JOIN channels c ON c.id=s.channel_id WHERE s.id=tasks.id
          ) WHERE direct=0`)
      }
      if (!db.prepare('PRAGMA table_info(tasks)').all().some(column => column.name === 'selected_direct')) {
        db.exec(`ALTER TABLE tasks ADD COLUMN selected_direct INTEGER NOT NULL DEFAULT 0;
          UPDATE tasks SET selected_direct=1 WHERE origins='[]'`)
      }
      // Históricos anteriores à fila não permitem distinguir uma tentativa já submetida.
      db.exec(`UPDATE channel_send_results SET status='interrupted',finished_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE status='pending'
          AND NOT EXISTS (SELECT 1 FROM tasks t WHERE t.id=send_id AND t.recipient=channel_send_results.recipient);
        UPDATE channel_sends SET status='interrupted',finished_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')
          WHERE finished_at IS NULL AND id NOT IN (SELECT id FROM tasks);
        UPDATE direct_sends SET status='interrupted',finished_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')
          WHERE finished_at IS NULL AND id NOT IN (SELECT id FROM tasks);`)
      this.cancelWhere("sync=1 OR phase='submitting' OR (paused_at IS NULL AND expires>0 AND expires<=?)", Date.now())
      this.resetTasks()
    })
    wa.session.on('restricted', this.restrict)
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
      AND (expires>? OR ${receiptActive})`)
      .get(owner, digest(rawKey), Date.now())
    if (!row) throw new ApiError(404, 'Recibo inexistente ou expirado.')
    this.receiptRecoveries++
    const status = !row.code ? 'pending' : row.code === 202 ? 'accepted'
      : row.submission === 'not_submitted' ? 'not_submitted' : 'unknown'
    const result = row.code === 202 ? JSON.parse(String(row.response)) : null
    return { sendId: row.id, status, messageId: result?.id ?? null, receipts: result?.receipts, code: row.code }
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
      count(*) FILTER (WHERE paused_at IS NOT NULL) AS paused,
      min(coalesce(scheduled, created)) FILTER (WHERE scheduled IS NULL OR scheduled<=?) AS oldest
      FROM tasks`).get(now, now)!
    const active = this.occupied
    const pendingReads = this.gateway.pendingReads
    const blocked = this.gateway.blocked.read + this.gateway.blocked.send
    const state = this.wa.getStatus()
    const paused = (!!row.paused && row.paused === row.pending) || (state.status === 'connected' && !!this.controls.hold(this.wa.account().owner)) || this.draining || this.stopped || this.storageFault || this.recovering || this.gateway.stalled ||
      state.status !== 'connected' || !!this.gateway.delay ||
      (active > this.active.size && active >= this.config.concurrency)
    return {
      pending: Number(row.pending), scheduled: Number(row.scheduled), capacity: this.config.capacity, active, pendingReads, blocked,
      oldestSeconds: row.oldest !== null ? Math.max(0, (now - Number(row.oldest)) / 1000) : 0,
      state: paused ? 'paused' : row.oldest !== null || active || pendingReads ? 'processing' : 'idle', circuit: this.gateway.state
    }
  }

  private readImages(id: string, count: number) {
    const images: SendImage[] = []
    if (count) {
      const rows = this.db.prepare('SELECT position,mimetype,data FROM send_images WHERE id=? ORDER BY position').all(id)
      if (rows.length !== count) throw new ApiError(503, 'Armazenamento indisponível.')
      for (const { position, data, mimetype } of rows) {
        if (position !== images.length || !(data instanceof Uint8Array) || typeof mimetype !== 'string') {
          throw new ApiError(503, 'Armazenamento indisponível.')
        }
        images.push({ data: Buffer.from(data.buffer, data.byteOffset, data.byteLength), mimetype })
      }
    }
    return images
  }

  private insertImages(id: string, images: SendImage[]) {
    if (!images.length) return
    const insert = this.db.prepare('INSERT INTO send_images(id,position,mimetype,data) VALUES (?,?,?,?)')
    for (const [position, image] of images.entries()) insert.run(id, position, image.mimetype, image.data)
  }

  // Executado na mesma transação que guarda o canal. A seleção pode incluir
  // o mesmo destino diretamente e através de vários canais.
  updateScheduledMembers(owner: string, channel: string, added: string[], removed: string[]) {
    const leaving = removed.length ? this.db.prepare(`SELECT id,recipient,origins,selected_direct FROM tasks
      WHERE owner=? AND phase IN ('queued','checking') AND recipient IN (SELECT value FROM json_each(?))
      AND EXISTS (SELECT 1 FROM json_each(tasks.origins) WHERE value=?)`)
      .all(owner, JSON.stringify(removed), channel) : []
    // Contar apenas vagas que ficam livres. Uma tarefa com outra origem continua na fila.
    const freed = new Map<string, number>()
    const changes = leaving.map(row => {
      const id = String(row.id)
      const origins = (JSON.parse(String(row.origins)) as string[]).filter(origin => origin !== channel)
      const keep = !!row.selected_direct || origins.length > 0
      if (!keep) freed.set(id, (freed.get(id) ?? 0) + 1)
      return { id, recipient: String(row.recipient), origins, keep }
    })
    // Adicionar primeiro para manter os anexos e a pausa ao trocar todos os membros.
    this.addScheduledMembers(owner, channel, added, freed)
    return this.removeScheduledMembers(changes)
  }

  private addScheduledMembers(owner: string, channel: string, added: string[], freed: Map<string, number>) {
    if (!added.length) return
    const db = this.db
    const now = Date.now()
    const sends = db.prepare(`SELECT s.id,s.message,s.personalization,s.total FROM channel_sends s
      JOIN channels c ON c.id=s.channel_id
      WHERE c.owner=? AND s.status='pending' AND s.finished_at IS NULL AND s.scheduled_at IS NOT NULL
        AND (s.channel_id=? OR EXISTS (SELECT 1 FROM send_sources WHERE id=s.id AND channel=?))
        AND EXISTS (SELECT 1 FROM tasks WHERE id=s.id AND scheduled>?)
        AND NOT EXISTS (SELECT 1 FROM tasks WHERE id=s.id AND phase<>'queued')`).all(owner, channel, channel, now)
    if (!sends.length) return
    const opening = this.controls.schedule(owner)
    const tasks = db.prepare('SELECT recipient,origins,scheduled,fingerprint FROM tasks WHERE owner=? AND id=? ORDER BY rowid')
    const results = db.prepare('SELECT recipient FROM channel_send_results WHERE send_id=?')
    const updateOrigins = db.prepare('UPDATE tasks SET origins=? WHERE id=? AND recipient=?')
    const addResult = db.prepare("INSERT INTO channel_send_results(send_id,recipient,status) VALUES (?,?,'pending')")
    const addTask = db.prepare(`INSERT INTO tasks(id,owner,recipient,direct,sync,created,expires,scheduled,
        session_id,fingerprint,origins,paused_at)
      SELECT id,owner,?,direct,sync,created,expires,scheduled,session_id,fingerprint,?,paused_at
      FROM tasks WHERE owner=? AND id=? AND recipient=?`)
    const updateTotal = db.prepare('UPDATE channel_sends SET total=total+? WHERE id=?')
    let available = this.config.capacity - Number(db.prepare('SELECT count(*) AS n FROM tasks WHERE owner=?').get(owner)!.n)
    for (const count of freed.values()) available += count
    for (const send of sends) {
      const queued = tasks.all(owner, send.id)
      const first = queued[0]
      const due = Number(first.scheduled)
      const byRecipient = new Map(queued.map(task => [task.recipient, task]))
      const known = new Set(results.all(send.id).map(result => result.recipient))
      const fresh = added.filter(to => !known.has(to))
      for (const to of added) {
        const task = byRecipient.get(to)
        if (!task) continue
        const ids: string[] = JSON.parse(String(task.origins))
        if (ids.includes(channel)) continue
        const origins = JSON.stringify([...ids, channel])
        if (!Number.isFinite(opening(due, origins))) throw incompatible()
        updateOrigins.run(origins, send.id, to)
      }
      if (!fresh.length) continue
      if (Number(send.total) + fresh.length - (freed.get(String(send.id)) ?? 0) > this.config.batchSize) {
        throw new ApiError(400, `Máximo de ${this.config.batchSize} destinos por envio.`)
      }
      available -= fresh.length
      if (available < 0) throw busy(1)
      const origins = JSON.stringify([channel])
      if (!Number.isFinite(opening(due, origins))) throw incompatible()
      if (send.personalization) validateRecipients(String(send.message), JSON.parse(String(send.personalization)), fresh)
      // A confirmação de duplicados do envio original não abrange os novos membros.
      this.controls.admit(owner, fresh, due, String(first.fingerprint), false, String(send.id))
      for (const to of fresh) {
        addResult.run(send.id, to)
        addTask.run(to, origins, owner, send.id, first.recipient)
      }
      updateTotal.run(fresh.length, send.id)
    }
    this.wake()
  }

  private removeScheduledMembers(changes: { id: string, recipient: string, origins: string[], keep: boolean }[]) {
    const deleted: string[] = []
    if (!changes.length) return deleted
    const db = this.db
    const strip = db.prepare('UPDATE tasks SET origins=? WHERE id=? AND recipient=?')
    const removeTask = db.prepare('DELETE FROM tasks WHERE id=? AND recipient=?')
    const removeResult = db.prepare('DELETE FROM channel_send_results WHERE send_id=? AND recipient=?')
    const shrink = db.prepare('UPDATE channel_sends SET total=total-1 WHERE id=?')
    const empty = db.prepare(`SELECT s.total, c.is_batch FROM channel_sends s JOIN channels c ON c.id=s.channel_id WHERE s.id=?`)
    const wipe = db.prepare('DELETE FROM channel_sends WHERE id=?')
    const wipeBatch = db.prepare('DELETE FROM channels WHERE is_batch=1 AND id=?')
    const finalize = new Set<string>()
    for (const { id, recipient, origins, keep } of changes) {
      if (keep) {
        strip.run(JSON.stringify(origins), id, recipient)
        continue
      }
      removeTask.run(id, recipient)
      removeResult.run(id, recipient)
      shrink.run(id)
      const row = empty.get(id)
      if (row && Number(row.total) <= 0) {
        wipe.run(id)
        if (row.is_batch) wipeBatch.run(id)
        deleted.push(id)
      } else {
        finalize.add(id)
      }
    }
    for (const id of finalize) this.closeChannelSend(id)
    this.wake()
    return deleted
  }

  private pendingSchedule(owner: string, id: string) {
    const row = this.db.prepare(`SELECT message,scheduled_at,status,personalization,image_count,1 AS total,1 AS direct
      FROM direct_sends WHERE owner=? AND id=?
      UNION ALL SELECT s.message,s.scheduled_at,s.status,s.personalization,s.image_count,s.total,0
      FROM channel_sends s JOIN channels c ON c.id=s.channel_id WHERE c.owner=? AND s.id=?`).get(owner, id, owner, id)
    if (!row) throw new ApiError(404, 'Envio inexistente.')
    const tasks = this.db.prepare(`SELECT t.recipient,t.origins,t.phase,t.scheduled,t.fingerprint FROM tasks t
      LEFT JOIN channel_send_results r ON r.send_id=t.id AND r.recipient=t.recipient
      WHERE t.owner=? AND t.id=? ORDER BY r.rowid`).all(owner, id)
    const conflict = () => new ApiError(409, 'O envio já está a ser processado.')
    if (!row.scheduled_at || row.status !== 'pending' || !tasks.length || this.submitting(id) ||
        tasks.some(task => task.phase !== 'queued' || !task.scheduled)) throw conflict()

    let recipients = tasks.map(task => String(task.recipient))
    const restore: string[] = []
    if (tasks.length !== row.total) {
      // Versões antigas removiam a tarefa de um membro bloqueado antes da data de envio.
      // Só um canal simples permite recuperar a origem exata a partir de outra tarefa.
      const due = Date.parse(String(row.scheduled_at))
      if (row.direct || !(due > Date.now()) || tasks.some(task => task.scheduled !== due)) throw conflict()
      const results = this.db.prepare(`SELECT r.recipient,r.status,r.error,r.finished_at FROM channel_send_results r
        JOIN channel_sends s ON s.id=r.send_id JOIN channels c ON c.id=s.channel_id
        WHERE r.send_id=? AND c.owner=? AND c.is_batch=0 AND s.finished_at IS NULL
          AND r.message_id IS NULL AND r.submitted_message IS NULL ORDER BY r.rowid`).all(id, owner)
      if (results.length !== row.total) throw conflict()
      const queued = new Set(recipients)
      for (const result of results) {
        const to = String(result.recipient)
        if (queued.has(to) && result.status === 'pending') continue
        if (queued.has(to) || result.status !== 'failed' ||
            failureDetails(String(result.error)).errorKey !== 'recipientBlocked' ||
            !(Date.parse(String(result.finished_at)) < due)) throw conflict()
        restore.push(to)
      }
      if (tasks.length + restore.length !== row.total) throw conflict()
      recipients = results.map(result => String(result.recipient))
    }
    const revision = digest([id, row.scheduled_at, row.message, row.personalization, tasks[0].fingerprint,
      tasks.map(task => [task.recipient, task.origins]), restore])
    return { row, tasks, revision, recipients, restore }
  }

  scheduleDraft(id: string) {
    const { row, revision, recipients } = this.pendingSchedule(this.wa.account().owner, id)
    const images = this.readImages(id, Number(row.image_count)).map(image =>
      'data:' + image.mimetype + ';base64,' + image.data.toString('base64'))
    return { revision, recipients, scheduledAt: row.scheduled_at, message: row.message, images }
  }

  editSchedule(id: string, revision: string, scheduled: number, body: SendBody) {
    const { owner } = this.wa.account()
    const { db } = this
    const images = body.images ?? []
    const imageHash = imageFingerprint(images)
    const { result, cleanup } = transaction(db, () => {
      const current = this.pendingSchedule(owner, id)
      if (revision !== current.revision) throw new ApiError(409, 'O registo mudou. Atualize e reveja os dados.')
      requireFuture([scheduled], Date.now())
      const { row, recipients, tasks, restore } = current
      const origins = new Set(tasks.map(task => String(task.origins)))
      this.blocks.check(owner, recipients, [...origins].flatMap(key => JSON.parse(key)))
      const opening = this.controls.schedule(owner)
      for (const key of origins) if (!Number.isFinite(opening(scheduled, key))) throw incompatible()
      const message = this.library.text(body)
      const sameText = message === row.message
      const { templateId, resolvePlaceholders, placeholderRevisions, locale, timeZone } = body
      const updatePersonalization = !sameText || [templateId, resolvePlaceholders, placeholderRevisions, locale, timeZone]
        .some(value => value !== undefined)
      const personalization = updatePersonalization ? this.personalize(message, {
        ...body, resolvePlaceholders: resolvePlaceholders ?? (templateId !== undefined || (sameText && !!row.personalization))
      }, recipients) : row.personalization
      const fingerprint = digest([message, imageHash])
      this.controls.admit(owner, recipients, scheduled, fingerprint, body.allowDuplicate, id)
      // Abrir o editor não altera a fila. Repor apenas ao guardar, após validar todos os destinos.
      if (restore.length) {
        const size = db.prepare('SELECT count(*) AS n FROM tasks WHERE owner=?').get(owner)!
        if (Number(size.n) + restore.length > this.config.capacity) throw busy(1)
        const insert = db.prepare(`INSERT INTO tasks(id,owner,recipient,direct,sync,created,expires,scheduled,
            session_id,fingerprint,origins,allow_duplicate,paused_at)
          SELECT id,owner,?,direct,sync,created,expires,scheduled,session_id,fingerprint,origins,allow_duplicate,paused_at
          FROM tasks WHERE owner=? AND id=? AND recipient=?`)
        const reset = db.prepare(`UPDATE channel_send_results SET status='pending',error=NULL,finished_at=NULL
          WHERE send_id=? AND recipient=?`)
        for (const to of restore) {
          insert.run(to, owner, id, tasks[0].recipient)
          reset.run(id, to)
        }
      }
      // Atualizar no lugar mantém o ID, os destinos, as pausas e o recibo de admissão.
      const scheduledAt = new Date(scheduled).toISOString()
      const table = row.direct ? 'direct_sends' : 'channel_sends'
      db.prepare(`UPDATE ${table} SET message=?,scheduled_at=?,personalization=?,image_count=? WHERE id=?`)
        .run(message, scheduledAt, personalization, images.length, id)
      db.prepare('UPDATE tasks SET scheduled=?,fingerprint=?,allow_duplicate=? WHERE owner=? AND id=?')
        .run(scheduled, fingerprint, Number(body.allowDuplicate === true), owner, id)
      db.prepare('DELETE FROM send_images WHERE id=?').run(id)
      this.insertImages(id, images)
      // A imagem antiga deixa de ser válida mesmo que a nova cópia falhe.
      const cleanup = this.images?.detach(owner, [id])
      return { result: { sendId: id, status: 'pending', total: recipients.length, scheduledAt }, cleanup }
    })
    cleanup?.()
    try {
      if (images.length) this.images?.put(owner, id, images)
    } catch { /* A fila conserva os anexos mesmo sem cache de reenvio. */ }
    this.wake()
    return result
  }

  private personalize(message: string, body: SendBody, recipients: string[]) {
    const { locale = fallback, resolvePlaceholders = body.templateId !== undefined, timeZone = defaultZone } = body
    if (!resolvePlaceholders && Array.from(message).length > 4096) throw new ApiError(400, 'Máximo de 4096 caracteres.')
    if (resolvePlaceholders && body.placeholderRevisions !== undefined) {
      this.library.checkPlaceholderRevisions(message, body.placeholderRevisions)
    }
    return resolvePlaceholders && message
      ? JSON.stringify(this.library.snapshot(message, timeZone, recipients, locale)) : null
  }

  // Remove uma mensagem agendada ainda não recolhida pela fila. Devolve false se já em processamento.
  cancel(id: string) {
    if (this.db.prepare("SELECT 1 FROM tasks WHERE id=? AND phase<>'queued'").get(id)) return false
    // Manter o recibo impede que uma repetição do pedido recrie o agendamento cancelado.
    return this.db.prepare('DELETE FROM tasks WHERE id=?').run(id).changes > 0
  }

  setIntervalEnabled(enabled: boolean) {
    const { owner } = this.wa.account()
    this.controls.setIntervalEnabled(owner, enabled)
    this.wake()
    return this.controls.status(owner)
  }

  updateLimits(limits: Partial<Limits>) {
    const { owner } = this.wa.account()
    this.controls.save(owner, limits)
    this.wake()
    return this.controls.status(owner)
  }

  // Não alterar uma submissão que já foi entregue ao socket.
  private interruptUnsent(owner: string, reason: string, id?: string) {
    const tasks = transaction(this.db, () => {
      const tasks = this.db.prepare(`SELECT * FROM tasks WHERE owner=? AND phase<>'submitting'
        AND (? IS NULL OR (id=? AND sync=0))`).all(owner, id ?? null, id ?? null) as Task[]
      for (const task of tasks) this.finish(task, { status: 'interrupted', error: new ApiError(409, reason) })
      return tasks
    })
    for (const task of tasks) {
      this.active.get(taskKey(task.id, task.recipient))?.abort()
      this.counts.interrupted++
      if (task.sync) {
        const error = new ApiError(409, reason)
        error.submission = 'not_submitted'
        this.notify(task.id, { status: 'interrupted', error })
      }
    }
    return tasks.length
  }

  // Verificar as origens guardadas em cada tarefa, incluindo adições posteriores.
  private channelPeers(task: Task) {
    if (task.origins === '[]') return [task]
    return this.db.prepare(`SELECT * FROM tasks WHERE owner=? AND id=? AND phase<>'submitting'
      AND EXISTS (SELECT 1 FROM json_each(tasks.origins) WHERE value IN (SELECT value FROM json_each(?)))`)
      .all(task.owner, task.id, task.origins) as Task[]
  }

  // Antes da primeira submissão agendada, verificar também os membros que vêm depois.
  private rejectBlockedChannels(task: Task) {
    const blocked = this.db.prepare(`SELECT t.*, b.name, b.type FROM tasks t
      JOIN blocks b ON b.owner=t.owner AND b.id=t.recipient
      WHERE t.owner=? AND t.id=? AND t.origins<>'[]'`).all(task.owner, task.id) as
      (Task & { name: string | null, type: Recipient['type'] })[]
    if (!blocked.length) return false
    const failed = transaction(this.db, () => {
      let count = 0
      for (const member of blocked) {
        const error = blockedError({ type: member.type, id: member.recipient, name: member.name })
        for (const peer of this.channelPeers(member)) {
          if (this.finish(peer, { status: 'failed', error })) count++
        }
      }
      return count
    })
    this.counts.failed += failed
    return failed > 0
  }

  setBlocks(recipients: (Recipient & { name?: string })[], blocked: boolean) {
    const { owner } = this.wa.account()
    const abort: string[] = []
    const failed = transaction(this.db, () => {
      const failed: { task: Task, outcome: Outcome }[] = []
      const partial = this.controls.limits(owner).partialChannelSend
      // Nos agendamentos futuros, process() verifica o bloqueio quando chegar a vez de enviar.
      const now = Date.now()
      const pending = `SELECT * FROM tasks WHERE owner=:owner AND phase<>'submitting'
        AND (scheduled IS NULL OR scheduled<=:now) AND `
      const byMember = this.db.prepare(pending + 'recipient=:id')
      const byChannel = this.db.prepare(`SELECT * FROM tasks WHERE owner=? AND phase<>'submitting'
        AND EXISTS (SELECT 1 FROM json_each(tasks.origins) WHERE value=?)`)
      const updateOrigins = this.db.prepare('UPDATE tasks SET origins=? WHERE owner=? AND id=? AND recipient=?')
      for (const recipient of recipients) {
        if (!blocked) {
          this.blocks.remove(owner, recipient)
          continue
        }
        const entry = this.blocks.add(owner, recipient, recipient.name)
        if (recipient.type === 'channel') {
          // Bloquear o canal remove apenas essa origem. Destinos escolhidos
          // individualmente ou ainda presentes noutro canal continuam.
          for (const task of byChannel.all(owner, recipient.id) as Task[]) {
            const remaining = (JSON.parse(String(task.origins)) as string[]).filter(id => id !== recipient.id)
            const keep = !!task.selected_direct || remaining.length > 0
            if (keep) {
              updateOrigins.run(JSON.stringify(remaining), owner, task.id, task.recipient)
              if (task.phase === 'checking') abort.push(taskKey(task.id, task.recipient))
            } else if (!task.scheduled || task.scheduled <= now) {
              const outcome: Outcome = { status: 'failed', error: blockedError(entry) }
              if (this.finish(task, outcome)) failed.push({ task, outcome })
            }
          }
          continue
        }
        const tasks = byMember.all({ ':owner': owner, ':id': recipient.id, ':now': now }) as Task[]
        for (const task of tasks) {
          const affectedTasks = partial ? [task] : this.channelPeers(task)
          for (const affectedTask of affectedTasks) {
            const outcome: Outcome = { status: 'failed', error: blockedError(entry) }
            if (this.finish(affectedTask, outcome)) failed.push({ task: affectedTask, outcome })
          }
        }
      }
      return failed
    })
    for (const { task, outcome } of failed) {
      this.active.get(taskKey(task.id, task.recipient))?.abort()
      this.counts.failed++
      if (task.sync) this.notify(task.id, outcome)
    }
    for (const key of abort) this.active.get(key)?.abort()
    this.wake()
  }

  control(id: string, action: ControlAction) {
    const { owner } = this.wa.account()
    const now = Date.now()
    const where = "WHERE id=? AND owner=? AND sync=0 AND phase<>'submitting'"
    const changed = action === 'cancel'
      ? this.interruptUnsent(owner, 'Envio cancelado antes da submissão.', id)
      : action === 'pause'
        ? this.db.prepare('UPDATE tasks SET paused_at=? ' + where + ' AND paused_at IS NULL').run(now, id, owner).changes
        : this.db.prepare(`UPDATE tasks SET paused_at=NULL ${where} AND paused_at IS NOT NULL`).run(id, owner).changes
    if (!changed) throw new ApiError(409, 'Não há destinos disponíveis para esta operação.')
    if (action === 'pause') {
      for (const row of this.db.prepare("SELECT recipient FROM tasks WHERE id=? AND owner=? AND phase='checking'").all(id, owner)) {
        this.active.get(taskKey(id, String(row.recipient)))?.abort()
      }
    }
    this.wake()
    return { changed: Number(changed) }
  }

  private restrictionVersion = 0

  async setHold(enabled: boolean, checkAccess: () => void) {
    const { owner, signal, sessionId } = this.wa.account()
    const version = this.restrictionVersion
    if (!enabled) {
      this.controls.checkRelease(owner)
      await this.wa.checkRestriction()
    }
    return retryBusy(() => {
      checkAccess()
      if (signal.aborted || sessionId !== this.wa.account().sessionId) {
        const error = new ApiError(409, 'A sessão mudou.')
        error.sessionChanged = true
        throw error
      }
      if (enabled) this.restrict(owner)
      else {
        if (version !== this.restrictionVersion || this.holds.has(owner)) throw restricted()
        this.controls.release(owner)
      }
      return this.controls.status(owner)
    })
  }

  private restrict = (owner: string, until = 0) => {
    this.restrictionVersion++
    this.holds.set(owner, Math.max(this.holds.get(owner) ?? 0, until))
    try { this.applyRestrictions() } catch { this.fault() }
    this.wake()
  }

  private applyRestrictions() {
    for (const [owner, until] of this.holds) {
      this.controls.block(owner, until)
      this.interruptUnsent(owner, restricted().message)
      this.holds.delete(owner)
    }
  }

  // Manter a ordem de entrada e agrupar destinos consecutivos com os mesmos canais.
  private timeline(owner: string, now: number, draft?: { total: number, direct: boolean, scheduled?: number | number[], origins?: string[][] }) {
    const rows = this.db.prepare(`SELECT id,direct,scheduled,paused_at,phase,origins FROM tasks
      WHERE owner=? ORDER BY rowid`).all(owner)
    const jobs = new Map<string, { id: string, direct: boolean, scheduled: number, paused: boolean,
      submitting: boolean, pending: number, next: number, end: number, incompatible: boolean }>()
    type Job = NonNullable<ReturnType<typeof jobs.get>>
    const waiting: { job: Job, origins: string, checking: boolean, remaining: number }[] = []
    function add(id: string, direct: boolean, scheduled: number, paused: boolean, phase: string, origins: string) {
      const job = jobs.get(id) ?? { id, direct, scheduled, paused, submitting: false, pending: 0,
        next: 0, end: 0, incompatible: false }
      jobs.set(id, job)
      job.pending++
      if (phase === 'submitting') job.submitting = true
      else if (!paused) {
        const last = waiting.at(-1)
        if (last?.job === job && last.origins === origins && !last.checking && phase === 'queued') last.remaining++
        else waiting.push({ job, origins, checking: phase === 'checking', remaining: 1 })
      }
    }
    for (const row of rows) add(String(row.id), !!row.direct, Number(row.scheduled), row.paused_at != null,
      String(row.phase), String(row.origins))
    if (draft) {
      const times = Array.isArray(draft.scheduled) ? draft.scheduled : [draft.scheduled ?? 0]
      for (const [index, time] of times.entries()) {
        for (let i = 0; i < draft.total; i++) {
          add(String(index), draft.direct, time, false, 'queued', JSON.stringify(draft.origins?.[i] ?? []))
        }
      }
    }
    const opening = this.controls.schedule(owner)
    const reserve = this.controls.projection(owner, now)
    let preferDirect = this.preferDirect
    let time = now + this.gateway.delay
    while (waiting.length) {
      const slot = reserve(time, false)
      let earliest = Infinity
      let chosen = -1
      let priority = -1
      for (let i = 0; i < waiting.length; i++) {
        const { job, origins, checking } = waiting[i]
        const rank = checking ? 2 : Number(job.direct === preferDirect)
        // Se a vaga já pode ser usada, só uma prioridade maior muda a escolha.
        if (earliest === slot && rank <= priority) continue
        const at = opening(Math.max(slot, job.scheduled), origins)
        if (!Number.isFinite(at)) {
          job.incompatible = true
          waiting.splice(i--, 1)
          continue
        }
        if (at < earliest || (at === earliest && rank > priority)) {
          earliest = at
          chosen = i
          priority = rank
        }
      }
      if (chosen < 0) break
      const item = waiting[chosen]
      if (!item.checking) preferDirect = !item.job.direct
      time = reserve(earliest)
      item.job.next ||= time
      item.job.end = time
      if (!--item.remaining) waiting.splice(chosen, 1)
    }
    return [...jobs.values()]
  }

  estimate(total: number, direct: boolean, scheduled?: number | number[], origins?: string[][]) {
    const { owner } = this.wa.account()
    const now = Date.now()
    const times = Array.isArray(scheduled) ? scheduled : [scheduled]
    requireFuture(times, now)
    const count = times.length
    if (count * total > this.config.capacity || count > this.config.accountSends) throw busy()
    const jobs = this.timeline(owner, now, { total, direct, scheduled, origins }).slice(-count)
    if (jobs.some(job => job.incompatible)) throw incompatible()
    return { nextAt: new Date(Math.min(...jobs.map(job => job.next))).toISOString(),
      estimatedAt: new Date(Math.max(...jobs.map(job => job.end))).toISOString() }
  }

  queues() {
    const { owner } = this.wa.account()
    const now = Date.now()
    const limits = this.controls.status(owner)
    const slot = this.controls.availability(owner, limits)
    const delayed = this.recovering || this.gateway.stalled || this.storageFault || this.gateway.delay > 0
    const details = this.db.prepare(`SELECT d.recipient AS target,d.name,d.created_at AS createdAt,
        d.scheduled_at AS scheduledAt,d.status,1 AS total,0 AS sent,0 AS failed,0 AS interrupted,
        CASE WHEN d.recipient LIKE '%@g.us' THEN 'group' ELSE 'person' END AS mode
      FROM direct_sends d WHERE d.id=:id AND d.owner=:owner
      UNION ALL
      SELECT s.channel_id,coalesce(s.channel_name,c.name),s.created_at,s.scheduled_at,s.status,s.total,
        count(*) FILTER (WHERE r.status='sent'),count(*) FILTER (WHERE r.status='failed'),
        count(*) FILTER (WHERE r.status='interrupted'),CASE WHEN c.is_batch THEN 'batch' ELSE 'channel' END
      FROM channel_sends s JOIN channels c ON c.id=s.channel_id
      JOIN channel_send_results r ON r.send_id=s.id WHERE s.id=:id AND c.owner=:owner GROUP BY s.id`)
    const items = this.timeline(owner, now).map(job => {
      const row = details.get({ ':owner': owner, ':id': job.id })!
      const state = job.incompatible ? 'incompatible' : job.paused ? 'paused' : job.submitting ? 'submitting'
        : job.scheduled > now ? 'scheduled' : delayed ? 'blocked'
        : slot.daily > now && slot.daily >= slot.hourly ? 'daily'
        : slot.hourly > now ? 'hourly' : job.next > now ? 'waiting' : 'processing'
      return { ...row, state, sendId: job.id, pending: job.pending, paused: job.paused,
        nextAt: job.next && !delayed ? new Date(job.next).toISOString() : null,
        estimatedAt: job.end && !job.incompatible && !delayed ? new Date(job.end).toISOString() : null }
    })
    return { items, hourly: limits.hourly, daily: limits.daily, hourlyUsed: limits.hourlyUsed,
      dailyUsed: limits.dailyUsed, intervalMs: SendControls.effectiveInterval(limits) }
  }

  admit(input: Admission & { deadline: number }): Promise<Result>
  admit(input: Admission): AdmissionReceipt
  admit(input: Admission): AdmissionReceipt | Promise<Result> {
    const { owner, sessionId } = this.wa.account()
    const { body, direct = false, deadline, scheduledAt } = input
    const { locale = fallback, resolvePlaceholders = body.templateId !== undefined, timeZone = defaultZone } = body
    // Omitir o idioma predefinido conserva os recibos de integrações anteriores.
    const options = { resolvePlaceholders, timeZone, locale: locale === fallback ? undefined : locale }
    const key = input.key && digest(input.key)
    const content = [...input.content]
    if (resolvePlaceholders) content.push(options)
    const images = body.images ?? []
    const imageHash = imageFingerprint(images)
    if (key && imageHash) content.push({ image: imageHash })
    const config = this.config
    const now = Date.now()
    const times = Array.isArray(scheduledAt) ? scheduledAt : [scheduledAt]
    const db = this.db
    if (this.draining || this.stopped || this.storageFault || this.resetPending) throw unavailable()
    this.gateway.select(owner)
    const admission = transaction<{ id: string, recipient?: string, response?: AdmissionReceipt | Result, occurrences?: Receipt[], replay?: boolean }>(db, () => {
      db.prepare(`DELETE FROM receipts WHERE expires<=? AND NOT ${receiptActive}`).run(now)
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
      requireFuture(times, now)
      const message = this.library.text(body)
      const { recipients, channel, sources, origins, individuallySelected } = input.expand()
      this.blocks.check(owner, recipients, channel ? [channel] : sources)
      const total = recipients.length
      if (total > config.batchSize) {
        const error = new ApiError(400, `Máximo de ${config.batchSize} destinos por envio.`)
        error.total = total
        throw error
      }
      const originKeys = recipients.map(to => JSON.stringify(channel ? [channel] : origins?.get(to) ?? []))
      const personalization = this.personalize(message, body, recipients)
      db.prepare('DELETE FROM admissions WHERE created<=?').run(now - 60000)
      const quota = db.prepare('SELECT count(*) AS n,min(created) AS first FROM admissions WHERE owner=?').get(owner)!
      if (Number(quota.n) + times.length > config.accountSends) throw busy(Math.max(1, Math.ceil((Number(quota.first ?? now) + 60000 - now) / 1000)))
      const fingerprint = digest([message, imageHash])
      const allowDuplicate = body.allowDuplicate === true
      if (channel || sources?.length) {
        const opening = this.controls.schedule(owner)
        for (const key of new Set(originKeys)) {
          for (const time of times) {
            if (!Number.isFinite(opening(time ?? now, key))) throw incompatible()
          }
        }
      }
      const check = (time?: number) => this.controls.admit(owner, recipients, time ?? now, fingerprint, allowDuplicate)
      const limits = check(times[0])
      const intervalMs = SendControls.effectiveInterval(limits)
      const available = Math.max(this.controls.availability(owner, limits, now).at, now + this.gateway.delay)
      const size = db.prepare('SELECT count(*) AS n FROM tasks WHERE owner=?').get(owner)!
      const retryAfter = (start: number) => Math.max(1, Math.ceil((start - now) / 1000))
      const excess = Number(size.n) + total * times.length - config.capacity
      if (excess > 0) throw busy(retryAfter(available + (excess - 1) * intervalMs))
      if (deadline) {
        if (this.gateway.delay) throw new ApiError(503, 'Circuito suspenso.', retryAfter(available))
        if (this.gateway.stalled || this.recovering) throw busy(retryAfter(available))
        const start = Number(size.n) && (intervalMs || Number(size.n) >= Math.min(limits.hourly, limits.daily))
          ? this.timeline(owner, now, { total: 1, direct: true }).at(-1)!.next : available
        if (start >= deadline) throw busy(retryAfter(start))
      }
      const occurrences = times.map((schedule, index): Receipt => {
        // A verificação de repetição também vê as ocorrências anteriores da transação.
        if (index) check(schedule)
        const id = randomUUID()
        const date = new Date(now).toISOString()
        const scheduledDate = schedule ? new Date(schedule).toISOString() : null
        db.prepare('INSERT INTO admissions VALUES (?,?)').run(owner, now)
        this.insertImages(id, images)
        if (direct) {
          db.prepare(`INSERT INTO direct_sends(id,owner,recipient,message,status,created_at,scheduled_at,personalization,image_count)
            VALUES (?,?,?,?,'pending',?,?,?,?)`).run(id, owner, recipients[0], message, date, scheduledDate, personalization, images.length)
        } else {
          if (!channel) db.prepare(`INSERT INTO channels(id,owner,name,created_at,updated_at,is_batch)
            VALUES (?,?,'Seleção múltipla',?,?,1)`).run(id, owner, date, date)
          db.prepare(`INSERT INTO channel_sends(id,channel_id,status,total,created_at,scheduled_at,message,personalization,image_count,channel_name)
            SELECT ?,id,'pending',?,?,?,?,?,?,name FROM channels WHERE id=?`).run(id, total, date, scheduledDate, message, personalization, images.length, channel ?? id)
          const add = db.prepare("INSERT INTO channel_send_results(send_id,recipient,status) VALUES (?,?,'pending')")
          for (const to of recipients) add.run(id, to)
          if (sources?.length) {
            const saveSource = db.prepare('INSERT INTO send_sources(id,channel,name) SELECT ?,id,name FROM channels WHERE id=? AND owner=?')
            for (const source of new Set(sources)) saveSource.run(id, source, owner)
          }
        }
        // Zero significa que a espera assíncrona não expira. O prazo de execução
        // só começa quando o destino é retirado da fila para verificação.
        const expires = deadline ?? 0
        const insert = db.prepare(`INSERT INTO tasks(id,owner,recipient,direct,sync,created,expires,scheduled,
          session_id,fingerprint,origins,allow_duplicate,selected_direct) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`)
        for (const [index, to] of recipients.entries()) {
          insert.run(id, owner, to, +direct, Number(!!deadline), now, expires, schedule ?? null, sessionId,
            fingerprint, originKeys[index], Number(allowDuplicate), Number(direct || individuallySelected?.has(to) === true))
        }
        return { sendId: id, status: 'pending', total, ...(scheduledDate ? { scheduledAt: scheduledDate } : {}) }
      })
      const id = occurrences[0].sendId
      const response = deadline ? undefined : Array.isArray(scheduledAt)
        ? { ...occurrences[0], receipts: occurrences } : occurrences[0]
      if (key) db.prepare('INSERT INTO receipts(owner,key,hash,id,expires,response,code) VALUES (?,?,?,?,?,?,?)').run(owner, key, digest(content), id,
        now + config.retention, response ? JSON.stringify(response) : null, response ? 202 : null)
      return { id, recipient: recipients[0], response, occurrences }
    })
    if (images.length && this.images) for (const occurrence of admission.occurrences ?? []) {
      try { this.images.put(owner, occurrence.sendId, images) } catch {}
    }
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
      this.closeChannelSend(id)
    }
    return true
  }

  // Fecha um envio de canal/lote quando já não restam tarefas, alinhando o
  // estado com os resultados guardados. Sem efeito enquanto houver trabalho ativo.
  private closeChannelSend(id: string) {
    this.db.prepare(`UPDATE channel_sends SET finished_at=?,status=CASE
      WHEN EXISTS(SELECT 1 FROM channel_send_results WHERE send_id=? AND status='interrupted') THEN 'interrupted'
      WHEN EXISTS(SELECT 1 FROM channel_send_results WHERE send_id=? AND status='failed') THEN 'completed_with_errors'
      ELSE 'completed' END WHERE id=? AND NOT EXISTS (SELECT 1 FROM tasks WHERE id=?)`)
      .run(new Date().toISOString(), id, id, id, id)
  }

  // Devolve uma verificação assíncrona à fila sem consumir o seu prazo nem
  // deixar o histórico a indicar um envio ativo que já não está em curso.
  private requeue(task: Task) {
    if (task.sync) return
    transaction(this.db, () => {
      const changed = this.db.prepare("UPDATE tasks SET phase='queued',expires=0 WHERE id=? AND recipient=? AND phase='checking'")
        .run(task.id, task.recipient)
      if (!changed.changes) return
      if (this.db.prepare("SELECT 1 FROM tasks WHERE id=? AND phase IN ('checking','submitting')").get(task.id)) return
      if (task.direct) {
        this.db.prepare("UPDATE direct_sends SET status='pending' WHERE id=? AND finished_at IS NULL").run(task.id)
      } else {
        this.db.prepare(`UPDATE channel_sends SET status='pending' WHERE id=? AND finished_at IS NULL
          AND NOT EXISTS (SELECT 1 FROM channel_send_results WHERE send_id=? AND status<>'pending')`).run(task.id, task.id)
      }
    })
  }

  // Repõe tarefas sem verificação ativa na fila e alinha o estado dos envios
  // cujo registo ficou "em curso" apesar de já não existir trabalho ativo.
  private resetTasks() {
    this.db.exec("UPDATE tasks SET phase='queued',expires=0")
    const release = (table: 'direct_sends' | 'channel_sends', deliveredCheck = '') => {
      this.db.exec(`UPDATE ${table} SET status='pending'
        WHERE finished_at IS NULL AND status='running'
          AND EXISTS (SELECT 1 FROM tasks WHERE tasks.id=${table}.id AND tasks.phase='queued')
          AND NOT EXISTS (SELECT 1 FROM tasks WHERE tasks.id=${table}.id AND tasks.phase IN ('checking','submitting'))
          ${deliveredCheck}`)
    }
    release('direct_sends')
    release('channel_sends', `AND NOT EXISTS (SELECT 1 FROM channel_send_results
      WHERE send_id=channel_sends.id AND status<>'pending')`)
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
    if (!this.stopped && Number.isFinite(ms)) this.timer = setTimeout(this.wake, Math.min(ms, 2147483647))
  }

  private busyAttempts = 0
  private scheduled = false
  readonly wake = () => {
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
    this.applyRestrictions()
    const status = this.wa.getStatus()
    const account = status.status === 'connected' && status.paired ? this.wa.account() : undefined
    if (this.resetPending || this.storageFault) {
      // As operações abortadas libertam as suas chaves em finally e voltam a acordar a fila.
      if (this.active.size) return
      transaction(db, () => {
        this.cancelWhere(this.resetPending ? '1' : "sync=1 OR phase='submitting'")
        this.resetTasks()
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
    if (db.prepare("SELECT 1 FROM tasks WHERE phase='queued' AND sync=1 AND expires<=?").get(now)) {
      transaction(db, () => this.cancelWhere("phase='queued' AND sync=1 AND expires<=?", now))
    }
    const next = db.prepare(`SELECT min(nullif(expires,0)) AS expiry,count(*) AS waiting,
        min(CASE WHEN scheduled IS NOT NULL AND scheduled>? THEN scheduled END) AS due
      FROM tasks WHERE phase='queued' AND paused_at IS NULL`).get(now)!
    if (!next.waiting) return
    const expiry = next.expiry == null ? Infinity : Math.max(1, Number(next.expiry) - now)
    const due = next.due == null ? Infinity : Math.max(1, Number(next.due) - now)
    if (!account || this.recovering || this.gateway.full || this.occupied >= this.config.concurrency) return this.schedule(Math.min(expiry, due))
    if (this.controls.hold(account.owner)) {
      this.interruptUnsent(account.owner, restricted().message)
      return
    }
    const limits = this.controls.limits(account.owner)
    const delay = Math.max(this.gateway.delay, this.controls.availability(account.owner, limits, now).at - now)
    if (delay) return this.schedule(Math.min(expiry, due, delay))
    const opening = this.controls.schedule(account.owner, limits.sendWindow)
    let nextOpening = Infinity
    let rowId
    const candidates = db.prepare(`SELECT t.rowid,t.origins FROM tasks t
      WHERE t.phase='queued' AND t.paused_at IS NULL AND t.owner=? AND (t.scheduled IS NULL OR t.scheduled<=?) AND NOT EXISTS
        (SELECT 1 FROM tasks a WHERE a.id=t.id AND a.phase<>'queued')
      ORDER BY (t.direct=?) DESC,t.rowid`).iterate(account.owner, now, +this.preferDirect)
    for (const candidate of candidates) {
      const at = opening(now, String(candidate.origins))
      if (at <= now) {
        rowId = candidate.rowid
        break
      }
      nextOpening = Math.min(nextOpening, at)
    }
    if (rowId == null) return this.schedule(Math.min(expiry, due, nextOpening - now))
    const task = db.prepare(`SELECT t.*,coalesce(d.message,s.message) AS message, coalesce(d.image_count,s.image_count) AS imageCount,
        coalesce(d.personalization,s.personalization) AS personalization FROM tasks t
      LEFT JOIN direct_sends d ON d.id=t.id LEFT JOIN channel_sends s ON s.id=t.id
      WHERE t.rowid=?`).get(rowId) as Task
    if (task.scheduled && !task.direct && !limits.partialChannelSend &&
        db.prepare("SELECT 1 FROM channel_sends WHERE id=? AND status='pending'").get(task.id) &&
        this.rejectBlockedChannels(task)) return this.wake()
    if (!task.sync) task.expires = Date.now() + this.config.ttl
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
      this.blocks.checkTask(task)
      const submit = await this.gateway.call(account, 'read',
        () => this.wa.prepare(task.recipient, task.message, account), task.expires, session)
      for (;;) {
        const next = this.controls.availability(owner).at
        if (next <= Date.now()) break
        // Uma outra validação concorrente pode ter usado a última vaga.
        // Devolver o destino à fila evita manter uma consulta ativa até amanhã.
        if (!task.sync) {
          this.requeue(task)
          return
        }
        await sleep(Math.min(next, task.expires) - Date.now(), undefined, { signal })
        if (Date.now() >= task.expires) throw timeoutError()
      }
      // O prazo abrange o álbum inteiro, incluindo a leitura dos anexos.
      const sendDeadline = Math.min(task.expires, Date.now() + this.config.timeout)
      const result = await this.gateway.call(account, 'send', () => {
        if (this.draining || this.stopped || signal.aborted || this.wa.account().owner !== owner) throw unavailable()
        const { text, images } = transaction(this.db, () => {
          // A lista do canal pode mudar enquanto decorre a consulta ao WhatsApp.
          const current = this.db.prepare(`UPDATE tasks SET phase='submitting'
            WHERE id=? AND recipient=? AND phase='checking' AND paused_at IS NULL RETURNING origins`)
            .get(task.id, task.recipient) as { origins: string } | undefined
          if (!current) {
            const error = unavailable()
            error.local = true
            throw error
          }
          this.blocks.checkTask({ owner, recipient: task.recipient, origins: current.origins })
          const images = this.readImages(task.id, task.imageCount)
          const message = task.personalization
            ? resolveMessage(task.message, JSON.parse(task.personalization), task.recipient, submit.recipientName)
            : task.message
          if (Date.now() >= sendDeadline) throw timeoutError()
          this.controls.record(owner, task.recipient, task.fingerprint, current.origins, !!task.allow_duplicate)
          if (task.direct) this.db.prepare('UPDATE direct_sends SET submitted_message=? WHERE id=?').run(message, task.id)
          else this.db.prepare('UPDATE channel_send_results SET submitted_message=? WHERE send_id=? AND recipient=?')
            .run(message, task.id, task.recipient)
          return { text: message, images }
        })
        task.phase = 'submitting'
        const waiter = this.waiting.get(task.id)
        if (waiter) waiter.submitted = true
        const pending = submit(text, images, sendDeadline)
        this.controls.submitted(owner)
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
      }, sendDeadline, session)
      this.recoveryAttempt = 0
      outcome = { status: 'sent', result }
    } catch (error) {
      if (this.stopped || this.storageFault || this.resetPending) return
      if (isStorageError(error) && (task.sync || !isBusy(error))) throw error
      if (error instanceof OutsideWindow && task.phase !== 'submitting') {
        if (task.sync) outcome = { status: 'failed', error }
        else {
          await retryBusy(() => {
            if (!this.stopped) this.requeue(task)
          })
          return
        }
      } else if (task.phase !== 'submitting' && !task.sync && Date.now() < task.expires && (this.draining || signal.aborted || this.gateway.delay || this.gateway.full || isBusy(error))) {
        await retryBusy(() => {
          if (!this.stopped) this.requeue(task)
        })
        return
      } else if (task.phase === 'submitting') {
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
    this.wa.session.off('restricted', this.restrict)
    this.wa.session.off('online', this.wake)
    this.wa.session.off('offline', this.wake)
    this.wa.session.off('reset', this.reset)
    for (const controller of this.active.values()) controller.abort()
    try {
      transaction(this.db, () => this.cancelWhere(this.resetPending ? '1' : "sync=1 OR phase='submitting'"))
    } catch { this.fault() }
  }
}
