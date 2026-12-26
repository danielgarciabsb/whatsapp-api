import type { DatabaseSync } from 'node:sqlite'
import { ApiError } from './resilience.ts'

export type Recipient = { type: 'person' | 'group' | 'channel', id: string }
export type BlockChange = Recipient & { blocked: boolean }
type Block = Recipient & { name: string | null, blockedAt: string }

export function blockedError({ type, id, name }: Block) {
  const label = type === 'person' ? (name ? `${name} (+${id})` : '+' + id) : name || id
  const subject = type === 'channel' ? 'canal' : type === 'group' ? 'grupo' : 'destinatário'
  const error = new ApiError(409, `O ${subject} ${label} foi bloqueado.`)
  error.submission = 'not_submitted'
  return error
}

export class Blocks {
  constructor(private db: DatabaseSync) {
    db.exec(`CREATE TABLE IF NOT EXISTS blocks (
      owner TEXT NOT NULL, type TEXT NOT NULL, id TEXT NOT NULL, name TEXT, blocked_at TEXT NOT NULL,
      PRIMARY KEY(owner, type, id)
    )`)
  }

  list(owner: string) {
    return this.db.prepare(`SELECT type,id,name,blocked_at AS blockedAt FROM blocks
      WHERE owner=? ORDER BY blocked_at DESC, rowid DESC`).all(owner) as Block[]
  }

  remove(owner: string, { type, id }: Recipient) {
    this.db.prepare('DELETE FROM blocks WHERE owner=? AND type=? AND id=?').run(owner, type, id)
  }

  add(owner: string, { type, id }: Recipient, name?: string) {
    this.db.prepare('INSERT OR IGNORE INTO blocks(owner,type,id,name,blocked_at) VALUES (?,?,?,?,?)')
      .run(owner, type, id, name || null, new Date().toISOString())
    return this.db.prepare('SELECT type,id,name,blocked_at AS blockedAt FROM blocks WHERE owner=? AND type=? AND id=?')
      .get(owner, type, id) as Block
  }

  check(owner: string, recipients: Iterable<string>, channels: Iterable<string> = []) {
    const lookup = this.db.prepare('SELECT type,id,name FROM blocks WHERE owner=? AND type=? AND id=?')
    const check = (type: string, id: string) => {
      const row = lookup.get(owner, type, id)
      if (row) throw blockedError(row as Block)
    }
    for (const id of channels) check('channel', id)
    for (const id of recipients) check(id.endsWith('@g.us') ? 'group' : 'person', id)
  }

  checkTask({ owner, id, recipient, direct }: { owner: string, id: string, recipient: string, direct: number }) {
    const sources = direct ? [] : this.db.prepare(`SELECT channel_id AS channel FROM channel_sends WHERE id=?
      UNION ALL SELECT channel FROM send_sources WHERE id=?`).all(id, id)
    this.check(owner, [recipient], sources.map(row => String(row.channel)))
  }
}
