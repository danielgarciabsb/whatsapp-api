// Copyright (c) 2026 https://github.com/danielgarciabsb
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import fs, { existsSync, mkdtempSync, rmSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { randomBytes } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { setImmediate } from 'node:timers/promises'
import sharp from 'sharp'
import { saveApiTokenFile } from '../dist/api-token-file.js'
import { settings } from '../dist/config.js'
import { buildApp } from '../dist/api.js'
import { resolveMessage } from '../dist/placeholders.js'
import { WhatsApp } from '../dist/whatsapp.js'

const token = randomBytes(32).toString('hex')
const headers = { 'x-api-key': token }
const phone = '351912345678'
const groupId = '120363012345678901@g.us'
const message = 'Teste de envio'

async function enableDuplicateAlert(app) {
  const put = (path, payload) => app.inject({ method: 'PUT', url: '/api/' + path, headers, payload })
  assert.equal((await put('send-controls', { intervalMs: 1000, hourly: 50, daily: 50, duplicateAlert: true })).statusCode, 200)
  assert.equal((await put('send-controls/interval', { intervalEnabled: false })).statusCode, 200)
}
const testSettings = () => {
  const base = settings()
  return { ...base, sendWindow: { ...base.sendWindow, enabled: false } }
}
const me = { id: '123456789:3@s.whatsapp.net', lid: '778899:3@lid' }
const metadata = {
  id: groupId, subject: 'Projeto', participants: [{ id: '778899@lid' }]
}

async function setup(t, config = {}, persistentChat = false, saveApiToken) {
  const dir = mkdtempSync(join(tmpdir(), 'whatsapp-test-'))
  const sockets = []
  const sent = []
  const wa = new WhatsApp(join(dir, 'session.sqlite'), options => {
    const socket = {
      options, ev: new EventEmitter(),
      get user() { return options.auth.creds.me },
      async connect() {},
      async fetchAccountReachoutTimelock() { return { isActive: false } },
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
  const app = await buildApp(wa, token, path, { ...testSettings(), duplicateWindow: 0, interval: 0, ...config },
    false, persistentChat ? join(dir, 'chat.sqlite') : ':memory:', saveApiToken)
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

test('configuração • rejeita inteiros vazios ou não decimais e preserva os limites válidos', async t => {
  for (const [key, value] of [['SEND_INTERVAL_MS', ''], ['SEND_INTERVAL_MS', '   '],
    ['SEND_INTERVAL_MS', '0x10'], ['SEND_HOURLY_LIMIT', '1e2'], ['READ_RETRIES', '-1']]) {
    const previous = process.env[key]
    process.env[key] = value
    try { assert.throws(() => settings(), new RegExp(key), key + '=' + JSON.stringify(value)) }
    finally { if (previous === undefined) delete process.env[key]; else process.env[key] = previous }
  }
  const previous = process.env.SEND_INTERVAL_MS
  try {
    process.env.SEND_INTERVAL_MS = '0'
    assert.equal(settings().interval, 0)
    process.env.SEND_INTERVAL_MS = '15000'
    assert.equal(settings().interval, 15000)
    delete process.env.SEND_INTERVAL_MS
    assert.equal(settings().interval, 120000)
  } finally { if (previous === undefined) delete process.env.SEND_INTERVAL_MS; else process.env.SEND_INTERVAL_MS = previous }
  const dir = mkdtempSync(join(tmpdir(), 'whatsapp-config-'))
  try {
    const result = spawnSync(process.execPath, ['--experimental-transform-types', new URL('../src/server.ts', import.meta.url).pathname],
      { cwd: dir, env: { ...process.env, PORT: '0x10' }, encoding: 'utf8', timeout: 10000 })
    assert.equal(result.status, 1)
    assert.match(result.stderr, /PORT inválido/)
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('token obrigatório antes da validação e da leitura de dados protegidos', async t => {
  const { app, get } = await setup(t)
  await assert.rejects(() => buildApp({}, ''), /API_TOKEN/)
  for (const url of ['/panel', '/api/qrcode', '/api/status',
    '/metrics', '/api/blocks', '/api/favorites', '/api/queue', '/api/messages/async/id', '/api/channels', '/api/channels/id/send', '/api/groups', '/api/contacts', '/api/messages/send', '/api/history/id/images/0', '/api/logout']) {
    const method = url.endsWith('logout') || url.endsWith('send') ? 'POST' : 'GET'
    for (const invalid of [{}, { 'x-api-key': 'x'.repeat(64) }, { authorization: 'Bearer ' + token }]) {
      const result = await app.inject({ url, method, headers: invalid })
      assert.equal(result.statusCode, 401, url)
      assert.equal(result.headers['cache-control'], 'no-store')
    }
  }
  assert.equal((await app.inject('/.env')).statusCode, 404)
  assert.equal((await app.inject('/data/session.sqlite')).statusCode, 404)
  assert.equal((await get('/docs')).statusCode, 200)
  const spec = (await get('/docs/json')).json()
  assert.equal(Object.keys(spec.paths).length, 66)
  assert.equal(Object.values(spec.paths).flatMap(Object.keys).length, 87)
  assert.deepEqual(spec, JSON.parse(readFileSync(new URL('../docs/openapi.json', import.meta.url), 'utf8')))
  for (const path of ['/health/live', '/health/ready']) assert.deepEqual(spec.paths[path].get.security, [])
  assert.deepEqual(spec.security, [{ apiKeyAuth: [] }])
  assert.deepEqual(spec.components.securitySchemes, { apiKeyAuth: { type: 'apiKey', in: 'header', name: 'X-API-Key' } })
  assert.ok(!JSON.stringify(spec).includes(token))
})

test('documentação pública • não cria sessão nem concede acesso às operações protegidas', async t => {
  const { app, sent } = await setup(t, { queries: 200, admin: 100, ipSends: 100 })
  for (const url of ['/docs', '/docs/guide', '/docs/translations', '/docs/json']) {
    const response = await app.inject(url)
    assert.equal(response.statusCode, 200, url)
    assert.equal(response.headers['set-cookie'], undefined)
    assert.equal(response.headers['cache-control'], 'no-store')
    assert.equal(response.headers['x-frame-options'], 'DENY')
    assert.ok(!response.body.includes(token))
    assert.doesNotMatch(response.body, /name="panel-entry"/)
  }
  const spec = (await app.inject('/docs/json')).json()
  assert.deepEqual(spec, JSON.parse(readFileSync(new URL('../docs/openapi.json', import.meta.url), 'utf8')))
  for (const [path, operations] of Object.entries(spec.paths)) {
    if (['/health/live', '/health/ready'].includes(path)) continue
    for (const method of Object.keys(operations)) {
      const url = path.replace(/\{[^}]+\}/g, '1')
      const response = await app.inject({ method: method.toUpperCase(), url })
      assert.equal(response.statusCode, 401, method + ' ' + path)
    }
  }
  assert.deepEqual(sent, [])
})

test('acesso ao painel • primeiro acesso, métodos, revogação, persistência e recuperação', async t => {
  const { app, wa, path, sockets } = await setup(t, { uiAuthRecovery: false })
  const settingsPath = '/auth/settings'
  const sessionPath = '/auth/session'
  const methodsPath = '/auth/methods'
  const login = (credentials, server = app) => server.inject({ method: 'POST', url: sessionPath, headers: credentials })
  const panelSession = async (credentials, server = app) => {
    const response = await login(credentials, server)
    assert.equal(response.statusCode, 200)
    const { token: sessionToken, expiresAt } = response.json()
    assert.match(sessionToken, /^[\w-]{43}$/)
    assert.ok(expiresAt > Date.now() && expiresAt <= Date.now() + 8 * 60 * 60 * 1000)
    return { authorization: 'Panel ' + sessionToken }
  }
  const read = (url, auth, server = app) => server.inject({ url, headers: auth })
  const save = (auth, payload, server = app) => server.inject({ url: settingsPath, method: 'PUT', headers: auth, payload })
  const configuration = {
    apiKey: { enabled: true },
    basic: { enabled: true, username: 'utilizador-exemplo-ç', secret: 'senha-exemplo-painel:ñ' }
  }
  const blank = { apiKey: { enabled: true }, basic: { enabled: true } }
  const basic = { authorization: 'Basic ' + Buffer.from(configuration.basic.username + ':' + configuration.basic.secret).toString('base64') }
  const withBasicGate = async credential => {
    const response = await read('/', basic)
    assert.equal(response.statusCode, 200)
    const entry = response.body.match(/name="panel-entry" content="([\w-]{43})"/)?.[1]
    assert.ok(entry)
    return { ...credential, 'x-panel-entry': entry }
  }
  assert.equal(wa.getStatus().paired, false)
  assert.deepEqual((await read(methodsPath)).json(), { methods: ['apiToken'] })
  assert.equal((await read(settingsPath, headers)).statusCode, 401)
  assert.equal((await save(headers, configuration)).statusCode, 401)
  const first = await panelSession(headers)
  assert.deepEqual((await read(settingsPath, first)).json().apiKey, { enabled: true, configured: true })
  assert.equal((await save(first, blank)).statusCode, 400)
  for (const method of Object.keys(configuration)) {
    const reused = { ...configuration, [method]: { ...configuration[method], secret: token } }
    assert.equal((await save(first, reused)).statusCode, 400)
  }
  assert.deepEqual((await save(first, configuration)).json(), { changed: true })
  assert.equal((await read('/panel', first)).statusCode, 401)
  assert.deepEqual((await read(methodsPath)).json(), { methods: ['apiToken', 'basic'] })
  const invalid = await login(await withBasicGate({ 'x-api-key': 'outro-valor-de-teste' }))
  assert.equal(invalid.statusCode, 401)
  for (const credential of [{ authorization: 'Basic inválido' }, { ...headers, ...basic }]) {
    const response = await login(credential)
    assert.equal(response.statusCode, 401)
    assert.deepEqual(response.json(), invalid.json())
  }
  const keySession = await panelSession(await withBasicGate(headers))
  const basicSession = await panelSession(basic)
  assert.equal((await read('/api/status', headers)).statusCode, 200)
  for (const credential of [basic]) assert.equal((await read('/api/status', credential)).statusCode, 401)
  for (const auth of [keySession, basicSession]) assert.equal((await read('/panel', auth)).statusCode, 200)
  const status = (await read(settingsPath, keySession)).json()
  assert.deepEqual(status, Object.fromEntries(Object.keys(blank).map(method => [method, { enabled: true, configured: true }])))
  const db = new DatabaseSync(path, { readOnly: true })
  try {
    const values = JSON.stringify(db.prepare('SELECT credential FROM panel_credentials').all())
    for (const value of [token, configuration.basic.secret, configuration.basic.username]) {
      assert.equal(values.includes(value), false)
    }
    const verifiers = db.prepare("SELECT credential FROM panel_credentials WHERE method = 'basic'").all()
      .flatMap(row => {
        const { secret, username } = JSON.parse(row.credential)
        return username ? [secret, username] : [secret]
      })
    assert.equal(new Set(verifiers.map(verifier => verifier.salt)).size, 2)
    assert.ok(verifiers.every(({ salt, hash }) => /^[a-f0-9]{32}$/.test(salt) && /^[a-f0-9]{64}$/.test(hash)))
  } finally { db.close() }

  assert.deepEqual((await save(keySession, blank)).json(), { changed: false })
  const address = await app.listen({ port: 0, host: '127.0.0.1' })
  const stream = async auth => {
    const response = await fetch(address + '/api/chat/events', { headers: auth, signal: AbortSignal.timeout(10000) })
    assert.equal(response.status, 200)
    const reader = response.body.getReader()
    assert.match(Buffer.from((await reader.read()).value).toString(), /connected/)
    return reader
  }
  const keyEvents = await stream(keySession)
  const basicEvents = await stream(basicSession)
  const restEvents = await stream(headers)
  const loggedOut = await app.inject({ method: 'DELETE', url: sessionPath, headers: keySession })
  assert.equal(loggedOut.statusCode, 204)
  assert.match(loggedOut.headers['set-cookie'], /^whatsapp-panel-reauth=[\w-]{22}\.[\w-]{43};/)
  assert.equal((await keyEvents.read()).done, true)
  assert.equal((await read('/panel', keySession)).statusCode, 401)
  assert.equal((await read('/panel', basicSession)).statusCode, 200)
  assert.deepEqual((await save(basicSession, { ...blank, apiKey: { enabled: false } })).json(), { changed: true })
  assert.equal((await basicEvents.read()).done, true)
  wa.session.emit('offline')
  assert.match(Buffer.from((await restEvents.read()).value).toString(), /"online":false/)
  await restEvents.cancel()
  assert.equal((await read('/panel', basicSession)).statusCode, 401)
  assert.deepEqual((await login(await withBasicGate(headers))).json(), invalid.json())

  sockets[0].open()
  await wa.logout()
  sockets.at(-1).options.auth.creds.me = { id: '222222222@s.whatsapp.net' }
  sockets.at(-1).update({ connection: 'open' })
  const switched = await panelSession(basic)
  assert.deepEqual((await read(settingsPath, switched)).json().apiKey, { enabled: false, configured: true })
  await app.close()
  const restored = await buildApp(wa, token, path, { ...testSettings(), uiAuthRecovery: true })
  try {
    const recoveryPage = await read('/', {}, restored)
    assert.equal(recoveryPage.statusCode, 200)
    assert.equal(recoveryPage.headers['www-authenticate'], undefined)
    const recovered = await panelSession(headers, restored)
    const rotated = await panelSession(basic, restored)
    assert.equal((await read(settingsPath, rotated, restored)).json().apiKey.configured, true)
    assert.deepEqual((await save(recovered, blank, restored)).json(), { changed: true })
    const enabledAgain = await panelSession(headers, restored)
    const now = Date.now()
    const clock = t.mock.method(Date, 'now', () => now + 8 * 60 * 60 * 1000)
    assert.equal((await read('/panel', enabledAgain, restored)).statusCode, 401)
    clock.mock.restore()
  } finally { await restored.close() }
})

test('acesso ao painel • migra instalações com Bearer como único método ativo', async t => {
  const { app, wa, path } = await setup(t, { uiAuthRecovery: false })
  await app.close()
  const db = new DatabaseSync(path)
  try {
    db.prepare('INSERT INTO panel_credentials VALUES (?, ?)').run('bearer', JSON.stringify({ enabled: true }))
    db.exec('INSERT INTO panel_access_settings (id) VALUES (1)')
    const restored = await buildApp(wa, token, path, { ...testSettings(), uiAuthRecovery: false })
    try {
      const login = headers => restored.inject({ method: 'POST', url: '/auth/session', headers })
      assert.deepEqual((await restored.inject('/auth/methods')).json(), { methods: ['apiToken'] })
      assert.equal((await login()).statusCode, 401)
      assert.equal((await login({ authorization: 'Bearer ' + token })).statusCode, 401)
      const session = await login(headers)
      assert.equal(session.statusCode, 200)
      const update = await restored.inject({
        method: 'PUT', url: '/auth/settings', headers: { authorization: 'Panel ' + session.json().token },
        payload: { basic: { enabled: false }, apiKey: { enabled: true } }
      })
      assert.equal(update.statusCode, 200)
      assert.deepEqual((await restored.inject('/auth/methods')).json(), { methods: ['apiToken'] })
      assert.deepEqual(db.prepare('SELECT method FROM panel_credentials').all().map(row => row.method), ['apiToken'])
    } finally { await restored.close() }
  } finally { db.close() }
})

test('acesso ao painel • substitui a chave personalizada antiga pelo API_TOKEN', async t => {
  const { app, wa, path } = await setup(t, { uiAuthRecovery: false })
  await app.close()
  const db = new DatabaseSync(path)
  try {
    db.prepare('INSERT INTO panel_credentials VALUES (?, ?)').run('apiKey', JSON.stringify({ enabled: true }))
    db.exec('INSERT INTO panel_access_settings (id) VALUES (1)')
    const restored = await buildApp(wa, token, path, { ...testSettings(), uiAuthRecovery: false })
    try {
      const login = headers => restored.inject({ method: 'POST', url: '/auth/session', headers })
      assert.equal((await login({ 'x-api-key': 'chave-antiga-de-exemplo' })).statusCode, 401)
      assert.equal((await login(headers)).statusCode, 200)
      assert.deepEqual(db.prepare('SELECT method, credential FROM panel_credentials').all().map(row => ({ ...row })), [
        { method: 'apiToken', credential: '{"enabled":true}' }
      ])
    } finally { await restored.close() }
  } finally { db.close() }
})

test('acesso ao painel • guarda o acesso livre mesmo sem credenciais configuradas', async t => {
  const { app, wa, path } = await setup(t, { uiAuthRecovery: false })
  const openSession = (server, headers) => server.inject({ method: 'POST', url: '/auth/session', headers })
  assert.equal((await openSession(app)).statusCode, 401)
  const initial = await openSession(app, headers)
  assert.equal(initial.statusCode, 200)
  const initialSession = { authorization: 'Panel ' + initial.json().token }
  const result = await app.inject({
    method: 'PUT', url: '/auth/settings', headers: initialSession,
    payload: { apiKey: { enabled: false }, basic: { enabled: false } }
  })
  assert.deepEqual(result.json(), { changed: true })
  assert.equal((await app.inject({ url: '/panel', headers: initialSession })).statusCode, 401)
  await app.close()

  const restored = await buildApp(wa, token, path, { ...testSettings(), uiAuthRecovery: false })
  try {
    assert.deepEqual((await restored.inject({ url: '/auth/methods' })).json(), { methods: [] })
    assert.equal((await openSession(restored, headers)).statusCode, 401)
    const anonymous = await openSession(restored)
    assert.equal(anonymous.statusCode, 200)
    const panelHeaders = { authorization: 'Panel ' + anonymous.json().token }
    assert.equal((await restored.inject({ url: '/panel', headers: panelHeaders })).statusCode, 200)
    assert.equal((await restored.inject({ url: '/api/status' })).statusCode, 401)
    assert.equal((await restored.inject({ url: '/api/status', headers })).statusCode, 200)
  } finally { await restored.close() }
})

test('acesso ao painel • permite escolher métodos ativos e exige credenciais depois de sair', async t => {
  const { app } = await setup(t, { uiAuthRecovery: false })
  const login = headers => app.inject({ method: 'POST', url: '/auth/session', headers })
  const basic = { enabled: true, username: 'nome-exemplo', secret: 'senha-ficticia-de-teste' }
  const basicHeader = { authorization: 'Basic ' + Buffer.from(basic.username + ':' + basic.secret).toString('base64') }
  const bootstrap = await login(headers)
  assert.equal(bootstrap.statusCode, 200)
  const saved = await app.inject({
    method: 'PUT', url: '/auth/settings', headers: { authorization: 'Panel ' + bootstrap.json().token },
    payload: { basic, apiKey: { enabled: true } }
  })
  assert.equal(saved.statusCode, 200)

  const authorized = await login(basicHeader)
  const page = await app.inject({ url: '/', headers: basicHeader })
  const oldEntry = page.body.match(/name="panel-entry" content="([\w-]{43})"/)?.[1]
  assert.ok(oldEntry)
  const oldSession = { authorization: 'Panel ' + authorized.json().token }
  const logout = await app.inject({ method: 'DELETE', url: '/auth/session', headers: oldSession })
  assert.equal(logout.statusCode, 204)
  assert.match(logout.headers['set-cookie'], /HttpOnly; SameSite=Lax/)
  const cookie = logout.headers['set-cookie'].split(';')[0]
  assert.equal((await app.inject({ url: '/panel', headers: { ...oldSession, cookie } })).statusCode, 401)
  for (const url of ['/', '/settings', '/chat', '/docs']) {
    const form = await app.inject({ url, headers: { ...basicHeader, cookie } })
    assert.equal(form.statusCode, 200, url)
    assert.equal(form.headers['www-authenticate'], undefined)
    assert.match(form.body, /id="login-username"/)
    assert.doesNotMatch(form.body, /name="panel-entry"/)
  }
  assert.deepEqual((await app.inject({ url: '/auth/methods', headers: { cookie } })).json(),
    { methods: ['apiToken', 'basic'], signedOut: true })
  assert.equal((await login({ cookie, 'x-panel-entry': oldEntry })).statusCode, 401)
  assert.equal((await login({ cookie, ...basicHeader })).statusCode, 401)
  assert.equal((await login({ cookie, 'x-api-key': 'valor-incorreto' })).statusCode, 401)
  const forged = cookie.slice(0, -2) + (cookie.at(-2) === 'A' ? 'B' : 'A') + cookie.at(-1)
  assert.equal((await login({ cookie: forged, 'x-api-key': token })).json().errorKey, 'panelEntryExpired')
  assert.equal((await login({ cookie, 'x-api-key': token })).statusCode, 200)
  assert.equal((await login({ cookie, authorization: 'Bearer ' + token })).statusCode, 401)
  const resumed = await login({ cookie, ...basicHeader, 'x-panel-login': 'password' })
  assert.equal(resumed.statusCode, 200)
  assert.match(resumed.headers['set-cookie'], /^whatsapp-panel-reauth=; Max-Age=0;/)
  assert.equal((await app.inject({ url: '/panel', headers: { authorization: 'Panel ' + resumed.json().token } })).statusCode, 200)
  assert.equal((await app.inject({ url: '/api/status', headers: { ...headers, cookie } })).statusCode, 200)
})

test('acesso ao painel • o desafio Basic precede o formulário e protege a troca de credenciais', async t => {
  const { app, get } = await setup(t, { uiAuthRecovery: false })
  const login = headers => app.inject({ method: 'POST', url: '/auth/session', headers })
  assert.match((await app.inject('/')).body, /id="access"/)
  const bootstrap = await login(headers)
  assert.equal(bootstrap.statusCode, 200)
  const basic = { enabled: true, username: 'utilizador-exemplo', secret: 'senha-exemplo-painel' }
  const setupResult = await app.inject({
    method: 'PUT', url: '/auth/settings', headers: { authorization: 'Panel ' + bootstrap.json().token },
    payload: { apiKey: { enabled: true }, basic }
  })
  assert.equal(setupResult.statusCode, 200)
  for (const url of ['/', '/settings', '/settings/webhook-queue', '/compose', '/templates', '/placeholders', '/chat']) {
    const response = await app.inject({ url, headers: { accept: 'text/html' } })
    assert.equal(response.statusCode, 401, url)
    assert.equal(response.headers['www-authenticate'], 'Basic realm="WhatsApp API", charset="UTF-8"')
    assert.doesNotMatch(response.body, /id="access"/)
  }
  for (const url of ['/docs', '/docs/guide', '/docs/translations', '/docs/json']) {
    const response = await app.inject(url)
    assert.equal(response.statusCode, 200, url)
    assert.equal(response.headers['www-authenticate'], undefined)
  }
  assert.equal((await get('/docs/json')).statusCode, 200)
  assert.equal((await get('/api/status')).statusCode, 200)
  assert.equal((await app.inject('/health/live')).statusCode, 200)
  const wrongBasic = { authorization: 'Basic ' + Buffer.from('utilizador:senha-incorreta').toString('base64') }
  const wrong = await app.inject({ url: '/chat', headers: wrongBasic })
  assert.equal(wrong.statusCode, 401)
  assert.match(wrong.headers['www-authenticate'], /^Basic /)
  assert.doesNotMatch(wrong.body, /id="access"/)
  const correctBasic = { authorization: 'Basic ' + Buffer.from(basic.username + ':' + basic.secret).toString('base64') }
  const page = await app.inject({ url: '/', headers: correctBasic })
  assert.equal(page.statusCode, 200)
  assert.equal(page.headers['cache-control'], 'no-store')
  assert.match(page.body, /id="access"/)
  const entry = page.body.match(/name="panel-entry" content="([\w-]{43})"/)?.[1]
  assert.ok(entry)
  assert.equal((await login({ 'x-api-key': token })).json().errorKey, 'panelEntryExpired')
  assert.equal((await login({ authorization: 'Bearer ' + token })).statusCode, 401)
  assert.equal((await login({ 'x-api-key': token, 'x-panel-entry': 'prova-invalida' })).statusCode, 401)
  assert.equal((await login({ 'x-api-key': 'chave-incorreta', 'x-panel-entry': entry })).json().errorKey, 'panelInvalidCredentials')
  const entered = await login({ 'x-api-key': token, 'x-panel-entry': entry })
  assert.equal(entered.statusCode, 200)
  assert.equal((await login({ 'x-api-key': token, 'x-panel-entry': entry })).json().errorKey, 'panelEntryExpired')
  const nativePage = await app.inject({ url: '/settings', headers: correctBasic })
  const nativeEntry = nativePage.body.match(/name="panel-entry" content="([\w-]{43})"/)?.[1]
  assert.ok(nativeEntry)
  const nativeSession = await login({ 'x-panel-entry': nativeEntry })
  assert.equal(nativeSession.statusCode, 200)
  assert.equal((await app.inject({ url: '/panel', headers: { authorization: 'Panel ' + nativeSession.json().token } })).statusCode, 200)
  assert.equal((await login({ 'x-panel-entry': nativeEntry })).json().errorKey, 'panelEntryExpired')

  const otherPage = await app.inject({ url: '/chat', headers: correctBasic })
  const otherEntry = otherPage.body.match(/name="panel-entry" content="([\w-]{43})"/)?.[1]
  assert.ok(otherEntry)
  const updated = await app.inject({
    method: 'PUT', url: '/auth/settings', headers: { authorization: 'Panel ' + entered.json().token },
    payload: { apiKey: { enabled: true }, basic: { enabled: true, secret: 'nova-senha-exemplo-painel' } }
  })
  assert.equal(updated.statusCode, 200)
  assert.equal((await login({ 'x-panel-entry': otherEntry })).json().errorKey, 'panelEntryExpired')
  for (let i = 0; i < 6; i++) {
    assert.equal((await app.inject({ url: '/settings', headers: wrongBasic })).statusCode, 401)
  }
  const limited = await app.inject({ url: '/', headers: correctBasic })
  assert.equal(limited.statusCode, 429)
  assert.ok(Number(limited.headers['retry-after']) > 0)
  assert.equal((await get('/api/status')).statusCode, 200)
})

test('acesso ao painel • limita as tentativas sem consumir a quota de consultas REST', async t => {
  const { app, get } = await setup(t, { queries: 1 })
  for (let i = 0; i < 10; i++) {
    assert.equal((await app.inject({ url: '/auth/session', method: 'POST' })).statusCode, 401)
  }
  const blocked = await app.inject({ url: '/auth/session', method: 'POST', headers })
  assert.equal(blocked.statusCode, 429)
  assert.ok(Number(blocked.headers['retry-after']) > 0)
  assert.equal((await get('/api/status')).statusCode, 200)
})

test('Conversas • o limite de fotos não consome a quota de consultas do painel', async t => {
  const { get } = await setup(t, { queries: 1 })
  const avatar = '/api/chat/conversations/' + encodeURIComponent(phone + '@s.whatsapp.net') + '/avatar'
  assert.equal((await get(avatar)).statusCode, 503)
  const limited = await get(avatar)
  assert.equal(limited.statusCode, 429)
  assert.ok(Number(limited.headers['retry-after']) > 0)
  assert.equal((await get('/api/status')).statusCode, 200)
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
  assert.equal(failure.json().errorKey, 'uncertainResultCheckTheConversationBeforeRetrying')
  assert.doesNotMatch(failure.body, /confidential/)
})

test('erro interno inesperado devolve 500 localizado e regista-o sem expor detalhes', async t => {
  const { wa, get } = await setup(t)
  const logged = []
  t.mock.method(console, 'error', (...args) => logged.push(args))
  wa.qrcode = () => { throw new Error('internal-secret') }
  const result = await get('/api/qrcode')
  assert.equal(result.statusCode, 500)
  assert.deepEqual(result.json(), { error: 'Não foi possível concluir o pedido.', errorKey: 'couldNotCompleteTheRequest' })
  assert.doesNotMatch(result.body, /internal-secret/)
  assert.equal(logged.length, 1)
  assert.doesNotMatch(logged.flat().join(' ') + JSON.stringify(logged), /internal-secret/)
  assert.equal(logged[0][1].route, '/api/qrcode')
  assert.ok(logged[0][1].reqId)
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

test('logout • conclui a desvinculação local mesmo se a reconexão em curso falhar', async t => {
  const { wa, sockets, socket } = await setup(t)
  socket.open()
  await socket.options.auth.keys.set({ session: { test: Buffer.from([1, 2, 3]) } })
  const destroy = Promise.withResolvers()
  socket.destroy = () => destroy.promise
  const makeSocket = wa.makeSocket
  wa.makeSocket = options => {
    wa.makeSocket = makeSocket
    throw new Error('Falha simulada ao criar socket')
  }
  const reconnect = assert.rejects(wa.reconnect(), /Falha simulada ao criar socket/)
  const logout = wa.logout()
  destroy.resolve()
  await reconnect
  assert.deepEqual(await logout, { remoteLogoutRequested: false })
  assert.equal(sockets.at(-1).user, undefined)
  assert.deepEqual(await sockets.at(-1).options.auth.keys.get('session', ['test']), {})
  assert.equal(wa.getStatus().sessionId, null)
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

test('contactos • recupera uma lista apagada com versão antiga e mantém as sincronizações incrementais seguintes', async t => {
  const { socket, sockets, wa, get } = await setup(t)
  const collection = 'critical_unblock_low'
  const version = 'app-state-sync-version'
  socket.options.auth.creds.myAppStateKeyId = 'example'
  socket.resyncAppState = async () => {}
  socket.open()
  const sessionId = wa.account().sessionId
  await socket.options.auth.keys.set({
    [version]: { [collection]: { version: 42 }, regular: { version: 7 } },
    'app-state-sync-key': { example: { keyData: Buffer.from('fixture') } }
  })
  // Uma limpeza antiga deixou a agenda vazia, mas a versão continuou no estado do Baileys.
  const reconnect = async () => {
    await wa.reconnect()
    const active = sockets.at(-1)
    const keys = active.options.auth.keys
    const synced = Promise.withResolvers()
    active.resyncAppState = async names => {
      const current = await keys.get(version, names)
      if (!current[collection]) {
        await keys.set({ [version]: { [collection]: { version: 43 } } })
        active.ev.emit('contacts.upsert', [{ id: phone + '@s.whatsapp.net', name: 'Ana' }])
      }
      synced.resolve(current[collection]?.version)
    }
    active.update({ connection: 'open' })
    assert.equal(wa.account().sessionId, sessionId)
    assert.equal((await keys.get(version, ['regular'])).regular.version, 7)
    assert.ok((await keys.get('app-state-sync-key', ['example'])).example)
    return synced.promise
  }
  assert.equal(await reconnect(), undefined)
  assert.deepEqual((await get('/api/contacts')).json(), [{ name: 'Ana', phone }])
  assert.equal(await reconnect(), 43)
  assert.deepEqual((await get('/api/contacts')).json(), [{ name: 'Ana', phone }])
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
  assert.equal((await call(app, 'PUT', id, { name: 'Novo', recipients: channel.recipients })).json().total, 3)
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
  const restored = await buildApp(wa, token, path, { ...testSettings() })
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
  const restored = await buildApp(wa, token, path, testSettings())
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
  const restored = await buildApp(wa, token, path, testSettings())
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
    await assert.rejects(buildApp(wa, token, path, testSettings()), { code: 'ERR_SQLITE_ERROR' })
  } finally { db.exec('ROLLBACK'); db.close() }
  sockets[1].open()
  assert.notEqual(wa.getStatus().sessionId, original)
  const restarted = await buildApp(wa, token, path, testSettings())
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

test('canal • novos membros entram nos agendamentos futuros, incluindo pausas e seleções sem duplicar', async t => {
  const { app, socket, get, sent, path } = await setup(t)
  socket.open()
  const { post } = blockRequests(app)
  const create = async (name, to) => (await post('channels', { name, recipients: [to] })).json().id
  const id = await create('Equipa', phone)
  const other = await create('Outro', groupId)
  const scheduledAt = new Date(Date.now() + 3600000).toISOString()
  const data = { message: 'Olá {nome}', resolvePlaceholders: true, scheduledAt }
  const schedule = async channelId => (await post('channels/' + channelId + '/send', data)).json().sendId
  const first = await schedule(id)
  const paused = await schedule(id)
  const unrelated = await schedule(other)
  await putControl(app, 'history/' + paused + '/control', { action: 'pause' })
  const selection = { recipients: [], channelIds: [id, other] }
  const { version } = (await post('messages/batch/preview', selection)).json()
  const batch = (await post('messages/batch', { ...selection, version, ...data })).json().sendId
  const draft = async sendId => (await get('/api/history/' + sendId + '/schedule')).json()
  const before = await draft(first)
  const extra = '351900000000'
  const save = recipients => call(app, 'PUT', '/' + id, { name: 'Equipa', recipients })
  assert.equal((await save([phone, groupId, extra])).statusCode, 200)
  assert.equal((await save([extra, phone, groupId])).statusCode, 200)
  for (const sendId of [first, paused, batch]) {
    const current = await draft(sendId)
    assert.deepEqual(current.recipients, [phone, groupId, extra])
    assert.equal(current.message, data.message)
    assert.equal(current.scheduledAt, scheduledAt)
    const item = (await get('/api/history?status=scheduled')).json().items.find(item => item.sendId === sendId)
    assert.equal(item.total, 3)
    assert.equal(item.destinations.length, 3)
    assert.equal(item.paused, sendId === paused)
  }
  assert.deepEqual((await draft(unrelated)).recipients, [groupId])
  assert.equal((await putControl(app, 'history/' + first + '/schedule', { ...data, revision: before.revision })).statusCode, 409)
  const db = new DatabaseSync(path, { readOnly: true })
  t.after(() => db.close())
  assert.equal(db.prepare('SELECT count(*) AS n FROM tasks WHERE id=? AND paused_at IS NOT NULL').get(paused).n, 3)
  const origins = db.prepare('SELECT origins FROM tasks WHERE id=? AND recipient=?')
  assert.deepEqual(JSON.parse(origins.get(batch, groupId).origins).sort(), [id, other].sort())
  assert.deepEqual(JSON.parse(origins.get(batch, extra).origins), [id])
  assert.deepEqual(sent, [])
})

test('canal • remover um membro retira-o de imediato dos envios ainda por recolher', async t => {
  const { app, socket, get, sent } = await setup(t)
  socket.open()
  const { post } = blockRequests(app)
  const { id } = (await post('channels', { name: 'Equipa', recipients: [phone, groupId, '351900000000'] })).json()
  const scheduledAt = new Date(Date.now() + 3600000).toISOString()
  const { sendId } = (await post('channels/' + id + '/send', { message, scheduledAt })).json()
  const draft = async () => (await get('/api/history/' + sendId + '/schedule')).json()
  assert.deepEqual((await draft()).recipients, [phone, groupId, '351900000000'])
  assert.equal((await call(app, 'PUT', '/' + id, { name: 'Equipa', recipients: [groupId, '351900000000'] })).statusCode, 200)
  assert.deepEqual((await draft()).recipients, [groupId, '351900000000'])
  const item = (await get('/api/history?status=scheduled')).json().items.find(item => item.sendId === sendId)
  assert.equal(item.total, 2)
  assert.equal(item.destinations.length, 2)
  assert.equal((await get('/api/queue')).json().scheduled, 2)
  assert.deepEqual(sent, [])
})

for (const selectedDirect of [false, true]) test(`canal • retira a origem durante a verificação de um destino ${selectedDirect ? 'também escolhido individualmente' : 'escolhido só pelo canal'}`, async t => {
  const { app, socket, get, sent } = await setup(t)
  socket.open()
  const started = Promise.withResolvers()
  const release = Promise.withResolvers()
  t.after(() => release.resolve())
  socket.onWhatsApp = async to => {
    started.resolve()
    await release.promise
    return [{ exists: true, jid: to + '@s.whatsapp.net' }]
  }
  const put = (path, payload) => app.inject({ method: 'PUT', url: path, headers, payload })
  const { post } = blockRequests(app)
  const { id } = (await post('channels', { name: 'Equipa', recipients: [phone, groupId] })).json()
  const selection = { recipients: selectedDirect ? [phone] : [], channelIds: [id] }
  const { version } = (await post('messages/batch/preview', selection)).json()
  const accepted = await post('messages/batch', { ...selection, version, message })
  assert.equal(accepted.statusCode, 202, accepted.body)
  const { sendId } = accepted.json()
  await started.promise
  const neverToday = { enabled: true, days: [1], allDay: false, start: '00:00', end: '00:01', timeZone: 'UTC' }
  const now = new Date('2026-12-29T12:00:00Z')
  t.mock.timers.enable({ apis: ['Date'], now: now.getTime() })
  const updated = await put('/api/channels/' + id, { name: 'Equipa', recipients: [groupId],
    ...(selectedDirect && { sendWindow: neverToday }) })
  assert.equal(updated.statusCode, 200, updated.body)
  release.resolve()
  const expected = selectedDirect ? [phone + '@s.whatsapp.net'] : [groupId]
  for (let attempt = 0; attempt < 50 && sent.length < expected.length; attempt++) await setImmediate()
  assert.deepEqual(sent.map(row => row.jid), expected)
  const report = await get('/api/messages/batch/' + sendId)
  assert.equal(report.statusCode, 200, report.body)
  assert.deepEqual(report.json().results.map(result => [result.recipient, result.status]).sort(),
    (selectedDirect ? [[phone, 'sent'], [groupId, 'pending']] : [[groupId, 'sent']]).sort())
})

test('canal • remover um membro de uma seleção múltipla conserva as outras origens', async t => {
  const { app, socket, get, sent } = await setup(t)
  socket.open()
  const { post } = blockRequests(app)
  const create = async (name, to) => (await post('channels', { name, recipients: to })).json().id
  const id = await create('Equipa', [phone, groupId])
  const other = await create('Outro', [phone, groupId])
  const scheduledAt = new Date(Date.now() + 3600000).toISOString()
  const selection = { recipients: [], channelIds: [id, other] }
  const { version } = (await post('messages/batch/preview', selection)).json()
  const batch = (await post('messages/batch', { ...selection, version, message, scheduledAt })).json().sendId
  const draft = async () => (await get('/api/history/' + batch + '/schedule')).json()
  assert.deepEqual([...(await draft()).recipients].sort(), [phone, groupId].sort())
  // Remover de um canal mantém o destino pela outra origem.
  assert.equal((await call(app, 'PUT', '/' + id, { name: 'Equipa', recipients: [groupId] })).statusCode, 200)
  assert.deepEqual([...(await draft()).recipients].sort(), [phone, groupId].sort())
  // Remover da última origem retira o destino da seleção.
  assert.equal((await call(app, 'PUT', '/' + other, { name: 'Outro', recipients: [groupId] })).statusCode, 200)
  assert.deepEqual((await draft()).recipients, [groupId])
  assert.deepEqual(sent, [])
})

test('REST • aceita 1000 identificadores de grupo completos em canais e lotes', async t => {
  const { app, socket, sent } = await setup(t, { capacity: 2000 })
  socket.open()
  const { post } = blockRequests(app)
  const recipients = Array.from({ length: 1000 }, (_, index) =>
    '12036300000000000' + String(index).padStart(3, '0') + '-123456789012345@g.us')
  const body = { name: 'Canal de teste', recipients }
  assert.ok(JSON.stringify(body).length > 32 * 1024)
  const created = await post('channels', body)
  assert.equal(created.statusCode, 201, created.body)
  const { id } = created.json()
  const updated = await call(app, 'PUT', '/' + id, { ...body, recipients: [...recipients].reverse() })
  assert.equal(updated.statusCode, 200, updated.body)
  assert.equal(updated.json().total, 1000)
  const selection = { recipients, channelIds: [] }
  const preview = await post('messages/batch/preview', selection)
  assert.equal(preview.statusCode, 200, preview.body)
  assert.deepEqual(preview.json().recipients, recipients)
  assert.equal((await post('messages/preview', { message, recipients })).statusCode, 200)
  assert.equal((await post('queues/estimate', selection)).statusCode, 200)
  const scheduledAt = new Date(Date.now() + 3600000).toISOString()
  const batch = await post('messages/batch', { ...selection, version: preview.json().version, message, scheduledAt })
  assert.equal(batch.statusCode, 202, batch.body)
  assert.equal(batch.json().total, 1000)
  const channel = await post('channels/' + id + '/send', { expectedRecipients: [...recipients].reverse(), message, scheduledAt })
  assert.equal(channel.statusCode, 202, channel.body)
  assert.equal(channel.json().total, 1000)
  const tooMany = await post('messages/batch/preview', { ...selection, recipients: [...recipients, groupId] })
  assert.equal(tooMany.statusCode, 400, tooMany.body)
  assert.deepEqual(sent, [])
})

test('REST • aplica a quota de 1 MiB à alteração em lote de bloqueios', async t => {
  const { app, socket, get } = await setup(t)
  socket.open()
  const recipients = Array.from({ length: 1000 }, (_, index) =>
    ({ type: 'group', id: '12036300000000000' + String(index).padStart(3, '0') + '@g.us' }))
  const payload = { recipients, blocked: true }
  assert.ok(JSON.stringify(payload).length > 32 * 1024)
  const block = data => app.inject({ method: 'PUT', url: '/api/blocks/batch', headers, payload: data })
  const result = await block(payload)
  assert.equal(result.statusCode, 200, result.body)
  assert.equal(result.json().total, 1000)
  assert.equal((await get('/api/blocks')).json().length, 1000)
  const overLimit = await block({ ...payload, extra: 'x'.repeat(1024 * 1024) })
  assert.equal(overLimit.statusCode, 413, overLimit.body)
})

test('canal • uma seleção individual mantém-se após reiniciar e retirar a origem do canal', async t => {
  const { app, wa, path, socket, sent } = await setup(t)
  const now = Date.now()
  t.mock.timers.enable({ apis: ['Date'], now })
  socket.open()
  const { post } = blockRequests(app)
  const { id } = (await post('channels', { name: 'Equipa', recipients: [phone, groupId] })).json()
  const due = now + 3600000
  const scheduledAt = new Date(due).toISOString()
  const selection = { recipients: [phone], channelIds: [id] }
  const { version } = (await post('messages/batch/preview', selection)).json()
  const receipt = await post('messages/batch', { ...selection, version, message, scheduledAt })
  assert.equal(receipt.statusCode, 202, receipt.body)
  const { sendId } = receipt.json()
  const control = '/api/history/' + sendId + '/control'
  assert.equal((await app.inject({ method: 'PUT', url: control, headers, payload: { action: 'pause' } })).statusCode, 200)

  await app.close()
  const restarted = await buildApp(wa, token, path, { ...testSettings(), duplicateWindow: 0, interval: 0 })
  try {
    const updated = await call(restarted, 'PUT', '/' + id, { name: 'Equipa', recipients: [groupId] })
    assert.equal(updated.statusCode, 200, updated.body)
    const draft = await restarted.inject({ url: '/api/history/' + sendId + '/schedule', headers })
    assert.equal(draft.statusCode, 200, draft.body)
    assert.deepEqual(draft.json().recipients, [phone, groupId])
    assert.equal(draft.json().scheduledAt, scheduledAt)

    t.mock.timers.setTime(due)
    assert.equal((await restarted.inject({ method: 'PUT', url: control, headers, payload: { action: 'resume' } })).statusCode, 200)
    for (let i = 0; i < 80 && sent.length < 2; i++) await new Promise(resolve => setTimeout(resolve, 20))
    assert.deepEqual(sent.map(row => row.jid), [phone + '@s.whatsapp.net', groupId])
  } finally { await restarted.close() }
})

test('canal • a migração conserva um destino agendado que já estava selecionado individualmente', async t => {
  const { app, wa, path, socket } = await setup(t)
  socket.open()
  const { post } = blockRequests(app)
  const { id } = (await post('channels', { name: 'Equipa', recipients: [groupId] })).json()
  const selection = { recipients: [phone], channelIds: [id] }
  const { version } = (await post('messages/batch/preview', selection)).json()
  const scheduledAt = new Date(Date.now() + 3600000).toISOString()
  const receipt = await post('messages/batch', { ...selection, version, message, scheduledAt })
  assert.equal(receipt.statusCode, 202, receipt.body)
  const { sendId } = receipt.json()
  await app.close()
  const legacy = new DatabaseSync(path)
  try {
    legacy.exec('ALTER TABLE tasks DROP COLUMN selected_direct')
  } finally { legacy.close() }

  const restarted = await buildApp(wa, token, path, { ...testSettings(), duplicateWindow: 0, interval: 0 })
  try {
    const save = recipients => call(restarted, 'PUT', '/' + id, { name: 'Equipa', recipients })
    assert.equal((await save([groupId, phone])).statusCode, 200)
    assert.equal((await save([groupId])).statusCode, 200)
    const draft = await restarted.inject({ url: '/api/history/' + sendId + '/schedule', headers })
    assert.equal(draft.statusCode, 200, draft.body)
    assert.deepEqual(draft.json().recipients, [phone, groupId])
  } finally { await restarted.close() }
})

test('canal • o novo contacto recebe uma vez na hora agendada e o histórico concluído mantém-se', async t => {
  const { app, socket, get, sent } = await setup(t)
  socket.open()
  const { post } = blockRequests(app)
  const { id } = (await post('channels', { name: 'Equipa', recipients: [groupId] })).json()
  const due = Date.now() + 500
  const { sendId } = (await post('channels/' + id + '/send', {
    scheduledAt: new Date(due).toISOString(), message
  })).json()
  const save = recipients => call(app, 'PUT', '/' + id, { name: 'Equipa', recipients })
  assert.equal((await save([groupId, phone])).statusCode, 200)
  assert.deepEqual(sent, [])
  for (let i = 0; i < 100 && sent.length < 2; i++) await new Promise(resolve => setTimeout(resolve, 20))
  assert.ok(Date.now() >= due)
  assert.deepEqual(sent.map(row => row.jid), [groupId, phone + '@s.whatsapp.net'])
  assert.equal((await save([groupId, phone, '351900000000'])).statusCode, 200)
  const report = (await get('/api/channels/' + id + '/sends/' + sendId)).json()
  assert.equal(report.total, 2)
  assert.deepEqual(report.results.map(result => result.status), ['sent', 'sent'])
})

test('canal • edição e agendamentos são atómicos se um novo grupo for incompatível com o texto', async t => {
  const { app, socket, get } = await setup(t)
  socket.open()
  const { post } = blockRequests(app)
  const { id } = (await post('channels', { name: 'Equipa', recipients: [phone] })).json()
  const scheduledAt = new Date(Date.now() + 3600000).toISOString()
  for (const text of ['Olá', '{numero}']) {
    await post('channels/' + id + '/send', { scheduledAt, message: text, resolvePlaceholders: true })
  }
  const result = await call(app, 'PUT', '/' + id, { name: 'Alterado', recipients: [phone, groupId] })
  assert.equal(result.statusCode, 400)
  const current = (await get('/api/channels/' + id)).json()
  assert.equal(current.name, 'Equipa')
  assert.deepEqual(current.recipients, [phone])
  assert.deepEqual((await get('/api/history?status=scheduled')).json().items.map(item => item.total), [1, 1])
  assert.equal((await get('/api/queue')).json().scheduled, 2)
})

test('editar agendamento • mantém o ID, protege a revisão e só envia o texto atualizado', async t => {
  const { app, socket, get, sent } = await setup(t, { duplicateWindow: 60000 })
  socket.open()
  await enableDuplicateAlert(app)
  const scheduledAt = new Date(Date.now() + 3600000).toISOString()
  const original = await app.inject({ method: 'POST', url: '/api/messages/async', headers, payload: { to: phone, message, scheduledAt } })
  const { sendId } = original.json()
  const url = '/api/history/' + sendId + '/schedule'
  const edit = payload => app.inject({ method: 'PUT', url, headers, payload })
  const { revision, recipients } = (await get(url)).json()
  assert.deepEqual(recipients, [phone])
  assert.equal((await edit({ revision, message })).statusCode, 400)
  assert.equal((await edit({ revision, message, scheduledAt })).statusCode, 200)
  const begin = Promise.withResolvers()
  const release = Promise.withResolvers()
  socket.onWhatsApp = async () => {
    begin.resolve()
    await release.promise
    return [{ exists: true, jid: phone + '@s.whatsapp.net' }]
  }
  const changed = await edit({ revision, message: 'Atualizado', scheduledAt: new Date(Date.now() + 600).toISOString() })
  assert.equal(changed.statusCode, 200, changed.body)
  assert.equal(changed.json().sendId, sendId)
  assert.equal((await edit({ revision, message, scheduledAt })).statusCode, 409)
  const draft = (await get(url)).json()
  assert.equal(draft.message, 'Atualizado')
  assert.equal((await get('/api/history')).json().items.length, 1)
  await Promise.race([begin.promise, new Promise(resolve => setTimeout(resolve, 3000))])
  try {
    assert.equal((await get(url)).statusCode, 409)
    assert.equal((await edit({ revision: draft.revision, message, scheduledAt })).statusCode, 409)
  } finally { release.resolve() }
  for (let i = 0; i < 100 && !sent.length; i++) await new Promise(resolve => setTimeout(resolve, 10))
  assert.deepEqual(sent.map(entry => entry.content.text), ['Atualizado'])
  assert.equal((await edit({ revision: draft.revision, message, scheduledAt })).statusCode, 409)
})

test('editar agendamento • conserva os destinos do canal e substitui ou remove anexos', async t => {
  const { app, socket, get } = await setup(t)
  socket.open()
  const id = (await call(app, 'POST', '', channel)).json().id
  const scheduledAt = new Date(Date.now() + 3600000).toISOString()
  const image = 'data:image/png;base64,' + (await sharp({ create: { width: 2, height: 2, channels: 3, background: 'red' } }).png().toBuffer()).toString('base64')
  const { sendId } = (await call(app, 'POST', '/' + id + '/send', { message, scheduledAt, image })).json()
  const url = '/api/history/' + sendId + '/schedule'
  const first = (await get(url)).json()
  assert.deepEqual(first.images, [image])
  const edit = payload => app.inject({ method: 'PUT', url, headers, payload: { scheduledAt, ...payload } })
  assert.equal((await edit({ revision: first.revision, images: [image, image] })).statusCode, 200)
  const second = (await get(url)).json()
  assert.deepEqual(second.images, [image, image])
  assert.deepEqual(second.recipients, channel.recipients)
  assert.equal((await edit({ revision: second.revision, message: 'Sem imagem' })).statusCode, 200)
  const item = (await get('/api/history')).json().items[0]
  assert.equal(item.message, 'Sem imagem')
  assert.equal(item.imageCount, 0)
  assert.deepEqual(item.cachedImages, [])
})

test('editar agendamento • recupera ao guardar uma falha de bloqueio anterior à data do canal', async t => {
  const { app, socket, path, get, sent } = await setup(t)
  socket.open()
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-26T22:00:00Z') })
  const { block, post } = blockRequests(app)
  const { id } = (await post('channels', { name: 'Equipa', recipients: [phone, groupId] })).json()
  const scheduledAt = '2027-01-02T22:08:00.000Z'
  const { sendId } = (await post('channels/' + id + '/send', { message, scheduledAt })).json()
  const url = '/api/history/' + sendId + '/schedule'
  const db = new DatabaseSync(path)
  t.after(() => db.close())
  // Reproduzir o registo deixado pela versão que falhava o destinatário ao bloquear.
  db.prepare('DELETE FROM tasks WHERE id=? AND recipient=?').run(sendId, phone)
  db.prepare(`UPDATE channel_send_results SET status='failed',finished_at=?,error=?
    WHERE send_id=? AND recipient=?`).run(new Date().toISOString(), 'O destinatário +' + phone + ' foi bloqueado.', sendId, phone)
  const readTasks = () => db.prepare('SELECT * FROM tasks WHERE id=?').all(sendId)
  const response = await get(url)
  assert.equal(response.statusCode, 200, response.body)
  const draft = response.json()
  assert.equal(draft.scheduledAt, scheduledAt)
  assert.deepEqual(draft.recipients, [phone, groupId])
  assert.equal(readTasks().length, 1)
  const edit = () => app.inject({ method: 'PUT', url, headers, payload: {
    scheduledAt, message: 'Atualizada', revision: draft.revision
  } })
  await block('person', phone)
  assertBlocked(await edit(), phone)
  assert.equal(readTasks().length, 1)
  await block('person', phone, false)
  const saved = await edit()
  assert.equal(saved.statusCode, 200, saved.body)
  assert.equal(saved.json().total, 2)
  assert.equal((await edit()).statusCode, 409)
  const tasks = readTasks()
  assert.equal(tasks.length, 2)
  assert.ok(tasks.every(task => task.scheduled === Date.parse(scheduledAt) && task.origins === JSON.stringify([id])))
  const report = (await get('/api/channels/' + id + '/sends/' + sendId)).json()
  assert.ok(report.results.every(result => result.status === 'pending' && !result.error))
  assert.deepEqual(sent, [])
  db.prepare('DELETE FROM tasks WHERE id=? AND recipient=?').run(sendId, phone)
  db.prepare("UPDATE channel_send_results SET status='sent',message_id='sent' WHERE send_id=? AND recipient=?").run(sendId, phone)
  assert.equal((await get(url)).statusCode, 409)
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
  await app.ready()
  let submittedAt
  const send = socket.sendMessage
  socket.sendMessage = (...args) => {
    submittedAt = Date.now()
    return send.apply(socket, args)
  }
  const when = new Date(Date.now() + 300).toISOString()
  const response = await app.inject({ method: 'POST', url: '/api/messages/async', headers, payload: { to: phone, message, scheduledAt: when } })
  assert.equal(response.statusCode, 202)
  assert.deepEqual(sent, [])
  for (let i = 0; i < 60 && !sent.length; i++) await new Promise(resolve => setTimeout(resolve, 20))
  assert.equal(sent.length, 1)
  assert.ok(submittedAt >= Date.parse(when))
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
  const restored = await buildApp(wa, token, path, testSettings())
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
  const changed = await post('/api/messages/send', reviewed, 'new-key')
  assert.equal(changed.statusCode, 409)
  assert.equal(changed.json().errorKey, 'customPlaceholderValuesChanged')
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
  const restored = await buildApp(wa, token, path, testSettings())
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
    for (const scheduledAt of ['', ' ', '2099', '2099-12-25', '2099-02-29T08:30:00Z', '2099-04-31T23:59+01:00',
      '2099-12-25T24:00:00Z', '2099-12-25T23:60:00Z', '2099-12-25T24:00+00:00']) {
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

async function sampleImage(format, width = 8, height = 5) {
  const data = await sharp({ create: { width, height, channels: 3, background: '#009966' } }).toFormat(format).toBuffer()
  return { data, url: 'data:image/' + format + ';base64,' + data.toString('base64') }
}

test('imagens • envio único, legenda, idempotência e histórico sem os bytes', async t => {
  const { app, socket, sent, get, path, send } = await setup(t)
  socket.open()
  const png = await sampleImage('png')
  const jpeg = await sampleImage('jpeg')
  const post = payload => app.inject({ method: 'POST', url: '/api/messages/send', payload,
    headers: { ...headers, 'idempotency-key': 'foto' } })
  const body = { to: groupId, image: png.url, message: '*Olá*, {nome}! 👋', resolvePlaceholders: true }
  assert.equal((await post(body)).statusCode, 202)
  assert.deepEqual((await post(body)).json(), { id: 'msg-1' })
  assert.equal((await post({ ...body, image: jpeg.url })).statusCode, 409)
  assert.equal((await post({ ...body, image: undefined })).statusCode, 409)
  assert.equal((await post({ ...body, message })).statusCode, 409)
  assert.equal((await send({ to: phone, image: jpeg.url, resolvePlaceholders: true })).statusCode, 202)
  assert.equal(sent.length, 2)
  assert.deepEqual(sent[0], { jid: groupId, content: { image: png.data, mimetype: 'image/png', caption: '*Olá*, Projeto! 👋' } })
  assert.deepEqual(sent[1].content.image, jpeg.data)
  assert.equal(sent[1].content.mimetype, 'image/jpeg')
  assert.equal(sent[1].content.caption, undefined)
  const history = await get('/api/history')
  assert.ok(!history.body.includes('base64'))
  const { items } = history.json()
  assert.ok(items.every(item => item.hasImage === true))
  const item = items.find(row => row.mode === 'group')
  assert.equal(item.message, body.message)
  assert.equal(item.submittedMessage, sent[0].content.caption)
  assert.equal(items.find(row => row.mode === 'person').message, '')
  assert.equal((await send({ to: '351900000000', image: png.url })).statusCode, 404)
  const db = new DatabaseSync(path)
  assert.equal(db.prepare('SELECT count(*) AS n FROM send_images').get().n, 0)
  db.close()
})

test('reenvio • cache guarda imagens, limita as mais antigas e remove com o histórico', async t => {
  const { app, socket, get, send, path } = await setup(t, { imageCacheLimit: 2 })
  socket.open()
  const png = await sampleImage('png')
  const jpeg = await sampleImage('jpeg')
  const cacheDir = join(dirname(path), 'image-cache')
  const files = () => readdirSync(cacheDir).sort()
  assert.deepEqual(files(), [])
  assert.equal((await send({ to: phone, message: 'primeira', image: png.url })).statusCode, 202)
  assert.equal((await send({ to: phone, message: 'segunda', image: jpeg.url })).statusCode, 202)
  assert.equal((await send({ to: phone, message: 'terceira', image: png.url })).statusCode, 202)
  const { items } = (await get('/api/history')).json()
  const byMessage = new Map(items.map(item => [item.message, item]))
  assert.deepEqual(byMessage.get('primeira').cachedImages, [])
  assert.deepEqual(byMessage.get('segunda').cachedImages, [{ position: 0, mimetype: 'image/jpeg' }])
  assert.deepEqual(byMessage.get('terceira').cachedImages, [{ position: 0, mimetype: 'image/png' }])
  assert.equal(files().length, 2)
  const read = (message, position = 0) => app.inject({ url: '/api/history/' + byMessage.get(message).sendId + '/images/' + position, headers })
  assert.equal((await read('primeira')).statusCode, 404)
  assert.deepEqual((await read('segunda')).json(), { image: jpeg.url })
  assert.equal((await read('terceira')).statusCode, 200)
  assert.equal((await read('segunda', 1)).statusCode, 404)
  assert.equal((await app.inject({ method: 'DELETE', url: '/api/history/' + byMessage.get('segunda').sendId, headers })).statusCode, 200)
  assert.equal(files().length, 1)
  assert.equal((await read('segunda')).statusCode, 404)
  assert.equal((await app.inject({ method: 'DELETE', url: '/api/history', headers })).statusCode, 200)
  assert.equal(files().length, 0)
  assert.equal((await read('terceira')).statusCode, 404)
})

test('imagens • agendamento, cancelamento e recuperação de um canal e uma seleção com uma cópia por envio', async t => {
  const { app, socket, path, sent, wa, get } = await setup(t)
  socket.open()
  const db = new DatabaseSync(path)
  t.after(() => db.close())
  const image = await sampleImage('webp')
  const post = (url, payload) => app.inject({ method: 'POST', url: '/api/' + url, headers, payload })
  const { id } = (await post('channels', { name: 'Equipa', recipients: [phone, groupId] })).json()
  const template = (await post('templates', { name: 'Foto', message: '_{nome}_ 📷' })).json()
  const schedule = { scheduledAt: new Date(Date.now() + 60000).toISOString(), image: image.url }
  const direct = (await post('messages/async', { ...schedule, to: phone })).json()
  assert.equal((await get('/api/messages/async/' + direct.sendId)).json().hasImage, true)
  const channelSend = (await post('channels/' + id + '/send', { ...schedule, templateId: template.id })).json()
  const selection = { recipients: [phone], channelIds: [id] }
  const { version } = (await post('messages/batch/preview', selection)).json()
  const batch = (await post('messages/batch', { ...selection, version, ...schedule, message: '' })).json()
  assert.equal(db.prepare('SELECT count(*) AS n FROM tasks').get().n, 5)
  const copies = () => db.prepare('SELECT count(*) AS n FROM send_images').get().n
  assert.equal(copies(), 3)
  assert.equal((await app.inject({ method: 'DELETE', url: '/api/history/' + direct.sendId + '?cancel=1', headers })).statusCode, 200)
  assert.equal(copies(), 2)
  await app.close()
  assert.equal(sent.length, 0)
  // Reproduzir a estrutura anterior à introdução de álbuns.
  db.exec(`DROP TRIGGER release_image;
    ALTER TABLE send_images RENAME TO temp_images;
    CREATE TABLE send_images (id TEXT PRIMARY KEY, data BLOB NOT NULL);
    INSERT INTO send_images SELECT id,data FROM temp_images;
    DROP TABLE temp_images;
    CREATE TRIGGER release_image AFTER DELETE ON tasks WHEN NOT EXISTS (SELECT 1 FROM tasks WHERE id=OLD.id)
      BEGIN DELETE FROM send_images WHERE id=OLD.id; END;`)
  for (const table of ['direct_sends', 'channel_sends']) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN image_type TEXT;
      UPDATE ${table} SET image_type='image/webp' WHERE image_count=1;
      ALTER TABLE ${table} DROP COLUMN image_count`)
  }
  db.prepare('UPDATE tasks SET scheduled=?').run(Date.now() - 1)
  const restored = await buildApp(wa, token, path, { ...testSettings(), duplicateWindow: 0, interval: 0 })
  try {
    await restored.ready()
    for (let i = 0; i < 50 && copies(); i++) await new Promise(resolve => setTimeout(resolve, 10))
    assert.equal(copies(), 0)
    assert.equal(sent.length, 4)
    for (const { content } of sent) {
      assert.deepEqual(content.image, image.data)
      assert.equal(content.mimetype, 'image/webp')
    }
    assert.deepEqual(sent.map(row => row.content.caption).sort(), ['_' + phone + '_ 📷', '_Projeto_ 📷', undefined, undefined])
    const report = (await call(restored, 'GET', '/' + id + '/sends/' + channelSend.sendId)).json()
    assert.equal(report.hasImage, true)
    assert.equal(report.imageCount, 1)
    assert.equal(report.results[1].submittedMessage, '_Projeto_ 📷')
    assert.equal((await restored.inject({ url: '/api/messages/batch/' + batch.sendId, headers })).json().hasImage, true)
  } finally {
    await restored.close()
  }
})

test('imagens • valida formato, base64, descodificação, dimensões, tamanho e limites do texto', async t => {
  const { app, socket, sent, send } = await setup(t, { ipSends: 30 })
  socket.open()
  const { url } = await sampleImage('png')
  const large = await sampleImage('png', 5001, 5000)
  for (const image of [null, [], '', 'https://example.org/a.png', 'data:image/gif;base64,R0lG',
    url.replace('png', 'jpeg'), url.slice(0, -48), url + '!', large.url, 'data:image/png;base64,ZmFrZQ==']) {
    assert.equal((await send({ to: phone, image, message })).statusCode, 400)
  }
  const over = 'data:image/png;base64,' + Buffer.alloc(5 * 1024 * 1024 + 1).toString('base64')
  assert.equal((await send({ to: phone, image: over })).statusCode, 413)
  assert.equal((await send({ to: phone, message: 'x'.repeat(33000) })).statusCode, 413)
  assert.equal((await send({ to: phone, image: url, message: 'x'.repeat(4097) })).statusCode, 400)
  assert.equal((await send({ to: phone, image: url, message: '{desconhecido}', resolvePlaceholders: true })).statusCode, 400)
  for (const [urlPath, payload] of [['messages/preview', { message }], ['templates', { name: 'Teste', message }]]) {
    assert.equal((await app.inject({ method: 'POST', url: '/api/' + urlPath, payload: { ...payload, image: url }, headers })).statusCode, 400)
  }
  assert.equal(sent.length, 0)
  const data = await sharp(randomBytes(256 * 256 * 3), { raw: { width: 256, height: 256, channels: 3 } }).png().toBuffer()
  assert.ok(data.length > 32768)
  assert.equal((await send({ to: phone, image: 'data:image/png;base64,' + data.toString('base64') })).statusCode, 202)
})

test('álbum • ordem, personalização, recibo do álbum e quota por destino', async t => {
  const { app, socket, sent, get, send } = await setup(t, { duplicateWindow: 600000 })
  socket.open()
  await enableDuplicateAlert(app)
  const png = await sampleImage('png')
  const jpeg = await sampleImage('jpeg')
  const body = { to: groupId, images: [png.url, jpeg.url], message: 'Olá *{nome}* 👋', resolvePlaceholders: true }
  const post = payload => app.inject({ method: 'POST', url: '/api/messages/send', payload,
    headers: { ...headers, 'idempotency-key': 'album' } })
  assert.deepEqual((await post(body)).json(), { id: 'msg-1' })
  assert.deepEqual((await post(body)).json(), { id: 'msg-1' })
  assert.equal((await post({ ...body, images: body.images.toReversed() })).statusCode, 409)
  assert.equal((await send(body)).statusCode, 409)
  assert.equal((await get('/api/send-controls')).json().hourlyUsed, 1)
  const association = { type: 'MEDIA_ALBUM', parent: { id: 'msg-1' } }
  assert.deepEqual(sent, [
    { jid: groupId, content: { album: { expectedImageCount: 2, expectedVideoCount: 0 } } },
    { jid: groupId, content: { image: png.data, mimetype: 'image/png', caption: 'Olá *Projeto* 👋', association } },
    { jid: groupId, content: { image: jpeg.data, mimetype: 'image/jpeg', caption: undefined, association } }
  ])
  const history = await get('/api/history')
  assert.ok(!history.body.includes('base64'))
  const [item] = history.json().items
  assert.equal(item.imageCount, 2)
  assert.equal(item.hasImage, true)
  assert.equal(item.messageId, 'msg-1')
  assert.equal(item.submittedMessage, 'Olá *Projeto* 👋')
  assert.equal((await send({ ...body, images: body.images.toReversed() })).statusCode, 202)
  assert.equal((await send({ to: phone, images: [png.url] })).statusCode, 202)
  assert.deepEqual(sent.at(-1).content, { image: png.data, mimetype: 'image/png', caption: undefined })
  assert.equal((await send({ to: phone, image: png.url })).statusCode, 409)
})

test('álbum • rejeita a seleção inteira e mantém o limite de JSON fora dos anexos', async t => {
  const { socket, sent, send, get } = await setup(t, { ipSends: 30 })
  socket.open()
  const { url } = await sampleImage('png')
  const large = await sampleImage('png', 5001, 5000)
  for (const images of [[], null, url, [null], [url, ''], [url, url.slice(0, -48)], [url, large.url], Array(11).fill(url)]) {
    assert.equal((await send({ to: phone, images, message })).statusCode, 400)
  }
  for (const text of [undefined, message]) {
    assert.equal((await send({ to: phone, image: url, images: [url], message: text })).statusCode, 400)
  }
  const over = 'data:image/png;base64,' + Buffer.alloc(5242881).toString('base64')
  assert.equal((await send({ to: phone, images: [url, over] })).statusCode, 413)
  assert.equal((await send({ to: phone, images: [url, url], message: 'x'.repeat(33000) })).statusCode, 413)
  assert.equal((await get('/api/history')).json().items.length, 0)
  assert.equal(sent.length, 0)
  const data = await sharp(randomBytes(128 * 128 * 3), { raw: { width: 128, height: 128, channels: 3 } }).png().toBuffer()
  const images = Array(10).fill('data:image/png;base64,' + data.toString('base64'))
  assert.equal((await send({ to: phone, images })).statusCode, 202)
  assert.equal(sent.length, 11)
  assert.equal(sent[0].content.album.expectedImageCount, 10)
  assert.ok(sent.slice(1).every(row => row.content.caption === undefined && row.content.image.equals(data)))
})

test('álbum • falha parcial fica incerta, sem repetir o álbum nem continuar a enviar', async t => {
  const { app, socket, sent, get, path } = await setup(t)
  socket.open()
  const { url } = await sampleImage('webp')
  const original = socket.sendMessage.bind(socket)
  socket.sendMessage = async (...args) => {
    const result = await original(...args)
    if (sent.length === 3) throw new Error('ligação interrompida')
    return result
  }
  const post = () => app.inject({ method: 'POST', url: '/api/messages/send',
    payload: { to: phone, images: [url, url, url] }, headers: { ...headers, 'idempotency-key': 'parcial' } })
  for (let i = 0; i < 2; i++) {
    const response = await post()
    assert.equal(response.statusCode, 502)
    assert.equal(response.json().submission, 'unknown')
  }
  assert.equal(sent.length, 3)
  assert.equal((await get('/api/send-controls')).json().hourlyUsed, 1)
  const [item] = (await get('/api/history')).json().items
  assert.equal(item.status, 'interrupted')
  assert.equal(item.imageCount, 3)
  const db = new DatabaseSync(path)
  t.after(() => db.close())
  assert.equal(db.prepare('SELECT count(*) AS n FROM send_images').get().n, 0)
})

test('álbum • resposta tardia do WhatsApp não inicia a imagem seguinte após timeout', async t => {
  const { socket, send, sent } = await setup(t, { timeout: 100 })
  socket.open()
  const { url } = await sampleImage('png')
  const gate = Promise.withResolvers()
  const original = socket.sendMessage.bind(socket)
  socket.sendMessage = async (...args) => {
    const result = await original(...args)
    if (sent.length === 2) await gate.promise
    return result
  }
  const response = await send({ to: phone, images: [url, url] })
  gate.resolve()
  await setImmediate()
  assert.equal(response.statusCode, 504)
  assert.equal(response.json().submission, 'unknown')
  assert.equal(sent.length, 2)
})

test('álbum • agendamentos partilham imagens entre destinos, recuperam após reinício e limpam ao cancelar', async t => {
  const { app, socket, path, sent, wa, get } = await setup(t)
  socket.open()
  const db = new DatabaseSync(path)
  t.after(() => db.close())
  const png = await sampleImage('png')
  const webp = await sampleImage('webp')
  const post = (url, payload) => app.inject({ method: 'POST', url: '/api/' + url, headers, payload })
  const { id } = (await post('channels', { name: 'Equipa', recipients: [phone, groupId] })).json()
  const template = (await post('templates', { name: 'Fotos', message: '_{nome}_ 📷' })).json()
  const schedule = { scheduledAt: new Date(Date.now() + 60000).toISOString(), images: [png.url, webp.url] }
  const direct = (await post('messages/async', { ...schedule, to: phone })).json()
  assert.equal((await get('/api/messages/async/' + direct.sendId)).json().imageCount, 2)
  const channel = (await post('channels/' + id + '/send', { ...schedule, templateId: template.id })).json()
  const selection = { recipients: [phone], channelIds: [id] }
  const { version } = (await post('messages/batch/preview', selection)).json()
  const batch = (await post('messages/batch', { ...selection, version, ...schedule, message: '' })).json()
  const copies = () => db.prepare('SELECT count(*) AS n FROM send_images').get().n
  assert.equal(copies(), 6)
  assert.equal((await app.inject({ method: 'DELETE', url: '/api/history/' + direct.sendId + '?cancel=1', headers })).statusCode, 200)
  assert.equal(copies(), 4)
  const interrupted = (await post('messages/async', { ...schedule, to: phone })).json()
  await app.close()
  assert.equal(sent.length, 0)
  // Simular um reinício entre a criação do álbum e o envio da última imagem.
  db.prepare("UPDATE tasks SET phase='submitting' WHERE id=?").run(interrupted.sendId)
  db.prepare('UPDATE tasks SET scheduled=?').run(Date.now() - 1)
  const restored = await buildApp(wa, token, path, { ...testSettings(), duplicateWindow: 0, interval: 0 })
  try {
    await restored.ready()
    for (let i = 0; i < 100 && copies(); i++) await new Promise(resolve => setTimeout(resolve, 10))
    assert.equal(copies(), 0)
    const previous = (await restored.inject({ url: '/api/messages/async/' + interrupted.sendId, headers })).json()
    assert.equal(previous.status, 'interrupted')
    assert.equal(previous.imageCount, 2)
    assert.equal(sent.length, 12)
    for (let i = 0; i < sent.length; i += 3) {
      assert.equal(sent[i].content.album.expectedImageCount, 2)
      assert.deepEqual(sent[i + 1].content.image, png.data)
      assert.deepEqual(sent[i + 2].content.image, webp.data)
      assert.equal(sent[i + 2].content.caption, undefined)
      for (const child of sent.slice(i + 1, i + 3)) {
        assert.equal(child.jid, sent[i].jid)
        assert.equal(child.content.association.parent.id, 'msg-' + (i + 1))
      }
    }
    const report = (await call(restored, 'GET', '/' + id + '/sends/' + channel.sendId)).json()
    assert.equal(report.imageCount, 2)
    assert.deepEqual(report.results.map(row => row.submittedMessage), ['_' + phone + '_ 📷', '_Projeto_ 📷'])
    assert.equal((await restored.inject({ url: '/api/messages/batch/' + batch.sendId, headers })).json().imageCount, 2)
    assert.equal((await restored.inject({ url: '/api/send-controls', headers })).json().hourlyUsed, 4)
  } finally {
    await restored.close()
  }
})

const putControl = (app, path, payload) => app.inject({ method: 'PUT', url: '/api/' + path, headers, payload })
const controlsPath = '/api/send-controls'

test('intervalo • acorda a fila, mantém quotas e recupera o valor após reiniciar', async t => {
  const { app, wa, path, socket, send, sent, get } = await setup(t, { interval: 120000 })
  socket.open()
  const toggle = 'send-controls/interval'
  assert.equal((await get(controlsPath)).json().intervalEnabled, true)
  assert.equal((await putControl(app, toggle, {})).statusCode, 400)
  const limits = { intervalMs: 73000, hourly: 2, daily: 3 }
  await putControl(app, 'send-controls', limits)
  assert.equal((await send({ to: phone, message })).statusCode, 202)
  const result = await app.inject({ method: 'POST', url: '/api/messages/async', headers, payload: { to: phone, message } })
  assert.equal(result.statusCode, 202)
  assert.ok((await get(controlsPath)).json().waitMs > 60000)
  const off = (await putControl(app, toggle, { intervalEnabled: false })).json()
  assert.equal(off.intervalEnabled, false)
  assert.equal(off.intervalMs, 73000)
  for (let i = 0; i < 100 && sent.length < 2; i++) await new Promise(resolve => setTimeout(resolve, 10))
  assert.equal(sent.length, 2)
  assert.equal((await get('/api/queues')).json().intervalMs, 0)
  assert.equal((await send({ to: phone, message })).statusCode, 429)
  assert.equal((await putControl(app, 'send-controls', { ...limits, hourly: 4 })).json().intervalEnabled, false)
  assert.equal((await send({ to: phone, message })).statusCode, 202)
  assert.equal((await send({ to: phone, message })).statusCode, 429)
  await app.close()
  const restored = await buildApp(wa, token, path, testSettings())
  try {
    assert.equal((await restored.inject({ url: controlsPath, headers })).json().intervalEnabled, false)
    const on = (await putControl(restored, toggle, { intervalEnabled: true })).json()
    assert.equal(on.intervalEnabled, true)
    assert.equal(on.intervalMs, 73000)
    assert.equal(on.hourly, 4)
  } finally { await restored.close() }
})

test('fila • só prevê um envio que cabe na capacidade configurada', async t => {
  const { app, socket, get } = await setup(t, { capacity: 1 })
  socket.open()
  const estimate = payload => app.inject({ method: 'POST', url: '/api/queues/estimate', headers, payload })
  const selection = { recipients: [phone, groupId], channelIds: [] }
  assert.equal((await get('/api/queues/estimate?total=2')).statusCode, 429)
  assert.equal((await estimate(selection)).statusCode, 429)
  assert.equal((await get('/api/queues/estimate?total=1&direct=true')).statusCode, 200)
  assert.equal((await estimate({ ...selection, recipients: [phone] })).statusCode, 200)
  assert.equal((await get('/api/queue')).json().pending, 0)
})

test('controlos • pode atualizar quotas com um intervalo de arranque de zero', async t => {
  const { app, socket } = await setup(t, { interval: 0, hourly: 20, daily: 50 })
  socket.open()
  const response = await putControl(app, 'send-controls', { hourly: 15 })
  assert.equal(response.statusCode, 200, response.body)
  assert.deepEqual([response.json().intervalMs, response.json().hourly, response.json().daily], [0, 15, 50])
  assert.equal((await putControl(app, 'send-controls', { intervalMs: 0 })).statusCode, 400)
  assert.equal((await putControl(app, 'send-controls', {})).statusCode, 400)
})

test('controlos • espera, intervalos e limites móveis sobrevivem à limpeza do histórico', async t => {
  const { app, socket, send, sent, get, path } = await setup(t)
  socket.open()
  const limits = { intervalMs: 1000, hourly: 1, daily: 2 }
  assert.equal((await putControl(app, 'send-controls', { ...limits, intervalMs: 0 })).statusCode, 400)
  assert.equal((await putControl(app, 'send-controls', limits)).json().hourly, 1)
  const channel = (await call(app, 'POST', '', { name: 'Lista', recipients: [phone, groupId] })).json()
  const batch = await call(app, 'POST', '/' + channel.id + '/send', {
    message, scheduledAt: new Date(Date.now() + 60000).toISOString()
  })
  assert.equal(batch.statusCode, 202)
  const [job] = (await get('/api/queues')).json().items
  assert.equal(job.pending, 2)
  assert.equal(Date.parse(job.estimatedAt) - Date.parse(job.nextAt), 3600000)
  const cancel = 'history/' + batch.json().sendId + '/control'
  assert.equal((await putControl(app, cancel, { action: 'cancel' })).json().changed, 2)
  assert.equal((await send({ to: phone, message })).statusCode, 202)
  assert.ok((await get(controlsPath)).json().waitMs > 0)
  await app.inject({ method: 'DELETE', url: '/api/history', headers })
  assert.equal((await send({ to: phone, message })).statusCode, 429)
  const db = new DatabaseSync(path)
  try {
    db.exec('UPDATE send_usage SET started=started-3600001')
    assert.equal((await send({ to: phone, message })).statusCode, 202)
    db.exec('UPDATE send_usage SET started=started-3600001')
    assert.equal((await get(controlsPath)).json().hourlyUsed, 0)
    assert.equal((await send({ to: phone, message })).statusCode, 429)
    db.exec('UPDATE send_usage SET started=started-86400000')
    assert.equal((await get(controlsPath)).json().dailyUsed, 0)
  } finally { db.close() }
  assert.equal(sent.length, 2)
})

for (const partialChannelSend of [false, true]) test('controlos • bloqueio individual durante a verificação e isolamento entre contas, envio parcial ' + partialChannelSend, async t => {
  const { app, socket, get, send, sent } = await setup(t)
  socket.open()
  const saved = await putControl(app, 'send-controls', { ...channelLimits, partialChannelSend })
  assert.equal(saved.json().partialChannelSend, partialChannelSend)
  const id = (await call(app, 'POST', '', { name: 'Lista', recipients: [phone, groupId] })).json().id
  const post = () => call(app, 'POST', '/' + id + '/send', { message })
  const { block } = blockRequests(app)
  const gate = Promise.withResolvers()
  const lookup = socket.onWhatsApp
  socket.onWhatsApp = async to => { await gate.promise; return lookup(to) }
  const receipt = await post()
  assert.equal(receipt.statusCode, 202)
  await block('person', phone)
  gate.resolve()
  await setImmediate()
  const report = (await call(app, 'GET', '/' + id + '/sends/' + receipt.json().sendId)).json()
  assert.deepEqual(report.results.map(r => r.status), ['failed', partialChannelSend ? 'sent' : 'failed'])
  assert.deepEqual(sent.map(row => row.jid), partialChannelSend ? [groupId] : [])
  assert.equal((await send({ to: phone, message })).statusCode, 409)
  assert.equal((await get('/api/blocks')).json()[0].id, phone)
  socket.options.auth.creds.me = { id: '999999999@s.whatsapp.net' }
  assert.deepEqual((await get('/api/blocks')).json(), [])
  assert.equal((await get(controlsPath)).json().dailyUsed, 0)
  assert.equal((await get(controlsPath)).json().partialChannelSend, false)
})

test('controlos • idempotência e deteção de repetição entre rotas, inclusive após reinício', async t => {
  const config = { ...testSettings(), interval: 0 }
  const { wa, app, socket, path, sent } = await setup(t, config)
  socket.open()
  await enableDuplicateAlert(app)
  const post = (instance, key) => instance.inject({ method: 'POST', url: '/api/messages/async',
    headers: { ...headers, 'idempotency-key': key }, payload: { to: phone, message } })
  const first = await post(app, 'one')
  assert.equal(first.statusCode, 202)
  assert.deepEqual((await post(app, 'one')).json(), first.json())
  await setImmediate()
  assert.equal(sent.length, 1)
  const id = (await call(app, 'POST', '', { name: 'Lista', recipients: [phone] })).json().id
  assert.equal((await call(app, 'POST', '/' + id + '/send', { message })).json().errorKey, 'duplicateSend')
  await app.close()
  const restored = await buildApp(wa, token, path, config)
  try {
    assert.equal((await post(restored, 'other')).json().errorKey, 'duplicateSend')
    assert.deepEqual((await post(restored, 'one')).json(), first.json())
    assert.equal(sent.length, 1)
  } finally { await restored.close() }
})

test('reenvio • alerta de envio repetido desativado por omissão e confirmação explícita', async t => {
  const { app, socket, get, send, sent } = await setup(t, { duplicateWindow: 600000 })
  socket.open()
  assert.equal((await get('/api/send-controls')).json().duplicateAlert, false)
  assert.equal((await send({ to: phone, message })).statusCode, 202)
  assert.equal((await send({ to: phone, message })).statusCode, 202)
  assert.equal(sent.length, 2)
  await enableDuplicateAlert(app)
  assert.equal((await get('/api/send-controls')).json().duplicateAlert, true)
  assert.equal((await send({ to: phone, message })).json().errorKey, 'duplicateSend')
  assert.equal((await send({ to: phone, message, allowDuplicate: true })).statusCode, 202)
  assert.equal(sent.length, 3)
  assert.equal((await send({ to: phone, message })).json().errorKey, 'duplicateSend')
  const off = await app.inject({ method: 'PUT', url: '/api/send-controls', headers,
    payload: { intervalMs: 1000, hourly: 50, daily: 50, duplicateAlert: false } })
  assert.equal(off.statusCode, 200)
  assert.equal(off.json().duplicateAlert, false)
  assert.equal((await send({ to: phone, message })).statusCode, 202)
  assert.equal(sent.length, 4)
})

test('controlos • pausar e cancelar mantém a mensagem já entregue ao socket', async t => {
  const { app, socket, sent } = await setup(t)
  socket.open()
  const id = (await call(app, 'POST', '', { name: 'Lista', recipients: [phone, groupId] })).json().id
  const gate = Promise.withResolvers()
  const entered = Promise.withResolvers()
  const submit = socket.sendMessage
  socket.sendMessage = async (...args) => { entered.resolve(); await gate.promise; return submit(...args) }
  const { sendId } = (await call(app, 'POST', '/' + id + '/send', { message })).json()
  await entered.promise
  const control = action => putControl(app, 'history/' + sendId + '/control', { action })
  const report = async () => (await call(app, 'GET', '/' + id + '/sends/' + sendId)).json()
  try {
    assert.equal((await control('pause')).json().changed, 1)
    assert.equal((await report()).paused, true)
    assert.equal((await control('cancel')).json().changed, 1)
    assert.equal((await control('resume')).statusCode, 409)
  } finally { gate.resolve() }
  await setImmediate()
  assert.equal((await report()).canControl, false)
  assert.deepEqual((await report()).results.map(r => r.status), ['sent', 'interrupted'])
  assert.equal(sent.length, 1)
})

test('controlos • a pausa de um agendamento persiste e pode ser retomada', async t => {
  const { wa, app, socket, path, sent } = await setup(t)
  socket.open()
  const scheduledAt = new Date(Date.now() + 400).toISOString()
  const { sendId } = (await app.inject({ method: 'POST', url: '/api/messages/async', headers,
    payload: { to: phone, message, scheduledAt } })).json()
  const control = 'history/' + sendId + '/control'
  assert.equal((await putControl(app, control, { action: 'pause' })).statusCode, 200)
  await app.close()
  const restored = await buildApp(wa, token, path, testSettings())
  try {
    await new Promise(resolve => setTimeout(resolve, 450))
    const result = await restored.inject({ url: '/api/messages/async/' + sendId, headers })
    assert.equal(result.json().paused, true)
    assert.equal(sent.length, 0)
    assert.equal((await putControl(restored, control, { action: 'resume' })).statusCode, 200)
    await setImmediate()
    assert.equal(sent.length, 1)
  } finally { await restored.close() }
})

test('controlos • restrição cancela agendamentos, persiste e exige verificação sem repetir', async t => {
  const { app, socket, sent, get, path, wa, send } = await setup(t)
  socket.open()
  const scheduledAt = new Date(Date.now() + 60000).toISOString()
  const { sendId } = (await app.inject({ method: 'POST', url: '/api/messages/async', headers,
    payload: { to: phone, message, scheduledAt } })).json()
  const end = new Date(Date.now() + 3600000)
  socket.update({ reachoutTimeLock: { isActive: true, timeEnforcementEnds: end } })
  assert.equal((await get(controlsPath)).json().until, end.toISOString())
  assert.equal((await get('/api/messages/async/' + sendId)).json().status, 'interrupted')
  assert.equal((await send({ to: phone, message })).json().errorKey, 'restrictedSend')
  socket.fetchAccountReachoutTimelock = async () => ({ isActive: false })
  const resume = instance => putControl(instance, 'send-controls/hold', { restricted: false })
  assert.equal((await resume(app)).statusCode, 409)
  await app.close()
  const db = new DatabaseSync(path)
  db.exec('UPDATE send_holds SET until_ms=0')
  db.close()
  const restored = await buildApp(wa, token, path, testSettings())
  try {
    const status = async () => (await restored.inject({ url: controlsPath, headers })).json()
    assert.equal((await status()).restricted, true)
    socket.fetchAccountReachoutTimelock = async () => ({ isActive: true })
    assert.equal((await resume(restored)).statusCode, 409)
    socket.fetchAccountReachoutTimelock = async () => ({ isActive: false })
    assert.equal((await resume(restored)).json().restricted, false)
    socket.ev.emit('messages.update', [{ key: { fromMe: true }, update: { status: 0, messageStubParameters: ['463'] } }])
    assert.equal((await status()).restricted, true)
    assert.equal(sent.length, 0)
  } finally { await restored.close() }
})

test('controlos • a primeira submissão verifica uma restrição anterior à ligação', async t => {
  const { socket, get, send, sent } = await setup(t)
  socket.open()
  socket.fetchAccountReachoutTimelock = async () => ({ isActive: true })
  assert.equal((await send({ to: phone, message })).json().errorKey, 'restrictedSend')
  assert.equal((await get(controlsPath)).json().restricted, true)
  assert.equal(sent.length, 0)
})

test('controlos • suspensão manual e novo aviso durante a retoma', async t => {
  const { socket, app, get, send, sent } = await setup(t)
  socket.open()
  const hold = restricted => putControl(app, 'send-controls/hold', { restricted })
  assert.equal((await hold(true)).json().restricted, true)
  socket.fetchAccountReachoutTimelock = async () => {
    socket.update({ reachoutTimeLock: { isActive: true } })
    return { isActive: false }
  }
  assert.equal((await hold(false)).statusCode, 409)
  assert.equal((await get(controlsPath)).json().restricted, true)
  assert.equal((await send({ to: phone, message })).statusCode, 409)
  assert.equal(sent.length, 0)
})

test('horário • valida a configuração e preserva-a em pedidos de clientes antigos', async t => {
  const { app, socket, get } = await setup(t)
  socket.open()
  const limits = { intervalMs: 2000, hourly: 3, daily: 10 }
  const sendWindow = { enabled: true, days: [6, 7], allDay: false, start: '23:30', end: '02:30', timeZone: 'Asia/Tokyo' }
  const put = data => putControl(app, 'send-controls', { ...limits, sendWindow: data })
  assert.deepEqual((await put(sendWindow)).json().sendWindow, sendWindow)
  for (const invalid of [{ days: [] }, { days: [1, 1] }, { days: [0] }, { days: [8] }, { start: '24:00' },
    { end: '23:30' }, { timeZone: 'No/Zone' }, { timeZone: '+04:00' }, { enabled: 1 }, { allDay: undefined }]) {
    assert.equal((await put({ ...sendWindow, ...invalid })).statusCode, 400)
  }
  const legacy = await putControl(app, 'send-controls', { ...limits, hourly: 5 })
  assert.equal(legacy.json().hourly, 5)
  assert.deepEqual((await get(controlsPath)).json().sendWindow, sendWindow)
})

test('horário • bloqueia envio síncrono, adia a fila e preserva o Retry-After', async t => {
  const { app, socket, get, send, sent } = await setup(t)
  socket.open()
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-03-28T11:00:00Z') })
  const limits = { intervalMs: 1000, hourly: 10, daily: 20 }
  const sendWindow = { enabled: true, days: [1, 2, 3, 4, 5], allDay: false, start: '09:00', end: '18:00', timeZone: 'Europe/Lisbon' }
  const opening = Date.parse('2026-03-30T08:00:00Z')
  const controls = (await putControl(app, 'send-controls', { ...limits, sendWindow })).json()
  assert.equal(controls.waitMs, opening - Date.now())

  const estimate = (await get('/api/queues/estimate?total=1&direct=true')).json()
  assert.equal(estimate.nextAt, new Date(opening).toISOString())
  const sync = await send({ to: phone, message })
  assert.equal(sync.statusCode, 429, sync.body)
  assert.equal(Number(sync.headers['retry-after']), Math.ceil((opening - Date.now()) / 1000))
  assert.equal(sent.length, 0)

  const queued = await app.inject({ method: 'POST', url: '/api/messages/async',
    headers: { ...headers, 'idempotency-key': 'window' }, payload: { to: phone, message } })
  assert.equal(queued.statusCode, 202)
  await setImmediate()
  const [job] = (await get('/api/queues')).json().items
  assert.equal(job.state, 'waiting')
  assert.equal(job.nextAt, new Date(opening).toISOString())
  assert.equal((await get(controlsPath)).json().waitMs, opening - Date.now())
  assert.equal(sent.length, 0)

  await putControl(app, 'send-controls', { ...limits, sendWindow: { ...sendWindow, enabled: false } })
  for (let i = 0; i < 100 && !sent.length; i++) await new Promise(resolve => setTimeout(resolve, 10))
  assert.equal(sent.length, 1)
  assert.equal(sent[0].jid, phone + '@s.whatsapp.net')
})

test('horário • fecho na fronteira devolve o destino à fila sem submeter', async t => {
  const { app, socket, get, sent } = await setup(t)
  let entered
  let release
  const started = new Promise(resolve => { entered = resolve })
  const gate = new Promise(resolve => { release = resolve })
  socket.onWhatsApp = async to => {
    entered()
    await gate
    return [{ exists: to === phone, jid: to + '@s.whatsapp.net' }]
  }
  socket.open()
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-03-27T17:59:59Z') })
  const limits = { intervalMs: 1000, hourly: 10, daily: 20 }
  const sendWindow = { enabled: true, days: [1, 2, 3, 4, 5], allDay: false, start: '09:00', end: '18:00', timeZone: 'Europe/Lisbon' }
  await putControl(app, 'send-controls', { ...limits, sendWindow })
  const response = await app.inject({ method: 'POST', url: '/api/messages/async',
    headers: { ...headers, 'idempotency-key': 'boundary' }, payload: { to: phone, message } })
  assert.equal(response.statusCode, 202)
  await started
  t.mock.timers.setTime(Date.parse('2026-03-27T18:00:01Z'))
  release()
  await setImmediate()
  await setImmediate()
  assert.equal(sent.length, 0)
  const [job] = (await get('/api/queues')).json().items
  assert.equal(job.state, 'waiting')
  assert.equal(job.nextAt, '2026-03-30T08:00:00.000Z')

  await putControl(app, 'send-controls', { ...limits, sendWindow: { ...sendWindow, enabled: false } })
  for (let i = 0; i < 100 && !sent.length; i++) await new Promise(resolve => setTimeout(resolve, 10))
  assert.equal(sent.length, 1)
  assert.equal(sent[0].jid, phone + '@s.whatsapp.net')
})

function blockRequests(app) {
  const post = (url, payload) => app.inject({ method: 'POST', url: '/api/' + url, headers, payload })
  const block = (type, id, blocked = true) => app.inject({
    method: 'PUT', url: '/api/blocks', headers, payload: { type, id, blocked }
  })
  return { post, block }
}

function assertBlocked(response, name) {
  assert.equal(response.statusCode, 409, response.body)
  const { error, errorKey, submission } = response.json()
  assert.equal(errorKey, 'recipientBlocked')
  assert.equal(submission, 'not_submitted')
  assert.ok(error.includes(name), error)
}

test('Bloqueios • validação, isolamento, reinício, limpeza do histórico e exclusão do canal', async t => {
  const { app, wa, socket, path, get } = await setup(t)
  const { block, post } = blockRequests(app)
  assert.equal((await get('/api/blocks')).statusCode, 503)
  socket.open()
  const list = async () => (await get('/api/blocks')).json()
  const { id } = (await post('channels', { name: 'Equipa', recipients: [phone] })).json()
  assert.equal((await block('person', groupId)).statusCode, 400)
  assert.equal((await block('group', phone)).statusCode, 400)
  assert.equal((await block('person', phone, 'false')).statusCode, 400)
  const unknown = '351911111111'
  assert.equal((await block('person', unknown)).statusCode, 200)
  const [entry] = await list()
  assert.ok(Date.parse(entry.blockedAt))
  await block('person', unknown)
  assert.deepEqual(await list(), [entry])
  await block('channel', id)
  const account = wa.account.bind(wa)
  wa.account = () => ({ ...account(), owner: 'other' })
  assert.deepEqual(await list(), [])
  assert.equal((await block('channel', id)).statusCode, 404)
  await block('person', unknown, false)
  wa.account = account
  assert.equal((await list()).length, 2)
  await app.inject({ method: 'DELETE', url: '/api/channels/' + id, headers })
  await app.inject({ method: 'DELETE', url: '/api/history', headers })
  assert.deepEqual(await list(), [entry])
  await app.close()
  const restored = await buildApp(wa, token, path, testSettings())
  try {
    assert.deepEqual((await restored.inject({ url: '/api/blocks', headers })).json(), [entry])
    assertBlocked(await blockRequests(restored).post('messages/send', { to: unknown, message }), '+' + unknown)
  } finally { await restored.close() }
})

test('Bloqueios • recusa o canal inteiro antes de consumir quota se algum membro estiver bloqueado', async t => {
  const { app, socket, send, sent, get } = await setup(t)
  const { block, post } = blockRequests(app)
  socket.open()
  socket.ev.emit('contacts.upsert', [{ id: phone + '@s.whatsapp.net', name: 'João Silva' }])
  await get('/api/contacts')
  await get('/api/groups')
  const { id } = (await post('channels', { name: 'Equipa', recipients: [phone, groupId] })).json()
  const { id: templateId } = (await post('templates', { name: 'Saudação', message })).json()
  const selection = { recipients: [groupId], channelIds: [id] }
  const { version } = (await post('messages/batch/preview', selection)).json()
  await block('person', phone)
  const label = 'João Silva (+' + phone + ')'
  assertBlocked(await send({ to: phone, message }), label)
  assertBlocked(await post('messages/async', { to: phone, image: (await sampleImage('png')).url }), label)
  assertBlocked(await post('messages/preview', { message, to: groupId, recipients: [phone] }), label)
  assertBlocked(await post('messages/batch/preview', selection), label)
  assertBlocked(await post('messages/batch', { ...selection, version, message }), label)
  assertBlocked(await post('channels/' + id + '/send', { templateId }), label)
  assertBlocked(await post('channels/' + id + '/send', { message, scheduledAt: new Date(Date.now() + 60000).toISOString() }), label)
  await block('person', phone, false)
  await block('group', groupId)
  assertBlocked(await send({ to: groupId, message }), 'Projeto')
  assertBlocked(await post('channels/' + id + '/send', { message }), 'Projeto')
  assert.deepEqual((await get('/api/history')).json().items, [])
  assert.deepEqual(sent, [])
  await block('channel', id)
  assertBlocked(await post('channels/' + id + '/send', { message }), 'Equipa')
  assert.deepEqual((await post('messages/batch/preview', { recipients: [phone], channelIds: [id] })).json().recipients, [phone])
  assert.equal((await get('/api/send-controls')).json().dailyUsed, 0)
})

const channelLimits = { intervalMs: 1000, hourly: 50, daily: 100 }

test('Bloqueios • conta membros bloqueados uma única vez entre canais', async t => {
  const { app, socket, sent } = await setup(t)
  socket.open()
  const { block, post } = blockRequests(app)
  const { id } = (await post('channels', { name: 'Equipa', recipients: [phone, groupId, '351911111111'] })).json()
  const other = (await post('channels', { name: 'Outra', recipients: [phone] })).json()
  await block('person', phone)
  await block('group', groupId)
  for (const response of [
    await post('channels/' + id + '/send', { message }),
    await post('messages/batch/preview', { recipients: [], channelIds: [id, other.id] })
  ]) {
    assertBlocked(response, 'Não é possível enviar a mensagem. Há 2 destinatários bloqueados.')
    assert.equal(response.json().params.count, 2)
  }
  assert.deepEqual(sent, [])
})

test('Envio parcial • revalida a configuração entre a prévia e o envio com vários bloqueados', async t => {
  const { app, socket, get, sent } = await setup(t)
  socket.open()
  const { block, post } = blockRequests(app)
  const other = '351911111111'
  const { id } = (await post('channels', { name: 'Equipa', recipients: [phone, groupId, other] })).json()
  const selection = { recipients: [], channelIds: [id] }
  const save = async partialChannelSend => {
    const response = await putControl(app, 'send-controls', { ...channelLimits, partialChannelSend })
    assert.equal(response.json().partialChannelSend, partialChannelSend)
  }
  await block('person', other)
  await block('group', groupId)
  await save(true)
  const preview = (await post('messages/batch/preview', selection)).json()
  assert.deepEqual(preview.recipients, [phone])
  assert.equal(preview.skipped, 2)
  const submit = () => post('messages/batch', { ...selection, version: preview.version, message })

  await save(false)
  assertBlocked(await submit(), 'Há 2 destinatários bloqueados.')
  assert.equal((await get('/api/send-controls')).json().dailyUsed, 0)
  assert.deepEqual(sent, [])

  await save(true)
  const accepted = await submit()
  assert.equal(accepted.statusCode, 202, accepted.body)
  assert.equal(accepted.json().total, 1)
  await setImmediate()
  assert.deepEqual(sent.map(row => row.jid), [phone + '@s.whatsapp.net'])
  assert.equal((await get('/api/send-controls')).json().dailyUsed, 1)

  await block('person', phone)
  const rejected = await post('channels/' + id + '/send', { message: 'Todos bloqueados' })
  assert.equal(rejected.statusCode, 409, rejected.body)
  assert.equal(rejected.json().submission, 'not_submitted')
  assert.equal((await get('/api/send-controls')).json().dailyUsed, 1)
  assert.equal(sent.length, 1)
})

test('Envio parcial • opção da conta filtra o canal e a seleção antes da quota e da personalização', async t => {
  const { app, socket, get, sent, path, wa } = await setup(t)
  socket.open()
  const { block, post } = blockRequests(app)
  const { id } = (await post('channels', { name: 'Equipa', recipients: [phone, groupId] })).json()
  const selection = { recipients: [], channelIds: [id] }
  await block('group', groupId)
  assert.equal((await get('/api/send-controls')).json().partialChannelSend, false)
  assertBlocked(await post('channels/' + id + '/send', { message }), groupId)
  const save = partialChannelSend => putControl(app, 'send-controls', { ...channelLimits, partialChannelSend })
  assert.equal((await save(true)).json().partialChannelSend, true)
  assert.equal((await save(undefined)).json().partialChannelSend, true)
  const preview = (await post('messages/batch/preview', selection)).json()
  assert.deepEqual(preview.recipients, [phone])
  assert.equal(preview.skipped, 1)
  const url = 'channels/' + id + '/send'
  const response = await post(url, { message: '{numero}', resolvePlaceholders: true, expectedRecipients: [phone] })
  assert.equal(response.statusCode, 202, response.body)
  assert.equal(response.json().total, 1)
  await setImmediate()
  assert.deepEqual(sent.map(row => row.jid), [phone + '@s.whatsapp.net'])
  assert.equal((await get('/api/send-controls')).json().dailyUsed, 1)
  const batch = await post('messages/batch', { ...selection, version: preview.version, message,
    scheduledAt: new Date(Date.now() + 60000).toISOString() })
  assert.equal(batch.json().total, 1)
  await block('person', phone)
  assert.equal((await post(url, { message })).statusCode, 409)
  assert.equal((await post('messages/batch/preview', selection)).statusCode, 409)
  await block('person', phone, false)
  await block('group', groupId, false)
  assert.equal((await post(url, { message, expectedRecipients: [phone] })).statusCode, 409)
  await block('channel', id)
  assertBlocked(await post(url, { message }), 'Equipa')
  await app.close()
  const restored = await buildApp(wa, token, path, testSettings())
  try {
    assert.equal((await restored.inject({ url: '/api/send-controls', headers })).json().partialChannelSend, true)
  } finally { await restored.close() }
})

for (const partialChannelSend of [false, true]) test('Envio parcial • bloqueio após agendar canal, opção ' + partialChannelSend, async t => {
  const { app, socket, get, sent } = await setup(t)
  socket.open()
  const { block, post } = blockRequests(app)
  const { id } = (await post('channels', { name: 'Equipa', recipients: [phone, groupId] })).json()
  await putControl(app, 'send-controls', { ...channelLimits, partialChannelSend })
  const scheduledAt = new Date(Date.now() + 400).toISOString()
  const { sendId } = (await post('channels/' + id + '/send', { message, scheduledAt })).json()
  await block('group', groupId)
  assert.equal((await get('/api/queue')).json().pending, 2)
  for (let i = 0; i < 100 && (await get('/api/queue')).json().pending; i++) {
    await new Promise(resolve => setTimeout(resolve, 20))
  }
  const report = (await get('/api/channels/' + id + '/sends/' + sendId)).json()
  assert.deepEqual(report.results.map(r => r.status), [partialChannelSend ? 'sent' : 'failed', 'failed'])
  assert.deepEqual(sent.map(row => row.jid), partialChannelSend ? [phone + '@s.whatsapp.net'] : [])
})

for (const unblock of [true, false]) test('Bloqueios • agendamento direto ' +
  (unblock ? 'é enviado se desbloqueado a tempo' : 'falha apenas ao tentar enviar se continuar bloqueado'), async t => {
  const { app, socket, get, sent } = await setup(t)
  const { block, post } = blockRequests(app)
  socket.open()
  const scheduledAt = new Date(Date.now() + 400).toISOString()
  const { sendId } = (await post('messages/async', { to: phone, message, scheduledAt })).json()
  const report = async () => (await get('/api/messages/async/' + sendId)).json()
  assert.equal((await block('person', phone)).statusCode, 200)
  assert.equal((await report()).status, 'pending')
  if (unblock) assert.equal((await block('person', phone, false)).statusCode, 200)
  assert.deepEqual(sent, [])
  for (let i = 0; i < 100 && (await get('/api/queue')).json().pending; i++) {
    await new Promise(resolve => setTimeout(resolve, 20))
  }
  const result = await report()
  assert.equal(result.status, unblock ? 'sent' : 'failed')
  assert.ok(Date.now() >= Date.parse(scheduledAt))
  assert.equal(sent.length, unblock ? 1 : 0)
  if (!unblock) {
    assert.match(result.error, /bloqueado/)
    await block('person', phone, false)
    assert.equal((await report()).status, 'failed')
  }
})

test('Bloqueios • preserva a pausa de um agendamento futuro ao bloquear e desbloquear', async t => {
  const { app, socket, get, sent } = await setup(t)
  const { block, post } = blockRequests(app)
  socket.open()
  const scheduledAt = new Date(Date.now() + 60000).toISOString()
  const { sendId } = (await post('messages/async', { to: phone, message, scheduledAt })).json()
  await putControl(app, 'history/' + sendId + '/control', { action: 'pause' })
  await block('person', phone)
  await block('person', phone, false)
  const report = (await get('/api/messages/async/' + sendId)).json()
  assert.equal(report.status, 'pending')
  assert.equal(report.paused, true)
  assert.deepEqual(sent, [])
})

test('Bloqueios • bloquear um canal agendado preserva os destinos de outros canais', async t => {
  const { app, socket, get } = await setup(t)
  const { block, post } = blockRequests(app)
  socket.open()
  const create = async (name, to) => (await post('channels', { name, recipients: [to] })).json().id
  const channelIds = [await create('Pessoas', phone), await create('Grupos', groupId)]
  const selection = { recipients: [], channelIds }
  const { version } = (await post('messages/batch/preview', selection)).json()
  const { sendId } = (await post('messages/batch', { ...selection, version, message,
    scheduledAt: new Date(Date.now() + 400).toISOString() })).json()
  await block('channel', channelIds[0])
  assert.equal((await get('/api/queue')).json().pending, 2)
  for (let i = 0; i < 100 && (await get('/api/queue')).json().pending; i++) {
    await new Promise(resolve => setTimeout(resolve, 20))
  }
  const { results } = (await get('/api/messages/batch/' + sendId)).json()
  assert.deepEqual(results.map(r => [r.recipient, r.status]), [[phone, 'failed'], [groupId, 'sent']])
  assert.equal((await get('/api/queue')).json().pending, 0)
})

test('Bloqueios • interrompe a verificação síncrona e conserva o recibo sem submissão', async t => {
  const { app, socket, sent, get } = await setup(t)
  socket.open()
  const checking = Promise.withResolvers()
  const release = Promise.withResolvers()
  socket.onWhatsApp = async () => { checking.resolve(); await release.promise; return [{ exists: true, jid: phone + '@s.whatsapp.net' }] }
  const attempt = () => app.inject({ method: 'POST', url: '/api/messages/send', payload: { to: phone, message },
    headers: { ...headers, 'idempotency-key': 'before-block' } })
  const pending = attempt().then(response => response)
  await checking.promise
  await blockRequests(app).block('person', phone)
  release.resolve()
  assertBlocked(await pending, phone)
  assertBlocked(await attempt(), phone)
  assert.equal((await get('/api/send-controls')).json().hourlyUsed, 0)
  assert.deepEqual(sent, [])
})

test('Bloqueios • envio parcial preserva a submissão em curso e continua o lote', async t => {
  const { app, socket, sent, get } = await setup(t)
  socket.open()
  await putControl(app, 'send-controls', { ...channelLimits, partialChannelSend: true })
  await putControl(app, 'send-controls/interval', { intervalEnabled: false })
  const { block, post } = blockRequests(app)
  const { id } = (await post('channels', { name: 'Equipa', recipients: [groupId, phone, '351900000000'] })).json()
  socket.onWhatsApp = async to => [{ exists: true, jid: to + '@s.whatsapp.net' }]
  const submitting = Promise.withResolvers()
  const release = Promise.withResolvers()
  const submit = socket.sendMessage.bind(socket)
  socket.sendMessage = async (...args) => { submitting.resolve(); await release.promise; return submit(...args) }
  const { sendId } = (await post('channels/' + id + '/send', { message })).json()
  await submitting.promise
  await block('person', phone)
  release.resolve()
  await setImmediate()
  const report = (await get('/api/channels/' + id + '/sends/' + sendId)).json()
  assert.equal(report.status, 'completed_with_errors')
  assert.deepEqual(report.results.map(r => r.status), ['sent', 'failed', 'sent'])
  assert.match(report.results[1].error, /351912345678/)
  assert.deepEqual(sent.map(s => s.jid), [groupId, '351900000000@s.whatsapp.net'])
  assert.equal((await get('/api/send-controls')).json().dailyUsed, 2)
})

test('Bloqueios • conserva favoritos e bloqueios após desconectar', async t => {
  const { app, wa, socket, sockets, get, send, sent } = await setup(t)
  const { block } = blockRequests(app)
  socket.open()
  const person = { type: 'person', id: phone }
  await putControl(app, 'favorites', { ...person, favorite: true })
  await block('person', phone)
  await wa.logout()
  sockets.at(-1).open()
  assertBlocked(await send({ to: phone, message }), phone)
  await block('person', phone, false)
  assert.deepEqual((await get('/api/favorites')).json(), [person])
  assert.deepEqual(sent, [])
  assert.equal((await send({ to: phone, message })).statusCode, 202)
})

test('Bloqueios • revalida o destino após preparar e antes de descontar a quota', async t => {
  const { app, wa, socket, path, get, sent } = await setup(t)
  socket.open()
  const db = new DatabaseSync(path)
  t.after(() => db.close())
  const prepare = wa.prepare.bind(wa)
  wa.prepare = async (...args) => {
    const submit = await prepare(...args)
    // Simula uma alteração persistida entre a preparação e a submissão, sem a notificação à fila.
    db.prepare('INSERT INTO blocks(owner,type,id,name,blocked_at) VALUES (?,?,?,?,?)')
      .run(wa.account().owner, 'person', phone, 'Maria', new Date().toISOString())
    return submit
  }
  assertBlocked(await blockRequests(app).post('messages/send', { to: phone, message }), 'Maria')
  assert.equal((await get('/api/send-controls')).json().dailyUsed, 0)
  assert.deepEqual(sent, [])
})

test('Bloqueios • altera a seleção numa única operação e recusa um lote inválido por inteiro', async t => {
  const { app, socket, get } = await setup(t)
  socket.open()
  const url = '/api/blocks/batch'
  const recipients = [{ type: 'person', id: phone }, { type: 'group', id: groupId }]
  const save = (blocked, targets = recipients) => putControl(app, 'blocks/batch', { recipients: targets, blocked })
  assert.equal((await app.inject({ method: 'PUT', url })).statusCode, 401)
  assert.equal((await save(true, [])).statusCode, 400)
  assert.equal((await save(true, [...recipients, { type: 'channel', id: '550e8400-e29b-41d4-a716-446655440000' }])).statusCode, 404)
  assert.deepEqual((await get('/api/blocks')).json(), [])
  const { post } = blockRequests(app)
  const scheduledAt = new Date(Date.now() + 60000).toISOString()
  for (const { id } of recipients) await post('messages/async', { to: id, message, scheduledAt })
  assert.equal((await save(true)).statusCode, 200)
  assert.equal((await get('/api/blocks')).json().length, 2)
  assert.equal((await get('/api/queue')).json().pending, 2)
  assert.equal((await save(false)).statusCode, 200)
  assert.deepEqual((await get('/api/blocks')).json(), [])
})

test('horários múltiplos • valida ambos os formatos, sobreposições e domingo para segunda', async t => {
  const { app, socket } = await setup(t)
  socket.open()
  const window = { enabled: true, days: [1, 2, 3, 4, 5, 6, 7], allDay: false, timeZone: 'UTC' }
  const put = sendWindow => putControl(app, 'send-controls', { intervalMs: 1000, hourly: 10, daily: 20, sendWindow })
  const interval = (start, end) => ({ start, end })
  const a = interval('09:00', '11:00')
  const night = [interval('22:00', '02:00'), interval('01:00', '04:00')]
  for (const intervals of [[], [a, interval('10:00', '12:00')], [interval('09:00', '18:00'), interval('12:00', '14:00')],
    [a, a], [interval('09:00', '09:00')], night, [interval('00:00', '24:00')]]) {
    const sendWindow = { ...window, intervals }
    assert.equal((await put(sendWindow)).statusCode, 400)
    assert.equal((await call(app, 'POST', '', { name: 'Teste', recipients: [phone], sendWindow })).statusCode, 400)
  }
  for (const mixed of [a, { start: a.start }, { end: a.end }]) {
    assert.equal((await put({ ...window, ...mixed, intervals: [a] })).statusCode, 400)
  }
  assert.equal((await put({ ...window, days: [7, 1], intervals: night })).statusCode, 400)
  assert.equal((await put({ ...window, days: [7, 2], intervals: night })).statusCode, 200)
  const b = interval('11:00', '12:00')
  assert.deepEqual((await put({ ...window, intervals: [b, a] })).json().sendWindow.intervals, [a, b])
})

test('agendamento múltiplo • rejeita instantes repetidos e reverte o conjunto no segundo envio', async t => {
  const { app, socket, get, path } = await setup(t, { duplicateWindow: 120000 })
  socket.open()
  await enableDuplicateAlert(app)
  const first = '2035-01-02T09:00:00Z'
  const times = [first, '2035-01-02T09:01:00Z']
  const post = data => app.inject({ method: 'POST', url: '/api/messages/async', headers,
    payload: { message, to: phone, ...data } })
  for (const scheduledAts of [[], [first, '2035-01-02T10:00:00+01:00'], [first, 'bad'], [first, '2000-01-01T00:00Z']]) {
    assert.equal((await post({ scheduledAts, allowDuplicate: true })).statusCode, 400)
  }
  assert.equal((await post({ scheduledAts: times, scheduledAt: first })).statusCode, 400)
  assert.equal((await post({ scheduledAts: times, image: (await sampleImage('webp')).url })).statusCode, 409)
  assert.deepEqual((await get('/api/history')).json().items, [])
  const db = new DatabaseSync(path)
  t.after(() => db.close())
  for (const table of ['tasks', 'admissions', 'send_images']) assert.equal(db.prepare('SELECT count(*) AS n FROM ' + table).get().n, 0)
  assert.equal((await post({ scheduledAts: times, allowDuplicate: true })).json().receipts.length, 2)
})

test('agendamento múltiplo • canais, seleção, imagem, estimativa e recibo após cancelamento e reinício', async t => {
  const { app, wa, socket, sent, get, path } = await setup(t, { retention: 1 })
  socket.open()
  const scheduledAts = ['2035-06-02T18:00:00+01:00', '2035-06-01T09:00:00+01:00']
  const expected = scheduledAts.map(value => new Date(value).toISOString()).sort()
  const post = (url, payload) => app.inject({ method: 'POST', url: '/api/' + url, headers, payload })
  const { id } = (await post('channels', { name: 'Equipa', recipients: [phone, groupId] })).json()
  const selection = { recipients: [phone], channelIds: [id] }
  const { version } = (await post('messages/batch/preview', selection)).json()
  const estimate = (await post('queues/estimate', { ...selection, scheduledAts })).json()
  assert.deepEqual(estimate, { nextAt: expected[0], estimatedAt: expected[1] })
  const content = { scheduledAts, message: 'Olá {nome}', resolvePlaceholders: true, timeZone: 'Europe/Lisbon', image: (await sampleImage('webp')).url }
  for (const [url, payload] of [['channels/' + id + '/send', content], ['messages/batch', { ...content, ...selection, version }]]) {
    const response = await post(url, payload)
    assert.equal(response.statusCode, 202, response.body)
    const { receipts } = response.json()
    assert.deepEqual(receipts.map(r => r.scheduledAt), expected)
    assert.deepEqual(receipts.map(r => r.total), [2, 2])
    for (const r of receipts) assert.equal((await get('/api/history/' + r.sendId + '/schedule')).json().images.length, 1)
  }
  const key = { ...headers, 'idempotency-key': 'multiple' }
  const request = { method: 'POST', url: '/api/messages/async', headers: key, payload: { ...content, to: phone } }
  const result = (await app.inject(request)).json()
  assert.equal(new Set((await get('/api/history?status=scheduled')).json().items.map(r => r.sendId)).size, 6)
  assert.equal((await app.inject({ method: 'DELETE', url: '/api/history/' + result.sendId + '?cancel=1', headers })).statusCode, 200)
  await app.close()
  const restored = await buildApp(wa, token, path, testSettings())
  try {
    assert.deepEqual((await restored.inject({ url: '/api/messages/receipt', headers: key })).json().receipts, result.receipts)
    assert.deepEqual((await restored.inject({ ...request, payload: { ...request.payload, scheduledAts: expected } })).json(), result)
    assert.equal((await restored.inject({ ...request, payload: { ...request.payload, message: 'Outro' } })).statusCode, 409)
    const history = (await restored.inject({ url: '/api/history?status=scheduled&order=scheduled', headers })).json()
    assert.deepEqual(history.items.map(r => r.scheduledAt), [expected[0], expected[0], expected[1], expected[1], expected[1]])
    assert.deepEqual(sent, [])
  } finally { await restored.close() }
})

test('agendamento múltiplo • respeita a janela e a capacidade, editar só muda um envio', async t => {
  const { app, socket, get } = await setup(t, { capacity: 2, accountSends: 7 })
  socket.open()
  const controls = (await get(controlsPath)).json()
  assert.equal(controls.scheduleLimit, 7)
  assert.equal(controls.queueCapacity, 2)
  const sendWindow = { enabled: true, days: [1,2,3,4,5,6,7], allDay: false, start: '09:00', end: '18:00', timeZone: 'Europe/Lisbon' }
  const { id } = (await call(app, 'POST', '', { name: 'Janela', recipients: [phone], sendWindow })).json()
  const scheduledAts = ['2035-06-01T04:00:00.000Z', '2035-06-01T19:00:00.000Z']
  const result = await app.inject({ method: 'POST', url: '/api/queues/estimate', headers,
    payload: { recipients: [], channelIds: [id], scheduledAts } })
  assert.deepEqual(result.json(), { nextAt: '2035-06-01T08:00:00.000Z', estimatedAt: '2035-06-02T08:00:00.000Z' })
  const post = dates => call(app, 'POST', '/' + id + '/send', { message, scheduledAts: dates })
  assert.equal((await post([...scheduledAts, '2035-06-03T08:00Z'])).statusCode, 429)
  assert.deepEqual((await get('/api/history')).json().items, [])
  const { receipts } = (await post(scheduledAts)).json()
  const [first, second] = receipts.map(r => '/api/history/' + r.sendId + '/schedule')
  const before = (await get(second)).json()
  const { revision } = (await get(first)).json()
  const edit = await app.inject({ method: 'PUT', url: first, headers, payload: { revision, scheduledAt: '2035-06-03T11:00Z', message: 'Alterado' } })
  assert.equal(edit.statusCode, 200, edit.body)
  assert.deepEqual((await get(second)).json(), before)
  assert.equal((await get(first)).json().message, 'Alterado')
})

test('agendamentos • filtra antes de paginar e cancela a seleção inteira ou nenhum envio', async t => {
  const { app, socket, get, sent } = await setup(t, { accountSends: 100 })
  socket.open()
  const send = async payload => {
    const response = await app.inject({ method: 'POST', url: '/api/messages/async', headers, payload: { to: phone, ...payload } })
    assert.equal(response.statusCode, 202, response.body)
    return response.json()
  }
  const times = Array.from({ length: 32 }, (_, i) => new Date(Date.parse('2035-01-01T10:00:00Z') + i * 60000).toISOString())
  await send({ scheduledAts: times, message: 'Atenção' })
  const other = await send({ scheduledAt: '2035-01-02T10:00:00Z', message: 'Atenção extra' })
  const url = '/api/history?status=scheduled&order=scheduled&scheduleIndex=1'
  const { items, scheduleIndex: index } = (await get(url + '&q=atencao')).json()
  assert.equal(items.length, 30)
  assert.deepEqual(index.messages.map(item => [item.message, item.count]), [['Atenção', 32], ['Atenção extra', 1]])
  assert.equal((await get('/api/history?scheduleIndex=1')).statusCode, 400)
  assert.equal((await get(url + '&scheduledFrom=2035-01-03T00:00:00Z&scheduledUntil=2035-01-01T00:00:00Z')).statusCode, 400)
  const filtered = (await get(url + '&messageKey=' + index.messages[0].key + '&offset=30')).json()
  assert.equal(filtered.items.length, 2)
  assert.equal(filtered.scheduleIndex.matches.length, 32)
  assert.deepEqual((await get(url + '&scheduledFrom=2035-01-01T10:31:00Z&scheduledUntil=2035-01-02T10:00:00Z')).json()
    .items.map(row => row.scheduledAt), [times.at(-1)])
  const cancel = schedules => putControl(app, 'history/cancel-schedules', { schedules })
  const selection = filtered.scheduleIndex.matches.map(({ sendId, revision }) => ({ sendId, revision }))
  assert.equal((await cancel([])).statusCode, 400)
  assert.equal((await cancel([selection[0], { ...selection[1], revision: '0'.repeat(64) }])).statusCode, 409)
  assert.equal((await get(url)).json().scheduleIndex.matches.length, 33)
  assert.deepEqual((await cancel(selection)).json(), { deleted: 32 })
  assert.equal((await cancel(selection)).statusCode, 409)
  assert.deepEqual((await get(url)).json().items.map(row => row.sendId), [other.sendId])
  assert.deepEqual(sent, [])
})

test('agendamentos • valida cada limite de data e respeita os desvios UTC', async t => {
  const { app, socket, get } = await setup(t)
  socket.open()
  const times = ['2035-01-01T10:00:00.000Z', '2035-01-01T11:00:00.000Z', '2035-01-01T12:00:00.000Z']
  const response = await app.inject({ method: 'POST', url: '/api/messages/async', headers,
    payload: { to: phone, message, scheduledAts: times } })
  assert.equal(response.statusCode, 202, response.body)
  const query = filters => get('/api/history?' + new URLSearchParams({ status: 'scheduled', order: 'scheduled', ...filters }))
  const leapSecond = '2035-06-30T23:59:60Z'
  const invalid = await Promise.all(['scheduledFrom', 'scheduledUntil'].map(key => query({ [key]: leapSecond })))
  assert.deepEqual(invalid.map(result => result.statusCode), [400, 400])
  for (const result of invalid) assert.match(result.json().error, /Pedido inválido/)
  const filtered = async filters => {
    const result = await query(filters)
    assert.equal(result.statusCode, 200, result.body)
    return result.json().items.map(row => row.scheduledAt)
  }
  assert.deepEqual(await filtered({ scheduledFrom: times[1] }), times.slice(1))
  assert.deepEqual(await filtered({ scheduledUntil: times[1] }), times.slice(0, 1))
  assert.deepEqual(await filtered({ scheduledFrom: '2035-01-01T12:00:00+02:00', scheduledUntil: '2035-01-01T07:00:00-05:00' }), times.slice(0, 2))
  assert.equal((await query({ scheduledFrom: times[2], scheduledUntil: times[0] })).statusCode, 400)
  assert.equal((await query({ scheduledFrom: times[1], scheduledUntil: '2035-01-01T12:00:00+01:00' })).statusCode, 400)
})

test('agendamentos • uma edição invalida a seleção de pessoa, grupo, canal e lote', async t => {
  const { app, socket, get, sent } = await setup(t)
  socket.open()
  const post = (url, payload) => app.inject({ method: 'POST', url: '/api/' + url, headers, payload })
  const { id } = (await post('channels', { name: 'Equipa', recipients: [phone, groupId] })).json()
  const targets = { recipients: [phone], channelIds: [id] }
  const { version } = (await post('messages/batch/preview', targets)).json()
  const scheduledAt = '2035-06-02T18:00:00Z'
  const payload = { message, scheduledAt, image: (await sampleImage('webp')).url }
  for (const to of [phone, groupId]) assert.equal((await post('messages/async', { ...payload, to })).statusCode, 202)
  assert.equal((await post('channels/' + id + '/send', payload)).statusCode, 202)
  assert.equal((await post('messages/batch', { ...payload, ...targets, version })).statusCode, 202)
  const list = async () => (await get('/api/history?status=scheduled&scheduleIndex=1')).json().scheduleIndex
  const { messages, matches } = await list()
  assert.equal(messages.length, 1)
  assert.deepEqual(matches.map(item => item.mode).sort(), ['batch','channel','group','person'])
  const cancel = items => putControl(app, 'history/cancel-schedules', {
    schedules: items.map(({ sendId, revision }) => ({ sendId, revision }))
  })
  const path = 'history/' + matches.at(-1).sendId + '/schedule'
  const { revision } = (await get('/api/' + path)).json()
  const edit = await putControl(app, path, { message, scheduledAt, revision, image: (await sampleImage('png')).url })
  assert.equal(edit.statusCode, 200, edit.body)
  assert.equal((await cancel(matches)).statusCode, 409)
  const current = await list()
  assert.equal(current.matches.length, 4)
  assert.deepEqual((await cancel(current.matches)).json(), { deleted: 4 })
  assert.equal((await list()).matches.length, 0)
  assert.equal((await get('/api/channels/' + id)).statusCode, 200)
  assert.deepEqual(sent, [])
})

test('duas bases partilham a diretoria do cache e preservam anexos antigos registados', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'whatsapp-shared-images-'))
  const { ImageCache } = await import('../dist/image-cache.js')
  const a = new DatabaseSync(join(dir, 'a.sqlite'))
  const b = new DatabaseSync(join(dir, 'b.sqlite'))
  t.after(() => { a.close(); b.close(); rmSync(dir, { recursive: true, force: true }) })
  const directory = join(dir, 'images')
  const image = { data: Buffer.from('imagem'), mimetype: 'image/png' }
  const first = new ImageCache(a, directory, 2)
  first.put('owner', 'legacy', [image, image])
  const rows = a.prepare('SELECT position,file FROM image_cache ORDER BY position').all()
  for (const { position, file } of rows) {
    const old = 'legacy-' + position + '.png'
    renameSync(join(directory, file), join(directory, old))
    a.prepare('UPDATE image_cache SET file=? WHERE position=?').run(old, position)
  }
  new ImageCache(b, directory, 2).put('owner', 'b', [image])
  assert.deepEqual(first.get('owner', 'legacy', 1)?.data, image.data)
  const restored = new ImageCache(a, directory, 2)
  restored.put('owner', 'a', [image])
  assert.equal(existsSync(join(directory, 'legacy-0.png')), false)
  assert.deepEqual(restored.get('owner', 'legacy', 1)?.data, image.data)
  restored.remove('owner', ['legacy'])
  assert.equal(existsSync(join(directory, 'legacy-1.png')), false)
  const filename = a.prepare('SELECT file FROM image_cache WHERE send_id=?').get('a').file
  const orphan = filename.replace(/-[0-9a-f-]{36}\.png$/, '-00000000-0000-4000-8000-000000000001.png')
  assert.notEqual(orphan, filename)
  writeFileSync(join(directory, orphan), image.data)
  const other = new ImageCache(b, directory, 2)
  assert.equal(existsSync(join(directory, orphan)), true)
  assert.deepEqual(other.get('owner', 'b', 0)?.data, image.data)
  assert.deepEqual(new ImageCache(a, directory, 2).get('owner', 'a', 0)?.data, image.data)
  assert.equal(existsSync(join(directory, orphan)), false)
  assert.deepEqual(other.get('owner', 'b', 0)?.data, image.data)
})

test('cache de reenvio • uma escrita parcial e uma reversão SQLite preservam a imagem anterior', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'whatsapp-image-rollback-'))
  const db = new DatabaseSync(':memory:')
  const { ImageCache } = await import('../dist/image-cache.js')
  t.after(() => { db.close(); rmSync(dir, { recursive: true, force: true }) })
  const cache = new ImageCache(db, dir, 10)
  const image = text => ({ data: Buffer.from(text), mimetype: 'image/png' })
  const old = image('imagem anterior')
  const replacement = image('imagem nova completa')
  cache.put('owner', 'send', [old])
  const files = readdirSync(dir)
  const write = fs.writeFileSync
  const partial = t.mock.method(fs, 'writeFileSync', (file, data, options) => {
    write(file, data.subarray(0, 3), options)
    throw Object.assign(new Error('Escrita parcial simulada'), { code: 'ENOSPC' })
  })
  syncBuiltinESMExports()
  try { assert.throws(() => cache.put('owner', 'send', [replacement]), { code: 'ENOSPC' }) }
  finally { partial.mock.restore(); syncBuiltinESMExports() }
  assert.equal(partial.mock.callCount(), 1)
  assert.deepEqual(readdirSync(dir), files)
  assert.deepEqual(cache.get('owner', 'send', 0), old)
  db.exec(`CREATE TRIGGER reject_second_image BEFORE INSERT ON image_cache
    WHEN NEW.position=1 BEGIN SELECT RAISE(ABORT, 'reversão simulada'); END`)
  assert.throws(() => cache.put('owner', 'send', [replacement, replacement]), /reversão simulada/)
  assert.deepEqual(readdirSync(dir), files)
  assert.deepEqual(cache.get('owner', 'send', 0), old)
  db.exec('DROP TRIGGER reject_second_image')
  cache.put('owner', 'send', [replacement])
  assert.deepEqual(cache.get('owner', 'send', 0), replacement)
  assert.equal(readdirSync(dir).length, 1)
})

test('o arranque falhado liberta a fila e os bloqueios para nova tentativa', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'whatsapp-failed-start-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const wa = new WhatsApp(join(dir, 'session.sqlite'), () => { throw new Error('socket inesperado') })
  const channels = join(dir, 'channels.sqlite')
  const chat = join(dir, 'chat.sqlite')
  const listeners = () => wa.session.eventNames().map(event => [event, wa.session.listenerCount(event)])
  const before = listeners()
  const lock = new DatabaseSync(chat + '.instance.sqlite')
  lock.exec('BEGIN EXCLUSIVE')
  try {
    await assert.rejects(buildApp(wa, token, channels, testSettings(), false, chat), /Outra instância/)
  } finally { lock.close() }
  assert.deepEqual(listeners(), before)
  const media = join(dir, 'chat-media')
  writeFileSync(media, '')
  await assert.rejects(buildApp(wa, token, channels, testSettings(), false, chat), { code: 'EEXIST' })
  assert.deepEqual(listeners(), before)
  rmSync(media)
  const app = await buildApp(wa, token, channels, testSettings(), false, chat)
  try { assert.equal((await app.inject('/health/live')).statusCode, 200) }
  finally { await app.close() }
})

test('estimativa • GET e POST rejeitam datas passadas ou iguais ao instante atual', async t => {
  const { app, socket, get, sent } = await setup(t)
  socket.open()
  const now = Date.UTC(2030, 0, 10)
  t.mock.timers.enable({ apis: ['Date'], now })
  const post = schedule => app.inject({ method: 'POST', url: '/api/queues/estimate', headers,
    payload: { recipients: [phone], channelIds: [], direct: true, ...schedule } })
  const future = new Date(now + 60000).toISOString()
  for (const ms of [now - 1000, now]) {
    const scheduledAt = new Date(ms).toISOString()
    const responses = await Promise.all([
      get('/api/queues/estimate?total=1&scheduledAt=' + scheduledAt),
      post({ scheduledAt }), post({ scheduledAts: [future, scheduledAt] })
    ])
    assert.deepEqual(responses.map(r => r.statusCode), [400, 400, 400])
    for (const response of responses) assert.match(response.json().error, /futuro/)
  }
  assert.equal((await post({})).json().nextAt, new Date(now).toISOString())
  assert.equal((await post({ scheduledAt: future })).json().nextAt, future)
  assert.deepEqual(sent, [])
})

test('cache • aplica o limite reduzido no arranque sem esperar por um novo envio', async t => {
  const { app, wa, path, socket, send, get } = await setup(t, { imageCacheLimit: 3 })
  socket.open()
  const { url } = await sampleImage('png')
  await send({ to: phone, images: [url, url, url] })
  const { sendId } = (await get('/api/history')).json().items[0]
  await app.close()
  const restored = await buildApp(wa, token, path, { ...testSettings(), imageCacheLimit: 1 })
  t.after(() => restored.close())
  const history = (await restored.inject({ url: '/api/history', headers })).json().items[0]
  assert.equal(history.imageCount, 3)
  assert.deepEqual(history.cachedImages, [{ position: 2, mimetype: 'image/png' }])
  assert.equal(readdirSync(join(dirname(path), 'image-cache')).length, 1)
  const read = position => restored.inject({ url: '/api/history/' + sendId + '/images/' + position, headers })
  assert.equal((await read(0)).statusCode, 404)
  assert.equal((await read(2)).json().image, url)
})

test('cache • ficheiros ausentes não ocupam vagas após reiniciar', async t => {
  const { ImageCache } = await import('../dist/image-cache.js')
  const dir = mkdtempSync(join(tmpdir(), 'whatsapp-images-test-'))
  const db = new DatabaseSync(':memory:')
  t.after(() => { db.close(); rmSync(dir, { recursive: true, force: true }) })
  const image = { data: Buffer.from('imagem'), mimetype: 'image/png' }
  const cache = new ImageCache(db, dir, 2)
  cache.put('A', 'album', [image, image])
  rmSync(join(dir, db.prepare('SELECT file FROM image_cache WHERE position=1').get().file))
  const restored = new ImageCache(db, dir, 2)
  assert.deepEqual(restored.list('A', 'album').map(row => row.position), [0])
  restored.put('A', 'new', [image])
  assert.deepEqual(restored.get('A', 'album', 0)?.data, image.data)
})

for (const limit of ['capacity', 'batchSize']) {
  test('canal • substituir o único membro no limite de ' + limit + ' preserva o agendamento', async t => {
    const { app, socket, get, sent } = await setup(t, { [limit]: 1 })
    socket.open()
    const { post } = blockRequests(app)
    const name = 'Equipa'
    const { id } = (await post('channels', { name, recipients: [phone] })).json()
    const scheduledAt = new Date(Date.now() + 3600000).toISOString()
    const image = (await sampleImage('png')).url
    const { sendId } = (await post('channels/' + id + '/send', { message, image, scheduledAt })).json()
    await putControl(app, 'history/' + sendId + '/control', { action: 'pause' })
    const save = recipients => call(app, 'PUT', '/' + id, { name, recipients })
    const changed = await save([groupId])
    assert.equal(changed.statusCode, 200, changed.body)
    assert.equal((await save([groupId, phone])).statusCode, limit === 'capacity' ? 429 : 400)
    assert.deepEqual((await get('/api/channels/' + id)).json().recipients, [groupId])
    const draft = (await get('/api/history/' + sendId + '/schedule')).json()
    assert.deepEqual(draft.recipients, [groupId])
    assert.deepEqual(draft.images, [image])
    assert.equal(draft.scheduledAt, scheduledAt)
    assert.equal((await get('/api/queues')).json().items[0].paused, true)
    assert.deepEqual(sent, [])
  })
}

test('canal • retira a imagem da cache quando desaparece o último destino em espera', async t => {
  const { app, socket, get, sent, path } = await setup(t, { interval: 60000 })
  socket.open()
  const { post } = blockRequests(app)
  await post('messages/send', { to: phone, message })
  const name = 'Equipa'
  const { id } = (await post('channels', { name, recipients: [phone] })).json()
  const image = (await sampleImage('png')).url
  const { sendId } = (await post('channels/' + id + '/send', { image })).json()
  const read = () => get('/api/history/' + sendId + '/images/0')
  assert.equal((await read()).statusCode, 200)
  const db = new DatabaseSync(path)
  t.after(() => db.close())
  db.exec(`CREATE TRIGGER fail_cache BEFORE DELETE ON image_cache
    BEGIN SELECT RAISE(ABORT, 'cache unavailable'); END`)
  const replace = () => call(app, 'PUT', '/' + id, { name, recipients: [groupId] })
  assert.equal((await replace()).statusCode, 503)
  assert.deepEqual((await get('/api/channels/' + id)).json().recipients, [phone])
  assert.equal((await read()).statusCode, 200)
  db.exec('DROP TRIGGER fail_cache')
  assert.equal((await replace()).statusCode, 200)
  assert.equal((await get('/api/channels/' + id + '/sends/' + sendId)).statusCode, 404)
  assert.equal((await read()).statusCode, 404)
  assert.deepEqual(readdirSync(join(dirname(path), 'image-cache')), [])
  assert.equal(sent.length, 1)
})

test('canal • uma segunda origem mantém a vaga ocupada ao substituir um membro', async t => {
  const { app, socket, get } = await setup(t, { capacity: 1 })
  socket.open()
  const { post } = blockRequests(app)
  const create = async name => (await post('channels', { name, recipients: [phone] })).json().id
  const id = await create('A')
  const selection = { recipients: [], channelIds: [id, await create('B')] }
  const { version } = (await post('messages/batch/preview', selection)).json()
  const scheduledAt = new Date(Date.now() + 3600000).toISOString()
  const { sendId } = (await post('messages/batch', { ...selection, version, message, scheduledAt })).json()
  const update = await call(app, 'PUT', '/' + id, { name: 'A', recipients: [groupId] })
  assert.equal(update.statusCode, 429)
  assert.deepEqual((await get('/api/channels/' + id)).json().recipients, [phone])
  assert.deepEqual((await get('/api/history/' + sendId + '/schedule')).json().recipients, [phone])
})

test('painel • expira a sessão no limite exato sem interromper o acesso REST', async t => {
  const { app, socket, get } = await setup(t)
  socket.open()
  const login = await app.inject({ method: 'POST', url: '/auth/session', headers })
  const { token, expiresAt } = login.json()
  const read = () => app.inject({ url: '/api/status', headers: { authorization: 'Panel ' + token } })
  t.mock.timers.enable({ apis: ['Date'], now: expiresAt - 1 })
  assert.equal((await read()).statusCode, 200)
  t.mock.timers.tick(1)
  assert.equal((await read()).statusCode, 401)
  assert.equal((await get('/api/status')).statusCode, 200)
})

test('OpenAPI • todas as operações documentadas exigem autenticação salvo as sondas de saúde', async t => {
  const { app, sent } = await setup(t)
  const { paths } = JSON.parse(readFileSync(new URL('../docs/openapi.json', import.meta.url), 'utf8'))
  let index = 0
  for (const [path, methods] of Object.entries(paths)) {
    const url = path.replace(/\{[^}]+\}/g, 'example')
    for (const verb of Object.keys(methods)) {
      const method = verb.toUpperCase()
      const probe = method === 'GET' && ['/health/live', '/health/ready'].includes(path)
      const response = await app.inject({ method, url, remoteAddress: '192.0.2.' + ++index })
      assert.equal(response.statusCode, probe ? 200 : 401, method + ' ' + path)
      assert.equal(response.headers['cache-control'], 'no-store')
      if (probe) assert.deepEqual(response.json(), { ok: true })
    }
  }
  assert.equal(index, 87)
  assert.deepEqual(sent, [])
})

test('editar agendamento • uma falha ao repor a cache nunca recupera a imagem anterior', async t => {
  const { app, socket, path, get } = await setup(t)
  socket.open()
  const { post } = blockRequests(app)
  const scheduledAt = new Date(Date.now() + 3600000).toISOString()
  const original = (await sampleImage('png')).url
  const replacement = (await sampleImage('jpeg')).url
  const { sendId } = (await post('messages/async', { to: phone, scheduledAt, image: original })).json()
  const url = '/api/history/' + sendId
  assert.equal((await get(url + '/images/0')).json().image, original)
  const { revision } = (await get(url + '/schedule')).json()
  const db = new DatabaseSync(path)
  t.after(() => db.close())
  db.exec(`CREATE TRIGGER cache_full BEFORE INSERT ON image_cache
    BEGIN SELECT RAISE(ABORT, 'cache full'); END`)
  const result = await putControl(app, 'history/' + sendId + '/schedule', { revision, scheduledAt, image: replacement })
  assert.equal(result.statusCode, 200)
  assert.deepEqual((await get(url + '/schedule')).json().images, [replacement])
  assert.equal((await get(url + '/images/0')).statusCode, 404)
  assert.deepEqual((await get('/api/history')).json().items[0].cachedImages, [])
  assert.deepEqual(readdirSync(join(dirname(path), 'image-cache')), [])
})

test('OpenAPI • exporta esquemas 3.0 portáteis sem alterar a validação Unicode do servidor', async t => {
  const { get, send, socket, sent } = await setup(t)
  socket.open()
  const spec = (await get('/docs/json')).json()
  function check(node) {
    if (!node || typeof node !== 'object') return
    if (Array.isArray(node.required)) assert.ok(node.required.length > 0)
    if (node.type === 'string') {
      assert.equal(node.examples, undefined)
      if (node.pattern) assert.doesNotMatch(node.pattern, /\\p\{/)
    }
    for (const value of Object.values(node)) check(value)
  }
  check(spec)
  const schema = spec.paths['/api/messages/send'].post.requestBody.content['application/json'].schema
  const fields = schema.oneOf[0].properties
  assert.equal(fields.message.example, 'Olá!')
  assert.equal(fields.to.example, phone)
  assert.ok(new RegExp(fields.message.pattern).test('مرحبا'))
  assert.match(fields.message['x-pattern-unicode'], /Default_Ignorable_Code_Point/)
  assert.equal(spec.paths['/api/chat/conversations/{jid}/typing'].post.requestBody.required, false)
  const reference = readFileSync(new URL('../docs/referencia-http.md', import.meta.url), 'utf8')
  assert.match(reference, /\| `delivery\.headers\[\]\.name` \| texto \| Sim \| Nome do cabeçalho personalizado enviado ao recetor\./)
  assert.doesNotMatch(reference, /\| `delivery\.headers\[\]\.name` \|[^\n]*Para placeholders/)
  assert.equal((await send({ to: phone, message: '\u200b' })).statusCode, 400)
  assert.deepEqual(sent, [])
})

test('editar agendamento • aplica a personalização explícita quando o texto é igual', async t => {
  const { app, socket, get, path } = await setup(t)
  socket.open()
  const text = 'Olá {nome}'
  const scheduledAt = new Date(Date.now() + 3600000).toISOString()
  const initial = await app.inject({ method: 'POST', url: '/api/messages/async', headers,
    payload: { to: phone, message: text, scheduledAt } })
  assert.equal(initial.statusCode, 202)
  const { sendId } = initial.json()
  const url = '/api/history/' + sendId + '/schedule'
  const draft = async () => (await get(url)).json()
  const first = await draft()
  const db = new DatabaseSync(path)
  t.after(() => db.close())
  const saved = () => db.prepare('SELECT personalization FROM direct_sends WHERE id=?').get(sendId).personalization
  const edit = payload => app.inject({ method: 'PUT', url, headers, payload: { message: text, scheduledAt, ...payload } })
  assert.equal(saved(), null)
  const enabled = await edit({ revision: first.revision, resolvePlaceholders: true, locale: 'en', timeZone: 'UTC' })
  assert.equal(enabled.statusCode, 200, enabled.body)
  assert.equal(JSON.parse(saved() ?? '{}').locale, 'en')
  const second = await draft()
  assert.notEqual(second.revision, first.revision)
  assert.equal((await edit({ revision: second.revision })).statusCode, 200)
  assert.equal(JSON.parse(saved()).locale, 'en')
  const disabled = await edit({ revision: (await draft()).revision, resolvePlaceholders: false })
  assert.equal(disabled.statusCode, 200, disabled.body)
  assert.equal(saved(), null)
})

test('placeholders • a pesquisa filtra também os registos personalizados', async t => {
  const { app, socket, get } = await setup(t)
  socket.open()
  const created = await app.inject({ method: 'POST', url: '/api/placeholders', headers,
    payload: { name: 'empresa', value: 'Minha Empresa' } })
  assert.equal(created.statusCode, 201, created.body)
  const missing = (await get('/api/placeholders?q=inexistente')).json()
  assert.deepEqual(missing.custom, [])
  assert.equal(missing.automatic.length, 13)
  const found = (await get('/api/placeholders?q=empresa')).json()
  assert.deepEqual(found.custom.map(row => row.name), ['empresa'])
  const braces = (await get('/api/placeholders?q=%7Bempresa%7D')).json()
  assert.deepEqual(braces.custom.map(row => row.name), ['empresa'])
})


test('REST • aceita a chave de API apenas pelo cabeçalho X-API-Key', async t => {
  const { app } = await setup(t)
  const read = headers => app.inject({ url: '/api/status', headers })
  assert.equal((await read({ 'X-API-Key': token })).statusCode, 200)
  assert.equal((await read({ 'x-api-key': token + 'x' })).statusCode, 401)
  assert.equal((await read({ 'x-api-key': [token, token] })).statusCode, 401)
  assert.equal((await read({ authorization: 'Bearer ' + token })).statusCode, 401)
})

const factoryReset = '/auth/factory-reset'
async function panelHeaders(app, key = token) {
  const login = await app.inject({ method: 'POST', url: '/auth/session', headers: { 'x-api-key': key } })
  assert.equal(login.statusCode, 200)
  return { authorization: 'Panel ' + login.json().token }
}

test('reposição de fábrica • exige sessão e chave da instalação mesmo sem WhatsApp', async t => {
  const { app, sockets, socket, get } = await setup(t)
  socket.update({ qr: 'offline' })
  const panel = await panelHeaders(app)
  const wrongToken = 'panel-example'
  const saved = await app.inject({ method: 'PUT', url: '/auth/settings', headers: panel,
    payload: { apiKey: { enabled: false }, basic: { enabled: false } } })
  assert.equal(saved.statusCode, 200)
  const login = await app.inject({ method: 'POST', url: '/auth/session' })
  assert.equal(login.statusCode, 200)
  const current = { authorization: 'Panel ' + login.json().token }
  const reset = (headers, apiToken = token) => app.inject({ method: 'POST', url: factoryReset, headers, payload: { apiToken } })
  assert.equal((await reset(headers)).statusCode, 401)
  assert.equal((await reset(panel)).statusCode, 401)
  assert.equal((await reset(current, wrongToken)).statusCode, 403)
  assert.deepEqual((await get('/auth/methods')).json().methods, [])
  assert.equal(sockets.length, 1)
  assert.equal((await reset(current)).statusCode, 204)
  assert.equal(socket.loggedOut, undefined)
  assert.equal(socket.destroyed, true)
  assert.equal((await reset(current)).statusCode, 401)
  assert.deepEqual((await get('/auth/methods')).json().methods, ['apiToken'])
  const fresh = await panelHeaders(app)
  assert.deepEqual((await app.inject({ url: '/auth/settings', headers: fresh })).json().apiKey,
    { enabled: true, configured: true })
  sockets[1].update({ qr: 'new-test-qr' })
  assert.match((await get('/api/qrcode')).json().qrcode, /^data:image\/png/)
})

test('reposição de fábrica • suspende trabalho, exclui pedidos simultâneos e elimina dados mesmo se o logout remoto falhar', async t => {
  const { wa, app, path, socket, sockets, get, sent } = await setup(t, {}, true)
  socket.open()
  const directory = dirname(path)
  const chat = join(directory, 'chat.sqlite')
  const media = join(directory, 'chat-media', 'a'.repeat(64))
  const other = join(directory, 'image-cache', 'other.png')
  const old = join(directory, 'image-cache', 'old.png')
  const key = chat + '.webhook-key'
  const recovery = join(directory, '.chat-recovery-example.json')
  for (const file of [media, other, old, key, recovery]) writeFileSync(file, 'fixture')
  const db = new DatabaseSync(path)
  db.exec("INSERT INTO image_cache(owner,send_id,position,mimetype,file) VALUES('a','1',0,'image/png','old.png')")
  db.close()
  const messages = new DatabaseSync(chat)
  messages.exec("INSERT INTO chat_webhook_settings VALUES('example','https://example.invalid/',1,NULL)")
  messages.prepare("INSERT INTO chat_webhook_queue VALUES('id','example','{}',0,?,?,NULL)").run(Date.now() + 60000, Date.now() + 120000)
  messages.close()
  const scheduledAt = new Date(Date.now() + 600000).toISOString()
  const schedule = { method: 'POST', url: '/api/messages/async', headers, payload: { to: phone, message, scheduledAt } }
  assert.equal((await app.inject(schedule)).statusCode, 202)
  const current = await panelHeaders(app)
  const reset = () => app.inject({ method: 'POST', url: factoryReset, headers: current, payload: { apiToken: token } })
  const started = Promise.withResolvers()
  const gate = Promise.withResolvers()
  socket.logout = async () => { started.resolve(); await gate.promise; throw new Error('offline') }
  const first = reset().then(response => response.statusCode)
  assert.equal(await Promise.race([started.promise, first]), undefined)
  try {
    assert.equal((await reset()).statusCode, 409)
    assert.equal((await app.inject(schedule)).statusCode, 503)
    assert.equal((await get('/health/ready')).statusCode, 503)
    assert.ok(existsSync(path + '.factory-reset'))
  } finally { gate.resolve() }
  assert.equal(await first, 204)
  assert.ok(existsSync(other))
  for (const file of [media, old, key, recovery, path + '.factory-reset']) assert.ok(!existsSync(file))
  assert.equal((await get('/health/ready')).statusCode, 200)
  assert.equal(sockets[1].user, undefined)
  sockets[1].open()
  assert.equal((await get('/api/queue')).json().pending, 0)
  assert.equal((await get('/api/chat/webhook')).json().enabled, false)
  await app.close()
  await wa.stop()
  const restored = await buildApp(wa, token, path, testSettings(), false, chat)
  try {
    await wa.start()
    sockets.at(-1).open()
    assert.equal((await restored.inject({ url: '/api/queue', headers })).json().pending, 0)
    const clean = new DatabaseSync(chat)
    assert.equal(clean.prepare('SELECT count(*) AS n FROM chat_webhook_queue').get().n, 0)
    clean.close()
    assert.deepEqual(sent, [])
  } finally { await restored.close() }
})

test('reposição de fábrica • retoma antes de abrir sessão ou iniciar serviços', async t => {
  const { wa, app, path, socket, sockets } = await setup(t, {}, true)
  socket.open()
  await app.close()
  await wa.stop()
  const marker = path + '.factory-reset'
  writeFileSync(marker, '')
  const db = new DatabaseSync(path)
  db.exec('INSERT INTO panel_access_settings VALUES(1)')
  db.close()
  const restored = await buildApp(wa, token, path, testSettings(), false, join(dirname(path), 'chat.sqlite'))
  try {
    await wa.start()
    assert.deepEqual((await restored.inject('/auth/methods')).json().methods, ['apiToken'])
    assert.equal(sockets.at(-1).user, undefined)
    assert.equal(existsSync(marker), false)
  } finally { await restored.close() }
})

test('reposição de fábrica • confirmação tardia de envio não recria conversas', async t => {
  const { app, path, socket } = await setup(t, {}, true)
  socket.open()
  const started = Promise.withResolvers()
  const delivery = Promise.withResolvers()
  socket.sendMessage = () => { started.resolve(); return delivery.promise }
  const request = await app.inject({ method: 'POST', url: '/api/messages/async', headers, payload: { to: phone, message } })
  assert.equal(request.statusCode, 202)
  await started.promise
  const result = await app.inject({ method: 'POST', url: factoryReset, headers: await panelHeaders(app), payload: { apiToken: token } })
  assert.equal(result.statusCode, 204)
  assert.ok(socket.loggedOut)
  delivery.resolve({ key: { id: 'late' } })
  await setImmediate()
  const db = new DatabaseSync(join(dirname(path), 'chat.sqlite'))
  try {
    assert.equal(db.prepare('SELECT count(*) AS n FROM chat_messages').get().n, 0)
  } finally { db.close() }
})

test('reposição de fábrica • limpa só a cache da instalação numa diretoria partilhada com ligação simbólica', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'shared-reset-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const cache = join(dir, 'cache')
  fs.symlinkSync(dir, cache, 'dir')
  const { app, path } = await setup(t, { imageCacheDirectory: cache })
  const db = new DatabaseSync(path)
  const { namespace } = db.prepare('SELECT namespace FROM image_cache_identity').get()
  db.close()
  const owned = join(dir, namespace + '-file.png')
  const other = join(dir, 'other.png')
  for (const file of [owned, other]) writeFileSync(file, 'fixture')
  const response = await app.inject({ method: 'POST', url: factoryReset, headers: await panelHeaders(app),
    payload: { apiToken: token } })
  assert.equal(response.statusCode, 204)
  assert.ok(!existsSync(owned))
  assert.ok(existsSync(other))
})

test('reposição de fábrica • o limite de tentativas não impede Desconectar', async t => {
  const { app, socket } = await setup(t, { logout: 1 })
  socket.open()
  const wrong = { method: 'POST', url: factoryReset, headers: await panelHeaders(app), payload: { apiToken: 'wrong' } }
  assert.equal((await app.inject(wrong)).statusCode, 403)
  assert.equal((await app.inject(wrong)).statusCode, 429)
  assert.equal((await app.inject({ method: 'POST', url: '/api/logout', headers })).statusCode, 200)
})

test('reposição de fábrica • uma reconexão em curso que falhe não impede a limpeza local', async t => {
  const { app, wa, path, sockets, socket } = await setup(t)
  socket.open()
  const headers = await panelHeaders(app)
  const destroy = Promise.withResolvers()
  socket.destroy = () => destroy.promise
  const makeSocket = wa.makeSocket
  wa.makeSocket = options => {
    wa.makeSocket = makeSocket
    throw new Error('falha simulada')
  }
  const reconnect = assert.rejects(wa.reconnect(), /falha simulada/)
  const reset = app.inject({ method: 'POST', url: factoryReset, headers, payload: { apiToken: token } }).then(r => r.statusCode)
  const until = Date.now() + 2000
  while (!existsSync(path + '.factory-reset') && Date.now() < until) await setImmediate()
  destroy.resolve()
  assert.ok(existsSync(path + '.factory-reset'))
  await reconnect
  assert.equal(await reset, 204)
  assert.equal(sockets.at(-1).user, undefined)
  assert.ok(!existsSync(path + '.factory-reset'))
})


test('chave da API • exige sessão autenticada e persiste a troca para painel, REST e reposição', async t => {
  let env
  const save = (previous, next) => saveApiTokenFile(env, previous, next)
  const { app, path, wa } = await setup(t, {}, false, save)
  env = join(dirname(path), '.env')
  writeFileSync(env, 'PORT=3000\r\nexport API_TOKEN="' + token + '" # configuração\r\n')
  const request = (method, url, headers, payload) => app.inject({ method, url, headers, payload })
  const panel = await panelHeaders(app)
  const next = 'nova-chave-ficticia-de-teste-1234567890'
  assert.equal((await request('GET', '/auth/api-token', headers)).statusCode, 401)
  const current = await request('GET', '/auth/api-token', panel)
  assert.equal(current.headers['cache-control'], 'no-store')
  assert.equal(current.json().apiToken, token)
  assert.equal((await request('PUT', '/auth/api-token', panel, { apiToken: 'curta' })).statusCode, 400)
  const address = await app.listen({ port: 0, host: '127.0.0.1' })
  const stream = await fetch(address + '/api/chat/events', { headers, signal: AbortSignal.timeout(6000) })
  assert.equal(stream.status, 200)
  const reader = stream.body.getReader()
  t.after(() => reader.cancel().catch(() => {}))
  assert.match(Buffer.from((await reader.read()).value).toString(), /connected/)
  const editedElsewhere = 'PORT=3001\nAPI_TOKEN=' + next + '\n'
  const original = readFileSync(env, 'utf8')
  writeFileSync(env, editedElsewhere)
  assert.equal((await request('PUT', '/auth/api-token', panel, { apiToken: next })).statusCode, 503)
  assert.equal(readFileSync(env, 'utf8'), editedElsewhere)
  assert.equal((await request('GET', '/auth/api-token', panel)).json().apiToken, token)
  writeFileSync(env, original)
  assert.equal((await request('PUT', '/auth/api-token', panel, { apiToken: next })).json().changed, true)
  assert.equal(readFileSync(env, 'utf8'), 'PORT=3000\r\nexport API_TOKEN=' + next + ' # configuração\r\n')
  assert.equal((await request('GET', '/auth/api-token', panel)).statusCode, 401)
  assert.equal((await request('GET', '/api/status', headers)).statusCode, 401)
  assert.equal((await request('GET', '/api/status', { 'x-api-key': next })).statusCode, 200)
  assert.equal((await reader.read()).done, true)
  const newStream = await fetch(address + '/api/chat/events', {
    headers: { 'x-api-key': next }, signal: AbortSignal.timeout(6000)
  })
  assert.equal(newStream.status, 200)
  await newStream.body.cancel()
  const rotated = await panelHeaders(app, next)
  assert.equal((await request('POST', '/auth/factory-reset', rotated, { apiToken: next })).statusCode, 204)
  await panelHeaders(app, next)
  await app.close()
  const restored = await buildApp(wa, next, path, testSettings(), false, ':memory:', save)
  try {
    assert.equal((await restored.inject({ url: '/api/status', headers: { 'x-api-key': next } })).statusCode, 200)
  } finally { await restored.close() }
})

test('autorização • confirma a chave após validar o corpo e a sessão antes de repetir escritas', async t => {
  const { app, sockets, path } = await setup(t, {}, false, () => {})
  const bodyReceived = Promise.withResolvers()
  const resume = Promise.withResolvers()
  const validatedPanel = Promise.withResolvers()
  app.addHook('preValidation', async req => {
    if (req.url === '/api/favorites' && req.headers['x-api-key'] === token) {
      bodyReceived.resolve()
      await resume.promise
    }
  })
  app.addHook('preHandler', async req => {
    if (req.url === '/api/favorites' && req.headers.authorization) validatedPanel.resolve()
  })
  sockets[0].open()
  const panel = await panelHeaders(app)
  const next = 'nova-chave-ficticia-de-teste-1234567890'
  const favorite = (headers) => app.inject({
    method: 'PUT', url: '/api/favorites', headers, payload: { type: 'person', id: phone, favorite: true }
  })
  const pending = favorite(headers)
  try {
    await bodyReceived.promise
    assert.equal((await app.inject({ method: 'PUT', url: '/auth/api-token', headers: panel,
      payload: { apiToken: next } })).statusCode, 200)
  } finally { resume.resolve() }
  assert.equal((await pending).statusCode, 401)

  const currentPanel = await panelHeaders(app, next)
  const db = new DatabaseSync(path)
  db.exec('BEGIN IMMEDIATE')
  let waiting
  try {
    waiting = favorite(currentPanel)
    await validatedPanel.promise
    await setImmediate()
    assert.equal((await app.inject({ method: 'DELETE', url: '/auth/session', headers: currentPanel })).statusCode, 204)
  } finally {
    db.exec('ROLLBACK')
    db.close()
  }
  assert.equal((await waiting).statusCode, 401)
  const currentKey = { 'x-api-key': next }
  const get = () => app.inject({ url: '/api/favorites', headers: currentKey })
  assert.deepEqual((await get()).json(), [])
  assert.equal((await favorite(currentKey)).statusCode, 200)
  assert.equal((await get()).json().length, 1)
})

test('chave da API • painel aberto não dá acesso à chave nem permite criar credenciais sem prova', async t => {
  const { app } = await setup(t, {}, false, () => assert.fail('não deve gravar'))
  const panel = await panelHeaders(app)
  const request = (method, url, headers, payload) => app.inject({ method, url, headers, payload })
  const apiKey = { enabled: false }
  const basic = { enabled: true, username: 'exemplo', secret: 'senha-ficticia' }
  assert.equal((await request('PUT', '/auth/settings', panel, { apiKey: { enabled: true }, basic })).statusCode, 200)
  const loginBasic = await request('POST', '/auth/session', {
    authorization: 'Basic ' + Buffer.from(basic.username + ':' + basic.secret).toString('base64')
  })
  assert.equal(loginBasic.statusCode, 200)
  const authenticated = { authorization: 'Panel ' + loginBasic.json().token }
  assert.equal((await request('PUT', '/auth/settings', authenticated, { apiKey, basic: { enabled: false } })).statusCode, 200)
  const login = await request('POST', '/auth/session')
  const anonymous = { authorization: 'Panel ' + login.json().token }
  assert.equal((await request('GET', '/auth/api-token', anonymous)).statusCode, 403)
  assert.equal((await request('PUT', '/auth/api-token', anonymous, { apiToken: 'nova-chave-ficticia-de-teste-1234567890' })).statusCode, 403)
  const save = payload => request('PUT', '/auth/settings', anonymous, payload)
  assert.equal((await save({ apiKey, basic: { enabled: false } })).json().changed, false)
  assert.equal((await save({ apiKey, basic: { enabled: true } })).statusCode, 403)
  assert.equal((await save({ apiKey: { enabled: true }, basic: { enabled: false } })).statusCode, 403)
  assert.equal((await save({ apiKey, basic })).statusCode, 403)
  assert.equal((await save({ apiKey, basic: { enabled: true }, currentApiToken: 'chave-ficticia-incorreta' })).statusCode, 403)
  assert.equal((await save({ apiKey, basic: { enabled: true }, currentApiToken: token })).statusCode, 200)
  assert.equal((await request('GET', '/auth/settings', anonymous)).statusCode, 401)
})

test('armazenamento • exige sessão do painel, funciona sem associação e oculta dados e erros locais', async t => {
  const { app, wa, path } = await setup(t, {}, true)
  const url = '/auth/storage'
  assert.equal(wa.getStatus().paired, false)
  assert.equal((await app.inject(url)).statusCode, 401)
  assert.equal((await app.inject({ url, headers })).statusCode, 401)
  const login = await app.inject({ method: 'POST', url: '/auth/session', headers })
  const panel = { authorization: 'Panel ' + login.json().token }
  const read = () => app.inject({ url, headers: panel })
  const privateDir = join(dirname(path), 'private-contact')
  fs.mkdirSync(privateDir)
  writeFileSync(join(privateDir, phone), 'private-message')
  const result = await read()
  assert.equal(result.statusCode, 200)
  assert.equal(result.headers['cache-control'], 'no-store')
  assert.ok(result.json().applicationBytes > 0)
  for (const value of [phone, token, login.json().token, dirname(path), 'private-contact', 'private-message', 'sqlite']) {
    assert.ok(!result.body.includes(value))
  }
  if (process.platform !== 'win32' && process.getuid() !== 0) {
    fs.chmodSync(privateDir, 0)
    try {
      const error = await read()
      assert.equal(error.statusCode, 503)
      assert.equal(error.json().errorKey, 'storageUnavailable')
      assert.doesNotMatch(error.body, /private-contact|EACCES|whatsapp-test/)
    } finally { fs.chmodSync(privateDir, 0o700) }
    assert.equal((await read()).statusCode, 200)
  }
})

test('limpeza de armazenamento • mantém sessão, chaves e acesso Basic, elimina dados e bloqueia pedidos simultâneos', async t => {
  const { app, wa, path, socket, sockets, get, sent } = await setup(t, { uiAuthRecovery: false }, true)
  socket.open()
  const sessionId = wa.account().sessionId
  const basic = { enabled: true, username: 'exemplo', secret: 'senha-ficticia-de-teste' }
  const login = server => server.inject({ method: 'POST', url: '/auth/session', headers: {
    authorization: 'Basic ' + Buffer.from(basic.username + ':' + basic.secret).toString('base64')
  } })
  const saved = await app.inject({ method: 'PUT', url: '/auth/settings', headers: await panelHeaders(app),
    payload: { basic, apiKey: { enabled: false } } })
  assert.equal(saved.statusCode, 200)
  const panel = { authorization: 'Panel ' + (await login(app)).json().token }
  const dir = dirname(path)
  const media = join(dir, 'chat-media', 'a'.repeat(64))
  const image = join(dir, 'image-cache', 'fixture.jpg')
  const other = join(dir, 'image-cache', 'other.jpg')
  const chat = join(dir, 'chat.sqlite')
  for (const file of [media, image, other, chat + '.webhook-key']) writeFileSync(file, 'fixture')
  const db = new DatabaseSync(path)
  db.exec(`INSERT INTO image_cache(owner,send_id,position,mimetype,file) VALUES('a','1',0,'image/jpeg','fixture.jpg');
    INSERT INTO channels(id,owner,name,created_at,updated_at) VALUES('id','another','channel','1','1');
    INSERT INTO message_templates VALUES('id','another','name','message','1','1','1')`)
  db.close()
  const session = new DatabaseSync(wa.dbPath)
  session.exec(`INSERT INTO panel_contacts(owner,id,name,phone) VALUES('a','1','name','123');
    INSERT INTO signal_keys(type,id,value) VALUES('fixture','1','test'),
      ('app-state-sync-version','critical_unblock_low','{"version":42}'),
      ('app-state-sync-version','regular','{"version":7}')`)
  session.close()
  const messages = new DatabaseSync(chat)
  messages.exec("INSERT INTO chat_webhook_settings VALUES('example','https://example.invalid/',1,NULL)")
  messages.close()
  const scheduledAt = new Date(Date.now() + 600000).toISOString()
  const schedule = { method: 'POST', url: '/api/messages/async', headers, payload: { to: phone, message, scheduledAt } }
  assert.equal((await app.inject(schedule)).statusCode, 202)
  const clear = (headers, apiToken = token) => app.inject({ method: 'POST', url: '/auth/storage/clear',
    headers, payload: { apiToken } })
  assert.equal((await clear(headers)).statusCode, 401)
  assert.equal((await clear(panel, 'wrong')).statusCode, 403)
  assert.ok(existsSync(media))
  const gate = Promise.withResolvers()
  const started = Promise.withResolvers()
  socket.destroy = async () => { started.resolve(); await gate.promise }
  const result = clear(panel).then(response => response.statusCode)
  assert.equal(await Promise.race([started.promise, result]), undefined)
  try {
    assert.ok(existsSync(path + '.storage-clear'))
    assert.ok(!existsSync(path + '.factory-reset'))
    assert.equal((await app.inject(schedule)).statusCode, 503)
    assert.equal((await app.inject({ method: 'POST', url: factoryReset, headers: panel, payload: { apiToken: token } })).statusCode, 409)
  } finally { gate.resolve() }
  assert.equal(await result, 204)
  assert.equal(socket.loggedOut, undefined)
  const versions = await sockets.at(-1).options.auth.keys.get('app-state-sync-version', ['critical_unblock_low', 'regular'])
  assert.deepEqual(versions, { regular: { version: 7 } })
  assert.equal(sockets.at(-1).user.id, me.id)
  sockets.at(-1).update({ connection: 'open' })
  assert.equal(wa.account().sessionId, sessionId)
  assert.deepEqual((await get('/auth/methods')).json().methods, ['basic'])
  assert.equal((await app.inject({ url: '/auth/storage', headers: panel })).statusCode, 200)
  assert.equal((await login(app)).statusCode, 200)
  assert.equal((await get('/api/queue')).json().pending, 0)
  assert.equal((await get('/health/ready')).statusCode, 200)
  assert.deepEqual(sent, [])
  assert.ok(existsSync(other))
  for (const file of [media, image, chat + '.webhook-key', path + '.storage-clear']) assert.ok(!existsSync(file))
  for (const [file, tables] of [[path, ['channels', 'tasks', 'message_templates', 'image_cache']],
    [chat, ['chat_webhook_settings', 'chat_messages']], [wa.dbPath, ['panel_contacts']]]) {
    const database = new DatabaseSync(file)
    try {
      for (const table of tables) assert.equal(database.prepare('SELECT count(*) AS n FROM ' + table).get().n, 0)
      if (file === wa.dbPath) assert.equal(database.prepare("SELECT value FROM signal_keys WHERE type='fixture'").get().value, 'test')
    } finally { database.close() }
  }
  await app.close()
  await wa.stop()
  // Simular uma limpeza interrompida. O arranque não pode confundi-la com uma reposição de fábrica.
  writeFileSync(path + '.storage-clear', '')
  writeFileSync(media, 'fixture')
  const restored = await buildApp(wa, token, path, testSettings(), false, chat)
  try {
    await wa.start()
    assert.equal(sockets.at(-1).user.id, me.id)
    assert.equal((await login(restored)).statusCode, 200)
    assert.deepEqual((await restored.inject('/auth/methods')).json().methods, ['basic'])
    assert.ok(!existsSync(media))
    assert.ok(!existsSync(path + '.storage-clear'))
  } finally { await restored.close() }
})

test('configuração • recusa a chave pública do exemplo Kubernetes no arranque e na rotação', async t => {
  const example = 'exemplo-ficticio-substituir-no-cluster'
  await assert.rejects(() => buildApp({}, example, ':memory:'), /API_TOKEN/)
  const { app, get } = await setup(t, {}, false, () => assert.fail('não deve guardar a chave'))
  const update = await app.inject({ method: 'PUT', url: '/auth/api-token', headers: await panelHeaders(app),
    payload: { apiToken: example } })
  assert.equal(update.statusCode, 400)
  assert.equal((await get('/api/status')).statusCode, 200)
})

test('painel • restringe operações do navegador à mesma origem e mantém clientes REST', async t => {
  const { app } = await setup(t)
  const login = site => app.inject({ method: 'POST', url: '/auth/session',
    headers: { ...headers, ...(site && { 'sec-fetch-site': site }) } })
  for (const site of ['same-site', 'cross-site']) {
    const result = await login(site)
    assert.equal(result.statusCode, 403)
    assert.equal(result.headers['cache-control'], 'no-store')
    assert.equal(result.headers['cross-origin-resource-policy'], 'same-origin')
    assert.equal(result.headers['x-frame-options'], 'DENY')
    assert.equal(result.headers['access-control-allow-origin'], undefined)
    assert.ok(!result.json().token)
  }
  for (const site of ['same-origin', undefined]) assert.equal((await login(site)).statusCode, 200)
})

test('autorização • repor a chave inicial não reativa um pedido de uma autorização anterior', async t => {
  const { app, wa } = await setup(t, {}, false, () => {})
  const next = randomBytes(32).toString('hex')
  const rotate = async (before, apiToken) => {
    const result = await app.inject({ method: 'PUT', url: '/auth/api-token',
      headers: await panelHeaders(app, before), payload: { apiToken } })
    assert.equal(result.statusCode, 200)
  }
  wa.qrcode = async () => {
    await rotate(token, next)
    await rotate(next, token)
    return { qrcode: 'valor fictício' }
  }
  const pending = await app.inject({ url: '/api/qrcode', headers })
  assert.equal(pending.statusCode, 401)
  assert.ok(!pending.body.includes('valor fictício'))
  assert.equal((await app.inject({ url: '/api/status', headers })).statusCode, 200)
})
