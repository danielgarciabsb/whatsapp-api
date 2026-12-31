// Copyright (c) 2026 https://github.com/danielgarciabsb
import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter, once } from 'node:events'
import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { setTimeout as sleep } from 'node:timers/promises'
import { buildApp } from '../dist/api.js'
import { settings } from '../dist/config.js'
import { ApiError } from '../dist/resilience.js'

const token = 'simulation'.repeat(4)
const phone = '351911111111'
const payload = { to: phone, message: 'teste' }
const asyncPath = '/api/messages/async'
const syncPath = '/api/messages/send'
const many = (n, fn) => Promise.all(Array.from({ length: n }, (_, i) => fn(i)))

async function until(check) {
  const end = Date.now() + 4000
  while (!(await check())) {
    assert.ok(Date.now() < end, 'Condição não atingida a tempo')
    await sleep(5)
  }
}

const testConfig = (overrides = {}) => {
  const base = settings()
  return { ...base, sendWindow: { ...base.sendWindow, enabled: false }, ...overrides }
}

async function setup(t, overrides = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'queue-'))
  const path = join(dir, 'load.sqlite')
  const config = { ...testConfig(), duplicateWindow: 0, hourly: 100000, daily: 100000, interval: 0, backoff: 1, ...overrides }
  const sent = []
  const wa = {
    session: new EventEmitter(), owner: 'A', connection: new AbortController(), online: true,
    account() {
      if (!this.online) throw new ApiError(503, 'Offline')
      return { owner: this.owner, sessionId: 'session-' + this.owner, signal: this.connection.signal }
    },
    getStatus() { return { status: this.online ? 'connected' : 'disconnected', sessionId: 'session-' + this.owner, paired: true, qrAvailable: false } },
    change(owner) {
      this.connection.abort()
      this.connection = new AbortController()
      this.owner = owner
      this.session.emit('online')
    },
    async prepare(to) { return () => this.submit(to) },
    async submit(to) { sent.push(to); return { id: 'm' + sent.length } }
  }
  let app = await buildApp(wa, token, path, config)
  await app.ready()
  t.after(async () => {
    await app.close()
    rmSync(dir, { recursive: true })
  })
  const request = (url, method = 'GET', payload, key, ip = 0) => app.inject({
    method, url, payload, remoteAddress: '10.0.0.' + (ip % 250 + 1),
    headers: { 'x-api-key': token, ...(key != null && { 'Idempotency-Key': key }) }
  })
  const post = (url, payload, key, ip) => request(url, 'POST', payload, key, ip)
  const queue = async () => (await request('/api/queue')).json()
  async function restart(file = path) {
    await app.close()
    app = await buildApp(wa, token, file, config)
    await app.ready()
  }
  return { app, wa, post, request, sent, queue, path, restart, config }
}

test('100 admissões simultâneas e rajada de 1000 com SQLite em disco', async t => {
  const { wa, post, queue, request } = await setup(t, { accountSends: 2000, ipSends: 2000, capacity: 500 })
  wa.prepare = () => new Promise(() => {})
  const burst = n => many(n, async i => {
    const start = performance.now()
    const result = await post(asyncPath, payload, undefined, i)
    return { status: result.statusCode, time: performance.now() - start, retry: result.headers['retry-after'] }
  })
  const first = await burst(100)
  assert.ok(first.every(r => r.status === 202))
  const p95 = first.map(r => r.time).sort((a, b) => a - b)[94]
  t.diagnostic('p95 de admissão Fastify + SQLite para 100 pedidos = ' + p95.toFixed(1) + ' ms')
  const next = await burst(1000)
  assert.equal(next.filter(r => r.status === 202).length, 400)
  assert.equal(next.filter(r => r.status === 429 && Number(r.retry) > 0).length, 600)
  assert.equal((await queue()).pending, 500)
  assert.equal((await request('/health/ready')).statusCode, 200)
})

test('vários IPs e rotas partilham a quota e uma única submissão ativa', async t => {
  const { wa, post, queue } = await setup(t)
  let current = 0, peak = 0, finished = 0
  wa.submit = async () => {
    peak = Math.max(peak, ++current)
    await sleep(3)
    current--
    return { id: String(++finished) }
  }
  const results = await many(50, i => post(i % 2 ? syncPath : asyncPath, payload, undefined, i))
  assert.equal(results.filter(r => r.statusCode === 202).length, 30)
  assert.equal(results.filter(r => r.statusCode === 429).length, 20)
  await until(async () => (await queue()).pending === 0)
  assert.equal(finished, 30)
  assert.equal(peak, 1)
})

test('50 pedidos da mesma chave partilham resultado mesmo após reinício', async t => {
  const { wa, post, sent, restart, request } = await setup(t)
  const send = wa.submit
  wa.submit = async to => { await sleep(30); return send(to) }
  const results = await many(50, i => post(syncPath, payload, 'same', i))
  for (const result of results) assert.deepEqual(result.json(), { id: 'm1' })
  assert.equal((await post(syncPath, { ...payload, message: 'novo' }, 'same')).statusCode, 409)
  await restart()
  assert.deepEqual((await post(syncPath, payload, 'same')).json(), { id: 'm1' })
  assert.equal((await post(asyncPath, payload, 'same')).statusCode, 409)
  assert.equal((await post(asyncPath, payload, 'com espaços')).statusCode, 400)
  const receipt = (await post(asyncPath, payload, 'async')).json()
  assert.deepEqual((await post(asyncPath, payload, 'async')).json(), receipt)
  await until(async () => (await request(asyncPath + '/' + receipt.sendId)).json().status === 'sent')
  assert.equal(sent.length, 2)
})

test('canais e seleção • capacidade após expandir, sem admissão parcial ou exclusão ativa', async t => {
  const { wa, post, request, queue } = await setup(t, { capacity: 3, batchSize: 2 })
  wa.prepare = () => new Promise(() => {})
  const recipients = [phone, '351922222222']
  const { id } = (await post('/api/channels', { name: 'Teste', recipients })).json()
  const selection = { recipients: [phone], channelIds: [id] }
  const preview = '/api/messages/batch/preview'
  const { version } = (await post(preview, selection)).json()
  const batch = { ...selection, version, message: 'abc' }
  const receipt = (await post('/api/messages/batch', batch, 'batch')).json()
  assert.equal(receipt.total, 2)
  assert.deepEqual((await post('/api/messages/batch', batch, 'batch')).json(), receipt)
  const path = '/api/channels/' + id
  assert.equal((await request(path, 'DELETE')).statusCode, 409)
  const failure = await post(path + '/send', { message: 'abc' })
  assert.equal(failure.statusCode, 429)
  assert.ok(failure.headers['retry-after'])
  assert.deepEqual((await request(path + '/sends')).json(), [])
  const oversized = await post(preview, { ...selection, recipients: ['351933333333'] })
  assert.equal(oversized.statusCode, 400)
  assert.equal(oversized.headers['retry-after'], undefined)
  assert.equal(oversized.json().total, 3)
  assert.equal((await queue()).pending, 2)
})

test('alternância e intervalo mínimo preservam a ordem do canal', async t => {
  const { wa, post, request, sent, queue } = await setup(t, { interval: 20 })
  const starts = []
  const send = wa.submit
  wa.submit = async to => { starts.push(Date.now()); return send(to) }
  const recipients = ['351922222222', '351933333333', '351944444444']
  const { id } = (await post('/api/channels', { name: 'Lista', recipients })).json()
  const path = '/api/channels/' + id
  const receipt = (await post(path + '/send', { message: 'a' }, 'channel')).json()
  assert.equal((await request(path, 'DELETE')).statusCode, 409)
  await many(2, () => post(asyncPath, payload))
  assert.deepEqual((await post(path + '/send', { message: 'a' }, 'channel')).json(), receipt)
  await until(async () => (await queue()).pending === 0)
  assert.deepEqual(sent, [recipients[0], phone, recipients[1], phone, recipients[2]])
  assert.ok(starts.slice(1).every((time, i) => time - starts[i] >= 20))
})

test('abre após cinco falhas, suspende e testa antes de retomar', async t => {
  const { wa, post, queue, request } = await setup(t, { cooldown: 120, retries: 0 })
  let attempts = 0
  const probe = Promise.withResolvers()
  wa.prepare = async () => {
    if (++attempts <= 5) throw new Error('offline')
    if (attempts === 6) await probe.promise
    return async () => ({ id: 'ok' })
  }
  await many(8, i => post(asyncPath, payload, undefined, i))
  await until(async () => (await queue()).circuit === 'open')
  assert.equal(attempts, 5)
  assert.equal((await post(syncPath, payload)).statusCode, 503)
  await until(() => attempts === 6)
  assert.equal((await queue()).circuit, 'half_open')
  assert.equal((await request('/api/groups')).statusCode, 503)
  probe.resolve()
  await until(async () => (await queue()).pending === 0)
  assert.equal((await queue()).circuit, 'closed')
})

test('reinício durante lote • só recupera destinos ainda não submetidos', async t => {
  const { wa, post, request, sent, path, restart, queue } = await setup(t)
  const gate = Promise.withResolvers()
  const send = wa.submit
  wa.submit = async to => {
    const result = await send(to)
    if (sent.length === 2) await gate.promise
    return result
  }
  const recipients = [phone, '351922222222', '351933333333']
  const { id } = (await post('/api/channels', { name: 'Lista', recipients })).json()
  const base = '/api/channels/' + id
  const { sendId } = (await post(base + '/send', { message: 'abc' })).json()
  await until(() => sent.length === 2)
  // Fotografia consistente do disco no instante da falha, antes do encerramento gracioso.
  const db = new DatabaseSync(path)
  db.prepare('VACUUM INTO ?').run(path + '.snapshot')
  db.close()
  wa.online = false
  wa.connection.abort()
  gate.resolve()
  await restart(path + '.snapshot')
  wa.online = true
  wa.change('A')
  await until(async () => (await queue()).pending === 0)
  const report = (await request(base + '/sends/' + sendId)).json()
  assert.deepEqual(report.results.map(r => r.status), ['sent', 'interrupted', 'sent'])
  assert.equal(report.status, 'interrupted')
  assert.deepEqual(sent, recipients)
})

test('mudança de conta invalida a fila e ignora uma consulta tardia', async t => {
  const { wa, post, sent, request, queue } = await setup(t)
  const gate = Promise.withResolvers()
  wa.prepare = () => gate.promise
  const first = (await post(asyncPath, payload)).json()
  await post(asyncPath, payload)
  wa.change('B')
  gate.resolve(() => wa.submit(phone))
  await until(async () => (await queue()).pending === 0)
  assert.equal((await request(asyncPath + '/' + first.sendId)).statusCode, 404)
  wa.change('A')
  assert.equal((await request(asyncPath + '/' + first.sendId)).json().status, 'interrupted')
  assert.deepEqual(sent, [])
})

test('espera por quota devolve o envio à fila sem o manter em curso', async t => {
  const { wa, post, request, sent, queue, path } = await setup(t, { hourly: 1, daily: 10, concurrency: 2, readConcurrency: 2 })
  const gate = Promise.withResolvers()
  let prepares = 0
  wa.prepare = async to => {
    prepares++
    if (prepares === 2) gate.resolve()
    await gate.promise
    return () => wa.submit(to)
  }
  const targets = [phone, '351922222222']
  const accepted = await Promise.all(targets.map(to => post(asyncPath, { to, message: 'aguarda quota' })))
  assert.ok(accepted.every(result => result.statusCode === 202))
  await gate.promise
  const reports = () => Promise.all(accepted.map(async result => (await request(asyncPath + '/' + result.json().sendId)).json()))
  await until(async () => {
    const current = await reports()
    return current.filter(item => item.status === 'sent').length === 1 && current.filter(item => item.status === 'pending').length === 1
  })
  const waiting = (await reports()).find(item => item.status === 'pending')
  assert.equal(waiting.finishedAt, null)
  assert.equal(waiting.error, null)
  assert.equal(waiting.paused, false)
  assert.equal(waiting.canControl, true)
  assert.equal(sent.length, 1)
  const db = new DatabaseSync(path)
  try {
    const task = db.prepare('SELECT phase,expires FROM tasks').get()
    assert.equal(task.phase, 'queued')
    assert.equal(task.expires, 0)
    assert.equal(db.prepare('SELECT status FROM direct_sends WHERE id=?').get(waiting.sendId).status, 'pending')
  } finally { db.close() }
  const page = (await request('/api/history?activity=processing')).json()
  assert.equal(page.items.length, 1)
  assert.equal(page.items[0].sendId, waiting.sendId)
  assert.equal(page.items[0].status, 'pending')
  const state = await queue()
  assert.equal(state.pending, 1)
  assert.equal(state.active, 0)
  assert.equal(state.circuit, 'closed')
})

test('reinício durante verificação • envios em fila deixam de ficar em curso', async t => {
  const { wa, post, request, sent, queue, path, restart, config } = await setup(t, { concurrency: 2, readConcurrency: 2 })
  const gate = Promise.withResolvers()
  t.after(() => gate.resolve())
  wa.prepare = async to => {
    await gate.promise
    return () => wa.submit(to)
  }
  const direct = (await post(asyncPath, { to: phone, message: 'direto' })).json()
  const { id } = (await post('/api/channels', { name: 'Lista', recipients: [phone, '351922222222'] })).json()
  const channel = (await post('/api/channels/' + id + '/send', { message: 'canal' })).json()
  const directReport = async () => (await request(asyncPath + '/' + direct.sendId)).json()
  const channelReport = async () => (await request('/api/channels/' + id + '/sends/' + channel.sendId)).json()
  await until(async () => (await directReport()).status === 'running' && (await channelReport()).status === 'running')
  const openWindow = config.sendWindow
  const isoToday = new Date().getDay() || 7
  config.sendWindow = {
    ...openWindow, enabled: true, days: [1, 2, 3, 4, 5, 6, 7].filter(day => day !== isoToday),
    start: '09:00', end: '18:00', allDay: false
  }
  await restart()
  assert.equal((await directReport()).status, 'pending')
  assert.equal((await channelReport()).status, 'pending')
  assert.equal((await request('/api/history?status=running')).json().items.length, 0)
  assert.deepEqual((await request('/api/history?status=pending')).json().items.map(item => item.sendId).sort(),
    [direct.sendId, channel.sendId].sort())
  const db = new DatabaseSync(path, { readOnly: true })
  try {
    assert.equal(db.prepare("SELECT count(*) AS n FROM tasks WHERE phase='queued' AND expires=0").get().n, 3)
    assert.equal(db.prepare('SELECT status FROM direct_sends WHERE id=?').get(direct.sendId).status, 'pending')
    assert.equal(db.prepare('SELECT status FROM channel_sends WHERE id=?').get(channel.sendId).status, 'pending')
  } finally { db.close() }
  const state = await queue()
  assert.equal(state.pending, 3)
  assert.equal(state.active, 0)
  gate.resolve()
  config.sendWindow = openWindow
  wa.session.emit('online')
  await until(async () => (await directReport()).status === 'sent' && (await channelReport()).status === 'completed')
  assert.deepEqual((await channelReport()).results.map(result => result.status), ['sent', 'sent'])
  assert.equal(sent.length, 3)
})

test('reinício durante verificação • lote parcial conserva estado e resultados entregues', async t => {
  const { wa, post, request, sent, queue, restart, config } = await setup(t, { concurrency: 2, readConcurrency: 2 })
  const gate = Promise.withResolvers()
  t.after(() => gate.resolve())
  let prepares = 0
  wa.prepare = async to => {
    prepares++
    if (prepares === 2) await gate.promise
    return () => wa.submit(to)
  }
  const { id } = (await post('/api/channels', { name: 'Parcial', recipients: [phone, '351922222222'] })).json()
  const channel = (await post('/api/channels/' + id + '/send', { message: 'parcial' })).json()
  const report = async () => (await request('/api/channels/' + id + '/sends/' + channel.sendId)).json()
  await until(async () => {
    const value = await report()
    return prepares === 2 && value.results[0].status === 'sent' && value.results[1].status === 'pending'
  })
  const openWindow = config.sendWindow
  const isoToday = new Date().getDay() || 7
  config.sendWindow = {
    ...openWindow, enabled: true, days: [1, 2, 3, 4, 5, 6, 7].filter(day => day !== isoToday),
    start: '09:00', end: '18:00', allDay: false
  }
  await restart()
  const waiting = await report()
  assert.equal(waiting.status, 'running')
  assert.deepEqual(waiting.results.map(result => result.status), ['sent', 'pending'])
  assert.equal((await queue()).pending, 1)
  gate.resolve()
  config.sendWindow = openWindow
  wa.session.emit('online')
  await until(async () => (await report()).status === 'completed')
  assert.deepEqual((await report()).results.map(result => result.status), ['sent', 'sent'])
  assert.equal(sent.length, 2)
})

test('sobrecarga de consultas mantém sondas públicas e quotas independentes', async t => {
  const { app, wa, post, request } = await setup(t, { queries: 5, ipSends: 1 })
  const replies = await many(100, () => request('/api/status'))
  assert.equal(replies.filter(r => r.statusCode === 429).length, 95)
  assert.equal((await post(asyncPath, payload)).statusCode, 202)
  assert.equal((await post(syncPath, payload)).statusCode, 429)
  assert.equal((await post('/api/channels', { name: 'A', recipients: [phone] })).statusCode, 201)
  wa.online = false
  for (const url of ['/health/live', '/health/ready']) assert.equal((await app.inject(url)).statusCode, 200)
  assert.equal((await app.inject({ url: '/metrics', remoteAddress: '10.0.0.3' })).statusCode, 401)
  const metrics = await request('/metrics', 'GET', undefined, undefined, 1)
  assert.match(metrics.headers['content-type'], /text\/plain/)
  assert.match(metrics.body, /whatsapp_http_rejected_total 96/)
  assert.doesNotMatch(metrics.body, new RegExp(phone + '|' + token))
})

test('SQLite bloqueado • sem persistência não há aceitação nem envio', async t => {
  const { path, post, request, sent } = await setup(t)
  const db = new DatabaseSync(path)
  db.exec('BEGIN IMMEDIATE')
  try {
    assert.equal((await post(asyncPath, payload)).statusCode, 503)
    assert.equal((await post(syncPath, payload)).statusCode, 503)
    assert.equal((await request('/health/ready')).statusCode, 503)
    assert.equal((await request('/health/live')).statusCode, 200)
  } finally { db.exec('ROLLBACK'); db.close() }
  assert.equal((await request('/health/ready')).statusCode, 200)
  assert.equal((await request('/api/history')).json().items.length, 0)
  assert.deepEqual(sent, [])
})

test('prazos antes da submissão • nenhum envio tardio, recibo síncrono estável', async t => {
  const { wa, post, sent, request } = await setup(t, { syncTimeout: 45, ttl: 60 })
  const gate = Promise.withResolvers()
  wa.prepare = () => gate.promise
  const result = await post(syncPath, payload, 'deadline')
  assert.equal(result.statusCode, 504)
  assert.equal((await post(syncPath, payload, 'deadline')).body, result.body)
  const { sendId } = (await post(asyncPath, payload)).json()
  // A espera por uma vaga não consome o prazo da verificação assíncrona.
  await sleep(85)
  assert.equal((await request(asyncPath + '/' + sendId)).json().status, 'pending')
  const second = Promise.withResolvers()
  wa.prepare = () => second.promise
  gate.resolve(() => wa.submit(phone))
  await until(async () => (await request(asyncPath + '/' + sendId)).json().status === 'interrupted')
  second.resolve(() => wa.submit(phone))
  await sleep(20)
  assert.deepEqual(sent, [])
})

test('submissão expirada • não repete nem aceita resposta tardia, conserva o limite de concorrência', async t => {
  const { wa, post, sent, request } = await setup(t, { timeout: 40 })
  const gate = Promise.withResolvers()
  t.after(() => gate.resolve())
  const send = wa.submit
  wa.submit = async to => {
    const result = await send(to)
    if (sent.length === 1) await gate.promise
    return result
  }
  const first = (await post(asyncPath, payload)).json()
  const second = (await post(asyncPath, payload)).json()
  const status = async job => (await request(asyncPath + '/' + job.sendId)).json().status
  await until(async () => await status(first) === 'interrupted')
  assert.equal(sent.length, 1)
  gate.resolve()
  await until(async () => await status(second) === 'sent')
  assert.equal(await status(first), 'interrupted')
  assert.equal(sent.length, 2)
})

test('consultas simultâneas • consolida, repete só erros transitórios e respeita Retry-After', async t => {
  const { wa, request, queue } = await setup(t)
  let attempts = 0
  wa.groups = async () => {
    await sleep(5)
    if (++attempts < 4) throw new Error('offline')
    return []
  }
  const responses = await many(10, () => request('/api/groups'))
  assert.ok(responses.every(r => r.statusCode === 200))
  assert.equal(attempts, 4)
  wa.contacts = async () => { attempts++; throw new ApiError(403, 'Sem permissão') }
  assert.equal((await request('/api/contacts')).statusCode, 403)
  assert.equal(attempts, 5)
  wa.contacts = async () => { throw { output: { statusCode: 429, headers: { 'retry-after': '5' } } } }
  await request('/api/contacts')
  assert.equal((await queue()).circuit, 'open')
  const paused = await request('/api/groups')
  assert.equal(paused.statusCode, 503)
  assert.equal(Number(paused.headers['retry-after']), 5)
})

test('admissão síncrona recusa prazos impossíveis e a chave expira', async t => {
  const { post, sent } = await setup(t, { interval: 200, syncTimeout: 60, retention: 80 })
  assert.equal((await post(syncPath, payload, 'expire')).statusCode, 202)
  const busy = await post(syncPath, payload, 'other')
  assert.equal(busy.statusCode, 429)
  assert.ok(busy.headers['retry-after'])
  await sleep(210)
  assert.deepEqual((await post(syncPath, payload, 'expire')).json(), { id: 'm2' })
  assert.equal(sent.length, 2)
})

test('encerramento gracioso aguarda a submissão e preserva o trabalho ainda em fila', async t => {
  const { app, wa, post, sent, path } = await setup(t)
  const gate = Promise.withResolvers()
  const send = wa.submit
  wa.submit = async to => {
    const result = await send(to)
    await gate.promise
    return result
  }
  const first = (await post(asyncPath, payload)).json()
  await until(() => sent.length === 1)
  const second = (await post(asyncPath, payload)).json()
  const closing = app.close()
  await sleep(20)
  gate.resolve()
  await closing
  assert.deepEqual(sent, [phone])
  const db = new DatabaseSync(path, { readOnly: true })
  try {
    assert.equal(db.prepare('SELECT status FROM direct_sends WHERE id=?').get(first.sendId).status, 'sent')
    assert.equal(db.prepare('SELECT phase FROM tasks WHERE id=?').get(second.sendId).phase, 'queued')
  } finally { db.close() }
})

for (const concurrency of [1, 2, 5]) {
  test('lote • timeouts sucessivos e respostas fora de ordem com concorrência ' + concurrency, async t => {
    const { wa, post, request, queue, sent } = await setup(t, { concurrency, timeout: 35, threshold: 20 })
    const recipients = Array.from({ length: concurrency + 2 }, (_, i) => String(Number(phone) + i))
    const gates = recipients.map(() => Promise.withResolvers())
    let active = 0, peak = 0
    wa.submit = async to => {
      peak = Math.max(peak, ++active)
      sent.push(to)
      await gates[recipients.indexOf(to)].promise
      active--
      return { id: to }
    }
    const base = '/api/messages/batch'
    const selection = { recipients, channelIds: [] }
    const { version } = (await post(base + '/preview', selection)).json()
    const { sendId } = (await post(base, { ...selection, version, message: 'lote' })).json()
    await until(async () => (await queue()).pending === 2)
    assert.equal((await queue()).active, concurrency)
    assert.deepEqual(sent, recipients.slice(0, concurrency))
    for (let i = concurrency - 1; i <= concurrency; i++) {
      gates[i].resolve()
      await until(async () => (await queue()).pending === concurrency - i)
      assert.equal((await queue()).active, concurrency)
    }
    assert.notEqual((await queue()).state, 'idle')
    assert.match((await request('/metrics')).body, new RegExp('whatsapp_queue_active ' + concurrency))
    assert.deepEqual(sent, recipients)
    assert.equal(peak, concurrency)
    for (const gate of gates.reverse()) gate.resolve()
    await until(async () => (await queue()).active === 0)
    assert.equal((await queue()).state, 'idle')
    const report = (await request(base + '/' + sendId)).json()
    assert.ok(report.results.every(result => result.status === 'interrupted' && !result.messageId))
    assert.match((await request('/metrics')).body, new RegExp('whatsapp_submissions_uncertain_total ' + recipients.length))
  })
}

test('circuito de envio exige uma submissão de teste mesmo após consultas locais bem-sucedidas', async t => {
  const { wa, queue, post, request } = await setup(t, { threshold: 1, cooldown: 60, concurrency: 2 })
  wa.contacts = async () => []
  const send = wa.submit
  wa.submit = async () => { throw new Error('offline') }
  const failure = await post(syncPath, payload, 'unknown')
  assert.equal(failure.json().submission, 'unknown')
  assert.equal((await queue()).circuit, 'open')
  await until(async () => (await queue()).circuit === 'half_open')
  assert.equal((await request('/api/contacts')).statusCode, 200)
  assert.equal((await queue()).circuit, 'half_open')
  const gate = Promise.withResolvers()
  let calls = 0
  wa.submit = async to => {
    calls++
    await gate.promise
    return send(to)
  }
  await many(2, () => post(asyncPath, payload))
  await until(() => calls > 0)
  assert.equal((await request('/api/contacts')).statusCode, 200)
  assert.equal((await queue()).circuit, 'half_open')
  assert.equal(calls, 1)
  gate.resolve()
  await until(async () => (await queue()).pending === 0)
  assert.equal(calls, 2)
  assert.equal((await queue()).circuit, 'closed')
  assert.match((await request('/metrics')).body, /whatsapp_circuit_transitions_total\{kind="send"\} 3/)
})

test('recibos distinguem falhas anteriores e posteriores à submissão após reinício', async t => {
  const { wa, post, sent, restart } = await setup(t, { retries: 0, timeout: 40 })
  const prepare = wa.prepare
  wa.prepare = async () => { throw new ApiError(503, 'Falha temporária.') }
  const first = await post(syncPath, payload, 'before')
  assert.equal(first.statusCode, 503)
  assert.equal(first.json().submission, 'not_submitted')
  wa.prepare = prepare
  const send = wa.submit
  const gate = Promise.withResolvers()
  wa.submit = async to => { await send(to); return gate.promise }
  const second = await post(syncPath, payload, 'after')
  assert.equal(second.statusCode, 504)
  assert.equal(second.json().submission, 'unknown')
  gate.resolve({ id: 'late' })
  await restart()
  assert.equal((await post(syncPath, payload, 'before')).body, first.body)
  assert.equal((await post(syncPath, payload, 'after')).body, second.body)
  assert.deepEqual(sent, [phone])
})

test('SQLite indisponível após submissão • reinício interrompe o envio sem repetir', async t => {
  const { wa, post, request, sent, restart, path } = await setup(t)
  const db = new DatabaseSync(path)
  wa.submit = async to => {
    sent.push(to)
    db.exec('BEGIN IMMEDIATE')
    return { id: 'sent' }
  }
  try {
    assert.equal((await post(syncPath, payload, 'storage')).statusCode, 503)
    assert.match((await request('/metrics')).body, /whatsapp_storage_failures_total [1-9]/)
  } finally { db.exec('ROLLBACK'); db.close() }
  await restart()
  const receipt = await post(syncPath, payload, 'storage')
  assert.equal(receipt.statusCode, 504)
  assert.equal(receipt.json().submission, 'unknown')
  assert.deepEqual(sent, [phone])
})

test('migração conserva recibos, canais e histórico do esquema anterior', async t => {
  const { app, post, request, restart, path, sent, queue } = await setup(t)
  const { id } = (await post('/api/channels', { name: 'Lista', recipients: [phone] })).json()
  const base = '/api/channels/' + id
  const body = { message: 'anterior' }
  const receipt = (await post(base + '/send', body, 'original')).json()
  await until(async () => (await queue()).pending === 0)
  await app.close()
  const db = new DatabaseSync(path)
  try {
    db.exec('ALTER TABLE receipts DROP COLUMN submission; ALTER TABLE tasks DROP COLUMN session_id; ALTER TABLE channel_sends DROP COLUMN channel_name')
  } finally { db.close() }
  await restart()
  assert.deepEqual((await request(base)).json().recipients, [phone])
  assert.deepEqual((await post(base + '/send', body, 'original')).json(), receipt)
  const history = (await request(base + '/sends')).json()
  assert.equal(history.length, 1)
  assert.equal(history[0].status, 'completed')
  assert.equal(history[0].message, body.message)
  assert.equal(history[0].name, 'Lista')
  assert.deepEqual(sent, [phone])
})

test('invalidação da ligação liberta a vaga e a resposta antiga não afeta o envio seguinte', async t => {
  const { wa, post, request, queue } = await setup(t, { timeout: 100 })
  const gates = [Promise.withResolvers(), Promise.withResolvers()]
  let calls = 0
  wa.submit = () => gates[calls++].promise
  const first = (await post(asyncPath, payload)).json()
  await until(async () => (await queue()).pending === 0)
  assert.equal((await queue()).active, 1)
  await post(asyncPath, payload)
  assert.equal(calls, 1)
  wa.change('A')
  await until(() => calls === 2)
  gates[0].resolve({ id: 'late' })
  await sleep(5)
  assert.equal((await queue()).active, 1)
  gates[1].resolve({ id: 'ok' })
  await until(async () => (await queue()).active === 0)
  assert.equal((await request(asyncPath + '/' + first.sendId)).json().status, 'interrupted')
})

const receiptPath = '/api/messages/receipt'

test('recibo • consulta autenticada, isolada por conta, sem nova admissão', async t => {
  const { app, wa, post, request, sent } = await setup(t)
  assert.equal((await app.inject(receiptPath)).statusCode, 401)
  assert.equal((await request(receiptPath)).statusCode, 400)
  const lookup = () => request(receiptPath, 'GET', undefined, 'proof')
  assert.equal((await lookup()).statusCode, 404)
  const gate = Promise.withResolvers()
  wa.prepare = () => gate.promise
  const send = post(syncPath, payload, 'proof').then(r => r.json())
  await until(async () => (await lookup()).json().status === 'pending')
  gate.resolve(() => wa.submit(phone))
  const { id } = await send
  const { sendId, ...receipt } = (await lookup()).json()
  assert.ok(sendId)
  assert.deepEqual(receipt, { status: 'accepted', code: 202, messageId: id })
  assert.equal(sent.length, 1)
  wa.change('B')
  assert.equal((await lookup()).statusCode, 404)
  assert.match((await request('/metrics')).body, /whatsapp_receipt_recoveries_total [1-9]/)
})

for (const stage of ['read', 'send']) {
  test('prazos síncronos • circuito conta timeouts de ' + stage + ' sem duplicar contabilização', async t => {
    const { wa, post, queue, sent } = await setup(t, {
      threshold: 2, retries: 0, timeout: 500, syncTimeout: 45, cooldown: 500
    })
    for (let i = 0; i < 2; i++) {
      const gate = Promise.withResolvers()
      if (stage === 'read') wa.prepare = () => gate.promise
      else wa.submit = () => gate.promise
      const result = await post(syncPath, payload, 'timeout-' + i)
      assert.equal(result.statusCode, 504)
      assert.equal(result.json().submission, stage === 'read' ? 'not_submitted' : 'unknown')
      gate.resolve(stage === 'read' ? () => wa.submit(phone) : { id: 'late' })
      await until(async () => (await queue()).blocked === 0)
      assert.equal((await queue()).circuit, i ? 'open' : 'closed')
    }
    assert.equal((await post(syncPath, payload)).statusCode, 503)
    assert.deepEqual(sent, [])
  })
}

test('consultas bloqueadas • vagas reais, uma reconexão, respostas tardias ignoradas', async t => {
  const { wa, post, queue, request, sent } = await setup(t, {
    timeout: 35, blockedTimeout: 100, concurrency: 3, readConcurrency: 1, queries: 1000
  })
  let calls = 0, reconnects = 0
  const blocked = Promise.withResolvers()
  const resume = Promise.withResolvers()
  const prepare = wa.prepare
  wa.prepare = () => { calls++; return blocked.promise }
  wa.reconnect = async () => {
    reconnects++
    await resume.promise
    wa.prepare = prepare
    wa.change('A')
  }
  await many(12, i => post(asyncPath, payload, undefined, i))
  await until(async () => (await queue()).blocked === 1)
  assert.equal((await queue()).pendingReads, 1)
  assert.equal((await queue()).state, 'paused')
  assert.equal((await request('/api/groups')).statusCode, 503)
  await until(() => reconnects > 0)
  await sleep(130)
  assert.equal(calls, 1)
  assert.equal(reconnects, 1)
  assert.equal(sent.length, 0)
  resume.resolve()
  await until(async () => (await queue()).pending === 0)
  blocked.resolve(() => wa.submit('late'))
  await sleep(20)
  assert.deepEqual(sent, Array(12).fill(phone))
  assert.equal((await queue()).pendingReads, 0)
  assert.equal((await queue()).blocked, 0)
})

test('submissão pendente • expiração, exclusão de canal, seleção e histórico', async t => {
  const { wa, post, queue, request, sent } = await setup(t, { timeout: 40, retention: 10 })
  const { id } = (await post('/api/channels', { name: 'Lista', recipients: [phone] })).json()
  const base = '/api/channels/' + id
  const batch = '/api/messages/batch'
  const selection = { recipients: [], channelIds: [id] }
  const { version } = (await post(batch + '/preview', selection)).json()
  for (const [url, body] of [[base + '/send', { message: 'A' }], [batch, { ...selection, version, message: 'B' }], [asyncPath, payload]]) {
    const gate = Promise.withResolvers()
    wa.submit = to => { sent.push(to); return gate.promise }
    const key = 'key-' + sent.length
    const receipt = (await post(url, body, key)).json()
    await until(async () => (await queue()).pending === 0)
    assert.equal((await queue()).blocked, 1)
    assert.deepEqual((await post(url, body, key)).json(), receipt)
    assert.equal((await request(receiptPath, 'GET', undefined, key)).json().sendId, receipt.sendId)
    if (url !== asyncPath) assert.equal((await request(base, 'DELETE')).statusCode, 409)
    assert.deepEqual((await request('/api/history', 'DELETE')).json(), { deleted: 0 })
    const remove = () => request('/api/history/' + receipt.sendId, 'DELETE')
    assert.equal((await remove()).statusCode, 409)
    gate.resolve({ id: 'tardio' })
    await until(async () => (await queue()).active === 0)
    assert.equal((await remove()).statusCode, 200)
  }
  assert.equal(sent.length, 3)
  assert.equal((await request(base, 'DELETE')).statusCode, 200)
})

test('intervalo • Retry-After reflete a próxima vaga de submissão', async t => {
  const { post } = await setup(t, { interval: 4500, syncTimeout: 300 })
  assert.equal((await post(syncPath, payload)).statusCode, 202)
  const result = await post(syncPath, payload)
  assert.equal(result.statusCode, 429)
  assert.equal(result.headers['retry-after'], '5')
})

test('bloqueio entre processos • arranque concorrente e recuperação após SIGKILL', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'instance-'))
  const path = join(dir, 'temporary.sqlite')
  const program = `
    import { EventEmitter } from 'node:events'
    import { buildApp } from './dist/api.js'
    import { settings } from './dist/config.js'
    const base = settings()
    const signal = new AbortController().signal
    const wa = {
      session: new EventEmitter(),
      getStatus: () => ({ status: 'connected', paired: true }),
      account: () => ({ owner: 'A', sessionId: 'session-A', signal }),
      prepare: async () => () => {
        process.send('submitting')
        return new Promise(() => {})
      }
    }
    const app = await buildApp(wa, 'simulation'.repeat(4), process.argv[1], { ...base, sendWindow: { ...base.sendWindow, enabled: false } })
    await app.inject({ method: 'POST', url: '/api/messages/async',
      headers: { 'x-api-key': 'simulation'.repeat(4), 'idempotency-key': 'crash' },
      payload: { to: '351911111111', message: 'teste' } })
  `
  const child = spawn(process.execPath, ['--input-type=module', '-e', program, path], { stdio: ['ignore', 'ignore', 'inherit', 'ipc'] })
  t.after(() => { child.kill('SIGKILL'); rmSync(dir, { recursive: true, force: true }) })
  const [phase] = await once(child, 'message', { signal: AbortSignal.timeout(6000) })
  assert.equal(phase, 'submitting')
  const wa = { session: new EventEmitter(), getStatus: () => ({ status: 'disconnected' }), account: () => ({ owner: 'A' }) }
  await assert.rejects(buildApp(wa, token, path), /Outra instância/)
  const db = new DatabaseSync(path, { readOnly: true })
  assert.equal(db.prepare('SELECT phase FROM tasks').get().phase, 'submitting')
  db.close()
  const exit = once(child, 'exit')
  child.kill('SIGKILL')
  await exit
  const recovered = await buildApp(wa, token, path)
  try {
    const history = await recovered.inject({ url: '/api/history', headers: { 'x-api-key': token } })
    assert.deepEqual(history.json().items.map(row => row.status), ['interrupted'])
  } finally { await recovered.close() }
})

test('carga continuada • várias rondas drenam a fila com memória e operações limitadas', async t => {
  const { wa, post, queue, sent } = await setup(t, {
    capacity: 100, concurrency: 4, readConcurrency: 3, ipSends: 100000, accountSends: 100000, queries: 50000
  })
  let active = 0, peak = 0
  const submit = wa.submit
  wa.submit = async to => {
    peak = Math.max(peak, ++active)
    await sleep(8)
    active--
    return submit(to)
  }
  const samples = []
  const rounds = Number(process.env.LOAD_ROUNDS ?? 40)
  assert.ok(Number.isInteger(rounds) && rounds >= 40)
  for (let i = 0; i < rounds; i++) {
    const jobs = await many(75, j => post(asyncPath, payload, 'load-' + i + '-' + j))
    assert.ok(jobs.every(r => r.statusCode === 202))
    await until(async () => {
      const state = await queue()
      assert.ok(state.pending <= 75 && state.pendingReads <= 3 && state.active <= 4 && !state.blocked)
      return state.state === 'idle'
    })
    assert.equal(sent.length, 75 * (i + 1))
    if ((i + 1) % 10 === 0) global.gc?.()
    samples.push(process.memoryUsage().heapUsed)
  }
  assert.ok(peak <= 4)
  const steady = global.gc ? samples.filter((_, i) => (i + 1) % 10 === 0) : samples.slice(9)
  const growth = (Math.max(...steady) - steady[0]) / 1048576
  t.diagnostic(sent.length + ' envios, pico de ' + peak + ' submissões simultâneas, aumento máximo de heap após aquecimento ' + growth.toFixed(1) + ' MiB')
  assert.ok(growth < 128)
})

test('submissão bloqueada • reconecta, preserva o resultado incerto e ignora a resposta antiga', async t => {
  const { app, wa, post, request, sent, queue } = await setup(t, {
    syncTimeout: 45, timeout: 500, blockedTimeout: 80, retention: 10, queries: 1000
  })
  const gate = Promise.withResolvers()
  const submit = wa.submit
  wa.submit = to => { sent.push(to); return gate.promise }
  wa.reconnect = async () => { wa.submit = submit; wa.change('A') }
  const first = await post(syncPath, payload, 'expired')
  assert.equal(first.json().submission, 'unknown')
  const receipt = (await request(receiptPath, 'GET', undefined, 'expired')).json()
  assert.equal(receipt.status, 'unknown')
  assert.equal((await post(syncPath, payload, 'expired')).statusCode, 504)
  assert.equal((await post(asyncPath, payload, 'next')).statusCode, 202)
  await until(async () => (await queue()).state === 'idle')
  assert.equal((await request(receiptPath, 'GET', undefined, 'expired')).statusCode, 404)
  const replay = await app.inject({ method: 'POST', url: syncPath, payload, headers: {
    'x-api-key': token, 'Idempotency-Key': 'expired', 'Idempotency-Replay-Only': '1'
  } })
  assert.equal(replay.statusCode, 409)
  gate.resolve({ id: 'late' })
  await sleep(20)
  const result = (await request(asyncPath + '/' + receipt.sendId)).json()
  assert.equal(result.status, 'interrupted')
  assert.equal(result.messageId, null)
  assert.deepEqual(sent, [phone, phone])
})

test('invalidação voluntária durante a consulta não abre o circuito', async t => {
  const { wa, post, queue } = await setup(t, { threshold: 1 })
  const start = Promise.withResolvers()
  wa.prepare = () => { start.resolve(); return new Promise(() => {}) }
  const response = post(syncPath, payload).then(r => r.json())
  await start.promise
  wa.change('A')
  assert.equal((await response).submission, 'not_submitted')
  const state = await queue()
  assert.equal(state.circuit, 'closed')
  assert.equal(state.pendingReads, 0)
})

test('consulta partilhada expirada mantém a vaga até o serviço responder', async t => {
  const { wa, request, queue } = await setup(t, { timeout: 50, readConcurrency: 1, groups: 50 })
  let calls = 0
  const gate = Promise.withResolvers()
  wa.groups = () => { calls++; return gate.promise }
  assert.equal((await request('/api/groups')).statusCode, 504)
  const replies = await many(12, () => request('/api/groups'))
  assert.ok(replies.every(r => r.statusCode === 503))
  assert.equal(calls, 1)
  assert.match((await request('/metrics')).body, /whatsapp_blocked_reads 1/)
  gate.resolve([])
  await until(async () => (await queue()).pendingReads === 0)
  assert.equal((await request('/api/groups')).statusCode, 200)
  assert.equal(calls, 2)
})

test('personalização • admissões concorrentes mantêm uma única cópia por destino após edição do valor', async t => {
  const { wa, post, request, queue } = await setup(t, { ipSends: 100, accountSends: 100 })
  const custom = (await post('/api/placeholders', { name: 'empresa', value: 'Inicial' })).json()
  const gate = Promise.withResolvers()
  t.after(() => gate.resolve())
  const submitted = []
  wa.prepare = async to => {
    await gate.promise
    return async text => {
      submitted.push(text)
      return { id: 'm-' + to }
    }
  }
  const recipients = Array.from({ length: 100 }, (_, i) => String(+phone + i))
  const selection = { recipients, channelIds: [] }
  const { version } = (await post('/api/messages/batch/preview', selection)).json()
  const body = { ...selection, version, message: '{empresa} {numero}', resolvePlaceholders: true }
  const responses = await many(50, () => post('/api/messages/batch', body, 'same-batch'))
  const receipt = responses[0].json()
  assert.equal(receipt.total, 100)
  assert.ok(responses.every(r => r.statusCode === 202 && r.json().sendId === receipt.sendId))
  assert.equal((await request('/api/placeholders/' + custom.id, 'PUT', {
    name: custom.name, value: 'Alterada', revision: custom.revision
  })).statusCode, 200)
  gate.resolve()
  await until(async () => (await queue()).state === 'idle')
  assert.deepEqual(submitted, recipients.map(to => 'Inicial ' + to))
  const report = (await request('/api/messages/batch/' + receipt.sendId)).json()
  assert.deepEqual(report.results.map(result => result.submittedMessage), submitted)
})

test('admissão síncrona • agendamentos distantes ocupam capacidade sem atrasar o envio imediato', async t => {
  const { post, queue, sent } = await setup(t, { interval: 2000, syncTimeout: 1000, capacity: 2 })
  const scheduledAt = new Date(Date.now() + 60000).toISOString()
  assert.equal((await post(asyncPath, { ...payload, scheduledAt })).statusCode, 202)
  const waiting = await queue()
  assert.equal(waiting.pending, 1)
  assert.equal(waiting.scheduled, 1)
  assert.equal(waiting.state, 'idle')
  assert.equal(waiting.oldestSeconds, 0)
  const direct = await post(syncPath, payload)
  assert.equal(direct.statusCode, 202)
  assert.deepEqual(sent, [phone])
  assert.equal((await queue()).scheduled, 1)
  assert.equal((await post(asyncPath, { ...payload, scheduledAt })).statusCode, 202)
  assert.equal((await post(asyncPath, payload)).statusCode, 429)
})

test('admissão síncrona • conta o agendamento que vence enquanto outro envio ocupa a vaga', async t => {
  const { post, wa } = await setup(t, { interval: 1000, syncTimeout: 1500 })
  const checking = Promise.withResolvers()
  const gate = Promise.withResolvers()
  t.after(() => gate.resolve())
  wa.prepare = async to => {
    checking.resolve()
    await gate.promise
    return () => wa.submit(to)
  }
  const scheduledAt = new Date(Date.now() + 500).toISOString()
  assert.equal((await post(asyncPath, { ...payload, scheduledAt })).statusCode, 202)
  assert.equal((await post(asyncPath, payload)).statusCode, 202)
  await checking.promise
  const result = await post(syncPath, payload)
  gate.resolve()
  assert.equal(result.statusCode, 429)
  assert.ok(Number(result.headers['retry-after']) >= 2)
})

test('fila vazia aceita 1000 destinos e recusa 1001 por omissão', async t => {
  const { post } = await setup(t, { interval: 1000 })
  const recipients = Array.from({ length: 1000 }, (_, i) => String(+phone + i))
  const selection = { recipients, channelIds: [] }
  const preview = '/api/messages/batch/preview'
  assert.equal((await post(preview, { ...selection, recipients: [...recipients, String(+phone + 1000)] })).statusCode, 400)
  const { version } = (await post(preview, selection)).json()
  const response = await post('/api/messages/batch', { ...selection, version, message: 'teste' }, 'full-batch')
  assert.equal(response.statusCode, 202)
  assert.equal(response.json().total, 1000)
})

test('filas • 719 destinos em quatro janelas diárias, com reinício e sem repetições', async t => {
  const start = Date.UTC(2026, 0, 1, 10)
  t.mock.timers.enable({ apis: ['Date'], now: start })
  const { wa, request, post, sent, restart } = await setup(t, {
    interval: 60000, hourly: 60, daily: 200, duplicateWindow: 600000
  })
  const recipients = Array.from({ length: 719 }, (_, i) => String(351910000000 + i))
  const estimate = (await request('/api/queues/estimate?total=719')).json()
  const finish = start + (3 * 1440 + 118) * 60000
  assert.equal(Date.parse(estimate.estimatedAt), finish)
  const { id } = (await post('/api/channels', { name: 'Fila', recipients })).json()
  const accepted = await post('/api/channels/' + id + '/send', { message: 'Teste' }, 'persistente')
  assert.equal(accepted.statusCode, 202)
  const status = async () => (await request('/api/queues')).json().items
  const advance = async date => {
    t.mock.timers.setTime(date)
    wa.session.emit('online')
    await new Promise(resolve => setImmediate(resolve))
  }
  for (let i = 0; i < 719; i++) {
    const due = start + (Math.floor(i / 200) * 1440 + i % 200) * 60000
    if (i) {
      await advance(due - 1)
      assert.equal(sent.length, i)
    }
    await advance(due)
    assert.equal(sent.length, i + 1)
    if (i === 61 || i === 199) {
      const [job] = await status()
      assert.equal(job.sent, i + 1)
      assert.equal(job.pending, 718 - i)
      assert.equal(job.total, 719)
      assert.equal(job.estimatedAt, estimate.estimatedAt)
      if (i === 199) {
        assert.equal(job.state, 'daily')
        assert.equal(Date.parse(job.nextAt), start + 86400000)
        await restart()
        assert.deepEqual((await status())[0], job)
      }
    }
  }
  assert.deepEqual(sent, recipients)
  assert.deepEqual(await status(), [])
  const report = await request('/api/channels/' + id + '/sends/' + accepted.json().sendId)
  assert.equal(report.json().status, 'completed')
})

test('filas • aguarda a quota horária mesmo com intervalo menor e recalcula após pausa', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 1, 1) })
  const { post, request, sent, wa } = await setup(t, { hourly: 1, daily: 2, interval: 1000 })
  const { id } = (await post('/api/channels', { name: 'Hora', recipients: [phone, '351900000000'] })).json()
  const job = (await post('/api/channels/' + id + '/send', { message: 'A' })).json()
  await sleep(10)
  const queues = async () => (await request('/api/queues')).json().items
  assert.equal((await queues())[0].state, 'hourly')
  const action = value => request('/api/history/' + job.sendId + '/control', 'PUT', { action: value })
  assert.equal((await action('pause')).statusCode, 200)
  assert.equal((await queues())[0].estimatedAt, null)
  t.mock.timers.setTime(Date.now() + 3600000)
  wa.session.emit('online')
  await sleep(10)
  assert.equal(sent.length, 1)
  await action('resume')
  await until(() => sent.length === 2)
  assert.deepEqual(await queues(), [])
})

const windowAt = (start, end) => ({ enabled: true, days: [1,2,3,4,5,6,7], start, end, timeZone: 'UTC', allDay: false })
const morning = windowAt('09:00', '18:00')
const late = windowAt('15:00', '21:00')
const night = windowAt('20:00', '23:00')

for (const globalCloses of [true, false]) {
  test('fila • retoma automaticamente o lote após fechar a janela ' + (globalCloses ? 'global' : 'do canal'), async t => {
    const start = Date.UTC(2026, 0, 5, 17, 59)
    t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: start })
    const { request, post, sent, restart } = await setup(t, {
      interval: 60000, sendWindow: globalCloses ? morning : late
    })
    const recipients = [phone, '351911111112', '351911111113']
    const { id } = (await post('/api/channels', {
      name: 'Horário', recipients, sendWindow: globalCloses ? late : morning
    })).json()
    const result = await post('/api/channels/' + id + '/send', { message: 'Teste' })
    assert.equal(result.statusCode, 202)
    const advance = async ms => {
      t.mock.timers.tick(ms)
      await new Promise(resolve => setImmediate(resolve))
    }
    await advance(0)
    await advance(60000) // 18:00, fim exclusivo
    const queues = async () => (await request('/api/queues')).json().items
    const [job] = await queues()
    assert.equal(job.sent, 1)
    assert.equal(job.pending, 2)
    assert.equal(job.nextAt, '2026-01-06T15:00:00.000Z')
    if (globalCloses) await restart()
    await advance(21 * 3600000 - 1)
    assert.deepEqual(sent, [phone])
    assert.equal((await queues())[0].pending, 2)
    await advance(1)
    assert.deepEqual(sent, recipients.slice(0, 2))
    await advance(60000)
    assert.deepEqual(sent, recipients)
    assert.deepEqual(await queues(), [])
  })
}

test('canais • migração, revisão, agendamento e janela persistente', async t => {
  const now = Date.UTC(2026, 0, 5, 10)
  t.mock.timers.enable({ apis: ['Date'], now })
  const { request, post, restart, path, sent } = await setup(t, { sendWindow: morning })
  const body = { name: 'Equipa', recipients: [phone] }
  const old = (await post('/api/channels', body)).json()
  const url = '/api/channels/' + old.id
  const db = new DatabaseSync(path)
  db.exec('ALTER TABLE channels DROP COLUMN send_window')
  db.close()
  await restart()
  assert.equal((await request(url)).json().sendWindow, null)
  const edit = changes => request(url, 'PUT', { ...body, ...changes })
  assert.equal((await edit({ sendWindow: { ...late, end: late.start } })).statusCode, 400)
  const updated = (await edit({ sendWindow: late, revision: old.revision })).json()
  assert.notEqual(updated.revision, old.revision)
  assert.equal(updated.version, old.version)
  assert.equal((await edit({ revision: old.revision })).statusCode, 409)
  assert.deepEqual((await edit({})).json().sendWindow, late)
  const scheduledAt = new Date(now + 60000).toISOString()
  assert.equal((await post(url + '/send', { message: 'amanhã', scheduledAt })).statusCode, 202)
  await restart()
  assert.deepEqual((await request('/api/channels')).json()[0].sendWindow, late)
  const job = async () => (await request('/api/queues')).json().items[0]
  assert.equal((await job()).nextAt, '2026-01-05T15:00:00.000Z')
  await edit({ sendWindow: night })
  assert.equal((await job()).state, 'incompatible')
  assert.equal((await job()).estimatedAt, null)
  assert.equal((await post(url + '/send', { message: 'novo' })).statusCode, 409)
  assert.equal((await edit({ sendWindow: null })).json().sendWindow, null)
  assert.equal((await job()).nextAt, scheduledAt)
  assert.deepEqual(sent, [])
})

test('canal • remover destinatários pendentes finaliza o estado do envio', async t => {
  const start = Date.UTC(2026, 0, 5, 17, 59)
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: start })
  const { request, post, sent } = await setup(t, { interval: 60000, sendWindow: morning })
  const recipients = [phone, '351911111112', '351911111113']
  const { id } = (await post('/api/channels', { name: 'Equipa', recipients })).json()
  const { sendId } = (await post('/api/channels/' + id + '/send', { message: 'Teste' })).json()
  const advance = async ms => { t.mock.timers.tick(ms); await new Promise(resolve => setImmediate(resolve)) }
  await advance(0)
  await advance(60000) // 18:00 — a janela fecha e os dois restantes aguardam.
  assert.deepEqual(sent, [phone])
  await request('/api/channels/' + id, 'PUT', { name: 'Equipa', recipients: [phone] })
  const report = (await request('/api/channels/' + id + '/sends/' + sendId)).json()
  assert.equal(report.total, 1)
  assert.equal(report.status, 'completed')
})

test('lote • canais abertos avançam e destinatário comum aguarda todas as janelas após reinício', async t => {
  const now = Date.UTC(2026, 0, 5, 10)
  t.mock.timers.enable({ apis: ['Date'], now })
  const { request, post, restart, sent } = await setup(t, { sendWindow: morning })
  const other = '351911111112'
  const first = { name: 'Tarde', recipients: [phone], sendWindow: late }
  const second = { name: 'Dia', recipients: [phone, other], sendWindow: morning }
  const a = (await post('/api/channels', first)).json().id
  const b = (await post('/api/channels', second)).json().id
  const selection = { recipients: [phone], channelIds: [a,b] }
  const estimate = (await post('/api/queues/estimate', selection)).json()
  assert.equal(Date.parse(estimate.nextAt), now)
  assert.equal(estimate.estimatedAt, '2026-01-05T15:00:00.000Z')
  const batch = '/api/messages/batch'
  const { version } = (await post(batch + '/preview', selection)).json()
  assert.equal((await post(batch, { ...selection, version, message: 'teste' })).json().total, 2)
  await sleep(20)
  assert.deepEqual(sent, [other])
  assert.equal((await request('/api/queues')).json().hourlyUsed, 1)
  await restart()
  await request('/api/channels/' + a, 'PUT', { ...first, sendWindow: night })
  assert.equal((await request('/api/queues')).json().items[0].state, 'incompatible')
  await request('/api/channels/' + a, 'PUT', { ...first, sendWindow: null })
  await sleep(20)
  assert.deepEqual(sent, [other, phone])
})

test('fila • revalida o canal depois da preparação e deixa outro canal avançar', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 0, 5, 10) })
  const { request, post, sent, wa } = await setup(t)
  const gate = Promise.withResolvers()
  const started = Promise.withResolvers()
  const prepare = wa.prepare.bind(wa)
  wa.prepare = async to => {
    started.resolve()
    await gate.promise
    return prepare(to)
  }
  const body = { name: 'A', recipients: [phone] }
  const a = (await post('/api/channels', body)).json().id
  const other = '351911111112'
  const b = (await post('/api/channels', { ...body, recipients: [other], sendWindow: morning })).json().id
  await post('/api/channels/' + a + '/send', { message: 'a' })
  await started.promise
  await request('/api/channels/' + a, 'PUT', { ...body, sendWindow: night })
  gate.resolve()
  await post('/api/channels/' + b + '/send', { message: 'b' })
  await sleep(20)
  assert.deepEqual(sent, [other])
  const queues = (await request('/api/queues')).json()
  assert.equal(queues.hourlyUsed, 1)
  assert.equal(queues.items[0].nextAt, '2026-01-05T20:00:00.000Z')
})

test('lote • só os destinos em comum exigem sobreposição entre canais', async t => {
  const now = Date.UTC(2026, 0, 5, 10)
  t.mock.timers.enable({ apis: ['Date'], now })
  const { request, post, sent, path, restart } = await setup(t)
  const other = '351911111112'
  const first = { name: 'Noite', recipients: [phone], sendWindow: night }
  const second = { name: 'Dia', recipients: [phone, other], sendWindow: morning }
  const a = (await post('/api/channels', first)).json().id
  const b = (await post('/api/channels', second)).json().id
  const selection = { recipients: [], channelIds: [a, b] }
  const batch = '/api/messages/batch'
  const send = async () => {
    const { version } = (await post(batch + '/preview', selection)).json()
    return post(batch, { ...selection, version, message: 'lote' })
  }
  assert.equal((await post('/api/queues/estimate', selection)).statusCode, 409)
  assert.equal((await send()).json().errorKey, 'incompatibleWindow')
  assert.deepEqual(sent, [])
  await request('/api/channels/' + b, 'PUT', { ...second, recipients: [other] })
  assert.equal((await send()).statusCode, 202)
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(sent, [other])
  const db = new DatabaseSync(path)
  db.exec('ALTER TABLE tasks DROP COLUMN origins')
  db.close()
  await restart()
  const pending = (await request('/api/queues')).json().items[0]
  assert.equal(pending.nextAt, '2026-01-05T20:00:00.000Z')
  const limits = { intervalMs: 1000, hourly: 20, daily: 50, sendWindow: morning }
  await request('/api/send-controls', 'PUT', limits)
  assert.equal((await request('/api/queues')).json().items[0].state, 'incompatible')
  t.mock.timers.setTime(now + 10 * 3600000)
  await request('/api/send-controls', 'PUT', { ...limits, sendWindow: night })
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(sent, [other, phone])
})

test('fila • vários horários, pausa às 10h e retoma automática às 12h após reinício', async t => {
  const hour = 3600000
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.UTC(2026, 0, 5, 9) })
  const { request, post, sent, restart } = await setup(t)
  const intervals = [{ start: '09:00', end: '10:00' }, { start: '12:00', end: '18:00' }]
  const sendWindow = { enabled: true, days: [1], allDay: false, timeZone: 'UTC', intervals }
  const limits = { intervalMs: hour, hourly: 10, daily: 20, sendWindow }
  assert.equal((await request('/api/send-controls', 'PUT', limits)).statusCode, 200)
  const recipients = [phone, '351911111112']
  const body = { name: 'Turnos', recipients, sendWindow: { ...sendWindow, intervals: [...intervals].reverse() } }
  const channel = (await post('/api/channels', body)).json()
  assert.deepEqual(channel.sendWindow, sendWindow)
  const url = '/api/channels/' + channel.id
  const queues = async () => (await request('/api/queues')).json()
  const flush = () => new Promise(resolve => setImmediate(resolve))
  assert.equal((await post(url + '/send', { message: 'teste' })).statusCode, 202)
  await flush()
  assert.deepEqual(sent, [phone])
  assert.equal((await queues()).items[0].estimatedAt, '2026-01-05T12:00:00.000Z')
  t.mock.timers.tick(hour)
  await flush()
  assert.equal((await queues()).dailyUsed, 1)
  await restart()
  await flush()
  assert.deepEqual((await request(url)).json().sendWindow, sendWindow)
  const later = { ...sendWindow, intervals: [intervals[0], { start: '13:00', end: '17:00' }] }
  await request(url, 'PUT', { ...body, sendWindow: later })
  assert.equal((await queues()).items[0].nextAt, '2026-01-05T13:00:00.000Z')
  await request(url, 'PUT', body)
  assert.equal((await queues()).items[0].nextAt, '2026-01-05T12:00:00.000Z')
  t.mock.timers.tick(2 * hour - 1)
  await flush()
  assert.deepEqual(sent, [phone])
  t.mock.timers.tick(1)
  await flush()
  assert.deepEqual(sent, recipients)
  assert.equal((await queues()).dailyUsed, 2)
})

test('fila • previsão e espera coincidem após duas preparações concorrentes', async t => {
  const { wa, post, request } = await setup(t, { concurrency: 2, readConcurrency: 2, interval: 1000 })
  const start = Date.UTC(2030, 0, 10)
  t.mock.timers.enable({ apis: ['Date'], now: start })
  const ready = Promise.withResolvers()
  let checking = 0
  wa.prepare = async () => {
    if (++checking === 2) ready.resolve()
    await ready.promise
    return async () => {
      t.mock.timers.tick(100)
      return { id: 'first' }
    }
  }
  const replies = await many(2, () => post(asyncPath, payload))
  assert.ok(replies.every(r => r.statusCode === 202))
  await ready.promise
  await new Promise(resolve => setImmediate(resolve))
  const { waitMs } = (await request('/api/send-controls')).json()
  const { items } = (await request('/api/queues')).json()
  assert.equal(items.length, 1)
  assert.equal(waitMs, 1000)
  assert.equal(Date.parse(items[0].nextAt), Date.now() + waitMs)
  const estimate = (await request('/api/queues/estimate?total=1&direct=true')).json()
  assert.equal(Date.parse(estimate.nextAt), Date.now() + waitMs + 1000)
})
