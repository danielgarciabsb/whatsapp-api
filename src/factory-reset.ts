import { randomUUID } from 'node:crypto'
import { existsSync, realpathSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { instanceLock } from './storage.ts'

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
  const db = new DatabaseSync(path)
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

// Os bloqueios de instância sobrevivem ao fecho e à recriação das bases.
export class Installation {
  readonly channelsLock?: DatabaseSync
  readonly chatLock?: DatabaseSync
  private marker?: string
  private completed?: string
  resetId?: string

  constructor(readonly channels: string, readonly chat: string, private session?: string, private cache?: string) {
    this.channelsLock = instanceLock(channels)
    try {
      this.chatLock = instanceLock(chat)
      const path = persistent(channels) ?? persistent(chat) ?? persistent(session)
      if (path) {
        this.marker = path + '.factory-reset'
        this.completed = path + '.reset-id'
        if (existsSync(this.marker)) this.erase()
        else if (existsSync(this.completed)) {
          const id = readFileSync(this.completed, 'utf8')
          if (uuid.test(id)) this.resetId = id
        }
      }
    } catch (error) {
      this.close()
      throw error
    }
  }

  beginReset() {
    if (this.marker) writeFileSync(this.marker, '', { flag: 'wx', mode: 0o600, flush: true })
  }

  erase() {
    if (this.marker && !existsSync(this.marker)) throw new Error('Reposição não iniciada.')
    const session = persistent(this.session)
    if (session) {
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
      removeDatabase(this.channels)
    }
    this.resetId = randomUUID()
    if (this.marker && this.completed) {
      // A troca atómica publica a geração para os navegadores que estavam offline.
      writeFileSync(this.marker, this.resetId, { flush: true, mode: 0o600 })
      renameSync(this.marker, this.completed)
    }
  }

  close() {
    try { this.chatLock?.close() } finally { this.channelsLock?.close() }
  }
}
