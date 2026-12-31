// Copyright (c) 2026 https://github.com/danielgarciabsb
import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { Readable } from 'node:stream'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomBytes } from 'node:crypto'
import { chromium } from 'playwright'
import sharp from 'sharp'
import { settings } from '../dist/config.js'
import { buildApp } from '../dist/api.js'
import { WhatsApp } from '../dist/whatsapp.js'

const phone = '351912345678'
const phoneJid = phone + '@s.whatsapp.net'
const me = { id: '123456789:3@s.whatsapp.net' }
const png = await sharp({ create: { width: 2, height: 2, channels: 3, background: '#00aa55' } }).png().toBuffer()
const wav = Buffer.alloc(80044, 128)
Buffer.from('52494646a438010057415645666d74201000000001000100401f0000401f0000010008006461746180380100', 'hex').copy(wav)

async function setup(t, { mobile = false, path = '/', locale = 'pt-PT', timeZone } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'whatsapp-chat-ui-'))
  const sockets = []
  const sent = []
  const modified = []
  const reads = []
  const nativeBlocks = new Set()
  const token = randomBytes(32).toString('hex')
  const wa = new WhatsApp(join(dir, 'session.sqlite'), options => {
    const socket = {
      options, ev: new EventEmitter(),
      get user() { return options.auth.creds.me },
      async connect() {}, async destroy() {}, async logout() {},
      async fetchAccountReachoutTimelock() { return { isActive: false } },
      async onWhatsApp(to) { return to === phone ? [{ exists: true, jid: to + '@s.whatsapp.net' }] : [{ exists: false, jid: to + '@s.whatsapp.net' }] },
      async groupMetadata(jid) { return { id: jid, subject: 'Equipa', participants: [], announce: false, isCommunity: false } },
      async groupFetchAllParticipating() { return {} },
      async fetchBlocklist() { return [...nativeBlocks] },
      async updateBlockStatus(jid, action) {
        if (action === 'block') nativeBlocks.add(jid)
        else nativeBlocks.delete(jid)
      },
      async sendMessage(jid, content, opts) {
        sent.push({ jid, content, opts })
        const message = content.forward?.message || (content.react ? { reactionMessage: content.react } : { conversation: content.text })
        return { key: { id: 'out-' + sent.length, remoteJid: jid, fromMe: true }, message }
      },
      async chatModify(modification, jid) { modified.push({ modification, jid }) },
      async readMessages(keys) { reads.push(keys) },
      async sendPresenceUpdate() {},
      async presenceSubscribe() {},
      async downloadMediaMessage({ message }) { return Readable.from([message.audioMessage?.mimetype === 'audio/wav' ? wav : png]) },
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
  const base = settings()
  const app = await buildApp(wa, token, join(dir, 'channels.sqlite'), {
    ...base, sendWindow: { ...base.sendWindow, enabled: false }
  }, false, join(dir, 'chat.sqlite'))
  const url = await app.listen({ port: 0, host: '127.0.0.1' })
  await wa.start()
  sockets[0].open()
  const browser = await chromium.launch()
  t.after(async () => {
    try { await browser.close() } finally {
      await app.close().catch(() => {})
      await wa.stop().catch(() => {})
      rmSync(dir, { recursive: true, force: true })
    }
  })
  const page = await browser.newPage({
    ...(mobile ? { viewport: { width: 360, height: 720 }, isMobile: true, hasTouch: true }
      : { viewport: { width: 1280, height: 800 } }), locale
  })
  if (timeZone) await page.addInitScript(zone => localStorage.setItem('whatsapp.timeZone', zone), timeZone)
  page.setDefaultTimeout(10000)
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.goto(url + path)
  await page.fill('#token', token)
  await page.click('#access button[type=submit]')
  async function openChat() {
    if (!path.endsWith('/chat')) {
      await page.waitForSelector('#new-message:enabled')
      await page.click('#chat-link')
    }
    await page.waitForSelector('.chat-shell')
    for (let i = 0; i < 200 && sockets.length < 2; i++) await new Promise(resolve => setTimeout(resolve, 10))
    assert.ok(sockets.length >= 2, 'a primeira abertura deve reconectar para ativar o histórico')
    sockets.at(-1).open()
    sockets.at(-1).ev.emit('messaging-history.status', { status: 'complete', syncType: 3 })
    await page.waitForFunction(() => {
      const state = document.querySelector('#chat-view')._chatStatus
      return state?.status === 'connected' && state.historyRequested && !state.syncing
    })
  }
  const receive = (text, id = 'm' + Date.now(), extra = {}) => sockets.at(-1).ev.emit('messages.upsert', {
    type: 'notify', messages: [{
      key: { remoteJid: phoneJid, id, fromMe: false, ...(extra.key || {}) },
      message: extra.message || { conversation: text }, messageTimestamp: Math.floor(Date.now() / 1000),
      pushName: extra.pushName ?? 'Maria', status: 4
    }]
  })
  return { page, url, token, sockets, sent, modified, reads, receive, openChat, errors, wa }
}

test('Conversas • lista vazia mostra contactos, permite repetir a sincronização e abrir sem enviar', async t => {
  const { page, openChat, sockets, sent, errors } = await setup(t, { mobile: true })
  await openChat()
  sockets.at(-1).ev.emit('contacts.upsert', [{ id: phoneJid, name: 'João da Agenda' }])
  const contact = page.locator('.chat-directory button').filter({ hasText: 'João da Agenda' })
  await contact.waitFor()
  assert.equal(await page.locator('.chat-conversation-item').count(), 0)
  const retry = page.waitForRequest(request => request.url().endsWith('/api/chat/activate'))
  await page.click('.chat-refresh')
  await retry
  await page.locator('.chat-search input').fill('joao')
  await contact.click()
  await page.waitForSelector('.chat-history-empty')
  assert.equal(await page.locator('#chat-contact-name').textContent(), 'João da Agenda')
  assert.deepEqual(sent, [])
  assert.deepEqual(errors, [])
})

test('Conversas • Nova conversa continua a mostrar contactos quando a consulta de grupos falha', async t => {
  const { page, openChat, errors } = await setup(t)
  await openChat()
  await page.route('**/api/contacts', route => route.fulfill({ json: [{ phone, name: 'Contacto de teste' }] }))
  await page.route('**/api/groups', route => route.fulfill({ status: 503, json: {} }))
  await page.getByRole('button', { name: 'Nova conversa', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Nova conversa' })
  await dialog.getByRole('option', { name: /Contacto de teste/ }).waitFor()
  await dialog.locator('.chat-new-hint.is-error').waitFor()
  assert.deepEqual(errors, [])
})

test('Conversas • recupera o estado quando a primeira consulta falha antes do SSE', async t => {
  const { page, openChat, receive, errors } = await setup(t)
  let calls = 0
  await page.route('**/api/chat/status*', async route => {
    calls++
    if (calls === 1) return route.fulfill({ status: 503, contentType: 'application/json',
      body: JSON.stringify({ error: 'Serviço temporariamente indisponível.' }) })
    return route.continue()
  })
  await openChat()
  receive('Recuperada', 'recovered-after-status')
  await page.locator('.chat-conversation-item').filter({ hasText: 'Recuperada' }).waitFor()
  assert.ok(calls >= 2)
  assert.deepEqual(errors, [])
})

test('Conversas • abre uma conversa privada pelo perfil do remetente de um grupo', async t => {
  const { page, receive, openChat, sent } = await setup(t, { mobile: true })
  await openChat()
  receive('Olá, grupo', 'group-sender', {
    key: { remoteJid: '120363012345678901@g.us', participant: phoneJid }
  })
  await page.locator('.chat-conversation-item').click()
  await page.locator('[data-id="group-sender"]').getByRole('button', { name: 'Maria' }).click()
  await page.getByRole('button', { name: 'Conversar', exact: true }).click()
  await page.waitForFunction(() => document.querySelector('.chat-conversation-item[aria-current="true"] .chat-conversation-name')?.textContent === 'Maria')
  assert.equal(await page.locator('#chat-contact-profile').isHidden(), true)
  assert.equal(await page.locator('[data-id="group-sender"]').count(), 0)
  assert.equal(sent.length, 0)
})

test('Conversas • abre o chat de um membro sem mensagens no grupo e reutiliza conversas existentes', async t => {
  const { page, receive, openChat, sockets, sent, errors } = await setup(t, { mobile: true })
  await openChat()
  const group = '12345@g.us'
  const lid = '971234567@lid'
  const participants = [{ id: phoneJid }, { id: lid, name: 'Rita' }]
  sockets.at(-1).groupMetadata = async id => ({ id, subject: 'Equipa', participants })
  receive('Olá em privado', 'private')
  receive('Olá, grupo', 'group', { key: { remoteJid: group, participant: phoneJid } })
  const openMembers = async () => {
    await page.locator('.chat-conversation-item').filter({ hasText: 'Olá, grupo' }).tap()
    await page.locator('.chat-profile-toggle').tap()
  }
  const members = page.locator('.chat-group-members')
  await openMembers()
  const rita = members.getByRole('button', { name: /Rita/ })
  await rita.waitFor()
  const removed = participants.pop()
  await rita.tap()
  await members.getByRole('status').waitFor()
  assert.equal(await page.locator('.chat-conversation-item').count(), 2)
  participants.push(removed)
  await rita.locator('.chat-avatar').tap()
  await page.locator(`.chat-conversation-item[data-jid="${lid}"][aria-current="true"]`).waitFor({ state: 'attached' })
  await page.locator('#chat-contact-name').filter({ hasText: 'Rita' }).waitFor()
  await page.locator('#chat-contact-profile').waitFor({ state: 'hidden' })
  await page.locator('.chat-back').tap()
  await openMembers()
  await members.getByRole('button', { name: /Maria/ }).press('Enter')
  await page.locator('[data-id="private"]').waitFor()
  assert.equal(await page.locator('.chat-conversation-item').count(), 3)
  assert.deepEqual(sent, [])
  assert.deepEqual(errors, [])
})

test('Conversas • confirma a exclusão local e ignora a reimportação das mensagens antigas', async t => {
  const { page, receive, openChat, sockets, modified, sent } = await setup(t)
  await openChat()
  const socket = sockets.at(-1)
  receive('Conversa a manter', 'other-message', { key: { remoteJid: '351922345678@s.whatsapp.net' }, pushName: 'Ana' })
  receive('Conversa a excluir', 'deleted-local-message')
  await page.locator('.chat-conversation-item').filter({ hasText: 'Maria' }).click()
  const options = page.getByRole('button', { name: 'Opções da conversa' })
  const menu = page.locator('#chat-conversation-menu')
  const remove = menu.getByRole('button', { name: 'Apagar conversa', exact: true })
  const dialog = page.locator('.chat-delete-dialog')
  await options.press('Enter')
  await menu.getByRole('button', { name: 'Arquivar conversa', exact: true }).and(page.locator(':focus')).waitFor()
  await page.keyboard.press('Escape')
  await menu.waitFor({ state: 'hidden' })
  await options.and(page.locator(':focus')).waitFor()
  await options.press('Enter')
  await remove.click()
  await dialog.getByRole('button', { name: 'Fechar' }).click()
  await options.and(page.locator(':focus')).waitFor()
  await page.locator('[data-id="deleted-local-message"]').waitFor()
  await options.click()
  await remove.click()
  const deleted = page.waitForResponse(response => response.request().method() === 'DELETE' && response.ok())
  await dialog.getByRole('button', { name: 'Apagar conversa' }).click()
  await deleted
  await page.locator('.chat-conversation-item').filter({ hasText: 'Maria' }).waitFor({ state: 'detached' })
  socket.ev.emit('messaging-history.set', { messages: [{
    key: { remoteJid: phoneJid, id: 'deleted-local-message' },
    message: { conversation: 'Conversa a excluir' }, messageTimestamp: Math.floor(Date.now() / 1000) - 5
  }] })
  receive('Repetição da mensagem eliminada', 'deleted-local-message')
  await page.locator('.chat-conversation-item').filter({ hasText: 'Ana' }).click()
  await page.locator('[data-id="other-message"]').waitFor()
  assert.equal(await page.locator('.chat-conversation-item').count(), 1)
  assert.deepEqual(modified, [])
  assert.deepEqual(sent, [])
  receive('Mensagem nova', 'new-local-message')
  await page.locator('.chat-conversation-item').filter({ hasText: 'Maria' }).click()
  await page.locator('[data-id="new-local-message"]').waitFor()
  assert.equal(await page.locator('[data-id="deleted-local-message"]').count(), 0)
})

test('Conversas • menu tátil exige duas confirmações para bloquear e omite a ação em grupos', async t => {
  const { page, receive, openChat, sockets, errors } = await setup(t, { mobile: true })
  await openChat()
  receive('Mensagem privada', 'private')
  receive('Mensagem do grupo', 'group', { key: { remoteJid: '120363012345678901@g.us' } })
  await page.locator('.chat-conversation-item').filter({ hasText: 'Mensagem privada' }).tap()
  const options = page.getByRole('button', { name: 'Opções da conversa' })
  const menu = page.locator('#chat-conversation-menu')
  const block = menu.getByRole('button', { name: 'Bloquear contacto', exact: true })
  const unblock = menu.getByRole('button', { name: 'Desbloquear contacto', exact: true })
  const dialog = page.locator('.chat-block-dialog')
  const cancel = dialog.getByRole('button', { name: 'Cancelar' })
  const proceed = dialog.getByRole('button', { name: 'Continuar' })
  const confirm = dialog.getByRole('button', { name: 'Bloquear contacto' })
  const blockChanges = []
  page.on('request', request => {
    if (request.method() === 'PUT' && request.url().endsWith('/block')) blockChanges.push(request.postDataJSON().blocked)
  })
  await options.tap()
  await block.waitFor()
  await page.locator('[data-id="private"] .chat-message-text').tap()
  await menu.waitFor({ state: 'hidden' })
  await options.and(page.locator(':focus')).waitFor()
  await options.tap()
  await block.tap()
  await proceed.waitFor()
  await cancel.tap()
  await dialog.waitFor({ state: 'hidden' })
  assert.deepEqual(blockChanges, [])
  await block.tap()
  await proceed.tap()
  await confirm.waitFor()
  assert.deepEqual(blockChanges, [])
  const confirmBox = await confirm.boundingBox()
  const cancelBox = await cancel.boundingBox()
  assert.ok(confirmBox.x + confirmBox.width <= cancelBox.x)
  assert.equal(confirmBox.y, cancelBox.y)
  await cancel.tap()
  await dialog.waitFor({ state: 'hidden' })
  assert.deepEqual(blockChanges, [])
  await block.tap()
  await proceed.tap()
  await confirm.tap()
  await unblock.waitFor()
  assert.deepEqual(blockChanges, [true])
  await unblock.tap()
  await block.waitFor()
  assert.deepEqual(blockChanges, [true, false])
  sockets.at(-1).updateBlockStatus = async () => { throw new Error('Rede indisponível') }
  await block.tap()
  await proceed.tap()
  await confirm.tap()
  await menu.locator('[role=status].is-error').waitFor()
  await block.waitFor()
  await page.locator('.chat-back').tap()
  await page.locator('.chat-conversation-item').filter({ hasText: 'Mensagem do grupo' }).tap()
  await options.tap()
  assert.deepEqual(await menu.getByRole('button').allTextContents(), ['Arquivar conversa', 'Selecionar mensagens', 'Apagar conversa'])
  assert.deepEqual(errors, [])
})

test('Conversas • abre resultados arquivados sem limpar a pesquisa', async t => {
  const { page, openChat, receive, sockets, errors } = await setup(t, { mobile: true })
  await openChat()
  const otherJid = '120363012345678901@g.us'
  sockets.at(-1).ev.emit('chats.upsert', [{ id: phoneJid, archived: true }, { id: otherJid, archived: true }])
  receive('Assunto guardado', 'archive-match')
  receive('Outro assunto', 'archive-other', { key: { remoteJid: otherJid, participant: phoneJid } })
  await page.getByRole('button', { name: 'Arquivadas 2', exact: true }).waitFor()

  const search = page.getByRole('searchbox', { name: 'Pesquisar conversas' })
  await search.fill('guardado')
  await page.getByRole('button', { name: 'Arquivadas 1', exact: true }).tap({ timeout: 3500 })
  const items = page.locator('.chat-conversation-item')
  await items.filter({ hasText: 'Assunto guardado' }).waitFor()
  assert.equal(await items.count(), 1)
  assert.equal(await search.inputValue(), 'guardado')
  await page.locator('.chat-archive-back').tap()
  assert.equal(await search.inputValue(), 'guardado')
  assert.deepEqual(errors, [])
})

test('Conversas • abre foto, vídeo e áudio de visualização única uma vez', async t => {
  const { page, openChat, receive, errors } = await setup(t, { mobile: true })
  await page.waitForSelector('#settings:visible')
  await page.click('#settings')
  await page.check('#chat-auto-load-media')
  const downloads = []
  page.on('request', request => {
    if (new URL(request.url()).pathname === '/api/chat/media') downloads.push(new URL(request.url()).searchParams.get('id'))
  })
  await page.click('#settings-back')
  await openChat()
  receive('', 'view-once-photo', { message: { viewOnceMessageV2: { message: {
    imageMessage: { mimetype: 'image/png', caption: 'Legenda de teste' }
  } } } })
  receive('', 'view-once-video', { message: { viewOnceMessageV2Extension: { message: {
    videoMessage: { mimetype: 'video/mp4', caption: 'Vídeo de teste' }
  } } } })
  receive('', 'view-once-audio', { message: { audioMessage: { viewOnce: true, mimetype: 'audio/wav' } } })
  receive('', 'view-once-unavailable', { message: { viewOnceMessageV2: {} } })
  await page.locator('.chat-conversation-item').tap()
  const photo = page.locator('[data-id="view-once-photo"]')
  const video = page.locator('[data-id="view-once-video"]')
  const audio = page.locator('[data-id="view-once-audio"]')
  const unavailable = page.locator('[data-id="view-once-unavailable"]')
  await photo.locator('.chat-view-once-button').waitFor()
  await unavailable.getByText('Recebeu uma mensagem de visualização única. Por motivos de privacidade, só pode abrir esta mensagem no seu telemóvel.', { exact: true }).waitFor()
  assert.equal(await unavailable.locator('.chat-media-button').count(), 0)
  assert.equal(await photo.locator('.chat-message-text').count(), 0)
  assert.doesNotMatch(await page.locator('.chat-history').innerText(), /Legenda de teste|Vídeo de teste/)
  assert.deepEqual(downloads, [])
  await photo.locator('.chat-message-toggle').tap()
  const actions = page.locator('#chat-message-menu')
  assert.equal(await actions.getByRole('button', { name: /favorita|encaminhar|responder/i }).count(), 0)
  await page.keyboard.press('Escape')
  await actions.waitFor({ state: 'hidden' })

  const dialog = page.locator('.chat-view-once-dialog')
  await photo.locator('.chat-view-once-button').tap()
  await dialog.waitFor()
  const image = dialog.getByRole('img', { name: 'Ver foto uma vez' })
  await image.waitFor()
  await page.waitForFunction(() => document.querySelector('.chat-view-once-dialog img')?.src.startsWith('blob:'))
  await dialog.getByRole('button', { name: 'Fechar' }).tap()
  await dialog.waitFor({ state: 'hidden' })
  await photo.locator('.chat-media-note').filter({ hasText: 'Visualização única já aberta' }).waitFor()
  assert.equal(await photo.locator('.chat-view-once-button').count(), 0)

  await video.locator('.chat-view-once-button').tap()
  await dialog.waitFor()
  await dialog.locator('video').waitFor()
  await dialog.getByRole('button', { name: 'Fechar' }).tap()
  await dialog.waitFor({ state: 'hidden' })
  await video.locator('.chat-media-note').filter({ hasText: 'Visualização única já aberta' }).waitFor()

  await audio.locator('.chat-view-once-button').tap()
  await dialog.waitFor()
  await dialog.locator('audio').waitFor()
  await dialog.getByRole('button', { name: 'Fechar' }).tap()
  await dialog.waitFor({ state: 'hidden' })
  await audio.locator('.chat-media-note').filter({ hasText: 'Visualização única já aberta' }).waitFor()

  assert.deepEqual(downloads, ['view-once-photo', 'view-once-video', 'view-once-audio'])
  assert.deepEqual(errors, [])
})

test('Conversas • sincroniza arquivadas e permite arquivar e desarquivar pelo menu', async t => {
  const { page, receive, openChat, sockets, modified, errors } = await setup(t, { mobile: true })
  await openChat()
  const item = page.locator('.chat-conversation-item').filter({ hasText: 'Maria' })
  const archiveEntry = page.getByRole('button', { name: 'Arquivadas 1', exact: true })
  const options = page.getByRole('button', { name: 'Opções da conversa' })
  sockets.at(-1).ev.emit('chats.upsert', [{ id: phoneJid, name: 'Maria', archived: true }])
  receive('Mensagem na conversa arquivada', 'archived-message')
  await archiveEntry.tap()
  await item.tap()
  await page.locator('[data-id="archived-message"]').waitFor()
  await options.tap()
  await page.getByRole('button', { name: 'Desarquivar conversa', exact: true }).tap()
  await page.locator('#chat-conversation-menu').waitFor({ state: 'hidden' })
  await page.locator('.chat-back').tap()
  await item.waitFor({ state: 'detached' })
  await page.locator('.chat-archive-back').tap()
  await item.tap()
  await options.tap()
  await page.getByRole('button', { name: 'Arquivar conversa', exact: true }).tap()
  await page.locator('#chat-conversation-menu').waitFor({ state: 'hidden' })
  await page.locator('.chat-back').tap()
  await item.waitFor({ state: 'detached' })
  await archiveEntry.waitFor()
  assert.deepEqual(modified.map(({ modification }) => modification.archive), [false, true])
  assert.deepEqual(errors, [])
})

test('Conversas • traduz a navegação, o compositor e os erros da API', async t => {
  const { page, receive, openChat, errors, sockets } = await setup(t, { locale: 'fr-FR' })
  const navigation = page.locator('#chat-link')
  await navigation.waitFor()
  await openChat()
  assert.equal(await navigation.getAttribute('aria-label'), 'Discussions')
  assert.equal(await page.title(), 'Discussions — WhatsApp API')
  await page.getByRole('heading', { name: 'Discussions' }).waitFor()
  await page.getByRole('searchbox', { name: 'Rechercher des discussions' }).waitFor()
  receive('Olá, Maria!', 'locale-message')
  receive('', 'locale-view-once', { message: { viewOnceMessageV2: {} } })
  await page.locator('.chat-conversation-item').click()
  const message = page.locator('[data-id="locale-message"]')
  await message.getByText('Olá, Maria!', { exact: true }).waitFor()
  await page.locator('[data-id="locale-view-once"]').getByText(
    'Vous avez reçu un message à vue unique. Pour des raisons de confidentialité, vous ne pouvez ouvrir ce message que sur votre téléphone.',
    { exact: true }
  ).waitFor()
  sockets.at(-1).ev.emit('messages.update', [{
    key: { remoteJid: phoneJid, id: 'locale-message' },
    update: { message: { conversation: 'Olá, Maria Clara!' } }
  }])
  await message.getByText('Olá, Maria Clara!', { exact: true }).waitFor()
  await message.getByText('modifié', { exact: true }).waitFor()
  const composer = page.locator('.chat-composer textarea')
  assert.equal(await composer.getAttribute('aria-label'), 'Écrivez un message')

  const route = '**/api/chat/conversations/*/messages'
  await page.route(route, async request => {
    if (request.request().method() !== 'POST') return request.fallback()
    await request.fulfill({ status: 409, json: {
      error: 'Este envio já foi iniciado ou tem resultado incerto. Verifique a conversa antes de tentar novamente.',
      submission: 'unknown'
    } })
  })
  await composer.fill('Salut !')
  await composer.press('Enter')
  await page.getByText('Le résultat est incertain. Vérifiez la discussion avant de réessayer ; modifiez le texte pour lancer une autre tentative.', { exact: true }).waitFor()
  assert.equal(await composer.inputValue(), 'Salut !')
  assert.ok(await page.getByRole('button', { name: 'Envoyer', exact: true }).isDisabled())
  await composer.fill('Bonjour !')
  await page.unroute(route)
  await page.route(route, async request => {
    if (request.request().method() !== 'POST') return request.fallback()
    await request.fulfill({ status: 409, json: { error: 'A conta mudou.', errorKey: 'theAccountChanged' } })
  })
  await composer.press('Enter')
  const localized = await page.evaluate(() => tr('theAccountChanged'))
  await page.getByText(localized, { exact: true }).waitFor()
  assert.ok(await page.getByRole('button', { name: 'Envoyer', exact: true }).isEnabled())

  await page.click('#settings')
  await page.selectOption('#language', 'ar')
  await navigation.and(page.getByRole('link', { name: 'المحادثات', exact: true })).click()
  await page.getByRole('heading', { name: 'المحادثات', exact: true }).waitFor()
  assert.equal(await page.locator('html').getAttribute('dir'), 'rtl')
  assert.equal(await page.title(), 'المحادثات — WhatsApp API')
  assert.deepEqual(errors, [])
})

test('Conversas • traduz o nome provisório do grupo e preserva o nome recebido', async t => {
  const { page, receive, openChat, sockets } = await setup(t, { locale: 'fr-FR' })
  await openChat()
  const id = '120363012345678901'
  const group = id + '@g.us'
  receive('Olá, equipa!', 'group-locale', { key: { remoteJid: group, participant: phoneJid } })
  const name = page.locator('.chat-conversation-name')
  await name.and(page.getByText('Groupe ' + id, { exact: true })).waitFor()
  await page.locator('.chat-conversation-item').click()
  const heading = page.locator('#chat-contact-name')
  await heading.and(page.getByText('Groupe ' + id, { exact: true })).waitFor()
  const search = page.getByRole('searchbox', { name: 'Rechercher des discussions' })
  const searched = page.waitForResponse(response => new URL(response.url()).searchParams.get('q') === 'Groupe ' + id)
  await search.fill('Groupe ' + id)
  assert.equal((await (await searched).json())[0]?.jid, group)
  const cleared = page.waitForResponse(response => new URL(response.url()).pathname === '/api/chat/conversations' &&
    !new URL(response.url()).searchParams.has('q'))
  await search.clear()
  await cleared

  sockets.at(-1).ev.emit('groups.update', [{ id: group, subject: 'Grupo ' + id }])
  await name.and(page.getByText('Grupo ' + id, { exact: true })).waitFor()

  sockets.at(-1).ev.emit('groups.update', [{ id: group, subject: 'Projeto Lisboa' }])
  await name.and(page.getByText('Projeto Lisboa', { exact: true })).waitFor()
  await heading.and(page.getByText('Projeto Lisboa', { exact: true })).waitFor()
})

test('Conversas • mostra menções como texto na lista e abre o perfil pela mensagem', async t => {
  const { page, url, token, sockets, receive, openChat } = await setup(t)
  await openChat()
  const socket = sockets.at(-1)
  const group = '120363012345678901@g.us'
  const saved = '70000000000001@lid'
  const unsaved = '70000000000002@lid'
  const unknown = '70000000000003@lid'
  const unsavedPhone = '351922345678'
  const sender = '351933345678@s.whatsapp.net'
  socket.fetchStatus = async jid => [{ id: jid, status: { status: jid === phoneJid ? 'Recado do Zé' : '' } }]
  socket.ev.emit('contacts.upsert', [{ id: phoneJid, lid: saved, name: 'Zé Luiz' }])
  socket.groupMetadata = async jid => ({
    id: jid, subject: 'Equipa', participants: [{ id: unsaved, phoneNumber: unsavedPhone + '@s.whatsapp.net', notify: 'Nome público' }]
  })
  const body = 'Olá @70000000000001 e @70000000000002. @70000000000003 e texto literal @1234.'
  receive('', 'mentions', {
    key: { remoteJid: group, participant: sender },
    message: { extendedTextMessage: { text: body, contextInfo: { mentionedJid: [saved, unsaved, unknown] } } }
  })
  const preview = page.locator('.chat-conversation-preview')
  await preview.waitFor()
  assert.match(await preview.textContent(), /^Olá @Zé Luiz e /)
  assert.equal(await preview.getByRole('link').count(), 0)
  await page.locator('.chat-conversation-item').click()
  const text = page.locator('[data-id="mentions"] .chat-message-text')
  await text.waitFor()
  assert.equal(await text.innerText(), 'Olá @Zé Luiz e @351922345678. @… e texto literal @1234.')
  const mention = text.getByRole('link', { name: '@Zé Luiz' })
  await mention.press('Enter')
  const profile = page.getByRole('region', { name: 'Perfil' })
  await profile.getByRole('heading', { name: 'Zé Luiz' }).waitFor()
  await profile.getByText('Recado do Zé').waitFor()
  assert.equal(await mention.getAttribute('aria-expanded'), 'true')
  await profile.getByRole('button', { name: 'Fechar' }).click()
  await page.waitForFunction(() => document.activeElement.matches('[data-id="mentions"] [data-mention-start="4"]'))
  receive('Atualização do grupo', 'mentions-refresh', { key: { remoteJid: group, participant: sender } })
  await page.locator('[data-id="mentions-refresh"]').waitFor()
  await page.waitForFunction(() => document.activeElement.matches('[data-id="mentions"] [data-mention-start="4"]'))
  const unrelated = await page.request.get(url + '/api/chat/conversations/' + encodeURIComponent(sender) + '/profile?' +
    new URLSearchParams({ chat: group, message: 'mentions' }), { headers: { 'x-api-key': token } })
  assert.equal(unrelated.status(), 404)

  socket.ev.emit('contacts.update', [{ id: phoneJid, name: '' }])
  await page.waitForFunction(() => document.querySelector('[data-id="mentions"] .chat-message-text')
    ?.textContent.startsWith('Olá @351912345678 '))

  socket.ev.emit('messages.update', [{
    key: { remoteJid: group, participant: sender, id: 'mentions' },
    update: { message: { extendedTextMessage: {
      text: 'Editado: @70000000000002 e @70000000000001.',
      contextInfo: { mentionedJid: [unsaved] }
    } } }
  }])
  await page.waitForFunction(() => document.querySelector('[data-id="mentions"] .chat-message-text')
    ?.textContent === 'Editado: @351922345678 e @70000000000001.')
})

test('Conversas • agrupa mensagens consecutivas até mudar o participante ou o dia', async t => {
  const { page, openChat, sockets } = await setup(t, { locale: 'en-US' })
  await openChat()
  await page.setViewportSize({ width: 1500, height: 900 })
  const group = '120363012345678901@g.us'
  const other = '351913456789@s.whatsapp.net'
  const start = await page.evaluate(() => new Date(2025, 0, 15, 15, 13).getTime() / 1000)
  const messages = [
    ['Bom dia!', phoneJid], ['Tudo bem?', phoneJid], ['😊', phoneJid],
    ['Tudo ótimo!', other], ['Até amanhã', phoneJid], ['Olá novamente', phoneJid],
    ['Vamos combinar uma hora? '.repeat(8) + '\nÀs três?', phoneJid]
  ]
  sockets.at(-1).ev.emit('messages.upsert', { type: 'notify', messages: messages.map(([conversation, participant], i) => ({
    key: { remoteJid: group, id: 'group-' + i, participant, fromMe: false },
    message: { conversation }, messageTimestamp: start + i + (i >= 5 ? 86400 : 0), pushName: participant === other ? 'Rui' : 'Maria'
  })) })
  await page.locator('.chat-conversation-item').click()
  await page.locator('[data-id="group-6"]').waitFor()
  assert.equal(await page.locator('.chat-day').count(), 2)
  for (const selector of ['.chat-message-avatar', '.chat-message-sender']) {
    assert.deepEqual(await page.locator(selector).evaluateAll(nodes => nodes.map(n => n.closest('article').dataset.id)),
      ['group-0', 'group-3', 'group-4', 'group-5'])
  }
  const bubbles = page.locator('.chat-message-bubble')
  const [first, second, third, fourth, , , long] = await bubbles.evaluateAll(nodes => nodes.map(n => n.getBoundingClientRect().toJSON()))
  assert.equal(first.left, second.left)
  assert.equal(first.left, third.left)
  assert.ok(second.height >= 32 && second.height <= 34)
  assert.equal(second.top - first.bottom, 2)
  assert.equal(third.top - second.bottom, 2)
  assert.equal(fourth.top - third.bottom, 10)
  assert.ok(long.width > 620 && long.width <= 800)
  assert.equal(await bubbles.first().locator('time').innerText(), '15:13')
  await checkMessageLayout(bubbles)

  // Deixar espaço para o texto, mas sem largura suficiente para o horário.
  const wrapped = await bubbles.nth(1).evaluate(bubble => {
    const text = bubble.querySelector('.chat-message-text')
    const meta = bubble.querySelector('.chat-message-meta')
    bubble.style.width = Math.ceil(text.getBoundingClientRect().width) + 20 + 'px'
    const below = meta.getBoundingClientRect().top >= text.getBoundingClientRect().bottom
    bubble.style.removeProperty('width')
    return below
  })
  assert.ok(wrapped)

  const toggle = bubbles.nth(1).locator('.chat-message-toggle')
  const opacity = () => toggle.evaluate(button => getComputedStyle(button).opacity)
  assert.equal(await opacity(), '0')
  await bubbles.nth(1).hover()
  assert.equal(await opacity(), '1')
  await page.mouse.move(0, 0)
  await toggle.focus()
  assert.equal(await opacity(), '1')
  await toggle.press('Enter')
  await page.locator('#chat-message-menu').waitFor()
})

test('Conversas • mantém separados os remetentes sem identificador de participante', async t => {
  const { page, openChat, receive } = await setup(t)
  await openChat()
  const key = { remoteJid: '120363012345678901@g.us' }
  receive('Bom dia!', 'unknown-1', { key, pushName: 'Maria' })
  receive('Olá!', 'unknown-2', { key, pushName: 'Rui' })
  await page.locator('.chat-conversation-item').click()
  await page.locator('[data-id="unknown-2"]').waitFor()
  assert.equal(await page.locator('.chat-message-avatar').count(), 2)
  assert.equal(await page.locator('.chat-message-sender').count(), 2)
})

async function checkMessageLayout(bubbles) {
  const issues = await bubbles.evaluateAll(nodes => nodes.flatMap(bubble => {
    const bounds = bubble.getBoundingClientRect()
    const text = bubble.querySelector('.chat-message-text')
    const range = document.createRange()
    range.selectNodeContents(text)
    const lines = [...range.getClientRects()]
    const last = lines.at(-1)
    const meta = bubble.querySelector('.chat-message-meta').getBoundingClientRect()
    const toggle = bubble.querySelector('.chat-message-toggle').getBoundingClientRect()
    const overlaps = (a, b) => a.right > b.left && a.left < b.right && a.bottom > b.top && a.top < b.bottom
    const problems = []
    if (lines.some(line => overlaps(line, meta) || overlaps(line, toggle)) || overlaps(meta, toggle)) problems.push('sobreposição')
    if (last.bottom <= meta.top || last.top >= meta.bottom) problems.push('hora fora da última linha')
    if (Math.abs(bounds.right - meta.right - 9) > 1) problems.push('hora desalinhada')
    const history = bubble.closest('.chat-history').getBoundingClientRect()
    if (toggle.left < history.left || toggle.right > history.right || lines.some(line => line.left < bounds.left || line.right > bounds.right)) problems.push('excesso de largura')
    return problems.map(problem => bubble.closest('article').dataset.id + ' ' + problem)
  }))
  assert.deepEqual(issues, [])
}

test('Conversas • mantém horários, recibos e menu tátil nas mensagens compactas privadas', async t => {
  const { page, receive, openChat } = await setup(t, { mobile: true })
  await openChat()
  receive('Olá!', 'compact-1')
  receive('👋', 'compact-2')
  receive('Sim', 'compact-3', { key: { fromMe: true } })
  receive('Vamos ver '.repeat(10) + '\nAté já!', 'compact-4', { key: { fromMe: true } })
  await page.locator('.chat-conversation-item').click()
  await page.locator('[data-id="compact-4"]').waitFor()
  const bubbles = page.locator('.chat-message-bubble')
  const gaps = await bubbles.evaluateAll(nodes => nodes.slice(1).map((node, i) =>
    node.getBoundingClientRect().top - nodes[i].getBoundingClientRect().bottom))
  assert.deepEqual(gaps, [2, 10, 2])
  assert.equal(await bubbles.locator('.chat-status-mark.is-read').count(), 2)
  await checkMessageLayout(bubbles)
  const toggle = bubbles.last().locator('.chat-message-toggle')
  assert.equal(await toggle.evaluate(button => getComputedStyle(button).opacity), '1')
  await toggle.tap()
  await page.locator('#chat-message-menu').getByRole('button', { name: 'Responder' }).waitFor()
})

test('Conversas • expande mensagens longas com Ler mais', async t => {
  const { page, receive, openChat } = await setup(t)
  await openChat()
  const lines = Array.from({ length: 32 }, (_, index) => 'Linha ' + (index + 1)).join('\n')
  const url = 'https://example.com/'
  receive('*Lista*\n' + lines + '\n' + url, 'long-list')
  receive('A'.repeat(800), 'long-line')
  receive('Mensagem curta', 'short')
  await page.locator('.chat-conversation-item').click()

  const list = page.locator('[data-id="long-list"] .chat-message-text')
  const readMore = list.getByRole('button', { name: 'Ler mais' })
  await readMore.waitFor()
  assert.equal(await list.locator('strong').innerText(), 'Lista')
  assert.doesNotMatch(await list.innerText(), /Linha 32/)
  await page.locator('[data-id="long-line"]').getByRole('button', { name: 'Ler mais' }).waitFor()
  const short = page.locator('[data-id="short"]')
  await short.waitFor()
  assert.equal(await short.getByRole('button', { name: 'Ler mais' }).count(), 0)

  await readMore.press('Enter')
  assert.equal(await readMore.count(), 0)
  assert.match(await list.innerText(), /Linha 32/)
  assert.equal(await list.getByRole('link', { name: url }).getAttribute('href'), url)

  receive('Nova mensagem', 'new-message')
  await page.locator('[data-id="new-message"]').waitFor()
  assert.match(await list.innerText(), /Linha 32/)
})

test('Conversas • recebe em tempo real, responde, cita e volta ao Envio sem perder sessão', async t => {
  const { page, token, sent, receive, openChat, errors } = await setup(t)
  await openChat()
  receive('Olá <img src=x onerror=alert(1)>', 'm1')
  await page.waitForSelector('.chat-conversation-item')
  await page.click('.chat-conversation-item')
  await page.waitForSelector('.chat-message')
  assert.match(await page.locator('.chat-message').innerText(), /Olá <img src=x onerror=alert\(1\)>/)
  assert.equal(await page.locator('.chat-message img').count(), 0)

  // Chegada em tempo real na conversa aberta.
  receive('Segunda mensagem', 'm2')
  await page.waitForFunction(() => document.querySelectorAll('.chat-message').length === 2)

  // Responder com citação.
  await page.locator('[data-id="m1"] .chat-message-toggle').click()
  await page.locator('#chat-message-menu').getByRole('button', { name: 'Responder' }).click()
  const preview = page.locator('.chat-quote-preview')
  const cancelReply = preview.getByRole('button', { name: 'Cancelar resposta' })
  await cancelReply.locator('svg').waitFor()
  assert.equal(await cancelReply.locator('use').getAttribute('href'), '#x')
  const composer = page.locator('.chat-composer textarea')
  await composer.fill('Resposta de teste')
  await cancelReply.click()
  await preview.waitFor({ state: 'hidden' })
  assert.equal(await composer.inputValue(), 'Resposta de teste')
  assert.equal(await composer.evaluate(node => node === document.activeElement), true)
  await page.locator('[data-id="m1"] .chat-message-toggle').click()
  await page.locator('#chat-message-menu').getByRole('button', { name: 'Responder' }).click()
  await preview.waitFor()
  await page.press('.chat-composer textarea', 'Enter')
  await page.waitForSelector('.chat-message.is-me')
  assert.equal(sent.length, 1)
  assert.equal(sent[0].content.text, 'Resposta de teste')
  assert.equal(sent[0].opts.quoted.key.id, 'm1')
  assert.equal(await page.locator('[data-id="out-1"] .chat-quote').innerText(), 'Olá <img src=x onerror=alert(1)>')

  receive('', 'photo-without-caption', { message: { imageMessage: { mimetype: 'image/png' } } })
  receive('', 'existing-reply', { key: { fromMe: true }, message: { extendedTextMessage: {
    text: 'Resposta anterior', contextInfo: { stanzaId: 'photo-without-caption', quotedMessage: { conversation: '' } }
  } } })
  const photoQuote = page.locator('[data-id="existing-reply"] .chat-quote')
  await photoQuote.waitFor()
  assert.equal(await photoQuote.innerText(), 'Imagem')
  const thumbnail = photoQuote.locator('img')
  await thumbnail.waitFor()
  await page.waitForFunction(() => document.querySelector('[data-id="existing-reply"] .chat-quote img')?.naturalWidth === 144)
  assert.equal((await thumbnail.boundingBox()).width, 48)
  assert.equal(await page.locator('[data-id="photo-without-caption"] .chat-media-image').count(), 0)
  assert.equal(await page.locator('[data-id="photo-without-caption"] .chat-message-bubble')
    .evaluate(bubble => getComputedStyle(bubble).backgroundColor), 'rgba(0, 0, 0, 0)')
  await page.locator('[data-id="photo-without-caption"] .chat-message-toggle').click()
  await page.locator('#chat-message-menu').getByRole('button', { name: 'Responder' }).click()
  assert.match(await page.locator('.chat-quote-preview').innerText(), /Imagem/)
  await page.fill('.chat-composer textarea', 'Resposta à imagem')
  await page.press('.chat-composer textarea', 'Enter')
  const confirmedQuote = page.locator('[data-id="out-2"] .chat-quote')
  await confirmedQuote.waitFor()
  assert.equal(await confirmedQuote.innerText(), 'Imagem')
  await confirmedQuote.locator('img').waitFor()

  receive('', 'unsupported1', { message: { pollCreationMessage: { name: 'Votação' } } })

  // Multimédia é descarregada apenas quando pedida.
  receive('', 'img1', { message: { imageMessage: { mimetype: 'image/png', caption: 'Foto' } } })
  const media = page.locator('[data-id="img1"] .chat-media-button')
  await media.waitFor()
  assert.equal(await page.locator('[data-id="img1"] .chat-message-bubble').evaluate(bubble => getComputedStyle(bubble).backgroundColor),
    await page.locator('[data-id="m1"] .chat-message-bubble').evaluate(bubble => getComputedStyle(bubble).backgroundColor))
  assert.equal(await page.locator('[data-id="unsupported1"]').count(), 0)
  assert.equal(await page.locator('.chat-media-image').count(), 0)
  await media.click()
  await page.waitForSelector('.chat-media-image')

  // A modalidade Envio continua intacta e o token não foi persistido.
  assert.equal(await page.locator('#send-link').isVisible(), true)
  await page.click('#send-link')
  await page.waitForSelector('#panel:not([hidden])')
  assert.ok(await page.locator('#new-message').isEnabled())
  assert.equal(await page.evaluate(() => (JSON.stringify(sessionStorage) + JSON.stringify(localStorage)).includes(document.querySelector('#token')?.value || '\u0000')), false)
  assert.equal(await page.evaluate(() => localStorage.length + sessionStorage.length), 0)
  assert.ok(!(await page.content()).includes(token))
  assert.deepEqual(errors, [])
})

test('Conversas • volta a carregar a miniatura de uma citação após falha transitória', async t => {
  const { page, openChat, receive, errors } = await setup(t)
  await openChat()
  let attempts = 0
  await page.route(url => url.pathname === '/api/chat/media' && url.searchParams.get('thumbnail') === '1', route => {
    if (++attempts === 1) return route.fulfill({ status: 503 })
    return route.continue()
  })
  const failed = page.waitForResponse(response => response.status() === 503 &&
    new URL(response.url()).searchParams.get('thumbnail') === '1')
  receive('', 'quote-retry-photo', { message: { imageMessage: { mimetype: 'image/png' } } })
  await page.locator('.chat-conversation-item').click()
  receive('', 'quote-retry-reply', { message: { extendedTextMessage: {
    text: 'Resposta de teste', contextInfo: { stanzaId: 'quote-retry-photo', quotedMessage: { conversation: '' } }
  } } })
  await failed
  await page.locator('[data-id="quote-retry-reply"] .chat-quote-thumbnail').waitFor({ state: 'detached' })
  await page.locator('[data-id="quote-retry-photo"] .chat-message-toggle').click()
  await page.locator('#chat-message-menu').getByRole('button', { name: 'Responder' }).click()
  await page.locator('.chat-quote-preview img').waitFor()
  assert.equal(attempts, 2)
  assert.deepEqual(errors, [])
})

test('Conversas • menu da mensagem permite consultar, copiar, reagir, favoritar, encaminhar e apagar', async t => {
  const { page, url, sent, modified, receive, openChat, errors } = await setup(t)
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin: url })
  await openChat()
  const groupJid = '120363012345678901@g.us'
  receive('*Olá*, mensagem para copiar.', 'actions')
  receive('Destino do encaminhamento', 'destination', { key: { remoteJid: groupJid, participant: phoneJid } })
  await page.locator('.chat-conversation-item').filter({ hasText: 'mensagem para copiar' }).click()
  const message = page.locator('[data-id="actions"]')
  const trigger = message.getByRole('button', { name: 'Opções da mensagem' })
  const menu = page.locator('#chat-message-menu')
  const choose = async name => {
    await trigger.click()
    await menu.getByRole('button', { name, exact: true }).click()
  }
  const bounds = await message.boundingBox()
  const chevron = await trigger.boundingBox()
  assert.ok(chevron.x + chevron.width >= bounds.x + bounds.width - 4)
  assert.ok(chevron.y - bounds.y <= 4)
  await trigger.press('Enter')
  await menu.waitFor()
  assert.deepEqual(await menu.getByRole('button').allTextContents(),
    ['Dados da mensagem', 'Responder', 'Copiar', 'Reagir', 'Encaminhar', 'Favoritar', 'Apagar', 'Selecionar mensagens'])
  await page.keyboard.press('Escape')
  await menu.waitFor({ state: 'hidden' })
  assert.equal(await trigger.evaluate(button => button === document.activeElement), true)

  await choose('Dados da mensagem')
  const info = page.getByRole('dialog', { name: 'Dados da mensagem' })
  assert.deepEqual(await info.locator('dt').allTextContents(), ['Remetente', 'Data e hora', 'Estado'])
  assert.equal(await info.locator('dd').first().innerText(), 'Maria')
  assert.equal(await info.locator('dd').last().innerText(), 'Recebida')
  await info.getByRole('button', { name: 'Fechar' }).click()
  const hint = page.locator('.chat-composer-hint')
  assert.equal(await hint.evaluate(node => node.offsetHeight + parseFloat(getComputedStyle(node).marginTop)), 0)
  await choose('Copiar')
  await page.waitForFunction(() => document.querySelector('.chat-composer-hint')?.textContent === 'Mensagem copiada.')
  await hint.waitFor({ state: 'visible' })
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), '*Olá*, mensagem para copiar.')

  const bubble = message.locator('.chat-message-bubble')
  const beforeReaction = await bubble.evaluate(node => node.getBoundingClientRect().height)
  await choose('Reagir')
  const reactions = page.getByRole('dialog', { name: 'Reagir' })
  await reactions.getByRole('searchbox', { name: 'Pesquisar emojis' }).fill('astronauta')
  await reactions.getByRole('option', { name: '👩‍🚀', exact: true }).click()
  const ownReaction = message.locator('.chat-reaction.is-mine')
  await ownReaction.waitFor()
  assert.equal(sent.at(-1).content.react.key.id, 'actions')
  assert.equal(sent.at(-1).content.react.text, '👩‍🚀')
  assert.equal(await ownReaction.innerText(), '👩‍🚀')
  await reactions.waitFor({ state: 'hidden' })
  const afterReaction = await ownReaction.evaluate(node => {
    const bubble = node.closest('article').querySelector('.chat-message-bubble').getBoundingClientRect()
    const pill = node.getBoundingClientRect()
    return { height: bubble.height, overlaps: pill.top < bubble.bottom && pill.bottom > bubble.bottom }
  })
  assert.equal(afterReaction.height, beforeReaction)
  assert.ok(afterReaction.overlaps)
  await choose('Reagir')
  await reactions.getByRole('button', { name: 'Remover reação' }).click()
  await message.locator('.chat-reaction').waitFor({ state: 'hidden' })
  await reactions.waitFor({ state: 'hidden' })
  assert.equal(sent.at(-1).content.react.text, '')

  await choose('Favoritar')
  const star = message.getByRole('img', { name: 'Mensagem favorita' })
  await star.waitFor()
  await choose('Remover dos favoritos')
  await star.waitFor({ state: 'hidden' })
  assert.deepEqual(modified.slice(0, 2).map(item => item.modification.star.star), [true, false])

  await choose('Encaminhar')
  const forward = page.getByRole('dialog', { name: 'Encaminhar' })
  const target = forward.getByLabel('Conversa de destino')
  await target.selectOption(groupJid)
  await forward.getByRole('button', { name: 'Encaminhar', exact: true }).click()
  await forward.waitFor({ state: 'hidden' })
  assert.equal(sent.at(-1).jid, groupJid)
  assert.equal(sent.at(-1).content.forward.message.conversation, '*Olá*, mensagem para copiar.')

  await choose('Apagar')
  const deletion = page.getByRole('dialog', { name: 'Apagar' })
  assert.equal(await deletion.getByRole('button', { name: 'Apagar para todos' }).count(), 0)
  await deletion.getByRole('button', { name: 'Fechar' }).click()
  assert.ok(await message.isVisible())
  assert.equal(modified.length, 2)
  await choose('Apagar')
  await deletion.getByRole('button', { name: 'Apagar para mim' }).click()
  await message.waitFor({ state: 'detached' })
  await deletion.waitFor({ state: 'hidden' })
  assert.equal(modified.at(-1).modification.deleteForMe.key.id, 'actions')

  receive('Mensagem enviada por mim', 'revoke', { key: { fromMe: true } })
  const outgoing = page.locator('[data-id="revoke"]')
  await outgoing.getByRole('button', { name: 'Opções da mensagem' }).click()
  await menu.getByRole('button', { name: 'Apagar', exact: true }).click()
  await deletion.getByRole('button', { name: 'Apagar para todos' }).click()
  await deletion.waitFor({ state: 'hidden' })
  assert.equal(await outgoing.locator('.chat-message-text').innerText(), 'Mensagem apagada')
  assert.equal(sent.at(-1).content.delete.id, 'revoke')
  assert.deepEqual(errors, [])
})

test('Conversas • encaminha e apaga várias mensagens, preservando as pendentes após uma falha', async t => {
  const { page, receive, sent, modified, openChat, errors } = await setup(t, { mobile: true })
  await openChat()
  const groupJid = '120363012345678901@g.us'
  receive('Primeira mensagem', 'bulk-a')
  receive('Segunda mensagem', 'bulk-b', { key: { fromMe: true } })
  receive('Terceira mensagem', 'bulk-c', { key: { fromMe: true } })
  receive('Conversa de destino', 'bulk-destination', { key: { remoteJid: groupJid, participant: phoneJid } })
  await page.locator('.chat-conversation-item').filter({ hasText: 'Maria' }).click()
  const menu = page.locator('#chat-message-menu')
  const bar = page.locator('.chat-selection-bar')
  const count = bar.getByRole('status')
  const check = id => page.locator('.chat-message-checkbox[data-message-id="' + id + '"]')
  const selectFrom = async id => {
    await page.locator('.chat-message[data-id="' + id + '"]').getByRole('button', { name: 'Opções da mensagem' }).click()
    await menu.getByRole('button', { name: 'Selecionar mensagens' }).click()
  }
  await page.locator('.chat-composer textarea').fill('Rascunho')
  await page.getByRole('button', { name: 'Opções da conversa' }).click()
  await page.locator('#chat-conversation-menu').getByRole('button', { name: 'Selecionar mensagens' }).click()
  assert.equal(await count.textContent(), 'Selecionadas: 0')
  assert.equal(await check('bulk-b').isChecked(), false)
  assert.equal(await bar.getByRole('button', { name: 'Encaminhar' }).isDisabled(), true)
  await check('bulk-b').check()
  await check('bulk-a').check()
  assert.equal(await count.textContent(), 'Selecionadas: 2')
  await bar.getByRole('button', { name: 'Apagar' }).click()
  const deletion = page.getByRole('dialog', { name: 'Apagar' })
  assert.equal(await deletion.getByRole('button', { name: 'Apagar para todos' }).count(), 0)
  await deletion.getByRole('button', { name: 'Fechar' }).click()

  await page.route('**/messages/bulk-b/actions', route => route.fulfill({ status: 503 }), { times: 1 })
  await bar.getByRole('button', { name: 'Encaminhar' }).click()
  const forward = page.getByRole('dialog', { name: 'Encaminhar' })
  await forward.getByLabel('Conversa de destino').selectOption(groupJid)
  const confirmForward = forward.getByRole('button', { name: 'Encaminhar', exact: true })
  await confirmForward.click()
  await forward.getByText('A ação foi concluída em parte.', { exact: false }).waitFor()
  assert.equal(await count.textContent(), 'Selecionadas: 1')
  assert.equal(await check('bulk-a').isChecked(), false)
  assert.equal(await check('bulk-b').isChecked(), true)
  await confirmForward.click()
  await forward.waitFor({ state: 'hidden' })
  assert.deepEqual(sent.filter(item => item.content.forward).map(item => [item.jid, item.content.forward.message.conversation]), [
    [groupJid, 'Primeira mensagem'], [groupJid, 'Segunda mensagem']
  ])
  assert.equal(await page.locator('.chat-composer textarea').inputValue(), 'Rascunho')

  await selectFrom('bulk-b')
  await check('bulk-c').check()
  await bar.getByRole('button', { name: 'Apagar' }).click()
  await deletion.getByRole('button', { name: 'Apagar para todos' }).click()
  await deletion.waitFor({ state: 'hidden' })
  assert.deepEqual(sent.flatMap(item => item.content.delete?.id ?? []), ['bulk-b', 'bulk-c'])
  assert.equal(await page.locator('.chat-message.is-deleted').count(), 2)

  receive('Quarta mensagem', 'bulk-e')
  await selectFrom('bulk-e')
  await check('bulk-a').check()
  await bar.getByRole('button', { name: 'Apagar' }).click()
  await deletion.getByRole('button', { name: 'Apagar para mim' }).click()
  await deletion.waitFor({ state: 'hidden' })
  assert.deepEqual(modified.flatMap(item => item.modification.deleteForMe?.key.id ?? []), ['bulk-a', 'bulk-e'])
  assert.equal(await page.locator('.chat-message[data-id="bulk-a"], .chat-message[data-id="bulk-e"]').count(), 0)
  assert.deepEqual(errors, [])
})

test('Conversas • opção persistente carrega figurinhas, imagens, vídeos, áudios e documentos automaticamente', async t => {
  const { page, token, receive, openChat, errors } = await setup(t)
  await page.waitForSelector('#new-message:enabled')
  await page.click('#settings')
  const preference = page.locator('#chat-auto-load-media')
  await preference.waitFor()
  assert.equal(await preference.isChecked(), false)
  await preference.check()
  await page.reload()
  await page.fill('#token', token)
  await page.click('#access button[type=submit]')
  await preference.waitFor()
  assert.equal(await preference.isChecked(), true)
  await page.click('#settings-back')
  await openChat()

  const requests = []
  page.on('request', request => {
    const url = new URL(request.url())
    if (url.pathname === '/api/chat/media') requests.push(url.searchParams.get('id'))
  })
  receive('', 'image', { message: { imageMessage: { mimetype: 'image/png', contextInfo: { forwardingScore: 1 } } } })
  receive('', 'sticker', { message: { stickerMessage: { mimetype: 'image/webp' } } })
  receive('', 'video', { message: { videoMessage: { mimetype: 'video/mp4' } } })
  receive('', 'audio', { message: { audioMessage: { mimetype: 'audio/wav' } } })
  receive('', 'document', { message: { documentMessage: { mimetype: 'application/pdf', fileName: 'teste.pdf' } } })
  await page.waitForSelector('.chat-conversation-item')
  assert.deepEqual(requests, [])
  await page.click('.chat-conversation-item')
  await page.waitForSelector('[data-id="image"] .chat-media-image')
  await page.waitForSelector('[data-id="sticker"] .chat-media-sticker')
  await page.waitForSelector('[data-id="video"] .chat-media-video')
  const audio = page.locator('[data-id="audio"] .chat-audio')
  await audio.waitFor()
  assert.ok(await audio.evaluate(player => player.paused && !player.autoplay))
  const documentLink = page.locator('[data-id="document"] .chat-media-link')
  await documentLink.waitFor()
  const imageLabel = page.locator('[data-id="image"] .chat-message-forwarded')
  assert.equal(await imageLabel.innerText(), 'Encaminhada')
  assert.equal(await imageLabel.evaluate(label => label.nextElementSibling.className), 'chat-media')
  assert.equal(await page.locator('.chat-message-forwarded').count(), 1)
  const imageTrigger = page.locator('[data-id="image"]').getByRole('button', { name: 'Ampliar imagem' })
  const thumbnail = imageTrigger.locator('img')
  const imageDialog = page.getByRole('dialog', { name: 'Imagem' })
  // Os recibos podem redesenhar a conversa. Ler a miniatura visível
  // numa só passagem, antes de abrir o diálogo.
  const before = await page.waitForFunction(() => {
    const image = document.querySelector('[data-id="image"] .chat-media-image')
    const width = image?.getBoundingClientRect().width
    return image?.naturalWidth && width ? { src: image.src, width } : null
  }).then(handle => handle.jsonValue())
  await thumbnail.click()
  const expanded = imageDialog.getByRole('img', { name: 'Imagem' })
  await expanded.waitFor()
  assert.equal(await expanded.getAttribute('src'), before.src)
  assert.ok((await expanded.boundingBox()).width > before.width)
  await imageDialog.getByRole('button', { name: 'Fechar' }).click()
  await imageDialog.waitFor({ state: 'hidden' })
  await imageTrigger.and(page.locator(':focus')).waitFor()
  await imageTrigger.press('Enter')
  await imageDialog.waitFor()
  await page.keyboard.press('Escape')
  await imageDialog.waitFor({ state: 'hidden' })
  await imageTrigger.and(page.locator(':focus')).waitFor()
  assert.deepEqual(requests.sort(), ['audio', 'document', 'image', 'sticker', 'video'])
  const download = page.waitForEvent('download')
  await documentLink.click()
  assert.equal((await download).suggestedFilename(), 'teste.pdf')
  const player = await audio.elementHandle()
  await player.evaluate(element => element.play())
  receive('Nova mensagem enquanto o áudio está em reprodução', 'during-audio')
  await page.locator('[data-id="during-audio"]').waitFor()
  assert.ok(await player.evaluate(element => element.isConnected && !element.paused))
  await player.evaluate(element => element.pause())

  await page.click('#send-link')
  await page.click('#settings')
  await preference.uncheck()
  await page.click('#settings-back')
  await page.click('#chat-link')
  await page.click('.chat-conversation-item')
  const openAudio = page.locator('[data-id="audio"]').getByRole('button', { name: 'Abrir áudio' })
  await openAudio.waitFor()
  assert.equal(await audio.count(), 0)
  await page.route(/\/api\/chat\/media\?.*\bid=audio\b/, route => route.fulfill({ status: 503 }), { times: 1 })
  await openAudio.click()
  await page.locator('[data-id="audio"] .chat-media-button').filter({ hasText: /Tentar novamente/i }).click()
  await audio.waitFor()
  assert.ok(await audio.evaluate(player => player.paused && !player.autoplay))
  await audio.evaluate(player => player.play())
  assert.equal(await audio.evaluate(player => player.paused), false)
  await page.waitForSelector('[data-id="document"] .chat-media-button:enabled')
  const request = page.waitForRequest(request => new URL(request.url()).searchParams.get('id') === 'document')
  await page.click('[data-id="document"] .chat-media-button')
  await request
  await documentLink.waitFor()
  assert.deepEqual(requests, ['audio', 'document', 'image', 'sticker', 'video', 'audio', 'audio', 'document'])
  assert.deepEqual(errors, [])
})

test('Conversas • lista os membros atuais no perfil do grupo', async t => {
  const { page, sockets, receive, openChat, errors } = await setup(t, { mobile: true })
  await openChat()
  const groupJid = '12345@g.us'
  const participantJid = '351913456789@s.whatsapp.net'
  const savedJid = '351915678901@s.whatsapp.net'
  const savedLid = '981234567@lid'
  const memberLid = '971234567@lid'
  const socket = sockets.at(-1)
  socket.ev.emit('contacts.upsert', [{ id: savedJid, lid: savedLid, name: 'Rita' }])
  socket.groupMetadata = async jid => ({
    id: jid, subject: 'Equipa de Teste', participants: [
      { id: me.id, admin: 'superadmin' },
      { id: '961234567@lid', phoneNumber: participantJid },
      { id: '351914567890@s.whatsapp.net' },
      { id: savedLid },
      { id: memberLid }
    ]
  })
  const avatarUrl = 'https://pps.whatsapp.net/member-avatar.png'
  let memberPhotoLookups = 0
  socket.profilePictureUrl = async jid => {
    if (jid !== memberLid) return undefined
    memberPhotoLookups++
    return avatarUrl
  }
  const realFetch = globalThis.fetch
  t.mock.method(globalThis, 'fetch', (input, options) => String(input) === avatarUrl
    ? Promise.resolve(new Response(png, { headers: { 'Content-Type': 'image/png' } }))
    : realFetch(input, options))
  receive('Olá', 'member-message', {
    key: { remoteJid: groupJid, participant: participantJid }, pushName: 'Joana'
  })
  receive('Até logo', 'former-member-message', {
    key: { remoteJid: groupJid, participant: phoneJid }, pushName: 'Maria'
  })
  socket.ev.emit('groups.update', [{ id: groupJid, subject: 'Equipa de Teste' }])
  await page.locator('.chat-conversation-item').filter({ hasText: 'Equipa de Teste' }).click()
  const photoResponse = page.waitForResponse(response => {
    const url = new URL(response.url())
    return decodeURIComponent(url.pathname).endsWith('/' + memberLid + '/avatar') && url.searchParams.get('group') === groupJid
  })
  await page.locator('.chat-profile-toggle').click()
  const profile = page.getByRole('region', { name: 'Perfil' })
  await profile.getByRole('heading', { name: 'Membros (5)', exact: true }).waitFor()
  assert.equal(await profile.locator('.chat-profile-presence').getAttribute('hidden'), '')
  const rows = profile.locator('.chat-group-members li')
  const shortcuts = profile.locator('.chat-profile-shortcuts')
  assert.ok((await shortcuts.boundingBox()).y < (await rows.first().boundingBox()).y)
  assert.ok(await shortcuts.getByRole('button').evaluateAll(buttons =>
    buttons.length === 3 && buttons.every(button => button.clientHeight >= 44 && button.scrollWidth <= button.clientWidth)))
  assert.deepEqual(await rows.locator('.chat-group-member-identity').allTextContents(), [
    'Rita+351 915 678 901', 'Eu+123456789', 'Joana+351 913 456 789', '+351 914 567 890', 'Número indisponível'
  ])
  await rows.filter({ hasText: 'Eu' }).getByText('Administrador', { exact: true }).waitFor()
  const joana = rows.filter({ hasText: 'Joana' })
  assert.equal(await joana.locator('.chat-avatar').textContent(), 'JO')
  const nameBox = await joana.getByText('Joana').boundingBox()
  const phoneBox = await joana.getByText('+351 913 456 789').boundingBox()
  assert.ok(phoneBox.y >= nameBox.y + nameBox.height)
  await rows.last().scrollIntoViewIfNeeded()
  await rows.last().locator('.chat-avatar-image').waitFor()
  const response = await photoResponse
  assert.equal(response.status(), 200)
  assert.equal(response.headers()['cache-control'], 'no-store')
  const headers = await response.request().allHeaders()
  const photoStatuses = await page.evaluate(async ({ url, authorization, session }) => {
    const fetchPhoto = async (value, credential = authorization) => {
      const photo = await fetch(url, { headers: { authorization: credential, 'X-WhatsApp-Session': value } })
      await photo.arrayBuffer()
      return photo.status
    }
    return [await fetchPhoto(session), await fetchPhoto('other-session'), await fetchPhoto(session, '')]
  }, { url: response.url(), authorization: headers.authorization, session: headers['x-whatsapp-session'] })
  assert.deepEqual(photoStatuses, [200, 409, 401])
  assert.equal(memberPhotoLookups, 2)
  const formerMemberUrl = response.url().replace(encodeURIComponent(memberLid), encodeURIComponent(phoneJid))
  assert.equal((await page.request.get(formerMemberUrl, { headers })).status(), 404)
  await profile.getByRole('button', { name: 'Fechar' }).click()
  socket.groupMetadata = async () => { throw new Error('Grupo indisponível') }
  await page.locator('.chat-profile-toggle').click()
  await profile.getByText('Não foi possível carregar os membros.').waitFor()
  assert.equal(await profile.locator('.chat-profile-content').evaluate(node => node.scrollTop), 0)
  await profile.getByRole('heading', { name: 'Última mensagem' }).waitFor()
  assert.deepEqual(errors, [])
})

test('Conversas • preserva as fotos e evita o aviso de histórico vazio ao mudar de conversa', async t => {
  const { page, receive, openChat, errors } = await setup(t)
  await page.route('**/api/chat/conversations/*/avatar', route => route.fulfill({ contentType: 'image/png', body: png }))
  await openChat()
  receive('Primeira conversa', 'first-chat')
  receive('Segunda conversa', 'second-chat', { key: { remoteJid: '351922345678@s.whatsapp.net' }, pushName: 'Ana' })
  const rows = page.locator('.chat-conversation-item')
  const first = rows.filter({ hasText: 'Maria' })
  const second = rows.filter({ hasText: 'Ana' })
  await rows.locator('.chat-avatar-image').nth(1).waitFor()
  await first.click()
  await page.locator('[data-id="first-chat"]').waitFor()
  await page.locator('.chat-conversation-head .chat-avatar-image').waitFor()
  const photos = await rows.locator('.chat-avatar-image').elementHandles()
  await page.evaluate(() => {
    window.emptyHistoryShown = false
    new MutationObserver(records => {
      for (const record of records) {
        if ([...record.addedNodes].some(node => node.matches?.('.chat-history-empty'))) window.emptyHistoryShown = true
      }
    }).observe(document.querySelector('.chat-history'), { childList: true })
  })
  await second.click()
  await page.locator('[data-id="second-chat"]').waitFor()
  await second.locator('.chat-unread').waitFor({ state: 'hidden' })
  for (const photo of photos) assert.ok(await photo.evaluate(node => node.isConnected))
  assert.equal(await page.evaluate(() => window.emptyHistoryShown), false)
  const header = page.locator('.chat-conversation-head .chat-avatar-image')
  assert.equal(await header.getAttribute('src'), await second.locator('.chat-avatar-image').getAttribute('src'))
  await first.click()
  await page.locator('[data-id="first-chat"]').waitFor()
  assert.equal(await header.getAttribute('src'), await first.locator('.chat-avatar-image').getAttribute('src'))
  assert.deepEqual(errors, [])
})

test('Conversas • mostra o perfil do contacto, do grupo e do remetente de uma mensagem', async t => {
  const { page, url, token, sockets, receive, openChat, errors } = await setup(t)
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin: url })
  await openChat()
  const avatarUrl = 'https://pps.whatsapp.net/test-avatar.png'
  const fullAvatarUrl = 'https://pps.whatsapp.net/test-avatar-full.png'
  const fullPng = await sharp({ create: { width: 320, height: 320, channels: 3, background: '#00aa55' } }).png().toBuffer()
  const groupJid = '12345@g.us'
  const participantJid = '351913456789@s.whatsapp.net'
  const lookups = []
  sockets.at(-1).profilePictureUrl = async (jid, type) => {
    lookups.push({ jid, type })
    if (type === 'image') return jid === phoneJid ? fullAvatarUrl : undefined
    return [phoneJid, participantJid].includes(jid) ? avatarUrl : undefined
  }
  const realFetch = globalThis.fetch
  t.mock.method(globalThis, 'fetch', (input, options) => {
    const body = String(input) === fullAvatarUrl ? fullPng : String(input) === avatarUrl ? png : null
    if (!body) return realFetch(input, options)
    return Promise.resolve(new Response(body, { headers: { 'Content-Type': 'image/png' } }))
  })

  const endpoint = jid => url + '/api/chat/conversations/' + encodeURIComponent(jid) + '/avatar'
  assert.equal((await fetch(endpoint(phoneJid))).status, 401)
  assert.equal((await fetch(endpoint(phoneJid), { headers: { 'x-api-key': token } })).status, 404)
  const unavailable = page.waitForResponse(response => response.url() === endpoint(groupJid) && response.status() === 404)
  receive('Olá', 'avatar-person')
  receive('Outra mensagem', 'avatar-group-maria', { key: { remoteJid: groupJid, participant: phoneJid } })
  receive('Mensagem de grupo', 'avatar-group', {
    key: { remoteJid: groupJid, participant: participantJid }, pushName: 'Joana'
  })
  receive('Sem foto de perfil', 'avatar-group-missing', {
    key: { remoteJid: groupJid, participant: '351914567890@s.whatsapp.net' }, pushName: 'Rui'
  })
  receive('Mensagem enviada', 'avatar-group-self', { key: { remoteJid: groupJid, fromMe: true } })
  sockets.at(-1).ev.emit('groups.update', [{ id: groupJid, subject: 'Equipa de Teste' }])

  const person = page.locator('.chat-conversation-item').filter({ hasText: 'Olá' })
  await person.locator('.chat-avatar-image').waitFor()
  await person.click()
  const headerPhoto = page.locator('.chat-conversation-head .chat-avatar-image')
  await headerPhoto.waitFor()
  assert.equal(await page.locator('[data-id="avatar-person"] .chat-message-avatar').count(), 0)
  assert.deepEqual(lookups.filter(({ jid }) => jid === phoneJid), [{ jid: phoneJid, type: 'preview' }])
  await page.locator('#chat-contact-name').click()
  const profile = page.getByRole('region', { name: 'Perfil' })
  const enlargedPhoto = profile.locator('.chat-avatar-image')
  await enlargedPhoto.waitFor()
  assert.equal(await enlargedPhoto.evaluate(image => image.naturalWidth), 320)
  assert.equal(await headerPhoto.evaluate(image => image.naturalWidth), 2)
  await page.waitForFunction(() => {
    const enlarged = document.querySelector('.chat-profile .chat-avatar-image')
    const header = document.querySelector('.chat-conversation-head .chat-avatar-image')
    return enlarged && header && enlarged.getBoundingClientRect().width > header.getBoundingClientRect().width
  })
  assert.equal(await profile.getByRole('heading', { name: 'Maria' }).count(), 1)
  assert.equal(await profile.locator('bdi').innerText(), '+351 912 345 678')
  const copyPhone = profile.getByRole('button', { name: 'Copiar número de telefone' })
  await copyPhone.click()
  await profile.getByRole('status').filter({ hasText: 'Copiado!' }).waitFor()
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), '+' + phone)
  await page.evaluate(() => navigator.clipboard.writeText(''))
  await copyPhone.press('Enter')
  await profile.getByRole('status').filter({ hasText: 'Copiado!' }).waitFor()
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), '+' + phone)

  const photoTrigger = profile.getByRole('button', { name: 'Ampliar foto de perfil' })
  const photoDialog = page.getByRole('dialog', { name: 'Foto de perfil' })
  await enlargedPhoto.click()
  const modalPhoto = photoDialog.getByRole('img', { name: 'Maria' })
  await modalPhoto.waitFor()
  assert.equal(await modalPhoto.getAttribute('src'), await enlargedPhoto.getAttribute('src'))
  const expandedBox = await modalPhoto.boundingBox()
  assert.ok(expandedBox.width > 160 && expandedBox.height > 160)
  const dialogBox = await photoDialog.boundingBox()
  assert.ok(dialogBox.width - expandedBox.width <= 12)
  const closePhoto = photoDialog.getByRole('button', { name: 'Fechar' })
  const closeBox = await closePhoto.boundingBox()
  assert.ok(closeBox.y + closeBox.height <= expandedBox.y)
  await page.setViewportSize({ width: 360, height: 720 })
  const mobileDialog = await photoDialog.boundingBox()
  assert.ok(mobileDialog.x >= 0 && mobileDialog.x + mobileDialog.width <= 360)
  const mobileCloseBox = await closePhoto.boundingBox()
  assert.ok(mobileCloseBox.y + mobileCloseBox.height <= (await modalPhoto.boundingBox()).y)
  await modalPhoto.click()
  assert.equal(await photoDialog.isVisible(), true)
  await page.mouse.click(2, 2)
  await photoDialog.waitFor({ state: 'hidden' })
  assert.equal(await profile.isVisible(), true)
  await page.setViewportSize({ width: 1280, height: 800 })
  await photoTrigger.press('Enter')
  await photoDialog.waitFor()
  await page.keyboard.press('Escape')
  await photoDialog.waitFor({ state: 'hidden' })
  assert.equal(await profile.isVisible(), true)
  assert.equal(await photoTrigger.evaluate(button => button === document.activeElement), true)
  await photoTrigger.press('Enter')
  assert.equal(await closePhoto.locator('use').getAttribute('href'), '#x')
  await closePhoto.click()
  await photoDialog.waitFor({ state: 'hidden' })

  await profile.getByRole('button', { name: 'Fechar' }).click()
  await profile.waitFor({ state: 'hidden' })
  await headerPhoto.click()
  await enlargedPhoto.waitFor()
  assert.equal(lookups.filter(({ jid, type }) => jid === phoneJid && type === 'image').length, 1)

  const group = page.locator('.chat-conversation-item').filter({ hasText: 'Equipa de Teste' })
  await group.locator('.chat-avatar.is-group').waitFor()
  await unavailable
  await group.click()
  await profile.waitFor({ state: 'hidden' })
  const groupMessage = page.locator('[data-id="avatar-group"]')
  const messageAvatar = groupMessage.locator('.chat-message-avatar')
  const messagePhoto = messageAvatar.locator('.chat-avatar-image')
  await messagePhoto.waitFor()
  const alignedAvatar = () => groupMessage.evaluate(node => {
    const avatar = node.querySelector('.chat-message-avatar').getBoundingClientRect()
    const bubble = node.querySelector('.chat-message-bubble').getBoundingClientRect()
    return avatar.right < bubble.left && avatar.top === bubble.top
  })
  assert.ok(await alignedAvatar())
  assert.equal(await page.locator('[data-id="avatar-group-missing"] .chat-message-avatar').innerText(), 'RU')
  assert.equal(await page.locator('[data-id="avatar-group-self"] .chat-message-avatar').count(), 0)
  const trigger = page.getByRole('button', { name: 'Equipa de Teste', exact: true })
  assert.equal(await trigger.getAttribute('aria-expanded'), 'false')
  assert.equal(await trigger.locator('.chat-avatar.is-group').innerText(), 'ET')
  assert.equal(await trigger.locator('.chat-avatar-image').count(), 0)
  await trigger.click()
  assert.equal(await profile.getByRole('heading', { name: 'Equipa de Teste' }).count(), 1)
  assert.equal(await profile.locator('bdi').innerText(), 'Grupo')
  assert.equal(await profile.locator('.chat-avatar.is-group').innerText(), 'ET')
  assert.equal(await profile.locator('.chat-avatar-image').count(), 0)
  assert.equal(await profile.locator('.chat-avatar').isDisabled(), true)

  const sender = page.getByRole('button', { name: 'Joana', exact: true })
  const otherSender = page.getByRole('button', { name: 'Maria', exact: true })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const senderColor = locator => locator.evaluate(button => getComputedStyle(button).color)
  const lightColor = await senderColor(sender)
  assert.notEqual(lightColor, await senderColor(otherSender))
  await page.waitForFunction(() => {
    const bubble = document.querySelector('[data-id="avatar-group"] .chat-message-bubble')
    const sender = bubble?.querySelector('.chat-message-sender')
    const body = bubble?.querySelector('.chat-message-text')
    return sender && body && parseFloat(getComputedStyle(sender).fontSize) < parseFloat(getComputedStyle(body).fontSize)
  })
  await page.click('#theme-toggle')
  await page.waitForFunction(() => document.documentElement.dataset.theme === 'dark')
  const darkColor = await senderColor(sender)
  assert.notEqual(darkColor, lightColor)
  assert.notEqual(darkColor, await senderColor(otherSender))
  await sender.click()
  await profile.getByRole('heading', { name: 'Joana' }).waitFor()
  await enlargedPhoto.waitFor()
  assert.equal(await profile.locator('bdi').innerText(), '+351 913 456 789')
  assert.equal(await sender.getAttribute('aria-expanded'), 'true')
  assert.equal(await trigger.getAttribute('aria-expanded'), 'false')
  assert.deepEqual(lookups.filter(({ jid }) => jid === participantJid), [
    { jid: participantJid, type: 'preview' },
    { jid: participantJid, type: 'image' }
  ])
  assert.equal(await enlargedPhoto.evaluate(image => image.naturalWidth), 2)
  assert.equal(await page.locator('.chat-conversation-item').count(), 2)
  await page.keyboard.press('Escape')
  await profile.waitFor({ state: 'hidden' })
  await sender.and(page.locator(':focus')).waitFor()
  await sender.press('Enter')
  await profile.getByRole('heading', { name: 'Joana' }).waitFor()
  await trigger.click()
  await profile.getByRole('heading', { name: 'Equipa de Teste' }).waitFor()
  await profile.getByRole('button', { name: 'Fechar' }).click()
  await page.setViewportSize({ width: 375, height: 720 })
  assert.ok(await alignedAvatar())
  await sender.click()
  await profile.getByRole('heading', { name: 'Joana' }).waitFor()
  assert.deepEqual(errors, [])
})

test('Conversas • mostra presença, recado, dados comerciais e atalhos do histórico', async t => {
  const { page, sockets, receive, openChat, errors } = await setup(t)
  await openChat()
  const socket = sockets.at(-1)
  const portrait = await sharp({ create: { width: 600, height: 1800, channels: 3, background: '#00aa55' } }).png().toBuffer()
  socket.downloadMediaMessage = async () => Readable.from([portrait])
  const subscriptions = []
  const sessionPresence = []
  const lidJid = '987654321@lid'
  socket.sendPresenceUpdate = async value => { sessionPresence.push(value) }
  socket.presenceSubscribe = async jid => {
    assert.deepEqual(sessionPresence, ['available'])
    subscriptions.push(jid)
  }
  socket.fetchStatus = async jid => [{ id: jid, status: { status: 'Atendimento por mensagem' } }]
  socket.getBusinessProfile = async () => ({
    description: 'Loja da Maria', category: 'Comércio', website: ['https://example.com'],
    email: 'maria@example.com', address: 'Rua de Teste',
    business_hours: {
      timezone: 'Europe/Lisbon',
      business_config: [{ day_of_week: 'mon', mode: 'specific_hours', open_time: '540', close_time: '1080' }]
    }
  })

  receive('', 'profile-photo', { message: { imageMessage: { caption: 'Foto da loja', mimetype: 'image/png' } } })
  receive('', 'profile-file', { message: { documentMessage: { mimetype: 'application/pdf', fileName: 'Catalogo.pdf' } } })
  receive('Mensagem importante', 'profile-favorite')
  const conversation = page.locator('.chat-conversation-item').filter({ hasText: 'Maria' })
  const subscribed = page.waitForResponse(response => response.url().endsWith('/presence') && response.status() === 204)
  socket.ev.emit('lid-mapping.update', { lid: lidJid, pn: phoneJid })
  await conversation.click()
  await subscribed
  assert.ok(subscriptions.length > 0)
  assert.ok(subscriptions.every(jid => jid === lidJid))

  const status = page.locator('.chat-conversation-subtitle')
  const presence = (lastKnownPresence, extra = {}) => socket.ev.emit('presence.update', {
    id: lidJid, presences: { [lidJid]: { lastKnownPresence, ...extra } }
  })
  const waitForStatus = text => status.filter({ hasText: text }).waitFor()
  presence('available', { lastSeen: undefined })
  await waitForStatus('Online')
  receive('Outra conversa', 'presence-other', { key: { remoteJid: '351913456780@s.whatsapp.net' }, pushName: 'Joana' })
  await page.locator('.chat-conversation-item').filter({ hasText: 'Joana' }).click()
  await waitForStatus('Conversa')
  await conversation.click()
  await waitForStatus('Online')

  presence('recording')
  await waitForStatus('a gravar áudio')
  presence('available')
  await waitForStatus('Online')
  presence('unavailable', { lastSeen: Math.floor(Date.now() / 1000) })
  await waitForStatus('Visto por último')
  presence('composing')
  await waitForStatus('a escrever')
  presence('available')
  await waitForStatus('Visto por último')
  presence('unavailable', { lastSeen: undefined })
  await waitForStatus('Conversa')

  await page.locator('[data-id="profile-favorite"] .chat-message-toggle').click()
  await page.locator('#chat-message-menu').getByRole('button', { name: 'Favoritar', exact: true }).click()
  await page.locator('[data-id="profile-favorite"]').getByLabel('Mensagem favorita').waitFor()
  const lastSeen = Math.floor(Date.now() / 1000) - 60
  presence('unavailable', { lastSeen })
  await waitForStatus('Visto por último')
  await page.locator('.chat-profile-toggle').click()
  const profile = page.getByRole('region', { name: 'Perfil' })
  const profilePresence = profile.locator('.chat-profile-presence')
  await profilePresence.waitFor()
  assert.equal(await profilePresence.textContent(), await status.textContent())
  presence('available', { lastSeen: undefined })
  await waitForStatus('Online')
  await profilePresence.filter({ hasText: /^Online$/ }).waitFor()
  for (const indicator of [status, profilePresence]) {
    assert.ok(await indicator.evaluate(node => {
      const expected = document.createElement('span')
      expected.style.color = 'var(--green)'
      node.append(expected)
      const isGreen = getComputedStyle(node).color === getComputedStyle(expected).color
      expected.remove()
      return isGreen
    }))
  }
  const previousSubscribe = socket.presenceSubscribe
  socket.presenceSubscribe = async jid => {
    socket.presenceSubscribe = previousSubscribe
    await previousSubscribe(jid)
    presence('unavailable', { lastSeen })
  }
  presence('unavailable', { lastSeen: undefined })
  await waitForStatus('Visto por último')
  await profilePresence.filter({ hasText: 'Visto por último' }).waitFor()
  assert.equal(await status.evaluate(node => node.classList.contains('is-online')), false)
  assert.equal(await profilePresence.evaluate(node => node.classList.contains('is-online')), false)
  presence('unavailable', { lastSeen: undefined })
  await waitForStatus('Conversa')
  await profilePresence.waitFor({ state: 'hidden' })
  await profile.getByText('Atendimento por mensagem').waitFor()
  await profile.getByRole('heading', { name: 'Perfil comercial' }).waitFor()
  assert.equal(await profile.getByRole('link').getAttribute('href'), 'https://example.com/')
  for (const value of ['Loja da Maria', 'Comércio', 'maria@example.com', 'Rua de Teste', '09:00 – 18:00', 'Europe/Lisbon']) {
    await profile.getByText(value).waitFor()
  }
  await profile.getByRole('heading', { name: 'Última mensagem' }).waitFor()

  for (const [label, expected] of [['Fotos', 'Foto da loja'], ['Ficheiros', 'Catalogo.pdf'], ['Mensagens favoritas', 'Mensagem importante']]) {
    await profile.getByRole('button', { name: label }).click()
    const dialog = page.getByRole('dialog', { name: label })
    await dialog.getByText(expected).waitFor()
    assert.equal(await dialog.locator('article').count(), 1)
    if (label === 'Fotos') {
      await dialog.getByRole('button', { name: 'Abrir Imagem' }).click()
      await dialog.locator('.chat-media-expand').click()
      const viewer = page.getByRole('dialog', { name: 'Imagem' })
      const image = viewer.getByRole('img')
      const close = viewer.getByRole('button', { name: 'Fechar' })
      for (const viewport of [{ width: 1280, height: 800 }, { width: 360, height: 480 }]) {
        await page.setViewportSize(viewport)
        const photo = await image.boundingBox()
        const button = await close.boundingBox()
        assert.ok(photo.y + photo.height <= viewport.height)
        assert.ok(button.y >= 0 && button.y + button.height <= photo.y)
        assert.ok(Math.abs((button.x + button.width) - (photo.x + photo.width)) < 1)
        assert.ok(Math.abs(photo.height - 3 * photo.width) < 1)
        assert.equal(await viewer.evaluate(node => node.scrollHeight - node.clientHeight), 0)
      }
      await page.setViewportSize({ width: 1280, height: 800 })
      await close.click()
      await viewer.waitFor({ state: 'hidden' })
    }
    if (label === 'Mensagens favoritas') {
      await page.keyboard.press('Escape')
    } else {
      await dialog.getByText(expected).click()
      assert.equal(await dialog.isVisible(), true)
      const { x, y, width, height } = await page.locator('.chat-profile-toggle').boundingBox()
      await page.mouse.click(x + width / 2, y + height / 2)
    }
    await dialog.waitFor({ state: 'hidden' })
    assert.equal(await profile.isVisible(), true)
  }
  assert.deepEqual(errors, [])
})

test('Conversas • mantém o perfil disponível durante a pesquisa e ajusta a coluna aos 1024 px', async t => {
  const { page, receive, openChat, errors } = await setup(t)
  await page.setViewportSize({ width: 1024, height: 800 })
  await openChat()
  const lid = phone + '@lid'
  receive('Mensagem sem número', 'no-number', { key: { remoteJid: lid }, pushName: '' })
  await page.locator('.chat-conversation-item').filter({ hasText: 'Mensagem sem número' }).click()
  await page.waitForSelector('[data-id="no-number"]')
  const search = page.getByRole('searchbox', { name: 'Pesquisar conversas' })
  await search.fill('outra conversa')
  await page.waitForSelector('.chat-list-empty')

  const sidebar = page.locator('.chat-sidebar')
  const conversation = page.locator('.chat-conversation')
  const trigger = page.locator('.chat-profile-toggle')
  const profile = page.locator('#chat-contact-profile')
  const close = profile.getByRole('button', { name: 'Fechar' })
  assert.equal(await trigger.getAttribute('aria-controls'), 'chat-contact-profile')
  await trigger.press('Enter')
  assert.equal(await trigger.getAttribute('aria-expanded'), 'true')
  assert.equal(await close.evaluate(button => button === document.activeElement), true)
  assert.equal(await profile.getByRole('heading', { name: 'Contacto' }).count(), 1)
  assert.equal(await profile.locator('bdi').innerText(), 'Número indisponível')
  assert.equal(await profile.locator('.chat-profile-copy').isHidden(), true)
  assert.equal(await profile.locator('.chat-avatar').innerText(), 'CO')
  assert.ok(await sidebar.isVisible())
  assert.ok(await conversation.isVisible())
  const listBox = await sidebar.boundingBox()
  const chatBox = await conversation.boundingBox()
  const profileBox = await profile.boundingBox()
  // Os motores podem arredondar a posição e a largura separadamente.
  const adjacent = (left, right) => Math.abs(left.x + left.width - right.x) < 0.1
  assert.ok(adjacent(listBox, chatBox))
  assert.ok(adjacent(chatBox, profileBox))
  assert.equal(profileBox.y, chatBox.y)
  assert.equal(profileBox.height, chatBox.height)
  const headers = await page.locator('.chat-sidebar-head, .chat-conversation-head, .chat-profile-head')
    .evaluateAll(nodes => nodes.map(node => node.getBoundingClientRect().bottom))
  assert.equal(new Set(headers).size, 1, 'as barras da lista, da conversa e do perfil devem estar alinhadas')

  await page.setViewportSize({ width: 1023, height: 800 })
  assert.ok(await sidebar.isVisible())
  assert.equal(await conversation.isVisible(), false)
  const intermediateBox = await profile.boundingBox()
  const intermediateList = await sidebar.boundingBox()
  assert.ok(adjacent(intermediateList, intermediateBox))
  await page.keyboard.press('Escape')
  await profile.waitFor({ state: 'hidden' })
  assert.deepEqual(intermediateBox, await conversation.boundingBox())
  assert.equal(await trigger.getAttribute('aria-expanded'), 'false')
  assert.equal(await trigger.evaluate(button => button === document.activeElement), true)
  assert.deepEqual(errors, [])
})

test('Conversas • fecha o perfil quando a sessão do WhatsApp é substituída', async t => {
  const { page, url, token, receive, openChat, errors } = await setup(t)
  await openChat()
  receive('Mensagem antes da troca', 'before-reset')
  await page.locator('.chat-conversation-item').click()
  await page.locator('.chat-profile-toggle').click()
  const profile = page.locator('#chat-contact-profile')
  await profile.waitFor()

  const logout = await fetch(url + '/api/logout', { method: 'POST', headers: { 'x-api-key': token } })
  assert.equal(logout.status, 200)
  await profile.waitFor({ state: 'hidden' })
  assert.equal(await profile.locator('h3').textContent(), '')
  assert.equal(await page.locator('.chat-profile-toggle').getAttribute('aria-expanded'), 'false')
  assert.equal(await page.locator('.chat-profile-toggle').isEnabled(), false)
  assert.deepEqual(errors, [])
})

test('Conversas • navegação móvel em coluna única e acesso direto por /chat', async t => {
  const { page, receive, openChat, errors } = await setup(t, { mobile: true, path: '/chat' })
  await openChat()
  receive('Mensagem no telemóvel', 'mobile1')
  await page.waitForSelector('.chat-conversation-item')
  assert.ok(await page.locator('.chat-sidebar').isVisible())
  assert.equal(await page.locator('.chat-conversation').isVisible(), false)
  await page.click('.chat-conversation-item')
  await page.waitForSelector('.chat-message')
  assert.equal(await page.locator('.chat-conversation').isVisible(), true)
  assert.equal(await page.locator('.chat-sidebar').isVisible(), false)
  assert.equal(await page.locator('.chat-back').isVisible(), true)
  assert.equal(await page.locator('#send-link').isVisible(), true)
  const messageOptions = page.getByRole('button', { name: 'Opções da mensagem' })
  await messageOptions.tap()
  const menu = page.locator('#chat-message-menu')
  assert.ok(await menu.isVisible())
  const menuBox = await menu.boundingBox()
  assert.ok(menuBox.x >= 0 && menuBox.x + menuBox.width <= 360)
  await menu.getByRole('button', { name: 'Dados da mensagem' }).tap()
  const info = page.getByRole('dialog', { name: 'Dados da mensagem' })
  assert.equal(await page.locator('.chat-conversation').isVisible(), false)
  assert.equal(await info.evaluate(panel => panel.offsetWidth), await page.locator('.chat-shell').evaluate(shell => shell.clientWidth))
  await info.getByRole('button', { name: 'Fechar' }).tap()
  const trigger = page.getByRole('button', { name: 'Maria', exact: true })
  const profile = page.getByRole('region', { name: 'Perfil' })
  const conversationBox = await page.locator('.chat-conversation').boundingBox()
  await page.fill('.chat-composer textarea', 'Rascunho no telemóvel')
  await page.locator('#chat-contact-name').tap()
  assert.equal(await page.locator('.chat-conversation').isVisible(), false)
  assert.equal(await page.locator('.chat-sidebar').isVisible(), false)
  assert.deepEqual(await profile.boundingBox(), conversationBox)
  const overflow = await page.evaluate(() => [document.documentElement, ...document.querySelectorAll('.chat-shell')]
    .some(element => element.scrollWidth > element.clientWidth))
  assert.equal(overflow, false)
  await profile.getByRole('button', { name: 'Fechar' }).click()
  await profile.waitFor({ state: 'hidden' })
  assert.equal(await trigger.evaluate(button => button === document.activeElement), true)
  assert.equal(await page.inputValue('.chat-composer textarea'), 'Rascunho no telemóvel')
  await page.click('.chat-back')
  assert.equal(await page.locator('.chat-sidebar').isVisible(), true)
  await page.click('.chat-conversation-item')
  await trigger.click()
  await page.click('#send-link')
  await page.waitForSelector('#panel:not([hidden])')
  await page.click('#chat-link')
  await page.waitForSelector('.chat-sidebar')
  assert.equal(await profile.isVisible(), false)

  await page.getByRole('link', { name: 'Configurações' }).click()
  await page.waitForURL('**/settings')
  await page.locator('#chat-auto-load-media').waitFor()
  await page.goBack()
  await page.waitForSelector('.chat-sidebar')

  await page.getByRole('link', { name: 'Documentação' }).click()
  await page.waitForURL('**/docs')
  await page.locator('#guide-search').waitFor()
  await page.goBack()
  await page.waitForSelector('.chat-sidebar')
  assert.deepEqual(errors, [])
})

test('Conversas • converte atalhos de emoji e restaura o texto com Backspace', async t => {
  const { page, sent, receive, openChat, errors } = await setup(t)
  await openChat()
  receive('Olá', 'm-emoticons')
  await page.locator('.chat-conversation-item').click()
  await page.locator('[data-id="m-emoticons"]').waitFor()

  const composer = page.locator('.chat-composer textarea')
  for (const [shortcut, emoji] of [[':)', '🙂'], [':-D', '😄'], [" :'(", ' 😢'], ['<3', '❤️'], ['(Y)', '👍']]) {
    await composer.fill('')
    await composer.pressSequentially(shortcut)
    assert.equal(await composer.inputValue(), emoji)
    await composer.press('Backspace')
    assert.equal(await composer.inputValue(), shortcut)
    await composer.press('Backspace')
    assert.equal(await composer.inputValue(), shortcut.slice(0, -1))
  }

  await composer.fill('')
  await composer.pressSequentially('<3<3<3')
  assert.equal(await composer.inputValue(), '❤️❤️❤️')
  await composer.press('Backspace')
  assert.equal(await composer.inputValue(), '❤️❤️<3')
  await composer.fill('👍🏽')
  await composer.pressSequentially(':);)')
  assert.equal(await composer.inputValue(), '👍🏽🙂😉')

  await composer.fill('')
  await composer.pressSequentially('https://exemplo.test/(y)')
  assert.equal(await composer.inputValue(), 'https://exemplo.test/(y)')
  await composer.fill('Olá  Maria')
  await composer.evaluate(node => node.setSelectionRange(4, 4))
  await composer.pressSequentially(':)')
  assert.equal(await composer.inputValue(), 'Olá 🙂 Maria')
  await composer.press('Backspace')
  assert.equal(await composer.inputValue(), 'Olá :) Maria')
  await composer.press('End')
  await composer.pressSequentially(' ;)')
  const saved = page.waitForResponse(response => response.request().method() === 'POST' && response.url().endsWith('/messages'))
  await composer.press('Enter')
  const response = await saved
  assert.equal(response.status(), 201, await response.text())
  assert.equal(sent[0].content.text, 'Olá :) Maria 😉')
  assert.deepEqual(errors, [])
})

test('Conversas • tema escuro, emojis e envio de imagem com legenda', async t => {
  const { page, sent, receive, openChat, errors } = await setup(t)
  await openChat()
  receive('Olá', 'm-dark')
  await page.waitForSelector('.chat-conversation-item')
  await page.click('.chat-conversation-item')
  await page.waitForSelector('.chat-message')

  await page.click('#theme-toggle')
  await page.waitForFunction(() => document.documentElement.dataset.theme === 'dark')
  await page.waitForTimeout(250)
  const colors = await page.evaluate(() => ({
    sidebar: getComputedStyle(document.querySelector('.chat-sidebar')).backgroundColor,
    conversation: getComputedStyle(document.querySelector('.chat-conversation')).backgroundColor,
    composer: getComputedStyle(document.querySelector('.chat-composer')).backgroundColor,
    input: getComputedStyle(document.querySelector('.chat-composer textarea')).backgroundColor
  }))
  assert.deepEqual(colors, {
    sidebar: 'rgb(17, 27, 33)', conversation: 'rgb(11, 20, 26)',
    composer: 'rgb(22, 36, 40)', input: 'rgb(32, 44, 51)'
  })

  await page.click('.chat-emoji-toggle')
  await page.waitForSelector('.chat-emoji-panel:not([hidden])')
  const firstEmoji = await page.locator('.chat-emoji-list button').first().innerText()
  await page.locator('.chat-emoji-list button').first().click()
  assert.equal(await page.inputValue('.chat-composer textarea'), firstEmoji)
  await page.fill('.chat-composer textarea', '')

  await page.setInputFiles('.chat-file', { name: 'foto.png', mimeType: 'image/png', buffer: png })
  await page.waitForSelector('.chat-attachment-preview:not([hidden])')
  assert.match(await page.locator('.chat-attachment-info strong').innerText(), /foto\.png/)
  await page.fill('.chat-composer textarea', 'Legenda da foto')
  await page.click('.chat-send')
  for (let i = 0; i < 100 && sent.length < 1; i++) await new Promise(resolve => setTimeout(resolve, 20))
  await page.waitForSelector('.chat-message.is-me .chat-media-image')
  assert.equal(sent.length, 1)
  assert.equal(sent[0].content.mimetype, 'image/png')
  assert.equal(sent[0].content.caption, 'Legenda da foto')
  assert.ok(Buffer.isBuffer(sent[0].content.image))
  assert.match(await page.locator('.chat-message.is-me').innerText(), /Legenda da foto/)
  assert.equal(await page.locator('.chat-message.is-me .chat-message-bubble')
    .evaluate(bubble => getComputedStyle(bubble).backgroundColor), 'rgb(0, 92, 75)')
  assert.equal(await page.locator('.chat-attachment-preview').isVisible(), false)
  assert.equal(await page.locator('.chat-emoji-panel').isVisible(), false)
  assert.deepEqual(errors, [])
})

test('Conversas • scroll funciona com muitas mensagens e multimédia sem esconder o compositor', async t => {
  const { sockets, page, openChat, errors } = await setup(t)
  await openChat()
  const now = Math.floor(Date.now() / 1000)
  const batch = Array.from({ length: 36 }, (_, index) => ({
    key: { remoteJid: phoneJid, id: 'scroll-' + index, fromMe: index % 2 === 0 },
    message: index === 4 ? { imageMessage: { mimetype: 'image/png', caption: 'Imagem no histórico' } } : { conversation: 'Mensagem ' + index + ' para testar o deslocamento da conversa' },
    messageTimestamp: now - (36 - index) * 60, pushName: 'Maria', status: 4
  }))
  sockets.at(-1).ev.emit('messages.upsert', { type: 'notify', messages: batch })
  await page.waitForSelector('.chat-conversation-item')
  await page.click('.chat-conversation-item')
  await page.waitForSelector('.chat-message')
  await page.waitForTimeout(200)
  const metrics = () => page.evaluate(() => {
    const history = document.querySelector('.chat-history')
    const shell = document.querySelector('.chat-shell').getBoundingClientRect()
    const composer = document.querySelector('.chat-composer').getBoundingClientRect()
    const send = document.querySelector('.chat-send').getBoundingClientRect()
    const page = document.scrollingElement
    return {
      top: history.scrollTop, height: history.clientHeight, scrollHeight: history.scrollHeight,
      atBottom: history.scrollTop + history.clientHeight >= history.scrollHeight - 2,
      composerVisible: composer.top >= shell.top && composer.bottom <= Math.min(innerHeight, shell.bottom + 1),
      sendVisible: send.top >= composer.top && send.bottom <= composer.bottom && send.left >= 0 && send.right <= innerWidth,
      pageFits: page.scrollWidth <= page.clientWidth && page.scrollHeight <= page.clientHeight
    }
  })
  let state = await metrics()
  assert.ok(state.scrollHeight > state.height, 'a conversa deve ter conteúdo deslocável')
  assert.equal(state.atBottom, true)
  assert.equal(state.composerVisible, true)
  await page.locator('.chat-history').evaluate(element => { element.scrollTop = 0; element.dispatchEvent(new Event('scroll')) })
  const box = await page.locator('.chat-history').boundingBox()
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.wheel(0, 450)
  await page.waitForTimeout(150)
  state = await metrics()
  assert.ok(state.top > 0 && !state.atBottom, 'a roda deve deslocar a conversa')
  const firstVisible = () => page.locator('.chat-history').evaluate(history => {
    const top = history.getBoundingClientRect().top
    const message = [...history.querySelectorAll('.chat-message')].find(item => item.getBoundingClientRect().bottom > top)
    return { id: message.dataset.id, offset: Math.round(message.getBoundingClientRect().top - top) }
  })
  const scrollPosition = await firstVisible()
  await page.locator('.chat-profile-toggle').click()
  assert.deepEqual(await firstVisible(), scrollPosition)
  await page.keyboard.press('Escape')
  assert.deepEqual(await firstVisible(), scrollPosition)
  await page.locator('.chat-media-button').first().click()
  await page.waitForSelector('.chat-media-image')
  await page.waitForTimeout(150)
  state = await metrics()
  assert.equal(state.composerVisible, true)
  assert.ok(state.scrollHeight > state.height)
  await page.mouse.wheel(0, 6000)
  await page.waitForTimeout(200)
  state = await metrics()
  assert.equal(state.atBottom, true)

  await page.setViewportSize({ width: 844, height: 390 })
  state = await metrics()
  assert.ok(state.composerVisible && state.sendVisible)
  assert.ok(state.pageFits)
  const photoActions = page.locator('[data-id="scroll-4"] .chat-message-toggle')
  await photoActions.press('Enter')
  await page.locator('#chat-message-menu').getByRole('button', { name: 'Responder' }).click()
  await page.locator('.chat-quote-preview').waitFor()
  await page.setInputFiles('.chat-file', { name: 'foto.png', mimeType: 'image/png', buffer: png })
  await page.locator('.chat-attachment-preview').waitFor()
  const textarea = page.locator('.chat-composer textarea')
  await textarea.fill('Uma legenda de várias linhas\n'.repeat(20))
  assert.ok(await textarea.evaluate(node => node.scrollHeight > node.clientHeight))
  assert.ok(await page.locator('.chat-send').isEnabled())
  state = await metrics()
  assert.ok(state.composerVisible && state.sendVisible, 'o compositor e Enviar devem caber com uma citação e um anexo')
  assert.ok(state.pageFits, 'a página deve caber no ecrã')
  assert.ok(state.height > 0 && state.scrollHeight > state.height)

  await page.locator('.chat-emoji-toggle').click()
  const firstEmoji = page.locator('.chat-emoji-list button').first()
  const emoji = await firstEmoji.innerText()
  await firstEmoji.click()
  assert.ok((await textarea.inputValue()).includes(emoji))
  await page.locator('.chat-emoji-toggle').click()
  await page.locator('.chat-emoji-panel').waitFor({ state: 'hidden' })

  const history = page.locator('.chat-history')
  await history.evaluate(node => { node.scrollTop = 0 })
  const shortHistory = await history.boundingBox()
  await page.mouse.move(shortHistory.x + shortHistory.width / 2, shortHistory.y + shortHistory.height / 2)
  await page.mouse.wheel(0, 6000)
  await page.waitForFunction(() => {
    const history = document.querySelector('.chat-history')
    return history.scrollTop + history.clientHeight >= history.scrollHeight - 2
  })
  assert.ok((await metrics()).pageFits)
  assert.deepEqual(errors, [])
})

test('Conversas • nova conversa por número abre chat vazio e permite enviar a primeira mensagem', async t => {
  const { page, sent, openChat, errors } = await setup(t)
  await openChat()
  await page.getByRole('button', { name: 'Nova conversa', exact: true }).locator('svg').waitFor()
  await page.getByRole('button', { name: 'Atualizar conversas' }).locator('svg').waitFor()
  await page.click('.chat-new')
  await page.waitForSelector('.chat-new-backdrop:not([hidden])')
  await page.fill('.chat-new-search input', '+' + phone)
  await page.waitForSelector('.chat-new-item.is-manual')
  await page.click('.chat-new-item.is-manual')
  await page.waitForSelector('.chat-history-empty')
  assert.match(await page.locator('.chat-history-empty').innerText(), /Sem mensagens nesta conversa/)
  assert.match(await page.locator('#chat-contact-name').innerText(), /351912345678/)
  assert.equal(await page.locator('.chat-conversation-item[aria-current="true"]').count(), 1)
  assert.equal(await page.locator('.chat-conversation-preview').textContent(), '')
  await page.fill('.chat-composer textarea', 'Primeira mensagem')
  await page.click('.chat-send')
  for (let i = 0; i < 100 && sent.length < 1; i++) await new Promise(resolve => setTimeout(resolve, 20))
  await page.waitForSelector('.chat-message.is-me')
  assert.equal(sent.length, 1)
  assert.equal(sent[0].jid, phoneJid)
  assert.equal(sent[0].content.text, 'Primeira mensagem')
  assert.match(await page.locator('.chat-message.is-me').innerText(), /Primeira mensagem/)
  assert.equal(await page.locator('.chat-new-backdrop').isVisible(), false)
  assert.deepEqual(errors, [])
})

test('Conversas • Nova conversa assume o DDI local quando o número não o inclui', async t => {
  const { page, sent, openChat, errors } = await setup(t)
  await openChat()
  await page.click('.chat-new')
  await page.waitForSelector('.chat-new-backdrop:not([hidden])')
  await page.fill('.chat-new-search input', '912 345 678')
  const manual = page.locator('.chat-new-item.is-manual')
  await manual.waitFor()
  assert.match(await manual.innerText(), /\+351912345678/)
  await manual.click()
  await page.waitForSelector('.chat-history-empty')
  assert.match(await page.locator('#chat-contact-name').innerText(), /351912345678/)
  await page.fill('.chat-composer textarea', 'Olá')
  await page.click('.chat-send')
  for (let i = 0; i < 100 && sent.length < 1; i++) await new Promise(resolve => setTimeout(resolve, 20))
  assert.equal(sent[0].jid, phoneJid)
  assert.deepEqual(errors, [])
})

test('Conversas • Nova conversa usa o DDI do idioma e região do navegador', async t => {
  const { page, openChat, errors } = await setup(t, { locale: 'pt-BR' })
  await openChat()
  await page.click('.chat-new')
  await page.waitForSelector('.chat-new-backdrop:not([hidden])')
  await page.fill('.chat-new-search input', '11 91234-5678')
  const manual = page.locator('.chat-new-item.is-manual')
  await manual.waitFor()
  assert.match(await manual.innerText(), /\+5511912345678/)
  assert.deepEqual(errors, [])
})

test('Conversas • Nova conversa ignora cliques repetidos e Enter até poder tentar novamente', async t => {
  const { page, openChat } = await setup(t)
  await openChat()
  await page.route('**/api/contacts', route => route.fulfill({ json: [{ phone, name: 'Contacto de teste' }] }))
  let posts = 0
  let failFirst
  const firstResponse = new Promise(resolve => { failFirst = resolve })
  let canRetry = false
  await page.route('**/api/chat/conversations', async route => {
    if (route.request().method() !== 'POST') return route.fallback()
    posts++
    if (!canRetry) {
      await firstResponse
      return route.fulfill({ status: 503, json: {} })
    }
    await route.fallback()
  })
  const isPost = request => request.method() === 'POST' && new URL(request.url()).pathname === '/api/chat/conversations'
  await page.getByRole('button', { name: 'Nova conversa', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Nova conversa' })
  const option = dialog.getByRole('option', { name: /Contacto de teste/ })
  const search = dialog.getByRole('searchbox')
  await option.waitFor()
  const firstPost = page.waitForRequest(isPost)
  // Dispatch both clicks in the same browser task, while the first response is held.
  await option.evaluate(button => { button.focus(); button.click(); button.click() })
  await firstPost
  const searchFocused = await search.evaluate(input => document.activeElement === input)
  await search.press('Enter')
  const disabled = await option.isDisabled()
  failFirst()
  await dialog.locator('.chat-new-hint.is-error').waitFor()
  assert.equal(posts, 1)
  assert.equal(disabled, true)
  assert.equal(searchFocused, true)
  assert.ok(await option.isEnabled())
  canRetry = true
  await search.press('Enter')
  await dialog.waitFor({ state: 'hidden' })
  assert.equal(posts, 2)
})

test('Conversas • cancelar Nova conversa interrompe a consulta e a abertura', async t => {
  const { page, openChat } = await setup(t)
  await openChat()
  let delayed
  await page.route('**/api/contacts', async route => {
    if (!delayed) {
      delayed = route
      return
    }
    await route.fulfill({ json: [{ phone, name: 'Contacto atual' }] })
  })
  const started = page.waitForRequest(request => new URL(request.url()).pathname === '/api/contacts')
  const open = page.getByRole('button', { name: 'Nova conversa', exact: true })
  await open.click()
  const request = await started
  const cancelled = page.waitForEvent('requestfailed', { predicate: failed => failed === request, timeout: 3000 })
  await page.getByRole('dialog', { name: 'Nova conversa' }).getByRole('button', { name: 'Fechar' }).click()
  await cancelled
  await open.click()
  const option = page.getByRole('option', { name: /Contacto atual/ })
  const { promise: postStarted, resolve: holdPost } = Promise.withResolvers()
  let firstPost = true
  await page.route('**/api/chat/conversations', async route => {
    if (route.request().method() !== 'POST' || !firstPost) return route.fallback()
    firstPost = false
    holdPost(route.request())
  })
  await option.click()
  const post = await postStarted
  const postCancelled = page.waitForEvent('requestfailed', { predicate: failed => failed === post, timeout: 3000 })
  await page.getByRole('dialog', { name: 'Nova conversa' }).getByRole('button', { name: 'Fechar' }).click()
  await postCancelled
  await open.click()
  await option.click()
  await page.locator('.chat-history-empty').waitFor()
})

test('Conversas • atualiza o bloqueio em tempo real e preserva o rascunho', async t => {
  const { page, url, token, sent, receive, openChat } = await setup(t)
  const groupJid = '120363012345678901@g.us'
  const headers = { 'x-api-key': token }
  const block = async (recipients, blocked) => {
    const response = await page.request.put(url + '/api/blocks/batch', { headers, data: { recipients, blocked } })
    assert.equal(response.status(), 200)
  }
  await openChat()
  receive('Histórico disponível', 'before-block')
  receive('Destino do encaminhamento', 'destination', { key: { remoteJid: groupJid, participant: phoneJid } })
  await page.locator('.chat-conversation-item').filter({ hasText: 'Histórico disponível' }).click()
  const draft = page.locator('.chat-composer textarea')
  const send = page.getByRole('button', { name: 'Enviar', exact: true })
  const notice = page.getByText('Envio bloqueado para esta conversa', { exact: true })
  const trigger = page.locator('[data-id="before-block"]').getByRole('button', { name: 'Opções da mensagem' })
  const menu = page.locator('#chat-message-menu')
  const person = { type: 'person', id: phone }
  const group = { type: 'group', id: groupJid }

  await draft.fill('Rascunho preservado')
  await trigger.click()
  await menu.getByRole('button', { name: 'Encaminhar' }).click()
  const dialog = page.getByRole('dialog', { name: 'Encaminhar' })
  const groupOption = dialog.locator('option[value="' + groupJid + '"]')
  await groupOption.waitFor({ state: 'attached' })
  assert.ok(await groupOption.isEnabled())
  await dialog.locator('select').selectOption(groupJid)
  await block([person, group], true)
  await page.waitForFunction(jid => document.querySelector('#chat-message-dialog option[value="' + jid + '"]')?.disabled, groupJid)
  assert.ok(await dialog.getByRole('button', { name: 'Encaminhar', exact: true }).isDisabled())
  await dialog.getByRole('button', { name: 'Fechar' }).click()
  await notice.waitFor()
  assert.ok(await send.isDisabled())
  await draft.press('Enter')
  assert.equal(await draft.inputValue(), 'Rascunho preservado')
  await trigger.click()
  assert.ok(await menu.getByRole('button', { name: 'Reagir' }).isDisabled())
  await page.keyboard.press('Escape')

  receive('Recebida durante o bloqueio', 'during-block')
  await page.locator('[data-id="during-block"]').getByText('Recebida durante o bloqueio', { exact: true }).waitFor()
  assert.ok(await page.locator('[data-id="before-block"]').isVisible())
  assert.equal(sent.length, 0)
  const response = await page.request.put(url + '/api/blocks', { headers, data: { ...person, blocked: false } })
  assert.equal(response.status(), 200)
  await notice.waitFor({ state: 'hidden' })
  await page.waitForSelector('.chat-send:enabled')
  assert.equal(await draft.inputValue(), 'Rascunho preservado')
  assert.equal(sent.length, 0)
  await send.click()
  await page.locator('[data-id="out-1"]').waitFor()
  assert.equal(sent.length, 1)
  assert.equal(sent[0].content.text, 'Rascunho preservado')

  await page.locator('.chat-conversation-item').filter({ hasText: 'Destino do encaminhamento' }).click()
  await page.locator('[data-id="destination"]').waitFor()
  await notice.waitFor()
  await draft.fill('Rascunho do grupo')
  assert.ok(await send.isDisabled())
  await draft.press('Enter')
  assert.equal(await draft.inputValue(), 'Rascunho do grupo')
  assert.equal(sent.length, 1)

  await page.click('#send-link')
  await page.click('#blocks-tab')
  await page.getByRole('button', { name: /Desbloquear envio ·/ }).click()
  await page.click('#confirmation [value=confirm]')
  await page.waitForSelector('#block-count:text("0")')
  await page.click('#chat-link')
  const destination = page.locator('.chat-conversation-item').filter({ hasText: 'Destino do encaminhamento' })
  await destination.click()
  await destination.and(page.locator('[aria-current=true]')).waitFor()
  assert.equal(await draft.inputValue(), 'Rascunho do grupo')
  assert.ok(await send.isEnabled())
  assert.equal(sent.length, 1)
})

test('Conversas • retoma o rascunho após desbloqueio em tempo real e passagem pelo painel', async t => {
  const { page, url, token, sent, receive, openChat } = await setup(t)
  await openChat()
  receive('Conversa com rascunho', 'blocked-draft')
  const conversation = page.locator('.chat-conversation-item').filter({ hasText: 'Conversa com rascunho' })
  await conversation.click()
  const draft = page.locator('.chat-composer textarea')
  const notice = page.getByText('Envio bloqueado para esta conversa', { exact: true })
  const block = async blocked => {
    const response = await page.request.put(url + '/api/blocks', {
      headers: { 'x-api-key': token }, data: { type: 'person', id: phone, blocked }
    })
    assert.equal(response.status(), 200)
  }
  await block(true)
  await notice.waitFor()
  await draft.fill('Rascunho a retomar')
  await block(false)
  await notice.waitFor({ state: 'hidden' })
  await page.waitForSelector('.chat-send:enabled')
  await draft.fill('Rascunho a retomar com alteração')
  await page.click('#send-link')
  await page.click('#chat-link')
  await conversation.click()
  await conversation.and(page.locator('[aria-current=true]')).waitFor()
  assert.equal(await draft.inputValue(), 'Rascunho a retomar com alteração')
  assert.deepEqual(sent, [])
})

test('Conversas • repete a paginação falhada e preserva a leitura quando chegam mais de 50 mensagens', async t => {
  const { page, openChat, sockets, errors } = await setup(t)
  const now = Math.floor(Date.now() / 1000)
  const id = index => 'page-' + String(index).padStart(3, '0')
  const emit = (start, end) => sockets.at(-1).ev.emit('messages.upsert', {
    type: 'notify', messages: Array.from({ length: end - start + 1 }, (_, offset) => {
      const index = start + offset
      return { key: { remoteJid: phoneJid, id: id(index), fromMe: false }, pushName: 'Maria',
        messageTimestamp: now - 240 + index, message: { conversation: 'Mensagem ' + index } }
    })
  })
  await openChat()
  emit(1, 120)
  await page.locator('.chat-conversation-item').click()
  const older = page.locator('.chat-older')
  const history = page.locator('.chat-history')
  const firstVisible = () => history.evaluate(element => {
    const top = element.getBoundingClientRect().top
    const node = [...element.querySelectorAll('.chat-message')].find(item => item.getBoundingClientRect().bottom > top)
    return { id: node.dataset.id, offset: Math.round(node.getBoundingClientRect().top - top) }
  })
  await page.locator('[data-id="page-120"]').waitFor()
  let failed = false
  await page.route(/\/api\/chat\/conversations\/[^/]+\/messages\?/, async route => {
    if (!failed && new URL(route.request().url()).searchParams.has('before')) {
      failed = true
      await route.fulfill({ status: 500, json: {} })
    } else await route.continue()
  })
  await older.click()
  await page.waitForFunction(() => document.querySelector('.chat-older:enabled') && document.querySelector('.chat-composer-hint.is-error'))
  assert.ok(failed)
  await older.click()
  await page.locator('[data-id="page-021"]').waitFor({ state: 'attached' })
  await history.evaluate(element => {
    element.scrollTop = 500
    element.dispatchEvent(new Event('scroll'))
  })
  const position = await firstVisible()
  emit(121, 190)
  await page.locator('[data-id="page-190"]').waitFor({ state: 'attached' })
  assert.deepEqual(await firstVisible(), position)
  const ids = () => history.locator('.chat-message').evaluateAll(nodes => nodes.map(node => node.dataset.id))
  assert.deepEqual(await ids(), Array.from({ length: 170 }, (_, i) => id(i + 21)))
  const burst = Array.from({ length: 70 }, (_, i) => 'burst-' + String(i + 1).padStart(3, '0'))
  sockets.at(-1).ev.emit('messages.upsert', { type: 'notify', messages: burst.map(id => ({
    key: { remoteJid: phoneJid, id, fromMe: false }, pushName: 'Maria',
    messageTimestamp: now - 240 + 190, message: { conversation: id }
  })) })
  await page.locator('[data-id="burst-001"]').waitFor({ state: 'attached' })
  assert.deepEqual(await firstVisible(), position)
  const earlier = page.waitForRequest(request => request.method() === 'GET' && request.url().includes('before='))
  await older.click()
  const cursor = new URL((await earlier).url()).searchParams.get('before')
  assert.match(Buffer.from(cursor, 'base64url').toString('utf8'), /:page-021$/)
  await page.locator('[data-id="page-001"]').waitFor({ state: 'attached' })
  assert.deepEqual(await ids(), [...Array.from({ length: 189 }, (_, i) => id(i + 1)), ...burst, id(190)])
  assert.deepEqual(errors, [])
})

test('Conversas • confirma 501 mensagens não lidas em dois pedidos', async t => {
  const { page, openChat, sockets, reads, errors } = await setup(t)
  await openChat()
  sockets.at(-1).ev.emit('messages.upsert', { type: 'notify', messages: Array.from({ length: 501 }, (_, i) => ({
    key: { remoteJid: phoneJid, id: 'unread-' + i, fromMe: false },
    messageTimestamp: Math.floor(Date.now() / 1000) - 501 + i,
    message: { conversation: 'Mensagem ' + i }, pushName: 'Maria'
  })) })
  await page.locator('.chat-unread').getByText('501', { exact: true }).waitFor()
  const second = page.waitForResponse(response => response.url().endsWith('/read') && response.status() === 200)
  await page.locator('.chat-conversation-item').click()
  assert.deepEqual(await (await second).json(), { read: 500, unread: 1 })
  await page.locator('.chat-unread').waitFor({ state: 'hidden' })
  assert.deepEqual(reads.map(keys => keys.length), [500, 1])
  assert.deepEqual(errors, [])
})

test('Conversas • mostra participantes e atualiza os recibos de áudio no painel aberto', async t => {
  const { page, openChat, receive, sockets, errors } = await setup(t)
  const groupJid = '120363012345678901@g.us'
  await openChat()
  sockets.at(-1).groupMetadata = async jid => ({
    id: jid, subject: 'Equipa', announce: false, isCommunity: false,
    participants: [{ id: me.id }, { id: '987654321@lid' }, { id: phoneJid }]
  })
  const key = { remoteJid: groupJid, id: 'group-receipt', fromMe: true }
  receive('Mensagem de voz', key.id, { key, message: { audioMessage: { mimetype: 'audio/ogg' } } })
  await page.locator('.chat-conversation-item').click()
  const message = page.locator('[data-id="group-receipt"]')
  const status = message.getByRole('button', { name: 'Lida (pelo menos um participante)', exact: true })
  await status.waitFor()
  assert.equal(await message.locator('.chat-status-mark.is-read').count(), 0)
  await status.click()
  const info = page.getByRole('dialog', { name: 'Dados da mensagem' })
  const read = info.locator('section').filter({ has: page.getByRole('heading', { name: 'Lida', exact: true }) })
  await read.getByText('Horário indisponível').waitFor()
  const timestamp = Math.floor(Date.now() / 1000)
  const refreshed = () => page.waitForResponse(response => response.url().includes('/messages?') && response.ok())
  let reloaded = refreshed()
  sockets.at(-1).ev.emit('message-receipt.update', [{
    key, receipt: { userJid: '987654321@lid', readTimestamp: timestamp - 1, playedTimestamp: timestamp }
  }])
  await reloaded
  await read.getByText('+987654321', { exact: true }).waitFor()
  assert.equal(await message.locator('.chat-status-mark.is-read').count(), 0)
  reloaded = refreshed()
  sockets.at(-1).ev.emit('message-receipt.update', [{ key, receipt: { userJid: phoneJid, readTimestamp: timestamp } }])
  await reloaded
  await read.getByText('+' + phone, { exact: true }).waitFor()
  await message.locator('.chat-status-mark.is-read').waitFor()
  const played = info.locator('section').filter({ has: page.getByRole('heading', { name: 'Reproduzida', exact: true }) })
  assert.equal(await played.locator('time').getAttribute('datetime'), new Date(timestamp * 1000).toISOString())
  const historyBounds = await page.locator('.chat-conversation').boundingBox()
  const panelBounds = await info.boundingBox()
  assert.ok(panelBounds.x >= historyBounds.x + historyBounds.width - 1)
  await message.getByRole('button', { name: 'Reproduzida (pelo menos um participante)', exact: true }).waitFor()
  assert.deepEqual(errors, [])
})

test('Conversas • atualiza o horário de leitura de uma mensagem de uma página anterior', async t => {
  const { page, openChat, sockets, errors } = await setup(t)
  await openChat()
  const timestamp = Math.floor(Date.now() / 1000)
  const key = { remoteJid: phoneJid, id: 'old-receipt', fromMe: true }
  sockets.at(-1).ev.emit('messaging-history.set', { messages: [
    { key, messageTimestamp: timestamp - 60, status: 4, message: { conversation: 'Envio antigo' } },
    ...Array.from({ length: 51 }, (_, i) => ({
      key: { remoteJid: phoneJid, id: 'later-' + i, fromMe: true },
      messageTimestamp: timestamp - 51 + i, message: { conversation: 'Envio ' + i }
    }))
  ] })
  await page.locator('.chat-conversation-item').click()
  await page.locator('.chat-older').click()
  await page.locator('[data-id="old-receipt"] .chat-status-mark.is-read').waitFor()
  const trigger = page.locator('[data-id="old-receipt"]').getByRole('button', { name: 'Opções da mensagem' })
  await trigger.click()
  await page.getByRole('button', { name: 'Dados da mensagem' }).click()
  const info = page.getByRole('dialog', { name: 'Dados da mensagem' })
  await info.getByText('Envio antigo', { exact: true }).waitFor()
  const read = info.locator('section').filter({ has: page.getByRole('heading', { name: 'Lida', exact: true }) })
  await read.getByText('Horário indisponível').waitFor()
  sockets.at(-1).ev.emit('message-receipt.update', [{ key, receipt: { userJid: phoneJid, readTimestamp: timestamp } }])
  const time = read.locator('time')
  await time.waitFor()
  assert.equal(await time.getAttribute('datetime'), new Date(timestamp * 1000).toISOString())
  assert.equal(await time.innerText(), await page.evaluate(ts =>
    new Intl.DateTimeFormat('pt-PT', { dateStyle: 'medium', timeStyle: 'short' }).format(ts * 1000), timestamp))
  await page.keyboard.press('Escape')
  await info.waitFor({ state: 'hidden' })
  await trigger.and(page.locator(':focus')).waitFor()
  assert.deepEqual(errors, [])
})

test('Conversas • aguarda a reabertura para ler o próximo lote quando se muda de conversa', async t => {
  const { page, openChat, receive, sockets, reads, errors } = await setup(t)
  const groupJid = '120363012345678901@g.us'
  await openChat()
  receive('Outra conversa', 'group-message', { key: { remoteJid: groupJid, fromMe: true } })
  sockets.at(-1).ev.emit('messages.upsert', { type: 'notify', messages: Array.from({ length: 501 }, (_, i) => ({
    key: { remoteJid: phoneJid, id: 'read-visible-' + i, fromMe: false },
    messageTimestamp: Math.floor(Date.now() / 1000) - 501 + i,
    message: { conversation: 'Mensagem ' + i }, pushName: 'Maria'
  })) })
  const contact = page.locator('.chat-conversation-item').filter({ hasText: 'Maria' })
  const group = page.locator('.chat-conversation-item').filter({ hasText: 'Grupo ' + groupJid.split('@')[0] })
  await contact.locator('.chat-unread').getByText('501', { exact: true }).waitFor()
  const entered = Promise.withResolvers()
  const resume = Promise.withResolvers()
  const route = '**/api/chat/conversations/' + encodeURIComponent(phoneJid) + '/read'
  await page.route(route, async request => {
    const response = await request.fetch()
    entered.resolve()
    await resume.promise
    await request.fulfill({ response })
  }, { times: 1 })
  await contact.click()
  await entered.promise
  try {
    await group.click()
    await page.getByText('Outra conversa', { exact: true }).waitFor()
  } finally { resume.resolve() }
  await contact.locator('.chat-unread').getByText('1', { exact: true }).waitFor()
  assert.deepEqual(reads.map(keys => keys.length), [500])
  await contact.click()
  await contact.locator('.chat-unread').waitFor({ state: 'hidden' })
  assert.deepEqual(reads.map(keys => keys.length), [500, 1])
  assert.deepEqual(errors, [])
})

test('Conversas • disponibiliza as páginas mais antigas recebidas numa importação tardia', async t => {
  const { page, openChat, receive, sockets, errors } = await setup(t)
  await openChat()
  receive('Mensagem mais recente', 'recent')
  await page.locator('.chat-conversation-item').click()
  await page.locator('[data-id="recent"]').waitFor()
  assert.equal(await page.locator('.chat-older').count(), 0)
  sockets.at(-1).ev.emit('messaging-history.set', { messages: Array.from({ length: 60 }, (_, i) => ({
    key: { remoteJid: phoneJid, id: 'import-' + i, fromMe: false },
    messageTimestamp: 1700000000 + i, message: { conversation: 'Importada ' + i }
  })) })
  await page.locator('.chat-older').click()
  await page.locator('[data-id="import-0"]').waitFor({ state: 'attached' })
  assert.equal(await page.locator('.chat-message').count(), 61)
  assert.deepEqual(errors, [])
})

test('Conversas • uma falha de envio anterior não substitui o rascunho após regressar ao chat', async t => {
  const { page, openChat, receive, sent, errors } = await setup(t)
  await openChat()
  receive('Conversa para retomar', 'return-after-send')
  const conversation = page.locator('.chat-conversation-item').filter({ hasText: 'Conversa para retomar' })
  const composer = page.locator('.chat-composer textarea')
  await conversation.click()
  await page.locator('[data-id="return-after-send"]').waitFor()
  const started = Promise.withResolvers()
  const release = Promise.withResolvers()
  const responded = Promise.withResolvers()
  t.after(() => release.resolve())
  await page.evaluate(() => {
    const readJson = Response.prototype.json
    Response.prototype.json = async function () {
      const body = await readJson.call(this)
      if (this.status === 503 && this.url.endsWith('/messages')) {
        setTimeout(() => { window.previousSendHandled = true }, 0)
      }
      return body
    }
  })
  const path = '**/api/chat/conversations/*/messages'
  await page.route(path, async route => {
    if (route.request().method() !== 'POST') return route.fallback()
    started.resolve()
    await release.promise
    await route.fulfill({ status: 503, json: { submission: 'not_submitted' } })
    responded.resolve()
  })
  await composer.fill('Envio anterior')
  await composer.press('Enter')
  await started.promise
  assert.equal(await composer.isEditable(), false)
  assert.equal(await page.locator('.chat-attach').isDisabled(), true)
  await page.click('#send-link')
  await page.click('#chat-link')
  await conversation.click()
  await page.locator('[data-id="return-after-send"]').waitFor()
  await composer.fill('Rascunho novo')
  release.resolve()
  await responded.promise
  await page.waitForFunction(() => window.previousSendHandled)
  assert.equal(await composer.inputValue(), 'Rascunho novo')
  await page.unroute(path)
  await composer.press('Enter')
  await page.locator('[data-id="out-1"]').waitFor()
  assert.deepEqual(sent.map(entry => entry.content.text), ['Rascunho novo'])
  assert.deepEqual(errors, [])
})

test('Conversas • histórico atrasado respeita o foco da pesquisa', async t => {
  const { page, openChat, receive, errors } = await setup(t)
  await openChat()
  receive('Mensagem antes da pesquisa')
  const started = Promise.withResolvers()
  const release = Promise.withResolvers()
  await page.route('**/api/chat/conversations/*/messages?*', async route => {
    started.resolve()
    await release.promise
    await route.continue()
  })
  const search = page.locator('.chat-search input')
  try {
    await page.locator('.chat-conversation-item').click()
    await started.promise
    await search.focus()
    await search.fill('Maria')
  } finally { release.resolve() }
  await page.locator('.chat-message').filter({ hasText: 'Mensagem antes da pesquisa' }).waitFor()
  assert.equal(await search.evaluate(node => document.activeElement === node), true)
  assert.equal(await search.inputValue(), 'Maria')
  assert.deepEqual(errors, [])
})

test('Conversas • espera antes de repetir uma ativação de histórico indisponível', async t => {
  const { page, sockets, errors } = await setup(t)
  let attempts = 0
  await page.route('**/api/chat/activate', route => ++attempts === 1
    ? route.fulfill({ status: 503, json: { error: 'Indisponível' } })
    : route.continue())
  await page.waitForSelector('#new-message:enabled')
  const first = page.waitForResponse(response => response.url().endsWith('/api/chat/activate'))
  await page.click('#chat-link')
  assert.equal((await first).status(), 503)
  await page.waitForTimeout(600)
  assert.equal(attempts, 1)
  await page.waitForResponse(response => response.url().endsWith('/api/chat/activate') && response.ok())
  assert.equal(attempts, 2)
  for (let i = 0; i < 200 && sockets.length < 2; i++) await new Promise(resolve => setTimeout(resolve, 10))
  assert.equal(sockets.length, 2)
  sockets[1].open()
  sockets[1].ev.emit('messaging-history.status', { status: 'complete', syncType: 3 })
  await page.waitForFunction(() => {
    const status = document.querySelector('#chat-view')._chatStatus
    return status?.status === 'connected' && status.historyRequested && !status.syncing
  })
  assert.deepEqual(errors, [])
})

test('Conversas • uma edição recebida atualiza também uma página antiga já aberta', async t => {
  const { page, openChat, sockets, errors } = await setup(t)
  await openChat()
  const socket = sockets.at(-1)
  const now = Math.floor(Date.now() / 1000)
  socket.ev.emit('messages.upsert', {
    type: 'notify',
    messages: Array.from({ length: 55 }, (_, i) => ({
      key: { remoteJid: phoneJid, id: 'old-edit-' + i, fromMe: false },
      message: { conversation: 'Mensagem ' + i }, messageTimestamp: now - 60 + i
    }))
  })
  await page.locator('.chat-conversation-item').click()
  const old = page.locator('[data-id="old-edit-0"]')
  await page.locator('.chat-older:not(:disabled)').click()
  await old.getByText('Mensagem 0', { exact: true }).waitFor()
  socket.ev.emit('messages.update', [{
    key: { remoteJid: phoneJid, id: 'old-edit-0', fromMe: false },
    update: { message: { conversation: 'Mensagem antiga editada' } }
  }])
  await old.getByText('Mensagem antiga editada', { exact: true }).waitFor({ timeout: 3000 })
  socket.ev.emit('messages.delete', { keys: [{ remoteJid: phoneJid, id: 'old-edit-0', fromMe: false }] })
  await old.waitFor({ state: 'detached' })
  assert.equal(await page.locator('[data-id="old-edit-54"]').count(), 1)
  assert.deepEqual(errors, [])
})

for (const latency of [0, 575]) test(`Conversas • atualiza a lista durante eventos contínuos ${latency ? 'com respostas lentas' : 'em tempo real'}`, async t => {
  const { page, openChat, receive } = await setup(t)
  await openChat()
  receive('Primeiro evento para confirmar o fluxo', 'prime-sse')
  await page.locator('.chat-conversation-item').filter({ hasText: 'Primeiro evento para confirmar o fluxo' }).waitFor()
  const groupJid = '120363012345678901@g.us'
  let pending = 0, peak = 0
  if (latency) await page.route('**/api/chat/conversations', async route => {
    pending++
    peak = Math.max(peak, pending)
    try {
      const response = await route.fetch()
      await new Promise(resolve => setTimeout(resolve, latency))
      await route.fulfill({ response })
    } finally { pending-- }
  })
  let number = 0
  const timer = setInterval(() => {
    number++
    receive('Atividade contínua ' + number, 'live-burst-' + number, { key: { remoteJid: groupJid, participant: phoneJid } })
  }, 35)
  try {
    await page.locator('.chat-conversation-item').filter({ hasText: 'Atividade contínua' }).waitFor({ timeout: 2400 })
  } finally { clearInterval(timer) }
  if (latency) assert.equal(peak, 1)
})

test('Conversas • apresenta o erro específico da API e limpa a citação quando a mensagem é apagada', async t => {
  const { page, sockets, receive, openChat } = await setup(t)
  await openChat()
  receive('Mensagem citada', 'quote-delete')
  await page.locator('.chat-conversation-item').click()
  await page.waitForSelector('[data-id="quote-delete"]')
  await page.locator('[data-id="quote-delete"] .chat-message-toggle').click()
  await page.locator('#chat-message-menu').getByRole('button', { name: 'Responder' }).click()
  const preview = page.locator('.chat-quote-preview')
  await preview.waitFor()
  sockets.at(-1).ev.emit('messages.delete', { keys: [{ remoteJid: phoneJid, id: 'quote-delete' }] })
  await preview.waitFor({ state: 'hidden' })

  await page.route('**/api/chat/conversations/*/messages', route => {
    if (route.request().method() !== 'POST') return route.continue()
    return route.fulfill({ status: 404, contentType: 'application/json',
      body: JSON.stringify({ error: 'Mensagem indisponível.' }) })
  })
  const text = page.locator('.chat-composer textarea')
  await text.fill('Teste de erro')
  await text.press('Enter')
  const hint = page.locator('.chat-composer-hint')
  await hint.filter({ hasText: 'Mensagem indisponível.' }).waitFor()
  assert.equal(await hint.textContent(), 'Mensagem indisponível.')
})

async function trackMediaUrls(page) {
  await page.evaluate(() => {
    const create = URL.createObjectURL.bind(URL)
    const revoke = URL.revokeObjectURL.bind(URL)
    window.mediaTypes = new Map()
    URL.createObjectURL = blob => {
      const url = create(blob)
      window.mediaTypes.set(url, blob.type)
      return url
    }
    URL.revokeObjectURL = url => {
      revoke(url)
      window.mediaTypes.delete(url)
    }
  })
}

test('Conversas • uma foto que passa a visualização única fecha a ampliação e liberta a cópia normal', async t => {
  const { page, openChat, receive, errors } = await setup(t)
  await openChat()
  await trackMediaUrls(page)
  const photo = viewOnce => receive('', 'restricted', { message: {
    imageMessage: { mimetype: 'image/png', caption: 'Foto de teste', viewOnce }
  } })
  photo(false)
  await page.locator('.chat-conversation-item').click()
  const row = page.locator('.chat-history [data-id="restricted"]')
  await row.locator('.chat-media-button').click()
  await row.locator('.chat-media-expand').click()
  const dialog = page.locator('.chat-photo-dialog:not(.chat-view-once-dialog)')
  await dialog.waitFor()
  const url = await dialog.locator('img').getAttribute('src')
  assert.match(url, /^blob:/)
  assert.equal(await page.evaluate(url => window.mediaTypes.get(url), url), 'image/png')
  photo(true)
  await row.locator('.chat-view-once-button').waitFor({ state: 'attached' })
  assert.equal(await dialog.isVisible(), false)
  assert.equal(await page.evaluate(url => window.mediaTypes.has(url), url), false)
  await row.locator('.chat-view-once-button').click()
  await page.locator('.chat-view-once-dialog img').waitFor()
  assert.deepEqual(errors, [])
})

test('Conversas • o navegador conserva documentos SVG como ficheiros binários para download', async t => {
  const { page, openChat, receive, errors } = await setup(t)
  await openChat()
  await trackMediaUrls(page)
  receive('', 'document-svg', { message: { documentMessage: { mimetype: 'image/svg+xml', fileName: 'teste.svg' } } })
  await page.locator('.chat-conversation-item').click()
  const row = page.locator('.chat-history [data-id="document-svg"]')
  await row.locator('.chat-media-button').click()
  const link = row.locator('.chat-media-link')
  await link.waitFor()
  assert.equal(await link.getAttribute('download'), 'teste.svg')
  assert.equal(await link.evaluate(node => window.mediaTypes.get(node.href)), 'application/octet-stream')
  assert.deepEqual(errors, [])
})

test('Conversas • menu lateral por teclado e botão direito, fixação, leitura e limpeza local', async t => {
  const { page, token, openChat, receive, reads, modified, sockets, errors } = await setup(t)
  await openChat()
  receive('Primeira mensagem', 'menu-1')
  const row = page.locator('.chat-conversation-row').filter({ hasText: 'Maria' })
  const item = row.locator('.chat-conversation-item')
  const trigger = row.locator('.chat-list-toggle')
  const menu = page.locator('#chat-list-menu')
  const action = name => menu.getByRole('button', { name, exact: true })
  await item.focus()
  await page.keyboard.press('Tab')
  await trigger.and(page.locator(':focus')).waitFor()
  await page.keyboard.press('Enter')
  assert.deepEqual(await menu.locator('button').allTextContents(), [
    'Arquivar conversa', 'Fixar conversa', 'Marcar como lida', 'Adicionar aos favoritos', 'Limpar conversa'
  ])
  assert.equal(await menu.locator('hr + button').textContent(), 'Limpar conversa')
  await page.keyboard.press('Escape')
  await trigger.and(page.locator(':focus')).waitFor()
  await item.click({ button: 'right' })
  await menu.waitFor()
  await page.locator('.chat-search input').click()
  await menu.waitFor({ state: 'hidden' })
  assert.equal(await item.getAttribute('aria-current'), 'false')
  assert.deepEqual(reads, [])
  await item.hover()
  await trigger.click()
  await action('Fixar conversa').click()
  await row.locator('.chat-indicators .chat-menu-icon').waitFor()
  receive('Mais recente', 'menu-2', { key: { remoteJid: '351922345678@s.whatsapp.net' }, pushName: 'Ana' })
  await page.locator('.chat-conversation-item').nth(1).filter({ hasText: 'Ana' }).waitFor()
  await page.reload()
  await page.fill('#token', token)
  await page.click('#access button[type=submit]')
  await row.locator('.chat-indicators .chat-menu-icon').waitFor()
  assert.match(await page.locator('.chat-conversation-item').first().textContent(), /Maria/)
  await item.click({ button: 'right' })
  await action('Marcar como lida').click()
  await row.locator('.chat-unread').waitFor({ state: 'detached' })
  assert.equal(await item.getAttribute('aria-current'), 'false')
  assert.equal(reads.length, 1)
  await item.click()
  await page.locator('[data-id="menu-1"]').waitFor()
  await item.click({ button: 'right' })
  await action('Marcar como não lida').click()
  const dot = row.locator('.chat-unread:empty')
  await dot.waitFor()
  const refreshed = page.waitForResponse(r => r.url().includes('/messages?'))
  sockets.at(-1).ev.emit('chats.update', [{ id: phoneJid, name: 'Maria' }])
  await refreshed
  await dot.waitFor()
  await item.click()
  await dot.waitFor({ state: 'detached' })
  assert.equal(reads.length, 1)
  await item.click({ button: 'right' })
  const saved = page.waitForResponse(r => r.url().endsWith('/api/favorites') && r.ok())
  await action('Adicionar aos favoritos').click()
  await saved
  const dialog = page.locator('.chat-clear-dialog')
  for (const button of ['Cancelar', 'Limpar conversa']) {
    await item.click({ button: 'right' })
    await action('Remover dos favoritos').waitFor()
    await action('Limpar conversa').click()
    assert.equal(await dialog.locator('bdi').textContent(), 'Maria')
    await dialog.getByRole('button', { name: button }).click()
    await dialog.waitFor({ state: 'hidden' })
    if (button === 'Cancelar') await page.locator('[data-id="menu-1"]').waitFor()
  }
  await page.locator('.chat-history-empty').waitFor()
  assert.equal(await row.locator('.chat-conversation-preview').textContent(), '')
  await item.click({ button: 'right' })
  const removed = page.waitForResponse(r => r.url().endsWith('/api/favorites') && r.ok())
  await action('Remover dos favoritos').click()
  assert.deepEqual((await removed).request().postDataJSON(), { type: 'person', id: phone, favorite: false })
  await item.click({ button: 'right' })
  await action('Adicionar aos favoritos').waitFor()
  await action('Desafixar conversa').click()
  await row.locator('.chat-indicators .chat-menu-icon').waitFor({ state: 'detached' })
  assert.deepEqual(modified.map(({ modification }) => modification.pin ?? modification.markRead), [true, true, false, true, false])
  assert.deepEqual(errors, [])
})

test('Conversas • menu lateral de grupo no telemóvel em tema escuro, arquivo e falha de sincronização', async t => {
  const { page, openChat, receive, reads, sockets, errors, url, token } = await setup(t, { mobile: true })
  await openChat()
  await page.evaluate(() => { document.documentElement.dataset.theme = 'dark' })
  const remoteJid = '120363012345678901@g.us'
  receive('Grupo de teste', 'menu-group', { key: { remoteJid, participant: phoneJid } })
  const trigger = page.locator('.chat-list-toggle')
  const menu = page.locator('#chat-list-menu')
  await trigger.tap()
  const box = await menu.boundingBox()
  assert.ok(box.x >= 0 && box.x + box.width <= 360 && box.y >= 0 && box.y + box.height <= 720)
  const response = await page.request.put(url + '/api/favorites', {
    headers: { 'x-api-key': token }, data: { type: 'group', id: remoteJid, favorite: true }
  })
  assert.ok(response.ok())
  await menu.getByText('Remover dos favoritos').waitFor()
  await menu.getByText('Arquivar conversa', { exact: true }).tap()
  await page.locator('.chat-archive-entry').tap()
  await trigger.tap()
  await menu.getByText('Desarquivar conversa').tap()
  await page.locator('.chat-archive-back').tap()
  sockets.at(-1).chatModify = async () => { throw new Error('offline') }
  await trigger.tap()
  await menu.getByText('Fixar conversa').tap()
  await page.locator('.chat-list-notice').waitFor()
  await trigger.tap()
  await menu.getByText('Fixar conversa').waitFor()
  assert.equal(await page.locator('.chat-conversation-item').getAttribute('aria-current'), 'false')
  assert.deepEqual(reads, [])
  assert.deepEqual(errors, [])
})

test('Conversas • trocar de conta fecha a confirmação da barra lateral sem apagar mensagens', async t => {
  const { page, openChat, receive, wa, sockets, errors } = await setup(t)
  await openChat()
  receive('Primeira conta', 'first-account')
  const item = page.locator('.chat-conversation-item')
  await item.click({ button: 'right' })
  await page.locator('#chat-list-menu').getByText('Limpar conversa').click()
  const dialog = page.locator('.chat-clear-dialog')
  await dialog.waitFor()
  async function switchAccount(account) {
    await wa.logout()
    const before = sockets.length
    sockets.at(-1).open(account)
    // A ligação inicial é substituída para ativar a sincronização do histórico.
    for (let i = 0; i < 600 && sockets.length === before; i++) await new Promise(resolve => setTimeout(resolve, 10))
    assert.ok(sockets.length > before)
    sockets.at(-1).open(account)
    sockets.at(-1).ev.emit('messaging-history.status', { status: 'complete', syncType: 3 })
  }
  await switchAccount({ id: '222222222@s.whatsapp.net' })
  await dialog.waitFor({ state: 'hidden' })
  receive('Segunda conta', 'second-account')
  await item.filter({ hasText: 'Segunda conta' }).waitFor()
  assert.equal(await item.count(), 1)
  await switchAccount(me)
  await item.filter({ hasText: 'Primeira conta' }).waitFor()
  assert.deepEqual(errors, [])
})

test('Conversas • recuperar visibilidade com histórico indisponível não confirma leitura', async t => {
  const { page, openChat, receive, reads } = await setup(t)
  await openChat()
  receive('Ainda por ler', 'unseen')
  const history = '**/api/chat/conversations/*/messages?*'
  await page.route(history, route => route.fulfill({ status: 503, json: { error: 'Indisponível' } }))
  const item = page.locator('.chat-conversation-item')
  await item.click()
  await page.locator('.chat-composer-hint.is-error').waitFor()
  const status = page.waitForResponse(r => r.url().endsWith('/api/chat/status'))
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
  await status
  assert.deepEqual(reads, [])
  await page.unroute(history)
  await item.click()
  await page.locator('[data-id="unseen"]').waitFor()
  assert.equal(await page.locator('.chat-composer-hint.is-error').count(), 0)
  await page.locator('.chat-unread').waitFor({ state: 'detached' })
  assert.equal(reads.length, 1)
})

test('Conversas • agrupa por dia e apresenta horas no fuso escolhido no painel', async t => {
  const { page, openChat, sockets } = await setup(t, { timeZone: 'America/Sao_Paulo' })
  await openChat()
  sockets.at(-1).ev.emit('messages.upsert', { type: 'notify', messages: [0, 1].map(i => ({
    key: { remoteJid: phoneJid, id: 'midnight-' + i, fromMe: false },
    message: { conversation: 'Hora ' + i },
    messageTimestamp: Date.UTC(2025, 0, 16, 2, 59 + i) / 1000
  })) })
  await page.locator('.chat-conversation-item').click()
  await page.locator('[data-id="midnight-1"]').waitFor()
  assert.deepEqual(await page.locator('.chat-message time').allTextContents(), ['23:59', '00:00'])
  assert.equal(await page.locator('.chat-day').count(), 2)
})

test('Conversas • só remove a marca manual quando a conversa aberta fica visível', async t => {
  const { page, openChat, receive, modified, reads } = await setup(t)
  await openChat()
  receive('Abertura em segundo plano', 'background')
  const item = page.locator('.chat-conversation-item')
  await item.click({ button: 'right' })
  const menu = page.locator('#chat-list-menu')
  await menu.getByText('Marcar como lida').click()
  const badge = page.locator('.chat-unread')
  await badge.waitFor({ state: 'detached' })
  await item.click({ button: 'right' })
  await menu.getByText('Marcar como não lida').click()
  await badge.waitFor()
  await page.evaluate(() => Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' }))
  await item.click()
  await page.locator('[data-id="background"]').waitFor()
  assert.equal(modified.at(-1).modification.markRead, false)
  await page.evaluate(() => {
    delete document.visibilityState
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await badge.waitFor({ state: 'detached', timeout: 3500 })
  assert.equal(modified.at(-1).modification.markRead, true)
  assert.equal(reads.length, 1)
})
