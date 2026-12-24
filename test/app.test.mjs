import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { mkdtempSync, rmSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomBytes } from 'node:crypto'
import { setImmediate } from 'node:timers/promises'
import { settings } from '../dist/config.js'
import { buildApp } from '../dist/api.js'
import { resolveMessage } from '../dist/placeholders.js'
import { WhatsApp } from '../dist/whatsapp.js'

const token = randomBytes(32).toString('hex')
const headers = { authorization: 'Bearer ' + token }
const phone = '351912345678'
const groupId = '120363012345678901@g.us'
const message = 'Teste de envio'
const me = { id: '123456789:3@s.whatsapp.net', lid: '778899:3@lid' }
const metadata = {
  id: groupId, subject: 'Projeto', participants: [{ id: '778899@lid' }]
}

async function setup(t, config = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'whatsapp-test-'))
  const sockets = []
  const sent = []
  const wa = new WhatsApp(join(dir, 'session.sqlite'), options => {
    const socket = {
      options, ev: new EventEmitter(),
      get user() { return options.auth.creds.me },
      async connect() {},
      async destroy() { this.destroyed = true },
      async logout() { this.loggedOut = true },
      async onWhatsApp(to) { return [{ exists: to === phone, jid: to + '@s.whatsapp.net' }] },
      async groupFetchAllParticipating() { return { [groupId]: metadata } },
      async groupMetadata() { return metadata },
      async sendMessage(jid, content) {
        sent.push({ jid, content })
        return { key: { id: 'msg-' + sent.length } }
      },
      update(data) { this.ev.emit('connection.update', data) },
      open() {
        options.auth.creds.me = me
        this.ev.emit('creds.update', { me })
        this.update({ connection: 'open' })
      },
      close(statusCode) {
        this.update({ connection: 'close', lastDisconnect: { error: { output: { statusCode } } } })
      }
    }
    sockets.push(socket)
    return socket
  })
  const path = join(dir, 'channels.sqlite')
  const app = await buildApp(wa, token, path, { ...settings(), interval: 0, ...config })
  t.after(async () => {
    await app.close()
    await wa.stop()
    rmSync(dir, { recursive: true })
  })
  await wa.start()
  const get = url => app.inject({ url, headers })
  const send = payload => app.inject({ method: 'POST', url: '/api/messages/send', headers, payload })
  return { path, wa, app, get, send, sent, sockets, socket: sockets[0] }
}

test('token obrigatório antes da validação e da leitura de dados protegidos', async t => {
  const { app, get } = await setup(t)
  await assert.rejects(() => buildApp({}, ''), /API_TOKEN/)
  for (const url of ['/panel', '/docs', '/docs/guide', '/docs/json', '/api/qrcode', '/api/status',
    '/metrics', '/api/favorites', '/api/queue', '/api/messages/async/id', '/api/channels', '/api/channels/id/send', '/api/groups', '/api/contacts', '/api/messages/send', '/api/logout']) {
    const method = url.endsWith('logout') || url.endsWith('send') ? 'POST' : 'GET'
    for (const authorization of ['', 'Bearer ' + 'x'.repeat(64)]) {
      const result = await app.inject({ url, method, headers: { authorization } })
      assert.equal(result.statusCode, 401, url)
      assert.equal(result.headers['cache-control'], 'no-store')
    }
  }
  assert.equal((await app.inject('/.env')).statusCode, 404)
  assert.equal((await app.inject('/data/session.sqlite')).statusCode, 404)
  assert.equal((await get('/docs')).statusCode, 200)
  const spec = (await get('/docs/json')).json()
  assert.equal(Object.keys(spec.paths).length, 32)
  assert.deepEqual(spec, JSON.parse(readFileSync(new URL('../docs/openapi.json', import.meta.url), 'utf8')))
  for (const path of ['/health/live', '/health/ready']) assert.deepEqual(spec.paths[path].get.security, [])
  assert.deepEqual(spec.security, [{ bearerAuth: [] }])
  assert.ok(!JSON.stringify(spec).includes(token))
})

test('renova o QR, limpa a imagem ao ligar e recusa envio offline', async t => {
  const { socket, get, send } = await setup(t)
  assert.equal((await send({ to: phone, message })).statusCode, 503)
  assert.equal((await get('/api/groups')).statusCode, 503)
  socket.update({ qr: 'one' })
  const qr = async () => (await get('/api/qrcode')).json().qrcode
  const image = await qr()
  assert.match(image, /^data:image\/png;base64,/)
  socket.update({ qr: 'two' })
  assert.notEqual(await qr(), image)
  socket.open()
  assert.equal(await qr(), null)
  const { sessionId, ...status } = (await get('/api/status')).json()
  assert.match(sessionId, /^[0-9a-f-]{36}$/)
  assert.deepEqual(status, { status: 'connected', paired: true, qrAvailable: false })
})

test('valida número, confirma registo e devolve apenas o ID submetido', async t => {
  const { socket, sent, send } = await setup(t)
  socket.open()
  assert.equal((await send({ to: '351900000000', message })).statusCode, 404)
  const result = await send({ to: phone, message })
  assert.equal(result.statusCode, 202)
  assert.deepEqual(result.json(), { id: 'msg-1' })
  assert.deepEqual(sent, [{ jid: phone + '@s.whatsapp.net', content: { text: message, linkPreview: null } }])
  socket.sendMessage = async () => undefined
  assert.equal((await send({ to: phone, message })).statusCode, 502)
  socket.sendMessage = async () => { throw new Error('confidential') }
  const failure = await send({ to: phone, message })
  assert.equal(failure.statusCode, 502)
  assert.doesNotMatch(failure.body, /confidential/)
})

test('filtra dados do grupo e revalida pertença, suspensão e administração antes do envio', async t => {
  const { socket, sent, send, get } = await setup(t)
  socket.open()
  assert.deepEqual((await get('/api/groups')).json(), [{ name: 'Projeto', id: groupId, canSend: true }])
  const submit = () => send({ to: groupId, message })
  assert.equal((await submit()).statusCode, 202)
  for (const update of [{ participants: [] }, { announce: true }, { suspended: true },
    { participants: [{ id: '123456789@lid', admin: 'admin' }] }]) {
    socket.groupMetadata = async () => ({ ...metadata, ...update })
    assert.equal((await submit()).statusCode, 403)
  }
  socket.groupMetadata = async () => ({
    ...metadata, announce: true,
    participants: [{ id: '123456789@s.whatsapp.net', admin: 'admin' }]
  })
  assert.equal((await submit()).statusCode, 202)
  assert.deepEqual(sent.map(row => row.jid), [groupId, groupId])
})

test('rejeita formatos inválidos e limita pedidos', async t => {
  const { socket, send, sent } = await setup(t)
  socket.open()
  for (const to of ['+12345', '012345678', 'test@g.us', phone + '@s.whatsapp.net', Number(phone)]) {
    assert.equal((await send({ to, message })).statusCode, 400)
  }
  for (const value of ['', ' \t\n', 'x'.repeat(4097), 45]) {
    assert.equal((await send({ to: phone, message: value })).statusCode, 400)
  }
  assert.equal((await send({ to: phone, message, extra: true })).statusCode, 400)
  assert.equal((await send({ to: phone, message })).statusCode, 429)
  assert.equal(sent.length, 0)
})

test('SQLite mantém credenciais e chaves no reinício e remove ambas no logout', async t => {
  const { wa, socket, sockets, app } = await setup(t)
  socket.open()
  const key = Buffer.from([1, 2, 3])
  await socket.options.auth.keys.set({ session: { test: key } })
  await wa.stop()
  await wa.start()
  const restored = sockets[1]
  assert.deepEqual(restored.user, me)
  assert.deepEqual((await restored.options.auth.keys.get('session', ['test'])).test, key)
  restored.open()
  const result = await app.inject({ method: 'POST', url: '/api/logout', headers })
  assert.equal(result.statusCode, 200)
  assert.equal(restored.loggedOut, true)
  assert.equal(restored.destroyed, true)
  assert.equal(sockets[2].user, undefined)
  assert.deepEqual(await sockets[2].options.auth.keys.get('session', ['test']), {})
  restored.update({ connection: 'open' })
  assert.equal(wa.getStatus().status, 'connecting')
})

test('retoma falhas transitórias com espera limitada e substitui a sessão revogada', async t => {
  const { socket, wa, sockets } = await setup(t)
  socket.open()
  socket.close(408)
  const { reconnect, autoConnect } = socket.options
  assert.equal(autoConnect, false)
  assert.equal(wa.getStatus().status, 'reconnecting')
  assert.equal(reconnect({ statusCode: 408, attempt: 1 }), 1000)
  assert.equal(reconnect({ statusCode: 503, attempt: 20 }), 30000)
  assert.equal(reconnect({ statusCode: 515, attempt: 1 }), 0)
  socket.open()
  assert.equal(wa.getStatus().status, 'connected')
  assert.equal(reconnect({ statusCode: 440, attempt: 1 }), false)
  socket.close(440)
  assert.equal(wa.getStatus().status, 'disconnected')
  socket.close(401)
  await setImmediate()
  assert.equal(sockets.length, 2)
  assert.equal(sockets[1].user, undefined)
  assert.equal(socket.destroyed, true)
})

test('falha no logout remoto apaga a sessão local e sinaliza a verificação no telemóvel', async t => {
  const { socket, wa, sockets } = await setup(t)
  socket.open()
  socket.logout = async () => { throw new Error('offline') }
  assert.deepEqual(await wa.logout(), { remoteLogoutRequested: false })
  assert.equal(sockets[1].user, undefined)
  assert.equal(socket.destroyed, true)
})

test('mudança de conta cancela o envio que ainda aguarda a verificação do contacto', async t => {
  const { socket, wa, sent, sockets } = await setup(t)
  socket.open()
  const lookup = Promise.withResolvers()
  socket.onWhatsApp = () => lookup.promise
  const submission = wa.prepare(phone, message).then(submit => submit())
  await wa.logout()
  sockets[1].open()
  lookup.resolve([{ exists: true, jid: phone + '@s.whatsapp.net' }])
  await assert.rejects(submission, { statusCode: 409 })
  assert.equal(sent.length, 0)
})

test('contactos sincronizados ficam isolados por conta e são apagados ao desconectar', async t => {
  const { socket, sockets, wa, get } = await setup(t)
  const list = async () => (await get('/api/contacts')).json()
  assert.equal((await get('/api/contacts')).statusCode, 503)
  const syncs = []
  socket.resyncAppState = async names => syncs.push(names)
  socket.options.auth.creds.myAppStateKeyId = 'test'
  socket.open()
  assert.deepEqual(syncs, [['critical_unblock_low']])
  const id = phone + '@s.whatsapp.net'
  const lid = '123456789012345@lid'
  const mapping = { lid, pn: id }
  socket.signalRepository = { lidMapping: { async getPNsForLIDs() { return [mapping] } } }
  socket.ev.emit('contacts.upsert', [
    { id: lid, name: 'Ana' }, { id: groupId, name: 'Grupo' }, { id: me.id, name: 'Eu' },
    { id: '987654321012345@lid', name: 'Sem número' }
  ])
  assert.deepEqual(await list(), [{ name: 'Ana', phone }])
  socket.ev.emit('contacts.upsert', [{ id, lid, name: 'Ana', notify: 'Privado' }])
  socket.ev.emit('contacts.update', [{ id, name: 'Maria' }, { id, notify: 'Ignorar' }])
  assert.deepEqual(await list(), [{ name: 'Maria', phone }])
  socket.ev.emit('contacts.update', [{ id, name: undefined, notify: undefined }])
  assert.deepEqual(await list(), [])
  socket.ev.emit('contacts.upsert', [{ id, name: 'Ana' }])
  await wa.stop()
  await wa.start()
  const restored = sockets[1]
  restored.signalRepository = socket.signalRepository
  restored.resyncAppState = async () => {}
  restored.open()
  assert.deepEqual(await list(), [{ name: 'Ana', phone }])
  await wa.logout()
  restored.ev.emit('contacts.upsert', [{ id, name: 'Antigo' }])
  sockets[2].open()
  assert.deepEqual(await list(), [])
})

const channel = { name: 'Equipa', recipients: [phone, '351900000000', groupId] }
const call = (app, method, suffix, payload) => app.inject({ method, url: '/api/channels' + suffix, headers, payload })

test('Canal • validação, isolamento, envio misto, edição e exclusão em cascata', async t => {
  const { app, socket, sent, get, path } = await setup(t)
  assert.equal((await get('/api/channels')).statusCode, 503)
  socket.open()
  for (const data of [{ name: ' ' }, { recipients: [] }, { recipients: ['+123'] }, { recipients: [phone, phone] }]) {
    assert.equal((await call(app, 'POST', '', { ...channel, ...data })).statusCode, 400)
  }
  const created = await call(app, 'POST', '', channel)
  assert.equal(created.statusCode, 201)
  const id = '/' + created.json().id
  assert.deepEqual((await call(app, 'GET', id)).json().recipients, channel.recipients)
  const gate = Promise.withResolvers()
  const lookup = socket.onWhatsApp
  socket.onWhatsApp = async to => { await gate.promise; return lookup(to) }
  const response = await call(app, 'POST', id + '/send', { message })
  assert.equal(response.statusCode, 202)
  const { sendId } = response.json()
  assert.deepEqual(response.json(), { sendId, status: 'pending', total: 3 })
  assert.equal((await call(app, 'PUT', id, { name: 'Novo', recipients: [phone] })).json().total, 1)
  gate.resolve()
  await setImmediate()
  const report = id + '/sends/' + sendId
  const data = (await call(app, 'GET', report)).json()
  assert.equal(data.status, 'completed_with_errors')
  assert.deepEqual(data.results.map(r => r.recipient), channel.recipients)
  assert.deepEqual(data.results.map(r => r.status), ['sent', 'failed', 'sent'])
  assert.equal(sent.length, 2)
  assert.equal(data.message, message)
  assert.equal((await call(app, 'GET', id + '/sends')).json()[0].message, message)
  socket.options.auth.creds.me = { id: '999999999@s.whatsapp.net' }
  assert.deepEqual((await call(app, 'GET', '')).json(), [])
  for (const [method, suffix, body] of [['GET', id], ['GET', report], ['PUT', id, channel], ['DELETE', id], ['POST', id + '/send', { message }]]) {
    assert.equal((await call(app, method, suffix, body)).statusCode, 404)
  }
  socket.open()
  assert.equal((await call(app, 'DELETE', id)).statusCode, 200)
  const db = new DatabaseSync(path)
  for (const table of ['channels', 'channel_recipients', 'channel_sends', 'channel_send_results']) {
    assert.equal(db.prepare('SELECT count(*) AS n FROM ' + table).get().n, 0)
  }
  db.close()
})

test('Canal • isola a ligação anterior, cancela no logout e interrompe envios antigos sem repetir', async t => {
  const { app, wa, socket, sockets, sent, path } = await setup(t)
  socket.open()
  const id = '/' + (await call(app, 'POST', '', channel)).json().id
  const lookup = Promise.withResolvers()
  socket.onWhatsApp = () => lookup.promise
  const { sendId } = (await call(app, 'POST', id + '/send', { message })).json()
  socket.close(408)
  const next = Promise.withResolvers()
  socket.onWhatsApp = () => next.promise
  socket.open()
  lookup.resolve([{ exists: true, jid: phone + '@s.whatsapp.net' }])
  await setImmediate()
  assert.equal((await call(app, 'GET', id + '/sends')).json()[0].status, 'running')
  assert.deepEqual(sent, [])
  await wa.logout()
  sockets[1].open()
  next.resolve([{ exists: true, jid: phone + '@s.whatsapp.net' }])
  await setImmediate()
  assert.equal((await call(app, 'GET', id + '/sends')).json()[0].status, 'interrupted')
  assert.equal((await call(app, 'GET', '')).json().length, 1)
  await app.close()
  const db = new DatabaseSync(path)
  assert.equal(db.prepare('SELECT message FROM channel_sends').get().message, message)
  // Reproduz o esquema anterior para verificar a migração no arranque.
  db.exec('ALTER TABLE channel_sends DROP COLUMN message')
  db.exec('ALTER TABLE channel_sends DROP COLUMN personalization; ALTER TABLE direct_sends DROP COLUMN personalization')
  db.exec('ALTER TABLE direct_sends DROP COLUMN submitted_message; ALTER TABLE channel_send_results DROP COLUMN submitted_message')
  db.exec('ALTER TABLE channel_send_results DROP COLUMN name; ALTER TABLE send_sources DROP COLUMN name')
  db.exec("UPDATE channel_sends SET status='running',finished_at=NULL; UPDATE channel_send_results SET status='pending'")
  db.close()
  const restored = await buildApp(wa, token, path)
  try {
    const data = (await call(restored, 'GET', id + '/sends/' + sendId)).json()
    assert.equal(data.status, 'interrupted')
    assert.equal(data.message, null)
    assert.ok(data.results.every(result => result.name === null && result.submittedMessage === null))
    assert.ok(data.results.every(r => r.status === 'interrupted'))
    assert.deepEqual(sent, [])
    await call(restored, 'POST', id + '/send', { message })
    assert.equal((await call(restored, 'GET', id + '/sends')).json()[0].message, message)
  } finally {
    await restored.close()
  }
})

test('Histórico • filtra os três modos, isola contas e exclui só o envio terminado', async t => {
  const { app, socket, send, get, path, sent } = await setup(t)
  const list = async (filters = '') => {
    const response = await get('/api/history' + filters)
    assert.equal(response.statusCode, 200, response.body)
    return response.json().items
  }
  const remove = id => app.inject({ method: 'DELETE', url: '/api/history/' + id, headers })
  assert.equal((await app.inject('/api/history')).statusCode, 401)
  assert.equal((await get('/api/history')).statusCode, 503)
  socket.open()
  socket.ev.emit('contacts.upsert', [{ id: phone + '@s.whatsapp.net', name: 'João' }])
  await send({ to: phone, message: 'Reunião' })
  await send({ to: groupId, message })
  await send({ to: '351900000000', message: 'Falha' })
  assert.equal((await list('?mode=person&q=joao'))[0].name, 'João')
  const direct = (await list('?q=reuniao'))[0]
  assert.deepEqual(await list('?q=' + direct.sendId), [direct])
  assert.deepEqual(await list('?mode=group&q=' + direct.sendId), [])
  assert.deepEqual(await list('?q=%2B351%20(912)%20345-678'), [direct])
  assert.deepEqual(await list('?q=00%20351%20(912)%20345-678'), [direct])
  assert.equal(direct.messageId, 'msg-1')
  assert.deepEqual(await list('?q=%20msg-1%20'), [direct])
  assert.deepEqual(await list('?q=%20reuniao%20'), [direct])
  assert.deepEqual(await list('?mode=group&q=msg-1'), [])
  assert.equal(direct.destinations[0].messageId, direct.messageId)
  assert.equal((await list('?status=failed'))[0].error, 'Número não registado no WhatsApp.')
  assert.equal((await list('?mode=group'))[0].name, metadata.subject)
  assert.equal((await get('/api/history?mode=bad')).statusCode, 400)
  const id = '/' + (await call(app, 'POST', '', channel)).json().id
  const gate = Promise.withResolvers()
  socket.onWhatsApp = async to => {
    await gate.promise
    return [{ exists: true, jid: to + '@s.whatsapp.net' }]
  }
  const { sendId } = (await call(app, 'POST', id + '/send', { message })).json()
  assert.equal((await remove(sendId + '?cancel=1')).statusCode, 409)
  assert.equal((await remove(sendId)).statusCode, 409)
  gate.resolve()
  await setImmediate()
  assert.equal((await list()).length, 4)
  const sentChannel = (await list('?mode=channel&q=joao'))[0]
  assert.equal(sentChannel.sendId, sendId)
  assert.deepEqual((await list('?status=success')).map(row => row.status).sort(), ['completed', 'sent', 'sent'])
  assert.deepEqual(await list('?status=success&mode=channel'), [sentChannel])
  assert.deepEqual(await list('?status=errors'), await list('?status=failed'))
  assert.deepEqual(await list('?status=completed'), [sentChannel])
  assert.equal((await list('?status=sent')).length, 2)
  assert.deepEqual(await list('?q=' + sentChannel.destinations[0].messageId), [sentChannel])
  for (const key of [sendId, direct.sendId]) {
    assert.equal((await remove(key + '?cancel=1')).statusCode, 409)
    assert.equal((await list('?q=' + key))[0].sendId, key)
  }
  assert.deepEqual(sentChannel.destinations.map(item => item.recipient), channel.recipients)
  assert.equal(sentChannel.destinations[0].name, 'João')
  assert.equal(sentChannel.destinations[2].name, metadata.subject)
  assert.deepEqual(sent.slice(-3).map(item => item.jid), [phone + '@s.whatsapp.net', '351900000000@s.whatsapp.net', groupId])
  assert.equal((await list('?mode=channel&q=' + phone))[0].sendId, sendId)
  assert.equal((await list('?mode=channel&q=00351912345678'))[0].sendId, sendId)
  socket.options.auth.creds.me = { id: '999999999@s.whatsapp.net' }
  assert.deepEqual(await list(), [])
  for (const key of [sendId, direct.sendId]) assert.equal((await remove(key)).statusCode, 404)
  socket.open()
  for (const key of [sendId, direct.sendId]) assert.equal((await remove(key)).statusCode, 200)
  assert.deepEqual((await call(app, 'GET', id + '/sends')).json(), [])
  assert.deepEqual((await call(app, 'GET', id)).json().recipients, channel.recipients)
  assert.equal((await list()).length, 2)
  const db = new DatabaseSync(path)
  assert.equal(db.prepare('SELECT count(*) AS n FROM channel_send_results').get().n, 0)
  db.close()
})

test('Atividade • resultados por destino, limites do dia, agendamentos e isolamento entre contas', async t => {
  const { app, socket, send, path, get } = await setup(t)
  const from = '2026-03-29T00:00:00.000Z'
  const until = '2026-03-29T23:00:00.000Z'
  const range = new URLSearchParams({ from, until: '2026-03-30T00:00:00+01:00' })
  const summary = '/api/history/summary?' + range
  const activity = async type => (await get('/api/history?' + range + '&activity=' + type)).json().items
  assert.equal((await app.inject(summary)).statusCode, 401)
  assert.equal((await get(summary)).statusCode, 503)
  socket.open()
  const stale = await app.inject({ url: summary, headers: { ...headers, 'x-whatsapp-session': 'previous' } })
  assert.equal(stale.statusCode, 409)
  assert.equal(stale.headers['x-session-changed'], '1')
  for (const invalid of ['/summary', '/summary?from=bad&until=' + until, '/summary?from=' + until + '&until=' + from,
    '?activity=sent', '?activity=failed&from=' + from, '?activity=processing&' + range]) {
    assert.equal((await get('/api/history' + invalid)).statusCode, 400, invalid)
  }
  const empty = { sent: 0, failed: 0, scheduled: 0, done: 0, total: 0, paused: false }
  assert.deepEqual((await get(summary)).json(), empty)
  await send({ to: phone, message })
  const channelId = '/' + (await call(app, 'POST', '', { name: 'Equipa', recipients: [phone, groupId, '351900000000'] })).json().id
  const { sendId } = (await call(app, 'POST', channelId + '/send', { message })).json()
  await setImmediate()
  const later = { message, scheduledAt: new Date(Date.now() + 3600000).toISOString() }
  await call(app, 'POST', channelId + '/send', later)
  await app.inject({ method: 'POST', url: '/api/messages/async', headers, payload: { ...later, to: phone } })
  const db = new DatabaseSync(path)
  try {
    db.prepare('UPDATE direct_sends SET finished_at=? WHERE status=?').run(from, 'sent')
    db.prepare('UPDATE channel_send_results SET finished_at=? WHERE send_id=?').run(from, sendId)
    db.prepare('UPDATE channel_send_results SET finished_at=? WHERE send_id=? AND recipient=?').run(until, sendId, groupId)
    assert.deepEqual((await get(summary)).json(), { ...empty, sent: 2, failed: 1, scheduled: 2 })
    assert.equal((await activity('sent')).length, 2)
    assert.deepEqual((await activity('failed')).map(item => item.sendId), [sendId])
    db.prepare("UPDATE direct_sends SET status='interrupted' WHERE status='sent'").run()
    assert.deepEqual((await get(summary)).json(), { ...empty, sent: 1, failed: 2, scheduled: 2 })
    assert.equal((await activity('failed')).length, 2)
    assert.deepEqual((await get('/api/history?activity=processing')).json().items, [])
    await app.inject({ method: 'DELETE', url: '/api/history/' + sendId, headers })
    assert.deepEqual((await get(summary)).json(), { ...empty, failed: 1, scheduled: 2 })
    socket.options.auth.creds.me = { id: '999999999@s.whatsapp.net' }
    assert.deepEqual((await get(summary)).json(), empty)
    assert.deepEqual(await activity('sent'), [])
  } finally { db.close() }
})

test('Atividade • mantém os resultados antigos e regista a conclusão de cada destinatário novo', async t => {
  const { app, socket, wa, path } = await setup(t)
  socket.open()
  const id = '/' + (await call(app, 'POST', '', { name: 'Equipa', recipients: [phone, groupId] })).json().id
  await call(app, 'POST', id + '/send', { message })
  await setImmediate()
  await app.close()
  const db = new DatabaseSync(path)
  assert.ok(db.prepare('SELECT finished_at FROM channel_send_results').all().every(row => row.finished_at))
  db.exec("UPDATE channel_sends SET finished_at='2025-02-13T23:59:59.999Z'")
  db.exec('DROP INDEX result_finished; ALTER TABLE channel_send_results DROP COLUMN finished_at')
  db.close()
  const restored = await buildApp(wa, token, path)
  try {
    const url = '/api/history/summary?from=2025-02-13T00:00:00Z&until=2025-02-14T00:00:00Z'
    assert.equal((await restored.inject({ url, headers })).json().sent, 2)
  } finally { await restored.close() }
})

test('Histórico • paginação e persistência de envios diretos após reinício', async t => {
  const { app, wa, socket, send, path } = await setup(t)
  socket.open()
  await send({ to: phone, message })
  await app.close()
  const db = new DatabaseSync(path)
  const copy = db.prepare(`INSERT INTO direct_sends (id,owner,recipient,message,status,created_at,finished_at)
    SELECT ?,owner,recipient,message,status,created_at,finished_at FROM direct_sends LIMIT 1`)
  for (let i = 0; i < 30; i++) copy.run('item-' + i)
  db.close()
  const restored = await buildApp(wa, token, path)
  try {
    const page = async offset => (await restored.inject({ url: '/api/history?offset=' + offset, headers })).json()
    const first = await page(0)
    const last = await page(30)
    assert.equal(first.hasMore, true)
    assert.equal(first.items.length, 30)
    assert.equal(last.hasMore, false)
    assert.equal(last.items.length, 1)
    const items = [...first.items, ...last.items]
    assert.equal(new Set(items.map(item => item.sendId)).size, 31)
    assert.ok(items.every(item => item.message === message))
    const period = 'from=2000-01-01T00:00:00Z&until=2100-01-01T00:00:00Z'
    const summary = await restored.inject({ url: '/api/history/summary?' + period, headers })
    assert.equal(summary.json().sent, 31)
    const filtered = await restored.inject({ url: '/api/history?activity=sent&offset=30&' + period, headers })
    assert.deepEqual(filtered.json(), last)
  } finally {
    await restored.close()
  }
})

test('Seleção múltipla • valida conta e versão, elimina repetições e preserva os canais', async t => {
  const { app, socket, sent, get } = await setup(t)
  socket.open()
  const create = async recipients => (await call(app, 'POST', '', { name: 'Lista', recipients })).json().id
  const channelIds = [await create([phone, groupId]), await create(['351900000000', phone])]
  const base = '/api/messages/batch'
  const post = (url, payload) => app.inject({ method: 'POST', url, headers, payload })
  const targets = { recipients: [phone, phone, groupId], channelIds }
  const preview = () => post(base + '/preview', targets)
  assert.equal((await post(base + '/preview', { recipients: [], channelIds: [] })).statusCode, 400)
  const { version, recipients } = (await preview()).json()
  assert.deepEqual(recipients, [phone, groupId, '351900000000'])
  assert.deepEqual(sent, [])
  socket.options.auth.creds.me = { id: '999999999@s.whatsapp.net' }
  assert.equal((await preview()).statusCode, 404)
  socket.open()
  await call(app, 'PUT', '/' + channelIds[1], { name: 'Alterado', recipients: ['351900000001'] })
  assert.equal((await post(base, { ...targets, message, version })).statusCode, 409)
  assert.deepEqual(sent, [])
  const response = await post(base, { ...targets, message, version: (await preview()).json().version })
  assert.equal(response.statusCode, 202)
  const { sendId, total } = response.json()
  assert.equal(total, 3)
  await setImmediate()
  const report = (await get(base + '/' + sendId)).json()
  assert.equal(report.status, 'completed_with_errors')
  assert.deepEqual(report.results.map(r => r.status), ['sent', 'sent', 'failed'])
  assert.deepEqual(sent.map(r => r.jid), [phone + '@s.whatsapp.net', groupId])
  await call(app, 'PUT', '/' + channelIds[1], { name: 'Novo nome', recipients: [phone] })
  const history = (await get('/api/history?mode=batch&q=alterado')).json().items[0]
  assert.equal(history.sendId, sendId)
  assert.deepEqual((await get('/api/history?q=' + sendId)).json().items, [history])
  assert.deepEqual(history.sources.map(item => item.name), ['Lista', 'Alterado'])
  assert.deepEqual((await get('/api/history?q=msg-2')).json().items, [history])
  assert.deepEqual((await get('/api/history?q=' + channelIds[1])).json().items, [history])
  assert.deepEqual(history.destinations.map(item => item.recipient), [phone, groupId, '351900000001'])
  assert.equal(history.destinations[2].status, 'failed')
  assert.deepEqual((await get('/api/history?status=errors&q=' + sendId)).json().items, [history])
  assert.deepEqual((await get('/api/history?status=success&q=' + sendId)).json().items, [])
  assert.deepEqual(history.destinations.map(item => item.messageId), ['msg-1', 'msg-2', null])
  assert.equal((await call(app, 'GET', '')).json().length, 2)
  assert.equal((await call(app, 'GET', '/' + sendId)).statusCode, 404)
  socket.options.auth.creds.me = { id: '999999999@s.whatsapp.net' }
  assert.deepEqual((await get('/api/history?q=' + sendId)).json().items, [])
  assert.equal((await get(base + '/' + sendId)).statusCode, 404)
  socket.open()
  assert.equal((await app.inject({ method: 'DELETE', url: '/api/history/' + sendId, headers })).statusCode, 200)
  assert.equal((await get(base + '/' + sendId)).statusCode, 404)
  assert.equal((await call(app, 'GET', '')).json().length, 2)
})

test('sessão acompanha a associação e bloqueia pedidos antigos em todas as rotas de envio', async t => {
  const { socket, sockets, wa, get, sent, app } = await setup(t)
  const session = async () => (await get('/api/status')).json().sessionId
  socket.open()
  const first = await session()
  socket.close(408)
  assert.equal(await session(), first)
  socket.open()
  assert.equal(await session(), first)
  await wa.stop()
  await wa.start()
  sockets[1].open()
  assert.equal(await session(), first)
  sockets[1].close(440)
  assert.equal(await session(), null)
  sockets[1].open()
  const second = await session()
  assert.notEqual(second, first)
  sockets[1].options.auth.creds.me = { id: '999999999@s.whatsapp.net' }
  const stale = { ...headers, 'X-WhatsApp-Session': second }
  for (const [url, payload] of [
    ['/api/messages/send', { to: phone, message }],
    ['/api/messages/async', { to: phone, message }],
    ['/api/channels/abc/send', { message }],
    ['/api/messages/batch', { recipients: [phone], channelIds: [], version: 'test', message }]
  ]) {
    const response = await app.inject({ method: 'POST', url, headers: stale, payload })
    assert.equal(response.statusCode, 409)
    assert.equal(response.headers['x-session-changed'], '1')
  }
  assert.notEqual(await session(), second)
  assert.deepEqual(sent, [])
  assert.deepEqual((await get('/api/history')).json().items, [])
})

test('versão do canal verifica os destinos na admissão e mantém o recibo aceite', async t => {
  const { socket, app, sent } = await setup(t)
  socket.open()
  const create = (await call(app, 'POST', '', { name: 'Lista', recipients: [phone] })).json()
  const path = '/' + create.id
  const send = key => app.inject({ method: 'POST', url: '/api/channels' + path + '/send',
    headers: { ...headers, 'Idempotency-Key': key }, payload: { message, version: create.version } })
  assert.equal((await call(app, 'GET', '')).json()[0].version, create.version)
  await call(app, 'PUT', path, { name: 'Outro nome', recipients: [phone] })
  const receipt = await send('first')
  assert.equal(receipt.statusCode, 202)
  const updated = (await call(app, 'PUT', path, { name: 'Outro nome', recipients: [groupId] })).json()
  assert.equal(updated.total, create.total)
  assert.notEqual(updated.version, create.version)
  assert.equal((await send('second')).statusCode, 409)
  assert.deepEqual((await send('first')).json(), receipt.json())
  await setImmediate()
  assert.equal((await call(app, 'GET', path + '/sends')).json().length, 1)
  assert.deepEqual(sent.map(row => row.jid), [phone + '@s.whatsapp.net'])
})

test('texto válido chega intacto ao histórico e ao WhatsApp, incluindo 4096 pontos de código', async t => {
  const { socket, app, get, send, sent } = await setup(t, { ipSends: 30 })
  socket.open()
  for (const text of ['antes\0depois', 'abc\ud800', '\udfff', '\n\u200b\u200d\u2060\ufeff', '\u2800\ufe0f\u034f', '😀'.repeat(4097)]) {
    assert.equal((await send({ to: phone, message: text })).statusCode, 400)
  }
  const invalid = Buffer.from(JSON.stringify({ to: phone, message: 'Z' }))
  invalid[invalid.indexOf('Z')] = 255
  assert.equal((await app.inject({ method: 'POST', url: '/api/messages/send',
    headers: { ...headers, 'content-type': 'application/json' }, payload: invalid })).statusCode, 400)
  const text = 'Olá!\n👩‍💻' + '😀'.repeat(4088)
  assert.equal(Array.from(text).length, 4096)
  assert.equal((await send({ to: phone, message: text })).statusCode, 202)
  assert.deepEqual(sent.map(row => row.content.text), [text])
  assert.deepEqual((await get('/api/history')).json().items.map(row => row.message), [text])
})

test('contactos • recupera LIDs guardados e normaliza telefones e dispositivos do Baileys', async t => {
  const { socket, get } = await setup(t)
  socket.open()
  socket.ev.emit('contacts.upsert', [
    { id: '111:3@lid', name: 'Ana' },
    { id: '222@lid', name: 'Bia', phoneNumber: '351911111111:0@s.whatsapp.net' },
    { id: '333@lid', name: 'Carla' },
    { id: '351933333333:2@c.us', name: 'Dora' },
    { id: '444:2@lid', name: 'Eva' }
  ])
  socket.ev.emit('lid-mapping.update', { lid: '333:0@lid', pn: '351922222222:4@s.whatsapp.net' })
  socket.ev.emit('contacts.update', [{ id: '444@lid', phoneNumber: '351944444444:0@s.whatsapp.net' }])
  const lookups = []
  socket.signalRepository = { lidMapping: { async getPNsForLIDs(ids) {
    lookups.push(ids)
    return [{ lid: '111:2@lid', pn: phone + ':0@s.whatsapp.net' }]
  } } }
  for (let i = 0; i < 2; i++) {
    assert.deepEqual((await get('/api/contacts')).json(), [
      { name: 'Ana', phone }, { name: 'Bia', phone: '351911111111' },
      { name: 'Carla', phone: '351922222222' }, { name: 'Dora', phone: '351933333333' },
      { name: 'Eva', phone: '351944444444' }
    ])
  }
  assert.deepEqual(lookups, [['111@lid']])
})

test('SQLite • erros no mapeamento e na destruição do socket não impedem logout e reinício', async t => {
  const { wa, sockets, socket, get, path } = await setup(t)
  socket.open()
  const db = new DatabaseSync(join(path, '..', 'session.sqlite'))
  db.exec('DROP TABLE panel_contacts')
  db.close()
  assert.doesNotThrow(() => socket.ev.emit('lid-mapping.update', { lid: '123@lid', pn: phone + ':0@s.whatsapp.net' }))
  assert.match((await get('/metrics')).body, /whatsapp_storage_failures_total 1/)
  socket.destroy = async () => { throw new Error('socket') }
  await wa.logout()
  assert.equal(sockets[1].user, undefined)
  sockets[1].open()
  sockets[1].destroy = socket.destroy
  await wa.stop()
  await wa.start()
  sockets[2].open()
  assert.deepEqual((await get('/api/contacts')).json(), [])
})

test('logout com fila SQLite bloqueada e reinício na mesma conta não retomam tarefas da sessão antiga', async t => {
  const { wa, sockets, socket, app, path, sent } = await setup(t)
  socket.open()
  const original = wa.getStatus().sessionId
  socket.onWhatsApp = () => new Promise(() => {})
  const url = '/api/messages/async'
  const response = await app.inject({ method: 'POST', url, headers, payload: { to: phone, message } })
  assert.equal(response.statusCode, 202)
  const db = new DatabaseSync(path)
  db.exec('BEGIN IMMEDIATE')
  try {
    await wa.logout()
    await app.close()
    await assert.rejects(buildApp(wa, token, path), { code: 'ERR_SQLITE_ERROR' })
  } finally { db.exec('ROLLBACK'); db.close() }
  sockets[1].open()
  assert.notEqual(wa.getStatus().sessionId, original)
  const restarted = await buildApp(wa, token, path)
  try {
    const report = await restarted.inject({ url: url + '/' + response.json().sendId, headers })
    assert.equal(report.json().status, 'interrupted')
    assert.deepEqual(sent, [])
  } finally { await restarted.close() }
})

test('Canal • revisão cobre nome e lista, mantém o nome histórico e recusa edições antigas', async t => {
  const { app, socket, get } = await setup(t)
  socket.open()
  const original = (await call(app, 'POST', '', channel)).json()
  const path = '/' + original.id
  assert.equal((await call(app, 'GET', '')).json()[0].revision, original.revision)
  const { sendId } = (await call(app, 'POST', path + '/send', { message })).json()
  const one = { name: channel.name, recipients: [phone], revision: original.revision }
  const both = await Promise.all([one, { ...channel, name: 'Novo', revision: original.revision }]
    .map(body => call(app, 'PUT', path, body)))
  assert.deepEqual(both.map(r => r.statusCode).sort(), [200, 409])
  const updated = both.find(r => r.statusCode === 200).json()
  assert.notEqual(updated.revision, original.revision)
  assert.equal((await call(app, 'DELETE', path + '?revision=' + original.revision)).statusCode, 409)
  const renamed = (await call(app, 'PUT', path, {
    name: 'Final', recipients: updated.recipients, revision: updated.revision
  })).json()
  assert.notEqual(renamed.revision, updated.revision)
  assert.equal(renamed.version, updated.version)
  await setImmediate()
  assert.equal((await get('/api/history?q=equipa')).json().items[0].name, channel.name)
  assert.equal((await call(app, 'GET', path + '/sends/' + sendId)).json().name, channel.name)
  assert.match((await get('/metrics')).body, /whatsapp_channel_conflicts_total 2/)
  assert.equal((await call(app, 'DELETE', path + '?revision=' + renamed.revision)).statusCode, 200)
})

test('Canal • rejeita Unicode inválido, texto invisível e excesso de destinos, permite corrigir legado', async t => {
  const { app, socket, path } = await setup(t, { batchSize: 1 })
  socket.open()
  const valid = { name: 'Equipa 😀', recipients: [phone] }
  const id = '/' + (await call(app, 'POST', '', valid)).json().id
  for (const body of [channel, ...['a\0b', 'x\ud800', '\u200b\u2800\ufe0f'].map(name => ({ ...valid, name }))]) {
    assert.equal((await call(app, 'POST', '', body)).statusCode, 400)
    assert.equal((await call(app, 'PUT', id, body)).statusCode, 400)
  }
  const db = new DatabaseSync(path)
  db.prepare("INSERT INTO channel_recipients VALUES (?,'group',?,NULL)").run(id.slice(1), groupId)
  db.close()
  const old = (await call(app, 'GET', id)).json()
  assert.equal(old.total, 2)
  assert.equal((await call(app, 'PUT', id, { ...valid, revision: old.revision })).json().total, 1)
})

test('Contactos • troca de número reconcilia duplicados e ignora uma consulta anterior', async t => {
  const { socket, get } = await setup(t)
  socket.open()
  const lid = '555@lid'
  const pn = '351922222222@s.whatsapp.net'
  const gate = Promise.withResolvers()
  const started = Promise.withResolvers()
  socket.signalRepository = { lidMapping: { getPNsForLIDs() { started.resolve(); return gate.promise } } }
  socket.ev.emit('contacts.upsert', [{ id: lid, name: 'Ana' }, { id: phone + '@s.whatsapp.net', name: 'Ana' }])
  const pending = get('/api/contacts').then(r => r.json())
  await started.promise
  socket.ev.emit('lid-mapping.update', { lid, pn: phone + '@s.whatsapp.net' })
  socket.ev.emit('lid-mapping.update', { lid: '555:2@lid', pn })
  await setImmediate()
  gate.resolve([{ lid, pn: phone + '@s.whatsapp.net' }])
  assert.deepEqual(await pending, [{ name: 'Ana', phone: '351922222222' }])
  socket.ev.emit('contacts.update', [{ id: lid, phoneNumber: '351933333333@s.whatsapp.net' }])
  assert.deepEqual((await get('/api/contacts')).json(), [{ name: 'Ana', phone: '351933333333' }])
})

test('SQLite da sessão • sondas rápidas e retoma após bloqueio durante sincronização, envio e logout', async t => {
  const { socket, sockets, path, get, send, wa, sent } = await setup(t)
  socket.open()
  const file = join(path, '..', 'session.sqlite')
  const lock = new DatabaseSync(file)
  lock.exec('BEGIN IMMEDIATE')
  const start = Date.now()
  socket.ev.emit('contacts.upsert', [{ id: phone + '@s.whatsapp.net', name: 'Ana' }])
  socket.ev.emit('creds.update', {})
  const keyWrite = socket.options.auth.keys.set({ session: { test: Buffer.from([1]) } })
  assert.equal((await get('/health/ready')).statusCode, 503)
  assert.equal((await get('/health/live')).statusCode, 200)
  assert.ok(Date.now() - start < 500)
  assert.equal((await send({ to: phone, message })).statusCode, 202)
  lock.exec('ROLLBACK')
  await keyWrite
  await new Promise(resolve => setTimeout(resolve, 80))
  assert.equal(sent.length, 1)
  assert.deepEqual((await get('/api/contacts')).json(), [{ name: 'Ana', phone }])
  assert.equal((await get('/health/ready')).statusCode, 200)
  lock.exec('BEGIN IMMEDIATE')
  await assert.rejects(wa.logout(), { errcode: 5 })
  assert.equal((await get('/health/ready')).statusCode, 503)
  const restart = wa.start()
  setTimeout(() => { lock.exec('ROLLBACK'); lock.close() }, 40)
  await restart
  assert.equal(sockets.at(-1).user, undefined)
  sockets.at(-1).open()
  assert.deepEqual((await get('/api/contacts')).json(), [])
})

test('Recuperação • socket bloqueado mantém a associação e só repete a consulta', async t => {
  const { socket, sockets, wa, sent, app, get } = await setup(t, { timeout: 30, blockedTimeout: 45 })
  socket.open()
  const id = wa.account().sessionId
  const gate = Promise.withResolvers()
  socket.onWhatsApp = () => gate.promise
  const response = await app.inject({ method: 'POST', url: '/api/messages/async', headers, payload: { to: phone, message } })
  assert.equal(response.statusCode, 202)
  for (let i = 0; i < 100 && sockets.length === 1; i++) await new Promise(resolve => setTimeout(resolve, 10))
  assert.equal(sockets.length, 2)
  assert.equal(socket.destroyed, true)
  assert.deepEqual(sockets[1].user, me)
  sockets[1].open()
  gate.resolve([{ exists: true, jid: phone + '@s.whatsapp.net' }])
  await setImmediate()
  assert.equal(wa.account().sessionId, id)
  assert.equal(sent.length, 1)
  assert.match((await get('/metrics')).body, /whatsapp_automatic_reconnects_total 1/)
})

test('agendamento • rejeita datas inválidas e instantes no passado', async t => {
  const { app, socket } = await setup(t)
  socket.open()
  const post = (url, payload) => app.inject({ method: 'POST', url, headers, payload })
  assert.equal((await post('/api/messages/async', { to: phone, message, scheduledAt: 'amanhã' })).statusCode, 400)
  assert.equal((await post('/api/messages/async', { to: phone, message, scheduledAt: 42 })).statusCode, 400)
  assert.equal((await post('/api/messages/async', { to: phone, message, scheduledAt: new Date(Date.now() - 5000).toISOString() })).statusCode, 400)
  const id = '/' + (await call(app, 'POST', '', channel)).json().id
  assert.equal((await call(app, 'POST', id + '/send', { message, scheduledAt: 'x' })).statusCode, 400)
  assert.equal((await post('/api/messages/batch/preview', { recipients: [phone], channelIds: [] })).statusCode, 200)
})

test('agendamento • agenda, lista como agendado e cancela antes do envio', async t => {
  const { app, socket, sent, get } = await setup(t)
  socket.open()
  const when = new Date(Date.now() + 60000).toISOString()
  const response = await app.inject({ method: 'POST', url: '/api/messages/async', headers, payload: { to: phone, message, scheduledAt: when } })
  assert.equal(response.statusCode, 202)
  const { sendId, scheduledAt, status, total } = response.json()
  assert.equal(status, 'pending')
  assert.equal(total, 1)
  assert.equal(scheduledAt, when)
  await setImmediate()
  assert.deepEqual(sent, [])
  const item = (await get('/api/history?status=scheduled')).json().items[0]
  assert.equal(item.sendId, sendId)
  assert.equal(item.status, 'pending')
  assert.equal(item.scheduledAt, when)
  assert.equal(item.finishedAt, null)
  // O envio direto só mostra a data agendada enquanto não termina.
  assert.equal((await get('/api/messages/async/' + sendId)).json().scheduledAt, when)
  assert.equal((await app.inject({ method: 'DELETE', url: '/api/history/' + sendId, headers })).statusCode, 200)
  assert.equal((await get('/api/history?status=scheduled')).json().items.length, 0)
})

test('agendamentos • ordem cronológica antes da paginação, sem alterar a ordem do histórico', async t => {
  const { app, socket, get, sent } = await setup(t)
  socket.open()
  const dates = [3, 1, 2].map(hours => new Date(Date.now() + hours * 3600000).toISOString())
  for (const scheduledAt of dates) {
    const response = await app.inject({ method: 'POST', url: '/api/messages/async', headers, payload: { to: phone, message, scheduledAt } })
    assert.equal(response.statusCode, 202)
  }
  const url = '/api/history?status=scheduled&order=scheduled'
  assert.deepEqual((await get(url)).json().items.map(item => item.scheduledAt), dates.slice().sort())
  assert.deepEqual((await get(url + '&offset=1')).json().items.map(item => item.scheduledAt), [dates[2], dates[0]])
  assert.equal((await get('/api/history?order=scheduled')).statusCode, 400)
  assert.deepEqual(sent, [])
})

test('agendamento • envia após a data agendada', async t => {
  const { app, socket, sent } = await setup(t)
  socket.open()
  const when = new Date(Date.now() + 150).toISOString()
  const response = await app.inject({ method: 'POST', url: '/api/messages/async', headers, payload: { to: phone, message, scheduledAt: when } })
  assert.equal(response.statusCode, 202)
  assert.deepEqual(sent, [])
  for (let i = 0; i < 60 && !sent.length; i++) await new Promise(resolve => setTimeout(resolve, 20))
  assert.equal(sent.length, 1)
  assert.equal(sent[0].jid, phone + '@s.whatsapp.net')
})

test('agendamento • canal e seleção múltipla também agendam e persistem após reinício', async t => {
  const { app, wa, socket, sent, get, path } = await setup(t)
  socket.open()
  const when = new Date(Date.now() + 60000).toISOString()
  const id = '/' + (await call(app, 'POST', '', channel)).json().id
  const channelResponse = await call(app, 'POST', id + '/send', { message, scheduledAt: when })
  assert.equal(channelResponse.statusCode, 202)
  assert.equal(channelResponse.json().scheduledAt, when)
  const preview = (await app.inject({ method: 'POST', url: '/api/messages/batch/preview', headers, payload: { recipients: [phone], channelIds: [] } })).json()
  const batchResponse = await app.inject({ method: 'POST', url: '/api/messages/batch', headers,
    payload: { recipients: [phone], channelIds: [], version: preview.version, message, scheduledAt: when } })
  assert.equal(batchResponse.statusCode, 202)
  assert.equal(batchResponse.json().scheduledAt, when)
  await setImmediate()
  assert.deepEqual(sent, [])
  assert.equal((await get('/api/history?status=scheduled')).json().items.length, 2)
  // A reinicialização preserva o agendamento sem enviar imediatamente.
  await app.close()
  const restored = await buildApp(wa, token, path)
  try {
    assert.equal((await restored.inject({ url: '/api/history?status=scheduled', headers })).json().items.length, 2)
    assert.deepEqual(sent, [])
  } finally {
    await restored.close()
  }
})

test('biblioteca • valida nomes, pesquisa, revisões, dependências, isolamento e persistência após logout', async t => {
  const { app, wa, socket, sockets, get } = await setup(t)
  const write = (method, path, payload) => app.inject({ method, url: '/api/' + path, headers, payload })
  for (const url of ['/api/templates', '/api/placeholders', '/api/messages/preview']) {
    assert.equal((await app.inject({ url, method: url.endsWith('preview') ? 'POST' : 'GET' })).statusCode, 401)
  }
  socket.open()
  const value = 'A *Empresa* 👋\nhttps://exemplo.pt/{nome}'
  for (const name of ['_tel', '1tel', 'NOME', 'mês', 'meu nome', 'nome', 'numero_formatado']) {
    const result = await write('POST', 'placeholders', { name, value })
    assert.equal(result.statusCode, ['nome', 'numero_formatado'].includes(name) ? 409 : 400)
  }
  const body = { name: 'empresa_2', value }
  const placeholder = (await write('POST', 'placeholders', body)).json()
  const path = 'placeholders/' + placeholder.id
  assert.deepEqual((await get('/api/' + path)).json(), placeholder)
  assert.equal((await write('POST', 'placeholders', body)).statusCode, 409)
  const catalog = (await get('/api/placeholders?q=exemplo')).json()
  assert.equal(catalog.automatic.length, 13)
  assert.deepEqual(catalog.custom, [placeholder])
  const template = { name: 'Cobrança', message: '{empresa_2} · {primeironome}' }
  const entry = (await write('POST', 'templates', template)).json()
  const id = 'templates/' + entry.id
  assert.deepEqual((await get('/api/templates?q=cobranca')).json(), [entry])
  assert.deepEqual((await get('/api/templates?q=primeiro')).json(), [entry])
  assert.deepEqual((await get('/api/' + id)).json(), entry)
  const del = () => write('DELETE', path + '?revision=' + placeholder.revision)
  assert.match((await del()).json().error, /Cobrança/)
  assert.equal((await write('PUT', path, { ...body, name: 'outro', revision: placeholder.revision })).statusCode, 409)
  const edit = () => write('PUT', id, { ...template, message: '{{empresa_2}}', revision: entry.revision })
  const updated = (await edit()).json()
  assert.notEqual(updated.revision, entry.revision)
  assert.equal((await edit()).statusCode, 409)
  assert.equal((await write('DELETE', id + '?revision=' + entry.revision)).statusCode, 409)
  socket.options.auth.creds.me = { id: '999999999@s.whatsapp.net' }
  assert.deepEqual((await get('/api/templates')).json(), [])
  assert.deepEqual((await get('/api/placeholders')).json().custom, [])
  assert.equal((await get('/api/' + id)).statusCode, 404)
  assert.equal((await del()).statusCode, 404)
  assert.equal((await write('POST', 'placeholders', body)).statusCode, 201)
  await wa.logout()
  sockets.at(-1).open()
  assert.deepEqual((await get('/api/' + id)).json(), updated)
  assert.equal((await del()).statusCode, 200)
  assert.equal((await write('DELETE', id + '?revision=' + updated.revision)).statusCode, 200)
})

test('personalização • prévia, texto literal, valores não recursivos, grupos, limites Unicode e recibos', async t => {
  const { app, socket, sent, get, send } = await setup(t, { ipSends: 30 })
  socket.open()
  const post = (url, payload, key) => app.inject({ method: 'POST', url, payload,
    headers: key ? { ...headers, 'idempotency-key': key } : headers })
  const custom = { name: 'empresa', value: '*Olá*\n{nome} $& 😀' }
  const item = (await post('/api/placeholders', custom)).json()
  const request = { to: phone, message: '{nome} {nome} {{nome}} {empresa} {numero_formatado}', resolvePlaceholders: true }
  const preview = (await post('/api/messages/preview', { message: request.message })).json()
  assert.equal(preview.message, 'João Silva João Silva {nome} ' + custom.value + ' +351 912 345 678')
  assert.equal(preview.length, Array.from(preview.message).length)
  assert.deepEqual(sent, [])
  const groupPreview = await post('/api/messages/preview', { message: '{nome}', to: groupId })
  assert.equal(groupPreview.json().message, metadata.subject)
  const mixed = { to: phone, recipients: [phone, groupId], message: '{formatierte_nummer}' }
  for (const payload of [mixed, { ...mixed, to: groupId, recipients: [phone] }]) {
    const invalid = await post('/api/messages/preview', payload)
    assert.equal(invalid.statusCode, 400)
    assert.equal(invalid.json().errorKey, 'phoneGroups')
    assert.equal(invalid.json().params.detail, groupId)
  }
  const escaped = await post('/api/messages/preview', { ...mixed, message: '{{numero}}' })
  assert.equal(escaped.json().message, '{numero}')
  const long = { to: '12345678', recipients: ['12345678', phone], message: 'x'.repeat(4088) + '{numero}' }
  assert.equal((await post('/api/messages/preview', long)).statusCode, 400)
  assert.deepEqual(sent, [])
  const reviewed = { ...request, placeholderRevisions: preview.placeholderRevisions }
  const first = await post('/api/messages/send', reviewed, 'key')
  assert.equal(first.statusCode, 202)
  assert.equal(sent[0].content.text, phone + ' ' + phone + ' {nome} ' + custom.value + ' +351 912 345 678')
  const history = (await get('/api/history?q=ola')).json().items[0]
  assert.equal(history.submittedMessage, sent[0].content.text)
  assert.equal(history.message, request.message)
  await app.inject({ method: 'PUT', url: '/api/placeholders/' + item.id, headers,
    payload: { ...custom, value: 'Nova', revision: item.revision } })
  assert.deepEqual((await post('/api/messages/send', reviewed, 'key')).json(), first.json())
  assert.equal((await post('/api/messages/send', reviewed, 'new-key')).statusCode, 409)
  assert.equal(sent.length, 1)
  assert.equal((await post('/api/messages/send', { ...request, timeZone: 'UTC' }, 'key')).statusCode, 409)
  await send(request)
  assert.match(sent[1].content.text, /Nova/)
  await send({ to: phone, message: request.message })
  assert.equal(sent[2].content.text, request.message)
  socket.groupMetadata = async () => ({ ...metadata, subject: 'Projeto geral' })
  await send({ to: groupId, message: '{nome} {primeironome} {{numero}}', resolvePlaceholders: true })
  assert.equal(sent[3].content.text, 'Projeto geral Projeto geral {numero}')
  for (const override of [{ timeZone: 'Invalid/Bad' }, { message: '{erro} {constructor}' }, { to: groupId },
    { message: '😀'.repeat(4093) + '{empresa}' }]) {
    assert.equal((await send({ ...request, ...override })).statusCode, 400)
  }
  assert.equal((await send({ ...request, message: '😀'.repeat(4092) + '{empresa}' })).statusCode, 202)
  assert.equal(sent.length, 5)
  assert.equal(Array.from(sent[4].content.text).length, 4096)
})

test('personalização • canal e seleção deduplicada, grupos incompatíveis e erro isolado por destino', async t => {
  const { app, socket, get, sent } = await setup(t)
  socket.open()
  const other = '351922222222'
  socket.onWhatsApp = async to => [{ exists: true, jid: to + '@s.whatsapp.net' }]
  socket.ev.emit('contacts.upsert', [{ id: phone + '@s.whatsapp.net', name: 'João Silva' },
    { id: other + '@s.whatsapp.net', name: 'Ana' }])
  await get('/api/contacts')
  const post = (url, payload) => app.inject({ method: 'POST', url, headers, payload })
  const body = { message: '{primeironome} {numero}', resolvePlaceholders: true }
  const id = (await call(app, 'POST', '', { name: 'Dois', recipients: [phone, other] })).json().id
  const path = '/' + id + '/send'
  const { sendId } = (await call(app, 'POST', path, body)).json()
  await setImmediate()
  const report = (await call(app, 'GET', path + 's/' + sendId)).json()
  assert.deepEqual(report.results.map(r => r.submittedMessage), ['João ' + phone, 'Ana ' + other])
  assert.deepEqual(sent.map(row => row.content.text), report.results.map(r => r.submittedMessage))
  const batch = '/api/messages/batch'
  const submit = async (recipients, message) => {
    const selection = { recipients, channelIds: [id] }
    const { version } = (await post(batch + '/preview', selection)).json()
    return post(batch, { ...selection, ...body, version, message })
  }
  const incompatible = await submit([groupId, '12345@g.us'], body.message)
  assert.equal(incompatible.statusCode, 400)
  assert.ok(incompatible.body.includes(groupId) && incompatible.body.includes('12345@g.us'))
  const receipt = (await submit([phone], 'x'.repeat(4093) + '{nome}')).json()
  assert.equal(receipt.total, 2)
  await setImmediate()
  const { results } = (await get(batch + '/' + receipt.sendId)).json()
  assert.deepEqual(results.map(r => r.status), ['failed', 'sent'])
  assert.match(results[0].error, /4096/)
  assert.equal(results[0].submittedMessage, null)
  assert.equal(results[1].submittedMessage, sent[2].content.text)
  assert.equal(sent.length, 3)
})

test('relógio • hora de verão em Lisboa, calendário português e mudanças de saudação', () => {
  const resolve = (date, message = '{hora}') => resolveMessage(message, { timeZone: 'Europe/Lisbon', values: {} },
    phone, undefined, new Date(date + 'Z'))
  assert.equal(resolve('2026-03-29T00:59'), '00:59')
  assert.equal(resolve('2026-03-29T01:00'), '02:00')
  assert.equal(resolve('2026-10-25T01:00'), '01:00')
  assert.equal(resolve('2026-12-23T14:35', '{datahora} {data} {dia} {mes} {ano} {diasemana} {mesextenso}'),
    '23/12/2026 14:35 23/12/2026 23 12 2026 quarta-feira dezembro')
  for (const [time, greeting] of [['04:59', 'Boa noite'], ['05:00', 'Bom dia'], ['11:59', 'Bom dia'],
    ['12:00', 'Boa tarde'], ['18:59', 'Boa tarde'], ['19:00', 'Boa noite']]) {
    assert.equal(resolve('2026-12-23T' + time, '{saudacao}'), greeting)
  }
})

test('agendamento • retoma com o valor confirmado e calcula a data e o contacto só na submissão', async t => {
  const { app, wa, socket, path, sent } = await setup(t)
  socket.open()
  const post = (url, payload) => app.inject({ method: 'POST', url, headers, payload })
  const custom = (await post('/api/placeholders', { name: 'empresa', value: 'Primeira' })).json()
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-03-28T14:00:00Z') })
  const payload = { message: '{nome} {empresa} {datahora}', to: phone, timeZone: 'Asia/Tokyo',
    resolvePlaceholders: true, scheduledAt: '2026-03-28T15:00:00Z' }
  const schedule = { method: 'POST', url: '/api/messages/async', headers: { ...headers, 'idempotency-key': 'schedule' }, payload }
  const { sendId } = (await app.inject(schedule)).json()
  await app.inject({ method: 'PUT', url: '/api/placeholders/' + custom.id, headers,
    payload: { name: 'empresa', value: 'Segunda', revision: custom.revision } })
  await app.close()
  assert.deepEqual(sent, [])
  t.mock.timers.setTime(Date.parse('2026-03-28T15:05:00Z'))
  socket.ev.emit('contacts.upsert', [{ id: phone + '@s.whatsapp.net', name: 'Maria' }])
  await wa.contacts()
  const restored = await buildApp(wa, token, path)
  try {
    for (let i = 0; i < 80 && !sent.length; i++) await new Promise(resolve => setTimeout(resolve, 20))
    const result = (await restored.inject({ url: '/api/messages/async/' + sendId, headers })).json()
    assert.equal(result.message, payload.message)
    assert.equal(result.submittedMessage, 'Maria Primeira 29/03/2026 00:05')
    assert.equal(result.submittedMessage, sent[0].content.text)
    assert.equal((await restored.inject(schedule)).json().sendId, sendId)
    assert.equal(sent.length, 1)
  } finally {
    await restored.close()
  }
})

test('REST • duplicar, rever e enviar modelos e pesquisar o catálogo', async t => {
  const { app, socket, sent, get, send } = await setup(t)
  socket.open()
  const post = (url, payload) => app.inject({ method: 'POST', url, headers, payload })
  const model = (await post('/api/templates', { name: 'Olá', message: 'Olá {nome}' })).json()
  const duplicate = '/api/templates/' + model.id + '/duplicate'
  const copy = (await post(duplicate, {})).json()
  assert.equal(copy.name, 'Olá (cópia)')
  assert.equal(copy.message, model.message)
  assert.notEqual(copy.id, model.id)
  assert.notEqual(copy.revision, model.revision)
  assert.equal((await post(duplicate, { revision: copy.revision })).statusCode, 409)
  const source = { templateId: model.id, templateRevision: model.revision }
  assert.equal((await post('/api/messages/preview', source)).json().message, 'Olá João Silva')
  assert.equal((await send({ to: phone, ...source, message: 'extra' })).statusCode, 400)
  assert.equal((await send({ to: phone, ...source, templateRevision: copy.revision })).statusCode, 409)
  assert.equal((await send({ to: phone, ...source })).statusCode, 202)
  assert.equal((await send({ to: phone, ...source, resolvePlaceholders: false })).statusCode, 202)
  assert.deepEqual(sent.map(row => row.content.text), ['Olá ' + phone, model.message])
  const catalog = (await get('/api/placeholders?q=%7Bnome%7D&filterAutomatic=true')).json()
  assert.deepEqual(catalog.automatic.map(field => field.name), ['nome'])
  const channel = (await post('/api/channels', { name: 'Reunião', recipients: [phone] })).json()
  assert.deepEqual((await get('/api/channels?q=reuniao')).json().map(row => row.id), [channel.id])
  assert.deepEqual((await get('/api/channels?q=outro')).json(), [])
})

test('Favoritos • estado idempotente por conta, validação e exclusão do canal', async t => {
  const { app, wa, socket, get } = await setup(t)
  const url = '/api/favorites'
  const list = async () => (await get(url)).json()
  const put = (payload, extra) => app.inject({ method: 'PUT', url, headers: { ...headers, ...extra }, payload })
  assert.equal((await get(url)).statusCode, 503)
  socket.open()
  assert.deepEqual(await list(), [])
  const channel = (await app.inject({ method: 'POST', url: '/api/channels', headers,
    payload: { name: 'Equipa', recipients: [phone] } })).json()
  const entries = [{ type: 'person', id: phone }, { type: 'group', id: groupId }, { type: 'channel', id: channel.id }]
  const person = { ...entries[0], favorite: true }
  assert.equal((await put(person, { 'x-whatsapp-session': 'old' })).statusCode, 409)
  assert.equal((await put({ ...person, type: 'group' })).statusCode, 400)
  assert.equal((await put({ ...person, favorite: 'false' })).statusCode, 400)
  for (const entry of entries) {
    for (const favorite of [true, true, false, false, true]) {
      assert.equal((await put({ ...entry, favorite })).statusCode, 200)
      assert.equal((await list()).filter(item => item.id === entry.id).length, Number(favorite))
    }
  }
  const account = wa.account.bind(wa)
  wa.account = () => ({ ...account(), owner: 'other' })
  assert.deepEqual(await list(), [])
  assert.equal((await put({ ...entries[2], favorite: true })).statusCode, 404)
  wa.account = account
  assert.equal((await list()).length, 3)
  assert.equal((await app.inject({ method: 'DELETE', url: '/api/channels/' + channel.id, headers })).statusCode, 200)
  assert.deepEqual((await list()).sort((a, b) => a.id.localeCompare(b.id)), [entries[1], entries[0]])
})

test('Histórico • exclui todos os envios terminados apenas da conta ligada', async t => {
  const { app, socket, send, get, path } = await setup(t)
  const canClear = async () => (await get('/api/history/availability')).json().canClear
  const clear = () => app.inject({ method: 'DELETE', url: '/api/history', headers })
  const post = (url, payload) => app.inject({ method: 'POST', url, headers, payload })
  assert.equal((await app.inject({ method: 'DELETE', url: '/api/history' })).statusCode, 401)
  socket.open()
  assert.equal(await canClear(), false)
  await send({ to: phone, message })
  await send({ to: '351900000000', message })
  const id = '/' + (await call(app, 'POST', '', channel)).json().id
  await call(app, 'POST', id + '/send', { message })
  const targets = { recipients: [phone], channelIds: [] }
  const { version } = (await post('/api/messages/batch/preview', targets)).json()
  await post('/api/messages/batch', { ...targets, version, message })
  await setImmediate()
  assert.equal(await canClear(), true)
  socket.options.auth.creds.me = { id: '999999999@s.whatsapp.net' }
  assert.equal(await canClear(), false)
  assert.deepEqual((await clear()).json(), { deleted: 0 })
  socket.open()
  const scheduledAt = new Date(Date.now() + 60000).toISOString()
  await post('/api/messages/async', { to: phone, message, scheduledAt })
  await call(app, 'POST', id + '/send', { message, scheduledAt })
  assert.deepEqual((await clear()).json(), { deleted: 4 })
  assert.deepEqual((await clear()).json(), { deleted: 0 })
  assert.equal(await canClear(), false)
  const remaining = (await get('/api/history')).json().items
  assert.deepEqual(remaining.map(item => item.scheduledAt), [scheduledAt, scheduledAt])
  assert.deepEqual((await call(app, 'GET', id)).json().recipients, channel.recipients)
  const db = new DatabaseSync(path)
  assert.equal(db.prepare('SELECT count(*) AS n FROM channels WHERE is_batch=1').get().n, 0)
  db.close()
})

test('locale • catálogo, prévia, envio, idempotência e nomes reservados', async t => {
  const { app, socket, get, sent } = await setup(t)
  socket.open()
  const post = (url, payload) => app.inject({ method: 'POST', url, payload, headers: { ...headers, 'idempotency-key': 'locale' } })
  const fields = (await get('/api/placeholders?locale=en')).json().automatic
  assert.equal(fields[0].name, 'name')
  assert.equal((await post('/api/placeholders', { name: 'firstname', value: 'x' })).statusCode, 409)
  const request = { locale: 'es', to: groupId, message: '{greeting}, {firstname}! {{nome}}' }
  const preview = (await post('/api/messages/preview', request)).json()
  assert.match(preview.message, /^Buen[oa]s (días|tardes|noches), Projeto! \{nome\}$/)
  const send = locale => post('/api/messages/send', { ...request, resolvePlaceholders: true, locale })
  assert.equal((await send('es')).statusCode, 202)
  assert.equal(sent[0].content.text, preview.message)
  assert.equal((await send('en')).statusCode, 409)
})

test('locale • nomes personalizados antigos têm prioridade na pesquisa e no envio', async t => {
  const { app, socket, path, get, send, sent } = await setup(t)
  socket.open()
  const payload = { name: 'legacy', value: 'Nome personalizado' }
  const created = (await app.inject({ url: '/api/placeholders', method: 'POST', headers, payload })).json()
  const db = new DatabaseSync(path)
  db.prepare("UPDATE custom_placeholders SET name='name' WHERE id=?").run(created.id)
  db.close()
  const fields = (await get('/api/placeholders?locale=en&q=nome&filterAutomatic=true')).json()
  assert.equal(fields.automatic[0].name, 'nome')
  const update = await app.inject({ url: '/api/placeholders/' + created.id, method: 'PUT', headers,
    payload: { name: 'name', value: 'Original {nome}', revision: created.revision } })
  assert.equal(update.statusCode, 200)
  const result = await send({ to: groupId, message: '{name}/{nome}', resolvePlaceholders: true, locale: 'en' })
  assert.equal(result.statusCode, 202)
  assert.equal(sent[0].content.text, 'Original {nome}/Projeto')
  const unknown = await send({ to: phone, message: '{missing}', resolvePlaceholders: true })
  assert.equal(unknown.json().errorKey, 'unknownPlaceholders')
  assert.deepEqual(unknown.json().params, { detail: '{missing}' })
  assert.equal((await get('/api/placeholders?locale=invalid')).statusCode, 400)
})

test('locale • agendamento guarda o idioma e o texto original', async t => {
  const { app, socket, path } = await setup(t)
  socket.open()
  const payload = { to: phone, message: '{saudacao} {weekday}', locale: 'de', resolvePlaceholders: true,
    scheduledAt: new Date(Date.now() + 60000).toISOString() }
  const receipt = await app.inject({ method: 'POST', url: '/api/messages/async', headers, payload })
  assert.equal(receipt.statusCode, 202)
  const db = new DatabaseSync(path, { readOnly: true })
  const row = db.prepare('SELECT message,personalization FROM direct_sends WHERE id=?').get(receipt.json().sendId)
  db.close()
  assert.equal(row.message, payload.message)
  assert.equal(JSON.parse(row.personalization).locale, 'de')
  assert.equal(resolveMessage(row.message, JSON.parse(row.personalization), phone, undefined,
    new Date('2026-12-23T14:35Z')), 'Guten Tag Mittwoch')
})

test('locale • prévia, canal e seleção usam o mesmo instante e idioma, sem alterar o modelo', async t => {
  const { app, socket, sent } = await setup(t)
  socket.open()
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-23T14:35:00Z') })
  const post = (url, payload) => app.inject({ method: 'POST', url, headers, payload })
  const model = { name: 'Original', message: '{saudacao}, {nombre}! {weekday} • {hora} {{nome}}' }
  const { id: templateId } = (await post('/api/templates', model)).json()
  const body = { templateId, locale: 'de', timeZone: 'UTC' }
  const preview = (await post('/api/messages/preview', { ...body, to: groupId })).json()
  assert.equal(preview.message, 'Guten Tag, Projeto! Mittwoch • 14:35 {nome}')
  const { id } = (await post('/api/channels', { name: 'Canal', recipients: [groupId] })).json()
  assert.equal((await post('/api/channels/' + id + '/send', body)).statusCode, 202)
  await setImmediate()
  const selection = { recipients: [groupId], channelIds: [id] }
  const { version } = (await post('/api/messages/batch/preview', selection)).json()
  assert.equal((await post('/api/messages/batch', { ...body, ...selection, version })).statusCode, 202)
  await setImmediate()
  assert.deepEqual(sent.map(row => row.content.text), [preview.message, preview.message])
  const template = await app.inject({ url: '/api/templates/' + templateId, headers })
  assert.equal(template.json().message, model.message)
})

test('locale • compatibilidade de recibos literais e da predefinição pt-PT', async t => {
  const { app, socket, sent } = await setup(t)
  socket.open()
  const send = (key, locale, resolvePlaceholders) => app.inject({
    method: 'POST', url: '/api/messages/send', headers: { ...headers, 'idempotency-key': key },
    payload: { message: '{greeting}', to: phone, locale, resolvePlaceholders }
  })
  for (const [key, active, locale] of [['literal', false, 'it'], ['legacy', true, 'pt-PT']]) {
    const first = await send(key, undefined, active)
    assert.equal(first.statusCode, 202)
    assert.deepEqual((await send(key, locale, active)).json(), first.json())
  }
  assert.equal(sent.length, 2)
  assert.equal(sent[0].content.text, '{greeting}')
  assert.match(sent[1].content.text, /^Bo(m dia|a tarde|a noite)$/)
})

test('agendamento • não cancela nem apaga um canal no intervalo entre destinatários', async t => {
  const { app, socket, sent, get } = await setup(t, { interval: 5000 })
  socket.open()
  const { id } = (await call(app, 'POST', '', { name: 'Lista', recipients: [phone, groupId] })).json()
  const scheduledAt = new Date(Date.now() + 300).toISOString()
  const receipt = await call(app, 'POST', '/' + id + '/send', { message, scheduledAt })
  assert.equal(receipt.statusCode, 202, receipt.body)
  const { sendId } = receipt.json()
  const deadline = Date.now() + 3000
  while (!sent.length && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 20))
  assert.equal(sent.length, 1)
  const report = async () => (await get('/api/channels/' + id + '/sends/' + sendId)).json()
  const first = await report()
  assert.equal(first.status, 'running')
  assert.deepEqual(first.results.map(item => item.status), ['sent', 'pending'])
  for (const suffix of ['?cancel=1', '']) {
    const response = await app.inject({ method: 'DELETE', url: '/api/history/' + sendId + suffix, headers })
    assert.equal(response.statusCode, 409, response.body)
    assert.deepEqual(await report(), first)
  }
})

test('agendamento • exige data e hora reais em todos os envios agendáveis', async t => {
  const { app, socket, sent, get } = await setup(t, { ipSends: 50 })
  socket.open()
  const post = (url, payload) => app.inject({ method: 'POST', url, headers, payload })
  const { id } = (await post('/api/channels', channel)).json()
  const selection = { recipients: [phone], channelIds: [] }
  const { version } = (await post('/api/messages/batch/preview', selection)).json()
  const routes = [
    ['/api/messages/async', { to: phone }],
    ['/api/channels/' + id + '/send', {}],
    ['/api/messages/batch', { ...selection, version }]
  ]
  for (const [url, destination] of routes) {
    for (const scheduledAt of ['', ' ', '2099', '2099-12-25', '2099-02-29T08:30:00Z', '2099-04-31T23:59+01:00']) {
      const result = await post(url, { ...destination, message, scheduledAt })
      assert.equal(result.statusCode, 400, url + ' ' + JSON.stringify(scheduledAt))
    }
  }
  assert.equal((await get('/api/queue')).json().pending, 0)
  assert.deepEqual((await get('/api/history')).json().items, [])
  const valid = await post('/api/messages/async', { to: phone, message, scheduledAt: '2096-02-29T00:15+01:00' })
  assert.equal(valid.statusCode, 202)
  assert.equal(valid.json().scheduledAt, '2096-02-28T23:15:00.000Z')
  assert.deepEqual(sent, [])
})

test('agendamento • repetir o pedido original não recria um envio já cancelado', async t => {
  const { app, socket, sent, get } = await setup(t)
  socket.open()
  const payload = { to: phone, message, scheduledAt: new Date(Date.now() + 60000).toISOString() }
  const submit = () => app.inject({ method: 'POST', url: '/api/messages/async', payload,
    headers: { ...headers, 'idempotency-key': 'cancelled' } })
  const original = await submit()
  assert.equal(original.statusCode, 202)
  const url = '/api/history/' + original.json().sendId + '?cancel=1'
  assert.equal((await app.inject({ method: 'DELETE', url, headers })).statusCode, 200)
  const retry = await submit()
  assert.equal(retry.statusCode, 202)
  assert.deepEqual(retry.json(), original.json())
  assert.equal((await get('/api/queue')).json().pending, 0)
  assert.deepEqual((await get('/api/history')).json().items, [])
  assert.deepEqual(sent, [])
})

test('diretório • a API aceita o prefixo internacional 00 em contactos formatados', async t => {
  const { socket, get } = await setup(t)
  socket.open()
  socket.ev.emit('contacts.upsert', [{ id: phone + '@s.whatsapp.net', name: 'João' }])
  for (const term of ['00 351 (912) 345-678', '00351 912', '+351 (912) 345-678', 'joao']) {
    assert.deepEqual((await get('/api/contacts?q=' + encodeURIComponent(term))).json(), [{ name: 'João', phone }], term)
  }
  assert.deepEqual((await get('/api/groups?q=00' + groupId.split('@')[0])).json(), [])
})

test('seleção múltipla • a prévia pode exigir as versões dos canais escolhidos', async t => {
  const { app, socket, sent } = await setup(t)
  socket.open()
  const item = (await call(app, 'POST', '', { name: 'Equipa', recipients: [phone] })).json()
  const preview = channelVersions => app.inject({ method: 'POST', url: '/api/messages/batch/preview',
    headers, payload: { recipients: [], channelIds: [item.id], channelVersions } })
  const versions = { [item.id]: item.version }
  assert.equal((await preview(versions)).statusCode, 200)
  const change = await call(app, 'PUT', '/' + item.id, { name: 'Equipa', recipients: [groupId] })
  assert.equal(change.statusCode, 200)
  assert.equal((await preview(versions)).statusCode, 409)
  assert.deepEqual((await preview()).json().recipients, [groupId])
  assert.deepEqual(sent, [])
})

test('destinatário • só envia para o número confirmado pela consulta do WhatsApp', async t => {
  const { socket, send, sent } = await setup(t, { retries: 0 })
  socket.open()
  const wrong = [{ exists: true, jid: groupId }, { exists: true, jid: '351900000000@s.whatsapp.net' }]
  socket.onWhatsApp = async () => wrong
  const refused = await send({ to: phone, message })
  assert.equal(refused.statusCode, 502)
  assert.deepEqual(sent, [])
  const jid = phone + '@s.whatsapp.net'
  socket.onWhatsApp = async () => [...wrong, { exists: true, jid }]
  assert.equal((await send({ to: phone, message })).statusCode, 202)
  assert.deepEqual(sent.map(item => item.jid), [jid])
})
