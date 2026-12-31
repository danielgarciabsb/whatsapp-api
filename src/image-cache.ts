// Copyright (c) 2026 https://github.com/danielgarciabsb
import { randomUUID } from 'node:crypto'
import { mkdirSync, readdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { maxImageBytes, type SendImage } from './images.ts'
import { transaction } from './storage.ts'
import { readCachedFile, writePrivateFileAtomically } from './atomic-file.ts'

export type CachedImage = { position: number, mimetype: string }
const extension: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' }

const validName = (name: string) => !!name && !/[\\/:]/.test(name) && name !== '.' && name !== '..'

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
    if (!validName(identity.namespace)) throw new Error('Identificador de cache inválido.')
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
          writePrivateFileAtomically(join(this.directory, file), image.data)
          written.push(file)
          insert.run(owner, sendId, position, image.mimetype, file)
        }
        this.trim(obsolete)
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
    if (!row || !validName(row.file)) return undefined
    try {
      return { data: readCachedFile(join(this.directory, row.file), maxImageBytes), mimetype: row.mimetype }
    } catch {
      return undefined
    }
  }

  remove(owner: string, sendIds: string[]) {
    const cleanup = transaction(this.db, () => this.detach(owner, sendIds))
    cleanup()
  }

  // A alteração do histórico e a remoção dos registos da cache são atómicas.
  // O chamador executa a limpeza física após o commit.
  detach(owner: string, sendIds: string[]) {
    if (!sendIds.length) return () => {}
    const obsolete: string[] = []
    const drop = this.db.prepare('DELETE FROM image_cache WHERE owner=? AND send_id=? RETURNING file')
    for (const sendId of sendIds) {
      for (const row of drop.all(owner, sendId)) obsolete.push(String(row.file))
    }
    return () => { for (const file of obsolete) this.unlink(file) }
  }

  // Remover os ficheiros só depois de confirmar a transação.
  private trim(obsolete: string[]) {
    const removed = this.db.prepare(`DELETE FROM image_cache WHERE seq <= (
      SELECT seq FROM image_cache ORDER BY seq DESC LIMIT 1 OFFSET ?
    ) RETURNING file`).all(this.limit)
    for (const row of removed) obsolete.push(String(row.file))
  }

  private sweep() {
    let files: Set<string> | undefined
    try { files = new Set(readdirSync(this.directory)) } catch {}
    const obsolete: string[] = []
    transaction(this.db, () => {
      if (files) {
        const drop = this.db.prepare('DELETE FROM image_cache WHERE seq=?')
        for (const row of this.db.prepare('SELECT seq,file FROM image_cache').all()) {
          if (!files.delete(String(row.file))) drop.run(row.seq)
        }
      }
      this.trim(obsolete)
    })
    for (const file of obsolete) this.unlink(file)
    // A diretoria pode ser partilhada com outras bases.
    for (const file of files ?? []) {
      if (file.startsWith(this.filePrefix)) this.unlink(file)
    }
  }

  private unlink(file: string) {
    if (!validName(file)) return
    try { rmSync(join(this.directory, file), { force: true }) } catch {}
  }
}
