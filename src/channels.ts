// Copyright (c) 2026 https://github.com/danielgarciabsb
import { blockedError, type Recipient } from './blocks.ts'
import { instanceLock, transaction, openPrivateDatabase } from './storage.ts'
import { messageKey } from './library.ts'
import { SendQueue, type SendBody } from './queue.ts'
import { serializeWindow, validWindow, type SendWindow, type Settings } from './config.ts'
import { ImageCache } from './image-cache.ts'
import { PanelCredentials } from './panel-auth.ts'
import { createHash, randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { ApiError, type WhatsApp } from './whatsapp.ts'

export type ChannelInput = { name: string, recipients: string[], sendWindow?: SendWindow | null, revision?: string }
export type Favorite = Recipient & { favorite: boolean }
export type Selection = { recipients: string[], channelIds: string[] }
export type SelectionPreview = Selection & { channelVersions?: Record<string, string> }
export type HistoryPeriod = { from: string, until: string }
export type ScheduleSelection = { sendId: string, revision: string }
export type HistoryQuery = Partial<HistoryPeriod> & {
  scheduleIndex?: '1', messageKey?: string, scheduledFrom?: string, scheduledUntil?: string
  mode?: string, status?: string, q?: string, offset?: string, order?: 'scheduled', activity?: 'sent' | 'failed' | 'processing'
}
export const normalize = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()

const clearableDirect = 'owner=? AND finished_at IS NOT NULL AND NOT submission_pending(id)'
const clearableChannel = `channel_id IN (SELECT id FROM channels WHERE owner=?)
  AND finished_at IS NOT NULL AND NOT submission_pending(id)`

// O resumo e o filtro usam os mesmos resultados, mesmo num lote que atravessa a meia-noite.
// Em SQLite, CROSS JOIN começa pelo intervalo indexado, mesmo sem estatísticas de ANALYZE.
const periodResults = `
  SELECT id AS sendId, status FROM direct_sends
    WHERE owner=:owner AND finished_at>=:from AND finished_at<:until
  UNION ALL
  SELECT r.send_id, r.status FROM channel_send_results r
    CROSS JOIN channel_sends s ON s.id=r.send_id CROSS JOIN channels c ON c.id=s.channel_id
    WHERE c.owner=:owner AND r.finished_at>=:from AND r.finished_at<:until`

function periodParams({ from, until }: Partial<HistoryPeriod>) {
  if (!from || !until || !(Date.parse(from) < Date.parse(until))) {
    throw new ApiError(400, 'Pedido inválido. Verifique o formato e os limites em /docs.')
  }
  return { ':from': new Date(from).toISOString(), ':until': new Date(until).toISOString() }
}

const versionOf = (recipients: string[]) => createHash('sha256').update(JSON.stringify(recipients)).digest('hex')

function versions(name: string, recipients: string[], raw: unknown) {
  const sendWindow: SendWindow | null = raw ? JSON.parse(String(raw)) : null
  return { sendWindow, total: recipients.length, version: versionOf(recipients),
    revision: versionOf([name, ...recipients, ...(raw ? [String(raw)] : [])]) }
}

export class Channels {
  private db!: DatabaseSync
  private lock?: DatabaseSync
  readonly queue: SendQueue
  readonly panelCredentials: PanelCredentials
  private images!: ImageCache
  private temporaryImages?: string

  constructor(private wa: WhatsApp, path: string, private config: Settings, heldLock?: DatabaseSync) {
    if (!heldLock) this.lock = instanceLock(path)
    try {
      this.db = openPrivateDatabase(path)
      this.initialize()
      this.panelCredentials = new PanelCredentials(this.db)
      const directory = config.imageCacheDirectory ??
        (path === ':memory:' ? this.temporaryImages = mkdtempSync(join(tmpdir(), 'whatsapp-images-')) : join(dirname(path), 'image-cache'))
      this.images = new ImageCache(this.db, directory, config.imageCacheLimit)
      this.queue = new SendQueue(this.db, wa, config, this.images)
    } catch (error) {
      this.closeStorage()
      throw error
    }
  }

  private initialize() {
    this.db.exec(`
      PRAGMA journal_mode=WAL;
      PRAGMA synchronous=FULL;
      PRAGMA foreign_keys = ON;
      CREATE TABLE IF NOT EXISTS direct_sends (
        id TEXT PRIMARY KEY, owner TEXT NOT NULL, recipient TEXT NOT NULL, name TEXT,
        message TEXT NOT NULL, status TEXT NOT NULL, created_at TEXT NOT NULL,
        scheduled_at TEXT, finished_at TEXT, message_id TEXT, error TEXT
      );
      CREATE INDEX IF NOT EXISTS direct_owner ON direct_sends(owner, created_at);
      CREATE INDEX IF NOT EXISTS direct_finished ON direct_sends(owner, finished_at) WHERE finished_at IS NOT NULL;
      CREATE TABLE IF NOT EXISTS favorites (
        owner TEXT NOT NULL, type TEXT NOT NULL, id TEXT NOT NULL,
        PRIMARY KEY(owner, type, id)
      );
      CREATE TABLE IF NOT EXISTS channels (
        id TEXT PRIMARY KEY, owner TEXT NOT NULL, name TEXT NOT NULL,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS channels_owner ON channels(owner, updated_at);
      CREATE TABLE IF NOT EXISTS channel_recipients (
        channel_id TEXT NOT NULL REFERENCES channels ON DELETE CASCADE,
        type TEXT NOT NULL, recipient TEXT NOT NULL, name TEXT,
        PRIMARY KEY(channel_id, recipient)
      );
      CREATE TABLE IF NOT EXISTS channel_sends (
        id TEXT PRIMARY KEY, channel_id TEXT NOT NULL REFERENCES channels ON DELETE CASCADE,
        status TEXT NOT NULL, total INTEGER NOT NULL, created_at TEXT NOT NULL, scheduled_at TEXT, finished_at TEXT, message TEXT
      );
      CREATE INDEX IF NOT EXISTS sends_channel ON channel_sends(channel_id, created_at);
      CREATE TABLE IF NOT EXISTS channel_send_results (
        send_id TEXT NOT NULL REFERENCES channel_sends ON DELETE CASCADE,
        recipient TEXT NOT NULL, status TEXT NOT NULL, message_id TEXT, error TEXT, finished_at TEXT,
        PRIMARY KEY(send_id, recipient)
      );
    `)
    if (!this.db.prepare('PRAGMA table_info(channels)').all().some(column => column.name === 'send_window')) {
      this.db.exec('ALTER TABLE channels ADD COLUMN send_window TEXT')
    }
    this.db.function('normalize', value => normalize(String(value)))
    this.db.function('digits', value => String(value ?? '').replace(/[^0-9]/g, ''))
    const columns = this.db.prepare('PRAGMA table_info(channel_sends)').all()
    if (!columns.some(column => column.name === 'channel_name')) {
      this.db.exec('ALTER TABLE channel_sends ADD COLUMN channel_name TEXT')
    }
    if (!columns.some(column => column.name === 'message')) {
      this.db.exec('ALTER TABLE channel_sends ADD COLUMN message TEXT')
    }
    if (!columns.some(column => column.name === 'scheduled_at')) {
      this.db.exec('ALTER TABLE channel_sends ADD COLUMN scheduled_at TEXT')
    }
    if (!this.db.prepare('PRAGMA table_info(direct_sends)').all().some(column => column.name === 'scheduled_at')) {
      this.db.exec('ALTER TABLE direct_sends ADD COLUMN scheduled_at TEXT')
    }
    if (!this.db.prepare('PRAGMA table_info(channels)').all().some(column => column.name === 'is_batch')) {
      this.db.exec('ALTER TABLE channels ADD COLUMN is_batch INTEGER NOT NULL DEFAULT 0')
    }
  }

  close() {
    try { this.queue.stop() } finally { this.closeStorage() }
  }

  private closeStorage() {
    try { this.db?.close() } finally {
      try { this.lock?.close() } finally {
        if (this.temporaryImages) rmSync(this.temporaryImages, { recursive: true, force: true })
        this.temporaryImages = undefined
      }
    }
  }

  list() {
    return this.db.prepare(`SELECT c.id, c.name, c.send_window AS sendWindow, c.created_at AS createdAt, c.updated_at AS updatedAt,
      (SELECT json_group_array(recipient ORDER BY rowid) FROM channel_recipients WHERE channel_id=c.id) AS targets
      FROM channels c WHERE owner=? AND is_batch=0 ORDER BY updated_at DESC`).all(this.wa.account().owner)
      .map(({ targets, ...row }) => {
        const recipients: string[] = JSON.parse(String(targets))
        return { ...row, preview: recipients.length <= 3 ? recipients : undefined, id: String(row.id), name: String(row.name), ...versions(String(row.name), recipients, row.sendWindow) }
      })
  }

  favorites() {
    return this.db.prepare('SELECT type,id FROM favorites WHERE owner=?').all(this.wa.account().owner)
  }

  setFavorite({ type, id, favorite }: Favorite) {
    const { owner } = this.wa.account()
    if (favorite) {
      if (type === 'channel') this.get(id)
      this.db.prepare('INSERT OR IGNORE INTO favorites(owner,type,id) VALUES (?,?,?)').run(owner, type, id)
    } else {
      this.db.prepare('DELETE FROM favorites WHERE owner=? AND type=? AND id=?').run(owner, type, id)
    }
    return { type, id, favorite }
  }

  setBlocks(recipients: Recipient[], blocked: boolean) {
    const channel = this.db.prepare('SELECT name FROM channels WHERE owner=? AND is_batch=0 AND id=?')
    const { owner } = this.wa.account()
    const targets = recipients.map(({ type, id }) => {
      if (!blocked) return { type, id }
      if (type !== 'channel') return { type, id, name: this.wa.recipientName?.(id) }
      const row = channel.get(owner, id)
      if (!row) throw new ApiError(404, 'Canal inexistente.')
      return { type, id, name: String(row.name) }
    })
    this.queue.setBlocks(targets, blocked)
  }

  get(id: string) {
    const row = this.db.prepare('SELECT id,name,send_window AS sendWindow,created_at AS createdAt,updated_at AS updatedAt FROM channels WHERE owner=? AND is_batch=0 AND id=?')
      .get(this.wa.account().owner, id)
    if (!row) throw new ApiError(404, 'Canal inexistente.')
    const recipients = this.db.prepare('SELECT recipient FROM channel_recipients WHERE channel_id=? ORDER BY rowid')
      .all(id).map(row => String(row.recipient))
    return { ...row, name: String(row.name), recipients, ...versions(String(row.name), recipients, row.sendWindow) }
  }

  private checkRevision(id: string, revision?: string) {
    const current = this.get(id)
    if (revision !== undefined && revision !== current.revision) {
      this.queue.editConflicts++
      throw new ApiError(409, 'O canal mudou. Atualize e reveja o canal.')
    }
    return current
  }

  private changeHistory<T>(owner: string, work: () => { result: T, removed: string[] }) {
    const { result, cleanup } = transaction(this.db, () => {
      const { result, removed } = work()
      return { result, cleanup: this.images.detach(owner, removed) }
    })
    cleanup()
    return result
  }

  save(input: ChannelInput, existing?: string) {
    const id = existing ?? randomUUID()
    const now = new Date().toISOString()
    const name = input.name.trim()
    if (input.sendWindow && !validWindow(input.sendWindow)) throw new ApiError(400, 'Horário de envio inválido.')
    const { owner } = this.wa.account()
    return this.changeHistory(owner, () => {
      const previous = existing ? new Set(this.checkRevision(id, input.revision).recipients) : null
      if (existing) {
        this.db.prepare('UPDATE channels SET name=?, updated_at=? WHERE id=?').run(name, now, id)
        this.db.prepare('DELETE FROM channel_recipients WHERE channel_id=?').run(id)
      } else {
        this.db.prepare('INSERT INTO channels(id,owner,name,created_at,updated_at) VALUES (?,?,?,?,?)').run(id, owner, name, now, now)
      }
      if (input.sendWindow !== undefined) {
        this.db.prepare('UPDATE channels SET send_window=? WHERE id=?')
          .run(input.sendWindow ? serializeWindow(input.sendWindow) : null, id)
        if (existing) this.queue.wake()
      }
      const insert = this.db.prepare('INSERT INTO channel_recipients(channel_id,type,recipient) VALUES (?,?,?)')
      for (const to of input.recipients) insert.run(id, to.endsWith('@g.us') ? 'group' : 'person', to)
      let deleted: string[] = []
      if (previous) {
        const current = new Set(input.recipients)
        const added = input.recipients.filter(to => !previous.has(to))
        const removed = [...previous].filter(to => !current.has(to))
        deleted = this.queue.updateScheduledMembers(owner, id, added, removed)
      }
      return { result: this.get(id), removed: deleted }
    })
  }

  remove(id: string, revision?: string) {
    const owner = this.wa.account().owner
    return this.changeHistory(owner, () => {
      this.checkRevision(id, revision)
      const sends = this.db.prepare('SELECT id FROM channel_sends WHERE channel_id=?').all(id)
      const active = this.db.prepare(`SELECT 1 FROM channel_sends s WHERE (finished_at IS NULL OR submission_pending(s.id))
        AND (channel_id=? OR EXISTS (SELECT 1 FROM send_sources WHERE id=s.id AND channel=?))`).get(id, id)
      if (active) throw new ApiError(409, 'O canal tem envios ativos.')
      this.setFavorite({ type: 'channel', id, favorite: false })
      this.queue.blocks.remove(owner, { type: 'channel', id })
      this.db.prepare('DELETE FROM channels WHERE id=?').run(id)
      return { result: { deleted: true }, removed: sends.map(row => String(row.id)) }
    })
  }

  private progress(id: string) {
    const row = this.db.prepare(`SELECT paused_at FROM tasks WHERE id=? AND sync=0 AND phase<>'submitting' LIMIT 1`).get(id)
    return { canControl: !!row, paused: row?.paused_at != null }
  }

  directHistory(id: string) {
    const row = this.db.prepare(`SELECT id AS sendId,recipient,status,message_id AS messageId,error,message,image_count > 0 AS hasImage, image_count AS imageCount,submitted_message AS submittedMessage,
      scheduled_at AS scheduledAt,created_at AS createdAt,finished_at AS finishedAt FROM direct_sends WHERE owner=? AND id=?`)
      .get(this.wa.account().owner, id)
    if (!row) throw new ApiError(404, 'Envio inexistente.')
    return { ...row, ...this.progress(id) }
  }

  summary(period: HistoryPeriod) {
    const owner = this.wa.account().owner
    const outcomes = this.db.prepare(`SELECT count(*) FILTER (WHERE status='sent') AS sent,
      count(*) FILTER (WHERE status IN ('failed','interrupted')) AS failed
      FROM (${periodResults})`).get({ ':owner': owner, ...periodParams(period) })!
    // Um agendamento ocupa uma linha no histórico, mesmo com vários destinos.
    const open = this.db.prepare(`SELECT count(*) FILTER (WHERE scheduled) AS scheduled,
      coalesce(sum(total) FILTER (WHERE NOT scheduled),0) AS total,
      coalesce(sum(total-pending) FILTER (WHERE NOT scheduled),0) AS done
      FROM (
        SELECT coalesce(s.total,1) AS total, count(*) AS pending,
          t.scheduled IS NOT NULL AND coalesce(s.status,d.status)='pending' AS scheduled
        FROM tasks t LEFT JOIN direct_sends d ON t.direct=1 AND d.id=t.id
        LEFT JOIN channel_sends s ON t.direct=0 AND s.id=t.id
        WHERE t.owner=? GROUP BY t.id
      )`).get(owner)!
    return { ...outcomes, ...open, paused: !!open.total && this.queue.status().state === 'paused' }
  }

  // A impressão do conteúdo inclui as imagens. Conferir também alterações aos
  // destinatários e ao texto personalizado sem carregar os ficheiros da fila.
  private scheduleRevisions(owner: string) {
    const tasks = this.db.prepare(`SELECT recipient, origins, scheduled, fingerprint FROM tasks
      WHERE owner=? AND id=? ORDER BY recipient`)
    const content = this.db.prepare(`SELECT personalization FROM direct_sends WHERE owner=? AND id=?
      UNION ALL SELECT s.personalization FROM channel_sends s JOIN channels c ON c.id=s.channel_id
      WHERE c.owner=? AND s.id=?`)
    return (id: string) => versionOf([id, String(content.get(owner, id, owner, id)?.personalization ?? ''),
      JSON.stringify(tasks.all(owner, id))])
  }

  allHistory({ mode, status, q, offset, order, activity, from, until,
    scheduledFrom, scheduledUntil, messageKey, scheduleIndex }: HistoryQuery) {
    const owner = this.wa.account().owner
    const byResult = activity === 'sent' || activity === 'failed'
    const scheduledStart = scheduledFrom === undefined ? null : Date.parse(scheduledFrom)
    const scheduledEnd = scheduledUntil === undefined ? null : Date.parse(scheduledUntil)
    if ((order && status !== 'scheduled') || (!byResult && (from || until))) throw new ApiError(400, 'Pedido inválido. Verifique o formato e os limites em /docs.')
    if (((scheduledFrom || scheduledUntil || messageKey || scheduleIndex) && status !== 'scheduled') ||
        Number.isNaN(scheduledStart) || Number.isNaN(scheduledEnd) ||
        (scheduledStart !== null && scheduledEnd !== null && scheduledStart >= scheduledEnd)) {
      throw new ApiError(400, 'Pedido inválido. Verifique o formato e os limites em /docs.')
    }
    const period = byResult ? periodParams({ from, until }) : {}
    const filter = byResult ? `AND h.sendId IN (SELECT sendId FROM (${periodResults})
      WHERE ${activity === 'sent' ? "status='sent'" : "status IN ('failed','interrupted')"})`
      : activity === 'processing' ? "AND (status='running' OR (status='pending' AND scheduledAt IS NULL))" : ''
    const raw = q?.trim() ?? ''
    const term = normalize(raw)
    const digits = raw.replace(/\D/g, '').replace(/^00/, '')
    const phone = /^[+\d\s().-]+$/.test(raw) && /^\d{7,15}$/.test(digits) ? digits : null
    // Só a agenda pode pedir o índice de pendentes (limitado pela capacidade da fila).
    // Destinatários, origens e imagens continuam a ser lidos apenas para a página pedida.
    const indexed = !!(scheduleIndex || messageKey)
    const result = this.db.prepare(`
      SELECT * FROM (
        SELECT id AS sendId, CASE WHEN recipient LIKE '%@g.us' THEN 'group' ELSE 'person' END AS mode,
          recipient AS target, name, message, image_count > 0 AS hasImage, image_count AS imageCount, submitted_message AS submittedMessage, status, 1 AS total, created_at AS createdAt,
          scheduled_at AS scheduledAt, finished_at AS finishedAt, message_id AS messageId, error FROM direct_sends WHERE owner=:owner
        UNION ALL
        SELECT s.id, CASE WHEN c.is_batch THEN 'batch' ELSE 'channel' END, c.id, coalesce(s.channel_name,c.name), s.message, s.image_count > 0, s.image_count, NULL, s.status, s.total, s.created_at,
          s.scheduled_at, s.finished_at, NULL, NULL FROM channel_sends s JOIN channels c ON c.id=s.channel_id WHERE c.owner=:owner
      ) h
      WHERE (:mode IS NULL OR mode=:mode)
        AND (:status IS NULL OR status=:status
          OR (:status='scheduled' AND status='pending' AND scheduledAt IS NOT NULL)
          OR (:status='success' AND status IN ('sent','completed'))
          OR (:status='errors' AND status IN ('failed','completed_with_errors')))
        ${filter}
        AND (:scheduledFrom IS NULL OR scheduledAt >= :scheduledFrom)
        AND (:scheduledUntil IS NULL OR scheduledAt < :scheduledUntil)
        AND (:raw IS NULL OR (
          h.sendId = :raw OR h.messageId = :raw
          OR (:phone IS NOT NULL AND mode='person' AND digits(target) = :phone)
          OR instr(normalize(coalesce(name,'') || ' ' || target || ' ' || coalesce(message,'') || ' ' || coalesce(submittedMessage,'')), :term)
          OR (mode IN ('channel','batch') AND EXISTS (SELECT 1 FROM channel_send_results r
            WHERE r.send_id=h.sendId AND (r.message_id = :raw
              OR (:phone IS NOT NULL AND r.recipient NOT LIKE '%@g.us' AND digits(r.recipient) = :phone)
              OR instr(normalize(coalesce(r.name,'') || ' ' || r.recipient || ' ' || coalesce(r.submitted_message,'')), :term))))
          OR (mode='batch' AND EXISTS (SELECT 1 FROM send_sources src
            WHERE src.id=h.sendId AND (src.channel = :raw OR instr(normalize(coalesce(src.name,src.channel)), :term))))
        ))
      ORDER BY ${order === 'scheduled' ? 'scheduledAt ASC,' : ''} createdAt DESC, sendId DESC LIMIT :limit OFFSET :offset
    `).all({
      ...period, ':owner': owner, ':mode': mode ?? null, ':status': status ?? null,
      ':raw': raw || null, ':term': term, ':phone': phone, ':offset': indexed ? 0 : Number(offset ?? 0),
      ':limit': indexed ? -1 : 31,
      ':scheduledFrom': scheduledStart === null ? null : new Date(scheduledStart).toISOString(),
      ':scheduledUntil': scheduledEnd === null ? null : new Date(scheduledEnd).toISOString()
    })
    const revisionOf = scheduleIndex && this.scheduleRevisions(owner)
    const messages = new Map<string, { key: string, message: string, count: number }>()
    const matches: (ScheduleSelection & { scheduledAt: string, mode: string, target: string, name: string | null, messageKey: string })[] = []
    const start = Number(offset ?? 0)
    const rows = !indexed ? result : result.filter(row => {
      const message = String(row.message ?? '')
      const option = messages.get(message) ?? { key: versionOf([message]), message, count: 0 }
      option.count++
      messages.set(message, option)
      if (messageKey && option.key !== messageKey) return false
      if (revisionOf) matches.push({
        sendId: String(row.sendId), scheduledAt: String(row.scheduledAt), messageKey: option.key,
        mode: String(row.mode), target: String(row.target), name: row.name == null ? null : String(row.name),
        revision: revisionOf(String(row.sendId))
      })
      return true
    }).slice(start, start + 31)
    const destinations = this.db.prepare(`SELECT recipient,name,status,message_id AS messageId,submitted_message AS submittedMessage,error FROM channel_send_results
      WHERE send_id=? ORDER BY rowid`)
    const sources = this.db.prepare('SELECT channel AS id,name FROM send_sources WHERE id=? ORDER BY rowid')
    const items = rows.slice(0, 30).map(row => ({
      ...row, ...this.progress(String(row.sendId)),
      destinations: row.mode === 'channel' || row.mode === 'batch'
        ? destinations.all(row.sendId)
        : [{ recipient: row.target, name: row.name, status: row.status, messageId: row.messageId, submittedMessage: row.submittedMessage, error: row.error }],
      sources: row.mode === 'batch' ? sources.all(row.sendId) : [],
      cachedImages: this.images.list(owner, String(row.sendId))
    }))
    return { items, hasMore: rows.length > 30,
      ...(scheduleIndex && { scheduleIndex: { messages: [...messages.values()], matches } }) }
  }

  hasClearableHistory() {
    const owner = this.wa.account().owner
    return !!this.db.prepare(`SELECT 1 FROM direct_sends WHERE ${clearableDirect}
      UNION ALL SELECT 1 FROM channel_sends WHERE ${clearableChannel} LIMIT 1`).get(owner, owner)
  }

  clearHistory() {
    const owner = this.wa.account().owner
    return this.changeHistory(owner, () => {
      const direct = this.db.prepare(`DELETE FROM direct_sends WHERE ${clearableDirect} RETURNING id`).all(owner)
      const channels = this.db.prepare(`DELETE FROM channel_sends WHERE ${clearableChannel} RETURNING id`).all(owner)
      this.db.prepare(`DELETE FROM channels WHERE owner=? AND is_batch=1
        AND NOT EXISTS (SELECT 1 FROM channel_sends WHERE channel_id=channels.id)`).run(owner)
      const removed = [...direct, ...channels].map(row => String(row.id))
      return { result: { deleted: removed.length }, removed }
    })
  }

  deleteSend(id: string, cancelOnly = false) {
    const owner = this.wa.account().owner
    return this.changeHistory(owner, () => {
      this.removeSend(owner, id, cancelOnly)
      return { result: { deleted: true }, removed: [id] }
    })
  }

  cancelSchedules(selection: ScheduleSelection[]) {
    const owner = this.wa.account().owner
    return this.changeHistory(owner, () => {
      const revisionOf = this.scheduleRevisions(owner)
      for (const { sendId, revision } of selection) {
        if (revision !== revisionOf(sendId)) throw new ApiError(409, 'Os agendamentos mudaram. Reveja a seleção.')
        this.removeSend(owner, sendId, true)
      }
      return { result: { deleted: selection.length }, removed: selection.map(item => item.sendId) }
    })
  }

  private removeSend(owner: string, id: string, cancelOnly: boolean) {
    const direct = this.db.prepare('SELECT status,finished_at,scheduled_at FROM direct_sends WHERE owner=? AND id=?').get(owner, id)
    const row = direct ?? this.db.prepare(`SELECT s.status,s.finished_at,s.scheduled_at,c.is_batch FROM channel_sends s
      JOIN channels c ON c.id=s.channel_id WHERE c.owner=? AND s.id=?`).get(owner, id)
    if (!row) throw new ApiError(404, 'Envio inexistente.')
    // Entre destinatários, as tarefas restantes podem estar todas em fila num envio já iniciado.
    const canCancel = row.status === 'pending' && row.scheduled_at
    if (cancelOnly) {
      if (row.finished_at) throw new ApiError(409, 'O envio já foi concluído. Consulte os resultados.')
      if (!row.scheduled_at) throw new ApiError(409, 'Só é possível cancelar envios agendados ainda pendentes.')
      if (!canCancel || this.queue.submitting(id) || !this.queue.cancel(id)) {
        throw new ApiError(409, 'O envio já está a ser processado. Consulte os resultados.')
      }
    } else {
      if (this.queue.submitting(id)) throw new ApiError(409, 'Aguarde a conclusão do envio.')
      if (!row.finished_at && !(canCancel && this.queue.cancel(id))) {
        throw new ApiError(409, row.scheduled_at ? 'O envio já está a ser processado.' : 'Aguarde a conclusão do envio.')
      }
    }
    if (row.is_batch) this.db.prepare('DELETE FROM channels WHERE is_batch=1 AND id=?').run(id)
    else this.db.prepare(direct ? 'DELETE FROM direct_sends WHERE id=?' : 'DELETE FROM channel_sends WHERE id=?').run(id)
  }

  cachedImage(sendId: string, position: number) {
    return this.images.get(this.wa.account().owner, sendId, position)
  }
  history(id: string, sendId?: string) {
    this.get(id)
    return this.report(id, sendId)
  }

  batchHistory(sendId: string) {
    const row = this.db.prepare('SELECT id FROM channels WHERE owner=? AND is_batch=1 AND id=?')
      .get(this.wa.account().owner, sendId)
    if (!row) throw new ApiError(404, 'Envio inexistente.')
    return this.report(sendId, sendId)
  }

  private report(id: string, sendId?: string) {
    const query = `SELECT id AS sendId,status,total,message,image_count > 0 AS hasImage, image_count AS imageCount,scheduled_at AS scheduledAt,created_at AS createdAt,finished_at AS finishedAt,
      coalesce(channel_name,(SELECT name FROM channels WHERE id=channel_sends.channel_id)) AS name
      FROM channel_sends WHERE channel_id=?`
    if (!sendId) return this.db.prepare(query + ' ORDER BY rowid DESC').all(id)
      .map(row => ({ ...row, ...this.progress(String(row.sendId)) }))
    const send = this.db.prepare(query + ' AND id=?').get(id, sendId)
    if (!send) throw new ApiError(404, 'Envio inexistente.')
    const results = this.db.prepare(`SELECT recipient,name,status,message_id AS messageId,error,submitted_message AS submittedMessage
      FROM channel_send_results WHERE send_id=? ORDER BY rowid`).all(sendId)
    return { ...send, ...this.progress(sendId), results }
  }

  preview({ recipients, channelIds, channelVersions }: SelectionPreview) {
    const { owner } = this.wa.account()
    const blocked = new Map(this.queue.blocks.list(owner).map(entry => [entry.id, entry]))
    const partial = this.queue.controls.limits(owner).partialChannelSend
    const skipped = new Set<string>()
    const sources = [...new Set(channelIds)].filter(id => !blocked.has(id))
    const targets = new Set(recipients.filter(to => !blocked.has(to)))
    const origins = new Map<string, string[]>()
    for (const id of sources) {
      const channel = this.get(id)
      if (channelVersions && channelVersions[id] !== channel.version) {
        throw new ApiError(409, 'Os destinatários mudaram. Feche e reveja o canal.')
      }
      for (const to of channel.recipients) {
        if (blocked.has(to)) {
          skipped.add(to)
          continue
        }
        targets.add(to)
        if (!origins.has(to)) origins.set(to, [])
        origins.get(to)!.push(id)
      }
    }
    if ((!partial && skipped.size) || !targets.size) {
      const first = blocked.get(skipped.values().next().value ?? recipients[0] ?? channelIds[0])
      if (first) throw blockedError(first, partial ? 1 : skipped.size)
      throw new ApiError(400, 'Selecione pelo menos um destinatário.')
    }
    if (targets.size > this.config.batchSize) {
      const error = new ApiError(400, `Máximo de ${this.config.batchSize} destinos por envio.`)
      error.total = targets.size
      throw error
    }
    const list = [...targets]
    const version = createHash('sha256').update(JSON.stringify([owner, list])).digest('hex')
    return { recipients: list, version, origins, sources, skipped: skipped.size }
  }

  submitBatch(body: Selection & SendBody & { version: string }, key?: string, scheduledAt?: number | number[]) {
    const { recipients, channelIds, version } = body
    return this.queue.admit({
      key, content: ['batch', recipients, channelIds, version, messageKey(body), scheduledAt], body, scheduledAt,
      expand: () => {
        const preview = this.preview(body)
        if (preview.version !== version) throw new ApiError(409, 'Os destinatários mudaram. Feche e reveja a seleção.')
        return { recipients: preview.recipients, sources: preview.sources, origins: preview.origins,
          individuallySelected: new Set(recipients) }
      }
    })
  }

  submit(id: string, body: SendBody & { version?: string, expectedRecipients?: string[] }, key?: string, scheduledAt?: number | number[]) {
    const { version, expectedRecipients } = body
    const message = messageKey(body)
    const content: unknown[] = version === undefined ? ['channel', id, message, scheduledAt] : ['channel', id, message, version, scheduledAt]
    if (expectedRecipients) content.push({ expectedRecipients })
    return this.queue.admit({
      key, content,
      body, scheduledAt,
      expand: () => {
        const channelVersions = version === undefined ? undefined : { [id]: version }
        const { recipients } = this.preview({ recipients: [], channelIds: [id], channelVersions })
        if (expectedRecipients && (recipients.length !== expectedRecipients.length ||
            recipients.some((to, i) => to !== expectedRecipients[i]))) {
          throw new ApiError(409, 'Os destinatários mudaram. Feche e reveja o canal.')
        }
        return { recipients, channel: id }
      }
    })
  }
}
