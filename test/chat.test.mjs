import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomBytes } from 'node:crypto'
import { setImmediate } from 'node:timers/promises'
import sharp from 'sharp'
import { proto } from '@whiskeysockets/baileys'
import { settings } from '../dist/config.js'
import { buildApp } from '../dist/api.js'
import { WhatsApp } from '../dist/whatsapp.js'

const token = randomBytes(32).toString('hex')
const auth = { authorization: 'Bearer ' + token }
const phone = '351912345678'
const phoneJid = phone + '@s.whatsapp.net'
const groupId = '120363012345678901@g.us'
const me = { id: '123456789:3@s.whatsapp.net', lid: '778899:3@lid' }
const settingsForChat = () => ({ ...settings(), sendWindow: { ...settings().sendWindow, enabled: false } })

async function setup(t) {
  const dir = mkdtempSync(join(tmpdir(), 'whatsapp-chat-test-'))
  const sockets = []
  const sent = []
  const modified = []
  const read = []
  const presence = []
  let media = Buffer.from('imagem')
  const wa = new WhatsApp(join(dir, 'session.sqlite'), options => {
    const socket = {
      options, ev: new EventEmitter(),
      get user() { return options.auth.creds.me },
      async connect() {}, async destroy() {}, async logout() {},
      async fetchAccountReachoutTimelock() { return { isActive: false } },
      async onWhatsApp(to) { return to === phone ? [{ exists: true, jid: to + '@s.whatsapp.net' }] : [{ exists: false, jid: to + '@s.whatsapp.net' }] },
      async groupMetadata(jid) { return { id: jid, subject: 'Equipa', participants: [], announce: false, isCommunity: false } },
      async sendMessage(jid, content, opts) {
        sent.push({ jid, content, opts })
        const message = content.forward?.message || (content.react ? { reactionMessage: content.react } : { conversation: content.text })
        return { key: { id: 'out-' + sent.length, remoteJid: jid, fromMe: true }, message }
      },
      async chatModify(modification, jid) { modified.push({ modification, jid }) },
      async readMessages(keys) { read.push(keys) },
      async sendPresenceUpdate(type, jid) { presence.push({ type, jid }) },
      async downloadMediaMessage() { return media },
      update(data) { this.ev.emit('connection.update', data) },
      open() {
        options.auth.creds.me = me
        this.ev.emit('creds.update', { me })
        this.update({ connection: 'open' })
      }
    }
    sockets.push(socket)
    return socket
  })
  const app = await buildApp(wa, token, join(dir, 'channels.sqlite'), settingsForChat(), false, join(dir, 'chat.sqlite'))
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
  return { dir, wa, app, sockets, sent, modified, read, presence, request, tick, url, setMedia(value) { media = value } }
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

test('conversas exigem token e não entram no OpenAPI existente', async t => {
  const { app, request, wa } = await setup(t)
  for (const path of ['/api/chat/status', '/api/chat/conversations', '/api/chat/events']) {
    assert.equal((await app.inject({ url: path })).statusCode, 401, path)
  }
  const spec = (await request('/docs/json')).json()
  assert.equal(Object.keys(spec.paths).length, 43)
  assert.equal(Object.values(spec.paths).some(path => JSON.stringify(path).includes('/api/chat')), false)
  assert.equal((await request('/api/chat/status')).json().status, 'connected')
  assert.equal(wa.getStatus().sessionId, (await request('/api/chat/status')).json().sessionId)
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
    return Buffer.from(key.id)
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

test('edição e revogação atualizam a mensagem local e limpar remove apenas dados da conta', async t => {
  const { sockets, request, tick, dir } = await setup(t)
  sockets[0].ev.emit('messages.upsert', { type: 'notify', messages: [message({ key: { id: 'e1' }, message: { conversation: 'Original' } })] })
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

  sockets[0].ev.emit('messages.update', [{ key: { remoteJid: phoneJid, id: 'e1' }, update: { message: null, messageStubType: 1 } }])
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
