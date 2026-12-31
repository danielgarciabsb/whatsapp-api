// Copyright (c) 2026 https://github.com/danielgarciabsb
import { DatabaseSync } from 'node:sqlite'
import { deflateSync } from 'node:zlib'
import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter, once } from 'node:events'
import { PassThrough, Readable } from 'node:stream'
import fs, { mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, statSync } from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { createHash, randomBytes } from 'node:crypto'
import { setImmediate, setTimeout as sleep } from 'node:timers/promises'
import sharp from 'sharp'
import { proto } from '@whiskeysockets/baileys'
import { settings } from '../dist/config.js'
import { buildApp } from '../dist/api.js'
import { WhatsApp } from '../dist/whatsapp.js'
import { Contacts } from '../dist/contacts.js'

const token = randomBytes(32).toString('hex')
const auth = { 'x-api-key': token }
const phone = '351912345678'
const phoneJid = phone + '@s.whatsapp.net'
const groupId = '120363012345678901@g.us'
const me = { id: '123456789:3@s.whatsapp.net', lid: '778899:3@lid' }
const mediaStream = bytes => Readable.from([bytes])
const settingsForChat = () => ({ ...settings(), sendWindow: { ...settings().sendWindow, enabled: false } })

async function setup(t, { wireReceipts = false, webhookOrigins = [] } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'whatsapp-chat-test-'))
  const sockets = []
  const sent = []
  const modified = []
  const read = []
  const presence = []
  const nativeBlocks = new Set()
  const blockCalls = []
  let media = Buffer.from('imagem')
  const wa = new WhatsApp(join(dir, 'session.sqlite'), options => {
    const socket = {
      options, ev: new EventEmitter(),
      ...(wireReceipts ? { ws: new EventEmitter() } : {}),
      get user() { return options.auth.creds.me },
      async connect() {}, async destroy() {}, async logout() {},
      async fetchAccountReachoutTimelock() { return { isActive: false } },
      async onWhatsApp(to) { return to === phone ? [{ exists: true, jid: to + '@s.whatsapp.net' }] : [{ exists: false, jid: to + '@s.whatsapp.net' }] },
      async groupMetadata(jid) { return { id: jid, subject: 'Equipa', participants: [], announce: false, isCommunity: false } },
      async fetchBlocklist() { return [...nativeBlocks] },
      async updateBlockStatus(jid, action) {
        blockCalls.push({ jid, action })
        if (action === 'block') nativeBlocks.add(jid)
        else nativeBlocks.delete(jid)
      },
      async sendMessage(jid, content, opts) {
        sent.push({ jid, content, opts })
        const message = content.forward?.message || (content.react ? { reactionMessage: content.react } : { conversation: content.text })
        return { key: { id: 'out-' + sent.length, remoteJid: jid, fromMe: true }, message }
      },
      async chatModify(modification, jid) { modified.push({ modification, jid }) },
      async readMessages(keys) { read.push(keys) },
      async sendPresenceUpdate(type, jid) { presence.push({ type, jid }) },
      async downloadMediaMessage() { return mediaStream(media) },
      update(data) { this.ev.emit('connection.update', data) },
      open(account = me) {
        options.auth.creds.me = account
        this.ev.emit('creds.update', { me: account })
        this.update({ connection: 'open' })
      }
    }
    sockets.push(socket)
    return socket
  })
  const createApp = origins => buildApp(wa, token, join(dir, 'channels.sqlite'),
    { ...settingsForChat(), chatWebhookAllowedOrigins: origins, uiAuthRecovery: false }, false, join(dir, 'chat.sqlite'))
  let app = await createApp(webhookOrigins)
  const url = await app.listen({ port: 0, host: '127.0.0.1' })
  t.after(async () => {
    await app.close().catch(() => {})
    await wa.stop().catch(() => {})
    rmSync(dir, { recursive: true, force: true })
  })
  await wa.start()
  sockets[0].open()
  const request = (path, { method = 'GET', payload, session = wa.account().sessionId, headers = {} } = {}) =>
    app.inject({ method, url: path, headers: { ...auth, ...(session ? { 'x-whatsapp-session': session } : {}), ...headers }, ...(payload !== undefined ? { payload } : {}) })
  const tick = () => setImmediate()
  return { dir, wa, app, sockets, sent, modified, read, presence, nativeBlocks, blockCalls, request, tick, url,
    setMedia(value) { media = value },
    async restart(origins = webhookOrigins) {
      await app.close()
      app = await createApp(origins)
    }
  }
}

function message(overrides = {}) {
  return {
    key: { remoteJid: phoneJid, id: 'm1', fromMe: false, ...(overrides.key || {}) },
    message: { conversation: 'Olá' },
    messageTimestamp: Math.floor(Date.now() / 1000),
    pushName: 'Maria',
    status: 4,
    ...overrides,
    ...(overrides.key ? { key: { remoteJid: phoneJid, id: 'm1', fromMe: false, ...overrides.key } } : {})
  }
}

test('Conversas • valida ações e digitação antes de alterar o WhatsApp', async t => {
  const { sockets, request, tick, modified, presence } = await setup(t)
  sockets[0].ev.emit('messages.upsert', { type: 'notify', messages: [message()] })
  await tick()
  const conversation = '/api/chat/conversations/' + encodeURIComponent(phoneJid)
  const typing = payload => request(conversation + '/typing', { method: 'POST', payload })
  const action = payload => request(conversation + '/messages/m1/actions', { method: 'POST', payload })
  assert.equal((await typing({ typing: 'false' })).statusCode, 400)
  assert.equal((await typing({ typing: true, extra: true })).statusCode, 400)
  assert.equal((await action({ action: 'star', starred: true, scope: 'everyone' })).statusCode, 400)
  assert.deepEqual(presence, [])
  assert.deepEqual(modified, [])
  assert.equal((await typing()).statusCode, 200)
  assert.equal((await typing({ typing: true })).statusCode, 200)
  assert.deepEqual(presence.map(({ type }) => type), ['paused', 'composing'])
  assert.equal((await action({ action: 'star', starred: true })).statusCode, 200)
  assert.equal((await action({ action: 'delete' })).statusCode, 200)
})

test('conversas existentes mostram e pesquisam o nome guardado na agenda', async t => {
  const { dir, wa, request } = await setup(t)
  const open = () => request('/api/chat/conversations', { method: 'POST', payload: { to: phone } })
  assert.equal((await open()).json().name, '+' + phone)

  const agenda = new Contacts(join(dir, 'session.sqlite'))
  try {
    agenda.update(wa.account().owner, [{ id: '987654321@lid', phoneNumber: phoneJid, name: 'João da Agenda' }], false)
  } finally {
    agenda.close()
  }

  const list = await request('/api/chat/conversations?q=joao')
  assert.equal(list.statusCode, 200)
  assert.deepEqual(list.json().map(({ jid, name }) => ({ jid, name })), [{ jid: phoneJid, name: 'João da Agenda' }])
  assert.equal((await open()).json().name, 'João da Agenda')
})

test('Conversas • a prévia segue a ordem das mensagens e corrige dados antigos ao abrir o SQLite', async t => {
  const { dir, wa, request, restart, sockets, tick } = await setup(t)
  const opened = await request('/api/chat/conversations', { method: 'POST', payload: { to: phone } })
  assert.equal(opened.statusCode, 201)
  const messageTimestamp = Math.floor(opened.json().lastAt / 1000) - 1
  const fixture = (id, text) => message({ key: { id }, messageTimestamp, message: { conversation: text } })
  const get = async () => (await request('/api/chat/conversations')).json().find(item => item.jid === phoneJid)
  incoming(sockets[0], fixture('a', 'Primeira'), fixture('z', 'Mais recente'), fixture('b', 'Intermédia'))
  await tick()
  const preview = await get()
  assert.equal(preview.lastText, 'Mais recente')
  assert.equal(preview.lastAt, messageTimestamp * 1000)
  const db = new DatabaseSync(join(dir, 'chat.sqlite'))
  try {
    db.prepare('UPDATE chat_conversations SET last_at=?,last_text=? WHERE owner=? AND jid=?')
      .run(opened.json().lastAt, 'Prévia desatualizada', wa.account().owner, phoneJid)
    db.exec(`DROP INDEX chat_conversations_order;
      ALTER TABLE chat_conversations DROP COLUMN pinned_at;
      ALTER TABLE chat_conversations DROP COLUMN manual_unread;
      PRAGMA user_version=2`)
  } finally { db.close() }
  await restart()
  assert.deepEqual(await get(), preview)
})

test('arquivo reflete o histórico e as atualizações do WhatsApp e usa a última mensagem ao alterar o estado', async t => {
  const { sockets, request, modified, tick } = await setup(t)
  const socket = sockets[0]
  const groupKey = { remoteJid: groupId, participant: phoneJid, id: 'group-new', fromMe: false }
  const timestamp = Math.floor(Date.now() / 1000)
  socket.ev.emit('messaging-history.set', {
    chats: [{ id: phoneJid, archived: true }, { id: groupId, name: 'Equipa', archived: true }],
    messages: [message({ messageTimestamp: timestamp - 1 })]
  })
  await tick()
  const list = async () => (await request('/api/chat/conversations')).json()
  assert.deepEqual((await list()).map(({ jid, archived }) => [jid, archived]).sort(), [[phoneJid, true], [groupId, true]].sort())
  const path = '/api/chat/conversations/' + encodeURIComponent(groupId) + '/archive'
  const setArchived = archived => request(path, { method: 'PUT', payload: { archived } })
  assert.equal((await setArchived(false)).statusCode, 409)
  assert.deepEqual(modified, [])
  socket.ev.emit('chats.update', [{ id: groupId, archived: false }])
  socket.ev.emit('messages.upsert', { type: 'notify', messages: [message({ key: groupKey, messageTimestamp: timestamp })] })
  await tick()
  assert.equal((await list()).find(item => item.jid === groupId).archived, false)
  assert.deepEqual((await setArchived(true)).json(), { jid: groupId, archived: true })
  assert.deepEqual(modified, [{ jid: groupId, modification: {
    archive: true, lastMessages: [{ key: groupKey, messageTimestamp: timestamp }]
  } }])
  assert.deepEqual((await setArchived(false)).json(), { jid: groupId, archived: false })
  assert.equal((await list()).find(item => item.jid === groupId).archived, false)
  assert.equal((await setArchived('false')).statusCode, 400)
})

test('Conversas • sincroniza fixações e marcas manuais sem repetir recibos, mesmo após reiniciar', async t => {
  const { request, sockets, tick, modified, read, restart, wa } = await setup(t)
  const socket = sockets[0]
  const root = '/api/chat/conversations'
  const path = jid => root + '/' + encodeURIComponent(jid)
  const put = (jid, action, payload) => request(path(jid) + '/' + action, { method: 'PUT', payload })
  const list = async () => (await request(root)).json()
  const key = { remoteJid: groupId, participant: phoneJid, id: 'group', fromMe: false }
  socket.ev.emit('messaging-history.set', {
    chats: [{ id: phoneJid, pinned: 1700000000, markedAsUnread: true, unreadCount: 0 }],
    messages: [message(), message({ key, messageTimestamp: 1700000001 })]
  })
  await tick()
  const [first] = await list()
  assert.equal(first.pinnedAt, 1700000000000)
  assert.equal(first.manualUnread, true)
  assert.equal(first.unread, 0)
  assert.equal(first.favoriteId, phone)
  socket.ev.emit('chats.update', [{ id: phoneJid, pinned: null, unreadCount: 0 }])
  await tick()
  assert.equal((await list())[0].manualUnread, false)
  assert.equal((await list())[0].pinnedAt, 0)
  const pin = async jid => (await put(jid, 'pin', { pinned: true })).json().pinnedAt
  const firstPin = await pin(phoneJid)
  const secondPin = await pin(groupId)
  assert.ok(secondPin > firstPin && firstPin > 0)
  assert.deepEqual(modified[1], { jid: groupId, modification: { pin: true } })
  assert.deepEqual((await put(groupId, 'unread', { unread: true })).json(), { jid: groupId, unread: 0, manualUnread: true })
  assert.deepEqual(modified.at(-1), { jid: groupId, modification: { markRead: false,
    lastMessages: [{ key, messageTimestamp: 1700000001 }] } })
  socket.ev.emit('messaging-history.set', { syncType: proto.HistorySync.HistorySyncType.ON_DEMAND,
    chats: [{ id: groupId, pinned: 0, markedAsUnread: false }] })
  socket.ev.emit('messages.upsert', { type: 'notify', messages: [message({ key: { id: 'newer' } })] })
  await tick()
  await restart()
  assert.deepEqual((await list()).map(c => [c.jid, c.pinnedAt, c.manualUnread, c.unread]),
    [[groupId, secondPin, true, 0], [phoneJid, firstPin, false, 1]])
  assert.deepEqual((await request(path(groupId) + '/read', { method: 'POST' })).json(), { read: 0, unread: 0 })
  assert.equal(modified.at(-1).modification.markRead, true)
  assert.deepEqual(read, [])
  socket.ev.emit('chats.update', [{ id: groupId, pinned: null, unreadCount: -1 }])
  await tick()
  assert.equal((await list())[1].manualUnread, true)
  assert.equal((await list())[1].pinnedAt, 0)
  socket.chatModify = async () => { throw new Error('offline') }
  assert.equal((await put(groupId, 'pin', { pinned: true })).statusCode, 502)
  assert.equal((await put(groupId, 'unread', { unread: false })).statusCode, 502)
  assert.equal((await list())[1].manualUnread, true)
  assert.equal((await list())[1].pinnedAt, 0)
  const session = wa.account().sessionId
  await wa.logout()
  sockets.at(-1).open({ id: '222222222@s.whatsapp.net' })
  sockets.at(-1).ev.emit('chats.upsert', [{ id: phoneJid }, { id: groupId }])
  await tick()
  assert.ok((await list()).every(item => !item.pinnedAt && !item.manualUnread))
  assert.equal((await request(path(groupId) + '/messages', { method: 'DELETE', session })).statusCode, 409)
  assert.equal((await list()).length, 2)
})

test('Conversas • limpar remove o histórico e os anexos locais, conserva a conversa e aceita novas mensagens', async t => {
  const { request, sockets, tick, modified, dir, restart } = await setup(t)
  const socket = sockets[0]
  const path = '/api/chat/conversations/' + encodeURIComponent(phoneJid) + '/messages'
  const media = '/api/chat/media?' + new URLSearchParams({ jid: phoneJid, id: 'photo' })
  const photo = message({ key: { id: 'photo' }, message: { imageMessage: { caption: 'Antiga', mimetype: 'image/png' } } })
  socket.ev.emit('messages.upsert', { type: 'notify', messages: [photo] })
  socket.ev.emit('chats.update', [{ id: phoneJid, archived: true, pinned: 1700000000000, unreadCount: -1 }])
  await tick()
  assert.equal((await request(media)).statusCode, 200)
  assert.equal(readdirSync(join(dir, 'chat-media')).length, 1)
  await request('/api/favorites', { method: 'PUT', payload: { type: 'person', id: phone, favorite: true } })
  assert.deepEqual((await request(path, { method: 'DELETE' })).json(), { jid: phoneJid })
  assert.deepEqual(readdirSync(join(dir, 'chat-media')), [])
  assert.equal((await request(media)).statusCode, 404)
  assert.deepEqual(modified, [])
  await restart()
  socket.ev.emit('messaging-history.set', { messages: [photo], chats: [{ id: phoneJid }] })
  await tick()
  assert.deepEqual((await request('/api/favorites')).json(), [{ type: 'person', id: phone }])
  const { conversation, messages } = (await request(path)).json()
  assert.deepEqual(messages, [])
  assert.equal(conversation.archived, true)
  assert.equal(conversation.pinnedAt, 1700000000000)
  assert.equal(conversation.lastText, '')
  assert.equal(conversation.unread, 0)
  assert.equal(conversation.manualUnread, false)
  socket.ev.emit('messages.upsert', { type: 'notify', messages: [photo, message({ key: { id: 'new' } })] })
  await tick()
  assert.deepEqual((await request(path)).json().messages.map(m => m.id), ['new'])
})

test('bloqueio nativo reconhece telefone e LID, preserva o histórico e valida a sessão', async t => {
  const { wa, sockets, request, nativeBlocks, blockCalls } = await setup(t)
  const socket = sockets[0]
  const lid = '987654321@lid'
  const base = jid => '/api/chat/conversations/' + encodeURIComponent(jid)
  const block = jid => base(jid) + '/block'
  socket.signalRepository = { lidMapping: { async getPNsForLIDs(lids) {
    return lids.includes(lid) ? [{ lid, pn: phoneJid }] : []
  } } }
  socket.ev.emit('messages.upsert', { type: 'notify', messages: [message()] })
  nativeBlocks.add(lid)
  assert.deepEqual((await request(block(phoneJid))).json(), { blocked: true })
  assert.deepEqual((await request(block(lid), { method: 'PUT', payload: { blocked: false } })).json(), { blocked: false })
  assert.deepEqual((await request(block(phoneJid), { method: 'PUT', payload: { blocked: true } })).json(), { blocked: true })
  assert.deepEqual((await request(block(lid))).json(), { blocked: true })
  assert.deepEqual(blockCalls, [{ jid: lid, action: 'unblock' }, { jid: phoneJid, action: 'block' }])
  assert.equal((await request(base(phoneJid) + '/messages')).json().messages[0].id, 'm1')
  assert.deepEqual((await request('/api/blocks')).json(), [])
  assert.equal((await request(block(groupId))).statusCode, 400)
  assert.equal((await request(block(phoneJid), { method: 'PUT', payload: { blocked: 'true' } })).statusCode, 400)
  const update = socket.updateBlockStatus
  socket.updateBlockStatus = async () => { throw new Error('Rede indisponível') }
  assert.equal((await request(block(phoneJid), { method: 'PUT', payload: { blocked: false } })).statusCode, 502)
  assert.deepEqual((await request(block(phoneJid))).json(), { blocked: true })

  const entered = Promise.withResolvers()
  const resume = Promise.withResolvers()
  socket.updateBlockStatus = async (...args) => { entered.resolve(); await resume.promise; await update(...args) }
  const previous = wa.account().sessionId
  const pending = request(block(phoneJid), { method: 'PUT', payload: { blocked: false } })
  await entered.promise
  try {
    await wa.logout()
    sockets.at(-1).open()
    assert.notEqual(wa.account().sessionId, previous)
    const changed = await pending
    assert.equal(changed.statusCode, 409)
    assert.equal(changed.headers['x-session-changed'], '1')
    assert.equal((await request(block(phoneJid), { session: previous })).statusCode, 409)
  } finally { resume.resolve() }
})

test('recibos persistem por mensagem e destinatário com o primeiro horário válido de cada estado', async t => {
  const { app, dir, sockets, request, tick, wa } = await setup(t, { wireReceipts: true })
  const { ev, ws } = sockets[0]
  const lid = '987654321@lid'
  const other = '351922345678@s.whatsapp.net'
  sockets[0].groupMetadata = async jid => ({
    id: jid, subject: 'Equipa', participants: [{ id: other, notify: 'João' }], announce: false, isCommunity: false
  })
  const direct = message({ key: { id: 'direct', remoteJid: lid, fromMe: true }, status: 4 })
  const group = message({ key: { id: 'group', remoteJid: groupId, fromMe: true }, status: 2,
    message: { audioMessage: { mimetype: 'audio/ogg' } } })
  const legacy = message({ key: { id: 'legacy', fromMe: true }, status: 4 })
  const path = (jid, id) => '/api/chat/conversations/' + encodeURIComponent(jid) + '/messages/' + id + '/receipts'
  const receipt = (key, userJid, fields) => ({ key, receipt: { userJid, ...fields } })
  ev.emit('message-receipt.update', [receipt(direct.key, lid, { readTimestamp: 1700000030 })])
  ev.emit('messaging-history.set', { messages: [
    { ...direct, userReceipt: [{ userJid: lid, receiptTimestamp: 1700000010, readTimestamp: 1700000020 }] },
    legacy,
    { ...group, userReceipt: [{ userJid: other, receiptTimestamp: 1700000008 }, { userJid: lid, receiptTimestamp: 1700000011 }] }
  ] })
  ev.emit('lid-mapping.update', { lid, pn: phoneJid })
  ev.emit('message-receipt.update', [
    receipt(direct.key, phoneJid, { readTimestamp: 1700000025, receiptTimestamp: 0 }),
    receipt(direct.key, phoneJid, { receiptTimestamp: 1700000009 })
  ])
  for (const [participant, type, t] of [[phoneJid, 'played', 1700000041], [lid, 'played', 1700000040], [other, 'read', 1700000022]]) {
    ws.emit('CB:receipt', { tag: 'receipt', attrs: { from: groupId, id: group.key.id, participant, type, t: String(t) } })
  }
  ws.emit('CB:receipt', { tag: 'receipt', attrs: { from: groupId, id: group.key.id, participant: other, type: 'played' } })
  await tick()
  const directPath = path(phoneJid, direct.key.id)
  const groupPath = path(groupId, group.key.id)
  const directData = (await request(directPath)).json()
  const groupData = (await request(groupPath)).json()
  assert.equal(directData.status, 4)
  assert.deepEqual(directData.delivered.map(({ timestamp }) => timestamp), [1700000009000])
  assert.deepEqual(directData.read.map(({ jid, timestamp }) => [jid, timestamp]), [[phoneJid, 1700000020000]])
  assert.equal(groupData.status, 5)
  assert.deepEqual(groupData.delivered.map(({ jid, timestamp }) => [jid, timestamp]), [[other, 1700000008000], [phoneJid, 1700000011000]])
  assert.deepEqual(groupData.delivered.map(({ jid, name }) => [jid, name]), [[other, 'João'], [phoneJid, '+351912345678']])
  assert.deepEqual(groupData.read.map(({ jid }) => jid), [other])
  assert.deepEqual(groupData.played.map(({ jid, timestamp }) => [jid, timestamp]), [[phoneJid, 1700000040000], [other, null]])
  assert.deepEqual((await request(path(phoneJid, legacy.key.id))).json(), { status: 4, delivered: [], read: [], played: [] })

  await app.close()
  const restored = await buildApp(wa, token, join(dir, 'channels.sqlite'), settingsForChat(), false, join(dir, 'chat.sqlite'))
  try {
    assert.deepEqual((await restored.inject({ url: directPath, headers: auth })).json(), directData)
    assert.deepEqual((await restored.inject({ url: groupPath, headers: auth })).json(), groupData)
  } finally { await restored.close() }
})

test('mensagens de grupo só ficam azuis quando todos os outros participantes leram', async t => {
  const { sockets, request, tick } = await setup(t, { wireReceipts: true })
  const { ev, ws } = sockets[0]
  const first = '351911111111@s.whatsapp.net'
  const second = '351922222222@s.whatsapp.net'
  sockets[0].groupMetadata = async jid => ({
    id: jid, subject: 'Equipa', announce: false, isCommunity: false,
    participants: [{ id: me.id }, { id: first }, { id: second }]
  })
  ev.emit('messaging-history.set', { messages: [
    message({ key: { id: 'group-all-read', remoteJid: groupId, fromMe: true }, status: 2 }),
    message({ key: { id: 'direct-all-read', remoteJid: phoneJid, fromMe: true }, status: 2 })
  ]})
  const page = async jid => (await request('/api/chat/conversations/' + encodeURIComponent(jid) + '/messages')).json().messages
  const groupMessage = async () => (await page(groupId)).find(item => item.id === 'group-all-read')
  assert.equal((await groupMessage()).allRead, false)
  for (const [index, participant] of [first, second].entries()) {
    ws.emit('CB:receipt', { tag: 'receipt', attrs: {
      from: groupId, id: 'group-all-read', participant, type: 'read', t: String(1700000001 + index)
    } })
    await tick()
    const updated = await groupMessage()
    assert.equal(updated.status, 4)
    assert.equal(updated.allRead, index === 1)
  }
  const direct = (await page(phoneJid)).find(item => item.id === 'direct-all-read')
  assert.equal('allRead' in direct, false)
  ev.emit('message-receipt.update', [{
    key: { remoteJid: phoneJid, id: 'direct-all-read', fromMe: true },
    receipt: { userJid: phoneJid, readTimestamp: 1700000005 }
  }])
  await tick()
  const directRead = (await page(phoneJid)).find(item => item.id === 'direct-all-read')
  assert.equal(directRead.status, 4)
  assert.equal('allRead' in directRead, false)
})

test('OpenAPI publica as 29 operações de Conversas com autenticação por chave de API', async t => {
  const { app, request, wa, url } = await setup(t)
  const spec = (await request('/docs/json')).json()
  const conversations = '/api/chat/conversations'
  const chat = conversations + '/{jid}'
  const operations = {
    '/api/chat/status': ['get'],
    '/api/chat/webhook': ['get', 'put'],
    '/api/chat/webhook/queue': ['get', 'delete'],
    '/api/chat/webhook/queue/{id}': ['delete'],
    '/api/chat/webhook/queue/{id}/retry': ['put'],
    '/api/chat/activate': ['post'],
    [conversations]: ['get', 'post'],
    [chat]: ['delete'],
    [chat + '/messages']: ['get', 'delete', 'post'],
    [chat + '/messages/{id}/actions']: ['post'],
    [chat + '/messages/{id}/receipts']: ['get'],
    [chat + '/read']: ['post'],
    [chat + '/typing']: ['post'],
    [chat + '/open']: ['post'],
    [chat + '/archive']: ['put'],
    [chat + '/pin']: ['put'],
    [chat + '/unread']: ['put'],
    [chat + '/block']: ['get', 'put'],
    [chat + '/profile']: ['get'],
    [chat + '/presence']: ['post'],
    [chat + '/avatar']: ['get'],
    '/api/chat/media': ['get'],
    '/api/chat/events': ['get']
  }
  const documented = Object.fromEntries(Object.entries(spec.paths)
    .filter(([path]) => path.startsWith('/api/chat'))
    .map(([path, item]) => [path, Object.keys(item)]))
  assert.deepEqual(documented, operations)
  for (const [path, methods] of Object.entries(operations)) {
    const url = path.replace('{jid}', encodeURIComponent(phoneJid)).replace('{id}', 'test-message')
    for (const method of methods) {
      const operation = spec.paths[path][method]
      assert.deepEqual(operation.security ?? spec.security, [{ apiKeyAuth: [] }])
      assert.deepEqual(operation.tags, ['Conversas'])
      assert.ok(operation.responses[401])
      const header = operation.parameters.find(parameter => parameter.in === 'header' && parameter.name === 'X-WhatsApp-Session')
      assert.equal(header?.required, path.startsWith('/api/chat/webhook/queue') && method !== 'get')
      const response = await app.inject({ url, method: method.toUpperCase() })
      assert.equal(response.statusCode, 401, method + ' ' + path)
      assert.equal(response.headers['www-authenticate'], undefined)
    }
  }

  const media = spec.paths['/api/chat/media'].get.responses[200].content
  for (const mime of ['image/jpeg', 'application/octet-stream', '*/*']) {
    assert.deepEqual(media[mime].schema, { type: 'string', format: 'binary' })
  }
  const avatar = spec.paths[chat + '/avatar'].get.responses[200].content
  assert.deepEqual(Object.keys(avatar), ['image/jpeg', 'image/png', 'image/webp'])
  const events = spec.paths['/api/chat/events'].get.responses[200].content
  assert.deepEqual(Object.keys(events), ['text/event-stream'])
  assert.equal(events['text/event-stream'].schema.type, 'string')
  assert.equal(spec.paths[chat + '/presence'].post.responses[204].content, undefined)

  const stream = await fetch(url + '/api/chat/events', { headers: auth, signal: AbortSignal.timeout(5000) })
  try {
    assert.equal(stream.status, 200)
    assert.match(stream.headers.get('content-type'), /^text\/event-stream\b/)
  } finally { await stream.body.cancel() }
  assert.equal((await request('/api/chat/status')).json().status, 'connected')
  assert.equal(wa.getStatus().sessionId, (await request('/api/chat/status')).json().sessionId)
})

test('grupos usam o assunto recebido antes da primeira mensagem e atualizam o nome', async t => {
  const { sockets, request } = await setup(t)
  const { ev } = sockets[0]
  const unnamed = '120363012345678902@g.us'
  const newGroup = '120363012345678903@g.us'
  const list = async query => {
    const response = await request('/api/chat/conversations' + (query ?? ''))
    assert.equal(response.statusCode, 200)
    return new Map(response.json().map(conversation => [conversation.jid, conversation]))
  }

  ev.emit('groups.update', [{ id: groupId, subject: 'Projeto Lisboa' }])
  ev.emit('groups.upsert', [{ id: newGroup, subject: 'Projeto Porto' }])
  assert.equal((await list()).size, 0)
  ev.emit('messages.upsert', {
    type: 'notify', messages: [groupId, unnamed, newGroup].map((jid, index) => message({
      key: { remoteJid: jid, participant: phoneJid, id: 'group-' + index }
    }))
  })

  const initial = await list()
  assert.equal(initial.get(groupId).name, 'Projeto Lisboa')
  assert.equal(initial.get(groupId).fallbackName, undefined)
  assert.equal(initial.get(newGroup).name, 'Projeto Porto')
  assert.equal(initial.get(newGroup).fallbackName, undefined)
  assert.equal(initial.get(unnamed).fallbackName, true)
  assert.deepEqual([...(await list('?q=Group&locale=en')).keys()], [unnamed])

  ev.emit('groups.update', [{ id: groupId, subject: 'Projeto Coimbra' }, { id: unnamed, subject: 'Equipa' }])
  const updated = await list()
  assert.equal(updated.get(groupId).name, 'Projeto Coimbra')
  assert.equal(updated.get(groupId).fallbackName, undefined)
  assert.equal(updated.get(unnamed).name, 'Equipa')
  assert.equal(updated.get(unnamed).fallbackName, undefined)
})

test('ações das mensagens usam a chave original e sincronizam reações, favoritos e exclusão', async t => {
  const { app, sockets, sent, modified, request, tick } = await setup(t)
  const group = '/api/chat/conversations/' + encodeURIComponent(groupId) + '/messages'
  const path = group + '/m1/actions'
  const action = payload => request(path, { method: 'POST', payload })
  const getMessage = async () => (await request(group)).json().messages.find(item => item.id === 'm1')
  const key = { remoteJid: groupId, participant: '987654321@lid', participantAlt: phoneJid, id: 'm1', fromMe: false }
  const socket = sockets[0]
  socket.ev.emit('messages.upsert', { type: 'notify', messages: [message({ key })] })
  await tick()

  assert.equal((await app.inject({ method: 'POST', url: path, payload: { action: 'react', text: '👍' } })).statusCode, 401)
  assert.equal((await request(path, { method: 'POST', session: 'sessão-antiga', payload: { action: 'delete' } })).statusCode, 409)
  assert.equal((await action({ action: 'react', text: 'texto' })).statusCode, 400)
  assert.equal((await action({ action: 'delete', scope: 'everyone' })).statusCode, 409)
  const reaction = await action({ action: 'react', text: '👍' })
  assert.equal(reaction.statusCode, 200, reaction.body)
  assert.equal(reaction.json().myReaction, '👍')
  assert.deepEqual(sent[0].content.react, { key, text: '👍' })
  socket.ev.emit('messages.reaction', [{ key, reaction: { key: { remoteJid: groupId, participant: phoneJid }, text: '❤️' } }])
  await tick()
  assert.deepEqual((await getMessage()).reactions, ['👍', '❤️'])
  assert.deepEqual((await action({ action: 'react', text: '' })).json().reactions, ['❤️'])

  assert.equal((await action({ action: 'star', starred: true })).json().starred, true)
  assert.deepEqual(modified[0].modification.star, { messages: [{ id: 'm1', fromMe: false, participant: key.participant }], star: true })
  socket.ev.emit('messages.update', [{ key, update: { starred: false } }])
  await tick()
  assert.equal((await getMessage()).starred, false)

  const removed = await action({ action: 'delete' })
  assert.equal(removed.statusCode, 200, removed.body)
  assert.equal(removed.json().hidden, true)
  assert.deepEqual(modified.at(-1), { jid: groupId, modification: { deleteForMe: {
    key, deleteMedia: true, timestamp: Math.floor(removed.json().timestamp / 1000)
  } } })
  socket.ev.emit('messages.upsert', { type: 'notify', messages: [message({ key })] })
  await tick()
  const stored = await getMessage()
  assert.equal(stored.hidden, true)
  assert.equal(stored.text, '')
  assert.deepEqual(stored.reactions, [])
  assert.equal((await action({ action: 'delete' })).statusCode, 200)
  assert.equal(modified.length, 2)

  socket.ev.emit('messages.upsert', { type: 'notify', messages: [
    message({ key: { id: 'recent', fromMe: true } }),
    message({ key: { id: 'old', fromMe: true }, messageTimestamp: Math.floor(Date.now() / 1000) - 3 * 24 * 60 * 60 })
  ] })
  await tick()
  const direct = '/api/chat/conversations/' + encodeURIComponent(phoneJid) + '/messages/'
  const revoke = id => request(direct + id + '/actions', { method: 'POST', payload: { action: 'delete', scope: 'everyone' } })
  assert.equal((await revoke('old')).statusCode, 409)
  const revoked = await revoke('recent')
  assert.equal(revoked.statusCode, 200, revoked.body)
  assert.equal(revoked.json().deleted, true)
  assert.equal(revoked.json().hidden, false)
  assert.equal(sent.at(-1).content.delete.id, 'recent')
})

test('encaminhamento usa o conteúdo original, verifica o destino e impede envios duplicados', async t => {
  const { dir, sockets, sent, request, tick } = await setup(t)
  const path = '/api/chat/conversations/' + encodeURIComponent(phoneJid) + '/messages'
  const send = (id, to, key) => request(path + '/' + id + '/actions', { method: 'POST', payload: { action: 'forward', to, key } })
  const image = { imageMessage: { caption: 'Legenda', mimetype: 'image/jpeg', url: 'https://example.test/image' } }
  const socket = sockets[0]
  socket.ev.emit('messages.upsert', { type: 'notify', messages: [
    message({ key: { id: 'photo' }, message: image }),
    message({ key: { id: 'forwarded-text' }, message: {
      extendedTextMessage: { text: 'Encaminhada', contextInfo: { isForwarded: true } }
    } }),
    message({ key: { id: 'once' }, message: { ephemeralMessage: { message: { viewOnceMessageV2: { message: image } } } } }),
    message({ key: { remoteJid: groupId, participant: phoneJid, id: 'group-message' } })
  ] })
  await tick()
  const found = (await request(path)).json().messages
  assert.equal(found.find(item => item.id === 'photo').canForward, true)
  assert.equal(found.find(item => item.id === 'photo').forwarded, false)
  assert.equal(found.find(item => item.id === 'forwarded-text').forwarded, true)
  const db = new DatabaseSync(join(dir, 'chat.sqlite'))
  db.prepare('UPDATE chat_messages SET forwarded=NULL WHERE id=?').run('forwarded-text')
  db.close()
  assert.equal((await request(path)).json().messages.find(item => item.id === 'forwarded-text').forwarded, true)
  assert.equal(found.find(item => item.id === 'once').canForward, false)
  assert.equal((await send('photo', '10000@g.us', 'missing-destination')).statusCode, 404)
  assert.equal((await send('once', groupId, 'one-off')).statusCode, 409)
  const forwarded = await send('photo', groupId, 'forward-image')
  assert.equal(forwarded.statusCode, 200, forwarded.body)
  assert.equal(forwarded.json().chatJid, groupId)
  assert.equal(forwarded.json().forwarded, true)
  const retried = (await send('photo', groupId, 'forward-image')).json()
  assert.equal(retried.id, forwarded.json().id)
  assert.equal(retried.forwarded, true)
  assert.equal(sent.length, 1)
  assert.equal(sent[0].jid, groupId)
  assert.equal(sent[0].content.force, true)
  assert.deepEqual(sent[0].content.forward.message, image)
})

test('Conversas • abre multimédia de visualização única uma vez, sem expor legenda no histórico ou webhook', async t => {
  const receiver = await webhookReceiver(t)
  const { dir, sockets, request, tick, wa } = await setup(t, { webhookOrigins: [receiver.origin] })
  assert.equal((await setWebhook(request, receiver.origin)).statusCode, 200)
  const mediaRequests = []
  sockets[0].updateMediaMessage = async message => message
  sockets[0].downloadMediaMessage = async ({ key }, _type, _options, context) => {
    mediaRequests.push([key.id, Boolean(context?.reuploadRequest)])
    return Readable.from([Buffer.from('ficheiro fictício')])
  }
  const image = { imageMessage: { caption: 'Legenda de teste', mimetype: 'image/png', fileName: 'privado.png' } }
  const video = { videoMessage: { caption: 'Vídeo de teste', mimetype: 'video/mp4' } }
  const fixtures = [
    ['private-photo', { ephemeralMessage: { message: { viewOnceMessageV2: { message: image } } } }],
    ['private-video', { viewOnceMessageV2Extension: { message: video } }],
    ['private-audio', { audioMessage: { viewOnce: true, mimetype: 'audio/ogg' } }],
    ['private-quote', { extendedTextMessage: { text: 'Resposta', contextInfo: { stanzaId: 'private-photo',
      quotedMessage: { viewOnceMessage: { message: image } } } } }],
    ['regular-photo', image]
  ]
  incoming(sockets[0], ...fixtures.map(([id, content]) => message({ key: { id }, message: content })))
  await tick()
  await waitForWebhook(() => receiver.deliveries.length === fixtures.length)
  const conversation = '/api/chat/conversations/' + encodeURIComponent(phoneJid)
  const messages = (await request(conversation + '/messages')).json().messages
  assert.equal(messages.find(item => item.id === 'private-quote').quotedText, null)
  const download = (id, thumbnail = false) => request('/api/chat/media?' + new URLSearchParams({
    jid: phoneJid, id, ...(thumbnail ? { thumbnail: '1' } : {})
  }))
  const db = new DatabaseSync(join(dir, 'chat.sqlite'))
  try {
    for (const id of ['private-photo', 'private-video', 'private-audio']) {
      const stored = messages.find(item => item.id === id)
      assert.equal(stored.mediaStatus, 'view_once')
      assert.equal(stored.text, '')
      assert.equal(stored.canForward, false)
      assert.equal(stored.mediaMime, null)
      assert.equal(stored.mediaName, null)
      assert.equal((await download(id, true)).statusCode, 404)
      const event = receiver.deliveries.map(item => item.body.message).find(item => item.id === id)
      assert.deepEqual([event.text, event.mediaMime, event.mediaName], ['', null, null])
      assert.equal(db.prepare('SELECT COUNT(*) AS count FROM chat_messages WHERE owner=? AND id=? AND media_status=? AND raw IS NOT NULL')
        .get(wa.account().owner, id, 'view_once').count, 1)
    }
    assert.equal((await request(conversation + '/messages/private-photo/actions', {
      method: 'POST', payload: { action: 'star', starred: true }
    })).statusCode, 409)
    const first = await download('private-photo')
    assert.equal(first.statusCode, 200)
    assert.equal(first.headers['content-type'], 'image/png')
    assert.equal((await download('private-photo')).statusCode, 404)
    assert.equal((await download('private-video')).headers['content-type'], 'video/mp4')
    assert.equal((await download('private-video')).statusCode, 404)
    assert.equal((await download('private-audio')).headers['content-type'], 'audio/ogg')
    assert.equal((await download('private-audio')).statusCode, 404)
    const opened = (await request(conversation + '/messages')).json().messages
    for (const id of ['private-photo', 'private-video', 'private-audio']) {
      assert.equal(opened.find(item => item.id === id).mediaStatus, 'view_once_opened')
      assert.equal(db.prepare('SELECT COUNT(*) AS count FROM chat_messages WHERE owner=? AND id=? AND raw IS NOT NULL')
        .get(wa.account().owner, id).count, 0)
    }
    const quote = db.prepare('SELECT raw FROM chat_messages WHERE owner=? AND id=?').get(wa.account().owner, 'private-quote')
    assert.equal(JSON.parse(quote.raw).extendedTextMessage.contextInfo.quotedMessage, undefined)
  } finally { db.close() }
  assert.equal((await download('regular-photo')).statusCode, 200)
  const normalHead = '/api/chat/media?' + new URLSearchParams({ jid: phoneJid, id: 'regular-photo' })
  assert.equal((await request(normalHead, { method: 'HEAD' })).statusCode, 200)
  assert.deepEqual(mediaRequests, [
    ['private-photo', false], ['private-video', false], ['private-audio', false], ['regular-photo', true]
  ])
})

test('Conversas • regista avisos de visualização única entregues sem multimédia', async t => {
  const receiver = await webhookReceiver(t)
  const { sockets, request, tick } = await setup(t, { wireReceipts: true, webhookOrigins: [receiver.origin] })
  assert.equal((await setWebhook(request, receiver.origin)).statusCode, 200)
  const socket = sockets[0]
  const direct = (id, type) => socket.ws.emit('CB:message', {
    tag: 'message',
    attrs: { id, from: phoneJid, t: String(Math.floor(Date.now() / 1000)), notify: 'Maria' },
    content: [{ tag: 'unavailable', attrs: { type } }]
  })
  const unavailable = [
    message({ key: { id: 'key-notice', isViewOnce: true }, message: undefined }),
    message({ key: { id: 'empty-wrapper' }, message: { viewOnceMessageV2: {} } })
  ]
  incoming(socket, ...unavailable)
  direct('fanout-notice', 'view_once_unavailable_fanout')
  direct('fanout-notice', 'view_once_unavailable_fanout')
  direct('restricted', 'sender_drop')
  await tick()

  const conversation = '/api/chat/conversations/' + encodeURIComponent(phoneJid)
  const history = async () => (await request(conversation + '/messages')).json().messages
  const media = id => '/api/chat/media?' + new URLSearchParams({ jid: phoneJid, id })
  const ids = ['empty-wrapper', 'fanout-notice', 'key-notice']
  const messages = await history()
  assert.deepEqual(messages?.map(item => item.id).sort(), ids)
  for (const id of ids) {
    const stored = messages.find(item => item.id === id)
    assert.equal(stored.mediaStatus, 'view_once_unavailable')
    assert.deepEqual([stored.text, stored.mediaMime, stored.mediaName, stored.canForward], ['', null, null, false])
    assert.equal((await request(media(id))).statusCode, 404)
  }
  await waitForWebhook(() => receiver.deliveries.length === 3)
  assert.deepEqual(receiver.deliveries.map(item => item.body.message.id).sort(), ids)
  for (const { body: { message } } of receiver.deliveries) {
    assert.deepEqual([message.text, message.mediaMime, message.mediaName], ['', null, null])
  }
  assert.equal((await request(conversation + '/messages/key-notice/actions', {
    method: 'POST', payload: { action: 'star', starred: true }
  })).statusCode, 409)
  assert.equal((await request(conversation + '/messages', {
    method: 'POST', payload: { text: 'Resposta', key: 'reply-view-once', replyTo: 'key-notice' }
  })).statusCode, 404)

  const photo = message({ key: { id: 'key-notice' }, message: { viewOnceMessageV2: { message: {
    imageMessage: { caption: 'Legenda de teste', mimetype: 'image/png' }
  } } } })
  incoming(socket, photo, unavailable[0])
  await tick()
  const available = (await history()).find(item => item.id === 'key-notice')
  assert.deepEqual([available.type, available.mediaStatus], ['image', 'view_once'])
  assert.equal((await request(media('key-notice'), { method: 'HEAD' })).statusCode, 404)
  assert.equal((await request(media('key-notice'))).statusCode, 200)
  incoming(socket, unavailable[0], photo)
  await tick()
  assert.equal((await history()).find(item => item.id === 'key-notice').mediaStatus, 'view_once_opened')
  assert.equal((await request(media('key-notice'))).statusCode, 404)
})

test('Conversas • a migração limpa a cópia e entrega pendente de uma mensagem antiga de visualização única', async t => {
  const { dir, request, restart, sockets, tick, wa } = await setup(t)
  const id = 'legacy-private-photo'
  const photo = { imageMessage: { caption: 'Legenda antiga', mimetype: 'image/png' } }
  incoming(sockets[0], message({ key: { id }, message: photo }))
  await tick()
  const { owner } = wa.account()
  const media = '/api/chat/media?' + new URLSearchParams({ jid: phoneJid, id })
  assert.equal((await request(media)).statusCode, 200)
  const mediaDir = join(dir, 'chat-media')
  assert.equal(readdirSync(mediaDir).length, 1)

  const db = new DatabaseSync(join(dir, 'chat.sqlite'))
  try {
    const raw = JSON.stringify({ viewOnceMessage: { message: photo } })
    db.prepare('UPDATE chat_messages SET raw=? WHERE owner=? AND chat_jid=? AND id=?').run(raw, owner, phoneJid, id)
    db.prepare('INSERT INTO chat_webhook_queue(id,owner,body,next_at,expires_at) VALUES (?,?,?,?,?)')
      .run('fixture-pending', owner, JSON.stringify({ message: { id, chatJid: phoneJid, text: photo.imageMessage.caption,
        mediaMime: 'image/png', mediaName: 'teste.png' } }), Date.now() + 60_000, Date.now() + 120_000)
    db.exec('PRAGMA user_version=3')
    await restart()
    assert.equal((await request(media)).statusCode, 404)
    assert.deepEqual(readdirSync(mediaDir), [])
    const row = db.prepare('SELECT text,raw,media_status FROM chat_messages WHERE owner=? AND chat_jid=? AND id=?')
      .get(owner, phoneJid, id)
    assert.deepEqual({ ...row }, { text: '', raw: null, media_status: 'view_once_opened' })
    assert.equal(JSON.parse(db.prepare('SELECT body FROM chat_webhook_queue WHERE id=?').get('fixture-pending').body).message.text, '')
    assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok')
  } finally { db.close() }
})

test('alterações da foto do grupo não entram no histórico nem nas mensagens novas', async t => {
  const { sockets, request, tick } = await setup(t)
  const participant = '998877@lid'
  const incoming = message({ key: { remoteJid: groupId, participant, id: 'group-text' } })
  const photoEvent = message({
    key: { remoteJid: groupId, participant, id: 'group-photo' },
    message: undefined,
    messageStubType: proto.WebMessageInfo.StubType.GROUP_CHANGE_ICON,
    messageTimestamp: incoming.messageTimestamp + 1
  })
  sockets[0].ev.emit('messages.upsert', { type: 'notify', messages: [incoming, photoEvent] })
  sockets[0].ev.emit('messaging-history.set', { messages: [
    { ...photoEvent, key: { ...photoEvent.key, id: 'history-photo' } }
  ] })
  await tick()

  const page = (await request('/api/chat/conversations/' + encodeURIComponent(groupId) + '/messages')).json()
  assert.deepEqual(page.messages.map(item => item.id), ['group-text'])
  const list = (await request('/api/chat/conversations')).json()
  assert.equal(list[0].lastText, 'Olá')
  assert.equal(list[0].unread, 1)
})

test('ignora entradas sem conteúdo suportado numa nova entrega ou importação', async t => {
  const { sockets, request, tick } = await setup(t)
  const participant = '998877@lid'
  const extra = message({
    key: { remoteJid: groupId, participant, id: 'unsupported-entry' },
    message: undefined
  })
  const pdf = message({
    key: { remoteJid: groupId, participant, id: 'group-pdf' },
    message: { documentMessage: { mimetype: 'application/pdf', fileName: 'grupo.pdf' } },
    messageTimestamp: extra.messageTimestamp
  })
  sockets[0].ev.emit('messages.upsert', { type: 'notify', messages: [pdf, extra] })
  sockets[0].ev.emit('messaging-history.set', { messages: [
    { ...extra, key: { ...extra.key, id: 'unsupported-import' } }, pdf
  ] })
  await tick()

  const page = (await request('/api/chat/conversations/' + encodeURIComponent(groupId) + '/messages')).json()
  assert.deepEqual(page.messages.map(item => [item.id, item.mediaMime]), [['group-pdf', 'application/pdf']])
  const list = (await request('/api/chat/conversations')).json()
  assert.equal(list[0].lastType, 'document')
  assert.equal(list[0].unread, 1)
})

test('recebe, guarda sem duplicar, marca como lida e responde com idempotência', async t => {
  const { sockets, request, tick, sent, read, presence } = await setup(t)
  const incoming = message()
  sockets[0].ev.emit('messages.upsert', { type: 'notify', messages: [incoming] })
  sockets[0].ev.emit('messages.upsert', { type: 'notify', messages: [incoming] })
  await tick()
  let list = (await request('/api/chat/conversations')).json()
  assert.equal(list.length, 1)
  assert.equal(list[0].jid, phoneJid)
  assert.equal(list[0].name, 'Maria')
  assert.equal(list[0].unread, 1)
  assert.equal(list[0].lastText, 'Olá')

  const page = (await request('/api/chat/conversations/' + encodeURIComponent(phoneJid) + '/messages')).json()
  assert.equal(page.messages.length, 1)
  assert.equal(page.messages[0].text, 'Olá')
  assert.equal(page.messages[0].fromMe, false)

  const readResult = await request('/api/chat/conversations/' + encodeURIComponent(phoneJid) + '/read', { method: 'POST', payload: {} })
  assert.equal(readResult.statusCode, 200)
  assert.equal(read.length, 1)
  assert.equal(read[0][0].id, 'm1')
  list = (await request('/api/chat/conversations')).json()
  assert.equal(list[0].unread, 0)
  const again = await request('/api/chat/conversations/' + encodeURIComponent(phoneJid) + '/read', { method: 'POST', payload: {} })
  assert.equal(again.statusCode, 200)
  assert.equal(read.length, 1, 'sem não lidas não volta a enviar recibo')

  const payload = { text: 'Resposta', key: 'chave-de-teste-0001' }
  const first = await request('/api/chat/conversations/' + encodeURIComponent(phoneJid) + '/messages', { method: 'POST', payload })
  assert.equal(first.statusCode, 201)
  assert.equal(first.json().fromMe, true)
  const duplicate = await request('/api/chat/conversations/' + encodeURIComponent(phoneJid) + '/messages', { method: 'POST', payload })
  assert.equal(duplicate.statusCode, 201)
  assert.equal(duplicate.json().id, first.json().id)
  assert.equal(sent.length, 1)
  assert.equal(sent[0].content.text, 'Resposta')

  const replyPayload = { text: 'Com citação', key: 'chave-de-teste-0002', replyTo: 'm1' }
  const reply = await request('/api/chat/conversations/' + encodeURIComponent(phoneJid) + '/messages', { method: 'POST', payload: replyPayload })
  assert.equal(reply.statusCode, 201)
  assert.equal(sent[1].opts.quoted.key.id, 'm1')

  const typing = await request('/api/chat/conversations/' + encodeURIComponent(phoneJid) + '/typing', { method: 'POST', payload: { typing: true } })
  assert.equal(typing.statusCode, 200)
  assert.deepEqual(presence.at(-1), { type: 'composing', jid: phoneJid })

  const invalid = await request('/api/chat/conversations/' + encodeURIComponent(phoneJid) + '/messages', { method: 'POST', payload: { text: '   ', key: 'chave-de-teste-0003' } })
  assert.equal(invalid.statusCode, 400)
  const conflict = await request('/api/chat/conversations/' + encodeURIComponent(phoneJid) + '/messages', { method: 'POST', payload: { text: 'Outra', key: 'chave-de-teste-0001' } })
  assert.equal(conflict.statusCode, 409)
  assert.equal(sent.length, 2)

  // Imagem com legenda: valida, envia bytes reais e fica disponível no cache local.
  const png = await sharp({ create: { width: 2, height: 2, channels: 3, background: '#00aa55' } }).png().toBuffer()
  const imagePayload = { text: 'Foto enviada', key: 'chave-de-teste-0005', image: 'data:image/png;base64,' + png.toString('base64') }
  const imageResult = await request('/api/chat/conversations/' + encodeURIComponent(phoneJid) + '/messages', { method: 'POST', payload: imagePayload })
  assert.equal(imageResult.statusCode, 201)
  assert.equal(imageResult.json().type, 'image')
  assert.equal(imageResult.json().text, 'Foto enviada')
  assert.equal(imageResult.json().mediaMime, 'image/png')
  assert.equal(sent.length, 3)
  assert.equal(sent[2].content.mimetype, 'image/png')
  assert.equal(sent[2].content.caption, 'Foto enviada')
  assert.ok(Buffer.isBuffer(sent[2].content.image))
  const sentMedia = await request('/api/chat/media?jid=' + encodeURIComponent(phoneJid) + '&id=' + imageResult.json().id)
  assert.equal(sentMedia.statusCode, 200)
  assert.deepEqual(sentMedia.rawPayload, png)
  // Uma imagem real acima do limite normal de JSON (32 KiB) também é aceite.
  const largePng = await sharp(randomBytes(480 * 480 * 3), { raw: { width: 480, height: 480, channels: 3 } }).png().toBuffer()
  assert.ok(largePng.length > 32 * 1024)
  const largePayload = { text: '', key: 'chave-de-teste-0007', image: 'data:image/png;base64,' + largePng.toString('base64') }
  const largeResult = await request('/api/chat/conversations/' + encodeURIComponent(phoneJid) + '/messages', { method: 'POST', payload: largePayload })
  assert.equal(largeResult.statusCode, 201)
  assert.equal(largeResult.json().type, 'image')
  assert.equal(sent.length, 4)
  assert.deepEqual(sent[3].content.image, largePng)

  const invalidImage = await request('/api/chat/conversations/' + encodeURIComponent(phoneJid) + '/messages', { method: 'POST', payload: { text: '', key: 'chave-de-teste-0006', image: 'data:image/png;base64,AAAA' } })
  assert.equal(invalidImage.statusCode, 400)
  assert.equal(sent.length, 4)

  // Uma falha depois de iniciar o envio é incerta: a mesma chave não submete outra vez.
  const socket = sockets[0]
  const originalSend = socket.sendMessage
  socket.sendMessage = async () => { throw new Error('rede perdida') }
  const uncertain = await request('/api/chat/conversations/' + encodeURIComponent(phoneJid) + '/messages', { method: 'POST', payload: { text: 'Talvez enviada', key: 'chave-de-teste-0004' } })
  assert.equal(uncertain.statusCode, 502)
  const retry = await request('/api/chat/conversations/' + encodeURIComponent(phoneJid) + '/messages', { method: 'POST', payload: { text: 'Talvez enviada', key: 'chave-de-teste-0004' } })
  assert.equal(retry.statusCode, 409)
  assert.equal(retry.json().submission, 'unknown')
  socket.sendMessage = originalSend
})

test('Conversas • recupera conversas recentes da própria conta sem repetir pedidos nem enviar mensagens', async t => {
  const { sockets, request, tick, sent, dir, wa } = await setup(t)
  const requests = []
  const activate = () => request('/api/chat/activate', { method: 'POST', payload: {} })
  const list = async () => (await request('/api/chat/conversations')).json()
  await activate()
  for (let i = 0; i < 100 && sockets.length < 2; i++) await sleep(10)
  const socket = sockets[1]
  socket.sendPeerDataOperationMessage = async data => { requests.push(data); return 'teste' }
  socket.open()
  await tick()
  assert.equal(requests.length, 1)
  assert.equal(requests[0].peerDataOperationRequestType, proto.Message.PeerDataOperationRequestType.RECENT_CONVERSATIONS_ON_DEMAND_REQUEST)
  assert.ok(requests[0].recentConversationsOnDemandRequest.conversationCount > 0)
  await activate()
  assert.equal(requests.length, 1)
  const expire = () => {
    const db = new DatabaseSync(join(dir, 'chat.sqlite'))
    try { db.prepare('UPDATE chat_settings SET recent_requested_at=1,syncing=0 WHERE owner=?').run(wa.account().owner) }
    finally { db.close() }
  }
  expire()
  socket.update({ connection: 'open' })
  assert.equal(requests.length, 1)
  await activate()
  assert.equal(requests.length, 2)
  const syncType = proto.HistorySync.HistorySyncType.RECENT_CONVERSATIONS_ON_DEMAND
  const payload = deflateSync(proto.HistorySync.encode({
    syncType, conversations: [
      { id: phoneJid, name: 'Maria', messages: [{ message: message() }] },
      { id: groupId, name: 'Equipa', conversationTimestamp: 1700000000, messages: [] }
    ]
  }).finish())
  const notify = fromMe => socket.ev.emit('messages.upsert', { type: 'notify', messages: [
    message({ key: { id: 'notice', fromMe }, message: { protocolMessage: {
      type: proto.Message.ProtocolMessage.Type.HISTORY_SYNC_NOTIFICATION,
      historySyncNotification: { syncType, initialHistBootstrapInlinePayload: payload }
    } } })
  ] })
  notify(false)
  await sleep(20)
  assert.deepEqual(await list(), [])
  notify(true)
  for (let i = 0; i < 50 && !(await list()).length; i++) await sleep(10)
  assert.deepEqual((await list()).map(entry => [entry.jid, entry.lastText]), [[phoneJid, 'Olá'], [groupId, '']])
  assert.equal((await request('/api/chat/status')).json().syncing, false)
  expire()
  await activate()
  assert.equal(requests.length, 2)
  assert.equal(sockets.length, 2)
  assert.deepEqual(sent, [])
  assert.equal((await request('/api/chat', { method: 'DELETE' })).statusCode, 200)
  notify(true)
  await sleep(20)
  assert.deepEqual(await list(), [])
  await activate()
  assert.equal(requests.length, 2)
})

test('primeira abertura ativa histórico, reconecta uma vez e importa grupos, contactos e LID', async t => {
  const { sockets, request, tick, wa } = await setup(t)
  assert.equal(sockets[0].options.syncFullHistory, false)
  assert.equal(sockets[0].options.shouldSyncHistoryMessage(), false)
  const activated = await request('/api/chat/activate', { method: 'POST', payload: {} })
  assert.equal(activated.statusCode, 200)
  assert.equal(activated.json().reconnecting, true)
  for (let i = 0; i < 100 && sockets.length < 2; i++) await new Promise(resolve => setTimeout(resolve, 10))
  assert.equal(sockets.length, 2)
  assert.equal(sockets[1].options.syncFullHistory, true)
  assert.equal(sockets[1].options.shouldSyncHistoryMessage(), true)
  sockets[1].open()
  assert.equal((await request('/api/chat/status')).json().historyRequested, true)
  const oldId = '6000000000000000000'
  sockets[1].ev.emit('messaging-history.set', {
    chats: [{ id: groupId, name: 'Equipa <Teste>' }], contacts: [{ id: phoneJid, name: 'Maria Histórica' }],
    lidPnMappings: [{ lid: '999@lid', pn: phoneJid }], progress: 50,
    messages: [
      { key: { remoteJid: groupId, id: 'g1', fromMe: false, participant: '999@lid' }, message: { conversation: 'No grupo' }, messageTimestamp: 1700000001 },
      { key: { remoteJid: groupId, id: 'g2', fromMe: false, participant: phoneJid }, message: { conversation: 'Outra' }, messageTimestamp: 1700000002 },
      { key: { remoteJid: '999@lid', id: 'l1', fromMe: false }, message: { conversation: 'Por LID' }, messageTimestamp: 1700000003, pushName: 'Maria' }
    ]
  })
  await tick()
  const list = (await request('/api/chat/conversations')).json()
  const jids = list.map(item => item.jid).sort()
  assert.deepEqual(jids, [phoneJid, groupId].sort())
  const group = list.find(item => item.jid === groupId)
  assert.equal(group.name, 'Equipa <Teste>')
  assert.equal(group.kind, 'group')
  const direct = list.find(item => item.jid === phoneJid)
  assert.equal(direct.name, 'Maria Histórica')
  const page = (await request('/api/chat/conversations/' + encodeURIComponent(groupId) + '/messages')).json()
  assert.deepEqual(page.messages.map(item => item.id), ['g1', 'g2'])
  assert.equal(page.messages[0].senderName, 'Maria Histórica')
  const status = (await request('/api/chat/status')).json()
  assert.equal(status.syncing, true)
  assert.equal(status.progress, 50)

  // Uma nova activação não provoca outra reconexão.
  const second = await request('/api/chat/activate', { method: 'POST', payload: {} })
  assert.equal(second.json().reconnecting, false)
  assert.equal(sockets.length, 2)
  assert.equal(wa.getStatus().sessionId, (await request('/api/chat/status')).json().sessionId)
})

test('uma foto e a sua versão HD aparecem como uma única mensagem', async t => {
  const { sockets, request, tick, read } = await setup(t)
  const socket = sockets[0]
  const downloads = []
  socket.downloadMediaMessage = async ({ key }) => {
    downloads.push(key.id)
    if (key.id === 'unavailable-hd') throw new Error('Expirou')
    return mediaStream(Buffer.from(key.id))
  }
  const photo = { imageMessage: { caption: 'Foto', mimetype: 'image/jpeg' } }
  const image = (id, body = photo) => message({ key: { id }, message: body })
  const variant = (id, parentId, type) => image(id, {
    associatedChildMessage: { message: photo },
    messageContextInfo: { messageAssociation: { associationType: type, parentMessageKey: { id: parentId } } }
  })
  const hd = variant('photo-hd', 'photo', 'HD_IMAGE_DUAL_UPLOAD')
  const unavailable = variant('unavailable-hd', 'resend', proto.MessageAssociation.AssociationType.HD_IMAGE_DUAL_UPLOAD)
  const receive = (...messages) => socket.ev.emit('messages.upsert', { type: 'notify', messages })
  const path = '/api/chat/conversations/' + encodeURIComponent(phoneJid)
  const media = id => request('/api/chat/media?jid=' + encodeURIComponent(phoneJid) + '&id=' + id)
  receive(hd)
  await tick()
  assert.deepEqual((await request('/api/chat/conversations')).json(), [])

  receive(image('photo'), hd, image('resend'), unavailable)
  socket.ev.emit('messaging-history.set', { messages: [hd, unavailable, image('photo')] })
  await tick()
  for (const filter of ['', '?filter=photos']) {
    const page = (await request(path + '/messages' + filter)).json()
    assert.deepEqual(page.messages.map(item => [item.id, item.text]), [['photo', 'Foto'], ['resend', 'Foto']])
    assert.equal(page.conversation.unread, 2)
  }
  assert.equal((await media('photo')).body, 'photo-hd')
  assert.equal((await media('resend')).body, 'resend')
  assert.deepEqual(downloads, ['photo-hd', 'unavailable-hd', 'resend'])
  assert.equal((await request(path + '/read', { method: 'POST', payload: {} })).json().read, 2)
  assert.deepEqual(read.flat().map(key => key.id).sort(), ['photo', 'resend'])
})

test('multimédia é descarregada apenas a pedido e fica em cache local', async t => {
  const { sockets, request, tick, setMedia, wa } = await setup(t)
  setMedia(Buffer.from('PNGDATA'))
  sockets[0].ev.emit('messages.upsert', { type: 'notify', messages: [message({
    key: { id: 'img1' }, message: { imageMessage: { mimetype: 'image/png', caption: 'Foto' } }
  })] })
  await tick()
  const media = await request('/api/chat/media?jid=' + encodeURIComponent(phoneJid) + '&id=img1')
  assert.equal(media.statusCode, 200)
  assert.equal(media.headers['content-type'], 'image/png')
  assert.equal(media.body, 'PNGDATA')
  assert.match(media.headers['content-disposition'], /^inline;/)
  // Mesmo depois de a conta ficar offline, a cópia local continua disponível.
  wa.invalidate(false)
  const cached = await request('/api/chat/media?jid=' + encodeURIComponent(phoneJid) + '&id=img1', { session: null })
  assert.equal(cached.statusCode, 200)
  assert.equal(cached.body, 'PNGDATA')
  assert.equal((await request('/api/chat/media?jid=' + encodeURIComponent(phoneJid) + '&id=nao-existe', { session: null })).statusCode, 404)
})

test('multimédia • recupera anexos com a chave original do grupo e da conversa associada por LID', async t => {
  const { sockets, request, restart, tick } = await setup(t)
  const socket = sockets[0]
  const groupKey = { remoteJid: groupId, participant: '987654321:2@lid', id: 'group-media', fromMe: false }
  const lidKey = { remoteJid: '70000000000009@lid', remoteJidAlt: phoneJid, id: 'lid-media', fromMe: false }
  const envelopeKey = { remoteJid: groupId, id: 'envelope-media', fromMe: false }
  const participant = '987654321:3@lid'
  const expected = new Map([groupKey, lidKey, { ...envelopeKey, participant }].map(key => [key.id, key]))
  const downloads = []
  const data = Buffer.from('imagem recuperada com a chave original')
  socket.downloadMediaMessage = async ({ key }) => {
    downloads.push(key)
    const original = expected.get(key.id)
    if (key.remoteJid !== original?.remoteJid || key.participant !== original?.participant) {
      throw { output: { statusCode: 410 } }
    }
    return mediaStream(data)
  }
  const photo = { imageMessage: { mimetype: 'image/png' } }
  socket.ev.emit('messages.upsert', { type: 'notify', messages: [
    message({ key: groupKey, message: photo }),
    message({ key: lidKey, message: photo }),
    message({ key: envelopeKey, participant, message: photo })
  ] })
  await tick()
  await restart()
  const media = (jid, id) => request('/api/chat/media?jid=' + encodeURIComponent(jid) + '&id=' + id)
  for (const response of [await media(groupId, groupKey.id), await media(phoneJid, lidKey.id), await media(groupId, envelopeKey.id)]) {
    assert.equal(response.statusCode, 200, response.body)
    assert.deepEqual(response.rawPayload, data)
  }
  assert.deepEqual(downloads, [...expected.values()])
})

test('multimédia • a migração permite recuperar uma vez anexos de grupo marcados como indisponíveis', async t => {
  const { dir, sockets, request, restart, tick } = await setup(t)
  const socket = sockets[0]
  const ids = ['recover-group-media', 'expired-group-media', 'expired-direct-media']
  const bytes = Buffer.from('imagem de grupo recuperada')
  const downloads = []
  socket.downloadMediaMessage = async ({ key }) => {
    downloads.push(key.id)
    if (key.id !== ids[0] || key.participant !== phoneJid) throw { output: { statusCode: 410 } }
    return mediaStream(bytes)
  }
  socket.ev.emit('messages.upsert', { type: 'notify', messages: ids.map((id, index) => message({
    key: { id, ...(index < 2 && { remoteJid: groupId, participant: phoneJid }) },
    message: { imageMessage: { mimetype: 'image/png' } }
  })) })
  await tick()
  const legacy = new DatabaseSync(join(dir, 'chat.sqlite'))
  try {
    legacy.exec(`PRAGMA user_version=1;
      UPDATE chat_messages SET media_status='gone',wa_key=json_remove(wa_key,'$.participant')`)
  }
  finally { legacy.close() }
  await restart()
  const media = (jid, id) => request('/api/chat/media?jid=' + encodeURIComponent(jid) + '&id=' + id)
  const recovered = await media(groupId, ids[0])
  assert.equal(recovered.statusCode, 200, recovered.body)
  assert.deepEqual(recovered.rawPayload, bytes)
  assert.equal((await media(groupId, ids[1])).statusCode, 404)
  assert.equal((await media(phoneJid, ids[2])).statusCode, 404)
  await restart()
  assert.equal((await media(groupId, ids[1])).statusCode, 404)
  assert.deepEqual(downloads, ids.slice(0, 2))
})

test('multimédia • confirma a sessão após aguardar a variante HD', async t => {
  const { sockets, request, tick, wa } = await setup(t)
  const socket = sockets[0]
  const started = Promise.withResolvers()
  const finish = Promise.withResolvers()
  t.after(() => finish.resolve(Buffer.from('variante simulada')))
  socket.downloadMediaMessage = async ({ key }) => {
    if (key.id === 'hd-session') { started.resolve(); return mediaStream(await finish.promise) }
    return mediaStream(Buffer.from('cópia de teste original'))
  }
  const photo = { imageMessage: { mimetype: 'image/png' } }
  const receive = (...messages) => socket.ev.emit('messages.upsert', { type: 'notify', messages })
  receive(message({ key: { id: 'media-session' }, message: photo }))
  await tick()
  const path = '/api/chat/media?jid=' + encodeURIComponent(phoneJid) + '&id=media-session'
  assert.equal((await request(path)).statusCode, 200)
  receive(message({ key: { id: 'hd-session' }, message: {
    associatedChildMessage: { message: photo },
    messageContextInfo: { messageAssociation: {
      associationType: proto.MessageAssociation.AssociationType.HD_IMAGE_DUAL_UPLOAD,
      parentMessageKey: { id: 'media-session' }
    } }
  } }))
  await tick()
  const firstSession = wa.getStatus().sessionId
  const inFlight = request(path, { session: firstSession })
  await started.promise
  socket.open({ id: '987654321:3@s.whatsapp.net' })
  assert.notEqual(wa.getStatus().sessionId, firstSession)
  finish.resolve(Buffer.from('variante simulada'))
  const response = await inFlight
  assert.equal(response.statusCode, 409)
  assert.equal(response.headers['x-session-changed'], '1')
})

test('multimédia • a alternativa HD não inicia outro download após a troca de conta', async t => {
  const { sockets, request, tick } = await setup(t)
  const socket = sockets[0]
  const started = Promise.withResolvers()
  const finish = Promise.withResolvers()
  t.after(() => finish.resolve(Buffer.from('variante simulada')))
  const downloads = []
  socket.downloadMediaMessage = async ({ key }) => {
    downloads.push(key.id)
    if (key.id === 'hd-cold') { started.resolve(); return mediaStream(await finish.promise) }
    return mediaStream(Buffer.from('imagem de teste'))
  }
  const photo = { imageMessage: { mimetype: 'image/png' } }
  socket.ev.emit('messages.upsert', { type: 'notify', messages: [
    message({ key: { id: 'media-cold' }, message: photo }),
    message({ key: { id: 'hd-cold' }, message: {
      associatedChildMessage: { message: photo },
      messageContextInfo: { messageAssociation: {
        associationType: proto.MessageAssociation.AssociationType.HD_IMAGE_DUAL_UPLOAD,
        parentMessageKey: { id: 'media-cold' }
      } }
    } })
  ] })
  await tick()
  const inFlight = request('/api/chat/media?jid=' + encodeURIComponent(phoneJid) + '&id=media-cold')
  await started.promise
  socket.open({ id: '987654321:3@s.whatsapp.net' })
  finish.resolve(Buffer.from('variante simulada'))
  const response = await inFlight
  assert.equal(response.statusCode, 409)
  assert.equal(response.headers['x-session-changed'], '1')
  assert.deepEqual(downloads, ['hd-cold'])
})

async function partialMediaWrite(t, directory, request) {
  const write = fs.writeFileSync
  const partial = t.mock.method(fs, 'writeFileSync', (file, data, options) => {
    if (typeof file !== 'string' || dirname(file) !== directory) return write(file, data, options)
    write(file, data.subarray(0, 3), options)
    throw Object.assign(new Error('Escrita parcial simulada'), { code: 'ENOSPC' })
  })
  syncBuiltinESMExports()
  try { return await request() }
  finally { partial.mock.restore(); syncBuiltinESMExports() }
}

test('multimédia • interrompe anexos acima de 25 MiB e conserva todos os bytes no limite', async t => {
  const { dir, sockets, request, tick } = await setup(t)
  let produced = 0
  const chunk = Buffer.alloc(1024 * 1024, 17)
  sockets[0].downloadMediaMessage = async ({ key }, mode) => {
    const count = key.id === 'media-too-large' ? 40 : 25
    function* contents() {
      for (let i = 0; i < count; i++) { produced++; yield chunk }
    }
    return mode === 'stream' ? Readable.from(contents()) : Buffer.concat([...contents()])
  }
  incoming(sockets[0], ...['media-too-large', 'media-at-limit'].map(id =>
    message({ key: { id }, message: { documentMessage: { mimetype: 'application/octet-stream' } } })))
  await tick()
  const media = id => request('/api/chat/media?' + new URLSearchParams({ jid: phoneJid, id }))
  const large = await media('media-too-large')
  assert.equal(large.statusCode, 413, large.body)
  assert.ok(produced >= 26 && produced <= 27, String(produced))
  assert.deepEqual(readdirSync(join(dir, 'chat-media')), [])
  const limit = await media('media-at-limit')
  assert.equal(limit.statusCode, 200)
  assert.deepEqual(limit.rawPayload, Buffer.concat(Array(25).fill(chunk)))
})

test('multimédia • cancela a ligação ao atingir o prazo e permite repetir o download', async t => {
  const { sockets, request, tick, wa } = await setup(t)
  wa.timeout = 100
  let signal
  const stream = new PassThrough()
  const closed = new Promise(resolve => stream.once('close', resolve))
  t.after(() => stream.destroy())
  sockets[0].downloadMediaMessage = async (_, mode, options) => {
    signal = options.options?.signal
    if (mode === 'buffer') return new Promise(() => {})
    stream.write(Buffer.from('prefixo'))
    return stream
  }
  incoming(sockets[0], message({ key: { id: 'media-deadline' },
    message: { documentMessage: { mimetype: 'application/octet-stream' } } }))
  await tick()
  const path = '/api/chat/media?' + new URLSearchParams({ jid: phoneJid, id: 'media-deadline' })
  const expired = await request(path)
  assert.equal(expired.statusCode, 504, expired.body)
  assert.equal(signal?.aborted, true)
  await closed
  assert.equal(stream.destroyed, true)
  sockets[0].downloadMediaMessage = async () => Readable.from([Buffer.from('ficheiro completo')])
  const retried = await request(path)
  assert.equal(retried.statusCode, 200, retried.body)
  assert.equal(retried.body, 'ficheiro completo')
})

test('multimédia • a escrita parcial devolve 503 e o pedido seguinte recebe todos os bytes', async t => {
  const { sockets, request, tick, dir, wa, restart } = await setup(t)
  const bytes = Buffer.from('imagem completa')
  let downloads = 0
  sockets[0].downloadMediaMessage = async () => { downloads++; return mediaStream(bytes) }
  sockets[0].ev.emit('messages.upsert', { type: 'notify', messages: [message({
    key: { id: 'partial' }, message: { imageMessage: { mimetype: 'image/png' } }
  })] })
  await tick()
  const directory = join(dir, 'chat-media')
  const path = '/api/chat/media?jid=' + encodeURIComponent(phoneJid) + '&id=partial'
  const failed = await partialMediaWrite(t, directory, () => request(path))
  const afterFailure = readdirSync(directory)
  const retry = await request(path)
  assert.equal(retry.statusCode, 200, retry.body)
  assert.deepEqual(retry.rawPayload, bytes)
  assert.equal(failed.statusCode, 503, failed.body)
  assert.deepEqual(afterFailure, [])
  assert.equal(downloads, 2)
  assert.equal(readdirSync(directory).length, 1)
  wa.invalidate(false)
  await restart()
  const persisted = await request(path, { session: null })
  assert.equal(persisted.statusCode, 200, persisted.body)
  assert.deepEqual(persisted.rawPayload, bytes)
  assert.equal(downloads, 2)
})

test('multimédia • falha ao publicar a variante HD devolve 503 mesmo com cópia original', async t => {
  const { dir, sockets, request, tick } = await setup(t)
  const socket = sockets[0]
  socket.downloadMediaMessage = async ({ key }) => mediaStream(Buffer.from(key.id))
  const photo = { imageMessage: { mimetype: 'image/png' } }
  const receive = (id, body) => socket.ev.emit('messages.upsert', { type: 'notify', messages: [message({ key: { id }, message: body })] })
  receive('standard-file', photo)
  await tick()
  const path = '/api/chat/media?jid=' + encodeURIComponent(phoneJid) + '&id=standard-file'
  assert.equal((await request(path)).body, 'standard-file')
  receive('hd-file', {
    associatedChildMessage: { message: photo },
    messageContextInfo: { messageAssociation: {
      associationType: proto.MessageAssociation.AssociationType.HD_IMAGE_DUAL_UPLOAD,
      parentMessageKey: { id: 'standard-file' }
    } }
  })
  await tick()
  const failed = await partialMediaWrite(t, join(dir, 'chat-media'), () => request(path))
  assert.equal(failed.statusCode, 503)
  const retry = await request(path)
  assert.equal(retry.statusCode, 200)
  assert.deepEqual(retry.rawPayload, Buffer.from('hd-file'))
})

test('multimédia • ignora cópia antiga sem estado pronto e partilha a recuperação concorrente', async t => {
  const { sockets, request, tick, dir, wa } = await setup(t)
  const id = 'legacy-partial'
  const bytes = Buffer.from('imagem antiga descarregada novamente')
  sockets[0].ev.emit('messages.upsert', { type: 'notify', messages: [message({
    key: { id }, message: { imageMessage: { mimetype: 'image/png' } }
  })] })
  await tick()
  const owner = wa.account().owner
  const file = createHash('sha256').update([owner, phoneJid, id].join('\n')).digest('hex')
  fs.writeFileSync(join(dir, 'chat-media', file), bytes.subarray(0, 3), { mode: 0o600 })
  let downloads = 0
  const started = Promise.withResolvers()
  const complete = Promise.withResolvers()
  sockets[0].downloadMediaMessage = async () => { downloads++; started.resolve(); return mediaStream(await complete.promise) }
  const path = '/api/chat/media?jid=' + encodeURIComponent(phoneJid) + '&id=' + id
  const first = request(path)
  const second = request(path)
  await Promise.race([started.promise, first])
  complete.resolve(bytes)
  for (const result of await Promise.all([first, second])) {
    assert.equal(result.statusCode, 200, result.body)
    assert.deepEqual(result.rawPayload, bytes)
  }
  assert.equal(downloads, 1)
  assert.deepEqual(readFileSync(join(dir, 'chat-media', file)), bytes)
})

test('multimédia • SQLite indisponível ao marcar a cópia como pronta liberta a cache para novo pedido', async t => {
  const { dir, sockets, request, tick, setMedia } = await setup(t)
  const id = 'media-status-rollback'
  setMedia(Buffer.from('primeiro download'))
  sockets[0].ev.emit('messages.upsert', { type: 'notify', messages: [message({
    key: { id }, message: { imageMessage: { mimetype: 'image/png' } }
  })] })
  await tick()
  const db = new DatabaseSync(join(dir, 'chat.sqlite'))
  t.after(() => db.close())
  db.exec(`CREATE TRIGGER reject_media_status BEFORE UPDATE OF media_status ON chat_messages
    WHEN NEW.id='media-status-rollback' AND NEW.media_status='ready'
    BEGIN SELECT RAISE(ABORT, 'reversão simulada'); END`)
  const getMedia = () => request('/api/chat/media?jid=' + encodeURIComponent(phoneJid) + '&id=' + id)
  assert.equal((await getMedia()).statusCode, 503)
  assert.deepEqual(readdirSync(join(dir, 'chat-media')), [])
  db.exec('DROP TRIGGER reject_media_status')
  const bytes = Buffer.from('segundo download completo')
  setMedia(bytes)
  const recovered = await getMedia()
  assert.equal(recovered.statusCode, 200, recovered.body)
  assert.deepEqual(recovered.rawPayload, bytes)
})

test('multimédia • uma falha de rede permite retomar, um anexo expirado devolve 404', async t => {
  const { sockets, request, tick, restart } = await setup(t)
  const socket = sockets[0]
  const bytes = Buffer.from('anexo recebido após nova tentativa')
  const downloads = []
  socket.downloadMediaMessage = async ({ key }) => {
    const first = !downloads.includes(key.id)
    downloads.push(key.id)
    if (key.id === 'expired') throw { output: { statusCode: 410 } }
    if (first) throw Object.assign(new Error('Ligação interrompida'), { code: 'ECONNRESET' })
    return mediaStream(bytes)
  }
  socket.ev.emit('messages.upsert', { type: 'notify', messages: ['transient', 'expired'].map(id => message({
    key: { id }, message: { imageMessage: { mimetype: 'image/png' } }
  })) })
  await tick()
  const fetch = id => request('/api/chat/media?jid=' + encodeURIComponent(phoneJid) + '&id=' + id)
  const transient = await fetch('transient')
  const expired = await fetch('expired')
  await restart()
  const retried = await fetch('transient')
  assert.equal(retried.statusCode, 200, retried.body)
  assert.deepEqual(retried.rawPayload, bytes)
  assert.equal(transient.statusCode, 502, transient.body)
  assert.equal(expired.statusCode, 404, expired.body)
  assert.equal((await fetch('expired')).statusCode, 404)
  assert.deepEqual(downloads, ['transient', 'expired', 'transient'])
})

test('multimédia • a associação de um LID preserva a cópia se SQLite reverter a transação', async t => {
  const { dir, sockets, request, tick } = await setup(t)
  const lid = '70000000000002@lid'
  const id = 'alias-media'
  const bytes = Buffer.from('imagem guardada antes da associação')
  const socket = sockets[0]
  socket.downloadMediaMessage = async () => mediaStream(bytes)
  const mediaMessage = remoteJid => message({
    key: { remoteJid, id }, message: { imageMessage: { mimetype: 'image/png' } }
  })
  socket.ev.emit('messages.upsert', { type: 'notify', messages: [mediaMessage(lid)] })
  await tick()
  const media = jid => request('/api/chat/media?jid=' + encodeURIComponent(jid) + '&id=' + id)
  assert.deepEqual((await media(lid)).rawPayload, bytes)
  socket.downloadMediaMessage = async () => { throw new Error('Rede indisponível') }
  const db = new DatabaseSync(join(dir, 'chat.sqlite'))
  t.after(() => db.close())
  db.exec(`CREATE TRIGGER fail_alias BEFORE UPDATE OF chat_jid ON chat_messages
    WHEN OLD.id='alias-media' BEGIN SELECT RAISE(ABORT, 'reversão simulada'); END`)
  const associate = () => socket.ev.emit('lid-mapping.update', { lid, pn: phoneJid })
  associate()
  await tick()
  const original = await media(lid)
  assert.equal(original.statusCode, 200, original.body)
  assert.deepEqual(original.rawPayload, bytes)
  assert.equal((await media(phoneJid)).statusCode, 404)

  db.exec('DROP TRIGGER fail_alias')
  socket.ev.emit('messages.upsert', { type: 'notify', messages: [mediaMessage(phoneJid)] })
  await tick()
  socket.downloadMediaMessage = async () => { throw { output: { statusCode: 410 } } }
  assert.equal((await media(phoneJid)).statusCode, 404)
  associate()
  await tick()
  const canonical = await media(phoneJid)
  assert.equal(canonical.statusCode, 200, canonical.body)
  assert.deepEqual(canonical.rawPayload, bytes)
  assert.deepEqual((await media(lid)).rawPayload, bytes)
  assert.equal(readdirSync(join(dir, 'chat-media')).length, 1)
})

for (const remoteFailure of [true, false]) test(`multimédia • preserva a cópia recuperada por associação de LID após ${remoteFailure ? 'erro remoto tardio' : 'resposta remota concorrente'}`, async t => {
  const { dir, sockets, request, tick } = await setup(t)
  const socket = sockets[0]
  const lid = '70000000000003@lid'
  const id = 'alias-pending'
  const bytes = Buffer.from('imagem guardada antes da falha tardia')
  const started = Promise.withResolvers()
  const finish = Promise.withResolvers()
  t.after(() => finish.resolve())
  socket.downloadMediaMessage = async ({ key }) => {
    if (key.remoteJid === lid) return mediaStream(bytes)
    started.resolve()
    await finish.promise
    if (remoteFailure) throw { output: { statusCode: 410 } }
    return mediaStream(Buffer.from('segunda versão descarregada'))
  }
  socket.ev.emit('messages.upsert', { type: 'notify', messages: [lid, phoneJid].map(remoteJid => message({
    key: { remoteJid, id }, message: { imageMessage: { mimetype: 'image/png' } }
  })) })
  await tick()
  const media = jid => request('/api/chat/media?jid=' + encodeURIComponent(jid) + '&id=' + id)
  assert.deepEqual((await media(lid)).rawPayload, bytes)
  const pending = media(phoneJid)
  await started.promise
  if (!remoteFailure) {
    const db = new DatabaseSync(join(dir, 'chat.sqlite'))
    try {
      db.exec(`CREATE TRIGGER reject_cache_replacement BEFORE UPDATE OF media_status ON chat_messages
        WHEN OLD.id='alias-pending' AND OLD.media_status='ready'
        BEGIN SELECT RAISE(ABORT, 'reversão simulada'); END`)
    } finally { db.close() }
  }
  socket.ev.emit('lid-mapping.update', { lid, pn: phoneJid })
  await tick()
  finish.resolve()
  for (const response of [await pending, await media(phoneJid)]) {
    assert.equal(response.statusCode, 200, response.body)
    assert.deepEqual(response.rawPayload, bytes)
  }
})

test('multimédia • apagar uma mensagem só apaga os bytes após a confirmação SQLite', async t => {
  const { dir, sockets, request, tick } = await setup(t)
  const socket = sockets[0]
  const id = 'delete-media'
  const bytes = Buffer.from('imagem ainda disponível após reversão')
  socket.downloadMediaMessage = async () => mediaStream(bytes)
  socket.ev.emit('messages.upsert', { type: 'notify', messages: [message({
    key: { id }, message: { imageMessage: { mimetype: 'image/png' } }
  })] })
  await tick()
  const media = () => request('/api/chat/media?jid=' + encodeURIComponent(phoneJid) + '&id=' + id)
  assert.deepEqual((await media()).rawPayload, bytes)
  socket.downloadMediaMessage = async () => { throw new Error('Rede indisponível') }
  const db = new DatabaseSync(join(dir, 'chat.sqlite'))
  t.after(() => db.close())
  db.exec(`CREATE TRIGGER fail_preview BEFORE UPDATE OF last_at ON chat_conversations
    WHEN NEW.last_at=0 BEGIN SELECT RAISE(ABORT, 'reversão simulada'); END`)
  const remove = () => request('/api/chat/conversations/' + encodeURIComponent(phoneJid) + '/messages/' + id + '/actions', {
    method: 'POST', payload: { action: 'delete', scope: 'me' }
  })
  assert.equal((await remove()).statusCode, 503)
  const retained = await media()
  assert.equal(retained.statusCode, 200, retained.body)
  assert.deepEqual(retained.rawPayload, bytes)
  db.exec('DROP TRIGGER fail_preview')
  assert.equal((await remove()).statusCode, 200)
  assert.equal((await media()).statusCode, 404)
  assert.deepEqual(readdirSync(join(dir, 'chat-media')), [])
})

test('multimédia • falha na cache de uma imagem enviada preserva o recibo e permite descarregar a imagem', async t => {
  const { request, dir, sent, sockets } = await setup(t)
  const png = await sharp({ create: { width: 2, height: 2, channels: 3, background: '#00aa55' } }).png().toBuffer()
  sockets[0].downloadMediaMessage = async () => mediaStream(png)
  const path = '/api/chat/conversations/' + encodeURIComponent(phoneJid) + '/messages'
  const payload = { text: 'Foto enviada', key: 'chave-imagem-parcial', image: 'data:image/png;base64,' + png.toString('base64') }
  const send = () => request(path, { method: 'POST', payload })
  const directory = join(dir, 'chat-media')
  const receipt = await partialMediaWrite(t, directory, send)
  assert.equal(receipt.statusCode, 201, receipt.body)
  const afterFailure = readdirSync(directory)
  const repeat = await send()
  assert.equal(repeat.statusCode, 201, repeat.body)
  assert.equal(repeat.json().id, receipt.json().id)
  assert.equal(sent.length, 1)
  const media = await request('/api/chat/media?jid=' + encodeURIComponent(phoneJid) + '&id=' + receipt.json().id)
  assert.equal(media.statusCode, 200, media.body)
  assert.deepEqual(media.rawPayload, png)
  assert.deepEqual(afterFailure, [])
})

test('edição e revogação atualizam a mensagem local e limpar remove apenas dados da conta', async t => {
  const { sockets, request, tick, dir } = await setup(t)
  sockets[0].ev.emit('messages.upsert', { type: 'notify', messages: [message({ key: { id: 'e1', fromMe: true }, message: { conversation: 'Original' } })] })
  await tick()
  sockets[0].ev.emit('messages.upsert', { type: 'notify', messages: [{
    key: { remoteJid: phoneJid, id: 'edit1', fromMe: true },
    message: { protocolMessage: { type: 14, key: { remoteJid: phoneJid, id: 'e1' }, editedMessage: { conversation: 'Editada' } } },
    messageTimestamp: Math.floor(Date.now() / 1000)
  }] })
  await tick()
  let page = (await request('/api/chat/conversations/' + encodeURIComponent(phoneJid) + '/messages')).json()
  assert.equal(page.messages.find(item => item.id === 'e1').text, 'Editada')
  assert.equal(page.messages.find(item => item.id === 'e1').edited, true)

  sockets[0].ev.emit('messages.update', [{ key: { remoteJid: phoneJid, id: 'e1', fromMe: true }, update: { message: null, messageStubType: 1 } }])
  await tick()
  page = (await request('/api/chat/conversations/' + encodeURIComponent(phoneJid) + '/messages')).json()
  assert.equal(page.messages.find(item => item.id === 'e1').deleted, true)
  assert.equal(page.messages.find(item => item.id === 'e1').text, '')

  const cleared = await request('/api/chat', { method: 'DELETE' })
  assert.equal(cleared.statusCode, 200)
  assert.ok(cleared.json().deleted >= 1)
  assert.deepEqual((await request('/api/chat/conversations')).json(), [])
  const db = new DatabaseSync(join(dir, 'chat.sqlite'))
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM chat_messages').get().n, 0)
  db.close()
})

test('nova conversa por número ou grupo e envios da modalidade Envio aparecem em Conversas', async t => {
  const { sockets, request, tick, sent } = await setup(t)
  const created = await request('/api/chat/conversations', { method: 'POST', payload: { to: phone } })
  assert.equal(created.statusCode, 201)
  assert.equal(created.json().jid, phoneJid)
  assert.equal(created.json().kind, 'person')
  const again = await request('/api/chat/conversations', { method: 'POST', payload: { to: phone } })
  assert.equal(again.statusCode, 201)
  assert.equal((await request('/api/chat/conversations')).json().length, 1)
  const group = await request('/api/chat/conversations', { method: 'POST', payload: { to: groupId } })
  assert.equal(group.statusCode, 201)
  assert.equal(group.json().kind, 'group')
  assert.equal(group.json().name, 'Equipa')
  assert.equal((await request('/api/chat/conversations', { method: 'POST', payload: { to: '123' } })).statusCode, 400)
  assert.equal((await request('/api/chat/conversations', { method: 'POST', payload: { to: '351900000000' } })).statusCode, 404)

  // Um envio normal da API/modal Envio é espelhado na conversa correspondente.
  const normalSend = await request('/api/messages/send', { method: 'POST', payload: { to: phone, message: 'Mensagem do Envio' } })
  assert.equal(normalSend.statusCode, 202)
  await tick()
  const conversations = (await request('/api/chat/conversations')).json()
  const direct = conversations.find(item => item.jid === phoneJid)
  assert.equal(direct.lastText, 'Mensagem do Envio')
  assert.equal(direct.lastFromMe, true)
  const page = (await request('/api/chat/conversations/' + encodeURIComponent(phoneJid) + '/messages')).json()
  assert.equal(page.messages.at(-1).text, 'Mensagem do Envio')
  assert.equal(sent.length, 1)
  assert.equal(sockets.length, 1)
})

test('bloqueios da conta impedem mensagens e reações nas Conversas', async t => {
  const { sockets, sent, request, tick } = await setup(t)
  const socket = sockets[0]
  const savedLid = '70000000000001@lid'
  const mappedLid = '70000000000002@lid'
  const unknownLid = '70000000000003@lid'
  const allowedLid = '70000000000004@lid'
  socket.signalRepository = { lidMapping: { async getPNsForLIDs(ids) {
    return ids.flatMap(lid => lid === mappedLid ? [{ lid, pn: phoneJid }]
      : lid === allowedLid ? [{ lid, pn: '351922345678@s.whatsapp.net' }] : [])
  } } }
  socket.ev.emit('contacts.upsert', [{ id: phoneJid, lid: savedLid, name: 'Maria' }])
  await tick()
  const path = jid => '/api/chat/conversations/' + encodeURIComponent(jid) + '/messages'
  const send = (jid, payload) => request(path(jid), { method: 'POST', payload })
  const action = (jid, payload) => request(path(jid) + '/m1/actions', { method: 'POST', payload })
  const change = (route, payload) => request('/api/blocks' + route, { method: 'PUT', payload })
  const emit = (jid, id = 'm1') => socket.ev.emit('messages.upsert', {
    type: 'notify', messages: [message({ key: { remoteJid: jid, id, ...(jid === groupId ? { participant: phoneJid } : {}) } })]
  })
  for (const jid of [phoneJid, groupId, savedLid, mappedLid, unknownLid, allowedLid]) emit(jid)
  await tick()

  const original = { text: 'Antes do bloqueio', key: 'before-block' }
  const receipt = await send(phoneJid, original)
  assert.equal(receipt.statusCode, 201)
  const forward = { action: 'forward', to: groupId, key: 'forward-before-block' }
  const forwarded = await action(allowedLid, forward)
  assert.equal(forwarded.statusCode, 200)
  const person = { type: 'person', id: phone }
  const group = { type: 'group', id: groupId }
  assert.equal((await change('', { ...person, blocked: true })).statusCode, 200)
  assert.equal((await change('/batch', { recipients: [person, group], blocked: true })).statusCode, 200)

  const image = await sharp({ create: { width: 2, height: 2, channels: 3, background: '#00aa55' } }).png().toBuffer()
  const checkBlocked = async response => {
    const result = await response
    assert.equal(result.statusCode, 409, result.body)
    assert.equal(result.json().errorKey, 'recipientBlocked', result.body)
    assert.equal(result.json().submission, 'not_submitted')
  }
  for (const jid of [phoneJid, groupId, savedLid, mappedLid, unknownLid]) {
    const history = (await request(path(jid))).json()
    assert.equal(history.conversation.canSend, false, jid)
    assert.ok(history.messages.some(item => item.id === 'm1'))
    await checkBlocked(send(jid, { text: 'Bloqueada', key: 'blocked-' + jid }))
    await checkBlocked(action(jid, { action: 'react', text: '👍' }))
    await checkBlocked(action(allowedLid, { action: 'forward', to: jid, key: 'forward-' + jid }))
  }
  await checkBlocked(send(groupId, { text: '', image: 'data:image/png;base64,' + image.toString('base64'), key: 'image' }))
  await checkBlocked(send(phoneJid, { text: 'Resposta', replyTo: 'm1', key: 'reply' }))
  assert.equal((await send(phoneJid, original)).json().id, receipt.json().id)
  assert.equal((await action(allowedLid, forward)).json().id, forwarded.json().id)
  assert.equal(sent.length, 2)
  const conversations = (await request('/api/chat/conversations')).json()
  assert.equal(conversations.find(item => item.jid === allowedLid).canSend, true)
  assert.equal(conversations.find(item => item.jid === mappedLid).canSend, false)
  const started = await request('/api/chat/conversations', { method: 'POST', payload: { to: phone } })
  assert.equal(started.statusCode, 201)
  assert.equal(started.json().canSend, false)
  assert.equal((await action(phoneJid, { action: 'forward', to: allowedLid, key: 'allowed-destination' })).statusCode, 200)
  assert.equal(sent.at(-1).jid, allowedLid)

  emit(phoneJid, 'received-while-blocked')
  await tick()
  assert.ok((await request(path(phoneJid))).json().messages.some(item => item.id === 'received-while-blocked'))
  socket.ev.emit('lid-mapping.update', { lid: unknownLid, pn: '351933345678@s.whatsapp.net' })
  await tick()
  assert.equal((await request(path(unknownLid))).json().conversation.canSend, true)
  assert.equal((await change('/batch', { recipients: [person, group], blocked: false })).statusCode, 200)
  assert.equal((await send(phoneJid, { text: 'Resposta', replyTo: 'm1', key: 'reply' })).statusCode, 201)
  assert.equal(sent.length, 4)
})

test('envio em Conversas • queda da ligação após submissão mantém a chave incerta após reinício', async t => {
  const { sockets, request, restart, sent, wa } = await setup(t)
  const socket = sockets[0]
  const sessionId = wa.getStatus().sessionId
  const accepted = Promise.withResolvers()
  const acknowledge = Promise.withResolvers()
  t.after(() => acknowledge.resolve())
  const sendMessage = socket.sendMessage.bind(socket)
  socket.sendMessage = async (...args) => {
    const delivered = await sendMessage(...args)
    accepted.resolve()
    await acknowledge.promise
    return delivered
  }
  const send = () => request('/api/chat/conversations/' + encodeURIComponent(phoneJid) + '/messages', {
    method: 'POST', payload: { text: 'Submissão sem resposta', key: 'envio-sem-confirmacao' }
  })
  const pending = send()
  await accepted.promise
  socket.update({ connection: 'close', lastDisconnect: { error: { output: { statusCode: 428 } } } })
  const lost = await pending
  socket.open()
  acknowledge.resolve()
  assert.equal(wa.getStatus().sessionId, sessionId)
  await restart()
  const retry = await send()
  assert.equal(retry.statusCode, 409, retry.body)
  assert.equal(retry.json().submission, 'unknown')
  assert.equal(lost.json().submission, 'unknown')
  assert.equal(sent.length, 1)
})

test('recibos de Conversas continuam disponíveis quando um LID passa a ter número', async t => {
  const { sockets, sent, request, tick } = await setup(t)
  const socket = sockets[0]
  const lid = '70000000000001@lid'
  const path = jid => '/api/chat/conversations/' + encodeURIComponent(jid) + '/messages'
  const post = (url, payload) => request(url, { method: 'POST', payload })
  socket.ev.emit('messages.upsert', { type: 'notify', messages: [
    message({ key: { remoteJid: lid } }),
    message({ key: { remoteJid: groupId, participant: phoneJid } })
  ] })
  await tick()
  const forward = { action: 'forward', to: groupId, key: 'forward-from-lid' }
  const forwarded = await post(path(lid) + '/m1/actions', forward)
  assert.equal(forwarded.statusCode, 200)

  const sendMessage = socket.sendMessage.bind(socket)
  socket.sendMessage = async (...args) => {
    const result = await sendMessage(...args)
    socket.ev.emit('lid-mapping.update', { lid, pn: phoneJid })
    await tick()
    return result
  }
  const payload = { text: 'Envio antes de saber o número', key: 'send-to-lid' }
  const delivered = await post(path(lid), payload)
  assert.equal(delivered.statusCode, 201, delivered.body)
  assert.equal(delivered.json().chatJid, phoneJid)
  const change = await request('/api/blocks/batch', { method: 'PUT', payload: {
    blocked: true, recipients: [{ type: 'person', id: phone }, { type: 'group', id: groupId }]
  } })
  assert.equal(change.statusCode, 200)
  assert.equal((await post(path(phoneJid), payload)).json().id, delivered.json().id)
  assert.equal((await post(path(phoneJid) + '/m1/actions', forward)).json().id, forwarded.json().id)
  assert.equal(sent.length, 2)
})

test('uma imagem em validação conserva a associação original mesmo sem cabeçalho de sessão', async t => {
  const { dir, wa, sockets, sent, request } = await setup(t)
  const png = await sharp({ create: { width: 2, height: 2, channels: 3, background: '#00aa55' } }).png().toBuffer()
  const entered = Promise.withResolvers()
  const resume = Promise.withResolvers()
  const stats = sharp.prototype.stats
  t.mock.method(sharp.prototype, 'stats', async function () {
    entered.resolve()
    await resume.promise
    return stats.call(this)
  })
  const pending = request('/api/chat/conversations/' + encodeURIComponent(phoneJid) + '/messages', {
    method: 'POST', session: null, payload: { image: 'data:image/png;base64,' + png.toString('base64'), key: 'upload-switch' }
  })
  await entered.promise
  const clear = await request('/api/chat', { method: 'DELETE' })
  const original = wa.account()
  sockets[0].options.auth.creds.me = { id: '987654321@s.whatsapp.net' }
  const replacement = wa.account()
  resume.resolve()
  const response = await pending
  assert.notEqual(replacement.sessionId, original.sessionId)
  assert.equal(response.statusCode, 409, response.body)
  assert.equal(response.headers['x-session-changed'], '1')
  assert.equal(clear.statusCode, 409, clear.body)
  assert.equal(sent.length, 0)
  const db = new DatabaseSync(join(dir, 'chat.sqlite'))
  try { assert.equal(db.prepare('SELECT count(*) AS n FROM chat_sends').get().n, 0) }
  finally { db.close() }
})

for (const forward of [false, true]) {
  test('limpar Conversas conserva a chave de ' + (forward ? 'encaminhamento' : 'envio'), async t => {
    const { sockets, sent, request, tick } = await setup(t)
    const base = '/api/chat/conversations/'
    const path = base + encodeURIComponent(phoneJid) + '/messages'
    const clear = () => request('/api/chat', { method: 'DELETE' })
    sockets[0].ev.emit('messages.upsert', { type: 'notify', messages: [
      message(), message({ key: { remoteJid: groupId, participant: phoneJid, id: 'group-message' } })
    ] })
    await tick()
    const entered = Promise.withResolvers()
    const resume = Promise.withResolvers()
    const sendMessage = sockets[0].sendMessage
    sockets[0].sendMessage = async function (...args) {
      entered.resolve()
      await resume.promise
      return sendMessage.apply(this, args)
    }
    const send = () => forward
      ? request(path + '/m1/actions', { method: 'POST', payload: { action: 'forward', to: groupId, key: 'clear-forward' } })
      : request(path, { method: 'POST', payload: { text: 'Resposta', key: 'clear-send' } })
    const pending = send()
    await entered.promise
    const blocked = await clear()
    resume.resolve()
    const saved = await pending
    assert.equal(blocked.statusCode, 409, blocked.body)
    assert.equal(saved.statusCode, forward ? 200 : 201, saved.body)
    assert.equal((await clear()).statusCode, 200)
    assert.deepEqual((await request('/api/chat/conversations')).json(), [])
    const retry = await send()
    assert.equal(retry.statusCode, 409, retry.body)
    assert.equal(retry.json().submission, 'unknown')
    assert.equal(sent.length, 1)
  })
}

test('recibos de leitura usam as chaves LID originais e confirmam o estado mais avançado no grupo', async t => {
  const { sockets, request, read, tick } = await setup(t)
  const socket = sockets[0]
  const lid = '12345678@lid'
  const direct = { remoteJid: lid, remoteJidAlt: phoneJid, id: 'direct', fromMe: false }
  const group = { remoteJid: groupId, participant: lid, participantAlt: phoneJid, id: 'group', fromMe: false }
  const outgoing = { remoteJid: groupId, id: 'outgoing', fromMe: true }
  socket.ev.emit('messages.upsert', { type: 'notify', messages: [
    message({ key: direct }), message({ key: group }),
    message({ key: outgoing, status: proto.WebMessageInfo.Status.SERVER_ACK })
  ] })
  await tick()
  const path = jid => '/api/chat/conversations/' + encodeURIComponent(jid)
  for (const jid of [phoneJid, groupId]) {
    const result = await request(path(jid) + '/read', { method: 'POST', payload: {} })
    assert.deepEqual(result.json(), { read: 1, unread: 0 })
  }
  assert.deepEqual(read.flat(), [direct, group])
  const status = async () => (await request(path(groupId) + '/messages')).json().messages.find(item => item.id === outgoing.id).status
  for (const [userJid, field, expected] of [
    [lid, 'receiptTimestamp', 3], [lid, 'readTimestamp', 4],
    ['76543@lid', 'receiptTimestamp', 4], ['76543@lid', 'playedTimestamp', 5]
  ]) {
    socket.ev.emit('message-receipt.update', [{ key: outgoing, receipt: { userJid, [field]: 1750000000 } }])
    await tick()
    assert.equal(await status(), expected, field)
  }
})

test('histórico importado e mensagens locais produzem o total lido em lotes até 500', async t => {
  const { sockets, request, read, tick } = await setup(t)
  const socket = sockets[0]
  const lid = '12345678@lid'
  const history = {
    chats: [{ id: lid, unreadCount: 2 }],
    lidPnMappings: [{ lid, pn: phoneJid }],
    messages: [
      message({ key: { remoteJid: lid, id: 'already-read' }, messageTimestamp: 1700000000 }),
      message({ key: { remoteJid: lid, id: 'imported-a' }, messageTimestamp: 1700000001 }),
      message({ key: { remoteJid: lid, id: 'outgoing', fromMe: true }, messageTimestamp: 1700000002 }),
      message({ key: { remoteJid: lid, id: 'imported-b' }, messageTimestamp: 1700000003 })
    ]
  }
  socket.ev.emit('messaging-history.set', history)
  await tick()
  const unread = async () => (await request('/api/chat/conversations')).json()[0].unread
  assert.equal(await unread(), 2)
  socket.ev.emit('messages.upsert', { type: 'notify', messages: Array.from({ length: 499 }, (_, i) =>
    message({ key: { id: 'live-' + i } })) })
  socket.ev.emit('chats.update', [{ id: phoneJid, unreadCount: 1 }])
  await tick()
  assert.equal(await unread(), 501)
  const mark = async () => (await request('/api/chat/conversations/' + encodeURIComponent(phoneJid) + '/read', {
    method: 'POST', payload: {}
  })).json()
  assert.deepEqual(await mark(), { read: 500, unread: 1 })
  assert.deepEqual(await mark(), { read: 1, unread: 0 })
  socket.ev.emit('messaging-history.set', history)
  await tick()
  assert.equal(await unread(), 0)
  assert.deepEqual(await mark(), { read: 0, unread: 0 })
  assert.deepEqual(read.map(keys => keys.length), [500, 1])
  assert.equal(new Set(read.flat().map(key => key.id)).size, 501)
  assert.deepEqual(read.flat().filter(key => key.remoteJid === lid).map(key => key.id).sort(), ['imported-a', 'imported-b'])
})

test('a importação conserva a contagem entre lotes sem consumir a mesma mensagem duas vezes', async t => {
  const { sockets, request, tick, read } = await setup(t)
  const socket = sockets[0]
  const history = (id, offset) => message({ key: { id }, messageTimestamp: 1700000000 + offset })
  const newest = history('newest', 3)
  const older = history('older', 2)
  const unread = async () => (await request('/api/chat/conversations')).json()[0].unread
  socket.ev.emit('messaging-history.set', { chats: [{ id: phoneJid, unreadCount: 2 }], messages: [newest] })
  await tick()
  assert.equal(await unread(), 1)
  const path = '/api/chat/conversations/' + encodeURIComponent(phoneJid) + '/read'
  assert.deepEqual((await request(path, { method: 'POST' })).json(), { read: 1, unread: 0 })
  socket.ev.emit('messaging-history.set', { messages: [history('already-read', 1), older, newest] })
  await tick()
  assert.equal(await unread(), 1)
  assert.deepEqual((await request(path, { method: 'POST' })).json(), { read: 1, unread: 0 })
  assert.deepEqual(read.flat().map(key => key.id), ['newest', 'older'])
  socket.ev.emit('messages.upsert', { type: 'notify', messages: [message({ key: { id: 'live' } })] })
  await tick()
  assert.equal(await unread(), 1)
  socket.ev.emit('chats.update', [{ id: phoneJid, unreadCount: 0 }])
  await tick()
  assert.equal(await unread(), 0)
  const remoteRead = message({ key: { id: 'read-on-phone' } })
  socket.ev.emit('messages.upsert', { type: 'notify', messages: [remoteRead] })
  await tick()
  assert.equal(await unread(), 1)
  socket.ev.emit('messages.update', [{ key: remoteRead.key, update: { status: proto.WebMessageInfo.Status.READ } }])
  await tick()
  assert.equal(await unread(), 0)
})

test('atualizar uma base antiga recupera as não lidas importadas só uma vez', async t => {
  const { app, dir, sockets, tick, wa } = await setup(t)
  sockets[0].ev.emit('messaging-history.set', { messages: [
    message({ key: { id: 'old-1' }, messageTimestamp: 1700000001 }),
    message({ key: { id: 'old-2' }, messageTimestamp: 1700000002 }),
    message({ key: { id: 'old-sent', fromMe: true }, messageTimestamp: 1700000003 })
  ] })
  await tick()
  await app.close()
  const chat = join(dir, 'chat.sqlite')
  const db = new DatabaseSync(chat)
  db.exec('PRAGMA user_version=0; UPDATE chat_conversations SET unread=4')
  db.close()
  const restart = () => buildApp(wa, token, join(dir, 'channels.sqlite'), settingsForChat(), false, chat)
  for (const expected of [2, 0]) {
    const restored = await restart()
    try {
      const list = await restored.inject({ url: '/api/chat/conversations', headers: auth })
      assert.equal(list.json()[0].unread, expected)
      const read = await restored.inject({ method: 'POST', url: '/api/chat/conversations/' + encodeURIComponent(phoneJid) + '/read', headers: auth })
      assert.deepEqual(read.json(), { read: expected, unread: 0 })
    } finally { await restored.close() }
  }
})

test('a paginação aceita apenas limites inteiros entre 1 e 100 e usa 50 por omissão', async t => {
  const { sockets, request, tick, wa } = await setup(t)
  sockets[0].ev.emit('messages.upsert', { type: 'notify', messages: Array.from({ length: 55 }, (_, i) =>
    message({ key: { id: 'limit-' + i } })) })
  await tick()
  const path = '/api/chat/conversations/' + encodeURIComponent(phoneJid) + '/messages'
  for (const query of ['0', '-1', '101', '1.5', 'Infinity', 'abc', '', '1%0A', '1&limit=2']) {
    assert.equal((await request(path + '?limit=' + query)).statusCode, 400, query)
  }
  assert.equal((await request(path)).json().messages.length, 50)
  assert.equal((await request(path + '?limit=1')).json().messages.length, 1)
  assert.equal((await request(path + '?limit=100')).json().messages.length, 55)
  await wa.stop()
  assert.equal((await request(path + '?limit=101', { session: null })).statusCode, 400)
})

test('a paginação de Conversas rejeita cursores malformados e percorre mensagens com a mesma data', async t => {
  const { sockets, request, tick } = await setup(t)
  const messageTimestamp = 1700000000
  incoming(sockets[0], ...['a:1', 'b', 'c'].map(id => message({ key: { id }, messageTimestamp })))
  await tick()
  const path = '/api/chat/conversations/' + encodeURIComponent(phoneJid) + '/messages?limit=1'
  const first = (await request(path)).json()
  const page = before => request(path + '&before=' + encodeURIComponent(before))
  for (const before of ['', first.next + '=', first.next + '!', Buffer.from(':b').toString('base64url'),
    Buffer.from(' 1700000000000:b').toString('base64url')]) {
    assert.equal((await page(before)).statusCode, 400, JSON.stringify(before))
  }
  const second = (await page(first.next)).json()
  const last = (await page(second.next)).json()
  assert.deepEqual([first, second, last].map(result => result.messages[0].id), ['c', 'b', 'a:1'])
  assert.equal(last.next, null)
})

test('Conversas • conserva as coordenadas zero nas localizações recebidas', async t => {
  const { sockets, request, tick } = await setup(t)
  const map = (id, locationMessage) => message({ key: { id }, message: { locationMessage } })
  incoming(sockets[0], map('origin', { degreesLatitude: 0, degreesLongitude: 0 }),
    map('meridian', { degreesLatitude: -12, degreesLongitude: 0 }),
    map('named', { name: 'Local de teste', degreesLatitude: 0, degreesLongitude: 0 }))
  await tick()
  const { messages } = (await request('/api/chat/conversations/' + encodeURIComponent(phoneJid) + '/messages')).json()
  assert.deepEqual(messages.map(({ id, type, text }) => [id, type, text]), [
    ['meridian', 'location', '-12, 0'], ['named', 'location', 'Local de teste'], ['origin', 'location', '0, 0']
  ])
})

test('miniaturas • descodifica elementos raster e ignora formatos fora do contrato de imagens', async t => {
  const { sockets, request, tick } = await setup(t)
  const socket = sockets[0]
  const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="2" height="2"><rect width="2" height="2" fill="red"/></svg>')
  const png = await sharp({ create: { width: 2, height: 2, channels: 3, background: '#009966' } }).png().toBuffer()
  socket.downloadMediaMessage = async ({ key }) => mediaStream(key.id === 'raster-fallback' ? png : svg)
  incoming(socket,
    message({ key: { id: 'raster-embedded' }, message: { imageMessage: { jpegThumbnail: png, mimetype: 'image/png' } } }),
    message({ key: { id: 'raster-fallback' }, message: { imageMessage: { jpegThumbnail: svg, mimetype: 'image/png' } } }),
    message({ key: { id: 'other-format' }, message: { imageMessage: { mimetype: 'image/svg+xml' } } }))
  await tick()
  const thumbnail = id => request('/api/chat/media?' + new URLSearchParams({ jid: phoneJid, id, thumbnail: '1' }))
  const embedded = await thumbnail('raster-embedded')
  const fallback = await thumbnail('raster-fallback')
  assert.equal(embedded.statusCode, 200)
  assert.equal(fallback.statusCode, 200)
  assert.equal(embedded.headers['content-type'], 'image/jpeg')
  assert.deepEqual(fallback.rawPayload, embedded.rawPayload)
  assert.equal((await thumbnail('other-format')).statusCode, 404)
})

test('Conversas • valida parâmetros repetidos e valores de consulta', async t => {
  const { sockets, request, tick, dir } = await setup(t)
  const socket = sockets[0]
  const image = await sharp({ create: { width: 2, height: 2, channels: 3, background: '#009966' } }).png().toBuffer()
  socket.downloadMediaMessage = async () => mediaStream(image)
  incoming(socket, message({ key: { id: 'query-photo' }, message: { imageMessage: { mimetype: 'image/png' } } }))
  await tick()
  const conversation = '/api/chat/conversations/' + encodeURIComponent(phoneJid)
  for (const query of ['jid=' + encodeURIComponent(phoneJid) + '&id=query-photo&thumbnail=2',
    'jid=' + encodeURIComponent(phoneJid) + '&id=query-photo&thumbnail=1&thumbnail=1']) {
    assert.equal((await request('/api/chat/media?' + query)).statusCode, 400, query)
  }
  assert.equal((await request('/api/chat/media?jid=' + encodeURIComponent(phoneJid) + '&id=query-photo&thumbnail=1')).statusCode, 200)
  assert.equal((await request('/api/chat/conversations?q=a&q=b')).statusCode, 400)
  assert.equal((await request('/api/chat/conversations?locale=en&locale=pt-PT')).statusCode, 400)
  assert.equal((await request(conversation + '/messages?filter=photos&filter=photos')).statusCode, 400)
  assert.equal((await request(conversation + '/avatar?size=full&size=full')).statusCode, 400)
  const db = new DatabaseSync(join(dir, 'chat.sqlite'))
  t.after(() => db.close())
  assert.ok(db.prepare('SELECT 1 FROM chat_messages WHERE id=?').get('query-photo'))
})

test('Conversas • ativar histórico repete a escrita quando o SQLite está ocupado', async t => {
  const { dir, request } = await setup(t)
  const db = new DatabaseSync(join(dir, 'chat.sqlite'))
  t.after(() => db.close())
  db.exec('BEGIN IMMEDIATE')
  const pending = request('/api/chat/activate', { method: 'POST', payload: {} })
  setTimeout(() => {
    try { db.exec('ROLLBACK') } catch {}
  }, 45)
  const response = await pending
  assert.equal(response.statusCode, 200, response.body)
  assert.equal(response.json().enabled, true)
})

test('Conversas • trocar a sessão durante a leitura devolve conflito de sessão', async t => {
  const { sockets, request, tick, wa } = await setup(t)
  const socket = sockets[0]
  incoming(socket, message({ key: { id: 'read-session' } }))
  await tick()
  const started = Promise.withResolvers()
  const release = Promise.withResolvers()
  socket.readMessages = async () => { started.resolve(); await release.promise }
  const pending = request('/api/chat/conversations/' + encodeURIComponent(phoneJid) + '/read', { method: 'POST', payload: {} })
  await started.promise
  await wa.logout()
  sockets.at(-1).open()
  release.resolve()
  const response = await pending
  assert.equal(response.statusCode, 409, response.body)
  assert.equal(response.headers['x-session-changed'], '1')
})

test('Conversas • envio espera pelo desbloqueio do SQLite antes de submeter', async t => {
  const { dir, request, sent } = await setup(t)
  const db = new DatabaseSync(join(dir, 'chat.sqlite'))
  t.after(() => db.close())
  db.exec('BEGIN IMMEDIATE')
  let settled = false
  const pending = request('/api/chat/conversations/' + encodeURIComponent(phoneJid) + '/messages', {
    method: 'POST', payload: { text: 'Aguarda SQLite', key: 'send-after-lock' }
  })
  void pending.then(() => { settled = true }, () => { settled = true })
  await sleep(45)
  assert.equal(settled, false)
  assert.equal(sent.length, 0)
  db.exec('ROLLBACK')
  const response = await pending
  assert.equal(response.statusCode, 201, response.body)
  assert.equal(response.json().id, 'out-1')
  assert.equal(sent.length, 1)
})

test('Conversas • trocar a sessão ao abrir uma conversa devolve conflito de sessão', async t => {
  const { sockets, request, wa } = await setup(t)
  const started = Promise.withResolvers()
  const release = Promise.withResolvers()
  const socket = sockets[0]
  socket.onWhatsApp = async () => {
    started.resolve()
    await release.promise
    return [{ exists: true, jid: phoneJid }]
  }
  t.after(() => release.resolve())
  const pending = request('/api/chat/conversations', { method: 'POST', payload: { to: phone } })
  await started.promise
  await wa.logout()
  sockets.at(-1).open()
  release.resolve()
  const response = await pending
  assert.equal(response.statusCode, 409, response.body)
  assert.equal(response.headers['x-session-changed'], '1')
})

test('Conversas • trocar a sessão durante um envio devolve conflito e mantém resultado incerto', async t => {
  const { dir, sockets, request, wa } = await setup(t)
  const started = Promise.withResolvers()
  const release = Promise.withResolvers()
  const socket = sockets[0]
  const sendMessage = socket.sendMessage.bind(socket)
  socket.sendMessage = async (...args) => {
    started.resolve()
    await release.promise
    return sendMessage(...args)
  }
  t.after(() => release.resolve())
  const pending = request('/api/chat/conversations/' + encodeURIComponent(phoneJid) + '/messages', {
    method: 'POST', payload: { text: 'Olá', key: 'send-session-change' }
  })
  await started.promise
  await wa.logout()
  sockets.at(-1).open()
  release.resolve()
  const response = await pending
  assert.equal(response.statusCode, 409, response.body)
  assert.equal(response.headers['x-session-changed'], '1')
  assert.equal(response.json().submission, 'unknown')
  const db = new DatabaseSync(join(dir, 'chat.sqlite'))
  try {
    assert.equal(db.prepare('SELECT status FROM chat_sends WHERE key=?').get('send-session-change').status, 'unknown')
  } finally { db.close() }
})

test('Conversas • repetir um encaminhamento concluído após apagar a origem devolve o resultado guardado', async t => {
  const { sockets, request, tick, sent } = await setup(t)
  assert.equal((await request('/api/chat/conversations', { method: 'POST', payload: { to: groupId } })).statusCode, 201)
  const source = message({ key: { remoteJid: phoneJid, id: 'forward-deleted-source' } })
  incoming(sockets[0], source)
  await tick()
  const path = '/api/chat/conversations/' + encodeURIComponent(phoneJid) + '/messages/forward-deleted-source/actions'
  const body = { action: 'forward', to: groupId, key: 'forward-after-delete' }
  const first = await request(path, { method: 'POST', payload: body })
  assert.equal(first.statusCode, 200, first.body)
  sockets[0].ev.emit('messages.delete', { keys: [source.key] })
  await tick()
  const replay = await request(path, { method: 'POST', payload: body })
  assert.equal(replay.statusCode, 200, replay.body)
  assert.equal(replay.json().id, first.json().id)
  assert.equal(sent.length, 1)
})

test('Conversas • associar um LID redige o conteúdo de visualização única nas duas moradas', async t => {
  const { dir, sockets, request, tick, wa } = await setup(t)
  incoming(sockets[0], message({ key: { id: 'seed-conversation' }, messageTimestamp: 50 }))
  await tick()
  const { owner } = wa.account()
  const lid = '70000000000077@lid'
  const db = new DatabaseSync(join(dir, 'chat.sqlite'))
  t.after(() => db.close())
  const secret = JSON.stringify({ viewOnceMessage: { message: { imageMessage: { caption: 'segredo', mimetype: 'image/png' } } } })
  db.prepare(`INSERT INTO chat_messages(owner,chat_jid,id,from_me,sender,timestamp,type,text,status,media_status,raw,is_read,forwardable)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(owner, lid, 'vo-merge', 0, lid, 100000, 'image', 'legenda', 4, 'view_once', secret, 1, 1)
  db.prepare(`INSERT INTO chat_messages(owner,chat_jid,id,from_me,sender,timestamp,type,text,status,quoted_id,quoted_text,is_read)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`).run(owner, lid, 'vo-quote', 0, lid, 101000, 'text', 'resposta', 4, 'vo-merge', 'legenda', 1)
  db.prepare(`INSERT INTO chat_messages(owner,chat_jid,id,from_me,sender,timestamp,type,text,status,quoted_id,quoted_text,is_read)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`).run(owner, phoneJid, 'vo-quote-new', 0, phoneJid, 101000, 'text', 'resposta', 4, 'vo-merge', 'legenda', 1)
  db.prepare('INSERT INTO chat_webhook_queue(id,owner,body,next_at,expires_at) VALUES (?,?,?,?,?)')
    .run('vo-event', owner, JSON.stringify({ message: { id: 'vo-merge', chatJid: lid, text: 'legenda', mediaMime: 'image/png' } }), Date.now() + 60000, Date.now() + 120000)
  sockets[0].ev.emit('lid-mapping.update', { lid, pn: phoneJid })
  await tick()
  const row = db.prepare('SELECT chat_jid,text,raw,media_status FROM chat_messages WHERE owner=? AND id=?').get(owner, 'vo-merge')
  assert.deepEqual({ ...row }, { chat_jid: phoneJid, text: '', raw: secret, media_status: 'view_once' })
  assert.equal(db.prepare('SELECT last_text FROM chat_conversations WHERE owner=? AND jid=?').get(owner, phoneJid).last_text, 'resposta')
  assert.equal(db.prepare('SELECT 1 FROM chat_conversations WHERE owner=? AND jid=?').get(owner, lid), undefined)
  for (const id of ['vo-quote', 'vo-quote-new']) {
    assert.equal(db.prepare('SELECT quoted_text FROM chat_messages WHERE owner=? AND id=?').get(owner, id).quoted_text, null)
  }
  assert.deepEqual(JSON.parse(db.prepare('SELECT body FROM chat_webhook_queue WHERE id=?').get('vo-event').body).message,
    { id: 'vo-merge', chatJid: lid, text: '', mediaMime: null, mediaName: null })
})

test('Conversas • a fusão de uma conversa não reabre multimédia de visualização única já aberta', async t => {
  const { sockets, request, tick } = await setup(t)
  const socket = sockets[0]
  const lid = '70000000000077@lid'
  const id = 'view-once-duplicate'
  const photo = { viewOnceMessageV2: { message: { imageMessage: { mimetype: 'image/png' } } } }
  const media = jid => '/api/chat/media?' + new URLSearchParams({ jid, id })
  incoming(socket,
    message({ key: { id, remoteJid: lid }, message: photo }),
    message({ key: { id }, message: photo }))
  await tick()
  assert.equal((await request(media(lid))).statusCode, 200)

  socket.ev.emit('lid-mapping.update', { lid, pn: phoneJid })
  await tick()
  const history = await request('/api/chat/conversations/' + encodeURIComponent(phoneJid) + '/messages')
  assert.equal(history.json().messages.find(item => item.id === id).mediaStatus, 'view_once_opened')
  assert.equal((await request(media(phoneJid))).statusCode, 404)
})

test('Conversas • migração limpa citações antigas de visualização única sem a mensagem original', async t => {
  const { dir, sockets, request, restart, tick, wa } = await setup(t)
  incoming(sockets[0], message({ key: { id: 'legacy-quote' } }))
  await tick()
  const { owner } = wa.account()
  const db = new DatabaseSync(join(dir, 'chat.sqlite'))
  try {
    const raw = JSON.stringify({ extendedTextMessage: { text: 'Resposta antiga', contextInfo: {
      stanzaId: 'legacy-once', quotedMessage: { viewOnceMessage: { message: {
        imageMessage: { caption: 'Legenda privada', mimetype: 'image/png' }
      } } }
    } } })
    db.prepare('UPDATE chat_messages SET raw=?,quoted_id=?,quoted_text=? WHERE owner=? AND id=?')
      .run(raw, 'legacy-once', 'Legenda privada', owner, 'legacy-quote')
    db.exec('PRAGMA user_version=3')
  } finally { db.close() }
  await restart()
  const check = new DatabaseSync(join(dir, 'chat.sqlite'))
  try {
    const row = check.prepare('SELECT raw,quoted_text FROM chat_messages WHERE owner=? AND id=?').get(owner, 'legacy-quote')
    assert.equal(row.quoted_text, null)
    assert.equal(JSON.parse(row.raw).extendedTextMessage.contextInfo.quotedMessage, undefined)
  } finally { check.close() }
})

test('Conversas • nova associação PN conserva o histórico já fundido do LID', async t => {
  const { sockets, request, tick } = await setup(t)
  const socket = sockets[0]
  const lid = '70000000000066@lid'
  const pn1 = '351933333333@s.whatsapp.net'
  const pn2 = '351944444444@s.whatsapp.net'
  incoming(socket, message({ key: { remoteJid: lid, id: 'remap-photo' },
    message: { imageMessage: { mimetype: 'image/png' } } }))
  await tick()
  socket.ev.emit('lid-mapping.update', { lid, pn: pn1 })
  await tick()
  const view = async jid => (await request('/api/chat/conversations/' + encodeURIComponent(jid) + '/messages')).json()
  assert.equal((await view(pn1)).messages[0].id, 'remap-photo')
  socket.ev.emit('lid-mapping.update', { lid, pn: pn2 })
  await tick()
  const remapped = await view(pn2)
  assert.deepEqual(remapped.messages.map(row => row.id), ['remap-photo'])
  assert.equal((await view(pn1)).messages.length, 0)
  assert.deepEqual((await request('/api/chat/conversations')).json().map(row => row.jid), [pn2])
  incoming(socket, message({ key: { remoteJid: lid, id: 'remap-next' }, message: { conversation: 'Depois' } }))
  await tick()
  assert.deepEqual((await view(pn2)).messages.map(row => row.id).sort(), ['remap-next', 'remap-photo'])
  assert.equal((await request('/api/chat/conversations')).json().length, 1)
  const media = await request('/api/chat/media?jid=' + encodeURIComponent(pn2) + '&id=remap-photo')
  assert.equal(media.statusCode, 200, media.body)
  assert.equal(media.rawPayload.toString(), 'imagem')
})

test('Conversas • edição e revogação protocolares exigem a autoria da mensagem', async t => {
  const { sockets, request, tick } = await setup(t)
  const socket = sockets[0]
  const victim = { remoteJid: groupId, participant: phoneJid, id: 'spoof-target', fromMe: false }
  const attacker = '351922222222@s.whatsapp.net'
  incoming(socket, message({ key: victim, message: { conversation: 'Original' } }))
  await tick()
  const path = '/api/chat/conversations/' + encodeURIComponent(groupId) + '/messages'
  const read = async () => (await request(path)).json().messages.find(row => row.id === 'spoof-target')

  const attackerKey = { ...victim, participant: attacker, id: 'attacker-message' }
  incoming(socket, message({
    key: attackerKey,
    message: { protocolMessage: {
      key: victim, type: proto.Message.ProtocolMessage.Type.MESSAGE_EDIT,
      editedMessage: { conversation: 'Forjada por protocolo' }
    } }
  }))
  socket.ev.emit('messages.update', [{
    key: { ...victim, participant: attacker },
    update: { message: { editedMessage: { message: { conversation: 'Forjada por update' } } } }
  }])
  incoming(socket, message({
    key: attackerKey,
    message: { protocolMessage: { key: victim, type: proto.Message.ProtocolMessage.Type.REVOKE } }
  }))
  socket.ev.emit('messages.update', [{
    key: { ...victim, participant: attacker },
    update: { message: null, messageStubType: proto.WebMessageInfo.StubType.REVOKE }
  }])
  await tick()
  let stored = await read()
  assert.equal(stored.text, 'Original')
  assert.equal(stored.edited, false)
  assert.equal(stored.deleted, false)

  incoming(socket, message({
    key: { ...victim, id: 'legitimate-edit' },
    message: { protocolMessage: {
      key: victim, type: proto.Message.ProtocolMessage.Type.MESSAGE_EDIT,
      editedMessage: { conversation: 'Editada pelo autor' }
    } }
  }))
  await tick()
  stored = await read()
  assert.equal(stored.text, 'Editada pelo autor')
  assert.equal(stored.edited, true)

  socket.ev.emit('messages.update', [{
    key: { ...victim, participant: phoneJid },
    update: { message: { editedMessage: { message: { conversation: 'Editada por update' } } } }
  }])
  await tick()
  stored = await read()
  assert.equal(stored.text, 'Editada por update')
  assert.equal(stored.edited, true)

  socket.ev.emit('messages.update', [{
    key: { ...victim, participant: phoneJid },
    update: { message: null, messageStubType: proto.WebMessageInfo.StubType.REVOKE }
  }])
  await tick()
  stored = await read()
  assert.equal(stored.deleted, true)
  assert.equal(stored.text, '')
})

const webhookPath = '/api/chat/webhook'
const webhookQueuePath = webhookPath + '/queue'
const incoming = (socket, ...messages) => socket.ev.emit('messages.upsert', { type: 'notify', messages })
const setWebhook = (request, url, enabled = true, options = {}) =>
  request(webhookPath, { method: 'PUT', payload: { url, enabled }, ...options })
const setWebhookDelivery = (request, url, delivery) => setWebhook(request, url, true, { payload: { url, enabled: true, delivery } })

async function waitForWebhook(check, timeout = 7000) {
  const end = Date.now() + timeout
  do {
    const value = await check()
    if (value) return value
    await sleep(100)
  } while (Date.now() < end)
  assert.fail('Tempo de espera esgotado nos testes do webhook')
}

async function webhookReceiver(t, respond = (_, res) => res.writeHead(204).end()) {
  const deliveries = []
  const server = createServer(async (req, res) => {
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    const delivery = { method: req.method, url: req.url, headers: req.headers, body: JSON.parse(Buffer.concat(chunks).toString()) }
    deliveries.push(delivery)
    respond(delivery, res)
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => {
    server.closeAllConnections()
    return new Promise(resolve => server.close(resolve))
  })
  return { origin: 'http://127.0.0.1:' + server.address().port, deliveries }
}

test('webhook • usa a versão redigida numa mensagem reclassificada durante uma entrega', async t => {
  const firstClosed = Promise.withResolvers()
  const receiver = await webhookReceiver(t, (delivery, response) => {
    if (delivery.body.message.text) response.once('close', firstClosed.resolve)
    else response.writeHead(204).end()
  })
  const { request, sockets, tick } = await setup(t, { webhookOrigins: [receiver.origin] })
  assert.equal((await setWebhook(request, receiver.origin)).statusCode, 200)
  const key = { id: 'classification-update' }
  const image = { imageMessage: { caption: 'Legenda de teste', mimetype: 'image/png' } }
  incoming(sockets[0], message({ key, message: image }))
  await waitForWebhook(() => receiver.deliveries.length === 1)
  incoming(sockets[0], message({ key, message: { viewOnceMessageV2: { message: image } } }))
  await tick()
  const state = await waitForWebhook(async () => {
    const status = (await request(webhookPath)).json()
    return status.lastAttempt?.status === 204 && status
  })
  await firstClosed.promise
  assert.equal(state.pending, 0)
  assert.equal(receiver.deliveries.length, 2)
  const [first, second] = receiver.deliveries
  assert.equal(second.headers['idempotency-key'], first.headers['idempotency-key'])
  assert.deepEqual([second.body.message.text, second.body.message.mediaMime, second.body.message.mediaName], ['', null, null])
})

test('webhook respeita Retry-After em segundos e em data até à expiração da entrega', async t => {
  const until = new Date(Date.now() + 180_000).toUTCString()
  const responses = {
    seconds: [429, '120'], date: [503, until], expired: [429, '172800'], invalid: [503, 'inválido']
  }
  const { origin, deliveries } = await webhookReceiver(t, ({ body }, res) => {
    const [status, delay] = responses[body.message.id]
    res.writeHead(status, { 'Retry-After': delay }).end()
  })
  const { sockets, request, restart } = await setup(t, { webhookOrigins: [origin] })
  assert.equal((await setWebhook(request, origin)).statusCode, 200)
  incoming(sockets[0], ...Object.keys(responses).map(id => message({ key: { id }, message: { conversation: id } })))
  const queue = await waitForWebhook(async () => {
    const { items } = (await request(webhookQueuePath)).json()
    return items.length === 4 && items.every(item => item.attempts === 1) && items
  })
  const byMessage = id => queue.find(item => item.id === deliveries.find(delivery => delivery.body.message.id === id).body.id)
  const seconds = byMessage('seconds')
  const submittedAt = seconds.nextAttemptAt - 120_000
  assert.ok(Math.abs(Date.now() - submittedAt) < 5000)
  assert.equal(byMessage('date').nextAttemptAt, Date.parse(until))
  assert.ok(Math.abs(byMessage('expired').nextAttemptAt - submittedAt - 86_400_000) < 5000)
  assert.ok(Math.abs(byMessage('invalid').nextAttemptAt - submittedAt - 5000) < 2000)
  await restart()
  assert.deepEqual((await request(webhookQueuePath)).json().items, queue)
})

test('fila do webhook antecipa a tentativa com o mesmo ID, cancela pedidos e continua a entregar', async t => {
  const closed = new Set()
  let first = true
  const { origin, deliveries } = await webhookReceiver(t, (delivery, response) => {
    const id = delivery.body.message.id
    if (id === 'retry-queue' && first) {
      first = false
      return response.writeHead(503).end()
    }
    if (id === 'after-clear') return response.writeHead(204).end()
    response.on('close', () => closed.add(id))
  })
  const { dir, sockets, request } = await setup(t, { webhookOrigins: [origin] })
  const read = async () => (await request(webhookQueuePath)).json()
  const retry = id => request(webhookQueuePath + '/' + id + '/retry', { method: 'PUT' })
  const cancel = id => request(webhookQueuePath + (id ? '/' + id : ''), { method: 'DELETE' })
  assert.equal((await setWebhook(request, origin)).statusCode, 200)

  incoming(sockets[0], message({ key: { id: 'retry-queue' } }))
  const waiting = await waitForWebhook(async () => (await read()).items.find(item => item.state === 'waiting'))
  assert.deepEqual(waiting.lastError, { status: 503, error: null })
  assert.equal(waiting.messageType, 'text')
  assert.equal(waiting.attempts, 1)
  const db = new DatabaseSync(join(dir, 'chat.sqlite'))
  t.after(() => db.close())
  const expiry = () => db.prepare('SELECT expires_at FROM chat_webhook_queue WHERE id=?').get(waiting.id).expires_at
  const expiresAt = expiry()
  db.prepare('UPDATE chat_webhook_queue SET next_at=? WHERE id=?').run(Date.now() + 60000, waiting.id)

  incoming(sockets[0], ...Array.from({ length: 4 }, (_, n) => message({ key: { id: 'hold-' + n } })))
  await waitForWebhook(() => deliveries.length === 5)
  const pending = await read()
  assert.equal(pending.total, 5)
  const active = pending.items.find(item => item.state === 'in_flight')
  assert.equal(active.nextAttemptAt, null)
  assert.equal((await retry(active.id)).statusCode, 409)

  const advanced = await retry(waiting.id)
  assert.equal(advanced.statusCode, 200, advanced.body)
  assert.ok(advanced.json().nextAttemptAt < waiting.nextAttemptAt)
  assert.equal(expiry(), expiresAt)
  assert.equal((await read()).items.find(item => item.id === waiting.id).state, 'ready')
  assert.equal((await retry(waiting.id)).statusCode, 409)
  assert.equal(deliveries.length, 5)

  const cancelledDelivery = deliveries.find(delivery => delivery.body.id === active.id).body.message.id
  assert.deepEqual((await cancel(active.id)).json(), { cancelled: 1 })
  await waitForWebhook(() => closed.has(cancelledDelivery) && deliveries.length === 6)
  assert.equal(deliveries[5].body.id, waiting.id)
  assert.equal(deliveries[5].headers['idempotency-key'], deliveries[0].headers['idempotency-key'])
  assert.equal(expiry(), expiresAt)
  assert.equal((await cancel(active.id)).statusCode, 404)

  assert.deepEqual((await cancel()).json(), { cancelled: 4 })
  await waitForWebhook(() => closed.size === 5)
  assert.deepEqual(await read(), { total: 0, items: [], next: null })
  assert.deepEqual((await cancel()).json(), { cancelled: 0 })
  assert.equal((await request(webhookPath)).json().enabled, true)
  incoming(sockets[0], message({ key: { id: 'after-clear' } }))
  await waitForWebhook(() => deliveries.length === 7)
  await waitForWebhook(async () => (await read()).total === 0)
  assert.equal(deliveries[6].body.message.id, 'after-clear')
  assert.equal((await retry(deliveries[6].body.id)).statusCode, 404)
})

test('fila do webhook pagina por expiração e ID, migra entradas antigas e isola contas', async t => {
  const { origin } = await webhookReceiver(t, (_, response) => response.writeHead(429).end())
  const { dir, wa, sockets, request, restart } = await setup(t, { webhookOrigins: [origin] })
  await setWebhook(request, origin)
  const ownerA = wa.account().owner
  const db = new DatabaseSync(join(dir, 'chat.sqlite'))
  t.after(() => db.close())
  db.exec('ALTER TABLE chat_webhook_queue DROP COLUMN last_error')
  const queueId = n => '00000000-0000-4000-8000-' + String(n).padStart(12, '0')
  const now = Date.now()
  db.exec('BEGIN')
  const insert = db.prepare('INSERT INTO chat_webhook_queue(id,owner,body,attempts,next_at,expires_at) VALUES (?,?,?,1,?,?)')
  for (let n = 106; n >= 1; n--) {
    const body = JSON.stringify({ id: queueId(n), message: { type: 'document', text: 'conteúdo privado de teste' } })
    insert.run(queueId(n), ownerA, body, now + 60000, now + 120000 + n % 2)
  }
  const expiredId = queueId(107)
  insert.run(expiredId, ownerA, JSON.stringify({ message: { type: 'text' } }), now + 60000, now - 1)
  db.exec('COMMIT')
  await restart()

  const first = await request(webhookQueuePath)
  assert.equal(first.statusCode, 200, first.body)
  assert.equal(first.headers['cache-control'], 'no-store')
  assert.ok(!first.body.includes('conteúdo privado de teste'))
  const { total, items, next } = first.json()
  assert.equal(total, 106)
  assert.equal(items.length, 50)
  assert.deepEqual(items[0], {
    id: queueId(2), messageType: 'document', attempts: 1, state: 'waiting', nextAttemptAt: now + 60000, lastError: null
  })
  const second = (await request(webhookQueuePath + '?after=' + next + '&limit=100')).json()
  const ordered = Array.from({ length: 106 }, (_, n) => n + 1).sort((a, b) => a % 2 - b % 2 || a - b).map(queueId)
  assert.deepEqual([...items, ...second.items].map(item => item.id), ordered)
  assert.equal(second.total, 106)
  assert.equal(second.next, null)
  for (const query of ['limit=0', 'limit=101', 'limit=1.5', 'limit=1&limit=2', 'after=', 'after=invalid']) {
    assert.equal((await request(webhookQueuePath + '?' + query)).statusCode, 400, query)
  }
  for (const [path, method] of [[webhookQueuePath, 'DELETE'], [webhookQueuePath + '/' + items[0].id, 'DELETE'],
    [webhookQueuePath + '/' + items[0].id + '/retry', 'PUT']]) {
    assert.equal((await request(path, { method, session: null })).statusCode, 400)
    const stale = await request(path, { method, session: 'sessao-anterior-de-teste' })
    assert.equal(stale.statusCode, 409)
    assert.equal(stale.headers['x-session-changed'], '1')
  }
  assert.equal((await request(webhookQueuePath + '/' + expiredId, { method: 'DELETE' })).statusCode, 404)
  assert.equal((await request(webhookQueuePath + '/' + expiredId + '/retry', { method: 'PUT' })).statusCode, 404)

  await wa.logout()
  sockets.at(-1).open({ id: '222222222@s.whatsapp.net' })
  assert.equal((await request(webhookQueuePath)).json().total, 0)
  assert.equal((await request(webhookQueuePath + '/' + items[0].id, { method: 'DELETE' })).statusCode, 404)
  assert.equal((await request(webhookQueuePath + '/' + items[0].id + '/retry', { method: 'PUT' })).statusCode, 404)
  await setWebhook(request, origin)
  incoming(sockets.at(-1), message({ key: { id: 'account-b-queue' } }))
  const other = await waitForWebhook(async () => (await request(webhookQueuePath)).json().items.find(item => item.lastError?.status === 429))
  await restart()
  assert.deepEqual((await request(webhookQueuePath)).json().items, [other])
  assert.deepEqual((await request(webhookQueuePath, { method: 'DELETE' })).json(), { cancelled: 1 })

  await wa.logout()
  sockets.at(-1).open()
  assert.equal((await request(webhookQueuePath)).json().total, 106)
})

test('fila do webhook confirma a conta e a sessão após uma espera pelo SQLite', { timeout: 10000 }, async t => {
  const { origin } = await webhookReceiver(t, (_, response) => response.writeHead(503).end())
  const { dir, wa, sockets, request } = await setup(t, { webhookOrigins: [origin] })
  await setWebhook(request, origin)
  incoming(sockets[0], message({ key: { id: 'locked-queue' } }))
  const item = await waitForWebhook(async () => (await request(webhookQueuePath)).json().items.find(item => item.state === 'waiting'))
  const db = new DatabaseSync(join(dir, 'chat.sqlite'))
  t.after(() => db.close())
  db.exec('BEGIN IMMEDIATE')

  const originalOwner = wa.chatOwner.bind(wa)
  const checked = Promise.withResolvers()
  let reads = 0
  wa.chatOwner = () => {
    if (++reads === 2) checked.resolve()
    return originalOwner()
  }
  const removing = request(webhookQueuePath + '/' + item.id, { method: 'DELETE' })
  try {
    await checked.promise
    await wa.logout()
    sockets.at(-1).open({ id: '222222222@s.whatsapp.net' })
  } finally {
    db.exec('ROLLBACK')
    wa.chatOwner = originalOwner
  }
  const result = await removing
  assert.equal(result.statusCode, 409, result.body)
  assert.equal(result.headers['x-session-changed'], '1')
  assert.ok(db.prepare('SELECT 1 FROM chat_webhook_queue WHERE id=?').get(item.id))
  assert.equal((await request(webhookQueuePath)).json().total, 0)
})

test('webhook entrega as mensagens novas individuais e de grupo, incluindo as recebidas após reconexão', async t => {
  const { origin, deliveries } = await webhookReceiver(t)
  const { sockets, request, tick } = await setup(t, { webhookOrigins: [origin] })
  const path = '/hooks/whatsapp?origem=chat&canal=equipa%2Fteste&canal=outro'
  const first = sockets[0]
  assert.deepEqual((await request(webhookPath)).json(), { url: '', enabled: false, pending: 0, lastAttempt: null })
  incoming(first, message({ key: { id: 'disabled' } }))
  await tick()
  const saved = await setWebhook(request, origin + path)
  assert.equal(saved.statusCode, 200, saved.body)
  assert.equal(saved.json().url, origin + path)
  assert.equal(saved.headers['cache-control'], 'no-store')
  const stale = await setWebhook(request, origin, false, { session: 'sessao-antiga' })
  assert.equal(stale.statusCode, 409)
  assert.equal(stale.headers['x-session-changed'], '1')

  const timestamp = 1780000000
  const individual = message({ key: { id: 'individual' }, messageTimestamp: timestamp })
  const group = message({ key: { id: 'group', remoteJid: groupId, participant: phoneJid }, messageTimestamp: timestamp,
    message: { documentWithCaptionMessage: { message: { documentMessage: {
      caption: 'Relatório de teste', mimetype: 'application/pdf', fileName: 'relatorio.pdf'
    } } } }
  })
  incoming(first, individual, group, individual, message({ key: { id: 'self', fromMe: true } }),
    message({ key: { id: 'edit-protocol' }, message: { protocolMessage: {
      key: individual.key, type: proto.Message.ProtocolMessage.Type.MESSAGE_EDIT, editedMessage: { conversation: 'Editada' }
    } } }),
    message({ key: { id: 'edit-wrapper' }, message: { editedMessage: { message: { conversation: 'Edição' } } } }),
    message({ key: { id: 'nested-edit' }, message: { ephemeralMessage: {
      message: { editedMessage: { message: { conversation: 'Edição temporária' } } }
    } } }),
    message({ key: { id: 'reaction' }, message: { reactionMessage: { key: individual.key, text: '👍' } } }))
  first.ev.emit('messages.reaction', [{ key: individual.key, reaction: { text: '👍', key: individual.key } }])
  const activated = await request('/api/chat/activate', { method: 'POST', payload: {} })
  assert.equal(activated.json().reconnecting, true)
  const second = await waitForWebhook(() => sockets[1])
  second.open()
  const imported = message({ key: { id: 'imported' } })
  second.ev.emit('messaging-history.set', { messages: [imported], isLatest: true })
  second.ev.emit('messages.upsert', { type: 'append', messages: [individual, imported, message({ key: { id: 'offline' } })] })

  await waitForWebhook(() => deliveries.length >= 3)
  const state = await waitForWebhook(async () => {
    const state = (await request(webhookPath)).json()
    return state.pending === 0 && state.lastAttempt?.result === 'delivered' && state
  })
  assert.equal(state.lastAttempt.status, 204)
  assert.deepEqual(deliveries.map(item => item.body.message.id).sort(), ['group', 'individual', 'offline'])
  assert.equal(new Set(deliveries.map(item => item.body.id)).size, 3)
  for (const delivery of deliveries) {
    assert.equal(delivery.method, 'POST')
    assert.equal(delivery.url, path)
    assert.equal(delivery.headers['content-type'], 'application/json')
    assert.equal(delivery.headers.authorization, undefined)
    assert.equal(delivery.headers['idempotency-key'], delivery.body.id)
    assert.equal(delivery.body.type, 'chat.message.received')
  }
  assert.deepEqual(deliveries.find(item => item.body.message.id === 'group').body.message, {
    id: 'group', chatJid: groupId, sender: phoneJid, type: 'document', text: 'Relatório de teste',
    timestamp: timestamp * 1000, mediaMime: 'application/pdf', mediaName: 'relatorio.pdf'
  })
  assert.deepEqual(deliveries.find(item => item.body.message.id === 'individual').body.message, {
    id: 'individual', chatJid: phoneJid, sender: phoneJid, type: 'text', text: 'Olá',
    timestamp: timestamp * 1000, mediaMime: null, mediaName: null
  })
  const chat = (await request('/api/chat/conversations/' + encodeURIComponent(phoneJid) + '/messages')).json().messages
  for (const id of ['disabled', 'individual', 'imported', 'offline']) assert.ok(chat.some(item => item.id === id), id)
  assert.equal(chat.find(item => item.id === 'individual').text, 'Editada')
})

for (const rotateHeader of [false, true]) test(`webhook conserva a resposta recebida durante um bloqueio SQLite ${rotateHeader ? 'mesmo ao alterar os cabeçalhos' : 'sem repetir o POST'}`, async t => {
  let lock
  let blockedWrites = 0
  const { origin, deliveries } = await webhookReceiver(t, (delivery, response) => {
    if (delivery.body.message.id !== 'first-ack') return response.writeHead(202).end()
    if (deliveries.length === 1) lock.exec('BEGIN IMMEDIATE')
    response.writeHead(204).end()
  })
  const { dir, sockets, request } = await setup(t, { webhookOrigins: [origin] })
  assert.equal((await setWebhook(request, origin)).statusCode, 200)
  lock = new DatabaseSync(join(dir, 'chat.sqlite'))
  t.after(() => lock.close())
  const exec = DatabaseSync.prototype.exec
  t.mock.method(DatabaseSync.prototype, 'exec', function (sql) {
    try { return exec.call(this, sql) }
    catch (error) {
      if (this !== lock && sql === 'BEGIN IMMEDIATE' && error.errcode === 5) blockedWrites++
      throw error
    }
  })
  incoming(sockets[0], message({ key: { id: 'first-ack' } }))
  await waitForWebhook(() => blockedWrites >= 6)
  lock.exec('ROLLBACK')
  if (rotateHeader) {
    const changed = await setWebhookDelivery(request, origin, { enabledTypes: [], credentials: [],
      headers: [{ name: 'X-Fixture', enabled: true, value: 'novo-valor-de-teste' }] })
    assert.equal(changed.statusCode, 200, changed.body)
  }
  incoming(sockets[0], message({ key: { id: 'later-ack' } }))
  const state = await waitForWebhook(async () => {
    const state = (await request(webhookPath)).json()
    return state.pending === 0 && state.lastAttempt?.result === 'delivered' && state
  })
  assert.deepEqual(deliveries.map(delivery => delivery.body.message.id), ['first-ack', 'later-ack'])
  if (rotateHeader) assert.equal(deliveries[1].headers['x-fixture'], 'novo-valor-de-teste')
  assert.equal(state.lastAttempt.status, 202)
})

test('webhook conserva a confirmação HTTP quando o SQLite rejeita a gravação', async t => {
  const { origin, deliveries } = await webhookReceiver(t)
  const { dir, sockets, request, restart } = await setup(t, { webhookOrigins: [origin] })
  assert.equal((await setWebhook(request, origin)).statusCode, 200)
  const db = new DatabaseSync(join(dir, 'chat.sqlite'))
  t.after(() => db.close())
  db.exec(`CREATE TRIGGER reject_webhook_ack BEFORE DELETE ON chat_webhook_queue
    BEGIN SELECT RAISE(ABORT, 'falha local de teste'); END;`)
  incoming(sockets[0], message({ key: { id: 'retain-http-ack' } }))
  await waitForWebhook(() => deliveries.length === 1)
  await sleep(1250)
  assert.equal(deliveries.length, 1)
  assert.equal((await request(webhookQueuePath)).json().items[0].state, 'in_flight')
  db.exec('DROP TRIGGER reject_webhook_ack')
  await waitForWebhook(async () => (await request(webhookPath)).json().lastAttempt?.status === 204)
  await restart()
  assert.equal((await request(webhookPath)).json().pending, 0)
  assert.equal(deliveries.length, 1)
  assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok')
})

test('webhook limita o tempo do POST, mantém o chat disponível e retoma a tentativa após reiniciar', async t => {
  const { origin, deliveries } = await webhookReceiver(t, (delivery, res) => {
    if (delivery.body.message.id !== 'slow' || deliveries.filter(item => item.body.message.id === 'slow').length > 1) {
      res.writeHead(202).end()
    }
  })
  const { sockets, request, restart } = await setup(t, { webhookOrigins: [origin] })
  assert.equal((await setWebhook(request, origin)).statusCode, 200)
  incoming(sockets[0], message({ key: { id: 'slow' } }))
  await waitForWebhook(() => deliveries.length === 1)
  incoming(sockets[0], message({ key: { id: 'following' } }))
  const messages = (await request('/api/chat/conversations/' + encodeURIComponent(phoneJid) + '/messages')).json().messages
  assert.ok(messages.some(item => item.id === 'following'))
  await waitForWebhook(() => deliveries.length === 2)
  const failed = await waitForWebhook(async () => {
    const status = (await request(webhookPath)).json()
    return status.lastAttempt?.error === 'timeout' && status
  }, 12000)
  assert.equal(failed.lastAttempt.result, 'failed')
  assert.equal(failed.pending, 1)
  await restart()
  assert.equal((await request(webhookPath)).json().pending, 1)
  await waitForWebhook(() => deliveries.length === 3)
  assert.equal(deliveries[2].headers['idempotency-key'], deliveries[0].headers['idempotency-key'])
  assert.deepEqual(deliveries[2].body, deliveries[0].body)
  const delivered = await waitForWebhook(async () => {
    const status = (await request(webhookPath)).json()
    return status.pending === 0 && status
  })
  assert.equal(delivered.lastAttempt.status, 202)
})

test('webhook cancela entregas do destino anterior e isola contas e sessões', async t => {
  const { origin, deliveries } = await webhookReceiver(t, (delivery, res) => {
    if (delivery.url === '/old') return res.writeHead(429).end()
    if (delivery.url === '/outstanding') return
    res.writeHead(204).end()
  })
  const { sockets, request, wa } = await setup(t, { webhookOrigins: [origin] })
  assert.equal((await setWebhook(request, origin + '/old')).statusCode, 200)
  incoming(sockets[0], message({ key: { id: 'waiting' } }))
  const waiting = await waitForWebhook(async () => {
    const state = (await request(webhookPath)).json()
    return state.lastAttempt?.status === 429 && state
  })
  assert.equal(waiting.pending, 1)
  const changed = (await setWebhook(request, origin + '/outstanding')).json()
  assert.deepEqual(changed, { url: origin + '/outstanding', enabled: true, pending: 0, lastAttempt: null })

  incoming(sockets[0], message({ key: { id: 'in-flight' } }))
  await waitForWebhook(() => deliveries.length === 2)
  const sessionA = wa.account().sessionId
  await wa.logout()
  const socketB = sockets.at(-1)
  socketB.open({ id: '222222222@s.whatsapp.net' })
  assert.deepEqual((await request(webhookPath)).json(), { url: '', enabled: false, pending: 0, lastAttempt: null })
  assert.equal((await setWebhook(request, origin + '/wrong', true, { session: sessionA })).statusCode, 409)
  incoming(socketB, message({ key: { id: 'in-flight' } }))
  assert.equal((await setWebhook(request, origin + '/account-b')).statusCode, 200)
  incoming(socketB, message({ key: { id: 'waiting' } }))
  await waitForWebhook(() => deliveries.length === 3)
  assert.equal(deliveries[2].url, '/account-b')
  assert.equal(deliveries[2].body.message.id, 'waiting')
  assert.notEqual(deliveries[2].body.id, deliveries[0].body.id)

  await wa.logout()
  const socketA = sockets.at(-1)
  socketA.open()
  const original = (await request(webhookPath)).json()
  assert.equal(original.url, origin + '/outstanding')
  assert.equal(original.pending, 1)
  const disabled = (await setWebhook(request, original.url, false)).json()
  assert.equal(disabled.enabled, false)
  assert.equal(disabled.pending, 0)
  incoming(socketA, message({ key: { id: 'after-disable' } }))
  assert.equal((await setWebhook(request, origin + '/account-a')).statusCode, 200)
  incoming(socketA, message({ key: { id: 'only-a' } }))
  await waitForWebhook(() => deliveries.length === 4)
  assert.deepEqual(deliveries.map(item => [item.url, item.body.message.id]), [
    ['/old', 'waiting'], ['/outstanding', 'in-flight'], ['/account-b', 'waiting'], ['/account-a', 'only-a']
  ])
})

test('webhook restringe destinos, recusa redirecionamentos e revalida ao retomar a fila', async t => {
  const { origin, deliveries } = await webhookReceiver(t, (delivery, res) => {
    if (delivery.url === '/redirect') res.writeHead(302, { location: origin + '/unexpected' }).end()
    else res.writeHead(503).end()
  })
  const { request, sockets, restart } = await setup(t, { webhookOrigins: [origin] })
  for (const url of ['', 'http://example.com', 'https://localhost', 'https://127.1/',
    'https://[::ffff:7f00:1]/', 'https://[fc00::1]/', 'https://user@example.com/',
    origin.replace(/:\d+$/, ':1'), origin + '/#fragment']) {
    assert.equal((await setWebhook(request, url)).statusCode, 400, url)
  }
  for (const payload of [{ enabled: 'true', url: origin }, { enabled: true }, { enabled: true, url: origin, other: 1 }]) {
    assert.equal((await setWebhook(request, origin, true, { payload })).statusCode, 400)
  }
  assert.equal((await setWebhook(request, origin + '/redirect')).statusCode, 200)
  incoming(sockets[0], message({ key: { id: 'redirect' } }))
  const redirect = await waitForWebhook(async () => {
    const state = (await request(webhookPath)).json()
    return state.lastAttempt?.status === 302 && state
  })
  assert.equal(redirect.pending, 0)
  assert.equal(redirect.lastAttempt.result, 'failed')
  assert.deepEqual(deliveries.map(item => item.url), ['/redirect'])

  await setWebhook(request, origin + '/temporary')
  incoming(sockets[0], message({ key: { id: 'retry' } }))
  await waitForWebhook(async () => (await request(webhookPath)).json().lastAttempt?.status === 503)
  await restart([])
  const blocked = await waitForWebhook(async () => {
    const state = (await request(webhookPath)).json()
    return state.lastAttempt?.error === 'destination' && state
  })
  assert.equal(blocked.pending, 0)
  assert.deepEqual(deliveries.map(item => item.url), ['/redirect', '/temporary'])
  assert.equal((await setWebhook(request, origin + '/temporary', false)).json().enabled, false)
})

test('webhook repete uma falha de rede e descarta entregas com mais de 24 horas', async t => {
  const { origin, deliveries } = await webhookReceiver(t, (delivery, res) => {
    if (delivery.url === '/expired') res.writeHead(408).end()
    else if (deliveries.length === 1) res.destroy()
    else res.writeHead(200).end()
  })
  const { dir, sockets, request, restart } = await setup(t, { webhookOrigins: [origin] })
  await setWebhook(request, origin + '/network')
  incoming(sockets[0], message({ key: { id: 'network' } }))
  const temporary = await waitForWebhook(async () => {
    const state = (await request(webhookPath)).json()
    return state.lastAttempt?.error === 'network' && state
  })
  assert.equal(temporary.pending, 1)
  await waitForWebhook(() => deliveries.length === 2)
  assert.deepEqual(deliveries[0].body, deliveries[1].body)
  assert.equal(deliveries[0].headers['idempotency-key'], deliveries[1].headers['idempotency-key'])

  await setWebhook(request, origin + '/expired')
  const before = Date.now()
  incoming(sockets[0], message({ key: { id: 'expired' } }))
  await waitForWebhook(async () => (await request(webhookPath)).json().lastAttempt?.status === 408)
  const db = new DatabaseSync(join(dir, 'chat.sqlite'))
  try {
    const row = db.prepare('SELECT id, attempts, next_at, expires_at FROM chat_webhook_queue').get()
    assert.equal(row.attempts, 1)
    assert.ok(row.expires_at >= before + 86400000 && row.expires_at <= Date.now() + 86400000)
    assert.ok(row.next_at > before)
    db.prepare('UPDATE chat_webhook_queue SET next_at=?, expires_at=? WHERE id=?')
      .run(before - 1, before - 1, row.id)
    await restart()
    await waitForWebhook(() => db.prepare('SELECT COUNT(*) AS count FROM chat_webhook_queue').get().count === 0)
    assert.equal((await request(webhookPath)).json().pending, 0)
    assert.equal(deliveries.length, 3)
  } finally { db.close() }
})

test('webhook envia credenciais e cabeçalhos ativos e guarda apenas valores cifrados por conta', async t => {
  const { origin, deliveries } = await webhookReceiver(t)
  const { app, dir, request, restart, sockets, wa } = await setup(t, { webhookOrigins: [origin] })
  const url = origin + '/auth'
  const configuration = {
    enabledTypes: ['apiKey', 'basic'],
    credentials: [
      { type: 'apiKey', enabled: true, name: 'X-API-Key', value: 'chave-de-teste-webhook' },
      { type: 'apiKey', enabled: true, name: 'X-Secondary-Key', value: 'segunda-chave-de-teste' },
      { type: 'basic', enabled: true, username: 'utilizador-de-teste', value: 'senha-de-teste-webhook' }
    ],
    headers: [{ enabled: true, name: 'X-Integration', value: 'cabecalho-de-teste-webhook' }]
  }
  const secrets = [...configuration.credentials.flatMap(entry => [entry.value, entry.username].filter(Boolean)),
    configuration.headers[0].value]
  const errors = []
  t.mock.method(console, 'error', (...args) => errors.push(...args))
  const saved = await setWebhookDelivery(request, url, configuration)
  assert.equal(saved.statusCode, 200)
  const login = headers => app.inject({ method: 'POST', url: '/auth/session', headers })
  const panelSession = await login(auth)
  assert.equal(panelSession.statusCode, 200)
  const panelBasic = { enabled: true, username: 'utilizador-de-teste-painel', secret: 'senha-de-teste-painel' }
  const panelSettings = await app.inject({
    method: 'PUT', url: '/auth/settings', headers: { authorization: 'Panel ' + panelSession.json().token },
    payload: { apiKey: { enabled: true }, basic: panelBasic }
  })
  assert.equal(panelSettings.statusCode, 200)
  const basicPage = await app.inject({ url: '/', headers: {
    authorization: 'Basic ' + Buffer.from(panelBasic.username + ':' + panelBasic.secret).toString('base64')
  } })
  const entry = basicPage.body.match(/name="panel-entry" content="([\w-]{43})"/)?.[1]
  assert.ok(entry)
  assert.equal((await login({ 'x-panel-entry': entry, 'x-api-key': configuration.credentials[0].value })).statusCode, 401)
  assert.equal((await login({ 'x-panel-entry': entry, ...auth })).statusCode, 200)
  assert.equal((await app.inject({ url: webhookPath, headers: { 'x-api-key': configuration.credentials[0].value } })).statusCode, 401)
  const metadata = saved.json().delivery
  for (const [index, credential] of metadata.credentials.entries()) {
    const { username, value, ...expected } = configuration.credentials[index]
    assert.deepEqual(credential, { ...expected, id: credential.id })
  }
  assert.deepEqual(metadata.headers, [{ id: metadata.headers[0].id, enabled: true, name: 'X-Integration' }])

  const keyPath = join(dir, 'chat.sqlite.webhook-key')
  if (process.platform !== 'win32') assert.equal(statSync(keyPath).mode & 0o777, 0o600)
  assert.equal(readFileSync(keyPath).length, 32)
  for (const source of [saved.body, (await request(webhookPath)).body,
    readFileSync(join(dir, 'chat.sqlite')), readFileSync(join(dir, 'chat.sqlite-wal'))]) {
    for (const secret of secrets) assert.equal(source.includes(secret), false)
  }

  await restart()
  assert.deepEqual((await setWebhook(request, url)).json().delivery, metadata)
  const send = async (id, socket = sockets.at(-1)) => {
    incoming(socket, message({ key: { id } }))
    const result = await waitForWebhook(() => deliveries.find(item => item.body.message.id === id))
    for (const secret of secrets) assert.equal(JSON.stringify(result.body).includes(secret), false)
    return result.headers
  }
  const first = await send('basic')
  assert.equal(first['x-api-key'], configuration.credentials[0].value)
  assert.equal(first['x-secondary-key'], configuration.credentials[1].value)
  assert.equal(first['x-integration'], configuration.headers[0].value)
  const { username, value } = configuration.credentials[2]
  assert.equal(first.authorization, 'Basic ' + Buffer.from(username + ':' + value).toString('base64'))

  const db = new DatabaseSync(join(dir, 'chat.sqlite'))
  try {
    const stored = JSON.parse(db.prepare('SELECT config FROM chat_webhook_delivery').get().config)
    stored.enabledTypes.push('bearer')
    stored.entries.push({ id: 'legacy', type: 'bearer', enabled: true, value: 'valor-cifrado-de-teste' })
    db.prepare('UPDATE chat_webhook_delivery SET config=?').run(JSON.stringify(stored))
  } finally { db.close() }
  assert.deepEqual((await request(webhookPath)).json().delivery, metadata)
  incoming(sockets.at(-1), message({ key: { id: 'legacy' } }))
  await waitForWebhook(async () => (await request(webhookPath)).json().lastAttempt?.error === 'credentials')
  assert.equal(deliveries.length, 1)

  const [apiKey, secondary, basic] = metadata.credentials
  const changed = {
    ...metadata, enabledTypes: ['apiKey'],
    credentials: [apiKey, { ...secondary, enabled: false }, basic]
  }
  assert.equal((await setWebhookDelivery(request, url, changed)).statusCode, 200)
  const second = await send('api-key-only')
  assert.equal(second.authorization, undefined)
  assert.equal(second['x-api-key'], first['x-api-key'])
  assert.equal(second['x-secondary-key'], undefined)
  assert.equal(second['x-integration'], configuration.headers[0].value)

  assert.equal((await setWebhookDelivery(request, url, { ...metadata, headers: [] })).statusCode, 200)
  const third = await send('basic-again')
  assert.equal(third.authorization, first.authorization)
  assert.equal(third['x-secondary-key'], first['x-secondary-key'])
  assert.equal(third['x-integration'], undefined)

  await wa.logout()
  sockets.at(-1).open({ id: '222222222@s.whatsapp.net' })
  assert.equal((await request(webhookPath)).json().delivery, undefined)
  assert.equal((await setWebhookDelivery(request, url, metadata)).statusCode, 400)
  assert.equal((await setWebhook(request, url)).statusCode, 200)
  const other = await send('isolated')
  assert.equal(other.authorization, undefined)
  assert.equal(other['x-api-key'], undefined)

  await wa.logout()
  sockets.at(-1).open()
  renameSync(keyPath, keyPath + '.test-backup')
  incoming(sockets.at(-1), message({ key: { id: 'no-key' } }))
  const unavailable = await waitForWebhook(async () => {
    const state = (await request(webhookPath)).json()
    return state.lastAttempt?.error === 'credentials' && state
  })
  assert.equal(unavailable.pending, 0)
  assert.equal(unavailable.lastAttempt.status, null)
  assert.equal(deliveries.length, 4)
  assert.equal((await setWebhookDelivery(request, url, { ...metadata, enabledTypes: [], headers: [] })).statusCode, 200)
  assert.equal((await send('no-active-credentials')).authorization, undefined)
  assert.equal((await request(webhookPath)).json().delivery.credentials.length, 3)
  for (const secret of secrets) assert.equal(JSON.stringify(errors).includes(secret), false)
})

test('webhook rejeita conflitos, valores inválidos e a reutilização de credenciais noutra origem', async t => {
  const first = await webhookReceiver(t)
  const second = await webhookReceiver(t)
  const { request, sockets } = await setup(t, { webhookOrigins: [first.origin, second.origin] })
  const entry = { enabled: true, name: 'X-API-Key', value: 'chave-de-teste' }
  const config = { enabledTypes: ['apiKey', 'basic'], credentials: [{ ...entry, type: 'apiKey' }], headers: [] }
  const replaceHeaders = (...headers) => ({ ...config, headers })
  const basic = { enabled: true, type: 'basic', username: 'utilizador', value: 'palavra-passe-de-teste' }
  const bearer = { enabled: true, type: 'bearer', value: 'token-de-teste' }
  for (const [delivery, key] of [
    [replaceHeaders({ ...entry, name: 'x-api-key' }), 'chatWebhookHeaderConflict'],
    [{ ...replaceHeaders({ ...entry, name: 'authorization' }), credentials: [basic] }, 'chatWebhookHeaderConflict'],
    ...['Host', 'Connection', 'cOnTeNt-TyPe', 'Content-Length', 'Transfer-Encoding', 'IDEMPOTENCY-KEY', 'Proxy-Authorization']
      .map(name => [replaceHeaders({ ...entry, name, enabled: false }), 'chatWebhookProtectedHeader']),
    [replaceHeaders({ ...entry, name: 'bad header' }), 'chatWebhookInvalidDelivery'],
    [replaceHeaders({ ...entry, value: 'invalido\r\nX-Test: injectado' }), 'chatWebhookInvalidDelivery'],
    [replaceHeaders({ ...entry, value: 'fora do intervalo 😃' }), 'chatWebhookInvalidDelivery'],
    [{ ...config, credentials: [{ ...basic, username: 'utilizador:outro' }] }, 'chatWebhookInvalidDelivery'],
    [{ ...config, credentials: [bearer] }, 'invalidRequestCheckTheFormatAndLimits'],
    [{ ...config, enabledTypes: ['apiKey', 'bearer'] }, 'invalidRequestCheckTheFormatAndLimits']
  ]) {
    const response = await setWebhookDelivery(request, first.origin, delivery)
    assert.equal(response.statusCode, 400)
    assert.equal(response.json().errorKey, key)
    assert.equal(response.body.includes(entry.value), false)
    assert.equal(response.body.includes(bearer.value), false)
  }
  const saved = await setWebhookDelivery(request, first.origin, {
    ...config, credentials: [...config.credentials, { ...basic, enabled: false }],
    headers: [{ ...entry, enabled: false, name: 'x-api-key' }]
  })
  assert.equal(saved.statusCode, 200)
  const metadata = saved.json().delivery
  const sameOrigin = first.origin + '/outro-caminho'
  assert.deepEqual((await setWebhook(request, sameOrigin)).json().delivery, metadata)
  const denied = await setWebhook(request, second.origin)
  assert.equal(denied.statusCode, 400)
  assert.equal(denied.json().errorKey, 'chatWebhookOriginChanged')
  assert.equal((await request(webhookPath)).json().url, sameOrigin)
  const [key, disabled] = metadata.credentials
  const replacement = { ...key, value: 'chave-para-o-novo-recetor' }
  const stale = await setWebhookDelivery(request, second.origin, { ...metadata, credentials: [replacement, disabled] })
  assert.equal(stale.json().errorKey, 'chatWebhookOriginChanged')
  const moved = await setWebhookDelivery(request, second.origin, { ...metadata, credentials: [replacement], headers: [] })
  assert.equal(moved.statusCode, 200)
  assert.deepEqual(moved.json().delivery.credentials, [key])
  incoming(sockets[0], message({ key: { id: 'new-origin' } }))
  await waitForWebhook(() => second.deliveries.length === 1)
  assert.equal(second.deliveries[0].headers['x-api-key'], replacement.value)
  assert.equal(first.deliveries.length, 0)
})

test('webhook cancela pedidos em curso e repete com as credenciais atualizadas e o mesmo ID', async t => {
  const cancelled = Promise.withResolvers()
  const { origin, deliveries } = await webhookReceiver(t, (delivery, response) => {
    if (delivery.headers['x-api-key'] === 'chave-antiga-de-teste') {
      if (delivery.body.message.id === 'waiting-for-retry') return response.writeHead(503).end()
      response.once('close', () => cancelled.resolve(true))
      return
    }
    response.writeHead(204).end()
  })
  const { request, sockets } = await setup(t, { webhookOrigins: [origin] })
  const first = await setWebhookDelivery(request, origin, {
    enabledTypes: ['apiKey'],
    credentials: [{ type: 'apiKey', enabled: true, name: 'X-API-Key', value: 'chave-antiga-de-teste' }],
    headers: []
  })
  assert.equal(first.statusCode, 200)
  for (const id of ['waiting-for-retry', 'in-progress']) incoming(sockets[0], message({ key: { id } }))
  await waitForWebhook(() => deliveries.length === 2)
  await waitForWebhook(async () => (await request(webhookPath)).json().lastAttempt?.status === 503)
  const metadata = first.json().delivery
  const rotated = await setWebhookDelivery(request, origin, {
    ...metadata, credentials: [{ ...metadata.credentials[0], value: 'chave-nova-de-teste' }]
  })
  assert.equal(rotated.statusCode, 200)
  assert.equal(rotated.json().pending, 2)
  assert.equal(await Promise.race([cancelled.promise, sleep(2000, false, { ref: false })]), true)
  await waitForWebhook(() => deliveries.length === 4)
  for (const id of ['waiting-for-retry', 'in-progress']) {
    const [before, after] = deliveries.filter(delivery => delivery.body.message.id === id)
    assert.deepEqual(before.body, after.body)
    assert.equal(before.headers['idempotency-key'], after.headers['idempotency-key'])
    assert.equal(after.headers['x-api-key'], 'chave-nova-de-teste')
  }
  await waitForWebhook(async () => (await request(webhookPath)).json().pending === 0)
})

test('Conversas • o histórico em curso descarta a resposta quando muda a conta', async t => {
  const { sockets, request, tick, wa } = await setup(t)
  const socket = sockets[0]
  incoming(socket, message({ key: { remoteJid: groupId, id: 'group-old-account', fromMe: true },
    message: { conversation: 'Histórico da conta anterior' } }))
  await tick()
  const started = Promise.withResolvers()
  const release = Promise.withResolvers()
  socket.groupMetadata = async () => {
    started.resolve()
    return release.promise
  }
  t.after(() => release.resolve())
  const path = '/api/chat/conversations/' + encodeURIComponent(groupId) + '/messages'
  const pending = request(path)
  await started.promise
  await wa.logout()
  sockets.at(-1).open({ id: '987654321:3@s.whatsapp.net' })
  release.resolve({ id: groupId, participants: [] })
  const stale = await pending
  assert.equal(stale.statusCode, 409, stale.body)
  assert.equal(stale.headers['x-session-changed'], '1')
  assert.deepEqual((await request(path)).json().messages, [])
})

test('Conversas • uma escrita SQLite ocupada conserva a mensagem recebida e evita duplicação', async t => {
  const { dir, sockets, request } = await setup(t)
  const db = new DatabaseSync(join(dir, 'chat.sqlite'))
  t.after(() => db.close())
  db.exec('BEGIN IMMEDIATE')
  const item = message({ key: { id: 'during-sqlite-lock' } })
  try {
    incoming(sockets[0], item)
    await sleep(45)
  } finally { db.exec('ROLLBACK') }
  const path = '/api/chat/conversations/' + encodeURIComponent(phoneJid) + '/messages'
  let rows = []
  for (let i = 0; i < 30 && !rows.length; i++) {
    await sleep(15)
    rows = (await request(path)).json().messages
  }
  assert.deepEqual(rows.map(row => row.id), [item.key.id])
  incoming(sockets[0], item)
  await setImmediate()
  const saved = (await request(path)).json()
  assert.deepEqual(saved.messages.map(row => row.id), [item.key.id])
  assert.equal(saved.conversation.unread, 1)
  assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok')
})

test('Conversas • mantém o progresso global em importações parciais e termina com o último bloco', async t => {
  const { sockets, request, tick } = await setup(t)
  assert.equal((await request('/api/chat/activate', { method: 'POST', payload: {} })).statusCode, 200)
  for (let i = 0; i < 100 && sockets.length < 2; i++) await sleep(10)
  const socket = sockets.at(-1)
  socket.open()
  const status = async () => {
    const { syncing, progress } = (await request('/api/chat/status')).json()
    return { syncing, progress }
  }
  const history = async (data, phase) => {
    socket.ev.emit('messaging-history.set', { chats: [], messages: [], syncType: phase, ...data })
    await tick()
  }
  const types = proto.HistorySync.HistorySyncType
  await history({ progress: 50, isLatest: true }, types.FULL)
  assert.deepEqual(await status(), { syncing: true, progress: 50 })
  await history({ progress: 100 }, types.ON_DEMAND)
  await history({}, undefined)
  assert.deepEqual(await status(), { syncing: true, progress: 50 })
  await history({ progress: 100 }, types.FULL)
  assert.deepEqual(await status(), { syncing: false, progress: 100 })
})

test('Conversas • confirma o envio após um bloqueio SQLite sem submeter outra vez', async t => {
  const { dir, sockets, request, sent } = await setup(t)
  const socket = sockets[0]
  const send = socket.sendMessage.bind(socket)
  const started = Promise.withResolvers()
  const release = Promise.withResolvers()
  socket.sendMessage = async (...args) => {
    const result = await send(...args)
    started.resolve()
    await release.promise
    return result
  }
  const db = new DatabaseSync(join(dir, 'chat.sqlite'))
  t.after(() => db.close())
  const path = '/api/chat/conversations/' + encodeURIComponent(phoneJid) + '/messages'
  const options = { method: 'POST', payload: { text: 'Envio com confirmação tardia', key: 'sqlite-send-receipt' } }
  const pending = request(path, options)
  await started.promise
  db.exec('BEGIN IMMEDIATE')
  try {
    release.resolve()
    await sleep(45)
  } finally { db.exec('ROLLBACK') }
  const result = await pending
  assert.equal(result.statusCode, 201, result.body)
  assert.equal(result.json().id, 'out-1')
  const replay = await request(path, options)
  assert.equal(replay.statusCode, 201, replay.body)
  assert.equal(replay.json().id, result.json().id)
  assert.equal(sent.length, 1)
})

test('Conversas • guarda as marcas de leitura após desbloquear o SQLite', async t => {
  const { dir, sockets, request, read, tick } = await setup(t)
  incoming(sockets[0], message())
  await tick()
  const socket = sockets[0]
  const mark = socket.readMessages.bind(socket)
  const started = Promise.withResolvers()
  const release = Promise.withResolvers()
  socket.readMessages = async keys => {
    await mark(keys)
    started.resolve()
    await release.promise
  }
  const db = new DatabaseSync(join(dir, 'chat.sqlite'))
  t.after(() => db.close())
  const path = '/api/chat/conversations/' + encodeURIComponent(phoneJid) + '/read'
  const options = { method: 'POST', payload: {} }
  const pending = request(path, options)
  await started.promise
  db.exec('BEGIN IMMEDIATE')
  try {
    release.resolve()
    await sleep(45)
  } finally { db.exec('ROLLBACK') }
  const result = await pending
  assert.equal(result.statusCode, 200, result.body)
  assert.deepEqual(result.json(), { read: 1, unread: 0 })
  assert.deepEqual((await request(path, options)).json(), { read: 0, unread: 0 })
  assert.equal(read.length, 1)
})

test('Conversas • a listagem indexa ativas e arquivadas, incluindo registos legados', async t => {
  const { dir, request, restart, wa } = await setup(t)
  const { owner } = wa.account()
  const db = new DatabaseSync(join(dir, 'chat.sqlite'))
  t.after(() => db.close())
  db.exec('BEGIN')
  const insert = db.prepare('INSERT INTO chat_conversations(owner,jid,name,kind,last_at,archived) VALUES (?,?,?,?,?,?)')
  const jid = index => String(351900000000 + index) + '@s.whatsapp.net'
  for (let i = 0; i < 1100; i++) insert.run(owner, jid(i), 'Contacto ' + i, 'person', i, i >= 550 ? 1 : null)
  db.exec('COMMIT')
  await restart()
  const result = await request('/api/chat/conversations')
  assert.equal(result.statusCode, 200, result.body)
  const rows = result.json()
  assert.equal(rows.length, 1000)
  assert.deepEqual(rows.filter(row => row.archived).map(row => row.jid),
    Array.from({ length: 500 }, (_, i) => jid(1099 - i)))
  assert.deepEqual(rows.filter(row => !row.archived).map(row => row.jid),
    Array.from({ length: 500 }, (_, i) => jid(549 - i)))
  db.prepare('UPDATE chat_conversations SET name=? WHERE owner=? AND jid IN (?,?)')
    .run('Contacto Único', owner, jid(0), jid(550))
  const search = await request('/api/chat/conversations?q=contacto+unico')
  assert.equal(search.statusCode, 200, search.body)
  assert.deepEqual(search.json().map(({ jid }) => jid), [jid(550), jid(0)])
  db.prepare('UPDATE chat_conversations SET pinned_at=100 WHERE owner=? AND jid IN (?,?)')
    .run(owner, jid(1), jid(551))
  for (const suffix of ['', '?q=contacto']) {
    const pinned = (await request('/api/chat/conversations' + suffix)).json()
    assert.equal(pinned.length, 1000)
    assert.deepEqual(pinned.slice(0, 2).map(row => row.jid), [jid(551), jid(1)])
  }
  assert.deepEqual((await request('/api/chat/conversations?q=unico')).json().map(row => row.jid), [jid(550), jid(0)])
  const plan = db.prepare(`EXPLAIN QUERY PLAN SELECT * FROM chat_conversations
    WHERE owner=? AND COALESCE(archived,0)=? ORDER BY COALESCE(pinned_at,0) DESC,last_at DESC,rowid LIMIT 500`)
  for (const archived of [0, 1]) {
    const details = plan.all(owner, archived).map(row => row.detail).join(' ')
    assert.match(details, /owner=\? AND <expr>=\?/, details)
    assert.doesNotMatch(details, /TEMP B-TREE/)
  }
})

test('Conversas • valida cursores repetidos e rejeita uma citação inválida antes de enviar', async t => {
  const { request, sent, sockets } = await setup(t)
  sockets[0].ev.emit('messages.upsert', { type: 'notify', messages: [message()] })
  const path = '/api/chat/conversations/' + encodeURIComponent(phoneJid) + '/messages'
  const repeated = await request(path + '?before=primeiro&before=segundo')
  assert.equal(repeated.statusCode, 400, repeated.body)
  for (const replyTo of [123, '', 'x'.repeat(201)]) {
    const invalid = await request(path, { method: 'POST', payload: { text: 'Resposta', key: 'validacao-citacao', replyTo } })
    assert.equal(invalid.statusCode, 400, invalid.body)
  }
  assert.deepEqual(sent, [])
})

test('Conversas • confirma a sessão da transmissão e reserva a vaga SSE para GET', async t => {
  const { url, wa, sockets, tick } = await setup(t)
  const headers = { ...auth, 'x-whatsapp-session': wa.account().sessionId }
  const path = url + '/api/chat/events'
  const head = await fetch(path, { method: 'HEAD', headers, signal: AbortSignal.timeout(2000) })
  assert.equal(head.status, 404)

  const stream = await fetch(path, { headers, signal: AbortSignal.timeout(5000) })
  assert.equal(stream.status, 200)
  const reader = stream.body.getReader()
  try {
    assert.match(Buffer.from((await reader.read()).value).toString(), /: connected/)
    await wa.reconnect()
    sockets.at(-1).open()
    await tick()
    const decoder = new TextDecoder()
    let data = ''
    while (!data.includes('"online":true')) {
      const { value, done } = await reader.read()
      assert.equal(done, false, 'o SSE deve sobreviver a uma reconexão da mesma sessão')
      data += decoder.decode(value, { stream: true })
    }
    await wa.logout()
    assert.equal((await reader.read()).done, true)
  } finally { await reader.cancel() }
})

test('Conversas • o SSE mantém a transmissão durante uma rajada de eventos', async t => {
  const { url, sockets } = await setup(t)
  const stream = await fetch(url + '/api/chat/events', { headers: auth, signal: AbortSignal.timeout(10000) })
  const reader = stream.body.getReader()
  const decoder = new TextDecoder()
  const count = 1800
  try {
    assert.match(decoder.decode((await reader.read()).value), /: connected/)
    const messages = Array.from({ length: count }, (_, i) => message({
      key: { remoteJid: String(351900000000 + i) + '@s.whatsapp.net', id: 'sse-burst-' + i }
    }))
    incoming(sockets[0], ...messages)
    let remaining = count, buffer = ''
    while (remaining) {
      const { value, done } = await reader.read()
      assert.equal(done, false, `faltavam ${remaining} eventos`)
      const lines = (buffer + decoder.decode(value, { stream: true })).split('\n')
      buffer = lines.pop()
      remaining -= lines.filter(line => line.startsWith('data: {"type":"message"')).length
    }
    incoming(sockets[0], message({ key: { id: 'after-burst' } }))
    const next = await reader.read()
    assert.equal(next.done, false)
    assert.match(decoder.decode(next.value), /"type":"message"/)
  } finally { await reader.cancel() }
})

test('Conversas • prontidão deteta SQLite ocupado e abrir conversa recupera a escrita sem repetir a consulta', async t => {
  const { dir, sockets, request } = await setup(t)
  const db = new DatabaseSync(join(dir, 'chat.sqlite'))
  t.after(() => db.close())
  db.exec('BEGIN IMMEDIATE')
  const socket = sockets[0]
  const lookup = socket.onWhatsApp.bind(socket)
  const queried = Promise.withResolvers()
  let queries = 0
  socket.onWhatsApp = to => {
    queries++
    queried.resolve()
    return lookup(to)
  }
  let pending
  try {
    assert.equal((await request('/health/ready')).statusCode, 503)
    assert.equal((await request('/health/live')).statusCode, 200)
    pending = request('/api/chat/conversations', { method: 'POST', payload: { to: phone } })
    await queried.promise
    await sleep(40)
  } finally { db.exec('ROLLBACK') }
  const result = await pending
  assert.equal(result.statusCode, 201, result.body)
  assert.equal(result.json().jid, phoneJid)
  assert.equal(queries, 1)
  assert.equal((await request('/health/ready')).statusCode, 200)
  assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok')
})

test('Conversas • associar um LID preserva a exclusão local e o histórico novo', async t => {
  const { dir, sockets, request, restart, tick } = await setup(t)
  const socket = sockets[0]
  const lid = '70000000000042@lid'
  const now = Math.floor(Date.now() / 1000)
  const photo = { imageMessage: { caption: 'Anexo antigo', mimetype: 'image/png' } }
  const conversation = '/api/chat/conversations/' + encodeURIComponent(phoneJid)
  const media = (jid, id) => request('/api/chat/media?' + new URLSearchParams({ jid, id }))
  const fixture = (remoteJid, id, timestamp, body) => message({
    key: { remoteJid, id }, messageTimestamp: timestamp, message: body
  })
  incoming(socket,
    fixture(phoneJid, 'deleted-copy', now - 60, photo),
    fixture(lid, 'deleted-copy', now - 60, photo),
    fixture(lid, 'older-copy', now - 40, { conversation: 'Histórico anterior à exclusão' }))
  await tick()
  assert.equal((await media(lid, 'deleted-copy')).statusCode, 200)
  assert.equal((await request(conversation, { method: 'DELETE' })).statusCode, 200)
  incoming(socket, fixture(lid, 'new-copy', now + 5, { conversation: 'Mensagem posterior' }))
  socket.ev.emit('lid-mapping.update', { lid, pn: phoneJid })
  await tick()
  await restart()
  const page = await request(conversation + '/messages')
  assert.deepEqual(page.json().messages.map(row => row.id), ['new-copy'])
  assert.equal(page.json().conversation.lastText, 'Mensagem posterior')
  assert.equal((await media(phoneJid, 'deleted-copy')).statusCode, 404)
  assert.equal((await media(lid, 'deleted-copy')).statusCode, 404)
  assert.deepEqual(readdirSync(join(dir, 'chat-media')), [])
})

test('Conversas • uma exclusão recebida antes da mensagem sobrevive ao reinício e à importação', async t => {
  const { sockets, request, restart, tick } = await setup(t)
  const socket = sockets[0]
  const forMe = message({ key: { id: 'early-local-delete' } })
  const revoked = message({ key: { id: 'early-revoke' } })
  socket.ev.emit('messages.delete', { keys: [forMe.key] })
  socket.ev.emit('messages.update', [{
    key: revoked.key, update: { messageStubType: proto.WebMessageInfo.StubType.REVOKE }
  }])
  await tick()
  await restart()
  socket.ev.emit('messaging-history.set', { messages: [forMe, revoked], chats: [] })
  incoming(socket, forMe, revoked, message({ key: { id: 'still-visible' } }))
  await tick()
  const path = '/api/chat/conversations/' + encodeURIComponent(phoneJid) + '/messages'
  const result = await request(path)
  assert.deepEqual(result.json().messages.map(row => row.id), ['still-visible'])
  assert.equal(result.json().conversation.unread, 1)
})

test('Conversas • um download iniciado por LID termina na conversa canónica', async t => {
  const { sockets, request, restart, tick } = await setup(t)
  const socket = sockets[0]
  const lid = '70000000000043@lid'
  const id = 'in-flight-lid-attachment'
  const bytes = Buffer.from('anexo de teste associado durante o download')
  const started = Promise.withResolvers()
  const finished = Promise.withResolvers()
  let calls = 0
  socket.downloadMediaMessage = async ({ key }) => {
    calls++
    assert.equal(key.remoteJid, lid)
    started.resolve()
    return mediaStream(await finished.promise)
  }
  incoming(socket, message({ key: { remoteJid: lid, id },
    message: { imageMessage: { caption: 'Anexo', mimetype: 'image/png' } } }))
  await tick()
  const media = jid => request('/api/chat/media?' + new URLSearchParams({ jid, id }))
  const download = media(lid)
  await started.promise
  socket.ev.emit('lid-mapping.update', { lid, pn: phoneJid })
  await tick()
  finished.resolve(bytes)
  const result = await download
  assert.equal(result.statusCode, 200, result.body)
  assert.deepEqual(result.rawPayload, bytes)
  await restart()
  for (const address of [lid, phoneJid]) assert.deepEqual((await media(address)).rawPayload, bytes)
  assert.equal(calls, 1)
})

test('Conversas • o reinício fecha a sincronização interrompida e reaproveita o histórico', async t => {
  const { dir, sockets, request, restart, tick, wa } = await setup(t)
  assert.equal((await request('/api/chat/activate', { method: 'POST', payload: {} })).statusCode, 200)
  for (let i = 0; i < 100 && sockets.length < 2; i++) await sleep(10)
  assert.equal(sockets.length, 2)
  sockets[1].open()
  const status = async () => (await request('/api/chat/status')).json()
  sockets[1].ev.emit('messaging-history.set', { messages: [message()], chats: [], progress: 50 })
  await tick()
  assert.equal((await status()).syncing, true)
  await restart()
  const saved = await status()
  assert.equal(saved.syncing, false)
  assert.equal(saved.historyRequested, true)
  assert.equal(saved.progress, 50)
  const history = await request('/api/chat/conversations/' + encodeURIComponent(phoneJid) + '/messages')
  assert.deepEqual(history.json().messages.map(row => row.id), ['m1'])
  assert.equal((await request('/api/chat/activate', { method: 'POST', payload: {} })).json().already, true)
  assert.equal(sockets.length, 2)
  const db = new DatabaseSync(join(dir, 'chat.sqlite'))
  try {
    assert.equal(db.prepare('SELECT syncing FROM chat_settings WHERE owner=?').get(wa.account().owner).syncing, 0)
    assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok')
  } finally { db.close() }
})

test('Conversas • a exclusão sincronizada prevalece sobre a cópia visível do mesmo ID', async t => {
  const { sockets, request, tick } = await setup(t)
  const socket = sockets[0]
  const lid = '70000000000044@lid'
  const id = 'duplicate-deleted-on-other-device'
  const first = message({ key: { remoteJid: lid, id } })
  incoming(socket, first, message({ key: { remoteJid: phoneJid, id } }))
  await tick()
  socket.ev.emit('messages.delete', { keys: [first.key] })
  await tick()
  socket.ev.emit('lid-mapping.update', { lid, pn: phoneJid })
  await tick()
  const result = await request('/api/chat/conversations/' + encodeURIComponent(phoneJid) + '/messages')
  assert.equal(result.statusCode, 200, result.body)
  assert.deepEqual(result.json().messages.map(row => [row.id, row.hidden, row.text]), [[id, true, '']])
  assert.equal(result.json().conversation.unread, 0)
})

test('Conversas • rejeita uma citação ausente e conserva o recibo quando a citação é apagada depois', async t => {
  const { sockets, request, tick, sent } = await setup(t)
  const socket = sockets[0]
  const path = '/api/chat/conversations/' + encodeURIComponent(phoneJid) + '/messages'
  const send = payload => request(path, { method: 'POST', payload })
  const missing = await send({ text: 'Resposta', key: 'missing-quote', replyTo: 'inexistente' })
  assert.equal(missing.statusCode, 404, missing.body)
  assert.equal(missing.json().submission, 'not_submitted')
  assert.equal(sent.length, 0)

  const quoted = message({ key: { id: 'existing-quote' } })
  incoming(socket, quoted)
  await tick()
  const payload = { text: 'Resposta', key: 'quote-receipt', replyTo: quoted.key.id }
  const first = await send(payload)
  assert.equal(first.statusCode, 201, first.body)
  assert.equal(first.json().quotedId, quoted.key.id)
  assert.equal(sent[0].opts.quoted.key.id, quoted.key.id)
  socket.ev.emit('messages.delete', { keys: [quoted.key] })
  await tick()
  const replay = await send(payload)
  assert.equal(replay.statusCode, 201, replay.body)
  assert.equal(replay.json().id, first.json().id)
  assert.equal(sent.length, 1)
})

test('Conversas • eventos com um LID já associado não repetem a fusão SQLite', async t => {
  const { dir, sockets, request, tick } = await setup(t)
  const socket = sockets[0]
  const lid = '70000000000045@lid'
  const db = new DatabaseSync(join(dir, 'chat.sqlite'))
  t.after(() => db.close())
  db.exec(`CREATE TABLE alias_writes(jid TEXT);
    CREATE TRIGGER alias_inserted AFTER INSERT ON chat_aliases BEGIN
      INSERT INTO alias_writes VALUES (NEW.jid);
    END`)
  for (let i = 0; i < 20; i++) {
    incoming(socket, message({ key: { remoteJid: lid, remoteJidAlt: phoneJid, id: 'repeat-alias-' + i } }))
  }
  await tick()
  const path = '/api/chat/conversations/' + encodeURIComponent(phoneJid) + '/messages'
  assert.equal((await request(path)).json().messages.length, 20)
  assert.equal(db.prepare('SELECT count(*) AS n FROM alias_writes WHERE jid=?').get(lid).n, 1)
  assert.equal(db.prepare('SELECT count(*) AS n FROM alias_writes WHERE jid=?').get(phoneJid).n, 1)
})

test('Conversas • verifica a pertença ao grupo antes de abrir o chat de um membro', async t => {
  const { sockets, request, tick, sent } = await setup(t)
  const socket = sockets[0]
  incoming(socket, message({ key: { remoteJid: groupId, participant: '987654321@lid' } }))
  await tick()
  const path = '/api/chat/conversations/' + encodeURIComponent(phoneJid) + '/open'
  const open = query => request(path + '?' + query, { method: 'POST' })
  const group = 'group=' + encodeURIComponent(groupId)
  assert.equal((await open(group)).statusCode, 404)
  socket.groupMetadata = async id => ({ id, participants: [{ id: '971234567@lid', phoneNumber: phoneJid }] })
  assert.equal((await open('group=99999%40g.us')).statusCode, 404)
  assert.equal((await open(group + '&' + group)).statusCode, 400)
  assert.equal((await open(group + '&chat=12345%40g.us&message=m1')).statusCode, 400)
  assert.equal((await request(path, { method: 'POST' })).statusCode, 404)
  const response = await open(group)
  assert.equal(response.statusCode, 200, response.body)
  assert.equal(response.json().jid, phoneJid)
  assert.deepEqual(sent, [])
})

test('Conversas • valida consultas de menção e identificadores de recibo', async t => {
  const { sockets, request, tick } = await setup(t)
  incoming(sockets[0], message())
  await tick()
  const conversation = '/api/chat/conversations/' + encodeURIComponent(phoneJid)
  const pair = 'chat=' + encodeURIComponent(phoneJid) + '&message=m1'
  for (const query of [
    'chat=' + encodeURIComponent(phoneJid), 'message=m1',
    'chat=' + encodeURIComponent(phoneJid) + '&chat=' + encodeURIComponent(phoneJid) + '&message=m1',
    'chat=' + encodeURIComponent(phoneJid) + '&message=m1&message=m1',
    'chat=&message=m1', 'chat=' + encodeURIComponent(phoneJid) + '&message='
  ]) {
    assert.equal((await request(conversation + '/profile?' + query)).statusCode, 400, query)
    assert.equal((await request(conversation + '/avatar?' + query)).statusCode, 400, query)
    assert.equal((await request(conversation + '/open?' + query, { method: 'POST', payload: {} })).statusCode, 400, query)
  }
  assert.equal((await request(conversation + '/profile?' + pair)).statusCode, 404)
  assert.ok([400, 414].includes((await request(conversation + '/messages/' + 'x'.repeat(201) + '/receipts')).statusCode))
})

test('Conversas • rejeita texto invisível e Unicode inválido sem enviar', async t => {
  const { sockets, request, tick, sent } = await setup(t)
  const path = '/api/chat/conversations/' + encodeURIComponent(phoneJid) + '/messages'
  for (const [index, text] of ['\u2800', '\u034f', 'a\ud800', '\u200b'].entries()) {
    const response = await request(path, { method: 'POST', payload: { text, key: 'unicode-' + index } })
    assert.equal(response.statusCode, 400, JSON.stringify(text))
  }
  const png = await sharp({ create: { width: 2, height: 2, channels: 3, background: '#00aa55' } }).png().toBuffer()
  const image = 'data:image/png;base64,' + png.toString('base64')
  const caption = await request(path, { method: 'POST', payload: { key: 'unicode-caption', image, text: '\u200b' } })
  assert.equal(caption.statusCode, 400, caption.body)
  assert.deepEqual(sent, [])
  const imageOnly = await request(path, { method: 'POST', payload: { key: 'unicode-image', image } })
  assert.equal(imageOnly.statusCode, 201, imageOnly.body)
  assert.equal(sent.length, 1)
})

test('Conversas • a exclusão para todos prevalece na fusão e em novas exclusões', async t => {
  const { dir, sockets, request, tick, wa } = await setup(t)
  const socket = sockets[0]
  const lid = '70000000000046@lid'
  incoming(socket, message({ key: { id: 'merge-seed' } }))
  await tick()
  const owner = wa.account().owner
  const db = new DatabaseSync(join(dir, 'chat.sqlite'))
  t.after(() => db.close())
  const insert = db.prepare(`INSERT INTO chat_messages
    (owner,chat_jid,id,from_me,sender,timestamp,type,text,status,deleted,is_read,media_status)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`)
  insert.run(owner, lid, 'merge-everyone', 0, lid, 100000, 'text', '', 4, 1, 1, 'gone')
  insert.run(owner, phoneJid, 'merge-everyone', 0, phoneJid, 100000, 'text', '', 4, 2, 1, 'gone')
  insert.run(owner, lid, 'merge-me', 0, lid, 101000, 'text', '', 4, 2, 1, 'gone')
  insert.run(owner, phoneJid, 'merge-me', 0, phoneJid, 101000, 'text', 'Visível', 4, 0, 1, null)
  socket.ev.emit('lid-mapping.update', { lid, pn: phoneJid })
  await tick()
  const merged = db.prepare('SELECT id,deleted FROM chat_messages WHERE owner=? AND chat_jid=? AND id IN (?,?) ORDER BY id')
    .all(owner, phoneJid, 'merge-everyone', 'merge-me')
  assert.deepEqual(merged.map(row => [row.id, row.deleted]), [['merge-everyone', 1], ['merge-me', 2]])
  const page = await request('/api/chat/conversations/' + encodeURIComponent(phoneJid) + '/messages')
  const everyone = page.json().messages.find(row => row.id === 'merge-everyone')
  assert.equal(everyone.deleted, true)
  assert.equal(everyone.hidden, false)
  assert.equal(page.json().messages.find(row => row.id === 'merge-me').hidden, true)

  incoming(socket, message({ key: { id: 'revoke-then-delete' } }))
  await tick()
  socket.ev.emit('messages.update', [{
    key: { remoteJid: phoneJid, id: 'revoke-then-delete' },
    update: { messageStubType: proto.WebMessageInfo.StubType.REVOKE }
  }])
  await tick()
  socket.ev.emit('messages.delete', { keys: [{ remoteJid: phoneJid, id: 'revoke-then-delete' }] })
  await tick()
  const after = (await request('/api/chat/conversations/' + encodeURIComponent(phoneJid) + '/messages')).json()
  const revoked = after.messages.find(row => row.id === 'revoke-then-delete')
  assert.equal(revoked.deleted, true)
  assert.equal(revoked.hidden, false)
})

test('Conversas • visualização única recebida depois redige citações já guardadas', async t => {
  const { dir, sockets, request, tick, wa } = await setup(t)
  const socket = sockets[0]
  const photo = { imageMessage: { caption: 'Legenda privada', mimetype: 'image/png' } }
  incoming(socket, message({
    key: { id: 'late-quote' },
    message: { extendedTextMessage: { text: 'Resposta', contextInfo: {
      stanzaId: 'late-once', quotedMessage: photo
    } } }
  }))
  await tick()
  incoming(socket, message({ key: { id: 'late-once' }, message: { viewOnceMessage: { message: photo } } }))
  await tick()
  const db = new DatabaseSync(join(dir, 'chat.sqlite'))
  t.after(() => db.close())
  const owner = wa.account().owner
  const quote = db.prepare('SELECT quoted_text,raw FROM chat_messages WHERE owner=? AND id=?').get(owner, 'late-quote')
  assert.equal(quote.quoted_text, null)
  assert.equal(JSON.parse(quote.raw).extendedTextMessage.contextInfo.quotedMessage, undefined)
  const original = db.prepare('SELECT text,raw,media_status FROM chat_messages WHERE owner=? AND id=?').get(owner, 'late-once')
  assert.equal(original.text, '')
  assert.equal(original.media_status, 'view_once')
  assert.match(original.raw, /"viewOnceMessage"/)
  const page = await request('/api/chat/conversations/' + encodeURIComponent(phoneJid) + '/messages')
  assert.equal(page.json().messages.find(row => row.id === 'late-quote').quotedText, null)
})

test('Conversas • digitação deteta a mudança de sessão durante a chamada', async t => {
  const { sockets, wa, request } = await setup(t)
  const started = Promise.withResolvers()
  const release = Promise.withResolvers()
  t.after(() => release.resolve())
  sockets[0].sendPresenceUpdate = async () => { started.resolve(); await release.promise }
  const session = wa.account().sessionId
  const pending = request('/api/chat/conversations/' + encodeURIComponent(phoneJid) + '/typing', {
    method: 'POST', payload: { typing: true }, session
  })
  await started.promise
  await wa.logout()
  sockets.at(-1).open()
  release.resolve()
  const response = await pending
  assert.equal(response.statusCode, 409, response.body)
  assert.equal(response.headers['x-session-changed'], '1')
})

test('Conversas • presença deteta a mudança de sessão durante a chamada', async t => {
  const { sockets, wa, request } = await setup(t)
  assert.equal((await request('/api/chat/conversations', { method: 'POST', payload: { to: phone } })).statusCode, 201)
  const started = Promise.withResolvers()
  const release = Promise.withResolvers()
  t.after(() => release.resolve())
  sockets[0].presenceSubscribe = async () => { started.resolve(); await release.promise }
  const session = wa.account().sessionId
  const pending = request('/api/chat/conversations/' + encodeURIComponent(phoneJid) + '/presence', {
    method: 'POST', payload: {}, session
  })
  await started.promise
  await wa.logout()
  sockets.at(-1).open()
  release.resolve()
  const response = await pending
  assert.equal(response.statusCode, 409, response.body)
  assert.equal(response.headers['x-session-changed'], '1')
})

test('Conversas • nomes de LID ficam disponíveis após associação ao número', async t => {
  const { dir, sockets, request, tick, wa } = await setup(t)
  const socket = sockets[0]
  const lid = '70000000000047@lid'
  incoming(socket, message({
    key: { remoteJid: lid, id: 'name-lid' }, pushName: 'Maria Pessoal'
  }))
  await tick()
  socket.ev.emit('lid-mapping.update', { lid, pn: phoneJid })
  await tick()
  const db = new DatabaseSync(join(dir, 'chat.sqlite'))
  t.after(() => db.close())
  const owner = wa.account().owner
  const names = db.prepare('SELECT jid,name FROM chat_names WHERE owner=? ORDER BY jid').all(owner)
  assert.ok(names.some(row => row.jid === phoneJid && row.name === 'Maria Pessoal'))
  const direct = (await request('/api/chat/conversations/' + encodeURIComponent(phoneJid) + '/messages')).json()
  assert.equal(direct.conversation.name, 'Maria Pessoal')
  incoming(socket, message({
    key: { remoteJid: groupId, participant: phoneJid, id: 'group-after-name' },
    message: { conversation: 'No grupo' }, pushName: ''
  }))
  await tick()
  const group = (await request('/api/chat/conversations/' + encodeURIComponent(groupId) + '/messages')).json()
  assert.equal(group.messages.find(row => row.id === 'group-after-name').senderName, 'Maria Pessoal')
})

test('Conversas • rejeita campos extra em bloqueio, arquivo e nova conversa', async t => {
  const { sockets, request, tick } = await setup(t)
  incoming(sockets[0], message())
  await tick()
  const conversation = '/api/chat/conversations/' + encodeURIComponent(phoneJid)
  for (const [url, method, payload] of [
    [conversation + '/block', 'PUT', { blocked: true, extra: true }],
    [conversation + '/archive', 'PUT', { archived: true, extra: true }],
    [conversation + '/pin', 'PUT', { pinned: 'false' }],
    [conversation + '/unread', 'PUT', { unread: false, extra: true }],
    ['/api/chat/conversations', 'POST', { to: phone, extra: true }],
    ['/api/chat/conversations', 'POST', { to: 351912345678 }]
  ]) {
    const response = await request(url, { method, payload })
    assert.equal(response.statusCode, 400, url + ' ' + response.body)
  }
})

test('Conversas • a fusão de LID ignora nomes provisórios ao escolher o nome da conversa', async t => {
  const { sockets, request, tick } = await setup(t)
  const socket = sockets[0]
  const lid = '70000000000048@lid'
  const timestamp = Math.floor(Date.now() / 1000)
  incoming(socket,
    message({ key: { remoteJid: phoneJid, id: 'pn-fallback' }, messageTimestamp: timestamp, pushName: undefined }),
    message({ key: { remoteJid: lid, id: 'lid-fallback' }, messageTimestamp: timestamp + 1, pushName: undefined }))
  await tick()
  socket.ev.emit('lid-mapping.update', { lid, pn: phoneJid })
  await tick()
  const list = (await request('/api/chat/conversations')).json()
  assert.equal(list.length, 1)
  assert.equal(list[0].jid, phoneJid)
  assert.equal(list[0].name, '+' + phone)
})


test('Conversas • sem histórico só permite miniaturas de contactos e grupos da conta', async t => {
  const { wa, sockets: [socket], request, tick } = await setup(t)
  socket.ev.emit('contacts.upsert', [{ id: phoneJid, name: 'Maria' }])
  socket.groupFetchAllParticipating = async () => ({ [groupId]: await socket.groupMetadata(groupId) })
  await wa.groups()
  await tick()
  const calls = []
  wa.chatAvatar = async (owner, jid, type) => {
    calls.push([jid, type])
    return { buffer: Buffer.from('foto'), mime: 'image/jpeg' }
  }
  const path = jid => '/api/chat/conversations/' + encodeURIComponent(jid) + '/avatar'
  for (const jid of [phoneJid, groupId]) {
    assert.equal((await request(path(jid))).statusCode, 200, jid)
    assert.equal((await request(path(jid) + '?size=full')).statusCode, 404)
  }
  for (const jid of ['351922345678@s.whatsapp.net', '120363012345678902@g.us']) {
    assert.equal((await request(path(jid))).statusCode, 404)
  }
  assert.deepEqual(calls, [[phoneJid, 'preview'], [groupId, 'preview']])
})

test('Conversas • avatar de menção verifica a pertença ao grupo indicado', async t => {
  const { sockets, request, tick } = await setup(t)
  const socket = sockets[0]
  incoming(socket, message({
    key: { remoteJid: groupId, participant: phoneJid, id: 'mention-group' },
    message: { extendedTextMessage: { text: 'Olá @' + phone, contextInfo: { mentionedJid: [phoneJid] } } }
  }))
  await tick()
  let calls = 0
  socket.profilePictureUrl = async () => { calls++; return 'https://example.whatsapp.net/avatar.jpg' }
  const originalFetch = globalThis.fetch
  t.after(() => { globalThis.fetch = originalFetch })
  globalThis.fetch = async () => new Response(new Uint8Array([1, 2, 3]), {
    status: 200, headers: { 'content-type': 'image/jpeg' }
  })
  const path = '/api/chat/conversations/' + encodeURIComponent(phoneJid) + '/avatar?chat=' +
    encodeURIComponent(groupId) + '&message=mention-group&group=' + encodeURIComponent(groupId)
  const denied = await request(path)
  assert.equal(denied.statusCode, 404, denied.body)
  assert.equal(calls, 0)
  socket.groupMetadata = async jid => ({
    id: jid, subject: 'Equipa', participants: [{ id: phoneJid }], announce: false, isCommunity: false
  })
  const allowed = await request(path)
  assert.equal(allowed.statusCode, 200, allowed.body)
  assert.deepEqual(allowed.rawPayload, Buffer.from([1, 2, 3]))
  assert.equal(allowed.headers['cache-control'], 'no-store')
  assert.equal(calls, 1)
})

test('Conversas • apagar mensagem, conversa ou histórico remove entregas pendentes do webhook e preserva tombstones', async t => {
  const { dir, wa, sockets, request, tick } = await setup(t)
  const socket = sockets[0]
  const owner = wa.account().owner
  const otherJid = '351922222222@s.whatsapp.net'
  const db = new DatabaseSync(join(dir, 'chat.sqlite'))
  t.after(() => db.close())
  incoming(socket,
    message({ key: { remoteJid: phoneJid, id: 'delete-pending' }, message: { conversation: 'Apagar' } }),
    message({ key: { remoteJid: phoneJid, id: 'clear-pending' }, message: { conversation: 'Limpar' } }),
    message({ key: { remoteJid: otherJid, id: 'conversation-pending' }, message: { conversation: 'Conversa' } }))
  await tick()
  const enqueue = (id, jid, messageId) => db.prepare(`INSERT INTO chat_webhook_queue
    (id,owner,body,attempts,next_at,expires_at) VALUES (?,?,?,0,?,?)`).run(id, owner, JSON.stringify({
      type: 'chat.message.received', id: 'event-' + id,
      message: { id: messageId, chatJid: jid, sender: null, timestamp: 1, type: 'text',
        text: 'conteúdo', mediaMime: null, mediaName: null }
    }), Date.now() + 60000, Date.now() + 86400000)
  enqueue('queue-delete', phoneJid, 'delete-pending')
  enqueue('queue-clear', phoneJid, 'clear-pending')
  enqueue('queue-conversation', otherJid, 'conversation-pending')
  const waitGone = async id => {
    for (let i = 0; i < 50; i++) {
      if (!db.prepare('SELECT 1 FROM chat_webhook_queue WHERE id=?').get(id)) return
      await sleep(10)
    }
    assert.fail('Entrega pendente não removida: ' + id)
  }
  socket.ev.emit('messages.delete', { keys: [{ remoteJid: phoneJid, id: 'delete-pending' }] })
  await tick()
  await waitGone('queue-delete')
  assert.ok(db.prepare('SELECT 1 FROM chat_webhook_queue WHERE id=?').get('queue-clear'))
  const removed = await request('/api/chat/conversations/' + encodeURIComponent(otherJid), { method: 'DELETE' })
  assert.equal(removed.statusCode, 200, removed.body)
  await waitGone('queue-conversation')
  socket.ev.emit('messages.delete', { keys: [{ remoteJid: phoneJid, id: 'clear-pending' }] })
  await tick()
  for (let i = 0; i < 50 && db.prepare('SELECT 1 FROM chat_messages WHERE owner=? AND id=?').get(owner, 'clear-pending')?.deleted === 0; i++)
    await sleep(10)
  const cleared = await request('/api/chat', { method: 'DELETE' })
  assert.equal(cleared.statusCode, 200, cleared.body)
  await waitGone('queue-clear')
  assert.equal(db.prepare('SELECT count(*) AS n FROM chat_webhook_queue').get().n, 0)
  assert.ok(db.prepare('SELECT 1 FROM chat_local_deleted_messages WHERE owner=? AND jid=? AND id=?')
    .get(owner, phoneJid, 'clear-pending'))
})

test('reposição de fábrica • fecha SSE e cancela entregas de webhook em curso antes do logout', async t => {
  let cancelled = false
  const { origin, deliveries } = await webhookReceiver(t, (_, res) => {
    res.on('close', () => { cancelled = true })
  })
  const { app, dir, sockets, request, restart, url } = await setup(t, { webhookOrigins: [origin] })
  const settings = { enabledTypes: ['apiKey'], credentials: [
    { type: 'apiKey', enabled: true, name: 'X-Test-Key', value: 'exemplo' }
  ], headers: [] }
  assert.equal((await setWebhookDelivery(request, origin, settings)).statusCode, 200)
  const key = join(dir, 'chat.sqlite.webhook-key')
  assert.ok(fs.existsSync(key))
  const login = await app.inject({ method: 'POST', url: '/auth/session', headers: auth })
  const headers = { authorization: 'Panel ' + login.json().token }
  const stream = await fetch(url + '/api/chat/events', { headers, signal: AbortSignal.timeout(10000) })
  assert.equal(stream.status, 200)
  const ended = stream.text()
  incoming(sockets[0], message())
  await waitForWebhook(() => deliveries.length === 1)
  const gate = Promise.withResolvers()
  sockets[0].logout = () => gate.promise
  const reset = app.inject({ method: 'POST', url: '/auth/factory-reset', headers, payload: { apiToken: token } }).then(r => r.statusCode)
  try {
    await waitForWebhook(() => cancelled)
    assert.match(await ended, /connected/)
  } finally { gate.resolve() }
  assert.equal(await reset, 204)
  assert.ok(!fs.existsSync(key))
  sockets[1].open()
  await restart()
  assert.equal((await request(webhookQueuePath)).json().total, 0)
  assert.deepEqual((await request(webhookPath)).json(), { enabled: false, url: '', pending: 0, lastAttempt: null })
  assert.equal(deliveries.length, 1)
})

test('Conversas • duas repetições após desbloquear o destinatário reservam a chave uma única vez', async t => {
  const { dir, request, sent } = await setup(t)
  const change = blocked => request('/api/blocks', { method: 'PUT', payload: { type: 'person', id: phone, blocked } })
  const send = () => request('/api/chat/conversations/' + phoneJid + '/messages', {
    method: 'POST', payload: { text: 'Nova tentativa', key: 'retry-concurrent' }
  })
  assert.equal((await change(true)).statusCode, 200)
  assert.equal((await send()).json().submission, 'not_submitted')
  assert.equal((await change(false)).statusCode, 200)
  const db = new DatabaseSync(join(dir, 'chat.sqlite'))
  t.after(() => db.close())
  db.exec('BEGIN IMMEDIATE')
  const responses = Promise.all([send(), send()])
  try { await sleep(45) } finally { db.exec('ROLLBACK') }
  const results = await responses
  assert.equal(sent.length, 1)
  assert.ok(results.some(result => result.statusCode === 201))
  for (const result of results) {
    if (result.statusCode === 409) assert.equal(result.json().submission, 'unknown')
    else assert.equal(result.json().id, 'out-1')
  }
  assert.equal((await send()).json().id, 'out-1')
  assert.equal(sent.length, 1)
  assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok')
})

async function panelRequests(app) {
  const login = await app.inject({ method: 'POST', url: '/auth/session', headers: auth })
  assert.equal(login.statusCode, 200)
  const headers = { authorization: 'Panel ' + login.json().token }
  return {
    request: (url, method = 'GET', payload) => app.inject({ method, url, headers, payload }),
    async logout() {
      assert.equal((await app.inject({ method: 'DELETE', url: '/auth/session', headers })).statusCode, 204)
    }
  }
}

test('Conversas • terminar sessão durante a espera pelo SQLite impede a submissão', async t => {
  const { dir, app, sent, request } = await setup(t)
  const panel = await panelRequests(app)
  const db = new DatabaseSync(join(dir, 'chat.sqlite'))
  t.after(() => db.close())
  const path = '/api/chat/conversations/' + phoneJid + '/messages'
  const payload = { text: 'A aguardar', key: 'pending-signout' }
  db.exec('BEGIN IMMEDIATE')
  const pending = panel.request(path, 'POST', payload).then(response => response)
  try {
    await sleep(35)
    await panel.logout()
  } finally { db.exec('ROLLBACK') }
  assert.equal((await pending).statusCode, 401)
  assert.equal(sent.length, 0)
  assert.equal(db.prepare('SELECT count(*) AS total FROM chat_sends').get().total, 0)
  assert.equal((await request(path, { method: 'POST', payload })).statusCode, 201)
  assert.equal(sent.length, 1)
})

test('Conversas • terminar sessão durante a consulta de bloqueios impede alterações no WhatsApp', async t => {
  const { app, sockets, blockCalls } = await setup(t)
  const panel = await panelRequests(app)
  sockets[0].fetchBlocklist = async () => { await panel.logout(); return [] }
  const result = await panel.request('/api/chat/conversations/' + phoneJid + '/block', 'PUT', { blocked: true })
  assert.equal(result.statusCode, 401)
  assert.deepEqual(blockCalls, [])
})

test('Conversas • terminar sessão durante o download não entrega nem consome uma imagem de visualização única', async t => {
  const { app, sockets, tick, request } = await setup(t)
  const panel = await panelRequests(app)
  incoming(sockets[0], message({ message: { imageMessage: { viewOnce: true, mimetype: 'image/png' } } }))
  await tick()
  const path = '/api/chat/media?jid=' + phoneJid + '&id=m1'
  const download = sockets[0].downloadMediaMessage
  sockets[0].downloadMediaMessage = async () => { await panel.logout(); return download() }
  const result = await panel.request(path)
  assert.equal(result.statusCode, 401)
  assert.ok(!result.body.includes('imagem'))
  sockets[0].downloadMediaMessage = download
  assert.equal((await request(path)).statusCode, 200)
  assert.equal((await request(path)).statusCode, 404)
})

test('Conversas • o encaminhamento pendente respeita a eliminação da origem', async t => {
  const { request, sockets, sent, tick } = await setup(t)
  const socket = sockets[0]
  const target = '70000000000002@lid'
  const source = message()
  incoming(socket, source, message({ key: { remoteJid: target, id: 'target' } }))
  await tick()
  const block = await request('/api/blocks', { method: 'PUT', payload: { type: 'person', id: phone, blocked: true } })
  assert.equal(block.statusCode, 200)
  socket.signalRepository = { lidMapping: { async getPNsForLIDs() {
    socket.ev.emit('messages.delete', { keys: [source.key] })
    await tick()
    return [{ lid: target, pn: '351922345678@s.whatsapp.net' }]
  } } }
  const result = await request('/api/chat/conversations/' + phoneJid + '/messages/m1/actions', {
    method: 'POST', payload: { action: 'forward', key: 'forward-pending-delete', to: target }
  })
  assert.equal(result.statusCode, 404, result.body)
  assert.equal(result.json().submission, 'not_submitted')
  assert.equal(sent.length, 0)
})

test('API • terminar sessão durante a consulta impede a entrega de dados privados', async t => {
  const { app, wa } = await setup(t)
  const panel = await panelRequests(app)
  wa.contacts = async () => { await panel.logout(); return [{ name: 'Contacto', phone }] }
  const response = await panel.request('/api/contacts')
  assert.equal(response.statusCode, 401)
  assert.ok(!response.body.includes(phone))
})

test('API • terminar sessão durante a verificação de restrições mantém a suspensão', async t => {
  const { app, wa, request } = await setup(t)
  const panel = await panelRequests(app)
  const path = '/api/send-controls/hold'
  assert.equal((await panel.request(path, 'PUT', { restricted: true })).statusCode, 200)
  wa.checkRestriction = () => panel.logout()
  const response = await panel.request(path, 'PUT', { restricted: false })
  assert.equal(response.statusCode, 401)
  assert.equal((await request('/api/send-controls')).json().restricted, true)
})

test('multimédia • a cache de Conversas recusa uma ligação simbólica e recupera após remoção', { skip: process.platform === 'win32' }, async t => {
  const { sockets, request, tick, dir } = await setup(t)
  incoming(sockets[0], message({ message: { imageMessage: { mimetype: 'image/png' } } }))
  await tick()
  const path = '/api/chat/media?jid=' + phoneJid + '&id=m1'
  assert.equal((await request(path)).body, 'imagem')
  const folder = join(dir, 'chat-media')
  const file = join(folder, readdirSync(folder)[0])
  const external = join(dir, 'outside.txt')
  fs.writeFileSync(external, 'outro ficheiro')
  rmSync(file)
  fs.symlinkSync(external, file)
  const response = await request(path)
  assert.equal(response.statusCode, 503)
  assert.ok(!response.body.includes('outro ficheiro'))
  rmSync(file)
  assert.equal((await request(path)).body, 'imagem')
  assert.equal(readFileSync(external, 'utf8'), 'outro ficheiro')
})

test('Conversas • a paginação usa o índice a partir do cursor e preserva empates e filtros', async t => {
  const { dir, sockets, tick, request } = await setup(t)
  const photo = id => message({ key: { id }, messageTimestamp: 1000, message: { imageMessage: { mimetype: 'image/png' } } })
  incoming(sockets[0], photo('a'), photo('b'), photo('c'), message({ key: { id: 'd' }, messageTimestamp: 999 }))
  await tick()
  const db = new DatabaseSync(join(dir, 'chat.sqlite'), { readOnly: true })
  t.after(() => db.close())
  const plans = []
  const prepare = DatabaseSync.prototype.prepare
  t.mock.method(DatabaseSync.prototype, 'prepare', function (sql) {
    if (sql.startsWith('SELECT * FROM chat_messages WHERE') && sql.includes('ORDER BY timestamp DESC,id DESC LIMIT ?')) {
      plans.push(prepare.call(db, 'EXPLAIN QUERY PLAN ' + sql).all().map(row => row.detail).join(' '))
    }
    return prepare.call(this, sql)
  })
  for (const filter of ['', '&filter=photos']) {
    const path = '/api/chat/conversations/' + phoneJid + '/messages?limit=2' + filter
    const latest = (await request(path)).json()
    assert.deepEqual(latest.messages.map(row => row.id), ['b', 'c'])
    const older = (await request(path + '&before=' + latest.next)).json()
    assert.deepEqual(older.messages.map(row => row.id), filter ? ['a'] : ['d', 'a'])
    assert.equal(older.next, null)
    assert.match(plans.at(-1), /chat_messages_page.*timestamp.*</)
  }
})

test('Conversas • erros de sincronização não registam conteúdo privado da exceção', async t => {
  const { sockets, tick } = await setup(t)
  const logged = []
  t.mock.method(console, 'error', (...args) => logged.push(args))
  const item = message()
  Object.defineProperty(item, 'pushName', { get() { throw new Error('detalhe privado') } })
  incoming(sockets[0], item)
  await tick()
  assert.equal(logged.length, 1)
  assert.doesNotMatch(logged.flat().join(' '), /detalhe privado/)
})

test('Conversas • uma alteração já submetida não devolve conteúdo privado após terminar sessão', async t => {
  const { app, request, tick, sockets } = await setup(t)
  const panel = await panelRequests(app)
  incoming(sockets[0], message({ message: { conversation: 'Texto reservado' } }))
  await tick()
  const path = '/api/chat/conversations/' + phoneJid + '/messages'
  sockets[0].chatModify = () => panel.logout()
  const result = await panel.request(path + '/m1/actions', 'POST', { action: 'star', starred: true })
  assert.equal(result.statusCode, 401)
  assert.ok(!result.body.includes('Texto reservado'))
  assert.equal((await request(path)).json().messages[0].starred, true)
})

test('multimédia • documentos com conteúdo ativo são anexos isolados', async t => {
  const { sockets, tick, request } = await setup(t)
  for (const [id, mimetype] of [['svg', 'image/svg+xml'], ['html', 'text/html']]) {
    incoming(sockets[0], message({ key: { id }, message: { documentMessage: { mimetype, fileName: 'teste.' + id } } }))
    await tick()
    const result = await request('/api/chat/media?jid=' + phoneJid + '&id=' + id)
    assert.equal(result.statusCode, 200)
    assert.match(result.headers['content-disposition'], /^attachment;/)
    assert.match(result.headers['content-security-policy'], /sandbox/)
    assert.equal(result.headers['x-content-type-options'], 'nosniff')
    assert.equal(result.headers['cache-control'], 'no-store')
  }
})

test('Conversas • apenas uma leitura autorizada na origem pode consumir multimédia de visualização única', async t => {
  const { sockets, tick, request, app } = await setup(t)
  const url = '/api/chat/media?jid=' + phoneJid + '&id=m1'
  incoming(sockets[0], message({ message: { imageMessage: { viewOnce: true, mimetype: 'image/png' } } }))
  await tick()
  const panel = await panelRequests(app)
  const download = sockets[0].downloadMediaMessage
  assert.equal((await request(url, { headers: { 'sec-fetch-site': 'cross-site' } })).statusCode, 403)
  sockets[0].downloadMediaMessage = async () => {
    await panel.logout()
    throw { output: { statusCode: 404 } }
  }
  assert.equal((await panel.request(url)).statusCode, 401)
  sockets[0].downloadMediaMessage = download
  assert.equal((await request(url, { headers: { 'sec-fetch-site': 'same-origin' } })).statusCode, 200)
  assert.equal((await request(url)).statusCode, 404)
})

test('leitura explícita em lotes conserva as mensagens recebidas durante o pedido', async t => {
  const { sockets: [socket], request, tick, modified } = await setup(t)
  const receive = messages => socket.ev.emit('messages.upsert', { type: 'notify', messages })
  receive(Array.from({ length: 501 }, (_, i) => message({ key: { id: 'initial-' + i } })))
  await tick()
  const batches = []
  socket.readMessages = async keys => {
    batches.push(keys)
    if (batches.length === 1) {
      receive([message({ key: { id: 'arrival' }, messageTimestamp: 1700000000 })])
      await tick()
    }
  }
  const path = '/api/chat/conversations/' + encodeURIComponent(phoneJid)
  const result = await request(path + '/unread', { method: 'PUT', payload: { unread: false } })
  assert.deepEqual(result.json(), { jid: phoneJid, unread: 1, manualUnread: false })
  assert.deepEqual(batches.map(keys => keys.length), [500, 1])
  assert.equal(modified.length, 1)
  assert.deepEqual((await request(path + '/read', { method: 'POST' })).json(), { read: 1, unread: 0 })
  assert.equal(batches.at(-1)[0].id, 'arrival')
})

test('leitura automática não concorre com uma marca manual pendente', async t => {
  const { sockets: [socket], request, tick, read } = await setup(t)
  socket.ev.emit('messages.upsert', { type: 'notify', messages: [message()] })
  await tick()
  const started = Promise.withResolvers()
  const release = Promise.withResolvers()
  socket.chatModify = async () => { started.resolve(); await release.promise }
  const path = '/api/chat/conversations/' + encodeURIComponent(phoneJid)
  const pending = Promise.resolve(request(path + '/unread', { method: 'PUT', payload: { unread: true } }))
  await started.promise
  try {
    assert.equal((await request(path + '/read', { method: 'POST' })).statusCode, 409)
  } finally { release.resolve(); await pending }
  assert.deepEqual(read, [])
  assert.equal((await pending).json().unread, 1)
})

test('Conversas • datas fora do intervalo de Date não inutilizam o histórico nem as fixações', async t => {
  const { sockets: [socket], request, tick, restart, dir } = await setup(t)
  const before = Date.now()
  socket.ev.emit('messaging-history.set', {
    chats: [{ id: phoneJid, pinned: Number.MAX_SAFE_INTEGER }],
    messages: [message({ messageTimestamp: Number.MAX_SAFE_INTEGER })]
  })
  await tick()
  const path = '/api/chat/conversations/' + encodeURIComponent(phoneJid)
  const { messages, conversation } = (await request(path + '/messages')).json()
  assert.equal(conversation.pinnedAt, 0)
  assert.ok(messages[0].timestamp >= before && messages[0].timestamp <= Date.now())
  assert.equal(conversation.lastAt, messages[0].timestamp)
  const pin = await request(path + '/pin', { method: 'PUT', payload: { pinned: true } })
  assert.ok(pin.json().pinnedAt >= before && pin.json().pinnedAt <= Date.now())

  const legacy = new DatabaseSync(join(dir, 'chat.sqlite'))
  try {
    legacy.exec(`PRAGMA user_version=5;
      UPDATE chat_messages SET timestamp=9007199254740991;
      UPDATE chat_conversations SET last_at=9007199254740991,pinned_at=9007199254740991`)
  } finally { legacy.close() }
  await restart()
  const recovered = (await request(path + '/messages')).json()
  assert.equal(recovered.conversation.pinnedAt, 0)
  assert.equal(recovered.conversation.lastAt, recovered.messages[0].timestamp)
  assert.ok(recovered.messages[0].timestamp >= before && recovered.messages[0].timestamp <= Date.now())
  assert.equal(recovered.messages[0].text, 'Olá')
})
