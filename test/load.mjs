import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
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

async function setup(t, overrides = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'queue-'))
  const path = join(dir, 'load.sqlite')
  const config = { ...settings(), interval: 0, backoff: 1, ...overrides }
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
    headers: { authorization: 'Bearer ' + token, ...(key != null && { 'Idempotency-Key': key }) }
  })
  const post = (url, payload, key, ip) => request(url, 'POST', payload, key, ip)
  const queue = async () => (await request('/api/queue')).json()
  async function restart(file = path) {
    await app.close()
    app = await buildApp(wa, token, file, config)
    await app.ready()
  }
  return { app, wa, post, request, sent, queue, path, restart }
}

test('100 admissões simultâneas e rajada de 1000 com SQLite em disco', async t => {
  const { wa, post, queue, request } = await setup(t, { accountSends: 2000, ipSends: 2000 })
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
  assert.equal((await post(preview, { ...selection, recipients: ['351933333333'] })).statusCode, 429)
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
  await until(async () => (await request(asyncPath + '/' + sendId)).json().status === 'interrupted')
  gate.resolve(() => wa.submit(phone))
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
    db.exec('ALTER TABLE receipts DROP COLUMN submission; ALTER TABLE tasks DROP COLUMN session_id')
  } finally { db.close() }
  await restart()
  assert.deepEqual((await request(base)).json().recipients, [phone])
  assert.deepEqual((await post(base + '/send', body, 'original')).json(), receipt)
  const history = (await request(base + '/sends')).json()
  assert.equal(history.length, 1)
  assert.equal(history[0].status, 'completed')
  assert.equal(history[0].message, body.message)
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
