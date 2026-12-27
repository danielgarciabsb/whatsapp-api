import { randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import type { SendImage } from './images.ts'
import { transaction } from './storage.ts'

export type CachedImage = { position: number, mimetype: string }
const extension: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' }

export class ImageCache {
  private readonly filePrefix: string

  constructor(private db: DatabaseSync, readonly directory: string, private limit: number) {
    mkdirSync(directory, { recursive: true, mode: 0o700 })
    db.exec(`CREATE TABLE IF NOT EXISTS image_cache (
      seq INTEGER PRIMARY KEY AUTOINCREMENT,
      owner TEXT NOT NULL,
      send_id TEXT NOT NULL,
      position INTEGER NOT NULL,
      mimetype TEXT NOT NULL,
      file TEXT NOT NULL,
      UNIQUE(send_id, position)
    )`)
    db.exec('CREATE INDEX IF NOT EXISTS image_cache_owner ON image_cache(owner, send_id)')
    db.exec('CREATE TABLE IF NOT EXISTS image_cache_identity (id INTEGER PRIMARY KEY CHECK(id=1), namespace TEXT NOT NULL)')
    db.prepare('INSERT OR IGNORE INTO image_cache_identity VALUES (1,?)').run(randomUUID())
    const identity = db.prepare('SELECT namespace FROM image_cache_identity WHERE id=1').get() as { namespace: string }
    this.filePrefix = identity.namespace + '-'
    this.sweep()
  }

  put(owner: string, sendId: string, images: SendImage[]) {
    if (!images.length) return
    const obsolete: string[] = []
    const written: string[] = []
    try {
      transaction(this.db, () => {
        for (const row of this.db.prepare('SELECT file FROM image_cache WHERE send_id=?').all(sendId) as { file: string }[]) {
          obsolete.push(row.file)
        }
        this.db.prepare('DELETE FROM image_cache WHERE send_id=?').run(sendId)
        const insert = this.db.prepare('INSERT INTO image_cache(owner,send_id,position,mimetype,file) VALUES (?,?,?,?,?)')
        for (const [position, image] of images.entries()) {
          const file = this.filePrefix + randomUUID() + '.' + (extension[image.mimetype] ?? 'img')
          writeFileSync(join(this.directory, file), image.data, { mode: 0o600 })
          written.push(file)
          insert.run(owner, sendId, position, image.mimetype, file)
        }
        const excess = Number((this.db.prepare('SELECT count(*) AS n FROM image_cache').get() as { n: number }).n) - this.limit
        if (excess > 0) {
          const remove = this.db.prepare(`SELECT seq,file FROM image_cache ORDER BY seq LIMIT ?`).all(excess) as { seq: number, file: string }[]
          const drop = this.db.prepare('DELETE FROM image_cache WHERE seq=?')
          for (const row of remove) {
            drop.run(row.seq)
            obsolete.push(row.file)
          }
        }
      })
    } catch (error) {
      for (const file of written) this.unlink(file)
      throw error
    }
    for (const file of obsolete) this.unlink(file)
  }

  list(owner: string, sendId: string): CachedImage[] {
    return this.db.prepare('SELECT position,mimetype FROM image_cache WHERE owner=? AND send_id=? ORDER BY position')
      .all(owner, sendId) as CachedImage[]
  }

  get(owner: string, sendId: string, position: number) {
    const row = this.db.prepare('SELECT mimetype,file FROM image_cache WHERE owner=? AND send_id=? AND position=?')
      .get(owner, sendId, position) as { mimetype: string, file: string } | undefined
    if (!row) return undefined
    try {
      return { data: readFileSync(join(this.directory, row.file)), mimetype: row.mimetype }
    } catch {
      return undefined
    }
  }

  remove(owner: string, sendIds: string[]) {
    if (!sendIds.length) return
    const obsolete: string[] = []
    transaction(this.db, () => {
      const select = this.db.prepare('SELECT file FROM image_cache WHERE owner=? AND send_id=?')
      const drop = this.db.prepare('DELETE FROM image_cache WHERE owner=? AND send_id=?')
      for (const sendId of sendIds) {
        for (const row of select.all(owner, sendId) as { file: string }[]) obsolete.push(row.file)
        drop.run(owner, sendId)
      }
    })
    for (const file of obsolete) this.unlink(file)
  }

  private sweep() {
    try {
      const known = new Set((this.db.prepare('SELECT file FROM image_cache').all() as { file: string }[]).map(row => row.file))
      for (const file of readdirSync(this.directory)) {
        if (file.startsWith(this.filePrefix) && !known.has(file)) this.unlink(file)
      }
    } catch {}
  }

  private unlink(file: string) {
    try { rmSync(join(this.directory, file), { force: true }) } catch {}
  }
}
