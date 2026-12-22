const $ = selector => document.querySelector(selector)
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
const messageLimit = 4096
const localInput = date => new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16)

const cooldown = new Map()
let submission
let checkingReceipt = false
function scopeOf(path, method) {
  if (method === 'POST' && /\/(send|batch|async)$/.test(path)) return 'send'
  if (path === '/api/groups' || path === '/api/logout') return path
  if (method === 'DELETE' || method === 'PUT' || (method === 'POST' && path === '/api/channels')) return 'admin'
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
    showError($('#recovery'), new Error('Ative o armazenamento do separador para proteger os envios.'))
    return
  }
  if (!key) return
  let text = 'Resultado incerto. Verifique a conversa e o histórico antes de enviar novamente.'
  try {
    const result = await (await request('/api/messages/receipt', 'GET', undefined, key)).json()
    if (current !== session || key !== sessionStorage.getItem(pendingSlot())) return
    checkingReceipt = result.status === 'pending'
    if (result.status === 'accepted') {
      text = result.messageId ? 'Mensagem já submetida · ID ' + result.messageId
        : 'Envio já aceite · ID ' + result.sendId + '. Consulte o histórico.'
    } else if (result.status === 'pending') {
      text = 'O envio anterior ainda está em curso. Aguarde o resultado.'
    } else if (result.status === 'not_submitted') {
      clearAttempt()
      text = 'O envio anterior não foi submetido.'
    }
  } catch {
    if (current !== session || key !== sessionStorage.getItem(pendingSlot())) return
  }
  $('#recovery').textContent = text
  $('#recovery').hidden = false
  if ($('#composer').open) $('#receipt').textContent = text
  return text
}

async function request(path, method = 'GET', payload, lookupKey) {
  const scope = scopeOf(path, method)
  const scoped = path.startsWith('/api/') && !['/api/status', '/api/qrcode', '/api/queue'].includes(path)
  const signal = scoped ? session.signal : null
  const wait = remaining(scope)
  if (wait) throw Object.assign(new Error('Aguarde ' + Math.ceil(wait / 1000) + ' s.'), { status: 429 })
  const headers = { Authorization: 'Bearer ' + token }
  if (scoped && sessionId) headers['X-WhatsApp-Session'] = sessionId
  if (lookupKey) headers['Idempotency-Key'] = lookupKey
  if (payload) headers['Content-Type'] = 'application/json'
  if (scope === 'send') {
    if (!sessionId || draftSession !== sessionId) throw new Error('Reveja a sessão antes de enviar.')
    const content = JSON.stringify([sessionId, path, payload])
    const previous = sessionStorage.getItem(pendingSlot())
    if (previous && previous === submission?.key && submission.content === content && submission.unknown) {
      // A releitura do mesmo erro síncrono nunca pode criar outra tarefa, mesmo se o recibo expirou.
      headers['Idempotency-Replay-Only'] = '1'
    } else if (previous) {
      const result = await recoverAttempt()
      signal.throwIfAborted()
      if (sessionStorage.getItem(pendingSlot())) {
        const confirmed = await askConfirmation('Iniciar outro envio?',
          result + ' Uma nova tentativa pode duplicar a mensagem.', 'Iniciar novo envio', true)
        signal.throwIfAborted()
        if (!confirmed || !online || !$('#composer').open) throw new Error('Novo envio cancelado.')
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
      throw new Error('A sessão mudou. Reveja os destinatários.')
    }
    if (response.status === 401 && $('#login').hidden && !$('#composer')?.open) location.replace('/')
    const body = await response.json().catch(() => ({}))
    signal?.throwIfAborted()
    const error = new Error(body.error || 'Não foi possível concluir o pedido.')
    const seconds = Number(response.headers.get('Retry-After'))
    if (seconds > 0) {
      cooldown.set(scope, Date.now() + seconds * 1000)
      error.message += ' Aguarde ' + seconds + ' s.'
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
    throw error
  }
  return response
}

function showError(element, error) {
  element.hidden = false
  element.textContent = error instanceof TypeError || error.name === 'TimeoutError'
    ? 'Não foi possível contactar o servidor.' : error.message
}

function showNotice(error) {
  showError($('#error'), error)
  $('#notice').showModal()
}

function askConfirmation(title, description, action, requiresConnection = false) {
  const dialog = $('#confirmation')
  $('#confirmation-title').textContent = title
  $('#confirmation-description').textContent = description
  dialog.querySelector('[value=confirm]').textContent = action
  dialog.toggleAttribute('data-requires-connection', requiresConnection)
  dialog.returnValue = 'cancel'
  dialog.showModal()
  return new Promise(resolve => {
    dialog.addEventListener('close', () => resolve(dialog.returnValue === 'confirm'), { once: true })
  })
}

function loginView() {
  const docs = location.pathname === '/docs'
  const settings = location.pathname === '/settings'
  $('#access h1').textContent = docs ? 'Documentação' : settings ? 'Configurações' : 'Aceder ao painel'
  $('#intro').textContent = docs
    ? 'Introduza o token da API para consultar o guia do sistema e o Swagger.'
    : settings ? 'Introduza o token da API para gerir a conta WhatsApp.'
    : 'Introduza o token da API para gerir a ligação ao WhatsApp e enviar mensagens.'
  $('.primary span').textContent = docs ? 'Abrir documentação' : settings ? 'Abrir configurações' : 'Entrar no painel'
}

$('#reveal').onclick = () => {
  const show = $('#token').type === 'password'
  $('#token').type = show ? 'text' : 'password'
  $('#reveal').setAttribute('aria-pressed', String(show))
  $('#reveal').setAttribute('aria-label', show ? 'Ocultar token' : 'Mostrar token')
}
$('#exit').onclick = () => location.replace('/')
$('#access').onsubmit = async event => {
  event.preventDefault()
  if (!$('#token').value.trim()) return showNotice(new Error('Introduza o token da API.'))
  $('#access .primary').disabled = true
  token = $('#token').value.trim()
  try {
    $('#panel').innerHTML = await (await request('/panel')).text()
    $('#token').value = ''
    $('#login').hidden = true
    $('#exit').hidden = false
    initPanel()
    await render()
  } catch (error) {
    token = ''
    showNotice(error)
  } finally {
    $('#access .primary').disabled = false
  }
}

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
  const current = ++generation
  clearTimeout(timer)
  const docs = location.pathname === '/docs'
  const compose = location.pathname === '/compose'
  $('#docs-link').hidden = docs
  if (!$('#login').hidden) return loginView()
  const settings = location.pathname === '/settings'
  $('#settings').hidden = docs || settings
  $('#settings-back').hidden = !settings
  $('#account').hidden = !settings
  $('#dashboard').hidden = settings
  $('#panel h1').textContent = settings ? 'Configurações' : 'Painel de ligação'
  document.title = compose ? 'Nova mensagem • WhatsApp API' : docs ? 'Documentação • WhatsApp API' : settings ? 'Configurações • WhatsApp API' : 'WhatsApp API'
  for (const dialog of document.querySelectorAll('#panel dialog[open]')) {
    if (!(compose && dialog.id === 'composer')) dialog.close('cancel')
  }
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
      const target = {
        ArrowLeft: tab.previousElementSibling || tabs.lastElementChild,
        ArrowRight: tab.nextElementSibling || tabs.firstElementChild,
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
  panel.textContent = 'A carregar o guia…'
  try {
    panel.innerHTML = await (await request('/docs/guide')).text()
    const search = $('#guide-search')
    const status = $('#guide-status')
    const normalize = value => value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
    const topics = [...panel.querySelectorAll('details')].map(topic => ({
      topic, text: normalize(topic.textContent)
    }))
    search.oninput = () => {
      const query = normalize(search.value.trim())
      let matches = 0
      for (const { topic, text } of topics) {
        topic.hidden = !text.includes(query)
        topic.open = query ? !topic.hidden : topic === topics[0].topic
        if (!topic.hidden) matches++
      }
      status.hidden = !query
      status.textContent = matches ? 'Tópicos encontrados: ' + matches : 'Nenhum tópico encontrado. Experimente outra pesquisa.'
      $('.guide-topics').hidden = !matches
    }
  } catch (error) {
    showError(panel, error)
  } finally {
    guideLoading = false
  }
}

async function loadSwagger() {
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
        script.onerror = () => reject(new Error('Não foi possível carregar o Swagger.'))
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
  initChannels()
  initHistory()
  initSchedules()
  initEditor()
  $('#batch-clear').onclick = clearSelection
  $('#batch-review').onclick = reviewSelection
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
  $('#composer-expand').onclick = () => {
    if (sending || !$('#composer').open) return
    closeEmojiPicker()
    navigate('/compose')
  }
  $('#compose-back').onclick = () => { if (!sending) closeComposer() }
  $('#composer').onclose = () => {
    if (online && !sending && draftSession === sessionId) void recoverAttempt()
  }
  $('#composer').oncancel = event => {
    if (sending) return event.preventDefault()
    if (location.pathname === '/compose') {
      event.preventDefault()
      closeComposer()
    }
  }
  $('#message-form').oninput = event => {
    $('#send-error').hidden = true
    if (event.target === $('#phone') && $('#recovery').hidden) $('#receipt').textContent = ''
    if (event.target === $('#message')) {
      // Tal como a API, contamos cada ponto de código Unicode uma vez.
      const chars = Array.from(event.target.value)
      if (chars.length > messageLimit) {
        event.target.value = chars.slice(0, messageLimit).join('')
        showError($('#send-error'), new Error('O texto foi limitado a 4096 caracteres. Reveja a mensagem antes de enviar.'))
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
  $('#logout').onclick = async () => {
    const current = session
    const confirmed = await askConfirmation('Desconectar esta conta?',
      'A sessão local será apagada. Para voltar a ligar, será necessário ler um novo QR Code.', 'Desconectar')
    if (!confirmed || current !== session || $('#account').hidden || $('#logout').hidden) return
    clearTimeout(timer)
    ++generation
    $('#logout').disabled = true
    clearRecipients()
    try {
      const result = await (await request('/api/logout', 'POST')).json()
      if (location.pathname === '/settings') history.replaceState(null, '', '/')
      if (!result.remoteLogoutRequested) {
        showNotice(new Error('Sessão removida localmente. Verifique os dispositivos associados no telemóvel.'))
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

function addSelection(info, mode, id, name, disabled = false) {
  const box = document.createElement('input')
  box.className = 'select-target'
  box.type = 'checkbox'
  box.value = id
  box.checked = selection.has(id)
  box.disabled = disabled && !box.checked
  box.setAttribute('aria-label', 'Selecionar ' + name + ' · ' + id)
  box.onchange = () => {
    if (box.checked) selection.set(id, { mode, name })
    else selection.delete(id)
    box.disabled = disabled && !box.checked
    renderSelection()
  }
  info.classList.add('selectable')
  info.prepend(box)
}

function renderSelection() {
  ++selectionVersion
  $('#selection-bar').hidden = !selection.size
  $('#batch-count').textContent = 'Selecionados (' + selection.size + ')'
  $('#batch-list').replaceChildren()
  for (const [id, item] of selection) {
    const chip = element('button', historyModes[item.mode] + ' · ' + item.name + ' ×', 'plain')
    chip.setAttribute('aria-label', 'Remover ' + item.name + ' da seleção')
    chip.onclick = () => {
      selection.delete(id)
      for (const box of document.querySelectorAll('.select-target:checked')) {
        if (box.value === id) box.checked = false
      }
      renderSelection()
    }
    $('#batch-list').append(chip)
  }
}

function clearSelection() {
  selection.clear()
  for (const box of document.querySelectorAll('.select-target:checked')) box.checked = false
  renderSelection()
}

async function reviewSelection() {
  const current = session
  const version = selectionVersion
  const payload = { recipients: [], channelIds: [] }
  for (const [id, item] of selection) {
    if (item.mode === 'channel') payload.channelIds.push(id)
    else payload.recipients.push(id)
  }
  $('#batch-review').disabled = true
  try {
    const preview = await (await request('/api/messages/batch/preview', 'POST', payload)).json()
    if (version !== selectionVersion || !online || document.querySelector('dialog[open]')) return
    const names = new Map(contacts.map(person => [person.phone, person.name]))
    for (const group of groups) names.set(group.id, group.name)
    const targets = preview.recipients.map(to => element('li', names.has(to) ? names.get(to) + ' · ' + to : to))
    $('#batch-targets').replaceChildren(...targets)
    openComposer(null, null, null, { ...payload, version: preview.version, total: targets.length })
  } catch (error) {
    if (version === selectionVersion) showNotice(error)
  } finally {
    if (session === current) $('#batch-review').disabled = false
  }
}

function setComposerFullpage(full) {
  const composer = $('#composer')
  composer.toggleAttribute('data-fullpage', full)
  $('#composer-expand').hidden = full
  $('#compose-back').hidden = !full
}

function closeComposer() {
  const composer = $('#composer')
  if (!composer.open) return
  if (location.pathname === '/compose') {
    history.replaceState(null, '', '/')
    setComposerFullpage(false)
    document.title = 'WhatsApp API'
  }
  composer.close()
}

function openComposer(group, person, channel, batch) {
  if (!online || sending || (group && !group.canSend)) return
  if (!sessionId || (channel && !channel.version) || (batch && !batch.version)) {
    return showNotice(new Error('Atualize os destinatários antes de enviar.'))
  }
  $('#session-notice').hidden = true
  draftSession = sessionId
  submission = null
  groupId = group?.id ?? null
  selectedPhone = person?.phone ?? null
  targetChannel = channel
  batchDraft = batch
  $('#batch-targets').hidden = !batch
  const recipient = group || person || channel || batch
  $('#message-title').textContent = recipient ? 'Enviar mensagem' : 'Nova mensagem'
  $('#recipient').hidden = !recipient
  $('#recipient strong').textContent = batch ? 'Seleção múltipla' : recipient?.name ?? ''
  $('#recipient code').textContent = batch ? batch.total + ' destinos únicos' : channel ? channel.total + ' destinatários' : groupId ?? selectedPhone ?? ''
  $('#individual').hidden = $('#phone').disabled = !!recipient
  $('#message-form').reset()
  closeEmojiPicker()
  $('#emoji-search').value = ''
  renderEmojiTabs()
  renderEmojiList('')
  $('#schedule').value = ''
  $('#schedule').min = localInput(new Date(Date.now() + 60000))
  $('#receipt').textContent = ''
  $('#send-error').hidden = true
  setComposerFullpage(location.pathname === '/compose')
  updateComposer()
  $('#composer').showModal()
  void recoverAttempt()
  $(recipient ? '#message' : '#phone').focus()
}

function updateComposer() {
  const field = $('#message')
  const length = Array.from(field.value).length
  $('#counter').textContent = length + ' / ' + messageLimit
  const allowed = !groupId || groups.some(group => group.id === groupId && group.canSend)
  const schedule = $('#schedule').value
  const scheduleInvalid = !!schedule && new Date(schedule).getTime() <= Date.now()
  const reason = !online || draftSession !== sessionId ? 'Aguarde a ligação ao WhatsApp para enviar.'
    : remaining('send') ? 'Aguarde o fim do intervalo de envio.'
    : scheduleInvalid ? 'A data de agendamento tem de ser no futuro.'
    : !allowed ? 'Grupo indisponível ou sem permissão de envio.' : ''
  $('#send-unavailable').textContent = reason
  $('#send-unavailable').hidden = !reason || sending || (online && !$('#send-error').hidden)
  $('#phone').readOnly = field.readOnly = $('#cancel').disabled = $('#composer-close').disabled = sending
  $('#composer-expand').disabled = $('#compose-back').disabled = sending
  $('#send').disabled = sending || remaining('send') > 0 || !!reason || !$('#phone').validity.valid
    || /[\u0000\p{Cs}]/u.test(field.value) || length > messageLimit
    || !/[^\s\p{Cc}\p{Cf}\p{M}\p{Default_Ignorable_Code_Point}\u2800]/u.test(field.value)
  $('#send').textContent = sending ? 'A enviar…' : schedule ? 'Agendar' : 'Enviar'
  for (const button of document.querySelectorAll('.editor-tools button')) button.disabled = sending
  renderMessagePreview()
}

const formatMarkers = { bold: '*', italic: '_', strike: '~', mono: '```' }
const waFormats = [
  { tag: 'code', regex: /```([\s\S]+?)```/g },
  { tag: 'strong', regex: /\*([^\s*](?:[^*\n]*?[^\s*])?)\*/g },
  { tag: 'em', regex: /_([^\s_](?:[^_\n]*?[^\s_])?)_/g },
  { tag: 'del', regex: /~([^\s~](?:[^~\n]*?[^\s~])?)~/g }
]
const emojiCategories = window.WHATSAPP_EMOJIS ?? []
const emojiKeywords = new Map(emojiCategories.flatMap(category => category.emojis))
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
    const content = selected || 'texto'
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

function renderMessagePreview() {
  const text = $('#message').value
  const preview = $('#message-preview')
  const content = $('#preview-content')
  content.replaceChildren()
  const show = !!text.trim()
  preview.hidden = !show
  if (show) appendWhatsAppFormat(content, text)
}

const normalizeEmojiText = value => value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()

function getEmojiGroups() {
  const groups = [...emojiCategories]
  if (emojiRecent.length) {
    groups.unshift({
      id: 'recent',
      name: 'Usados recentemente',
      icon: '🕒',
      emojis: emojiRecent.map(emoji => [emoji, emojiKeywords.get(emoji) ?? emoji])
    })
  }
  return groups
}

function renderEmojiTabs() {
  const groups = getEmojiGroups()
  if (!groups.some(group => group.id === emojiCategory)) emojiCategory = groups[0]?.id ?? ''
  const tabs = groups.map(group => {
    const button = document.createElement('button')
    button.type = 'button'
    button.textContent = group.icon
    button.title = group.name
    button.setAttribute('role', 'tab')
    button.setAttribute('aria-label', group.name)
    button.setAttribute('aria-selected', String(group.id === emojiCategory))
    button.onclick = () => {
      emojiCategory = group.id
      $('#emoji-search').value = ''
      renderEmojiTabs()
      renderEmojiList('')
    }
    return button
  })
  $('#emoji-tabs').replaceChildren(...tabs)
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
    button.setAttribute('aria-label', 'Inserir ' + keywords.split(' ').slice(0, 8).join(' '))
    button.onclick = () => {
      insertMessageText(emoji)
      rememberEmoji(emoji)
    }
    return button
  })
  const list = $('#emoji-list')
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

async function sendMessage(event) {
  event.preventDefault()
  updateComposer()
  if ($('#send').disabled || !$('#composer').open) return
  const current = session
  sending = true
  $('#receipt').textContent = ''
  $('#send-error').hidden = true
  updateComposer()
  const scheduledAt = $('#schedule').value ? new Date($('#schedule').value).toISOString() : undefined
  const scheduled = sendId => {
    submission = null
    $('#schedule').value = ''
    $('#message').value = ''
    $('#receipt').textContent = 'Mensagem agendada para ' + new Date(scheduledAt).toLocaleString('pt') + ' · ID ' + sendId
  }
  try {
    if (batchDraft) {
      const draft = batchDraft
      const { recipients, channelIds, version } = draft
      const response = await request('/api/messages/batch', 'POST', {
        recipients, channelIds, version, message: $('#message').value, scheduledAt
      })
      const result = await response.json()
      if (!result?.sendId) throw new Error('Envio sem confirmação.')
      if (current === session) clearAttempt()
      if (current === session && batchDraft === draft && online) {
        clearSelection()
        batchDraft = null
        if (scheduledAt) scheduled(result.sendId)
        else {
          $('#message').value = ''
          closeComposer()
          showReports({ batch: true, name: 'Seleção múltipla' }, result.sendId)
        }
      }
      return
    }
    if (targetChannel) {
      const channel = targetChannel
      const result = await channelRequest('/' + channel.id + '/send', 'POST', { message: $('#message').value, version: channel.version, scheduledAt })
      if (!result?.sendId) throw new Error('Envio sem confirmação.')
      if (current === session) clearAttempt()
      if (current === session && targetChannel === channel && online) {
        if (scheduledAt) scheduled(result.sendId)
        else {
          $('#message').value = ''
          closeComposer()
          showReports(channel, result.sendId)
        }
      }
      return
    }
    const to = groupId ?? selectedPhone ?? $('#phone').value
    const message = $('#message').value
    if (scheduledAt) {
      const response = await request('/api/messages/async', 'POST', { to, message, scheduledAt })
      const result = await response.json().catch(() => null)
      if (current !== session) return
      if (response.status !== 202 || !result?.sendId) throw new Error('Envio sem confirmação.')
      clearAttempt()
      scheduled(result.sendId)
      return
    }
    const response = await request('/api/messages/send', 'POST', { to, message })
    const result = await response.json().catch(() => null)
    if (current !== session) return
    if (response.status !== 202 || !result?.id) throw new Error('Envio sem confirmação.')
    clearAttempt()
    submission = null
    $('#receipt').textContent = 'Mensagem submetida · ID ' + result.id
    $('#message').value = ''
  } catch (error) {
    if (current !== session) return
    if (error.status === 409 && targetChannel) void loadChannels()
    if (error.status === 403 && groupId) {
      const group = groups.find(item => item.id === groupId)
      if (group) group.canSend = false
      renderGroups()
    }
    showError($('#send-error'), error)
    if (error.safe && [502, 503, 504].includes(error.status)) {
      $('#send-error').textContent += ' A mensagem não foi submetida. Pode tentar novamente.'
    } else if (!error.status || [502, 503, 504].includes(error.status)) {
      $('#send-error').textContent += ' Consulte o histórico e confirme a conversa antes de iniciar outro envio.'
    }
  } finally {
    if (current === session) {
      sending = false
      updateComposer()
      if ($('#composer').open) $('#message').focus()
    }
  }
}

const labels = {
  connected: 'Conectado', disconnected: 'Desconectado',
  reconnecting: 'A reconectar…', connecting: 'A ligar…'
}
async function poll(current) {
  try {
    const state = await (await request('/api/status')).json()
    if (generation !== current) return
    changeSession(state.sessionId ?? null)
    if (state.status === 'connected' && !sessionId) throw new Error('Sessão indisponível.')
    $('#status').textContent = labels[state.status]
    $('#status').classList.toggle('connected', state.status === 'connected')
    const canDisconnect = state.paired || (state.status === 'disconnected' && !state.qrAvailable)
    $('#pairing').hidden = canDisconnect
    $('#logout').hidden = !canDisconnect
    $('#account h2').textContent = state.paired ? 'Conta associada'
      : canDisconnect ? 'Ligação interrompida' : 'Sem conta associada'
    $('#account p').textContent = state.paired
      ? 'Para mudar de conta, desconecte o dispositivo atual.'
      : canDisconnect ? 'Desconecte para iniciar uma nova ligação.'
      : 'Volte ao painel para associar o WhatsApp através do QR Code.'
    if (!$('#account').hidden) return
    if (state.status === 'connected') {
      if (!sending && (!online || checkingReceipt)) void recoverAttempt()
      if (!online) {
        online = true
        $('#batch-review').disabled = false
        if (!$('#history').hidden) void loadHistory()
        $('#new-channel').disabled = false
        if (!$('#channel-list').hidden) void loadChannels()
        if (!$('#schedules').hidden) void loadSchedules()
        $('#new-message').disabled = false
        if (location.pathname === '/compose' && !$('#composer').open) openComposer()
        else if ($('#composer').open) updateComposer()
        // Com uma só vaga de consulta, carregar primeiro o separador visível.
        const initial = session
        if ($('#people').hidden) void loadGroups(current)
        else void loadContacts().then(() => {
          if (online && generation === current && initial === session) return loadGroups(current)
        })
      } else if (!$('#people').hidden && Date.now() >= nextRefresh) void loadContacts()
    } else {
      if (online) clearRecipients(true)
      if (location.pathname === '/compose' && !$('#composer').open) navigate('/')
    }
    const queue = await request('/api/queue').then(response => response.json()).catch(() => null)
    if (generation !== current) return
    const queueState = { paused: 'Em pausa', processing: 'A processar', idle: 'Disponível' }
    $('#queue').textContent = !queue ? 'Fila indisponível' : 'Fila · ' + queue.pending + ' / ' + queue.capacity + ' destinos pendentes · ' + queue.active + ' ativos · ' +
      queueState[queue.state] + (queue.blocked ? ' · ' + queue.blocked + ' operações bloqueadas' : '') + (queue.circuit === 'open' ? ' · WhatsApp temporariamente indisponível' : '')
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
    $('#queue').textContent = 'Fila indisponível'
    $('#status').classList.remove('connected')
    $('#status').textContent = 'Servidor indisponível'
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
  session = new AbortController()
  sessionId = id
  checkingReceipt = false
  $('#recovery').hidden = true
  $('#recovery').textContent = ''
  draftSession = submission = null
  selectedPhone = groupId = targetChannel = batchDraft = editing = null
  sending = false
  closeComposer()
  $('#confirmation').close('cancel')
  $('#message-form').reset()
  $('#save-channel').disabled = false
  for (const selector of ['#recipient strong', '#recipient code', '#receipt', '#send-error',
    '#confirmation-description', '#edit-error']) $(selector).textContent = ''
  clearRecipients()
}

function clearRecipients(temporary = false) {
  online = false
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
  if (!contacts.length) $('#contact-empty').textContent = 'A consultar contactos…'
  try {
    const result = await (await request('/api/contacts')).json()
    if (requestId !== contactRequest) return
    $('#contact-filter').disabled = false
    if (!$('#contact-empty').hidden || JSON.stringify(result) !== JSON.stringify(contacts)) {
      contacts = result
      renderContacts()
    }
  } catch (error) {
    if (requestId === contactRequest) showError($('#contact-empty'), error)
  } finally {
    if (requestId === contactRequest) {
      nextRefresh = Date.now() + 10000
      $('#contact-reload').disabled = false
    }
  }
}

function renderContacts() {
  renderChoices()
  const normalize = value => value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
  const query = normalize($('#contact-filter').value.trim())
  const digits = query.replace(/[+ ()-]/g, '')
  const matches = contacts.filter(person => normalize(person.name).includes(query)
    || (digits && person.phone.includes(digits)))
  $('#contact-count').textContent = online ? '(' + matches.length + ')' : ''
  $('#contact-empty').hidden = matches.length > 0
  $('#contact-empty').textContent = !online ? 'Associe o WhatsApp para consultar os contactos.'
    : contacts.length ? 'Nenhum contacto encontrado.'
    : 'Ainda não há contactos sincronizados com número. Use Nova mensagem para enviar pelo número.'
  const list = document.createDocumentFragment()
  for (const person of matches) {
    const row = $('#contact').content.cloneNode(true)
    addSelection(row.querySelector('li > div'), 'person', person.phone, person.name)
    row.querySelector('strong').textContent = person.name
    row.querySelector('code').textContent = '+' + person.phone
    row.querySelector('button').onclick = () => openComposer(null, person)
    list.append(row)
  }
  $('#contacts').replaceChildren(list)
}

async function loadGroups(current) {
  const previous = session
  $('#reload').disabled = true
  $('#empty').hidden = false
  $('#empty').textContent = 'A consultar grupos…'
  try {
    const result = await (await request('/api/groups')).json()
    if (!online || generation !== current || previous !== session) return
    groups = result
    $('#filter').disabled = false
    renderGroups()
  } catch (error) {
    if (online && generation === current && previous === session) showError($('#empty'), error)
  } finally {
    if (online && generation === current && previous === session) $('#reload').disabled = false
  }
}

function renderGroups() {
  renderChoices()
  if ($('#composer').open) updateComposer()
  const query = $('#filter').value.toLocaleLowerCase('pt').trim()
  const matches = groups.filter(group => group.name.toLocaleLowerCase('pt').includes(query))
  $('#count').textContent = online ? '(' + matches.length + ')' : ''
  $('#empty').hidden = matches.length > 0
  $('#empty').textContent = online ? 'Nenhum grupo encontrado.' : 'Associe o WhatsApp para consultar os grupos.'
  $('#groups').replaceChildren()
  for (const group of matches) {
    const row = $('#group').content.cloneNode(true)
    addSelection(row.querySelector('li > div'), 'group', group.id, group.name, !group.canSend)
    row.querySelector('strong').textContent = group.name
    row.querySelector('code').textContent = group.id
    const send = row.querySelector('.primary')
    if (!group.canSend) send.textContent = 'Sem permissão'
    send.disabled = !online || !group.canSend
    send.onclick = () => openComposer(group)
    const button = row.querySelector('.plain')
    button.onclick = async () => {
      const label = button.querySelector('span')
      try {
        await navigator.clipboard.writeText(group.id)
        label.textContent = 'Copiado!'
      } catch {
        label.textContent = 'Copie manualmente'
      }
      setTimeout(() => { label.textContent = 'Copiar ID' }, 2000)
    }
    $('#groups').append(row)
  }
}

let channels = []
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
  clearTimeout(reportTimer)
  $('#new-channel').disabled = true
  $('#channel-filter').value = ''
  $('#confirmation[data-requires-connection]')?.close('cancel')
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
  renderChannels()
}

function initChannels() {
  $('#new-channel').onclick = () => editChannel()
  $('#channel-filter').oninput = renderChannels
  $('#search-target').oninput = renderChoices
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
    const current = session
    const name = $('#channel-name').value.trim()
    if ($('#manual').value.trim() && !addPhone()) return
    if (!name || !chosen.size) {
      return showError($('#edit-error'), new Error('Indique um nome e pelo menos um destinatário.'))
    }
    $('#save-channel').disabled = true
    try {
      await channelRequest(editing ? '/' + editing.id : '', editing ? 'PUT' : 'POST',
        { name, recipients: [...chosen], revision: editing?.revision })
      if (current !== session) return
      $('#editor').close()
      $('#channel-filter').value = ''
      if (online) await loadChannels()
    } catch (error) {
      if (current === session) {
        showError($('#edit-error'), error)
        if (error.status === 409) void loadChannels()
      }
    } finally {
      if (current === session) $('#save-channel').disabled = false
    }
  }
}

async function loadChannels() {
  const version = ++listVersion
  try {
    const data = await channelRequest('')
    if (version !== listVersion) return
    channels = data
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
  const query = $('#channel-filter').value.trim().toLowerCase()
  const matches = channels.filter(channel => channel.name.toLowerCase().includes(query) || channel.id.includes(query))
  $('#channel-info').hidden = !!matches.length
  $('#channel-info').textContent = !online ? 'Associe o WhatsApp para consultar os canais.'
    : channels.length ? 'Nenhum canal encontrado.' : 'Crie um canal para reunir pessoas e grupos.'
  $('#channels').replaceChildren()
  for (const channel of matches) {
    const row = element('li', '', 'row')
    const info = element('div', '')
    info.append(element('strong', channel.name), element('code', channel.id), element('small', channel.total + ' destinatários'))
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
    action('Copiar ID', async button => {
      try {
        await navigator.clipboard.writeText(channel.id)
        button.textContent = 'Copiado!'
      } catch {
        button.textContent = 'Copie manualmente'
      }
      setTimeout(() => { button.textContent = 'Copiar ID' }, 2000)
    })
    action('Editar', async () => {
      const data = await channelRequest('/' + channel.id)
      if (row.isConnected) editChannel(data)
    })
    action('Histórico', () => showReports(channel))
    action('Excluir', async () => {
      const confirmed = await askConfirmation('Excluir canal?',
        'O canal “' + channel.name + '” e todo o histórico de envios serão apagados. Esta ação é irreversível.', 'Excluir canal', true)
      if (!confirmed || !online || !row.isConnected) return
      await channelRequest('/' + channel.id + '?revision=' + encodeURIComponent(channel.revision), 'DELETE')
      if (online) await loadChannels()
    })
    action('Enviar mensagem', () => openComposer(null, null, channel), 'primary')
    row.append(info, actions)
    $('#channels').append(row)
  }
}

function editChannel(channel) {
  editing = channel
  chosen = new Set(channel?.recipients)
  $('#channel-form').reset()
  $('#editor-title').textContent = channel ? 'Editar canal' : 'Criar canal'
  $('#channel-name').value = channel?.name ?? ''
  $('#edit-error').hidden = true
  $('#editor').showModal()
  renderChoices()
  if (Date.now() >= nextRefresh) void loadContacts()
}

function addPhone() {
  const phone = $('#manual').value.trim()
  if (!/^[1-9][0-9]{7,14}$/.test(phone)) {
    showError($('#edit-error'), new Error('Número internacional inválido.'))
    return false
  }
  chosen.add(phone)
  $('#manual').value = ''
  $('#edit-error').hidden = true
  renderChoices()
  return true
}

const recipientOrder = new Intl.Collator('pt-PT', { sensitivity: 'base', numeric: true })

function renderChoices() {
  if (!$('#editor').open) return
  const options = new Map(contacts.map(person => [person.phone, person.name]))
  for (const group of groups) options.set(group.id, group.name)
  const blocked = new Set(groups.filter(group => !group.canSend).map(group => group.id))
  const query = $('#search-target').value.toLowerCase().trim()
  $('#selection').textContent = 'Selecionados (' + chosen.size + ')'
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
    if (!selected && !text.toLowerCase().includes(query)) continue
    const label = element('label', text + (blocked.has(to) ? ' · Sem permissão' : ''))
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
    if (to.endsWith('@g.us')) label.append(element('span', 'Grupo', 'recipient-type'))
    $(selected ? '#chosen' : '#choices').append(label)
  }
}

const sendLabels = {
  pending: 'Pendente', running: 'Em curso', completed: 'Concluído', completed_with_errors: 'Concluído com falhas',
  interrupted: 'Interrompido · confirme os resultados antes de repetir', failed: 'Falhou', sent: 'Submetida'
}

const historyModes = { person: 'Pessoa', group: 'Grupo', channel: 'Canal', batch: 'Seleção múltipla' }

function historyStatus(send) {
  if (!send.scheduledAt) return sendLabels[send.status]
  const when = new Date(send.scheduledAt).toLocaleString('pt')
  if (!send.finishedAt) return 'Agendada · ' + when
  if (send.status === 'failed' || send.status === 'interrupted') return sendLabels[send.status] + ' · Agendada para ' + when
  return sendLabels[send.status] + ' · Enviada por agendamento · ' + when
}
let historyVersion = 0
let historyOffset = 0
let historyTimer

function initHistory() {
  for (const [status, label] of Object.entries(sendLabels)) {
    $('#history-status').add(new Option(label, status))
  }
  $('#history-status').add(new Option('Agendada', 'scheduled'))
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
  stopHistory()
  $('#history-search').value = $('#history-mode').value = $('#history-status').value = ''
  $('#history-items').replaceChildren()
  $('#history-pages').hidden = true
  $('#history-info').hidden = false
  $('#history-info').textContent = 'Associe o WhatsApp para consultar o histórico.'
}

let scheduleVersion = 0

function initSchedules() {
  $('#schedule-refresh').onclick = () => loadSchedules()
}

function resetSchedules() {
  ++scheduleVersion
  $('#schedule-count').textContent = ''
  $('#schedule-items').replaceChildren()
  $('#schedule-info').hidden = false
  $('#schedule-info').textContent = 'Associe o WhatsApp para consultar os agendamentos.'
}

async function loadSchedules() {
  const version = ++scheduleVersion
  const info = $('#schedule-info')
  const list = $('#schedule-items')
  if (!online || $('#schedules').hidden) return
  try {
    const { items, hasMore } = await (await request('/api/history?status=scheduled')).json()
    if (version !== scheduleVersion) return
    $('#schedule-count').textContent = items.length ? '(' + items.length + (hasMore ? '+' : '') + ')' : ''
    info.hidden = !!items.length
    info.textContent = 'Sem agendamentos. Use a opção “Agendar para” ao criar uma mensagem para agendar um envio.'
    list.replaceChildren(...items.map(scheduleRow))
  } catch (error) {
    if (version !== scheduleVersion) return
    list.replaceChildren()
    showError(info, error)
  }
}

function scheduleRow(send) {
  const row = element('li', '', 'row')
  const info = element('div', '')
  const batch = send.mode === 'batch'
  const multiple = send.mode === 'channel' || batch
  const label = batch ? historyModes.batch : historyModes[send.mode] + ' · ' + (send.name || send.target)
  info.append(element('strong', label))
  if (send.name && !multiple) info.append(element('code', send.target))
  const total = multiple ? ' · ' + send.total + ' destinatários' : ''
  info.append(element('small', 'Agendada · ' + new Date(send.scheduledAt).toLocaleString('pt') + total))
  info.append(element('span', send.message ?? 'Texto indisponível para este envio antigo.', 'report-message'))
  const actions = element('div', '', 'group-actions')
  const remove = element('button', 'Cancelar', 'outline')
  remove.onclick = () => deleteHistory(send, label)
  actions.append(remove)
  row.append(info, actions)
  return row
}

async function deleteHistory(send, label) {
  const current = session
  const scheduled = !!send.scheduledAt && !send.finishedAt
  const description = scheduled
    ? label + ' · ' + new Date(send.scheduledAt).toLocaleString('pt') + '. A mensagem não será enviada e o registo será removido do histórico.'
    : label + ' · ' + new Date(send.createdAt).toLocaleString('pt') +
      (send.message ? ' · “' + Array.from(send.message).slice(0, 100).join('') + '”' : '') +
      '. O registo e os resultados serão removidos do histórico local. As mensagens no WhatsApp serão mantidas.'
  const confirmed = await askConfirmation(scheduled ? 'Cancelar agendamento?' : 'Excluir este envio?',
    description, scheduled ? 'Cancelar agendamento' : 'Excluir envio', true)
  if (!confirmed || !online || session !== current) return false
  try {
    await request('/api/history/' + send.sendId, 'DELETE')
    if (session === current && online) {
      if (!$('#history').hidden) void loadHistory(historyOffset)
      if (!$('#schedules').hidden) void loadSchedules()
    }
    return true
  } catch (error) {
    if (session === current) showNotice(error)
    return false
  }
}

function historyRow(send) {
  const row = element('li', '', 'row')
  const info = element('div', '')
  const batch = send.mode === 'batch'
  const multiple = send.mode === 'channel' || batch
  const scheduled = !!send.scheduledAt && !send.finishedAt
  const label = batch ? historyModes.batch : historyModes[send.mode] + ' · ' + (send.name || send.target)
  info.append(element('strong', label))
  if (send.name && !multiple) info.append(element('code', send.target))
  const total = multiple ? ' · ' + send.total + ' destinatários' : ''
  const statusText = historyStatus(send)
  info.append(element('small', new Date(send.createdAt).toLocaleString('pt') + ' · ' + statusText + total))
  info.append(element('span', send.message ?? 'Texto indisponível para este envio antigo.', 'report-message'))
  if (send.error) info.append(element('small', send.error, 'history-error'))
  if (send.messageId) info.append(element('code', 'ID ' + send.messageId))
  const actions = element('div', '', 'group-actions')
  if (multiple) {
    const details = element('button', 'Resultados', 'plain')
    details.onclick = () => showReports({ id: send.target, name: send.name, batch }, send.sendId)
    actions.append(details)
  }
  const remove = element('button', scheduled ? 'Cancelar' : 'Excluir', 'outline')
  remove.disabled = !send.finishedAt && !scheduled
  remove.onclick = () => deleteHistory(send, label)
  actions.append(remove)
  row.append(info, actions)
  return row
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
  if (mode) query.set('mode', mode)
  if (status) query.set('status', status)
  if (q) query.set('q', q)
  try {
    const { items, hasMore } = await (await request('/api/history?' + query)).json()
    if (version !== historyVersion) return
    if (!items.length && offset) return loadHistory(0)
    historyOffset = offset
    info.hidden = !!items.length
    info.textContent = mode || status || q ? 'Nenhum envio corresponde aos filtros.' : 'Ainda não há envios.'
    list.replaceChildren(...items.map(historyRow))
    $('#history-pages').hidden = !offset && !hasMore
    $('#history-prev').disabled = !offset
    $('#history-next').disabled = !hasMore
    $('#history-page').textContent = 'Página ' + (offset / 30 + 1)
    if (items.some(item => !item.finishedAt)) historyTimer = setTimeout(() => loadHistory(offset), 2000)
  } catch (error) {
    if (version !== historyVersion) return
    list.replaceChildren()
    $('#history-pages').hidden = true
    showError(info, error)
    if (remaining('query')) historyTimer = setTimeout(() => loadHistory(offset), remaining('query') + 50)
  }
}

async function showReports(channel, sendId) {
  const version = ++reportVersion
  clearTimeout(reportTimer)
  const dialog = $('#reports')
  const remove = $('#delete-report')
  remove.hidden = true
  remove.onclick = null
  $('#report-title').textContent = channel.name
  $('#all-sends').hidden = !sendId || !!channel.batch
  $('#all-sends').onclick = () => showReports(channel)
  if (!dialog.open) dialog.showModal()
  const list = $('#results')
  const progress = $('#progress')
  list.replaceChildren()
  progress.textContent = 'A consultar…'
  const current = () => dialog.open && version === reportVersion
  function messageText(send) {
    return element('span', send.message ?? 'Texto indisponível para este envio antigo.', 'report-message')
  }
  async function refresh() {
    try {
      const data = channel.batch
        ? await (await request('/api/messages/batch/' + sendId)).json()
        : await channelRequest('/' + channel.id + '/sends' + (sendId ? '/' + sendId : ''))
      if (!current()) return
      list.replaceChildren()
      if (!sendId) {
        progress.textContent = data.length ? 'Histórico de envios' : 'Sem envios.'
        for (const send of data) {
          const button = element('button', (send.name ?? channel.name) + ' · ' + new Date(send.createdAt).toLocaleString('pt') + ' · ' + historyStatus(send) + ' · ' + send.total, 'plain')
          button.append(messageText(send))
          button.onclick = () => showReports(channel, send.sendId)
          list.append(button)
        }
        return
      }
      $('#report-title').textContent = data.name ?? channel.name
      remove.hidden = !data.finishedAt && !(data.scheduledAt && !data.finishedAt)
      remove.textContent = data.scheduledAt && !data.finishedAt ? 'Cancelar agendamento' : 'Excluir envio'
      remove.onclick = async () => {
        if (await deleteHistory(data, channel.name) && current()) {
          if (!channel.batch && $('#history').hidden) await showReports(channel)
          else dialog.close()
        }
      }
      const done = data.results.filter(result => ['sent', 'failed', 'interrupted'].includes(result.status)).length
      progress.textContent = historyStatus(data) + ' · ' + done + ' / ' + data.total
      list.append(messageText(data))
      for (const result of data.results) {
        const row = element('div', result.recipient + ' · ' + sendLabels[result.status])
        row.append(element('small', result.error || result.messageId || ''))
        list.append(row)
      }
      const scheduledFuture = data.scheduledAt && new Date(data.scheduledAt) > new Date() && !data.finishedAt
      if (!data.finishedAt && !scheduledFuture) reportTimer = setTimeout(refresh, 2000)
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
