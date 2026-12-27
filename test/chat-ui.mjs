import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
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

async function setup(t, { mobile = false, path = '/' } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'whatsapp-chat-ui-'))
  const sockets = []
  const sent = []
  const reads = []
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
      async sendMessage(jid, content, opts) {
        sent.push({ jid, content, opts })
        return { key: { id: 'out-' + sent.length, remoteJid: jid, fromMe: true }, message: { conversation: content.text } }
      },
      async readMessages(keys) { reads.push(keys) },
      async sendPresenceUpdate() {},
      async downloadMediaMessage() { return png },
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
      : { viewport: { width: 1280, height: 800 } }), locale: 'pt-PT'
  })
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
    await page.waitForFunction(() => document.querySelector('.chat-status')?.textContent === 'Conectado')
  }
  const receive = (text, id = 'm' + Date.now(), extra = {}) => sockets.at(-1).ev.emit('messages.upsert', {
    type: 'notify', messages: [{
      key: { remoteJid: phoneJid, id, fromMe: false, ...(extra.key || {}) },
      message: extra.message || { conversation: text }, messageTimestamp: Math.floor(Date.now() / 1000),
      pushName: 'Maria', status: 4
    }]
  })
  return { page, url, token, sockets, sent, reads, receive, openChat, errors }
}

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
  await page.click('.chat-message:not(.is-me) .chat-reply-button')
  await page.waitForSelector('.chat-quote-preview:not([hidden])')
  await page.fill('.chat-composer textarea', 'Resposta de teste')
  await page.press('.chat-composer textarea', 'Enter')
  await page.waitForSelector('.chat-message.is-me')
  assert.equal(sent.length, 1)
  assert.equal(sent[0].content.text, 'Resposta de teste')
  assert.equal(sent[0].opts.quoted.key.id, 'm1')

  receive('', 'unsupported1', { message: { pollCreationMessage: { name: 'Votação' } } })

  // Multimédia é descarregada apenas quando pedida.
  receive('', 'img1', { message: { imageMessage: { mimetype: 'image/png', caption: 'Foto' } } })
  await page.waitForSelector('.chat-media-button')
  assert.equal(await page.locator('[data-id="unsupported1"]').count(), 0)
  assert.equal(await page.locator('.chat-media-image').count(), 0)
  await page.click('.chat-media-button')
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

test('Conversas • opção persistente carrega figurinhas, imagens, vídeos e documentos automaticamente', async t => {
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
  receive('', 'image', { message: { imageMessage: { mimetype: 'image/png' } } })
  receive('', 'sticker', { message: { stickerMessage: { mimetype: 'image/webp' } } })
  receive('', 'video', { message: { videoMessage: { mimetype: 'video/mp4' } } })
  receive('', 'audio', { message: { audioMessage: { mimetype: 'audio/ogg' } } })
  receive('', 'document', { message: { documentMessage: { mimetype: 'application/pdf', fileName: 'teste.pdf' } } })
  await page.waitForSelector('.chat-conversation-item')
  assert.deepEqual(requests, [])
  await page.click('.chat-conversation-item')
  await page.waitForSelector('[data-id="image"] .chat-media-image')
  await page.waitForSelector('[data-id="sticker"] .chat-media-sticker')
  await page.waitForSelector('[data-id="video"] .chat-media-video')
  await page.waitForSelector('[data-id="audio"] .chat-media-button')
  const documentLink = page.locator('[data-id="document"] .chat-media-link')
  await documentLink.waitFor()
  assert.deepEqual(requests.sort(), ['document', 'image', 'sticker', 'video'])
  const download = page.waitForEvent('download')
  await documentLink.click()
  assert.equal((await download).suggestedFilename(), 'teste.pdf')

  await page.click('#send-link')
  await page.click('#settings')
  await preference.uncheck()
  await page.click('#settings-back')
  await page.click('#chat-link')
  await page.click('.chat-conversation-item')
  await page.waitForSelector('[data-id="document"] .chat-media-button:enabled')
  const request = page.waitForRequest(request => new URL(request.url()).searchParams.get('id') === 'document')
  await page.click('[data-id="document"] .chat-media-button')
  await request
  await documentLink.waitFor()
  assert.deepEqual(requests, ['document', 'image', 'sticker', 'video', 'document'])
  assert.deepEqual(errors, [])
})

test('Conversas • mostra a foto na lista e no cabeçalho e mantém iniciais quando indisponível', async t => {
  const { page, url, token, sockets, receive, openChat } = await setup(t)
  await openChat()
  const avatarUrl = 'https://pps.whatsapp.net/test-avatar.png'
  const groupJid = '12345@g.us'
  const lookups = []
  sockets.at(-1).profilePictureUrl = async (jid, type) => {
    lookups.push(jid)
    assert.equal(type, 'preview')
    return jid === phoneJid ? avatarUrl : undefined
  }
  const realFetch = globalThis.fetch
  t.mock.method(globalThis, 'fetch', (input, options) => {
    if (String(input) !== avatarUrl) return realFetch(input, options)
    return Promise.resolve(new Response(png, { headers: { 'Content-Type': 'image/png' } }))
  })

  const endpoint = jid => url + '/api/chat/conversations/' + encodeURIComponent(jid) + '/avatar'
  assert.equal((await fetch(endpoint(phoneJid))).status, 401)
  assert.equal((await fetch(endpoint(phoneJid), { headers: { Authorization: 'Bearer ' + token } })).status, 404)
  const unavailable = page.waitForResponse(response => response.url() === endpoint(groupJid) && response.status() === 404)
  receive('Olá', 'avatar-person')
  receive('Mensagem de grupo', 'avatar-group', { key: { remoteJid: groupJid, participant: phoneJid } })

  const person = page.locator('.chat-conversation-item').filter({ hasText: 'Olá' })
  await person.locator('.chat-avatar-image').waitFor()
  await person.click()
  await page.waitForSelector('.chat-conversation-head .chat-avatar-image')
  assert.equal(lookups.filter(jid => jid === phoneJid).length, 1)

  const group = page.locator('.chat-conversation-item').filter({ hasText: 'Mensagem de grupo' })
  await group.locator('.chat-avatar.is-group').waitFor()
  await unavailable
  await group.click()
  assert.match(await page.locator('.chat-conversation-head .chat-avatar.is-group').innerText(), /\S/)
  assert.equal(await page.locator('.chat-conversation-head .chat-avatar-image').count(), 0)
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
  const overflow = await page.evaluate(() => [document.documentElement, ...document.querySelectorAll('.chat-shell')]
    .some(element => element.scrollWidth > element.clientWidth))
  assert.equal(overflow, false)
  await page.click('.chat-back')
  assert.equal(await page.locator('.chat-sidebar').isVisible(), true)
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
    return {
      top: history.scrollTop, height: history.clientHeight, scrollHeight: history.scrollHeight,
      atBottom: history.scrollTop + history.clientHeight >= history.scrollHeight - 2,
      composerVisible: composer.top >= shell.top && composer.bottom <= shell.bottom + 1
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
  assert.deepEqual(errors, [])
})

test('Conversas • nova conversa por número abre chat vazio e permite enviar a primeira mensagem', async t => {
  const { page, sent, openChat, errors } = await setup(t)
  await openChat()
  assert.equal(await page.locator('.chat-new').innerText(), '＋')
  assert.equal(await page.locator('.chat-refresh').innerText(), '↻')
  await page.click('.chat-new')
  await page.waitForSelector('.chat-new-backdrop:not([hidden])')
  await page.fill('.chat-new-search input', '+' + phone)
  await page.waitForSelector('.chat-new-item.is-manual')
  await page.click('.chat-new-item.is-manual')
  await page.waitForSelector('.chat-history-empty')
  assert.match(await page.locator('.chat-history-empty').innerText(), /Sem mensagens nesta conversa/)
  assert.match(await page.locator('.chat-conversation-title h2').innerText(), /351912345678/)
  assert.equal(await page.locator('.chat-conversation-item[aria-current="true"]').count(), 1)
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
