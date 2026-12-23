i18n.bind(document.body)
const $ = selector => document.querySelector(selector)
const phoneLibrary = () => globalThis.libphonenumber
let phoneCountry = 'US'
function normalizePhone(value) {
  const text = String(value ?? '').trim()
  const digits = text.replace(/\D/g, '')
  if (!digits) return ''
  const lib = phoneLibrary()
  const explicitInternational = text.startsWith('+') || digits.startsWith('00')
  const internationalDigits = digits.startsWith('00') ? digits.slice(2) : digits
  if (!lib) return internationalDigits
  if (explicitInternational) {
    const parsed = lib.parsePhoneNumberFromString('+' + internationalDigits)
    return parsed?.number ? parsed.number.slice(1) : internationalDigits
  }
  if (digits.startsWith('0')) return digits
  const national = phoneCountry && lib.isSupportedCountry(phoneCountry)
    ? lib.parsePhoneNumberFromString(digits, phoneCountry) : null
  if (national?.isPossible()) return national.number.slice(1)
  const international = lib.parsePhoneNumberFromString('+' + digits)
  if (international?.isPossible()) return international.number.slice(1)
  return digits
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
let token = ''
let timer
let groups = []
let contacts = []
let contactRequest = 0
let nextRefresh = 0
let selectedPhone = null
let online = false
let sessionId = null
let session = new AbortController()
let draftSession
let generation = 0
let groupId = null
let sending = false
let messageUnlockTimer
let composerVersion = 0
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
const localInput = date => new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16)

const cooldown = new Map()
let submission
let checkingReceipt = false
let acceptedPending = null
let previewRevisions = null
let previewMessage = ''
let previewLocale = ''
let previewTo = ''
function scopeOf(path, method) {
  if (method === 'POST' && /\/(send|batch|async)$/.test(path)) return 'send'
  if (path === '/api/groups' || path === '/api/logout') return path
  if (method === 'DELETE' || method === 'PUT' || (method === 'POST' && ['/api/channels', '/api/templates', '/api/placeholders'].includes(path))) return 'admin'
  return 'query'
}

function remaining(scope) {
  return Math.max(0, (cooldown.get(scope) ?? 0) - Date.now())
}

function pendingSlot() {
  return 'whatsapp.pending.' + sessionId
}

function clearAttempt() {
  checkingReceipt = false
  sessionStorage.removeItem(pendingSlot())
  $('#recovery').hidden = true
  $('#recovery').textContent = ''
}

async function recoverAttempt() {
  const current = session
  let key
  try { key = sessionStorage.getItem(pendingSlot()) } catch {
    showError($('#recovery'), new Error(tr('enableTabStorageToProtectOutgoingMessages')))
    return
  }
  if (!key) return
  let text = tr('uncertainResultCheckTheConversationAndHistory')
  try {
    const result = await (await request('/api/messages/receipt', 'GET', undefined, key)).json()
    if (current !== session || key !== sessionStorage.getItem(pendingSlot())) return
    checkingReceipt = result.status === 'pending'
    if (result.status === 'accepted') {
      text = result.messageId ? tr('alreadySubmitted') + result.messageId
        : tr('alreadyAccepted') + result.sendId + tr('checkHistory')
    } else if (result.status === 'pending') {
      text = tr('thePreviousSendIsStillInProgress')
    } else if (result.status === 'not_submitted') {
      clearAttempt()
      text = tr('thePreviousMessageWasNeverSubmitted')
    }
  } catch {
    if (current !== session || key !== sessionStorage.getItem(pendingSlot())) return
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
  const headers = { Authorization: 'Bearer ' + token }
  if (scoped && sessionId) headers['X-WhatsApp-Session'] = sessionId
  if (lookupKey) headers['Idempotency-Key'] = lookupKey
  if (payload) headers['Content-Type'] = 'application/json'
  if (scope === 'send') {
    if (!sessionId || draftSession !== sessionId) throw new Error(tr('checkTheSessionBeforeSending'))
    const content = JSON.stringify([sessionId, path, payload])
    const previous = sessionStorage.getItem(pendingSlot())
    if (previous && previous === submission?.key && submission.content === content && submission.unknown) {
      // A releitura do mesmo erro síncrono nunca pode criar outra tarefa, mesmo se o recibo expirou.
      headers['Idempotency-Replay-Only'] = '1'
    } else if (previous) {
      const result = await recoverAttempt()
      signal.throwIfAborted()
      if (sessionStorage.getItem(pendingSlot())) {
        const confirmed = await askConfirmation(tr('startAnotherSend'),
          result + tr('anotherAttemptMayDuplicateTheMessage'), tr('startNewSend'), true)
        signal.throwIfAborted()
        if (!confirmed || !online || !$('#composer').open) throw new Error(tr('newSendCanceled'))
      }
      submission = null
    }
    if (submission?.content !== content) {
      const key = Array.from(crypto.getRandomValues(new Uint8Array(16)), n => n.toString(16).padStart(2, '0')).join('')
      submission = { content, key }
    }
    sessionStorage.setItem(pendingSlot(), submission.key)
    headers['Idempotency-Key'] = submission.key
  }
  const response = await fetch(path, {
    method, headers, body: JSON.stringify(payload),
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(25000)]) : AbortSignal.timeout(25000)
  })
  signal?.throwIfAborted()
  if (!response.ok) {
    if (response.headers.get('X-Session-Changed')) {
      changeSession(null)
      throw new Error(tr('theSessionChangedCheckTheRecipients'))
    }
    if (response.status === 401 && $('#login').hidden && !$('#composer')?.open) location.replace('/')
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
    if (body.errorKey === 'batchLimit' && body.total !== undefined) {
      error.total = body.total
      error.message = tr('batchLimitWithTotal', { max: Number(body.params?.count) || 100, total: body.total })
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

function askConfirmation(title, description, action, requiresConnection = false, details = null, confirmFirst = false, cancelLabel = null) {
  const dialog = $('#confirmation')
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
  return new Promise(resolve => {
    dialog.addEventListener('close', () => {
      $('#confirmation-details').replaceChildren()
      resolve(dialog.returnValue === 'confirm')
    }, { once: true })
  })
}

function loginView() {
  const docs = location.pathname === '/docs'
  const settings = location.pathname === '/settings'
  $('#access h1').textContent = docs ? tr('documentation') : settings ? tr('settings') : tr('accessTheDashboard')
  $('#intro').textContent = docs
    ? tr('enterTheApiTokenToViewThe')
    : settings ? tr('enterTheApiTokenToManageYour')
    : tr('enterTheApiTokenToManageYourLabel')
  $('.primary span').textContent = docs ? tr('openDocumentation') : settings ? tr('openSettings') : tr('signIn')
}

$('#reveal').onclick = () => {
  const show = $('#token').type === 'password'
  $('#token').type = show ? 'text' : 'password'
  $('#reveal').setAttribute('aria-pressed', String(show))
  $('#reveal').setAttribute('aria-label', show ? tr('hideToken') : tr('showToken'))
}
$('#exit').onclick = () => location.replace('/')
$('#access').onsubmit = async event => {
  event.preventDefault()
  if (!$('#token').value.trim()) return showNotice(new Error(tr('enterTheApiToken')))
  const submit = $('#access .primary')
  submit.disabled = true
  submit.querySelector('span').textContent = tr('validatingToken')
  token = $('#token').value.trim()
  try {
    $('#panel').innerHTML = await (await request('/panel')).text()
    $('#token').value = ''
    $('#login').hidden = true
    $('#status').hidden = false
    $('#exit').hidden = false
    initPanel()
    await render()
  } catch (error) {
    token = ''
    loginView()
    showNotice(error)
  } finally {
    submit.disabled = false
  }
}
$('#notice').addEventListener('close', () => {
  if (!$('#login').hidden) $('#token').focus()
})

function navigate(path) {
  if (location.pathname === path) return
  history.pushState(null, '', path)
  void render()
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
window.onpopstate = render

async function render() {
  const entering = location.pathname
  if (lastRenderPath === '/compose' && entering !== '/compose' && $('#composer').open && !sending) captureDraft()
  lastRenderPath = entering
  const current = ++generation
  clearTimeout(timer)
  const docs = location.pathname === '/docs'
  const compose = location.pathname === '/compose'
  $('#docs-link').hidden = docs
  if (!$('#login').hidden) return loginView()
  const settings = location.pathname === '/settings'
  $('#settings').hidden = docs || settings
  $('#settings-back').hidden = !settings && !libraryTitle()
  $('#language-settings').hidden = !settings
  $('#history-settings').hidden = !settings
  $('#account').hidden = !settings
  $('#dashboard').hidden = settings || !!libraryTitle()
  $('#panel h1').textContent = settings ? tr('settings') : tr('connectionDashboard')
  document.title = compose ? tr('newMessageWhatsappApi') : docs ? tr('documentationWhatsappApi') : settings ? tr('settingsWhatsappApi') : 'WhatsApp API'
  for (const dialog of document.querySelectorAll('#panel dialog[open]')) {
    if (!(compose && dialog.id === 'composer')) dialog.close('cancel')
  }
  showLibraryPage()
  updateDraftRecovery()
  $('#panel').hidden = docs
  $('#docs').hidden = !docs
  if (compose) {
    setComposerFullpage(true)
    if (online && $('#reload').disabled) clearRecipients()
    if (online && !$('#composer').open) openComposer()
    else if ($('#composer').open) updateComposer()
    void poll(current)
    return
  }
  setComposerFullpage(false)
  if (!docs && !settings) {
    if (online && $('#reload').disabled) clearRecipients()
    void poll(current)
    return
  }
  clearRecipients()
  $('#qr').removeAttribute('src')
  $('#qr').hidden = true
  $('#waiting').hidden = false
  if (settings) {
    void poll(current)
    return
  }
  const tab = location.hash === '#swagger' ? $('#api-tab') : $('#system-tab')
  selectTab(tab)
  showDocumentation(tab)
  void poll(current)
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
  $('#swagger-warning').textContent = tr('swaggerWarning')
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
      requestInterceptor: req => {
        const url = new URL(req.url, location.href)
        if (url.origin === location.origin && (url.pathname.startsWith('/api/') || url.pathname === '/metrics')) {
          req.headers.Authorization = 'Bearer ' + token
        }
        return req
      },
      showMutatedRequest: false
    })
  } catch (error) {
    showError($('#swagger'), error)
  } finally {
    swaggerLoading = false
  }
}

function initPanel() {
  i18n.initLanguage($('#language'))
  i18n.bind($('#panel'))
  applyPhoneLocale()
  initChannels()
  initHistory()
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
  initTabs($('#panel .tabs'), tab => {
    if (tab.id === 'channels-tab' && online) void loadChannels()
    if (tab.id === 'schedules-tab') void loadSchedules()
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
    navigate('/compose')
  }
  $('#compose-back').onclick = () => { if (!sending) closeComposer({ preserveDraft: true }) }
  $('#composer').onclose = () => {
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
    if (sending) return event.preventDefault()
    if (location.pathname === '/compose') {
      event.preventDefault()
      closeComposer()
    }
  }
  $('#message-form').oninput = event => {
    if (event.target === $('#preview-to')) return
    $('#send-error').hidden = true
    if (event.target === $('#target-search') && $('#recovery').hidden) $('#receipt').textContent = ''
    if (event.target === $('#message')) {
      // Tal como a API, contamos cada ponto de código Unicode uma vez.
      const chars = Array.from(event.target.value)
      if (chars.length > messageLimit && !hasPlaceholders(event.target.value)) {
        event.target.value = chars.slice(0, messageLimit).join('')
        showError($('#send-error'), new Error(tr('theTextWasLimitedTo4096Characters')))
      }
    }
    updateComposer()
  }
  $('#message-form').onsubmit = sendMessage
  $('#filter').oninput = renderGroups
  $('#reload').onclick = () => loadGroups(generation)
  $('#settings').onclick = event => {
    event.preventDefault()
    navigate('/settings')
  }
  $('#settings-back').onclick = () => navigate('/')
  $('#clear-history').onclick = clearHistory
  $('#logout').onclick = async () => {
    const current = session
    const details = element('div', '', 'confirmation-details')
    details.append(element('p', tr('disconnectInterruptsPendingSends')),
      element('p', tr('checkResultsForSendsAlreadyStarted')))
    const confirmed = await askConfirmation(tr('disconnectThisAccount'),
      tr('theLocalSessionWillBeDeletedScan'), tr('disconnect'), false, details)
    if (!confirmed || current !== session || $('#account').hidden || $('#logout').hidden) return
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
  const candidates = items.filter(item => !item.disabled || selection.has(item.id))
  const selected = candidates.filter(item => selection.has(item.id)).length
  input.disabled = !candidates.length
  input.checked = candidates.length > 0 && selected === candidates.length
  input.indeterminate = selected > 0 && selected < candidates.length
}

function setVisibleSelectionItems(mode, items) {
  visibleSelectionItems[mode] = items
  syncSelectAll(mode)
}

function syncSelectionControls() {
  for (const box of document.querySelectorAll('.select-target')) {
    box.checked = selection.has(box.value)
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
          if (!item.disabled || selection.has(item.id)) selection.set(item.id, { mode, name: item.name })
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
const savingFavorites = new Set()

function iconFor(symbol) {
  const icon = $('#composer-close svg').cloneNode(true)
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

function refreshFavorites(type) {
  if ((!type || type === 'person') && contacts.length) renderContacts()
  if ((!type || type === 'group') && groups.length) renderGroups()
  if ((!type || type === 'channel') && channels.length) renderChannels()
  refreshTargetOptions()
}

async function loadFavorites() {
  const current = favorites
  const errorBox = $('#favorite-error')
  errorBox.hidden = true
  try {
    const data = await (await request('/api/favorites')).json()
    if (current !== favorites) return
    for (const { type, id } of data) favorites.add(favoriteKey(type, id))
    favoritesReady = true
    if (favorites.size) refreshFavorites()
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
  }
}

async function toggleFavorite(type, id) {
  const key = favoriteKey(type, id)
  if (!favoritesReady || savingFavorites.has(key)) return
  const current = favorites
  const favorite = !favorites.has(key)
  const focused = document.activeElement?.matches?.('.favorite') && document.activeElement.dataset.key === key
  savingFavorites.add(key)
  if (favorite) favorites.add(key)
  else favorites.delete(key)
  $('#favorite-error').hidden = true
  refreshFavorites(type)
  const updated = document.querySelector('.favorite[data-key="' + CSS.escape(key) + '"]')
  if (focused && updated) updated.focus()
  let restoreAfterError = false
  try {
    await request('/api/favorites', 'PUT', { type, id, favorite })
  } catch (error) {
    if (current !== favorites) return
    const active = document.activeElement
    restoreAfterError = active?.matches?.('.favorite') && active.dataset.key === key
    if (favorite) favorites.delete(key)
    else favorites.add(key)
    refreshFavorites(type)
    showError($('#favorite-error'), error)
  } finally {
    if (current === favorites) {
      savingFavorites.delete(key)
      const button = document.querySelector('.favorite[data-key="' + CSS.escape(key) + '"]')
      if (button) {
        syncFavorite(button)
        if (restoreAfterError) button.focus()
      }
    }
  }
}

function addSelection(info, mode, id, name, disabled = false) {
  const box = document.createElement('input')
  box.className = 'select-target'
  box.type = 'checkbox'
  box.value = id
  box.checked = selection.has(id)
  box.disabled = disabled && !box.checked
  box.dataset.disabled = String(disabled)
  box.setAttribute('aria-label', tr('select') + name + ' · ' + id)
  box.onchange = () => {
    if (box.checked) selection.set(id, { mode, name })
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
}

let batchExpanded = null
let selectionObserver

function syncStickyOffset() {
  const bar = $('#selection-bar')
  const error = $('#favorite-error')
  const barOffset = bar && !bar.hidden ? Math.ceil(bar.getBoundingClientRect().height) + 16 : 0
  const errorOffset = error && !error.hidden ? Math.ceil(error.getBoundingClientRect().height) + 12 : 0
  document.documentElement.style.setProperty('--selection-offset', barOffset + 'px')
  document.documentElement.style.setProperty('--sticky-offset', barOffset + errorOffset + 'px')
}

function syncBatchList() {
  const expanded = batchExpanded ?? selection.size <= 3
  $('#batch-toggle').setAttribute('aria-expanded', String(expanded))
  $('#batch-list').hidden = !expanded
  syncStickyOffset()
}

function renderSelection() {
  ++selectionVersion
  const hasSelection = !!selection.size
  $('#selection-bar').hidden = !hasSelection
  syncStickyOffset()
  if (!hasSelection) batchExpanded = null
  $('#batch-count').textContent = tr('selected') + i18n.number(selection.size) + ')'
  $('#batch-list').replaceChildren()
  for (const [index, [id, item]] of [...selection].entries()) {
    const chip = element('button', historyModes()[item.mode] + ' · ' + item.name + ' ×', 'plain')
    chip.setAttribute('aria-label', tr('removeSelection', { name: item.name }))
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
  return payload
}

async function reviewSelection() {
  const current = session
  const version = selectionVersion
  const payload = batchPayload(selection)
  $('#batch-review').disabled = true
  try {
    const preview = await (await request('/api/messages/batch/preview', 'POST', payload)).json()
    if (version !== selectionVersion || !online || document.querySelector('dialog[open]')) return
    const names = new Map(contacts.map(person => [person.phone, person.name]))
    for (const group of groups) names.set(group.id, group.name)
    const targets = preview.recipients.map(to => element('li', names.has(to) ? names.get(to) + ' · ' + to : to))
    $('#batch-targets').replaceChildren(...targets)
    openComposer(null, null, null, { ...payload, targets: preview.recipients, version: preview.version, total: targets.length })
  } catch (error) {
    if (version === selectionVersion) showNotice(error)
  } finally {
    if (session === current) $('#batch-review').disabled = false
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
  if (!/^\+?[\d\s().-]+$/.test(text)) return null
  const phone = normalizePhone(text)
  return /^[1-9]\d{7,14}$/.test(phone) ? phone : ''
}

function typedRecipient() {
  return phoneInput($('#target-search').value)
}

function filterTargets(query) {
  const term = normalizeTargetSearch(query)
  const digits = String(query ?? '').replace(/\D/g, '')
  return availableTargets().filter(item => {
    if (pickedTargets.has(item.id)) return false
    if (!term) return true
    const text = normalizeTargetSearch(item.name + ' ' + item.id)
    return text.includes(term) || (!!digits && item.id.includes(digits))
  })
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

function renderTargetOptions() {
  const input = $('#target-search')
  const options = $('#target-options')
  const phone = typedRecipient()
  targetOptions = filterTargets(input.value)
  if (phone && !pickedTargets.has(phone)) {
    const exact = contacts.find(contact => contact.phone === phone)
    targetOptions = [{
      mode: 'person', id: phone, name: exact?.name ?? '+' + phone,
      detail: exact ? '+' + phone : '', typed: true
    }, ...targetOptions.filter(item => item.mode !== 'person' || item.id !== phone)]
  }
  targetActive = -1
  options.replaceChildren()
  const { ordered, count } = favoritesFirst(targetOptions)
  targetOptions = ordered
  const heading = element('div', '⭐ ' + tr('favorites'), 'target-group')
  heading.setAttribute('role', 'presentation')
  options.append(heading)
  if (favoritesReady && !favorites.size) options.append(element('div', tr('noFavoritesYet'), 'target-empty'))
  let lastMode = ''
  for (const [index, item] of targetOptions.entries()) {
    const preferredItem = index < count
    if (!preferredItem && (item.typed || item.mode !== lastMode)) {
      const heading = element('div', item.typed ? tr('useNumber') : targetGroupLabels()[item.mode], 'target-group')
      heading.setAttribute('role', 'presentation')
      options.append(heading)
      lastMode = item.typed ? null : item.mode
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
    option.append(name)
    if (item.detail) {
      const detail = element('span', '', 'target-detail')
      detail.append(item.mode === 'person' ? phoneLabel(item.detail) : item.detail)
      option.append(detail)
    }
    option.onmousedown = event => event.preventDefault()
    option.onclick = () => { if (!item.disabled) chooseTarget(item) }
    option.onmouseenter = () => { if (!item.disabled) setTargetActive(index) }
    options.append(option)
  }
  if (!targetOptions.length) {
    const empty = contacts.length || groups.length || channels.length
      ? tr('noMatchingContactGroupOrChannel')
      : online ? tr('noContactsGroupsOrChannelsAvailable') : tr('waitForTheWhatsappConnection')
    options.append(element('div', empty, 'target-empty'))
  }
  options.hidden = false
  input.setAttribute('aria-expanded', 'true')
  const selectable = targetOptions.findIndex(item => phone === null ? !item.disabled : item.typed)
  if (selectable >= 0) setTargetActive(selectable)
  else input.removeAttribute('aria-activedescendant')
}

function openTargetOptions() {
  if (!$('#target-search') || $('#target-search').disabled) return
  if (online && !channelsLoaded) void loadChannels()
  renderTargetOptions()
}

function refreshTargetOptions() {
  if ($('#composer').open && !$('#individual').hidden && !$('#target-options').hidden) renderTargetOptions()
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
      : item.channel ? i18n.plural('recipient', item.channel.total) : item.detail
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
    chip.append($('#composer-close svg').cloneNode(true))
    chip.onclick = () => {
      pickedTargets.delete(item.id)
      syncPickedTargets()
      $('#target-search').focus()
    }
    list.append(chip)
  }
}

async function syncPickedTargets() {
  const revision = ++pickerRevision
  const single = pickedTargets.size === 1 ? pickedTargets.values().next().value : null
  groupId = single?.mode === 'group' ? single.id : null
  targetChannel = single?.channel ?? null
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
    batchDraft = { ...payload, targets: preview.recipients, version: preview.version }
    const total = preview.recipients.length
    summary.textContent = i18n.plural('destination', total)
  } catch (error) {
    if (revision !== pickerRevision) return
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
}

function closeComposer({ preserveDraft = false } = {}) {
  const composer = $('#composer')
  if (preserveDraft && composer.open && !sending) captureDraft()
  else clearSavedDraft()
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
  const message = $('#message').value
  if (!message.trim() && !pickedTargets.size && !batchDraft && !groupId && !selectedPhone && !targetChannel && !templateDraft) return
  if (sessionId && draftSession !== sessionId) return
  fullpageDraft = {
    session: sessionId,
    message,
    schedule: $('#schedule').value,
    group: groupId ? (groups.find(item => item.id === groupId) ?? null) : null,
    person: selectedPhone ? (contacts.find(item => item.phone === selectedPhone) ?? { phone: selectedPhone, name: '' }) : null,
    channel: targetChannel ? (channels.find(item => item.id === targetChannel.id) ?? { ...targetChannel }) : null,
    batch: batchDraft ? structuredClone(batchDraft) : null,
    template: templateDraft ? structuredClone(templateDraft) : null,
    picked: [...pickedTargets.values()].map(item => ({ ...item })),
    search: $('#target-search').value
  }
}

function clearSavedDraft() {
  fullpageDraft = null
  updateDraftRecovery()
}

function updateDraftRecovery() {
  const banner = $('#draft-recovery')
  const visible = !!fullpageDraft && fullpageDraft.session === sessionId && !$('#login').hidden === false
  banner.hidden = !visible || location.pathname === '/compose' || $('#composer').open
  if (!visible) return
  $('#draft-recovery-info').textContent = tr('draftRecoveryInfo')
  $('#draft-resume').textContent = tr('resumeDraft')
  $('#draft-discard').textContent = tr('discardDraft')
  $('#draft-recovery-title').textContent = tr('draftNotSent')
}

function resumeDraft() {
  const draft = fullpageDraft
  if (!draft || draft.session !== sessionId || !online) return
  const template = draft.template ?? null
  const group = draft.group ? groups.find(item => item.id === draft.group.id && item.canSend) ?? null : null
  const person = draft.person ? contacts.find(item => item.phone === draft.person.phone) ?? (phoneInput(draft.person.phone) ? draft.person : null) : null
  const channel = draft.channel ? channels.find(item => item.id === draft.channel.id) ?? null : null
  if (template) openComposer(null, null, null, null, template)
  else openComposer(group, person, channel)
  if (!$('#composer').open) {
    // O destino deixou de estar disponível; conserva o texto para escolher outro.
    openComposer()
    if (!$('#composer').open) return
  }
  const restored = new Map()
  for (const item of draft.picked ?? []) {
    if (item.mode === 'group') {
      const live = groups.find(entry => entry.id === item.id && entry.canSend)
      if (live) restored.set(live.id, { mode: 'group', id: live.id, name: live.name, detail: '', disabled: false })
    } else if (item.mode === 'channel') {
      const live = channels.find(entry => entry.id === item.id)
      if (live) restored.set(live.id, {
        mode: 'channel', id: live.id, name: live.name,
        detail: i18n.plural('recipient', live.total), disabled: false, channel: live
      })
    } else if (phoneInput(item.id)) {
      const name = contacts.find(entry => entry.phone === item.id)?.name ?? item.name ?? ''
      restored.set(item.id, { mode: 'person', id: item.id, name, detail: '+' + item.id, disabled: false })
    }
  }
  if (!restored.size && draft.batch) {
    for (const id of draft.batch.recipients ?? []) {
      const liveGroup = groups.find(entry => entry.id === id)
      if (liveGroup) {
        if (liveGroup.canSend) restored.set(id, { mode: 'group', id, name: liveGroup.name, detail: '', disabled: false })
      } else if (phoneInput(id)) {
        restored.set(id, {
          mode: 'person', id, name: contacts.find(entry => entry.phone === id)?.name ?? '',
          detail: '+' + id, disabled: false
        })
      }
    }
    for (const id of draft.batch.channelIds ?? []) {
      const live = channels.find(entry => entry.id === id)
      if (live) restored.set(id, {
        mode: 'channel', id, name: live.name,
        detail: i18n.plural('recipient', live.total), disabled: false, channel: live
      })
    }
  }
  for (const [id, item] of restored) pickedTargets.set(id, item)
  $('#message').value = draft.message
  $('#schedule').value = draft.schedule ?? ''
  const search = draft.search ?? ''
  fullpageDraft = null
  if (pickedTargets.size) {
    void syncPickedTargets()
    $('#target-search').value = search
  }
  updateComposer()
  updateDraftRecovery()
  $('#message').focus()
}

function openComposer(group, person, channel, batch, template = null) {
  if (!online || sending || (group && !group.canSend)) return
  if (!sessionId || (channel && !channel.version) || (batch && !batch.version)) {
    return showNotice(new Error(tr('refreshRecipientsBeforeSending')))
  }
  $('#session-notice').hidden = true
  ++composerVersion
  draftSession = sessionId
  submission = null
  groupId = group?.id ?? null
  selectedPhone = person?.phone ?? null
  targetChannel = channel
  batchDraft = batch
  $('#batch-targets').hidden = !batch
  const recipient = group || person || channel || batch
  $('#message-title').textContent = recipient ? tr('sendMessage') : tr('newMessage')
  $('#recipient').hidden = !recipient
  $('#recipient strong').textContent = batch ? tr('multipleSelection') : recipient?.name ?? ''
  const recipientCode = $('#recipient code')
  recipientCode.replaceChildren()
  if (!batch && !channel && !groupId && selectedPhone) {
    recipientCode.append(phoneLabel(selectedPhone))
  } else {
    recipientCode.textContent = batch ? i18n.plural('destination', batch.total) : channel ? i18n.plural('recipient', channel.total) : groupId ?? selectedPhone ?? ''
  }
  $('#individual').hidden = !!recipient || !!template
  $('#message-form').reset()
  templateDraft = template
  $('#template-field').hidden = !template
  $('#template-name').value = template?.name ?? ''
  $('#message').value = template?.message ?? ''
  $('#preview-to').replaceChildren()
  $('#choose-template').hidden = $('#save-template').hidden = !!template
  $('#schedule-label').hidden = $('#schedule').hidden = !!template
  if (template) $('#message-title').textContent = template.id ? tr('editMessageTemplate') : tr('createMessageTemplate')
  resetTargetPicker()
  closeEmojiPicker()
  $('#emoji-search').value = ''
  renderEmojiTabs()
  renderEmojiList('')
  resetMessagePreview()
  $('#schedule').value = ''
  $('#composer').removeAttribute('data-completed')
  $('#receipt-actions').hidden = true
  $('#schedule').min = localInput(new Date(Date.now() + 60000))
  $('#receipt').textContent = ''
  $('#send-error').hidden = true
  setComposerFullpage(location.pathname === '/compose')
  updateComposer()
  $('#composer').showModal()
  updateDraftRecovery()
  if (!template) void recoverAttempt()
  $(template ? '#template-name' : recipient ? '#message' : '#target-search').focus()
}

function previewDestination() {
  const targets = batchDraft?.targets ?? targetChannel?.recipients
  if (targets?.length > 1) return $('#preview-to').value || ''
  return targets?.[0] ?? groupId ?? selectedPhone ?? typedRecipient() ?? ''
}

function previewIsCurrent(message) {
  return previewRevisions !== null && previewMessage === message &&
    previewLocale === i18n.locale && previewTo === previewDestination()
}

function resetMessagePreview() {
  previewRevisions = null
  previewMessage = ''
  previewLocale = ''
  previewTo = ''
}

function updateComposer(skipPreview = false) {
  const field = $('#message')
  const length = Array.from(field.value).length
  $('#counter').textContent = i18n.number(length) + ' / ' + i18n.number(messageLimit)
  const allowed = !groupId || groups.some(group => group.id === groupId && group.canSend)
  const schedule = $('#schedule').value
  const scheduleInvalid = !!schedule && new Date(schedule).getTime() <= Date.now()
  const typed = typedRecipient()
  const hasRecipient = !!(groupId || selectedPhone || targetChannel || batchDraft || typed)
  const previewMissing = hasRecipient && !templateDraft && hasPlaceholders(field.value) &&
    !previewIsCurrent(field.value)
  const pendingSearch = pickedTargets.size && $('#target-search').value.trim()
  const reason = !online || draftSession !== sessionId ? tr('waitForWhatsappToConnectBeforeSending')
    : templateDraft ? ''
    : remaining('send') ? tr('waitForTheSendingIntervalToEnd')
    : typed === '' ? tr('enterAValidNumberOrChooseA')
    : typed && pickedTargets.has(typed) ? tr('thisNumberIsAlreadySelectedClearThe')
    : pendingSearch ? tr('chooseARecipientOrClearTheSearch')
    : scheduleInvalid ? tr('theScheduledDateMustBeInThe')
    : !allowed ? tr('groupUnavailableOrPermissionToSendDenied')
    : previewMissing ? tr('waitForPreviewBeforeSending') : ''
  $('#send-unavailable').textContent = reason
  $('#send-unavailable').hidden = !reason || sending || (online && !$('#send-error').hidden)
  field.readOnly = sending || (!templateDraft && !!messageUnlockTimer)
  $('#cancel').disabled = $('#composer-close').disabled = sending
  $('#target-search').disabled = sending || $('#individual').hidden
  $('#target-clear').disabled = sending
  for (const chip of $('#picked-targets').children) chip.disabled = sending
  $('#composer-expand').hidden = !!templateDraft || location.pathname === '/compose'
  $('#composer-expand').disabled = $('#compose-back').disabled = sending
  $('#template-name').readOnly = sending
  $('#choose-template').disabled = $('#insert-placeholder').disabled = field.readOnly
  $('#save-template').disabled = field.readOnly || !field.value.trim()
  $('#send').disabled = field.readOnly || (templateDraft ? !$('#template-name').value.trim() : !hasRecipient) || !!reason
    || previewMissing
    || /[\u0000\p{Cs}]/u.test(field.value) || (length > messageLimit && !hasPlaceholders(field.value))
    || !/[^\s\p{Cc}\p{Cf}\p{M}\p{Default_Ignorable_Code_Point}\u2800]/u.test(field.value)
  $('#send').textContent = templateDraft ? (sending ? tr('saving') : tr('save')) : sending ? tr('sending') : schedule ? tr('schedule') : tr('send')
  for (const button of document.querySelectorAll('.editor-tools button')) button.disabled = field.readOnly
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
let emojiRecent = []
try { emojiRecent = JSON.parse(localStorage.getItem('whatsapp.emojis.recent') ?? '[]') } catch { emojiRecent = [] }
if (!Array.isArray(emojiRecent)) emojiRecent = []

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
    field.setRangeText(marker + content + marker, start, end, 'end')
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
  field.setRangeText(text, start, end, 'end')
  field.focus()
  field.dispatchEvent(new Event('input', { bubbles: true }))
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
    const seen = new Set()
    matches = []
    for (const group of emojiCategories) {
      for (const [emoji, keywords] of group.emojis) {
        if (seen.has(emoji) || !normalizeEmojiText(emoji + ' ' + keywords).includes(term)) continue
        seen.add(emoji)
        matches.push([emoji, keywords])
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
      insertMessageText(emoji)
      rememberEmoji(emoji)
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
  emojiRecent = [emoji, ...emojiRecent.filter(item => item !== emoji)].slice(0, 24)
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

function initEditor() {
  for (const button of document.querySelectorAll('.editor-tools [data-format]')) {
    button.onclick = () => applyFormat(button.dataset.format)
  }
  const toggle = $('#emoji-toggle')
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

let sendAudio

// O navegador pode exigir que o áudio seja ativado durante o clique em Enviar.
function prepareSendSound() {
  if (!window.AudioContext) return
  try {
    sendAudio ??= new AudioContext()
    if (sendAudio.state !== 'running') sendAudio.resume().catch(() => {})
  } catch {
    // O envio continua mesmo quando o dispositivo não permite áudio.
  }
}

function playSendSound() {
  if (sendAudio?.state !== 'running') return
  const tone = sendAudio.createOscillator()
  const volume = sendAudio.createGain()
  const now = sendAudio.currentTime
  tone.frequency.setValueAtTime(550, now)
  tone.frequency.exponentialRampToValueAtTime(880, now + 0.075)
  volume.gain.setValueAtTime(0, now)
  volume.gain.linearRampToValueAtTime(0.12, now + 0.008)
  volume.gain.exponentialRampToValueAtTime(0.0001, now + 0.14)
  tone.connect(volume).connect(sendAudio.destination)
  tone.start(now)
  tone.stop(now + 0.14)
}

function showSendSuccess(dialog) {
  const version = composerVersion
  clearTimeout(messageUnlockTimer)
  messageUnlockTimer = setTimeout(() => {
    messageUnlockTimer = undefined
    if (version === composerVersion) $('#message').value = ''
    if ($('#composer').open) updateComposer()
  }, 3000)
  const notice = $('#send-success-template').content.firstElementChild.cloneNode(true)
  dialog.append(notice)
  setTimeout(() => notice.remove(), 1500)
  try {
    playSendSound()
  } catch {
    // Uma falha de reprodução não altera o resultado do envio.
  }
}

async function sendMessage(event) {
  event.preventDefault()
  updateComposer()
  if ($('#send').disabled || !$('#composer').open) return
  if (templateDraft) return saveTemplate()
  const messageValue = $('#message').value
  const revisions = previewIsCurrent(messageValue) ? previewRevisions : undefined
  if (!templateDraft && hasPlaceholders(messageValue) && !revisions) {
    showError($('#send-error'), new Error(tr('waitForPreviewBeforeSending')))
    if (typeof renderMessagePreview === 'function') renderMessagePreview()
    return
  }
  const options = { locale: i18n.locale, resolvePlaceholders: true, timeZone: browserZone(),
    ...(revisions ? { placeholderRevisions: revisions } : {}) }
  const current = session
  sending = true
  $('#composer .send-success')?.remove()
  $('#receipt').textContent = ''
  $('#send-error').hidden = true
  updateComposer()
  const scheduledAt = $('#schedule').value ? new Date($('#schedule').value).toISOString() : undefined
  if (!scheduledAt) prepareSendSound()
  const scheduled = sendId => {
    submission = null
    $('#schedule').value = ''
    $('#message').value = ''
    $('#send-error').hidden = true
    resetMessagePreview()
    clearSavedDraft()
    $('#receipt').textContent = tr('messageScheduledFor') + new Date(scheduledAt).toLocaleString(i18n.locale) + ' · ID ' + sendId
    const completed = $('#receipt-actions')
    if (completed) {
      $('#composer').setAttribute('data-completed', '')
      completed.hidden = false
    }
  }
  try {
    if (batchDraft) {
      const draft = batchDraft
      const { recipients, channelIds, version } = draft
      const response = await request('/api/messages/batch', 'POST', {
        recipients, channelIds, version, message: $('#message').value, scheduledAt, ...options
      })
      const result = await response.json()
      if (!result?.sendId) throw new Error(tr('sendUnconfirmed'))
      if (current === session) {
        const finish = () => {
          if (current !== session || batchDraft !== draft) return
          clearAttempt()
          if (!pickedTargets.size) clearSelection()
          resetTargetPicker()
          batchDraft = null
          if (scheduledAt) scheduled(result.sendId)
          else {
            resetMessagePreview()
            $('#message').value = ''
            closeComposer()
            showReports({ batch: true, name: tr('multipleSelection') }, result.sendId, { notifyOnSuccess: true })
          }
        }
        if (online) finish()
        else acceptedPending = { session: current, run: finish }
      }
      return
    }
    if (targetChannel) {
      const channel = targetChannel
      const result = await channelRequest('/' + channel.id + '/send', 'POST', { message: $('#message').value, version: channel.version, scheduledAt, ...options })
      if (!result?.sendId) throw new Error(tr('sendUnconfirmed'))
      if (current === session) {
        const finish = () => {
          if (current !== session || targetChannel !== channel) return
          clearAttempt()
          if (scheduledAt) scheduled(result.sendId)
          else {
            resetMessagePreview()
            $('#message').value = ''
            closeComposer()
            showReports(channel, result.sendId, { notifyOnSuccess: true })
          }
        }
        if (online) finish()
        else acceptedPending = { session: current, run: finish }
      }
      return
    }
    const to = groupId ?? selectedPhone ?? typedRecipient()
    const message = $('#message').value
    if (scheduledAt) {
      const response = await request('/api/messages/async', 'POST', { to, message, scheduledAt, ...options })
      const result = await response.json().catch(() => null)
      if (current !== session) return
      if (response.status !== 202 || !result?.sendId) throw new Error(tr('sendUnconfirmed'))
      clearAttempt()
      scheduled(result.sendId)
      return
    }
    const response = await request('/api/messages/send', 'POST', { to, message, ...options })
    const result = await response.json().catch(() => null)
    if (current !== session) return
    if (response.status !== 202 || !result?.id) throw new Error(tr('sendUnconfirmed'))
    clearAttempt()
    submission = null
    resetMessagePreview()
    clearSavedDraft()
    $('#receipt').textContent = tr('messageSubmittedId') + result.id
    showSendSuccess($('#composer'))
  } catch (error) {
    if (current !== session) return
    if (error.status === 409 && targetChannel) void loadChannels()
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
      if ($('#composer').open) $('#message').focus()
    }
  }
}

const labels = () => ({
  connected: tr('connected'), disconnected: tr('disconnected'),
  reconnecting: tr('reconnecting'), connecting: tr('connecting')
})

let lastQueue
function renderQueue(queue) {
  lastQueue = queue
  const bar = $('#queue')
  if (!queue) {
    bar.textContent = tr('queueUnavailable')
    return
  }
  const states = { paused: tr('paused'), processing: tr('processing'), idle: tr('available') }
  const title = document.createElement('strong')
  title.textContent = tr('sendingQueue')
  const state = document.createElement('span')
  state.className = 'badge'
  state.textContent = states[queue.state]
  const counts = tr('queueCounts', queue)
  const content = document.createDocumentFragment()
  content.append(title, ' ', state, ' ', counts)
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
  $('#status').textContent = labels()[state.status]
  $('#status').classList.toggle('connected', state.status === 'connected')
  const canDisconnect = state.paired || (state.status === 'disconnected' && !state.qrAvailable)
  $('#pairing').hidden = canDisconnect
  $('#logout').hidden = !canDisconnect
  $('#account h2').textContent = state.paired ? tr('linkedAccount')
    : canDisconnect ? tr('connectionInterrupted') : tr('noLinkedAccount')
  $('#account p').textContent = state.paired
    ? tr('disconnectTheCurrentDeviceToSwitchAccounts')
    : canDisconnect ? tr('disconnectToStartANewConnection')
    : tr('returnToTheDashboardToLinkWhatsapp')
}

async function poll(current) {
  try {
    const state = await (await request('/api/status')).json()
    if (generation !== current) return
    changeSession(state.sessionId ?? null)
    if (state.status === 'connected' && !sessionId) throw new Error(tr('sessionUnavailable'))
    renderConnection(state)
    if (location.pathname === '/docs') return
    if (!$('#account').hidden) {
      if (state.status !== 'connected') setHistoryAvailability('offline')
      else if (!$('#clear-history').hidden) {
        const version = clearHistoryVersion
        setHistoryAvailability('loading')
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
      const wasOffline = !online
      let acceptedHandled = false
      if (!online) {
        online = true
        if (acceptedPending && acceptedPending.session === session) {
          const run = acceptedPending.run
          acceptedPending = null
          acceptedHandled = true
          run()
        }
        void loadFavorites()
        if (libraryTitle()) void loadLibrary()
        $('#batch-review').disabled = false
        if (!$('#history').hidden) void loadHistory()
        $('#new-channel').disabled = false
        if (!$('#channel-list').hidden) void loadChannels()
        if (!$('#schedules').hidden) void loadSchedules(scheduleOffset)
        $('#new-message').disabled = false
        if (location.pathname === '/compose' && !$('#composer').open) openComposer()
        else if ($('#composer').open) updateComposer()
        if ($('#editor').open) {
          editorReady = false
          updateEditorAvailability()
        }
        const initial = session
        if ($('#editor').open) {
          void prepareChannelEditor(current)
        } else if (!$('#people').hidden || !$('#channel-list').hidden) {
          // Com uma só vaga de consulta, carregar primeiro os dados do separador visível.
          void loadContacts().then(() => {
            if (online && generation === current && initial === session) void loadGroups(current)
          })
        } else void loadGroups(current)
      } else if ($('#editor').open && !editorReady && !editorConflict && !editorLoading) {
        void prepareChannelEditor(current)
      } else if (!$('#people').hidden && Date.now() >= nextRefresh) void loadContacts()
      if (!sending && !acceptedHandled && (wasOffline || checkingReceipt)) void recoverAttempt()
    } else {
      if (online) clearRecipients(true)
      if (location.pathname === '/compose' && !$('#composer').open) navigate('/')
    }
    const queue = await request('/api/queue').then(response => response.json()).catch(() => null)
    if (generation !== current) return
    renderQueue(queue)
    const qr = state.qrAvailable ? (await (await request('/api/qrcode')).json()).qrcode : null
    if (generation !== current) return
    if (qr && $('#qr').src !== qr) $('#qr').src = qr
    if (!qr) $('#qr').removeAttribute('src')
    $('#qr').hidden = !qr
    $('#waiting').hidden = !!qr
  } catch (error) {
    if (generation !== current) return
    if (error.status === 429) {
      $('#queue').textContent = error.message
      return
    }
    lastState = null
    lastQueue = null
    $('#queue').textContent = tr('queueUnavailable')
    $('#status').classList.remove('connected')
    $('#status').textContent = tr('serverUnavailable')
    $('#qr').hidden = true
    $('#waiting').hidden = false
    clearRecipients(true)
  } finally {
    if (generation === current) timer = setTimeout(() => poll(current), Math.max(3000, remaining('query')))
  }
}

function changeSession(id) {
  if (sessionId === id) return
  if ($('#composer').open || $('#editor').open || selection.size) $('#session-notice').hidden = false
  session.abort()
  resetLibrarySession()
  try { if (sessionId) sessionStorage.removeItem(pendingSlot()) } catch {}
  session = new AbortController()
  sessionId = id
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
  resetTargetPicker()
  $('#save-channel').disabled = false
  for (const selector of ['#recipient strong', '#recipient code', '#receipt', '#send-error',
    '#confirmation-description', '#edit-error']) $(selector).textContent = ''
  clearRecipients()
}

function clearRecipients(temporary = false) {
  setHistoryAvailability('offline')
  $('#clear-history-result').close()
  online = false
  favorites = new Set()
  favoritesReady = false
  savingFavorites.clear()
  $('#favorite-error').hidden = true
  resetLibrary()
  resetChannels(temporary)
  resetHistory()
  resetSchedules()
  ++contactRequest
  nextRefresh = 0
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
async function loadContacts() {
  const requestId = ++contactRequest
  nextRefresh = Infinity
  $('#contact-reload').disabled = true
  if (!contacts.length) $('#contact-empty').textContent = tr('loadingContacts')
  try {
    const result = await (await request('/api/contacts')).json()
    if (requestId !== contactRequest) return false
    $('#contact-filter').disabled = false
    if (!$('#contact-empty').hidden || JSON.stringify(result) !== JSON.stringify(contacts)) {
      contacts = result
      renderContacts()
      if (pickedTargets.size && $('#composer').open) renderPickedTargets()
    }
    return true
  } catch (error) {
    if (requestId === contactRequest) showError($('#contact-empty'), error)
    return false
  } finally {
    if (requestId === contactRequest) {
      nextRefresh = Date.now() + 10000
      $('#contact-reload').disabled = false
    }
  }
}

function renderContacts() {
  renderChoices()
  const normalize = value => value.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase(i18n.locale)
  const query = normalize($('#contact-filter').value.trim())
  const digits = query.replace(/[+ ()-]/g, '')
  const { ordered: matches } = favoritesFirst(contacts.filter(person => normalize(person.name).includes(query)
    || (digits && person.phone.includes(digits))), 'person')
  $('#contact-count').textContent = online ? '(' + i18n.number(matches.length) + ')' : ''
  $('#contact-empty').hidden = matches.length > 0
  $('#contact-empty').textContent = !online ? tr('linkWhatsappToSeeContacts')
    : contacts.length ? tr('noContactsFound')
    : tr('noContactsWithPhoneNumbersHaveSynced')
  const list = document.createDocumentFragment()
  for (const person of matches) {
    const row = $('#contact').content.cloneNode(true)
    addSelection(row.querySelector('li > div'), 'person', person.phone, person.name)
    row.querySelector('strong').textContent = person.name
    row.querySelector('code').textContent = '+' + person.phone
    const send = row.querySelector('.primary')
    send.setAttribute('aria-label', tr('sendMessageTo') + person.name)
    send.title = send.getAttribute('aria-label')
    send.onclick = () => openComposer(null, person)
    list.append(row)
  }
  $('#contacts').replaceChildren(list)
  setVisibleSelectionItems('person', matches.map(person => ({ id: person.phone, name: person.name, disabled: false })))
  refreshTargetOptions()
}

async function loadGroups(current) {
  const previous = session
  $('#reload').disabled = true
  $('#empty').hidden = false
  $('#empty').textContent = tr('loadingGroups')
  try {
    const result = await (await request('/api/groups')).json()
    if (!online || generation !== current || previous !== session) return false
    groups = result
    $('#filter').disabled = false
    renderGroups()
    return true
  } catch (error) {
    if (online && generation === current && previous === session) showError($('#empty'), error)
    return false
  } finally {
    if (online && generation === current && previous === session) $('#reload').disabled = false
  }
}

function renderGroups() {
  renderChoices()
  if ($('#composer').open) updateComposer()
  const query = $('#filter').value.toLocaleLowerCase(i18n.locale).trim()
  const { ordered: matches } = favoritesFirst(groups.filter(group => group.name.toLocaleLowerCase(i18n.locale).includes(query)), 'group')
  $('#count').textContent = online ? '(' + i18n.number(matches.length) + ')' : ''
  $('#empty').hidden = matches.length > 0
  $('#empty').textContent = online ? tr('noGroupsFound') : tr('linkWhatsappToSeeGroups')
  $('#groups').replaceChildren()
  for (const group of matches) {
    const row = $('#group').content.cloneNode(true)
    addSelection(row.querySelector('li > div'), 'group', group.id, group.name, !group.canSend)
    row.querySelector('strong').textContent = group.name
    row.querySelector('code').textContent = group.id
    const send = row.querySelector('.primary')
    if (!group.canSend) send.textContent = tr('noPermission')
    send.disabled = !online || !group.canSend
    send.onclick = () => openComposer(group)
    const button = row.querySelector('.plain')
    button.onclick = async () => {
      const label = button.querySelector('span')
      try {
        await navigator.clipboard.writeText(group.id)
        label.textContent = tr('copied')
      } catch {
        label.textContent = tr('copyManually')
      }
      setTimeout(() => { label.textContent = tr('copyId') }, 2000)
    }
    $('#groups').append(row)
  }
  setVisibleSelectionItems('group', matches.map(group => ({ id: group.id, name: group.name, disabled: !group.canSend })))
  refreshTargetOptions()
}

let channels = []
let channelsLoaded = false
let targetChannel
let editing
let chosen = new Set()
let listVersion = 0
let reportVersion = 0
let reportTimer

async function channelRequest(path, method, data) {
  return (await request('/api/channels' + path, method, data)).json()
}

function resetChannels(temporary) {
  ++listVersion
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
  $('#channel-form').reset()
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
  $('#search-target').oninput = renderChoices
  $('#search-target').onkeydown = event => {
    if (event.key === 'Enter') event.preventDefault()
  }
  $('#cancel-edit').onclick = () => $('#editor').close()
  $('#editor-close').onclick = () => $('#editor').close()
  $('#close-report').onclick = () => $('#reports').close()
  $('#reports').onclose = () => clearTimeout(reportTimer)
  $('#add-phone').onclick = addPhone
  $('#manual').onkeydown = event => {
    if (event.key === 'Enter') {
      event.preventDefault()
      addPhone()
    }
  }
  $('#channel-form').onsubmit = async event => {
    event.preventDefault()
    if (!online || editorConflict || !editorReady) return updateEditorAvailability()
    const current = session
    const name = $('#channel-name').value.trim()
    if ($('#manual').value.trim() && !addPhone()) return
    if (!name || !chosen.size) {
      return showError($('#edit-error'), new Error(tr('enterANameAndAtLeastOne')))
    }
    $('#save-channel').disabled = true
    try {
      await channelRequest(editing ? '/' + editing.id : '', editing ? 'PUT' : 'POST',
        { name, recipients: [...chosen], revision: editing?.revision })
      if (current !== session) return
      editorConflict = false
      $('#editor').close()
      $('#channel-filter').value = ''
      if (online) await loadChannels()
    } catch (error) {
      if (current === session) {
        showError($('#edit-error'), error)
        if (error.status === 409) { editorConflict = true; void loadChannels() }
      }
    } finally {
      if (current === session) updateEditorAvailability()
    }
  }
}

async function loadChannels() {
  const version = ++listVersion
  try {
    const data = await channelRequest('')
    if (version !== listVersion) return
    channels = data
    channelsLoaded = true
    for (const [id, item] of selection) {
      if (item.mode !== 'channel') continue
      const updated = channels.find(channel => channel.id === id)
      if (updated) item.name = updated.name
      else selection.delete(id)
    }
    renderSelection()
    renderChannels()
  } catch (error) {
    if (version === listVersion) showError($('#channel-info'), error)
  }
}

function element(tag, text, className = '') {
  const node = document.createElement(tag)
  node.className = className
  node.textContent = text
  return node
}

function renderChannels() {
  const query = $('#channel-filter').value.trim().toLocaleLowerCase(i18n.locale)
  const { ordered: matches } = favoritesFirst(channels.filter(channel => channel.name.toLocaleLowerCase(i18n.locale).includes(query) || channel.id.includes(query)), 'channel')
  $('#channel-info').hidden = !!matches.length
  $('#channel-info').textContent = !online ? tr('linkWhatsappToSeeChannels')
    : channels.length ? tr('noChannelsFound') : tr('createAChannelToBringPeopleAnd')
  $('#channels').replaceChildren()
  for (const channel of matches) {
    const row = element('li', '', 'row')
    const info = element('div', '')
    info.append(element('strong', channel.name), element('code', channel.id), element('small', i18n.plural('recipient', channel.total)))
    addSelection(info, 'channel', channel.id, channel.name)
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
    }
    action(tr('copyId'), async button => {
      try {
        await navigator.clipboard.writeText(channel.id)
        button.textContent = tr('copied')
      } catch {
        button.textContent = tr('copyManually')
      }
      setTimeout(() => { button.textContent = tr('copyId') }, 2000)
    })
    action(tr('edit'), async () => {
      const data = await channelRequest('/' + channel.id)
      if (row.isConnected) editChannel(data)
    })
    action(tr('history'), () => showReports(channel))
    action(tr('delete'), async () => {
      const confirmed = await askConfirmation(tr('deleteChannel'),
        tr('channelDelete', { name: channel.name }), tr('deleteChannelLabel'), true)
      if (!confirmed || !online || !row.isConnected) return
      const current = favorites
      await channelRequest('/' + channel.id + '?revision=' + encodeURIComponent(channel.revision), 'DELETE')
      if (current !== favorites) return
      favorites.delete(favoriteKey('channel', channel.id))
      if (online) await loadChannels()
    })
    action(tr('sendMessage'), () => openComposer(null, null, channel), 'primary')
    row.append(info, actions)
    $('#channels').append(row)
  }
  setVisibleSelectionItems('channel', matches.map(channel => ({ id: channel.id, name: channel.name, disabled: false })))
  refreshTargetOptions()
}

let editorConflict = false
let editorReady = true
let editorLoading = false
let editorLoadId = 0
function updateEditorAvailability() {
  const save = $('#save-channel')
  if (!save) return
  save.disabled = sending || !online || editorConflict || !editorReady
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
async function validateChannelEditor() {
  if (!$('#editor').open) return false
  if (!editing) {
    editorConflict = false
    updateEditorAvailability()
    return true
  }
  try {
    const latest = await channelRequest('/' + editing.id)
    if (!editing || !$('#editor').open) return false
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
    if (editing && $('#editor').open && error.status === 404) {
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
    const groupsLoaded = await loadGroups(current)
    if (loadId !== editorLoadId || !(online && generation === current && initial === session && $('#editor').open)) return
    if (!contactsLoaded || !groupsLoaded) return
    const valid = await validateChannelEditor()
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

function editChannel(channel) {
  ++editorLoadId
  editorLoading = false
  editing = channel
  editorConflict = false
  editorReady = online
  chosen = new Set(channel?.recipients)
  $('#channel-form').reset()
  $('#editor-title').textContent = channel ? tr('editChannel') : tr('createChannel')
  $('#channel-name').value = channel?.name ?? ''
  $('#edit-error').hidden = true
  $('#editor').showModal()
  renderChoices()
  updateEditorAvailability()
  if (Date.now() >= nextRefresh) void loadContacts()
}

function addPhone() {
  const phone = phoneInput($('#manual').value)
  if (!phone) {
    showError($('#edit-error'), new Error(tr('invalidInternationalNumber')))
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
  const query = $('#search-target').value.toLocaleLowerCase(i18n.locale).trim()
  $('#selection').textContent = tr('selected') + i18n.number(chosen.size) + ')'
  $('#chosen').replaceChildren()
  $('#choices').replaceChildren()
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
    if (!selected && !text.toLocaleLowerCase(i18n.locale).includes(query)) continue
    const label = element('label', text + (blocked.has(to) ? tr('noPermissionSuffix') : ''))
    label.dataset.to = to
    const checkbox = document.createElement('input')
    checkbox.type = 'checkbox'
    checkbox.checked = selected
    checkbox.disabled = !selected && blocked.has(to)
    checkbox.onchange = () => {
      if (checkbox.checked) chosen.add(to)
      else chosen.delete(to)
      renderChoices()
    }
    label.prepend(checkbox)
    if (to.endsWith('@g.us')) label.append(element('span', tr('group'), 'recipient-type'))
    $(selected ? '#chosen' : '#choices').append(label)
  }
  if (focused) restoreChoiceFocus(focused)
}

function restoreChoiceFocus(focused) {
  const chosenInputs = [...$('#chosen').querySelectorAll('input[type=checkbox]:not(:disabled)')]
  const choiceInputs = [...$('#choices').querySelectorAll('input[type=checkbox]:not(:disabled)')]
  const find = (inputs, to) => inputs.find(input => input.closest('label')?.dataset.to === to)
  let target = null
  if (focused.list === 'choices') {
    if (focused.checked) target = choiceInputs[Math.min(focused.index, choiceInputs.length - 1)] ?? null
    else target = find(choiceInputs, focused.to) ?? choiceInputs[Math.min(focused.index, choiceInputs.length - 1)] ?? null
  } else {
    if (!focused.checked) target = chosenInputs[Math.min(focused.index, chosenInputs.length - 1)] ?? choiceInputs[0] ?? null
    else target = find(chosenInputs, focused.to) ?? chosenInputs[Math.min(focused.index, chosenInputs.length - 1)] ?? null
  }
  ;(target ?? $('#search-target')).focus()
}

const sendLabels = () => ({
  pending: tr('pendingLabel'), running: tr('inProgress'), completed: tr('completed'), completed_with_errors: tr('completedWithErrors'),
  interrupted: tr('interruptedCheckResultsBeforeRetrying'), failed: tr('failed'), sent: tr('submitted')
})

const historyModes = () => ({ person: tr('person'), group: tr('group'), channel: tr('channel'), batch: tr('multipleSelection') })

function historyStatus(send) {
  if (!send.scheduledAt) return sendLabels()[send.status]
  const when = new Date(send.scheduledAt).toLocaleString(i18n.locale)
  if (!send.finishedAt) return tr('scheduledPrefix') + when
  if (send.status === 'failed' || send.status === 'interrupted') return sendLabels()[send.status] + tr('scheduledFor') + when
  return sendLabels()[send.status] + tr('sentAsScheduled') + when
}
let historyVersion = 0
let historyOffset = 0
let historyTimer

function initHistory() {
  $('#history-recipients').onclose = () => {
    $('#history-recipients-list').replaceChildren()
    $('#history-recipients-info').textContent = ''
    delete $('#history-recipients').dataset.sendId
  }
  for (const [status, label] of Object.entries(sendLabels())) {
    $('#history-status').add(new Option(label, status))
  }
  $('#history-status').add(new Option(tr('scheduled'), 'scheduled'))
  $('#history-search').oninput = () => {
    stopHistory()
    historyTimer = setTimeout(() => loadHistory(), 300)
  }
  $('#history-mode').onchange = $('#history-status').onchange = () => loadHistory()
  $('#history-refresh').onclick = () => loadHistory()
  $('#history-prev').onclick = () => loadHistory(historyOffset - 30)
  $('#history-next').onclick = () => loadHistory(historyOffset + 30)
}

function stopHistory() {
  ++historyVersion
  clearTimeout(historyTimer)
}

function resetHistory() {
  $('#history-recipients').close()
  stopHistory()
  $('#history-search').value = $('#history-mode').value = $('#history-status').value = ''
  $('#history-items').replaceChildren()
  $('#history-pages').hidden = true
  $('#history-info').hidden = false
  $('#history-info').textContent = tr('linkWhatsappToViewHistory')
}

let scheduleVersion = 0
let scheduleOffset = 0

function initSchedules() {
  $('#schedule-refresh').onclick = () => loadSchedules(scheduleOffset)
  $('#schedule-prev').onclick = () => loadSchedules(scheduleOffset - 30)
  $('#schedule-next').onclick = () => loadSchedules(scheduleOffset + 30)
}

function resetSchedules() {
  ++scheduleVersion
  scheduleOffset = 0
  $('#schedule-pages').hidden = true
  $('#schedule-count').textContent = ''
  $('#schedule-items').replaceChildren()
  $('#schedule-info').hidden = false
  $('#schedule-info').textContent = tr('linkWhatsappToSeeScheduledMessages')
}

async function loadSchedules(offset = 0) {
  const version = ++scheduleVersion
  const info = $('#schedule-info')
  const list = $('#schedule-items')
  if (!online || $('#schedules').hidden) return
  try {
    const query = new URLSearchParams({ status: 'scheduled', offset })
    const { items, hasMore } = await (await request('/api/history?' + query)).json()
    if (version !== scheduleVersion) return
    if (!items.length && offset) return loadSchedules(Math.max(0, offset - 30))
    scheduleOffset = offset
    $('#schedule-count').textContent = items.length ? '(' + i18n.number(items.length) + (hasMore ? '+' : '') + ')' : ''
    info.hidden = !!items.length
    info.textContent = tr('noScheduledMessagesUseScheduleForWhen')
    list.replaceChildren(...items.map(scheduleRow))
    $('#schedule-pages').hidden = !offset && !hasMore
    $('#schedule-prev').disabled = !offset
    $('#schedule-next').disabled = !hasMore
    $('#schedule-page').textContent = tr('page') + i18n.number(offset / 30 + 1)
  } catch (error) {
    if (version !== scheduleVersion) return
    scheduleOffset = 0
    list.replaceChildren()
    $('#schedule-pages').hidden = true
    showError(info, error)
  }
}

function scheduleRow(send) {
  const row = element('li', '', 'row')
  const info = element('div', '')
  const batch = send.mode === 'batch'
  const multiple = send.mode === 'channel' || batch
  const label = batch ? historyModes().batch : historyModes()[send.mode] + ' · ' + (send.name || send.target)
  info.append(element('strong', label))
  if (send.name && !multiple) info.append(element('code', send.target))
  const total = multiple ? ' · ' + i18n.plural('recipient', send.total) : ''
  info.append(element('small', tr('scheduledPrefix') + new Date(send.scheduledAt).toLocaleString(i18n.locale) + total))
  if (multiple && send.destinations.some(result => result.submittedMessage && result.submittedMessage !== send.message)) {
    info.append(element('small', tr('originalText')))
  }
  const names = historyNames()
  if (send.total > 3) {
    const button = element('button', tr('recipientsPrefix') + i18n.number(send.total) + ')', 'history-recipients-button')
    button.setAttribute('aria-haspopup', 'dialog')
    button.setAttribute('aria-controls', 'history-recipients')
    button.onclick = () => showHistoryRecipients(send)
    info.append(button)
  } else if (multiple) info.append(historyTargets(send, names, { includeChannel: true, showMessageIds: false }))
  info.append(element('span', send.submittedMessage ?? send.message ?? tr('textUnavailableForThisOlderMessage'), 'report-message'))
  if (send.submittedMessage && send.submittedMessage !== send.message) {
    const original = element('details', '')
    original.append(element('summary', tr('originalText')), element('span', send.message, 'report-message'))
    info.append(original)
  }
  const actions = element('div', '', 'group-actions')
  const remove = element('button', tr('cancelScheduledMessageLabel'), 'outline')
  remove.onclick = () => deleteHistory(send, label)
  actions.append(remove)
  row.dataset.sendId = send.sendId
  row.append(info, actions)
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

async function clearHistory() {
  const current = session
  const button = $('#clear-history')
  const status = $('#clear-history-status')
  const active = () => current === session && !$('#history-settings').hidden && !button.disabled
  if (!await askConfirmation(tr('deleteAllHistory'),
    tr('allFinishedSendsAndTheirResultsWill'),
    tr('continue'), true) || !active()) return
  if (!await askConfirmation(tr('confirmPermanentDeletion'),
    tr('deletedLocalHistoryCannotBeRecovered'),
    tr('deletePermanently'), true, null, true) || !active()) return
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

function scheduledConfirmationDetails(send) {
  const box = element('div', '', 'confirmation-scheduled')
  box.append(element('small', tr('scheduledPrefix') + new Date(send.scheduledAt).toLocaleString(i18n.locale)))
  const names = historyNames()
  if (send.total > 3) {
    const button = element('button', tr('recipientsPrefix') + i18n.number(send.total) + ')', 'history-recipients-button')
    button.setAttribute('aria-haspopup', 'dialog')
    button.setAttribute('aria-controls', 'history-recipients')
    button.onclick = () => showHistoryRecipients(send)
    box.append(button)
  } else box.append(historyTargets(send, names, { includeChannel: true, showMessageIds: false }))
  box.append(element('span', send.submittedMessage ?? send.message ?? tr('textUnavailableForThisOlderMessage'), 'report-message'))
  return box
}

async function deleteHistory(send, label) {
  const current = session
  const scheduled = !!send.scheduledAt && !send.finishedAt
  const description = scheduled
    ? label + ' · ' + new Date(send.scheduledAt).toLocaleString(i18n.locale) + tr('theMessageWillBeCanceledAndRemoved')
    : label + ' · ' + new Date(send.createdAt).toLocaleString(i18n.locale) +
      (send.message ? ' · “' + Array.from(send.message).slice(0, 100).join('') + '”' : '') +
      tr('theRecordAndResultsWillBeDeleted')
  const confirmed = await askConfirmation(scheduled ? tr('cancelScheduledMessage') : tr('deleteThisSend'),
    description, scheduled ? tr('cancelScheduledMessageLabel') : tr('deleteSendHistory'), true,
    scheduled ? scheduledConfirmationDetails(send) : historyTargets(send, historyNames()), false,
    scheduled ? tr('back') : null)
  if (!confirmed || !online || session !== current) return false
  try {
    await request('/api/history/' + send.sendId + (scheduled ? '?cancel=1' : ''), 'DELETE')
    if (session === current && online) {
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
        const report = () => showReports(channel, send.sendId)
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

const historyTabs = { person: 'people-tab', group: 'groups-tab', channel: 'channels-tab' }

function historyLabel(tag, mode, text, className = '') {
  const label = element(tag, text, className)
  if (historyTabs[mode]) label.prepend($('#' + historyTabs[mode] + ' svg').cloneNode(true))
  return label
}

function historyTargets(send, names, { includeChannel = false, showMessageIds = true } = {}) {
  const targets = element('div', '', 'history-targets')
  const sources = includeChannel && send.mode === 'channel' ? [{ id: send.target, name: send.name }] : send.sources
  for (const source of sources ?? []) {
    targets.append(historyLabel('span', 'channel', tr('channelPrefix') + (source.name || source.id), 'history-source'))
  }
  for (const result of send.destinations ?? send.results) {
    const mode = result.recipient.endsWith('@g.us') ? 'group' : 'person'
    const prefix = mode === 'group' ? tr('groupPrefix') : ''
    const status = result.status === 'sent' ? '' : ' · ' + sendLabels()[result.status]
    const failed = ['failed', 'interrupted'].includes(result.status)
    const target = historyLabel('span', mode, prefix + destinationLabel(result, names) + status, failed ? 'history-error' : '')
    if (showMessageIds && result.messageId) target.append(messageIdLine(result.messageId))
    if (result.error) target.append(element('small', i18n.error(result), 'history-error'))
    targets.append(target)
  }
  return targets
}

function showHistoryRecipients(send) {
  const dialog = $('#history-recipients')
  dialog.dataset.sendId = send.sendId
  $('#history-recipients-info').textContent = i18n.plural('destination', send.total) + ' · ' + new Date(send.createdAt).toLocaleString(i18n.locale)
  $('#history-recipients-list').replaceChildren(historyTargets(send, historyNames(), { includeChannel: true }))
  if (!dialog.open) {
    dialog.showModal()
    $('#history-recipients-list').scrollTop = 0
  }
}

function historyRow(send, names) {
  const row = element('li', '', 'row')
  const info = element('div', '')
  const batch = send.mode === 'batch'
  const multiple = send.mode === 'channel' || batch
  const scheduled = !!send.scheduledAt && !send.finishedAt
  const label = batch ? historyModes().batch : historyModes()[send.mode] + ' · ' +
    (multiple ? send.name || send.target : destinationLabel(send.destinations[0], names))
  info.append(historyLabel('strong', send.mode, label))
  if (send.total > 3) {
    const button = element('button', tr('recipientsPrefix') + i18n.number(send.total) + ')', 'history-recipients-button')
    button.setAttribute('aria-haspopup', 'dialog')
    button.setAttribute('aria-controls', 'history-recipients')
    button.dataset.historyAction = 'recipients'
    button.onclick = () => showHistoryRecipients(send)
    info.append(button)
  } else if (multiple) {
    info.append(historyTargets(send, names, { showMessageIds: false }))
  }
  const statusText = historyStatus(send)
  info.append(element('small', new Date(send.createdAt).toLocaleString(i18n.locale) + ' · ' + statusText))
  if (multiple && send.destinations.some(result => result.submittedMessage && result.submittedMessage !== send.message)) {
    info.append(element('small', tr('originalText')))
  }
  info.append(element('span', send.submittedMessage ?? send.message ?? tr('textUnavailableForThisOlderMessage'), 'report-message'))
  if (send.submittedMessage && send.submittedMessage !== send.message) {
    const original = element('details', '')
    original.append(element('summary', tr('originalText')), element('span', send.message, 'report-message'))
    info.append(original)
  }
  if (send.error) info.append(element('small', i18n.error(send), 'history-error'))
  const sendId = element('small', tr('sendId'), 'send-id')
  sendId.append(element('code', send.sendId))
  info.append(sendId)
  const actions = element('div', '', 'group-actions')
  const details = element('button', tr('results'), 'plain')
  details.dataset.historyAction = 'results'
  details.onclick = () => showReports(multiple
    ? { id: send.target, name: send.name, batch }
    : { name: label, direct: send }, send.sendId)
  actions.append(details)
  const remove = element('button', scheduled ? tr('cancel') : tr('delete'), 'outline')
  remove.dataset.historyAction = 'delete'
  remove.disabled = !send.finishedAt && !scheduled
  remove.onclick = () => deleteHistory(send, label)
  actions.append(remove)
  row.dataset.sendId = send.sendId
  row.append(info, actions)
  return row
}

function restoreHistoryFocus(focus, rows) {
  if (!focus) return
  const row = rows.find(item => item.dataset.sendId === focus.sendId)
  if (row) {
    const selector = {
      results: '[data-history-action="results"]',
      delete: '[data-history-action="delete"]',
      recipients: '[data-history-action="recipients"]',
      original: 'details summary'
    }[focus.action] ?? 'button, summary'
    const target = row.querySelector(selector) ?? row.querySelector('button, summary')
    target?.focus()
    return
  }
  const nextRow = rows[Math.min(focus.index, rows.length - 1)]
  if (nextRow) {
    nextRow.querySelector('button, summary')?.focus()
    return
  }
  const info = $('#history-info')
  info.tabIndex = -1
  info.focus()
}

async function loadHistory(offset = 0) {
  stopHistory()
  if (!online || $('#history').hidden) return
  const version = historyVersion
  const query = new URLSearchParams({ offset })
  const info = $('#history-info')
  const list = $('#history-items')
  const mode = $('#history-mode').value
  const status = $('#history-status').value
  const q = $('#history-search').value.trim()
  const active = document.activeElement
  const activeRow = active?.closest?.('#history-items > li')
  const focus = activeRow ? {
    sendId: activeRow.dataset.sendId,
    index: [...list.children].indexOf(activeRow),
    action: active.dataset.historyAction || (active.matches?.('summary') ? 'original' : null)
  } : null
  if (mode) query.set('mode', mode)
  if (status) query.set('status', status)
  if (q) query.set('q', q)
  try {
    const { items, hasMore } = await (await request('/api/history?' + query)).json()
    if (version !== historyVersion) return
    if (!items.length && offset) return loadHistory(0)
    historyOffset = offset
    info.hidden = !!items.length
    info.textContent = mode || status || q ? tr('noMessagesMatchTheseFilters') : tr('noMessagesYet')
    const dialog = $('#history-recipients')
    if (dialog.open) {
      const current = items.find(send => send.sendId === dialog.dataset.sendId)
      if (current) showHistoryRecipients(current)
    }
    const currentList = $('#history-items')
    const openOriginal = new Set([...currentList.children]
      .filter(row => row.querySelector?.('details[open]'))
      .map(row => row.dataset.sendId))
    const names = historyNames()
    const rows = items.map(send => historyRow(send, names))
    for (const row of rows) {
      if (openOriginal.has(row.dataset.sendId)) row.querySelector('details')?.setAttribute('open', '')
    }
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
  const remove = $('#delete-report')
  remove.hidden = true
  remove.onclick = null
  $('#report-title').textContent = channel.name
  $('#all-sends').hidden = !sendId || !!channel.batch || !!channel.direct
  $('#all-sends').onclick = () => showReports(channel)
  if (!dialog.open) dialog.showModal()
  const list = $('#results')
  const progress = $('#progress')
  list.replaceChildren()
  progress.textContent = tr('loading')
  const current = () => dialog.open && version === reportVersion
  function messageText(send) {
    return element('span', send.message ?? tr('textUnavailableForThisOlderMessage'), 'report-message')
  }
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
  async function refresh() {
    try {
      const data = await loadReport()
      if (!current()) return
      list.replaceChildren()
      if (!sendId) {
        progress.textContent = data.length ? tr('sendHistory') : tr('noMessages')
        for (const send of data) {
          const button = element('button', (send.name ?? channel.name) + ' · ' + new Date(send.createdAt).toLocaleString(i18n.locale) + ' · ' + historyStatus(send) + ' · ' + i18n.number(send.total), 'plain')
          button.append(messageText(send))
          button.onclick = () => showReports(channel, send.sendId)
          list.append(button)
        }
        return
      }
      $('#report-title').textContent = data.name ?? channel.name
      remove.hidden = !data.finishedAt && !(data.scheduledAt && !data.finishedAt)
      remove.textContent = data.scheduledAt && !data.finishedAt ? tr('cancelScheduledMessageLabel') : tr('deleteSendHistory')
      remove.onclick = async () => {
        if (await deleteHistory(data, channel.name) && current()) {
          if (!channel.batch && !channel.direct && $('#history').hidden) await showReports(channel)
          else dialog.close()
        }
      }
      const done = data.results.filter(result => ['sent', 'failed', 'interrupted'].includes(result.status)).length
      progress.textContent = historyStatus(data) + ' · ' + i18n.number(done) + ' / ' + i18n.number(data.total)
      if (notifyOnSuccess && data.status === 'completed') showSendSuccess(dialog)
      if (data.results.some(result => result.submittedMessage && result.submittedMessage !== data.message)) {
        list.append(element('small', tr('originalText')))
      }
      list.append(messageText(data))
      const names = historyNames()
      for (const result of data.results) {
        const row = element('div', destinationLabel(result, names) + ' · ' + sendLabels()[result.status])
        if (result.submittedMessage && result.submittedMessage !== data.message) row.append(element('span', result.submittedMessage, 'report-message'))
        if (result.messageId) row.append(messageIdLine(result.messageId))
        if (result.error) row.append(element('small', i18n.error(result)))
        list.append(row)
      }
      const scheduledFuture = data.scheduledAt && new Date(data.scheduledAt) > new Date() && !data.finishedAt
      if (!data.finishedAt) {
        const delay = scheduledFuture ? new Date(data.scheduledAt).getTime() - Date.now() : 2000
        reportTimer = setTimeout(refresh, Math.min(2147483647, Math.max(2000, delay)))
      }
    } catch (error) {
      if (current()) {
        showError(progress, error)
        if (remaining('query')) reportTimer = setTimeout(refresh, remaining('query') + 50)
      }
    }
  }
  await refresh()
}
void render()

// Refresh visible data in place. Navigation would reset dialogs, filters and drafts.
document.addEventListener('localechange', () => {
  $('#reveal').setAttribute('aria-label', $('#token').type === 'password' ? tr('showToken') : tr('hideToken'))
  if (!$('#login').hidden) return loginView()
  favoriteNames = new Intl.Collator(i18n.locale, { sensitivity: 'base' })
  recipientOrder = new Intl.Collator(i18n.locale, { sensitivity: 'base', numeric: true })
  applyPhoneLocale()
  void localizeEmojis()
  $('#schedule').localize()
  if (lastState) renderConnection(lastState)
  if (lastQueue !== undefined) renderQueue(lastQueue)
  for (const option of $('#history-status').options) {
    if (option.value) option.textContent = sendLabels()[option.value] ?? tr('scheduled')
  }
  if ($('#guide-search')) {
    translateGuide($('#system-docs'))
    $('#guide-search').oninput()
  }
  const settings = location.pathname === '/settings'
  $('#panel h1').textContent = settings ? tr('settings') : tr('connectionDashboard')
  document.title = location.pathname === '/docs' ? tr('documentationWhatsappApi')
    : location.pathname === '/compose' ? tr('newMessageWhatsappApi') : settings ? tr('settingsWhatsappApi') : 'WhatsApp API'
  if (libraryTitle()) showLibraryPage(true)
  if ($('#editor').open) $('#editor-title').textContent = tr(editing ? 'editChannel' : 'createChannel')
  if ($('#library-edit').open) {
    const saveAs = $('#custom-fields').hidden
    $('#entry-name').placeholder = tr(saveAs ? 'paymentReminder' : 'company')
    $('#library-edit-title').textContent = tr($('#library-edit').dataset.title)
  }
  if ($('#library-picker').open) void openPicker($('#library-picker').dataset.kind === 'templates', true)
  if (!$('#dashboard').hidden) {
    renderSelection()
    renderContacts()
    renderGroups()
    renderChannels()
    if (!$('#history').hidden) void loadHistory(historyOffset)
    if (!$('#schedules').hidden) void loadSchedules()
  }
  if ($('#composer').open) {
    if (batchDraft && pickedTargets.size > 1) {
      $('#target-summary').textContent = i18n.plural('destination', batchDraft.targets.length)
    } else if (batchDraft) {
      $('#recipient strong').textContent = tr('multipleSelection')
      $('#recipient code').textContent = i18n.plural('destination', batchDraft.total)
    }
    if (targetChannel) $('#recipient code').textContent = i18n.plural('recipient', targetChannel.total)
    $('#message-title').textContent = templateDraft
      ? tr(templateDraft.id ? 'editMessageTemplate' : 'createMessageTemplate')
      : tr($('#individual').hidden ? 'sendMessage' : 'newMessage')
    $('#target-search').placeholder = tr(pickedTargets.size ? 'addRecipient' : 'nameOrPhoneNumber')
    renderPickedTargets()
    refreshTargetOptions()
    if (typeof renderMessagePreview === 'function') renderMessagePreview()
    updateComposer(true)
  }
})
