import { createHash, randomUUID } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { ApiError, type WhatsApp } from './whatsapp.ts'

export type ChannelInput = { name: string, recipients: string[] }
export type Selection = { recipients: string[], channelIds: string[] }
export type HistoryQuery = { mode?: string, status?: string, q?: string, offset?: string }
const normalize = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
type Account = ReturnType<WhatsApp['account']>

export class Channels {
  private db: DatabaseSync
  private closed = false
  private queues = new WeakMap<AbortSignal, Promise<void>>()

  constructor(private wa: WhatsApp, path: string) {
    this.db = new DatabaseSync(path)
    this.db.exec(`
      PRAGMA foreign_keys = ON;
      CREATE TABLE IF NOT EXISTS direct_sends (
        id TEXT PRIMARY KEY, owner TEXT NOT NULL, recipient TEXT NOT NULL, name TEXT,
        message TEXT NOT NULL, status TEXT NOT NULL, created_at TEXT NOT NULL,
        finished_at TEXT, message_id TEXT, error TEXT
      );
      CREATE INDEX IF NOT EXISTS direct_owner ON direct_sends(owner, created_at);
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
        status TEXT NOT NULL, total INTEGER NOT NULL, created_at TEXT NOT NULL, finished_at TEXT, message TEXT
      );
      CREATE INDEX IF NOT EXISTS sends_channel ON channel_sends(channel_id, created_at);
      CREATE TABLE IF NOT EXISTS channel_send_results (
        send_id TEXT NOT NULL REFERENCES channel_sends ON DELETE CASCADE,
        recipient TEXT NOT NULL, status TEXT NOT NULL, message_id TEXT, error TEXT,
        PRIMARY KEY(send_id, recipient)
      );
    `)
    this.db.function('normalize', value => normalize(String(value)))
    const columns = this.db.prepare('PRAGMA table_info(channel_sends)').all()
    if (!columns.some(column => column.name === 'message')) {
      this.db.exec('ALTER TABLE channel_sends ADD COLUMN message TEXT')
    }
    if (!this.db.prepare('PRAGMA table_info(channels)').all().some(column => column.name === 'is_batch')) {
      this.db.exec('ALTER TABLE channels ADD COLUMN is_batch INTEGER NOT NULL DEFAULT 0')
    }
    this.interrupt()
  }

  private transaction<T>(work: () => T) {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const result = work()
      this.db.exec('COMMIT')
      return result
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }

  private interrupt(id?: string) {
    this.transaction(() => {
      if (!id) this.db.prepare("UPDATE direct_sends SET status='interrupted', finished_at=? WHERE finished_at IS NULL")
        .run(new Date().toISOString())
      this.db.prepare("UPDATE channel_send_results SET status='interrupted' WHERE status='pending' AND (? IS NULL OR send_id=?)")
        .run(id ?? null, id ?? null)
      this.db.prepare("UPDATE channel_sends SET status='interrupted', finished_at=? WHERE finished_at IS NULL AND (? IS NULL OR id=?)")
        .run(new Date().toISOString(), id ?? null, id ?? null)
    })
  }

  close() {
    this.closed = true
    this.interrupt()
    this.db.close()
  }

  list() {
    return this.db.prepare(`SELECT c.id, c.name, c.created_at AS createdAt, c.updated_at AS updatedAt,
      (SELECT count(*) FROM channel_recipients WHERE channel_id=c.id) AS total
      FROM channels c WHERE owner=? AND is_batch=0 ORDER BY updated_at DESC`).all(this.wa.account().owner)
  }

  get(id: string) {
    const row = this.db.prepare('SELECT id,name,created_at AS createdAt,updated_at AS updatedAt FROM channels WHERE owner=? AND is_batch=0 AND id=?')
      .get(this.wa.account().owner, id)
    if (!row) throw new ApiError(404, 'Canal inexistente.')
    const recipients = this.db.prepare('SELECT recipient FROM channel_recipients WHERE channel_id=? ORDER BY rowid')
      .all(id).map(row => String(row.recipient))
    return { ...row, total: recipients.length, recipients }
  }

  save(input: ChannelInput, existing?: string) {
    const id = existing ?? randomUUID()
    const now = new Date().toISOString()
    const name = input.name.trim()
    return this.transaction(() => {
      if (existing) {
        this.get(id)
        this.db.prepare('UPDATE channels SET name=?, updated_at=? WHERE id=?').run(name, now, id)
        this.db.prepare('DELETE FROM channel_recipients WHERE channel_id=?').run(id)
      } else {
        this.db.prepare('INSERT INTO channels(id,owner,name,created_at,updated_at) VALUES (?,?,?,?,?)').run(id, this.wa.account().owner, name, now, now)
      }
      const insert = this.db.prepare('INSERT INTO channel_recipients(channel_id,type,recipient) VALUES (?,?,?)')
      for (const to of input.recipients) insert.run(id, to.endsWith('@g.us') ? 'group' : 'person', to)
      return this.get(id)
    })
  }

  remove(id: string) {
    this.get(id)
    this.db.prepare('DELETE FROM channels WHERE id=?').run(id)
    return { deleted: true }
  }

  async sendDirect(to: string, message: string) {
    const account = this.wa.account()
    const id = randomUUID()
    this.db.prepare(`INSERT INTO direct_sends(id,owner,recipient,message,status,created_at)
      VALUES (?,?,?,?,'running',?)`).run(id, account.owner, to, message, new Date().toISOString())
    const finish = (status: string, messageId: string | null, error: string | null, name?: string) => {
      if (this.closed) return
      this.db.prepare(`UPDATE direct_sends SET status=?,message_id=?,error=?,name=?,finished_at=?
        WHERE id=? AND finished_at IS NULL`).run(status, messageId, error, name ?? null, new Date().toISOString(), id)
    }
    const interrupt = () => finish('interrupted', null, null)
    account.signal.addEventListener('abort', interrupt, { once: true })
    try {
      const result = await this.wa.send(to, message, account)
      finish('sent', result.id, null, result.name)
      return { id: result.id }
    } catch (error) {
      finish('failed', null, error instanceof ApiError ? error.message : 'Falha ao comunicar com o WhatsApp.')
      throw error
    } finally {
      account.signal.removeEventListener('abort', interrupt)
    }
  }

  allHistory({ mode, status, q, offset }: HistoryQuery) {
    const owner = this.wa.account().owner
    const rows = this.db.prepare(`
      SELECT * FROM (
        SELECT id AS sendId, CASE WHEN recipient LIKE '%@g.us' THEN 'group' ELSE 'person' END AS mode,
          recipient AS target, name, message, status, 1 AS total, created_at AS createdAt,
          finished_at AS finishedAt, message_id AS messageId, error FROM direct_sends WHERE owner=?
        UNION ALL
        SELECT s.id, CASE WHEN c.is_batch THEN 'batch' ELSE 'channel' END, c.id, c.name, s.message, s.status, s.total, s.created_at,
          s.finished_at, NULL, NULL FROM channel_sends s JOIN channels c ON c.id=s.channel_id WHERE c.owner=?
      ) h
      WHERE (? IS NULL OR mode=?) AND (? IS NULL OR status=?)
        AND (? IS NULL OR instr(normalize(coalesce(name,'') || ' ' || target || ' ' || coalesce(message,'')), ?)
          OR (mode IN ('channel','batch') AND EXISTS (SELECT 1 FROM channel_send_results r
            WHERE r.send_id=h.sendId AND instr(r.recipient, ?))))
      ORDER BY createdAt DESC, sendId DESC LIMIT 31 OFFSET ?
    `).all(owner, owner, mode ?? null, mode ?? null, status ?? null, status ?? null,
      q || null, normalize(q ?? ''), q ?? '', Number(offset ?? 0))
    return { items: rows.slice(0, 30), hasMore: rows.length > 30 }
  }

  deleteSend(id: string) {
    const owner = this.wa.account().owner
    return this.transaction(() => {
      const direct = this.db.prepare('SELECT finished_at FROM direct_sends WHERE owner=? AND id=?').get(owner, id)
      const row = direct ?? this.db.prepare(`SELECT s.finished_at,c.is_batch FROM channel_sends s
        JOIN channels c ON c.id=s.channel_id WHERE c.owner=? AND s.id=?`).get(owner, id)
      if (!row) throw new ApiError(404, 'Envio inexistente.')
      if (!row.finished_at) throw new ApiError(409, 'Aguarde a conclusão do envio.')
      if (row.is_batch) this.db.prepare('DELETE FROM channels WHERE is_batch=1 AND id=?').run(id)
      else this.db.prepare(direct ? 'DELETE FROM direct_sends WHERE id=?' : 'DELETE FROM channel_sends WHERE id=?').run(id)
      return { deleted: true }
    })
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
    const query = `SELECT id AS sendId,status,total,message,created_at AS createdAt,finished_at AS finishedAt
      FROM channel_sends WHERE channel_id=?`
    if (!sendId) return this.db.prepare(query + ' ORDER BY rowid DESC').all(id)
    const send = this.db.prepare(query + ' AND id=?').get(id, sendId)
    if (!send) throw new ApiError(404, 'Envio inexistente.')
    const results = this.db.prepare(`SELECT recipient,status,message_id AS messageId,error
      FROM channel_send_results WHERE send_id=? ORDER BY rowid`).all(sendId)
    return { ...send, results }
  }

  preview({ recipients, channelIds }: Selection) {
    const { owner } = this.wa.account()
    const targets = new Set(recipients)
    for (const id of new Set(channelIds)) {
      for (const to of this.get(id).recipients) targets.add(to)
    }
    if (!targets.size) throw new ApiError(400, 'Selecione pelo menos um destinatário.')
    const list = [...targets]
    const version = createHash('sha256').update(JSON.stringify([owner, list])).digest('hex')
    return { recipients: list, version }
  }

  submitBatch(selection: Selection, message: string, version: string) {
    const preview = this.preview(selection)
    if (preview.version !== version) throw new ApiError(409, 'Os destinatários mudaram. Feche e reveja a seleção.')
    return this.enqueue(preview.recipients, message)
  }

  submit(id: string, message: string) {
    return this.enqueue(this.get(id).recipients, message, id)
  }

  private enqueue(recipients: string[], message: string, channelId?: string) {
    const account = this.wa.account()
    const total = recipients.length
    const sendId = randomUUID()
    const now = new Date().toISOString()
    this.transaction(() => {
      // A lista avulsa pertence apenas ao envio e desaparece com o relatório.
      if (!channelId) {
        this.db.prepare(`INSERT INTO channels(id,owner,name,created_at,updated_at,is_batch)
          VALUES (?,?,'Seleção múltipla',?,?,1)`).run(sendId, account.owner, now, now)
      }
      this.db.prepare(`INSERT INTO channel_sends(id,channel_id,status,total,created_at,message)
        VALUES (?,?,'pending',?,?,?)`).run(sendId, channelId ?? sendId, total, now, message)
      const insert = this.db.prepare("INSERT INTO channel_send_results VALUES (?,?,'pending',NULL,NULL)")
      for (const to of recipients) insert.run(sendId, to)
    })
    const cancel = () => { if (!this.closed) this.interrupt(sendId) }
    account.signal.addEventListener('abort', cancel, { once: true })
    // Uma consulta pendente na ligação anterior não deve bloquear uma nova sessão.
    const queue = this.queues.get(account.signal) ?? Promise.resolve()
    this.queues.set(account.signal, queue.then(async () => {
      try {
        await this.process(account, sendId, recipients, message)
      } catch {
        cancel()
      } finally {
        account.signal.removeEventListener('abort', cancel)
      }
    }))
    return { sendId, status: 'pending', total }
  }

  private async process(account: Account, id: string, recipients: string[], message: string) {
    const active = () => !this.closed && !account.signal.aborted && this.wa.account().owner === account.owner
    if (this.closed) return
    if (!active()) return this.interrupt(id)
    if (!this.db.prepare("UPDATE channel_sends SET status='running' WHERE id=?").run(id).changes) return
    let failed = false
    for (const to of recipients) {
      if (!active()) break
      let messageId = null
      let error = null
      try {
        messageId = (await this.wa.send(to, message, account)).id
      } catch (e) {
        failed = true
        error = e instanceof ApiError ? e.message : 'Falha ao comunicar com o WhatsApp.'
      }
      if (!active()) break
      const result = this.db.prepare(`UPDATE channel_send_results SET status=?,message_id=?,error=?
        WHERE send_id=? AND recipient=?`).run(error ? 'failed' : 'sent', messageId, error, id, to)
      if (!result.changes) return
    }
    if (this.closed) return
    if (!active()) return this.interrupt(id)
    this.db.prepare('UPDATE channel_sends SET status=?,finished_at=? WHERE id=?')
      .run(failed ? 'completed_with_errors' : 'completed', new Date().toISOString(), id)
  }
}
