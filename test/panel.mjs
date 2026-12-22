import test from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { chromium } from 'playwright'
import { EventEmitter } from 'node:events'
import { settings } from '../dist/config.js'
import { buildApp } from '../dist/api.js'
import { ApiError } from '../dist/whatsapp.js'

const phone = '351912345678'
const group = { id: '120363012345678901@g.us', name: 'Projeto <teste>', canSend: true }

async function setup(t, mobile = false, config = {}) {
  const token = randomBytes(32).toString('hex')
  const sent = []
  const wa = {
    session: new EventEmitter(),
    status: 'connected', sessionId: 'session-A', owner: 'A',
    async prepare(to, text) { return () => this.send(to, text) },
    account() { return { owner: this.owner, sessionId: this.sessionId, signal: new AbortController().signal } },
    getStatus() { return { status: this.status, sessionId: this.sessionId, paired: true, qrAvailable: false } },
    contacts() { return [{ name: 'João <Teste>', phone }, { name: 'Ana', phone: '351900000000' }] },
    groups() { return [group, { id: '12345@g.us', name: 'Avisos', canSend: false }] },
    async send(to, message) {
      sent.push({ to, message })
      return { id: 'msg-' + sent.length }
    }
  }
  const app = await buildApp(wa, token, ':memory:', { ...settings(), interval: 0, ...config })
  const url = await app.listen({ port: 0, host: '127.0.0.1' })
  t.after(() => app.close())
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage(mobile
    ? { viewport: { width: 360, height: 640 }, isMobile: true, hasTouch: true }
    : { viewport: { width: 1280, height: 800 } })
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
  return { page, wa, sent, token }
}

async function checkWidth(page) {
  assert.ok(await page.evaluate(() => [document.documentElement, ...document.querySelectorAll('dialog[open]')]
    .every(element => element.scrollWidth <= element.clientWidth)))
}

test('computador • valida o número e o texto, submete uma única vez e mostra o ID', async t => {
  const { page, wa, sent } = await setup(t)
  await checkWidth(page)
  await page.click('#new-message')
  await page.fill('#message', 'Olá')
  for (const invalid of ['', '+351912345678', '1234567', '012345678', '1234567890123456', group.id]) {
    await page.fill('#phone', invalid)
    assert.ok(await page.isDisabled('#send'))
  }
  await page.fill('#phone', phone)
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
  await page.keyboard.press('Escape')
  assert.ok(await page.isVisible('#composer'))
  assert.ok(await page.isDisabled('#send'))
  pending.resolve()
  await page.waitForSelector('#receipt:text("msg-1")')
  assert.equal(await page.inputValue('#phone'), phone)
  assert.deepEqual(sent, [{ to: phone, message }])
  await page.fill('#message', 'Segunda mensagem')
  await page.click('#send')
  await page.waitForSelector('#receipt:text("msg-2")')
  assert.deepEqual(sent[1], { to: phone, message: 'Segunda mensagem' })
  await page.click('#cancel')
  await page.focus('#people-tab')
  await page.keyboard.press('ArrowRight')
  assert.ok(await page.isVisible('#group-list'))
  assert.ok(await page.isHidden('#people'))
  await page.keyboard.press('ArrowLeft')
  await page.click('#new-message')
  assert.equal(await page.inputValue('#message'), '')
  assert.equal(await page.inputValue('#phone'), '')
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
  assert.ok(await page.isHidden('#phone'))
  const message = 'Olá!\nBom dia.'
  await page.fill('#message', message)
  await page.tap('#send')
  await page.waitForSelector('#receipt:text("msg-1")')
  assert.ok(await page.isVisible('#message:focus'))
  assert.equal(await page.inputValue('#message'), '')
  assert.equal(await page.textContent('#counter'), '0 / 4096')
  assert.ok(await page.isDisabled('#send'))
  await page.fill('#message', 'Até logo!')
  await page.tap('#send')
  await page.waitForSelector('#receipt:text("msg-2")')
  assert.deepEqual(sent, [{ to: group.id, message }, { to: group.id, message: 'Até logo!' }])
  wa.prepare = async () => { throw new ApiError(403, 'Grupo inacessível.') }
  await page.fill('#message', message)
  await page.tap('#send')
  await page.waitForSelector('#send-error')
  assert.equal(await page.textContent('#receipt'), '')
  assert.equal(await page.textContent('#send-error'), 'Grupo inacessível.')
  assert.equal(await page.inputValue('#message'), message)
  assert.ok(await page.isDisabled('#send'))
  await page.tap('#cancel')
  assert.ok(await page.isDisabled('#groups li:first-child .primary'))
  assert.equal(await page.textContent('#groups li:first-child .primary'), 'Sem permissão')
  await page.tap('#reload')
  await page.waitForSelector('#groups li:first-child .primary:enabled')
})

test('preserva o texto após erros e bloqueia o envio se a ligação cair', async t => {
  const { page, wa, sent } = await setup(t)
  await page.click('#new-message')
  await page.fill('#phone', phone)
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
  assert.equal(await page.inputValue('#phone'), phone)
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

test('pesquisa contactos por nome e número e envia para a pessoa selecionada', async t => {
  const { page, sent, wa } = await setup(t, true)
  await page.waitForSelector('#contacts li')
  await checkWidth(page)
  await page.fill('#contact-filter', 'joao')
  assert.equal(await page.textContent('#contacts strong'), 'João <Teste>')
  await page.fill('#contact-filter', '+351 912')
  assert.equal(await page.locator('#contacts li').count(), 1)
  await page.tap('#contacts button')
  assert.equal(await page.textContent('#recipient code'), phone)
  assert.ok(await page.isHidden('#phone'))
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
    gate.resolve()
    await page.waitForSelector('#progress:text("Concluído")')
    assert.deepEqual(sent.map(s => s.to), [phone, group.id])
    await checkWidth(page)
    await page.click('#all-sends')
    assert.equal(await page.textContent('#results button .report-message'), 'Teste')
    await page.click('#results button')
    await page.waitForSelector('#results small:text("msg-2")')
    assert.equal(await page.textContent('#results > .report-message'), 'Teste')
    await page.click('#close-report')
    for (const cancel of ['button', 'escape']) {
      await page.click('#channels button:text("Excluir")')
      await page.waitForSelector('#confirmation[open]')
      assert.match(await page.textContent('#confirmation-description'), /Equipa.*histórico/)
      assert.ok(await page.isVisible('#confirmation [value=cancel]:focus'))
      await checkWidth(page)
      if (cancel === 'escape') await page.keyboard.press('Escape')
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
    await page.waitForSelector('#account h2:text("Conta associada")')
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
  await page.click('#logout')
  await page.click('#confirmation [value=confirm]')
  await page.waitForSelector('#pairing')
  assert.equal(new URL(page.url()).pathname, '/')
  assert.ok(await page.isHidden('#logout'))
})

for (const mobile of [false, true]) {
  test('Histórico • pesquisa, cancelamento e exclusão ' + (mobile ? 'no telemóvel' : 'no computador'), async t => {
    const { page, token } = await setup(t, mobile)
    const post = async (path, data) => {
      const response = await page.request.post(new URL('/api/' + path, page.url()).href,
        { headers: { Authorization: 'Bearer ' + token }, data })
      assert.ok(response.ok())
      return response.json()
    }
    await post('messages/send', { to: phone, message: 'Olá <teste>' })
    await post('messages/send', { to: group.id, message: 'Outra' })
    const channel = await post('channels', { name: 'Equipa', recipients: [phone] })
    await post('channels/' + channel.id + '/send', { message: 'Canal' })
    await page.click('#history-tab')
    await page.waitForSelector('#history-items li:nth-child(3)')
    await checkWidth(page)
    await page.selectOption('#history-mode', 'group')
    await page.waitForSelector('#history-items li:only-child:has-text("Outra")')
    await page.selectOption('#history-mode', '')
    await page.fill('#history-search', 'ola')
    await page.waitForSelector('#history-items li:only-child:has-text("Olá <teste>")')
    await page.click('#history-items .outline')
    await page.click('#confirmation [value=cancel]')
    await page.click('#history-items .outline')
    await page.click('#confirmation [value=confirm]')
    await page.waitForSelector('#history-info:visible')
    await page.fill('#history-search', '')
    await page.selectOption('#history-status', 'completed')
    await page.click('#history-items .plain')
    await page.click('#delete-report')
    await page.click('#confirmation [value=confirm]')
    await page.waitForSelector('#reports', { state: 'hidden' })
    await page.waitForSelector('#history-info:visible')
    await page.click('#channels-tab')
    await page.click('#channels button:text("Histórico")')
    await page.waitForSelector('#progress:text("Sem envios")')
  })
}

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
  await page.waitForSelector('#token')
  assert.equal(await theme(), 'dark')
  await page.click('#theme-toggle')
  assert.equal(await theme(), 'light')
})

for (const mobile of [false, true]) {
  test('Seleção múltipla • pessoas, grupos e canais ' + (mobile ? 'no telemóvel' : 'no computador'), async t => {
    const { page, token, sent } = await setup(t, mobile)
    for (const name of ['Equipa', 'Projeto']) {
      const response = await page.request.post(new URL('/api/channels', page.url()).href,
        { headers: { Authorization: 'Bearer ' + token }, data: { name, recipients: [phone, group.id, '351911111111'] } })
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
    assert.deepEqual(sent.map(item => item.to), [phone, '351900000000', group.id, '351911111111'])
    assert.ok(sent.every(item => item.message === 'Teste de seleção'))
    await page.click('#close-report')
    assert.ok(await page.isHidden('#selection-bar'))
    await page.click('#history-tab')
    await page.selectOption('#history-mode', 'batch')
    await page.click('#history-items .plain')
    await page.waitForSelector('#progress:text("4 / 4")')
  })
}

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
  await page.click('#system-tab')
  assert.equal(new URL(page.url()).hash, '#sistema')
  await page.reload()
  await page.waitForSelector('#token')
  assert.ok(await page.isHidden('#system-docs'))
  await page.fill('#token', token)
  await page.click('#access button[type=submit]')
  await page.waitForSelector('#guide-search')
  await page.setViewportSize({ width: 320, height: 640 })
  await page.click('#theme-toggle')
  await page.locator('#system-docs details').evaluateAll(nodes => nodes.forEach(node => { node.open = true }))
  await checkWidth(page)
  await page.click('#back')
  await page.waitForSelector('#new-message:enabled')
})

test('fila • mostra ocupação, aguarda Retry-After e preserva a chave do rascunho', async t => {
  const { page, sent } = await setup(t)
  await page.waitForSelector('#queue:text("0 / 500")')
  const keys = []
  await page.route('**/api/messages/send', route => {
    keys.push(route.request().headers()['idempotency-key'])
    if (keys.length > 1) return route.continue()
    return route.fulfill({ status: 429, headers: { 'Retry-After': '1' }, json: { error: 'Fila cheia.' } })
  })
  await page.click('#new-message')
  await page.fill('#phone', phone)
  await page.fill('#message', 'Rascunho')
  await page.click('#send')
  await page.waitForSelector('#send-error:text("Aguarde 1 s")')
  assert.ok(await page.isDisabled('#send'))
  await page.click('#send')
  await page.waitForSelector('#receipt:text("msg-1")')
  assert.ok(keys[0])
  assert.equal(keys[0], keys[1])
  assert.equal(sent.length, 1)
})

async function compose(page, message = 'Rascunho') {
  await page.click('#new-message')
  await page.fill('#phone', phone)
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
  assert.equal(await page.inputValue('#phone'), '')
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
  const headers = { Authorization: 'Bearer ' + token }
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

test('canal • o painel recusa guardar e excluir com revisão desatualizada', async t => {
  const { page, token } = await setup(t)
  const headers = { Authorization: 'Bearer ' + token }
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
  await page.fill('#phone', phone)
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
  await page.fill('#emoji-search', 'feliz')
  assert.ok(await page.locator('#emoji-list button').count() > 0)
  await page.locator('#emoji-list button').first().click()
  assert.equal(await page.inputValue('#message'), 'Olá _mundo_😀')
  await checkWidth(page)
  await page.click('#send')
  await page.waitForSelector('#receipt:text("msg-1")')
  assert.deepEqual(sent, [{ to: phone, message: 'Olá _mundo_😀' }])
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
  assert.equal(await page.inputValue('#phone'), phone)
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
})
