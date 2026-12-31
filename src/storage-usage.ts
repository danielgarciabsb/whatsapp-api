// Copyright (c) 2026 https://github.com/danielgarciabsb
import { lstat, opendir, realpath, statfs } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join, parse, sep } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { parentPort, Worker, workerData } from 'node:worker_threads'
import { mediaKey } from './storage.ts'

type Paths = { channels: string, chat: string, session?: string, cache?: string }
const mediaTypes = ['image', 'video', 'audio', 'document', 'sticker'] as const
type Media = typeof mediaTypes[number]
const percent = (part: number, total: number) => total ? 100 * part / total : 0

async function volume(path: string, applicationBytes: number) {
  const { blocks, bsize, bavail } = await statfs(path)
  const capacityBytes = blocks * bsize
  const availableBytes = Math.max(0, bavail) * bsize
  const usedBytes = capacityBytes - availableBytes
  return { capacityBytes, usedBytes, availableBytes, usedPercent: percent(usedBytes, capacityBytes), applicationBytes }
}

// Os ficheiros temporários, WAL e anexos podem desaparecer entre a listagem e o stat.
function missing(error: unknown) {
  if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
}

async function walk(root: string, visit: (path: string, size: number) => void, skip?: string) {
  async function measure(file: string) {
    const stat = await lstat(file).catch(missing)
    if (stat?.isFile()) visit(file, stat.size)
  }
  const pending = [root]
  while (pending.length) {
    const directory = pending.pop()!
    const entries = await opendir(directory).catch(missing)
    if (!entries) continue
    const batch: string[] = []
    for await (const entry of entries) {
      const file = join(directory, entry.name)
      if (file === skip || entry.isSymbolicLink()) continue
      if (entry.isDirectory()) pending.push(file)
      if (!entry.isFile()) continue
      batch.push(file)
      if (batch.length === 8) await Promise.all(batch.splice(0).map(measure))
    }
    await Promise.all(batch.map(measure))
  }
}

function classifyMedia(path: string, files: Map<string, number>, totals: Record<Media, number>) {
  const db = new DatabaseSync(path, { readOnly: true })
  try {
    const rows = db.prepare(`SELECT owner,chat_jid,id,type FROM chat_messages WHERE media_status='ready'`)
    for (const row of rows.iterate()) {
      const type = row.type as Media
      if (!mediaTypes.includes(type)) continue
      const key = mediaKey(String(row.owner), String(row.chat_jid), String(row.id))
      const size = files.get(key)
      if (size === undefined) continue
      totals[type] += size
      files.delete(key)
      if (!files.size) break
    }
  } finally { db.close() }
}

async function scan(paths: Paths) {
  const totals = { image: 0, video: 0, audio: 0, document: 0, sticker: 0, chat: 0, channels: 0, cache: 0, session: 0, other: 0 }
  const main = [paths.channels, paths.chat, paths.session].find(path => path && path !== ':memory:')
  const root = main && await realpath(dirname(main))
  const cachePath = paths.cache || (root && join(root, 'image-cache'))
  const cache = cachePath && await realpath(cachePath).catch(missing)
  const media = new Map<string, number>()
  if (root) {
    const databases = new Map<string, 'chat' | 'channels' | 'session'>()
    for (const key of ['chat', 'channels', 'session'] as const) {
      const path = paths[key]
      if (!path || path === ':memory:') continue
      for (const suffix of ['', '-wal', '-shm', '-journal']) databases.set(join(root, basename(path)) + suffix, key)
    }
    const mediaDir = join(root, 'chat-media')
    await walk(root, (file, size) => {
      if (dirname(file) === mediaDir && /^[a-f0-9]{64}$/.test(basename(file))) media.set(basename(file), size)
      else totals[databases.get(file) ?? 'other'] += size
    }, cache || undefined)
    if (media.size && paths.chat !== ':memory:' && totals.chat) classifyMedia(paths.chat, media, totals)
    for (const size of media.values()) totals.other += size
  }
  let externalCache = null
  const disk = root || tmpdir()
  if (cache && cache !== parse(cache).root && cache !== root && !root?.startsWith(cache + sep)) {
    await walk(cache, (_, size) => { totals.cache += size })
    if ((await lstat(cache)).dev !== (await lstat(disk)).dev) externalCache = await volume(cache, totals.cache)
  }
  const applicationBytes = Object.values(totals).reduce((sum, size) => sum + size, 0)
  const categories = Object.entries(totals).map(([key, bytes]) => ({ key, bytes, percent: percent(bytes, applicationBytes) }))
  const data = await volume(disk, applicationBytes - (externalCache?.applicationBytes ?? 0))
  return { data, externalCache, applicationBytes, categories, measuredAt: new Date().toISOString() }
}

type Measurement = Awaited<ReturnType<typeof scan>>

// A consulta SQLite síncrona e o cálculo das chaves dos anexos ficam fora do ciclo de mensagens.
if (parentPort && workerData?.task === 'storage') parentPort.postMessage(await scan(workerData.paths))

export class StorageUsage {
  private pending?: Promise<Measurement>

  constructor(private paths: Paths) {}

  measure() {
    return this.pending ??= new Promise<Measurement>((resolve, reject) => {
      const worker = new Worker(new URL(import.meta.url), { workerData: { task: 'storage', paths: this.paths } })
      worker.once('message', resolve)
      worker.once('error', reject)
      worker.once('exit', () => reject(new Error('Medição interrompida.')))
    }).finally(() => { this.pending = undefined })
  }
}
