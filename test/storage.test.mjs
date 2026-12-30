import test from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { mkdirSync, mkdtempSync, rmSync, statSync, statfsSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { mediaKey } from '../dist/storage.js'
import { StorageUsage } from '../dist/storage-usage.js'

function directory(t, parent = tmpdir()) {
  const root = mkdtempSync(join(parent, 'storage-test-'))
  t.after(() => rmSync(root, { force: true, recursive: true }))
  return root
}

function paths(root) {
  return { channels: join(root, 'channels.sqlite'), chat: join(root, 'chat.sqlite'), session: join(root, 'session.sqlite') }
}

test('storage • SQLite, anexos por tipo, órfãos, ficheiros auxiliares e cache sem duplicação', async t => {
  const root = directory(t)
  const files = paths(root)
  const media = join(root, 'chat-media')
  mkdirSync(media)
  const db = new DatabaseSync(files.chat)
  t.after(() => db.close())
  db.exec(`PRAGMA journal_mode=WAL;
    CREATE TABLE chat_messages(owner,chat_jid,id,type,media_status)`)
  const insert = db.prepare("INSERT INTO chat_messages VALUES ('owner','private-contact',?,?,'ready')")
  const expected = { image: 11, video: 12, audio: 13, document: 14, sticker: 15 }
  for (const [type, bytes] of Object.entries(expected)) {
    insert.run(type, type)
    writeFileSync(join(media, mediaKey('owner', 'private-contact', type)), Buffer.alloc(bytes))
  }
  insert.run('missing', 'image')
  writeFileSync(join(media, 'a'.repeat(64)), Buffer.alloc(17))
  writeFileSync(join(root, 'chat.sqlite.webhook-key'), Buffer.alloc(19))
  const queue = new DatabaseSync(files.channels)
  queue.exec('CREATE TABLE send_images(data BLOB); INSERT INTO send_images VALUES(zeroblob(10240))')
  queue.close()
  writeFileSync(files.channels + '-journal', Buffer.alloc(23))
  writeFileSync(files.session, Buffer.alloc(29))
  writeFileSync(files.session + '-wal', Buffer.alloc(31))
  mkdirSync(join(root, 'image-cache'))
  writeFileSync(join(root, 'image-cache', 'test.jpg'), Buffer.alloc(37))
  if (process.platform !== 'win32') symlinkSync(root, join(root, 'loop'))
  const usage = new StorageUsage(files)
  const first = usage.measure()
  assert.equal(usage.measure(), first)
  const report = await first
  assert.deepEqual(Object.fromEntries(report.categories.map(item => [item.key, item.bytes])), {
    ...expected, other: 36, cache: 37, session: 60, channels: statSync(files.channels).size + 23,
    chat: ['', '-wal', '-shm'].reduce((sum, suffix) => sum + statSync(files.chat + suffix).size, 0)
  })
  assert.equal(report.applicationBytes, report.categories.reduce((sum, item) => sum + item.bytes, 0))
  assert.equal(report.data.applicationBytes, report.applicationBytes)
  assert.ok(Math.abs(report.categories.reduce((sum, item) => sum + item.percent, 0) - 100) < 1e-8)
  const fs = statfsSync(root)
  assert.equal(report.data.capacityBytes, fs.blocks * fs.bsize)
  assert.equal(report.data.capacityBytes, report.data.usedBytes + report.data.availableBytes)
  assert.equal(report.externalCache, null)
  assert.ok(Number.isFinite(Date.parse(report.measuredAt)))
  assert.doesNotMatch(JSON.stringify(report), /private-contact|owner|sqlite|storage-test|test.jpg|webhook/)
  rmSync(join(root, 'image-cache', 'test.jpg'))
  assert.equal((await usage.measure()).applicationBytes, report.applicationBytes - 37)
})

test('storage • diretório vazio e ficheiros temporários removidos em paralelo', async t => {
  const root = directory(t)
  const usage = new StorageUsage(paths(root))
  const empty = await usage.measure()
  assert.equal(empty.applicationBytes, 0)
  assert.ok(empty.categories.every(item => item.percent === 0))
  const temporary = join(root, 'temporary')
  const timer = setInterval(() => {
    writeFileSync(temporary, '123')
    rmSync(temporary)
  }, 1)
  try {
    assert.ok([0, 3].includes((await usage.measure()).applicationBytes))
  } finally { clearInterval(timer) }
})

test('storage • cache configurado no mesmo disco ou noutro sistema de ficheiros', async t => {
  const root = directory(t)
  writeFileSync(join(root, 'aux'), '123')
  const parents = [tmpdir()]
  if (process.platform === 'linux' && statSync('/dev/shm', { throwIfNoEntry: false })?.isDirectory()) parents.push('/dev/shm')
  for (const parent of parents) {
    const cache = directory(t, parent)
    writeFileSync(join(cache, 'file'), '12345')
    const result = await new StorageUsage({ ...paths(root), cache }).measure()
    const external = statSync(cache).dev !== statSync(root).dev
    assert.equal(result.applicationBytes, 8)
    assert.equal(result.data.applicationBytes, external ? 3 : 8)
    assert.equal(result.externalCache?.applicationBytes ?? null, external ? 5 : null)
    assert.equal(result.categories.find(item => item.key === 'cache').bytes, 5)
    assert.ok(!JSON.stringify(result).includes(cache))
  }
})
