const placeholderPath = () => '/api/placeholders?locale=' + encodeURIComponent(i18n.locale)
// Biblioteca da conta ativa. Os dados e rascunhos só vivem nesta sessão do painel.
let libraryData
let libraryVersion = 0
let pickerVersion = 0
let templateDraft
let previewTimer
let previewVersion = 0
const hasPlaceholders = text => /\{[^{}]*\}/u.test(text)
const browserZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'Europe/Lisbon'
const libraryTitle = () => ({ '/templates': tr('messageTemplates'), '/placeholders': tr('placeholders') })[location.pathname]

function initLibrary() {
  for (const link of document.querySelectorAll('#library-links a')) {
    link.onclick = event => {
      event.preventDefault()
      navigate(link.pathname)
    }
  }
  $('#library-create').onclick = () => location.pathname === '/templates' ? editTemplate({}) : editEntry()
  $('#library-refresh').onclick = loadLibrary
  $('#library-search').oninput = renderLibrary
  $('#library-edit .modal-close').onclick = $('#entry-cancel').onclick = () => {
    if (!$('#library-form [type=submit]').disabled) $('#library-edit').close()
  }
  $('#library-edit').oncancel = event => {
    if ($('#library-form [type=submit]').disabled) event.preventDefault()
  }
  $('#library-picker .modal-close').onclick = () => $('#library-picker').close()
  $('#insert-placeholder').onclick = () => openPicker(false)
  $('#choose-template').onclick = () => openPicker(true)
  $('#save-template').onclick = () => editEntry(null, $('#message').value)
  $('#preview-to').onchange = renderMessagePreview
}

function resetLibrary() {
  ++libraryVersion
  libraryData = null
  $('#library-create').disabled = $('#library-refresh').disabled = true
  $('#library-list').replaceChildren()
  $('#automatic-list').replaceChildren()
  $('#library-info').hidden = false
  $('#library-info').textContent = tr('linkWhatsappToSeeTheLibrary')
}

function resetLibrarySession() {
  resetLibrary()
  ++previewVersion
  ++pickerVersion
  clearTimeout(previewTimer)
  templateDraft = null
  $('#library-edit').close()
  $('#library-picker').close()
  $('#library-form').reset()
  $('#library-form').onsubmit = null
  $('#picker-search').oninput = null
  $('#picker-search').value = $('#library-search').value = ''
  for (const id of ['#picker-list', '#preview-to', '#preview-content', '#preview-error', '#library-error']) $(id).replaceChildren()
}

function showLibraryPage(keepSearch = false) {
  const title = libraryTitle()
  $('#library').hidden = !title
  $('#library-links').hidden = location.pathname === '/settings'
  $('#new-message').hidden = location.pathname === '/settings'
  for (const link of document.querySelectorAll('#library-links a')) {
    if (location.pathname === link.pathname) link.setAttribute('aria-current', 'page')
    else link.removeAttribute('aria-current')
  }
  resetLibrary()
  if (!title) return
  const templates = location.pathname === '/templates'
  $('#panel h1').textContent = title
  document.title = title + ' • WhatsApp API'
  $('#library-title').textContent = templates ? tr('savedMessages') : tr('customPlaceholders')
  $('#library-description').textContent = tr(templates ? 'templatesDescription' : 'placeholdersDescription')
  $('#library-create').textContent = templates ? tr('createMessage') : tr('createPlaceholder')
  $('#automatic').hidden = templates
  if (!keepSearch) $('#library-search').value = ''
  if (online) void loadLibrary()
}

async function loadLibrary() {
  if (!online || !libraryTitle()) return
  const version = ++libraryVersion
  $('#library-create').disabled = false
  $('#library-refresh').disabled = true
  const info = $('#library-info')
  info.hidden = false
  info.textContent = tr('loading')
  try {
    const data = await (await request(location.pathname === '/placeholders' ? placeholderPath() : '/api/templates')).json()
    if (version !== libraryVersion) return
    libraryData = data
    renderLibrary()
    return true
  } catch (error) {
    if (version === libraryVersion) showError(info, error)
    return false
  } finally {
    if (version === libraryVersion) $('#library-refresh').disabled = false
  }
}

function matchesEntry(item, query) {
  const name = item.message ? item.name : '{' + item.name + '}'
  const aliases = (item.aliases ?? []).map(alias => '{' + alias + '}')
  return normalizeTargetSearch([name, ...aliases, item.message, item.value, item.description, item.example].join(' ')).includes(query)
}

function matchingAlias(item, query) {
  if (!query || !item.aliases?.length) return null
  if (normalizeTargetSearch('{' + item.name + '}').includes(query)) return null
  return item.aliases.find(alias => alias !== item.name && normalizeTargetSearch('{' + alias + '}').includes(query)) ?? null
}

function reservedPlaceholder(name) {
  if (!libraryData?.automatic) return null
  return libraryData.automatic.find(item => item.aliases?.includes(name) || item.name === name) ?? null
}

const visibleValue = /^(?![\s\S]*[\u0000\p{Cs}])[\s\S]*[^\s\p{Cc}\p{Cf}\p{M}\p{Default_Ignorable_Code_Point}\u2800]/u

function updateValueCounter() {
  const value = $('#entry-value').value
  const length = Array.from(value).length
  const counter = $('#value-count')
  counter.textContent = i18n.number(length) + ' / ' + i18n.number(4096)
  counter.classList.toggle('limit-reached', length > 4096)
}

function renderLibrary() {
  if (!libraryData) return
  const templates = Array.isArray(libraryData)
  const query = normalizeTargetSearch($('#library-search').value)
  const entries = (templates ? libraryData : libraryData.custom).filter(item => matchesEntry(item, query))
  const info = $('#library-info')
  const automatic = (libraryData.automatic ?? []).filter(item => matchesEntry(item, query))
  info.hidden = !!entries.length || !!query && !!automatic.length
  info.textContent = query ? tr('noResults') : templates
    ? tr('createAMessageToUseItAgain')
    : tr('createAPlaceholderToInsertTheSame')
  $('#library-list').replaceChildren(...entries.map(item => libraryRow(item, templates, query)))
  $('#automatic-list').replaceChildren(...automatic.map(item => libraryRow(item, false, query)))
}

function libraryRow(item, template, query = '') {
  const row = element('li', '', 'row')
  const path = template ? '/templates' : '/placeholders'
  const current = session
  const onSamePage = () => current === session && location.pathname === path
  const info = element('div', '')
  const label = template ? item.name : '{' + item.name + '}'
  info.append(element('strong', label, template ? '' : 'placeholder'),
    element('small', item.message ?? item.value ?? item.description + ' · ' + item.example))
  const alias = matchingAlias(item, query)
  if (alias) info.append(element('small', tr('reservedAliasEquivalence', { alias: '{' + alias + '}', canonical: label }), 'history-error'))
  const actions = element('div', '', 'group-actions')
  row.append(info, actions)
  function action(title, run, style = 'plain') {
    const button = element('button', title, style)
    button.onclick = async () => {
      button.disabled = true
      try {
        await run(button)
      } catch (error) {
        if (onSamePage()) {
          showNotice(error)
          if (error.status === 409 || error.status === 404) void loadLibrary()
        }
      } finally {
        button.disabled = false
      }
    }
    actions.append(button)
  }
  if (!template) action(tr('copy'), async button => {
    try {
      await navigator.clipboard.writeText(label)
      button.textContent = tr('copied')
    } catch {
      button.textContent = tr('copyManually')
    }
    setTimeout(() => { button.textContent = tr('copy') }, 2000)
  })
  if (item.id) {
    action(tr('edit'), () => template ? editTemplate(item) : editEntry(item))
    if (template) action(tr('duplicate'), () => editTemplate({ name: item.name + tr('copySuffix'), message: item.message }))
    action(tr('delete'), async () => {
      const confirmed = await askConfirmation(template ? tr('deleteMessage') : tr('deletePlaceholder'),
        tr('entryDelete', { name: label }), tr('delete'), true)
      if (!confirmed || !online || !onSamePage()) return
      await request('/api' + path + '/' + item.id + '?revision=' + item.revision, 'DELETE')
      // A pesquisa pode ter substituído a linha enquanto o pedido estava em curso.
      if (!onSamePage()) return
      const entries = template ? libraryData : libraryData?.custom
      const index = entries?.findIndex(entry => entry.id === item.id) ?? -1
      if (index >= 0) {
        entries.splice(index, 1)
        renderLibrary()
      }
      await loadLibrary()
    }, 'outline')
  }
  if (template) action(tr('useMessage'), () => {
    openComposer()
    if (!$('#composer').open) return
    copyTemplate(item)
    navigate('/compose')
  }, 'primary')
  return row
}

async function refreshSavedTemplate(saved) {
  if (location.pathname !== '/templates' || !await loadLibrary()) return
  const query = normalizeTargetSearch($('#library-search').value)
  if (saved && query && !matchesEntry(saved, query)) {
    $('#library-info').hidden = false
    $('#library-info').textContent = tr('savedTemplateHiddenByFilter')
  }
}

function editEntry(item, message) {
  const saveAs = message !== undefined
  const dialog = $('#library-edit')
  const form = $('#library-form')
  const field = $('#entry-name')
  const value = $('#entry-value')
  const submit = $('#library-form [type=submit]')
  const current = session
  form.reset()
  submit.disabled = field.readOnly = value.readOnly = false
  $('#library-error').hidden = true
  value.setAttribute('aria-invalid', 'false')
  dialog.dataset.title = saveAs ? 'saveAsTemplate' : item ? 'editPlaceholder' : 'createPlaceholder'
  $('#library-edit-title').textContent = tr(dialog.dataset.title)
  $('#library-error').hidden = true
  $('#custom-fields').hidden = $('#entry-value').disabled = saveAs
  field.value = item?.name ?? ''
  field.setAttribute('aria-invalid', 'false')
  field.placeholder = saveAs ? tr('templateName') : tr('company')
  if (saveAs) {
    field.removeAttribute('pattern')
  } else {
    field.pattern = '[a-z][a-z0-9_]*'
  }
  field.setAttribute('aria-describedby', saveAs ? 'library-error' : 'name-rule library-error')
  value.value = item?.value ?? ''
  updateValueCounter()
  field.oninput = () => field.setAttribute('aria-invalid', 'false')
  value.oninput = () => {
    value.setAttribute('aria-invalid', 'false')
    updateValueCounter()
  }
  form.onsubmit = async function saveEntry(event) {
    event.preventDefault()
    if (submit.disabled) return
    const invalid = form.querySelector(':invalid')
    if (invalid) {
      invalid.setAttribute('aria-invalid', 'true')
      showError($('#library-error'), new Error(tr(invalid.validity.patternMismatch ? 'startWithALetterUseLowercaseLetters' : 'required')))
      invalid.focus()
      return
    }
    const name = field.value.trim()
    if (saveAs && !visibleValue.test(name)) {
      field.setAttribute('aria-invalid', 'true')
      showError($('#library-error'), new Error(tr('required')))
      field.focus()
      return
    }
    if (!saveAs) {
      if (Array.from(value.value).length > 4096) {
        $('#library-error').hidden = false
        $('#library-error').textContent = tr('valueTooLong', { max: 4096 })
        value.setAttribute('aria-invalid', 'true')
        value.focus()
        return
      }
      if (!visibleValue.test(value.value)) {
        $('#library-error').hidden = false
        $('#library-error').textContent = tr('valueMustBeVisible')
        value.setAttribute('aria-invalid', 'true')
        value.focus()
        return
      }
      const reservedName = reservedPlaceholder(name)
      if (reservedName && name !== item?.name) {
        $('#library-error').hidden = false
        $('#library-error').textContent = name === reservedName.name
          ? tr('nameReservedByTheSystem')
          : tr('reservedAliasEquivalence', { alias: name, canonical: reservedName.name })
        field.setAttribute('aria-invalid', 'true')
        field.focus()
        return
      }
    }
    submit.disabled = field.readOnly = value.readOnly = true
    const body = saveAs ? { name, message } : { name, value: value.value, revision: item?.revision }
    try {
      const response = await request(saveAs ? '/api/templates' : '/api/placeholders' + (item ? '/' + item.id : ''), item ? 'PUT' : 'POST', body)
      const saved = saveAs ? await response.json().catch(() => null) : null
      if (session !== current) return
      if (!dialog.open || form.onsubmit !== saveEntry) {
        if (location.pathname === (saveAs ? '/templates' : '/placeholders')) await loadLibrary()
        return
      }
      dialog.close()
      if (saveAs) {
        $('#receipt').textContent = tr('messageTemplateSaved')
        await refreshSavedTemplate(saved)
      } else {
        $('#library-search').value = ''
        await loadLibrary()
      }
    } catch (error) {
      if (current !== session || !dialog.open || form.onsubmit !== saveEntry) return
      showError($('#library-error'), error)
      if (error.status === 409) void loadLibrary()
    } finally {
      if (current === session && form.onsubmit === saveEntry) submit.disabled = field.readOnly = value.readOnly = false
    }
  }
  dialog.showModal()
  field.focus()
}

function editTemplate(item) {
  openComposer(null, null, null, null, item)
}

async function saveTemplate() {
  const current = session
  const item = templateDraft
  sending = true
  updateComposer()
  try {
    const response = await request('/api/templates' + (item.id ? '/' + item.id : ''), item.id ? 'PUT' : 'POST',
      { name: $('#template-name').value.trim(), message: $('#message').value, revision: item.revision })
    const saved = await response.json().catch(() => null)
    if (session !== current) return
    closeComposer()
    void refreshSavedTemplate(saved)
  } catch (error) {
    if (session === current) {
      showError($('#send-error'), error)
      if (error.status === 409) void loadLibrary()
    }
  } finally {
    if (session === current) {
      sending = false
      updateComposer()
    }
  }
}

function copyTemplate(item) {
  $('#message').value = item.message
  $('#message').dispatchEvent(new Event('input', { bubbles: true }))
  $('#message').focus()
  $('#message').scrollTop = 0
}

async function openPicker(templates, keepSearch = false) {
  const version = ++pickerVersion
  const dialog = $('#library-picker')
  const search = $('#picker-search')
  const list = $('#picker-list')
  $('#picker-title').textContent = templates ? tr('chooseTemplate') : tr('insertPlaceholder')
  dialog.dataset.kind = templates ? 'templates' : 'placeholders'
  if (!keepSearch) search.value = ''
  search.oninput = null
  list.textContent = tr('loading')
  dialog.showModal()
  search.focus()
  const active = () => version === pickerVersion && dialog.open && $('#composer').open
  try {
    const data = await (await request(templates ? '/api/templates' : placeholderPath())).json()
    if (!active()) return
    const sections = templates ? [['', data]] : [[tr('automatic'), data.automatic], [tr('custom'), data.custom]]
    search.oninput = () => {
      const query = normalizeTargetSearch(search.value)
      list.replaceChildren()
      for (const [title, items] of sections) {
        const matches = items.filter(item => matchesEntry(item, query))
        if (!matches.length) continue
        if (title) list.append(element('h3', title))
        for (const item of matches) {
          const label = templates ? item.name : '{' + item.name + '}'
          const button = element('button', '')
          button.append(element('strong', label), element('small', item.message ?? item.value ?? item.description + ' · ' + item.example))
          const alias = matchingAlias(item, query)
          if (alias) button.append(element('small', tr('reservedAliasEquivalence', { alias: '{' + alias + '}', canonical: label }), 'history-error'))
          button.onclick = async () => {
            if (templates && $('#message').value && !await askConfirmation(tr('replaceDraft'),
              tr('replaceDraftText', { name: label }), tr('replace'))) return
            if (!active()) return
            dialog.close()
            if (templates) copyTemplate(item)
            else insertMessageText(label)
          }
          list.append(button)
        }
      }
      if (!list.childElementCount) list.textContent = templates && !data.length
        ? tr('noSavedMessagesYetUseSaveAs') : tr('noResults')
    }
    search.oninput()
  } catch (error) {
    if (active()) showError(list, error)
  }
}

function renderMessagePreview() {
  const version = ++previewVersion
  clearTimeout(previewTimer)
  const message = $('#message').value
  const locale = i18n.locale
  const destination = previewDestination()
  if (previewMessage !== message || previewLocale !== locale || previewTo !== destination) {
    resetMessagePreview()
    if ($('#composer').open && typeof updateComposer === 'function') updateComposer(true)
  }
  const content = $('#preview-content')
  const label = $('#preview-label')
  const select = $('#preview-to')
  const error = $('#preview-error')
  content.replaceChildren()
  error.hidden = true
  $('#message-preview').hidden = !message.trim()
  const personalized = hasPlaceholders(message)
  if (!personalized && message.trim()) {
    previewRevisions = {}
    previewMessage = message
    previewLocale = locale
    previewTo = destination
  }
  label.textContent = tr('preview')
  const channel = targetChannel
  const recipients = batchDraft?.targets ?? channel?.recipients
  select.hidden = !(recipients?.length > 1)
  if (!message.trim()) return
  if (!personalized) appendWhatsAppFormat(content, message)
  if (!personalized && !batchDraft && !channel) return
  const current = () => version === previewVersion && $('#composer').open
  if (personalized) label.textContent = tr('fillingIn')
  previewTimer = setTimeout(async () => {
    if (!current()) return
    try {
      let targets = batchDraft?.targets
      if (channel) {
        const detail = channel.recipients ? channel : await channelRequest('/' + channel.id)
        if (!current()) return
        if (detail.version !== channel.version) throw new Error(tr('theRecipientsChangedCloseAndReviewThe'))
        targets = detail.recipients
        channel.recipients = targets
      }
      let to = targets?.[0] ?? groupId ?? selectedPhone ?? (typedRecipient() || undefined)
      if (targets?.length > 1) {
        if (select.length !== targets.length || targets.some((to, i) => select.options[i].value !== to)) {
          const names = historyNames()
          const previous = select.value
          select.replaceChildren(...targets.map(recipient => new Option(destinationLabel({ recipient }, names), recipient)))
          if (targets.includes(previous)) select.value = previous
        }
        select.hidden = false
        to = select.value
      }
      if (!personalized) return
      const result = await (await request('/api/messages/preview', 'POST', { message, to, locale, timeZone: browserZone() })).json()
      const actualTo = to ?? ''
      if (!current() || $('#message').value !== message || i18n.locale !== locale ||
          previewDestination() !== actualTo) return
      previewRevisions = result.placeholderRevisions ?? {}
      previewMessage = message
      previewLocale = locale
      previewTo = actualTo
      label.textContent = (to ? tr('preview') : tr('exampleJoOSilva')) + ' · ' + i18n.number(result.length) + ' / ' + i18n.number(messageLimit)
      appendWhatsAppFormat(content, result.message)
      if (typeof updateComposer === 'function') updateComposer(true)
    } catch (reason) {
      if (!current()) return
      resetMessagePreview()
      label.textContent = tr('preview')
      showError(error, reason)
      const retry = element('button', tr('refresh'), 'plain')
      retry.type = 'button'
      retry.onclick = renderMessagePreview
      error.append(' ', retry)
      if (typeof updateComposer === 'function') updateComposer(true)
    }
  }, 300)
}
