// Copyright (c) 2026 https://github.com/danielgarciabsb
import test from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import sharp from 'sharp'
import { chromium } from 'playwright'
import { EventEmitter } from 'node:events'
import { settings } from '../dist/config.js'
import { buildApp } from '../dist/api.js'
import { ApiError } from '../dist/whatsapp.js'

const phone = '351912345678'
const group = { id: '120363012345678901@g.us', name: 'Projeto <teste>', canSend: true }

const testWindow = () => {
  const base = settings()
  return { ...base, sendWindow: { ...base.sendWindow, enabled: false } }
}

async function setup(t, mobile = false, config = {}, locale = 'pt-PT', firstTab = 'people', httpCredentials, saveApiToken) {
  const token = randomBytes(32).toString('hex')
  const sent = []
  const wa = {
    session: new EventEmitter(),
    status: 'connected', sessionId: 'session-A', owner: 'A',
    async prepare(to, text) {
      const recipientName = to === group.id ? group.name : this.contacts().find(contact => contact.phone === to)?.name
      return Object.assign((message = text, images) => this.send(to, message, images), { recipientName })
    },
    account() { return { owner: this.owner, sessionId: this.sessionId, signal: new AbortController().signal } },
    getStatus() { return { status: this.status, sessionId: this.sessionId, paired: true, qrAvailable: false } },
    contacts() { return [{ name: 'João <Teste>', phone }, { name: 'Ana', phone: '351900000000' }] },
    groups() { return [group, { id: '12345@g.us', name: 'Avisos', canSend: false }] },
    isDirectoryTarget(owner, jid) {
      return owner === this.owner && (jid === phone + '@s.whatsapp.net' || jid === group.id)
    },
    async chatAvatar() {
      const buffer = await sharp({ create: { width: 8, height: 8, channels: 3, background: '#008457' } }).png().toBuffer()
      return { buffer, mime: 'image/png' }
    },
    async send(to, message, images = []) {
      sent.push({ to, message, ...(images.length > 1 ? { images } : images.length ? { image: images[0] } : {}) })
      return { id: 'msg-' + sent.length }
    }
  }
  const app = await buildApp(wa, token, ':memory:', { ...testWindow(), duplicateWindow: 0, interval: 0, ...config }, false, ':memory:', saveApiToken)
  const url = await app.listen({ port: 0, host: '127.0.0.1' })
  let browser
  t.after(async () => {
    try { await browser?.close() } finally { await app.close() }
  })
  browser = await chromium.launch()
  const page = await browser.newPage({
    ...(mobile
      ? { viewport: { width: 360, height: 640 }, isMobile: true, hasTouch: true }
      : { viewport: { width: 1280, height: 800 } }),
    ...(locale ? { locale } : {}),
    httpCredentials
  })
  page.setDefaultTimeout(8000)
  await page.goto(url)
  const nativeDialogs = []
  page.on('dialog', dialog => {
    nativeDialogs.push(dialog.type())
    return dialog.dismiss()
  })
  t.after(() => assert.deepEqual(nativeDialogs, []))
  await page.fill('#token', token)
  await page.click('#access button[type=submit]')
  await page.waitForSelector('#new-message:enabled')
  if (firstTab === 'people') await page.click('#people-tab')
  return { page, wa, sent, token }
}

async function clickOutside(page, mobile) {
  if (mobile) await page.touchscreen.tap(4, 4)
  else await page.mouse.click(4, 4)
}

async function checkWidth(page) {
  assert.ok(await page.evaluate(() => [document.documentElement, ...document.querySelectorAll('dialog[open]')]
    .every(element => element.scrollWidth <= element.clientWidth)))
}

async function checkSendSuccess(page) {
  const notice = page.locator('.send-success')
  assert.equal(await notice.innerText(), 'Mensagem enviada')
  assert.ok(await notice.locator('svg').isVisible())
  assert.ok(await notice.evaluate(node => {
    const rect = node.getBoundingClientRect()
    return Math.abs(rect.left + rect.width / 2 - innerWidth / 2) < 1 &&
      Math.abs(rect.top + rect.height / 2 - innerHeight / 2) < 1 &&
      getComputedStyle(node).pointerEvents === 'none'
  }))
}

async function trackActionSounds(page) {
  await page.evaluate(() => {
    window.sounds = []
    const start = OscillatorNode.prototype.start
    const stop = OscillatorNode.prototype.stop
    OscillatorNode.prototype.start = function (when = this.context.currentTime) {
      const sound = {}
      window.sounds.push(sound)
      this.onended = () => { sound.ended = true }
      this.stop = end => {
        sound.duration = end - when
        stop.call(this, end)
      }
      start.call(this, when)
    }
  })
}

test('som de envio • toca uma vez após confirmação e fica em silêncio em caso de erro', async t => {
  const { page, wa } = await setup(t)
  await trackActionSounds(page)
  await page.click('#contacts .primary')
  const gate = Promise.withResolvers()
  t.after(() => gate.resolve())
  wa.send = () => gate.promise
  await page.fill('#message', 'Olá')
  await page.click('#send')
  assert.equal(await page.evaluate(() => window.sounds.length), 0)
  gate.resolve({ id: 'confirmada' })
  await page.waitForSelector('#receipt:text("confirmada")')
  await page.waitForFunction(() => window.sounds.length > 0)
  assert.equal(await page.evaluate(() => window.sounds.length), 1)
  await page.waitForFunction(() => window.sounds[0].ended)
  assert.ok(await page.evaluate(() => window.sounds[0].duration > 0 && window.sounds[0].duration < 0.25))
  wa.prepare = async () => { throw new ApiError(400, 'Erro de envio.') }
  await page.fill('#message', 'Outra')
  await page.click('#send')
  await page.waitForSelector('#send-error')
  assert.equal(await page.evaluate(() => window.sounds.length), 1)
})

test('editor • bloqueia durante o envio e até dois segundos após a confirmação', async t => {
  const { page } = await setup(t)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.click('#contacts .primary')
  const field = page.locator('#message')
  await field.fill('Teste')
  const color = () => field.evaluate(node => getComputedStyle(node).color)
  const original = await color()
  const gate = Promise.withResolvers()
  await page.route('**/api/messages/send', route => gate.resolve(route))
  const now = Date.now()
  await page.clock.install({ time: now })
  await page.clock.pauseAt(now + 1000)
  await page.click('#send')
  await page.clock.fastForward(4000)
  assert.ok(!await field.isEditable())
  assert.notEqual(await color(), original)
  await (await gate.promise).fulfill({ status: 202, json: { id: 'confirmada' } })
  await page.waitForSelector('#receipt:text("confirmada")')
  assert.ok(!await field.isEditable())
  assert.equal(await field.inputValue(), 'Teste')
  assert.notEqual(await color(), original)
  assert.ok(await page.isEnabled('#cancel'))
  await page.clock.fastForward(1999)
  assert.ok(!await field.isEditable())
  assert.ok(await page.isDisabled('#choose-template'))
  assert.ok(await page.isDisabled('#insert-placeholder'))
  assert.ok(await page.isDisabled('#emoji-toggle'))
  await page.keyboard.type('x')
  assert.equal(await field.inputValue(), 'Teste')
  assert.equal(await page.textContent('#counter'), '5 / 4096')
  assert.equal(await page.textContent('#preview-content'), 'Teste')
  await page.clock.fastForward(1)
  assert.ok(await field.isEditable())
  assert.equal(await field.inputValue(), '')
  assert.equal(await page.textContent('#counter'), '0 / 4096')
  assert.ok(await page.isHidden('#message-preview'))
  assert.equal(await color(), original)
  assert.ok(await page.isEnabled('#emoji-toggle'))
  await page.keyboard.type('Nova')
  assert.equal(await field.inputValue(), 'Nova')
})

test('editor • a limpeza após o envio preserva um novo rascunho na biblioteca', async t => {
  const { page } = await setup(t)
  await page.click('#contacts .primary')
  await page.fill('#message', 'Enviada')
  const now = Date.now()
  await page.clock.install({ time: now })
  await page.clock.pauseAt(now + 1000)
  await page.click('#send')
  await page.waitForSelector('#receipt:text("msg-1")')
  await page.click('#cancel')
  await page.click('[href="/templates"]')
  await page.click('#library-create')
  await page.fill('#message', 'Novo rascunho')
  await page.clock.fastForward(2000)
  assert.equal(await page.inputValue('#message'), 'Novo rascunho')
})

test('computador • valida o número e o texto, submete uma única vez e mostra o ID', async t => {
  const { page, wa, sent } = await setup(t)
  await checkWidth(page)
  await page.click('#new-message')
  await page.fill('#message', 'Olá')
  for (const invalid of ['', '1234567', '012345678', '1234567890123456', group.id]) {
    await page.fill('#target-search', invalid)
    assert.ok(await page.isDisabled('#send'))
  }
  await page.fill('#target-search', '+351 abc (912) 345-678 xyz')
  assert.ok(await page.isDisabled('#send'))
  await page.fill('#target-search', '+351 (912) 345-678')
  assert.ok(await page.isEnabled('#send'))
  await page.fill('#message', '  \n')
  assert.ok(await page.isDisabled('#send'))
  const message = '😀' + 'x'.repeat(4095)
  await page.fill('#message', message + 'x')
  assert.equal(await page.inputValue('#message'), message)
  assert.equal(await page.textContent('#counter'), '4096 / 4096')
  assert.match(await page.textContent('#send-error'), /limitado/)
  const pending = Promise.withResolvers()
  t.after(() => pending.resolve())
  const send = wa.send
  wa.send = async (...args) => {
    await pending.promise
    return send(...args)
  }
  await page.click('#send')
  await page.evaluate(() => document.querySelector('#message-form').requestSubmit())
  await clickOutside(page, false)
  assert.ok(await page.isVisible('#composer'))
  await page.keyboard.press('Escape')
  assert.ok(await page.isVisible('#composer'))
  assert.ok(await page.isDisabled('#send'))
  assert.ok(await page.isHidden('.send-success'))
  pending.resolve()
  await page.waitForSelector('#receipt:text("msg-1")')
  assert.equal(await page.textContent('#receipt'), 'Mensagem enviada · ID msg-1')
  const success = page.locator('#composer .send-success')
  await checkSendSuccess(page)
  assert.ok(await success.evaluate(node => node.getAnimations().length > 0))
  assert.equal(await page.inputValue('#target-search'), '+351 (912) 345-678')
  assert.deepEqual(sent, [{ to: phone, message }])
  await page.fill('#message', 'Segunda mensagem')
  await page.click('#send')
  await page.waitForSelector('#receipt:text("msg-2")')
  assert.ok(await success.isVisible())
  await success.waitFor({ state: 'hidden', timeout: 3000 })
  assert.match(await page.textContent('#receipt'), /msg-2/)
  assert.deepEqual(sent[1], { to: phone, message: 'Segunda mensagem' })
  await page.click('#cancel')
  await page.focus('#people-tab')
  await page.keyboard.press('ArrowRight')
  assert.ok(await page.isVisible('#group-list'))
  assert.ok(await page.isHidden('#people'))
  await page.keyboard.press('ArrowLeft')
  await page.click('#new-message')
  assert.equal(await page.inputValue('#message'), '')
  assert.equal(await page.inputValue('#target-search'), '')
  await page.click('#cancel')
})

test('telemóvel • envia para o grupo selecionado e respeita as permissões', async t => {
  const { page, wa, sent } = await setup(t, true)
  await checkWidth(page)
  await page.tap('#groups-tab')
  await page.waitForSelector('#groups li')
  await checkWidth(page)
  const blocked = page.locator('#groups li:last-child .primary')
  assert.ok(await blocked.isDisabled())
  assert.equal(await blocked.textContent(), 'Sem permissão')
  assert.equal(await blocked.evaluate(button => getComputedStyle(button).backgroundColor), 'rgb(229, 229, 229)')
  assert.equal(await page.textContent('#groups li:first-child .primary'), 'Enviar mensagem')
  await page.tap('#groups li:first-child .primary')
  await checkWidth(page)
  assert.equal(await page.textContent('#recipient strong'), group.name)
  assert.equal(await page.textContent('#recipient code'), group.id)
  assert.ok(await page.isHidden('#target-search'))
  const message = 'Olá!\nBom dia.'
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.fill('#message', message)
  await page.tap('#send')
  await page.waitForSelector('#receipt:text("msg-1")')
  await checkSendSuccess(page)
  assert.equal(await page.locator('.send-success').evaluate(node => node.getAnimations({ subtree: true }).length), 0)
  assert.ok(await page.isVisible('#message:focus'))
  assert.equal(await page.inputValue('#message'), message)
  assert.equal(await page.textContent('#counter'), message.length + ' / 4096')
  assert.ok(await page.isDisabled('#send'))
  await page.fill('#message', 'Até logo!')
  await page.tap('#send')
  await page.waitForSelector('#receipt:text("msg-2")')
  assert.deepEqual(sent, [{ to: group.id, message }, { to: group.id, message: 'Até logo!' }])
  wa.prepare = async () => { throw new ApiError(403, 'Grupo inacessível.') }
  await page.fill('#message', message)
  await page.tap('#send')
  await page.waitForSelector('#send-error')
  assert.ok(await page.isHidden('.send-success'))
  assert.equal(await page.textContent('#receipt'), '')
  assert.equal(await page.textContent('#send-error'), 'Grupo inacessível.')
  assert.ok(await page.isEditable('#message'))
  assert.equal(await page.inputValue('#message'), message)
  assert.ok(await page.isDisabled('#send'))
  await page.tap('#cancel')
  assert.ok(await page.isDisabled('#groups li:first-child .primary'))
  assert.equal(await page.textContent('#groups li:first-child .primary'), 'Sem permissão')
  await page.tap('#reload')
  await page.waitForSelector('#groups li:first-child .primary:enabled')
})

test('mostra o QR e os links de configuração e documentação enquanto aguarda associação', async t => {
  const { page, wa } = await setup(t)
  let paired = false
  wa.status = 'disconnected'
  wa.getStatus = () => ({
    status: wa.status, sessionId: paired ? wa.sessionId : null, paired, qrAvailable: !paired
  })
  await page.route('**/api/qrcode', route => route.fulfill({
    json: { qrcode: 'data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg" width="32" height="32"/%3E' }
  }))
  await page.waitForSelector('#qr:visible')
  assert.ok(await page.isHidden('#activity-error'))
  for (const selector of ['#chat-link', '#library-links a[href="/templates"]', '#new-message', '#queues-tab', '#queues']) {
    assert.ok(await page.isHidden(selector), selector)
  }
  await page.click('#library-links a[href="/placeholders"]')
  assert.equal(await page.locator('#automatic-list li').count(), 13)
  assert.ok(await page.isDisabled('#library-create'))
  await page.fill('#library-search', '{firstname}')
  assert.deepEqual(await page.locator('#automatic-list strong').allTextContents(), ['{primeironome}'])
  assert.match(await page.locator('#automatic-list li').innerText(), /João/)
  await page.click('#settings-back')
  await page.waitForSelector('#qr:visible')
  await page.click('#settings')
  await page.waitForSelector('#settings-page:visible')
  await page.click('#docs-link')
  await page.waitForSelector('#docs:visible')
  await page.goBack()
  await page.waitForSelector('#settings-page:visible')
  await page.click('#settings-back')
  await page.waitForSelector('#qr:visible')

  paired = true
  wa.status = 'connected'
  await page.waitForSelector('#new-message:enabled')
  assert.ok(await page.isVisible('#chat-link'))
  assert.ok(await page.isVisible('#queues-tab'))
  assert.ok(await page.isHidden('#pairing'))
})

for (const [platform, width, locale] of [['desktop', 1440, 'pt-PT'], ['móvel', 320, 'pt-PT'], ['RTL', 320, 'ar']]) {
  test(`painel offline • mostra aviso, atualiza e recupera o rascunho em ${platform}`, async t => {
    const { page, wa, sent } = await setup(t, width === 320, {}, locale)
    await page.setViewportSize({ width, height: 640 })
    if (locale === 'ar') assert.equal(await page.locator('html').getAttribute('dir'), 'rtl')
    await page.click('#new-message')
    await page.fill('#target-search', phone)
    await page.fill('#message', 'Rascunho da mesma conta')
    await saveFullpageDraft(page)

    wa.status = 'disconnected'
    await page.waitForSelector('body[data-whatsapp-offline]', { state: 'attached' })
    const notice = page.locator('#activity-error')
    assert.ok(await notice.isVisible())
    assert.match(await notice.locator('[role=status]').innerText(), locale === 'ar' ? /غير متوفر مؤقتاً/ : /WhatsApp temporariamente indisponível/)
    for (const selector of ['#pairing', '#new-message', '#queues-tab', '#draft-recovery']) {
      assert.ok(await page.isHidden(selector), selector)
    }
    await checkWidth(page)

    const refresh = page.locator('#activity-retry')
    wa.status = 'reconnecting'
    const getStatus = wa.getStatus
    wa.getStatus = () => ({ ...getStatus.call(wa), paired: wa.status !== 'reconnecting' })
    const reconnecting = page.waitForResponse('**/api/status')
    await refresh.click()
    assert.equal((await (await reconnecting).json()).status, 'reconnecting')
    assert.ok(await notice.isVisible())
    assert.ok(await page.isHidden('#pairing'))
    await checkWidth(page)
    wa.status = 'connected'
    await refresh.click()
    await page.waitForSelector('#new-message:enabled')
    await notice.waitFor({ state: 'hidden' })
    await page.click('#draft-resume')
    assert.equal(await page.inputValue('#message'), 'Rascunho da mesma conta')
    assert.equal(await page.inputValue('#target-search'), phone)
    assert.deepEqual(sent, [])
  })
}

test('preserva o texto após erros e bloqueia o envio se a ligação cair', async t => {
  const { page, wa, sent } = await setup(t)
  await page.click('#new-message')
  await page.fill('#target-search', phone)
  await page.fill('#message', 'Rascunho')
  wa.prepare = async () => { throw new ApiError(404, 'Número não registado.') }
  await page.click('#send')
  await page.waitForSelector('#send-error')
  assert.equal(await page.textContent('#send-error'), 'Número não registado.')
  assert.equal(await page.inputValue('#message'), 'Rascunho')
  await page.route('**/api/messages/send', route => route.abort())
  await page.click('#send')
  await page.waitForSelector('#send-error')
  assert.match(await page.textContent('#send-error'), /contactar o servidor/)
  assert.equal(await page.inputValue('#target-search'), phone)
  wa.status = 'disconnected'
  await page.waitForSelector('#send-unavailable')
  assert.ok(await page.isDisabled('#new-message'))
  assert.ok(await page.isDisabled('#send'))
  assert.equal(await page.inputValue('#message'), 'Rascunho')
  wa.status = 'connected'
  await page.waitForSelector('#send:enabled')
  assert.equal(await page.inputValue('#message'), 'Rascunho')
  assert.deepEqual(sent, [])
})

test('diretório • mostra fotos sem histórico e iniciais quando a foto está indisponível', async t => {
  const { page } = await setup(t, true)
  for (const [list, initials] of [['contacts', 'AN'], ['groups', 'AV']]) {
    if (list === 'groups') await page.tap('#groups-tab')
    const photo = page.locator('#' + list + ' li:first-child .chat-avatar img')
    await photo.waitFor()
    assert.equal(await photo.evaluate(img => img.naturalWidth), 8)
    assert.equal(await page.textContent('#' + list + ' li:last-child .chat-avatar'), initials)
    await checkWidth(page)
  }
})

test('pesquisa contactos por nome e número e envia para a pessoa selecionada', async t => {
  const { page, sent, wa } = await setup(t, true)
  await page.waitForSelector('#contacts li')
  await checkWidth(page)
  await page.fill('#contact-filter', 'joao')
  assert.equal(await page.textContent('#contacts strong'), 'João <Teste>')
  await page.fill('#contact-filter', '+351 912')
  assert.equal(await page.locator('#contacts li').count(), 1)
  await page.tap('#contacts button.primary')
  assert.equal(await page.textContent('#recipient code'), phone)
  assert.ok(await page.isHidden('#target-search'))
  await page.fill('#message', 'Olá')
  await page.tap('#send')
  await page.waitForSelector('#receipt:text("msg-1")')
  assert.deepEqual(sent, [{ to: phone, message: 'Olá' }])
  await page.tap('#cancel')
  wa.contacts = () => []
  await page.tap('#contact-reload')
  await page.waitForSelector('#contact-empty')
  assert.equal(await page.locator('#contacts li').count(), 0)
  assert.ok(await page.isEnabled('#new-message'))
})

for (const mobile of [false, true]) {
  test('Modais • clique no fundo fecha apenas o modal ativo ' + (mobile ? 'no telemóvel' : 'no computador'), async t => {
    const { page } = await setup(t, mobile)
    await page.click('#new-message')
    await page.locator('#notice').evaluate(dialog => dialog.showModal())
    await clickOutside(page, mobile)
    assert.ok(await page.isHidden('#notice'))
    assert.ok(await page.isVisible('#composer'))
    await page.locator('#composer').click({ position: { x: 12, y: 12 } })
    assert.ok(await page.isVisible('#composer'))
    await clickOutside(page, mobile)
    assert.ok(await page.isHidden('#composer'))
    await page.click('#channels-tab')
    await page.click('#new-channel')
    await clickOutside(page, mobile)
    assert.ok(await page.isHidden('#editor'))
  })

  test('Canal • destinatários na lista e no modal ' + (mobile ? 'no telemóvel' : 'no computador'), async t => {
    const { page, token } = await setup(t, mobile)
    const recipients = [phone, group.id, '351911111111', '351922222222']
    for (const total of [3, 4]) {
      const response = await page.request.post(new URL('/api/channels', page.url()).href,
        { headers: { 'x-api-key': token }, data: { name: 'Equipa ' + total, recipients: recipients.slice(0, total) } })
      assert.ok(response.ok())
    }
    await page.click('#channels-tab')
    const button = page.locator('#channels .history-recipients-button')
    await button.waitFor()
    assert.equal(await page.locator('#channels .history-targets span').count(), 3)
    assert.equal(await page.locator('#channels code, #channels button:text("Copiar ID")').count(), 0)
    await checkWidth(page)
    await button.click()
    await page.waitForSelector('#history-recipients[open]')
    const labels = await page.locator('#history-recipients-list span').allTextContents()
    assert.equal(labels.length, 4)
    recipients.forEach((id, index) => assert.ok(labels[index].includes(id)))
    await page.keyboard.press('Escape')
    await page.waitForSelector('#history-recipients', { state: 'hidden' })
  })

  test('Canal • criar, editar, enviar e consultar histórico ' + (mobile ? 'no telemóvel' : 'no computador'), async t => {
    const { page, wa, sent } = await setup(t, mobile)
    await page.click('#channels-tab')
    await page.click('#new-channel')
    await page.fill('#channel-name', 'Equipa')
    await page.click('#save-channel')
    await page.waitForSelector('#edit-error')
    await page.waitForSelector('#choices label:nth-child(4)')
    const names = await page.locator('#choices label').allTextContents()
    assert.deepEqual(names.map(text => text.split(' · ')[0]), ['Avisos', group.name, 'Ana', 'João <Teste>'])
    await page.fill('#search-target', 'João')
    assert.equal(await page.locator('#choices .recipient-type').count(), 0)
    await page.click('#choices input')
    await page.fill('#search-target', 'Projeto')
    await page.waitForSelector('#choices .recipient-type:text("Grupo")')
    await page.click('#choices input')
    await page.fill('#manual', '351911111111')
    await page.click('#add-phone')
    await checkWidth(page)
    await page.click('#save-channel')
    await page.click('#channels button:text("Editar")')
    assert.deepEqual(await page.locator('#chosen .recipient-type').allTextContents(), ['Grupo'])
    assert.equal(await page.locator('#chosen input').count(), 3)
    await page.click('#chosen label:text("351911111111")')
    await page.click('#save-channel')
    await page.waitForSelector('#channels small:text("2 destinatários")')
    await checkWidth(page)
    await page.click('#channels .primary')
    const gate = Promise.withResolvers()
    t.after(() => gate.resolve())
    const submit = wa.send
    wa.send = async (to, text) => {
      if (to === group.id) await gate.promise
      return submit(to, text)
    }
    await page.fill('#message', 'Teste')
    await page.click('#send')
    await page.waitForSelector('#progress:text("1 / 2")')
    assert.ok(await page.isHidden('.send-success'))
    gate.resolve()
    await page.waitForSelector('#progress:text("Enviada")')
    assert.ok(await page.isVisible('#reports .send-success'))
    assert.deepEqual(sent.map(s => s.to), [phone, group.id])
    await checkWidth(page)
    await page.click('#all-sends')
    assert.equal(await page.textContent('#results button .report-message'), 'Teste')
    await page.click('#results button')
    await page.waitForSelector('#results .message-id code:text("msg-2")')
    assert.ok(await page.isHidden('.send-success'))
    assert.equal(await page.textContent('#results > .report-message'), 'Teste')
    await clickOutside(page, mobile)
    assert.ok(await page.isHidden('#reports'))
    for (const cancel of ['button', 'escape', 'outside']) {
      await page.click('#channels button:text("Excluir")')
      await page.waitForSelector('#confirmation[open]')
      assert.match(await page.textContent('#confirmation-description'), /Equipa.*histórico/)
      assert.ok(await page.isVisible('#confirmation [value=cancel]:focus'))
      await checkWidth(page)
      if (cancel === 'escape') await page.keyboard.press('Escape')
      else if (cancel === 'outside') await clickOutside(page, mobile)
      else await page.click('#confirmation [value=cancel]')
      await page.waitForSelector('#channels button:enabled:text("Excluir")')
    }
    await page.click('#channels button:text("Excluir")')
    await page.click('#confirmation [value=confirm]')
    await page.waitForSelector('#channel-info:text("Crie um canal")')
    assert.ok(await page.isHidden('#account'))
    assert.ok(await page.isVisible('#settings + #docs-link'))
    await page.click('#settings')
    await page.waitForURL('**/settings')
    await page.waitForSelector('#account-status:text("Conta associada")')
    assert.ok(await page.isHidden('#dashboard'))
    await checkWidth(page)
    await page.click('#logout')
    await page.waitForSelector('#confirmation [value=confirm]:text("Desconectar")')
    await page.click('#confirmation [value=cancel]')
    await page.click('#settings-back')
    await page.waitForURL(url => url.pathname === '/')
    await page.waitForSelector('#new-channel:enabled')
    assert.ok(await page.isHidden('#logout'))
    assert.ok(await page.isHidden('#account'))
    assert.ok(await page.isEnabled('#new-channel'))
  })
}

test('acesso • token em falta abre um aviso modal', async t => {
  const { page } = await setup(t)
  await page.reload()
  await page.click('#access button[type=submit]')
  await page.waitForSelector('#notice[open]')
  assert.match(await page.textContent('#error'), /token/)
  await page.click('#notice button')
  assert.ok(await page.isHidden('#notice'))
})

test('configurações • acesso direto, autenticação e regresso ao painel após desconectar', async t => {
  const { page, wa, token } = await setup(t)
  wa.logout = () => {
    wa.getStatus = () => ({ status: 'connecting', sessionId: null, paired: false, qrAvailable: false })
    return { remoteLogoutRequested: true }
  }
  await page.goto(new URL('/settings', page.url()).href)
  assert.ok(await page.isHidden('#logout'))
  await page.fill('#token', token)
  await page.click('#access button[type=submit]')
  await page.waitForSelector('#logout')
  assert.ok(await page.isHidden('#new-message'))
  await page.click('#logout')
  await page.click('#confirmation [value=confirm]')
  await page.waitForSelector('#pairing')
  assert.equal(new URL(page.url()).pathname, '/')
  assert.ok(await page.isHidden('#logout'))
})

test('acesso ao painel • responde ao Basic nativo antes de entrar em Configurações e Conversas e usa a sessão no Swagger', async t => {
  const username = 'utilizador-exemplo-ç'
  const password = 'senha-exemplo-painel:ñ'
  const { page, wa, token } = await setup(t, true, { uiAuthRecovery: false, queries: 250 }, 'pt-PT', 'people', { username, password })
  await page.setViewportSize({ width: 320, height: 640 })
  const getStatus = wa.getStatus
  wa.getStatus = () => ({ status: 'connecting', paired: false, qrAvailable: false, sessionId: null })
  const base = new URL(page.url()).origin
  await page.goto(base + '/settings#panel-auth-title')
  await page.fill('#token', token)
  await page.click('#access button[type=submit]')
  await page.waitForSelector('#panel-auth-save:enabled')
  assert.ok(await page.isHidden('#logout'))
  await checkWidth(page)

  for (const method of ['apiKey', 'basic']) {
    await page.check('[data-panel-method="' + method + '"] input[name=enabled]')
  }
  await page.fill('#panel-basic-username', username)
  await page.fill('#panel-basic-secret', password)
  await page.click('#panel-auth-save')
  await page.waitForSelector('#login-method')
  const challenge = await fetch(base + '/settings')
  assert.equal(challenge.status, 401)
  assert.match(challenge.headers.get('www-authenticate'), /^Basic /)
  assert.doesNotMatch(await challenge.text(), /id="access"/)
  assert.deepEqual(await page.locator('#login-method option').evaluateAll(options => options.map(option => option.value)),
    ['apiToken', 'basic'])
  assert.equal(await page.inputValue('#login-method'), 'basic')
  assert.ok(await page.isHidden('#login-username'))
  assert.ok(await page.isHidden('#token'))
  await page.selectOption('#login-method', 'apiToken')
  await page.fill('#token', 'invalida-de-teste')
  await page.click('#access button[type=submit]')
  await page.waitForSelector('#notice[open]')
  assert.equal(await page.textContent('#error'), 'Credenciais inválidas.')
  await page.keyboard.press('Escape')
  await page.fill('#token', token)
  await page.click('#access button[type=submit]')
  await page.waitForSelector('#panel-auth-save:enabled')
  assert.deepEqual(await page.locator('[data-panel-status]').allTextContents(),
    ['Credencial guardada'])
  for (const id of ['panel-basic-username', 'panel-basic-secret']) {
    assert.equal(await page.inputValue('#' + id), '')
  }

  wa.getStatus = getStatus
  await page.goto(base + '/chat')
  await page.waitForSelector('#login-method')
  assert.equal(await page.inputValue('#login-method'), 'basic')
  assert.ok(await page.isHidden('#login-username'))
  assert.ok(await page.isHidden('#token'))
  const nativeLogin = page.waitForRequest(req => req.url() === base + '/auth/session' && req.method() === 'POST')
  const events = page.waitForRequest('**/api/chat/events')
  await page.click('#access button[type=submit]')
  const nativeHeaders = await (await nativeLogin).allHeaders()
  assert.match(nativeHeaders['x-panel-entry'], /^[\w-]{43}$/)
  assert.equal(nativeHeaders.authorization || '', '')
  const panelAuthorization = (await events).headers().authorization
  assert.match(panelAuthorization, /^Panel [\w-]{43}$/)

  await page.click('#exit')
  await page.waitForSelector('#login-method')
  assert.equal(await page.inputValue('#login-method'), '')
  assert.ok(await page.isHidden('#token'))
  assert.ok(await page.isDisabled('#access button[type=submit]'))
  assert.deepEqual(await page.locator('#login-method option:enabled').evaluateAll(options => options.map(option => option.value)),
    ['apiToken', 'basic'])
  await page.selectOption('#login-method', 'apiToken')
  await page.fill('#token', token)
  await page.click('#access button[type=submit]')
  await page.waitForSelector('#new-message:enabled')

  await page.click('#docs-link')
  await page.click('#api-tab')
  const status = page.locator('#swagger .opblock').filter({ has: page.locator('[data-path="/api/status"]') })
  await status.locator('button.opblock-summary-control').click()
  await status.getByRole('button', { name: 'Try it out' }).click()
  await status.locator('.parameters input').fill(wa.sessionId)
  const swaggerRequest = page.waitForRequest(req =>
    req.url() === base + '/api/status' && req.headers()['x-whatsapp-session'] === wa.sessionId)
  await status.getByRole('button', { name: 'Execute' }).click()
  const swaggerAuth = (await swaggerRequest).headers().authorization
  assert.match(swaggerAuth, /^Panel [\w-]{43}$/)
  await status.locator('.live-responses-table .response-col_status', { hasText: '200' }).waitFor()
  assert.equal((await status.innerText()).includes(swaggerAuth), false)
  assert.equal(await page.evaluate(value => (JSON.stringify(localStorage) + JSON.stringify(sessionStorage)).includes(value), swaggerAuth.slice(6)), false)
})

test('acesso ao painel • pede credenciais no formulário após sair, mesmo com Basic no cache', async t => {
  const username = 'utilizador-exemplo'
  const password = 'senha-exemplo-painel'
  const { page } = await setup(t, false, { uiAuthRecovery: false })
  const base = new URL(page.url()).origin
  const client = await page.context().newCDPSession(page)
  const { promise: logoutPaused, resolve: pauseLogout } = Promise.withResolvers()
  await client.send('Fetch.enable', { handleAuthRequests: true, patterns: [
    { urlPattern: base + '/*', resourceType: 'Document' },
    { urlPattern: base + '/auth/session', requestStage: 'Response' }
  ] })
  client.on('Fetch.requestPaused', ({ requestId, request }) => {
    if (request.method === 'DELETE' && request.url === base + '/auth/session') pauseLogout(requestId)
    else void client.send('Fetch.continueRequest', { requestId }).catch(() => {})
  })
  const provideCredentials = requestId => client.send('Fetch.continueWithAuth', {
    requestId, authChallengeResponse: { response: 'ProvideCredentials', username, password }
  })
  client.on('Fetch.authRequired', ({ requestId, authChallenge }) => {
    if (authChallenge.realm === 'WhatsApp API') void provideCredentials(requestId).catch(() => {})
  })
  await page.click('#settings')
  await page.waitForSelector('#panel-auth-save:enabled')
  await page.uncheck('[data-panel-method="apiKey"] input[name=enabled]')
  await page.check('[data-panel-method="basic"] input[name=enabled]')
  await page.fill('#panel-basic-username', username)
  await page.fill('#panel-basic-secret', password)
  const forSession = () => page.waitForRequest(req => req.url() === base + '/auth/session' && req.method() === 'POST')
  const initial = forSession()
  await page.click('#panel-auth-save')
  assert.equal((await (await initial).allHeaders()).authorization || '', '')
  await page.waitForSelector('#panel-auth-save:enabled')
  assert.ok(await page.isHidden('#access'))

  const direct = forSession()
  const events = page.waitForRequest('**/api/chat/events')
  await page.goto(base + '/chat')
  const directHeaders = await (await direct).allHeaders()
  assert.match(directHeaders['x-panel-entry'], /^[\w-]{43}$/)
  assert.equal(directHeaders.authorization || '', '')
  const oldAuthorization = (await events).headers().authorization
  let newLogins = 0
  page.on('request', req => {
    if (req.url() === base + '/auth/session' && req.method() === 'POST') newLogins++
  })
  const leaving = page.click('#exit')
  const logoutRequestId = await logoutPaused
  assert.equal(await page.evaluate(async () => (await panelFetch('/api/status')).status), 401)
  await client.send('Fetch.continueRequest', { requestId: logoutRequestId })
  await leaving
  assert.equal((await page.request.get(base + '/api/status', { headers: { authorization: oldAuthorization } })).status(), 401)
  await page.waitForSelector('#login-username:visible')
  assert.ok(await page.isVisible('#login-method'))
  assert.equal(await page.inputValue('#login-method'), 'basic')
  assert.ok(await page.isHidden('#panel'))
  await page.reload()
  await page.waitForSelector('#login-username:visible')
  assert.equal(await page.inputValue('#login-username'), '')
  assert.equal(await page.inputValue('#token'), '')
  const popup = page.waitForEvent('popup')
  await page.evaluate(() => { window.open('/docs', '_blank') })
  const anotherTab = await popup
  await anotherTab.waitForSelector('#guide-search')
  assert.ok(await anotherTab.isHidden('#login'))
  assert.ok(await page.isHidden('#panel'))
  assert.equal(newLogins, 0)
  await page.click('#access button[type=submit]')
  await page.waitForSelector('#notice[open]')
  assert.equal(newLogins, 0)
  await page.keyboard.press('Escape')
  await page.fill('#login-username', username)
  await page.fill('#token', password)
  const resumed = forSession()
  await page.click('#access button[type=submit]')
  const resumedHeaders = await (await resumed).allHeaders()
  assert.match(resumedHeaders.authorization, /^Basic /)
  assert.equal(resumedHeaders['x-panel-login'], 'password')
  assert.match(resumedHeaders.cookie, /whatsapp-panel-reauth=[\w-]{22}\.[\w-]{43}/)
  await page.waitForSelector('#new-message:enabled')
  assert.equal(page.url(), base + '/')
  assert.ok(await page.isHidden('#access'))
})

test('acesso ao painel • desativa e reativa Basic Auth com as credenciais guardadas', async t => {
  const username = 'utilizador-exemplo'
  const password = 'senha-exemplo-painel'
  const { page, token } = await setup(t, false, { uiAuthRecovery: false }, 'pt-PT', 'people', { username, password })
  const base = new URL(page.url()).origin
  await page.click('#settings')
  const basic = page.locator('[data-panel-method="basic"]')
  const basicToggle = basic.getByLabel('Ativar método')
  const save = page.locator('#panel-auth-save')
  const apiToggle = page.locator('[data-panel-method="apiKey"]').getByLabel('Ativar método')
  await page.waitForSelector('#panel-auth-save:enabled')
  assert.ok(await apiToggle.isChecked())
  await apiToggle.uncheck()
  await basicToggle.check()
  await page.fill('#panel-basic-username', username)
  await page.fill('#panel-basic-secret', password)
  const login = page.waitForRequest(req => req.url() === base + '/auth/session' && req.method() === 'POST')
  await save.click()
  assert.match((await (await login).allHeaders())['x-panel-entry'], /^[\w-]{43}$/)
  await page.waitForSelector('#panel-auth-save:enabled')
  const warning = page.locator('#panel-auth-warning')
  assert.ok(await warning.isHidden())
  await basicToggle.uncheck()
  assert.ok(await warning.isVisible())
  await basicToggle.check()
  assert.ok(await warning.isHidden())
  await basicToggle.uncheck()
  await save.click()
  await page.waitForSelector('#panel-auth-save:enabled')
  assert.ok(await warning.isVisible())
  assert.ok(await page.isHidden('#login'))
  assert.ok(await page.isHidden('#exit'))
  const freshPage = await page.context().browser().newPage()
  try {
    await freshPage.goto(base + '/docs')
    await freshPage.waitForSelector('#docs:visible')
    assert.ok(await freshPage.isHidden('#login'))
  } finally {
    await freshPage.close()
  }

  await basicToggle.check()
  const proof = page.locator('#panel-current-api-token')
  assert.ok(await proof.isVisible())
  assert.equal(await proof.getAttribute('required'), '')
  await basicToggle.uncheck()
  assert.ok(await proof.isHidden())
  await apiToggle.check()
  assert.ok(await proof.isVisible())
  await proof.fill(token)
  await save.click()
  await page.waitForSelector('#token')
  const form = await fetch(base + '/settings')
  assert.equal(form.status, 200)
  assert.equal(form.headers.get('www-authenticate'), null)
  assert.doesNotMatch(await form.text(), /name="panel-entry"/)
  assert.deepEqual(await page.locator('#login-method option').evaluateAll(options => options.map(option => option.value)), ['apiToken'])
  await page.fill('#token', token)
  await page.click('#access button[type=submit]')
  await page.waitForSelector('#panel-auth-save:enabled')
  assert.equal(await basicToggle.isChecked(), false)
  assert.equal(await basic.locator('[data-panel-status]').textContent(), 'Credencial guardada')
  assert.equal(await page.inputValue('#panel-basic-username'), '')
  assert.equal(await page.inputValue('#panel-basic-secret'), '')

  await page.click('#exit')
  await page.waitForSelector('#login-method')
  assert.deepEqual(await page.locator('#login-method option').evaluateAll(options => options.map(option => option.value)), ['apiToken'])
  await page.fill('#token', token)
  await page.click('#access button[type=submit]')
  await page.waitForSelector('#new-message:enabled')
  await page.click('#settings')
  await basicToggle.check()
  await save.click()
  await page.waitForSelector('#login-method')
  assert.equal(await page.inputValue('#login-method'), 'basic')
  assert.ok(await page.isHidden('#token'))
  assert.match((await fetch(base + '/settings')).headers.get('www-authenticate'), /^Basic /)
})

test('acesso ao painel • usa o Token da API no formulário durante a recuperação', async t => {
  const { page, token } = await setup(t, false, { uiAuthRecovery: true })
  const base = new URL(page.url()).origin
  await page.click('#settings')
  await page.check('[data-panel-method="basic"] input[name=enabled]')
  await page.fill('#panel-basic-username', 'utilizador-exemplo')
  await page.fill('#panel-basic-secret', 'senha-exemplo-painel')
  await page.click('#panel-auth-save')
  await page.waitForSelector('#login-method')

  const form = await fetch(base + '/settings')
  assert.equal(form.status, 200)
  assert.equal(form.headers.get('www-authenticate'), null)
  assert.deepEqual(await page.locator('#login-method option').evaluateAll(options => options.map(option => option.value)),
    ['basic', 'apiToken'])
  await page.selectOption('#login-method', 'apiToken')
  await page.fill('#token', token)
  await page.click('#access button[type=submit]')
  await page.waitForSelector('#panel-auth-save:enabled')
  assert.ok(await page.isHidden('#login'))
})

test('configurações • atalhos, descrições acessíveis e largura em ambos os temas', async t => {
  const { page } = await setup(t, false, { interval: 30000 })
  await page.click('#settings')
  const shortcuts = page.locator('.settings-shortcuts a')
  const sections = ['preferences-title', 'panel-auth-title', 'send-settings-title', 'chat-settings-title', 'account-title', 'factory-reset-title', 'history-settings-title', 'storage-title', 'diagnostics-title']
  assert.deepEqual(await shortcuts.evaluateAll(links => links.map(link => link.hash.slice(1))), sections)
  assert.deepEqual(await page.locator('#settings-page section > h2').evaluateAll(headings => headings.map(h => h.id)), sections)
  assert.ok(await page.isHidden('#queue'))
  assert.ok(await page.isVisible('#diagnostics-hint'))
  await page.fill('#hourly', '37')
  await page.check('#window-enabled')
  await page.fill('#window-start', '10:15')

  const client = await page.context().newCDPSession(page)
  for (const [locale, direction] of [['pt-PT', 'ltr'], ['ar', 'rtl'], ['ur', 'rtl']]) {
    await page.selectOption('#language', locale)
    assert.equal(await page.getAttribute('html', 'dir'), direction)
    for (const theme of ['light', 'dark']) {
      if (await page.getAttribute('html', 'data-theme') !== theme) await page.click('#theme-toggle')
      assert.equal(await page.getAttribute('html', 'data-theme'), theme)
      for (const width of [320, 360, 390, 768, 1024, 1440]) {
        await page.setViewportSize({ width, height: 800 })
        await checkWidth(page)
        const shortcut = shortcuts.nth(2)
        await shortcuts.nth(1).focus()
        await page.keyboard.press('Tab')
        assert.ok(await shortcut.evaluate(link => link.matches(':focus-visible') && getComputedStyle(link).outlineStyle === 'solid'))
        await page.keyboard.press('Enter')
        assert.ok(await page.locator('#send-settings-title:focus').count())
        await page.locator('#hourly').focus()
        assert.equal(await page.locator('#hourly').evaluate(input => getComputedStyle(input.parentElement).outlineStyle), 'solid')
      }
    }
    const { nodes } = await client.send('Accessibility.getFullAXTree')
    for (const [control, hints] of [
      ['language', ['settings-description', 'language-hint']],
      ['timezone', ['settings-description', 'timezone-hint']],
      ['chat-auto-load-media', ['settings-description', 'chat-media-hint']],
      ['hourly', ['hourly-hint']],
      ['duplicate-alert', ['duplicate-alert-hint']],
      ['window-timezone', ['window-zone-hint']],
      ['logout', ['logout-hint']]
    ]) {
      const { root } = await client.send('DOM.getDocument')
      const { nodeId } = await client.send('DOM.querySelector', { nodeId: root.nodeId, selector: '#' + control })
      const { node } = await client.send('DOM.describeNode', { nodeId })
      const expected = await Promise.all(hints.map(hint => page.locator('#' + hint).textContent()))
      assert.equal(nodes.find(ax => ax.backendDOMNodeId === node.backendNodeId)?.description?.value, expected.join(' '), control)
    }
  }
  await shortcuts.last().press('Enter')
  assert.ok(await page.locator('#diagnostics-title:focus').count())
  await page.keyboard.press('Tab')
  assert.ok(await page.locator('#diagnostics summary:focus').count())
  await page.keyboard.press('Space')
  await page.waitForSelector('#queue .badge')
  await page.goBack()
  assert.ok(await page.locator('#send-settings-title:focus').count())
  assert.equal(await page.inputValue('#hourly'), '37')
  await page.uncheck('#window-enabled')
  assert.ok(await page.isHidden('#window-start'))
  assert.ok(await page.isHidden('#window-days'))
  await page.check('#window-enabled')
  assert.equal(await page.inputValue('#window-start'), '10:15')
  for (const [index, section] of sections.entries()) {
    await shortcuts.nth(index).press('Enter')
    assert.ok(await page.locator('#' + section + ':focus').count())
  }
})

test('configurações • o webhook guarda por conta e mantém o rascunho ao consultar a fila', async t => {
  const origin = 'http://localhost:9900'
  const { page, wa } = await setup(t, true, { chatWebhookAllowedOrigins: [origin] })
  await page.click('#settings')
  await page.click('a[href="#chat-settings-title"]')
  const url = page.locator('#chat-webhook-url')
  const toggle = page.getByRole('switch', { name: 'Ativar webhook' })
  const save = page.locator('#chat-webhook-save')
  await page.waitForSelector('#chat-webhook-url:enabled')
  assert.equal(await toggle.getAttribute('aria-checked'), 'false')
  assert.match(await page.textContent('#chat-webhook-pending'), /0/)
  assert.match(await page.textContent('#chat-webhook-last-attempt'), /Ainda não houve/)
  assert.ok(await toggle.isDisabled())
  await url.fill('https://example.com/hook')
  await toggle.press('Space')
  assert.equal(await toggle.getAttribute('aria-checked'), 'true')
  for (const invalid of ['', 'ftp://example.com', 'https:///bad', 'http://user:pass@example.com', 'example.com']) {
    await url.fill(invalid)
    assert.ok(await toggle.isDisabled())
    assert.equal(await toggle.getAttribute('aria-checked'), 'false')
    assert.ok(await page.isVisible('#chat-webhook-error'))
    assert.match(await page.textContent('#chat-webhook-error'), /HTTP ou HTTPS/)
  }
  await save.click()
  assert.ok(await url.evaluate(input => input === document.activeElement))
  await url.fill('http://127.0.0.1:9900/incorreto')
  assert.ok(await page.isHidden('#chat-webhook-error'))
  await toggle.press('Space')
  await save.click()
  await page.waitForSelector('#chat-webhook-url[aria-invalid=true]:focus')
  assert.match(await page.textContent('#chat-webhook-error'), /HTTPS público/)
  assert.ok(await toggle.isDisabled())
  const endpoint = origin + '/recebidos?origem=chat'
  await url.fill(endpoint)
  await toggle.click()
  await page.waitForResponse(response => response.url().endsWith('/api/chat/webhook') && response.request().method() === 'GET')
  assert.equal(await url.inputValue(), endpoint)
  assert.equal(await toggle.getAttribute('aria-checked'), 'true')
  await save.click()
  await page.waitForSelector('#chat-webhook-feedback:text("Alterações guardadas.")')
  await checkWidth(page)
  const statusPath = '**/api/chat/webhook'
  await page.route(statusPath, async route => {
    const response = await route.fetch()
    const settings = await response.json()
    await route.fulfill({ response, json: { ...settings, pending: 2,
      lastAttempt: { at: Date.now(), result: 'failed', status: 429, error: null } }
    })
  })
  await page.waitForSelector('#chat-webhook-last-attempt:text("Falhou (HTTP 429)")')
  assert.match(await page.textContent('#chat-webhook-pending'), /2/)
  await page.unroute(statusPath)

  wa.owner = 'B'
  wa.sessionId = 'session-B'
  await page.waitForFunction(() => document.querySelector('#chat-webhook-url:enabled')?.value === '')
  assert.equal(await toggle.getAttribute('aria-checked'), 'false')
  wa.owner = 'A'
  wa.sessionId = 'session-A-again'
  await page.waitForFunction(value => document.querySelector('#chat-webhook-url:enabled')?.value === value, endpoint)
  assert.equal(await toggle.getAttribute('aria-checked'), 'true')
})

test('fila do webhook • pagina, atualiza e permite gerir entregas a 320 px sem perder o rascunho', async t => {
  const { page, token } = await setup(t, true)
  await page.setViewportSize({ width: 320, height: 640 })
  const queuePath = '/api/chat/webhook/queue'
  const url = page.locator('#chat-webhook-url')
  const toggle = page.getByRole('switch', { name: 'Ativar webhook' })
  const first = '00000000-0000-4000-8000-000000000001'
  const second = '00000000-0000-4000-8000-000000000002'
  const third = '00000000-0000-4000-8000-000000000003'
  const item = (id, state = 'waiting') => ({
    id, state, messageType: 'document', attempts: 2, nextAttemptAt: state === 'in_flight' ? null : Date.now() + 60000,
    lastError: { status: 503, error: null }
  })
  let items = [item(first), item(second, 'in_flight')]
  let firstReads = 0, laterReads = 0
  const writes = []
  await page.route('**/api/chat/webhook/queue**', async route => {
    const request = route.request()
    const { pathname, searchParams } = new URL(request.url())
    const method = request.method()
    if (method === 'GET') {
      const later = searchParams.has('after')
      if (later) laterReads++
      else firstReads++
      return route.fulfill({ json: {
        total: items.length, items: later ? items.slice(1) : items.slice(0, 1),
        next: !later && items.length > 1 ? 'cursor' : null
      } })
    }
    writes.push({ path: pathname, method, session: request.headers()['x-whatsapp-session'] })
    if (method === 'PUT') {
      items = items.map(entry => entry.id === first ? { ...entry, state: 'ready' } : entry)
      return route.fulfill({ json: { nextAttemptAt: Date.now() } })
    }
    const previous = items.length
    items = pathname === queuePath ? [] : items.filter(entry => !pathname.endsWith('/' + entry.id))
    return route.fulfill({ json: { cancelled: previous - items.length } })
  })

  await page.click('#settings')
  await page.waitForSelector('#chat-webhook-url:enabled')
  await url.fill('https://integracao.example.com/rascunho')
  await toggle.click()
  await page.getByRole('link', { name: 'Fila do webhook' }).click()
  await page.waitForURL('**/settings/webhook-queue')
  await page.getByRole('heading', { name: 'Fila do webhook' }).waitFor()
  const list = page.locator('#webhook-queue-items')
  await list.getByText(first, { exact: true }).waitFor()
  for (const value of ['Documento', '2', 'HTTP 503', 'A aguardar nova tentativa']) {
    await list.getByText(value, { exact: true }).waitFor()
  }
  await checkWidth(page)
  items.push(item(third))
  await page.getByText('Entregas pendentes: 3', { exact: true }).waitFor()
  assert.ok(firstReads >= 2)

  await page.locator('#webhook-queue-next').click()
  await list.getByText(second, { exact: true }).waitFor()
  await list.getByText(third, { exact: true }).waitFor()
  const priorReads = firstReads
  await page.clock.install()
  await page.clock.fastForward(3500)
  assert.equal(firstReads, priorReads)
  assert.equal(laterReads, 1)
  assert.ok(await list.locator('li').filter({ hasText: second }).getByRole('button', { name: 'Tentar agora' }).isDisabled())
  await page.locator('#webhook-queue-previous').click()
  await list.getByText(first, { exact: true }).waitFor()

  await list.getByRole('button', { name: 'Tentar agora' }).click()
  await page.getByText('Próxima tentativa antecipada.').waitFor()
  await list.getByText('Pronta para envio').waitFor()
  const confirm = page.locator('#confirmation')
  await list.getByRole('button', { name: 'Cancelar entrega' }).click()
  await confirm.getByText(/recetor ainda pode processar/).waitFor()
  await checkWidth(page)
  await confirm.getByRole('button', { name: 'Cancelar', exact: true }).click()
  assert.equal(writes.length, 1)
  await list.getByRole('button', { name: 'Cancelar entrega' }).click()
  await confirm.getByRole('button', { name: 'Cancelar entrega' }).click()
  await list.getByText(second, { exact: true }).waitFor()
  await page.locator('#webhook-queue-clear').click()
  await confirm.getByText(/incluindo pedidos em curso/).waitFor()
  await checkWidth(page)
  await confirm.getByRole('button', { name: 'Limpar fila' }).click()
  await page.locator('#webhook-queue-total:text-is("Entregas pendentes: 0")').waitFor()
  assert.deepEqual(writes, [
    { path: queuePath + '/' + first + '/retry', method: 'PUT', session: 'session-A' },
    { path: queuePath + '/' + first, method: 'DELETE', session: 'session-A' },
    { path: queuePath, method: 'DELETE', session: 'session-A' }
  ])
  await page.locator('#settings-back').click()
  await page.waitForURL('**/settings#chat-settings-title')
  assert.equal(await url.inputValue(), 'https://integracao.example.com/rascunho')
  assert.equal(await toggle.getAttribute('aria-checked'), 'true')

  await page.unroute('**/api/chat/webhook/queue**')
  await page.goto(new URL('/settings/webhook-queue', page.url()).href)
  await page.getByRole('heading', { name: 'Fila do webhook' }).waitFor()
  await page.fill('#token', token)
  await page.locator('#access button[type=submit]').click()
  await page.locator('#webhook-queue-total:text-is("Entregas pendentes: 0")').waitFor()
})

test('configurações • credenciais do webhook num ecrã estreito mantêm o rascunho e ocultam os valores guardados', async t => {
  const origin = 'http://localhost:9900'
  const endpoint = origin + '/recebidos'
  const alternate = 'http://localhost:9901'
  const { page, wa } = await setup(t, true, { chatWebhookAllowedOrigins: [origin, alternate] })
  await page.setViewportSize({ width: 320, height: 640 })
  await page.click('#settings')
  await page.click('a[href="#chat-settings-title"]')
  const url = page.locator('#chat-webhook-url')
  await url.fill(endpoint)
  await page.getByText('Credenciais e cabeçalhos', { exact: true }).click()
  const apiKey = page.getByRole('group', { name: 'API Key / Header Auth' })
  const basic = page.locator('#chat-webhook-delivery').getByRole('group', { name: 'Basic Auth' })
  const bearer = page.locator('#chat-webhook-delivery').getByRole('group', { name: 'Bearer Token' })
  const header = page.getByRole('group', { name: 'Cabeçalhos personalizados' })
  const key = apiKey.getByLabel('Chave de API', { exact: true })
  const save = page.locator('#chat-webhook-save')
  assert.equal(await bearer.count(), 0)
  for (const group of [apiKey, basic]) assert.equal(await group.getByLabel('Ativar tipo').isChecked(), false)
  for (const group of [apiKey, basic, header]) await group.getByRole('button', { name: 'Adicionar' }).click()
  for (const group of [apiKey, basic]) assert.equal(await group.getByLabel('Ativar tipo').isChecked(), false)
  await basic.getByLabel('Ativar tipo').check()
  await apiKey.getByLabel('Nome do cabeçalho').fill('X-Test-Key')
  assert.equal(await apiKey.getByRole('button', { name: 'Gerar chave' }).count(), 0)
  assert.equal(await apiKey.getByRole('button', { name: 'Copiar', exact: true }).count(), 0)
  const reveal = key.locator('..').getByRole('button', { name: 'Mostrar credencial' })
  assert.equal(await key.getAttribute('type'), 'password')
  await key.fill('chave-fornecida-pelo-recetor')
  await reveal.click()
  assert.equal(await key.getAttribute('type'), 'text')
  assert.equal(await key.inputValue(), 'chave-fornecida-pelo-recetor')
  await apiKey.getByRole('button', { name: 'Ocultar credencial' }).click()
  assert.equal(await key.getAttribute('type'), 'password')
  await basic.getByLabel('Nome de utilizador').fill('utilizador-de-teste')
  await basic.getByLabel('Palavra-passe').fill('palavra-passe-de-teste')
  await header.getByLabel('Nome do cabeçalho').fill('X-Extra')
  await header.getByLabel('Valor', { exact: true }).fill('valor-de-teste')
  await header.getByLabel('Ativar entrada').uncheck()
  await checkWidth(page)

  await save.click()
  await page.waitForSelector('#chat-webhook-feedback:text("Alterações guardadas.")')
  for (const input of [key, basic.getByLabel('Nome de utilizador'), basic.getByLabel('Palavra-passe'), header.getByLabel('Valor')]) {
    assert.equal(await input.inputValue(), '')
    assert.equal(await input.getAttribute('placeholder'), '••••••••')
  }
  assert.equal(await key.getAttribute('type'), 'password')
  assert.equal(await header.getByLabel('Ativar entrada').isChecked(), false)
  await url.fill(alternate)
  await page.locator('#chat-webhook-origin').waitFor({ state: 'visible' })
  await save.click()
  await page.locator('#chat-webhook-error').getByText(/substitua todos os valores/).waitFor()
  assert.equal(await url.inputValue(), alternate)
  await url.fill(endpoint)

  await key.fill('chave-de-substituicao-de-teste')
  await basic.getByLabel('Ativar tipo').uncheck()
  await header.getByRole('button', { name: 'Remover' }).click()
  await page.route('**/api/chat/webhook', async route => {
    const response = await route.fetch()
    await route.fulfill({ response, json: { ...await response.json(), pending: 3 } })
  })
  await page.waitForSelector('#chat-webhook-pending:text("Entregas pendentes: 3")')
  assert.equal(await key.inputValue(), 'chave-de-substituicao-de-teste')
  assert.equal(await basic.getByLabel('Ativar tipo').isChecked(), false)
  assert.equal(await header.getByLabel('Valor').count(), 0)
  await checkWidth(page)
  await page.unroute('**/api/chat/webhook')

  wa.owner = 'B'
  wa.sessionId = 'session-B'
  await page.waitForFunction(() => document.querySelector('#chat-webhook-url:enabled')?.value === '')
  assert.equal(await key.count(), 0)
  wa.owner = 'A'
  wa.sessionId = 'session-A-again'
  await page.waitForFunction(value => document.querySelector('#chat-webhook-url:enabled')?.value === value, endpoint)
  await page.getByText('Credenciais e cabeçalhos', { exact: true }).click()
  assert.equal(await key.inputValue(), '')
  assert.equal(await basic.getByLabel('Ativar tipo').isChecked(), true)
  assert.equal(await apiKey.getByLabel('Ativar tipo').isChecked(), false)
  assert.equal(await bearer.count(), 0)
  assert.equal(await header.getByLabel('Valor').count(), 1)
})

test('configurações • erros mantêm o formulário e a gravação tem feedback textual', async t => {
  const { page } = await setup(t, false, { interval: 30000 })
  await page.click('#settings')
  const save = page.locator('#limits-form button[type=submit]')
  await page.fill('#hourly', '0')
  await page.fill('#daily', '0')
  await save.click()
  assert.ok(await page.locator('#hourly:focus').count())
  assert.match(await page.getAttribute('#hourly', 'aria-describedby'), /hourly-hint hourly-error-note/)
  assert.equal(await page.inputValue('#daily'), '0')
  await page.click('#cancel-limits')
  assert.equal(await page.inputValue('#hourly'), '20')
  assert.equal(await page.inputValue('#daily'), '50')
  assert.equal(await page.getAttribute('#hourly', 'aria-describedby'), 'hourly-hint')

  const path = '**/api/send-controls'
  let release
  const pending = new Promise(resolve => { release = resolve })
  await page.route(path, async route => {
    if (route.request().method() !== 'PUT') return route.continue()
    await pending
    await route.fulfill({ status: 503, json: { error: 'Teste indisponível.' } })
  })
  await page.fill('#hourly', '37')
  await save.click()
  assert.equal(await page.locator('#limits-saving').innerText(), 'A guardar…')
  assert.ok(await page.isDisabled('#hourly'))
  release()
  await page.waitForSelector('#limits-error:focus')
  assert.equal(await page.inputValue('#hourly'), '37')
  assert.ok(await page.isHidden('#limits-saving'))
  await page.unroute(path)
  await save.click()
  await page.waitForSelector('#limits-saved')
  assert.equal(await page.locator('#limits-saved').innerText(), 'Alterações guardadas.')
  await page.fill('#hourly', '40')
  await page.click('#cancel-limits')
  assert.equal(await page.inputValue('#hourly'), '37')
})

test('configurações • suspender requer confirmação e preserva as alterações ao formulário', async t => {
  const { page } = await setup(t, false, { interval: 30000 })
  await page.click('#settings')
  await page.fill('#hourly', '37')
  const hold = page.locator('#account-hold')
  const writes = []
  page.on('request', request => {
    if (request.method() === 'PUT' && request.url().endsWith('/api/send-controls/hold')) writes.push(request.postDataJSON())
  })
  await hold.click()
  await page.waitForSelector('#confirmation[open]')
  assert.match(await page.textContent('#confirmation-description'), /agendamentos afetados/)
  await page.click('#confirmation .plain[value=cancel]')
  assert.deepEqual(writes, [])
  await hold.click()
  await page.click('#confirmation [value=confirm]')
  await page.waitForSelector('#account-hold:text("Verificar e retomar")')
  assert.deepEqual(writes, [{ restricted: true }])
  assert.equal(await page.inputValue('#hourly'), '37')
})

for (const mobile of [false, true]) {
  test('Histórico • pesquisa, cancelamento e exclusão ' + (mobile ? 'no telemóvel' : 'no computador'), async t => {
    const { page, token } = await setup(t, mobile)
    const post = async (path, data) => {
      const response = await page.request.post(new URL('/api/' + path, page.url()).href,
        { headers: { 'x-api-key': token }, data })
      assert.ok(response.ok())
      return response.json()
    }
    await post('messages/send', { to: phone, message: 'Olá <teste>' })
    await post('messages/send', { to: group.id, message: 'Outra' })
    const channel = await post('channels', { name: 'Equipa', recipients: [phone, group.id, '351911111111'] })
    const { sendId } = await post('channels/' + channel.id + '/send', { message: 'Canal' })
    await page.click('#history-tab')
    await page.waitForSelector('#history-items li:nth-child(3)')
    assert.equal(await page.locator('#history-items .history-targets span').count(), 3)
    const icons = selector => page.locator(selector + ' svg use').evaluateAll(nodes =>
      nodes.map(node => node.getAttribute('href')).sort())
    assert.deepEqual(await icons('#history-items strong'), ['#broadcast', '#person', '#team'])
    assert.deepEqual(await icons('#history-items .history-targets'), ['#person', '#person', '#team'])
    const sendIds = await page.locator('#history-items li').evaluateAll(rows => rows.map(row => row.dataset.sendId))
    assert.equal(new Set(sendIds).size, 3)
    assert.ok(sendIds.includes(sendId))
    assert.equal(await page.locator('#history-items .message-id').count(), 0)
    assert.equal(await page.locator('#history-items .history-recipients-button').count(), 0)
    await checkWidth(page)
    await page.selectOption('#history-mode', 'group')
    await page.waitForSelector('#history-items li:only-child:has-text("Outra")')
    await page.click('#history-items button:text("Resultados")')
    await page.waitForSelector('#results .message-id code:text("msg-2")')
    assert.ok(await page.isHidden('#all-sends'))
    await page.click('#close-report')
    await page.selectOption('#history-mode', '')
    await page.fill('#history-search', 'ola')
    await page.waitForSelector('#history-items li:only-child:has-text("Olá <teste>")')
    await page.click('#history-items .outline')
    assert.equal(await page.textContent('#confirmation-details code'), 'msg-1')
    await page.click('#confirmation [value=cancel]')
    await page.click('#history-items .outline')
    await page.click('#confirmation [value=confirm]')
    await page.waitForSelector('#history-info:visible')
    await page.fill('#history-search', '')
    assert.deepEqual(await page.locator('#history-status option').allTextContents(), [
      'Todos os estados', 'Agendada', 'Em curso', 'Enviada', 'Com falhas', 'Interrompida', 'Enviadas hoje', 'Falhas hoje'
    ])
    await page.selectOption('#history-status', 'success')
    await page.waitForSelector('#history-items li:nth-child(2)')
    assert.deepEqual(await page.locator('#history-items .badge').allTextContents(), ['Enviada', 'Enviada'])
    const row = await page.locator('#history-items li').last().boundingBox()
    assert.ok(row.height <= (mobile ? 230 : 130), 'Altura do envio direto ' + row.height)
    await page.selectOption('#history-mode', 'channel')
    await page.waitForSelector('#history-items li:only-child:has-text("Equipa")')
    await page.click('#history-items .plain')
    assert.equal(await page.textContent('#report-reference code'), sendId)
    await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', { value: { writeText: text => { window.copiedId = text } } }))
    await page.click('#copy-reference')
    assert.equal(await page.evaluate(() => window.copiedId), sendId)
    assert.equal(await page.textContent('#delete-report'), 'Excluir histórico de envio')
    await page.click('#delete-report')
    assert.deepEqual(await page.locator('#confirmation-details code').allTextContents(), ['msg-3', 'msg-4', 'msg-5'])
    await checkWidth(page)
    await page.click('#confirmation [value=confirm]')
    await page.waitForSelector('#reports', { state: 'hidden' })
    await page.waitForSelector('#history-info:visible')
    await page.click('#channels-tab')
    await page.click('#channels button:text("Histórico")')
    await page.waitForSelector('#progress:text("Sem envios")')
  })
}

test('Histórico • reenviar preenche pessoa, grupo, canal e imagem sem enviar', async t => {
  const { page, token, sent } = await setup(t)
  const post = async (path, data) => {
    const response = await page.request.post(new URL('/api/' + path, page.url()).href,
      { headers: { 'x-api-key': token }, data })
    assert.ok(response.ok())
    return response.json()
  }
  const png = await sharp({ create: { width: 12, height: 8, channels: 3, background: '#009966' } }).png().toBuffer()
  const image = 'data:image/png;base64,' + png.toString('base64')
  await post('messages/send', { to: phone, message: 'Olá reenvio', image })
  await post('messages/send', { to: group.id, message: 'Mensagem grupo' })
  const channel = await post('channels', { name: 'Equipa reenvio', recipients: [phone, group.id] })
  await post('channels/' + channel.id + '/send', { message: 'Mensagem canal' })
  const before = sent.length
  await page.click('#history-tab')
  await page.waitForSelector('#history-items li:nth-child(3)')
  const posts = []
  page.on('request', req => {
    if (req.method() === 'POST') posts.push(new URL(req.url()).pathname)
  })
  const resend = text => page.locator('#history-items li', { hasText: text })
    .locator('[data-history-action="resend"]').click()
  await resend('Olá reenvio')
  await page.waitForSelector('#composer[open]')
  assert.equal(await page.inputValue('#message'), 'Olá reenvio')
  assert.equal(await page.textContent('#recipient strong'), 'João <Teste>')
  assert.equal(await page.locator('#image-list .image-item').count(), 1)
  assert.ok(await page.isVisible('#image-preview'))
  assert.ok(await page.isHidden('#resend-warning'))
  await page.click('#composer-close')
  await page.waitForSelector('#composer', { state: 'hidden' })
  await resend('Mensagem grupo')
  await page.waitForSelector('#composer[open]')
  assert.equal(await page.inputValue('#message'), 'Mensagem grupo')
  assert.equal(await page.textContent('#recipient strong'), group.name)
  assert.equal(await page.locator('#image-list .image-item').count(), 0)
  await page.click('#composer-close')
  await page.waitForSelector('#composer', { state: 'hidden' })
  await resend('Mensagem canal')
  await page.waitForSelector('#composer[open]')
  assert.equal(await page.inputValue('#message'), 'Mensagem canal')
  assert.equal(await page.textContent('#recipient strong'), 'Equipa reenvio')
  await page.click('#composer-close')
  await page.waitForSelector('#composer', { state: 'hidden' })
  assert.deepEqual(posts.filter(path => /\/(messages\/(send|async|batch)|channels\/[^/]+\/send)$/.test(path)), [])
  assert.equal(sent.length, before)
})

test('Histórico • reenviar sem imagem no cache avisa e preenche só o texto', async t => {
  const { page, token } = await setup(t, false, { imageCacheLimit: 1 })
  const post = async (path, data) => {
    const response = await page.request.post(new URL('/api/' + path, page.url()).href,
      { headers: { 'x-api-key': token }, data })
    assert.ok(response.ok())
    return response.json()
  }
  const png = await sharp({ create: { width: 12, height: 8, channels: 3, background: '#009966' } }).png().toBuffer()
  const image = 'data:image/png;base64,' + png.toString('base64')
  await post('messages/send', { to: phone, message: 'Foto antiga', image })
  await post('messages/send', { to: phone, message: 'Foto nova', image })
  await page.click('#history-tab')
  await page.waitForSelector('#history-items li:nth-child(2)')
  const resend = text => page.locator('#history-items li', { hasText: text })
    .locator('[data-history-action="resend"]').click()
  await resend('Foto antiga')
  await page.waitForSelector('#composer[open]')
  assert.equal(await page.inputValue('#message'), 'Foto antiga')
  assert.equal(await page.locator('#image-list .image-item').count(), 0)
  assert.ok(await page.isHidden('#image-preview'))
  assert.ok(await page.isVisible('#resend-warning'))
  assert.match(await page.textContent('#resend-warning'), /excluídas do cache/)
  await page.click('#composer-close')
  await page.waitForSelector('#composer', { state: 'hidden' })
  await resend('Foto nova')
  await page.waitForSelector('#composer[open]')
  assert.equal(await page.inputValue('#message'), 'Foto nova')
  assert.equal(await page.locator('#image-list .image-item').count(), 1)
  assert.ok(await page.isHidden('#resend-warning'))
})

test('configurações • alerta de envio repetido desativado por omissão e modal ao ativar', async t => {
  const { page, token, sent } = await setup(t, false, { duplicateWindow: 600000, interval: 1000 })
  const api = async (method, path, data) => {
    const response = await page.request.fetch(new URL('/api/' + path, page.url()).href, {
      method, headers: { 'x-api-key': token }, data
    })
    assert.ok(response.ok())
    return response.json()
  }
  await api('PUT', 'send-controls/interval', { intervalEnabled: false })
  await api('POST', 'messages/send', { to: phone, message: 'Mensagem repetida' })
  assert.equal(sent.length, 1)
  await page.waitForSelector('#contacts .primary')
  await page.click('#contacts .primary')
  await page.fill('#message', 'Mensagem repetida')
  const first = page.waitForResponse(r => r.url().endsWith('/api/messages/send') && r.request().method() === 'POST' && r.status() === 202)
  await page.click('#send')
  await first
  await page.waitForSelector('#receipt:text("msg-2")')
  assert.equal(sent.length, 2)
  await page.click('#composer-close')
  await page.waitForSelector('#composer', { state: 'hidden' })
  await page.click('#settings')
  await page.waitForSelector('#limits-form button:enabled')
  assert.equal(await page.isChecked('#duplicate-alert'), false)
  await page.check('#duplicate-alert')
  const saved = page.waitForResponse(r => r.url().endsWith('/api/send-controls') && r.request().method() === 'PUT' && r.status() === 200)
  await page.click('#limits-form button[type=submit]')
  assert.equal((await (await saved).json()).duplicateAlert, true)
  await page.click('#settings-back')
  await page.click('#contacts .primary')
  await page.fill('#message', 'Mensagem repetida')
  await page.click('#send')
  await page.waitForSelector('#confirmation[open]')
  assert.equal(await page.textContent('#confirmation-title'), 'Envio repetido?')
  assert.equal(sent.length, 2)
  await page.click('#confirmation [value=cancel]')
  await page.waitForSelector('#confirmation', { state: 'hidden' })
  assert.equal(sent.length, 2)
  assert.equal(await page.inputValue('#message'), 'Mensagem repetida')
  await page.waitForSelector('#send:enabled')
  await page.click('#send')
  await page.waitForSelector('#confirmation[open]')
  const confirmed = page.waitForResponse(r => r.url().endsWith('/api/messages/send') && r.request().method() === 'POST' && r.status() === 202)
  await page.click('#confirmation [value=confirm]')
  await confirmed
  await page.waitForSelector('#receipt:text("msg-3")')
  assert.equal(sent.length, 3)
})

test('tema • segue o sistema e guarda a escolha no painel, documentação e acesso', async t => {
  const { page } = await setup(t)
  const theme = () => page.evaluate(() => getComputedStyle(document.documentElement).colorScheme)
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.waitForSelector('#theme-toggle .sun')
  assert.equal(await theme(), 'dark')
  await page.click('#theme-toggle')
  assert.equal(await theme(), 'light')
  await page.emulateMedia({ colorScheme: 'light' })
  await page.click('#theme-toggle')
  assert.equal(await theme(), 'dark')
  for (const width of [320, 360, 390, 511, 621, 768, 1280]) {
    await page.setViewportSize({ width, height: 800 })
    await checkWidth(page)
  }
  await page.click('#new-message')
  assert.equal(await page.locator('#composer').evaluate(node => getComputedStyle(node).colorScheme), 'dark')
  await page.click('#cancel')
  await page.click('#history-tab')
  await page.waitForSelector('#history-mode')
  await page.click('#docs-link')
  await page.click('#api-tab')
  await page.waitForSelector('#swagger .opblock')
  assert.equal(await theme(), 'dark')
  await page.reload()
  await page.waitForSelector('#swagger .opblock')
  assert.equal(await theme(), 'dark')
  await page.click('#theme-toggle')
  assert.equal(await theme(), 'light')
})

for (const mobile of [false, true]) {
  test('Seleção múltipla • pessoas, grupos e canais ' + (mobile ? 'no telemóvel' : 'no computador'), async t => {
    const { page, token, sent } = await setup(t, mobile)
    await trackActionSounds(page)
    for (const name of ['Equipa', 'Projeto']) {
      const response = await page.request.post(new URL('/api/channels', page.url()).href,
        { headers: { 'x-api-key': token }, data: { name, recipients: [phone, group.id, '351911111111'] } })
      assert.ok(response.ok())
    }
    await page.check('#contacts li:first-child input')
    await page.fill('#contact-filter', 'Ana')
    await page.check('#contacts li:only-child input')
    await page.click('#groups-tab')
    assert.ok(await page.isDisabled('#groups li:last-child input'))
    await page.check('#groups li:first-child input')
    await page.click('#channels-tab')
    await page.check('#channels li:first-child input')
    await page.check('#channels li:last-child input')
    assert.equal(await page.textContent('#batch-count'), 'Selecionados (5)')
    await checkWidth(page)
    await page.click('#batch-review')
    await page.waitForSelector('#batch-targets li:nth-child(4)')
    assert.equal(await page.locator('#batch-targets li').count(), 4)
    await page.click('#cancel')
    assert.deepEqual(sent, [])
    await page.click('#batch-review')
    await page.fill('#message', 'Teste de seleção')
    await checkWidth(page)
    await page.click('#send')
    await page.waitForSelector('#progress:text("4 / 4")')
    assert.ok(await page.isVisible('#reports .send-success'))
    await page.waitForFunction(() => window.sounds.length > 0)
    assert.equal(await page.evaluate(() => window.sounds.length), 1)
    assert.deepEqual(sent.map(item => item.to), [phone, '351900000000', group.id, '351911111111'])
    assert.ok(sent.every(item => item.message === 'Teste de seleção'))
    await page.click('#close-report')
    assert.ok(await page.isHidden('#selection-bar'))
    await page.click('#history-tab')
    await page.selectOption('#history-mode', 'batch')
    const button = page.getByRole('button', { name: 'Destinatários (4)' })
    const ids = ['msg-1', 'msg-2', 'msg-3', 'msg-4']
    await button.waitFor({ state: 'visible' })
    assert.ok(await button.evaluate(node => node.offsetHeight < 40))
    assert.equal(await page.locator('#history-items .message-id').count(), 0)
    const sendId = await page.getAttribute('#history-items li', 'data-send-id')
    assert.match(sendId, /^[a-f0-9-]{36}$/)
    await button.click()
    assert.deepEqual(await page.locator('#history-recipients .message-id code').allTextContents(), ids)
    assert.equal(await page.locator('#history-items .history-targets').count(), 0)
    const targets = page.locator('#history-recipients[open] .history-targets')
    assert.equal(await targets.locator('span').count(), 6)
    for (const label of ['Canal · Equipa', 'Canal · Projeto', 'João <Teste> · +' + phone,
      'Ana · +351900000000', 'Grupo · Projeto <teste> · ' + group.id, '+351911111111']) {
      assert.ok((await targets.textContent()).includes(label), label)
    }
    await checkWidth(page)
    await clickOutside(page, mobile)
    assert.ok(await page.isHidden('#history-recipients'))
    await button.click()
    if (mobile) await page.tap('#history-recipients .modal-close')
    else await page.keyboard.press('Escape')
    assert.ok(await page.isHidden('#history-recipients'))
    await page.click('#history-items .plain')
    await page.waitForSelector('#progress:text("4 / 4")')
    assert.equal(await page.textContent('#report-reference code'), sendId)
    assert.deepEqual(await page.locator('#results .message-id code').allTextContents(), ids)
    await page.click('#delete-report')
    assert.deepEqual(await page.locator('#confirmation-details .message-id code').allTextContents(), ids)
    await checkWidth(page)
    await page.click('#confirmation [value=cancel]')
  })
}

test('Seleção múltipla • selecionar todos respeita filtros e permissões', async t => {
  const { page, token } = await setup(t)
  const checkBoxes = async list => {
    const style = input => input.evaluate(box => {
      const rect = box.getBoundingClientRect()
      const face = getComputedStyle(box, '::before')
      return [rect.x, rect.width, rect.height, face.width, face.height, face.border,
        face.borderRadius, face.backgroundColor, getComputedStyle(box, '::after').content]
    })
    const all = await style(page.locator('#' + list + '-select-all'))
    assert.deepEqual(all, await style(page.locator('#' + list + ' .select-target:enabled').first()))
  }
  const response = await page.request.post(new URL('/api/channels', page.url()).href,
    { headers: { 'x-api-key': token }, data: { name: 'Equipa', recipients: [phone] } })
  assert.ok(response.ok())
  await checkBoxes('contacts')
  await page.check('#contacts-select-all')
  await checkBoxes('contacts')
  assert.equal(await page.textContent('#batch-count'), 'Selecionados (2)')
  assert.ok(await page.isChecked('#contacts-select-all'))
  await page.fill('#contact-filter', 'Ana')
  assert.ok(await page.isChecked('#contacts-select-all'))
  await page.uncheck('#contacts-select-all')
  assert.equal(await page.textContent('#batch-count'), 'Selecionados (1)')
  await page.fill('#contact-filter', '')
  assert.equal(await page.evaluate(() => document.querySelector('#contacts-select-all').indeterminate), true)
  assert.equal(await page.locator('#contacts-select-all').evaluate(box => getComputedStyle(box, '::after').borderTopWidth), '2px')
  await page.check('#contacts-select-all')
  await page.click('#groups-tab')
  await page.check('#groups-select-all')
  await checkBoxes('groups')
  assert.equal(await page.textContent('#batch-count'), 'Selecionados (3)')
  assert.ok(await page.isChecked('#groups-select-all'))
  await page.fill('#filter', 'Avisos')
  assert.ok(await page.isDisabled('#groups-select-all'))
  await page.fill('#filter', '')
  await page.click('#channels-tab')
  await page.check('#channels-select-all')
  await checkBoxes('channels')
  assert.equal(await page.textContent('#batch-count'), 'Selecionados (4)')
  await checkWidth(page)
  await page.click('#batch-clear')
  assert.ok(await page.isHidden('#selection-bar'))
  assert.ok(!await page.isChecked('#channels-select-all'))
})

test('Documentação • abre pelo ecrã de entrada após sair, sem criar sessão', async t => {
  const { page } = await setup(t)
  await page.click('#exit')
  await page.waitForSelector('#login-method')
  const privateRequests = []
  page.on('request', request => {
    const path = new URL(request.url()).pathname
    if (/^\/(api\/|auth\/|panel$)/.test(path)) privateRequests.push(path)
  })
  await page.click('#docs-link')
  await page.waitForSelector('#guide-search')
  assert.ok(await page.isHidden('#login'))
  await page.click('#api-tab')
  await page.waitForSelector('#swagger .opblock')
  await page.locator('#swagger .opblock-summary-control').filter({ has: page.locator('[data-path="/api/status"]') }).click()
  assert.equal(await page.locator('#swagger .try-out, #swagger .authorize, #swagger .authorization__btn').count(), 0)
  assert.deepEqual(privateRequests, [])
  await page.click('#back')
  await page.waitForSelector('#login-method')
  assert.ok(await page.isHidden('#panel'))
})

test('Documentação • alterna entre Swagger e guia, pesquisa e reabre o guia pelo endereço', async t => {
  const { page, token } = await setup(t)
  await page.click('#docs-link')
  await page.waitForSelector('#guide-search')
  assert.deepEqual(await page.locator('#docs [role=tab]').allTextContents(), ['Sistema', 'API REST (Swagger)'])
  assert.equal(await page.getAttribute('#system-tab', 'aria-selected'), 'true')
  assert.ok(await page.isHidden('#swagger'))
  await page.fill('#guide-search', 'envio multiplo')
  await page.waitForSelector('#system-docs details[open] strong:text("Enviar aos selecionados")')
  assert.equal(await page.locator('#system-docs details:visible').count(), 1)
  await page.fill('#guide-search', 'xyz987')
  assert.match(await page.textContent('#guide-status'), /Nenhum tópico/)
  await page.fill('#guide-search', '')
  await page.focus('#system-tab')
  await page.keyboard.press('ArrowRight')
  await page.waitForSelector('#swagger .opblock')
  assert.equal(new URL(page.url()).hash, '#swagger')
  await page.setViewportSize({ width: 320, height: 640 })
  await checkWidth(page)
  const firstOperation = await page.locator('#swagger .opblock').first().boundingBox()
  assert.ok(firstOperation.y + firstOperation.height <= 640, 'Primeira operação visível sem deslocação')
  const chatOperations = page.locator('#swagger .opblock-tag-section').filter({
    has: page.locator('.opblock-tag[data-tag="Conversas"]')
  })
  assert.equal(await chatOperations.locator('.opblock').count(), 29)
  const events = chatOperations.locator('.opblock').filter({
    has: page.locator('[data-path="/api/chat/events"]')
  })
  await events.locator('button.opblock-summary-control').click()
  await events.locator('select').filter({ has: page.locator('option[value="text/event-stream"]') }).waitFor()
  await events.locator('button.opblock-summary-control').click()
  await page.click('#system-tab')
  assert.equal(new URL(page.url()).hash, '#sistema')
  await page.reload()
  await page.waitForSelector('#guide-search')
  await page.setViewportSize({ width: 320, height: 640 })
  await page.click('#theme-toggle')
  await page.locator('#system-docs details').evaluateAll(nodes => nodes.forEach(node => { node.open = true }))
  await checkWidth(page)
  assert.ok(await page.isHidden('#login'))
  await page.click('#back')
  await page.fill('#token', token)
  await page.click('#access button[type=submit]')
  await page.waitForSelector('#new-message:enabled')
})

test('fila • aguarda Retry-After e preserva a chave do rascunho', async t => {
  const { page, sent } = await setup(t)
  await page.waitForSelector('#activity-sent strong:text-is("0")')
  assert.ok(await page.isHidden('#queue'))
  const keys = []
  await page.route('**/api/messages/send', route => {
    keys.push(route.request().headers()['idempotency-key'])
    if (keys.length > 1) return route.continue()
    return route.fulfill({ status: 429, headers: { 'Retry-After': '1' }, json: { error: 'Fila cheia.' } })
  })
  await page.click('#new-message')
  await page.fill('#target-search', phone)
  await page.fill('#message', 'Rascunho')
  await page.click('#send')
  await page.waitForSelector('#send-error:text("Aguarde 1 s")')
  assert.ok(await page.isDisabled('#send'))
  await page.click('#send')
  await page.waitForSelector('#receipt:text("msg-1")')
  assert.ok(keys[0])
  assert.equal(keys[0], keys[1])
  assert.equal(sent.length, 1)
  await page.waitForSelector('#activity-sent strong:text-is("1")')
})

async function compose(page, message = 'Rascunho') {
  await page.click('#new-message')
  await page.fill('#target-search', phone)
  await page.fill('#message', message)
}

test('troca de sessão entre consultas bloqueia o formulário anterior no servidor', async t => {
  const { page, wa, sent } = await setup(t)
  await page.check('#contacts li:first-child input')
  await compose(page)
  wa.owner = 'B'
  wa.sessionId = 'session-B'
  const response = page.waitForResponse('**/api/messages/send')
  await page.click('#send')
  assert.equal((await response).status(), 409)
  await page.waitForSelector('#composer', { state: 'hidden' })
  assert.ok(await page.isVisible('#session-notice'))
  assert.equal(await page.inputValue('#message'), '')
  assert.equal(await page.inputValue('#target-search'), '')
  assert.ok(await page.isHidden('#selection-bar'))
  assert.deepEqual(sent, [])
})

test('mudança de sessão observada limpa a seleção e ignora uma resposta de envio pendente', async t => {
  const { page, wa } = await setup(t)
  const gate = Promise.withResolvers()
  t.after(() => gate.resolve())
  const pending = Promise.withResolvers()
  await page.route('**/api/messages/send', async route => {
    pending.resolve()
    await gate.promise
    await route.fulfill({ status: 202, json: { id: 'old' } }).catch(() => {})
  })
  await page.check('#contacts li:first-child input')
  await compose(page)
  await page.click('#send')
  await pending.promise
  wa.status = 'disconnected'
  wa.sessionId = null
  await page.waitForSelector('#status:text("Desconectado")')
  assert.ok(await page.isHidden('#composer'))
  assert.ok(await page.isHidden('#selection-bar'))
  assert.equal(await page.inputValue('#message'), '')
  wa.owner = 'B'
  wa.sessionId = 'session-B'
  wa.status = 'connected'
  await compose(page, 'Conta B')
  gate.resolve()
  await page.waitForTimeout(100)
  assert.equal(await page.inputValue('#message'), 'Conta B')
  assert.equal(await page.textContent('#receipt'), '')
  assert.ok(await page.isEnabled('#send'))
})

test('canal editado durante a composição exige rever destinatários mesmo com total igual', async t => {
  const { page, sent, token } = await setup(t)
  const headers = { 'x-api-key': token }
  const url = new URL('/api/channels', page.url()).href
  const channel = await (await page.request.post(url, { headers, data: { name: 'Lista', recipients: [phone] } })).json()
  await page.click('#channels-tab')
  await page.click('#channels .primary')
  await page.fill('#message', 'Rascunho')
  const update = await page.request.put(url + '/' + channel.id, { headers, data: { name: 'Lista', recipients: [group.id] } })
  assert.equal(update.status(), 200)
  await page.click('#send')
  await page.waitForSelector('#send-error:text("destinatários mudaram")')
  assert.deepEqual(sent, [])
  assert.equal(await page.inputValue('#message'), 'Rascunho')
  await page.fill('#message', 'Ainda em revisão')
  assert.ok(await page.isDisabled('#send'))
  assert.match(await page.textContent('#send-unavailable'), /destinatários mudaram/)
})

for (const status of [503, 504]) {
  test('erro ' + status + ' antes de submeter permite nova tentativa explícita', async t => {
    const { page, wa, sent } = await setup(t, false, { retries: 0 })
    const prepare = wa.prepare.bind(wa)
    wa.prepare = async () => { throw new ApiError(status, 'Falha temporária.') }
    const keys = []
    page.on('request', req => {
      if (req.url().endsWith('/api/messages/send')) keys.push(req.headers()['idempotency-key'])
    })
    await compose(page)
    await page.click('#send')
    await page.waitForSelector('#send-error:text("Pode tentar novamente")')
    assert.deepEqual(sent, [])
    wa.prepare = prepare
    await page.click('#send')
    await page.waitForSelector('#receipt:text("msg-1")')
    assert.notEqual(keys[0], keys[1])
    assert.equal(sent.length, 1)
  })
}

test('timeout após submeter conserva a chave e impede duplicação', async t => {
  const { page, wa, sent } = await setup(t, false, { timeout: 60 })
  const gate = Promise.withResolvers()
  wa.send = async (to, message) => {
    sent.push({ to, message })
    await gate.promise
    return { id: 'tardio' }
  }
  await compose(page)
  await page.click('#send')
  await page.waitForSelector('#send-error:text("Resultado incerto")')
  gate.resolve()
  const response = page.waitForResponse('**/api/messages/send')
  await page.click('#send')
  assert.equal((await response).status(), 504)
  assert.equal(sent.length, 1)
})

test('resposta 202 perdida • recupera ao reabrir e recarregar sem submeter outra vez', async t => {
  const { page, token, sent } = await setup(t)
  let attempts = 0
  await page.route('**/api/messages/send', async route => {
    attempts++
    const response = await route.fetch()
    assert.equal(response.status(), 202)
    await route.abort()
  })
  await compose(page, 'Texto privado')
  await page.click('#send')
  await page.waitForSelector('#send-error:text("contactar o servidor")')
  const stored = await page.evaluate(() => JSON.stringify(sessionStorage))
  assert.match(stored, /session-A/)
  for (const secret of [token, phone, 'Texto privado']) assert.ok(!stored.includes(secret))
  await page.click('#cancel')
  await compose(page, 'Texto privado')
  await page.waitForSelector('#receipt:text("msg-1")')
  await page.click('#send')
  await page.click('#confirmation [value=cancel]')
  await page.reload()
  await page.fill('#token', token)
  await page.click('#access button[type=submit]')
  await page.waitForSelector('#recovery:text("msg-1")')
  await compose(page, 'Texto privado')
  await page.click('#send')
  await page.waitForSelector('#confirmation-description:text("msg-1")')
  await page.click('#confirmation [value=cancel]')
  assert.equal(attempts, 1)
  assert.equal(sent.length, 1)
})

test('recibo ausente • exige confirmação para uma tentativa nova e limpa a chave após sucesso', async t => {
  const { page, sent } = await setup(t)
  await page.route('**/api/messages/send', route => route.abort(), { times: 1 })
  await compose(page)
  await page.click('#send')
  await page.waitForSelector('#send-error:text("contactar o servidor")')
  await page.click('#cancel')
  await compose(page)
  await page.click('#send')
  await page.waitForSelector('#confirmation-description:text("incerto")')
  assert.equal(sent.length, 0)
  await page.click('#confirmation [value=confirm]')
  await page.waitForSelector('#receipt:text("msg-1")')
  assert.equal(sent.length, 1)
  assert.equal(await page.evaluate(() => sessionStorage.getItem('whatsapp.pending.session-A')), null)
})

test('armazenamento bloqueado • impede o envio com aviso localizado e sem submeter', async t => {
  const { page, sent } = await setup(t, false, {}, 'en')
  let requests = 0
  page.on('request', req => {
    if (req.method() === 'POST' && req.url().endsWith('/api/messages/send')) requests++
  })
  await page.evaluate(() => {
    const prototype = Storage.prototype
    for (const name of ['getItem', 'setItem', 'removeItem']) {
      const original = prototype[name]
      prototype[name] = function (key, value) {
        if (this === sessionStorage) throw new DOMException('Storage blocked.', 'SecurityError')
        return original.call(this, key, value)
      }
    }
  })
  await compose(page, 'Privado')
  await page.click('#send')
  await page.waitForSelector('#send-error:text("Enable tab storage to protect outgoing messages.")')
  assert.match(await page.textContent('#send-error'), /The message was not sent\. You can try again\./)
  assert.equal(requests, 0)
  assert.deepEqual(sent, [])
  assert.ok(await page.isEnabled('#send'))
})

test('armazenamento indisponível durante o envio • não perde o recibo após a submissão', async t => {
  const { page, sent } = await setup(t)
  let requests = 0
  page.on('request', req => {
    if (req.method() === 'POST' && req.url().endsWith('/api/messages/send')) requests++
  })
  await page.evaluate(() => {
    const prototype = Storage.prototype
    window.originalSetItem = prototype.setItem
    prototype.setItem = function (key, value) {
      if (this === sessionStorage) throw new DOMException('Storage full.', 'QuotaExceededError')
      return window.originalSetItem.call(this, key, value)
    }
  })
  await compose(page, 'Privado')
  await page.click('#send')
  await page.waitForSelector('#send-error:text("Ative o armazenamento do separador")')
  assert.equal(requests, 0)
  assert.deepEqual(sent, [])
  await page.evaluate(() => {
    const prototype = Storage.prototype
    prototype.setItem = window.originalSetItem
    const originalRemoveItem = prototype.removeItem
    prototype.removeItem = function (key) {
      if (this === sessionStorage) throw new DOMException('Storage blocked.', 'SecurityError')
      return originalRemoveItem.call(this, key)
    }
  })
  await page.click('#send')
  await page.waitForSelector('#receipt:text("msg-1")')
  assert.equal(requests, 1)
  assert.equal(sent.length, 1)
})

test('canal • mostra até cinco selecionados, permite deslocar a lista e encolhe ao remover', async t => {
  const { page, token } = await setup(t)
  const headers = { 'x-api-key': token }
  const recipients = ['351911111111', '351922222222', '351933333333', '351944444444', '351955555555', '351966666666']
  for (const count of [1, 2, 3, 4, 5, 6]) {
    const data = { name: 'Lista ' + count, recipients: recipients.slice(0, count) }
    const response = await page.request.post(new URL('/api/channels', page.url()).href, { headers, data })
    assert.ok(response.ok())
  }
  await page.click('#channels-tab')
  const chosen = page.locator('#chosen')
  for (const count of [1, 3, 4, 5, 6, 2]) {
    await page.click('#channels li:has-text("Lista ' + count + '") button:text("Editar")')
    await page.waitForSelector('#editor[open]')
    assert.ok(await chosen.isVisible())
    assert.equal(await page.getAttribute('#selection', 'aria-expanded'), 'true')
    assert.equal(await chosen.evaluate(list => list.scrollHeight > list.clientHeight), count > 5)
    if (count === 6) {
      const gap = () => chosen.evaluate(list =>
        list.getBoundingClientRect().bottom - list.children[4].getBoundingClientRect().bottom)
      assert.equal(await gap(), 0)
      await chosen.locator('label').first().evaluate(row => { row.style.minHeight = '95px' })
      await page.waitForFunction(() => {
        const list = document.querySelector('#chosen')
        return list.getBoundingClientRect().bottom === list.children[4].getBoundingClientRect().bottom
      })
      await chosen.locator('label').last().scrollIntoViewIfNeeded()
      assert.ok(await chosen.evaluate(list => list.scrollTop > 0))
    }
    if (count === 2) {
      const before = await chosen.boundingBox()
      await chosen.locator('label').first().click()
      assert.equal(await chosen.locator('label').count(), 1)
      assert.ok((await chosen.boundingBox()).height < before.height)
      await chosen.locator('label').click()
      assert.ok(await chosen.isHidden())
      assert.equal(await page.getAttribute('#selection', 'aria-expanded'), 'false')
    }
    await page.click('#cancel-edit')
  }
})

test('canal • adicionar contacto atualiza os destinatários do agendamento no painel', async t => {
  const { page, token, sent } = await setup(t)
  const headers = { 'x-api-key': token }
  const post = (path, data) => page.request.post(new URL('/api/channels' + path, page.url()).href, { headers, data })
  const { id } = await (await post('', { name: 'Equipa', recipients: [phone] })).json()
  const scheduledAt = new Date(Date.now() + 3600000).toISOString()
  await post('/' + id + '/send', { scheduledAt, message: 'Amanhã' })
  await page.click('#channels-tab')
  await page.click('#channels button:text("Editar")')
  assert.ok(await page.isHidden('#channel-schedule-hint'))
  await page.check('#choices label[data-to="351900000000"] input')
  assert.ok(await page.isVisible('#channel-schedule-hint'))
  await page.click('#save-channel')
  await page.waitForSelector('#editor', { state: 'hidden' })
  await page.click('#schedules-tab')
  assert.match(await page.innerText('#schedule-items .send-recipient small'), /2 /)
  await page.click('#schedule-items [data-history-action=edit]')
  await page.waitForSelector('#composer[open]')
  assert.equal(await page.locator('#batch-targets li').count(), 2)
  assert.match(await page.innerText('#batch-targets'), /351900000000/)
  assert.equal(await page.locator('#schedule').evaluate(el => el.value), scheduledAt)
  assert.deepEqual(sent, [])
})

test('canal • remover contacto retira-o de imediato do agendamento no painel', async t => {
  const { page, token, sent } = await setup(t)
  const headers = { 'x-api-key': token }
  const post = (path, data) => page.request.post(new URL('/api/channels' + path, page.url()).href, { headers, data })
  const { id } = await (await post('', { name: 'Equipa', recipients: [phone, '351900000000'] })).json()
  const scheduledAt = new Date(Date.now() + 3600000).toISOString()
  await post('/' + id + '/send', { scheduledAt, message: 'Amanhã' })
  await page.click('#channels-tab')
  await page.click('#channels button:text("Editar")')
  await page.uncheck('#choices label[data-to="351900000000"] input')
  await page.click('#save-channel')
  await page.waitForSelector('#editor', { state: 'hidden' })
  await page.click('#schedules-tab')
  assert.match(await page.innerText('#schedule-items .send-recipient small'), /1 destinatário/)
  await page.click('#schedule-items [data-history-action=edit]')
  await page.waitForSelector('#composer[open]')
  assert.equal(await page.locator('#batch-targets li').count(), 1)
  assert.doesNotMatch(await page.innerText('#batch-targets'), /351900000000/)
  assert.deepEqual(sent, [])
})

test('canal • o painel recusa guardar e excluir com revisão desatualizada', async t => {
  const { page, token } = await setup(t)
  const headers = { 'x-api-key': token }
  const url = new URL('/api/channels', page.url()).href
  const data = { name: 'Inicial', recipients: [phone] }
  const channel = await (await page.request.post(url, { headers, data })).json()
  const item = url + '/' + channel.id
  await page.click('#channels-tab')
  await page.click('#channels button:text("Editar")')
  await page.fill('#channel-name', 'Alteração local')
  await page.request.put(item, { headers, data: { ...data, recipients: [group.id] } })
  await page.click('#save-channel')
  await page.waitForSelector('#edit-error:text("canal mudou")')
  await page.click('#cancel-edit')
  await page.click('#channels button:text("Excluir")')
  await page.request.put(item, { headers, data: { name: 'Última alteração', recipients: [group.id] } })
  await page.click('#confirmation [value=confirm]')
  await page.waitForSelector('#error:text("canal mudou")')
  const latest = await (await page.request.get(item, { headers })).json()
  assert.equal(latest.name, 'Última alteração')
  assert.deepEqual(latest.recipients, [group.id])
})

test('editor • formata texto, insere emojis e mostra pré-visualização', async t => {
  const { page, sent } = await setup(t, true)
  await page.click('#new-message')
  await page.fill('#target-search', phone)
  await page.fill('#message', 'Olá mundo')
  const selectWord = () => page.evaluate(() => {
    const field = document.querySelector('#message')
    field.focus()
    field.setSelectionRange(4, 9)
  })
  await selectWord()
  await page.click('[data-format=bold]')
  assert.equal(await page.inputValue('#message'), 'Olá *mundo*')
  assert.equal(await page.textContent('#preview-content strong'), 'mundo')
  await page.click('[data-format=bold]')
  assert.equal(await page.inputValue('#message'), 'Olá mundo')
  await selectWord()
  await page.click('[data-format=italic]')
  assert.equal(await page.inputValue('#message'), 'Olá _mundo_')
  assert.equal(await page.textContent('#preview-content em'), 'mundo')
  await page.evaluate(() => {
    const field = document.querySelector('#message')
    field.setSelectionRange(field.value.length, field.value.length)
  })
  await page.click('#emoji-toggle')
  await checkWidth(page)
  await page.click('#emoji-tabs button[aria-label="Comida e bebida"]')
  assert.ok(await page.isVisible('#emoji-panel'))
  assert.equal(await page.getAttribute('#emoji-tabs button[aria-label="Comida e bebida"]', 'aria-selected'), 'true')
  for (const query of ['sem-resultados-xyz', 'feliz']) {
    await page.fill('#emoji-search', query)
    await page.press('#emoji-search', 'Enter')
    assert.ok(await page.isVisible('#emoji-panel'))
    assert.equal(await page.inputValue('#message'), 'Olá _mundo_')
    assert.deepEqual(sent, [])
  }
  assert.ok(await page.locator('#emoji-list button').count() > 0)
  await page.locator('#emoji-list button').first().click()
  assert.equal(await page.inputValue('#message'), 'Olá _mundo_😀')
  await checkWidth(page)
  await page.click('#send')
  await page.waitForSelector('#receipt:text("msg-1")')
  assert.deepEqual(sent, [{ to: phone, message: 'Olá _mundo_😀' }])
})

test('localidade • Brasil acrescenta 55 ao DDD e número sem duplicar o indicativo', async t => {
  const { page, sent } = await setup(t, false, {}, 'pt-BR')
  assert.equal(await page.getAttribute('#manual', 'placeholder'), 'Ex.: +55 (11) 91234-5678')
  await page.click('#new-message')
  await page.fill('#target-search', '(11) 91234-5678')
  await page.fill('#message', 'Olá')
  assert.ok(await page.isEnabled('#send'))
  await page.click('#send')
  await page.waitForSelector('#receipt:text("msg-1")')
  assert.equal(sent[0].to, '5511912345678')
  await page.fill('#target-search', '55 11 91234-5678')
  await page.fill('#message', 'Olá novamente')
  await page.click('#send')
  await page.waitForSelector('#receipt:text("msg-2")')
  assert.equal(sent[1].to, '5511912345678')
  await page.fill('#target-search', '011 91234-5678')
  await page.fill('#message', 'Com prefixo nacional')
  await page.click('#send')
  await page.waitForSelector('#receipt:text("msg-3")')
  assert.equal(sent[2].to, '5511912345678')
})

test('localidade • Portugal acrescenta 351 e respeita indicativo explícito', async t => {
  const { page, sent } = await setup(t, false, {}, 'pt-PT')
  assert.equal(await page.getAttribute('#manual', 'placeholder'), 'Ex.: +351 912 345 678')
  await page.click('#new-message')
  await page.fill('#target-search', '912 345 678')
  await page.fill('#message', 'Olá')
  assert.ok(await page.isEnabled('#send'))
  await page.click('#send')
  await page.waitForSelector('#receipt:text("msg-1")')
  assert.equal(sent[0].to, '351912345678')
  await page.fill('#target-search', '+55 (11) 91234-5678')
  await page.fill('#message', 'Brasil')
  await page.click('#send')
  await page.waitForSelector('#receipt:text("msg-2")')
  assert.equal(sent[1].to, '5511912345678')
})

test('compositor • pesquisa e seleciona contacto, grupo ou canal', async t => {
  const { page, sent, token } = await setup(t)
  const headers = { 'x-api-key': token }
  const channelsUrl = new URL('/api/channels', page.url()).href
  assert.equal((await page.request.post(channelsUrl, { headers, data: { name: 'Equipa', recipients: [phone] } })).status(), 201)
  await page.waitForSelector('#contacts li')
  await page.waitForSelector('#groups li', { state: 'attached' })
  await page.click('#new-message')
  const search = page.locator('#target-search')
  assert.equal(await page.locator('input#phone').count(), 0)
  assert.equal(await page.textContent('label[for=target-search]'), 'Contacto, grupo, canal ou número')
  await search.click()
  await page.waitForSelector('#target-options [role=option]')
  await search.fill('joao')
  await page.waitForSelector('#target-options [role=option]')
  assert.equal(await page.locator('#target-options [role=option]').count(), 1)
  assert.match(await page.textContent('#target-options [role=option]'), /João <Teste>/)
  await page.locator('#target-options [role=option]').click()
  assert.equal(await page.textContent('#picked-targets small'), '+' + phone)
  assert.equal(await page.textContent('#picked-targets span'), 'João <Teste>')
  assert.ok(await page.isHidden('#target-clear'))
  await page.click('#picked-targets button')
  assert.ok(await page.isHidden('#target-clear'))
  assert.equal(await page.inputValue('#target-search'), '')
  await search.focus()
  await search.fill('avisos')
  await page.waitForSelector('#target-options [role=option]')
  assert.equal(await page.getAttribute('#target-options [role=option]', 'aria-disabled'), 'true')
  await page.locator('#target-options [role=option]').dispatchEvent('click')
  assert.equal(await page.inputValue('#target-search'), 'avisos')
  assert.ok(await page.isHidden('#target-clear'))
  await search.fill('projeto')
  await page.waitForSelector('#target-options [role=option]')
  await page.keyboard.press('Enter')
  assert.equal(await page.textContent('#picked-targets span'), 'Projeto <teste>')
  assert.ok(await page.isEnabled('#target-search'))
  await page.fill('#message', 'Olá grupo')
  assert.ok(await page.isEnabled('#send'))
  await page.click('#send')
  await page.waitForSelector('#receipt:text("msg-1")')
  assert.deepEqual(sent, [{ to: group.id, message: 'Olá grupo' }])
  await page.click('#cancel')
  await page.click('#new-message')
  await search.focus()
  await search.fill('equipa')
  await page.waitForSelector('#target-options [role=option]:has-text("Equipa")')
  await page.locator('#target-options [role=option]').click()
  assert.equal(await page.textContent('#picked-targets span'), 'Equipa')
  assert.ok(await page.isEnabled('#target-search'))
  await page.fill('#message', 'Olá canal')
  await page.click('#send')
  await page.waitForSelector('#reports[open]')
  await page.waitForSelector('#progress:text("Enviada")')
  assert.deepEqual(sent.map(item => item.to), [group.id, phone])
  await page.click('#close-report')
  await page.click('#new-message')
  await search.focus()
  await search.fill('equipa')
  await page.waitForSelector('#target-options [role=option]:has-text("Equipa")')
  await page.locator('#target-options [role=option]').click()
  assert.ok(await page.isEnabled('#target-search'))
  await page.click('#picked-targets button')
  assert.ok(await page.isEnabled('#target-search'))
  assert.equal(await page.inputValue('#target-search'), '')
  await page.click('#cancel')
})

test('compositor • expande para /compose, preserva e edita o rascunho e volta ao painel', async t => {
  const { page } = await setup(t)
  await compose(page, 'Rascunho')
  const expandBox = await page.locator('#composer-expand').boundingBox()
  const closeBox = await page.locator('#composer-close').boundingBox()
  assert.ok(expandBox.x + expandBox.width <= closeBox.x)
  assert.equal(expandBox.y, closeBox.y)
  assert.equal(expandBox.width, expandBox.height)
  await page.click('#composer-expand')
  await page.waitForSelector('#composer[data-fullpage][open]')
  assert.equal(new URL(page.url()).pathname, '/compose')
  assert.equal(await page.title(), 'Nova mensagem • WhatsApp API')
  assert.equal(await page.inputValue('#message'), 'Rascunho')
  assert.equal(await page.inputValue('#target-search'), phone)
  assert.ok(await page.isHidden('#composer-expand'))
  assert.ok(await page.isVisible('#compose-back'))
  const box = await page.locator('#composer').boundingBox()
  const viewport = page.viewportSize()
  assert.ok(box.width >= viewport.width - 1 && box.height >= viewport.height - 1)
  assert.ok(await page.evaluate(() => document.querySelector('#composer').matches(':modal')))
  await checkWidth(page)
  await page.fill('#message', 'Rascunho editado')
  await page.click('#compose-back')
  await page.waitForSelector('#composer', { state: 'hidden' })
  assert.equal(new URL(page.url()).pathname, '/')
  assert.ok(await page.isVisible('#dashboard'))
  assert.ok(await page.isHidden('#compose-back'))
})

test('telemóvel • /compose abre página inteira após autenticação e Escape volta ao painel', async t => {
  const { page, token } = await setup(t, true)
  await page.goto(new URL('/compose', page.url()).href)
  await page.fill('#token', token)
  await page.click('#access button[type=submit]')
  await page.waitForSelector('#composer[data-fullpage][open]')
  assert.equal(new URL(page.url()).pathname, '/compose')
  assert.ok(await page.isHidden('#composer-expand'))
  assert.ok(await page.isVisible('#compose-back'))
  await page.fill('#message', 'Texto no telemóvel')
  await checkWidth(page)
  await page.keyboard.press('Escape')
  await page.waitForSelector('#composer', { state: 'hidden' })
  assert.equal(new URL(page.url()).pathname, '/')
  assert.ok(await page.isVisible('#draft-recovery'))
  await page.click('#draft-resume')
  assert.equal(await page.inputValue('#message'), 'Texto no telemóvel')
})

test('painel • estado e separadores cabem sem sobreposição em ecrãs estreitos', async t => {
  const { page } = await setup(t, true)
  for (const width of [320, 360, 390, 511, 600, 701, 851]) {
    await page.setViewportSize({ width, height: 640 })
    await checkWidth(page)
    const status = await page.locator('#status').boundingBox()
    const theme = await page.locator('#theme-toggle').boundingBox()
    assert.ok(status.x + status.width <= theme.x, 'Estado sobreposto a ' + width + ' px')
    const tabsFit = await page.locator('#panel .tabs button').evaluateAll(tabs =>
      tabs.every(tab => tab.scrollWidth <= tab.clientWidth && tab.clientHeight >= 44))
    assert.ok(tabsFit, 'Separadores sem espaço a ' + width + ' px')
  }
})

for (const mobile of [false, true]) {
  test('nova mensagem • vários destinatários no ' + (mobile ? 'telemóvel' : 'computador'), async t => {
    const { page, sent, token } = await setup(t, mobile)
    await page.request.post(new URL('/api/channels', page.url()).href, {
      headers: { 'x-api-key': token }, data: { name: 'Equipa', recipients: [phone] }
    })
    await page.waitForSelector('#contacts li')
    await page.click('#new-message')
    const pick = async term => {
      await page.fill('#target-search', term)
      await page.locator('#target-options [role=option]').first().click()
    }
    await pick('joao')
    await page.fill('#message', 'Para todos')
    await pick('ana')
    await page.waitForSelector('#target-summary:text("2 destinos únicos")')
    assert.ok(await page.isHidden('.target-picker .clear-search'))
    assert.equal(await page.locator('#individual input').count(), 1)
    assert.ok(await page.isVisible('#picked-targets'))
    assert.ok(await page.isVisible('#target-clear'))
    await checkWidth(page)
    await page.fill('#target-search', 'joao')
    await page.click('.target-picker .clear-search')
    assert.equal(await page.inputValue('#target-search'), '')
    assert.equal(await page.locator('#picked-targets button').count(), 2)
    await page.fill('#target-search', 'joao')
    assert.equal(await page.locator('#target-options [role=option]').count(), 0)
    await page.keyboard.press('Escape')
    await page.click('#picked-targets button:last-child')
    assert.equal(await page.textContent('#picked-targets small'), '+' + phone)
    assert.equal(await page.inputValue('#message'), 'Para todos')
    await pick('ana')
    await pick('equipa')
    await pick('projeto')
    await page.waitForSelector('#target-summary:text("3 destinos únicos")')
    assert.equal(await page.locator('#picked-targets button').count(), 4)
    await checkWidth(page)
    await page.click('#send')
    await page.waitForSelector('#progress:text("Enviada")')
    assert.deepEqual(sent.map(item => item.to).sort(), [phone, '351900000000', group.id].sort())
    await page.click('#close-report')
    await page.click('#new-message')
    assert.equal(await page.locator('#picked-targets button').count(), 0)
  })
}

test('nova mensagem • ignora pré-visualização antiga e agenda a seleção atual', async t => {
  const { page, sent } = await setup(t)
  await trackActionSounds(page)
  await page.waitForSelector('#contacts li')
  await page.click('#new-message')
  const pick = async term => {
    await page.fill('#target-search', term)
    await page.keyboard.press('Enter')
  }
  await pick('ana')
  await page.fill('#message', 'Mais tarde')
  const pending = new Promise(resolve => page.route('**/batch/preview', resolve, { times: 1 }))
  await pick('joao')
  const route = await pending
  assert.ok(await page.isDisabled('#send'))
  await page.click('#picked-targets button:last-child')
  await route.fulfill({ json: { version: 'antiga', recipients: [phone, '351900000000'] } })
  await page.fill('#target-search', 'joao')
  await page.keyboard.press('Enter')
  await page.waitForSelector('#target-summary:text("2 destinos únicos")')
  await page.locator('#schedule').evaluate(field => {
    const date = new Date(Date.now() + 3600000)
    date.setMinutes(date.getMinutes() - date.getTimezoneOffset())
    field.value = date.toISOString().slice(0, 16)
    field.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await page.click('#send:text("Agendar")')
  await page.waitForSelector('#receipt:text("Mensagem agendada")')
  assert.ok(await page.isHidden('.send-success'))
  assert.equal(await page.evaluate(() => window.sounds.length), 0)
  assert.deepEqual(sent, [])
  assert.ok(await page.isVisible('#receipt-actions'))
  await page.click('#new-message-after')
  assert.ok(await page.isEnabled('#target-search'))
  assert.ok(await page.isDisabled('#send'))
})

test('agendamentos • atualiza o tempo restante até ao horário previsto', async t => {
  const { page } = await setup(t)
  const now = new Date('2030-01-01T10:00:00Z')
  await page.clock.install({ time: now })
  await page.clock.pauseAt(new Date(now.getTime() + 1000))
  const scheduledAt = new Date(now.getTime() + 6000).toISOString()
  let finished = false
  await page.route(/\/api\/history\?status=scheduled/, route => route.fulfill({
    json: { items: finished ? [] : [{ sendId: 'schedule-1', mode: 'person', target: phone, scheduledAt, message: 'Mais tarde' }] }
  }))
  await page.click('#schedules-tab')
  const countdown = page.locator('#schedule-items [data-scheduled-at]')
  await countdown.filter({ hasText: /^dentro de 5 segundos$/ }).waitFor()
  await page.clock.runFor(2000)
  assert.equal(await countdown.textContent(), 'dentro de 3 segundos')
  await page.clock.runFor(3000)
  assert.equal(await countdown.textContent(), 'Pendente')
  finished = true
  await page.clock.runFor(2500)
  await countdown.waitFor({ state: 'detached', timeout: 1500 })
  assert.ok(await page.isVisible('#schedule-info'))
})

for (const mobile of [false, true]) {
  test('número não guardado • envio direto pela pesquisa no ' + (mobile ? 'telemóvel' : 'computador'), async t => {
    const { page, sent } = await setup(t, mobile, {}, 'pt-PT')
    await page.click('#new-message')
    await page.fill('#target-search', '913 456 789')
    await page.fill('#message', 'Número novo')
    await page.click('#send')
    await page.waitForSelector('#receipt:text("msg-1")')
    assert.deepEqual(sent, [{ to: '351913456789', message: 'Número novo' }])
    await page.fill('#message', 'Segunda mensagem')
    await page.fill('#target-search', '912')
    await page.keyboard.press('Enter')
    assert.ok(await page.isDisabled('#send'))
    assert.equal(await page.locator('#picked-targets button').count(), 0)
    await page.fill('#target-search', '+55 (11) 91234-5678')
    await page.keyboard.press('Enter')
    assert.equal(await page.textContent('#picked-targets span'), '+5511912345678')
    await page.fill('#target-search', '913 456 789')
    assert.ok(await page.isDisabled('#send'))
    await page.keyboard.press('Enter')
    await page.waitForSelector('#target-summary:text("2 destinos únicos")')
    await page.click('#send')
    await page.waitForSelector('#progress:text("Enviada")')
    assert.deepEqual(sent.slice(1).map(item => item.to).sort(), ['351913456789', '5511912345678'])
  })
}

test('destinos • distingue contactos guardados de números novos pelo ícone', async t => {
  const { page } = await setup(t, false, {}, 'pt-PT')
  await page.waitForSelector('#contacts li')
  await page.click('#new-message')
  for (const number of ['912 345 678', '00351 900 000 000', '+351 913 456 789']) {
    await page.fill('#target-search', number)
    await page.keyboard.press('Enter')
  }
  const icons = page.locator('#picked-targets button svg:first-child use')
  assert.deepEqual(await icons.evaluateAll(nodes => nodes.map(node => node.getAttribute('href'))),
    ['#person', '#person', '#handset'])
  assert.match(await page.getAttribute('#picked-targets button:last-child', 'aria-label'), /Número não guardado/)
})

for (const mobile of [false, true]) {
  test('biblioteca • criação, cópia, prévia e uso no ' + (mobile ? 'telemóvel' : 'computador'), async t => {
    const { page, sent } = await setup(t, mobile)
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    if (mobile) {
      await page.emulateMedia({ reducedMotion: 'reduce' })
      await page.click('#theme-toggle')
    }
    await page.click('[href="/placeholders"]')
    await page.waitForSelector('#automatic-list li')
    assert.equal(await page.locator('#automatic-list li').count(), 13)
    await page.click('#library-create')
    await page.fill('#entry-name', 'empresa')
    await page.fill('#entry-value', 'Empresa antiga')
    await page.click('#library-form .primary')
    await page.click('#library-list button:text("Editar")')
    await page.fill('#entry-value', '*Loja* 👋')
    await page.click('#library-form .primary')
    await page.waitForSelector('#library-list small:text("Loja")')
    await checkWidth(page)
    await page.click('[href="/templates"]')
    await page.click('#library-create')
    await page.fill('#template-name', '  \u200B  ')
    await page.fill('#message', 'Olá {primeironome}, ')
    assert.ok(await page.isDisabled('#send'))
    await page.fill('#template-name', 'Saudação')
    assert.ok(await page.isEnabled('#send'))
    await page.click('#insert-placeholder')
    await page.fill('#picker-search', 'empresa')
    await page.click('#picker-list button:has-text("empresa")')
    await page.waitForSelector('#preview-content strong:text("Loja")')
    assert.equal(await page.textContent('#preview-content'), 'Olá João, Loja 👋')
    await checkWidth(page)
    await page.click('#send:text("Guardar")')
    await page.click('#library-list button:text("Duplicar")')
    await page.fill('#template-name', 'Cópia')
    await page.click('#send')
    await page.waitForSelector('#library-list strong:text("Cópia")')
    await page.fill('#library-search', 'copia')
    assert.equal(await page.locator('#library-list li').count(), 1)
    await page.click('#library-list button:text("Editar")')
    await page.fill('#template-name', 'Cópia revista')
    await page.click('#composer-expand')
    await page.waitForSelector('#composer[data-fullpage][open]')
    assert.equal(new URL(page.url()).pathname, '/compose')
    assert.equal(await page.title(), 'Editar mensagem predefinida • WhatsApp API')
    assert.equal(await page.inputValue('#template-name'), 'Cópia revista')
    assert.equal(await page.inputValue('#message'), 'Olá {primeironome}, {empresa}')
    await page.waitForSelector('#preview-content strong:text("Loja")')
    for (const selector of ['#individual', '#schedule', '#save-template', '#choose-template']) {
      assert.ok(await page.isHidden(selector))
    }
    await checkWidth(page)
    await page.fill('#message', 'Despedida')
    await page.click('#compose-back')
    await page.waitForSelector('#composer[open]:not([data-fullpage])')
    assert.equal(await page.inputValue('#message'), 'Despedida')
    assert.equal(await page.inputValue('#template-name'), 'Cópia revista')
    await page.click('#composer-expand')
    await page.click('#send:text("Guardar")')
    await page.waitForSelector('#library-list small:text("Despedida")')
    assert.equal(new URL(page.url()).pathname, '/templates')
    assert.equal(await page.inputValue('#library-search'), 'copia')
    assert.equal(await page.textContent('#library-list strong'), 'Cópia revista')
    assert.deepEqual(sent, [])
    await page.fill('#library-search', 'despedida')
    await page.click('#library-list button:text("Excluir")')
    await page.click('#confirmation [value=confirm]')
    await page.waitForSelector('#library-info:text("Sem resultados")')
    await page.fill('#library-search', 'empresa')
    await checkWidth(page)
    await page.click('#library-list button:text("Usar mensagem")')
    await page.waitForSelector('#composer[data-fullpage]')
    assert.equal(await page.inputValue('#message'), 'Olá {primeironome}, {empresa}')
    await page.fill('#target-search', 'Ana')
    await page.keyboard.press('Enter')
    await page.waitForSelector('#preview-content:text("Olá Ana")')
    await page.fill('#message', 'Rascunho')
    await page.click('#choose-template')
    await page.fill('#picker-search', 'saudacao')
    await page.click('#picker-list button')
    await page.click('#confirmation [value=cancel]')
    assert.equal(await page.inputValue('#message'), 'Rascunho')
    await page.click('#picker-list button')
    await page.click('#confirmation [value=confirm]')
    await page.waitForSelector('#preview-content:text("Olá Ana")')
    await checkWidth(page)
    await page.click('#send')
    await page.waitForSelector('#receipt:text("msg-1")')
    assert.deepEqual(sent, [{ to: '351900000000', message: 'Olá Ana, *Loja* 👋' }])
    await page.click('#compose-back')
    await page.click('#history-tab')
    await page.waitForSelector('#history-items .report-message:text("Olá Ana")')
    await page.click('#history-items summary')
    await page.waitForSelector('#history-items details .report-message:text("{empresa}")')
    await page.click('#history-items button:text("Resultados")')
    await page.waitForSelector('#results .message-id code:text("msg-1")')
    assert.match(await page.textContent('#progress'), /Enviada/)
    assert.equal(await page.textContent('#results > .report-message'), 'Olá {primeironome}, {empresa}')
    assert.equal(await page.textContent('#results div .report-message'), 'Olá Ana, *Loja* 👋')
    assert.ok(await page.isHidden('#all-sends'))
    await checkWidth(page)
    assert.deepEqual(errors, [])
  })
}

test('biblioteca • navegar e cancelar a edição em página inteira não grava nem envia o modelo', async t => {
  const { page, token, sent } = await setup(t, false, {}, 'pt-BR')
  const url = new URL('/api/templates', page.url()).href
  const headers = { 'x-api-key': token }
  const original = await (await page.request.post(url, {
    headers, data: { name: 'Boas-vindas', message: 'Olá!' }
  })).json()
  await page.click('[href="/templates"]')
  await page.click('#library-list button:text("Editar")')
  await page.click('#composer-expand')
  await page.fill('#template-name', 'Alteração')
  await page.fill('#message', 'Rascunho')
  await page.goBack()
  await page.waitForSelector('#composer[open]:not([data-fullpage])')
  await page.goForward()
  await page.waitForSelector('#composer[open][data-fullpage]')
  assert.equal(await page.inputValue('#template-name'), 'Alteração')
  assert.equal(await page.inputValue('#message'), 'Rascunho')
  assert.equal(await page.textContent('#send'), 'Salvar')
  await page.click('#cancel')
  await page.waitForURL('**/templates')
  await page.waitForSelector('#library-list strong:text("Boas-vindas")')
  assert.ok(await page.isHidden('#composer'))
  assert.ok(await page.isHidden('#draft-recovery'))
  assert.deepEqual(await (await page.request.get(url, { headers })).json(), [original])
  await page.goBack()
  await page.waitForSelector('#dashboard')
  assert.deepEqual(sent, [])
})

test('biblioteca • guardar no editor, alternar a prévia numa seleção e conferir resultados', async t => {
  const { page, sent } = await setup(t, true)
  await page.waitForSelector('#contacts li')
  await page.click('#new-message')
  await page.fill('#message', '  \u200B  ')
  assert.ok(await page.isDisabled('#save-template'))
  await page.fill('#message', 'Para {nome}')
  await page.click('#save-template')
  assert.equal(await page.getAttribute('#entry-name', 'placeholder'), 'Nome do modelo')
  await page.fill('#entry-name', '  \u200B  ')
  await page.click('#library-form .primary')
  assert.equal(await page.getAttribute('#entry-name', 'aria-invalid'), 'true')
  assert.ok(await page.isVisible('#library-error'))
  await page.fill('#entry-name', 'Convite')
  await page.click('#library-form .primary')
  await page.waitForSelector('#receipt:text("guardada")')
  for (const name of ['joao', 'ana']) {
    await page.fill('#target-search', name)
    await page.keyboard.press('Enter')
  }
  await page.waitForSelector('#preview-to:visible')
  await page.waitForSelector('#preview-content:text("João")')
  await page.selectOption('#preview-to', '351900000000')
  await page.waitForSelector('#preview-content:text("Para Ana")')
  await checkWidth(page)
  await page.click('#send')
  await page.waitForSelector('#progress:text("Enviada")')
  assert.deepEqual(sent.map(row => row.message), ['Para João <Teste>', 'Para Ana'])
  assert.match(await page.textContent('#results'), /Para João <Teste>/)
  assert.match(await page.textContent('#results'), /Para Ana/)
  await page.click('#close-report')
  await page.click('#history-tab')
  await page.click('#history-items summary:text("Destinatários")')
  await page.waitForSelector('#history-items .history-targets span')
  assert.deepEqual(await page.locator('#history-items .history-targets span').allTextContents(),
    ['João <Teste> · +' + phone, 'Ana · +351900000000'])
  await page.click('#history-items button:text("Resultados")')
  await page.waitForSelector('#results .report-message:text("Para Ana")')
})

for (const mobile of [false, true]) {
  test('disposição • primeiro contacto e ações visíveis no ' + (mobile ? 'telemóvel' : 'computador'), async t => {
    const { page } = await setup(t, mobile)
    await page.waitForSelector('#contacts li')
    await page.waitForSelector('#activity-summary')
    const contact = await page.locator('#contacts li').first().boundingBox()
    const description = await page.locator('#people .screen-description').boundingBox()
    const search = await page.locator('#contact-filter').boundingBox()
    assert.ok(description && search && search.y >= description.y + description.height)
    assert.ok(contact.y <= (mobile ? 540 : 430), 'Primeiro contacto a ' + contact.y)
    assert.ok(contact.height >= 60 && contact.height <= 64)
    assert.ok(contact.y + contact.height <= page.viewportSize().height)
    if (!mobile) assert.equal((await page.locator('header nav').boundingBox()).height, 64)

    const widths = mobile ? [320, 360, 390, 510, 600, 700] : [760, 768, 850, 1024, 1280, 1440]
    for (const width of widths) {
      await page.setViewportSize({ width, height: mobile ? 640 : 800 })
      await checkWidth(page)
      const action = await page.getByRole('button', { name: 'Nova mensagem', exact: true }).boundingBox()
      const heading = await page.locator('.heading').boundingBox()
      const summary = await page.locator('#activity-summary').boundingBox()
      assert.ok(summary.height <= (width <= 560 ? 40 : 32), 'Resumo compacto a ' + width)
      const title = await page.locator('.heading h1').boundingBox()
      assert.ok(title.x + title.width <= action.x && title.y < action.y + action.height, 'Título a ' + width)
      assert.ok(heading.height <= (width >= 760 ? 44 : 96), 'Cabeçalho a ' + width)
      const buttons = page.locator('nav :is(button,a.plain), .heading :is(button,a), #people button, #panel [role=tab]')
      const covered = await buttons.evaluateAll((items, touch) => items.filter(item => {
        const { x, y, width, height } = item.getBoundingClientRect()
        if (!height) return false
        if (touch && height < 44) return true
        const cy = y + height / 2
        return cy < innerHeight && !item.contains(document.elementFromPoint(x + width / 2, cy))
      }).map(item => item.id || item.textContent), mobile)
      assert.deepEqual(covered, [], 'Ações sobrepostas ou pequenas a ' + width)
    }
  })
}

test('disposição • editor em página inteira mantém o envio no ecrã', async t => {
  const { page } = await setup(t)
  await page.click('#new-message')
  await page.click('#composer-expand')
  const send = await page.locator('#send').boundingBox()
  assert.ok(send.y + send.height <= 800)
  assert.equal(await page.locator('#composer').evaluate(dialog => dialog.scrollTop), 0)
  const initial = await page.locator('#message').boundingBox()
  await page.setViewportSize({ width: 1280, height: 1000 })
  assert.ok((await page.locator('#message').boundingBox()).height > initial.height)
})

test('disposição • /compose só permite deslocar o conteúdo do editor e liberta o painel ao voltar', async t => {
  const { page, wa } = await setup(t)
  wa.contacts = () => Array.from({ length: 30 }, (_, i) => ({ name: 'Pessoa ' + i, phone: String(351910000000 + i) }))
  await page.click('#contact-reload')
  await page.waitForSelector('#contacts li:nth-child(30)')
  await page.click('#new-message')
  await page.click('#composer-expand')
  const editor = page.locator('#composer[data-fullpage][open]')
  await editor.waitFor()
  const scrollDown = async () => {
    await page.mouse.move(8, 100)
    await page.mouse.wheel(0, 4000)
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  }
  await scrollDown()
  assert.equal(await page.evaluate(() => scrollY), 0)
  assert.equal((await editor.boundingBox()).y, 0)
  await page.setViewportSize({ width: 360, height: 480 })
  await page.fill('#message', 'Mensagem longa\n'.repeat(60))
  await page.waitForSelector('#message-preview')
  await scrollDown()
  await page.waitForFunction(() => document.querySelector('#send').getBoundingClientRect().bottom <= innerHeight)
  assert.ok(await editor.evaluate(node => node.scrollTop > 0))
  await scrollDown()
  assert.equal(await page.evaluate(() => scrollY), 0)
  assert.ok((await page.locator('#send').boundingBox()).y > 0)
  await page.click('#compose-back')
  await scrollDown()
  await page.waitForFunction(() => scrollY > 0)
})

test('disposição • Limpar, Cancelar e Aplicar horários cabem no rodapé do calendário', async t => {
  const { page } = await setup(t)
  await page.click('#new-message')
  for (const width of [1280, 360, 320]) {
    await page.setViewportSize({ width, height: 800 })
    await page.click('.sp-trigger')
    await page.waitForSelector('.sp-actions:visible')
    const buttons = await page.locator('.sp-actions:visible button').evaluateAll(nodes => nodes.map(button => {
      const { width, height, top } = button.getBoundingClientRect()
      return { width, height, top, fits: button.scrollWidth <= button.clientWidth }
    }))
    assert.equal(buttons.length, 3)
    for (const button of buttons) {
      assert.ok(Math.abs(button.width - buttons[0].width) < 1)
      assert.equal(button.height, buttons[0].height)
      assert.equal(button.top, buttons[0].top)
      assert.ok(button.fits)
    }
    await page.click('.sp-cancel')
  }
})

test('disposição • o calendário continua aberto ao deslocar a lista dentro dele', async t => {
  const { page } = await setup(t, true)
  await page.setViewportSize({ width: 320, height: 420 })
  await page.click('#new-message')
  await page.click('.sp-trigger')
  const popup = page.locator('.sp-scroll')
  assert.ok(await popup.evaluate(async node => {
    const start = node.scrollTop
    node.scrollTop = start ? 0 : node.scrollHeight
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    return start !== node.scrollTop
  }), 'O calendário deve permitir deslocação interna')
  assert.ok(await popup.isVisible())
  await checkWidth(page)
  await page.click('.sp-preset[data-preset="1"]')
  await page.click('.sp-confirm')
  assert.ok(await popup.isHidden())
  assert.ok(await page.isVisible('.sp-clear'))
  const scheduled = await page.locator('#schedule').evaluate(el => el.value)
  assert.ok(scheduled)
  await page.click('.sp-trigger')
  await page.click('.sp-preset[data-preset="7"]')
  await page.keyboard.press('Escape')
  assert.ok(await page.isVisible('#composer'))
  assert.equal(await page.locator('#schedule').evaluate(el => el.value), scheduled)
  assert.equal(await page.textContent('#send'), 'Agendar')
  await page.click('.sp-clear')
  assert.equal(await page.textContent('#send'), 'Enviar')
})

test('disposição • filtros do histórico aproveitam a largura disponível', async t => {
  const { page } = await setup(t, true)
  await page.click('#history-tab')
  for (const id of ['history-search', 'history-mode', 'history-status']) {
    assert.ok(await page.isVisible('label[for="' + id + '"]'))
  }
  for (const width of [320, 390, 600, 700, 768, 1024]) {
    await page.setViewportSize({ width, height: 640 })
    await checkWidth(page)
    const filters = await page.locator('#history .history-filters').boundingBox()
    const status = await page.locator('#history-status').boundingBox()
    assert.ok(Math.abs(filters.x + filters.width - status.x - status.width) <= 1, 'Filtros a ' + width)
  }
})

test('disposição • agendamentos e histórico preservam datas, estados e textos longos', async t => {
  const { page } = await setup(t, true)
  const scheduledAt = new Date(Date.now() + 3600000).toISOString()
  const item = {
    ...historyFixture(), name: 'Equipa'.repeat(20), message: 'A'.repeat(250),
    scheduledAt, status: 'pending', finishedAt: null
  }
  await page.route(/\/api\/history\?/, route => route.fulfill({ json: { items: [item] } }))
  for (const tab of ['schedules', 'history']) {
    await page.click('#' + tab + '-tab')
    const row = page.locator('#' + tab + ' li')
    await row.waitFor()
    assert.equal(await row.locator('time[datetime="' + scheduledAt + '"]').count(), 1)
    if (tab === 'history') {
      assert.equal(await row.locator('[data-status]').innerText(), 'Agendada')
      assert.equal(await row.locator('time[datetime="' + item.createdAt + '"]').count(), 1)
    } else assert.ok(await row.locator('[data-scheduled-at]').isVisible())
    for (const width of [320, 375, 700, 768, 881, 1024, 1280]) {
      await page.setViewportSize({ width, height: 640 })
      assert.ok(await row.evaluate(node => node.scrollWidth <= node.clientWidth), tab + ' a ' + width)
      if (tab === 'history') {
        const actions = row.locator('.group-actions .plain')
        assert.ok(await actions.evaluateAll(buttons => buttons.every(button => {
          const label = document.createRange()
          label.selectNodeContents(button.querySelector('span') || button.firstChild)
          return button.offsetTop === buttons[0].offsetTop && label.getClientRects().length <= 1 &&
            button.scrollWidth <= button.clientWidth
        })), 'Ações do histórico numa só linha a ' + width)
      }
      assert.equal(await row.locator('.report-message').innerText(), item.message)
      assert.ok(await row.locator('button').evaluateAll(buttons => buttons.every(button => button.offsetHeight >= 44)))
    }
  }
})

test('histórico e agendamentos • só mensagens cortadas abrem o texto completo pelo botão', async t => {
  const { page } = await setup(t)
  const scheduledAt = new Date(Date.now() + 3600000).toISOString()
  const long = 'Olá 👋\n\n' + 'Uma linha de texto longo.\n'.repeat(60) + 'Fim <teste>'
  const items = [long, 'Até amanhã!', 'A'.repeat(100)].map((message, index) => ({
    ...historyFixture(index), message, scheduledAt, status: 'pending', finishedAt: null
  }))
  await page.route(/\/api\/history\?/, route => route.fulfill({ json: { items } }))
  const dialog = page.locator('#full-message')
  for (const tab of ['history', 'schedules']) {
    await page.setViewportSize({ width: 320, height: 640 })
    await page.click('#' + tab + '-tab')
    const rows = page.locator('#' + tab + ' .send-row')
    const more = rows.first().getByRole('button', { name: 'Ver mensagem completa' })
    await more.waitFor()
    assert.ok(await rows.nth(1).locator('.view-full-message').isHidden())
    const preview = rows.first().locator('.report-message')
    assert.ok(await preview.evaluate(node => node.clientHeight <= 3 * parseFloat(getComputedStyle(node).lineHeight) + 1))
    await preview.click()
    assert.ok(await dialog.isHidden())
    const responsive = rows.nth(2).locator('.view-full-message')
    await responsive.waitFor()
    await page.setViewportSize({ width: 680, height: 640 })
    await responsive.waitFor({ state: 'hidden' })
    await page.setViewportSize({ width: 320, height: 640 })
    await more.press('Enter')
    await dialog.waitFor()
    assert.equal(await dialog.locator('.report-message').textContent(), long)
    assert.ok(await dialog.locator('.report-message').evaluate(node => node.scrollHeight > node.clientHeight))
    await checkWidth(page)
    if (tab === 'history') await page.keyboard.press('Escape')
    else await dialog.locator('.modal-close').click()
    await dialog.waitFor({ state: 'hidden' })
    assert.ok(await more.evaluate(node => node === document.activeElement))
  }
})

test('visual • o primeiro botão de envio é pintado por inteiro nos dois temas', async t => {
  const { page } = await setup(t, true)
  await page.waitForSelector('#activity-summary')
  const button = page.locator('#contacts li:first-child button.primary')
  for (const [colorScheme, tint] of [['light', [228, 248, 238]], ['dark', [22, 63, 53]]]) {
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
    const box = await button.boundingBox()
    // Capturar o ecrã, sem a deslocação automática das capturas de elementos.
    const png = await page.screenshot()
    const samples = await page.evaluate(async ({ box, data }) => {
      const bytes = Uint8Array.from(atob(data), c => c.charCodeAt(0))
      const image = await createImageBitmap(new Blob([bytes], { type: 'image/png' }))
      const ctx = new OffscreenCanvas(image.width, image.height).getContext('2d')
      ctx.drawImage(image, 0, 0)
      const x = box.x + box.width / 2
      return [box.y + 6, box.y + box.height - 6].map(y => [...ctx.getImageData(x, y, 1, 1).data].slice(0, 3))
    }, { box, data: png.toString('base64') })
    assert.deepEqual(samples, [tint, tint], colorScheme)
  }
})

test('disposição • nomes longos não ocultam ações nem alargam a seleção', async t => {
  const { page, wa } = await setup(t, true)
  await page.setViewportSize({ width: 320, height: 640 })
  const name = 'Contacto'.repeat(16)
  wa.contacts = () => [{ name, phone }]
  await page.click('#contact-reload')
  await page.getByText(name, { exact: true }).waitFor()
  await page.check('#contacts-select-all')
  await checkWidth(page)
  for (const selector of ['#people', '#contacts li', '#batch-list']) {
    assert.ok(await page.locator(selector).evaluate(node => node.scrollWidth <= node.clientWidth), selector)
  }
  await page.click('#batch-toggle')
  await page.click('#batch-list button')
  await page.click('#contacts li button.primary')
  await checkWidth(page)
  await page.click('#cancel')
})

test('agendamentos • permite saltar diretamente para outro mês e ano', async t => {
  const { page } = await setup(t)
  await page.clock.setFixedTime(new Date('2030-08-01T10:00:00'))
  await page.setViewportSize({ width: 320, height: 640 })
  await page.click('#new-message')
  await page.click('.sp-trigger')
  const year = page.locator('.sp-year')
  assert.deepEqual(await year.locator('option').allTextContents(), Array.from({ length: 11 }, (_, i) => String(2030 + i)))
  assert.equal(await year.inputValue(), '2030')
  assert.ok(await page.isDisabled('.sp-nav[data-step="-12"]'))
  await year.click()
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Enter')
  assert.equal(await year.inputValue(), '2031')
  await year.click()
  await page.keyboard.press('Escape')
  assert.ok(await page.isVisible('.sp-popover'))
  await page.locator('.sp-month').selectOption({ label: 'Dezembro' })
  await year.selectOption('2040')
  assert.ok(await page.isDisabled('.sp-next'))
  assert.ok(await page.isDisabled('.sp-nav[data-step="12"]'))
  await page.press('.sp-day[data-d="31"]', 'ArrowRight')
  assert.equal(await year.inputValue(), '2040')
  await year.selectOption('2030')
  await page.click('.sp-next')
  assert.equal(await page.inputValue('.sp-year'), '2031')
  assert.equal(await page.locator('.sp-month option:checked').textContent(), 'Janeiro')
  await page.click('.sp-prev')
  await year.selectOption('2034')
  await page.click('.sp-nav[data-step="12"]')
  assert.equal(await page.inputValue('.sp-year'), '2035')
  await page.click('.sp-nav[data-step="-12"]')
  await page.press('.sp-year', 'ArrowUp')
  assert.equal(await page.inputValue('.sp-year'), '2035')
  await page.press('.sp-year', 'ArrowDown')
  await page.locator('.sp-day[data-y="2034"][data-m="11"][data-d="25"]').click()
  await page.click('.sp-confirm')
  assert.equal(await page.locator('#schedule').evaluate(field => field.value), '2034-12-25T09:00')
  await checkWidth(page)
})

test('agendamentos • permite editar um ano válido além dos dez anos seguintes', async t => {
  const { page } = await setup(t)
  await page.clock.setFixedTime(new Date('2030-08-01T10:00:00'))
  const result = await page.evaluate(() => {
    const picker = document.createElement('schedule-picker')
    picker.id = 'long-future-picker'
    document.body.append(picker)
    picker.value = '2045-01-02T09:00:00.000Z'
    picker.querySelector('.sp-trigger').click()
    const year = picker.querySelector('.sp-year')
    const months = [...picker.querySelectorAll('.sp-month option')].map(option => option.value)
    return {
      year: year.value,
      hasSelected: [...year.options].some(option => option.value === '2045'),
      nextDisabled: picker.querySelector('.sp-next').disabled,
      yearNextDisabled: picker.querySelector('.sp-nav[data-step="12"]').disabled,
      months: picker.querySelector('.sp-month').value,
      options: [...year.options].map(option => option.value)
    }
  })
  assert.equal(result.year, '2045')
  assert.equal(result.hasSelected, true)
  assert.equal(result.nextDisabled, false)
  assert.equal(result.yearNextDisabled, false)
  assert.equal(result.months, '0')
  assert.ok(result.options.includes('2055'))
  await page.evaluate(() => document.querySelector('#long-future-picker').remove())
})

test('disposição • o calendário mantém espaço para a sexta semana e para o rodapé', async t => {
  const { page } = await setup(t)
  await page.clock.setFixedTime(new Date('2030-08-01T10:00:00'))
  await page.setViewportSize({ width: 850, height: 620 })
  await page.click('#new-message')
  await page.click('#composer-expand')
  await page.fill('#message', 'Texto\n'.repeat(12))
  await page.waitForSelector('#preview-content')
  await page.locator('#schedule').evaluate(field => {
    // Agosto de 2030 ocupa cinco semanas e setembro ocupa seis.
    field.value = '2030-08-15T12:00'
    field.scrollIntoView({ block: 'end' })
  })
  await page.click('.sp-trigger')
  await page.click('.sp-next')
  const calendar = await page.locator('.sp-popover').boundingBox()
  const footer = await page.locator('.sp-footer').boundingBox()
  const scroll = await page.locator('.sp-scroll').boundingBox()
  assert.ok(calendar.y >= 0 && calendar.y + calendar.height <= 620)
  assert.ok(scroll.y + scroll.height <= footer.y + 1)
  assert.ok(await page.isVisible('.sp-preview .sp-link'))
  await page.click('.sp-prev')
  await page.click('.sp-confirm')
  assert.ok(await page.isHidden('.sp-popover'))
  await page.setViewportSize({ width: 320, height: 640 })
  const date = page.locator('.sp-value')
  assert.match(await date.textContent(), /quinta-feira, 15 de agosto de 2030.*12:00/)
  assert.ok(await date.evaluate(node => node.scrollWidth <= node.clientWidth))
})

test('Favoritos • estrelas, persistência, pesquisa e envio no telemóvel', async t => {
  const { page, token, sent } = await setup(t, true)
  const headers = { 'x-api-key': token }
  await page.request.post(new URL('/api/channels', page.url()).href, { headers, data: { name: 'Equipa', recipients: [phone] } })
  await page.waitForSelector('#contacts li')
  const stars = ['#contacts', '#groups', '#channels']
  const toggle = async (list, active) => {
    const selector = list + ' li:first-child .favorite'
    await page.tap(selector)
    await page.waitForSelector(selector + '[aria-pressed="' + active + '"]:enabled')
    assert.equal(await page.isChecked(list + ' li:first-child input'), false)
    await checkWidth(page)
  }
  assert.equal(await page.locator('#contacts .favorite').count(), 2)
  await page.click('#new-message')
  await page.click('#target-search')
  await page.getByText('Ainda sem favoritos').waitFor()
  await page.click('#cancel')
  for (const theme of ['light', 'dark']) {
    await page.emulateMedia({ colorScheme: theme })
    await toggle(stars[0], true)
    assert.equal(await page.locator('#contacts .favorite svg').first().evaluate(svg => getComputedStyle(svg).fill), 'rgb(250, 204, 21)')
    await toggle(stars[0], false)
    assert.equal(await page.locator('#contacts .favorite svg').first().evaluate(svg => getComputedStyle(svg).fill), 'none')
  }
  await toggle(stars[0], true)
  for (const list of stars.slice(1)) {
    await page.click(list + '-tab')
    await toggle(list, true)
    await toggle(list, false)
    await toggle(list, true)
  }
  await page.reload()
  await page.fill('#token', token)
  await page.click('#access button[type=submit]')
  await page.click('#people-tab')
  await page.waitForSelector('#contacts .favorite[aria-pressed=true]')
  await page.click('#new-message')
  const search = page.locator('#target-search')
  await search.click()
  await page.waitForSelector('.target-option:has-text("Equipa")')
  assert.equal(await page.locator('#composer .favorite').count(), 0)
  assert.deepEqual(await page.locator('.target-group').allTextContents(), ['⭐ Favoritos', 'Contactos', 'Grupos'])
  assert.deepEqual(await page.locator('.target-name').allTextContents(), ['Equipa', 'João <Teste>', group.name, 'Ana', 'Avisos'])
  assert.deepEqual(await page.locator('.target-option use').evaluateAll(nodes => nodes.map(n => n.getAttribute('href'))), ['#broadcast', '#person', '#team'])
  await search.fill(phone)
  assert.deepEqual(await page.locator('.target-group').allTextContents(), ['⭐ Favoritos'])
  assert.equal(await page.locator('.target-option').count(), 1)
  await page.click('.target-option')
  await page.fill('#message', 'Individual')
  await page.click('#send')
  await page.waitForSelector('#receipt:text("msg-1")')
  await page.click('#cancel')
  await page.click('#new-message')
  for (const name of ['joao', 'projeto']) {
    await search.fill(name)
    await page.click('.target-option')
  }
  await page.waitForSelector('#target-summary:text("2")')
  await page.fill('#message', 'Vários')
  await page.click('#send')
  await page.waitForFunction(() => document.querySelector('#progress').textContent.includes('Enviada'))
  assert.deepEqual(sent.map(item => item.to), [phone, phone, group.id])
})

test('Favoritos • repõe a estrela se a gravação falhar', async t => {
  const { page } = await setup(t)
  await page.waitForSelector('#contacts .favorite:enabled')
  await page.route('**/api/favorites', route => route.fulfill({ status: 500, json: { error: 'Erro ao guardar' } }))
  await page.click('#contacts .favorite')
  await page.waitForSelector('#favorite-error:visible')
  assert.equal(await page.getAttribute('#contacts .favorite:enabled', 'aria-pressed'), 'false')
})

test('Favoritos • mantém as permissões e o Enter no número mesmo quando coincide com um ID', async t => {
  const { page } = await setup(t)
  await page.click('#groups-tab')
  for (const row of ['first', 'last']) {
    const star = '#groups li:' + row + '-child .favorite'
    await page.click(star)
    await page.waitForSelector(star + '[aria-pressed=true]:enabled')
  }
  await page.click('#new-message')
  await page.click('#target-search')
  assert.equal(await page.textContent('.target-name'), 'Avisos')
  assert.equal(await page.getAttribute('.target-option', 'aria-disabled'), 'true')
  await page.fill('#target-search', '120363012345')
  assert.deepEqual(await page.locator('.target-group').allTextContents(), ['⭐ Favoritos', 'Usar número'])
  await page.keyboard.press('Enter')
  assert.deepEqual(await page.locator('#picked-targets span').allTextContents(), ['+120363012345'])
})

test('Favoritos • excluir o último canal enquanto o filtro muda limpa os favoritos', async t => {
  const { page, token } = await setup(t)
  const headers = { 'x-api-key': token }
  const url = new URL('/api/channels', page.url()).href
  const channel = await (await page.request.post(url, { headers, data: { name: 'Equipa', recipients: [phone] } })).json()
  await page.click('#channels-tab')
  await page.click('#channels .favorite')
  await page.waitForSelector('#channels .favorite[aria-pressed=true]:enabled')
  const pending = new Promise(resolve => page.route(url + '/' + channel.id + '**', resolve, { times: 1 }))
  await page.click('#channels button:text("Excluir")')
  await page.click('#confirmation [value=confirm]')
  const request = await pending
  await page.fill('#channel-filter', 'Outro')
  await request.continue()
  await page.waitForSelector('#channel-info:text("Crie um canal")')
  await page.click('#new-message')
  await page.click('#target-search')
  assert.match(await page.textContent('#target-options'), /Ainda sem favoritos/)
})

test('Favoritos • ordena no topo das três listas e recupera a posição original', async t => {
  const { page, token } = await setup(t)
  for (const name of ['Água', 'Zebra']) {
    const response = await page.request.post(new URL('/api/channels', page.url()).href, {
      headers: { 'x-api-key': token }, data: { name, recipients: [phone] }
    })
    assert.ok(response.ok())
  }
  for (const [tab, list, first, second] of [
    ['people', 'contacts', 'João <Teste>', 'Ana'],
    ['groups', 'groups', group.name, 'Avisos'],
    ['channels', 'channels', 'Zebra', 'Água']
  ]) {
    await page.click('#' + tab + '-tab')
    const rows = page.locator('#' + list + ' li')
    const names = () => rows.locator('strong').allTextContents()
    const toggle = async (name, active) => {
      const row = rows.filter({ hasText: name })
      await row.locator('.favorite').click()
      await row.locator('.favorite[aria-pressed="' + active + '"]:enabled').waitFor()
    }
    await rows.nth(1).waitFor()
    assert.deepEqual(await names(), [first, second])
    await toggle(second, true)
    assert.deepEqual(await names(), [second, first])
    await toggle(first, true)
    assert.deepEqual(await names(), [second, first])
    await toggle(second, false)
    assert.deepEqual(await names(), [first, second])
  }
})

test('configurações • excluir todo o histórico exige duas confirmações', async t => {
  const { page, token } = await setup(t, true)
  const checked = page.waitForResponse('**/api/history/availability')
  await page.click('#settings')
  await checked
  assert.ok(await page.isDisabled('#clear-history'))
  assert.equal(await page.innerText('#clear-history'), 'Nenhum histórico para excluir')
  await page.click('#settings-back')
  const response = await page.request.post(new URL('/api/messages/send', page.url()).href,
    { headers: { 'x-api-key': token }, data: { to: phone, message: 'Teste' } })
  assert.ok(response.ok())
  let deletes = 0
  page.on('request', req => {
    if (req.method() === 'DELETE') deletes++
  })
  await page.click('#settings')
  await page.waitForSelector('#clear-history:enabled')
  assert.equal(await page.innerText('#clear-history'), 'Excluir todo o histórico')
  await page.click('#clear-history')
  await checkWidth(page)
  await page.click('#confirmation .plain')
  await page.click('#clear-history')
  await page.click('#confirmation button:text("Continuar")')
  await page.waitForSelector('#confirmation button:text("Excluir definitivamente")')
  const confirm = await page.locator('#confirmation [value=confirm]').boundingBox()
  const cancel = await page.locator('#confirmation .plain').boundingBox()
  assert.ok(confirm.x + confirm.width <= cancel.x)
  assert.equal(confirm.y, cancel.y)
  assert.ok(await page.isVisible('#confirmation .plain:focus'))
  await checkWidth(page)
  await page.keyboard.press('Escape')
  await page.click('#clear-history')
  await page.click('#confirmation button:text("Continuar")')
  await page.waitForSelector('#confirmation button:text("Excluir definitivamente")')
  assert.equal(deletes, 0)
  await page.click('#confirmation [value=confirm]')
  await page.waitForSelector('#clear-history-result[open] h2:text("Histórico excluído com sucesso!")')
  assert.equal(await page.textContent('#clear-history-status'), '1 registo excluído.')
  await checkWidth(page)
  assert.equal(deletes, 1)
  await page.click('#clear-history-result button:text("OK")')
  assert.ok(await page.isDisabled('#clear-history'))
  assert.equal(await page.innerText('#clear-history'), 'Nenhum histórico para excluir')
  await page.click('#logout')
  assert.ok(await page.isVisible('#confirmation .plain + [value=confirm]'))
  await page.keyboard.press('Escape')
  await page.click('#settings-back')
  await page.click('#history-tab')
  await page.waitForSelector('#history-info:text("Ainda não há envios.")')
  assert.equal(await page.locator('#history-items li').count(), 0)
})

async function changeLanguage(page, locale) {
  await page.click('#settings')
  await page.selectOption('#language', locale)
  await checkWidth(page)
  await page.click('#settings-back')
}

for (const mobile of [false, true]) test('i18n • interface language in settings ' + mobile, async t => {
  const { page } = await setup(t, mobile, {}, 'en-GB')
  assert.equal(await page.getAttribute('html', 'lang'), 'en')
  assert.ok(await page.isHidden('#language'))
  assert.equal(await page.evaluate(() => localStorage.getItem('locale')), null)
  await page.click('#settings')
  const language = page.getByLabel('Interface language', { exact: true })
  assert.equal(await language.inputValue(), 'en')
  await language.focus()
  assert.equal(await language.evaluate(el => getComputedStyle(el.parentElement).outlineStyle), 'none')
  await language.selectOption('fr')
  await checkWidth(page)
  await page.click('#settings-back')
  await page.click('#new-message')
  await page.fill('#message', 'Olá {name}')
  assert.equal(await page.locator('#message-locale').count(), 0)
  assert.ok(await page.isHidden('#language'))
  assert.equal(await page.inputValue('#message'), 'Olá {name}')
  await page.fill('#message', '{greeting}, {name}')
  await page.waitForSelector('#preview-content:text("Bon")')
  await page.click('#composer-expand')
  await page.waitForURL('**/compose')
  assert.equal(await page.locator('#message-locale').count(), 0)
  await page.waitForSelector('#preview-content:text("Bon")')
  assert.match(await page.getAttribute('#manual', 'placeholder'), /\+44/)
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
  await page.reload()
  assert.equal(await page.getAttribute('html', 'lang'), 'fr')
  assert.match(await page.getAttribute('#token', 'placeholder'), /jeton/i)
})

test('i18n • localized form hints, guide, library, picker and send', async t => {
  const { page, sent } = await setup(t, false, {}, 'en-US')
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.click('#docs-link')
  await page.waitForSelector('#guide-search')
  assert.equal(await page.textContent('#system-docs h1'), 'System guide')
  await page.click('#back')
  await changeLanguage(page, 'es')
  await page.click('#docs-link')
  assert.match(await page.textContent('#system-docs h1'), /Guía/)
  await page.click('#back')
  await page.waitForSelector('#new-message:enabled')
  const hints = {
    token: 'pasteYourToken', 'contact-filter': 'nameOrNumber', filter: 'searchByName',
    'channel-filter': 'searchChannels', 'search-target': 'nameOrNumber', 'library-search': 'nameOrContent',
    'picker-search': 'search', 'guide-search': 'searchGuide', 'target-search': 'nameOrPhoneNumber',
    message: 'writeYourMessage', 'emoji-search': 'searchEmoji', 'history-search': 'messageNameOrNumber'
  }
  for (const locale of ['de', 'nl', 'it', 'fr', 'pt-BR', 'pt-PT', 'es', 'en']) {
    await changeLanguage(page, locale)
    const actual = await page.evaluate(hints => {
      const ui = window.catalogs[document.documentElement.lang].ui
      return Object.entries(hints).filter(([id, key]) => document.getElementById(id).placeholder !== ui[key])
    }, hints)
    assert.deepEqual(actual, [], locale)
    await checkWidth(page)
  }
  await page.click('[href="/placeholders"]')
  await page.waitForSelector('#automatic-list li')
  await page.fill('#library-search', '{firstname}')
  assert.deepEqual(await page.locator('#automatic-list strong').allTextContents(), ['{firstname}'])
  await page.click('#library-create')
  assert.equal(await page.getAttribute('#entry-name', 'placeholder'), 'Field name')
  await page.click('#entry-cancel')
  await page.click('#settings-back')
  await page.click('#new-message')
  await page.fill('#target-search', 'João')
  await page.click('#target-options [role=option]')
  assert.equal(await page.getAttribute('#target-search', 'placeholder'), 'Add recipient')
  await page.click('#insert-placeholder')
  await page.fill('#picker-search', 'firstname')
  await page.click('#picker-list button')
  assert.equal(await page.inputValue('#message'), '{firstname}')
  await page.click('#save-template')
  assert.equal(await page.getAttribute('#entry-name', 'placeholder'), 'Template name')
  await page.click('#entry-cancel')
  await page.fill('#message', '{missing}')
  await page.waitForSelector('#preview-error:text("Unknown placeholders: {missing}")')
  await page.fill('#message', '{greeting}, {firstname}!')
  assert.equal(await page.locator('#message-locale').count(), 0)
  await page.waitForSelector('#preview-content:text("Good ")')
  const preview = await page.textContent('#preview-content')
  await page.click('#send')
  await page.waitForSelector('#receipt:text("msg-1")')
  assert.equal(sent[0].message, preview)
  assert.match(preview, /, João!$/)
  assert.deepEqual(errors, [])
})

test('i18n • datepicker labels and accessible names follow the interface language', async t => {
  const { page } = await setup(t, false, { queries: 180 }, 'en-US')
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  const snapshot = () => page.evaluate(() => {
    const ui = window.catalogs[document.documentElement.lang].ui
    const picker = document.querySelector('#schedule')
    const query = selector => picker.querySelector(selector)
    const error = query('.sp-error')
    return {
      actual: {
        trigger: query('.sp-trigger').getAttribute('aria-label'),
        clearLabel: query('.sp-clear').getAttribute('aria-label'),
        clearTitle: query('.sp-clear').getAttribute('title'),
        dialog: query('.sp-popover').getAttribute('aria-label'),
        days: query('.sp-days').getAttribute('aria-label'),
        presets: query('.sp-presets').getAttribute('aria-label'),
        tomorrow: query('.sp-preset[data-preset="1"]').textContent,
        today: query('.sp-preset[data-preset="0"]').textContent,
        week: query('.sp-preset[data-preset="7"]').textContent,
        repeat: query('.sp-repeat').textContent,
        copy: query('.sp-mode').getAttribute('aria-label'),
        minute: query('[value="minute"]').textContent,
        hour: query('[value="hour"]').textContent,
        clearAll: query('.sp-clear-all').textContent,
        confirm: query('.sp-confirm').textContent,
        error: error.hidden ? null : error.textContent,
        value: query('.sp-value').textContent
      },
      expected: {
        trigger: ui.chooseDateAndTime,
        clearLabel: ui.clearSchedule,
        clearTitle: ui.clearSchedule,
        dialog: ui.chooseDateAndTime,
        days: ui.calendar,
        presets: ui.schedulingShortcuts,
        today: ui.today,
        tomorrow: ui.tomorrow,
        week: ui.in1Week,
        repeat: ui.addRepeat,
        copy: ui.copyTimes,
        hour: ui.hoursUnit,
        minute: ui.minutesUnit,
        clearAll: ui.clear,
        confirm: ui.applyTimes,
        error: ui.chooseAFutureDateAndTime,
        value: ui.immediate,
        schedule: ui.schedule
      }
    }
  })
  const check = async (locale, { immediate = true } = {}) => {
    const { actual, expected } = await snapshot()
    for (const key of Object.keys(actual)) {
      if (key === 'value' && !immediate) continue
      if (key === 'error' && actual.error === null) continue
      assert.equal(actual[key], expected[key], `${locale}: ${key}`)
    }
    if (!immediate) assert.notEqual(actual.value, expected.immediate, `${locale}: formatted value`)
    return expected
  }
  await check('en')
  for (const locale of ['de', 'nl', 'it', 'fr', 'pt-BR', 'pt-PT', 'es', 'en', 'ar', 'ur', 'hi', 'bn', 'ru', 'id', 'zh']) {
    await changeLanguage(page, locale)
    await check(locale)
  }
  await changeLanguage(page, 'fr')
  let expected = await check('fr')
  await page.click('#new-message')
  await page.click('.sp-trigger')
  await page.click('.sp-preset[data-preset="1"]')
  await page.click('.sp-confirm')
  assert.ok(await page.isHidden('.sp-popover'))
  assert.ok(await page.isVisible('.sp-clear'))
  const scheduled = await page.locator('#schedule').evaluate(field => field.value)
  assert.ok(scheduled)
  assert.equal(await page.textContent('#send'), expected.schedule)
  await page.click('.sp-trigger')
  assert.ok(await page.isVisible('.sp-popover'))
  await page.locator('#schedule').evaluate(field => { field.min = '2035-01-01T00:00' })
  assert.ok(await page.isVisible('.sp-error'))
  await check('fr', { immediate: false })
  await page.evaluate(() => {
    const select = document.querySelector('#language')
    select.value = 'de'
    select.dispatchEvent(new Event('change', { bubbles: true }))
  })
  await check('de', { immediate: false })
  assert.equal(await page.locator('#schedule').evaluate(field => field.value), scheduled)
  assert.ok(await page.isVisible('.sp-popover'))
  assert.ok(await page.isVisible('.sp-error'))
  await page.locator('#schedule').evaluate(field => { field.min = '' })
  assert.ok(await page.isHidden('.sp-error'))
  await page.keyboard.press('Escape')
  assert.ok(await page.isHidden('.sp-popover'))
  assert.equal(await page.locator('#schedule').evaluate(field => field.value), scheduled)
  await page.click('#cancel')
  await changeLanguage(page, 'ar')
  expected = await check('ar', { immediate: false })
  assert.equal(await page.locator('#schedule').evaluate(field => field.value), scheduled)
  await page.click('#new-message')
  await page.click('.sp-trigger')
  await page.click('.sp-preset[data-preset="7"]')
  await page.click('.sp-confirm')
  assert.ok(await page.locator('#schedule').evaluate(field => field.value))
  assert.equal(await page.textContent('#send'), expected.schedule)
  assert.equal(await page.getAttribute('html', 'dir'), 'rtl')
  await checkWidth(page)
  assert.deepEqual(errors, [])
})

test('i18n • segue o idioma principal do navegador até haver uma escolha manual', async t => {
  const { page } = await setup(t, false, {}, 'pt-BR')
  assert.equal(await page.getAttribute('html', 'lang'), 'pt-BR')
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'language', { value: 'ja-JP' })
    Object.defineProperty(navigator, 'languages', { value: ['ja-JP', 'fr'] })
  })
  await page.reload()
  assert.equal(await page.getAttribute('html', 'lang'), 'en')
  assert.equal(await page.evaluate(() => localStorage.getItem('locale')), null)
})

test('i18n • unsupported browser, local emoji search and long translations on mobile', async t => {
  // A sequência abre as definições e o painel 15 vezes no mesmo minuto.
  const { page } = await setup(t, true, { queries: 180 }, 'ja-JP')
  assert.equal(await page.getAttribute('html', 'lang'), 'en')
  assert.equal(await page.evaluate(() => localStorage.getItem('locale')), null)
  await page.setViewportSize({ width: 320, height: 640 })
  for (const locale of ['zh', 'hi', 'ar', 'bn', 'ru', 'ur', 'id', 'de', 'nl', 'fr', 'es', 'it', 'pt-BR', 'en']) {
    await changeLanguage(page, locale)
    assert.equal(await page.getAttribute('html', 'dir'), ['ar', 'ur'].includes(locale) ? 'rtl' : 'ltr')
    await checkWidth(page)
    await page.click('#new-message')
    await checkWidth(page)
    await page.click('#cancel')
  }
  await changeLanguage(page, 'de')
  await page.click('#new-message')
  await page.click('#emoji-toggle')
  await page.waitForSelector('#emoji-tabs [title="Tiere und Natur"]')
  await page.fill('#emoji-search', 'Hund')
  await page.waitForSelector('#emoji-list button:text("🐶")')
})

test('i18n • multiple recipients use the language chosen in settings', async t => {
  const { page } = await setup(t)
  await changeLanguage(page, 'en')
  await page.click('#new-message')
  for (const name of ['Ana', 'João']) {
    await page.fill('#target-search', name)
    await page.click('#target-options [role=option]')
  }
  await page.waitForSelector('#target-summary:text("2 unique destinations")')
  assert.equal(await page.textContent('#target-summary'), '2 unique destinations')
  await page.click('#cancel')
  await page.click('#settings')
  assert.equal(await page.inputValue('#language'), 'en')
})

test('Nova mensagem fica à direita do título nas duas páginas da biblioteca', async t => {
  const { page } = await setup(t, false, {}, 'pt-BR')
  for (const path of ['/templates', '/placeholders']) {
    await page.click(`#library-links [href="${path}"]`)
    await page.waitForSelector(`#library-links [href="${path}"][aria-current]`)
    for (const width of [1280, 740, 360]) {
      await page.setViewportSize({ width, height: 800 })
      const title = await page.locator('#panel h1').boundingBox()
      const button = await page.locator('#new-message').boundingBox()
      const row = await page.locator('#panel .heading').boundingBox()
      assert.ok(button && button.x >= title.x + title.width)
      assert.ok(Math.abs(button.x + button.width - row.x - row.width) < 1)
      assert.ok(Math.abs(button.y + button.height / 2 - title.y - title.height / 2) < 1)
      await checkWidth(page)
    }
    await page.click('#new-message')
    await page.waitForSelector('#composer[open] #target-search')
    await page.click('#composer-close')
    assert.equal(new URL(page.url()).pathname, path)
  }
})

test('O teclado percorre membros disponíveis sem contar grupos bloqueados', async t => {
  const { page } = await setup(t)
  await page.click('#channels-tab')
  await page.click('#new-channel')
  await page.fill('#channel-name', 'Equipa')
  assert.equal(await page.locator('#choices input').first().isDisabled(), true)
  const available = page.locator('#choices input:enabled')
  await available.first().focus()
  for (let count = 1; count <= 3; count++) {
    await page.keyboard.press('Space')
    assert.equal(await page.locator('#chosen input').count(), count)
    assert.ok(await available.nth(count - 1).evaluate(el => el === document.activeElement && el.checked))
    if (count < 3) await page.keyboard.press('Tab')
  }
  await page.click('#selection')
  await page.locator('#chosen input').first().press('Space')
  assert.ok(await page.locator('#chosen input:focus').isVisible())
  await page.fill('#search-target', 'Projeto')
  for (const selector of ['.clear-search', '#choices input', '#channel-window-enabled', '#cancel-edit', '#save-channel']) {
    await page.keyboard.press('Tab')
    assert.ok(await page.locator(selector + ':focus').isVisible(), selector)
  }
})

test('Aviso em RTL antes das operações do Swagger por ligação e por separador', async t => {
  const { page } = await setup(t, true, {}, 'ar')
  await page.setViewportSize({ width: 320, height: 640 })
  await page.goto(new URL('/docs#swagger', page.url()).href)
  const warning = page.locator('#swagger-warning')
  await page.waitForSelector('#swagger .opblock-summary')
  assert.ok(await warning.isVisible())
  assert.equal(await warning.textContent(), await page.evaluate(() => tr('swaggerReadOnly')))
  assert.equal(await warning.evaluate(el => getComputedStyle(el).direction), 'rtl')
  await page.click('#system-tab')
  await page.waitForSelector('#system-docs [data-guide="topic6"]')
  await page.click('#api-tab')
  const box = await warning.boundingBox()
  assert.ok(box.x >= 0 && box.x + box.width <= 320)
  assert.ok(box.y + box.height <= (await page.locator('.opblock-summary').first().boundingBox()).y)
  await page.focus('#api-tab')
  for (let i = 0; i < 30 && !await page.locator('.opblock-summary:focus-within').count(); i++) {
    await page.keyboard.press('Tab')
  }
  assert.ok(await page.locator('.opblock-summary').first().evaluate(el => el.contains(document.activeElement)))
})

test('Em RTL o sinal + aparece à esquerda dos dígitos na sugestão e na seleção', async t => {
  const { page } = await setup(t, true, {}, 'ur')
  await page.setViewportSize({ width: 320, height: 640 })
  const contact = page.locator('#contacts li code').first()
  await contact.waitFor()
  assert.equal(await contact.evaluate(node => {
    const range = document.createRange()
    range.selectNodeContents(node)
    return new Set([...range.getClientRects()].map(rect => rect.top)).size
  }), 1, 'O número do contacto deve caber numa linha a 320 px')
  await page.click('#new-message')
  await page.fill('#target-search', 'Ana')
  const checkPhone = async selector => {
    const number = page.locator(selector + ' bdi')
    assert.equal(await number.innerText(), '+351900000000')
    assert.ok(await number.evaluate(el => {
      const range = document.createRange()
      const left = index => {
        range.setStart(el.firstChild, index)
        range.setEnd(el.firstChild, index + 1)
        return range.getBoundingClientRect().left
      }
      return left(0) < left(1)
    }))
  }
  await checkPhone('#target-options .target-detail')
  await page.click('#target-options [role=option]')
  await checkPhone('#picked-targets')
  await checkWidth(page)
})

test('O toque na margem junto à estrela seleciona apenas o contacto em RTL', async t => {
  const { page } = await setup(t, true, {}, 'ar')
  await page.setViewportSize({ width: 320, height: 700 })
  const row = page.locator('#contacts li').first()
  const area = row.locator('.select-area')
  const box = row.locator('.select-target')
  const bounds = await area.boundingBox()
  assert.ok(bounds.width >= 44 && bounds.height >= 44)
  for (const position of [{ x: 4, y: 4 }, { x: 40, y: 40 }, { x: 22, y: 22 }]) {
    await area.tap({ position })
    assert.ok(await box.isChecked())
    assert.equal(await row.locator('.favorite').getAttribute('aria-pressed'), 'false')
    assert.ok(await page.isHidden('#composer'))
    await box.press('Space')
    await row.locator('.select-target:not(:checked)').waitFor()
  }
})

test('nova mensagem • atualiza contactos pessoais a partir do separador de grupos', async t => {
  const { page, wa } = await setup(t)
  await page.waitForSelector('#contacts li')
  await page.click('#groups-tab')
  await page.waitForSelector('#groups li')
  wa.contacts = () => [{ name: 'Beatriz', phone }]
  await page.clock.install()
  await page.clock.fastForward(11000)
  await page.click('#new-message')
  await page.fill('#target-search', 'beatriz')
  await page.locator('#target-options [role=option]').filter({ hasText: 'Beatriz' }).click()
  assert.equal(await page.textContent('#picked-targets span'), 'Beatriz')
})

test('agendamentos • preserva a hora escolhida antes do dia', async t => {
  const { page } = await setup(t)
  await page.clock.setFixedTime(new Date('2030-08-01T10:00:00'))
  await page.click('#new-message')
  await page.click('.sp-trigger')
  await page.fill('.sp-time input', '17:23')
  await page.click('.sp-day[data-d="12"]')
  await page.click('.sp-confirm')
  assert.equal(await page.evaluate(() => document.querySelector('#schedule').value), '2030-08-12T17:23')
  await page.click('.sp-trigger')
  await page.click('.sp-preset[data-preset="1"]')
  await page.click('.sp-confirm')
  assert.equal(await page.evaluate(() => document.querySelector('#schedule').value), '2030-08-02T17:23')
})

test('agendamentos • permite o próximo minuto e rejeita uma hora que entretanto passou', async t => {
  const { page } = await setup(t)
  await page.clock.setFixedTime(new Date('2030-08-01T23:58:10'))
  await page.click('#new-message')
  await page.click('.sp-trigger')
  await page.click('.sp-preset[data-preset="0"]')
  assert.equal(await page.inputValue('.sp-time input'), '23:59')
  assert.ok(await page.isEnabled('.sp-confirm'))
  await page.clock.setFixedTime(new Date('2030-08-01T23:59:01'))
  await page.click('.sp-confirm')
  assert.ok(await page.isVisible('.sp-error'))
  assert.ok(await page.isDisabled('.sp-confirm'))
})

test('agendamentos • mantém o foco no calendário ao mudar de mês e escolher o dia', async t => {
  const { page } = await setup(t)
  await page.clock.setFixedTime(new Date('2030-01-31T10:00:00'))
  await page.click('#new-message')
  await page.click('.sp-trigger')
  await page.keyboard.press('PageDown')
  assert.equal(await page.locator('.sp-day:focus').getAttribute('data-d', { timeout: 500 }), '28')
  await page.keyboard.press('Enter')
  assert.ok(await page.isVisible('.sp-day.selected:focus'))
  await page.keyboard.press('PageUp')
  assert.ok(await page.isVisible('.sp-day.today:focus'))
  await page.keyboard.press('ArrowLeft')
  assert.ok(await page.isVisible('.sp-day.today:focus'))
})

test('diretório • números formatados e nomes sem acentos nas pesquisas', async t => {
  const { page } = await setup(t, true)
  await page.waitForSelector('#contacts li')
  for (const query of ['+351 912.345.678', '00 351 (912) 345-678', '912\u00a0345\u00a0678', 'joao']) {
    await page.fill('#contact-filter', query)
    assert.deepEqual(await page.locator('#contacts strong').allTextContents(), ['João <Teste>'])
  }
  await page.click('#channels-tab')
  await page.click('#new-channel')
  for (const query of ['joao', '+351 (912) 345-678', '00351 912 345 678']) {
    await page.fill('#search-target', query)
    assert.equal(await page.locator('#choices label').count(), 1)
    assert.match(await page.textContent('#choices'), /João/)
  }
})

test('diretório • avisa enquanto aguarda contactos e não repete o pedido de canais ao digitar', async t => {
  const { page } = await setup(t)
  await page.waitForSelector('#groups li', { state: 'attached' })
  const gate = Promise.withResolvers()
  t.after(() => gate.resolve())
  let requests = 0
  await page.route('**/api/channels', async route => {
    requests++
    await gate.promise
    await route.fulfill({ json: [] })
  })
  await page.route('**/api/contacts', async route => {
    await gate.promise
    await route.fulfill({ json: [{ name: 'Beatriz', phone }] })
  })
  await page.click('#contact-reload')
  await page.click('#new-message')
  await page.locator('#target-search').pressSequentially('beatriz', { delay: 30 })
  const notice = await page.textContent('#target-options')
  gate.resolve()
  await page.waitForSelector('#target-options [role=option]:has-text("Beatriz")')
  assert.equal(requests, 1)
  assert.match(notice, /consultar contactos/)
  assert.doesNotMatch(notice, /Nenhum contacto/)
})

test('diretório • após falha, reabrir Pessoas ou Grupos recupera os dados sem esperar pelo temporizador', async t => {
  const { page } = await setup(t)
  await page.waitForSelector('#groups li', { state: 'attached' })
  for (const [tab, path, reload, list, status, result] of [
    ['people', 'contacts', 'contact-reload', 'contacts', 'contact-empty', { name: 'Beatriz', phone }],
    ['groups', 'groups', 'reload', 'groups', 'empty', { ...group, name: 'Grupo novo' }]
  ]) {
    await page.click('#' + tab + '-tab')
    let failed = false
    await page.route('**/api/' + path, route => {
      if (failed) return route.fulfill({ json: [result] })
      failed = true
      return route.abort()
    })
    await page.click('#' + reload)
    await page.locator('#' + status).filter({ hasText: 'contactar o servidor' }).waitFor()
    assert.equal(await page.locator('#' + list + ' li').count(), 2)
    await page.click('#history-tab')
    await page.click('#' + tab + '-tab')
    await page.locator('#' + list + ' strong').filter({ hasText: result.name }).waitFor({ timeout: 1500 })
  }
})

test('diretório • navegar durante consulta lenta dos grupos preserva a seleção de pessoas', async t => {
  const { page } = await setup(t)
  await page.waitForSelector('#groups li', { state: 'attached' })
  const gate = Promise.withResolvers()
  t.after(() => gate.resolve())
  await page.route('**/api/groups', async route => {
    await gate.promise
    await route.fulfill({ json: [group] })
  })
  await page.check('#contacts li:first-child input')
  await page.click('#groups-tab')
  await page.click('#reload')
  await page.click('#library-links a[href="/templates"]')
  await page.waitForSelector('#library')
  gate.resolve()
  await page.click('.brand')
  await page.click('#people-tab')
  await page.waitForSelector('#contacts li')
  assert.ok(await page.isChecked('#contacts li:first-child input'))
  await page.click('#groups-tab')
  await page.waitForSelector('#groups li:only-child')
})

test('arranque • recupera componentes em falta e permite repetir um painel incompleto', async t => {
  const { page, token } = await setup(t)
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  for (const asset of ['library.js', 'datepicker.js', 'emojis.js', 'phone-lib.js']) {
    await page.route('**/' + asset, route => route.abort(), { times: 1 })
  }
  await page.route('**/panel', route => route.fulfill({ contentType: 'text/html', body: '<div></div>' }), { times: 1 })
  await page.reload()
  await page.fill('#token', token)
  await page.click('#access button[type=submit]')
  await page.waitForSelector('#notice[open]')
  assert.ok(await page.isVisible('#login'))
  await page.click('#notice .modal-close')
  await page.fill('#token', token)
  await page.click('#access button[type=submit]')
  await page.click('#people-tab')
  await page.waitForSelector('#contacts li')
  await page.click('#new-message')
  assert.ok(await page.isVisible('.sp-trigger'))
  await page.click('#choose-template')
  await page.waitForSelector('#library-picker[open]')
  assert.deepEqual(errors, [])
})

test('arranque • oferece recarregar a página se o script principal falhar', async t => {
  const { page } = await setup(t)
  await page.route('**/app.js', route => route.fulfill({ status: 503, body: '' }))
  await page.reload()
  await page.unroute('**/app.js')
  assert.ok(await page.isHidden('#access'))
  await page.click('#startup a')
  await page.waitForSelector('#access')
  assert.ok(await page.isHidden('#startup'))
})

test('diretório • apresenta todos os 581 contactos e encontra o último em cada lista', async t => {
  const { page, wa } = await setup(t)
  const people = Array.from({ length: 581 }, (_, i) => ({ name: 'Pessoa ' + i, phone: String(351910000000 + i) }))
  wa.contacts = () => people
  await page.click('#contact-reload')
  await page.waitForSelector('#contacts li:nth-child(581)')
  assert.deepEqual(await page.locator('#contacts code').allTextContents(), people.map(item => '+' + item.phone))
  await page.fill('#contact-filter', 'Pessoa 580')
  assert.equal(await page.textContent('#contacts strong'), 'Pessoa 580')
  await page.click('#new-message')
  await page.fill('#target-search', '+351 910.000.580')
  assert.deepEqual(await page.locator('#target-options .target-name').allTextContents(), ['Pessoa 580'])
  await page.click('#cancel')
  await page.click('#channels-tab')
  await page.click('#new-channel')
  assert.equal(await page.locator('#choices label[data-to="351910000580"]').count(), 1)
})

async function saveFullpageDraft(page) {
  await page.click('#composer-expand')
  await page.click('#compose-back')
  await page.waitForSelector('#draft-recovery')
}

test('retomar • preserva número digitado e horário mesmo antes de escrever a mensagem', async t => {
  const { page } = await setup(t)
  await page.click('#new-message')
  await page.fill('#target-search', '+351 912 345 678')
  await page.click('.sp-trigger')
  await page.click('.sp-preset[data-preset="1"]')
  await page.click('.sp-confirm')
  const schedule = await page.textContent('.sp-value')
  await saveFullpageDraft(page)
  await page.click('#draft-resume')
  assert.equal(await page.inputValue('#target-search'), '+351 912 345 678')
  assert.equal(await page.textContent('.sp-value'), schedule)
  await page.fill('#message', 'Rascunho')
  assert.ok(await page.isEnabled('#send'))
})

test('retomar • mantém a pesquisa e permite remover o único destinatário escolhido', async t => {
  const { page } = await setup(t, true)
  await page.waitForSelector('#contacts li')
  await page.click('#new-message')
  await page.fill('#target-search', 'joao')
  await page.click('#target-options [role=option]')
  await page.fill('#target-search', 'Ana')
  await page.fill('#message', 'Rascunho')
  await saveFullpageDraft(page)
  await page.click('#draft-resume')
  assert.ok(await page.isVisible('#picked-targets button'))
  assert.equal(await page.inputValue('#target-search'), 'Ana')
  assert.ok(await page.isDisabled('#send'))
  await page.click('#picked-targets button')
  assert.equal(await page.locator('#picked-targets button').count(), 0)
})

test('retomar • fechar outro editor preserva o rascunho até o utilizador o descartar', async t => {
  const { page } = await setup(t)
  await page.click('#new-message')
  await page.fill('#message', 'Importante')
  await saveFullpageDraft(page)
  await page.click('#contacts .primary')
  await page.click('#cancel')
  assert.ok(await page.isVisible('#draft-recovery'))
  await page.click('#draft-resume')
  assert.equal(await page.inputValue('#message'), 'Importante')
  await saveFullpageDraft(page)
  await page.click('#draft-discard')
  assert.ok(await page.isHidden('#draft-recovery'))
})

test('retomar • voltar após confirmação não guarda a mensagem enviada como rascunho', async t => {
  const { page, sent } = await setup(t)
  await page.click('#contacts .primary')
  await page.click('#composer-expand')
  await page.fill('#message', 'Só uma vez')
  await page.click('#send')
  await page.waitForSelector('#receipt:text("msg-1")')
  await page.click('#compose-back')
  assert.ok(await page.isHidden('#draft-recovery'))
  assert.equal(sent.length, 1)
})

test('retomar • canal com novos destinatários exige nova escolha', async t => {
  const { page, token, sent } = await setup(t)
  const headers = { 'x-api-key': token }
  const url = new URL('/api/channels', page.url()).href
  const channel = await (await page.request.post(url, { headers, data: { name: 'Lista', recipients: [phone] } })).json()
  await page.click('#channels-tab')
  await page.click('#channels .primary')
  await page.fill('#message', 'Privado')
  await saveFullpageDraft(page)
  assert.equal((await page.request.put(url + '/' + channel.id, { headers, data: { name: 'Lista', recipients: [group.id] } })).status(), 200)
  await page.click('#people-tab')
  const refreshed = page.waitForResponse('**/api/channels')
  await page.click('#channels-tab')
  await refreshed
  await page.click('#draft-resume')
  await page.waitForSelector('#composer[open]')
  assert.equal(await page.inputValue('#message'), 'Privado')
  assert.ok(await page.isDisabled('#send'))
  assert.ok(await page.isVisible('#target-search'))
  assert.ok(await page.isVisible('#send-error'))
  assert.deepEqual(sent, [])
})

test('destinatário ativo • resposta tardia dos canais mantém a escolha pelo teclado', async t => {
  const { page, token } = await setup(t)
  await page.waitForSelector('#groups li', { state: 'attached' })
  await page.request.post(new URL('/api/channels', page.url()).href, {
    headers: { 'x-api-key': token }, data: { name: 'Equipa', recipients: [phone] }
  })
  const gate = Promise.withResolvers()
  t.after(() => gate.resolve())
  await page.route('**/api/channels', async route => {
    await gate.promise
    await route.continue()
  })
  await page.click('#new-message')
  await page.click('#target-search')
  await page.keyboard.press('ArrowDown')
  const active = page.locator('#target-options [aria-selected=true] .target-name')
  assert.equal(await active.textContent(), 'Ana')
  gate.resolve()
  await page.waitForSelector('#target-options .target-name:text("Equipa")')
  assert.equal(await active.textContent(), 'Ana')
  await page.keyboard.press('Enter')
  assert.equal(await page.textContent('#picked-targets span'), 'Ana')
})

test('retomar • grupo indisponível não reduz uma seleção múltipla a uma pessoa', async t => {
  const { page, wa, sent } = await setup(t)
  await page.waitForSelector('#groups li', { state: 'attached' })
  await page.click('#new-message')
  for (const name of ['joao', 'projeto']) {
    await page.fill('#target-search', name)
    await page.click('#target-options [role=option]')
  }
  await page.fill('#message', 'Para os dois')
  await page.waitForSelector('#send:enabled')
  await saveFullpageDraft(page)
  wa.groups = () => []
  await page.click('#groups-tab')
  await page.click('#reload')
  await page.waitForSelector('#groups li', { state: 'detached' })
  await page.click('#draft-resume')
  await page.waitForSelector('#composer[open]')
  assert.ok(await page.isDisabled('#send'))
  assert.ok(await page.isVisible('#send-error'))
  assert.equal(await page.inputValue('#message'), 'Para os dois')
  assert.deepEqual(sent, [])
})

test('revisão • uma data ainda por confirmar não permite envio imediato', async t => {
  const { page, sent } = await setup(t)
  await compose(page)
  await page.click('.sp-trigger')
  await page.click('.sp-preset[data-preset="1"]')
  const send = page.locator('#send')
  assert.ok(await send.isDisabled())
  await page.evaluate(() => document.querySelector('#message-form').requestSubmit())
  assert.deepEqual(sent, [])
  await page.click('.sp-confirm')
  assert.equal(await send.textContent(), 'Agendar')
  assert.ok(await send.isEnabled())
  await page.click('.sp-trigger')
  await page.keyboard.press('Escape')
  assert.ok(await send.isEnabled())
  assert.equal(await send.textContent(), 'Agendar')
})

test('revisão • a data não pode mudar durante um agendamento em curso', async t => {
  const { page, sent } = await setup(t)
  await compose(page)
  await page.click('.sp-trigger')
  await page.click('.sp-preset[data-preset="1"]')
  await page.click('.sp-confirm')
  const gate = Promise.withResolvers()
  await page.route('**/api/messages/async', route => gate.resolve(route))
  await page.click('#send')
  const route = await gate.promise
  const blocked = await page.isDisabled('.sp-clear') && await page.isDisabled('.sp-trigger')
  await route.abort()
  await page.waitForSelector('#send-error')
  assert.ok(blocked)
  assert.ok(await page.isEnabled('.sp-clear'))
  assert.ok(await page.isEnabled('.sp-trigger'))
  assert.equal(await page.textContent('#send'), 'Agendar')
  assert.deepEqual(sent, [])
})

test('revisão • formatar e inserir emoji junto ao limite não apaga o fim do texto', async t => {
  const { page } = await setup(t)
  const message = 'x'.repeat(4092) + 'FIM😀'
  await compose(page, message)
  const field = page.locator('#message')
  await field.evaluate(input => input.setSelectionRange(0, 2))
  await page.click('[data-format=bold]')
  assert.ok(await field.inputValue() === message)
  assert.ok(await page.isVisible('#send-error'))
  await field.evaluate(input => input.setSelectionRange(0, 0))
  await page.click('#emoji-toggle')
  await page.click('#emoji-list button')
  assert.ok(await field.inputValue() === message)
  await page.click('#emoji-toggle')
  await field.evaluate(input => input.setSelectionRange(0, 4))
  await page.click('#emoji-toggle')
  await page.click('#emoji-list button')
  assert.ok((await field.inputValue()).endsWith('FIM😀'))
  assert.notEqual(await field.inputValue(), message)
})

test('revisão • criar modelo fora da pesquisa informa que ficou oculto', async t => {
  const { page } = await setup(t)
  await page.click('[href="/templates"]')
  await page.waitForSelector('#library-refresh:enabled')
  await page.fill('#library-search', 'antigo')
  await page.click('#library-create')
  await page.fill('#template-name', 'Novo')
  await page.fill('#message', 'Texto novo')
  await page.click('#composer-expand')
  await page.click('#send')
  await page.waitForSelector('#composer', { state: 'hidden' })
  await page.waitForSelector('#library-refresh:enabled')
  assert.match(await page.textContent('#library-info'), /guardada.*pesquisa/)
  assert.equal(await page.inputValue('#library-search'), 'antigo')
  await page.fill('#library-search', '')
  assert.equal(await page.textContent('#library-list strong'), 'Novo')
})

test('revisão • campos do placeholder ficam bloqueados durante a gravação e recuperam após erro', async t => {
  const { page } = await setup(t)
  await page.click('[href="/placeholders"]')
  await page.click('#library-create')
  await page.fill('#entry-name', 'empresa')
  await page.fill('#entry-value', 'Loja')
  const gate = Promise.withResolvers()
  await page.route('**/api/placeholders', route => gate.resolve(route))
  await page.click('#library-form .primary')
  const route = await gate.promise
  const locked = !await page.isEditable('#entry-name') && !await page.isEditable('#entry-value')
  await route.abort()
  await page.waitForSelector('#library-error')
  assert.ok(locked)
  assert.ok(await page.isEditable('#entry-name'))
  assert.ok(await page.isEditable('#entry-value'))
  assert.equal(await page.inputValue('#entry-value'), 'Loja')
})

test('revisão • escrever no meio de uma mensagem cheia preserva o texto e a posição do cursor', async t => {
  const { page } = await setup(t)
  const message = '😀' + 'x'.repeat(4092) + 'FIM'
  await compose(page, message)
  await page.locator('#message').evaluate(field => field.setSelectionRange(2, 2))
  await page.keyboard.insertText('abc')
  assert.ok(await page.inputValue('#message') === message)
  assert.equal(await page.locator('#message').evaluate(field => field.selectionStart), 2)
  await page.locator('#message').evaluate(field => field.setSelectionRange(2, 4))
  await page.keyboard.insertText('😃abc')
  assert.ok(await page.inputValue('#message') === '😀😃a' + 'x'.repeat(4090) + 'FIM')
})

test('revisão • um grupo impede campos de telefone mesmo com um contacto em prévia', async t => {
  const { page, sent } = await setup(t, true)
  await page.check('#contacts li:first-child input')
  await page.click('#groups-tab')
  await page.check('#groups li:first-child input')
  await page.click('#batch-review')
  const response = page.waitForResponse('**/api/messages/preview')
  await page.fill('#message', 'Número {numero}')
  assert.equal((await response).status(), 400)
  assert.doesNotMatch(await page.inputValue('#preview-to'), /@g\.us$/)
  await page.waitForSelector('#preview-error:text("incompatíveis com os grupos")')
  assert.ok(await page.isDisabled('#send'))
  assert.ok(await page.isHidden('#send-unavailable'))
  await checkWidth(page)
  await page.fill('#message', 'Olá {nome} · {{numero}}')
  await page.waitForSelector('#preview-content:text("{numero}")')
  assert.ok(await page.isHidden('#preview-error'))
  assert.ok(await page.isEnabled('#send'))
  await page.selectOption('#preview-to', group.id)
  await page.waitForSelector('#preview-content:text("Projeto")')
  assert.ok(await page.isEnabled('#send'))
  assert.deepEqual(sent, [])
})

test('revisão • repetir pré-visualização após falha não exige editar a mensagem', async t => {
  const { page, sent } = await setup(t)
  await page.route('**/api/messages/preview', route => route.abort(), { times: 1 })
  await compose(page, 'Olá {primeironome}')
  await page.waitForSelector('#preview-error')
  assert.ok(await page.isDisabled('#send'))
  assert.ok(await page.isVisible('#preview-error button'))
  await page.click('#preview-error button')
  await page.waitForSelector('#preview-content:text("Olá João")')
  assert.ok(await page.isEnabled('#send'))
  assert.equal(await page.inputValue('#message'), 'Olá {primeironome}')
  assert.deepEqual(sent, [])
})

test('revisão • editar um placeholder longo não corta o fim da mensagem', async t => {
  const { page } = await setup(t)
  const message = '{primeironome}' + 'x'.repeat(4088) + 'FIM'
  await compose(page, message)
  await page.locator('#message').evaluate(field => field.setSelectionRange(1, 1))
  await page.keyboard.press('Backspace')
  assert.ok(await page.inputValue('#message') === message.slice(1))
  assert.ok(await page.isDisabled('#send'))
  await page.keyboard.insertText('{')
  await page.waitForSelector('#send:enabled')
  assert.ok(await page.inputValue('#message') === message)
})

test('emojis • cada separador contém o próprio ícone e os grupos relacionados', async t => {
  const { page, sent } = await setup(t)
  await compose(page)
  await page.click('#emoji-toggle')
  const groups = await page.evaluate(() => window.WHATSAPP_EMOJIS)
  const all = groups.flatMap(group => group.emojis.map(([emoji]) => emoji))
  assert.equal(new Set(all).size, 1898)
  assert.equal(all.length, new Set(all).size)
  for (const { id, icon } of groups) {
    await page.click('#emoji-tab-' + id)
    const emojis = await page.locator('#emoji-list button').allTextContents()
    assert.ok(emojis.includes(icon), id + ' ' + icon)
    for (const emoji of ({ symbols: ['❤️', '💙', '🩷', '❤️‍🔥', '💔'], nature: ['🌧️', '🌙', '☀️'],
      activities: ['🏊', '🚴‍♀️', '🏌️‍♂️'], objects: ['⏰', '⌛'], people: ['🫀', '🫶'] })[id] ?? []) {
      assert.ok(emojis.includes(emoji), id + ' ' + emoji)
    }
  }
  await page.click('#emoji-tab-symbols')
  assert.equal(await page.locator('#emoji-list button').first().textContent(), '❤️')
  await page.fill('#emoji-search', 'coracao azul')
  assert.equal(await page.locator('#emoji-list button:text-is("💙")').count(), 1)
  await page.fill('#emoji-search', 'coracao')
  assert.equal(await page.locator('#emoji-list button:text-is("❤️")').count(), 1)
  assert.deepEqual(sent, [])
})

test('emojis • Escape depois de inserir fecha apenas o seletor e preserva a mensagem', async t => {
  const { page, sent } = await setup(t)
  await compose(page, 'Olá')
  await page.click('#emoji-toggle')
  await page.locator('#emoji-list button').first().click()
  await page.keyboard.press('Escape')
  assert.ok(await page.isVisible('#composer'))
  assert.ok(await page.isHidden('#emoji-panel'))
  assert.equal(await page.inputValue('#message'), 'Olá😀')
  assert.deepEqual(sent, [])
})

test('emojis • pesquisar mantém a pré-visualização e não repete o pedido', async t => {
  const { page } = await setup(t)
  let previews = 0
  page.on('request', request => { if (request.url().endsWith('/api/messages/preview')) previews++ })
  await compose(page, 'Olá {primeironome}')
  await page.waitForSelector('#preview-content:text("Olá João")')
  await page.click('#emoji-toggle')
  await page.fill('#emoji-search', 'amor')
  assert.equal(await page.textContent('#preview-content'), 'Olá João')
  assert.equal(previews, 1)
})

test('fuso horário • guarda a preferência, converte o agendamento e permite voltar ao navegador', async t => {
  const { page, token } = await setup(t)
  const client = await page.context().newCDPSession(page)
  await client.send('Emulation.setTimezoneOverride', { timezoneId: 'Europe/Lisbon' })
  await page.setViewportSize({ width: 320, height: 640 })
  await page.click('#settings')
  assert.equal(await page.inputValue('#timezone'), '')
  assert.match(await page.getAttribute('#timezone', 'title'), /Europe\/Lisbon/)
  assert.equal(await page.locator('#timezone').evaluate(select => getComputedStyle(select).textOverflow), 'ellipsis')
  await page.selectOption('#timezone', 'America/Sao_Paulo')
  assert.equal(await page.getAttribute('#timezone', 'title'), 'America/Sao_Paulo')
  await checkWidth(page)
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.reload()
  await page.fill('#token', token)
  await page.click('#access button[type=submit]')
  await page.waitForSelector('#timezone')
  assert.equal(await page.inputValue('#timezone'), 'America/Sao_Paulo')
  await page.clock.setFixedTime(new Date('2030-08-02T02:50:00Z'))
  await page.click('#settings-back')
  await compose(page)
  assert.match(await page.innerText('#schedule-help'), /Fuso horário · America\/Sao_Paulo/)
  await page.click('.sp-trigger')
  assert.equal(await page.getAttribute('.sp-day.today', 'data-d'), '1')
  await page.click('[data-delay="15"]')
  await page.click('.sp-confirm')
  assert.equal(await page.locator('#schedule').evaluate(el => el.value), '2030-08-02T00:05')
  const request = page.waitForRequest('**/api/messages/async')
  await page.click('#send')
  const body = (await request).postDataJSON()
  assert.equal(body.timeZone, 'America/Sao_Paulo')
  assert.equal(body.scheduledAt, '2030-08-02T03:05:00.000Z')
  await page.click('#go-schedules')
  await page.waitForSelector('.schedule-clock b:text("00:05")')
  await page.click('#settings')
  await page.selectOption('#timezone', '')
  assert.equal(await page.evaluate(() => panelTime.zone()), 'Europe/Lisbon')
  assert.equal(await page.evaluate(() => localStorage.getItem('whatsapp.timeZone')), null)
})

test('fuso horário • usa os limites do dia e horário de verão do fuso escolhido', async t => {
  const { page } = await setup(t)
  await page.clock.setFixedTime(new Date('2030-03-31T12:00:00Z'))
  await page.click('#settings')
  await page.selectOption('#timezone', 'Europe/Lisbon')
  assert.deepEqual(await page.evaluate(() => panelTime.todayPeriod()), {
    from: '2030-03-31T00:00:00.000Z', until: '2030-03-31T23:00:00.000Z'
  })
  assert.ok(await page.evaluate(() => Number.isNaN(panelTime.timestamp('2030-03-31T01:30'))))
  await page.selectOption('#timezone', 'UTC')
  assert.equal(await page.evaluate(() => panelTime.timestamp('2030-03-31T01:30')), Date.parse('2030-03-31T01:30Z'))
})

test('agendamentos • rejeita horas inexistentes na mudança para a hora de verão', async t => {
  const { page } = await setup(t)
  const client = await page.context().newCDPSession(page)
  await client.send('Emulation.setTimezoneOverride', { timezoneId: 'Europe/Lisbon' })
  await page.clock.setFixedTime(new Date('2030-03-01T10:00:00Z'))
  await page.click('#new-message')
  await page.click('.sp-trigger')
  await page.click('.sp-day[data-d="31"]')
  await page.fill('.sp-time input', '01:30')
  assert.ok(await page.isDisabled('.sp-confirm'))
  assert.equal(await page.innerText('.sp-error'), 'Data de agendamento inválida.')
  await page.fill('.sp-time input', '02:30')
  await page.click('.sp-confirm')
  assert.equal(await page.locator('#schedule').evaluate(field => field.value), '2030-03-31T02:30')
})

test('canais • filtra nomes sem acentos e mantém a pesquisa por ID', async t => {
  const { page, token } = await setup(t)
  const response = await page.request.post(new URL('/api/channels', page.url()).href, {
    headers: { 'x-api-key': token }, data: { name: 'São João', recipients: [phone] }
  })
  const { id } = await response.json()
  await page.click('#channels-tab')
  await page.waitForSelector('#channels li')
  for (const query of [' SAO JOAO ', id]) {
    await page.fill('#channel-filter', query)
    assert.deepEqual(await page.locator('#channels strong').allTextContents(), ['São João'])
  }
})

test('seleção • uma revisão tardia não abre o editor sobre a biblioteca', async t => {
  const { page, sent } = await setup(t)
  await page.check('#contacts li:first-child input')
  const pending = new Promise(resolve => page.route('**/api/messages/batch/preview', resolve, { times: 1 }))
  await page.click('#batch-review')
  const route = await pending
  await page.click('[href="/templates"]')
  await page.waitForSelector('#library-create')
  await route.continue()
  await page.waitForFunction(() => !document.querySelector('#batch-review').disabled)
  assert.ok(await page.isHidden('#composer'))
  assert.deepEqual(sent, [])
  await page.click('#settings-back')
  await page.click('#batch-review')
  await page.waitForSelector('#batch-targets li')
})

test('canais • resposta de edição tardia preserva um novo canal em curso', async t => {
  const { page, token } = await setup(t)
  const url = new URL('/api/channels', page.url()).href
  const channel = await (await page.request.post(url, {
    headers: { 'x-api-key': token }, data: { name: 'Anterior', recipients: [phone] }
  })).json()
  await page.click('#channels-tab')
  const pending = new Promise(resolve => page.route(url + '/' + channel.id, resolve, { times: 1 }))
  const edit = page.locator('#channels button:text("Editar")')
  await edit.click()
  const route = await pending
  await page.click('#new-channel')
  await page.fill('#channel-name', 'Novo')
  await route.continue()
  await page.waitForSelector('#channels button:text("Editar"):enabled', { state: 'attached' })
  assert.equal(await page.inputValue('#channel-name'), 'Novo')
  assert.equal(await page.locator('#chosen input').count(), 0)
})

test('canais • bloqueia alterações durante a gravação e permite corrigir após falha', async t => {
  const { page } = await setup(t)
  await page.click('#channels-tab')
  await page.click('#new-channel')
  await page.fill('#channel-name', 'Novo')
  await page.click('#choices input:enabled')
  const pending = new Promise(resolve => page.route('**/api/channels', resolve, { times: 1 }))
  await page.click('#save-channel')
  const route = await pending
  await page.keyboard.press('Escape')
  const open = await page.isVisible('#editor')
  const locked = await page.locator('#channel-form').evaluate(form => form.inert)
  await route.fulfill({ status: 400, json: { error: 'Erro de teste' } })
  assert.ok(open && locked)
  await page.waitForSelector('#save-channel:enabled')
  await page.fill('#channel-name', 'Corrigido')
  await page.click('#save-channel')
  await page.waitForSelector('#channels strong:text("Corrigido")')
})

function historyFixture(offset = 0) {
  return {
    sendId: 'item-' + offset, mode: 'person', target: phone, total: 1, status: 'sent',
    message: 'Texto ' + offset, destinations: [{ recipient: phone, status: 'sent' }],
    createdAt: '2025-01-01T10:00:00Z', finishedAt: '2025-01-01T10:10:00Z'
  }
}

test('histórico • o aviso de interrupção aparece nos resultados e o estado fica curto', async t => {
  const { page } = await setup(t, true)
  const item = { ...historyFixture(), status: 'interrupted', destinations: [{ recipient: phone, status: 'interrupted' }] }
  await page.route(/\/api\/history\?/, route => route.fulfill({ json: { items: [item] } }))
  await page.click('#history-tab')
  await page.waitForSelector('#history-items .badge:text-is("Interrompida")')
  await page.click('#history-items .plain')
  await page.waitForSelector('#progress:text-is("Interrompida")')
  assert.match(await page.innerText('#results'), /Verifique a conversa antes de tentar novamente/)
  await checkWidth(page)
})

test('histórico • envio agendado em curso não oferece cancelamento na lista nem nos resultados', async t => {
  const { page } = await setup(t)
  const item = { ...historyFixture(), status: 'running', scheduledAt: '2025-01-01T10:05:00Z', finishedAt: null }
  await page.route(/\/api\/history\?/, route => route.fulfill({ json: { items: [item] } }))
  await page.route('**/api/messages/async/item-0', route => route.fulfill({ json: { ...item, recipient: phone } }))
  await page.click('#history-tab')
  await page.waitForSelector('#history-items li')
  assert.match(await page.innerText('#history-items'), /Em curso/)
  assert.ok(await page.isDisabled('#history-items .outline'))
  await page.click('#history-items .plain')
  await page.waitForSelector('#progress:text("0 / 1")')
  assert.match(await page.innerText('#progress'), /Em curso/)
  assert.ok(await page.isHidden('#delete-report'))
})

test('histórico • atualizar mantém a página e recua uma página quando a última fica vazia', async t => {
  const { page } = await setup(t)
  const offsets = []
  let empty = false
  await page.route(/\/api\/history\?/, route => {
    const offset = Number(new URL(route.request().url()).searchParams.get('offset'))
    offsets.push(offset)
    return route.fulfill({ json: { items: empty && offset === 60 ? [] : [historyFixture(offset)], hasMore: offset < 60 } })
  })
  await page.click('#history-tab')
  for (const offset of [30, 60]) {
    await page.click('#history-next')
    await page.waitForSelector('#history-items [data-send-id="item-' + offset + '"]')
  }
  const previous = await page.locator('#history-items li').elementHandle()
  await page.click('#history-refresh')
  await page.waitForFunction(row => !row.isConnected, previous)
  assert.equal(offsets.at(-1), 60)
  empty = true
  await page.click('#history-refresh')
  await page.waitForSelector('#history-items [data-send-id="item-30"]')
  assert.deepEqual(offsets, [0, 30, 60, 60, 60, 30])
})

test('histórico • resposta lenta não rouba o foco da pesquisa', async t => {
  const { page } = await setup(t)
  await page.route(/\/api\/history\?/, route => route.fulfill({ json: { items: [historyFixture()] } }))
  await page.click('#history-tab')
  await page.focus('#history-items .plain')
  const pending = new Promise(resolve => page.route(/\/api\/history\?/, resolve, { times: 1 }))
  await page.evaluate(() => document.querySelector('#history-refresh').click())
  const route = await pending
  await page.focus('#history-search')
  await route.fulfill({ json: { items: [historyFixture(1)] } })
  await page.waitForSelector('#history-items [data-send-id="item-1"]')
  assert.ok(await page.isVisible('#history-search:focus'))
})

test('agendamentos • a contagem inclui páginas anteriores e recua se a última ficar vazia', async t => {
  const { page, sent } = await setup(t, true)
  const scheduledAt = new Date(Date.now() + 3600000).toISOString()
  const rows = Array.from({ length: 61 }, (_, i) => ({
    ...historyFixture(i), scheduledAt, status: 'pending', finishedAt: null
  }))
  await page.route(/\/api\/history\?status=scheduled/, route => {
    const offset = Number(new URL(route.request().url()).searchParams.get('offset'))
    return route.fulfill({ json: { items: rows.slice(offset, offset + 30), hasMore: rows.length > offset + 30 } })
  })
  await page.click('#schedules-tab')
  for (const [offset, count] of [[0, '(30+)'], [30, '(60+)'], [60, '(61)']]) {
    if (offset) await page.click('#schedule-next')
    await page.waitForSelector('#schedule-items [data-send-id="item-' + offset + '"]')
    assert.equal(await page.textContent('#schedule-count'), count)
  }
  rows.pop()
  await page.click('#schedule-refresh')
  await page.waitForSelector('#schedule-items [data-send-id="item-30"]')
  assert.equal(await page.textContent('#schedule-count'), '(60)')
  assert.ok(await page.isDisabled('#schedule-next'))
  await checkWidth(page)
  assert.deepEqual(sent, [])
})

test('editar agendamento • abre o compositor nas duas listas e guarda sem criar outro envio', async t => {
  const { page, token, sent } = await setup(t, true)
  const scheduledAt = new Date(Date.now() + 3600000).toISOString()
  const response = await page.request.post(new URL('/api/messages/async', page.url()).href, {
    headers: { 'x-api-key': token }, data: { to: phone, message: 'Original', scheduledAt }
  })
  const { sendId } = await response.json()
  await page.click('#schedules-tab')
  await page.click('#schedule-items [data-history-action="edit"]')
  await page.waitForSelector('#composer[open]')
  assert.equal(await page.inputValue('#message'), 'Original')
  assert.equal(await page.locator('#schedule').evaluate(el => el.value), scheduledAt)
  assert.equal(await page.innerText('#send'), 'Guardar')
  await page.click('.sp-trigger')
  assert.ok(await page.isHidden('.sp-more'))
  await page.click('.sp-preset[data-preset="1"]')
  await page.click('.sp-confirm')
  assert.equal(await page.locator('#schedule').evaluate(el => el.values.length), 1)
  assert.match(await page.innerText('#recipient'), /João/)
  await checkWidth(page)
  await page.click('.sp-clear')
  assert.ok(await page.isDisabled('#send'))
  await page.click('#cancel')
  await page.click('#history-tab')
  await page.click('#history-items [data-history-action="edit"]')
  await page.fill('#message', 'Alterada')
  await page.click('#send')
  await page.waitForSelector('#composer', { state: 'hidden' })
  await page.waitForSelector('#history-items li:only-child[data-send-id="' + sendId + '"]:has-text("Alterada")')
  await page.click('#schedules-tab')
  await page.waitForSelector('#schedule-items li:only-child:has-text("Alterada")')
  await page.click('#new-message')
  assert.equal(await page.inputValue('#message'), '')
  assert.equal(await page.innerText('#send'), 'Enviar')
  assert.deepEqual(sent, [])
})

test('editar agendamento • o canal mantém a lista original e as imagens no compositor', async t => {
  const { page, token, sent } = await setup(t)
  const headers = { 'x-api-key': token }
  const post = (path, data) => page.request.post(new URL('/api/channels' + path, page.url()).href, { headers, data })
  const { id } = await (await post('', { name: 'Equipa', recipients: [phone, group.id] })).json()
  const image = 'data:image/png;base64,' + (await sharp({ create: { width: 2, height: 2, channels: 3, background: 'blue' } }).png().toBuffer()).toString('base64')
  const scheduledAt = new Date(Date.now() + 7200000).toISOString()
  const result = await post('/' + id + '/send', { scheduledAt, message: 'Legenda', images: [image, image] })
  assert.equal(result.status(), 202)
  await page.click('#schedules-tab')
  await page.click('#schedule-items [data-history-action="edit"]')
  await page.waitForSelector('#composer[open]')
  assert.equal(await page.innerText('#recipient strong'), 'Equipa')
  assert.equal(await page.locator('#batch-targets li').count(), 2)
  assert.equal(await page.locator('#image-list img').count(), 2)
  await page.fill('#message', 'Nova legenda')
  await page.click('#send')
  await page.waitForSelector('#schedule-items li:only-child:has-text("Nova legenda")')
  assert.deepEqual(sent, [])
})

test('agendamentos • cancelar antes da hora remove apenas o envio pendente', async t => {
  const { page, sent } = await setup(t, true)
  await page.click('#contacts .primary')
  await page.fill('#message', 'Cancelar antes da hora')
  await page.click('.sp-trigger')
  await page.click('.sp-preset[data-preset="1"]')
  await page.click('.sp-confirm')
  await page.click('#send:text("Agendar")')
  await page.click('#go-schedules')
  await page.waitForSelector('#schedule-items .report-message')
  assert.match(await page.textContent('#schedule-items strong'), /João <Teste>.*351 912 345 678/)
  const sendId = await page.getAttribute('#schedule-items li', 'data-send-id')
  assert.ok(sendId)
  await page.click('#schedule-items .plain')
  await page.waitForSelector('#progress:text("Agendada")')
  assert.equal(await page.textContent('#results .report-message'), 'Cancelar antes da hora')
  assert.equal(await page.textContent('#report-reference code'), sendId)
  assert.ok(await page.isVisible('#delete-report'))
  await page.click('#close-report')
  await page.waitForSelector('#activity-scheduled strong:text-is("1")')
  await page.click('#history-tab')
  await page.click('#history-items .plain')
  await page.click('#delete-report')
  await page.waitForSelector('#confirmation-details .report-message:text("Cancelar antes da hora")')
  const deletion = page.waitForRequest(request => request.method() === 'DELETE')
  await page.click('#confirmation [value=confirm]')
  assert.equal(new URL((await deletion).url()).searchParams.get('cancel'), '1')
  await page.waitForSelector('#activity-scheduled strong:text-is("0")')
  await page.waitForSelector('#history-info')
  assert.equal(await page.locator('#history-items li').count(), 0)
  await page.click('#schedules-tab')
  await page.waitForSelector('#schedule-info')
  assert.equal(await page.locator('#schedule-items li').count(), 0)
  assert.deepEqual(sent, [])
})

test('agendamentos • conflito ao cancelar no relatório volta aos resultados do mesmo canal', async t => {
  const { page } = await setup(t)
  const item = { ...historyFixture(), mode: 'channel', target: 'canal', name: 'Lista',
    status: 'pending', scheduledAt: new Date(Date.now() + 60000).toISOString(), finishedAt: null }
  let started = false
  await page.route(/\/api\/history\?/, route => route.fulfill({ json: { items: [item] } }))
  await page.route('**/api/channels/canal/sends/item-0', route => route.fulfill({ json: {
    sendId: item.sendId, message: item.message, name: item.name, total: 1, scheduledAt: item.scheduledAt,
    status: started ? 'running' : 'pending', results: [{ recipient: phone, status: 'pending' }]
  } }))
  await page.route('**/api/history/item-0?cancel=1', route => {
    started = true
    return route.fulfill({ status: 409, json: { error: 'Em curso' } })
  })
  await page.click('#history-tab')
  await page.click('#history-items .plain')
  await page.waitForSelector('#results .report-result b:text-is("Agendada")')
  assert.doesNotMatch(await page.innerText('#results'), /Pendente|Em curso/)
  await page.click('#delete-report')
  await page.click('#confirmation [value=confirm]')
  const next = page.waitForRequest(/\/api\/(channels|messages)\//)
  await page.click('#notice-action')
  assert.equal(new URL((await next).url()).pathname, '/api/channels/canal/sends/item-0')
  await page.waitForSelector('#progress:text("Em curso")')
  assert.ok(await page.isHidden('#delete-report'))
})

test('biblioteca • mudar a pesquisa durante a exclusão não faz reaparecer um modelo excluído', async t => {
  const { page, token } = await setup(t)
  const url = new URL('/api/templates', page.url()).href
  const headers = { 'x-api-key': token }
  const item = await (await page.request.post(url, {
    headers, data: { name: 'Antigo', message: 'A apagar' }
  })).json()
  await page.click('[href="/templates"]')
  const pending = new Promise(resolve => page.route(url + '/' + item.id + '**', resolve, { times: 1 }))
  await page.click('#library-list button:text("Excluir")')
  await page.click('#confirmation [value=confirm]')
  const route = await pending
  await page.fill('#library-search', 'Outro')
  const response = page.waitForResponse(r => r.request().method() === 'DELETE')
  await route.continue()
  assert.ok((await response).ok())
  await page.fill('#library-search', '')
  await page.waitForFunction(() => !document.querySelector('#library-list li'), null, { timeout: 2000 })
  assert.deepEqual(await (await page.request.get(url, { headers })).json(), [])
})

test('biblioteca • gravação antiga não fecha o novo formulário de placeholder', async t => {
  const { page } = await setup(t)
  await page.click('[href="/placeholders"]')
  await page.waitForSelector('#automatic-list li')
  await page.click('#library-create')
  await page.fill('#entry-name', 'primeiro')
  await page.fill('#entry-value', 'Um')
  const pending = new Promise(resolve => page.route('**/api/placeholders', resolve, { times: 1 }))
  await page.click('#library-form .primary')
  const route = await pending
  await page.goBack()
  await page.waitForSelector('#contacts')
  await page.click('[href="/placeholders"]')
  await page.waitForSelector('#automatic-list li')
  await page.click('#library-create')
  await page.fill('#entry-name', 'segundo')
  await page.fill('#entry-value', 'Dois')
  await route.continue()
  await page.waitForSelector('#library-list strong:text("primeiro")', { state: 'attached' })
  assert.ok(await page.isVisible('#library-edit'))
  assert.equal(await page.inputValue('#entry-name'), 'segundo')
  assert.equal(await page.inputValue('#entry-value'), 'Dois')
})

test('biblioteca • mostra campos automáticos quando o primeiro carregamento falha', async t => {
  const { page } = await setup(t, false, {}, 'pt-BR')
  await page.route('**/api/placeholders?locale=pt-BR', route =>
    route.fulfill({ status: 503, json: { error: 'Lista indisponível' } }), { times: 1 })
  await page.click('#library-links a[href="/placeholders"]')
  await page.waitForSelector('#library-info:text("Lista indisponível")')
  assert.equal(await page.innerText('#automatic-title'), 'Campos de substituição automáticos')
  assert.equal(await page.locator('#automatic-list li').count(), 13)
  await page.click('#library-refresh')
  await page.waitForSelector('#library-info:text("Crie um campo de substituição")')
  assert.equal(await page.locator('#automatic-list li').count(), 13)
})

test('biblioteca • exclusão confirmada persiste quando a atualização da lista falha', async t => {
  const { page, token } = await setup(t)
  const url = new URL('/api/placeholders', page.url()).href
  const headers = { 'x-api-key': token }
  for (const name of ['remover', 'manter']) {
    assert.ok((await page.request.post(url, { headers, data: { name, value: 'Exemplo' } })).ok())
  }
  await page.click('[href="/placeholders"]')
  await page.waitForSelector('#library-list li:nth-child(2)')
  await page.route(url + '?**', route => route.fulfill({ status: 503, json: { error: 'Lista indisponível' } }), { times: 1 })
  await page.locator('#library-list li:has-text("remover") .outline').click()
  await page.click('#confirmation [value=confirm]')
  await page.waitForSelector('#library-info:text("Lista indisponível")')
  assert.deepEqual(await page.locator('#library-list strong').allTextContents(), ['{manter}'])
  await page.fill('#library-search', 'remover')
  assert.equal(await page.locator('#library-list li').count(), 0)
})

test('biblioteca • uma exclusão recusada continua visível depois de filtrar a lista', async t => {
  const { page, token } = await setup(t)
  const url = new URL('/api/templates', page.url()).href
  const headers = { 'x-api-key': token }
  const item = await (await page.request.post(url, { headers, data: { name: 'Carta', message: 'Olá' } })).json()
  await page.click('[href="/templates"]')
  const pending = new Promise(resolve => page.route(url + '/' + item.id + '**', resolve, { times: 1 }))
  await page.click('#library-list .outline')
  await page.click('#confirmation [value=confirm]')
  const route = await pending
  await page.fill('#library-search', 'Outra')
  await route.fulfill({ status: 409, json: { error: 'Revisão desatualizada' } })
  await page.waitForSelector('#error:text("Revisão desatualizada")')
  await page.keyboard.press('Escape')
  assert.equal(await page.inputValue('#library-search'), 'Outra')
  await page.fill('#library-search', '')
  await page.waitForSelector('#library-list strong:text("Carta")')
})

test('biblioteca • guardar um modelo desbloqueia o editor antes da atualização da lista', async t => {
  const { page } = await setup(t)
  await page.click('[href="/templates"]')
  await page.waitForSelector('#library-refresh:enabled')
  await page.click('#library-create')
  await page.fill('#template-name', 'Primeiro')
  await page.fill('#message', 'Texto guardado')
  const pending = Promise.withResolvers()
  await page.route('**/api/templates', route => {
    if (route.request().method() === 'GET') pending.resolve(route)
    else return route.continue()
  })
  await page.click('#send')
  const route = await pending.promise
  await page.click('#library-create')
  const opened = await page.isVisible('#composer')
  await route.continue()
  assert.ok(opened)
  await page.fill('#message', 'Novo texto')
  await page.waitForSelector('#library-list strong:text("Primeiro")', { state: 'attached' })
  assert.equal(await page.inputValue('#message'), 'Novo texto')
})

test('seleção múltipla • perder permissão num grupo bloqueia o envio até rever a seleção', async t => {
  const { page, wa, sent } = await setup(t)
  await page.check('#contacts li:first-child input')
  await page.click('#groups-tab')
  await page.check('#groups li:first-child input')
  wa.groups = () => [{ ...group, canSend: false }]
  await page.click('#reload')
  await page.waitForSelector('#groups li:only-child .primary:disabled')
  await page.click('#batch-review')
  await page.fill('#message', 'Para os dois')
  assert.ok(await page.isDisabled('#send'))
  assert.match(await page.innerText('#send-unavailable'), /sem permissão/)
  await page.click('#cancel')
  assert.equal(await page.locator('#batch-list button').count(), 2)
  await page.uncheck('#groups li input')
  await page.click('#batch-review')
  await page.fill('#message', 'Apenas para o contacto')
  assert.ok(await page.isEnabled('#send'))
  assert.deepEqual(sent, [])
})

test('nova mensagem • atualização tardia dos grupos mantém o texto e bloqueia a seleção incompleta', async t => {
  const { page, sent } = await setup(t, true)
  await page.click('#groups-tab')
  await page.waitForSelector('#groups li')
  const pending = new Promise(resolve => page.route('**/api/groups', resolve, { times: 1 }))
  await page.click('#reload')
  const route = await pending
  await page.click('#new-message')
  for (const name of ['joao', 'projeto']) {
    await page.fill('#target-search', name)
    await page.click('#target-options [role=option]')
  }
  await page.fill('#message', 'Para a equipa')
  await page.waitForSelector('#target-summary:text("2 destinos únicos")')
  await route.fulfill({ json: [] })
  await page.waitForSelector('#send-unavailable:text("Grupo indisponível")')
  assert.ok(await page.isDisabled('#send'))
  assert.equal(await page.locator('#picked-targets button').count(), 2)
  assert.equal(await page.inputValue('#message'), 'Para a equipa')
  await page.click('#picked-targets button:last-child')
  assert.ok(await page.isEnabled('#send'))
  assert.deepEqual(sent, [])
})

test('editor • recupera emojis recentes válidos de uma lista local danificada', async t => {
  const { page, token, sent } = await setup(t)
  await page.evaluate(() => localStorage.setItem('whatsapp.emojis.recent',
    JSON.stringify([null, '😀', {}, 'texto', '😀', '👍'])))
  await page.reload()
  await page.fill('#token', token)
  await page.click('#access button[type=submit]')
  await page.click('#new-message')
  await page.click('#emoji-toggle')
  await page.click('#emoji-tab-recent')
  assert.deepEqual(await page.locator('#emoji-list button').allTextContents(), ['😀', '👍'])
  await page.locator('#emoji-list button').last().click()
  assert.equal(await page.inputValue('#message'), '👍')
  assert.deepEqual(sent, [])
})

test('agendamentos • preserva horários independentes no resumo ao mudar de mês ou ano', async t => {
  const { page, sent } = await setup(t)
  await page.clock.setFixedTime(new Date('2030-08-01T10:00:00'))
  await compose(page)
  await page.click('.sp-trigger')
  await page.click('.sp-day[data-d="12"]')
  await page.fill('.sp-time input', '17:00')
  await page.click('.sp-next')
  assert.match(await page.innerText('.sp-preview'), /17:00/)
  await page.fill('.sp-time input', '17:23')
  assert.match(await page.innerText('.sp-preview'), /17:23/)
  await page.click('.sp-day[data-d="13"]')
  await page.selectOption('.sp-year', '2031')
  assert.equal(await page.locator('.sp-preview button').count(), 2)
  await page.click('.sp-day[data-d="14"]')
  await page.click('.sp-confirm')
  const values = () => page.locator('#schedule').evaluate(field => field.values)
  const expected = ['2030-08-12T17:23', '2030-09-13T09:00', '2031-09-14T09:00']
  assert.deepEqual(await values(), expected)
  await page.click('.sp-trigger')
  await page.keyboard.press('PageDown')
  assert.equal(await page.locator('.sp-preview button').count(), 3)
  await page.keyboard.press('Escape')
  assert.deepEqual(await values(), expected)
  assert.deepEqual(sent, [])
})

test('seleção múltipla • verifica permissões dos grupos incluídos apenas por canal', async t => {
  const { page, token, sent } = await setup(t)
  await page.waitForSelector('#groups li', { state: 'attached' })
  const created = await page.request.post(new URL('/api/channels', page.url()).href, {
    headers: { 'x-api-key': token }, data: { name: 'Equipa', recipients: [phone, '12345@g.us'] }
  })
  assert.equal(created.status(), 201)
  await page.check('#contacts li:first-child input')
  await page.click('#channels-tab')
  await page.check('#channels li input')
  await page.click('#batch-review')
  await page.fill('#message', 'Para toda a equipa')
  assert.equal(await page.locator('#batch-targets li').count(), 2)
  assert.ok(await page.isDisabled('#send'))
  assert.match(await page.innerText('#send-unavailable'), /sem permissão/)
  await page.click('#cancel')
  await page.uncheck('#channels li input')
  await page.click('#batch-review')
  await page.fill('#message', 'Apenas para o contacto')
  assert.ok(await page.isEnabled('#send'))
  assert.deepEqual(sent, [])
})

test('retomar • mantém o canal escolhido após abrir configurações e voltar a Pessoas', async t => {
  const { page, token, sent } = await setup(t, true)
  const created = await page.request.post(new URL('/api/channels', page.url()).href, {
    headers: { 'x-api-key': token }, data: { name: 'Equipa', recipients: [phone] }
  })
  assert.equal(created.status(), 201)
  await page.click('#new-message')
  await page.fill('#target-search', 'Equipa')
  await page.click('#target-options [role=option]')
  await page.fill('#message', 'Privado')
  await saveFullpageDraft(page)
  await page.click('#settings')
  await page.click('#settings-back')
  await page.waitForSelector('#new-message:enabled')
  await page.click('#draft-resume')
  await page.waitForSelector('#composer[open]')
  assert.equal(await page.inputValue('#message'), 'Privado')
  assert.deepEqual(await page.locator('#picked-targets span').allTextContents(), ['Equipa'])
  assert.ok(await page.isEnabled('#send'))
  assert.deepEqual(sent, [])
})

test('canal • aguarda a lista completa e bloqueia um grupo sem permissão ao abrir diretamente', async t => {
  const { page, token, sent } = await setup(t)
  const url = new URL('/api/channels', page.url()).href
  const channel = await (await page.request.post(url, {
    headers: { 'x-api-key': token }, data: { name: 'Equipa', recipients: [phone, '12345@g.us'] }
  })).json()
  await page.click('#channels-tab')
  const pending = new Promise(resolve => page.route(url + '/' + channel.id, resolve, { times: 1 }))
  await page.click('#channels .primary')
  await page.fill('#message', 'Para toda a equipa')
  const route = await pending
  const blockedDuringLookup = await page.isDisabled('#send')
  await route.continue()
  await page.waitForSelector('#preview-to option:nth-child(2)', { state: 'attached' })
  assert.ok(blockedDuringLookup)
  assert.ok(await page.isDisabled('#send'))
  assert.match(await page.innerText('#send-unavailable'), /sem permissão/)
  assert.equal(await page.inputValue('#message'), 'Para toda a equipa')
  assert.deepEqual(sent, [])
})

test('canal • recuperar a consulta dos membros mantém o texto e a prévia individual', async t => {
  const { page, token, sent } = await setup(t, true)
  const url = new URL('/api/channels', page.url()).href
  const channel = await (await page.request.post(url, {
    headers: { 'x-api-key': token }, data: { name: 'Equipa', recipients: [phone, group.id] }
  })).json()
  await page.route(url + '/' + channel.id, route => route.abort(), { times: 1 })
  await page.click('#new-message')
  await page.fill('#target-search', 'equipa')
  await page.click('#target-options [role=option]')
  await page.fill('#message', 'Para {nome}')
  await page.waitForSelector('#send-unavailable button', { timeout: 1800 })
  assert.ok(await page.isDisabled('#send'))
  await page.click('#send-unavailable button')
  await page.waitForSelector('#preview-content:text("Para João")')
  await page.selectOption('#preview-to', group.id)
  await page.waitForSelector('#preview-content:text("Para Projeto")')
  assert.equal(await page.inputValue('#message'), 'Para {nome}')
  assert.ok(await page.isEnabled('#send'))
  assert.deepEqual(sent, [])
})

test('nova mensagem • um canal alterado antes da segunda escolha não inclui pessoas sem revisão', async t => {
  const { page, token, sent } = await setup(t)
  const headers = { 'x-api-key': token }
  const url = new URL('/api/channels', page.url()).href
  const channel = await (await page.request.post(url, {
    headers, data: { name: 'Equipa', recipients: [phone] }
  })).json()
  await page.click('#new-message')
  const pick = async value => {
    await page.fill('#target-search', value)
    await page.click('#target-options [role=option]')
  }
  await pick('equipa')
  await page.fill('#message', 'Rascunho privado')
  await page.waitForSelector('#send:enabled')
  const update = await page.request.put(url + '/' + channel.id, {
    headers, data: { name: 'Equipa', recipients: ['351911111111'] }
  })
  assert.equal(update.status(), 200)
  const preview = page.waitForResponse('**/api/messages/batch/preview')
  await pick('ana')
  assert.equal((await preview).status(), 409)
  await page.waitForSelector('#target-summary:text("destinatários mudaram")')
  assert.ok(await page.isDisabled('#send'))
  assert.equal(await page.inputValue('#message'), 'Rascunho privado')
  await page.click('#picked-targets button:first-child')
  await pick('equipa')
  await page.waitForSelector('#target-summary:text("2 destinos únicos")')
  assert.ok(await page.isEnabled('#send'))
  assert.equal(await page.locator('#preview-to option').last().getAttribute('value'), '351911111111')
  assert.deepEqual(sent, [])
})

test('som de envio • aguarda a ativação e ignora uma notificação que já foi fechada', async t => {
  const { page } = await setup(t)
  await page.evaluate(() => {
    window.AudioContext = class extends EventTarget {
      state = 'suspended'
      async resume() {}
    }
    window.notifications = 0
    window.playActionSound = () => {
      if (actionAudio.state === 'running') window.notifications++
    }
    window.activate = () => {
      actionAudio.state = 'running'
      actionAudio.dispatchEvent(new Event('statechange'))
    }
  })
  for (const close of [false, true]) {
    await page.click('#contacts .primary')
    await page.fill('#message', 'Confirmação')
    await page.click('#send')
    await page.waitForSelector('#composer .send-success')
    if (close) await page.click('#composer-close')
    await page.evaluate(() => { window.activate(); window.activate() })
    assert.equal(await page.evaluate(() => window.notifications), 1)
    if (!close) await page.click('#composer-close')
    await page.evaluate(() => { actionAudio.state = 'suspended' })
  }
})

test('canais • não guarda nomes invisíveis nem perde a seleção ao corrigir o nome', async t => {
  const { page } = await setup(t)
  await page.click('#channels-tab')
  await page.click('#new-channel')
  await page.fill('#channel-name', '\u200b')
  await page.click('#choices input:enabled')
  const requests = []
  page.on('request', request => {
    if (request.method() === 'POST' && request.url().endsWith('/api/channels')) requests.push(request.postDataJSON())
  })
  await page.click('#save-channel')
  await page.waitForSelector('#edit-error')
  assert.deepEqual(requests, [])
  await page.fill('#channel-name', 'Visível')
  await page.click('#save-channel')
  await page.waitForSelector('#channels strong:text("Visível")')
  assert.equal(requests.length, 1)
  assert.equal(requests[0].recipients.length, 1)
})

test('canais • ignorar uma validação antiga após a reconexão protege o segundo editor', async t => {
  const { page, wa, token } = await setup(t)
  const base = new URL('/api/channels', page.url()).href
  const headers = { 'x-api-key': token }
  const channels = []
  for (const name of ['Anterior', 'Seguinte']) {
    channels.push(await (await page.request.post(base, { headers, data: { name, recipients: [phone] } })).json())
  }
  await page.click('#channels-tab')
  await page.click('#channels li:has-text("Anterior") button:text("Editar")')
  await page.waitForSelector('#editor')
  wa.status = 'reconnecting'
  await page.waitForSelector('#save-channel:disabled')
  const firstUrl = base + '/' + channels[0].id
  const pending = new Promise(resolve => page.route(firstUrl, resolve, { times: 1 }))
  wa.status = 'connected'
  const route = await pending
  await page.click('#cancel-edit')
  await page.click('#channels li:has-text("Seguinte") button:text("Editar")')
  await page.waitForSelector('#editor')
  await page.fill('#channel-name', 'Seguinte alterado')
  const completed = page.waitForResponse(firstUrl)
  await route.fulfill({ status: 404, json: { error: 'O anterior foi eliminado.' } })
  await (await completed).finished()
  assert.ok(await page.isEnabled('#save-channel'))
  await page.click('#save-channel')
  await page.waitForSelector('#channels strong:text("Seguinte alterado")')
  assert.equal((await (await page.request.get(base + '/' + channels[1].id, { headers })).json()).name, 'Seguinte alterado')
})

for (const mode of ['canal', 'seleção']) {
  for (const scheduled of [false, true]) {
    test(`reconexão • confirma envio por ${mode} ${scheduled ? 'agendado' : 'imediato'} sem repetir a submissão`, async t => {
      const { page, wa, sent, token } = await setup(t)
      const headers = { 'x-api-key': token }
      const channel = mode === 'canal'
      if (channel) {
        await page.request.post(new URL('/api/channels', page.url()).href, {
          headers, data: { name: 'Equipa', recipients: [phone] }
        })
        await page.click('#channels-tab')
        await page.click('#channels .primary')
      } else {
        await page.check('#contacts li:first-child input')
        await page.click('#batch-review')
      }
      await page.fill('#message', 'Confirmar uma única vez')
      if (scheduled) {
        await page.click('.sp-trigger')
        await page.click('.sp-preset[data-preset="1"]')
        await page.click('.sp-confirm')
      }
      const pattern = channel ? '**/api/channels/*/send' : '**/api/messages/batch'
      const pending = new Promise(resolve => page.route(pattern, resolve, { times: 1 }))
      await page.click('#send')
      const route = await pending
      const response = await route.fetch()
      assert.equal(response.status(), 202)
      const { sendId } = await response.json()
      wa.status = 'reconnecting'
      await page.waitForSelector('#new-message:disabled', { state: 'attached' })
      await route.fulfill({ response })
      await page.waitForSelector('#composer-close:enabled')
      assert.ok((await page.textContent('#receipt')).includes(sendId))
      assert.equal(await page.inputValue('#message'), '')
      assert.ok(await page.isHidden('#send'))
      if (scheduled) assert.ok(await page.isDisabled('#new-message-after'))
      const dismiss = !scheduled && !channel
      if (dismiss) await page.click('#composer-close')
      wa.status = 'connected'
      await page.waitForSelector('#new-message:enabled', { state: 'attached' })
      if (scheduled) {
        await page.waitForSelector('#go-schedules:enabled')
        await page.click('#go-schedules')
        await page.waitForSelector('#schedule-items li')
      } else if (dismiss) {
        assert.ok(await page.isHidden('#reports'))
        assert.ok((await page.textContent('#recovery')).includes(sendId))
        await page.click('#new-message')
        assert.equal(await page.inputValue('#message'), '')
      } else {
        await page.waitForSelector('#progress:text("1 / 1")')
      }
      const history = await (await page.request.get(new URL('/api/history', page.url()).href, { headers })).json()
      assert.deepEqual(history.items.map(item => item.sendId), [sendId])
      assert.equal(sent.length, scheduled ? 0 : 1)
    })
  }
}

async function expectSounds(page, count) {
  if (count) await page.waitForFunction(n => window.sounds.length >= n, count, { timeout: 2500 })
  assert.equal(await page.evaluate(() => window.sounds.length), count)
}

test('aviso sonoro • guardar e aplicar um modelo requer sucesso e não toca durante a edição', async t => {
  const { page, sent } = await setup(t)
  await trackActionSounds(page)
  await page.click('[href="/templates"]')
  await page.click('#library-create')
  await page.fill('#template-name', 'Saudação')
  await page.fill('#message', 'Olá')
  await page.route('**/api/templates', route => route.fulfill({ status: 500, json: { error: 'Erro de teste' } }), { times: 1 })
  await page.click('#send')
  await page.waitForSelector('#send-error')
  await expectSounds(page, 0)
  await page.click('#send')
  await page.waitForSelector('#library-list strong:text("Saudação")')
  await expectSounds(page, 1)
  await page.click('#library-list button:text("Usar mensagem")')
  await page.waitForSelector('#composer[data-fullpage]')
  await expectSounds(page, 2)
  await page.fill('#message', 'Texto temporário')
  await page.click('#choose-template')
  await page.click('#picker-list button')
  await page.click('#confirmation [value=cancel]')
  await expectSounds(page, 2)
  await page.click('#picker-list button')
  await page.click('#confirmation [value=confirm]')
  await page.waitForSelector('#preview-content:text("Olá")')
  await expectSounds(page, 3)
  await page.fill('#target-search', 'Ana')
  await page.keyboard.press('Enter')
  await page.click('#send')
  await page.waitForSelector('#receipt:text("msg-1")')
  await expectSounds(page, 4)
  assert.equal(sent.length, 1)
})

test('aviso sonoro • confirma o campo personalizado e o modelo guardado no editor', async t => {
  const { page } = await setup(t, true)
  await trackActionSounds(page)
  await page.click('[href="/placeholders"]')
  await page.click('#library-create')
  await page.fill('#entry-name', 'empresa')
  await page.fill('#entry-value', 'Loja')
  await page.click('#library-form .primary')
  await page.waitForSelector('#library-list small:text("Loja")')
  await expectSounds(page, 1)
  await page.click('#new-message')
  await page.fill('#message', 'Olá, {empresa}')
  await page.waitForSelector('#preview-content:text("Loja")')
  await page.click('#save-template')
  await page.fill('#entry-name', '\u200b')
  await page.click('#library-form .primary')
  await page.waitForSelector('#library-error')
  await expectSounds(page, 1)
  await page.fill('#entry-name', 'Guardado no editor')
  await page.click('#library-form .primary')
  await page.waitForSelector('#receipt:text("guardada")')
  await expectSounds(page, 2)
  await page.click('#cancel')
  await expectSounds(page, 2)
})

test('aviso sonoro • preferências explícitas e canal guardado sem duplicar em atualizações', async t => {
  const { page } = await setup(t)
  await trackActionSounds(page)
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.click('#settings')
  await expectSounds(page, 0)
  await page.click('#theme-toggle')
  await expectSounds(page, 1)
  await page.selectOption('#language', 'pt-BR')
  await expectSounds(page, 2)
  await page.selectOption('#language', 'pt-BR')
  await page.click('#settings-back')
  await page.waitForSelector('#contacts .favorite:enabled')
  await expectSounds(page, 2)
  await page.route('**/api/favorites', route => route.fulfill({ status: 500, json: { error: 'Falha ao salvar' } }), { times: 1 })
  await page.click('#contacts .favorite')
  await page.waitForSelector('#favorite-error')
  await expectSounds(page, 2)
  await page.click('#contacts .favorite')
  await page.waitForSelector('#contacts .favorite[aria-pressed=true]:enabled')
  await expectSounds(page, 3)
  await page.click('#channels-tab')
  await page.click('#new-channel')
  await page.fill('#channel-name', 'Novo')
  await page.click('#choices input:enabled')
  await expectSounds(page, 3)
  await page.click('#save-channel')
  await page.waitForSelector('#channels strong:text("Novo")')
  await expectSounds(page, 4)
  await page.click('#history-tab')
  await page.click('#channels-tab')
  await expectSounds(page, 4)
})

test('retomar • conserva a pessoa ou grupo mostrado na prévia do canal', async t => {
  const { page, token, sent } = await setup(t)
  await page.request.post(new URL('/api/channels', page.url()).href, {
    headers: { 'x-api-key': token }, data: { name: 'Equipa', recipients: [phone, group.id] }
  })
  await page.click('#channels-tab')
  await page.click('#channels .primary')
  await page.fill('#message', 'Olá {primeironome}')
  await page.selectOption('#preview-to', group.id)
  await page.waitForSelector('#preview-content:text("Olá Projeto")')
  await saveFullpageDraft(page)
  await page.click('#draft-resume')
  await page.waitForSelector('#composer[open] #preview-to:visible')
  assert.equal(await page.inputValue('#preview-to'), group.id)
  await page.waitForSelector('#preview-content:text("Olá Projeto")')
  assert.deepEqual(sent, [])
})

test('canal • rever uma permissão em curso ou com falha sem perder o texto', async t => {
  const { page, token, sent } = await setup(t)
  await page.request.post(new URL('/api/channels', page.url()).href, {
    headers: { 'x-api-key': token }, data: { name: 'Equipa', recipients: [phone, group.id] }
  })
  await page.click('#groups-tab')
  await page.waitForSelector('#groups li')
  const pending = new Promise(resolve => page.route('**/api/groups', resolve, { times: 1 }))
  await page.click('#reload')
  const route = await pending
  await page.click('#channels-tab')
  await page.click('#channels .primary')
  await page.fill('#message', 'Para toda a equipa')
  await page.waitForSelector('#preview-to option:nth-child(2)', { state: 'attached' })
  const waiting = await page.isDisabled('#send')
  await route.fulfill({ status: 503, json: { error: 'Permissões temporariamente indisponíveis.' } })
  assert.ok(waiting)
  await page.waitForSelector('#send-unavailable button')
  assert.ok(await page.isDisabled('#send'))
  await page.click('#send-unavailable button')
  await page.waitForSelector('#send:enabled')
  assert.equal(await page.inputValue('#message'), 'Para toda a equipa')
  assert.deepEqual(sent, [])
})

test('canal • uma versão antiga pede nova escolha e recarrega a lista para a revisão', async t => {
  const { page, token, sent } = await setup(t)
  const headers = { 'x-api-key': token }
  const url = new URL('/api/channels', page.url()).href
  const channel = await (await page.request.post(url, {
    headers, data: { name: 'Lista', recipients: [phone] }
  })).json()
  await page.click('#channels-tab')
  await page.waitForSelector('#channels .primary')
  await page.request.put(url + '/' + channel.id, { headers, data: { name: 'Lista nova', recipients: [group.id] } })
  await page.click('#channels .primary')
  await page.waitForSelector('#send-unavailable:text("destinatários mudaram")')
  assert.ok(await page.isHidden('#send-unavailable button'))
  await page.click('#cancel')
  await page.waitForSelector('#channels strong:text("Lista nova")')
  await page.click('#channels .primary')
  await page.fill('#message', 'Olá {primeironome}')
  await page.waitForSelector('#preview-content:text("Olá Projeto")')
  assert.ok(await page.isEnabled('#send'))
  assert.deepEqual(sent, [])
})

test('atividade • um lote parcial mostra progresso e abre ambos os filtros por resultado', async t => {
  const { page, wa, token } = await setup(t)
  const post = async (path, data) => {
    const response = await page.request.post(new URL('/api/' + path, page.url()).href,
      { headers: { 'x-api-key': token }, data })
    assert.ok(response.ok())
    return response.json()
  }
  const gate = Promise.withResolvers()
  t.after(() => gate.resolve())
  const prepare = wa.prepare.bind(wa)
  wa.prepare = async (to, text) => {
    if (to !== group.id) return prepare(to, text)
    await gate.promise
    throw new ApiError(400, 'Sem permissão para enviar.')
  }
  await post('messages/send', { to: phone, message: 'Individual' })
  const channel = await post('channels', { name: 'Equipa', recipients: [phone, group.id] })
  await post('channels/' + channel.id + '/send', { message: 'Lote parcial' })
  await page.waitForSelector('#activity-progress span:text("1 de 2")')
  assert.equal(await page.textContent('#activity-sent strong'), '2')
  assert.equal(await page.locator('#activity-progress progress').evaluate(el => el.position), 0.5)
  await page.click('#activity-progress button')
  await page.waitForSelector('#history-items li:only-child:has-text("Lote parcial")')
  assert.equal(await page.inputValue('#history-status'), 'processing')
  gate.resolve()
  await page.waitForSelector('#activity-issues')
  assert.ok(await page.isHidden('#activity-progress'))
  await page.waitForSelector('#history-info')
  assert.equal(await page.textContent('#activity-failed strong'), '1')
  await page.selectOption('#history-mode', 'person')
  await page.fill('#history-search', 'Individual')
  await page.click('#activity-issues button')
  await page.waitForSelector('#history-items li:only-child:has-text("Lote parcial")')
  assert.equal(await page.inputValue('#history-search'), '')
  assert.equal(await page.inputValue('#history-mode'), '')
  assert.equal(await page.inputValue('#history-status'), 'failedToday')
  await page.selectOption('#history-status', 'errors')
  await page.waitForSelector('#history-items .badge:text-is("Com falhas")')
  assert.match(await page.innerText('#history-items'), /1 de 2 enviadas/)
  await page.click('#history-items button:text("Resultados")')
  await page.waitForSelector('#progress:text-is("Com falhas · 1 de 2 enviadas")')
  assert.match(await page.innerText('#results'), /João .* · Enviada/)
  assert.match(await page.innerText('#results'), /Projeto .* · Falhou/)
  await page.click('#close-report')
  await page.focus('#activity-sent')
  await page.keyboard.press('Enter')
  await page.waitForSelector('#history-items li:nth-child(2)')
  assert.equal(await page.inputValue('#history-status'), 'sentToday')
  assert.equal(await page.evaluate(() => document.activeElement.id), 'history-tab')
  await page.click('#activity-failed')
  await page.waitForSelector('#history-items li:only-child:has-text("Lote parcial")')
  await page.click('#history-items .outline')
  await page.click('#confirmation [value=confirm]')
  await page.waitForSelector('#activity-sent strong:text-is("1")')
  assert.equal(await page.textContent('#activity-failed strong'), '0')
  assert.ok(await page.isHidden('#activity-issues'))
  assert.ok(await page.isHidden('#activity-error'))
})

test('atividade • erro de consulta permite repetir e a reconexão não mostra dados da conta anterior', async t => {
  const { page, wa, token } = await setup(t, false, {}, 'en')
  await page.waitForSelector('#activity-summary')
  await page.route('**/api/history/summary?*', route => route.fulfill({ status: 500, json: {} }), { times: 1 })
  await page.waitForSelector('#activity-error:has-text("Could not refresh the summary")')
  assert.ok(await page.isHidden('#activity-summary'))
  assert.ok(await page.isEnabled('#new-message'))
  await page.request.post(new URL('/api/messages/send', page.url()).href,
    { headers: { 'x-api-key': token }, data: { to: phone, message: 'A' } })
  await page.click('#activity-retry')
  await page.waitForSelector('#activity-sent strong:text-is("1")')
  assert.equal(await page.textContent('#activity-sent span'), 'Sent today')
  wa.status = 'reconnecting'
  await page.waitForSelector('#activity-error')
  assert.ok(await page.isHidden('#activity-summary'))
  assert.ok(await page.isDisabled('#new-message'))
  wa.owner = 'B'
  wa.sessionId = 'session-B'
  wa.status = 'connected'
  await page.click('#activity-retry')
  await page.waitForSelector('#activity-sent strong:text-is("0")')
  assert.ok(await page.isHidden('#activity-error'))
  await page.click('#activity-sent')
  await page.waitForSelector('#history-info')
  assert.equal(await page.locator('#history-items li').count(), 0)
})

test('atividade • a mudança de dia no navegador atualiza o filtro que ficou aberto', async t => {
  const { page, token } = await setup(t)
  await page.request.post(new URL('/api/messages/send', page.url()).href,
    { headers: { 'x-api-key': token }, data: { to: phone, message: 'Dia anterior' } })
  await page.waitForSelector('#activity-sent strong:text-is("1")')
  await page.click('#activity-sent')
  await page.waitForSelector('#history-items li:has-text("Dia anterior")')
  await page.clock.setFixedTime(new Date(Date.now() + 2 * 86400000))
  await page.waitForSelector('#activity-sent strong:text-is("0")')
  await page.waitForSelector('#history-info')
  assert.equal(await page.inputValue('#history-status'), 'sentToday')
  assert.equal(await page.locator('#history-items li').count(), 0)
})

test('atividade • distingue agendamentos futuros e reserva a fila para o diagnóstico no telemóvel', async t => {
  const { page, sent, token } = await setup(t, true, { capacity: 500 })
  let queries = 0
  page.on('request', request => { if (request.url().endsWith('/api/queue')) ++queries })
  const response = await page.request.post(new URL('/api/messages/async', page.url()).href, {
    headers: { 'x-api-key': token },
    data: { to: phone, message: 'Agendada', scheduledAt: new Date(Date.now() + 86400000).toISOString() }
  })
  assert.equal(response.status(), 202)
  await page.waitForSelector('#activity-scheduled strong:text-is("1")')
  assert.ok(await page.isHidden('#activity-progress'))
  assert.ok(await page.isHidden('#activity-issues'))
  await page.click('#activity-scheduled')
  await page.waitForSelector('#history-items li:has-text("Agendada")')
  assert.equal(await page.inputValue('#history-status'), 'scheduled')
  const item = await page.locator('#history-items li .report-message').first().boundingBox()
  assert.ok(item.y >= 0 && item.y + item.height <= page.viewportSize().height)
  await checkWidth(page)
  await page.click('#settings')
  await page.waitForSelector('#diagnostics summary')
  assert.ok(await page.isHidden('#activity'))
  assert.ok(await page.isHidden('#queue'))
  assert.equal(queries, 0)
  await page.click('#diagnostics summary')
  await page.waitForSelector('#queue:has-text("Agendamentos 1")')
  assert.equal(await page.textContent('#queue .badge'), 'Disponível')
  assert.match(await page.textContent('#queue'), /1 \/ 500/)
  await checkWidth(page)
  assert.deepEqual(sent, [])
})

test('agendamentos • bloqueia a hora vencida sem precisar de editar o rascunho', async t => {
  const { page, sent } = await setup(t)
  await page.clock.install({ time: new Date('2030-08-01T10:00:00') })
  await compose(page)
  await page.click('.sp-trigger')
  await page.click('.sp-preset[data-preset="0"]')
  await page.fill('.sp-time input', '10:01')
  await page.click('.sp-confirm')
  assert.ok(await page.isEnabled('#send'))
  await page.clock.fastForward(61000)
  assert.ok(await page.isDisabled('#send'))
  assert.ok(await page.isVisible('#send-unavailable'))
  assert.equal(await page.inputValue('#message'), 'Rascunho')
  await page.click('.sp-trigger')
  await page.fill('.sp-time input', '10:02')
  assert.ok(await page.isEnabled('.sp-confirm'))
  await page.clock.fastForward(60000)
  assert.ok(await page.isDisabled('.sp-confirm'))
  assert.ok(await page.isVisible('.sp-error'))
  await page.keyboard.press('Escape')
  await page.click('.sp-clear')
  assert.ok(await page.isEnabled('#send'))
  assert.deepEqual(sent, [])
})

for (const selectAll of [false, true]) {
  test('seleção nas abas • exige rever os membros alterados ' + (selectAll ? 'ao selecionar todos' : 'ao marcar um canal'), async t => {
    const { page, token, sent } = await setup(t, selectAll)
    const headers = { 'x-api-key': token }
    const url = new URL('/api/channels', page.url()).href
    const channel = await (await page.request.post(url, {
      headers, data: { name: 'Equipa', recipients: [phone] }
    })).json()
    await page.check('#contacts li:last-child input')
    await page.click('#channels-tab')
    await page.waitForSelector('#channels li')
    await page.check(selectAll ? '#channels-select-all' : '#channels li input')
    const edit = await page.request.put(url + '/' + channel.id, {
      headers, data: { name: 'Equipa atualizada', recipients: [group.id] }
    })
    assert.equal(edit.status(), 200)
    if (selectAll) {
      await page.click('#people-tab')
      await page.click('#channels-tab')
      await page.waitForSelector('#channels strong:text("Equipa atualizada")')
    }
    const preview = page.waitForResponse('**/api/messages/batch/preview')
    await page.click('#batch-review')
    assert.equal((await preview).status(), 409)
    await page.waitForSelector('#notice[open]')
    assert.match(await page.textContent('#error'), /assinalados com ⚠/)
    assert.ok(await page.isHidden('#composer'))
    await page.click('#notice [autofocus]')
    await page.waitForSelector('#channels strong:text("Equipa atualizada")')
    assert.equal(await page.locator('#batch-list button').count(), 2)
    assert.equal(await page.locator('#batch-list .selection-warning').count(), 1)
    await page.uncheck('#channels li input')
    await page.check('#channels li input')
    await page.click('#batch-review')
    await page.waitForSelector('#batch-targets li:nth-child(2)')
    const targets = await page.textContent('#batch-targets')
    assert.ok(targets.includes(group.id) && targets.includes('351900000000'))
    assert.ok(!targets.includes(phone))
    assert.deepEqual(sent, [])
  })
}

test('seleção nas abas • um canal eliminado noutra janela não reduz a seleção em silêncio', async t => {
  const { page, token, sent } = await setup(t)
  const headers = { 'x-api-key': token }
  const url = new URL('/api/channels', page.url()).href
  const channel = await (await page.request.post(url, {
    headers, data: { name: 'Equipa', recipients: [group.id] }
  })).json()
  await page.check('#contacts li:first-child input')
  await page.click('#channels-tab')
  await page.check('#channels li input')
  const deletion = await page.request.delete(url + '/' + channel.id + '?revision=' + channel.revision, { headers })
  assert.ok(deletion.ok())
  await page.click('#people-tab')
  await page.click('#channels-tab')
  await page.waitForSelector('#channels li', { state: 'detached' })
  assert.equal(await page.locator('#batch-list button').count(), 2)
  await page.click('#batch-review')
  await page.waitForSelector('#notice[open]')
  assert.ok(await page.isHidden('#composer'))
  await page.click('#notice [autofocus]')
  await page.getByRole('button', { name: /Remover Equipa da seleção/ }).click()
  await page.click('#batch-review')
  await page.waitForSelector('#batch-targets li:only-child')
  assert.ok((await page.textContent('#batch-targets')).includes(phone))
  assert.deepEqual(sent, [])
})

test('retomar • verifica os canais de uma seleção nas abas antes de reabrir o rascunho', async t => {
  const { page, token, sent } = await setup(t)
  const headers = { 'x-api-key': token }
  const url = new URL('/api/channels', page.url()).href
  const channel = await (await page.request.post(url, {
    headers, data: { name: 'Equipa', recipients: [phone] }
  })).json()
  await page.check('#contacts li:last-child input')
  await page.click('#channels-tab')
  await page.check('#channels li input')
  await page.click('#batch-review')
  await page.fill('#message', 'Para a lista inicial')
  await saveFullpageDraft(page)
  const edit = await page.request.put(url + '/' + channel.id, {
    headers, data: { name: 'Equipa', recipients: [group.id] }
  })
  assert.ok(edit.ok())
  await page.click('#draft-resume')
  await page.waitForSelector('#composer[open]')
  assert.ok(await page.isDisabled('#send'))
  assert.ok(await page.isVisible('#target-search'))
  assert.ok(await page.isVisible('#send-error'))
  assert.equal(await page.inputValue('#message'), 'Para a lista inicial')
  assert.equal(await page.locator('#picked-targets button').count(), 0)
  assert.deepEqual(sent, [])
})

test('retomar • enviar um rascunho não apaga uma nova seleção nas abas', async t => {
  const { page, sent } = await setup(t)
  await page.check('#contacts li:first-child input')
  await page.click('#batch-review')
  await page.fill('#message', 'Rascunho do primeiro contacto')
  await saveFullpageDraft(page)
  await page.click('#batch-clear')
  await page.click('#groups-tab')
  await page.check('#groups li:first-child input')
  await page.click('#draft-resume')
  await page.waitForSelector('#batch-targets li:only-child')
  assert.ok((await page.textContent('#batch-targets')).includes(phone))
  await page.click('#send')
  await page.waitForSelector('#progress:text("1 / 1")')
  await page.click('#close-report')
  assert.deepEqual(sent, [{ to: phone, message: 'Rascunho do primeiro contacto' }])
  assert.ok(await page.isChecked('#groups li:first-child input'))
  assert.ok(await page.isVisible('#selection-bar'))
  assert.equal(await page.locator('#batch-list button').count(), 1)
})

test('números ambíguos • um indicativo estrangeiro não ganha o prefixo local sem confirmação', async t => {
  const { page, wa, sent } = await setup(t, false, {}, 'de-DE')
  const other = '447700900123'
  wa.contacts = () => [{ name: 'João', phone }, { name: 'Ana', phone: other }]
  await page.click('#contact-reload')
  await page.waitForSelector('#contacts code:text("' + other + '")')
  await page.click('#new-message')
  await page.fill('#message', 'Número internacional')
  for (const number of [other, phone]) {
    await page.fill('#target-search', number)
    assert.ok(await page.isDisabled('#send'), number)
    assert.match(await page.textContent('#send-unavailable'), /\+/)
    await page.keyboard.press('Enter')
    assert.equal(await page.locator('#picked-targets button').count(), 0)
    assert.equal(await page.locator('#target-options [role=option]').count(), 2)
  }
  await page.locator('#target-options [role=option]').filter({ hasText: 'João' }).click()
  assert.ok(await page.isEnabled('#send'))
  await page.click('#send')
  await page.waitForSelector('#receipt:text("msg-1")')
  assert.deepEqual(sent, [{ to: phone, message: 'Número internacional' }])
})

test('números ambíguos • um contacto que chega durante a pesquisa invalida a sugestão local', async t => {
  const { page, sent } = await setup(t, false, {}, 'de-DE')
  const other = '447700900123'
  await page.waitForSelector('#contacts li')
  const pending = new Promise(resolve => page.route('**/api/contacts', resolve, { times: 1 }))
  await page.click('#contact-reload')
  const route = await pending
  await page.click('#new-message')
  await page.fill('#message', 'Conferir o número')
  await page.fill('#target-search', other)
  await route.fulfill({ json: [{ name: 'Ana', phone: other }] })
  await page.waitForSelector('#target-options .target-name:text("Ana")')
  assert.ok(await page.isDisabled('#send'))
  await page.keyboard.press('Enter')
  assert.equal(await page.locator('#picked-targets button').count(), 0)
  await page.fill('#target-search', '+' + other)
  assert.ok(await page.isEnabled('#send'))
  assert.deepEqual(sent, [])
})

test('números ambíguos • confirmar o indicativo no editor de canais mantém os membros escolhidos', async t => {
  const { page, sent } = await setup(t, true, {}, 'pt-BR')
  await page.click('#channels-tab')
  await page.click('#new-channel')
  await page.click('#choices label[data-to="' + phone + '"] input')
  await page.fill('#channel-name', 'Lista')
  await page.fill('#manual', '1 202 555 0123')
  await page.click('#save-channel')
  assert.ok(await page.isVisible('#edit-error'))
  assert.match(await page.textContent('#edit-error'), /\+/)
  assert.equal(await page.locator('#chosen input').count(), 1)
  await page.fill('#manual', '001 202 555 0123')
  await page.click('#add-phone')
  assert.ok(await page.isHidden('#edit-error'))
  assert.ok(await page.isChecked('#chosen label[data-to="12025550123"] input'))
  assert.equal(await page.locator('#chosen input').count(), 2)
  assert.deepEqual(sent, [])
})

test('histórico • reflete um novo envio sem mudar de aba nem perder a pesquisa', async t => {
  const { page, sent } = await setup(t)
  await page.click('#history-tab')
  const filtered = page.waitForResponse(response => response.url().includes('/api/history?') && response.url().includes('q='))
  await page.fill('#history-search', 'reunião')
  assert.deepEqual((await (await filtered).json()).items, [])
  await compose(page, 'Reunião de amanhã')
  await page.click('#send')
  await page.waitForSelector('#receipt:text("msg-1")')
  await page.click('#cancel')
  await page.waitForSelector('#history-items li:only-child:has-text("Reunião de amanhã")', { timeout: 2500 })
  assert.equal(await page.inputValue('#history-search'), 'reunião')
  const byId = page.waitForResponse(response => response.url().includes('q=msg-1'))
  await page.fill('#history-search', 'msg-1')
  assert.equal((await (await byId).json()).items[0].messageId, 'msg-1')
  await page.waitForSelector('#history-items li:only-child:has-text("Reunião de amanhã")')
  assert.deepEqual(sent, [{ to: phone, message: 'Reunião de amanhã' }])
})

async function panelImage() {
  const buffer = await sharp({ create: { width: 32, height: 24, channels: 3, background: '#009966' } }).png().toBuffer()
  return { name: 'foto.png', mimeType: 'image/png', buffer }
}

test('imagens • anexar, substituir, remover, colar e enviar sem legenda no telemóvel', async t => {
  const { page, sent } = await setup(t, true)
  const file = await panelImage()
  await page.click('#contacts .primary')
  const choose = async (button, file) => {
    const chooser = page.waitForEvent('filechooser')
    await page.click(button)
    await (await chooser).setFiles(file)
    await page.waitForSelector('#image-preview img')
  }
  await choose('#attach-image', file)
  await checkWidth(page)
  assert.ok(await page.isEnabled('#send'))
  assert.ok(await page.isDisabled('#save-template'))
  assert.ok(await page.isVisible('#caption-label'))
  await page.evaluate(() => { document.documentElement.dataset.theme = 'dark' })
  const jpeg = await sharp(file.buffer).jpeg().toBuffer()
  await choose('.replace-image', { name: 'outra.jpg', mimeType: 'image/jpeg', buffer: jpeg })
  await page.waitForSelector('#image-preview img[src^="data:image/jpeg"]')
  await checkWidth(page)
  await page.click('.remove-image')
  assert.ok(await page.isDisabled('#send'))
  assert.equal(await page.locator('#image-preview img').count(), 0)
  await page.setInputFiles('#image-input', { ...file, buffer: Buffer.from('fake') })
  await page.waitForSelector('#image-error')
  assert.ok(await page.isDisabled('#send'))
  await page.setInputFiles('#image-input', { ...file, buffer: Buffer.alloc(5242881) })
  await page.waitForSelector('#image-error:text("excede")')
  await page.evaluate(base64 => {
    const clipboardData = new DataTransfer()
    clipboardData.items.add(new File([Uint8Array.from(atob(base64), c => c.charCodeAt(0))], 'foto.png', { type: 'image/png' }))
    document.querySelector('#message').dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true }))
  }, file.buffer.toString('base64'))
  await page.waitForSelector('#image-preview img')
  await page.click('#send')
  await page.waitForSelector('#receipt:text("msg-1")')
  assert.equal(sent.length, 1)
  assert.equal(sent[0].message, '')
  assert.deepEqual(sent[0].image.data, file.buffer)
  assert.ok(await page.isHidden('#image-preview'))
  await page.click('#cancel')
  await page.click('#history-tab')
  await page.waitForSelector('#history-items .report-message:text("📷 Imagem")')
})

test('imagens • arrastar, retomar rascunho e enviar legenda personalizada com formatação e emoji', async t => {
  const { page, sent } = await setup(t, false, {}, 'en')
  const file = await panelImage()
  await page.click('#groups-tab')
  await page.click('#groups li .primary:enabled')
  assert.equal(await page.getAttribute('#attach-image', 'aria-label'), 'Attach image')
  await page.evaluate(base64 => {
    const dataTransfer = new DataTransfer()
    dataTransfer.items.add(new File([Uint8Array.from(atob(base64), c => c.charCodeAt(0))], 'foto.png', { type: 'image/png' }))
    document.querySelector('#message').dispatchEvent(new DragEvent('drop', { dataTransfer, bubbles: true }))
  }, file.buffer.toString('base64'))
  await page.waitForSelector('#image-preview img')
  await page.fill('#message', '*{name}* 👋')
  await page.click('#composer-expand')
  await page.click('#compose-back')
  await page.click('#draft-resume')
  await page.waitForSelector('#image-preview img')
  await page.waitForSelector('#preview-content:has-text("Projeto")')
  await page.click('#send')
  await page.waitForSelector('#receipt:text("msg-1")')
  assert.deepEqual(sent, [{ to: group.id, message: '*' + group.name + '* 👋', image: { data: file.buffer, mimetype: 'image/png' } }])
  await page.click('#cancel')
  await page.click('#history-tab')
  await page.waitForSelector('#history-items .report-message:text("📷 Image")')
  assert.match(await page.textContent('#history-items .report-message'), /Projeto/)
  assert.ok(await page.evaluate(() => !JSON.stringify([localStorage, sessionStorage]).includes('data:image/')))
})

test('imagens • modelo só de texto, legenda numa seleção e agendamento sem legenda', async t => {
  const { page, sent } = await setup(t)
  const file = await panelImage()
  await page.check('#contacts li:first-child input')
  await page.check('#contacts li:last-child input')
  await page.click('#batch-review')
  await page.waitForSelector('#composer[open] #attach-image')
  await page.setInputFiles('#image-input', file)
  await page.waitForSelector('#image-preview img')
  await page.fill('#message', 'Para {primeironome}')
  await page.click('#save-template')
  await page.fill('#entry-name', 'Foto')
  const save = page.waitForRequest(request => request.url().endsWith('/api/templates') && request.method() === 'POST')
  await page.click('#library-form .primary')
  assert.deepEqual((await save).postDataJSON(), { name: 'Foto', message: 'Para {primeironome}' })
  await page.waitForSelector('#receipt:text("guardada")')
  await page.fill('#message', '')
  await page.click('#choose-template')
  await page.click('#picker-list button')
  await page.waitForSelector('#preview-content:text("Para João")')
  await page.click('#send')
  await page.waitForSelector('#progress:text("2 / 2")')
  assert.deepEqual(sent.map(row => row.message), ['Para João', 'Para Ana'])
  assert.ok(sent.every(row => row.image.data.equals(file.buffer)))
  await page.waitForSelector('#results .report-message:text("📷 Imagem")')
  await page.click('#close-report')
  await page.click('#contacts .primary')
  assert.ok(await page.isHidden('#image-preview'))
  await page.setInputFiles('#image-input', file)
  await page.waitForSelector('#image-preview img')
  await page.click('.sp-trigger')
  await page.click('.sp-preset[data-preset="1"]')
  await page.click('.sp-confirm')
  await page.click('#send:text("Agendar")')
  await page.click('#go-schedules')
  await page.waitForSelector('#schedule-items .report-message:text("📷 Imagem")')
  assert.equal(sent.length, 2)
})

test('controlos • guarda quotas no telemóvel com um intervalo de arranque de zero', async t => {
  const { page } = await setup(t, true, { interval: 0, hourly: 20, daily: 50 })
  await page.click('#settings')
  await page.waitForSelector('#limits-form button[type=submit]:enabled')
  await page.fill('#hourly', '15')
  const saved = page.waitForResponse(r => r.url().endsWith('/api/send-controls') && r.request().method() === 'PUT', { timeout: 3500 })
  await page.click('#limits-form button[type=submit]')
  const response = await saved
  assert.equal(response.status(), 200)
  assert.equal((await response.json()).intervalMs, 0)
  assert.equal(await page.inputValue('#interval'), '0')
  assert.equal(await page.inputValue('#hourly'), '15')
  await checkWidth(page)
})

test('controlos • limites, estimativa, pausa e cancelamento no telemóvel', async t => {
  const { page, sent } = await setup(t, true, { interval: 5000 })
  await page.click('#settings')
  await page.waitForSelector('#limits-form button:enabled')
  await checkWidth(page)
  await page.fill('#interval', '30')
  await page.fill('#hourly', '15')
  const saved = page.waitForResponse(r => r.url().endsWith('/api/send-controls') && r.request().method() === 'PUT')
  await page.click('#limits-form button[type=submit]')
  assert.equal((await (await saved).json()).intervalMs, 30000)
  await checkWidth(page)
  await page.click('#settings-back')
  await page.check('#contacts li:first-child input')
  await page.check('#contacts li:last-child input')
  await page.click('#batch-review')
  await page.fill('#message', 'Teste')
  await page.waitForSelector('#send-estimate:text("Conclusão prevista")')
  await page.click('#send')
  await page.waitForSelector('#progress:text("1 / 2")')
  await page.click('#pause-send')
  await page.waitForSelector('#pause-send:text("Retomar")')
  await page.click('#pause-send')
  await page.waitForSelector('#pause-send:text("Pausar")')
  await page.click('#cancel-send')
  await page.click('#confirmation [value=confirm]')
  await page.waitForSelector('#results .history-error:text("Envio cancelado")')
  assert.equal(sent.length, 1)
  await checkWidth(page)
})

test('controlos • janela de envio valida, guarda, traduz e se adapta ao ecrã', async t => {
  const sendWindow = { enabled: true, days: [1, 2, 3, 4, 5], start: '09:00', end: '18:00', allDay: false, timeZone: 'Europe/Lisbon' }
  const { page } = await setup(t, true, { sendWindow })
  const puts = []
  page.on('request', request => {
    if (request.method() === 'PUT' && request.url().endsWith('/api/send-controls')) puts.push(request.postDataJSON())
  })
  const weekday = locale => page.evaluate(code => new Intl.DateTimeFormat(code, { weekday: 'short', timeZone: 'UTC' })
    .format(new Date(Date.UTC(2024, 0, 1))), locale)
  await page.click('#settings')
  await page.waitForSelector('#limits-form button:enabled')
  assert.equal(await page.isChecked('#window-enabled'), true)
  assert.equal(await page.inputValue('#window-start'), '09:00')
  assert.equal(await page.inputValue('#window-end'), '18:00')
  assert.equal(await page.inputValue('#window-timezone'), 'Europe/Lisbon')
  assert.equal(await page.isChecked('#window-day-5'), true)
  assert.equal(await page.isChecked('#window-day-6'), false)
  assert.equal(await page.textContent('[data-weekday="1"]'), await weekday('pt-PT'))
  await checkWidth(page)
  await page.fill('#interval', '30')
  await page.fill('#hourly', '100')
  await page.fill('#daily', '1000')

  await page.uncheck('#window-enabled')
  for (const selector of ['#window-day-1', '#window-allday', '#window-start', '#window-end', '#window-timezone']) {
    assert.equal(await page.isDisabled(selector), true, selector)
  }
  await checkWidth(page)
  await page.check('#window-enabled')
  for (let day = 1; day <= 5; day++) await page.uncheck('#window-day-' + day)
  await page.click('#limits-form button[type=submit]')
  await page.waitForSelector('#limits-error:not([hidden])')
  assert.equal(await page.textContent('#limits-error'), 'Selecione pelo menos um dia.')
  assert.equal(await page.getAttribute('#window-days', 'aria-invalid'), 'true')
  assert.equal(puts.length, 0)

  for (const day of [1, 3, 6]) await page.check('#window-day-' + day)
  await page.fill('#window-start', '08:30')
  await page.fill('#window-end', '20:15')
  await page.fill('#window-timezone', ' America/Sao_Paulo ')
  assert.ok(await page.isHidden('#limits-error'))
  let saved = page.waitForResponse(response => response.url().endsWith('/api/send-controls') &&
    response.request().method() === 'PUT')
  await page.click('#limits-form button[type=submit]')
  assert.equal((await saved).status(), 200)
  assert.deepEqual(puts.at(-1).sendWindow,
    { enabled: true, days: [1, 3, 6], start: '08:30', end: '20:15', allDay: false, timeZone: 'America/Sao_Paulo' })
  await page.waitForSelector('#limits-form button:enabled')

  await page.check('#window-allday')
  assert.equal(await page.isDisabled('#window-start'), true)
  assert.equal(await page.isDisabled('#window-end'), true)
  saved = page.waitForResponse(response => response.url().endsWith('/api/send-controls') &&
    response.request().method() === 'PUT')
  await page.click('#limits-form button[type=submit]')
  assert.equal((await saved).status(), 200)
  assert.deepEqual(puts.at(-1).sendWindow,
    { enabled: true, days: [1, 3, 6], start: '08:30', end: '20:15', allDay: true, timeZone: 'America/Sao_Paulo' })
  await page.waitForSelector('#limits-form button:enabled')

  await page.uncheck('#window-enabled')
  saved = page.waitForResponse(response => response.url().endsWith('/api/send-controls') &&
    response.request().method() === 'PUT')
  await page.click('#limits-form button[type=submit]')
  assert.equal((await saved).status(), 200)
  assert.deepEqual(puts.at(-1).sendWindow,
    { enabled: false, days: [1, 3, 6], start: '08:30', end: '20:15', allDay: true, timeZone: 'America/Sao_Paulo' })
  await page.waitForSelector('#limits-form button:enabled')
  await page.check('#window-enabled')
  await page.uncheck('#window-allday')

  await page.fill('#window-end', '08:30')
  await page.click('#limits-form button[type=submit]')
  await page.waitForSelector('#limits-error:not([hidden])')
  assert.equal(await page.textContent('#limits-error'), 'Horário de envio inválido.')
  assert.equal(puts.length, 3)
  assert.equal(await page.getAttribute('#window-start', 'aria-invalid'), 'true')
  assert.equal(await page.getAttribute('#window-end', 'aria-invalid'), 'true')

  await page.fill('#window-end', '20:15')
  await page.fill('#window-timezone', 'Mars/Olympus')
  await page.click('#limits-form button[type=submit]')
  await page.waitForSelector('#limits-error:text("Horário de envio inválido.")')
  assert.equal(puts.length, 3)
  assert.equal(await page.getAttribute('#window-timezone', 'aria-invalid'), 'true')
  await page.fill('#window-timezone', 'Europe/Lisbon')

  await page.selectOption('#language', 'en')
  assert.equal(await page.textContent('#send-window > legend'), 'Global sending window')
  assert.equal(await page.textContent('[data-weekday="1"]'), await weekday('en'))
  await checkWidth(page)
  await page.route('**/api/send-controls', route => route.request().method() === 'PUT'
    ? route.fulfill({ status: 400, contentType: 'application/json',
      body: JSON.stringify({ error: 'Horário de envio inválido.' }) })
    : route.continue())
  await page.click('#limits-form button[type=submit]')
  await page.waitForSelector('#limits-error:text("Invalid sending window.")')
  await page.unroute('**/api/send-controls')

  await page.selectOption('#language', 'ar')
  assert.equal(await page.getAttribute('html', 'dir'), 'rtl')
  assert.equal(await page.textContent('[data-weekday="1"]'), await weekday('ar'))
  await checkWidth(page)
})

test('filas • primeira aba, progresso, previsão e controlo de um envio real na fila simulada', async t => {
  const { page, sent } = await setup(t, false, { interval: 60000, hourly: 1, daily: 2 }, 'pt-PT', 'queues')
  await page.waitForSelector('#queues-empty')
  assert.equal(await page.locator('#panel .tabs [role=tab]').first().getAttribute('id'), 'queues-tab')
  assert.equal(await page.getAttribute('#queues-tab', 'aria-selected'), 'true')
  await page.focus('#queues-tab')
  await page.keyboard.press('ArrowRight')
  await page.check('#contacts li:first-child input')
  await page.check('#contacts li:last-child input')
  await page.click('#batch-review')
  await page.fill('#message', 'Teste da fila')
  await page.waitForSelector('#send-estimate:text("Conclusão prevista")')
  await page.click('#send')
  await page.waitForSelector('#queues .queue-counts strong:text-is("1/2 enviados")')
  assert.equal(await page.locator('#queues progress').evaluate(el => el.position), 0.5)
  assert.equal(await page.textContent('#queues .queue-percent'), '50%')
  assert.equal(await page.textContent('#queues .badge'), 'A aguardar quota horária')
  const times = await page.locator('#queues time').evaluateAll(nodes => nodes.map(node => Date.parse(node.dateTime)))
  assert.ok(times[2] - times[0] >= 3600000)
  assert.equal(times[1], times[2])
  await page.click('#queues .queue-item button')
  await page.click('#pause-send')
  await page.waitForSelector('#pause-send:text("Retomar")')
  await page.click('#close-report')
  await page.waitForSelector('#queues .badge:text("Em pausa")')
  assert.equal(await page.textContent('#queues dd:last-of-type time >> nth=2'), '—')
  assert.equal(sent.length, 1)
  await page.click('#queues .queue-item button')
  await page.click('#cancel-send')
  await page.click('#confirmation [value=confirm]')
  await page.waitForSelector('#results .history-error:text("Envio cancelado")')
  await page.click('#close-report')
  await page.waitForSelector('#queues-empty')
  await page.click('#queues-history')
  await page.waitForSelector('#history-items .badge:text("Interrompida")')
})

test('filas • apresenta 62/719, percentagem e falhas em ecrãs pequenos, escuros e RTL', async t => {
  const { page } = await setup(t, true, { interval: 60000 }, 'pt-PT', 'queues')
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const now = Date.now()
  const item = { mode: 'channel', state: 'waiting', name: 'Boletim de dezembro', target: 'id', sendId: 'exemplo',
    sent: 62, total: 719, pending: 657, failed: 0, interrupted: 0, createdAt: new Date(now - 62 * 60000),
    nextAt: new Date(now + 53000), estimatedAt: new Date(now + 4376 * 60000) }
  const data = { hourlyUsed: 60, dailyUsed: 62, hourly: 60, daily: 200, intervalMs: 60000, items: [item] }
  await page.route('**/api/queues', route => route.fulfill({ json: data }))
  await page.click('#queues-refresh')
  await page.waitForSelector('#queues progress')
  assert.equal(await page.textContent('.queue-counts strong:first-child'), '62/719 enviados')
  assert.equal(await page.textContent('.queue-percent'), '8,6%')
  assert.equal(await page.getAttribute('#queues progress', 'aria-valuetext'), '62 de 719 · 8,6%')
  await page.click('#theme-toggle')
  for (const [width, height] of [[320, 568], [375, 812], [812, 375], [768, 1024], [1280, 800]]) {
    await page.setViewportSize({ width, height })
    await checkWidth(page)
    const details = await page.locator('#queues .queue-item button').boundingBox()
    assert.ok(details.height >= 44 && details.width >= 44)
  }
  item.failed = 3
  item.pending -= 3
  await page.click('#queues-refresh')
  await page.waitForSelector('#queues .history-error')
  assert.equal(await page.getAttribute('#queues progress', 'value'), '65')
  assert.equal(await page.textContent('.queue-counts strong:first-child'), '62/719 enviados')
  await page.setViewportSize({ width: 375, height: 812 })
  await changeLanguage(page, 'ar')
  await page.waitForSelector('#queues progress')
  assert.equal(await page.getAttribute('html', 'dir'), 'rtl')
  await page.evaluate(() => { document.documentElement.style.fontSize = '24px' })
  await checkWidth(page)
})

for (const mobile of [false, true]) {
  test('Bloqueios • gestão, seleção e número manual no ' + (mobile ? 'telemóvel' : 'computador'), async t => {
    const { page, token, sent } = await setup(t, mobile)
    await page.request.post(new URL('/api/channels', page.url()).href, {
      headers: { 'x-api-key': token }, data: { name: 'Equipa', recipients: [phone] }
    })
    await page.waitForSelector('#contacts li')
    const row = page.locator('#contacts li').filter({ hasText: 'João' })
    const confirm = () => page.click('#confirmation [value=confirm]')
    assert.equal(await row.locator('.block-action').count(), 1)
    assert.equal(await row.locator('.block-action').getAttribute('aria-label'), 'Bloquear envio · João <Teste>')
    if (!mobile) assert.equal(await row.locator('.block-action span').innerText(), 'Bloquear envio')
    await row.locator('.select-target').check()
    await row.locator('.block-action').click()
    await page.click('#confirmation .plain')
    assert.ok(await row.locator('.select-target').isChecked())
    await row.locator('.block-action').click()
    await confirm()
    await row.locator('.block-badge').waitFor()
    assert.equal(await row.locator('.block-action').getAttribute('aria-label'), 'Desbloquear envio · João <Teste>')
    if (!mobile) assert.equal(await row.locator('.block-action span').innerText(), 'Desbloquear envio')
    assert.ok(await row.locator('.primary').isDisabled())
    assert.ok(await row.locator('.select-target').isDisabled())
    assert.ok(await page.isHidden('#selection-bar'))
    await page.check('#contacts-select-all')
    assert.equal(await page.locator('#contacts :checked').count(), 1)
    assert.ok(!await row.locator('.select-target').isChecked())
    await page.click('#batch-clear')
    await page.selectOption('#person-block-filter', 'blocked')
    assert.ok(await page.isDisabled('#contacts-select-all'))
    await page.fill('#contact-filter', 'Ana')
    assert.equal(await page.locator('#contacts li').count(), 0)
    await page.selectOption('#person-block-filter', 'allowed')
    assert.equal(await page.locator('#contacts li').count(), 1)
    for (const [type, list, target] of [['group', 'groups', 'Projeto'], ['channel', 'channels', 'Equipa']]) {
      await page.click('#' + list + '-tab')
      const entry = page.locator('#' + list + ' li').filter({ hasText: target })
      await entry.locator('.block-action').click()
      await confirm()
      await entry.locator('.block-badge').waitFor()
      assert.ok(await entry.locator('.primary').isDisabled())
      await page.selectOption('#' + type + '-block-filter', 'blocked')
      assert.equal(await page.locator('#' + list + ' li').count(), 1)
      await checkWidth(page)
    }
    await page.click('#blocks-tab')
    await page.waitForSelector('#block-count:text("3")')
    await page.selectOption('#block-type', 'group')
    assert.equal(await page.locator('#blocks li').count(), 1)
    await page.waitForSelector('#blocks li:has-text("Projeto") .chat-avatar img')
    await page.fill('#block-search', group.id)
    assert.match(await page.innerText('#blocks'), /Projeto/)
    await page.fill('#block-search', '')
    await page.selectOption('#block-type', 'channel')
    assert.equal(await page.getAttribute('#blocks li:has-text("Equipa") .block-type-icon use', 'href'), '#broadcast')
    await page.selectOption('#block-type', '')
    await page.fill('#block-search', 'Joao')
    await page.click('#blocks .block-action')
    await confirm()
    await page.waitForSelector('#block-count:text("2")')
    await page.click('#new-block')
    await page.fill('#block-target', '+351 911 111 111')
    await page.click('#block-options .block-action')
    await confirm()
    await page.waitForSelector('#block-count:text("3")')
    await page.fill('#block-search', '911 111')
    assert.match(await page.innerText('#blocks'), /351911111111/)
    await checkWidth(page)
    await page.click('#new-message')
    await page.fill('#target-search', '+351 911 111 111')
    await page.waitForSelector('#target-options [aria-disabled=true]')
    await page.press('#target-search', 'Enter')
    await page.fill('#message', 'teste')
    assert.ok(await page.isDisabled('#send'))
    assert.match(await page.innerText('#send-unavailable'), /351911111111/)
    assert.deepEqual(sent, [])
  })
}

for (const mobile of [false, true]) test('Agendamentos • alerta de bloqueio no ' + (mobile ? 'telemóvel' : 'computador'), async t => {
  const { page, token, sent } = await setup(t, mobile, {}, mobile ? 'pt-BR' : 'pt-PT')
  const headers = { 'x-api-key': token }
  const api = path => new URL('/api/' + path, page.url()).href
  const post = async (path, data) => (await page.request.post(api(path), { headers, data })).json()
  const schedule = { message: 'Até amanhã', scheduledAt: new Date(Date.now() + 86400000).toISOString() }
  const direct = await post('messages/async', { ...schedule, to: phone })
  const other = await post('messages/async', { ...schedule, to: group.id })
  const channel = await post('channels', { name: 'Equipa', recipients: [phone, group.id] })
  const broadcast = await post('channels/' + channel.id + '/send', schedule)
  const warning = send => page.locator('#schedule-items [data-send-id="' + send.sendId + '"] .schedule-block-warning')
  await page.click('#contacts li:has-text("João") .block-action')
  await page.click('#confirmation [value=confirm]')
  await page.waitForSelector('#contacts .block-badge')
  await page.click('#schedules-tab')
  const contact = mobile ? 'O contato' : 'O contacto'
  for (const send of [direct, broadcast]) {
    const title = await warning(send).locator('strong').innerText()
    assert.ok(title.startsWith(contact + ' '))
    assert.match(title, /351912345678\)? está bloqueado\.$/)
  }
  assert.match(await warning(broadcast).innerText(), /bloqueio/)
  assert.ok(await warning(other).isHidden())
  await checkWidth(page)
  const change = (type, id, blocked) => page.request.put(api('blocks'), { headers, data: { type, id, blocked } })
  await change('person', phone, false)
  await change('channel', channel.id, true)
  await page.click('#schedule-refresh')
  await warning(direct).waitFor({ state: 'hidden' })
  assert.equal(await warning(broadcast).locator('strong').innerText(), 'O canal Equipa está bloqueado.')
  await change('channel', channel.id, false)
  await page.click('#schedule-refresh')
  await warning(broadcast).waitFor({ state: 'hidden' })
  assert.equal(await page.locator('#schedule-items > li').count(), 3)
  assert.deepEqual(sent, [])
})

test('Envio parcial • guarda a opção e mostra apenas os membros disponíveis no editor', async t => {
  const { page, token, sent } = await setup(t, true, { interval: 1000 })
  const headers = { 'x-api-key': token }
  const api = path => new URL('/api/' + path, page.url()).href
  await page.request.post(api('channels'), { headers, data: { name: 'Equipa', recipients: [phone, group.id] } })
  await page.request.put(api('blocks'), { headers, data: { type: 'group', id: group.id, blocked: true } })
  await page.click('#settings')
  await page.waitForSelector('#partial-channel-send:enabled')
  assert.equal(await page.isChecked('#partial-channel-send'), false)
  await page.check('#partial-channel-send')
  await page.click('#cancel-limits')
  assert.equal(await page.isChecked('#partial-channel-send'), false)
  await page.check('#partial-channel-send')
  await page.click('#limits-form button[type=submit]')
  await page.waitForSelector('#limits-saved')
  await checkWidth(page)
  await page.click('#settings-back')
  await page.click('#channels-tab')
  await page.click('#channels .primary')
  await page.fill('#message', 'Olá {numero}')
  await page.waitForSelector('#partial-channel-warning:visible')
  assert.match(await page.innerText('#recipient code'), /^1 /)
  await page.waitForSelector('#preview-content:text("351912345678")')
  assert.ok(await page.isHidden('#preview-to'))
  await checkWidth(page)
  const submitted = page.waitForResponse('**/api/channels/*/send')
  await page.click('#send')
  assert.equal((await (await submitted).json()).total, 1)
  await page.waitForSelector('#reports[open]')
  assert.deepEqual(sent.map(row => row.to), [phone])
})

test('Envio parcial • passa de envio impedido a enviar apenas ao membro disponível', async t => {
  const { page, token, sent } = await setup(t, false, { interval: 1000 })
  const headers = { 'x-api-key': token }
  const api = path => new URL('/api/' + path, page.url()).href
  await page.request.post(api('channels'), { headers, data: { name: 'Equipa', recipients: [phone, group.id, '351911111111'] } })
  await page.request.put(api('blocks/batch'), { headers, data: {
    recipients: [{ type: 'person', id: phone }, { type: 'group', id: group.id }], blocked: true
  } })
  await page.click('#channels-tab')
  await page.click('#channels .primary')
  await page.fill('#message', 'Olá')
  await page.waitForSelector('#send-unavailable:has-text("2 destinatários bloqueados")')
  assert.equal(await page.innerText('#send-unavailable'), 'Não é possível enviar a mensagem. Há 2 destinatários bloqueados.')
  assert.ok(await page.isDisabled('#send'))
  assert.deepEqual(sent, [])
  assert.ok(await page.isHidden('#partial-channel-warning'))
  await page.click('#cancel')

  await page.click('#settings')
  await page.check('#partial-channel-send')
  await page.click('#limits-form button[type=submit]')
  await page.waitForSelector('#limits-saved')
  await page.click('#settings-back')
  await page.click('#channels-tab')
  await page.click('#channels .primary')
  await page.fill('#message', 'Olá')
  await page.waitForSelector('#partial-channel-warning:visible')
  assert.equal(await page.innerText('#partial-channel-warning'), 'Envio parcial. Destinatários bloqueados excluídos — 2.')
  await page.waitForSelector('#send:enabled')
  assert.ok(await page.isHidden('#send-unavailable'))
  await page.click('#send')
  await page.waitForSelector('#reports[open]')
  assert.deepEqual(sent, [{ to: '351911111111', message: 'Olá' }])
})

test('Bloqueios • impede o envio parcial do canal e verifica o bloqueio externo', async t => {
  const { page, token, sent } = await setup(t, false, {}, 'en')
  const headers = { 'x-api-key': token }
  const api = path => new URL('/api/' + path, page.url()).href
  await page.request.post(api('channels'), { headers, data: { name: 'Team', recipients: [phone, group.id] } })
  await page.click('#contacts li:has-text("João") .block-action')
  await page.click('#confirmation [value=confirm]')
  await page.waitForSelector('#contacts .block-badge')
  await page.click('#channels-tab')
  await page.click('#channels .primary')
  await page.fill('#message', 'Hello')
  await page.waitForSelector('#send-unavailable:has-text("blocked")')
  assert.match(await page.innerText('#send-unavailable'), /351912345678/)
  assert.match(await page.innerText('#recipient code'), /2 recipients/)
  assert.ok(await page.isDisabled('#send'))
  await page.click('#cancel')
  assert.deepEqual(sent, [])
  await page.click('#groups-tab')
  await page.click('#groups .primary:enabled')
  await page.fill('#message', 'Hello')
  await page.waitForSelector('#send:enabled')
  await page.request.put(api('blocks'), { headers, data: { type: 'group', id: group.id, blocked: true } })
  await page.click('#send')
  await page.waitForSelector('#send-error:has-text("blocked")')
  assert.match(await page.innerText('#send-error'), /120363012345678901@g.us/)
  await page.waitForSelector('#send:disabled')
  assert.deepEqual(sent, [])
})

test('Bloqueios • revê apenas os destinos disponíveis após bloqueio externo', async t => {
  const { page, token, sent } = await setup(t)
  await page.check('#contacts-select-all')
  await page.request.put(new URL('/api/blocks', page.url()).href, {
    headers: { 'x-api-key': token }, data: { type: 'person', id: phone, blocked: true }
  })
  await page.click('#blocks-tab')
  await page.waitForSelector('#block-count:text("1")')
  assert.equal(await page.locator('#batch-list button').count(), 2)
  await page.click('#batch-review')
  await page.waitForSelector('#composer:visible')
  assert.match(await page.innerText('#recipient code'), /1/)
  assert.deepEqual(sent, [])
})

test('Bloqueios • impede adicionar números ao canal enquanto a consulta estiver indisponível', async t => {
  const { page, token } = await setup(t)
  await page.route('**/api/blocks', route => route.fulfill({ status: 503, json: { error: 'Indisponível' } }))
  await page.reload()
  await page.fill('#token', token)
  await page.click('#access button[type=submit]')
  await page.waitForSelector('#block-error')
  await page.click('#channels-tab')
  await page.click('#new-channel')
  await page.fill('#manual', '+' + phone)
  await page.press('#manual', 'Enter')
  assert.equal(await page.locator('#chosen input').count(), 0)
  await page.unroute('**/api/blocks')
  await page.click('#edit-error button')
  await page.waitForSelector('#choices input:enabled')
  await page.click('#add-phone')
  assert.equal(await page.locator('#chosen input').count(), 1)
})

test('Bloqueios • traduz a ação ao trocar de idioma', async t => {
  const { page } = await setup(t)
  await changeLanguage(page, 'en')
  await page.click('#blocks-tab')
  await page.waitForSelector('#new-block:enabled')
  assert.equal(await page.innerText('#new-block'), 'Select multiple recipients to block')
  await page.click('#new-block')
  assert.equal(await page.innerText('#new-block'), 'Cancel')
})

for (const mobile of [false, true]) {
  test('Bloqueios • seleção múltipla, pesquisa e confirmação ' + (mobile ? 'no telemóvel' : 'no computador'), async t => {
    const { page } = await setup(t, mobile)
    await page.click('#blocks-tab')
    await page.click('#new-block')
    await page.waitForSelector('#block-options li:has-text("Ana")')
    await page.fill('#block-target', 'João')
    await page.waitForSelector('#block-options .chat-avatar img')
    await page.check('#block-options-all')
    await page.fill('#block-target', '+351911111111')
    await page.check('#block-options li input')
    assert.equal(await page.innerText('#block-options-apply'), 'Bloquear envio (2)')
    await page.click('#block-options-apply')
    assert.equal(await page.innerText('#confirmation [value=confirm]'), 'Bloquear envio')
    assert.match(await page.innerText('#confirmation-details'), /João/)
    assert.match(await page.innerText('#confirmation-details'), /351911111111/)
    await page.click('#confirmation [value=cancel]')
    await page.click('#block-options-apply')
    await page.click('#confirmation [value=confirm]')
    await page.waitForSelector('#block-count:text("2")')
    await page.waitForSelector('#blocks li:has-text("João") .chat-avatar img')
    await page.check('#blocks-all')
    await page.uncheck('#blocks li:first-child input')
    assert.ok(await page.locator('#blocks-all').evaluate(box => box.indeterminate))
    await page.check('#blocks-all')
    await checkWidth(page)
    assert.equal(await page.innerText('#blocks-apply'), 'Desbloquear envio (2)')
    await page.click('#blocks-apply')
    assert.equal(await page.innerText('#confirmation [value=confirm]'), 'Desbloquear envio')
    await page.click('#confirmation [value=confirm]')
    await page.waitForSelector('#block-count:text("0")')
    assert.equal(await page.locator('#blocks li').count(), 0)
  })
}

for (const mobile of [false, true]) {
  test('Bloqueios • categorias e ícones sem repetir favoritos ' + (mobile ? 'no telemóvel' : 'no computador'), async t => {
    const { page, token } = await setup(t, mobile)
    await page.request.post(new URL('/api/channels', page.url()).href, {
      headers: { 'x-api-key': token }, data: { name: 'Equipa', recipients: [phone] }
    })
    await page.click('#contacts li:has-text("Ana") .favorite')
    await page.waitForSelector('#contacts .favorite[aria-pressed=true]:enabled')
    await page.click('#blocks-tab')
    assert.equal(await page.innerText('#new-block'), 'Selecionar múltiplos para bloqueio')
    await checkWidth(page)
    await page.click('#new-block')
    await page.waitForSelector('#block-options li:has-text("Equipa")')
    const titles = page.locator('#block-options h3')
    assert.deepEqual(await titles.allTextContents(), ['Favoritos', 'Canais', 'Grupos', 'Pessoas'])
    assert.equal(await page.locator('#block-options li:has-text("Ana")').count(), 1)
    assert.equal(await page.locator('#block-options section:first-child li strong').innerText(), 'Ana')
    assert.deepEqual(await page.locator('#block-options .block-type-icon use').evaluateAll(nodes =>
      nodes.map(node => node.getAttribute('href'))), ['#broadcast'])
    assert.equal(await page.textContent('#block-options section:first-child .chat-avatar'), 'AN')
    await page.locator('#block-options li:has-text("Projeto") .chat-avatar').scrollIntoViewIfNeeded()
    await page.waitForSelector('#block-options li:has-text("Projeto") .chat-avatar img')
    await checkWidth(page)
    await page.check('#block-options-all')
    assert.match(await page.innerText('#block-options-apply'), /5/)
    await page.fill('#block-target', 'Equipa')
    assert.deepEqual(await titles.allTextContents(), ['Canais'])
    assert.ok(await page.isChecked('#block-options li input'))
    await checkWidth(page)
  })
}

test('Canal • janela personalizada e reposição da janela global no telemóvel', async t => {
  const { page } = await setup(t, true)
  await page.click('#channels-tab')
  await page.click('#new-channel')
  await page.fill('#channel-name', 'Horário')
  await page.check('#channel-window-enabled')
  const hint = await page.innerText('#channel-send-window-hint')
  assert.match(hint, /ficam pendentes na fila/)
  assert.match(hint, /retomado automaticamente quando ambas/)
  await page.fill('#channel-window-start', '12:00')
  await page.fill('#channel-window-end', '12:00')
  await page.fill('#manual', phone)
  await page.click('#add-phone')
  await page.click('#save-channel')
  await page.waitForSelector('#edit-error:text("Horário de envio inválido.")')
  await page.press('#channel-window-end', 'ArrowLeft')
  await page.tap('[aria-controls="channel-window-end"][data-minutes="60"]')
  assert.equal(await page.inputValue('#channel-window-end'), '13:00')
  await page.fill('#channel-window-end', '16:00')
  await checkWidth(page)
  await page.click('#save-channel')
  await page.waitForSelector('#channels small:text("12:00–16:00")')
  await page.click('#channels button:text("Editar")')
  assert.equal(await page.inputValue('#channel-window-start'), '12:00')
  assert.ok(await page.isChecked('#channel-window-enabled'))
  await page.uncheck('#channel-window-enabled')
  await page.click('#save-channel')
  await page.waitForSelector('#channels small:text("Janela global")')
  const boxes = await page.evaluate(() => [...document.querySelectorAll('#channels li > div:first-child > small')]
    .map(node => node.getBoundingClientRect()).map(({ top, bottom, height }) => ({ top, bottom, height })))
  assert.equal(boxes.length, 2)
  assert.ok(boxes[1].top >= boxes[0].bottom - 1,
    'o total de destinatários fica abaixo da janela de envio, em linhas separadas')
  const targetsBox = await page.locator('#channels li > div:first-child .history-targets').boundingBox()
  assert.ok(targetsBox && targetsBox.y >= boxes[1].bottom - 1)
})

test('Canal • aviso de incompatibilidade no editor e na fila de agendamentos', async t => {
  const sendWindow = { enabled: true, days: [1, 2, 3, 4, 5], start: '09:00', end: '18:00', allDay: false, timeZone: 'UTC' }
  const { page, token, sent } = await setup(t, true, { sendWindow })
  const headers = { 'x-api-key': token }
  const url = new URL('/api/channels', page.url()).href
  const body = { name: 'Equipa', recipients: [phone] }
  const { id } = await (await page.request.post(url, { headers, data: body })).json()
  const scheduledAt = new Date(Date.now() + 3600000).toISOString()
  const response = await page.request.post(url + '/' + id + '/send', { headers, data: { message: 'Teste', scheduledAt } })
  assert.equal(response.status(), 202)
  await page.request.put(url + '/' + id, { headers, data: { ...body, sendWindow: { ...sendWindow, start: '20:00', end: '21:00' } } })
  await page.click('#channels-tab')
  await page.click('#channels .primary')
  await page.waitForSelector('#send-estimate:text("Sem horário comum")')
  await page.click('#composer-close')
  await page.click('#queues-tab')
  await page.waitForSelector('#queues .badge:text("Sem horário comum")')
  await checkWidth(page)
  assert.deepEqual(sent, [])
})

test('fuso horário • procura São Paulo no canal e conserva a seleção ao editar', async t => {
  const { page } = await setup(t, true)
  await page.click('#channels-tab')
  await page.click('#new-channel')
  await page.fill('#channel-name', 'Brasil')
  await page.fill('#manual', phone)
  await page.click('#add-phone')
  await page.check('#channel-window-enabled')
  const field = page.locator('#channel-window-timezone')
  await field.fill('São Paulo')
  const option = page.getByRole('option', { name: 'America/Sao_Paulo' })
  assert.ok(await option.isVisible())
  await option.click()
  assert.equal(await field.inputValue(), 'America/Sao_Paulo')
  await page.click('#save-channel')
  await page.waitForSelector('#channels small:text("America/Sao_Paulo")')
  await page.click('#channels button:text("Editar")')
  assert.equal(await field.inputValue(), 'America/Sao_Paulo')
})

test('fuso horário • permite escolher UTC pelo teclado nos limites globais', async t => {
  const { page } = await setup(t)
  await page.click('#settings')
  await page.check('#window-enabled')
  const field = page.locator('#window-timezone')
  await field.fill('utc')
  await field.press('ArrowDown')
  await field.press('Enter')
  assert.equal(await field.inputValue(), 'UTC')
})

test('fuso horário • abrir o campo preenchido permite procurar Lisboa', async t => {
  const { page } = await setup(t)
  await page.click('#settings')
  await page.check('#window-enabled')
  const field = page.locator('#window-timezone')
  await field.click()
  await page.keyboard.type('Lisboa')
  const option = page.locator('#window-timezone-options').getByRole('option', { name: 'Europe/Lisbon' })
  assert.ok(await option.isVisible())
  await option.click()
  assert.equal(await field.inputValue(), 'Europe/Lisbon')
})

test('painel UX • horário compacto e estável ao alternar Todo o dia', async t => {
  const { page } = await setup(t)
  await page.click('#settings')
  await page.check('#window-enabled')
  const times = page.locator('#send-window .window-times')
  const zone = page.locator('#send-window .window-zone')
  for (const width of [320, 768, 1440]) {
    await page.setViewportSize({ width, height: 800 })
    const before = await times.boundingBox()
    const { y } = await zone.boundingBox()
    if (width >= 768) assert.equal(y, before.y)
    else assert.ok(y >= before.y + before.height)
    await page.check('#window-allday')
    assert.equal((await times.boundingBox()).height, before.height)
    assert.equal(await times.locator('.time-step:visible').count(), 0)
    await page.uncheck('#window-allday')
    assert.equal(await times.locator('.time-step:visible').count(), 4)
    await checkWidth(page)
  }
})

test('controlos • Todo o dia ignora intervalos vazios e permite guardar', async t => {
  const { page } = await setup(t, true)
  const puts = []
  page.on('request', request => {
    if (request.method() === 'PUT' && request.url().endsWith('/api/send-controls')) puts.push(request.postDataJSON())
  })
  await page.click('#settings')
  await page.waitForSelector('#limits-form button:enabled')
  await page.check('#window-enabled')
  await page.fill('#window-start', '09:00')
  await page.fill('#window-end', '18:00')
  await page.click('#send-window .add-interval')
  await page.check('#window-allday')
  assert.equal(await page.locator('#send-window .window-intervals :enabled').count(), 0)
  const saved = page.waitForResponse(response => response.url().endsWith('/api/send-controls') &&
    response.request().method() === 'PUT')
  await page.click('#limits-form button[type=submit]')
  assert.equal((await saved).status(), 200)
  assert.equal(await page.isHidden('#limits-error'), true)
  assert.deepEqual(puts.at(-1).sendWindow, {
    enabled: true, days: [1, 2, 3, 4, 5], start: '00:00', end: '23:59', allDay: true, timeZone: 'Europe/Lisbon'
  })
  await page.waitForSelector('#limits-saved:not([hidden])')
  await checkWidth(page)
})

test('painel UX • seleciona horas e minutos por toque e teclado no mesmo campo', async t => {
  const { page } = await setup(t, true)
  await page.click('#settings')
  await page.check('#window-enabled')
  const field = page.locator('#window-start')
  const box = await field.boundingBox()
  const tap = offset => field.tap({ position: { x: box.width / 2 + offset, y: box.height / 2 } })
  await tap(-12)
  await page.keyboard.type('14')
  await page.keyboard.type('35')
  assert.equal(await field.inputValue(), '14:35')
  await tap(12)
  await page.keyboard.type('27')
  assert.equal(await field.inputValue(), '14:27')
  await field.press('ArrowLeft')
  await field.press('ArrowUp')
  await field.press('ArrowRight')
  await field.press('ArrowDown')
  assert.equal(await field.inputValue(), '15:26')
  await tap(-12)
  await page.tap('[aria-controls="window-start"][data-minutes="60"]')
  assert.equal(await field.inputValue(), '16:26')
  await tap(12)
  await page.keyboard.type('1530')
  assert.equal(await field.inputValue(), '15:30')
  await tap(0)
  await page.keyboard.type('0915')
  assert.equal(await field.inputValue(), '09:15')
})

test('painel UX • edição direta das horas, atalhos, cancelamento e conversão de unidades', async t => {
  const { page, sent } = await setup(t, true, { interval: 30000 })
  await page.click('#settings')
  await page.check('#window-enabled')
  const start = page.locator('#window-start')
  for (const [typed, expected] of [['0000','00:00'], ['09:05','09:05'], ['1437','14:37'], ['2359','23:59']]) {
    await start.fill(typed)
    await start.press('Enter')
    assert.equal(await start.inputValue(), expected)
  }
  const step = minutes => page.tap('[aria-controls="window-start"][data-minutes="' + minutes + '"]')
  await step(1)
  assert.equal(await start.inputValue(), '00:00')
  await step(-1)
  await start.press('ArrowLeft')
  await step(-60)
  assert.equal(await start.inputValue(), '22:59')
  await step(60)
  assert.equal(await start.inputValue(), '23:59')
  await start.tap()
  await start.press('ArrowUp')
  assert.equal(await start.inputValue(), '00:00')
  await start.press('Escape')
  assert.equal(await start.inputValue(), '23:59')
  await page.keyboard.type('1435')
  await start.press('ArrowUp')
  await start.press('ArrowUp')
  assert.equal(await start.inputValue(), '14:37')
  assert.equal(await page.locator('dialog[open]').count(), 0)
  await page.fill('#window-end', '0905')
  await page.click('#window-days [data-days="67"]')
  assert.match(await page.textContent('#window-summary'), /14:37–09:05.*dia seguinte/)
  assert.match(await page.textContent('#window-local'), /UTC[+-]\d\d:\d\d/)
  await page.selectOption('#interval-unit','60000')
  assert.equal(await page.inputValue('#interval'), '0.5')
  await page.fill('#interval', '1.25')
  await page.selectOption('#interval-unit','1000')
  assert.equal(await page.inputValue('#interval'), '75')
  await page.selectOption('#interval-unit','60000')
  const put = page.waitForRequest(r => r.method() === 'PUT' && r.url().endsWith('/api/send-controls'))
  await page.click('#limits-form button[type=submit]')
  const body = (await put).postDataJSON()
  assert.equal(body.intervalMs, 75000)
  assert.deepEqual(body.sendWindow.days, [6, 7])
  assert.deepEqual(sent, [])
})

test('painel UX • agendamento por teclado conserva rascunhos e não envia com Enter', async t => {
  const { page, sent } = await setup(t)
  await page.clock.setFixedTime(new Date('2030-08-01T23:50:00'))
  await compose(page)
  await page.click('.sp-trigger')
  await page.click('[data-delay="15"]')
  assert.equal(await page.inputValue('.sp-time input'), '00:05')
  await page.fill('.sp-time input', '14:37')
  await page.press('.sp-time input', 'Enter')
  assert.ok(await page.isVisible('.sp-popover'))
  await page.click('.sp-confirm')
  const value = () => page.locator('#schedule').evaluate(el => el.value)
  assert.equal(await value(), '2030-08-02T14:37')
  await page.click('.sp-trigger')
  await page.click('[data-delay="60"]')
  await page.click('.sp-cancel')
  assert.equal(await value(), '2030-08-02T14:37')
  assert.deepEqual(sent, [])
})

test('painel UX • seleção estável, erros locais, conflito semanal e limpeza dos filtros', async t => {
  const sendWindow = { enabled: true, days: [1,2,3,4,5], start: '09:00', end: '18:00', allDay: false, timeZone: 'Europe/Lisbon' }
  const { page, wa } = await setup(t, true, { sendWindow })
  wa.contacts = () => Array.from({ length: 60 }, (_, i) => ({ phone: String(351910000000 + i), name: 'Pessoa ' + i }))
  await page.click('#contact-reload')
  const box = page.locator('#contacts .select-target').nth(30)
  await box.evaluate(el => el.scrollIntoView({ block: 'center' }))
  const before = await box.boundingBox()
  await box.check()
  assert.equal((await box.boundingBox()).y, before.y)
  await page.click('#batch-clear')
  await page.click('#channels-tab')
  await page.click('#new-channel')
  await page.click('#save-channel')
  assert.ok(await page.isVisible('#channel-name-error-note'))
  assert.ok(await page.isVisible('#channel-name:focus'))
  await page.fill('#channel-name', 'Equipa')
  const choice = page.locator('#choices input').nth(30)
  await choice.evaluate(el => el.scrollIntoView({ block: 'center' }))
  const y = (await choice.boundingBox()).y
  const scroll = () => page.locator('#choices').evaluate(el => el.scrollTop)
  const top = await scroll()
  await choice.check()
  assert.equal(await scroll(), top)
  assert.equal((await choice.boundingBox()).y, y)
  await page.check('#channel-window-enabled')
  await page.click('#channel-window-days [data-days="67"]')
  assert.ok(await page.isVisible('#window-conflict'))
  await page.click('#channel-window-days [data-days="12345"]')
  assert.ok(await page.isHidden('#window-conflict'))
  await page.fill('#channel-window-start', '1435')
  await page.press('#channel-window-start', 'Escape')
  assert.equal(await page.inputValue('#channel-window-start'), '09:00')
  assert.ok(await page.isVisible('#editor'))
  await page.fill('#channel-window-start','2460')
  await page.click('#save-channel')
  assert.ok(await page.isVisible('#channel-window-start-error-note'))
  await page.click('#cancel-edit')
  await page.click('#history-tab')
  await page.fill('#history-search','abc')
  await page.selectOption('#history-mode','channel')
  await page.selectOption('#history-status', 'errors')
  assert.equal(await page.inputValue('#history-status'), 'errors')
  await page.fill('#history-search', '')
  await page.selectOption('#history-mode', '')
  await page.selectOption('#history-status', '')
  for (const id of ['search','mode','status']) assert.equal(await page.inputValue('#history-' + id), '')
})

for (const mobile of [false, true]) {
  test('painel UX • pressão contínua acelera e para ao soltar ' + (mobile ? 'no telemóvel' : 'no computador'), async t => {
    const { page } = await setup(t, mobile)
    if (mobile) {
      await page.click('#channels-tab')
      await page.click('#new-channel')
    } else await page.click('#settings')
    const prefix = mobile ? 'channel-window-' : 'window-'
    await page.check('#' + prefix + 'enabled')
    const id = prefix + (mobile ? 'end' : 'start')
    const field = page.locator('#' + id)
    await field.fill('12:00')
    if (mobile) await field.press('ArrowLeft')
    const arrow = page.locator('[aria-controls="' + id + '"][data-minutes="' + (mobile ? -60 : 1) + '"]')
    await arrow.evaluate(el => el.scrollIntoView({ block: 'center' }))
    const rect = await arrow.boundingBox()
    const point = { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 }
    const now = Date.now()
    await page.clock.install({ time: now })
    await page.clock.pauseAt(now + 1000)
    const client = await page.context().newCDPSession(page)
    const touch = type => client.send('Input.dispatchTouchEvent', {
      type, touchPoints: type === 'touchStart' ? [point] : []
    })
    if (mobile) await touch('touchStart')
    else {
      await page.mouse.move(point.x, point.y)
      await page.mouse.down()
    }
    const steps = async () => {
      const [hour, minute] = (await field.inputValue()).split(':').map(Number)
      return mobile ? (12 - hour + 24) % 24 : minute
    }
    await page.clock.runFor(1000)
    const first = await steps()
    assert.ok(first > 1)
    await page.clock.runFor(1000)
    const total = await steps()
    assert.ok(total - first > first)
    if (mobile) await touch('touchEnd')
    else await page.mouse.up()
    await page.clock.runFor(500)
    assert.equal(await steps(), total)
    if (mobile) {
      await touch('touchStart')
      await touch('touchCancel')
    } else {
      await page.mouse.down()
      await page.mouse.move(1, 1)
      await page.mouse.up()
    }
    await page.clock.runFor(600)
    assert.equal(await steps(), total)
    await arrow.press('Enter')
    assert.equal(await steps(), total + 1)
  })
}

test('horários múltiplos • conflito, ordenação, cancelamento e persistência no painel', async t => {
  const { page, token } = await setup(t, true, { interval: 120000 })
  await page.click('#settings')
  await page.check('#window-enabled')
  await page.fill('#window-start', '12:00')
  await page.fill('#window-end', '18:00')
  await page.click('#send-window .add-interval')
  await page.fill('#window-1-start', '09:00')
  await page.fill('#window-1-end', '13:00')
  assert.equal(await page.locator('#send-window .window-times input[aria-invalid=true]').count(), 4)
  await page.click('#limits-form button[type=submit]')
  assert.match(await page.innerText('#limits-error'), /sobrepõem/)
  await checkWidth(page)
  await page.fill('#window-1-end', '10:00')
  assert.equal(await page.locator('#send-window .window-times input[aria-invalid=true]').count(), 0)
  await page.check('#window-allday')
  assert.equal(await page.locator('#send-window .window-intervals :enabled').count(), 0)
  await page.uncheck('#window-allday')
  await page.click('#limits-form button[type=submit]')
  await page.waitForSelector('#limits-saved')
  assert.equal(await page.inputValue('#window-start'), '09:00')
  await page.locator('#send-window .remove-interval').first().click()
  assert.equal(await page.inputValue('#window-start'), '12:00')
  await page.click('#cancel-limits')
  assert.equal(await page.inputValue('#window-start'), '09:00')
  assert.equal(await page.inputValue('#window-1-end'), '18:00')
  await page.reload()
  await page.fill('#token', token)
  await page.click('#access button[type=submit]')
  await page.waitForSelector('#window-1-end')
  assert.equal(await page.inputValue('#window-1-start'), '12:00')
  await checkWidth(page)
})

test('horários múltiplos • editar e remover períodos do canal', async t => {
  const { page } = await setup(t, true)
  await page.click('#channels-tab')
  await page.click('#new-channel')
  await page.fill('#channel-name', 'Turnos')
  await page.fill('#manual', phone)
  await page.click('#add-phone')
  await page.check('#channel-window-enabled')
  await page.fill('#channel-window-start', '22:00')
  await page.fill('#channel-window-end', '02:00')
  await page.click('#channel-send-window .add-interval')
  await page.fill('#channel-window-1-start', '01:00')
  await page.fill('#channel-window-1-end', '04:00')
  assert.ok(await page.isVisible('#channel-window-start-error-note'))
  await page.fill('#channel-window-1-start', '02:00')
  await page.click('#save-channel')
  await page.waitForSelector('#channels small:text("02:00–04:00, 22:00–02:00")')
  await page.click('#channels button:text("Editar")')
  await page.waitForSelector('#editor[open]')
  assert.equal(await page.inputValue('#channel-window-1-start'), '22:00')
  await page.locator('#channel-send-window .remove-interval').last().click()
  await page.click('#save-channel')
  await page.waitForSelector('#editor', { state: 'hidden' })
  assert.doesNotMatch(await page.innerText('#channels'), /22:00/)
})

test('horários múltiplos • tradução das linhas e conflitos nos 15 idiomas', async t => {
  const { page } = await setup(t, true)
  await page.click('#settings')
  await page.check('#window-enabled')
  await page.click('#send-window .add-interval')
  await page.fill('#window-1-start', '12:00')
  await page.fill('#window-1-end', '14:00')
  await page.click('#theme-toggle')
  const locales = await page.evaluate(() => Object.keys(window.catalogs))
  for (const locale of locales) {
    await page.selectOption('#language', locale)
    const ui = await page.evaluate(code => window.catalogs[code].ui, locale)
    assert.equal(await page.textContent('#send-window > legend'), ui.globalSendWindow)
    assert.equal(await page.textContent('#send-window-hint'), ui.sendWindowHint)
    assert.equal(await page.textContent('#channel-send-window > legend'), ui.sendWindow)
    assert.equal(await page.textContent('#send-window .add-interval'), ui.addInterval)
    assert.equal(await page.textContent('#window-1-start-error-note'), ui.overlappingIntervals)
    assert.equal(await page.textContent('label[for="window-1-start"]'), ui.startTime)
    await checkWidth(page)
  }
})

test('horários múltiplos • remoção na mesma linha e dois períodos lado a lado no computador', async t => {
  const { page } = await setup(t)
  await page.click('#settings')
  await page.check('#window-enabled')
  await page.click('#send-window .add-interval')
  const rows = page.locator('#send-window .window-times')
  for (const width of [320, 360, 480, 768, 1280]) {
    await page.setViewportSize({ width, height: 800 })
    const [first, second] = await rows.evaluateAll(items => items.map(row => {
      const field = row.querySelector('.time-steps').getBoundingClientRect()
      const remove = row.querySelector('.remove-interval')
      return { field, button: remove.getBoundingClientRect(), name: remove.getAttribute('aria-label') }
    }))
    for (const { field, button, name } of [first, second]) {
      assert.ok(name && button.width >= 44 && button.height >= 44)
      assert.ok(Math.abs(button.y - field.y) < 1)
    }
    if (width === 1280) assert.equal(first.field.y, second.field.y)
    else assert.ok(Math.abs(second.field.y - first.field.bottom - 8) < 1)
    await checkWidth(page)
  }
})

for (const mobile of [false, true]) test('intervalo • dupla confirmação e persistência ' + (mobile ? 'no telemóvel' : 'no computador'), async t => {
  const { page, token } = await setup(t, mobile, { interval: 73000, hourly: 20 })
  const writes = []
  page.on('request', req => {
    if (req.method() === 'PUT' && req.url().includes('/api/send-controls')) writes.push(req.postDataJSON())
  })
  await page.click('#settings')
  const toggle = page.locator('#toggle-interval')
  async function slide(right) {
    await toggle.evaluate(node => node.scrollIntoView({ block: 'center', behavior: 'instant' }))
    const { x, y } = await toggle.locator('.switch-track').boundingBox()
    const from = Math.round(x) + (right ? 12 : 30)
    const to = from + (right ? 18 : -18)
    const top = Math.round(y) + 12
    if (mobile) {
      const session = await page.context().newCDPSession(page)
      const touch = (type, x) => session.send('Input.dispatchTouchEvent', {
        type, touchPoints: x == null ? [] : [{ x, y: top }]
      })
      await touch('touchStart', from)
      await touch('touchMove', to)
      await touch('touchEnd')
      await session.detach()
    } else {
      await page.mouse.move(from, top)
      await page.mouse.down()
      await page.mouse.move(to, top, { steps: 4 })
      await page.mouse.up()
    }
  }
  async function checkSwitch(enabled) {
    assert.equal(await toggle.getAttribute('aria-checked'), String(enabled))
    assert.equal(await toggle.innerText(), enabled ? 'Intervalo ativo' : 'Intervalo desativado')
    assert.equal(await toggle.locator('.switch-label').evaluate(el => getComputedStyle(el).fontWeight), '700')
    assert.equal(await toggle.locator('.switch-label').evaluate(el => getComputedStyle(el).color), enabled ? 'rgb(0, 132, 87)' : 'rgb(166, 51, 33)')
    await page.waitForFunction(on => {
      const track = document.querySelector('#toggle-interval .switch-track')
      const shift = new DOMMatrix(getComputedStyle(track, '::before').transform).m41
      return shift === (on ? 18 : 0) && getComputedStyle(track).backgroundColor ===
        (on ? 'rgb(0, 132, 87)' : 'rgb(113, 119, 128)')
    }, enabled)
  }
  const confirm = page.locator('#confirmation [value=confirm]')
  const cancel = page.locator('#confirmation .plain')
  async function checkDialog(second) {
    await page.waitForSelector('#confirmation[open] [value=confirm]:text("' + (second ? 'Confirmar desativação' : 'Continuar') + '")')
    assert.ok(await cancel.evaluate(el => el === document.activeElement))
    const a = await confirm.boundingBox()
    const b = await cancel.boundingBox()
    assert.ok(second ? a.x + a.width <= b.x : b.x + b.width <= a.x)
    await checkWidth(page)
  }
  await page.waitForSelector('#toggle-interval:enabled')
  const button = await toggle.boundingBox()
  const input = await page.locator('#interval').boundingBox()
  const unit = await page.locator('#interval-unit').boundingBox()
  assert.ok(button.y + button.height <= input.y)
  assert.ok(button.x >= input.x - 1 && button.x + button.width <= unit.x + unit.width + 1)
  await checkSwitch(true)
  await slide(true)
  assert.ok(await page.isHidden('#confirmation'))
  await slide(false)
  await checkDialog(false)
  await cancel.click()
  await checkSwitch(true)
  await toggle.press('Space')
  await confirm.click()
  await checkDialog(true)
  await cancel.click()
  await toggle.click()
  await confirm.click()
  await checkDialog(true)
  await page.keyboard.press('Escape')
  assert.deepEqual(writes, [])
  await page.fill('#hourly', '15')
  await page.fill('#interval', '36')
  await toggle.click()
  await confirm.click()
  await checkDialog(true)
  await confirm.click()
  const warning = await page.waitForSelector('#send-settings > .row + #interval-warning')
  const banner = page.locator('#settings-interval-warning')
  assert.ok(await banner.isVisible())
  assert.equal(await banner.textContent(), await warning.textContent())
  assert.ok((await banner.boundingBox()).y < (await page.locator('#account').boundingBox()).y)
  assert.match(await warning.textContent(), /^⚠️\s.+\s⚠️$/)
  assert.ok(await warning.evaluate(el => {
    const style = getComputedStyle(el)
    return style.fontWeight === '700' && style.color === getComputedStyle(document.querySelector('#account-hold')).color &&
      el.getBoundingClientRect().bottom <= document.querySelector('#limits-form').getBoundingClientRect().top
  }))
  assert.deepEqual(writes, [{ intervalEnabled: false }])
  assert.equal(await page.inputValue('#hourly'), '15')
  assert.ok(await page.isDisabled('#interval'))
  assert.ok(await page.isDisabled('#interval-unit'))
  await checkWidth(page)
  await page.reload()
  await page.fill('#token', token)
  await page.click('#access button[type=submit]')
  await banner.waitFor()
  await page.click('#settings-back')
  assert.ok(await banner.isHidden())
  await page.click('#settings')
  await banner.waitFor()
  assert.equal(await page.inputValue('#hourly'), '20')
  await checkSwitch(false)
  await slide(true)
  await page.waitForSelector('#interval:enabled')
  await checkSwitch(true)
  assert.equal(await page.inputValue('#interval'), '73')
  assert.ok(await page.isHidden('#interval-warning'))
  assert.ok(await banner.isHidden())
  assert.deepEqual(writes, [{ intervalEnabled: false }, { intervalEnabled: true }])
})

for (const mobile of [false, true]) {
  test('álbum • seleção, adição, substituição, remoção e rascunho ' + (mobile ? 'no telemóvel' : 'no computador'), async t => {
    const { page, sent } = await setup(t, mobile)
    const png = await panelImage()
    const jpeg = { name: 'b.jpg', mimeType: 'image/jpeg', buffer: await sharp(png.buffer).jpeg().toBuffer() }
    const webp = { name: 'c.webp', mimeType: 'image/webp', buffer: await sharp(png.buffer).webp().toBuffer() }
    const urls = files => files.map(file => 'data:' + file.mimeType + ';base64,' + file.buffer.toString('base64'))
    const check = async files => {
      await page.waitForSelector('#image-count:text("' + files.length + ' / 10")')
      assert.deepEqual(await page.locator('#image-preview img').evaluateAll(nodes => nodes.map(node => node.src)), urls(files))
      await checkWidth(page)
    }
    const transfer = async (type, files) => page.evaluate(({ type, urls }) => {
      const data = new DataTransfer()
      for (const [i, url] of urls.entries()) {
        const [prefix, base64] = url.split(',')
        data.items.add(new File([Uint8Array.from(atob(base64), c => c.charCodeAt(0))], String(i), { type: prefix.slice(5, -7) }))
      }
      document.querySelector('#message').dispatchEvent(type === 'paste'
        ? new ClipboardEvent(type, { clipboardData: data, bubbles: true })
        : new DragEvent(type, { dataTransfer: data, bubbles: true }))
    }, { type, urls: urls(files) })

    await page.click('#contacts .primary')
    await page.setInputFiles('#image-input', [png, jpeg])
    await check([png, jpeg])
    assert.ok(await page.isVisible('#album-caption'))
    await page.setInputFiles('#image-input', [webp, { ...png, buffer: Buffer.from('fake') }])
    await page.waitForSelector('#image-error')
    await check([png, jpeg])
    await page.setInputFiles('#image-input', [webp])
    await check([png, jpeg, webp])
    const chooser = page.waitForEvent('filechooser')
    await page.locator('.replace-image').nth(1).click()
    const picker = await chooser
    assert.equal(picker.isMultiple(), false)
    await picker.setFiles(png)
    await page.waitForSelector('.image-item:nth-child(2) img[src^="data:image/png"]')
    await check([png, png, webp])
    await page.locator('.remove-image').first().click()
    await check([png, webp])
    await transfer('paste', [jpeg, webp])
    await check([png, webp, jpeg, webp])
    await transfer('drop', [jpeg, png, png, jpeg, webp, jpeg])
    const files = [png, webp, jpeg, webp, jpeg, png, png, jpeg, webp, jpeg]
    await check(files)
    assert.ok(await page.isDisabled('#attach-image'))
    await transfer('paste', [webp])
    await page.waitForSelector('#image-error:text("10 imagens")')
    await check(files)
    await page.fill('#message', 'Olá {primeironome} 👋')
    await page.click('#composer-expand')
    await page.click('#compose-back')
    await page.click('#draft-resume')
    await check(files)
    await page.waitForSelector('#preview-content:text("Olá João")')
    await page.click('#send')
    await page.waitForSelector('#receipt:text("msg-1")')
    assert.deepEqual(sent, [{ to: phone, message: 'Olá João 👋', images: files.map(file => ({
      data: file.buffer, mimetype: file.mimeType
    })) }])
    await page.click('#cancel')
    await page.click('#history-tab')
    await page.waitForSelector('#history-items .report-message:text("📷 10 imagens")')
    assert.ok(await page.evaluate(() => !JSON.stringify([localStorage, sessionStorage]).includes('data:image/')))
  })
}

test('agendamento múltiplo • combina meses, exclui uma ocorrência e retoma no telemóvel', async t => {
  const { page, sent } = await setup(t, true)
  await page.clock.setFixedTime(new Date('2030-03-01T12:00:00Z'))
  await compose(page)
  await page.click('.sp-trigger')
  await page.click('.sp-day[data-d="29"]')
  await addRule(page, '09:00', '18:00', 9, 'hour')
  await page.click('.sp-copy')
  await page.click('.sp-day[data-d="30"]')
  await page.click('.sp-next')
  await page.click('.sp-day[data-d="1"]')
  assert.match(await page.innerText('.sp-total'), /6 envios/)
  await page.click('.sp-accept')
  await page.locator('.sp-preview summary').first().click()
  await page.locator('.sp-preview details button').nth(1).click()
  await page.click('.sp-confirm')
  assert.equal(await page.textContent('#send'), 'Agendar 5 envios')
  await saveFullpageDraft(page)
  await page.click('#draft-resume')
  await page.click('.sp-trigger')
  await page.locator('.sp-preview summary').first().click()
  await page.waitForSelector('.sp-preview .excluded')
  assert.equal(await page.locator('.sp-preview .excluded').count(), 1)
  assert.equal(await page.locator('.sp-intervals .sp-edit').count(), 1)
  await page.click('.sp-confirm')
  const request = page.waitForRequest('**/api/messages/async')
  await page.click('#send')
  assert.deepEqual((await request).postDataJSON().scheduledAts, [
    '2030-03-29T09:00:00.000Z', '2030-03-30T09:00:00.000Z', '2030-03-30T18:00:00.000Z',
    '2030-04-01T08:00:00.000Z', '2030-04-01T17:00:00.000Z'
  ])
  await page.waitForSelector('#receipt:text("5 envios agendados")')
  assert.deepEqual(sent, [])
})

test('agendamento múltiplo • recupera a resposta perdida sem duplicar o conjunto', async t => {
  const { page, sent } = await setup(t)
  await compose(page)
  await page.click('.sp-trigger')
  await page.click('.sp-preset[data-preset="1"]')
  await page.click('.sp-preset[data-preset="7"]')
  await page.click('.sp-confirm')
  const keys = []
  await page.route('**/api/messages/async', async route => {
    keys.push(route.request().headers()['idempotency-key'])
    if (keys.length > 1) return route.continue()
    const result = await route.fetch()
    assert.equal(result.status(), 202)
    await route.abort()
  })
  await page.click('#send')
  await page.waitForSelector('#send-error')
  await page.click('#send')
  await page.waitForSelector('#receipt:text("2 envios agendados")')
  assert.ok(keys[0])
  assert.deepEqual(keys, [keys[0], keys[0]])
  await page.click('#go-schedules')
  await page.waitForSelector('#schedule-items > li')
  assert.equal(await page.locator('#schedule-items > li').count(), 2)
  assert.deepEqual(sent, [])
})

async function addRule(page, start, end, every, unit = 'minute') {
  await page.click('.sp-repeat')
  await page.fill('.sp-start', start)
  await page.fill('.sp-end', end)
  await page.fill('.sp-every', String(every))
  await page.selectOption('.sp-unit', unit)
  await page.click('.sp-accept')
}

test('agenda diária • envia os 16 instantes do resumo por ordem cronológica', async t => {
  const { page, sent } = await setup(t)
  const client = await page.context().newCDPSession(page)
  await client.send('Emulation.setTimezoneOverride', { timezoneId: 'Europe/Lisbon' })
  await page.clock.setFixedTime(new Date('2038-01-01T10:00:00Z'))
  await compose(page)
  await page.click('.sp-trigger')
  await page.click('.sp-day[data-d="4"]')
  await addRule(page, '08:00', '12:00', 1, 'hour')
  await addRule(page, '14:00', '18:00', 2, 'hour')
  await page.click('.sp-add')
  await page.fill('.sp-time input', '20:30')
  await page.click('.sp-day[data-d="5"]')
  await page.fill('.sp-time input', '09:15')
  await page.click('.sp-add')
  await page.locator('.sp-time input').last().fill('17:45')
  await page.click('.sp-day[data-d="8"]')
  await addRule(page, '10:00', '11:00', 15)
  assert.match(await page.innerText('.sp-total'), /16 envios/)
  await page.locator('.sp-link').first().click()
  assert.equal(await page.locator('.sp-edit').count(), 2)
  await page.click('.sp-confirm')
  const request = page.waitForRequest('**/api/messages/async')
  await page.click('#send')
  assert.deepEqual((await request).postDataJSON().scheduledAts, [
    ...['08:00','09:00','10:00','11:00','12:00','14:00','16:00','18:00','20:30'].map(time => '2038-01-04T' + time + ':00.000Z'),
    '2038-01-05T09:15:00.000Z', '2038-01-05T17:45:00.000Z',
    ...['10:00','10:15','10:30','10:45','11:00'].map(time => '2038-01-08T' + time + ':00.000Z')
  ])
  await page.waitForSelector('#receipt:text("16 envios agendados")')
  assert.deepEqual(sent, [])
})

test('agenda diária • deduplica intervalos, prevê cópias e valida o limite configurado', async t => {
  const { page } = await setup(t, false, { accountSends: 10 })
  await page.clock.setFixedTime(new Date('2030-03-01T12:00:00Z'))
  await compose(page)
  await page.click('.sp-trigger')
  await page.click('.sp-day[data-d="4"]')
  await addRule(page, '08:00', '09:00', 30)
  await addRule(page, '08:30', '10:00', 30)
  assert.match(await page.innerText('.sp-total'), /5 envios/)
  await page.click('.sp-day[data-d="5"]')
  await page.fill('.sp-time input', '14:00')
  await page.click('.sp-day[data-d="4"]')
  await page.click('.sp-copy')
  await page.click('.sp-day[data-d="5"]')
  assert.match(await page.innerText('.sp-total'), /11 envios/)
  assert.match(await page.innerText('.sp-error'), /10 envios/)
  assert.ok(await page.isDisabled('.sp-accept'))
  await page.selectOption('.sp-mode', 'replace')
  assert.match(await page.innerText('.sp-total'), /10 envios/)
  await page.click('.sp-accept')
  await page.locator('.sp-row summary').first().click()
  await page.locator('.sp-row details button').nth(1).click()
  assert.match(await page.innerText('.sp-total'), /9 envios/)
  await page.click('.sp-confirm')
  const values = () => page.locator('#schedule').evaluate(el => el.values)
  const saved = await values()
  assert.ok(!saved.includes('2030-03-04T08:30'))
  assert.ok(saved.includes('2030-03-05T08:30'))
  await page.click('.sp-trigger')
  await page.locator('.sp-edit').first().click()
  await page.fill('.sp-every', '0')
  assert.ok(await page.isDisabled('.sp-accept'))
  await page.fill('.sp-every', '20')
  await page.fill('.sp-end', '07:30')
  assert.ok(await page.isDisabled('.sp-accept'))
  await page.click('.sp-abort')
  await page.click('.sp-cancel')
  assert.deepEqual(await values(), saved)
  await page.click('.sp-trigger')
  await page.locator('.sp-edit').last().click()
  await page.fill('.sp-end', '09:30')
  await page.click('.sp-accept')
  await page.click('.sp-copy')
  await page.click('.sp-day[data-d="5"]')
  await page.click('.sp-accept')
  await page.click('.sp-confirm')
  assert.deepEqual(await values(), saved.filter(time => time !== '2030-03-04T10:00'))
})

test('agenda diária • valida a mudança da hora dentro de um intervalo e preserva instantes noutro fuso', async t => {
  const { page } = await setup(t)
  const client = await page.context().newCDPSession(page)
  await client.send('Emulation.setTimezoneOverride', { timezoneId: 'Europe/Lisbon' })
  await page.clock.setFixedTime(new Date('2030-03-01T10:00:00Z'))
  await compose(page)
  await page.click('.sp-trigger')
  await page.click('.sp-day[data-d="31"]')
  await page.click('.sp-repeat')
  await page.fill('.sp-start', '00:30')
  await page.fill('.sp-end', '02:30')
  assert.ok(await page.isDisabled('.sp-accept'))
  assert.match(await page.innerText('.sp-error'), /01:00/)
  await page.fill('.sp-start', '02:00')
  await page.click('.sp-accept')
  await page.click('.sp-confirm')
  await saveFullpageDraft(page)
  await page.click('#settings')
  await page.selectOption('#timezone', 'America/Sao_Paulo')
  await page.click('#settings-back')
  await page.click('#draft-resume')
  await page.click('.sp-trigger')
  assert.match(await page.innerText('.sp-zone'), /America\/Sao_Paulo/)
  assert.deepEqual(await page.locator('.sp-time input').evaluateAll(fields => fields.map(f => f.value)), ['22:00', '22:30'])
  await page.click('.sp-confirm')
  assert.deepEqual(await page.locator('#schedule').evaluate(el => el.draft.values),
    ['2030-03-31T01:00:00.000Z', '2030-03-31T01:30:00.000Z'])
})

test('agenda diária • ecrã estreito, tema escuro, calendário e teclado em RTL', async t => {
  const { page } = await setup(t, true, {}, 'ar')
  await page.setViewportSize({ width: 320, height: 568 })
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.clock.setFixedTime(new Date('2030-01-01T10:00:00Z'))
  await compose(page)
  await page.click('.sp-trigger')
  assert.equal(await page.getAttribute('html', 'data-theme'), 'dark')
  await page.keyboard.press('ArrowLeft')
  assert.equal(await page.getAttribute('.sp-day:focus', 'data-d'), '2')
  await page.keyboard.press('Enter')
  await page.click('.sp-collapse')
  assert.ok(await page.isHidden('.sp-days'))
  await page.click('.sp-repeat')
  await checkWidth(page)
  assert.ok(await page.locator('.sp-scroll').evaluate(el => el.scrollWidth <= el.clientWidth))
  assert.ok(await page.locator('.sp-accept').evaluate(el => el.getBoundingClientRect().bottom <= innerHeight))
  await page.click('.sp-abort')
  await page.keyboard.press('Escape')
  assert.ok(await page.isVisible('.sp-trigger:focus'))
})

test('agendamentos • mensagens distintas e seleção entre páginas com confirmação no telemóvel', async t => {
  const { page, token, sent } = await setup(t, true, { accountSends: 80 })
  await page.setViewportSize({ width: 320, height: 640 })
  const post = async data => {
    const response = await page.request.post(new URL('/api/messages/async', page.url()).href,
      { headers: { 'x-api-key': token }, data: { to: phone, ...data } })
    assert.equal(response.status(), 202)
  }
  const times = Array.from({ length: 31 }, (_, i) => new Date(Date.parse('2035-01-01T10:00Z') + i * 60000).toISOString())
  await post({ message: 'Lembrete', scheduledAts: times })
  await post({ message: 'Lembrete extra', scheduledAt: '2035-01-02T10:00Z' })
  await page.click('#schedules-tab')
  await page.waitForSelector('#schedule-count:text("(32)")')
  await checkWidth(page)
  assert.deepEqual(await page.locator('#schedule-message option').allTextContents(),
    ['Todas as mensagens', '(31) Lembrete', '(1) Lembrete extra'])
  await page.fill('#schedule-from', '2035-01-02')
  await page.waitForSelector('#schedule-count:text("(1)")')
  await page.check('#schedule-select-all')
  await page.click('#schedule-clear-filters')
  await page.waitForSelector('#schedule-count:text("(32)")')
  assert.ok(await page.isHidden('#schedule-selection'))
  await page.selectOption('#schedule-mode', 'group')
  await page.waitForSelector('#schedule-info:text("Nenhum envio corresponde")')
  await page.selectOption('#schedule-mode', 'person')
  await page.waitForSelector('#schedule-count:text("(32)")')
  await page.fill('#schedule-search', 'EXTRA')
  await page.waitForSelector('#schedule-count:text("(1)")')
  await page.fill('#schedule-search', '')
  await page.waitForSelector('#schedule-count:text("(32)")')
  await page.selectOption('#schedule-message', { label: '(31) Lembrete' })
  await page.waitForSelector('#schedule-count:text("(31)")')
  await page.locator('.select-schedule').first().check()
  assert.ok(await page.locator('#schedule-select-all').evaluate(el => el.indeterminate))
  await page.click('#schedule-next')
  await page.waitForSelector('#schedule-items > li:only-child')
  await page.check('#schedule-select-all')
  assert.match(await page.innerText('#schedule-selected'), /31/)
  await page.click('#schedule-cancel-selected')
  assert.equal(await page.locator('.schedule-review li').count(), 31)
  await page.click('#confirmation .plain')
  assert.ok(await page.isChecked('#schedule-select-all'))
  await page.click('#schedule-cancel-selected')
  await page.click('#confirmation [value=confirm]')
  await page.waitForSelector('#schedule-feedback:text("31")')
  await page.waitForSelector('#schedule-info:text("Nenhum envio corresponde")')
  await page.click('#schedule-clear-filters')
  await page.waitForSelector('#schedule-items > li:only-child:has-text("Lembrete extra")')
  assert.ok(await page.isHidden('#schedule-selection'))
  assert.deepEqual(sent, [])
})

test('Histórico • uma imagem atrasada não substitui o novo rascunho nem reabre o compositor', async t => {
  const { page, sent } = await setup(t)
  const item = { ...historyFixture(), imageCount: 1, cachedImages: [{ position: 0, mimetype: 'image/png' }] }
  await page.route(/\/api\/history\?/, route => route.fulfill({ json: { items: [item] } }))
  await page.click('#history-tab')
  const resend = page.locator('#history-items [data-history-action=resend]')
  for (const close of [false, true]) {
    const gate = Promise.withResolvers()
    await page.route('**/api/history/item-0/images/0', route => gate.resolve(route), { times: 1 })
    await resend.click()
    const route = await gate.promise
    await page.click('#new-message')
    await page.fill('#message', 'Rascunho atual')
    if (close) await page.click('#composer-close')
    await route.fulfill({ status: 404, json: {} })
    await page.waitForSelector('#history-items [data-history-action=resend]:enabled')
    assert.equal(await page.isVisible('#composer'), !close)
    assert.equal(await page.inputValue('#message'), 'Rascunho atual')
    assert.ok(await page.isHidden('#resend-warning'))
    if (!close) await page.click('#composer-close')
  }
  assert.deepEqual(sent, [])
})

test('Histórico • mudar de separador invalida uma edição de agendamento pendente', async t => {
  const { page } = await setup(t)
  const scheduledAt = new Date(Date.now() + 3600000).toISOString()
  const item = { ...historyFixture(), scheduledAt, status: 'pending', finishedAt: null }
  await page.route(/\/api\/history\?/, route => route.fulfill({ json: { items: [item] } }))
  const gate = Promise.withResolvers()
  await page.route('**/api/history/item-0/schedule', route => gate.resolve(route))
  await page.click('#history-tab')
  await page.click('#history-items [data-history-action=edit]')
  const route = await gate.promise
  await page.click('#people-tab')
  await route.fulfill({ json: { scheduledAt, recipients: [phone], revision: 'r', images: [], message: item.message } })
  await page.waitForSelector('#history-items [data-history-action=edit]:enabled', { state: 'attached' })
  assert.ok(await page.isHidden('#composer'))
})

test('intervalo • cancelar e reabrir no mesmo instante mantém as duas confirmações independentes', async t => {
  const { page } = await setup(t, false, { interval: 73000 })
  await page.click('#settings')
  await page.click('#toggle-interval:enabled')
  await page.waitForSelector('#confirmation[open]')
  await page.evaluate(() => new Promise(resolve => {
    const dialog = document.querySelector('#confirmation')
    dialog.addEventListener('close', () => requestAnimationFrame(() => resolve()), { once: true })
    dialog.querySelector('.plain').click()
    document.querySelector('#toggle-interval').click()
  }))
  const confirm = page.locator('#confirmation[open] [value=confirm]')
  assert.equal(await confirm.innerText(), 'Continuar')
  await confirm.click()
  await page.waitForSelector('#confirmation[open] [value=confirm]:text("Confirmar desativação")', { timeout: 2000 })
  await page.keyboard.press('Escape')
  assert.equal(await page.getAttribute('#toggle-interval', 'aria-checked'), 'true')
})

test('editar agendamento • mantém texto literal e dispensa a prévia numa mudança de horário', async t => {
  const { page, token, sent } = await setup(t, true)
  const scheduledAt = new Date(Date.now() + 3600000).toISOString()
  const message = 'Texto literal {identificador}'
  const response = await page.request.post(new URL('/api/messages/async', page.url()).href, {
    headers: { 'x-api-key': token }, data: { to: phone, message, scheduledAt }
  })
  assert.equal(response.status(), 202, await response.text())
  const { sendId } = await response.json()
  await page.click('#schedules-tab')
  await page.click('#schedule-items [data-history-action="edit"]')
  await page.waitForSelector('#composer[open]')
  await page.waitForFunction(expected => document.querySelector('#preview-content').textContent === expected, message)
  assert.ok(await page.locator('#preview-content').isVisible())
  assert.ok(await page.locator('#preview-error').isHidden())
  assert.ok(await page.locator('#send').isEnabled())
  await page.click('.sp-trigger')
  await page.click('.sp-preset[data-preset="1"]')
  await page.click('.sp-confirm')
  const saved = page.waitForResponse(item =>
    item.request().method() === 'PUT' && item.url().endsWith('/' + sendId + '/schedule'))
  await page.click('#send')
  const edited = await saved
  assert.equal(edited.status(), 200)
  const body = edited.request().postDataJSON()
  assert.equal(body.message, message)
  assert.notEqual(body.scheduledAt, scheduledAt)
  assert.equal(body.resolvePlaceholders, undefined)
  await page.waitForSelector('#composer', { state: 'hidden' })
  await checkWidth(page)
  assert.deepEqual(sent, [])
})

test('configurações • limpar o URL do webhook remove as credenciais guardadas', async t => {
  const origin = 'http://localhost:9900'
  const { page, token } = await setup(t, false, { chatWebhookAllowedOrigins: [origin] })
  const saved = await page.request.put(new URL('/api/chat/webhook', page.url()).href, {
    headers: { 'x-api-key': token, 'Content-Type': 'application/json' },
    data: {
      enabled: false, url: origin,
      delivery: {
        enabledTypes: ['apiKey'],
        credentials: [{ type: 'apiKey', enabled: true, name: 'X-API-Key', value: 'chave-de-teste-webhook' }],
        headers: []
      }
    }
  })
  assert.equal(saved.status(), 200)
  await page.click('#settings')
  await page.click('a[href="#chat-settings-title"]')
  const url = page.locator('#chat-webhook-url')
  await page.waitForFunction(value => document.querySelector('#chat-webhook-url:enabled')?.value === value, origin + '/')
  await url.fill('')
  await page.locator('#chat-webhook-save').click()
  await page.waitForSelector('#chat-webhook-feedback:text("Alterações guardadas.")')
  const status = await (await page.request.get(new URL('/api/chat/webhook', page.url()).href, {
    headers: { 'x-api-key': token }
  })).json()
  assert.equal(status.url, '')
  assert.equal(status.enabled, false)
  assert.deepEqual(status.delivery, { enabledTypes: [], credentials: [], headers: [] })
})

test('painel • copiar ID do grupo tem feedback acessível e não gera erro', async t => {
  const { page } = await setup(t)
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async text => { window.copiedGroupId = text } } })
  })
  await page.click('#groups-tab')
  await page.waitForSelector('#groups .row')
  const button = page.locator('#groups .row .plain').first()
  assert.equal(await button.getAttribute('aria-label'), 'Copiar ID')
  await button.click()
  await page.waitForFunction(() => document.querySelector('#groups .row .plain span')?.textContent === 'Copiado!')
  assert.equal(await page.evaluate(() => window.copiedGroupId), group.id)
  assert.equal(await button.getAttribute('aria-label'), 'Copiado!')
})

test('painel • envio direto assíncrono mostra a confirmação de sucesso no relatório', async t => {
  const { page, token } = await setup(t)
  const createdAt = new Date().toISOString()
  await page.route('**/api/send-controls', async route => {
    if (route.request().method() !== 'GET' || new URL(route.request().url()).pathname !== '/api/send-controls') return route.continue()
    const response = await route.fetch()
    const data = await response.json()
    return route.fulfill({ response, json: { ...data, waitMs: 20000 } })
  })
  await page.route('**/api/messages/async', route => {
    if (route.request().method() !== 'POST') return route.continue()
    return route.fulfill({ status: 202, contentType: 'application/json',
      body: JSON.stringify({ sendId: 'direct-async-1', status: 'pending', total: 1 }) })
  })
  await page.route('**/api/messages/async/direct-async-1', route => route.fulfill({
    contentType: 'application/json', body: JSON.stringify({
      sendId: 'direct-async-1', recipient: phone, status: 'sent', messageId: 'direct-msg', error: null,
      message: 'Olá direto', hasImage: false, imageCount: 0, submittedMessage: 'Olá direto',
      scheduledAt: null, createdAt, finishedAt: createdAt, canControl: false, paused: false
    })
  }))
  const controlsLoaded = page.waitForResponse(r => r.request().method() === 'GET' && new URL(r.url()).pathname === '/api/send-controls')
  await page.reload()
  await page.fill('#token', token)
  await page.click('#access button[type=submit]')
  await page.waitForSelector('#new-message:enabled')
  await page.click('#people-tab')
  await controlsLoaded
  await page.click('#contacts .primary')
  await page.fill('#message', 'Olá direto')
  await page.click('#send')
  await page.locator('#reports .send-success').waitFor({ state: 'visible' })
})


test('agendamentos • minuto final do dia escolhe o dia seguinte com hora válida', async t => {
  const { page } = await setup(t)
  const client = await page.context().newCDPSession(page)
  await client.send('Emulation.setTimezoneOverride', { timezoneId: 'UTC' })
  await page.clock.setFixedTime(new Date('2030-08-01T23:59:30Z'))
  await compose(page)
  await page.click('.sp-trigger')
  assert.ok(await page.isHidden('.sp-error'))
  assert.ok(!(await page.isDisabled('.sp-confirm')))
  await page.click('.sp-confirm')
  assert.equal(await page.locator('#schedule').evaluate(el => el.value), '2030-08-02T09:00')
})

test('agendamentos • editar um instante na hora repetida preserva o instante original', async t => {
  const { page, token } = await setup(t)
  const client = await page.context().newCDPSession(page)
  await client.send('Emulation.setTimezoneOverride', { timezoneId: 'Europe/Lisbon' })
  await page.clock.setFixedTime(new Date('2030-10-20T10:00:00Z'))
  const scheduledAt = '2030-10-27T01:30:00.000Z'
  const response = await page.request.post(new URL('/api/messages/async', page.url()).href, {
    headers: { 'x-api-key': token }, data: { to: phone, message: 'Hora repetida', scheduledAt }
  })
  assert.equal(response.status(), 202)
  await page.click('#schedules-tab')
  await page.waitForSelector('#schedule-items [data-history-action="edit"]')
  await page.click('#schedule-items [data-history-action="edit"]')
  await page.waitForSelector('#composer[open]')
  assert.equal(await page.locator('#schedule').evaluate(el => el.value), scheduledAt)
  await page.click('.sp-trigger')
  assert.ok(await page.isHidden('.sp-error'))
  assert.ok(!(await page.isDisabled('.sp-confirm')))
  await page.click('.sp-confirm')
  assert.equal(await page.locator('#schedule').evaluate(el => el.draft.values[0]), scheduledAt)
})

for (const mobile of [false, true]) {
  test('reposição de fábrica • confirmações e primeiro acesso ' + (mobile ? 'móvel' : 'desktop'), async t => {
    const { page, wa, token } = await setup(t, mobile)
    if (mobile) {
      wa.getStatus = () => ({ status: 'disconnected', paired: false, qrAvailable: true, sessionId: null })
      wa.qrcode = async () => ({ qrcode: null })
    }
    await page.click('#settings')
    if (mobile) await page.waitForSelector('#account-status:text("Sem conta associada")')
    const reset = page.locator('#factory-reset')
    const confirm = page.locator('#confirmation [value=confirm]')
    const cancel = page.locator('#confirmation .plain')
    const input = page.locator('#factory-token')
    let requests = 0
    page.on('request', request => { if (request.url().endsWith('/auth/factory-reset')) requests++ })
    await reset.click()
    await checkWidth(page)
    await cancel.click()
    await reset.click()
    await confirm.click()
    await input.fill('cancelar')
    await checkWidth(page)
    await cancel.click()
    assert.equal(requests, 0)
    await page.evaluate(() => {
      for (const key of ['theme', 'locale', 'whatsapp.timeZone', 'whatsapp.chat.autoLoadMedia', 'whatsapp.emojis.recent', 'other']) {
        localStorage.setItem(key, 'old')
      }
      sessionStorage.setItem('whatsapp.pending.example', 'pending')
    })
    await reset.click()
    await confirm.click()
    assert.equal(await input.inputValue(), '')
    assert.equal(await input.getAttribute('type'), 'password')
    await input.fill('wrong')
    await confirm.click()
    await page.waitForSelector('#notice[open]')
    await page.keyboard.press('Escape')
    assert.equal(await page.evaluate(() => localStorage.getItem('theme')), 'old')
    await reset.click()
    await confirm.click()
    await input.fill(token)
    await confirm.click()
    await page.waitForURL(url => url.pathname === '/')
    await page.waitForSelector('#token:enabled')
    assert.equal(requests, 2)
    assert.deepEqual(await page.evaluate(() => Object.keys(localStorage).filter(key => localStorage[key] === 'old')), ['other'])
    assert.equal(await page.evaluate(() => sessionStorage.getItem('whatsapp.pending.example')), null)
    await page.fill('#token', token)
    await page.click('#access button[type=submit]')
    await page.click('#settings')
    await page.waitForSelector('#panel-auth-save:enabled')
    const installedKey = page.getByRole('group', { name: 'Chave de API (API_TOKEN)', exact: true })
      .getByRole('checkbox', { name: 'Ativar método' })
    assert.ok(await installedKey.isChecked())
    assert.ok(await installedKey.isEnabled())
    assert.ok(await page.locator('#panel-auth-warning').isHidden())
  })
}

test('reposição de fábrica • outro navegador limpa as preferências sem perder a página pedida', async t => {
  const { page, token } = await setup(t, false, {}, 'fr-CA')
  const origin = new URL(page.url()).origin
  await page.evaluate(() => localStorage.setItem('locale', 'de'))
  // Simular um painel fechado durante a reposição, sem consultas em segundo
  // plano que possam navegar para o login quando a sessão for revogada.
  await page.goto('about:blank')
  const login = await page.request.post(origin + '/auth/session', { headers: { 'X-API-Key': token } })
  const { token: session } = await login.json()
  const reset = await page.request.post(origin + '/auth/factory-reset', {
    headers: { authorization: 'Panel ' + session }, data: { apiToken: token }
  })
  assert.equal(reset.status(), 204)
  await page.goto(origin + '/settings')
  await page.waitForSelector('#token:enabled')
  assert.equal(new URL(page.url()).pathname, '/settings')
  assert.equal(await page.evaluate(() => localStorage.getItem('locale')), null)
  assert.equal(await page.getAttribute('html', 'lang'), 'fr')
  await page.evaluate(() => localStorage.setItem('locale', 'es'))
  await page.reload()
  await page.waitForSelector('#token:enabled')
  assert.equal(await page.getAttribute('html', 'lang'), 'es')
})


test('chave da API • revela ao clicar e permite voltar a entrar com a nova chave', async t => {
  let saved
  const { page, token } = await setup(t, false, {}, 'pt-PT', 'people', undefined, (_, next) => { saved = next })
  await page.click('#settings')
  const eye = page.locator('#api-token-reveal')
  const current = page.getByLabel('API Key', { exact: true })
  await eye.waitFor()
  const apiKeyGroup = page.getByRole('group', { name: 'Chave de API (API_TOKEN)', exact: true })
  assert.ok(await apiKeyGroup.locator('#api-token-reveal').isVisible())
  assert.equal(await apiKeyGroup.locator('input').count(), 2)
  const save = apiKeyGroup.getByRole('button', { name: 'Trocar chave de API' })
  assert.ok(await save.isDisabled())
  await checkWidth(page)
  assert.equal(await current.inputValue(), '')
  await eye.click()
  await page.waitForSelector('#api-token-value[type=text]')
  assert.equal(await current.inputValue(), token)
  await eye.click()
  assert.equal(await current.inputValue(), '')
  assert.equal(await current.getAttribute('type'), 'password')
  const next = 'novo-token-de-teste-para-rotacao-2026'
  await current.fill(next)
  await eye.click()
  assert.equal(await current.inputValue(), next)
  await eye.click()
  assert.equal(await current.getAttribute('type'), 'password')
  await save.click()
  await page.waitForSelector('#confirmation[open]')
  assert.equal(await page.textContent('#confirmation-title'), 'Alterar a chave de API?')
  assert.match(await page.textContent('#confirmation-description'), /A chave atual deixará de funcionar/)
  await checkWidth(page)
  await page.click('#confirmation .plain[value=cancel]')
  await page.waitForSelector('#api-token-edit [type=submit]:enabled')
  assert.equal(saved, undefined)
  await save.click()
  await page.waitForSelector('#confirmation[open]')
  await page.click('#confirmation [value=confirm]')
  await page.waitForSelector('#token:enabled')
  assert.equal(saved, next)
  await page.fill('#token', next)
  await page.click('#access button[type=submit]')
  await page.waitForSelector('#api-token-reveal')
})

test('armazenamento • medição, alertas, cache externo, tradução e recuperação', async t => {
  const { page, wa } = await setup(t)
  wa.getStatus = () => ({ status: 'disconnected', paired: false, qrAvailable: true, sessionId: null })
  wa.qrcode = async () => ({ qrcode: null })
  const { promise: waiting, resolve: resume } = Promise.withResolvers()
  let calls = 0
  let used = 79
  await page.route('**/auth/storage', async route => {
    if (++calls === 1) await waiting
    if (used === null) return route.fulfill({ status: 503, json: { error: 'private error' } })
    const response = await route.fetch()
    const result = await response.json()
    const volume = (percent, bytes) => ({
      capacityBytes: 10e9, usedBytes: percent * 1e8, availableBytes: (100 - percent) * 1e8,
      usedPercent: percent, applicationBytes: bytes
    })
    const shares = [40, 20, 12, 8, 2, 5, 6, 4, 2, 1]
    result.applicationBytes = 4e9
    result.categories.forEach((item, index) => {
      item.percent = shares[index]
      item.bytes = 4e7 * item.percent
    })
    result.data = volume(used, 3.84e9)
    result.externalCache = volume(80, 1.6e8)
    await route.fulfill({ json: result })
  })
  await page.click('#settings')
  await page.waitForSelector('#storage-refresh:disabled')
  assert.match(await page.innerText('#storage-status'), /consultar/)
  resume()
  await page.waitForSelector('#storage-report time')
  await page.waitForSelector('#account-status:text("Sem conta associada")')
  assert.equal(await page.locator('.storage-legend li').count(), 10)
  assert.equal(await page.locator('.storage-bar [data-category=image]').evaluate(el => el.style.width), '40%')
  assert.equal(await page.locator('.storage-volume').count(), 2)
  const main = page.locator('.storage-volume').first()
  assert.equal(await main.getAttribute('data-level'), null)
  assert.equal(await page.locator('.storage-volume').last().getAttribute('data-level'), 'warning')
  assert.match(await page.innerText('.storage-total'), /4\s*GB/)
  await page.selectOption('#language', 'en')
  assert.equal(await page.innerText('#storage-title'), 'Storage')
  assert.match(await page.innerText('.storage-legend'), /Chat images/)
  for (const [percent, level] of [[80, 'warning'], [90, 'critical']]) {
    used = percent
    await page.click('#storage-refresh')
    await page.waitForSelector('#storage-refresh:enabled')
    assert.equal(await main.getAttribute('data-level'), level)
    assert.ok(await main.locator('[role=alert]').isVisible())
  }
  await page.setViewportSize({ width: 320, height: 640 })
  await page.click('#theme-toggle')
  const locales = await page.locator('#language option').evaluateAll(options => options.map(option => option.value))
  for (const locale of locales) {
    await page.selectOption('#language', locale)
    await checkWidth(page)
    assert.ok(await page.locator('#storage-settings').evaluate(el => el.scrollWidth <= el.clientWidth), locale)
    assert.doesNotMatch(await page.innerText('#storage-report'), /storage_|\{(percent|size|time)\}/, locale)
  }
  assert.equal(calls, 3)
  used = null
  await page.click('#storage-refresh')
  await page.waitForSelector('#storage-status.error')
  assert.doesNotMatch(await page.innerText('#storage-status'), /private/)
  assert.ok(await page.isVisible('#storage-report time'))
  used = 20
  await page.click('#storage-refresh')
  await page.waitForSelector('#storage-refresh:enabled')
  assert.equal(await page.innerText('#storage-status'), '')
  assert.equal(await main.getAttribute('data-level'), null)
  await page.click('#settings-back')
  await page.click('#settings')
  await page.waitForSelector('#storage-refresh:enabled')
  assert.equal(calls, 6)
})

for (const mobile of [false, true]) {
  test('limpeza de armazenamento • dupla confirmação e sessão mantida ' + (mobile ? 'móvel' : 'desktop'), async t => {
    const { page, wa, token } = await setup(t, mobile)
    if (mobile) {
      wa.getStatus = () => ({ status: 'disconnected', paired: false, qrAvailable: true, sessionId: null })
      wa.qrcode = async () => ({ qrcode: null })
    }
    await page.click('#settings')
    await page.waitForSelector('#storage-report time')
    const clear = page.locator('#storage-clear')
    const confirm = page.locator('#confirmation [value=confirm]')
    const cancel = page.locator('#confirmation .plain')
    const input = page.locator('#storage-token')
    let requests = 0
    page.on('request', req => {
      if (req.url().endsWith('/auth/storage/clear') || req.url().endsWith('/auth/factory-reset')) requests++
    })
    await clear.click()
    assert.match(await page.innerText('#confirmation-description'), /envios pendentes/)
    await checkWidth(page)
    await cancel.click()
    await clear.click()
    await confirm.click()
    await input.waitFor()
    assert.equal(await input.getAttribute('type'), 'password')
    assert.ok(await confirm.isDisabled())
    await input.fill('cancelar')
    await checkWidth(page)
    await cancel.click()
    assert.equal(requests, 0)
    await clear.click()
    await confirm.click()
    assert.equal(await input.inputValue(), '')
    await input.fill('wrong')
    await confirm.click()
    await page.waitForSelector('#notice[open]')
    await page.keyboard.press('Escape')
    await page.evaluate(() => sessionStorage.setItem('whatsapp.pending.example', 'pending'))
    await clear.click()
    await confirm.click()
    await input.fill(token)
    const refreshed = page.waitForResponse('**/auth/storage')
    await confirm.click()
    assert.equal((await refreshed).status(), 200)
    await page.waitForSelector('#storage-clear-feedback:text("Dados locais apagados")')
    assert.equal(requests, 2)
    assert.ok(await page.isHidden('#login'))
    assert.ok(await page.isVisible('#storage-settings'))
    assert.equal(await page.evaluate(() => sessionStorage.getItem('whatsapp.pending.example')), null)
    assert.ok(await clear.isEnabled())
    await checkWidth(page)
  })
}

test('limpeza de armazenamento • mantém o acesso e elimina os rascunhos nos outros separadores', async t => {
  const { page, token } = await setup(t)
  const popup = page.waitForEvent('popup')
  await page.evaluate(() => { window.open('/', '_blank') })
  const other = await popup
  other.setDefaultTimeout(8000)
  await other.fill('#token', token)
  await other.click('#access button[type=submit]')
  await other.waitForSelector('#new-message:enabled')
  await other.evaluate(() => sessionStorage.setItem('whatsapp.pending.example', 'pending'))
  await page.click('#settings')
  await page.click('#storage-clear')
  await page.click('#confirmation [value=confirm]')
  await page.fill('#storage-token', token)
  await page.click('#confirmation [value=confirm]')
  await other.waitForSelector('#storage-report time')
  assert.ok(await other.isHidden('#login'))
  assert.equal(await other.evaluate(() => sessionStorage.getItem('whatsapp.pending.example')), null)
  await other.close()
})

test('diretório • a atualização em segundo plano mantém o foco na seleção do mesmo contacto', async t => {
  const { page, wa } = await setup(t, true, {}, 'ar')
  await page.setViewportSize({ width: 320, height: 700 })
  const box = page.locator('#contacts .select-target[value="' + phone + '"]')
  await box.check()
  await box.focus()
  wa.contacts = () => [{ phone, name: 'Contacto atualizado' }]
  await page.clock.install()
  await page.clock.fastForward(11000)
  await page.locator('#contacts strong').filter({ hasText: 'Contacto atualizado' }).waitFor()
  assert.ok(await box.evaluate(node => document.activeElement === node))
  await page.keyboard.press('Space')
  assert.equal(await box.isChecked(), false)
})
