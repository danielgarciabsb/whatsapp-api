// Copyright (c) 2026 https://github.com/danielgarciabsb
i18n.bind(document.body)
const $ = selector => document.querySelector(selector)
const phoneLibrary = () => globalThis.libphonenumber
let phoneCountry = 'US'
function phoneCandidates(text) {
  const digits = text.replace(/\D/g, '')
  if (!digits) return []
  const lib = phoneLibrary()
  const explicitInternational = text.startsWith('+') || digits.startsWith('00')
  const internationalDigits = digits.startsWith('00') ? digits.slice(2) : digits
  if (!lib) return [internationalDigits]
  if (explicitInternational) {
    const parsed = lib.parsePhoneNumberFromString('+' + internationalDigits)
    return [parsed?.number ? parsed.number.slice(1) : internationalDigits]
  }
  const national = phoneCountry && lib.isSupportedCountry(phoneCountry)
    ? lib.parsePhoneNumberFromString(digits, phoneCountry) : null
  const international = lib.parsePhoneNumberFromString('+' + digits)
  if (national?.isPossible() && (!digits.startsWith('0') || national.isValid())) {
    // Sem + ou 00, os mesmos dígitos podem identificar duas pessoas diferentes.
    const local = national.number.slice(1)
    if (local !== digits && contacts.some(person => person.phone === digits)) return [digits, local]
    if (international?.isValid() && international.number !== national.number) return [international.number.slice(1), local]
    return [local]
  }
  return [international?.isPossible() ? international.number.slice(1) : digits]
}
const phoneLocales = {
  BR: { example: '+55 (11) 91234-5678' },
  PT: { example: '+351 912 345 678' },
  US: { example: '+1 (555) 123-4567' },
  CA: { example: '+1 (416) 555-0123' },
  GB: { example: '+44 7700 900123' },
  IE: { example: '+353 85 012 3456' },
  ES: { example: '+34 612 345 678' },
  FR: { example: '+33 6 12 34 56 78' },
  DE: { example: '+49 151 23456789' },
  IT: { example: '+39 312 345 6789' },
  NL: { example: '+31 6 12345678' },
  CH: { example: '+41 79 123 45 67' },
  AU: { example: '+61 412 345 678' },
  AO: { example: '+244 923 123 456' },
  MZ: { example: '+258 84 123 4567' }
}
const fallbackPhoneLocale = { example: '+1 202 555 0123' }
function systemPhoneLocale() {
  const tags = navigator.languages?.length ? navigator.languages : [navigator.language]
  const lib = phoneLibrary()
  const build = region => ({ ...fallbackPhoneLocale, ...phoneLocales[region], country: region })
  for (const tag of tags) {
    try {
      const region = new Intl.Locale(tag).region?.toUpperCase()
      if (region && (!lib || lib.isSupportedCountry(region))) return build(region)
    } catch {}
  }
  const language = (tags[0] || '').split('-')[0].toLowerCase()
  const byLanguage = { pt: 'PT', en: 'US', es: 'ES', fr: 'FR', de: 'DE', it: 'IT', nl: 'NL' }
  const region = byLanguage[language]
  return build(region && (!lib || lib.isSupportedCountry(region)) ? region : 'US')
}
function applyPhoneLocale() {
  const locale = systemPhoneLocale()
  phoneCountry = locale.country
  $('#manual').placeholder = tr('examplePrefix') + locale.example
}
const publicDocs = location.pathname === '/docs'
let token = ''
const entryMeta = $('meta[name=panel-entry]')
const panelEntry = entryMeta?.content
entryMeta?.remove()
const signedOutKey = 'whatsapp.panel.signed-out'
const loginUrl = new URL(location.href)
if (loginUrl.searchParams.has('reauth')) {
  loginUrl.searchParams.delete('reauth')
  loginUrl.searchParams.set('signed-out', '1')
  history.replaceState(history.state, '', loginUrl)
}
let needsSignIn = loginUrl.searchParams.has('signed-out')
try { needsSignIn ||= sessionStorage.getItem(signedOutKey) === '1' } catch {}
const panelMethodLabels = { apiToken: 'chatWebhookKey', basic: 'chatWebhookBasic' }
const panelSecretLabels = { ...panelMethodLabels, basic: 'chatWebhookPassword' }
let loginMethods = []

function leavePanel(path, { signedOut = false } = {}) {
  clearApiTokenFields()
  token = ''
  window.WhatsAppChat?.close()
  const url = new URL(path, location.href)
  if (signedOut) {
    needsSignIn = true
    try { sessionStorage.setItem(signedOutKey, '1') } catch {}
    url.searchParams.set('signed-out', '1')
    for (const id of ['panel', 'docs', 'chat-view', 'access', 'startup', 'status', 'exit', 'settings', 'chat-link', 'send-link']) {
      $('#' + id).hidden = true
    }
    for (const dialog of document.querySelectorAll('dialog[open]')) dialog.close()
    $('#login').hidden = $('#signed-out').hidden = false
    location.replace(url)
    return
  }
  history.replaceState(null, '', url)
  location.reload()
}

async function panelFetch(path, options = {}) {
  const activeToken = token
  const response = await fetch(path, {
    ...options, mode: 'same-origin', redirect: 'error',
    headers: { ...options.headers, Authorization: 'Panel ' + activeToken }
  })
  if (response.status === 401 && activeToken === token && $('#login').hidden && !$('#exit').disabled && path !== '/auth/session') {
    leavePanel(location.href, { signedOut: true })
  }
  return response
}

let timer
let groups = []
let contacts = []
function newDirectory() {
  return { contacts: { next: 0 }, groups: { next: 0 } }
}
let directory = newDirectory()
let selectedPhone = null
let online = false
let sessionId = null
const directoryPhotos = window.WhatsAppChat.createAvatarLoader(() => sessionId, () => online, () => changeSession(null))
let session = new AbortController()
let draftSession
let generation = 0
let groupId = null
let sending = false
let messageUnlockTimer
let scheduleExpiryTimer
let lastRenderPath = location.pathname
let fullpageDraft = null
const pickedTargets = new Map()
let pickerRevision = 0
let targetOptions = []
let targetActive = -1
const symbols = { person: 'person', number: 'handset', group: 'team', channel: 'broadcast' }
const targetModeLabels = () => ({ number: tr('unsavedNumber'), person: tr('contact'), group: tr('group'), channel: tr('channel') })
const targetGroupLabels = () => ({ person: tr('contacts'), group: tr('groups'), channel: tr('channels') })
const messageLimit = 4096

const cooldown = new Map()
let submission
let checkingReceipt = false
let acceptedPending = null
let messagePreview = null
const imageLimit = 10
let attachedImages = []
let imageReader = null
function scopeOf(path, method) {
  if (method === 'POST' && /\/(send|batch|async)$/.test(path)) return 'send'
  if (path === '/api/groups' || path === '/api/logout' || path === '/auth/factory-reset' || path === '/auth/storage/clear') return path
  if (method === 'DELETE' || method === 'PUT' || (method === 'POST' &&
      (['/api/channels', '/api/templates', '/api/placeholders'].includes(path) || /^\/api\/templates\/[^/]+\/duplicate$/.test(path)))) return 'admin'
  return 'query'
}

function remaining(scope) {
  return Math.max(0, (cooldown.get(scope) ?? 0) - Date.now())
}

function pendingSlot() {
  return 'whatsapp.pending.' + sessionId
}

function storageUnavailable() {
  // Equivalente local a 503: nada foi submetido e a tentativa pode ser repetida.
  return Object.assign(new Error(tr('enableTabStorageToProtectOutgoingMessages')), { status: 503, safe: true })
}

function readPendingKey() {
  try { return sessionStorage.getItem(pendingSlot()) } catch { throw storageUnavailable() }
}

function writePendingKey(key) {
  try { sessionStorage.setItem(pendingSlot(), key) } catch { throw storageUnavailable() }
}

function clearPendingKey() {
  try { sessionStorage.removeItem(pendingSlot()) } catch {}
}

function samePendingKey(key) {
  try { return readPendingKey() === key } catch { return false }
}

function clearAttempt() {
  checkingReceipt = false
  clearPendingKey()
  $('#recovery').hidden = true
  $('#recovery').textContent = ''
}

async function recoverAttempt() {
  const current = session
  let key
  try { key = readPendingKey() } catch (error) {
    showError($('#recovery'), error)
    return
  }
  if (!key) return
  let text = tr('uncertainResultCheckTheConversationAndHistory')
  try {
    const result = await (await request('/api/messages/receipt', 'GET', undefined, key)).json()
    if (current !== session || !samePendingKey(key)) return
    checkingReceipt = result.status === 'pending'
    if (result.status === 'accepted') {
      text = result.receipts?.length > 1 ? tr('scheduledMany', { count: result.receipts.length })
        : result.messageId ? tr('alreadySent') + result.messageId
        : tr('alreadyAccepted') + result.sendId + tr('checkHistory')
    } else if (result.status === 'pending') {
      text = tr('thePreviousSendIsStillInProgress')
    } else if (result.status === 'not_submitted') {
      clearAttempt()
      text = tr('thePreviousMessageWasNeverSubmitted')
    }
  } catch {
    if (current !== session || !samePendingKey(key)) return
    checkingReceipt = false
  }
  $('#recovery').textContent = text
  $('#recovery').hidden = false
  if ($('#composer').open && !templateDraft) $('#receipt').textContent = text
  return text
}

async function request(path, method = 'GET', payload, lookupKey) {
  const scope = scopeOf(path, method)
  const scoped = path.startsWith('/api/') && !['/api/status', '/api/qrcode', '/api/queue'].includes(path)
  const signal = scoped ? session.signal : null
  const wait = remaining(scope)
  if (wait) throw Object.assign(new Error(tr('wait') + i18n.number(Math.ceil(wait / 1000)) + tr('seconds')), { status: 429 })
  const headers = {}
  if (scoped && sessionId) headers['X-WhatsApp-Session'] = sessionId
  if (lookupKey) headers['Idempotency-Key'] = lookupKey
  if (payload) headers['Content-Type'] = 'application/json'
  if (scope === 'send') {
    if (!sessionId || draftSession !== sessionId) throw new Error(tr('checkTheSessionBeforeSending'))
    // Comparar por ordem sem serializar uma segunda cópia do Base64.
    const { image, images = image ? [image] : [], ...fields } = payload
    const content = JSON.stringify([sessionId, path, fields])
    const sameRequest = submission?.content === content && submission.images.length === images.length &&
      images.every((url, index) => url === submission.images[index])
    const previous = readPendingKey()
    const retry = previous && previous === submission?.key && sameRequest
    if (retry && submission.unknown) {
      // A releitura do mesmo erro síncrono nunca pode criar outra tarefa, mesmo se o recibo expirou.
      headers['Idempotency-Replay-Only'] = '1'
    } else if (previous && !(retry && (payload.scheduledAt || payload.scheduledAts))) {
      const result = await recoverAttempt()
      signal.throwIfAborted()
      if (readPendingKey()) {
        const confirmed = await askConfirmation(tr('startAnotherSend'),
          result + tr('anotherAttemptMayDuplicateTheMessage'), tr('startNewSend'), true)
        signal.throwIfAborted()
        if (!confirmed || !online || !$('#composer').open) throw new Error(tr('newSendCanceled'))
      }
      submission = null
    }
    if (!submission || !sameRequest) {
      const key = Array.from(crypto.getRandomValues(new Uint8Array(16)), n => n.toString(16).padStart(2, '0')).join('')
      submission = { content, images, key }
    }
    writePendingKey(submission.key)
    headers['Idempotency-Key'] = submission.key
  }
  const sendRequest = path.startsWith('/docs/') ? fetch : panelFetch
  const response = await sendRequest(path, {
    method, headers, body: JSON.stringify(payload),
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(25000)]) : AbortSignal.timeout(25000)
  })
  signal?.throwIfAborted()
  if (!response.ok) {
    if (response.headers.get('X-Session-Changed')) {
      changeSession(null)
      throw new Error(tr('theSessionChangedCheckTheRecipients'))
    }
    const body = await response.json().catch(() => ({}))
    signal?.throwIfAborted()
    const error = new Error(i18n.error(body) || tr('couldNotCompleteTheRequest'))
    const seconds = Number(response.headers.get('Retry-After'))
    if (seconds > 0) {
      cooldown.set(scope, Date.now() + seconds * 1000)
      error.message += ' ' + tr('wait') + i18n.number(seconds) + tr('seconds')
      if (scope === 'send') setTimeout(() => { if ($('#composer')?.open) updateComposer() }, seconds * 1000 + 10)
    }
    if (scope === 'send' && body.submission === 'unknown' && path === '/api/messages/send') submission.unknown = true
    if (scope === 'send' && !headers['Idempotency-Replay-Only'] &&
        [400, 401, 403, 404, 409, 413, 415, 429].includes(response.status)) clearAttempt()
    if (scope === 'send' && body.submission === 'not_submitted') {
      clearAttempt()
      submission = null
      error.safe = true
    }
    error.status = response.status
    error.errorKey = body.errorKey
    if (body.errorKey === 'recipientBlocked' && online) void loadBlocks()
    if (body.errorKey === 'batchLimit' && body.total !== undefined) {
      error.total = body.total
      error.message = tr('batchLimitWithTotal', { max: Number(body.params?.count) || 1000, total: body.total })
    }
    throw error
  }
  return response
}

function showError(element, error) {
  element.hidden = false
  element.textContent = error instanceof TypeError || error.name === 'TimeoutError'
    ? tr('couldNotReachTheServer') : error.message
}

// O fundo e as margens internas do modal recebem eventos no próprio dialog.
function backdropDialog(event) {
  const dialog = event.target
  if (!(dialog instanceof HTMLDialogElement) || !dialog.open) return null
  const { left, right, top, bottom } = dialog.getBoundingClientRect()
  return event.clientX < left || event.clientX >= right || event.clientY < top || event.clientY >= bottom
    ? dialog : null
}

let backdropStart = null
document.addEventListener('pointerdown', event => {
  backdropStart = backdropDialog(event)
})
document.addEventListener('click', event => {
  const dialog = backdropStart
  backdropStart = null
  if (dialog && dialog === backdropDialog(event)) {
    dialog.querySelector('.modal-close:not(#composer-expand)')?.click()
  }
})

function showNotice(error, action = null) {
  showError($('#error'), error)
  const button = $('#notice-action')
  if (button) {
    button.hidden = !action
    button.textContent = action?.label ?? ''
    button.onclick = action ? () => { $('#notice').close(); action.run() } : null
  }
  $('#notice').showModal()
}

let pendingConfirmation

async function askConfirmation(title, description, action, requiresConnection = false, details = null,
    { confirmFirst = false, cancelLabel, interval = false } = {}) {
  const dialog = $('#confirmation')
  // O evento close chega depois de o diálogo deixar de estar aberto.
  // Nunca reutilizar o mesmo returnValue entre duas confirmações.
  if (pendingConfirmation) {
    if (dialog.open) return false
    const page = generation
    const current = session
    await pendingConfirmation
    if (page !== generation || current !== session || dialog.open) return false
  }
  dialog.classList.toggle('interval-confirmation', interval)
  $('#confirmation-title').textContent = title
  $('#confirmation-description').textContent = description
  $('#confirmation-details').replaceChildren(...(details ? [details] : []))
  const confirm = dialog.querySelector('[value=confirm]')
  const cancel = dialog.querySelector('.plain')
  confirm.textContent = action
  cancel.textContent = cancelLabel || tr('cancel')
  if (confirmFirst) cancel.before(confirm)
  else cancel.after(confirm)
  dialog.toggleAttribute('data-requires-connection', requiresConnection)
  dialog.returnValue = 'cancel'
  dialog.showModal()
  pendingConfirmation = new Promise(resolve => {
    dialog.addEventListener('close', () => {
      pendingConfirmation = null
      dialog.classList.remove('interval-confirmation')
      $('#confirmation-details').replaceChildren()
      resolve(dialog.returnValue === 'confirm')
    }, { once: true })
  })
  return pendingConfirmation
}

function loginView() {
  $('#signed-out').hidden = !needsSignIn
  const queue = location.pathname === webhookQueuePage
  const settings = location.pathname === '/settings' || queue
  const chat = location.pathname === '/chat'
  $('#access h1').textContent = chat ? tr('conversations')
    : queue ? tr('chatWebhookQueueTitle') : settings ? tr('settings') : tr('accessTheDashboard')
  $('#access .primary span').textContent = settings ? tr('openSettings') : tr('signIn')
  const select = $('#login-method')
  const previous = select.value
  const options = loginMethods.map(method => new Option(
    tr(panelMethodLabels[method]) + (method === 'apiToken' && loginMethods.length > 1 ? ' (API_TOKEN)' : ''), method
  ))
  const chooseMethod = needsSignIn && options.length > 1
  if (chooseMethod) {
    const placeholder = new Option(tr('panelChooseMethod'), '')
    placeholder.disabled = true
    options.unshift(placeholder)
  }
  select.replaceChildren(...options)
  if (loginMethods.includes(previous)) select.value = previous
  else if (chooseMethod) select.value = ''
  else if (panelEntry && loginMethods.includes('basic')) select.value = 'basic'
  $('#login-method-field').hidden = !needsSignIn && loginMethods.length < 2
  showLoginFields()
}

function showLoginFields() {
  const method = $('#login-method').value
  const verifiedBasic = method === 'basic' && !!panelEntry && !needsSignIn
  const needsUsername = method === 'basic' && !verifiedBasic
  $('#login-username-field').hidden = $('#login-username').disabled = !needsUsername
  $('#login-secret-field').hidden = $('#token').disabled = !method || verifiedBasic
  $('#access .primary').disabled = !method || $('#login-method').disabled
  $('#login-secret-label').textContent = tr(panelSecretLabels[method] ?? 'chatWebhookKey')
  $('#token').placeholder = method === 'basic' ? '' : tr('pasteYourToken')
  $('#token-help').hidden = method !== 'apiToken'
  if (method === 'apiToken') $('#token').setAttribute('aria-describedby', 'token-help')
  else $('#token').removeAttribute('aria-describedby')
  $('#token').autocomplete = method === 'basic' ? 'current-password' : 'off'
  showLoginSecret($('#token').type === 'text')
}

function showLoginSecret(show) {
  showCredential($('#token'), $('#reveal'), show)
}

function showCredential(input, button, show) {
  input.type = show ? 'text' : 'password'
  button.setAttribute('aria-pressed', String(show))
  labelCredentialReveal(button)
}

function labelCredentialReveal(button) {
  button.setAttribute('aria-label', tr(button.getAttribute('aria-pressed') === 'true'
    ? 'panelHideCredential' : 'panelShowCredential'))
}

$('#reveal').onclick = () => showLoginSecret($('#token').type === 'password')
$('#login-method').onchange = () => {
  $('#token').value = $('#login-username').value = ''
  showLoginSecret(false)
  showLoginFields()
}
$('#exit').onclick = async () => {
  const button = $('#exit')
  button.disabled = true
  try {
    const response = await panelFetch('/auth/session', { method: 'DELETE', signal: AbortSignal.timeout(10000) })
    if (response.ok || response.status === 401) leavePanel('/', { signedOut: true })
    else throw new Error(tr('panelLogoutFailed'))
  } catch (error) {
    showNotice(error)
  } finally {
    button.disabled = false
  }
}
// Os scripts defer já terminaram quando o formulário fica disponível.
// Se um ficheiro falhou, pedir apenas esse componente de novo.
async function ensurePanelScripts() {
  const components = [
    ['/library.js', () => typeof initLibrary === 'function'],
    ['/temporal.js', () => window.Temporal ?? window.temporal?.Temporal],
    ['/timezone.js', () => typeof panelTime !== 'undefined'],
    ['/datepicker.js', () => customElements.get('schedule-picker')],
    ['/phone-lib.js', () => phoneLibrary()?.parsePhoneNumberFromString],
    ['/emojis.js', () => window.WHATSAPP_EMOJIS, true]
  ]
  await Promise.all(components.map(([src, ready]) => {
    if (ready()) return
    return new Promise(resolve => {
      const script = document.createElement('script')
      script.src = src
      script.onload = script.onerror = () => { script.remove(); resolve() }
      document.head.append(script)
    })
  }))
  if (!components.every(([, ready, optional]) => optional || ready())) throw new Error(tr('couldNotReachTheServer'))
}

async function signIn({ anonymous = false } = {}) {
  const method = anonymous ? '' : $('#login-method').value
  const submit = $('#access .primary')
  if (!anonymous && (!method || submit.disabled)) return
  const verifiedBasic = method === 'basic' && !!panelEntry && !needsSignIn
  const username = $('#login-username').value
  const secret = method === 'basic' ? $('#token').value : $('#token').value.trim()
  if (!anonymous && !verifiedBasic && (!secret || (method === 'basic' && !username))) {
    return showNotice(new Error(tr(method === 'apiToken' ? 'enterTheApiToken' : 'panelMissingLogin')))
  }
  submit.disabled = true
  $('#login-method').disabled = true
  submit.querySelector('span').textContent = tr('panelCheckingLogin')
  $('#token').value = ''
  showLoginSecret(false)
  try {
    // O cabeçalho explícito impede que o navegador envie credenciais Basic guardadas.
    const headers = { Authorization: '' }
    if (!anonymous && panelEntry && (method !== 'basic' || verifiedBasic)) headers['X-Panel-Entry'] = panelEntry
    if (method === 'apiToken') headers['X-API-Key'] = secret
    else if (method === 'basic' && !verifiedBasic) {
      headers.Authorization = 'Basic ' + btoa(String.fromCharCode(...new TextEncoder().encode(username + ':' + secret)))
      headers['X-Panel-Login'] = 'password'
    }
    const response = await fetch('/auth/session', {
      method: 'POST', headers, credentials: 'same-origin', redirect: 'error', signal: AbortSignal.timeout(15000)
    })
    const data = await response.json()
    if (!response.ok) {
      const seconds = Number(response.headers.get('Retry-After'))
      const wait = seconds > 0 ? ' ' + tr('wait') + i18n.number(seconds) + tr('seconds') : ''
      throw Object.assign(new Error((i18n.error(data) || tr('couldNotCompleteTheRequest')) + wait), { errorKey: data.errorKey })
    }
    token = data.token
    const html = await (await request('/panel')).text()
    await ensurePanelScripts()
    $('#panel').innerHTML = html
    if (!$('#panel #contacts') || !$('#panel #composer') || !$('#panel #reports')) {
      throw new Error(tr('couldNotCompleteTheRequest'))
    }
    initPanel()
    $('#login-username').value = ''
    $('#login').hidden = true
    $('#status').hidden = false
    $('#exit').hidden = anonymous
    const url = new URL(location.href)
    if (url.searchParams.has('signed-out')) {
      url.searchParams.delete('signed-out')
      history.replaceState(history.state, '', url)
    }
    needsSignIn = false
    try { sessionStorage.removeItem(signedOutKey) } catch {}
    await render()
  } catch (error) {
    const reload = anonymous || error.errorKey === 'panelEntryExpired' || (token && panelEntry)
    if (token) void panelFetch('/auth/session', { method: 'DELETE', keepalive: true }).catch(() => {})
    token = ''
    $('#panel').hidden = $('#status').hidden = $('#exit').hidden = true
    $('#login').hidden = false
    loginView()
    showNotice(error, reload ? { label: tr('refresh'), run: () => location.reload() } : null)
  } finally {
    $('#login-method').disabled = false
    submit.disabled = !$('#login-method').value
  }
}
$('#access').onsubmit = event => {
  event.preventDefault()
  void signIn()
}
$('#notice').addEventListener('close', () => {
  if (!$('#login').hidden) ($('#token').disabled ? $('#access .primary') : $('#token')).focus()
})

function navigate(path, state = null) {
  if (location.pathname === path) return
  if (!token) return location.assign(path)
  history.pushState(state, '', path)
  void render()
}
$('#chat-link').onclick = event => {
  event.preventDefault()
  navigate('/chat')
}
$('#send-link').onclick = event => {
  event.preventDefault()
  navigate('/')
}
$('#docs-link').onclick = event => {
  event.preventDefault()
  navigate('/docs')
}
$('.brand').onclick = event => {
  event.preventDefault()
  navigate('/')
}
$('#back').onclick = () => navigate('/')

function focusSettingsSection() {
  const heading = document.getElementById(location.hash.slice(1))
  if (!heading?.matches('#settings-page h2[tabindex="-1"]')) return
  heading.focus({ preventScroll: true })
  heading.scrollIntoView({ block: 'start' })
}

window.onpopstate = () => {
  if (location.pathname === '/settings' && lastRenderPath === '/settings' && $('#settings-page')?.hidden === false && $('#login').hidden) {
    focusSettingsSection()
    return
  }
  void render()
}

function isTemplatePage() {
  return location.pathname === '/compose' && history.state?.templateEditor === true
}

async function render() {
  if (publicDocs) {
    document.title = tr('documentationWhatsappApi')
    $('#login').hidden = $('#docs-link').hidden = true
    $('#docs').hidden = false
    $('#api-docs .screen-description').hidden = true
    return openDocumentation()
  }
  // A edição em página inteira mantém a biblioteca e o formulário em memória.
  const templatePage = isTemplatePage()
  const composer = $('#composer')
  const expanding = templatePage && composer?.open
  const returning = location.pathname === '/templates' && composer?.hasAttribute('data-fullpage')
  if ((expanding || returning) && templateDraft) {
    setComposerFullpage(templatePage)
    if (composer.open) $('#message').focus({ preventScroll: true })
    else updateDraftRecovery()
    return
  }
  // Ao recarregar ou avançar sem o modelo, nunca abrir o formulário de envio.
  if (templatePage) history.replaceState(null, '', '/templates')
  const entering = location.pathname
  if (entering !== '/') {
    stopHistory()
    stopScheduleCountdown()
  }
  const returningFromQueue = lastRenderPath === webhookQueuePage && entering !== webhookQueuePage
  if (lastRenderPath === '/compose' && entering !== '/compose' && $('#composer').open && !sending) captureDraft()
  lastRenderPath = entering
  const current = ++generation
  clearTimeout(timer)
  const docs = location.pathname === '/docs'
  const compose = location.pathname === '/compose'
  $('#docs-link').hidden = docs
  if (!$('#login').hidden) return loginView()
  const chat = location.pathname === '/chat'
  const settings = location.pathname === '/settings'
  const queue = location.pathname === webhookQueuePage
  $('#settings-page').hidden = !settings
  $('#webhook-queue-page').hidden = !queue
  if (returningFromQueue) resetWebhookQueue()
  if (!settings) {
    clearApiTokenFields()
    $('#diagnostics').open = false
  }
  $('#settings').hidden = docs || settings || queue
  $('#chat-link').hidden = docs || chat
  $('#send-link').hidden = !chat
  if (chat) {
    for (const dialog of document.querySelectorAll('#panel dialog[open]')) dialog.close('cancel')
    $('#panel').hidden = true
    $('#docs').hidden = true
    $('#chat-view').hidden = false
    $('#settings-back').hidden = true
    $('#status').hidden = false
    document.title = tr('conversations') + ' — WhatsApp API'
    if (!window.WhatsAppChat) return showNotice(new Error(tr('couldNotReachTheServer')))
    window.WhatsAppChat.open({ navigate, chatFavorites, autoLoadMedia: $('#chat-auto-load-media').checked })
    return
  }
  $('#chat-view').hidden = true
  window.WhatsAppChat?.close()
  $('#settings-back').hidden = !settings && !queue && !libraryTitle()
  $('#settings-back').textContent = tr(queue ? 'chatWebhookQueueBack' : 'backToDashboard')
  if (settings && sendControls) renderSendControls()
  $('#dashboard').hidden = settings || queue || !!libraryTitle()
  $('#panel h1').textContent = tr(queue ? 'chatWebhookQueueTitle' : settings ? 'settings' : 'connectionDashboard')
  document.title = compose ? tr('newMessageWhatsappApi') : docs ? tr('documentationWhatsappApi')
    : queue ? tr('chatWebhookQueueTitle') + ' — WhatsApp API' : settings ? tr('settingsWhatsappApi') : 'WhatsApp API'
  for (const dialog of document.querySelectorAll('#panel dialog[open]')) {
    if (!(compose && dialog.id === 'composer')) dialog.close('cancel')
  }
  showLibraryPage()
  if (queue) {
    $('#library-links').hidden = $('#new-message').hidden = true
    $('#panel h1').focus()
  }
  updateDraftRecovery()
  $('#panel').hidden = docs
  $('#docs').hidden = !docs
  if (compose) {
    setComposerFullpage(true)
    if (online && !$('#composer').open) openComposer()
    else if ($('#composer').open) updateComposer()
    void poll(current)
    return
  }
  setComposerFullpage(false)
  if (!docs && !settings && !queue) {
    void poll(current)
    return
  }
  clearRecipients()
  $('#qr').removeAttribute('src')
  $('#qr').hidden = true
  $('#waiting').hidden = false
  if (settings || queue) {
    if (settings) {
      void loadPanelAuth()
      void loadStorage()
    }
    if (settings && returningFromQueue) $('#chat-webhook-queue-link').focus()
    else if (settings) focusSettingsSection()
    void poll(current)
    return
  }
  openDocumentation()
  void poll(current)
}

function openDocumentation() {
  const tab = location.hash === '#swagger' ? $('#api-tab') : $('#system-tab')
  selectTab(tab)
  showDocumentation(tab)
}

function selectTab(tab) {
  for (const item of tab.parentElement.children) {
    const active = item === tab
    item.setAttribute('aria-selected', String(active))
    item.tabIndex = active ? 0 : -1
    document.getElementById(item.getAttribute('aria-controls')).hidden = !active
  }
}

function initTabs(tabs, onSelect) {
  for (const tab of tabs.children) {
    tab.onclick = () => {
      selectTab(tab)
      onSelect(tab)
    }
    tab.onkeydown = event => {
      const previous = tab.previousElementSibling || tabs.lastElementChild
      const next = tab.nextElementSibling || tabs.firstElementChild
      const rtl = document.documentElement.dir === 'rtl'
      const target = {
        ArrowLeft: rtl ? next : previous,
        ArrowRight: rtl ? previous : next,
        Home: tabs.firstElementChild, End: tabs.lastElementChild
      }[event.key]
      if (!target) return
      event.preventDefault()
      target.focus()
      target.click()
    }
  }
}

let guideLoading = false
let guideTranslations
const originalGuide = new Map()
function translateGuide(panel) {
  const language = guideTranslations[i18n.locale]
  for (const node of panel.querySelectorAll('[data-guide]')) {
    if (!originalGuide.has(node)) originalGuide.set(node, [...node.childNodes])
    const translation = language?.[node.dataset.guide]
    if (translation && i18n.locale !== 'pt-PT') node.textContent = translation
    else node.replaceChildren(...originalGuide.get(node))
  }
}
let swaggerLoading = false

initTabs($('#docs .tabs'), tab => {
  history.replaceState(null, '', tab.id === 'system-tab' ? '/docs#sistema' : '/docs#swagger')
  showDocumentation(tab)
})

function showDocumentation(tab) {
  if (tab.id === 'system-tab') void loadGuide()
  else void loadSwagger()
}

async function loadGuide() {
  const panel = $('#system-docs')
  if (guideLoading || $('#guide-search')) return
  guideLoading = true
  panel.textContent = tr('loadingGuide')
  try {
    guideTranslations = await (await request('/docs/translations')).json()
    panel.innerHTML = await (await request('/docs/guide')).text()
    i18n.bind(panel)
    translateGuide(panel)
    initSearchFields(panel)
    const search = $('#guide-search')
    const status = $('#guide-status')
    const normalize = value => value.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase(i18n.locale)
    const topics = [...panel.querySelectorAll('details')]
    search.oninput = () => {
      const query = normalize(search.value.trim())
      let matches = 0
      for (const topic of topics) {
        const text = normalize(topic.textContent)
        topic.hidden = !text.includes(query)
        topic.open = query ? !topic.hidden : topic === topics[0]
        if (!topic.hidden) matches++
      }
      status.hidden = !query
      status.textContent = matches ? tr('topicsFound') + i18n.number(matches) : tr('noTopicsFoundTryAnotherSearch')
      $('.guide-topics').hidden = !matches
    }
  } catch (error) {
    showError(panel, error)
  } finally {
    guideLoading = false
  }
}

async function loadSwagger() {
  $('#swagger-warning').textContent = tr(publicDocs ? 'swaggerReadOnly' : 'swaggerWarning')
  if (swaggerLoading || $('#swagger .swagger-ui')) return
  swaggerLoading = true
  try {
    if (!window.SwaggerUIBundle) {
      const css = document.createElement('link')
      css.rel = 'stylesheet'
      css.href = '/swagger.css'
      document.head.append(css)
      await new Promise((resolve, reject) => {
        const script = document.createElement('script')
        script.src = '/swagger.js'
        script.onload = resolve
        script.onerror = () => reject(new Error(tr('couldNotLoadSwagger')))
        document.head.append(script)
      })
    }
    const spec = await (await request('/docs/json')).json()
    window.SwaggerUIBundle({
      dom_id: '#swagger', spec, validatorUrl: null, queryConfigEnabled: false,
      ...(publicDocs ? {
        supportedSubmitMethods: [],
        plugins: [() => ({ components: { authorizeBtn: () => null, authorizeOperationBtn: () => null } })]
      } : {}),
      requestInterceptor: req => {
        const url = new URL(req.url, location.href)
        if (url.origin === location.origin && (url.pathname.startsWith('/api/') || url.pathname === '/metrics')) {
          if (token) req.headers.Authorization = 'Panel ' + token
          req.redirect = 'error'
        }
        return req
      },
      showMutatedRequest: false, persistAuthorization: false,
      responseInterceptor: response => {
        if (response.status === 401 && token && !$('#exit').disabled) leavePanel(location.href, { signedOut: true })
        return response
      }
    })
  } catch (error) {
    showError($('#swagger'), error)
  } finally {
    swaggerLoading = false
  }
}

function initSearchFields(root = $('#panel')) {
  for (const input of root.querySelectorAll('.field input[type=search]')) {
    const clear = element('button', '', 'plain clear-search')
    clear.type = 'button'
    clear.setAttribute('aria-label', tr('clear'))
    clear.append(iconFor('x'))
    clear.onmousedown = event => event.preventDefault()
    clear.onclick = () => {
      input.value = ''
      input.focus()
      input.dispatchEvent(new Event('input', { bubbles: true }))
    }
    input.after(clear)
  }
}

let panelAuthStatus, loadingPanelAuth = false, apiTokenAccess
let apiTokenRevealVersion = 0
let apiTokenEdited = false

function hideApiToken() {
  apiTokenRevealVersion++
  const current = $('#api-token-value')
  if (!current) return
  if (!apiTokenEdited) current.value = ''
  showCredential(current, $('#api-token-reveal'), false)
}

function clearApiTokenFields() {
  apiTokenEdited = false
  hideApiToken()
  const save = $('#api-token-edit [type=submit]')
  if (save) save.disabled = true
  const proof = $('#panel-current-api-token')
  if (proof) proof.value = ''
}

window.addEventListener('pagehide', clearApiTokenFields)
document.addEventListener('visibilitychange', () => { if (document.hidden) hideApiToken() })

function renderPanelTokenConfirmation() {
  const confirm = $('#panel-token-confirmation')
  const changedMethod = [...document.querySelectorAll('[data-panel-method]')].some(group =>
    group.querySelector('[name=enabled]').checked !== panelAuthStatus?.[group.dataset.panelMethod]?.enabled)
  const changedCredential = ['#panel-basic-username', '#panel-basic-secret'].some(id => $(id).value)
  confirm.hidden = !!apiTokenAccess || !panelAuthStatus || !(changedMethod || changedCredential)
  $('#panel-current-api-token').required = !confirm.hidden
  if (confirm.hidden) $('#panel-current-api-token').value = ''
}

function initApiTokenForm() {
  const current = $('#api-token-value')
  const eye = $('#api-token-reveal')
  const form = $('#api-token-form')
  const save = $('#api-token-edit [type=submit]')
  const error = $('#api-token-error')
  const feedback = $('#api-token-feedback')
  labelCredentialReveal(eye)
  current.oninput = () => {
    apiTokenRevealVersion++
    apiTokenEdited = !!current.value
    if (!apiTokenEdited) hideApiToken()
    save.disabled = !apiTokenEdited
    error.hidden = feedback.hidden = true
  }
  eye.onclick = async () => {
    error.hidden = true
    if (current.type === 'text') return hideApiToken()
    if (apiTokenEdited) return showCredential(current, eye, true)
    const version = ++apiTokenRevealVersion
    eye.disabled = true
    try {
      const { apiToken } = await (await request('/auth/api-token')).json()
      if (version !== apiTokenRevealVersion || document.hidden || $('#settings-page').hidden) return
      current.value = apiToken
      showCredential(current, eye, true)
    } catch (problem) {
      if (version === apiTokenRevealVersion) showError(error, problem)
    } finally { eye.disabled = false }
  }
  form.onsubmit = async event => {
    event.preventDefault()
    if (apiTokenAccess !== 'write' || save.disabled || !apiTokenEdited) return
    const apiToken = current.value
    save.disabled = true
    const confirmed = await askConfirmation(tr('confirmChangeApiToken'),
      tr('confirmChangeApiTokenDescription'), tr('changeInstallApiToken'))
    if (!confirmed || apiTokenAccess !== 'write' || !apiTokenEdited || current.value !== apiToken ||
        $('#settings-page').hidden) {
      save.disabled = !apiTokenEdited
      return
    }
    current.readOnly = true
    error.hidden = feedback.hidden = true
    hideApiToken()
    save.disabled = true
    try {
      const { changed } = await (await request('/auth/api-token', 'PUT', { apiToken })).json()
      if (changed) leavePanel('/settings#panel-auth-title')
      else {
        clearApiTokenFields()
        feedback.textContent = tr('settingsSaved')
        feedback.hidden = false
      }
    } catch (problem) {
      showError(error, problem)
    } finally {
      current.readOnly = false
      save.disabled = !apiTokenEdited
    }
  }
}

function renderPanelAuthWarning() {
  const form = $('#panel-auth-form')
  const show = !form.querySelector('[data-panel-method] [name=enabled]:checked')
  $('#panel-auth-warning').hidden = !show
  form.setAttribute('aria-describedby', show ? 'panel-auth-warning panel-auth-hint' : 'panel-auth-hint')
}

function renderPanelAuthStatus() {
  for (const group of document.querySelectorAll('[data-panel-method]')) {
    const state = panelAuthStatus?.[group.dataset.panelMethod]
    const status = group.querySelector('[data-panel-status]')
    if (!status) continue
    status.textContent = state
      ? tr(state.configured ? 'panelCredentialSaved' : 'panelCredentialMissing') : ''
  }
}

async function loadPanelAuth() {
  if (panelAuthStatus || loadingPanelAuth) return
  const error = $('#panel-auth-error')
  const retry = $('#panel-auth-retry')
  loadingPanelAuth = true
  error.hidden = retry.hidden = true
  try {
    const response = await request('/auth/settings')
    apiTokenAccess = response.headers.get('X-API-Token-Access')
    panelAuthStatus = await response.json()
    $('#api-token-controls').hidden = !apiTokenAccess
    $('#api-token-edit').hidden = apiTokenAccess !== 'write'
    $('#api-token-value').readOnly = apiTokenAccess !== 'write'
    $('#api-token-external').hidden = apiTokenAccess !== 'read'
    for (const group of document.querySelectorAll('[data-panel-method]')) {
      group.querySelector('[name=enabled]').checked = panelAuthStatus[group.dataset.panelMethod].enabled
      group.disabled = false
    }
    renderPanelTokenConfirmation()
    renderPanelAuthStatus()
    renderPanelAuthWarning()
    $('#panel-auth-save').disabled = false
  } catch (problem) {
    showError(error, problem)
    retry.hidden = false
  } finally {
    loadingPanelAuth = false
  }
}

function initPanelAuth() {
  const form = $('#panel-auth-form')
  const save = $('#panel-auth-save')
  const error = $('#panel-auth-error')
  const feedback = $('#panel-auth-feedback')
  $('#panel-auth-retry').onclick = loadPanelAuth
  initApiTokenForm()
  form.oninput = event => {
    error.hidden = feedback.hidden = true
    if (event.target.matches('[name=enabled]')) renderPanelAuthWarning()
    renderPanelTokenConfirmation()
  }
  form.onsubmit = async event => {
    event.preventDefault()
    if (save.disabled) return
    const groups = [...form.querySelectorAll('[data-panel-method]')]
    const body = Object.fromEntries(groups.map(group => [group.dataset.panelMethod, {
      enabled: group.querySelector('[name=enabled]').checked,
      secret: group.querySelector('[name=secret]')?.value,
      username: group.querySelector('[name=username]')?.value
    }]))
    const proof = $('#panel-current-api-token')
    if (!$('#panel-token-confirmation').hidden) body.currentApiToken = proof.value
    proof.value = ''
    error.hidden = feedback.hidden = true
    save.disabled = true
    for (const group of groups) group.disabled = true
    try {
      const { changed } = await (await request('/auth/settings', 'PUT', body)).json()
      if (changed) {
        form.reset()
        leavePanel('/settings#panel-auth-title')
        return
      }
      feedback.textContent = tr('settingsSaved')
      feedback.hidden = false
    } catch (problem) {
      showError(error, problem)
    } finally {
      for (const group of groups) group.disabled = false
      save.disabled = false
    }
  }
}

function initPanel() {
  $('.settings-shortcuts').onclick = event => {
    const link = event.target.closest('a')
    if (!link || event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    event.preventDefault()
    if (location.hash !== link.hash) history.pushState(null, '', link.hash)
    focusSettingsSection()
  }
  i18n.initLanguage($('#language'))
  initPanelAuth()
  const autoLoadMedia = $('#chat-auto-load-media')
  const mediaPreference = 'whatsapp.chat.autoLoadMedia'
  try { autoLoadMedia.checked = localStorage.getItem(mediaPreference) === 'true' } catch {}
  autoLoadMedia.onchange = () => {
    try { localStorage.setItem(mediaPreference, String(autoLoadMedia.checked)) } catch {}
  }
  initChatWebhook()
  initWebhookQueue()
  const custom = $('#send-window').cloneNode(true)
  custom.id = 'channel-send-window'
  custom.querySelector('legend').textContent = 'Janela de envio'
  for (const field of custom.querySelectorAll('[id]')) field.id = 'channel-' + field.id
  for (const field of custom.querySelectorAll('[aria-describedby]')) {
    field.setAttribute('aria-describedby', 'channel-' + field.getAttribute('aria-describedby'))
  }
  custom.setAttribute('aria-describedby', 'channel-send-window-hint')
  custom.querySelector('.check').lastChild.textContent = ' Definir janela de envio personalizada'
  custom.querySelector('p').textContent = 'O envio só ocorre quando a janela global e a do canal estão abertas. Se uma delas fechar, as mensagens ainda não enviadas ficam pendentes na fila. O envio é retomado automaticamente quando ambas voltam a estar abertas.'
  const globalSummary = element('small', '')
  globalSummary.id = 'global-summary'
  const conflict = element('small', '', 'field-error')
  conflict.id = 'window-conflict'
  conflict.setAttribute('role', 'status')
  custom.querySelector('legend').after(globalSummary)
  custom.append(conflict)
  $('#edit-error').before(custom)
  custom.oninput = () => {
    syncWindowInputs('channel-')
    markWindowInvalid([], 'channel-')
    $('#edit-error').hidden = true
  }
  i18n.bind($('#panel'))
  applyPhoneLocale()
  initSearchFields()
  initChannels()
  initBlocks()
  initHistory()
  initSendControls()
  $('#storage-refresh').onclick = loadStorage
  $('#diagnostics').ontoggle = loadDiagnostics
  $('#activity-retry').onclick = () => {
    if (online) return loadActivity()
    clearTimeout(timer)
    void poll(++generation)
  }
  initSchedules()
  initEditor()
  void localizeEmojis()
  initLibrary()
  initTargetPicker()
  $('#batch-clear').onclick = () => {
    const activeTab = document.querySelector('#panel .tabs [role=tab][aria-selected="true"]')
    clearSelection()
    setTimeout(() => activeTab?.focus(), 0)
  }
  $('#batch-review').onclick = reviewSelection
  $('#batch-toggle').onclick = () => {
    batchExpanded = $('#batch-toggle').getAttribute('aria-expanded') !== 'true'
    syncBatchList()
  }
  initSelectAll()
  if (window.ResizeObserver) {
    selectionObserver = new ResizeObserver(syncStickyOffset)
    selectionObserver.observe($('#selection-bar'))
    selectionObserver.observe($('#favorite-error'))
  }
  syncStickyOffset()
  $('#queues-refresh').onclick = () => loadQueues(true)
  $('#queues-history').onclick = () => {
    $('#history-tab').click()
    $('#history-tab').focus()
  }
  initTabs($('#panel .tabs'), tab => {
    historyActionRevision++
    if (tab.id === 'queues-tab') void loadQueues(true)
    if (online && tab.id === 'people-tab' && (directory.contacts.error || Date.now() >= directory.contacts.next)) void loadContacts()
    if (online && tab.id === 'groups-tab' && directory.groups.error) void loadGroups()
    if (tab.id === 'channels-tab' && online) void loadChannels()
    if (tab.id === 'blocks-tab' && online) {
      renderBlocks()
      void loadBlocks()
    }
    if (tab.id === 'schedules-tab') refreshSchedules(0)
    else stopScheduleCountdown()
    if (tab.id === 'history-tab') void loadHistory()
    else stopHistory()
  })
  $('#contact-filter').oninput = renderContacts
  $('#contact-reload').onclick = loadContacts
  $('#new-message').onclick = () => openComposer()
  $('#cancel').onclick = () => closeComposer()
  $('#composer-close').onclick = () => { if (!sending) closeComposer() }
  $('#draft-resume').onclick = resumeDraft
  $('#draft-discard').onclick = clearSavedDraft
  $('#composer-expand').onclick = () => {
    if (sending || !$('#composer').open) return
    closeEmojiPicker()
    navigate('/compose', templateDraft ? { templateEditor: true } : null)
  }
  $('#compose-back').onclick = () => { if (!sending) closeComposer({ preserveDraft: true }) }
  $('#schedule').addEventListener('schedule-toggle', () => updateComposer(true))
  $('#composer').onclose = () => {
    if (!$('#composer').open) {
      $('#schedule').close()
      clearTimeout(scheduleExpiryTimer)
      acceptedPending = null
      scheduleDraft = null
      if (!sending) submission = null
      setImages([])
    }
    updateDraftRecovery()
    $('#composer .send-success')?.remove()
    if (online && !sending && !templateDraft && draftSession === sessionId) void recoverAttempt()
  }
  $('#new-message-after').onclick = () => {
    if (sending) return
    $('#composer').removeAttribute('data-completed')
    $('#receipt-actions').hidden = true
    closeComposer()
    openComposer()
  }
  $('#go-schedules').onclick = () => {
    if (sending) return
    closeComposer()
    if (location.pathname !== '/') navigate('/')
    selectTab($('#schedules-tab'))
    void loadSchedules()
  }
  $('#composer').oncancel = event => {
    if (!$('#emoji-panel').hidden) {
      event.preventDefault()
      closeEmojiPicker()
      $('#message').focus()
      return
    }
    if (sending) return event.preventDefault()
    if (location.pathname === '/compose') {
      event.preventDefault()
      closeComposer({ preserveDraft: true })
    }
  }
  let messageEdit
  $('#message').onbeforeinput = ({ target }) => {
    messageEdit = { text: target.value, start: target.selectionStart, end: target.selectionEnd }
  }
  $('#message-form').oninput = event => {
    if (event.target === $('#preview-to') || event.target === $('#emoji-search') || event.target === $('#image-input')) return
    clearCompletedState()
    $('#send-error').hidden = true
    if (event.target === $('#target-search') && $('#recovery').hidden) $('#receipt').textContent = ''
    if (event.target === $('#message')) {
      // Tal como a API, contamos cada ponto de código Unicode uma vez.
      const field = event.target
      const edit = messageEdit
      messageEdit = null
      const chars = Array.from(field.value)
      if (chars.length > messageLimit && !hasPlaceholders(field.value)) {
        // Limitar apenas a inserção, mantendo o texto à direita do cursor.
        const prefix = edit?.text.slice(0, edit.start) ?? ''
        const suffix = edit?.text.slice(edit.end) ?? ''
        const available = messageLimit - Array.from(prefix + suffix).length
        if (available >= 0 && field.value.startsWith(prefix) && field.value.endsWith(suffix)) {
          const insertion = field.value.slice(prefix.length, field.value.length - suffix.length)
          const kept = Array.from(insertion).slice(0, available).join('')
          field.value = prefix + kept + suffix
          const cursor = prefix.length + kept.length
          field.setSelectionRange(cursor, cursor)
          showError($('#send-error'), new Error(tr('theTextWasLimitedTo4096Characters')))
        } else {
          // Um placeholder incompleto pode exceder temporariamente o limite.
          showError($('#send-error'), new Error(tr('maximumOf4096Characters')))
        }
      }
    }
    updateComposer()
  }
  $('#message-form').onsubmit = sendMessage
  $('#filter').oninput = renderGroups
  $('#reload').onclick = loadGroups
  $('#settings').onclick = event => {
    event.preventDefault()
    navigate('/settings')
  }
  $('#settings-back').onclick = () => navigate(location.pathname === webhookQueuePage ? '/settings#chat-settings-title' : '/')
  $('#clear-history').onclick = clearHistory
  $('#factory-reset').onclick = () => resetInstallation('factory')
  $('#storage-clear').onclick = () => resetInstallation('storage')
  $('#logout').onclick = async () => {
    const current = session
    const details = element('div', '', 'confirmation-details')
    details.append(element('p', tr('disconnectInterruptsPendingSends')),
      element('p', tr('checkResultsForSendsAlreadyStarted')))
    const confirmed = await askConfirmation(tr('disconnectThisAccount'),
      tr('theLocalSessionWillBeDeletedScan'), tr('disconnect'), false, details)
    if (!confirmed || current !== session || $('#settings-page').hidden || $('#logout').hidden) return
    clearTimeout(timer)
    ++generation
    $('#logout').disabled = true
    clearRecipients()
    try {
      const result = await (await request('/api/logout', 'POST')).json()
      if (location.pathname === '/settings') history.replaceState(null, '', '/')
      if (!result.remoteLogoutRequested) {
        showNotice(new Error(tr('localSessionRemovedCheckLinkedDevicesOn')))
      }
    } catch (error) {
      showNotice(error)
    } finally {
      $('#logout').disabled = false
      void render()
    }
  }
}

const selection = new Map()
let batchDraft
let scheduleDraft = null
let selectionVersion = 0
const selectAllControls = {
  person: '#contacts-select-all',
  group: '#groups-select-all',
  channel: '#channels-select-all'
}
const visibleSelectionItems = { person: [], group: [], channel: [] }

function syncSelectAll(mode) {
  const input = $(selectAllControls[mode])
  if (!input) return
  const items = visibleSelectionItems[mode]
  const candidates = items.filter(item => !blocks.has(item.id) && (!item.disabled || selection.has(item.id)))
  const selected = candidates.filter(item => selection.has(item.id)).length
  input.disabled = !candidates.length
  input.checked = candidates.length > 0 && selected === candidates.length
  input.indeterminate = selected > 0 && selected < candidates.length
}

function rememberSelectionFocus(list) {
  const box = list.querySelector('.select-target:focus')
  return () => {
    if (box) list.querySelector('.select-target[value="' + CSS.escape(box.value) + '"]')?.focus({ preventScroll: true })
  }
}

function setVisibleSelectionItems(mode, items) {
  visibleSelectionItems[mode] = items
  syncSelectAll(mode)
}

function syncSelectionControls() {
  for (const box of document.querySelectorAll('.select-target')) {
    box.checked = !blocks.has(box.value) && selection.has(box.value)
    box.disabled = box.dataset.disabled === 'true' && !box.checked
  }
  for (const mode of Object.keys(selectAllControls)) syncSelectAll(mode)
}

function initSelectAll() {
  for (const [mode, selector] of Object.entries(selectAllControls)) {
    const input = $(selector)
    if (!input) continue
    input.onchange = () => {
      const items = visibleSelectionItems[mode]
      if (input.checked) {
        for (const item of items) {
          if (!item.disabled && !selection.has(item.id)) selection.set(item.id, item)
        }
      } else {
        for (const item of items) selection.delete(item.id)
      }
      renderSelection()
    }
  }
}

const favoriteKey = (type, id) => type + ':' + id
let favorites = new Set()
let favoritesReady = false
let loadingFavorites
const savingFavorites = new Set()

function iconFor(symbol) {
  const icon = $('#send-link svg').cloneNode(true)
  icon.querySelector('use').setAttribute('href', '#' + symbol)
  return icon
}

function syncFavorite(button) {
  const key = button.dataset.key
  const active = favorites.has(key)
  button.setAttribute('aria-pressed', String(active))
  button.title = active ? tr('removeFromFavorites') : tr('addToFavorites')
  button.disabled = !favoritesReady
  button.setAttribute('aria-disabled', String(savingFavorites.has(key)))
}

let favoriteNames = new Intl.Collator(i18n.locale, { sensitivity: 'base' })

function favoritesFirst(items, type) {
  const preferred = []
  const others = []
  for (const item of items) {
    const key = favoriteKey(type ?? item.mode, item.phone ?? item.id)
    if (favorites.has(key)) preferred.push(item)
    else others.push(item)
  }
  const byName = (a, b) => favoriteNames.compare(a.name, b.name)
  preferred.sort(byName)
  // The API already orders people and groups in Portuguese. Channels stay in update order.
  if (i18n.locale !== 'pt-PT' && (type === 'person' || type === 'group')) others.sort(byName)
  return { ordered: preferred.concat(others), count: preferred.length }
}

function refreshDirectories(type) {
  if ((!type || type === 'person') && contacts.length) renderContacts()
  if ((!type || type === 'group') && groups.length) renderGroups()
  if ((!type || type === 'channel') && channels.length) renderChannels()
  refreshTargetOptions()
}

async function loadFavorites() {
  if (loadingFavorites === favorites) return
  const current = loadingFavorites = favorites
  const errorBox = $('#favorite-error')
  errorBox.hidden = true
  try {
    const data = await (await request('/api/favorites')).json()
    if (current !== favorites) return
    for (const { type, id } of data) favorites.add(favoriteKey(type, id))
    favoritesReady = true
    window.WhatsAppChat?.refreshFavorites()
    if (favorites.size) refreshDirectories()
    else {
      document.querySelectorAll('.favorite').forEach(syncFavorite)
      refreshTargetOptions()
    }
  } catch (error) {
    if (current !== favorites) return
    showError(errorBox, error)
    const retry = element('button', tr('reloadFavorites'), 'plain')
    retry.onclick = loadFavorites
    errorBox.append(retry)
  } finally {
    if (loadingFavorites === current) loadingFavorites = null
  }
}

const chatFavorites = {
  load(id) {
    // A rota /chat consulta a sua própria sessão e suspende o poll do painel.
    changeSession(id)
    if (!favoritesReady) void loadFavorites()
  },
  get(session, type, id) {
    if (!id || session !== sessionId || !favoritesReady) return null
    const key = favoriteKey(type, id)
    return {
      active: favorites.has(key),
      saving: savingFavorites.has(key),
      toggle: () => session === sessionId && toggleFavorite(type, id, true)
    }
  },
  update(session, { type, id, favorite }) {
    const key = favoriteKey(type, id)
    if (session !== sessionId || savingFavorites.has(key) || favorites.has(key) === favorite) return
    if (favorite) favorites.add(key)
    else favorites.delete(key)
    refreshDirectories(type)
    window.WhatsAppChat.refreshFavorites()
  }
}

async function toggleFavorite(type, id, fromChat = false) {
  const key = favoriteKey(type, id)
  if (!favoritesReady || savingFavorites.has(key)) return
  const current = favorites
  const favorite = !favorites.has(key)
  const focused = document.activeElement?.matches?.('.favorite') && document.activeElement.dataset.key === key
  savingFavorites.add(key)
  if (favorite) favorites.add(key)
  else favorites.delete(key)
  $('#favorite-error').hidden = true
  refreshDirectories(type)
  const updated = document.querySelector('.favorite[data-key="' + CSS.escape(key) + '"]')
  if (focused && updated) updated.focus()
  let restoreAfterError = false
  prepareActionSound()
  try {
    await request('/api/favorites', 'PUT', { type, id, favorite })
    if (current === favorites) notifyActionSuccess()
  } catch (error) {
    if (current !== favorites) return
    const active = document.activeElement
    restoreAfterError = active?.matches?.('.favorite') && active.dataset.key === key
    if (favorite) favorites.delete(key)
    else favorites.add(key)
    refreshDirectories(type)
    if (fromChat) throw error
    showError($('#favorite-error'), error)
  } finally {
    if (current === favorites) {
      savingFavorites.delete(key)
      window.WhatsAppChat?.refreshFavorites()
      const button = document.querySelector('.favorite[data-key="' + CSS.escape(key) + '"]')
      if (button) {
        syncFavorite(button)
        if (restoreAfterError) button.focus()
      }
    }
  }
}

// Telefones, IDs de grupo e UUIDs de canal têm formatos distintos.
let blocks = new Map()
let blocksReady = false
let blocksVersion = 0
let blocksRead = 0

const blockSelections = { 'block-options': new Map(), blocks: new Map() }
let savingBlocks = false

function syncBlockSelection(key) {
  const selected = blockSelections[key]
  const boxes = $('#' + key).querySelectorAll('input')
  const all = $('#' + key + '-all')
  let checked = 0
  for (const box of boxes) {
    box.checked = selected.has(box.value)
    if (box.checked) checked++
  }
  all.disabled = !boxes.length
  all.checked = !!boxes.length && checked === boxes.length
  all.indeterminate = !!checked && checked < boxes.length
  $('#' + key + '-bar').hidden = !boxes.length && !selected.size
  const apply = $('#' + key + '-apply')
  apply.hidden = $('#' + key + '-clear').hidden = !selected.size
  apply.textContent = tr(key === 'blocks' ? 'unblock' : 'block') + ' (' + i18n.number(selected.size) + ')'
}

function initBlocks() {
  for (const [key, selected] of Object.entries(blockSelections)) {
    $('#' + key + '-all').onchange = event => {
      for (const box of $('#' + key).querySelectorAll('input')) {
        if (event.target.checked) selected.set(box.value, box.recipient)
        else selected.delete(box.value)
      }
      syncBlockSelection(key)
    }
    $('#' + key + '-clear').onclick = () => {
      selected.clear()
      syncBlockSelection(key)
    }
    $('#' + key + '-apply').onclick = () => changeBlocks([...selected.values()], key === 'block-options')
  }
  $('#person-block-filter').onchange = renderContacts
  $('#group-block-filter').onchange = renderGroups
  $('#channel-block-filter').onchange = renderChannels
  $('#block-search').oninput = $('#block-type').onchange = renderBlocks
  $('#block-target').oninput = renderBlockOptions
  $('#new-block').onclick = () => {
    toggleBlockPicker($('#block-picker').hidden)
    if (!$('#block-picker').hidden) {
      $('#block-target').focus()
      if (!channelsLoaded) void loadChannels()
    }
  }
}

function toggleBlockPicker(open) {
  blockSelections['block-options'].clear()
  $('#block-picker').hidden = !open
  $('#new-block').setAttribute('aria-expanded', String(open))
  $('#new-block').firstElementChild.hidden = open
  $('#new-block').lastElementChild.hidden = !open
  $('#block-target').value = ''
  renderBlockOptions()
}

function matchesBlockFilter(mode, id) {
  const filter = $('#' + mode + '-block-filter').value
  return !filter || blocks.has(id) === (filter === 'blocked')
}

function blockBadge() {
  const badge = element('span', tr('blockedLabel'), 'block-badge')
  badge.prepend(iconFor('blocked-icon'))
  return badge
}

function blockLabel({ type, id, name }) {
  if (type !== 'person') return name || id
  return name ? name + ' (+' + id + ')' : '+' + id
}

function blockReason(entry) {
  return tr({ person: 'recipientBlocked', group: 'groupBlocked', channel: 'channelBlocked' }[entry.type],
    { name: blockLabel(entry) })
}

function blockButton(type, id, name) {
  const blocked = blocks.has(id)
  const action = tr(blocked ? 'unblock' : 'block')
  const button = element('button', '', 'plain block-action')
  button.type = 'button'
  button.title = action
  button.disabled = !blocksReady
  button.setAttribute('aria-label', action + ' · ' + (name || id))
  button.append(iconFor(blocked ? 'unlock' : 'blocked-icon'), element('span', action))
  button.onclick = () => changeBlocks([{ type, id, name }], !blocked)
  return button
}

async function changeBlocks(entries, blocked) {
  if (!entries.length || savingBlocks || !blocksReady) return
  const current = session
  const batch = entries.length > 1
  const details = batch ? element('ul', '', 'block-review') : null
  if (details) {
    for (const entry of entries) {
      const address = entry.type !== 'person' && entry.name ? ' · ' + entry.id : ''
      details.append(element('li', historyModes()[entry.type] + ' · ' + blockLabel(entry) + address))
    }
  }
  const action = tr(blocked ? 'block' : 'unblock')
  const name = batch ? i18n.plural('recipient', entries.length) : blockLabel(entries[0])
  const confirmed = await askConfirmation(action,
    tr(blocked ? 'confirmBlock' : 'confirmUnblock', { name }), action, true, details)
  if (!confirmed || !online || current !== session || savingBlocks) return
  const recipients = entries.map(({ type, id }) => ({ type, id }))
  savingBlocks = true
  $('#block-list').inert = true
  try {
    if (batch) await request('/api/blocks/batch', 'PUT', { recipients, blocked })
    else await request('/api/blocks', 'PUT', { ...recipients[0], blocked })
    if (current !== session || !online) return
    const blockedAt = new Date().toISOString()
    for (const entry of entries) {
      if (blocked) blocks.set(entry.id, { ...entry, blockedAt })
      else blocks.delete(entry.id)
    }
    if (blocked && selection.size === 1 && entries.some(item => selection.has(item.id))) clearSelection()
    if (blocked && !$('#block-picker').hidden) {
      const picked = blockSelections['block-options']
      for (const { id } of entries) picked.delete(id)
      if (!picked.size) toggleBlockPicker(false)
    }
    $('#block-search').value = $('#block-type').value = ''
    refreshBlocks()
    notifyActionSuccess()
    void loadActivity()
  } catch (error) {
    if (current === session && online) showNotice(error)
  } finally {
    if (current === session) {
      savingBlocks = false
      $('#block-list').inert = false
      if (online) void loadBlocks()
    }
  }
}

function blockRow(type, id, name, date) {
  const row = element('li', '', 'row')
  const info = element('div', '')
  const key = date ? 'blocks' : 'block-options'
  const selected = blockSelections[key]
  const area = element('label', '', 'select-area')
  const box = document.createElement('input')
  box.type = 'checkbox'
  box.value = id
  box.recipient = { type, id, name }
  box.setAttribute('aria-label', tr('select') + blockLabel(box.recipient))
  box.onchange = () => {
    if (box.checked) selected.set(id, box.recipient)
    else selected.delete(id)
    syncBlockSelection(key)
  }
  area.append(box)
  info.append(area)
  const address = type === 'person' ? '+' + id : id
  if (type !== 'channel' && (name || date)) {
    info.append(directoryAvatar(type, id, name || address))
  } else {
    const icon = iconFor(symbols[type])
    icon.classList.add('block-type-icon')
    icon.setAttribute('aria-hidden', 'true')
    info.append(icon)
  }
  if (!date) {
    box.setAttribute('aria-label', tr('select') + historyModes()[type] + ' · ' + blockLabel(box.recipient))
  }
  info.append(element('strong', name || address))
  if (name) info.append(element('code', address))
  if (date) info.append(element('small', historyModes()[type] + ' · ' + queueTime(date)))
  row.append(info, blockButton(type, id, name))
  return row
}

function renderBlockOptions() {
  const list = $('#block-options')
  unobserveDirectoryPhotos(list)
  list.replaceChildren()
  if ($('#block-picker').hidden) return
  const query = $('#block-target').value
  const matches = targetMatcher(query)
  const options = new Map()
  for (const id of phoneInput(query).choices) options.set(id, { mode: 'person', id })
  for (const item of availableTargets()) {
    if (matches(item.name, item.id) || options.has(item.id)) options.set(item.id, item)
  }
  const candidates = [...options.values()].filter(item => !blocks.has(item.id))
  const { ordered, count } = favoritesFirst(candidates)
  const categories = { favorites: [], channels: [], groups: [], people: [] }
  const category = { person: 'people', group: 'groups', channel: 'channels' }
  for (const [index, item] of ordered.entries()) {
    categories[index < count ? 'favorites' : category[item.mode]].push(item)
  }
  for (const [key, items] of Object.entries(categories)) {
    if (!items.length) continue
    const section = element('section', '')
    const title = element('h3', tr(key))
    title.id = 'block-heading-' + key
    section.setAttribute('aria-labelledby', title.id)
    if (key === 'favorites') title.prepend(iconFor('star'))
    const rows = element('ul', '')
    for (const { mode, id, name } of items) rows.append(blockRow(mode, id, name))
    section.append(title, rows)
    list.append(section)
  }
  syncBlockSelection('block-options')
  $('#block-options-empty').hidden = !!list.childElementCount
}

function renderBlocks() {
  $('#new-block').disabled = !blocksReady
  $('#block-count').textContent = blocksReady ? '(' + i18n.number(blocks.size) + ')' : ''
  const filter = $('#block-type').value
  const matches = targetMatcher($('#block-search').value)
  const list = $('#blocks')
  unobserveDirectoryPhotos(list)
  list.replaceChildren()
  if (blocks.size) {
    const names = historyNames()
    for (const channel of channels) names.set(channel.id, channel.name)
    for (const entry of blocks.values()) {
      const { id, type, blockedAt } = entry
      const name = names.get(id) || entry.name
      if ((!filter || type === filter) && matches(name || '', id)) list.append(blockRow(type, id, name, blockedAt))
    }
  }
  syncBlockSelection('blocks')
  $('#block-empty').hidden = !!list.childElementCount || !blocksReady
  renderBlockOptions()
}

function refreshBlocks() {
  for (const id of blockSelections.blocks.keys()) if (!blocks.has(id)) blockSelections.blocks.delete(id)
  for (const id of blockSelections['block-options'].keys()) if (blocks.has(id)) blockSelections['block-options'].delete(id)
  if (selection.size) {
    if ([...selection.keys()].some(id => blocks.has(id))) batchExpanded = true
    renderSelection(false)
  }
  if ($('#edit-error .retry-blocks')) $('#edit-error').hidden = true
  renderBlocks()
  for (const row of $('#schedule-items').children) updateScheduleWarning(row)
  refreshDirectories()
  renderChoices()
  if ($('#composer').open) {
    if (targetChannel?.members) syncChannelRecipients(targetChannel)
    updateComposer(!targetChannel?.recipients)
  }
}

async function loadBlocks() {
  const version = ++blocksVersion
  blocksRead = Date.now()
  const errorBox = $('#block-error')
  try {
    const data = await (await request('/api/blocks')).json()
    if (version !== blocksVersion) return
    errorBox.hidden = true
    const changed = !blocksReady || blocks.size !== data.length ||
      data.some(entry => blocks.get(entry.id)?.blockedAt !== entry.blockedAt)
    blocks = new Map(data.map(entry => [entry.id, entry]))
    blocksReady = true
    if (changed) refreshBlocks()
    else if (!$('#block-list').hidden) renderBlocks()
  } catch (error) {
    if (version !== blocksVersion) return
    showError(errorBox, error)
    const retry = element('button', tr('refresh'), 'plain')
    retry.onclick = loadBlocks
    errorBox.append(' ', retry)
  }
}

function directoryAvatar(mode, id, name) {
  const avatar = element('span', '', 'chat-avatar')
  directoryPhotos.setAvatar(avatar, name, mode === 'person' ? id + '@s.whatsapp.net' : id, mode)
  return avatar
}

function unobserveDirectoryPhotos(list) {
  for (const avatar of list.querySelectorAll('.chat-avatar')) directoryPhotos.avatarObserver.unobserve(avatar)
}

function addSelection(info, mode, target) {
  const { name } = target
  const id = mode === 'person' ? target.phone : target.id
  const disabled = !blocksReady || blocks.has(id) || (mode === 'group' && !target.canSend)
  if (blocks.has(id)) info.append(blockBadge())
  const item = { id, mode, name, disabled, channel: mode === 'channel' ? target : undefined }
  const box = document.createElement('input')
  box.className = 'select-target'
  box.type = 'checkbox'
  box.value = id
  box.checked = !blocks.has(id) && selection.has(id)
  box.disabled = disabled && !box.checked
  box.dataset.disabled = String(disabled)
  box.setAttribute('aria-label', tr('select') + name + (mode === 'channel' ? '' : ' · ' + id))
  box.onchange = () => {
    if (box.checked) selection.set(id, item)
    else selection.delete(id)
    box.disabled = disabled && !box.checked
    renderSelection()
  }
  info.classList.add('selectable')
  const selectArea = element('label', '', 'select-area')
  selectArea.append(box)
  const star = element('button', '', 'favorite')
  star.type = 'button'
  star.dataset.key = favoriteKey(mode, id)
  star.setAttribute('aria-label', tr('favorite') + name)
  star.append(iconFor('star'))
  star.onclick = () => toggleFavorite(mode, id)
  syncFavorite(star)
  info.prepend(selectArea, star)
  if (mode !== 'channel') star.after(directoryAvatar(mode, id, name))
  return item
}

let batchExpanded = null
let selectionObserver

function syncStickyOffset() {
  const bar = $('#selection-bar')
  const error = $('#favorite-error')
  const barOffset = bar && !bar.hidden ? Math.ceil(bar.getBoundingClientRect().height) + 16 : 0
  const errorOffset = error && !error.hidden ? Math.ceil(error.getBoundingClientRect().height) + 12 : 0
  document.documentElement.style.setProperty('--selection-offset', barOffset + 'px')
  document.documentElement.style.setProperty('--sticky-offset', errorOffset + 'px')
}

function syncBatchList() {
  const expanded = batchExpanded ?? !!$('#batch-list .selection-warning')
  $('#batch-toggle').setAttribute('aria-expanded', String(expanded))
  $('#batch-list').hidden = !expanded
  syncStickyOffset()
}

function renderSelection(changed = true) {
  if (changed) ++selectionVersion
  const hasSelection = !!selection.size
  $('#selection-bar').hidden = !hasSelection
  syncStickyOffset()
  if (!hasSelection) batchExpanded = null
  $('#batch-count').textContent = tr('selected') + i18n.number(selection.size) + ')'
  $('#batch-list').replaceChildren()
  for (const [index, [id, item]] of [...selection].entries()) {
    const chip = element('button', historyModes()[item.mode] + ' · ' + item.name + ' ×', 'plain')
    const remove = tr('removeSelection', { name: item.name })
    const warning = blocks.has(id) ? blockReason(blocks.get(id)) : item.warning && tr(item.warning)
    if (warning) {
      chip.classList.add('selection-warning')
      chip.prepend('⚠ ')
      chip.title = warning
    }
    chip.setAttribute('aria-label', warning ? warning + ' ' + remove : remove)
    chip.onclick = () => {
      selection.delete(id)
      for (const box of document.querySelectorAll('.select-target:checked')) {
        if (box.value === id) box.checked = false
      }
      renderSelection()
      const chips = [...$('#batch-list').children]
      const next = chips[Math.min(index, chips.length - 1)]
        ?? document.querySelector('#panel .tabs [role=tab][aria-selected="true"]')
      next?.focus()
    }
    $('#batch-list').append(chip)
  }
  syncBatchList()
  syncSelectionControls()
}

function clearSelection() {
  selection.clear()
  for (const box of document.querySelectorAll('.select-target:checked')) box.checked = false
  renderSelection()
}

function batchPayload(targets) {
  const payload = { recipients: [], channelIds: [] }
  for (const [id, item] of targets) {
    if (item.mode === 'channel') payload.channelIds.push(id)
    else payload.recipients.push(id)
  }
  // A versão pertence ao momento da escolha, mesmo após atualizar a lista de canais.
  if (payload.channelIds.length) {
    payload.channelVersions = Object.fromEntries(payload.channelIds.map(id => [id, targets.get(id).channel.version]))
  }
  return payload
}

async function reviewSelection() {
  const current = session
  const version = selectionVersion
  const page = generation
  const isCurrent = () => current === session && page === generation && version === selectionVersion &&
    online && !document.querySelector('dialog[open]')
  const payload = batchPayload(selection)
  $('#batch-review').disabled = true
  try {
    const preview = await (await request('/api/messages/batch/preview', 'POST', payload)).json()
    if (!isCurrent()) return
    openComposer(null, null, null, { ...payload, targets: preview.recipients, skipped: preview.skipped, version: preview.version,
      total: preview.recipients.length, selectionVersion: version })
  } catch (error) {
    if (!isCurrent()) return
    if (error.errorKey === 'recipientBlocked') return showNotice(error)
    if (payload.channelIds.length && [404, 409].includes(error.status)) {
      batchExpanded = true
      syncBatchList()
      await loadChannels()
      if (!isCurrent()) return
      if ([...selection.values()].some(item => item.warning)) {
        return showNotice(new Error(tr('reselectChannels')))
      }
    }
    showNotice(error)
  } finally {
    if (session === current) $('#batch-review').disabled = !online
  }
}

function normalizeTargetSearch(value) {
  return String(value ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase(i18n.locale).trim()
}

function availableTargets() {
  return [
    ...contacts.map(person => ({
      mode: 'person', id: person.phone, name: person.name,
      detail: '+' + person.phone, disabled: false
    })),
    ...groups.map(group => ({
      mode: 'group', id: group.id, name: group.name,
      detail: group.canSend ? '' : tr('noPermission'), disabled: !group.canSend
    })),
    ...channels.map(channel => ({
      mode: 'channel', id: channel.id, name: channel.name,
      detail: i18n.plural('recipient', channel.total), disabled: false
    }))
  ]
}

function phoneInput(value) {
  const text = String(value ?? '').trim()
  if (!/^\+?[\d\s().-]+$/.test(text)) return { phone: null, choices: [] }
  const choices = phoneCandidates(text).filter(number => /^[1-9]\d{7,14}$/.test(number))
  return { phone: choices.length === 1 ? choices[0] : '', choices }
}

function typedRecipient() {
  return phoneInput($('#target-search').value).phone
}

function targetMatcher(query) {
  const term = normalizeTargetSearch(query)
  const digits = term.replace(/[+\s().-]/g, '')
  const numeric = /^\d+$/.test(digits)
  const international = numeric && digits.startsWith('00') ? digits.slice(2) : ''
  return (name, id) => !term || normalizeTargetSearch(name + ' ' + id).includes(term)
    || (numeric && id.includes(digits))
    || (!!international && /^\d+$/.test(id) && id.startsWith(international))
}

function filterTargets(query) {
  const matches = targetMatcher(query)
  return availableTargets().filter(item => !pickedTargets.has(item.id) && matches(item.name, item.id))
}

function closeTargetOptions() {
  const options = $('#target-options')
  const input = $('#target-search')
  if (!options || !input) return
  options.hidden = true
  options.replaceChildren()
  targetOptions = []
  targetActive = -1
  input.setAttribute('aria-expanded', 'false')
  input.removeAttribute('aria-activedescendant')
}

function setTargetActive(index) {
  targetActive = index
  for (const option of document.querySelectorAll('#target-options [role=option]')) {
    option.setAttribute('aria-selected', String(Number(option.dataset.index) === index))
  }
  const input = $('#target-search')
  const active = targetOptions[index]
  if (active) {
    input.setAttribute('aria-activedescendant', 'target-option-' + index)
    document.getElementById('target-option-' + index)?.scrollIntoView({ block: 'nearest' })
  } else {
    input.removeAttribute('aria-activedescendant')
  }
}

function moveTargetActive(delta) {
  if (!targetOptions.length) return
  let index = targetActive < 0 ? (delta > 0 ? -1 : targetOptions.length) : targetActive
  for (let step = 0; step < targetOptions.length; step++) {
    index = (index + delta + targetOptions.length) % targetOptions.length
    if (!targetOptions[index].disabled) {
      setTargetActive(index)
      return
    }
  }
}

function phoneLabel(value) {
  const phone = element('bdi', value)
  phone.dir = 'ltr'
  return phone
}

function renderTargetOptions(previous) {
  const input = $('#target-search')
  const options = $('#target-options')
  const { phone, choices } = phoneInput(input.value)
  targetOptions = filterTargets(input.value)
  const numbers = choices.filter(id => !pickedTargets.has(id)).map(id => {
    const exact = contacts.find(contact => contact.phone === id)
    return { mode: 'person', id, name: exact?.name ?? '+' + id, detail: exact ? '+' + id : '', typed: true }
  })
  if (numbers.length) targetOptions = numbers.concat(targetOptions.filter(item => item.mode !== 'person' || !choices.includes(item.id)))
  targetActive = -1
  options.replaceChildren()
  for (const item of targetOptions) {
    if (!blocksReady || blocks.has(item.id)) item.disabled = true
  }
  const { ordered, count } = favoritesFirst(targetOptions)
  targetOptions = ordered
  const heading = element('div', '⭐ ' + tr('favorites'), 'target-group')
  heading.setAttribute('role', 'presentation')
  options.append(heading)
  if (favoritesReady && !favorites.size) options.append(element('div', tr('noFavoritesYet'), 'target-empty'))
  let lastMode = ''
  for (const [index, item] of targetOptions.entries()) {
    const preferredItem = index < count
    const section = item.typed ? 'typed' : item.mode
    if (!preferredItem && section !== lastMode) {
      const heading = element('div', item.typed ? tr('useNumber') : targetGroupLabels()[item.mode], 'target-group')
      heading.setAttribute('role', 'presentation')
      options.append(heading)
      lastMode = section
    }
    const option = element('div', '', 'target-option')
    option.id = 'target-option-' + index
    option.dataset.index = String(index)
    option.setAttribute('role', 'option')
    option.setAttribute('aria-selected', 'false')
    if (item.disabled) option.setAttribute('aria-disabled', 'true')
    const name = element('span', '', 'target-name')
    if (preferredItem) name.prepend(iconFor(symbols[item.mode]))
    name.append(item.typed && !item.detail ? phoneLabel(item.name) : item.name)
    if (preferredItem) {
      option.setAttribute('aria-label', targetModeLabels()[item.mode] + ' · ' + item.name + ' ' + item.detail)
    }
    if (blocks.has(item.id)) name.append(blockBadge())
    option.append(name)
    if (item.detail) {
      const detail = element('span', '', 'target-detail')
      detail.append(item.mode === 'person' ? phoneLabel(item.detail) : item.detail)
      option.append(detail)
    }
    option.onmousedown = event => event.preventDefault()
    option.onclick = () => { if (!item.disabled) chooseTarget(item) }
    option.onmousemove = () => { if (!item.disabled && targetActive !== index) setTargetActive(index) }
    options.append(option)
  }
  if (!targetOptions.length) {
    const empty = contacts.length || groups.length || channels.length
      ? tr('noMatchingContactGroupOrChannel')
      : online ? tr('noContactsGroupsOrChannelsAvailable') : tr('waitForTheWhatsappConnection')
    const loading = directory.contacts.pending ? tr('loadingContacts')
      : directory.groups.pending ? tr('loadingGroups') : channelsLoading ? tr('loading') : ''
    const notice = element('div', loading || empty, 'target-empty')
    const error = directory.contacts.error || directory.groups.error || channelLoadError
    if (!loading && error) showError(notice, error)
    options.append(notice)
  }
  options.hidden = false
  input.setAttribute('aria-expanded', 'true')
  const selectable = previous && !(previous.typed && choices.length > 1)
    ? targetOptions.findIndex(item => !item.disabled && item.mode === previous.mode && item.id === previous.id)
    : targetOptions.findIndex(item => !item.disabled && (phone === null || (phone && item.typed)))
  if (selectable >= 0) setTargetActive(selectable)
  else input.removeAttribute('aria-activedescendant')
}

function openTargetOptions() {
  if (!$('#target-search') || $('#target-search').disabled) return
  if (online && !channelsLoaded && !channelsLoading && (!channelLoadError || $('#target-options').hidden)) void loadChannels()
  renderTargetOptions()
}

function refreshTargetOptions() {
  if ($('#composer').open && !$('#individual').hidden && !$('#target-options').hidden) {
    renderTargetOptions(targetOptions[targetActive])
  }
}

function resetTargetPicker() {
  pickerRevision++
  pickedTargets.clear()
  $('#picked-targets').replaceChildren()
  $('#target-search').placeholder = tr('nameOrPhoneNumber')
  $('#target-summary').textContent = ''
  $('#target-search').value = ''
  $('#target-clear').hidden = true
  closeTargetOptions()
}

function renderPickedTargets() {
  const names = new Map(contacts.map(contact => [contact.phone, contact.name]))
  const list = $('#picked-targets')
  list.replaceChildren()
  for (const item of pickedTargets.values()) {
    const person = item.mode === 'person'
    const kind = person && !names.has(item.id) ? 'number' : item.mode
    const name = person ? names.get(item.id) ?? '+' + item.id : item.name
    const detail = person ? (kind === 'person' ? '+' + item.id : '')
      : item.channel ? i18n.plural('recipient', targetChannel?.id === item.id ? targetChannel.total : item.channel.total) : item.detail
    const label = targetModeLabels()[kind] + ' · ' + name
    const chip = document.createElement('button')
    chip.type = 'button'
    const icon = iconFor(symbols[kind])
    chip.disabled = sending
    chip.title = label
    chip.setAttribute('aria-label', tr('remove') + label + (detail ? ' ' + detail : ''))
    chip.append(icon)
    const nameNode = element('span', '')
    nameNode.append(kind === 'number' ? phoneLabel(name) : name)
    chip.append(nameNode)
    if (detail) {
      const detailNode = element('small', '')
      detailNode.append(kind === 'person' ? phoneLabel(detail) : detail)
      chip.append(detailNode)
    }
    chip.append($('#send-link svg').cloneNode(true))
    chip.onclick = () => {
      pickedTargets.delete(item.id)
      syncPickedTargets()
      $('#target-search').focus()
    }
    list.append(chip)
  }
}

// Verificar a versão e as permissões antes de permitir o envio, mesmo sem placeholders.
function selectChannel(channel) {
  targetChannel = channel ? { ...channel } : null
  if (targetChannel) void loadChannelTargets(targetChannel)
}

function syncChannelRecipients(channel) {
  const members = channel.members
  const recipients = sendControls?.partialChannelSend ? members.filter(id => !blocks.has(id)) : members
  channel.recipients = recipients
  channel.skipped = members.length - recipients.length
  channel.total = recipients.length
  if (pickedTargets.has(channel.id)) renderPickedTargets()
  else $('#recipient code').textContent = i18n.plural('recipient', channel.total)
}

async function loadChannelTargets(channel) {
  try {
    const [detail] = await Promise.all([channelRequest('/' + channel.id), loadBlocks()])
    if (detail.version !== channel.version) channel.stale = true
    else channel.members = detail.recipients
  } catch (error) {
    channel.error = error
    if (error.status === 404) channel.stale = true
  }
  if (channel !== targetChannel || !$('#composer').open) return
  if (channel.members) syncChannelRecipients(channel)
  if (online && channel.stale) void loadChannels()
  updateComposer()
}

async function syncPickedTargets(expectedVersion) {
  const revision = ++pickerRevision
  const single = pickedTargets.size === 1 ? pickedTargets.values().next().value : null
  groupId = single?.mode === 'group' ? single.id : null
  selectChannel(single?.channel)
  batchDraft = null
  selectedPhone = single?.mode === 'person' ? single.id : null
  $('#target-search').value = ''
  $('#target-clear').hidden = pickedTargets.size < 2
  $('#target-search').placeholder = pickedTargets.size ? tr('addRecipient') : tr('nameOrPhoneNumber')
  closeTargetOptions()
  $('#send-error').hidden = true
  if ($('#recovery').hidden) $('#receipt').textContent = ''

  renderPickedTargets()
  const list = $('#picked-targets')
  list.scrollTop = list.scrollHeight
  const summary = $('#target-summary')
  const multiple = pickedTargets.size > 1
  summary.textContent = multiple ? tr('checkingRecipients') : ''
  updateComposer()
  if (!multiple) return
  const payload = batchPayload(pickedTargets)
  try {
    const preview = await (await request('/api/messages/batch/preview', 'POST', payload)).json()
    if (revision !== pickerRevision) return
    if (expectedVersion && preview.version !== expectedVersion) {
      summary.textContent = tr('theRecipientsChangedCloseAndReviewTheLabel')
      return
    }
    batchDraft = { ...payload, targets: preview.recipients, skipped: preview.skipped, version: preview.version }
    const total = preview.recipients.length
    summary.textContent = i18n.plural('destination', total)
  } catch (error) {
    if (revision !== pickerRevision) return
    if (online && (error.status === 409 || error.status === 404)) void loadChannels()
    summary.textContent = error.message + tr('reviewTheSelection')
  }
  updateComposer()
}

function chooseTarget(item) {
  if (sending || item.disabled || !$('#composer').open || pickedTargets.has(item.id)) return
  if (item.mode === 'channel') {
    item.channel = channels.find(entry => entry.id === item.id)
    if (!item.channel?.version) return
  }
  pickedTargets.set(item.id, item)
  syncPickedTargets()
}

function initTargetPicker() {
  const input = $('#target-search')
  const options = $('#target-options')
  input.onblur = closeTargetOptions
  input.onclick = () => { if (options.hidden) openTargetOptions() }
  input.oninput = openTargetOptions
  input.onkeydown = event => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      if (options.hidden) openTargetOptions()
      moveTargetActive(event.key === 'ArrowDown' ? 1 : -1)
    } else if (event.key === 'Enter') {
      event.preventDefault()
      if (options.hidden) {
        openTargetOptions()
        return
      }
      const item = targetOptions[targetActive]
      if (item && !item.disabled) chooseTarget(item)
    } else if (event.key === 'Escape') {
      if (options.hidden) return
      event.preventDefault()
      event.stopPropagation()
      closeTargetOptions()
    } else if (event.key === 'Tab') {
      closeTargetOptions()
    }
  }
  $('#target-clear').onmousedown = event => event.preventDefault()
  $('#target-clear').onclick = () => {
    pickedTargets.clear()
    syncPickedTargets()
    input.focus()
  }
  document.addEventListener('click', event => {
    if (options.hidden) return
    const path = event.composedPath()
    if (path.some(node => node instanceof Element && node.matches('.target-picker'))) return
    closeTargetOptions()
  })
}

function setComposerFullpage(full) {
  const composer = $('#composer')
  composer.toggleAttribute('data-fullpage', full)
  $('#composer-expand').hidden = full
  $('#compose-back').hidden = !full
  $('#compose-back').textContent = templateDraft ? '← ' + tr('back') : tr('backToDashboard')
  if (templateDraft && (isTemplatePage() || location.pathname === '/templates')) {
    document.title = (full ? $('#message-title').textContent : tr('messageTemplates')) + ' • WhatsApp API'
  }
}

function closeComposer({ preserveDraft = false } = {}) {
  const composer = $('#composer')
  if (composer.open && isTemplatePage()) {
    if (!preserveDraft) composer.close()
    history.back()
    return
  }
  if (preserveDraft && composer.open && !sending) captureDraft()
  if (!composer.open) { updateDraftRecovery(); return }
  if (location.pathname === '/compose') {
    history.replaceState(null, '', '/')
    lastRenderPath = '/'
    setComposerFullpage(false)
    document.title = 'WhatsApp API'
  }
  composer.close()
  updateDraftRecovery()
}

function captureDraft() {
  if (scheduleDraft) return
  if (messageUnlockTimer || $('#composer').hasAttribute('data-completed') || ($('#receipt').textContent && !$('#message').value && !attachedImages.length)) return
  const message = $('#message').value
  const search = $('#target-search').value
  const schedule = $('#schedule').value
  if (!attachedImages.length && !message.trim() && !search.trim() && !schedule && !pickedTargets.size && !batchDraft && !groupId && !selectedPhone && !targetChannel && !templateDraft) return
  if (sessionId && draftSession !== sessionId) return
  fullpageDraft = {
    session: sessionId,
    message,
    images: attachedImages,
    schedule: $('#schedule').draft,
    preview: $('#preview-to').hidden ? '' : $('#preview-to').value,
    group: groupId ? { id: groupId } : null,
    person: selectedPhone ? (contacts.find(item => item.phone === selectedPhone) ?? { phone: selectedPhone, name: '' }) : null,
    channel: targetChannel ? { ...targetChannel } : null,
    batch: batchDraft ? structuredClone(batchDraft) : null,
    template: templateDraft ? structuredClone(templateDraft) : null,
    picked: [...pickedTargets.values()].map(item => ({ ...item })),
    search
  }
}

function clearSavedDraft() {
  fullpageDraft = null
  updateDraftRecovery()
}

function updateDraftRecovery() {
  const banner = $('#draft-recovery')
  const visible = !!fullpageDraft && fullpageDraft.session === sessionId && $('#login').hidden
  banner.hidden = !visible || !online || location.pathname === '/compose' || location.pathname === '/settings' || $('#composer').open
  if (!visible) return
  $('#draft-recovery-info').textContent = tr('draftRecoveryInfo')
  $('#draft-resume').textContent = tr('resumeDraft')
  $('#draft-discard').textContent = tr('discardDraft')
  $('#draft-recovery-title').textContent = tr('draftNotSent')
}

async function resumeDraft() {
  const draft = fullpageDraft
  if (!draft || draft.session !== sessionId || !online || sending) return
  const page = generation
  const revision = pickerRevision
  const current = () => draft === fullpageDraft && page === generation && revision === pickerRevision &&
    online && !document.querySelector('dialog[open]')
  // As listas podem ainda não ter sido carregadas neste separador após uma reconexão.
  const resume = $('#draft-resume')
  resume.disabled = true
  const channelIds = draft.batch?.channelIds ?? []
  try {
    if (draft.channel || channelIds.length || draft.picked.some(item => item.mode === 'channel')) {
      await loadChannels()
      if (!current()) return
      if (channelLoadError) return showNotice(channelLoadError)
    }
    if (draft.group || draft.picked.some(item => item.mode === 'group')) {
      const state = directory.groups
      if (state.pending || state.error) await loadGroups()
      if (!current() || state !== directory.groups) return
      if (state.error) return showNotice(state.error)
    }
  } finally {
    resume.disabled = false
  }
  const group = draft.group && groups.find(item => item.id === draft.group.id && item.canSend)
  const person = draft.person && (contacts.find(item => item.phone === draft.person.phone) ?? draft.person)
  const channel = draft.channel && channels.find(item => item.id === draft.channel.id && item.version === draft.channel.version)
  const restored = new Map()
  for (const item of draft.picked) {
    if (item.mode === 'group') {
      const live = groups.find(entry => entry.id === item.id && entry.canSend)
      if (live) restored.set(item.id, { ...item, name: live.name })
    } else if (item.mode === 'channel') {
      const live = channels.find(entry => entry.id === item.id && entry.version === item.channel?.version)
      if (live) restored.set(item.id, { ...item, name: live.name, channel: live })
    } else restored.set(item.id, item)
  }
  // Uma seleção incompleta nunca deve ser convertida num envio para o subconjunto restante.
  const changed = (draft.group && !group) || (draft.channel && !channel) || restored.size !== draft.picked.length ||
    channelIds.some(id => !channels.some(item => item.id === id && item.version === draft.batch.channelVersions[id]))
  if (changed || draft.picked.length) openComposer()
  else openComposer(group, person, channel, draft.batch, draft.template)
  if (!$('#composer').open) return
  setImages(draft.images)
  $('#message').value = draft.message
  $('#schedule').draft = draft.schedule
  fullpageDraft = null
  if (changed) {
    showError($('#send-error'), new Error(tr('theRecipientsChangedCloseAndReviewTheLabel')))
  } else {
    if (draft.preview) $('#preview-to').dataset.restore = draft.preview
    for (const [id, item] of restored) pickedTargets.set(id, item)
    if (pickedTargets.size) void syncPickedTargets(draft.batch?.version)
    $('#target-search').value = draft.search
  }
  updateComposer()
  updateDraftRecovery()
  $('#message').focus()
}

function openComposer(group, person, channel, batch, template = null, prefill = null) {
  if (!online || sending || (group && !group.canSend)) return
  if (!sessionId || (channel && !channel.version) || (batch && !batch.version)) {
    return showNotice(new Error(tr('refreshRecipientsBeforeSending')))
  }
  $('#session-notice').hidden = true
  clearTimeout(messageUnlockTimer)
  messageUnlockTimer = undefined
  draftSession = sessionId
  scheduleDraft = prefill?.schedule ?? null
  $('#compose-hint').hidden = !!scheduleDraft
  $('#schedule-edit-hint').hidden = !scheduleDraft
  submission = null
  groupId = group?.id ?? null
  selectedPhone = person?.phone ?? null
  selectChannel(channel)
  batchDraft = batch
  $('#batch-targets').hidden = !batch
  if (batch) {
    const names = new Map(contacts.map(person => [person.phone, person.name]))
    for (const group of groups) names.set(group.id, group.name)
    $('#batch-targets').replaceChildren(...batch.targets.map(to => element('li', names.has(to) ? names.get(to) + ' · ' + to : to)))
  }
  const recipient = group || person || channel || batch
  $('#message-title').textContent = scheduleDraft ? tr('editSchedule') : recipient ? tr('sendMessage') : tr('newMessage')
  $('#recipient').hidden = !recipient
  $('#recipient strong').textContent = batch ? batch.name || tr('multipleSelection') : recipient?.name ?? ''
  const recipientCode = $('#recipient code')
  recipientCode.replaceChildren()
  if (!batch && !channel && !groupId && selectedPhone) {
    recipientCode.append(phoneLabel(selectedPhone))
  } else {
    recipientCode.textContent = batch ? i18n.plural('destination', batch.total) : channel ? i18n.plural('recipient', channel.total) : groupId ?? selectedPhone ?? ''
  }
  $('#individual').hidden = !!recipient || !!template
  if (!$('#individual').hidden && online) {
    if (directory.contacts.error || Date.now() >= directory.contacts.next) void loadContacts()
    if (directory.groups.error) void loadGroups()
  }
  $('#message-form').reset()
  templateDraft = template
  setImages(prefill?.images ?? [])
  $('#template-field').hidden = !template
  $('#template-name').value = template?.name ?? ''
  $('#message').value = template?.message ?? prefill?.message ?? ''
  $('#resend-warning').hidden = true
  $('#resend-warning').textContent = ''
  $('#preview-to').replaceChildren()
  delete $('#preview-to').dataset.restore
  $('#choose-template').hidden = $('#save-template').hidden = !!template
  $('#schedule-label').hidden = $('#schedule').hidden = !!template
  if (template) $('#message-title').textContent = template.id ? tr('editMessageTemplate') : tr('createMessageTemplate')
  resetTargetPicker()
  closeEmojiPicker()
  $('#emoji-search').value = ''
  renderEmojiTabs()
  renderEmojiList('')
  resetMessagePreview()
  $('#schedule').single = !!scheduleDraft
  $('#schedule').value = scheduleDraft?.scheduledAt ?? ''
  $('#composer').removeAttribute('data-completed')
  $('#receipt-actions').hidden = true
  $('#schedule').min = panelTime.localInput(Date.now() + 60000)
  $('#receipt').textContent = ''
  $('#send-error').hidden = true
  setComposerFullpage(location.pathname === '/compose')
  updateComposer()
  $('#composer').showModal()
  if (!template && (Date.now() - controlsRead > 10000)) void loadSendControls()
  updateDraftRecovery()
  if (!template && !scheduleDraft) void recoverAttempt()
  $(template ? '#template-name' : recipient || prefill ? '#message' : '#target-search').focus()
}

function composerTargets() {
  return batchDraft?.targets ?? targetChannel?.recipients
}

function previewDestination() {
  const targets = composerTargets()
  if (targets?.length > 1) return $('#preview-to').value || ''
  return targets?.[0] ?? groupId ?? selectedPhone ?? typedRecipient() ?? ''
}

function previewIsCurrent(message, preview = messagePreview) {
  return !!preview && preview.message === message && preview.locale === i18n.locale &&
    preview.destination === previewDestination() && preview.targets === composerTargets()
}

function resetMessagePreview() {
  messagePreview = null
}

let sendControls, controlsRead = 0, controlsVersion = 0, controlsBusy = false, limitsLoadFailed = false
let windowBaseline = null

const clockValue = /^([01][0-9]|2[0-3]):[0-5][0-9]$/

function channelSchedule(channel) {
  const win = channel.sendWindow
  if (!win?.enabled) return tr('globalWindow')
  const format = new Intl.DateTimeFormat(i18n.locale, { weekday: 'short', timeZone: 'UTC' })
  const days = win.days.map(day => format.format(new Date(Date.UTC(2024, 0, day))))
  const period = win.allDay ? tr('allDay') : windowIntervals(win).map(({ start, end }) => {
    const range = start + '–' + end
    return (document.documentElement.dir === 'rtl' ? '\u2066' + range + '\u2069' : range) +
      (end < start ? ' (' + tr('nextDay') + ')' : '')
  }).join(', ')
  return [days.join(', '), period, win.timeZone].join(' · ')
}

function updateWeekdayLabels() {
  const format = new Intl.DateTimeFormat(i18n.locale, { weekday: 'short', timeZone: 'UTC' })
  for (let day = 1; day <= 7; day++) {
    for (const label of document.querySelectorAll('[data-weekday="' + day + '"]')) {
      label.textContent = format.format(new Date(Date.UTC(2024, 0, day)))
    }
  }
}

function windowIntervals(win) {
  return win.intervals ?? [{ start: win.start, end: win.end }]
}

function timeRows(prefix) {
  return [...$('#' + prefix + 'send-window').querySelectorAll('.window-times')]
}

let timeTemplate

function writeIntervals(prefix, intervals) {
  const rows = timeRows(prefix)
  for (const extra of rows.splice(intervals.length)) extra.remove()
  const add = $('#' + prefix + 'send-window .add-interval')
  intervals.forEach(({ start, end }, i) => {
    if (!rows[i]) {
      const row = timeTemplate.cloneNode(true)
      for (const input of row.querySelectorAll('input')) {
        input.id = prefix + 'window-' + i + '-' + input.id.split('-').at(-1)
        input.setAttribute('aria-describedby', prefix + 'window-times-hint')
        initWindowTime(input)
      }
      add.before(row)
      labelTimeButtons(row)
      rows.push(row)
    }
    const [left, right] = rows[i].querySelectorAll('input')
    left.value = start
    right.value = end
    const remove = rows[i].querySelector('.remove-interval')
    remove.hidden = intervals.length === 1
    remove.onclick = () => {
      const remaining = windowIntervals(readWindow(prefix))
      remaining.splice(i, 1)
      writeIntervals(prefix, remaining)
      add.dispatchEvent(new Event('input', { bubbles: true }))
      timeRows(prefix)[Math.min(i, remaining.length - 1)].querySelector('input').focus()
    }
  })
  labelIntervals(prefix)
}

function labelIntervals(prefix) {
  timeRows(prefix).forEach((row, i) => {
    const labels = row.querySelectorAll('label')
    labels[0].firstChild.data = tr('startTime')
    labels[1].firstChild.data = tr('endTime')
    const remove = row.querySelector('.remove-interval')
    if (!remove.firstChild) remove.append(iconFor('trash'))
    remove.title = tr('remove').trim() + ' ' + i18n.number(i + 1)
    remove.setAttribute('aria-label', remove.title)
  })
}

function readWindow(prefix = '') {
  const intervals = timeRows(prefix).map(row => {
    const [start, end] = row.querySelectorAll('input')
    return { start: start.value, end: end.value }
  })
  const allDay = $('#' + prefix + 'window-allday').checked
  const days = [1, 2, 3, 4, 5, 6, 7].filter(day => $('#' + prefix + 'window-day-' + day).checked)
  let range
  if (allDay) {
    const candidate = { days: days.length ? days : [1], allDay: true, timeZone: 'UTC',
      ...(intervals.length === 1 ? intervals[0] : { intervals }) }
    range = intervals.length && !windowError(candidate)
      ? (intervals.length === 1 ? intervals[0] : { intervals })
      : { start: '00:00', end: '23:59' }
  } else {
    range = intervals.length === 1 ? intervals[0] : { intervals }
  }
  return {
    enabled: $('#' + prefix + 'window-enabled').checked,
    days,
    ...range,
    allDay,
    timeZone: $('#' + prefix + 'window-timezone').value.trim()
  }
}

function normalizeWindow(value) {
  return { ...value, days: [...new Set(value.days)].sort((a, b) => a - b) }
}

function sameWindow(a, b) {
  if (!a || !b) return false
  const left = windowIntervals(a)
  const right = windowIntervals(b)
  return a.enabled === b.enabled && left.length === right.length &&
    left.every(({ start, end }, i) => start === right[i].start && end === right[i].end) &&
    a.allDay === b.allDay && a.timeZone === b.timeZone && a.days.length === b.days.length &&
    a.days.every((day, index) => day === b.days[index])
}

function writeWindow(value, prefix = '') {
  const win = normalizeWindow(value)
  $('#' + prefix + 'window-enabled').checked = win.enabled
  for (let day = 1; day <= 7; day++) $('#' + prefix + 'window-day-' + day).checked = win.days.includes(day)
  writeIntervals(prefix, windowIntervals(win))
  $('#' + prefix + 'window-allday').checked = win.allDay
  $('#' + prefix + 'window-timezone').value = win.timeZone
}

function syncWindowInputs(prefix = '') {
  const ready = !!prefix || (!!sendControls && !controlsBusy)
  const enabled = $('#' + prefix + 'window-enabled').checked
  const allDay = $('#' + prefix + 'window-allday').checked
  if (enabled && allDay && timeRows(prefix).length === 1) {
    if (!clockValue.test($('#' + prefix + 'window-start').value)) $('#' + prefix + 'window-start').value = '00:00'
    if (!clockValue.test($('#' + prefix + 'window-end').value)) $('#' + prefix + 'window-end').value = '23:59'
  }
  $('#' + prefix + 'window-enabled').disabled = !ready
  for (let day = 1; day <= 7; day++) $('#' + prefix + 'window-day-' + day).disabled = !ready || !enabled
  $('#' + prefix + 'window-allday').disabled = !ready || !enabled
  for (const control of $('#' + prefix + 'send-window').querySelectorAll('.window-intervals :is(input, button)')) {
    control.disabled = !ready || !enabled || allDay
  }
  $('#' + prefix + 'window-timezone').disabled = !ready || !enabled
  summarizeWindow(prefix)
}

function windowError(value) {
  if (!value.days.length) return { key: 'selectAtLeastOneDay', invalid: ['#window-days'] }
  const rows = windowIntervals(value)
  const invalid = []
  const ranges = []
  rows.forEach(({ start, end }, i) => {
    const id = '#window-' + (i ? i + '-' : '')
    const equal = start === end && (!value.allDay || rows.length > 1)
    if (!clockValue.test(start) || equal) invalid.push(id + 'start')
    if (!clockValue.test(end) || equal) invalid.push(id + 'end')
    if (clockValue.test(start) && clockValue.test(end) && start !== end) {
      const from = clockMinutes(start)
      ranges.push({ from, to: clockMinutes(end) + (end < start ? 1440 : 0), id })
    }
  })
  const adjacent = value.days.some(day => value.days.includes(day % 7 + 1))
  const conflicts = new Set()
  for (const a of ranges) for (const b of ranges) {
    if (a === b) continue
    if ((a.from < b.to && b.from < a.to) || (adjacent && a.to > 1440 + b.from)) {
      conflicts.add(a.id)
      conflicts.add(b.id)
    }
  }
  if (conflicts.size) return { key: 'overlappingIntervals',
    invalid: [...conflicts].flatMap(id => [id + 'start', id + 'end']) }
  if (invalid.length) return { key: 'invalidSendWindow', invalid }
  let zoneOk = /^[A-Za-z]/.test(value.timeZone)
  if (zoneOk) {
    try { new Intl.DateTimeFormat('en', { timeZone: value.timeZone }) } catch { zoneOk = false }
  }
  return zoneOk ? null : { key: 'invalidSendWindow', invalid: ['#window-timezone'] }
}

function zoneInfo(zone) {
  const format = new Intl.DateTimeFormat('en-GB', {
    timeZone: zone, hour: '2-digit', minute: '2-digit', timeZoneName: 'longOffset'
  })
  const parts = format.formatToParts()
  const part = type => parts.find(item => item.type === type).value
  const offset = part('timeZoneName').slice(3) || '+00:00'
  const minutes = (Number(offset.slice(1, 3)) * 60 + Number(offset.slice(4))) * (offset.startsWith('-') ? -1 : 1)
  return { minutes, label: part('hour') + ':' + part('minute') + ' UTC' + offset }
}

function clockMinutes(time) {
  return Number(time.slice(0, 2)) * 60 + Number(time.slice(3))
}

// Pré-visualização semanal com os desvios atuais. O servidor valida as transições futuras.
function windowsOverlap(a, b) {
  function intervals(win) {
    const offset = zoneInfo(win.timeZone).minutes
    return (win.allDay ? [win] : windowIntervals(win)).flatMap(row => {
      const start = win.allDay ? 0 : clockMinutes(row.start)
      const end = win.allDay ? 1440 : clockMinutes(row.end)
      return win.days.map(day => {
        const base = day * 1440 - offset
        return [base + start, base + end + (end < start ? 1440 : 0)]
      })
    })
  }
  const week = 7 * 1440
  const right = intervals(b)
  return intervals(a).some(([start, end]) => right.some(([from, to]) =>
    [-week, 0, week].some(shift => start < to + shift && end > from + shift)))
}

function summarizeWindow(prefix) {
  const win = readWindow(prefix)
  const valid = win.enabled && !windowError(win)
  const summary = $('#' + prefix + 'window-summary')
  summary.hidden = !valid
  summary.textContent = valid ? channelSchedule({ sendWindow: win }) : ''
  const local = $('#' + prefix + 'window-local')
  try { local.textContent = zoneInfo(win.timeZone).label } catch { local.textContent = '' }
  local.hidden = !win.enabled || !local.textContent
  for (const button of $('#' + prefix + 'window-days').querySelectorAll('[data-days]')) {
    button.disabled = !win.enabled || $('#' + prefix + 'window-enabled').disabled
    button.setAttribute('aria-pressed', String(button.dataset.days === win.days.join('')))
  }
  if (!prefix) return
  const global = sendControls?.sendWindow
  $('#global-summary').textContent = tr('globalWindow') + ' · ' +
    (!global ? tr('loading') : global.enabled ? channelSchedule({ sendWindow: global }) : tr('noWindow'))
  const warning = $('#window-conflict')
  warning.hidden = !valid || !global?.enabled || windowsOverlap(global, win)
  warning.textContent = warning.hidden ? '' : tr('currentOffsets') + ' · ' + tr('incompatibleWindow')
}

function fieldError(field, message) {
  const id = field.id + '-error-note'
  let note = document.getElementById(id)
  if (!message) {
    note?.remove()
    describeFieldError(field)
    return
  }
  if (!note) {
    note = element('small', '', 'field-error')
    note.id = id
    const time = field.closest('.window-times > div')
    if (time) time.append(note)
    else (field.closest('.zone-picker') ?? field.closest('.field') ?? field).after(note)
  }
  note.textContent = message
  describeFieldError(field, id)
}

function describeFieldError(field, id) {
  const descriptions = new Set((field.getAttribute('aria-describedby') ?? '').split(/\s+/).filter(Boolean))
  descriptions.delete(field.getAttribute('aria-errormessage'))
  if (id) {
    descriptions.add(id)
    field.setAttribute('aria-invalid', 'true')
    field.setAttribute('aria-errormessage', id)
  } else {
    field.removeAttribute('aria-invalid')
    field.removeAttribute('aria-errormessage')
  }
  if (descriptions.size) field.setAttribute('aria-describedby', [...descriptions].join(' '))
  else field.removeAttribute('aria-describedby')
}

function revealError(field) {
  const input = field.querySelector('input') ?? field
  input.focus({ preventScroll: true })
  field.scrollIntoView({ block: 'center' })
}

function markWindowInvalid(invalid = [], prefix = '') {
  const win = readWindow(prefix)
  const error = win.enabled && windowError(win)
  const overlap = error?.key === 'overlappingIntervals'
  const fields = new Set(overlap ? error.invalid : invalid)
  const hasError = field => fields.has('#' + field.id.slice(prefix.length))
  const days = $('#' + prefix + 'window-days')
  const zone = $('#' + prefix + 'window-timezone')
  fieldError(days, hasError(days) ? tr('selectAtLeastOneDay') : '')
  fieldError(zone, hasError(zone) ? tr('invalidZone') : '')
  for (const row of timeRows(prefix)) {
    const [start, end] = row.querySelectorAll('input')
    row.querySelector('.interval-error')?.remove()
    for (const field of [start, end]) {
      fieldError(field, !overlap && hasError(field)
        ? tr(clockValue.test(field.value) ? 'differentTimes' : 'clockFormat') : '')
    }
    if (overlap && hasError(start)) {
      const note = element('small', tr('overlappingIntervals'), 'field-error interval-error')
      note.id = start.id + '-error-note'
      row.querySelector('.remove-interval').before(note)
      for (const field of [start, end]) describeFieldError(field, note.id)
    }
  }
  if (invalid.length) {
    const fieldset = $('#' + prefix + 'send-window')
    const field = [...fieldset.querySelectorAll('fieldset[aria-invalid], input[aria-invalid]:enabled')]
      .find(hasError)
    revealError(field ?? $('#' + prefix + 'window-allday'))
  }
}

function validateLimit(field) {
  const { validity, min, max } = field
  const message = field.disabled || validity.valid ? ''
    : validity.valueMissing && !validity.badInput ? tr('required')
    : validity.stepMismatch && !validity.rangeOverflow && !validity.rangeUnderflow
      ? tr(field.id === 'interval' ? 'settingsIntervalPrecision' : 'settingsWholeNumber')
      : tr('settingsNumberRange', { min: Number(min), max: Number(max) })
  fieldError(field, message)
  return !message
}

function updateIntervalUnit(from) {
  const field = $('#interval')
  const unit = Number($('#interval-unit').value)
  const convert = value => value === '' ? '' : String(Math.round(Number(value) * from) / unit)
  field.value = convert(field.value)
  field.defaultValue = convert(field.defaultValue)
  field.min = 1000 / unit
  field.max = 3600000 / unit
  field.step = unit === 1000 ? '0.001' : 'any'
}

const sendFlags = { 'duplicate-alert': 'duplicateAlert', 'partial-channel-send': 'partialChannelSend' }

function syncSendFlags(data, reset = false) {
  for (const [id, key] of Object.entries(sendFlags)) {
    const field = $('#' + id)
    if (reset) delete field.dataset.dirty
    if (!field.dataset.dirty) field.checked = !!data?.[key]
  }
}

function resetSendControls() {
  controlsVersion++
  controlsRead = 0
  sendControls = null
  windowBaseline = null
  controlsBusy = false
  limitsLoadFailed = false
  for (const input of $('#limits-form').querySelectorAll('input')) {
    input.defaultValue = ''
    fieldError(input, '')
  }
  $('#limits-form').reset()
  syncSendFlags(null, true)
  $('#interval-unit').dataset.previous = $('#interval-unit').value
  updateIntervalUnit(1000)
  $('#limits-saved').hidden = true
  $('#limits-saving').hidden = true
  $('#limits-error').hidden = true
  markWindowInvalid()
  renderSendControls()
}

function renderSendControls() {
  updateWeekdayLabels()
  const limits = sendControls
  const warning = limits?.restricted ? tr('restrictedSend') +
    (limits.until ? ' · ' + new Date(limits.until).toLocaleString(i18n.locale, { timeZone: panelTime.zone() }) : '') : ''
  for (const id of ['#account-warning', '#send-warning']) {
    $(id).hidden = !warning
    $(id).textContent = warning
  }
  const disabled = limits?.intervalEnabled === false
  $('#interval').disabled = $('#interval-unit').disabled = disabled || !limits || controlsBusy
  $('#hourly').disabled = $('#daily').disabled = !limits || controlsBusy
  for (const id of Object.keys(sendFlags)) $('#' + id).disabled = !limits || controlsBusy
  const intervalWarning = disabled ? `⚠️ ${tr('intervalWarning')} ⚠️` : ''
  $('#interval-warning').hidden = !disabled
  $('#interval-warning').textContent = intervalWarning
  $('#settings-interval-warning').hidden = !disabled
  $('#settings-interval-warning').textContent = intervalWarning
  const toggle = $('#toggle-interval')
  toggle.setAttribute('aria-checked', String(!disabled))
  toggle.setAttribute('aria-label', tr('queueInterval'))
  toggle.title = tr(disabled ? 'enableInterval' : 'disableInterval')
  toggle.querySelector('.switch-label').textContent = tr(disabled ? 'intervalInactive' : 'intervalActive')
  const hold = $('#account-hold')
  hold.textContent = tr(limits?.restricted ? 'checkResume' : 'suspendSends')
  $('#account-hold-hint').textContent = tr(limits?.restricted ? 'settingsResumeHint' : 'cancelUnsent')
  $('#settings-direct-hint').hidden = !!limits?.restricted
  $('#send-usage').textContent = limits
    ? tr('sendUsage', { hour: limits.hourlyUsed, day: limits.dailyUsed })
    : tr('waitForWhatsappToConnectBeforeSending')
  for (const button of $('#send-settings').querySelectorAll('button')) button.disabled = !limits || controlsBusy
  syncWindowInputs()
  if ($('#editor').open) summarizeWindow('channel-')
  if (limits?.until && Date.parse(limits.until) > Date.now()) hold.disabled = true
  if ($('#composer').open) updateComposer(true)
}

function applyLimits(data, reset = false) {
  for (const key of ['interval', 'hourly', 'daily']) {
    const field = $('#' + key)
    const value = key === 'interval' ? data.intervalMs / Number($('#interval-unit').value) : data[key]
    if (reset || field.value === field.defaultValue || !sendControls) {
      field.value = value
      if (key === 'interval') fieldError(field, '')
    }
    field.defaultValue = value
  }
  if (data.sendWindow) {
    const incoming = normalizeWindow(data.sendWindow)
    if (reset || !sendControls || !windowBaseline || sameWindow(readWindow(), windowBaseline)) writeWindow(incoming)
    windowBaseline = incoming
  }
  syncSendFlags(data, reset)
  const partialChanged = !!sendControls?.partialChannelSend !== !!data.partialChannelSend
  controlsRead = Date.now()
  sendControls = data
  if (partialChanged) {
    if ($('#composer').open && targetChannel?.members) {
      syncChannelRecipients(targetChannel)
      updateComposer()
    }
    for (const row of $('#schedule-items').children) updateScheduleWarning(row)
  }
}

async function loadSendControls() {
  if (controlsBusy || !sessionId) return
  const version = ++controlsVersion
  try {
    const data = await (await request('/api/send-controls')).json()
    if (version !== controlsVersion) return
    if (limitsLoadFailed) {
      limitsLoadFailed = false
      const error = $('#limits-error')
      error.hidden = true
      error.textContent = ''
    }
    applyLimits(data)
    renderSendControls()
  } catch (error) {
    if (version === controlsVersion) {
      limitsLoadFailed = true
      showError($('#limits-error'), error)
    }
  }
}

async function updateControls(path, body) {
  if (controlsBusy || !sendControls) return
  const current = session
  const errorBox = $('#limits-error')
  const trigger = document.activeElement
  const saving = path === 'send-controls'
  let failure
  controlsVersion++
  controlsBusy = true
  errorBox.hidden = true
  if (saving) {
    $('#limits-saved').hidden = true
    $('#limits-saving').hidden = false
  }
  renderSendControls()
  try {
    const data = await (await request('/api/' + path, 'PUT', body)).json()
    if (session !== current) return
    applyLimits(data, saving)
    if (saving) $('#limits-saved').hidden = false
  } catch (error) {
    if (session === current) {
      failure = error
      showError(errorBox, error)
    }
  } finally {
    if (session === current) {
      if (saving) $('#limits-saving').hidden = true
      controlsBusy = false
      renderSendControls()
      if (!$('#settings-page').hidden && (document.activeElement === document.body || document.activeElement === trigger)) {
        if (failure) {
          const field = failure.errorKey === 'invalidSendWindow' ? $('#window-enabled') : errorBox
          revealError(field)
        } else {
          trigger.focus({ preventScroll: true })
        }
      }
    }
  }
}

function initZonePicker(input, zones) {
  const aliases = { 'Europe/Lisbon': 'Lisboa Portugal', 'Atlantic/Azores': 'Açores Portugal',
    'Atlantic/Madeira': 'Funchal Portugal', 'America/Sao_Paulo': 'Brasília Rio de Janeiro' }
  const list = element('div', '', 'zone-options')
  list.id = input.id + '-options'
  list.setAttribute('role', 'listbox')
  list.hidden = true
  input.closest('label').after(list)
  input.setAttribute('role', 'combobox')
  input.setAttribute('aria-autocomplete', 'list')
  input.setAttribute('aria-controls', list.id)
  input.setAttribute('aria-expanded', 'false')
  let active = -1

  function close() {
    list.hidden = true
    list.replaceChildren()
    input.setAttribute('aria-expanded', 'false')
    input.removeAttribute('aria-activedescendant')
    active = -1
  }

  function choose(option) {
    input.value = option.dataset.zone
    input.dispatchEvent(new Event('input', { bubbles: true }))
    close()
  }

  function show(query) {
    const term = normalizeTargetSearch(query).replaceAll('_', ' ')
    const matches = zones.filter(zone => normalizeTargetSearch(zone + ' ' + (aliases[zone] ?? '')).replaceAll('_', ' ').includes(term))
    close()
    list.setAttribute('aria-label', tr('timeZone'))
    list.replaceChildren(...matches.map((zone, index) => {
      const option = element('div', zone)
      option.dataset.zone = zone
      option.setAttribute('aria-label', zone)
      if (matches.length <= 30) option.append(element('small', ' · ' + zoneInfo(zone).label))
      option.id = list.id + '-' + index
      option.setAttribute('role', 'option')
      option.setAttribute('aria-selected', 'false')
      return option
    }))
    if (!matches.length) list.textContent = tr('noResults')
    list.classList.toggle('above', input.getBoundingClientRect().bottom + 200 > window.innerHeight)
    list.hidden = false
    list.scrollTop = 0
    input.setAttribute('aria-expanded', 'true')
  }

  input.onfocus = () => {
    input.select()
    if (!input.hasAttribute('aria-invalid')) show('')
  }
  input.onclick = () => { if (list.hidden) show('') }
  input.oninput = () => show(input.value)
  input.onblur = close
  list.onmousedown = event => event.preventDefault()
  list.onclick = event => {
    const option = event.target.closest('[role=option]')
    if (option) choose(option)
  }
  input.onkeydown = event => {
    if (event.key === 'Escape' && !list.hidden) {
      event.preventDefault()
      close()
    } else if (event.key === 'Enter') {
      event.preventDefault()
      if (!list.hidden && active >= 0) choose(list.children[active])
      else if (!list.hidden && list.childElementCount === 1) choose(list.firstElementChild)
      else close()
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      if (list.hidden) show('')
      if (!list.childElementCount) return
      list.children[active]?.setAttribute('aria-selected', 'false')
      const last = list.childElementCount - 1
      active = event.key === 'ArrowDown' ? Math.min(last, active + 1) : active <= 0 ? last : active - 1
      const option = list.children[active]
      option.setAttribute('aria-selected', 'true')
      input.setAttribute('aria-activedescendant', option.id)
      option.scrollIntoView({ block: 'nearest' })
    }
  }
}

function labelTimeButtons(root = document) {
  for (const button of root.querySelectorAll('.time-step')) {
    const field = button.getAttribute('aria-controls').endsWith('start') ? 'startTime' : 'endTime'
    const delta = Number(button.dataset.minutes)
    const unit = Math.abs(delta) === 60 ? 'hour' : 'minute'
    const label = tr(field) + ' · ' + (delta > 0 ? '+1 ' : '−1 ') + tr(unit)
    button.title = label
    button.setAttribute('aria-label', label)
  }
}

function bindTimeStep(button, step) {
  let repeated = false
  button.onpointerdown = event => {
    if (!event.isPrimary || event.button !== 0 || button.disabled) return
    repeated = false
    const listeners = new AbortController()
    const options = { signal: listeners.signal }
    let delay = 190
    let timer = setTimeout(repeat, 400)
    function stop() {
      clearTimeout(timer)
      listeners.abort()
    }
    function repeat() {
      if (button.disabled || !button.getClientRects().length || button.closest('[inert]')) return stop()
      repeated = true
      step()
      timer = setTimeout(repeat, delay)
      delay = Math.max(60, delay - 15)
    }
    button.setPointerCapture(event.pointerId)
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
      button.addEventListener(type, e => {
        if (e.pointerId === event.pointerId) stop()
      }, options)
    }
    button.addEventListener('pointermove', e => {
      if (e.pointerId !== event.pointerId) return
      const { left, right, top, bottom } = button.getBoundingClientRect()
      if (e.clientX < left || e.clientX > right || e.clientY < top || e.clientY > bottom) {
        button.releasePointerCapture(e.pointerId)
        stop()
      }
    }, options)
    window.addEventListener('blur', stop, options)
    document.addEventListener('visibilitychange', stop, options)
  }
  // O clique ao soltar não deve somar outro passo. Teclado e leitores de ecrã usam detail 0.
  button.onclick = event => {
    if (!repeated || event.detail === 0) step()
  }
  button.oncontextmenu = event => event.preventDefault()
}

function initWindowTime(input) {
  const field = input.closest('.field')
  const label = input.closest('label')
  label.htmlFor = input.id
  const picker = element('div', '', 'time-steps')
  picker.dir = 'ltr'
  label.after(picker)
  picker.append(iconFor('clock'), field)
  let original
  let digits = ''

  // Um único par de setas acompanha a parte selecionada do horário.
  function selectPart(hours) {
    digits = ''
    for (const button of picker.querySelectorAll('button')) {
      button.dataset.minutes = Math.sign(Number(button.dataset.minutes)) * (hours ? 60 : 1)
    }
    labelTimeButtons(picker)
    input.setSelectionRange(hours ? 0 : 3, hours ? 2 : 5)
  }

  function setValue(value) {
    input.value = value
    input.dispatchEvent(new Event('input', { bubbles: true }))
  }

  function adjust(delta) {
    const [hour, minute] = clockValue.test(input.value) ? input.value.split(':').map(Number) : [0, 0]
    const total = (hour * 60 + minute + delta + 1440) % 1440
    setValue(String(Math.floor(total / 60)).padStart(2, '0') + ':' + String(total % 60).padStart(2, '0'))
    selectPart(Math.abs(delta) === 60)
  }

  for (const direction of [1, -1]) {
    const button = element('button', '', 'time-step')
    button.type = 'button'
    button.dataset.minutes = direction
    button.setAttribute('aria-controls', input.id)
    button.append(iconFor('chevron-down'))
    // Manter a seleção visível ao usar o rato, sem abrir o teclado ao tocar nas setas.
    button.onmousedown = event => event.preventDefault()
    bindTimeStep(button, () => adjust(Number(button.dataset.minutes)))
    picker.append(button)
  }

  input.onfocus = () => {
    original = input.value
    input.select()
  }
  input.onclick = event => {
    if (!clockValue.test(input.value)) return
    const box = input.getBoundingClientRect()
    const offset = event.clientX - box.left - box.width / 2
    selectPart(event.detail > 0 && offset < -4)
    if (!event.detail || Math.abs(offset) <= 4) input.select()
  }
  picker.onfocusout = event => {
    if (!picker.contains(event.relatedTarget)) selectPart(false)
  }
  const normalize = value => value.replace(/[٠-٩۰-۹]/g, digit => String(digit.charCodeAt(0) & 15))
  input.onpaste = event => {
    const text = normalize(event.clipboardData.getData('text').trim())
    if (!/^\d{2}:?\d{2}$/.test(text)) return
    event.preventDefault()
    setValue(text)
    selectPart(false)
  }
  input.onbeforeinput = event => {
    if (!event.cancelable || event.isComposing || event.inputType !== 'insertText') return
    const text = normalize(event.data ?? '')
    const hours = input.selectionStart === 0
    if (input.selectionEnd - input.selectionStart !== 2 || !/^\d\d:\d\d$/.test(input.value)) return
    if (text === ':') {
      event.preventDefault()
      if (!hours && digits.length === 2) setValue(digits + ':00')
      selectPart(false)
      return
    }
    if (!/^\d$/.test(text)) return
    event.preventDefault()
    const typed = digits + text
    // Aceitar também HHMM quando o primeiro toque caiu nos minutos.
    if (typed.length > 2) {
      setValue(typed.slice(0, 2) + ':' + typed.slice(2).padStart(2, '0'))
    } else {
      const pair = typed.padStart(2, '0')
      setValue(hours ? pair + input.value.slice(2) : input.value.slice(0, 3) + pair)
    }
    selectPart(hours && typed.length === 1)
    if (typed.length < 4 && !(hours && typed.length === 2)) digits = typed
  }
  input.oninput = () => {
    digits = ''
    const value = normalize(input.value).replace(/^(\d{2})(\d{2})$/, '$1:$2')
    if (value !== input.value) input.value = value
  }
  input.onkeydown = event => {
    if (event.key === 'Enter') {
      event.preventDefault()
      input.blur()
      return
    }
    if (event.key === 'Escape' && input.value !== original) {
      setValue(original)
      input.select()
    } else if (['ArrowLeft', 'ArrowRight'].includes(event.key) && clockValue.test(input.value)) {
      selectPart(event.key === 'ArrowLeft')
    } else if (['ArrowUp', 'ArrowDown'].includes(event.key) && clockValue.test(input.value)) {
      const hours = event.shiftKey || input.selectionEnd <= 2
      adjust((event.key === 'ArrowUp' ? 1 : -1) * (hours ? 60 : 1))
    } else return
    event.preventDefault()
  }
}

function initSendControls() {
  timeTemplate = $('#send-window .window-times').cloneNode(true)
  for (const input of document.querySelectorAll('.window-times input')) initWindowTime(input)
  labelTimeButtons()
  for (const prefix of ['', 'channel-']) {
    const add = $('#' + prefix + 'send-window .add-interval')
    add.onclick = () => {
      writeIntervals(prefix, [...windowIntervals(readWindow(prefix)), { start: '', end: '' }])
      add.dispatchEvent(new Event('input', { bubbles: true }))
      timeRows(prefix).at(-1).querySelector('input').focus()
    }
    for (const button of $('#' + prefix + 'window-days').querySelectorAll('[data-days]')) {
      button.onclick = () => {
        for (let day = 1; day <= 7; day++) {
          $('#' + prefix + 'window-day-' + day).checked = button.dataset.days.includes(String(day))
        }
        button.dispatchEvent(new Event('input', { bubbles: true }))
      }
    }
  }
  const unit = $('#interval-unit')
  unit.onchange = () => {
    updateIntervalUnit(Number(unit.dataset.previous))
    unit.dataset.previous = unit.value
    fieldError($('#interval'), '')
  }
  unit.dataset.previous = unit.value
  const numberFields = [...document.querySelectorAll('#limits-form input[type=number]')]
  for (const input of numberFields) input.oninput = () => fieldError(input, '')
  const zones = panelTime.init($('#timezone'), () => {
    if (sendControls) renderSendControls()
    renderWebhookQueueItems()
    if (queuesData) renderQueues(queuesData)
    renderStorage()
    if (lastQueue !== undefined) renderQueue(lastQueue)
    if (!$('#history').hidden) void loadHistory(historyOffset)
    if (!$('#schedules').hidden) void loadSchedules(scheduleOffset)
  })
  for (const input of document.querySelectorAll('.zone-picker input')) initZonePicker(input, zones)
  updateWeekdayLabels()
  syncWindowInputs()
  $('#cancel-limits').onclick = () => {
    for (const field of numberFields) {
      field.value = field.defaultValue
      fieldError(field, '')
    }
    syncSendFlags(sendControls, true)
    if (windowBaseline) writeWindow(windowBaseline)
    $('#limits-form').dispatchEvent(new Event('input'))
  }
  $('#limits-form').oninput = event => {
    if (Object.hasOwn(sendFlags, event.target.id)) event.target.dataset.dirty = '1'
    $('#limits-saved').hidden = true
    $('#limits-error').hidden = true
    markWindowInvalid()
    syncWindowInputs()
  }
  $('#limits-form').onsubmit = event => {
    event.preventDefault()
    if (controlsBusy || !sendControls) return
    const changed = new Set(numberFields.filter(field => !field.disabled && field.value !== field.defaultValue))
    const [firstInvalid] = [...changed].filter(field => !validateLimit(field))
    if (firstInvalid) {
      revealError(firstInvalid)
      return
    }
    let draft = readWindow()
    let invalid = windowError(draft)
    if (invalid && !draft.enabled && windowBaseline) {
      draft = { ...windowBaseline, enabled: false }
      invalid = null
    }
    markWindowInvalid(invalid?.invalid)
    if (invalid) {
      $('#limits-error').hidden = false
      $('#limits-error').textContent = tr(invalid.key)
      return
    }
    $('#limits-error').hidden = true
    const interval = $('#interval'), hourly = $('#hourly'), daily = $('#daily')
    const intervalMs = changed.has(interval) ? Math.round(interval.valueAsNumber * Number($('#interval-unit').value)) : undefined
    void updateControls('send-controls', { intervalMs,
      hourly: changed.has(hourly) ? hourly.valueAsNumber : undefined,
      daily: changed.has(daily) ? daily.valueAsNumber : undefined, sendWindow: draft,
      duplicateAlert: $('#duplicate-alert').checked, partialChannelSend: $('#partial-channel-send').checked })
  }
  const toggle = $('#toggle-interval')
  let startX, dragged = false
  toggle.onpointerdown = event => {
    if (!event.isPrimary || event.button !== 0 || toggle.disabled) return
    dragged = false
    startX = event.clientX
    toggle.setPointerCapture(event.pointerId)
  }
  toggle.onpointercancel = () => { startX = undefined }
  toggle.onpointerup = event => {
    if (!event.isPrimary || startX === undefined) return
    const distance = event.clientX - startX
    startX = undefined
    dragged = Math.abs(distance) >= 8
    if (dragged && (distance > 0) !== sendControls?.intervalEnabled) void toggleInterval()
  }
  toggle.onclick = event => {
    if (!dragged || !event.detail) void toggleInterval()
  }
  async function toggleInterval() {
    if (toggle.disabled || !sendControls) return
    const current = session
    const enabled = sendControls.intervalEnabled
    if (enabled) {
      if (!await askConfirmation(tr('disableIntervalTitle'), tr('intervalRisk'), tr('continue'), true, null,
        { interval: true }) || current !== session || !sendControls?.intervalEnabled) return
      if (!await askConfirmation(tr('confirmIntervalTitle'), tr('intervalConsequence'),
        tr('confirmIntervalOff'), true, null, { interval: true, confirmFirst: true })) return
    }
    if (current === session && enabled === sendControls?.intervalEnabled) {
      await updateControls('send-controls/interval', { intervalEnabled: !enabled })
    }
  }
  $('#account-hold').onclick = async () => {
    const current = session
    const restricted = !sendControls.restricted
    if (restricted && !await askConfirmation(tr('suspendSends'), tr('cancelUnsent'), tr('suspendSends'))) return
    if (current === session && !$('#settings-page').hidden) void updateControls('send-controls/hold', { restricted })
  }
}

let queuesVersion = 0
let queuesData
let estimateKey = ''

function resetQueues() {
  queuesVersion++
  queuesData = null
  estimateKey = ''
  $('#queue-items').replaceChildren()
  $('#queues-summary').hidden = $('#queues-empty').hidden = true
  $('#queues-status').hidden = false
  $('#queues-status').textContent = tr('waitForWhatsappToConnectBeforeSending')
  $('#queues-refresh').disabled = true
}

function queueTime(iso, timeStyle = 'short') {
  if (!iso) return '—'
  return new Date(iso).toLocaleString(i18n.locale, { timeZone: panelTime.zone(), dateStyle: 'medium', timeStyle })
}

function queueDuration(iso) {
  let minutes = Math.ceil((Date.parse(iso) - Date.now()) / 60000)
  if (!(minutes > 0)) return ''
  const hours = Math.floor(minutes / 60)
  minutes %= 60
  const format = (n, unit) => new Intl.NumberFormat(i18n.locale, { style: 'unit', unit, unitDisplay: 'short' }).format(n)
  return [hours && format(hours, 'hour'), minutes && format(minutes, 'minute')].filter(Boolean).join(' ')
}

const queueLabels = {
  incompatible: 'incompatibleWindow',
  hourly: 'hourlyWait', daily: 'dailyWait', waiting: 'queued', submitting: 'sending',
  paused: 'paused', scheduled: 'scheduled', processing: 'processing', blocked: 'servicePaused'
}

function queueCard(job, names) {
  const card = element('article', '', 'card queue-item')
  card.dataset.sendId = job.sendId
  const label = sendLabel(job, names)
  const title = element('h3', '')
  title.append(sendRecipient(job, names))
  const state = element('span', tr(queueLabels[job.state]), 'badge')
  state.dataset.state = job.state
  const header = element('div', '', 'row')
  header.append(title, state)

  const done = job.total - job.pending
  const failures = job.failed + job.interrupted
  const counts = element('div', '', 'queue-counts')
  const count = tr('queueSent', job)
  const percent = new Intl.NumberFormat(i18n.locale, { style: 'percent', maximumFractionDigits: 1 }).format(done / job.total)
  counts.append(element('strong', count))
  if (failures) counts.append(element('span', tr('queueFailed', { count: failures }), 'history-error'))
  counts.append(element('strong', percent, 'queue-percent'))
  const progress = element('progress', '')
  progress.max = job.total
  progress.value = done
  progress.setAttribute('aria-label', label + ' · ' + tr('queueProcessed'))
  progress.setAttribute('aria-valuetext', tr('activityProgress', { done, total: job.total }) + ' · ' + percent)
  const facts = element('dl', '')
  for (const [key, iso] of [['queueCreated', job.createdAt], ['queueNext', job.nextAt], ['queueEnd', job.estimatedAt]]) {
    const field = element('div', '')
    const value = element('dd', '')
    const time = element('time', queueTime(iso))
    if (iso) time.dateTime = iso
    value.append(time)
    if (key === 'queueEnd' && iso) {
      const remaining = queueDuration(iso)
      if (remaining) value.append(element('small', tr('queueRemaining', { time: remaining })))
    }
    field.append(element('dt', tr(key)), value)
    facts.append(field)
  }
  const footer = element('div', '', 'row')
  const pending = element('span', tr('queuePending', { count: job.pending }))
  const details = element('button', tr('viewDetails'), 'plain')
  details.type = 'button'
  details.append(iconFor('chevron-right'))
  details.setAttribute('aria-haspopup', 'dialog')
  details.setAttribute('aria-label', tr('viewDetails') + ' · ' + label + ' · ' + queueTime(job.createdAt))
  details.onclick = () => showReports(['person', 'group'].includes(job.mode)
    ? { name: label, direct: job }
    : { id: job.target, name: job.name, batch: job.mode === 'batch' }, job.sendId)
  footer.append(pending, details)
  card.append(header)
  if (job.state === 'waiting') card.append(element('small', tr('queueWait')))
  card.append(counts, progress, facts, element('small', panelTime.label()), footer)
  return card
}

function renderQueues(data) {
  const list = $('#queue-items')
  const focused = document.activeElement?.closest('#queue-items article')?.dataset.sendId
  const names = historyNames()
  const items = data.items.map(job => queueCard(job, names))
  $('#queues-empty').hidden = !!items.length
  $('#queues-summary').hidden = false
  for (const key of ['hourly', 'daily']) {
    $('#queues-' + key).textContent = i18n.number(data[key + 'Used']) + ' / ' + i18n.number(data[key])
  }
  $('#queues-interval').textContent = new Intl.NumberFormat(i18n.locale, {
    style: 'unit', unit: 'second', unitDisplay: 'short'
  }).format(data.intervalMs / 1000)
  list.replaceChildren(...items)
  if (focused && !$('#queues').hidden) {
    const card = items.find(row => row.dataset.sendId === focused)
    ;(card?.querySelector('button') ?? $('#queues-refresh')).focus({ preventScroll: true })
  }
}

async function loadQueues(manual = false) {
  if (!online || $('#queues').hidden || $('#dashboard').hidden) return
  const version = ++queuesVersion
  const status = $('#queues-status')
  if (manual || !queuesData) {
    status.hidden = false
    status.textContent = tr('loading')
    $('#queues-refresh').disabled = true
  }
  try {
    const data = await (await request('/api/queues')).json()
    if (version !== queuesVersion) return
    status.hidden = true
    if (manual || JSON.stringify(data) !== JSON.stringify(queuesData) ||
        data.items.some(job => job.estimatedAt)) renderQueues(data)
    queuesData = data
  } catch (error) {
    if (version === queuesVersion) showError(status, error)
  } finally {
    if (version === queuesVersion) $('#queues-refresh').disabled = false
  }
}

function effectiveInterval() {
  return sendControls?.intervalEnabled ? sendControls.intervalMs : 0
}

function updateEstimate(targets, direct, timeLeft) {
  const estimate = $('#send-estimate')
  const limits = sendControls
  const recipients = targets ?? (direct ? [direct] : [])
  function clear(reason = '') {
    estimateKey = ''
    estimate.hidden = true
    return reason
  }
  if (templateDraft || scheduleDraft || !limits) return clear()
  if (limits.restricted) return clear(tr('restrictedSend'))
  if (!recipients.length) return clear()
  let selection = targetChannel ? { recipients: [], channelIds: [targetChannel.id],
    channelVersions: { [targetChannel.id]: targetChannel.version } }
    : batchDraft?.channelIds.length ? { recipients: batchDraft.recipients, channelIds: batchDraft.channelIds,
      channelVersions: batchDraft.channelVersions } : null
  if ((!selection && !timeLeft && !limits.waitMs && !limits.pending && recipients.length === 1) || timeLeft < 0) return clear()
  const query = new URLSearchParams({ total: String(recipients.length), direct: String(!targets) })
  if (timeLeft > 0) {
    const times = $('#schedule').draft.values
    if (times.length > 1) {
      selection ??= { recipients, channelIds: [], direct: !targets }
      selection.scheduledAts = times
    } else if (selection) selection.scheduledAt = times[0]
    else query.set('scheduledAt', times[0])
  }
  const key = query + ':' + JSON.stringify(selection) + ':' + controlsRead + ':' + i18n.locale
  if (estimateKey !== key) {
    estimateKey = key
    estimate.hidden = true
    const prediction = selection ? request('/api/queues/estimate', 'POST', selection)
      : request('/api/queues/estimate?' + query)
    void prediction.then(response => response.json()).then(data => {
      if (estimateKey !== key) return
      estimate.textContent = [tr('expectedSubmission') + ' ' + queueTime(data.nextAt),
        tr('estimatedFinish', { time: queueTime(data.estimatedAt) }), panelTime.zone()].join(' · ')
      estimate.hidden = false
    }).catch(error => {
      if (estimateKey === key) showError(estimate, error)
    })
  }
  return ''
}

function updateComposer(skipPreview = false) {
  const field = $('#message')
  const length = Array.from(field.value).length
  $('#counter').textContent = i18n.number(length) + ' / ' + i18n.number(messageLimit)
  const canSendToGroup = id => groups.some(group => group.id === id && group.canSend)
  const checkingChannel = targetChannel && !targetChannel.recipients
  const targets = composerTargets()
  const needsGroups = groupId || targets?.some(id => id.endsWith('@g.us'))
  const checkingGroups = needsGroups && directory.groups.pending
  const allowed = !needsGroups || (!directory.groups.error && (!groupId || canSendToGroup(groupId)) &&
    !targets?.some(id => id.endsWith('@g.us') && !canSendToGroup(id)))
  const picker = $('#schedule')
  picker.limit = sendControls ? Math.min(sendControls.scheduleLimit ?? Infinity,
    Math.floor((sendControls.queueCapacity ?? Infinity) / Math.max(1, targets?.length ?? 1))) : Infinity
  const schedules = picker.values
  const schedule = schedules[0]
  $('#schedule-help').textContent = (schedule ? tr('scheduled') + ' · ' : '') + panelTime.label()
  const timeLeft = schedule ? panelTime.timestamp(schedule) - Date.now() : 0
  const scheduleInvalid = (!!schedule || !!scheduleDraft) && !(timeLeft > 0)
  clearTimeout(scheduleExpiryTimer)
  if (timeLeft > 0 && !sending) {
    scheduleExpiryTimer = setTimeout(() => {
      if ($('#composer').open) updateComposer(true)
    }, Math.min(timeLeft, 2147483647))
  }
  const { phone: typed, choices } = phoneInput($('#target-search').value)
  const hasRecipient = !!(groupId || selectedPhone || targetChannel || batchDraft || typed)
  const previewMissing = hasRecipient && !templateDraft && field.value !== scheduleDraft?.originalMessage && hasPlaceholders(field.value) &&
    !previewIsCurrent(field.value)
  const pendingSearch = pickedTargets.size && $('#target-search').value.trim()
  const skipped = targetChannel?.skipped ?? batchDraft?.skipped ?? 0
  const warning = $('#partial-channel-warning')
  warning.hidden = !skipped || !targets?.length || sending
  if (!warning.hidden) warning.textContent = tr('partialSkipped', { count: i18n.number(skipped) })
  const members = targetChannel && targets?.length === 0 ? targetChannel.members : targets
  const blockedMembers = new Set(members?.filter(id => blocks.has(id)))
  const blocked = [typed, selectedPhone, groupId, targetChannel?.id, ...(batchDraft?.channelIds ?? [])]
    .find(id => blocks.has(id)) ?? blockedMembers.values().next().value
  const overLimit = !scheduleDraft && schedules.length > picker.limit
  const controlsReason = blocked || overLimit ? updateEstimate([], null, 0) : updateEstimate(targets, groupId || selectedPhone || typed, timeLeft)
  const reason = !online || draftSession !== sessionId ? tr('waitForWhatsappToConnectBeforeSending')
    : templateDraft ? ''
    : !blocksReady ? tr('checkingRecipients')
    : !sendControls?.partialChannelSend && blockedMembers.size > 1
      ? tr('multipleRecipientsBlocked', { count: blockedMembers.size })
    : blocked ? blockReason(blocks.get(blocked))
    : overLimit ? tr('scheduleLimit', { count: picker.limit })
    : controlsReason ? controlsReason
    : !scheduleDraft && remaining('send') ? tr('waitForTheSendingIntervalToEnd')
    : choices.length > 1 ? tr('ambiguousNumber')
    : typed === '' ? tr('enterAValidNumberOrChooseA')
    : typed && pickedTargets.has(typed) ? tr('thisNumberIsAlreadySelectedClearThe')
    : pendingSearch ? tr('chooseARecipientOrClearTheSearch')
    : scheduleInvalid ? tr('theScheduledDateMustBeInThe')
    : targetChannel?.stale ? tr('theRecipientsChangedCloseAndReviewThe')
    : batchDraft?.stale ? tr('theRecipientsChangedCloseAndReviewTheLabel')
    : checkingChannel || checkingGroups ? tr('checkingRecipients')
    : !allowed ? tr('groupUnavailableOrPermissionToSendDenied')
    : previewMissing && $('#preview-error').hidden ? tr('waitForPreviewBeforeSending') : ''
  const unavailable = $('#send-unavailable')
  unavailable.textContent = reason
  function offerRefresh(action) {
    const retry = element('button', tr('refresh'), 'plain')
    retry.type = 'button'
    retry.onclick = action
    unavailable.append(' ', retry)
  }
  if (online && !blocksReady) {
    offerRefresh(loadBlocks)
  } else if (online && checkingChannel && targetChannel.error && !targetChannel.stale) {
    const channel = targetChannel
    showError(unavailable, channel.error)
    offerRefresh(() => {
      channel.error = null
      updateComposer(true)
      void loadChannelTargets(channel)
    })
  } else if (online && !allowed && !checkingGroups && !batchDraft?.stale && !targetChannel?.stale) {
    if (directory.groups.error) showError(unavailable, directory.groups.error)
    offerRefresh(loadGroups)
  }
  unavailable.hidden = !reason || sending || (online && !$('#send-error').hidden)
  field.readOnly = sending || (!templateDraft && !!messageUnlockTimer)
  $('#cancel').disabled = $('#composer-close').disabled = sending
  $('#target-search').disabled = sending || $('#individual').hidden
  $('#target-clear').disabled = sending
  for (const chip of $('#picked-targets').children) chip.disabled = sending
  $('#composer-expand').disabled = $('#compose-back').disabled = sending
  $('#template-name').readOnly = sending
  $('#choose-template').disabled = $('#insert-placeholder').disabled = field.readOnly
  $('#image-input').disabled = field.readOnly || !!imageReader
  for (const button of document.querySelectorAll('#image-list button')) button.disabled = $('#image-input').disabled
  field.placeholder = tr(attachedImages.length ? 'optionalCaption' : 'writeYourMessage')
  const hasText = visibleValue.test(field.value)
  const imageOnly = attachedImages.length && !field.value.trim()
  $('#save-template').disabled = field.readOnly || !hasText
  $('#schedule').disabled = sending
  $('#go-schedules').disabled = $('#new-message-after').disabled = !online
  $('#send').disabled = field.readOnly || $('#schedule').open || (templateDraft ? !visibleValue.test($('#template-name').value) : !hasRecipient) || !!reason
    || previewMissing || !!imageReader || !(hasText || imageOnly) || (length > messageLimit && !hasPlaceholders(field.value))
  $('#send').textContent = templateDraft || scheduleDraft ? (sending ? tr('saving') : tr('save')) : sending ? tr('sending')
    : schedules.length > 1 ? tr('scheduleMany', { count: schedules.length })
    : schedule ? tr('schedule') : tr('send')
  for (const button of document.querySelectorAll('.editor-tools button')) button.disabled = field.readOnly
  $('#attach-image').disabled = $('#image-input').disabled || attachedImages.length >= imageLimit
  if (!skipPreview) renderMessagePreview()
}

const formatMarkers = { bold: '*', italic: '_', strike: '~', mono: '```' }
const waFormats = [
  { tag: 'code', regex: /```([\s\S]+?)```/g },
  { tag: 'strong', regex: /\*([^\s*](?:[^*\n]*?[^\s*])?)\*/g },
  { tag: 'em', regex: /_([^\s_](?:[^_\n]*?[^\s_])?)_/g },
  { tag: 'del', regex: /~([^\s~](?:[^~\n]*?[^\s~])?)~/g }
]
let emojiCategories = window.WHATSAPP_EMOJIS ?? []
let emojiKeywords = new Map(emojiCategories.flatMap(category => category.emojis))
let emojiCategory = emojiCategories[0]?.id ?? ''
const recentEmojiLimit = 24
let emojiRecent = []
try { emojiRecent = JSON.parse(localStorage.getItem('whatsapp.emojis.recent') ?? '[]') } catch { emojiRecent = [] }
emojiRecent = Array.isArray(emojiRecent)
  ? [...new Set(emojiRecent.filter(emoji => emojiKeywords.has(emoji)))].slice(0, recentEmojiLimit)
  : []

function replaceMessageRange(field, text, from, to) {
  const next = field.value.slice(0, from) + text + field.value.slice(to)
  if (!hasPlaceholders(next) && Array.from(next).length > messageLimit) {
    showError($('#send-error'), new Error(tr('maximumOf4096Characters')))
    field.focus()
    return false
  }
  field.setRangeText(text, from, to, 'end')
  return true
}

function applyFormat(kind) {
  const field = $('#message')
  if (field.readOnly) return
  const marker = formatMarkers[kind]
  const { value, selectionStart: start, selectionEnd: end } = field
  const selected = value.slice(start, end)
  const wrapped = start >= marker.length && value.slice(start - marker.length, start) === marker &&
    value.slice(end, end + marker.length) === marker
  if (selected && wrapped) {
    const from = start - marker.length
    field.setRangeText(selected, from, end + marker.length, 'end')
    field.setSelectionRange(from, from + selected.length)
  } else {
    const content = selected || tr('sampleText')
    if (!replaceMessageRange(field, marker + content + marker, start, end)) return
    field.setSelectionRange(start + marker.length, start + marker.length + content.length)
  }
  field.focus()
  field.dispatchEvent(new Event('input', { bubbles: true }))
}

function insertMessageText(text) {
  const field = $('#message')
  if (field.readOnly) return
  const start = field.selectionStart ?? field.value.length
  const end = field.selectionEnd ?? start
  if (!replaceMessageRange(field, text, start, end)) return false
  field.focus()
  field.dispatchEvent(new Event('input', { bubbles: true }))
  return true
}

function appendWhatsAppFormat(parent, text) {
  let cursor = 0
  while (cursor < text.length) {
    let best = null
    for (const format of waFormats) {
      format.regex.lastIndex = cursor
      const match = format.regex.exec(text)
      if (!match) continue
      if (!best || match.index < best.match.index ||
        (match.index === best.match.index && match[0].length > best.match[0].length)) {
        best = { format, match }
      }
    }
    if (!best) break
    if (best.match.index > cursor) parent.append(document.createTextNode(text.slice(cursor, best.match.index)))
    const node = document.createElement(best.format.tag)
    if (best.format.tag === 'code') node.textContent = best.match[1]
    else appendWhatsAppFormat(node, best.match[1])
    parent.append(node)
    cursor = best.match.index + best.match[0].length
  }
  if (cursor < text.length) parent.append(document.createTextNode(text.slice(cursor)))
}

const normalizeEmojiText = value => value.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase(i18n.locale)

async function localizeEmojis() {
  if (!window.WHATSAPP_EMOJIS) return
  const locale = i18n.locale
  const labels = ['smileysAndEmotions', 'peopleAndBody', 'animalsAndNature', 'foodAndDrink',
    'activitiesAndLeisure', 'travelAndPlaces', 'objects', 'symbols', 'flags']
  const keywords = locale === 'pt-PT' ? {} : await fetch('/emoji/' + locale + '.json')
    .then(response => response.json()).catch(() => ({}))
  if (locale !== i18n.locale) return
  emojiCategories = window.WHATSAPP_EMOJIS.map((group, index) => ({
    ...group, name: tr(labels[index]),
    emojis: group.emojis.map(([emoji, original]) => [emoji, keywords[emoji] ?? original])
  }))
  emojiKeywords = new Map(emojiCategories.flatMap(group => group.emojis))
  if ($('#composer').open) {
    renderEmojiTabs()
    renderEmojiList($('#emoji-search').value)
  }
}

function getEmojiGroups() {
  const groups = [...emojiCategories]
  if (emojiRecent.length) {
    groups.unshift({
      id: 'recent',
      name: tr('recentlyUsed'),
      icon: '🕒',
      emojis: emojiRecent.map(emoji => [emoji, emojiKeywords.get(emoji) ?? emoji])
    })
  }
  return groups
}

function renderEmojiTabs() {
  const groups = getEmojiGroups()
  if (!groups.some(group => group.id === emojiCategory)) emojiCategory = groups[0]?.id ?? ''
  const active = document.activeElement
  const focusedCategory = active?.matches?.('#emoji-tabs [role=tab]') ? active.dataset.category : null
  const tabs = groups.map(group => {
    const button = document.createElement('button')
    button.type = 'button'
    button.textContent = group.icon
    button.title = group.name
    button.id = 'emoji-tab-' + group.id
    button.dataset.category = group.id
    button.setAttribute('role', 'tab')
    button.setAttribute('aria-label', group.name)
    button.setAttribute('aria-controls', 'emoji-list')
    button.setAttribute('aria-selected', String(group.id === emojiCategory))
    button.tabIndex = group.id === emojiCategory ? 0 : -1
    button.onclick = () => activateEmojiCategory(group.id, true)
    button.onkeydown = event => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault()
        activateEmojiCategory(group.id, true)
        return
      }
      if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
      const items = [...$('#emoji-tabs').children]
      const index = items.indexOf(button)
      const rtl = document.documentElement.dir === 'rtl'
      let next = null
      if (event.key === 'ArrowRight') next = index + (rtl ? -1 : 1)
      else if (event.key === 'ArrowLeft') next = index + (rtl ? 1 : -1)
      else if (event.key === 'Home') next = 0
      else if (event.key === 'End') next = items.length - 1
      event.preventDefault()
      const target = items[(next + items.length) % items.length]
      if (target) activateEmojiCategory(target.dataset.category, true)
    }
    return button
  })
  const container = $('#emoji-tabs')
  container.replaceChildren(...tabs)
  if (focusedCategory && $('#composer').open && !$('#emoji-panel').hidden) {
    const focused = tabs.find(tab => tab.dataset.category === focusedCategory)
    if (focused) focused.focus()
  }
}

function activateEmojiCategory(id, focus = false) {
  const groups = getEmojiGroups()
  const index = groups.findIndex(group => group.id === id)
  if (index < 0) return
  emojiCategory = groups[index].id
  $('#emoji-search').value = ''
  renderEmojiTabs()
  renderEmojiList('')
  if (focus) {
    const selected = [...$('#emoji-tabs').children].find(tab => tab.getAttribute('aria-selected') === 'true')
    selected?.focus()
  }
}

function renderEmojiList(query = '') {
  const term = normalizeEmojiText(query.trim())
  const groups = getEmojiGroups()
  let matches
  if (term) {
    const terms = term.split(/\s+/u)
    matches = []
    for (const group of emojiCategories) {
      for (const [emoji, keywords] of group.emojis) {
        const text = normalizeEmojiText(emoji + ' ' + keywords)
        if (terms.every(word => text.includes(word))) matches.push([emoji, keywords])
      }
    }
  } else {
    matches = groups.find(group => group.id === emojiCategory)?.emojis ?? []
  }
  const buttons = matches.map(([emoji, keywords]) => {
    const button = document.createElement('button')
    button.type = 'button'
    button.textContent = emoji
    button.title = keywords
    button.setAttribute('aria-label', tr('insert') + keywords.split(' ').slice(0, 8).join(' '))
    button.onclick = () => {
      if (insertMessageText(emoji)) rememberEmoji(emoji)
    }
    return button
  })
  const list = $('#emoji-list')
  list.setAttribute('role', 'tabpanel')
  list.setAttribute('aria-labelledby', 'emoji-tab-' + emojiCategory)
  list.replaceChildren(...buttons)
  list.scrollTop = 0
  $('#emoji-empty').hidden = !!buttons.length
  $('#emoji-tabs').hidden = !!term
}

function rememberEmoji(emoji) {
  emojiRecent = [emoji, ...emojiRecent.filter(item => item !== emoji)].slice(0, recentEmojiLimit)
  try { localStorage.setItem('whatsapp.emojis.recent', JSON.stringify(emojiRecent)) } catch {}
  if ($('#emoji-panel').hidden) return
  renderEmojiTabs()
  if (!$('#emoji-search').value.trim() && emojiCategory === 'recent') renderEmojiList('')
}

function closeEmojiPicker() {
  const panel = $('#emoji-panel')
  if (panel.hidden) return
  panel.hidden = true
  $('#emoji-toggle').setAttribute('aria-expanded', 'false')
}

function imageLabel(count) {
  return count > 1 ? tr('imageCount', { count }) : tr('image')
}

function renderImages() {
  const count = attachedImages.length
  $('#image-count').textContent = i18n.number(count) + ' / ' + i18n.number(imageLimit)
  $('#album-caption').hidden = count < 2
  $('#image-list').replaceChildren(...attachedImages.map((url, index) => {
    const item = element('div', '', 'image-item')
    const number = i18n.number(index + 1)
    const preview = new Image()
    preview.src = url
    preview.alt = tr('image') + ' ' + number
    item.append(preview, element('span', number))
    function action(name, icon, handle) {
      const button = element('button', '', 'plain ' + name + '-image')
      button.type = 'button'
      button.title = tr(name + 'Image') + ' ' + number
      button.setAttribute('aria-label', button.title)
      button.append(iconFor(icon))
      button.onclick = handle
      item.append(button)
    }
    action('replace', 'refresh', () => chooseImages(index))
    action('remove', 'trash', () => {
      setImages(attachedImages.filter((_, position) => position !== index))
      $('#send-error').hidden = true
      updateComposer(true)
      $('#message').focus()
    })
    return item
  }))
}

function clearCompletedState() {
  if (!$('#composer').hasAttribute('data-completed')) return
  $('#composer').removeAttribute('data-completed')
  $('#receipt-actions').hidden = true
  $('#receipt').textContent = ''
}

function setImages(urls) {
  clearCompletedState()
  imageReader?.abort()
  imageReader = null
  attachedImages = urls
  renderImages()
  $('#image-preview').hidden = $('#caption-label').hidden = !urls.length
  $('#text-label').hidden = !!urls.length
  $('#attach-image').hidden = !!templateDraft
  $('#message').required = !urls.length
  $('#image-input').value = ''
  $('#image-error').hidden = true
  $('.editor').classList.remove('dragging')
}

async function readImages(files, replace) {
  if (templateDraft || $('#message').readOnly || !$('#composer').open) return
  imageReader?.abort()
  const reader = new FileReader()
  imageReader = reader
  $('#image-error').hidden = $('#send-error').hidden = true
  updateComposer(true)
  function fail(key = 'invalidImage') {
    if (imageReader !== reader) return
    imageReader = null
    showError($('#image-error'), new Error(tr(key)))
    updateComposer(true)
  }
  if (replace === undefined && attachedImages.length + files.length > imageLimit) return fail('imageLimit')
  if (replace !== undefined && (files.length !== 1 || !attachedImages[replace])) return fail()
  const next = [...attachedImages]
  for (const file of files) {
    if (!/^image\/(jpeg|png|webp)$/.test(file.type)) return fail()
    if (file.size > 5 * 1024 * 1024) return fail('imageTooLarge')
    try {
      const url = await new Promise((resolve, reject) => {
        reader.onload = () => resolve(reader.result)
        reader.onerror = reader.onabort = reject
        reader.readAsDataURL(file)
      })
      // O navegador pode apresentar uma imagem mesmo com o tipo MIME errado.
      const start = url.indexOf(',') + 1
      const header = atob(url.slice(start, start + 16))
      const valid = file.type === 'image/jpeg' ? header.startsWith('\xff\xd8')
        : file.type === 'image/png' ? header.startsWith('\x89PNG\r\n\x1a\n')
        : header.startsWith('RIFF') && header.slice(8) === 'WEBP'
      if (!valid) return fail()
      const preview = new Image()
      preview.src = url
      await preview.decode()
      if (imageReader !== reader || !$('#composer').open) return
      if (preview.naturalWidth * preview.naturalHeight > 25000000) return fail()
      if (replace === undefined) next.push(url)
      else next[replace] = url
    } catch {
      return fail()
    }
  }
  setImages(next)
  updateComposer(true)
  $('#message').focus()
}

function chooseImages(replace) {
  closeEmojiPicker()
  const input = $('#image-input')
  input.multiple = replace === undefined
  input.dataset.replace = replace ?? ''
  input.click()
}

function initEditor() {
  const input = $('#image-input')
  $('#attach-image').onclick = () => chooseImages()
  input.oncancel = event => {
    event.stopPropagation()
    input.multiple = true
  }
  input.onchange = () => {
    if (input.files.length) readImages([...input.files], input.multiple ? undefined : Number(input.dataset.replace))
    input.value = ''
    input.multiple = true
  }
  const editor = $('.editor')
  editor.onpaste = event => {
    if (!event.clipboardData.files.length) return
    event.preventDefault()
    readImages([...event.clipboardData.files])
  }
  editor.ondragover = event => {
    if (!event.dataTransfer.types.includes('Files')) return
    event.preventDefault()
    if (!templateDraft && !$('#message').readOnly) editor.classList.add('dragging')
  }
  editor.ondragleave = event => {
    if (!editor.contains(event.relatedTarget)) editor.classList.remove('dragging')
  }
  editor.ondrop = event => {
    editor.classList.remove('dragging')
    if (!event.dataTransfer.files.length) return
    event.preventDefault()
    readImages([...event.dataTransfer.files])
  }

  for (const button of document.querySelectorAll('.editor-tools [data-format]')) {
    button.onclick = () => applyFormat(button.dataset.format)
  }
  const toggle = $('#emoji-toggle')
  toggle.hidden = !window.WHATSAPP_EMOJIS
  const panel = $('#emoji-panel')
  const field = $('#message')
  toggle.onclick = () => {
    const open = panel.hidden
    panel.hidden = !open
    toggle.setAttribute('aria-expanded', String(open))
    if (open) {
      renderEmojiTabs()
      renderEmojiList($('#emoji-search').value)
      $('#emoji-search').focus()
    } else field.focus()
  }
  $('#emoji-search').oninput = event => renderEmojiList(event.target.value)
  $('#emoji-search').onkeydown = event => {
    if (event.key === 'Enter') event.preventDefault()
  }
  panel.onkeydown = event => {
    if (event.key !== 'Escape') return
    event.preventDefault()
    event.stopPropagation()
    closeEmojiPicker()
    field.focus()
  }
  field.onkeydown = event => {
    if (!(event.ctrlKey || event.metaKey) || event.altKey) return
    const key = event.key.toLowerCase()
    if (key === 'b' || key === 'i') {
      event.preventDefault()
      applyFormat(key === 'b' ? 'bold' : 'italic')
    }
  }
  document.addEventListener('click', event => {
    const path = event.composedPath()
    if (panel.hidden || path.some(node => node instanceof Element && node.matches('.editor-tools, #emoji-panel'))) return
    closeEmojiPicker()
  })
  renderEmojiTabs()
  renderEmojiList('')
}

let actionAudio

// Ativar durante o gesto do utilizador, antes de aguardar a confirmação da API.
function prepareActionSound() {
  if (!window.AudioContext) return
  try {
    actionAudio ??= new AudioContext()
    if (actionAudio.state !== 'running') actionAudio.resume().catch(() => {})
  } catch {
    // O áudio é opcional e nunca deve impedir a operação.
  }
}

function playActionSound() {
  if (actionAudio?.state !== 'running') return
  const tone = actionAudio.createOscillator()
  const volume = actionAudio.createGain()
  const now = actionAudio.currentTime
  tone.frequency.setValueAtTime(550, now)
  tone.frequency.exponentialRampToValueAtTime(880, now + 0.075)
  volume.gain.setValueAtTime(0, now)
  volume.gain.linearRampToValueAtTime(0.12, now + 0.008)
  volume.gain.exponentialRampToValueAtTime(0.0001, now + 0.14)
  tone.connect(volume).connect(actionAudio.destination)
  tone.start(now)
  tone.stop(now + 0.14)
}

function showSendSuccess(dialog) {
  if (dialog === $('#composer')) {
    clearTimeout(messageUnlockTimer)
    messageUnlockTimer = setTimeout(() => {
      messageUnlockTimer = undefined
      $('#message').value = ''
      if ($('#composer').open) updateComposer()
    }, 2000)
  }
  const notice = $('#send-success-template').content.firstElementChild.cloneNode(true)
  dialog.append(notice)
  setTimeout(() => notice.remove(), 1500)
  notifyActionSuccess(() => dialog.open && notice.isConnected)
}

function notifyActionSuccess(active = () => true) {
  const current = session
  prepareActionSound()
  const play = () => {
    if (current !== session || !active()) return
    try {
      playActionSound()
    } catch {
      // Uma falha de reprodução não altera o resultado da operação.
    }
  }
  // Uma confirmação rápida pode chegar antes da ativação solicitada pelo clique.
  if (actionAudio?.state === 'suspended') {
    actionAudio.addEventListener('statechange', play, { once: true, signal: AbortSignal.timeout(1500) })
  } else play()
}

async function sendMessage(event) {
  event.preventDefault()
  updateComposer()
  if ($('#send').disabled || !$('#composer').open) return
  if (templateDraft) return saveTemplate()
  const edit = scheduleDraft
  const messageValue = $('#message').value
  const message = messageValue.trim() ? messageValue : undefined
  const revisions = previewIsCurrent(messageValue) ? messagePreview.revisions : undefined
  const updatePersonalization = messageValue !== edit?.originalMessage
  if (updatePersonalization && hasPlaceholders(messageValue) && !revisions) {
    showError($('#send-error'), new Error(tr('waitForPreviewBeforeSending')))
    if (typeof renderMessagePreview === 'function') renderMessagePreview()
    return
  }
  const media = attachedImages.length > 1 ? { images: attachedImages } : { image: attachedImages[0] }
  const options = { message, ...media, ...(updatePersonalization ? {
    locale: i18n.locale, resolvePlaceholders: true, timeZone: panelTime.zone(),
    ...(revisions ? { placeholderRevisions: revisions } : {})
  } : {}) }
  const current = session
  sending = true
  $('#composer .send-success')?.remove()
  $('#receipt').textContent = ''
  $('#send-error').hidden = true
  updateComposer()
  const times = $('#schedule').draft.values
  const scheduledAt = times[0]
  const timing = times.length > 1 ? { scheduledAts: times } : { scheduledAt }
  if (!scheduledAt) prepareActionSound()
  const confirmSubmission = () => {
    controlsRead = 0
    setImages([])
    clearAttempt()
    submission = null
    if (online && !$('#history').hidden) void loadHistory(historyOffset)
  }
  const showReceipt = text => {
    $('#receipt').textContent = text
    if (!$('#composer').open || !online) {
      $('#recovery').textContent = text
      $('#recovery').hidden = false
    }
  }
  const scheduled = sendId => {
    $('#schedule').value = ''
    $('#message').value = ''
    $('#send-error').hidden = true
    resetMessagePreview()
    if (online && !$('#schedules').hidden) void loadSchedules()
    showReceipt(times.length > 1 ? tr('scheduledMany', { count: times.length }) : tr('messageScheduledFor') + new Date(scheduledAt).toLocaleString(i18n.locale, { timeZone: panelTime.zone() }) + ' · ID ' + sendId)
    const completed = $('#receipt-actions')
    if (completed) {
      $('#composer').setAttribute('data-completed', '')
      completed.hidden = false
    }
  }
  const accepted = (channel, sendId, total = 1) => {
    confirmSubmission()
    if (scheduledAt) return scheduled(sendId)
    resetMessagePreview()
    $('#message').value = ''
    if (online && $('#composer').open) {
      closeComposer()
      if (total > 1 && (total - 1) * effectiveInterval() >= 60000 && !$('#dashboard').hidden) {
        $('#queues-tab').click()
        $('#queues-tab').focus()
      } else void showReports(channel, sendId, { notifyOnSuccess: true })
      return
    }
    // A admissão é definitiva. Só a consulta do relatório depende da reconexão.
    showReceipt(tr('alreadyAccepted') + sendId + tr('checkHistory'))
    if ($('#composer').open) {
      $('#composer').setAttribute('data-completed', '')
      acceptedPending = { session: current, channel, sendId }
    }
  }
  async function submit(allowDuplicate) {
    const bodyOptions = allowDuplicate ? { ...options, allowDuplicate: true } : options
    if (edit) {
      const { path, revision } = edit
      await request(path, 'PUT', { revision, scheduledAt, ...bodyOptions })
      if (current !== session) return
      closeComposer()
      if (!$('#schedules').hidden) void loadSchedules(scheduleOffset)
      if (!$('#history').hidden) void loadHistory(historyOffset)
      return
    }
    if (batchDraft) {
      const draft = batchDraft
      const { recipients, channelIds, version } = draft
      const response = await request('/api/messages/batch', 'POST', {
        recipients, channelIds, version, ...timing, ...bodyOptions
      })
      const result = await response.json()
      if (!result?.sendId) throw new Error(tr('sendUnconfirmed'))
      if (current !== session || batchDraft !== draft) return
      if (draft.selectionVersion === selectionVersion) clearSelection()
      resetTargetPicker()
      batchDraft = null
      accepted({ batch: true, name: tr('multipleSelection') }, result.sendId, result.total)
      return
    }
    if (targetChannel) {
      const channel = targetChannel
      const result = await channelRequest('/' + channel.id + '/send', 'POST', {
        version: channel.version, ...timing, ...bodyOptions,
        ...(channel.skipped ? { expectedRecipients: channel.recipients } : {})
      })
      if (!result?.sendId) throw new Error(tr('sendUnconfirmed'))
      if (current === session && targetChannel === channel) accepted(channel, result.sendId, result.total)
      return
    }
    const to = groupId ?? selectedPhone ?? typedRecipient()
    const wait = sendControls && controlsRead + sendControls.waitMs - Date.now()
    if (scheduledAt || wait > 15000 || (sendControls?.pending && effectiveInterval() >= 15000)) {
      const response = await request('/api/messages/async', 'POST', { to, ...timing, ...bodyOptions })
      const result = await response.json().catch(() => null)
      if (current !== session) return
      if (response.status !== 202 || !result?.sendId) throw new Error(tr('sendUnconfirmed'))
      accepted({ name: to, direct: { target: to, mode: groupId ? 'group' : 'person' } }, result.sendId)
      return
    }
    const response = await request('/api/messages/send', 'POST', { to, ...bodyOptions })
    const result = await response.json().catch(() => null)
    if (current !== session) return
    if (response.status !== 202 || !result?.id) throw new Error(tr('sendUnconfirmed'))
    confirmSubmission()
    resetMessagePreview()
    showReceipt(tr('messageSentId') + result.id)
    showSendSuccess($('#composer'))
  }
  try {
    try {
      await submit(false)
    } catch (error) {
      if (current !== session) return
      if (error.errorKey !== 'duplicateSend') throw error
      const confirmed = await askConfirmation(tr('duplicateSendTitle'), tr('duplicateSendDescription'), tr('sendDuplicateAnyway'), true)
      if (!confirmed || current !== session || !online || !$('#composer').open) return
      await submit(true)
    }
  } catch (error) {
    if (current !== session) return
    if (['restrictedSend', 'sendQuota'].includes(error.errorKey)) void loadSendControls()
    if (targetChannel && (error.errorKey === 'theRecipientsChangedCloseAndReviewThe' || error.status === 404)) {
      targetChannel.stale = true
      if (online) void loadChannels()
    }
    if (batchDraft && (error.errorKey === 'theRecipientsChangedCloseAndReviewTheLabel' || error.errorKey === 'channelNotFound')) {
      batchDraft.stale = true
      if (online && batchDraft.channelIds.length) void loadChannels()
    }
    if (error.status === 403 && groupId) {
      const group = groups.find(item => item.id === groupId)
      if (group) group.canSend = false
      renderGroups()
    }
    showError($('#send-error'), error)
    if (error.status === 409 && (error.errorKey === 'customPlaceholderValuesChanged' || /personalizados|placeholders? mudaram/i.test(error.message))) {
      resetMessagePreview()
      if (typeof renderMessagePreview === 'function') renderMessagePreview()
    }
    if (error.safe && [502, 503, 504].includes(error.status)) {
      $('#send-error').textContent += tr('theMessageWasNeverSubmittedYouCan')
    } else if (!error.status || [502, 503, 504].includes(error.status)) {
      $('#send-error').textContent += tr('checkHistoryAndTheConversationBeforeStarting')
    }
  } finally {
    if (current === session) {
      sending = false
      updateComposer()
      void loadQueues()
      void loadActivity()
      if ($('#composer').open) $('#message').focus()
    }
  }
}

const labels = () => ({
  connected: tr('connected'), disconnected: tr('disconnected'),
  reconnecting: tr('reconnecting'), connecting: tr('connecting')
})

let activityVersion = 0
let lastActivity
function resetActivity(message) {
  ++activityVersion
  lastActivity = null
  $('#activity').hidden = !message
  $('#activity-summary').hidden = $('#activity-progress').hidden = $('#activity-issues').hidden = true
  $('#activity-error').hidden = !message
  const error = $('#activity-error span')
  if (error.textContent !== (message ?? '')) error.textContent = message ?? ''
  for (const count of document.querySelectorAll('#activity-summary strong')) count.textContent = '–'
  $('#activity-failed').classList.remove('has-issues')
  $('#activity-progress span').textContent = ''
  $('#activity-progress progress').removeAttribute('value')
  $('#activity-progress progress').removeAttribute('max')
}

function renderActivity(data) {
  $('#activity').hidden = $('#activity-summary').hidden = false
  $('#activity-error').hidden = true
  for (const key of ['sent', 'scheduled', 'failed']) {
    const counter = $('#activity-' + key + ' strong')
    const value = i18n.number(data[key])
    if (counter.textContent !== value) counter.textContent = value
  }
  $('#activity-scheduled span').textContent = tr(data.scheduled === 1 ? 'scheduled' : 'activityScheduled')
  $('#activity-failed').classList.toggle('has-issues', data.failed > 0)
  $('#activity-issues').hidden = !data.failed
  $('#activity-progress').hidden = !data.total
  if (data.total) {
    const progress = $('#activity-progress progress')
    progress.max = data.total
    progress.value = data.done
    const text = $('#activity-progress span')
    const label = tr(data.paused ? 'paused' : 'activityProcessing') + ' · ' + tr('activityProgress', data)
    if (text.textContent !== label) text.textContent = label
  }
}

async function loadActivity() {
  if (!online || $('#dashboard').hidden) return
  const version = ++activityVersion
  const period = panelTime.todayPeriod()
  try {
    const response = await request('/api/history/summary?' + new URLSearchParams(period))
    const data = await response.json()
    if (version !== activityVersion) return
    const previous = lastActivity
    const recovered = !$('#activity-error').hidden
    lastActivity = { ...data, from: period.from }
    renderActivity(data)
    if (!$('#history').hidden && (previous || recovered)) {
      const filter = $('#history-status').value
      const key = { sentToday: 'sent', failedToday: 'failed', scheduled: 'scheduled', processing: 'total' }[filter]
      if (key && (recovered || period.from !== previous.from)) void loadHistory()
      else if (key && data[key] !== previous[key]) void loadHistory(historyOffset)
    }
  } catch (error) {
    if (version === activityVersion) resetActivity(error.status === 429 ? error.message : tr('activityUnavailable'))
  }
}

let storageReport, storageState
let storageVersion = 0

async function loadStorage() {
  const version = ++storageVersion
  storageState = 'loading'
  renderStorage()
  try {
    const data = await (await request('/auth/storage')).json()
    if (version !== storageVersion) return
    storageReport = data
    storageState = undefined
  } catch {
    if (version !== storageVersion) return
    storageState = 'storageUnavailable'
  }
  renderStorage()
}

function storageSize(bytes) {
  const units = ['byte', 'kilobyte', 'megabyte', 'gigabyte', 'terabyte', 'petabyte']
  let index = 0
  while (bytes >= 1000 && index < units.length - 1) {
    bytes /= 1000
    index++
  }
  return new Intl.NumberFormat(i18n.locale, {
    style: 'unit', unit: units[index], maximumFractionDigits: 2
  }).format(bytes)
}

function renderStorage() {
  const report = $('#storage-report')
  const status = $('#storage-status')
  $('#storage-refresh').disabled = storageState === 'loading'
  status.classList.toggle('error', storageState === 'storageUnavailable')
  status.textContent = storageState ? tr(storageState) : ''
  report.hidden = !storageReport
  if (!storageReport) return

  const percent = new Intl.NumberFormat(i18n.locale, { style: 'percent', maximumFractionDigits: 1 })
  const { data, externalCache, applicationBytes, categories, measuredAt } = storageReport
  const content = document.createDocumentFragment()
  function addVolume(volume, external) {
    const section = element('div', '', 'storage-volume')
    if (external) section.append(element('h3', tr('storageExternal')))
    const heading = element('div', '', 'storage-line')
    heading.append(element('strong', tr('storageCapacity', { size: storageSize(volume.capacityBytes) })),
      element('span', tr('storagePercent', { percent: percent.format(volume.usedPercent / 100) })))
    const bar = element('div', '', 'storage-bar')
    const fill = element('span', '')
    fill.style.width = volume.usedPercent + '%'
    bar.append(fill)
    section.append(heading, bar)
    if (volume.usedPercent >= 80) {
      const critical = volume.usedPercent >= 90
      section.dataset.level = critical ? 'critical' : 'warning'
      const alert = element('p', tr(critical ? 'storageCritical' : 'storageWarning'))
      alert.setAttribute('role', 'alert')
      section.append(alert)
    }
    const stats = element('dl', '')
    for (const [label, size] of [['storageUsed', volume.usedBytes], ['available', volume.availableBytes],
      ['storageApp', volume.applicationBytes]]) {
      const item = element('div', '')
      item.append(element('dt', tr(label)), element('dd', storageSize(size)))
      stats.append(item)
    }
    section.append(stats)
    content.append(section)
  }
  addVolume(data, false)
  if (externalCache) addVolume(externalCache, true)
  const distribution = element('div', '', 'storage-bar')
  const legend = element('ul', '', 'storage-legend')
  for (const { key, bytes, percent: share } of categories) {
    const segment = element('span', '')
    segment.dataset.category = key
    segment.style.width = share + '%'
    distribution.append(segment)
    const row = element('li', '')
    row.dataset.category = key
    row.append(element('span', tr('storage_' + key)), element('span', percent.format(share / 100)),
      element('bdi', storageSize(bytes)))
    legend.append(row)
  }
  const total = element('div', '', 'storage-line storage-total')
  total.append(element('strong', tr('storageTotal')), element('strong', storageSize(applicationBytes)))
  const time = element('time', tr('storageMeasured', { time: queueTime(measuredAt, 'medium') }), 'settings-hint')
  time.dateTime = measuredAt
  content.append(element('h3', tr('storageBreakdown')), distribution, legend, total, time)
  report.replaceChildren(content)
}

let lastQueue
let queueVersion = 0
async function loadDiagnostics() {
  const version = ++queueVersion
  const details = $('#diagnostics')
  if ($('#settings-page').hidden || !details.open) {
    lastQueue = undefined
    $('#queue').textContent = tr('checkingQueue')
    return
  }
  const queue = await request('/api/queue').then(response => response.json()).catch(() => null)
  if (version === queueVersion) renderQueue(queue)
}

function renderQueue(queue) {
  lastQueue = queue
  const bar = $('#queue')
  if (!queue) {
    bar.textContent = tr('queueUnavailable')
    return
  }
  const states = { paused: tr('paused'), processing: tr('processing'), idle: tr('available') }
  const state = document.createElement('span')
  state.className = 'badge'
  state.textContent = states[queue.state]
  const counts = tr('queueCounts', queue) +
    (queue.scheduled ? ' · ' + tr('scheduledMessages') + ' ' + i18n.number(queue.scheduled) : '')
  const content = document.createDocumentFragment()
  content.append(state, ' ', counts)
  if (queue.blocked || queue.circuit === 'open') {
    const warning = document.createElement('b')
    warning.textContent = [
      queue.blocked && i18n.number(queue.blocked) + tr('blockedOperations'),
      queue.circuit === 'open' && tr('whatsappTemporarilyUnavailable')
    ].filter(Boolean).join(' · ')
    content.append(' ', warning)
  }
  if (bar.textContent !== content.textContent) bar.replaceChildren(content)
}

let lastState
function renderConnection(state) {
  lastState = state
  document.body.toggleAttribute('data-whatsapp-offline', state.status !== 'connected')
  $('#status').textContent = labels()[state.status]
  $('#status').classList.toggle('connected', state.status === 'connected')
  const canDisconnect = state.paired || !!state.sessionId || (state.status === 'disconnected' && !state.qrAvailable)
  $('#pairing').hidden = canDisconnect
  $('#logout').hidden = !canDisconnect
  $('#account-status').textContent = state.paired ? tr('linkedAccount')
    : canDisconnect ? tr('connectionInterrupted') : tr('noLinkedAccount')
  $('#account-info').textContent = state.paired
    ? tr('disconnectTheCurrentDeviceToSwitchAccounts')
    : canDisconnect ? tr('disconnectToStartANewConnection')
    : tr('returnToTheDashboardToLinkWhatsapp')
  $('#logout-hint').hidden = !canDisconnect
}

const webhookPath = '/api/chat/webhook'
const webhookQueuePath = webhookPath + '/queue'
const webhookQueuePage = '/settings/webhook-queue'
const webhookTypes = {
  apiKey: 'chatWebhookApiKey', basic: 'chatWebhookBasic', header: 'chatWebhookHeaders'
}
let webhookSettings, webhookFeedback
let webhookReading = false, webhookSaving = false, webhookReadFailed = false
let webhookDirty = false, webhookDeliveryDirty = false
let webhookReadAt = 0
let webhookFieldId = 0

function webhookResultDetail({ status, error }) {
  const labels = {
    network: 'chatWebhookNetworkError', timeout: 'chatWebhookTimeout', destination: 'chatWebhookDestinationBlocked',
    credentials: 'chatWebhookSecretsUnavailable'
  }
  return status ? 'HTTP ' + i18n.number(status) : labels[error] ? tr(labels[error]) : '—'
}

function webhookOrigin(url) {
  try { return new URL(url).origin } catch { return '' }
}

function validWebhookUrl(value) {
  if (!/^https?:\/\/[^/]/i.test(value) || /[\s\u0000-\u001f\u007f\\#]/u.test(value)) return false
  try {
    const url = new URL(value)
    return !url.username && !url.password && url.href.length <= 4096
  } catch {
    return false
  }
}

function renderChatWebhook() {
  const disabled = !webhookSettings || webhookSaving
  for (const id of ['url', 'save', 'delivery']) $('#chat-webhook-' + id).disabled = disabled
  const url = $('#chat-webhook-url')
  $('#chat-webhook-enabled').disabled = disabled || url.hasAttribute('aria-invalid') || !validWebhookUrl(url.value.trim())
  $('#chat-webhook-origin').hidden = !$('#chat-webhook-delivery .webhook-entry[data-id]') ||
    webhookOrigin($('#chat-webhook-url').value) === webhookOrigin(webhookSettings?.url)
  const pending = webhookReadFailed ? tr('chatWebhookStatusUnavailable')
    : webhookSettings ? tr('chatWebhookPending', { count: webhookSettings.pending })
    : tr(sessionId ? 'loading' : 'chatWebhookLinkAccount')
  const last = webhookSettings?.lastAttempt
  let summary = ''
  if (webhookSettings && !webhookReadFailed) {
    if (last) {
      const result = tr(last.result === 'delivered' ? 'chatWebhookDelivered' : 'failed')
      const detail = webhookResultDetail(last)
      summary = tr('chatWebhookLastAttempt', { time: queueTime(last.at), result, detail })
    } else summary = tr('chatWebhookNoAttempts')
  }
  for (const [id, value] of [['pending', pending], ['last-attempt', summary], ['feedback', webhookFeedback ? tr(webhookFeedback) : '']]) {
    const node = $('#chat-webhook-' + id)
    if (node.textContent !== value) node.textContent = value
    node.hidden = !value
  }
}

function webhookLabel(key) {
  const label = element('span', tr(key))
  label.dataset.webhookLabel = key
  return label
}

function webhookButton(key) {
  const button = element('button', '', 'plain')
  button.type = 'button'
  button.append(webhookLabel(key))
  return button
}

function webhookCheckbox(key, name, checked) {
  const label = element('label', '', 'check')
  const input = document.createElement('input')
  input.type = 'checkbox'
  input.name = name
  input.checked = checked
  label.append(input, webhookLabel(key))
  return label
}

function appendWebhookEntry(group, entry = {}) {
  const type = group.dataset.webhookType
  const row = element('div', '', 'webhook-entry')
  if (entry.id) row.dataset.id = entry.id
  const fields = element('div', '', 'webhook-entry-fields')
  const field = (name, key, initial = '', reveal = false) => {
    const secret = name !== 'name'
    const wrapper = element('div', '', 'webhook-field')
    const label = document.createElement('label')
    const control = element('span', '', 'field')
    const input = document.createElement('input')
    input.id = 'webhook-field-' + ++webhookFieldId
    label.htmlFor = input.id
    input.name = name
    input.type = secret ? 'password' : 'text'
    input.dir = 'ltr'
    input.spellcheck = false
    input.autocomplete = secret ? 'new-password' : 'off'
    input.maxLength = secret ? 4096 : 128
    input.required = !secret || !entry.id
    input.value = initial
    if (secret && entry.id) input.placeholder = '••••••••'
    control.append(input)
    if (reveal) {
      const button = element('button', '', 'plain credential-reveal')
      button.type = 'button'
      button.append(iconFor('eye'))
      button.onclick = () => showCredential(input, button, input.type === 'password')
      showCredential(input, button, false)
      control.append(button)
    }
    label.append(webhookLabel(key))
    wrapper.append(label, control)
    fields.append(wrapper)
  }
  if (type === 'apiKey' || type === 'header') {
    field('name', 'chatWebhookHeaderName', entry.name ?? (type === 'apiKey' ? 'X-API-Key' : ''))
  }
  if (type === 'basic') field('username', 'chatWebhookUsername')
  field('value', { apiKey: 'chatWebhookKey', basic: 'chatWebhookPassword', header: 'value' }[type], '', type === 'apiKey')
  const actions = element('div', '', 'row')
  const remove = webhookButton('remove')
  remove.onclick = () => {
    for (const input of fields.querySelectorAll('input')) input.value = ''
    row.remove()
    group.querySelector('[data-add]').focus()
    editChatWebhook(true)
  }
  actions.append(remove)
  row.append(webhookCheckbox('chatWebhookEnableEntry', 'enabled', entry.enabled ?? true), fields, actions)
  group.querySelector('.webhook-entry-list').append(row)
  return fields.querySelector('input')
}

function initChatWebhookDelivery() {
  const delivery = $('#chat-webhook-delivery')
  for (const [type, key] of Object.entries(webhookTypes)) {
    const group = element('fieldset', '', 'webhook-group')
    group.dataset.webhookType = type
    const legend = document.createElement('legend')
    legend.append(webhookLabel(key))
    const controls = element('div', '', 'row')
    if (type !== 'header') controls.append(webhookCheckbox('chatWebhookEnableType', 'typeEnabled', false))
    const add = webhookButton('add')
    add.dataset.add = ''
    add.onclick = () => {
      appendWebhookEntry(group).focus()
      editChatWebhook(true)
    }
    controls.append(add)
    group.append(legend, controls, element('div', '', 'webhook-entry-list'))
    delivery.append(group)
  }
  delivery.oninput = () => editChatWebhook(true)
  delivery.addEventListener('invalid', () => { $('#chat-webhook-options').open = true }, true)
}

function chatWebhookDeliveryPayload() {
  const delivery = { enabledTypes: [], credentials: [], headers: [] }
  for (const group of document.querySelectorAll('[data-webhook-type]')) {
    const type = group.dataset.webhookType
    if (group.querySelector('[name=typeEnabled]')?.checked) delivery.enabledTypes.push(type)
    for (const row of group.querySelectorAll('.webhook-entry')) {
      const { id } = row.dataset
      const entry = { id, enabled: row.querySelector('[name=enabled]').checked }
      for (const name of ['name', 'username', 'value']) {
        const field = row.querySelector('[name=' + name + ']')
        if (field && (name === 'name' || field.value)) entry[name] = field.value
      }
      if (type === 'header') delivery.headers.push(entry)
      else delivery.credentials.push({ ...entry, type })
    }
  }
  return delivery
}

function fillChatWebhook(data) {
  $('#chat-webhook-url').value = data?.url ?? ''
  $('#chat-webhook-enabled').setAttribute('aria-checked', String(!!data?.enabled))
  const delivery = data?.delivery
  for (const group of document.querySelectorAll('[data-webhook-type]')) {
    const type = group.dataset.webhookType
    for (const input of group.querySelectorAll('.webhook-entry-fields input')) input.value = ''
    group.querySelector('.webhook-entry-list').replaceChildren()
    if (type !== 'header') group.querySelector('[name=typeEnabled]').checked = delivery?.enabledTypes.includes(type) ?? false
    const entries = type === 'header' ? delivery?.headers : delivery?.credentials.filter(entry => entry.type === type)
    for (const entry of entries ?? []) appendWebhookEntry(group, entry)
  }
  webhookDirty = webhookDeliveryDirty = false
}

function clearChatWebhookError() {
  $('#chat-webhook-url').removeAttribute('aria-invalid')
  $('#chat-webhook-error').hidden = true
  $('#chat-webhook-error').textContent = ''
}

function rejectWebhookUrl(error) {
  $('#chat-webhook-enabled').setAttribute('aria-checked', 'false')
  $('#chat-webhook-url').setAttribute('aria-invalid', 'true')
  showError($('#chat-webhook-error'), error)
}

function editChatWebhook(delivery = false) {
  webhookDirty = true
  webhookDeliveryDirty ||= delivery
  webhookFeedback = undefined
  if (!delivery || !$('#chat-webhook-url').hasAttribute('aria-invalid')) clearChatWebhookError()
  if (!delivery && !validWebhookUrl($('#chat-webhook-url').value.trim())) {
    rejectWebhookUrl({ message: tr('chatWebhookUrlFormat') })
  }
  renderChatWebhook()
}

function resetChatWebhook() {
  webhookSettings = webhookFeedback = undefined
  webhookReading = webhookSaving = webhookReadFailed = false
  webhookReadAt = 0
  $('#chat-webhook-options').open = false
  fillChatWebhook()
  clearChatWebhookError()
  renderChatWebhook()
}

async function loadChatWebhook() {
  if (!sessionId || webhookReading || webhookSaving || Date.now() - webhookReadAt < 3000) return
  const current = session
  const previous = webhookSettings
  webhookReading = true
  webhookReadAt = Date.now()
  try {
    const data = await (await request(webhookPath)).json()
    if (session !== current || webhookSaving || webhookSettings !== previous) return
    if (!webhookDirty && (!previous || previous.url !== data.url || previous.enabled !== data.enabled ||
        JSON.stringify(previous.delivery) !== JSON.stringify(data.delivery))) fillChatWebhook(data)
    webhookSettings = data
    webhookReadFailed = false
  } catch {
    if (session === current && !webhookSaving && webhookSettings === previous) webhookReadFailed = true
  } finally {
    if (session === current) {
      webhookReading = false
      renderChatWebhook()
    }
  }
}

function initChatWebhook() {
  const url = $('#chat-webhook-url')
  const toggle = $('#chat-webhook-enabled')
  const submit = $('#chat-webhook-save')
  initChatWebhookDelivery()
  url.oninput = () => editChatWebhook()
  url.oninvalid = event => {
    event.preventDefault()
    editChatWebhook()
    url.focus()
  }
  toggle.onclick = () => {
    toggle.setAttribute('aria-checked', String(toggle.getAttribute('aria-checked') !== 'true'))
    editChatWebhook()
  }
  $('#chat-webhook-form').onsubmit = async event => {
    event.preventDefault()
    if (!webhookSettings || webhookSaving || !sessionId) return
    const current = session
    const targetUrl = url.value.trim()
    if (!validWebhookUrl(targetUrl) && (targetUrl || toggle.getAttribute('aria-checked') === 'true')) {
      editChatWebhook()
      url.focus()
      return
    }
    const body = { url: targetUrl, enabled: toggle.getAttribute('aria-checked') === 'true' }
    if (webhookDeliveryDirty) body.delivery = chatWebhookDeliveryPayload()
    else if (!targetUrl && (webhookSettings.delivery?.credentials.length || webhookSettings.delivery?.headers.length)) {
      body.delivery = { enabledTypes: [], credentials: [], headers: [] }
    }
    webhookSaving = true
    webhookFeedback = 'saving'
    clearChatWebhookError()
    renderChatWebhook()
    let invalidUrl = false
    try {
      const data = await (await request(webhookPath, 'PUT', body)).json()
      if (session !== current) return
      webhookSettings = data
      webhookReadFailed = false
      fillChatWebhook(data)
      webhookFeedback = 'settingsSaved'
    } catch (error) {
      if (session !== current) return
      webhookFeedback = undefined
      invalidUrl = error.errorKey === 'chatWebhookInvalidUrl'
      if (invalidUrl) rejectWebhookUrl(error)
      else showError($('#chat-webhook-error'), error)
    } finally {
      if (session === current) {
        webhookSaving = false
        renderChatWebhook()
        if (!$('#settings-page').hidden && (document.activeElement === document.body || document.activeElement === submit)) {
          (invalidUrl ? url : submit).focus({ preventScroll: true })
        }
      }
    }
  }
  resetChatWebhook()
}

let webhookQueueData, webhookQueueRead, webhookQueueAction, webhookQueueFeedback
let webhookQueueLoadError, webhookQueueActionError
let webhookQueueCursors = [null]

function renderWebhookQueue() {
  const total = $('#webhook-queue-total')
  const data = webhookQueueData
  const label = data ? tr('chatWebhookPending', { count: data.total })
    : sessionId ? (webhookQueueLoadError ? '' : tr('loading')) : tr('chatWebhookQueueLinkAccount')
  if (total.textContent !== label) total.textContent = label
  const feedback = $('#webhook-queue-feedback')
  const message = webhookQueueFeedback ? tr(webhookQueueFeedback.key, webhookQueueFeedback)
    : data && !data.items.length ? tr('chatWebhookQueueEmpty') : ''
  if (feedback.textContent !== message) feedback.textContent = message
  feedback.hidden = !message
  const error = $('#webhook-queue-error')
  const problem = webhookQueueActionError || webhookQueueLoadError
  if (problem) showError(error, problem)
  else error.hidden = true
  const page = webhookQueueCursors.length
  const busy = !!(webhookQueueAction || (webhookQueueRead && !webhookQueueRead.automatic))
  $('#webhook-queue-refresh').disabled = !sessionId || busy
  $('#webhook-queue-clear').disabled = !data?.total || busy
  $('#webhook-queue-pagination').hidden = !(page > 1 || data?.next)
  $('#webhook-queue-previous').disabled = page === 1 || busy
  $('#webhook-queue-next').disabled = !data?.next || busy
  $('#webhook-queue-previous').textContent = tr('previous')
  $('#webhook-queue-next').textContent = tr('next')
  $('#webhook-queue-page-number').textContent = tr('page') + i18n.number(page)
  for (const button of $('#webhook-queue-items').querySelectorAll('button[data-action]')) {
    if (busy) button.setAttribute('aria-disabled', 'true')
    else button.removeAttribute('aria-disabled')
  }
}

function renderWebhookQueueItems() {
  const list = $('#webhook-queue-items')
  const active = document.activeElement
  const focused = list.contains(active)
    ? { id: active.closest('li').dataset.id, action: active.dataset.action } : null
  const states = {
    ready: 'chatWebhookQueueReady', waiting: 'chatWebhookQueueWaiting', in_flight: 'inProgress'
  }
  const rows = (webhookQueueData?.items ?? []).map(item => {
    const row = element('li', '', 'webhook-queue-item')
    row.dataset.id = item.id
    const id = element('code', item.id)
    id.dir = 'ltr'
    id.id = 'webhook-event-' + item.id
    const facts = element('dl', '', 'webhook-queue-facts')
    for (const [label, value] of [
      ['chatWebhookQueueEvent', id],
      ['chatWebhookQueueType', item.messageType === 'text' ? tr('chatWebhookQueueText') : i18n.chatText(item.messageType)],
      ['chatWebhookQueueState', tr(states[item.state])],
      ['chatWebhookQueueAttempts', i18n.number(item.attempts)],
      ['chatWebhookQueueNextAttempt', queueTime(item.nextAttemptAt, 'medium')],
      ['chatWebhookQueueLastError', item.lastError ? webhookResultDetail(item.lastError) : '—']
    ]) {
      const field = element('div', '')
      const description = element('dd', '')
      description.append(value)
      field.append(element('dt', tr(label)), description)
      facts.append(field)
    }
    const actions = element('div', '', 'webhook-queue-actions')
    for (const [action, key] of [['retry', 'chatWebhookQueueRetry'], ['cancel', 'chatWebhookQueueCancel']]) {
      const button = element('button', tr(key), action === 'cancel' ? 'outline' : 'plain')
      button.type = 'button'
      button.dataset.action = action
      button.setAttribute('aria-describedby', id.id)
      button.disabled = action === 'retry' && item.state !== 'waiting'
      button.onclick = () => updateWebhookQueue(action, item.id)
      actions.append(button)
    }
    row.append(facts, actions)
    return row
  })
  list.replaceChildren(...rows)
  if (focused && !$('#webhook-queue-page').hidden) {
    const row = rows.find(row => row.dataset.id === focused.id)
    const button = row?.querySelector(`button[data-action="${focused.action}"]:enabled`) ||
      row?.querySelector('button:enabled') || $('#panel h1')
    button.focus({ preventScroll: true })
  }
}

function resetWebhookQueue() {
  webhookQueueData = webhookQueueRead = webhookQueueAction = webhookQueueFeedback = undefined
  webhookQueueLoadError = webhookQueueActionError = undefined
  webhookQueueCursors = [null]
  renderWebhookQueueItems()
  renderWebhookQueue()
}

async function loadWebhookQueue(cursors = webhookQueueCursors, automatic = false) {
  if (!sessionId || location.pathname !== webhookQueuePage || webhookQueueAction ||
      (webhookQueueRead && (automatic || !webhookQueueRead.automatic))) return
  const read = webhookQueueRead = { automatic }
  if (!automatic) {
    webhookQueueLoadError = undefined
    renderWebhookQueue()
  }
  const after = cursors.at(-1)
  try {
    const data = await (await request(webhookQueuePath + (after ? '?after=' + encodeURIComponent(after) : ''))).json()
    if (webhookQueueRead !== read) return
    const changed = JSON.stringify(webhookQueueData?.items) !== JSON.stringify(data.items)
    webhookQueueData = data
    webhookQueueCursors = cursors
    webhookQueueLoadError = undefined
    if (changed) renderWebhookQueueItems()
  } catch (error) {
    if (webhookQueueRead === read) webhookQueueLoadError = error
  } finally {
    if (webhookQueueRead === read) {
      webhookQueueRead = undefined
      renderWebhookQueue()
    }
  }
}

function refreshVisibleWebhookQueue() {
  if (location.pathname === webhookQueuePage && !document.hidden && webhookQueueCursors.length === 1) {
    void loadWebhookQueue(webhookQueueCursors, true)
  }
}

async function updateWebhookQueue(action, id) {
  if (!sessionId || webhookQueueAction || (webhookQueueRead && !webhookQueueRead.automatic)) return
  const operation = webhookQueueAction = {}
  const current = session
  const active = () => webhookQueueAction === operation && session === current && location.pathname === webhookQueuePage
  webhookQueueRead = undefined
  let reload
  try {
    if (action !== 'retry') {
      const key = action === 'clear' ? 'chatWebhookQueueClear' : 'chatWebhookQueueCancel'
      const description = action === 'clear' ? 'chatWebhookQueueConfirmClear' : 'chatWebhookQueueConfirmCancel'
      if (!await askConfirmation(tr(key), tr(description, { id }), tr(key)) || !active()) return
    }
    webhookQueueFeedback = webhookQueueActionError = undefined
    renderWebhookQueue()
    const path = id ? webhookQueuePath + '/' + encodeURIComponent(id) : webhookQueuePath
    const result = await (await (action === 'retry' ? request(path + '/retry', 'PUT') : request(path, 'DELETE'))).json()
    if (!active()) return
    webhookQueueFeedback = action === 'retry' ? { key: 'chatWebhookQueueRetried' }
      : { key: 'chatWebhookQueueCancelled', count: result.cancelled }
    reload = action === 'clear' ? [null] : webhookQueueCursors
  } catch (error) {
    if (active()) webhookQueueActionError = error
  } finally {
    if (active()) {
      webhookQueueAction = undefined
      if (reload) void loadWebhookQueue(reload)
      else renderWebhookQueue()
    }
  }
}

function initWebhookQueue() {
  $('#chat-webhook-queue-link').onclick = event => {
    if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    event.preventDefault()
    navigate(webhookQueuePage)
  }
  $('#webhook-queue-refresh').onclick = () => {
    webhookQueueActionError = webhookQueueFeedback = undefined
    void loadWebhookQueue()
  }
  $('#webhook-queue-previous').onclick = () => void loadWebhookQueue(webhookQueueCursors.slice(0, -1))
  $('#webhook-queue-next').onclick = () => void loadWebhookQueue([...webhookQueueCursors, webhookQueueData.next])
  $('#webhook-queue-clear').onclick = () => void updateWebhookQueue('clear')
  resetWebhookQueue()
}

document.addEventListener('visibilitychange', refreshVisibleWebhookQueue)

async function poll(current) {
  try {
    const state = await (await request('/api/status')).json()
    if (generation !== current) return
    changeSession(state.sessionId ?? null)
    if (state.status === 'connected' && !sessionId) throw new Error(tr('sessionUnavailable'))
    renderConnection(state)
    if (location.pathname === '/docs') return
    if (state.status !== 'connected') resetSendControls()
    else if (Date.now() - controlsRead > 10000) void loadSendControls()
    if (location.pathname === webhookQueuePage) {
      refreshVisibleWebhookQueue()
      return
    }
    if (!$('#settings-page').hidden) {
      void loadChatWebhook()
      if ($('#diagnostics').open) void loadDiagnostics()
      if (state.status !== 'connected') setHistoryAvailability('offline')
      else if (!$('#clear-history').hidden) {
        const version = clearHistoryVersion
        if ($('#clear-history').dataset.state === 'offline') setHistoryAvailability('loading')
        try {
          const { canClear } = await (await request('/api/history/availability')).json()
          if (generation === current && version === clearHistoryVersion) {
            setHistoryAvailability(canClear ? 'available' : 'empty')
          }
        } catch (error) {
          if (generation === current && version === clearHistoryVersion) {
            const message = error instanceof TypeError || error.name === 'TimeoutError'
              ? tr('couldNotReachTheServer') : error.message
            setHistoryAvailability('error', message)
          }
        }
      }
      return
    }
    if (state.status === 'connected') {
      if (online && Date.now() - blocksRead > 15000) void loadBlocks()
      const wasOffline = !online
      let acceptedHandled = false
      if (!online) {
        online = true
        updateDraftRecovery()
        if (acceptedPending?.session === session && $('#composer').open) {
          const { channel, sendId } = acceptedPending
          acceptedPending = null
          acceptedHandled = true
          clearAttempt()
          closeComposer()
          void showReports(channel, sendId, { notifyOnSuccess: true })
        }
        void loadBlocks()
        void loadFavorites()
        if (libraryTitle() || isTemplatePage()) void loadLibrary()
        $('#batch-review').disabled = false
        if (!$('#history').hidden) void loadHistory()
        $('#new-channel').disabled = false
        if (!$('#channel-list').hidden) void loadChannels()
        if (!$('#schedules').hidden) void loadSchedules(scheduleOffset)
        $('#new-message').disabled = false
        if ($('#editor').open) {
          editorReady = false
          updateEditorAvailability()
        }
        if ($('#editor').open) {
          void prepareChannelEditor(current)
        } else {
          // A primeira consulta é a do separador visível.
          const order = $('#group-list').hidden ? ['contacts', 'groups'] : ['groups', 'contacts']
          for (const key of order) void loadDirectory(key)
        }
        if (location.pathname === '/compose' && !isTemplatePage() && !$('#composer').open) openComposer()
        else if ($('#composer').open) updateComposer()
      } else if ($('#editor').open && !editorReady && !editorConflict && !editorLoading) {
        void prepareChannelEditor(current)
      } else {
        const picking = ($('#composer').open && !$('#individual').hidden) || $('#editor').open
        if (Date.now() >= directory.contacts.next && (!$('#people').hidden || picking)) void loadContacts()
        if (Date.now() >= directory.groups.next && (!$('#group-list').hidden || picking)) void loadGroups()
      }
      if (!sending && !acceptedHandled && (wasOffline || checkingReceipt)) void recoverAttempt()
      void loadQueues()
      await loadActivity()
    } else {
      if (online) clearRecipients(true)
      resetActivity($('#pairing').hidden ? tr('whatsappTemporarilyUnavailable') : null)
      if (location.pathname === '/compose' && !$('#composer').open) navigate('/')
    }
    if (generation !== current) return
    const qr = state.qrAvailable ? (await (await request('/api/qrcode')).json()).qrcode : null
    if (generation !== current) return
    if (qr && $('#qr').src !== qr) $('#qr').src = qr
    if (!qr) $('#qr').removeAttribute('src')
    $('#qr').hidden = !qr
    $('#waiting').hidden = !!qr
  } catch (error) {
    if (generation !== current) return
    if (error.status === 429) {
      if (!$('#dashboard').hidden) resetActivity(error.message)
      if ($('#diagnostics').open) renderQueue(null)
      return
    }
    lastState = null
    if ($('#diagnostics').open) renderQueue(null)
    $('#status').classList.remove('connected')
    $('#status').textContent = tr('serverUnavailable')
    $('#qr').hidden = true
    $('#waiting').hidden = false
    clearRecipients(true)
    resetActivity(tr('serverUnavailable'))
  } finally {
    if (generation === current) timer = setTimeout(() => poll(current), Math.max(3000, remaining('query')))
  }
}

function changeSession(id, force = false) {
  if (!force && sessionId === id) return
  if ($('#composer').open || $('#editor').open || selection.size) $('#session-notice').hidden = false
  cooldown.clear()
  session.abort()
  resetLibrarySession()
  if (sessionId) clearPendingKey()
  session = new AbortController()
  directoryPhotos.clearAvatars()
  sessionId = id
  resetSendControls()
  resetChatWebhook()
  resetWebhookQueue()
  checkingReceipt = false
  $('#recovery').hidden = true
  $('#recovery').textContent = ''
  draftSession = submission = acceptedPending = null
  fullpageDraft = null
  updateDraftRecovery()
  resetMessagePreview()
  $('#composer').removeAttribute('data-completed')
  $('#receipt-actions')?.setAttribute('hidden', '')
  selectedPhone = groupId = targetChannel = batchDraft = editing = null
  sending = false
  clearTimeout(messageUnlockTimer)
  messageUnlockTimer = undefined
  closeComposer()
  $('#confirmation').close('cancel')
  $('#message-form').reset()
  setImages([])
  resetTargetPicker()
  $('#save-channel').disabled = false
  for (const selector of ['#recipient strong', '#recipient code', '#receipt', '#send-error',
    '#confirmation-description', '#edit-error']) $(selector).textContent = ''
  clearRecipients()
}

function clearRecipients(temporary = false) {
  resetActivity()
  resetQueues()
  ++queueVersion
  setHistoryAvailability('offline')
  $('#clear-history-result').close()
  online = false
  updateDraftRecovery()
  ++blocksVersion
  savingBlocks = false
  $('#block-list').inert = false
  blockSelections.blocks.clear()
  blocks = new Map()
  blocksReady = false
  $('#block-error').hidden = true
  $('#block-search').value = $('#block-type').value = ''
  for (const mode of Object.keys(selectAllControls)) $('#' + mode + '-block-filter').value = ''
  toggleBlockPicker(false)
  renderBlocks()
  favorites = new Set()
  favoritesReady = false
  savingFavorites.clear()
  $('#favorite-error').hidden = true
  resetLibrary()
  resetChannels(temporary)
  resetHistory()
  resetSchedules()
  directory = newDirectory()
  contacts = []
  $('#contact-filter').value = ''
  $('#contact-filter').disabled = $('#contact-reload').disabled = true
  renderContacts()
  $('#new-message').disabled = true
  groups = []
  $('#filter').value = ''
  $('#filter').disabled = $('#reload').disabled = true
  renderGroups()
}
// Reutilizar pedidos em curso e respeitar servidores com uma única vaga de leitura.
function loadDirectory(key) {
  const state = directory[key]
  if (state.pending) return state.pending
  const people = key === 'contacts'
  const other = people ? directory.groups : directory.contacts
  const reload = $(people ? '#contact-reload' : '#reload')
  const info = $(people ? '#contact-empty' : '#empty')
  reload.disabled = true
  state.error = null
  state.next = Infinity
  if (!(people ? contacts : groups).length) {
    info.hidden = false
    info.textContent = tr(people ? 'loadingContacts' : 'loadingGroups')
  }
  state.pending = (async () => {
    try {
      if (other.pending) await other.pending
      if (directory[key] !== state) return false
      const result = await (await request('/api/' + key)).json()
      if (directory[key] !== state) return false
      $(people ? '#contact-filter' : '#filter').disabled = false
      if (people) {
        if (!info.hidden || JSON.stringify(result) !== JSON.stringify(contacts)) {
          contacts = result
          renderContacts()
          if (pickedTargets.size && $('#composer').open) renderPickedTargets()
          if ($('#composer').open && $('#target-search').value) updateComposer()
        }
      } else {
        groups = result
        renderGroups()
      }
      return true
    } catch (error) {
      if (directory[key] === state) {
        state.error = error
        showError(info, error)
      }
      return false
    } finally {
      if (directory[key] === state) {
        state.pending = null
        state.next = people || state.error ? Date.now() + 10000 : Infinity
        reload.disabled = false
        if (!people && $('#composer').open) updateComposer(true)
        if (!targetOptions.length) refreshTargetOptions()
      }
    }
  })()
  if (!people && $('#composer').open) updateComposer(true)
  return state.pending
}

const loadContacts = () => loadDirectory('contacts')
const loadGroups = () => loadDirectory('groups')

function renderContacts() {
  renderChoices()
  const matchesQuery = targetMatcher($('#contact-filter').value)
  const { ordered: matches } = favoritesFirst(contacts.filter(person =>
    matchesBlockFilter('person', person.phone) && matchesQuery(person.name, person.phone)), 'person')
  $('#contact-count').textContent = online ? '(' + i18n.number(matches.length) + ')' : ''
  $('#contact-empty').hidden = matches.length > 0
  $('#contact-empty').textContent = !online ? tr('linkWhatsappToSeeContacts')
    : contacts.length ? tr('noContactsFound')
    : tr('noContactsWithPhoneNumbersHaveSynced')
  const list = document.createDocumentFragment()
  const items = []
  for (const person of matches) {
    const row = $('#contact').content.cloneNode(true)
    items.push(addSelection(row.querySelector('li > div'), 'person', person))
    row.querySelector('strong').textContent = person.name
    row.querySelector('code').textContent = '+' + person.phone
    const send = row.querySelector('.primary')
    send.setAttribute('aria-label', tr('sendMessageTo') + person.name)
    send.title = send.getAttribute('aria-label')
    send.disabled = items.at(-1).disabled
    send.before(blockButton('person', person.phone, person.name))
    send.onclick = () => openComposer(null, person)
    list.append(row)
  }
  unobserveDirectoryPhotos($('#contacts'))
  const restoreFocus = rememberSelectionFocus($('#contacts'))
  $('#contacts').replaceChildren(list)
  setVisibleSelectionItems('person', items)
  restoreFocus()
  if (!$('#block-list').hidden) renderBlocks()
  refreshTargetOptions()
}

function renderGroups() {
  renderChoices()
  if ($('#composer').open) updateComposer()
  const query = normalizeTargetSearch($('#filter').value)
  const { ordered: matches } = favoritesFirst(groups.filter(group =>
    matchesBlockFilter('group', group.id) && normalizeTargetSearch(group.name).includes(query)), 'group')
  $('#count').textContent = online ? '(' + i18n.number(matches.length) + ')' : ''
  $('#empty').hidden = matches.length > 0
  $('#empty').textContent = online ? tr('noGroupsFound') : tr('linkWhatsappToSeeGroups')
  unobserveDirectoryPhotos($('#groups'))
  const restoreFocus = rememberSelectionFocus($('#groups'))
  $('#groups').replaceChildren()
  const items = []
  for (const group of matches) {
    const row = $('#group').content.cloneNode(true)
    items.push(addSelection(row.querySelector('li > div'), 'group', group))
    row.querySelector('strong').textContent = group.name
    row.querySelector('code').textContent = group.id
    const send = row.querySelector('.primary')
    if (!group.canSend) send.textContent = tr('noPermission')
    send.disabled = !online || items.at(-1).disabled
    send.before(blockButton('group', group.id, group.name))
    send.onclick = () => openComposer(group)
    const button = row.querySelector('.plain')
    const label = button.querySelector('span')
    const setCopyLabel = text => {
      if (label) label.textContent = text
      button.title = text
      button.setAttribute('aria-label', text)
    }
    setCopyLabel(tr('copyId'))
    button.onclick = async () => {
      try {
        await navigator.clipboard.writeText(group.id)
        setCopyLabel(tr('copied'))
      } catch {
        setCopyLabel(tr('copyManually'))
      }
      setTimeout(() => setCopyLabel(tr('copyId')), 2000)
    }
    $('#groups').append(row)
  }
  setVisibleSelectionItems('group', items)
  restoreFocus()
  if (!$('#block-list').hidden) renderBlocks()
  refreshTargetOptions()
}

let channels = []
let channelsLoaded = false
let channelsLoading = false
let channelLoadError
let targetChannel
let editing
let chosen = new Set()
let listVersion = 0
let reportVersion = 0
let reportTimer

async function channelRequest(path, method, data) {
  return (await request('/api/channels' + path, method, data)).json()
}

const visibleChosenRows = 5
const chosenObserver = new ResizeObserver(sizeChosenList)

function sizeChosenList() {
  const list = $('#chosen')
  if (list.hidden || list.childElementCount <= visibleChosenRows) return
  const top = list.firstElementChild.getBoundingClientRect().top
  const bottom = list.children[visibleChosenRows - 1].getBoundingClientRect().bottom
  list.style.maxHeight = (bottom - top) + 'px'
}

function setChosenExpanded(expanded) {
  $('#chosen').hidden = !expanded
  $('#selection').setAttribute('aria-expanded', String(expanded))
  if (expanded) sizeChosenList()
}

function resetChannelForm(expanded = false) {
  $('#channel-form').reset()
  for (const field of document.querySelectorAll('#channel-form [aria-invalid]')) fieldError(field, '')
  setChosenExpanded(expanded)
  $('#choices').scrollTop = 0
  $('#chosen').scrollTop = 0
}

function resetChannels(temporary) {
  ++listVersion
  channelsLoading = false
  channelLoadError = null
  ++reportVersion
  ++editorLoadId
  editorLoading = false
  clearTimeout(reportTimer)
  $('#new-channel').disabled = true
  $('#channel-filter').value = ''
  $('#confirmation[data-requires-connection]')?.close('cancel')
  if (temporary && $('#editor').open) {
    channelsLoaded = false
    editorReady = false
    $('#batch-review').disabled = true
    updateEditorAvailability()
    return
  }
  $('#editor').close()
  $('#reports').close()
  resetChannelForm()
  for (const id of ['#chosen', '#choices', '#results', '#report-title', '#progress']) $(id).replaceChildren()
  if (!temporary) {
    clearSelection()
    $('#batch-targets').replaceChildren()
    targetChannel = batchDraft = null
  }
  $('#batch-review').disabled = temporary
  chosen.clear()
  channels = []
  channelsLoaded = false
  renderChannels()
}

function initChannels() {
  $('#new-channel').onclick = () => editChannel()
  $('#channel-filter').oninput = renderChannels
  $('#selection').onclick = () => setChosenExpanded($('#chosen').hidden)
  for (const id of ['channel-name', 'manual', 'search-target']) {
    const input = $('#' + id)
    input.addEventListener('input', () => {
      if (input.hasAttribute('aria-invalid')) {
        fieldError(input, '')
        $('#edit-error').hidden = true
      }
    })
  }
  $('#search-target').oninput = () => {
    renderChoices()
    $('#choices').scrollTop = 0
  }
  $('#search-target').onkeydown = event => {
    if (event.key === 'Enter') event.preventDefault()
  }
  $('#editor').oncancel = event => {
    if ($('#channel-form').inert) event.preventDefault()
  }
  $('#cancel-edit').onclick = () => $('#editor').close()
  $('#editor-close').onclick = () => $('#editor').close()
  $('#close-report').onclick = () => $('#reports').close()
  $('#reports').onclose = () => {
    clearTimeout(reportTimer)
    $('#report-reference code').textContent = ''
  }
  $('#copy-reference').onclick = async () => {
    const version = reportVersion
    const id = $('#report-reference code').textContent
    const feedback = $('#copy-reference span')
    try {
      await navigator.clipboard.writeText(id)
      if (version === reportVersion) feedback.textContent = tr('copied')
    } catch {
      if (version === reportVersion) feedback.textContent = tr('copyManually')
    }
    if (version !== reportVersion) return
    feedback.parentNode.setAttribute('data-feedback', '')
    setTimeout(() => {
      if (version !== reportVersion) return
      feedback.parentNode.removeAttribute('data-feedback')
      feedback.textContent = tr('copyId')
    }, 2000)
  }
  $('#add-phone').onclick = addPhone
  $('#manual').onkeydown = event => {
    if (event.key === 'Enter') {
      event.preventDefault()
      addPhone()
    }
  }
  $('#channel-form').onsubmit = async event => {
    event.preventDefault()
    const form = event.currentTarget
    if (form.inert || !$('#editor').open) return
    const recipients = chosen
    if (!online || editorConflict || !editorReady) return updateEditorAvailability()
    const current = session
    const name = $('#channel-name').value.trim()
    if (!visibleValue.test(name)) return channelError($('#channel-name'), tr('nameRequired'))
    if ($('#manual').value.trim() && !addPhone()) return
    if (!chosen.size) return channelError($('#search-target'), tr('selectAtLeastOneRecipient'))
    if (sendControls?.batchLimit && chosen.size > sendControls.batchLimit) {
      return channelError($('#search-target'), tr('batchLimit', { count: sendControls.batchLimit }))
    }
    const draft = readWindow('channel-')
    const invalid = draft.enabled && windowError(draft)
    if (invalid) {
      markWindowInvalid(invalid.invalid, 'channel-')
      return showError($('#edit-error'), new Error(tr(invalid.key)))
    }
    form.inert = $('#editor-close').disabled = $('#save-channel').disabled = true
    prepareActionSound()
    try {
      await channelRequest(editing ? '/' + editing.id : '', editing ? 'PUT' : 'POST',
        { name, recipients: [...recipients], sendWindow: draft.enabled ? draft : null, revision: editing?.revision })
      if (current !== session || chosen !== recipients) return
      notifyActionSuccess()
      editorConflict = false
      $('#editor').close()
      $('#channel-filter').value = ''
      if (online) {
        await loadChannels()
        // Remover membros retira-os de imediato da fila e dos agendamentos.
        void loadQueues()
        void loadActivity()
        if (!$('#schedules').hidden) void loadSchedules(scheduleOffset)
      }
    } catch (error) {
      if (current === session && chosen === recipients) {
        showError($('#edit-error'), error)
        if (error.errorKey === 'theChannelChangedRefreshAndCheckIt') { editorConflict = true; void loadChannels() }
      }
    } finally {
      if (chosen === recipients) {
        form.inert = $('#editor-close').disabled = false
        updateEditorAvailability()
      }
    }
  }
}

async function loadChannels() {
  const version = ++listVersion
  channelsLoading = true
  channelLoadError = null
  try {
    const data = await channelRequest('')
    if (version !== listVersion) return
    channels = data
    channelsLoaded = true
    let changed = false
    for (const [id, item] of selection) {
      if (item.mode !== 'channel') continue
      const updated = channels.find(channel => channel.id === id)
      const warning = !updated ? 'channelNotFound'
        : updated.version !== item.channel.version ? 'theChannelChangedRefreshAndCheckIt' : undefined
      if (item.warning !== warning || (updated && updated.name !== item.name)) {
        item.warning = warning
        if (updated) item.name = updated.name
        changed = true
      }
    }
    if (changed) renderSelection(false)
    renderChannels()
  } catch (error) {
    if (version === listVersion) {
      channelLoadError = error
      showError($('#channel-info'), error)
    }
  } finally {
    if (version === listVersion) {
      channelsLoading = false
      if (!targetOptions.length) refreshTargetOptions()
    }
  }
}

function element(tag, text, className = '') {
  const node = document.createElement(tag)
  node.className = className
  node.textContent = text
  return node
}

function renderChannels() {
  const query = normalizeTargetSearch($('#channel-filter').value)
  const { ordered: matches } = favoritesFirst(channels.filter(channel =>
    matchesBlockFilter('channel', channel.id) && (normalizeTargetSearch(channel.name).includes(query) || channel.id.includes(query))), 'channel')
  $('#channel-info').hidden = !!matches.length
  $('#channel-info').textContent = !online ? tr('linkWhatsappToSeeChannels')
    : channels.length ? tr('noChannelsFound') : tr('createAChannelToBringPeopleAnd')
  const restoreFocus = rememberSelectionFocus($('#channels'))
  $('#channels').replaceChildren()
  const items = []
  const names = historyNames()
  for (const channel of matches) {
    const row = element('li', '', 'row')
    const info = element('div', '')
    info.append(element('strong', channel.name), element('small', channelSchedule(channel)))
    items.push(addSelection(info, 'channel', channel))
    const actions = element('div', '', 'group-actions')
    function action(label, run, style = 'plain') {
      const button = element('button', label, style)
      button.onclick = async () => {
        button.disabled = true
        try {
          await run(button)
        } catch (error) {
          if (row.isConnected) {
            showNotice(error)
            if (error.status === 409) void loadChannels()
          }
        } finally {
          button.disabled = false
        }
      }
      actions.append(button)
      return button
    }
    async function withChannelDetail(show) {
      const page = generation
      const loadId = ++editorLoadId
      const active = () => loadId === editorLoadId && page === generation && row.isConnected &&
        !$('#channel-list').hidden && !document.querySelector('dialog[open]')
      try {
        const data = await channelRequest('/' + channel.id)
        if (active()) show(data)
      } catch (error) {
        if (active()) throw error
      }
    }
    if (channel.preview) {
      info.append(element('small', i18n.plural('recipient', channel.total)), channelTargets(channel.preview, names))
    } else {
      const button = recipientsButton(channel, async () => {
        if (button.hasAttribute('aria-busy')) return
        button.setAttribute('aria-busy', 'true')
        try {
          await withChannelDetail(detail => {
            showRecipients(detail.name + ' · ' + i18n.plural('recipient', detail.total) + ' · ' + channelSchedule(detail),
              channelTargets(detail.recipients, historyNames()))
          })
        } catch (error) {
          showNotice(error)
        } finally {
          button.removeAttribute('aria-busy')
        }
      })
      info.append(button)
    }
    action(tr('edit'), () => withChannelDetail(editChannel))
    action(tr('history'), () => showReports(channel))
    action(tr('delete'), async () => {
      const confirmed = await askConfirmation(tr('deleteChannel'),
        tr('channelDelete', { name: channel.name }), tr('deleteChannelLabel'), true)
      if (!confirmed || !online || !row.isConnected) return
      const current = favorites
      await channelRequest('/' + channel.id + '?revision=' + encodeURIComponent(channel.revision), 'DELETE')
      if (current !== favorites) return
      favorites.delete(favoriteKey('channel', channel.id))
      blockSelections['block-options'].delete(channel.id)
      if (blocks.delete(channel.id)) refreshBlocks()
      void loadActivity()
      if (selection.delete(channel.id)) renderSelection()
      if (online) await loadChannels()
    })
    actions.append(blockButton('channel', channel.id, channel.name))
    action(tr('sendMessage'), () => openComposer(null, null, channel), 'primary').disabled = items.at(-1).disabled
    row.append(info, actions)
    $('#channels').append(row)
  }
  setVisibleSelectionItems('channel', items)
  restoreFocus()
  if (!$('#block-list').hidden) renderBlocks()
  refreshTargetOptions()
}

let editorConflict = false
let editorReady = true
let editorLoading = false
let editorLoadId = 0
function updateEditorAvailability() {
  const save = $('#save-channel')
  if (!save) return
  save.disabled = $('#channel-form').inert || sending || !online || editorConflict || !editorReady
  const error = $('#edit-error')
  if (editorConflict) {
    error.hidden = false
    error.textContent = tr('theRevisionsChangedReviewTheData')
  } else if (!online && $('#editor').open) {
    error.hidden = false
    error.textContent = tr('waitForWhatsappToConnectBeforeSending')
  } else if (!editorReady && $('#editor').open) {
    error.hidden = false
    error.textContent = tr('loading')
  } else if ([tr('waitForWhatsappToConnectBeforeSending'), tr('theRevisionsChangedReviewTheData'), tr('loading')].includes(error.textContent)) {
    error.hidden = true
    error.textContent = ''
  }
}
async function validateChannelEditor(loadId) {
  if (!$('#editor').open) return false
  if (!editing) {
    editorConflict = false
    updateEditorAvailability()
    return true
  }
  const current = () => editorLoadId === loadId && $('#editor').open
  try {
    const latest = await channelRequest('/' + editing.id)
    if (!current()) return false
    if (latest.revision !== editing.revision) {
      editorConflict = true
      updateEditorAvailability()
      return false
    }
    editorConflict = false
    editing = { ...editing, ...latest, recipients: editing.recipients }
    updateEditorAvailability()
    return true
  } catch (error) {
    if (current() && error.status === 404) {
      editorConflict = true
      updateEditorAvailability()
    }
    return false
  }
}

async function prepareChannelEditor(current) {
  if (!online || generation !== current || !$('#editor').open || editorLoading || editorConflict) return
  const loadId = ++editorLoadId
  const initial = session
  editorLoading = true
  editorReady = false
  updateEditorAvailability()
  try {
    const contactsLoaded = await loadContacts()
    if (loadId !== editorLoadId || !(online && generation === current && initial === session && $('#editor').open)) return
    const groupsLoaded = await loadGroups()
    if (loadId !== editorLoadId || !(online && generation === current && initial === session && $('#editor').open)) return
    if (!contactsLoaded || !groupsLoaded) return
    const valid = await validateChannelEditor(loadId)
    if (loadId !== editorLoadId || !(online && generation === current && initial === session && $('#editor').open)) return
    editorReady = valid
    if (valid) renderChoices()
    updateEditorAvailability()
  } finally {
    if (loadId === editorLoadId) {
      editorLoading = false
      updateEditorAvailability()
    }
  }
}

function channelError(field, message) {
  showError($('#edit-error'), new Error(message))
  fieldError(field, message)
  revealError(field)
}

function editChannel(channel) {
  ++editorLoadId
  editorLoading = false
  editing = channel
  editorConflict = false
  editorReady = online
  chosen = new Set(channel?.recipients)
  $('#channel-form').inert = $('#editor-close').disabled = false
  resetChannelForm(chosen.size > 0)
  $('#editor-title').textContent = channel ? tr('editChannel') : tr('createChannel')
  $('#channel-name').value = channel?.name ?? ''
  const defaults = sendControls?.sendWindow ?? { days: [1, 2, 3, 4, 5], start: '09:00', end: '18:00',
    allDay: false, timeZone: 'Europe/Lisbon' }
  writeWindow(channel?.sendWindow ?? { ...defaults, enabled: false }, 'channel-')
  markWindowInvalid([], 'channel-')
  syncWindowInputs('channel-')
  $('#edit-error').hidden = true
  $('#editor').showModal()
  $('#editor').scrollTop = 0
  renderChoices()
  updateEditorAvailability()
  if (Date.now() >= directory.contacts.next) void loadContacts()
}

function addPhone() {
  if (!blocksReady) {
    const error = $('#edit-error')
    showError(error, new Error(tr('checkingRecipients')))
    const retry = element('button', tr('refresh'), 'plain retry-blocks')
    retry.type = 'button'
    retry.onclick = loadBlocks
    error.append(' ', retry)
    return false
  }
  const { phone, choices } = phoneInput($('#manual').value)
  if (!phone) {
    channelError($('#manual'), tr(choices.length > 1 ? 'ambiguousNumber' : 'invalidInternationalNumber'))
    return false
  }
  if (blocks.has(phone)) {
    channelError($('#manual'), blockReason(blocks.get(phone)))
    return false
  }
  if (sendControls?.batchLimit && !chosen.has(phone) && chosen.size >= sendControls.batchLimit) {
    channelError($('#manual'), tr('batchLimit', { count: sendControls.batchLimit }))
    return false
  }
  chosen.add(phone)
  $('#manual').value = ''
  $('#edit-error').hidden = true
  renderChoices()
  return true
}

let recipientOrder = new Intl.Collator(i18n.locale, { sensitivity: 'base', numeric: true })

function renderChoices() {
  if (!$('#editor').open) return
  const active = document.activeElement
  const activeList = active?.closest?.('#chosen, #choices')
  const focused = active?.matches?.('input[type=checkbox]') && activeList ? {
    list: activeList.id,
    to: active.closest('label')?.dataset.to,
    index: [...activeList.querySelectorAll('input[type=checkbox]:enabled')].indexOf(active),
    checked: active.checked
  } : null
  const options = new Map(contacts.map(person => [person.phone, person.name]))
  for (const group of groups) options.set(group.id, group.name)
  const blocked = new Set(groups.filter(group => !group.canSend).map(group => group.id))
  const matches = targetMatcher($('#search-target').value)
  const previous = new Set(editing?.recipients)
  $('#channel-schedule-hint').hidden = !editing || ![...chosen].some(to => !previous.has(to))
  $('#selection').textContent = tr('selected') + i18n.number(chosen.size) + ')'
  $('#selection').append(iconFor('chevron-down'))
  $('#selection').disabled = !chosen.size
  if (!chosen.size) setChosenExpanded(false)
  if (chosen.size && $('#search-target').hasAttribute('aria-invalid')) {
    fieldError($('#search-target'), '')
    $('#edit-error').hidden = true
  }
  const scroll = $('#choices').scrollTop
  const chosenScroll = $('#chosen').scrollTop
  const available = document.createDocumentFragment()
  const selectedRows = document.createDocumentFragment()
  const recipients = [...new Set([...chosen, ...options.keys()])]
  recipients.sort((a, b) => {
    const groupFirst = Number(b.endsWith('@g.us')) - Number(a.endsWith('@g.us'))
    return groupFirst || recipientOrder.compare(options.get(a) || a, options.get(b) || b)
      || recipientOrder.compare(a, b)
  })
  for (const to of recipients) {
    const selected = chosen.has(to)
    const name = options.get(to)
    const text = (name ? name + ' · ' : '') + to
    const include = options.has(to) && matches(name ?? '', to)
    if (!selected && !include) continue
    const label = element('label', text + (blocked.has(to) ? tr('noPermissionSuffix') : ''))
    label.dataset.to = to
    const checkbox = document.createElement('input')
    checkbox.type = 'checkbox'
    checkbox.checked = selected
    if (blocks.has(to)) label.append(blockBadge())
    checkbox.disabled = !selected && (!blocksReady || blocks.has(to) || blocked.has(to))
    checkbox.onchange = event => {
      if (event.target.checked) {
        if (sendControls?.batchLimit && !chosen.has(to) && chosen.size >= sendControls.batchLimit) {
          event.target.checked = false
          showError($('#edit-error'), new Error(tr('batchLimit', { count: sendControls.batchLimit })))
          return
        }
        chosen.add(to)
      } else chosen.delete(to)
      $('#edit-error').hidden = true
      renderChoices()
    }
    label.prepend(checkbox)
    if (to.endsWith('@g.us')) label.append(element('span', tr('group'), 'recipient-type'))
    if (selected) {
      const row = label.cloneNode(true)
      row.querySelector('input').onchange = checkbox.onchange
      selectedRows.append(row)
    }
    if (include) available.append(label)
  }
  $('#choices').replaceChildren(available)
  const list = $('#chosen')
  chosenObserver.disconnect()
  list.replaceChildren(selectedRows)
  list.style.maxHeight = ''
  if (list.childElementCount > visibleChosenRows) {
    for (let i = 0; i < visibleChosenRows; i++) chosenObserver.observe(list.children[i])
    sizeChosenList()
  }
  $('#choices-empty').hidden = !!$('#choices').childElementCount || !$('#search-target').value
  $('#choices-empty').textContent = tr('noResults')
  $('#choices').scrollTop = scroll
  $('#chosen').scrollTop = chosenScroll
  if (focused) restoreChoiceFocus(focused)
}

function restoreChoiceFocus(focused) {
  const chosenInputs = [...$('#chosen').querySelectorAll('input[type=checkbox]:not(:disabled)')]
  const choiceInputs = [...$('#choices').querySelectorAll('input[type=checkbox]:not(:disabled)')]
  const find = (inputs, to) => inputs.find(input => input.closest('label')?.dataset.to === to)
  let target = null
  if (focused.list === 'choices') {
    target = find(choiceInputs, focused.to) ?? choiceInputs[Math.min(focused.index, choiceInputs.length - 1)]
  } else {
    if (!focused.checked) target = chosenInputs[Math.min(focused.index, chosenInputs.length - 1)] ?? choiceInputs[0] ?? null
    else target = find(chosenInputs, focused.to) ?? chosenInputs[Math.min(focused.index, chosenInputs.length - 1)] ?? null
  }
  ;(target ?? $('#search-target')).focus({ preventScroll: true })
}

const statusKeys = {
  pending: 'inProgress', running: 'inProgress', sent: 'sent', completed: 'sent',
  completed_with_errors: 'withErrors', interrupted: 'interrupted', failed: 'failed'
}

const historyModes = () => ({ person: tr('person'), group: tr('group'), channel: tr('channel'), batch: tr('multipleSelection') })
const historyFilters = () => ({
  scheduled: tr('scheduled'), processing: tr('inProgress'), success: tr('sent'),
  errors: tr('withErrors'), interrupted: tr('interrupted'), sentToday: tr('sentToday'), failedToday: tr('failedToday')
})

function statusLabel(send) {
  if (send.paused) return tr('paused')
  if (pendingSchedule(send)) return tr('scheduled')
  if (send.status === 'completed_with_errors' && send.total === 1) return tr('failed')
  return tr(statusKeys[send.status])
}

function sentCount(send) {
  if (send.total < 2 || !['completed_with_errors', 'interrupted'].includes(send.status)) return ''
  const results = send.destinations ?? send.results
  const sent = results.filter(result => result.status === 'sent').length
  return tr('sentCount', { sent, total: send.total })
}

function pendingSchedule(send) {
  return !!send.scheduledAt && send.status === 'pending' && !send.finishedAt
}

function scheduleNote(send) {
  return tr('scheduledFor') + new Date(send.scheduledAt).toLocaleString(i18n.locale, { timeZone: panelTime.zone() })
}

function historyStatus(send) {
  if (pendingSchedule(send)) return tr('scheduledPrefix') + new Date(send.scheduledAt).toLocaleString(i18n.locale, { timeZone: panelTime.zone() })
  return statusLabel(send) + (send.scheduledAt ? scheduleNote(send) : '')
}
let historyVersion = 0
let historyOffset = 0
let historyTimer

function initHistory() {
  $('#full-message').onclose = () => { $('#full-message-text').textContent = '' }
  $('#history-recipients').onclose = () => {
    $('#history-recipients-list').replaceChildren()
    $('#history-recipients-info').textContent = ''
    delete $('#history-recipients').dataset.sendId
  }
  for (const [status, label] of Object.entries(historyFilters())) {
    $('#history-status').add(new Option(label, status))
  }
  for (const button of document.querySelectorAll('#activity [data-activity]')) {
    button.onclick = async () => {
      $('#history-search').value = $('#history-mode').value = ''
      $('#history-status').value = button.dataset.activity
      historyOffset = 0
      $('#history-pages').hidden = true
      const tab = $('#history-tab')
      selectTab(tab)
      stopScheduleCountdown()
      tab.focus({ preventScroll: true })
      await loadHistory()
      if (document.activeElement === tab && $('#history').getBoundingClientRect().top > innerHeight / 2) {
        $('#panel .tabs').scrollIntoView({ block: 'start' })
      }
    }
  }
  $('#history-search').oninput = () => {
    historyOffset = 0
    $('#history-pages').hidden = true
    stopHistory()
    historyTimer = setTimeout(() => loadHistory(), 300)
  }
  $('#history-mode').onchange = $('#history-status').onchange = () => {
    historyOffset = 0
    $('#history-pages').hidden = true
    void loadHistory()
  }
  $('#history-refresh').onclick = () => loadHistory(historyOffset)
  $('#history-prev').onclick = () => loadHistory(historyOffset - 30)
  $('#history-next').onclick = () => loadHistory(historyOffset + 30)
}

function stopHistory() {
  ++historyVersion
  clearTimeout(historyTimer)
}

function resetHistory() {
  $('#full-message').close()
  $('#history-recipients').close()
  stopHistory()
  historyOffset = 0
  $('#history-search').value = $('#history-mode').value = $('#history-status').value = ''
  $('#history-items').replaceChildren()
  $('#history-pages').hidden = true
  $('#history-info').hidden = false
  $('#history-info').textContent = tr('linkWhatsappToViewHistory')
}

let scheduleVersion = 0
let scheduleOffset = 0
let scheduleCountdownTimer
let scheduleRefreshTimer

let scheduleSearchTimer
let scheduleBusy = false
let scheduleMatches = new Map()
const selectedSchedules = new Map()

function syncScheduleSelection() {
  const count = selectedSchedules.size
  const total = scheduleMatches.size
  const all = $('#schedule-select-all')
  all.disabled = scheduleBusy || !total
  all.indeterminate = count > 0 && count < total
  all.checked = total > 0 && count === total
  $('#schedule-match-count').textContent = total ? ' (' + i18n.number(total) + ')' : ''
  $('#schedule-selection').hidden = !count
  $('#schedule-selected').textContent = tr('selected') + i18n.number(count) + ')'
  $('#schedule-cancel-selected').disabled = scheduleBusy || !count
  for (const box of document.querySelectorAll('#schedule-items .select-schedule')) {
    box.checked = selectedSchedules.has(box.value)
    box.disabled = scheduleBusy || !scheduleMatches.has(box.value)
  }
}

function scheduleOptions(index) {
  const select = $('#schedule-message')
  const key = select.value
  const previous = select.selectedOptions[0]?.title
  const messages = new Map()
  select.replaceChildren(new Option(tr('allMessages'), ''))
  for (const { message, key, count } of index.messages) {
    const text = message || '📷 ' + tr('image')
    const option = new Option('(' + i18n.number(count) + ') ' + text, key)
    option.dir = 'auto'
    option.title = text
    select.add(option)
    messages.set(key, text)
  }
  // Uma mensagem esgotada não pode alargar silenciosamente o filtro a todos os envios.
  if (key && !messages.has(key)) {
    const option = new Option('(' + i18n.number(0) + ') ' + previous, key)
    option.title = previous
    select.add(option)
  }
  select.value = key
  select.title = select.selectedOptions[0].title
  scheduleMatches = new Map(index.matches.map(item =>
    [item.sendId, { ...item, message: messages.get(item.messageKey) }]))
  for (const [id, revision] of selectedSchedules) {
    if (scheduleMatches.get(id)?.revision !== revision) selectedSchedules.delete(id)
  }
}

function clearScheduleFilters() {
  for (const field of document.querySelectorAll('#schedule-filters input, #schedule-filters select')) field.value = ''
}

function filterSchedules(delay = 0) {
  clearTimeout(scheduleSearchTimer)
  ++scheduleVersion
  stopScheduleCountdown()
  scheduleOffset = 0
  selectedSchedules.clear()
  scheduleMatches.clear()
  $('#schedule-pages').hidden = $('#schedule-feedback').hidden = true
  $('#schedule-items').replaceChildren()
  $('#schedule-count').textContent = ''
  $('#schedule-info').hidden = true
  syncScheduleSelection()
  if (delay) scheduleSearchTimer = setTimeout(() => loadSchedules(), delay)
  else void loadSchedules()
}

async function cancelSelectedSchedules() {
  if (scheduleBusy || !online || !selectedSchedules.size) return
  const current = session
  const selection = [...scheduleMatches.values()].filter(item => selectedSchedules.has(item.sendId))
  const details = element('ul', '', 'schedule-review')
  const names = historyNames()
  for (const item of selection) {
    const row = element('li', '')
    const when = new Date(item.scheduledAt).toLocaleString(i18n.locale, { timeZone: panelTime.zone() })
    row.append(element('strong', when), element('div', sendLabel(item, names)), element('bdi', item.message))
    details.append(row)
  }
  const confirmed = await askConfirmation(tr('cancelSelectedSchedules'), tr('confirmSchedules', { count: selection.length }),
    tr('cancelSelectedSchedules'), true, details, { cancelLabel: tr('back') })
  if (!confirmed || !online || current !== session) return
  scheduleBusy = true
  $('#schedules').inert = true
  const feedback = $('#schedule-feedback')
  try {
    const schedules = selection.map(({ sendId, revision }) => ({ sendId, revision }))
    const { deleted } = await (await request('/api/history/cancel-schedules', 'PUT', { schedules })).json()
    if (session !== current) return
    selectedSchedules.clear()
    scheduleMatches.clear()
    feedback.textContent = tr('schedulesCancelled', { count: deleted })
    feedback.hidden = false
    void loadActivity()
    if (!$('#history').hidden) void loadHistory(historyOffset)
    if (!$('#queues').hidden) void loadQueues(true)
  } catch (error) {
    if (current === session && online) showNotice(error)
  } finally {
    if (current === session) {
      scheduleBusy = false
      $('#schedules').inert = false
      syncScheduleSelection()
      if (online && !$('#schedules').hidden) {
        await loadSchedules(scheduleOffset)
        if (!feedback.hidden && current === session && !$('#schedules').hidden) {
          feedback.scrollIntoView({ block: 'nearest' })
        }
      }
    }
  }
}

function refreshSchedules(offset) {
  if (online) void loadBlocks()
  void loadSchedules(offset)
}

function initSchedules() {
  $('#schedule-search').oninput = () => filterSchedules(250)
  for (const select of document.querySelectorAll('#schedule-filters select, #schedule-filters input[type=date]')) {
    select.onchange = () => filterSchedules()
  }
  $('#schedule-clear-filters').onclick = () => {
    clearScheduleFilters()
    filterSchedules()
    $('#schedule-search').focus()
  }
  $('#schedule-select-all').onchange = event => {
    selectedSchedules.clear()
    if (event.target.checked) {
      for (const [id, item] of scheduleMatches) selectedSchedules.set(id, item.revision)
    }
    $('#schedule-feedback').hidden = true
    syncScheduleSelection()
  }
  $('#schedule-clear-selection').onclick = () => {
    selectedSchedules.clear()
    syncScheduleSelection()
    $('#schedule-select-all').focus()
  }
  $('#schedule-cancel-selected').onclick = cancelSelectedSchedules
  $('#schedule-refresh').onclick = () => refreshSchedules(scheduleOffset)
  $('#schedule-prev').onclick = () => loadSchedules(scheduleOffset - 30)
  $('#schedule-next').onclick = () => loadSchedules(scheduleOffset + 30)
}

function resetSchedules() {
  ++scheduleVersion
  clearTimeout(scheduleSearchTimer)
  selectedSchedules.clear()
  scheduleBusy = false
  $('#schedules').inert = false
  $('#schedule-feedback').hidden = true
  clearScheduleFilters()
  scheduleOptions({ messages: [], matches: [] })
  syncScheduleSelection()
  stopScheduleCountdown()
  scheduleOffset = 0
  $('#schedule-pages').hidden = true
  $('#schedule-count').textContent = ''
  $('#schedule-items').replaceChildren()
  $('#schedule-info').hidden = false
  $('#schedule-info').textContent = tr('linkWhatsappToSeeScheduledMessages')
}

function stopScheduleCountdown() {
  clearInterval(scheduleCountdownTimer)
  clearTimeout(scheduleRefreshTimer)
  scheduleRefreshTimer = undefined
}

function startScheduleCountdown(list) {
  const countdowns = [...list.querySelectorAll('[data-scheduled-at]')]
  const relativeTime = new Intl.RelativeTimeFormat(i18n.locale)
  const units = [['day', 86400], ['hour', 3600], ['minute', 60], ['second', 1]]
  const update = () => {
    const now = Date.now()
    let hasUpcoming = false
    for (const countdown of countdowns) {
      const seconds = (Number(countdown.dataset.scheduledAt) - now) / 1000
      let label = tr('pendingLabel')
      if (seconds > 0) {
        hasUpcoming = true
        const [unit, size] = units.find(([, size]) => seconds >= size) ?? units.at(-1)
        label = relativeTime.format(Math.ceil(seconds / size), unit)
      }
      if (seconds <= 0 && scheduleRefreshTimer === undefined) {
        scheduleRefreshTimer = setTimeout(() => loadSchedules(scheduleOffset), 2000)
      }
      if (countdown.textContent !== label) countdown.textContent = label
    }
    return hasUpcoming
  }
  if (update()) scheduleCountdownTimer = setInterval(() => {
    if (!update()) clearInterval(scheduleCountdownTimer)
  }, 1000)
}

async function loadSchedules(offset = 0) {
  clearTimeout(scheduleSearchTimer)
  stopScheduleCountdown()
  const version = ++scheduleVersion
  const info = $('#schedule-info')
  const list = $('#schedule-items')
  if (!online || $('#schedules').hidden || $('#dashboard').hidden) return
  try {
    const q = $('#schedule-search').value.trim()
    const mode = $('#schedule-mode').value
    const key = $('#schedule-message').value
    const from = $('#schedule-from').value
    const until = $('#schedule-until').value
    const filtered = q || mode || key || from || until
    $('#schedule-clear-filters').disabled = !filtered
    if (from && until && from > until) throw new Error(tr('invalidSchedulePeriod'))
    const query = new URLSearchParams({ status: 'scheduled', offset, order: 'scheduled', scheduleIndex: '1' })
    if (q) query.set('q', q)
    if (mode) query.set('mode', mode)
    if (key) query.set('messageKey', key)
    if (from) query.set('scheduledFrom', panelTime.midnight(from))
    if (until) query.set('scheduledUntil', panelTime.midnight(until, 1))
    const { items, hasMore, scheduleIndex } = await (await request('/api/history?' + query)).json()
    if (version !== scheduleVersion || $('#schedules').hidden) return
    if (!items.length && offset) {
      // Um cancelamento em lote pode eliminar várias páginas de uma só vez.
      const last = scheduleIndex ? Math.floor((scheduleIndex.matches.length - 1) / 30) * 30 : offset - 30
      return loadSchedules(Math.max(0, Math.min(last, offset - 30)))
    }
    scheduleOffset = offset
    scheduleOptions(scheduleIndex ?? { messages: [], matches: [] })
    const count = scheduleIndex ? i18n.number(scheduleMatches.size) : i18n.number(offset + items.length) + (hasMore ? '+' : '')
    $('#schedule-count').textContent = items.length ? '(' + count + ')' : ''
    info.hidden = !!items.length
    if (!items.length) info.replaceChildren(iconFor(filtered ? 'search' : 'calendar'),
      tr(filtered ? 'noMessagesMatchTheseFilters' : 'noScheduledMessagesUseScheduleForWhen'))
    const names = historyNames()
    const focused = document.activeElement?.closest('#schedule-items .select-schedule')?.value
    list.replaceChildren(...items.map(send => scheduleRow(send, names)))
    syncScheduleSelection()
    if (focused) [...list.querySelectorAll('.select-schedule')].find(box => box.value === focused)?.focus({ preventScroll: true })
    startScheduleCountdown(list)
    $('#schedule-pages').hidden = !offset && !hasMore
    $('#schedule-prev').disabled = !offset
    $('#schedule-next').disabled = !hasMore
    $('#schedule-page').textContent = tr('page') + i18n.number(offset / 30 + 1)
  } catch (error) {
    if (version !== scheduleVersion) return
    scheduleOffset = 0
    selectedSchedules.clear()
    scheduleMatches.clear()
    syncScheduleSelection()
    $('#schedule-count').textContent = ''
    list.replaceChildren()
    $('#schedule-pages').hidden = true
    showError(info, error)
  }
}

function scheduleTime(value) {
  const date = new Date(value)
  const when = element('time', '', 'schedule-time')
  when.dateTime = value
  when.setAttribute('aria-label', date.toLocaleString(i18n.locale, { timeZone: panelTime.zone(), dateStyle: 'full', timeStyle: 'medium' }))
  const tile = element('span', '', 'date-tile')
  const part = options => date.toLocaleDateString(i18n.locale, { timeZone: panelTime.zone(), ...options })
  tile.append(element('span', part({ month: 'short' }).replace(/\.$/, '')),
    element('b', part({ day: 'numeric' })), element('small', part({ year: 'numeric' })))
  const clock = element('span', '', 'schedule-clock')
  const hour = date.toLocaleTimeString(i18n.locale, { timeZone: panelTime.zone(), timeStyle: date.getSeconds() ? 'medium' : 'short' })
  clock.append(element('b', hour), element('span', part({ weekday: 'long' })))
  when.append(tile, clock)
  if (Number.isFinite(date.getTime())) {
    const countdown = element('small', '', 'countdown')
    countdown.dataset.scheduledAt = date.getTime()
    clock.append(countdown)
  }
  return when
}

function updateScheduleWarning(row) {
  const affected = row.scheduleTargets.map(id => blocks.get(id)).filter(Boolean)
  const previous = row.querySelector('.schedule-block-warning')
  if (!affected.length) {
    previous?.remove()
    return
  }
  const warning = previous ?? element('div', '', 'schedule-block-warning')
  warning.setAttribute('role', 'status')
  const text = element('div', '')
  const status = { person: 'contactIsBlocked', group: 'groupIsBlocked', channel: 'channelIsBlocked' }
  for (const entry of affected) {
    text.append(element('strong', tr(status[entry.type], { name: blockLabel(entry) })))
  }
  const wholeChannel = row.hasChannels && !sendControls?.partialChannelSend && affected.some(entry => entry.type !== 'channel')
  text.append(element('span', tr(wholeChannel ? 'channelBlockWarning' : 'scheduleBlockWarning')))
  warning.replaceChildren(iconFor('warning'), text)
  if (!previous) row.append(warning)
}

function scheduleRow(send, names) {
  const row = element('li', '', 'send-row')
  row.dataset.sendId = send.sendId
  const when = scheduleTime(send.scheduledAt)
  const area = element('label', '', 'select-area')
  const box = document.createElement('input')
  box.type = 'checkbox'
  box.className = 'select-schedule'
  box.value = send.sendId
  box.setAttribute('aria-label', tr('select') + sendLabel(send, names) + ' · ' + when.getAttribute('aria-label'))
  box.onchange = () => {
    if (box.checked) selectedSchedules.set(send.sendId, scheduleMatches.get(send.sendId).revision)
    else selectedSchedules.delete(send.sendId)
    $('#schedule-feedback').hidden = true
    syncScheduleSelection()
  }
  area.append(box)
  row.append(area, when, sendRecipient(send, names), sendContent(send, names), sendActions(send, names, true))
  // Usar os destinos e canais do agendamento devolvido pela fila.
  row.hasChannels = send.mode === 'channel' || !!send.sources?.length
  row.scheduleTargets = [...new Set([send.target, ...(send.destinations ?? []).map(item => item.recipient),
    ...(send.sources ?? []).map(source => source.id)])]
  updateScheduleWarning(row)
  return row
}

let clearHistoryVersion = 0
function setHistoryAvailability(state, message = '') {
  const button = $('#clear-history')
  const help = $('#clear-history-help')
  if (!button) return
  button.dataset.state = state
  button.disabled = state !== 'available'
  if (!help) return
  help.hidden = state === 'empty' || state === 'available'
  help.textContent = state === 'loading' ? tr('loading')
    : state === 'offline' ? tr('linkWhatsappToViewHistory')
    : state === 'error' ? message : state === 'available' ? tr('available') : ''
}

const resetKey = 'whatsapp.factoryReset'
const resetId = response => response.headers.get('X-Storage-Clear') || response.headers.get('X-Factory-Reset')

function clearPanelSession(preserveAuth = false) {
  try {
    for (const key of Object.keys(sessionStorage)) {
      if ((!preserveAuth && key === signedOutKey) || key.startsWith('whatsapp.pending.')) sessionStorage.removeItem(key)
    }
  } catch {}
}

function clearPanelPreferences(id) {
  clearPanelSession(id?.startsWith('storage:'))
  let changed = false
  try {
    for (const key of ['theme', 'locale', 'whatsapp.timeZone', 'whatsapp.chat.autoLoadMedia', 'whatsapp.emojis.recent']) {
      if (localStorage.getItem(key) !== null) {
        localStorage.removeItem(key)
        changed = true
      }
    }
    if (id) localStorage.setItem(resetKey, id)
  } catch {}
  return changed
}

window.addEventListener('storage', event => {
  if (event.key !== resetKey || !event.newValue) return
  const clean = event.newValue.startsWith('storage:')
  clearPanelSession(clean)
  if (clean) {
    if (token && $('#login').hidden) void refreshAfterClear()
  } else leavePanel('/')
})

function refreshAfterClear() {
  window.WhatsAppChat?.close()
  window.WhatsAppChat?.clearDrafts()
  clearApiTokenFields()
  changeSession(null, true)
  emojiRecent = []
  $('#chat-auto-load-media').checked = false
  storageReport = undefined
  $('#storage-report').replaceChildren()
  $('#diagnostics').open = false
  lastQueue = undefined
  $('#storage-clear-feedback').textContent = tr('storageCleared')
  history.replaceState(null, '', '/settings#storage-title')
  return render()
}

async function resetInstallation(mode) {
  const clean = mode === 'storage'
  const button = $(clean ? '#storage-clear' : '#factory-reset')
  const active = () => !$('#settings-page').hidden && !button.disabled
  if (!await askConfirmation(tr(clean ? 'storageQuestion' : 'factoryResetQuestion'),
    tr(clean ? 'storageScope' : 'factoryResetScope'), tr('continue'), false,
    element('p', tr(clean ? 'storageKeep' : 'factoryResetDisconnect'))) || !active()) return
  const label = element('label', tr('factoryResetPrompt'))
  const field = element('span', '', 'field')
  const input = Object.assign(document.createElement('input'), {
    id: clean ? 'storage-token' : 'factory-token', type: 'password', autocomplete: 'off', maxLength: 256, dir: 'ltr'
  })
  field.append(input)
  label.append(field)
  const confirmation = askConfirmation(tr('factoryResetFinal'), tr(clean ? 'storageKeep' : 'factoryResetLoss'),
    tr(clean ? 'deletePermanently' : 'factoryResetErase'), false, label)
  const confirm = $('#confirmation [value=confirm]')
  confirm.disabled = true
  input.oninput = () => { confirm.disabled = !input.value.trim() }
  input.focus()
  const accepted = await confirmation
  confirm.disabled = false
  const apiToken = input.value.trim()
  input.value = ''
  if (!accepted || !apiToken || !active()) return
  const feedback = $('#storage-clear-feedback')
  $('#storage-clear').disabled = $('#factory-reset').disabled = true
  if (clean) feedback.textContent = tr('processing')
  try {
    const response = await request(clean ? '/auth/storage/clear' : '/auth/factory-reset', 'POST', { apiToken })
    clearPanelPreferences(resetId(response))
    if (!clean) return leavePanel('/')
    await refreshAfterClear()
  } catch (error) {
    feedback.textContent = ''
    showNotice(error)
  } finally {
    $('#storage-clear').disabled = $('#factory-reset').disabled = false
  }
}

async function clearHistory() {
  const current = session
  const button = $('#clear-history')
  const status = $('#clear-history-status')
  const active = () => current === session && !$('#settings-page').hidden && !button.disabled
  if (!await askConfirmation(tr('deleteAllHistory'),
    tr('allFinishedSendsAndTheirResultsWill'),
    tr('continue'), true) || !active()) return
  if (!await askConfirmation(tr('confirmPermanentDeletion'),
    tr('deletedLocalHistoryCannotBeRecovered'),
    tr('deletePermanently'), true, null, { confirmFirst: true }) || !active()) return
  ++clearHistoryVersion
  button.hidden = true
  try {
    const { deleted } = await (await request('/api/history', 'DELETE')).json()
    if (!active()) return
    setHistoryAvailability('empty')
    $('#clear-history-title').textContent = deleted ? tr('historyDeletedSuccessfully') : tr('noRecordsToDelete')
    status.textContent = deleted === 0 ? tr('thisAccountHasNoFinishedSendsIn')
      : i18n.plural('deleted', deleted)
    $('#clear-history-result').showModal()
  } catch (error) {
    if (active()) showNotice(error)
  } finally {
    button.hidden = false
  }
}

function recipientsButton(send, open = () => showHistoryRecipients(send)) {
  const button = element('button', tr('recipientsPrefix') + i18n.number(send.total) + ')', 'history-recipients-button')
  button.setAttribute('aria-haspopup', 'dialog')
  button.setAttribute('aria-controls', 'history-recipients')
  button.dataset.historyAction = 'recipients'
  button.append(iconFor('chevron-right'))
  button.onclick = open
  return button
}

function scheduledConfirmationDetails(send) {
  const box = element('div', '', 'confirmation-scheduled')
  box.append(element('small', tr('scheduledPrefix') + new Date(send.scheduledAt).toLocaleString(i18n.locale, { timeZone: panelTime.zone() })))
  box.append(send.total > 3 ? recipientsButton(send) : historyTargets(send, historyNames(), { includeChannel: true, showMessageIds: false }))
  box.append(reportMessage(send))
  return box
}

async function deleteHistory(send, label, reportSource) {
  const current = session
  const scheduled = pendingSchedule(send)
  const description = scheduled
    ? label + ' · ' + new Date(send.scheduledAt).toLocaleString(i18n.locale, { timeZone: panelTime.zone() }) + tr('theMessageWillBeCanceledAndRemoved')
    : label + ' · ' + new Date(send.createdAt).toLocaleString(i18n.locale, { timeZone: panelTime.zone() }) +
      (send.message ? ' · “' + Array.from(send.message).slice(0, 100).join('') + '”' : '') +
      tr('theRecordAndResultsWillBeDeleted')
  const confirmed = await askConfirmation(scheduled ? tr('cancelScheduledMessage') : tr('deleteThisSend'),
    description, scheduled ? tr('cancelScheduledMessageLabel') : tr('deleteSendHistory'), true,
    scheduled ? scheduledConfirmationDetails(send) : historyTargets(send, historyNames()),
    { cancelLabel: scheduled ? tr('back') : null })
  if (!confirmed || !online || session !== current) return false
  try {
    await request('/api/history/' + send.sendId + (scheduled ? '?cancel=1' : ''), 'DELETE')
    if (session === current && online) {
      void loadActivity()
      if (!$('#history').hidden) void loadHistory(historyOffset)
      if (!$('#schedules').hidden) void loadSchedules(scheduleOffset)
    }
    return true
  } catch (error) {
    if (session === current) {
      if (error.status === 409 && scheduled) {
        const channel = send.mode === 'batch' ? { batch: true, name: tr('multipleSelection') }
          : send.mode === 'channel' ? { id: send.target, name: send.name || send.target }
          : { direct: { name: send.name }, name: send.name || send.target || tr('person') }
        const report = () => showReports(reportSource ?? channel, send.sendId)
        showNotice(new Error(error.message + ' ' + tr('checkResultsForSendsAlreadyStarted')),
          $('#notice-action') ? { label: tr('results'), run: report } : null)
        if (!$('#history').hidden) void loadHistory(historyOffset)
        if (!$('#schedules').hidden) void loadSchedules(scheduleOffset)
      } else showNotice(error)
    }
    return false
  }
}

function historyNames() {
  return new Map([
    ...contacts.map(person => [person.phone, person.name]),
    ...groups.map(group => [group.id, group.name])
  ])
}

function destinationLabel(result, names) {
  const id = result.recipient
  const name = result.name || names.get(id)
  const address = id.endsWith('@g.us') ? id : '+' + id
  return name ? name + ' · ' + address : address
}

function messageIdLine(id) {
  const line = element('small', tr('messageId'), 'message-id')
  line.append(element('code', id))
  return line
}

const historyIcons = { person: 'person', group: 'team', channel: 'broadcast', batch: 'team' }

function historyLabel(tag, mode, text, className = '') {
  const label = element(tag, text, className)
  label.prepend(iconFor(historyIcons[mode]))
  return label
}

function channelTargets(recipients, names) {
  const targets = element('div', '', 'history-targets')
  for (const recipient of recipients) targets.append(destinationTag({ recipient }, names))
  return targets
}

function destinationTag(result, names, status = '') {
  const mode = result.recipient.endsWith('@g.us') ? 'group' : 'person'
  const prefix = mode === 'group' ? tr('groupPrefix') : ''
  const failed = ['failed', 'interrupted'].includes(result.status)
  return historyLabel('span', mode, prefix + destinationLabel(result, names) + status, failed ? 'history-error' : '')
}

function historyTargets(send, names, { includeChannel = false, showMessageIds = true } = {}) {
  const targets = element('div', '', 'history-targets')
  const sources = includeChannel && send.mode === 'channel' ? [{ id: send.target, name: send.name }] : send.sources
  for (const source of sources ?? []) {
    targets.append(historyLabel('span', 'channel', tr('channelPrefix') + (source.name || source.id), 'history-source'))
  }
  for (const result of send.destinations ?? send.results) {
    const status = pendingSchedule(send) || (result.status === 'sent' && ['sent', 'completed'].includes(send.status))
      ? '' : ' · ' + tr(statusKeys[result.status])
    const target = destinationTag(result, names, status)
    if (showMessageIds && result.messageId) target.append(messageIdLine(result.messageId))
    if (result.error) target.append(element('small', i18n.error(result), 'history-error'))
    targets.append(target)
  }
  return targets
}

function showHistoryRecipients(send) {
  const info = i18n.plural('destination', send.total) + ' · ' + new Date(send.createdAt).toLocaleString(i18n.locale, { timeZone: panelTime.zone() })
  showRecipients(info, historyTargets(send, historyNames(), { includeChannel: true }), send.sendId)
}

function showRecipients(info, targets, sendId = '') {
  const dialog = $('#history-recipients')
  dialog.dataset.sendId = sendId
  $('#history-recipients-info').textContent = info
  $('#history-recipients-list').replaceChildren(targets)
  if (!dialog.open) {
    dialog.showModal()
    $('#history-recipients-list').scrollTop = 0
  }
}

function sendLabel(send, names) {
  if (send.mode === 'batch') return historyModes().batch
  const recipient = send.mode === 'channel' ? send.name || send.target
    : destinationLabel({ name: send.name, recipient: send.target }, names)
  return historyModes()[send.mode] + ' · ' + recipient
}

function sendRecipient(send, names) {
  const mode = historyModes()[send.mode]
  const direct = send.mode === 'person' || send.mode === 'group'
  let address = send.target
  if (send.mode === 'person') {
    const phone = phoneLibrary()?.parsePhoneNumberFromString('+' + address)
    address = phone?.isPossible() ? phone.formatInternational() : '+' + address
  }
  const name = send.name || (direct && names.get(send.target))
  const title = send.mode === 'batch' ? mode : name || address
  const recipient = historyLabel('strong', send.mode, '', 'send-recipient')
  recipient.dataset.mode = send.mode
  const description = element('span', '')
  description.append(element('bdi', title))
  const meta = element('small', '')
  if (direct) {
    meta.append(element('bdi', name ? address : mode))
    if (name) meta.title = mode
  } else {
    if (send.mode === 'channel') meta.append(mode + ' · ')
    meta.append(i18n.plural('recipient', send.total))
  }
  description.append(meta)
  recipient.append(description)
  return recipient
}

function historyState(send) {
  const state = element('div', '', 'history-state')
  const scheduled = pendingSchedule(send)
  const success = ['sent', 'completed'].includes(send.status)
  const issue = ['failed', 'completed_with_errors', 'interrupted'].includes(send.status)
  const badge = element('span', statusLabel(send), 'badge')
  badge.dataset.status = scheduled ? 'scheduled' : send.status
  badge.prepend(iconFor(scheduled ? 'calendar' : issue ? 'warning' : success ? 'sent-check' : 'clock'))
  state.append(badge)
  const count = sentCount(send)
  if (count) state.append(element('small', count))
  return state
}

function historyDate(value) {
  const date = new Date(value)
  const time = element('time', '', 'history-date')
  time.dateTime = value
  time.append(element('span', date.toLocaleDateString(i18n.locale, { timeZone: panelTime.zone(), dateStyle: 'medium' })),
    element('small', date.toLocaleTimeString(i18n.locale, { timeZone: panelTime.zone(), timeStyle: 'medium' })))
  return time
}

function extraInfo(label, content) {
  const details = element('details', '')
  const summary = element('summary', label)
  summary.append(iconFor('chevron-down'))
  details.append(summary, content)
  return details
}

function reportMessage(send, text = send.submittedMessage ?? send.message) {
  const content = send.hasImage ? '📷 ' + imageLabel(send.imageCount) + (text ? ' · ' + text : '') : text ?? tr('textUnavailableForThisOlderMessage')
  return element('span', content, 'report-message')
}

// A largura disponível muda conforme a aba, o dispositivo e o zoom.
function updateMessageExcerpt(message) {
  message.nextElementSibling.hidden = message.scrollHeight <= message.clientHeight
}

const previewObserver = new ResizeObserver(entries => {
  for (const { target } of entries) {
    if (target.isConnected) updateMessageExcerpt(target)
  }
})

function messageExcerpt(message) {
  const box = element('div', '', 'message-excerpt')
  const more = element('button', tr('viewFullMessage'), 'view-full-message')
  more.type = 'button'
  more.hidden = true
  more.dataset.historyAction = 'message'
  more.setAttribute('aria-haspopup', 'dialog')
  more.setAttribute('aria-controls', 'full-message')
  more.onclick = () => {
    const text = $('#full-message-text')
    text.textContent = message.textContent
    $('#full-message').showModal()
    text.scrollTop = 0
  }
  box.append(message, more)
  previewObserver.observe(message)
  return box
}

function sendContent(send, names, { history = false } = {}) {
  const info = element('div', '', 'send-content')
  if (history && send.scheduledAt) {
    const when = element('time', scheduleNote(send).replace(/^ · /, ''), 'history-schedule')
    when.dateTime = send.scheduledAt
    when.prepend(iconFor('calendar'))
    info.append(when)
  }
  const multiple = send.mode === 'channel' || send.mode === 'batch'
  const personalized = multiple && send.destinations.some(result => result.submittedMessage && result.submittedMessage !== send.message)
  info.append(messageExcerpt(reportMessage(send)))
  if (send.error) info.append(element('small', i18n.error(send), 'history-error'))
  if (multiple) {
    if (personalized) info.append(element('small', tr('originalText')))
    if (send.total > 3) info.append(recipientsButton(send))
    else info.append(extraInfo(tr('recipientsLabel'), historyTargets(send, names, { showMessageIds: false })))
  } else if (send.submittedMessage && send.submittedMessage !== send.message) {
    info.append(extraInfo(tr('originalText'), messageExcerpt(element('span', send.message, 'report-message'))))
  }
  return info
}

// Só a última ação pode preencher o compositor. Abrir outro rascunho
// altera pickerRevision mesmo que o utilizador já o tenha fechado.
let historyActionRevision = 0

function beginHistoryAction() {
  const action = ++historyActionRevision
  const page = generation
  const account = session
  const revision = pickerRevision
  return () => action === historyActionRevision && page === generation && account === session &&
    revision === pickerRevision && online && sessionId && !sending && !document.querySelector('dialog[open]')
}

async function loadResendImages(send, current) {
  const total = send.imageCount ?? 0
  if (!total) return { images: [], missing: false }
  const cached = send.cachedImages ?? []
  if (cached.length !== total) return { images: [], missing: true }
  try {
    const images = []
    for (const item of [...cached].sort((a, b) => a.position - b.position)) {
      const { image } = await (await request('/api/history/' + encodeURIComponent(send.sendId) + '/images/' + item.position)).json()
      if (!current()) return
      if (typeof image !== 'string') throw new Error('invalid')
      images.push(image)
    }
    return { images, missing: false }
  } catch {
    return { images: [], missing: true }
  }
}

async function resendHistory(send, button) {
  if (!online || sending || !sessionId) return
  const current = beginHistoryAction()
  const label = button.querySelector('span')
  if (label) label.textContent = tr('loading')
  button.disabled = true
  try {
    const result = await loadResendImages(send, current)
    if (!result || !current()) return
    const { images, missing } = result
    let group = null, person = null, channel = null
    if (send.mode === 'person') {
      const contact = contacts.find(item => item.phone === send.target)
      person = { phone: send.target, name: send.name || contact?.name || send.target }
    } else if (send.mode === 'group') {
      let found = groups.find(item => item.id === send.target)
      if (!found) {
        await loadGroups()
        if (!current()) return
        found = groups.find(item => item.id === send.target)
      }
      if (!found?.canSend) throw new Error(tr('groupUnavailableOrPermissionToSendDenied'))
      group = found
    } else if (send.mode === 'channel') {
      let found = channels.find(item => item.id === send.target)
      if (!channelsLoaded || !found) {
        await loadChannels()
        if (!current()) return
        found = channels.find(item => item.id === send.target) ?? found
      }
      if (!found?.version) throw new Error(tr('channelNotFound'))
      channel = found
    }
    const message = send.message ?? send.submittedMessage ?? ''
    openComposer(group, person, channel, null, null, { message, images })
    if (missing && $('#composer').open) {
      $('#resend-warning').textContent = tr('resendImagesUnavailable')
      $('#resend-warning').hidden = false
    }
  } catch (error) {
    if (current()) showNotice(error)
  } finally {
    if (label) label.textContent = tr('resend')
    button.disabled = false
  }
}

async function editSchedule(send, button) {
  if (!online || sending || !sessionId) return
  const current = beginHistoryAction()
  const path = '/api/history/' + encodeURIComponent(send.sendId) + '/schedule'
  button.disabled = true
  try {
    const { message, images, revision, scheduledAt, recipients } = await (await request(path)).json()
    if (!current()) return
    const name = send.name || historyNames().get(send.target) || send.target
    const person = send.mode === 'person' ? { phone: send.target, name } : null
    let group = null
    if (send.mode === 'group') {
      if (!groups.some(item => item.id === send.target)) await loadGroups()
      if (!current()) return
      group = groups.find(item => item.id === send.target)
      if (!group?.canSend) throw new Error(tr('groupUnavailableOrPermissionToSendDenied'))
    }
    // A fila inclui também os membros adicionados ao canal após o agendamento.
    const batch = group || person ? null : {
      name: send.mode === 'channel' ? name : null, targets: recipients, total: recipients.length,
      version: revision, channelIds: []
    }
    openComposer(group, person, null, batch, null, { message, images, schedule: { path, revision, scheduledAt, originalMessage: message } })
    if ($('#composer').open && send.destinations?.some(item => item.status === 'failed' && recipients.includes(item.recipient))) {
      $('#resend-warning').textContent = tr('restoreBlockedSchedule')
      $('#resend-warning').hidden = false
    }
  } catch (error) {
    if (!current()) return
    showNotice(error)
    if (!$('#schedules').hidden) void loadSchedules(scheduleOffset)
    if (!$('#history').hidden) void loadHistory(historyOffset)
  } finally {
    button.disabled = false
  }
}

function sendActions(send, names, agenda = false) {
  const batch = send.mode === 'batch'
  const multiple = send.mode === 'channel' || batch
  const scheduled = agenda || pendingSchedule(send)
  const label = sendLabel(send, names)
  const actions = element('div', '', 'group-actions')
  const resend = element('button', '', 'plain resend')
  resend.type = 'button'
  resend.title = tr('resend')
  resend.setAttribute('aria-label', tr('resend') + ' · ' + label)
  resend.dataset.historyAction = 'resend'
  resend.append(iconFor('send-icon'), element('span', tr('resend')))
  resend.disabled = !send.finishedAt
  resend.onclick = () => resendHistory(send, resend)
  const details = element('button', tr(agenda ? 'viewDetails' : 'results'), 'plain')
  details.type = 'button'
  details.append(iconFor('chevron-right'))
  details.dataset.historyAction = 'results'
  details.setAttribute('aria-haspopup', 'dialog')
  details.onclick = () => showReports(multiple
    ? { id: send.target, name: send.name, batch }
    : { name: label, direct: send }, send.sendId)
  const remove = element('button', '', 'outline')
  remove.type = 'button'
  remove.title = tr(scheduled ? 'cancelScheduledMessageLabel' : 'deleteSendHistory')
  remove.setAttribute('aria-label', remove.title + ' · ' + label)
  remove.append(iconFor(scheduled ? 'x' : 'trash'))
  if (agenda) remove.append(tr('cancel'))
  remove.dataset.historyAction = 'delete'
  remove.disabled = !send.finishedAt && !scheduled
  remove.onclick = () => deleteHistory(send, label)
  actions.append(details)
  if (pendingSchedule(send)) {
    const edit = element('button', tr('edit'), 'plain')
    edit.type = 'button'
    edit.dataset.historyAction = 'edit'
    edit.setAttribute('aria-haspopup', 'dialog')
    edit.setAttribute('aria-label', tr('editSchedule') + ' · ' + label)
    edit.prepend(iconFor('pencil'))
    edit.onclick = () => editSchedule(send, edit)
    actions.append(edit)
  } else if (!agenda) actions.append(resend)
  actions.append(remove)
  return actions
}

function historyRow(send, names) {
  const row = element('li', '', 'send-row')
  row.dataset.sendId = send.sendId
  row.append(sendRecipient(send, names), sendContent(send, names, { history: true }),
    historyState(send), historyDate(send.createdAt), sendActions(send, names))
  return row
}

function restoreHistoryFocus(focus, rows) {
  if (!focus) return
  const row = rows.find(item => item.dataset.sendId === focus.sendId)
  const fallback = 'button:not([hidden]), summary'
  if (row) {
    // Ao repor o foco, o ResizeObserver ainda não mediu a nova linha.
    if (focus.action === 'message') updateMessageExcerpt(row.querySelector('.message-excerpt .report-message'))
    const selector = {
      message: '.view-full-message:not([hidden])',
      edit: '[data-history-action="edit"]',
      resend: '[data-history-action="resend"]',
      results: '[data-history-action="results"]',
      delete: '[data-history-action="delete"]',
      recipients: '[data-history-action="recipients"]',
      details: 'details summary'
    }[focus.action] ?? fallback
    const target = row.querySelector(selector) ?? row.querySelector(fallback)
    target?.focus()
    return
  }
  const nextRow = rows[Math.min(focus.index, rows.length - 1)]
  if (nextRow) {
    nextRow.querySelector(fallback)?.focus()
    return
  }
  const info = $('#history-info')
  info.tabIndex = -1
  info.focus()
}

async function loadHistory(offset = 0) {
  stopHistory()
  if (!online || $('#history').hidden || $('#dashboard').hidden) return
  const version = historyVersion
  const query = new URLSearchParams({ offset })
  const info = $('#history-info')
  const list = $('#history-items')
  const mode = $('#history-mode').value
  const status = $('#history-status').value
  const q = $('#history-search').value.trim()
  if (mode) query.set('mode', mode)
  if (status === 'sentToday' || status === 'failedToday') {
    query.set('activity', status === 'sentToday' ? 'sent' : 'failed')
    const { from, until } = panelTime.todayPeriod()
    query.set('from', from)
    query.set('until', until)
  } else if (status === 'processing') query.set('activity', status)
  else if (status) query.set('status', status)
  if (q) query.set('q', q)
  try {
    const { items, hasMore } = await (await request('/api/history?' + query)).json()
    if (version !== historyVersion) return
    if (!items.length && offset) return loadHistory(Math.max(0, offset - 30))
    historyOffset = offset
    info.hidden = !!items.length
    if (!items.length) {
      const filtered = mode || status || q
      info.replaceChildren(iconFor(filtered ? 'search' : 'clock'), filtered ? tr('noMessagesMatchTheseFilters') : tr('noMessagesYet'))
    }
    const dialog = $('#history-recipients')
    if (dialog.open) {
      const current = items.find(send => send.sendId === dialog.dataset.sendId)
      if (current) showHistoryRecipients(current)
    }
    const currentList = $('#history-items')
    const expanded = new Set([...currentList.children]
      .filter(row => row.querySelector?.('details[open]'))
      .map(row => row.dataset.sendId))
    const names = historyNames()
    const rows = items.map(send => historyRow(send, names))
    for (const row of rows) {
      if (expanded.has(row.dataset.sendId)) row.querySelector('details')?.setAttribute('open', '')
    }
    const active = document.activeElement
    const activeRow = active?.closest?.('#history-items > li')
    const focus = activeRow ? {
      sendId: activeRow.dataset.sendId,
      index: [...list.children].indexOf(activeRow),
      action: active.dataset.historyAction || (active.matches?.('summary') ? 'details' : null)
    } : null
    list.replaceChildren(...rows)
    if (focus) restoreHistoryFocus(focus, rows)
    $('#history-pages').hidden = !offset && !hasMore
    $('#history-prev').disabled = !offset
    $('#history-next').disabled = !hasMore
    $('#history-page').textContent = tr('page') + i18n.number(offset / 30 + 1)
    const upcoming = items.filter(item => !item.finishedAt)
    let nextPoll = Infinity
    for (const item of upcoming) {
      if (item.status === 'running' || !item.scheduledAt) nextPoll = Math.min(nextPoll, 2000)
      else if (item.scheduledAt) {
        const due = new Date(item.scheduledAt).getTime() - Date.now()
        nextPoll = Math.min(nextPoll, Math.max(2000, due))
      }
    }
    if (nextPoll !== Infinity) historyTimer = setTimeout(() => loadHistory(offset), Math.min(nextPoll, 2147483647))
  } catch (error) {
    if (version !== historyVersion) return
    list.replaceChildren()
    $('#history-pages').hidden = true
    showError(info, error)
    if (remaining('query')) historyTimer = setTimeout(() => loadHistory(offset), remaining('query') + 50)
  }
}

async function showReports(channel, sendId, { notifyOnSuccess = false } = {}) {
  const version = ++reportVersion
  clearTimeout(reportTimer)
  const dialog = $('#reports')
  dialog.querySelector('.send-success')?.remove()
  const actions = $('#report-controls')
  actions.hidden = true
  const remove = $('#delete-report')
  remove.hidden = true
  remove.onclick = null
  const title = $('#report-title')
  if (channel.direct?.mode) title.replaceChildren(sendRecipient(channel.direct, historyNames()))
  else title.textContent = channel.name
  $('#report-reference').hidden = !sendId
  $('#report-reference code').textContent = sendId ?? ''
  $('#report-reference .send-id span').textContent = tr('sendId').trim()
  $('#copy-reference').removeAttribute('data-feedback')
  $('#copy-reference span').textContent = tr('copyId')
  $('#all-sends').hidden = !sendId || !!channel.batch || !!channel.direct || !$('#schedules').hidden
  $('#all-sends').onclick = () => showReports(channel)
  if (!dialog.open) dialog.showModal()
  const list = $('#results')
  const progress = $('#progress')
  list.replaceChildren()
  delete progress.dataset.status
  progress.textContent = tr('loading')
  const current = () => dialog.open && version === reportVersion
  async function loadReport() {
    if (channel.direct) {
      const send = channel.direct
      if (send.finishedAt) return { ...send, name: channel.name, results: send.destinations }
      const result = await (await request('/api/messages/async/' + sendId)).json()
      return { ...result, name: channel.name, total: 1, results: [{ ...result, name: send.name }] }
    }
    if (channel.batch) return (await request('/api/messages/batch/' + sendId)).json()
    return channelRequest('/' + channel.id + '/sends' + (sendId ? '/' + sendId : ''))
  }
  let changing = false
  async function control(action) {
    if (!current() || changing) return
    if (action === 'cancel' && !await askConfirmation(tr('cancelSend'), tr('cancelUnsent'), tr('cancelSend'), true)) return
    if (!current() || changing) return
    changing = true
    clearTimeout(reportTimer)
    actions.hidden = true
    try {
      await request('/api/history/' + sendId + '/control', 'PUT', { action })
      if (!current()) return
      if (!$('#history').hidden) void loadHistory()
      void loadActivity()
      void loadSendControls()
      void loadQueues()
      await showReports(channel, sendId, { notifyOnSuccess })
    } catch (error) {
      if (!current()) return
      changing = false
      showError(progress, error)
      reportTimer = setTimeout(refresh, 3000)
    }
  }
  async function refresh() {
    try {
      const data = await loadReport()
      if (changing) return
      if (!current()) return
      list.replaceChildren()
      if (!sendId) {
        progress.textContent = data.length ? tr('sendHistory') : tr('noMessages')
        for (const send of data) {
          const button = element('button', (send.name ?? channel.name) + ' · ' + new Date(send.createdAt).toLocaleString(i18n.locale, { timeZone: panelTime.zone() }) + ' · ' + historyStatus(send) + ' · ' + i18n.number(send.total), 'plain')
          button.append(reportMessage(send, send.message))
          button.onclick = () => showReports(channel, send.sendId)
          list.append(button)
        }
        return
      }
      if (!channel.direct) title.textContent = data.name ?? channel.name
      actions.hidden = !data.canControl || pendingSchedule(data) && !data.paused
      $('#pause-send').textContent = tr(data.paused ? 'resumeSend' : 'pauseSend')
      $('#pause-send').onclick = () => control(data.paused ? 'resume' : 'pause')
      $('#cancel-send').onclick = () => control('cancel')
      remove.hidden = !data.finishedAt && !pendingSchedule(data)
      remove.textContent = pendingSchedule(data) ? tr('cancelScheduledMessageLabel') : tr('deleteSendHistory')
      remove.onclick = async () => {
        if (await deleteHistory(data, channel.name, channel) && current()) {
          if (!channel.batch && !channel.direct && $('#history').hidden && $('#schedules').hidden) await showReports(channel)
          else dialog.close()
        }
      }
      progress.dataset.status = pendingSchedule(data) ? 'scheduled' : data.status
      progress.textContent = historyStatus(data)
      const count = sentCount(data)
      if (count) {
        progress.textContent += ' · ' + count
      } else if (!pendingSchedule(data) && (!data.finishedAt || data.status === 'completed' || channel.direct && data.status === 'sent')) {
        const done = data.results.filter(result => ['sent', 'failed', 'interrupted'].includes(result.status)).length
        progress.textContent += ' · ' + i18n.number(done) + ' / ' + i18n.number(data.total)
      }
      if (data.status === 'interrupted') list.append(element('small', tr('checkBeforeRetrying'), 'history-error'))
      if (notifyOnSuccess && data.finishedAt) void loadActivity()
      if (notifyOnSuccess && (data.status === 'completed' || channel.direct && data.status === 'sent')) {
        notifyOnSuccess = false
        showSendSuccess(dialog)
      }
      if (data.results.some(result => result.submittedMessage && result.submittedMessage !== data.message)) {
        list.append(element('small', tr('originalText'), 'report-label'))
      }
      list.append(reportMessage(data, data.message))
      const names = historyNames()
      for (const result of data.results) {
        const row = element('div', '', 'report-result')
        if (!channel.direct) {
          const status = tr(pendingSchedule(data) ? 'scheduled' : statusKeys[result.status])
          row.append(element('bdi', destinationLabel(result, names)), ' · ', element('b', status))
        }
        if (result.submittedMessage && result.submittedMessage !== data.message) {
          if (channel.direct) row.append(element('small', tr('messageNoun'), 'report-label'))
          row.append(element('span', result.submittedMessage, 'report-message'))
        }
        if (result.messageId) row.append(messageIdLine(result.messageId))
        if (result.error) row.append(element('small', i18n.error(result), 'history-error'))
        if (row.hasChildNodes()) list.append(row)
      }
      const scheduledFuture = pendingSchedule(data) && new Date(data.scheduledAt) > new Date()
      if (!data.finishedAt) {
        const delay = scheduledFuture ? new Date(data.scheduledAt).getTime() - Date.now() : 2000
        reportTimer = setTimeout(refresh, Math.min(2147483647, Math.max(2000, delay)))
      }
    } catch (error) {
      if (current()) {
        delete progress.dataset.status
        showError(progress, error)
        if (remaining('query')) reportTimer = setTimeout(refresh, remaining('query') + 50)
      }
    }
  }
  await refresh()
}
document.addEventListener('DOMContentLoaded', async () => {
  if (publicDocs) return render()
  try {
    const response = await fetch('/auth/methods', { signal: AbortSignal.timeout(10000) })
    if (!response.ok) throw new Error(tr('couldNotReachTheServer'))
    const id = resetId(response)
    // Os navegadores que estavam fechados fazem a limpeza no próximo acesso.
    if (id) {
      try {
        if (localStorage.getItem(resetKey) !== id && clearPanelPreferences(id)) return location.reload()
      } catch {}
    }
    const { methods, signedOut } = await response.json()
    loginMethods = methods
    needsSignIn ||= signedOut === true
    await render()
    if (!methods.length || (panelEntry && methods.length === 1 && methods[0] === 'basic' && !needsSignIn)) {
      $('#startup').firstChild.textContent = tr('panelCheckingLogin') + ' '
      await signIn({ anonymous: !methods.length })
    }
    $('#startup').hidden = true
    $('#access').hidden = false
  } catch {
    $('#startup').firstChild.textContent = tr('couldNotReachTheServer') + ' '
  }
})

// Refresh visible data in place. Navigation would reset dialogs, filters and drafts.
document.addEventListener('localechange', () => {
  if (publicDocs) return render()
  if (!$('#login').hidden) return loginView()
  favoriteNames = new Intl.Collator(i18n.locale, { sensitivity: 'base' })
  recipientOrder = new Intl.Collator(i18n.locale, { sensitivity: 'base', numeric: true })
  updateWeekdayLabels()
  labelTimeButtons()
  for (const field of document.querySelectorAll('#limits-form input[type=number][aria-invalid]')) validateLimit(field)
  for (const prefix of ['', 'channel-']) {
    labelIntervals(prefix)
    if ($('#' + prefix + 'send-window .interval-error')) markWindowInvalid([], prefix)
  }
  if (!$('#limits-error').hidden && $('#send-window .interval-error')) $('#limits-error').textContent = tr('overlappingIntervals')
  for (const button of document.querySelectorAll('.clear-search')) button.setAttribute('aria-label', tr('clear'))
  applyPhoneLocale()
  void localizeEmojis()
  $('#schedule').localize()
  if (lastState) renderConnection(lastState)
  if (sendControls) renderSendControls()
  for (const label of document.querySelectorAll('[data-webhook-label]')) {
    label.textContent = tr(label.dataset.webhookLabel)
  }
  for (const button of document.querySelectorAll('#chat-webhook-delivery .credential-reveal, #api-token-reveal')) labelCredentialReveal(button)
  renderPanelAuthStatus()
  renderChatWebhook()
  renderWebhookQueueItems()
  renderWebhookQueue()
  if (lastActivity) renderActivity(lastActivity)
  if (queuesData) renderQueues(queuesData)
  renderStorage()
  if (lastQueue !== undefined) renderQueue(lastQueue)
  for (const option of $('#history-status').options) {
    if (option.value) option.textContent = historyFilters()[option.value]
  }
  if ($('#guide-search')) {
    translateGuide($('#system-docs'))
    $('#guide-search').oninput()
  }
  const settings = location.pathname === '/settings'
  const queue = location.pathname === webhookQueuePage
  $('#panel h1').textContent = tr(queue ? 'chatWebhookQueueTitle' : settings ? 'settings' : 'connectionDashboard')
  $('#settings-back').textContent = tr(queue ? 'chatWebhookQueueBack' : 'backToDashboard')
  document.title = location.pathname === '/docs' ? tr('documentationWhatsappApi')
    : location.pathname === '/chat' ? tr('conversations') + ' — WhatsApp API'
    : location.pathname === '/compose' ? tr('newMessageWhatsappApi')
    : queue ? tr('chatWebhookQueueTitle') + ' — WhatsApp API' : settings ? tr('settingsWhatsappApi') : 'WhatsApp API'
  if (libraryTitle()) showLibraryPage(true)
  if ($('#editor').open) $('#editor-title').textContent = tr(editing ? 'editChannel' : 'createChannel')
  if ($('#library-edit').open) {
    const saveAs = $('#custom-fields').hidden
    $('#entry-name').placeholder = tr(saveAs ? 'templateName' : 'fieldNamePlaceholder')
    $('#library-edit-title').textContent = tr($('#library-edit').dataset.title)
  }
  if ($('#library-picker').open) void openPicker($('#library-picker').dataset.kind === 'templates', true)
  if (!$('#dashboard').hidden) {
    renderSelection(false)
    renderContacts()
    renderGroups()
    renderChannels()
    renderBlocks()
    if (!$('#history').hidden) void loadHistory(historyOffset)
    if (!$('#schedules').hidden) void loadSchedules()
  }
  if ($('#composer').open) {
    renderImages()
    if (batchDraft && pickedTargets.size > 1) {
      $('#target-summary').textContent = i18n.plural('destination', batchDraft.targets.length)
    } else if (batchDraft) {
      $('#recipient strong').textContent = batchDraft.name || tr('multipleSelection')
      $('#recipient code').textContent = i18n.plural('destination', batchDraft.total)
    }
    if (targetChannel) $('#recipient code').textContent = i18n.plural('recipient', targetChannel.total)
    $('#message-title').textContent = scheduleDraft ? tr('editSchedule') : templateDraft
      ? tr(templateDraft.id ? 'editMessageTemplate' : 'createMessageTemplate')
      : tr($('#individual').hidden ? 'sendMessage' : 'newMessage')
    setComposerFullpage(location.pathname === '/compose')
    $('#target-search').placeholder = tr(pickedTargets.size ? 'addRecipient' : 'nameOrPhoneNumber')
    renderPickedTargets()
    refreshTargetOptions()
    if (typeof renderMessagePreview === 'function') renderMessagePreview()
    updateComposer(true)
  }
})
