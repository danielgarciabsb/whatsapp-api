// Copyright (c) 2026 https://github.com/danielgarciabsb
import { randomUUID } from 'node:crypto'
import { existsSync, realpathSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { instanceLock, transaction, openPrivateDatabase } from './storage.ts'

const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/
const persistent = (path?: string) => path && path !== ':memory:' ? path : undefined

function removeDatabase(path: string) {
  for (const suffix of ['', '-wal', '-shm', '-journal']) rmSync(path + suffix, { force: true })
}

function removeFiles(directory: string, owned: (name: string) => boolean) {
  if (!existsSync(directory)) return
  const target = realpathSync(directory)
  for (const file of readdirSync(target, { withFileTypes: true })) {
    if (file.isFile() && owned(file.name)) rmSync(join(target, file.name), { force: true })
  }
}

// A cache pode ser partilhada. Conservar a base até remover também as imagens
// antigas, cujos nomes ainda não incluíam o identificador da instalação.
function clearImages(path: string, directory: string) {
  if (!existsSync(path)) return
  const db = openPrivateDatabase(path)
  try {
    const table = db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?")
    if (!table.get('image_cache')) return
    const known = new Set(db.prepare('SELECT file FROM image_cache').all().map(row => row.file))
    const namespace = table.get('image_cache_identity') &&
      db.prepare('SELECT namespace FROM image_cache_identity WHERE id=1').get()?.namespace
    removeFiles(directory, name => known.has(name) ||
      (typeof namespace === 'string' && uuid.test(namespace) && name.startsWith(namespace + '-')))
  } finally { db.close() }
}

// A sessão do Baileys e os métodos de acesso nunca saem das bases originais.
// Uma interrupção antes ou depois do commit permite repetir a mesma limpeza.
function clearDataTables(path: string, database: 'session' | 'channels') {
  if (!existsSync(path)) return
  const db = openPrivateDatabase(path)
  try {
    db.exec('PRAGMA foreign_keys=OFF')
    transaction(db, () => {
      if (database === 'session') {
        db.exec('DROP TABLE IF EXISTS panel_contacts; DROP TABLE IF EXISTS session_probe')
        return
      }
      const tables = db.prepare(`SELECT name FROM sqlite_schema WHERE type='table'
        AND name NOT GLOB 'sqlite_*' AND name NOT IN ('panel_credentials', 'panel_access_settings')`).all()
      for (const { name } of tables) db.exec('DROP TABLE "' + String(name).replaceAll('"', '""') + '"')
    })
    db.exec('VACUUM')
  } finally { db.close() }
}

export type ResetMode = 'factory' | 'storage'

// Os bloqueios de instância sobrevivem ao fecho e à recriação das bases.
export class Installation {
  readonly channelsLock?: DatabaseSync
  readonly chatLock?: DatabaseSync
  private markers?: Record<ResetMode, string>
  private completed?: string
  resetId?: string

  constructor(readonly channels: string, readonly chat: string, private session?: string, private cache?: string) {
    this.channelsLock = instanceLock(channels)
    try {
      this.chatLock = instanceLock(chat)
      const path = persistent(channels) ?? persistent(chat) ?? persistent(session)
      if (path) {
        this.markers = { factory: path + '.factory-reset', storage: path + '.storage-clear' }
        this.completed = path + '.reset-id'
        if (existsSync(this.markers.storage)) this.erase('storage')
        else if (existsSync(this.markers.factory)) this.erase('factory')
        else if (existsSync(this.completed)) {
          const id = readFileSync(this.completed, 'utf8')
          if (uuid.test(id.replace(/^storage:/, ''))) this.resetId = id
        }
      }
    } catch (error) {
      this.close()
      throw error
    }
  }

  beginReset(mode: ResetMode) {
    if (this.markers) writeFileSync(this.markers[mode], '', { flag: 'wx', mode: 0o600, flush: true })
  }

  erase(mode: ResetMode) {
    const marker = this.markers?.[mode]
    if (marker && !existsSync(marker)) throw new Error('Reposição não iniciada.')
    const session = persistent(this.session)
    if (session && mode === 'factory') {
      removeDatabase(session)
      rmSync(session + '.logout', { force: true })
    }
    if (persistent(this.chat)) {
      const directory = dirname(this.chat)
      removeFiles(join(directory, 'chat-media'), name => /^[a-f0-9]{64}(?:\.[a-f0-9-]{36}\.tmp)?$/.test(name))
      const key = basename(this.chat) + '.webhook-key'
      removeFiles(directory, name => name === key || (name.startsWith(key + '.') && uuid.test(name.slice(key.length + 1))) ||
        /^\.chat-recovery-[\w-]+\.json$/.test(name))
      removeDatabase(this.chat)
    }
    if (persistent(this.channels)) {
      clearImages(this.channels, this.cache ?? join(dirname(this.channels), 'image-cache'))
      if (mode === 'storage') clearDataTables(this.channels, 'channels')
      else removeDatabase(this.channels)
    }
    if (session && mode === 'storage') clearDataTables(session, 'session')
    this.resetId = (mode === 'storage' ? 'storage:' : '') + randomUUID()
    if (marker && this.completed) {
      // A troca atómica publica a geração para os navegadores que estavam offline.
      writeFileSync(marker, this.resetId, { flush: true, mode: 0o600 })
      renameSync(marker, this.completed)
    }
  }

  close() {
    try { this.chatLock?.close() } finally { this.channelsLock?.close() }
  }
}
