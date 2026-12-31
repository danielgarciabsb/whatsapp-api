// Copyright (c) 2026 https://github.com/danielgarciabsb
(() => {
  'use strict'
  const t = i18n.chatText
  function el(tag, className, text) {
    const node = document.createElement(tag)
    if (className) node.className = className
    if (text !== undefined && text !== null) node.textContent = text
    return node
  }
  // Partilhar os formatadores entre linhas e reconstruí-los ao abrir ou mudar de idioma.
  let dates
  function configureDates() {
    const timeZone = panelTime.zone()
    const format = options => new Intl.DateTimeFormat(i18n.locale, { timeZone, ...options }).format
    dates = {
      day: new Intl.DateTimeFormat('en', { timeZone, year: 'numeric', month: 'numeric', day: 'numeric' }).format,
      year: format({ year: 'numeric' }),
      clock: format({ hour: '2-digit', minute: '2-digit' }),
      message: format({ hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }),
      short: format({ day: '2-digit', month: '2-digit' }),
      today: format({ weekday: 'long', day: 'numeric', month: 'long' }),
      recent: format({ weekday: 'short', day: 'numeric', month: 'short' }),
      older: format({ weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }),
      full: format({ dateStyle: 'medium', timeStyle: 'short' })
    }
  }
  function formatTime(ts, message = false) {
    if (message) return dates.message(ts)
    return dates.day(ts) === dates.day(Date.now()) ? dates.clock(ts) : dates.short(ts)
  }
  function dayLabel(ts) {
    const now = Date.now()
    if (dates.day(ts) === dates.day(now)) return dates.today(ts)
    return dates.year(ts) === dates.year(now) ? dates.recent(ts) : dates.older(ts)
  }
  function formatDateTime(timestamp) {
    return dates.full(timestamp)
  }
  function mediaLabel(type) { return t(type) || t('document') }
  function isViewOnce(message) {
    return ['view_once', 'view_once_opened', 'view_once_unavailable'].includes(message.mediaStatus)
  }
  function conversationName({ jid, name, fallbackName }) {
    return fallbackName ? t('group') + ' ' + jid.split('@')[0] : name || jid
  }
  function previewText(conv) {
    const body = conv.lastText || (conv.lastType !== 'text' ? mediaLabel(conv.lastType) : '')
    return body && (conv.lastFromMe ? t('you') : '') + body
  }
  function initials(name) {
    const parts = String(name || '').trim().split(/\s+/).filter(Boolean)
    return (parts.length > 1 ? parts[0][0] + parts[parts.length - 1][0] : (parts[0] || '?').slice(0, 2)).toUpperCase()
  }
  function hueFor(text) {
    let sum = 0
    for (const char of String(text)) sum = (sum * 31 + char.codePointAt(0)) % 360
    return sum
  }
  function colorFor(text) {
    return `hsl(${hueFor(text)} 42% 38%)`
  }
  const phoneRegions = { pt: 'PT', en: 'US', es: 'ES', fr: 'FR', de: 'DE', it: 'IT', nl: 'NL' }
  function defaultPhoneCountry() {
    const lib = globalThis.libphonenumber
    const tags = navigator.languages?.length ? navigator.languages : [navigator.language]
    for (const tag of tags) {
      try {
        const region = new Intl.Locale(tag).region?.toUpperCase()
        if (region && (!lib || !lib.isSupportedCountry || lib.isSupportedCountry(region))) return region
      } catch {}
    }
    const language = String(tags[0] || '').split('-')[0].toLowerCase()
    const region = phoneRegions[language]
    return region && (!lib || !lib.isSupportedCountry || lib.isSupportedCountry(region)) ? region : 'US'
  }
  function resolvePhone(raw) {
    const typed = String(raw).replace(/\D/g, '')
    if (!typed) return { digits: '', international: '' }
    const explicit = String(raw).trim().startsWith('+') || typed.startsWith('00')
    const digits = typed.startsWith('00') ? typed.slice(2) : typed
    if (!digits) return { digits, international: '' }
    const lib = globalThis.libphonenumber
    if (explicit) {
      const parsed = lib?.parsePhoneNumberFromString?.('+' + digits)
      return { digits, international: parsed?.number ? parsed.number.slice(1) : digits }
    }
    const country = defaultPhoneCountry()
    const national = lib?.parsePhoneNumberFromString?.(digits, country)
    if (national?.isPossible()) return { digits, international: national.number.slice(1) }
    const international = lib?.parsePhoneNumberFromString?.('+' + digits)
    if (international?.isPossible()) return { digits, international: international.number.slice(1) }
    if (!digits.startsWith('0')) {
      try {
        const code = lib?.getCountryCallingCode?.(country)
        const candidate = code ? code + digits : digits
        if (candidate.length <= 15) return { digits, international: candidate }
      } catch {}
    }
    return { digits, international: '' }
  }
  function appendFormatted(container, text, mentions = [], mentionNode) {
    const source = String(text ?? '')
    const pattern = /```([\s\S]*?)```|(https?:\/\/[^\s<]+)|(\*[^*\n]+\*)|(_[^_\n]+_)|(~[^~\n]+~)/g
    let mentionIndex = 0
    function appendText(target, start, end) {
      while (mentions[mentionIndex]?.start < end) {
        const mention = mentions[mentionIndex++]
        if (mention.start < start || mention.end > end) continue
        target.append(source.slice(start, mention.start), mentionNode(mention))
        start = mention.end
      }
      if (start < end) target.append(source.slice(start, end))
    }

    let last = 0
    let match
    while ((match = pattern.exec(source))) {
      appendText(container, last, match.index)
      if (match[1] !== undefined) {
        const code = el('code')
        appendText(code, match.index + 3, pattern.lastIndex - 3)
        container.append(code)
      }
      else if (match[2]) {
        const link = el('a', '', match[2])
        link.href = match[2]
        link.target = '_blank'
        link.rel = 'noopener noreferrer'
        container.append(link)
      } else {
        const formatted = el(match[3] ? 'strong' : match[4] ? 'em' : 's')
        appendText(formatted, match.index + 1, pattern.lastIndex - 1)
        container.append(formatted)
      }
      last = pattern.lastIndex
    }
    appendText(container, last, source.length)
  }

  let root, shell, listEl, searchEl, conversationHead, headTitle, headSub, historyEl, emptyEl, composerEl, textarea, sendBtn, hintEl, quoteEl, quoteText, backBtn
  let archiveEntry, archiveBack, showingArchived = false
  let conversationEl, headAvatar, profileToggle, profileEl, profileClose, profileAvatar, profileName, profileDetail, profilePresence, sendBlockedNotice
  let profileCopyButton, profileCopyStatus
  let photoDialog, viewOnceDialog, viewOnceTarget, profileFields, profileShortcuts, profileHistoryDialog
  let profileChatButton, profileChatStatus, deleteConversationDialog, blockContactDialog
  let conversationMenu, conversationMenuButton, conversationMenuState
  let listMenu, listMenuState, listNotice, clearDialog, clearRequest, chatFavorites
  let messageDataPanel, messageDataTarget
  let photoTrigger
  let profileRequest, profileData, profileHistoryRequest
  let messageMenu, messageMenuTrigger, messageDialog, messageDialogTarget
  let selectionBar, messageSelection
  let emojiBtn, emojiPanel, composerEmojiPicker, attachBtn, fileInput, attachmentEl, attachmentImg, attachmentName, attachmentMeta, removeAttachmentBtn
  let newBtn, refreshBtn, newBackdrop, newDialog, newClose, newSearch, newResults, newHint
  let navigate = () => {}, opened = false, sessionId = null, online = false, waStatus = 'connecting'
  let conversations = [], currentJid = null, currentConversation = null, messages = [], nextCursor = null, listError = null
  let profileParticipant = null
  let pollTimer = null, pollBusy = false, pollAgain = false, continueStream = false, streamAbort = null, activationAsked = false, generation = 0
  let activationRetryTimer
  let listSeq = 0, messageSeq = 0, eventTimer = null, searchTimer = null, convLoadedFor = null
  let listLoad
  let directory, openingContact
  let latestPageStart = null, latestLoad, olderLoad, reading, openingRead = false
  let historyState = 'idle', latestReady = false, historyError, switchTimer, pendingHeadPhoto
  let oldestPage, historyImported = false, historyUpdates = false
  let sending = null, blockedKey = null, attemptKey = null, quoteTarget = null, typing = false, typingTimer = null
  let remoteActivity = null, remoteActivityTimer = null, remoteOnline = false, remoteLastSeen = null, remotePresenceKnown = false
  let presenceRenewTimer
  let followBottom = true
  let attachment = null, emojiOpen = false, newTargets = null, newLoading = false, newError = ''
  let newConversationRequest, newStarting = false
  let emoticonReplacement = null
  let autoLoadMedia = false
  let retainBlockedDraft = false
  const pendingMessageActions = new Set()
  const blockedDrafts = new Map()
  const expandedMessages = new Set()
  const reactionChoices = ['👍', '❤️', '😂', '😮', '😢', '🙌']
  const chatVisible = /^(?![\s\S]*[\u0000\p{Cs}])[\s\S]*[^\s\p{Cc}\p{Cf}\p{M}\p{Default_Ignorable_Code_Point}\u2800]/u
  const emoticonBoundary = /(?:[\s([{]|\p{Extended_Pictographic}(?:\uFE0F|\p{Emoji_Modifier}|[\u{E0020}-\u{E007E}]+\u{E007F})?|\p{Regional_Indicator}{2}|[0-9#*]\uFE0F?\u20E3)$/u
  const emoticonShortcuts = Object.entries({
    ':)': '🙂', ':-)': '🙂', ':(': '🙁', ':-(': '🙁',
    ';)': '😉', ';-)': '😉', ':D': '😄', ':-D': '😄', ':-d': '😄',
    ':P': '😛', ':-P': '😛', ':-p': '😛', ':O': '😮', ':-o': '😮',
    ':\\': '😕', ':-\\': '😕', ':-*': '😘', ':-|': '😐', ":'(": '😢',
    '^_^': '😊', '>_<': '😣', '8)': '😎', '<3': '❤️',
    '(y)': '👍', '(Y)': '👍', '(n)': '👎', '(N)': '👎'
  })
  let mediaRequests = new AbortController()
  const mediaUrls = new Map()
  const mediaLoading = new Map()
  const mediaErrors = new Map()
  const quoteThumbnails = new Map()
  const quoteThumbnailObserver = new IntersectionObserver(entries => {
    for (const { target, isIntersecting } of entries) {
      if (!isIntersecting) continue
      quoteThumbnailObserver.unobserve(target)
      if (target.isConnected) void showQuoteThumbnail(target)
    }
  })
  const mediaObserver = new IntersectionObserver(entries => {
    for (const { target, isIntersecting } of entries) {
      if (!isIntersecting || !target.isConnected) continue
      mediaObserver.unobserve(target)
      target.click()
    }
  })
  const { avatars, avatarObserver, setAvatar, avatarKey, avatarImage, clearAvatars } =
    createAvatarLoader(() => sessionId, () => online, handleSessionChanged)

  function createAvatarLoader(getSession, isOnline, onSessionChanged) {
    const avatars = new Map()
    const avatarMaxAge = 60 * 60 * 1000
    const missingAvatarMaxAge = 5 * 60 * 1000
    let avatarRetryAt = 0
    let avatarRequests = new AbortController()
    const avatarObserver = new IntersectionObserver(entries => {
      for (const { target, isIntersecting } of entries) {
        if (!isIntersecting) continue
        avatarObserver.unobserve(target)
        if (target.isConnected) void showAvatar(target)
      }
    })

    function avatarKey(jid, fullSize, group = '', mention = '') {
      return JSON.stringify([jid, fullSize, group, mention])
    }

    function avatarImage(url) {
      const image = el('img', 'chat-avatar-image')
      image.alt = ''
      image.src = url
      return image
    }

    function showInitials(avatar) {
      if (avatar.firstElementChild || avatar.textContent !== avatar.dataset.initials) avatar.textContent = avatar.dataset.initials
      avatar.setAttribute('aria-hidden', 'true')
      if (avatar === profileAvatar) avatar.disabled = true
    }

    function setAvatar(avatar, name, jid, kind, group = '', mention = '') {
      const fullSize = avatar === profileAvatar
      const cached = jid && avatars.get(avatarKey(jid, fullSize, group, mention))
      const fresh = cached && !cached.pending && cached.expires > Date.now()
      avatar.dataset.initials = initials(name)
      if (fresh && cached.url && avatar.firstElementChild?.src === cached.url) return
      avatarObserver.unobserve(avatar)
      if (!cached?.url || fullSize) showInitials(avatar)
      else if (avatar.firstElementChild?.src !== cached.url) {
        const image = avatar === headAvatar && pendingHeadPhoto?.src === cached.url
          ? pendingHeadPhoto : avatarImage(cached.url)
        image.onerror = () => { if (image.parentNode === avatar) showInitials(avatar) }
        avatar.setAttribute('aria-hidden', 'true')
        avatar.replaceChildren(image)
      }
      avatar.classList.toggle('is-group', kind === 'group')
      avatar.style.background = jid && kind !== 'group' ? colorFor(jid) : ''
      avatar.dataset.jid = jid || ''
      avatar.dataset.group = group
      avatar.dataset.mention = mention
      if (jid && getSession() && (fullSize || !fresh)) avatarObserver.observe(avatar)
    }

    async function showAvatar(avatar) {
      const { jid, group, mention } = avatar.dataset
      const { signal } = avatarRequests
      if (!getSession() || !jid) return
      const isCurrent = () => !signal.aborted && avatar.isConnected && avatar.dataset.jid === jid &&
        avatar.dataset.group === group && avatar.dataset.mention === mention
      let url = avatar === profileAvatar ? await avatarUrl(jid, true, signal, group, mention) : null
      if (!isCurrent()) return
      url ||= await avatarUrl(jid, false, signal, group, mention)
      if (!isCurrent() || avatar.firstElementChild?.src === url) return
      if (!url) {
        showInitials(avatar)
        return
      }
      const image = avatarImage(url)
      image.onload = () => {
        if (!isCurrent()) return
        avatar.replaceChildren(image)
        if (avatar === profileAvatar) {
          avatar.disabled = false
          avatar.removeAttribute('aria-hidden')
        }
      }
    }

    async function avatarUrl(jid, fullSize, signal, group, mention) {
      const key = avatarKey(jid, fullSize, group, mention)
      let entry = avatars.get(key)
      if (!entry || entry.expires <= Date.now()) {
        if (signal.aborted) return null
        if (!isOnline() || Date.now() < avatarRetryAt) return entry?.url ?? null
        entry = { expires: Infinity, url: entry?.url ?? null }
        entry.pending = fetchAvatar(jid, fullSize, getSession(), signal, group, mention).then(({ blob, maxAge }) => {
          if (signal.aborted) return
          if (blob !== undefined) {
            if (entry.url) URL.revokeObjectURL(entry.url)
            entry.url = blob ? URL.createObjectURL(blob) : null
          }
          entry.expires = Date.now() + maxAge
          entry.pending = null
        })
        avatars.set(key, entry)
      }
      await entry.pending
      return entry.url
    }

    async function fetchAvatar(jid, fullSize, session, signal, group, mention) {
      try {
        const endpoint = '/api/chat/conversations/' + encodeURIComponent(jid) + '/avatar'
        const query = new URLSearchParams(mention)
        if (fullSize) query.set('size', 'full')
        if (group) query.set('group', group)
        const response = await panelFetch(query.size ? endpoint + '?' + query : endpoint, {
          headers: { 'X-WhatsApp-Session': session }, signal
        })
        if (response.headers.get('X-Session-Changed')) {
          if (!signal.aborted) onSessionChanged()
          return { maxAge: 30000 }
        }
        if (response.ok) {
          const age = Number(response.headers.get('Age')) || 0
          const servedAt = Date.parse(response.headers.get('Date'))
          const elapsed = Math.max(age * 1000, Date.now() - (Number.isFinite(servedAt) ? servedAt : Date.now()))
          return { blob: await response.blob(), maxAge: Math.max(0, avatarMaxAge - elapsed) }
        }
        if (response.status === 404) return { blob: null, maxAge: missingAvatarMaxAge }
        if (response.status === 429 && !signal.aborted) {
          const seconds = Number(response.headers.get('Retry-After'))
          avatarRetryAt = Math.max(avatarRetryAt, Date.now() + (seconds > 0 ? seconds : 60) * 1000)
          return { maxAge: avatarRetryAt - Date.now() }
        }
      } catch {}
      return { maxAge: 30000 }
    }

    function clearAvatars() {
      avatarObserver.disconnect()
      avatarRequests.abort()
      avatarRequests = new AbortController()
      avatarRetryAt = 0
      for (const { url } of avatars.values()) { if (url) URL.revokeObjectURL(url) }
      avatars.clear()
    }

    return { avatars, avatarObserver, setAvatar, avatarKey, avatarImage, clearAvatars }
  }

  function build() {
    root.innerHTML = `
      <div class="chat-shell" data-mobile-view="list">
        <aside class="chat-sidebar" aria-labelledby="chat-heading">
          <div class="chat-sidebar-head">
            <button type="button" class="chat-icon-button chat-archive-back" hidden><svg aria-hidden="true"><use href="#chevron-left"/></svg></button>
            <h1 id="chat-heading"></h1>
            <div class="chat-sidebar-actions">
              <button type="button" class="chat-icon-button chat-refresh"><svg aria-hidden="true"><use href="#refresh"/></svg></button>
              <button type="button" class="chat-icon-button chat-new"><svg aria-hidden="true"><use href="#pencil"/></svg></button>
            </div>
          </div>
          <div class="chat-search">
            <svg aria-hidden="true"><use href="#search"/></svg>
            <input type="search" autocomplete="off" maxlength="200">
          </div>
          <button type="button" class="chat-archive-entry" hidden>
            <svg aria-hidden="true"><use href="#archive-chat"/></svg><span></span><span class="chat-archive-count"></span>
          </button>
          <p class="chat-list-notice" role="alert"></p>
          <div class="chat-list"></div>
        </aside>
        <section class="chat-conversation">
          <header class="chat-conversation-head" hidden>
            <button type="button" class="chat-back"><svg aria-hidden="true"><use href="#chevron-left"/></svg></button>
            <h2 class="chat-conversation-heading">
              <button type="button" class="chat-profile-toggle" aria-expanded="false" aria-controls="chat-contact-profile" aria-labelledby="chat-contact-name" disabled>
                <span class="chat-avatar" aria-hidden="true">?</span>
                <span class="chat-conversation-title"><span id="chat-contact-name" dir="auto"></span><span class="chat-conversation-subtitle" aria-live="polite"></span></span>
              </button>
            </h2>
            <button type="button" class="chat-icon-button chat-conversation-menu-toggle" aria-expanded="false" aria-controls="chat-conversation-menu"><svg aria-hidden="true"><use href="#chat-more"/></svg></button>
          </header>
          <div class="chat-history" role="log" aria-live="polite" tabindex="0"></div>
          <div class="chat-empty"></div>
          <div class="chat-selection-bar" hidden>
            <button type="button" class="chat-icon-button" data-selection="cancel"><svg aria-hidden="true"><use href="#x"/></svg></button>
            <span class="chat-selection-count" role="status"></span>
            <button type="button" class="chat-icon-button" data-selection="deleteMessage"><svg aria-hidden="true"><use href="#trash"/></svg></button>
            <button type="button" class="chat-icon-button" data-selection="forward"><svg aria-hidden="true"><use href="#forward-icon"/></svg></button>
          </div>
          <div class="chat-composer" hidden>
            <div class="chat-composer-previews">
              <div class="chat-quote-preview" hidden>
                <span><strong></strong> <span></span></span>
                <button type="button"><svg viewBox="0 0 24 24" aria-hidden="true"><use href="#x"/></svg></button>
              </div>
              <div class="chat-attachment-preview" hidden>
                <img alt="">
                <div class="chat-attachment-info"><strong></strong><small></small></div>
                <button type="button" class="chat-attachment-remove"><svg aria-hidden="true"><use href="#x"/></svg></button>
              </div>
            </div>
            <div class="chat-composer-row">
              <div class="chat-emoji-panel" hidden></div>
              <button type="button" class="chat-tool chat-emoji-toggle" aria-expanded="false">
                <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M8.5 14.5a4.5 4.5 0 0 0 7 0M9 9.5h.01M15 9.5h.01"/></svg>
              </button>
              <button type="button" class="chat-tool chat-attach">
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m21 11.5-8.6 8.6a6 6 0 0 1-8.5-8.5l9.2-9.2a4 4 0 0 1 5.7 5.7l-9.2 9.2a2 2 0 0 1-2.9-2.9l8.3-8.3"/></svg>
              </button>
              <input type="file" class="chat-file" accept="image/jpeg,image/png,image/webp" hidden>
              <textarea rows="1" maxlength="4096" aria-label=""></textarea>
              <button type="button" class="chat-send"><svg aria-hidden="true"><use href="#send-icon"/></svg></button>
            </div>
            <p class="chat-send-blocked" role="status"></p>
            <p class="chat-composer-hint" role="status"></p>
          </div>
        </section>
        <section class="chat-profile" id="chat-contact-profile" aria-labelledby="chat-profile-heading" hidden>
          <header class="chat-profile-head">
            <h2 id="chat-profile-heading"></h2>
            <button type="button" class="chat-profile-close"><svg viewBox="0 0 24 24" aria-hidden="true"><use href="#x"/></svg></button>
          </header>
          <div class="chat-profile-content" tabindex="0">
            <div class="chat-profile-identity">
              <button type="button" class="chat-avatar" aria-hidden="true" aria-haspopup="dialog" disabled></button>
              <div>
                <h3 dir="auto"></h3>
                <div class="chat-profile-phone">
                  <p><bdi></bdi></p>
                  <button type="button" class="chat-profile-copy" hidden><svg aria-hidden="true"><use href="#copy"/></svg></button>
                </div>
                <p class="chat-profile-presence" hidden></p>
                <p class="chat-profile-copy-status" role="status"></p>
              </div>
            </div>
            <div class="chat-profile-action" hidden>
              <button type="button"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M21 11a9 9 0 0 1-13 8l-5 2 1.6-5A9 9 0 1 1 21 11ZM8 10h8m-8 4h5"/></svg><span></span></button>
              <p role="status"></p>
            </div>
            <div class="chat-profile-shortcuts" hidden>
              <button type="button" data-filter="photos"><svg aria-hidden="true"><use href="#chat-photos"/></svg><span></span></button>
              <button type="button" data-filter="files"><svg aria-hidden="true"><use href="#chat-files"/></svg><span></span></button>
              <button type="button" data-filter="favorites"><svg aria-hidden="true"><use href="#star"/></svg><span></span></button>
            </div>
            <div class="chat-profile-fields"></div>
          </div>
        </section>
        <section class="chat-message-data" role="dialog" aria-labelledby="chat-message-data-title" hidden>
          <header class="chat-message-data-head">
            <h2 id="chat-message-data-title"></h2>
            <button type="button" class="chat-message-data-close"><svg aria-hidden="true"><use href="#x"/></svg></button>
          </header>
          <div class="chat-message-data-content">
            <div class="chat-message-data-preview"></div>
            <div class="chat-message-receipts"></div>
            <p class="chat-message-dialog-status" role="status"></p>
          </div>
        </section>
        <div class="chat-message-menu chat-conversation-menu" id="chat-conversation-menu" role="group" popover="manual"></div>
        <div class="chat-message-menu chat-conversation-menu chat-list-menu" id="chat-list-menu" role="group" popover="manual"></div>
        <dialog class="chat-message-dialog chat-clear-dialog" aria-labelledby="chat-clear-title" aria-describedby="chat-clear-help">
          <h2 id="chat-clear-title"></h2>
          <bdi></bdi>
          <p id="chat-clear-help"></p>
          <p class="chat-message-dialog-status is-error" role="status"></p>
          <div class="chat-message-dialog-actions">
            <button type="button" class="chat-message-dialog-close" autofocus></button>
            <button type="button" class="chat-message-confirm is-danger"></button>
          </div>
        </dialog>
        <dialog class="chat-photo-dialog">
          <button type="button" class="chat-photo-close" autofocus><svg viewBox="0 0 24 24" aria-hidden="true"><use href="#x"/></svg></button>
          <img alt="">
        </dialog>
        <dialog class="chat-photo-dialog chat-view-once-dialog">
          <button type="button" class="chat-photo-close" autofocus><svg viewBox="0 0 24 24" aria-hidden="true"><use href="#x"/></svg></button>
          <div class="chat-view-once-content"></div>
        </dialog>
        <dialog class="chat-message-dialog chat-profile-history" aria-labelledby="chat-profile-history-title">
          <header>
            <h2 id="chat-profile-history-title"></h2>
            <button type="button" class="chat-profile-history-close" autofocus><svg aria-hidden="true"><use href="#x"/></svg></button>
          </header>
          <div class="chat-profile-history-body" tabindex="0">
            <div class="chat-profile-history-results"></div>
            <p class="chat-message-dialog-status" role="status"></p>
            <button type="button" class="chat-profile-history-more" hidden></button>
          </div>
        </dialog>
        <div class="chat-message-menu" id="chat-message-menu" role="group" popover="auto"></div>
        <dialog class="chat-message-dialog" id="chat-message-dialog" aria-labelledby="chat-message-dialog-title">
          <header><h2 id="chat-message-dialog-title"></h2><button type="button" class="chat-message-dialog-close"></button></header>
          <div class="chat-message-dialog-body"></div>
          <p class="chat-message-dialog-status" role="status"></p>
        </dialog>
        <dialog class="chat-message-dialog chat-delete-dialog" aria-labelledby="chat-delete-dialog-title" aria-describedby="chat-delete-dialog-text">
          <header><h2 id="chat-delete-dialog-title"></h2><button type="button" class="chat-message-dialog-close" autofocus></button></header>
          <div class="chat-message-dialog-body">
            <p id="chat-delete-dialog-text"></p>
            <div class="chat-message-dialog-actions"><button type="button" class="chat-message-confirm is-danger"></button></div>
          </div>
          <p class="chat-message-dialog-status is-error" role="status"></p>
        </dialog>
        <dialog class="chat-message-dialog chat-block-dialog" aria-labelledby="chat-block-dialog-title" aria-describedby="chat-block-dialog-contact chat-block-dialog-help">
          <header>
            <span class="chat-block-dialog-icon" aria-hidden="true"><svg><use href="#blocked-icon"/></svg></span>
            <div>
              <h2 id="chat-block-dialog-title"></h2>
              <p id="chat-block-dialog-contact"><bdi></bdi></p>
            </div>
          </header>
          <p id="chat-block-dialog-help" hidden></p>
          <form method="dialog" class="chat-message-dialog-actions">
            <button value="cancel" dir="auto" autofocus></button>
            <button value="confirm" dir="auto"></button>
          </form>
        </dialog>
        <div class="chat-new-backdrop" hidden>
          <section class="chat-new-dialog" role="dialog" aria-modal="true" aria-labelledby="chat-new-title">
            <header><h2 id="chat-new-title"></h2><button type="button" class="chat-new-close"></button></header>
            <div class="chat-new-search"><input type="search" autocomplete="off" maxlength="120"></div>
            <div class="chat-new-results" role="listbox"></div>
            <p class="chat-new-hint" role="status"></p>
          </section>
        </div>
      </div>`
    shell = root.querySelector('.chat-shell')
    listEl = root.querySelector('.chat-list')
    conversationEl = root.querySelector('.chat-conversation')
    searchEl = root.querySelector('.chat-search input')
    archiveEntry = root.querySelector('.chat-archive-entry')
    archiveBack = root.querySelector('.chat-archive-back')
    archiveEntry.onclick = () => showArchive(true)
    archiveBack.onclick = () => showArchive(false)
    profileToggle = root.querySelector('.chat-profile-toggle')
    headAvatar = profileToggle.querySelector('.chat-avatar')
    conversationHead = root.querySelector('.chat-conversation-head')
    headTitle = root.querySelector('#chat-contact-name')
    headSub = root.querySelector('.chat-conversation-subtitle')
    profileEl = root.querySelector('#chat-contact-profile')
    profileClose = profileEl.querySelector('.chat-profile-close')
    profileAvatar = profileEl.querySelector('.chat-avatar')
    profileName = profileEl.querySelector('h3')
    profileDetail = profileEl.querySelector('bdi')
    profileCopyButton = profileEl.querySelector('.chat-profile-copy')
    profileCopyStatus = profileEl.querySelector('.chat-profile-copy-status')
    profileCopyButton.onclick = copyProfilePhone
    profilePresence = profileEl.querySelector('.chat-profile-presence')
    profileFields = profileEl.querySelector('.chat-profile-fields')
    profileChatButton = profileEl.querySelector('.chat-profile-action button')
    profileChatStatus = profileEl.querySelector('.chat-profile-action p')
    profileChatButton.onclick = () => openProfileConversation()
    conversationMenuButton = conversationHead.querySelector('.chat-conversation-menu-toggle')
    conversationMenu = root.querySelector('#chat-conversation-menu')
    conversationMenuButton.onclick = toggleConversationMenu
    listMenu = root.querySelector('#chat-list-menu')
    listNotice = root.querySelector('.chat-list-notice')
    clearDialog = root.querySelector('.chat-clear-dialog')
    clearDialog.querySelector('.chat-message-dialog-close').onclick = () => clearDialog.close()
    clearDialog.addEventListener('close', () => {
      if (clearDialog.open) return
      clearDialog.querySelector('.chat-message-confirm').onclick = null
      clearDialog.querySelector('bdi').textContent = ''
      clearRequest = null
    })
    closeDialogOnBackdropClick(clearDialog)
    listEl.addEventListener('scroll', () => closeListMenu())
    for (const menu of [listMenu, conversationMenu]) menu.addEventListener('keydown', event => {
      if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return
      const buttons = [...menu.querySelectorAll('button:not([hidden]):enabled')]
      const index = buttons.indexOf(document.activeElement)
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1
        : (index + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length
      event.preventDefault()
      buttons[next]?.focus({ preventScroll: true })
    })
    messageDataPanel = root.querySelector('.chat-message-data')
    messageDataPanel.querySelector('button').onclick = () => closeMessageData(true)
    deleteConversationDialog = root.querySelector('.chat-delete-dialog')
    deleteConversationDialog.querySelector('.chat-message-dialog-close').onclick = () => deleteConversationDialog.close()
    deleteConversationDialog.querySelector('.chat-message-confirm').onclick = deleteConversation
    closeDialogOnBackdropClick(deleteConversationDialog)
    blockContactDialog = root.querySelector('.chat-block-dialog')
    closeDialogOnBackdropClick(blockContactDialog)
    profileShortcuts = profileEl.querySelector('.chat-profile-shortcuts')
    for (const button of profileShortcuts.children) {
      button.setAttribute('aria-haspopup', 'dialog')
      button.onclick = () => openProfileHistory(profileData.jid ?? (profileParticipant || currentConversation).jid, button.dataset.filter)
    }
    profileHistoryDialog = root.querySelector('.chat-profile-history')
    profileHistoryDialog.querySelector('.chat-profile-history-close').onclick = () => profileHistoryDialog.close()
    closeDialogOnBackdropClick(profileHistoryDialog)
    profileHistoryDialog.addEventListener('close', () => {
      if (!profileHistoryDialog.open) profileHistoryRequest?.abort()
    })
    photoDialog = root.querySelector('.chat-photo-dialog')
    const photo = photoDialog.querySelector('img')
    profileAvatar.addEventListener('click', () => {
      const avatar = profileAvatar.querySelector('img')
      if (avatar) openPhoto(avatar, profileAvatar, 'profilePhoto', profileName.textContent)
    })
    photo.addEventListener('load', () => {
      photoDialog.style.setProperty('--chat-photo-ratio', photo.naturalWidth / photo.naturalHeight)
    })
    photoDialog.querySelector('button').addEventListener('click', () => photoDialog.close())
    closeDialogOnBackdropClick(photoDialog)
    photoDialog.addEventListener('close', () => {
      if (photoDialog.open) return
      photo.removeAttribute('src')
      if (opened && photoTrigger?.context === generation && photoTrigger.jid === currentJid) {
        const trigger = photoTrigger.element.isConnected ? photoTrigger.element : messagePhotoTrigger(photoTrigger.id)
        trigger?.focus({ preventScroll: true })
      }
      photoTrigger = null
    })
    viewOnceDialog = root.querySelector('.chat-view-once-dialog')
    viewOnceDialog.querySelector('button').addEventListener('click', () => viewOnceDialog.close())
    closeDialogOnBackdropClick(viewOnceDialog)
    viewOnceDialog.addEventListener('close', () => {
      if (viewOnceDialog.open) return
      const target = cleanupViewOnce()
      if (!target || !opened || target.context !== generation) return
      if (target.jid === currentJid) {
        renderMessages()
        historyEl.focus({ preventScroll: true })
      }
    })
    messageMenu = root.querySelector('#chat-message-menu')
    messageDialog = root.querySelector('#chat-message-dialog')
    messageDialog.querySelector('.chat-message-dialog-close').addEventListener('click', () => messageDialog.close())
    messageDialog.addEventListener('cancel', event => {
      if (messageDialogTarget?.busy) event.preventDefault()
    })
    messageDialog.addEventListener('close', () => {
      if (messageDialog.open || !messageDialogTarget) return
      const { id, selection, action } = messageDialogTarget
      messageDialogTarget = null
      const target = selection && messageSelection === selection
        ? selectionBar.querySelector('[data-selection="' + action + '"]:enabled') || selectionBar.querySelector('button')
        : messageTrigger(id) || historyEl
      target.focus({ preventScroll: true })
    })
    messageMenu.addEventListener('toggle', () => {
      if (!messageMenu.matches(':popover-open')) closeMessageMenu()
    })
    historyEl = root.querySelector('.chat-history')
    historyEl.addEventListener('scroll', () => {
      if (!historyEl) return
      followBottom = historyEl.scrollTop + historyEl.clientHeight >= historyEl.scrollHeight - 40
      if (messageMenu.matches(':popover-open')) positionMessageMenu()
    })
    emptyEl = root.querySelector('.chat-empty')
    selectionBar = root.querySelector('.chat-selection-bar')
    for (const button of selectionBar.querySelectorAll('button')) {
      button.onclick = () => {
        const action = button.dataset.selection
        if (action === 'cancel') endMessageSelection()
        else showMessageDialog(action, selectedMessages(), messageSelection)
      }
    }
    composerEl = root.querySelector('.chat-composer')
    textarea = root.querySelector('.chat-composer textarea')
    sendBtn = root.querySelector('.chat-send')
    hintEl = root.querySelector('.chat-composer-hint')
    sendBlockedNotice = root.querySelector('.chat-send-blocked')
    quoteEl = root.querySelector('.chat-quote-preview')
    quoteText = quoteEl.querySelector('span span')
    backBtn = root.querySelector('.chat-back')
    newBtn = root.querySelector('.chat-new')
    refreshBtn = root.querySelector('.chat-refresh')
    newBackdrop = root.querySelector('.chat-new-backdrop')
    newDialog = root.querySelector('.chat-new-dialog')
    newClose = root.querySelector('.chat-new-close')
    newSearch = root.querySelector('.chat-new-search input')
    newResults = root.querySelector('.chat-new-results')
    newHint = root.querySelector('.chat-new-hint')
    emojiBtn = root.querySelector('.chat-emoji-toggle')
    emojiPanel = root.querySelector('.chat-emoji-panel')
    composerEmojiPicker = setupEmojiPicker(emojiPanel, insertEmoji)
    attachBtn = root.querySelector('.chat-attach')
    fileInput = root.querySelector('.chat-file')
    attachmentEl = root.querySelector('.chat-attachment-preview')
    attachmentImg = attachmentEl.querySelector('img')
    attachmentName = attachmentEl.querySelector('strong')
    attachmentMeta = attachmentEl.querySelector('small')
    removeAttachmentBtn = attachmentEl.querySelector('.chat-attachment-remove')
    searchEl.addEventListener('input', () => { clearTimeout(searchTimer); searchTimer = setTimeout(() => { if (opened) void loadConversations() }, 150) })
    backBtn.addEventListener('click', () => { resetMessageActions(); setProfileOpen(false); shell.dataset.mobileView = 'list'; clearTimeout(presenceRenewTimer); closeEmojiPicker(); stopTyping() })
    profileToggle.addEventListener('click', () => setProfileOpen(profileEl.hidden || !!profileParticipant, true))
    profileClose.addEventListener('click', () => setProfileOpen(false, true))
    sendBtn.addEventListener('click', () => void sendMessage())
    newBtn.addEventListener('click', openNewConversation)
    newClose.addEventListener('click', () => closeNewConversation())
    refreshBtn.addEventListener('click', () => {
      directory = null
      if (online && !hasChatHistory() && !searchEl.value.trim() && !root._chatStatus?.syncing) void activateHistory()
      void refreshAll()
      refreshBtn.classList.add('is-spinning')
      setTimeout(() => refreshBtn.classList.remove('is-spinning'), 700)
    })
    newSearch.addEventListener('input', () => renderNewResults())
    newSearch.addEventListener('keydown', event => {
      if (event.key === 'Enter') { event.preventDefault(); newResults.querySelector('button:not([disabled])')?.click() }
    })
    newDialog.addEventListener('keydown', event => {
      if (event.key === 'Escape') { event.preventDefault(); closeNewConversation() }
      if (event.key !== 'Tab') return
      const focusable = [...newDialog.querySelectorAll('button:not([disabled]), input:not([disabled]), select:not([disabled]), [href], [tabindex]:not([tabindex="-1"])')]
        .filter(element => !element.hidden && element.offsetParent !== null)
      if (!focusable.length) return
      const first = focusable[0]
      const last = focusable.at(-1)
      if (event.shiftKey && (document.activeElement === first || !newDialog.contains(document.activeElement))) {
        event.preventDefault(); last.focus()
      } else if (!event.shiftKey && (document.activeElement === last || !newDialog.contains(document.activeElement))) {
        event.preventDefault(); first.focus()
      }
    })
    newBackdrop.addEventListener('pointerdown', event => { if (event.target === newBackdrop) closeNewConversation() })
    emojiBtn.addEventListener('click', toggleEmojiPicker)
    attachBtn.addEventListener('click', () => fileInput.click())
    fileInput.addEventListener('change', () => void handleFileSelected())
    removeAttachmentBtn.addEventListener('click', () => {
      if (blockedKey) { blockedKey = null; attemptKey = null; hintEl.textContent = ''; hintEl.classList.remove('is-error') }
      clearAttachment(true); updateComposer(); textarea.focus()
    })
    shell.addEventListener('pointerdown', event => {
      if (emojiOpen && !emojiPanel.contains(event.target) && !emojiBtn.contains(event.target)) closeEmojiPicker()
    })
    shell.addEventListener('keydown', event => {
      if (event.key !== 'Escape' || event.isComposing || newBackdrop.contains(event.target)) return
      if (messageDialog.open || photoDialog.open || profileHistoryDialog.open || deleteConversationDialog.open || blockContactDialog.open) return
      if (event.defaultPrevented) return
      if (messageMenu.matches(':popover-open')) { event.preventDefault(); closeMessageMenu(true) }
      else if (emojiOpen) { closeEmojiPicker(); emojiBtn.focus() }
      else if (!profileEl.hidden) { event.preventDefault(); setProfileOpen(false, true) }
      else if (messageDataTarget) { event.preventDefault(); closeMessageData(true) }
      else if (messageSelection) { event.preventDefault(); endMessageSelection() }
    })
    textarea.addEventListener('beforeinput', undoEmoticon)
    textarea.addEventListener('input', event => {
      emoticonReplacement = null
      if (event.inputType === 'insertText' && !event.isComposing) replaceEmoticon()
      if (blockedKey) { blockedKey = null; attemptKey = null; hintEl.textContent = ''; hintEl.classList.remove('is-error') }
      autoGrow()
      if (!sending) updateComposer()
      notifyTyping()
    })
    textarea.addEventListener('keydown', event => {
      if (/^(Arrow|Home$|End$|Page)/.test(event.key)) emoticonReplacement = null
      if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) { event.preventDefault(); void sendMessage() }
    })
    textarea.addEventListener('pointerdown', () => { emoticonReplacement = null })
    textarea.addEventListener('compositionstart', () => { emoticonReplacement = null })
    quoteEl.querySelector('button').addEventListener('click', () => {
      clearQuote()
      textarea.focus()
    })
    textarea.addEventListener('blur', () => {
      emoticonReplacement = null
      if (typing) stopTyping()
    })
    document.addEventListener('visibilitychange', onVisibility)
    document.addEventListener('localechange', onLocale)
    window.addEventListener('resize', positionMessageMenu)
    window.addEventListener('resize', positionConversationMenu)
    document.addEventListener('click', dismissConversationMenu, true)
    document.addEventListener('keydown', dismissConversationMenu, true)
  }

  function updateTexts() {
    root.querySelector('#chat-heading').textContent = showingArchived ? t('archivedChats') : tr('conversations')
    archiveEntry.querySelector('span').textContent = t('archivedChats')
    archiveBack.setAttribute('aria-label', t('back'))
    conversationEl.setAttribute('aria-label', t('member'))
    searchEl.placeholder = t('search')
    searchEl.setAttribute('aria-label', t('search'))
    if (backBtn) backBtn.setAttribute('aria-label', t('back'))
    profileToggle.title = t('profile')
    profileEl.querySelector('h2').textContent = t('profile')
    profileClose.setAttribute('aria-label', t('close'))
    profileClose.title = t('close')
    profileAvatar.setAttribute('aria-label', t('expandProfilePhoto'))
    profileCopyButton.title = t('copyPhone')
    profileCopyButton.setAttribute('aria-label', profileCopyButton.title)
    profileChatButton.querySelector('span').textContent = t('openContactConversation')
    conversationMenuButton.title = t('conversationActions')
    conversationMenuButton.setAttribute('aria-label', conversationMenuButton.title)
    conversationMenu.setAttribute('aria-label', conversationMenuButton.title)
    listMenu.setAttribute('aria-label', t('listMenu'))
    clearDialog.querySelector('h2').textContent = t('clearConversation')
    clearDialog.querySelector('#chat-clear-help').textContent = t('clearConversationPrompt')
    clearDialog.querySelector('.chat-message-confirm').textContent = t('clearConversation')
    clearDialog.querySelector('.chat-message-dialog-close').textContent = tr('cancel')
    messageDataPanel.querySelector('h2').textContent = t('messageData')
    messageDataPanel.querySelector('button').setAttribute('aria-label', t('close'))
    deleteConversationDialog.querySelector('h2').textContent = t('deleteConversation')
    deleteConversationDialog.querySelector('.chat-message-dialog-close').textContent = t('close')
    deleteConversationDialog.querySelector('.chat-message-confirm').textContent = t('deleteConversation')
    deleteConversationDialog.querySelector('#chat-delete-dialog-text').textContent = t('deleteConversationPrompt')
    photoDialog.setAttribute('aria-label', t(photoDialog.dataset.label || 'image'))
    photoDialog.querySelector('button').setAttribute('aria-label', t('close'))
    viewOnceDialog.setAttribute('aria-label', t(viewOnceDialog.dataset.label || 'viewOnce'))
    viewOnceDialog.querySelector('button').setAttribute('aria-label', t('close'))
    for (const button of profileShortcuts.children) button.querySelector('span').textContent = t(button.dataset.filter)
    profileHistoryDialog.querySelector('.chat-profile-history-close').setAttribute('aria-label', t('close'))
    profileHistoryDialog.querySelector('.chat-profile-history-more').textContent = t('older')
    messageMenu.setAttribute('aria-label', t('messageActions'))
    messageDialog.querySelector('.chat-message-dialog-close').textContent = t('close')
    for (const button of selectionBar.querySelectorAll('button')) {
      const action = button.dataset.selection
      button.title = action === 'cancel' ? tr('clearSelection') : t(action)
      button.setAttribute('aria-label', button.title)
    }
    if (textarea) { textarea.placeholder = t('composer'); textarea.setAttribute('aria-label', t('composer')) }
    if (sendBtn) sendBtn.setAttribute('aria-label', t('send'))
    if (newBtn) { newBtn.setAttribute('aria-label', t('newConversation')); newBtn.title = t('newConversation') }
    if (refreshBtn) { refreshBtn.setAttribute('aria-label', t('refresh')); refreshBtn.title = t('refresh') }
    if (newClose) newClose.setAttribute('aria-label', t('close'))
    if (newDialog) {
      newDialog.setAttribute('aria-label', t('newConversation'))
      newDialog.querySelector('h2').textContent = t('newConversation')
    }
    if (newSearch) { newSearch.placeholder = t('searchNew'); newSearch.setAttribute('aria-label', t('searchNew')) }
    if (newDialog && !newBackdrop.hidden) renderNewResults()
    if (emojiBtn) { emojiBtn.setAttribute('aria-label', t('emoji')); emojiBtn.title = t('emoji') }
    if (attachBtn) { attachBtn.setAttribute('aria-label', t('attach')); attachBtn.title = t('attach') }
    if (removeAttachmentBtn) removeAttachmentBtn.setAttribute('aria-label', t('removeImage'))
    if (emptyEl) emptyEl.textContent = currentJid ? '' : t('emptyChat')
    const cancelReply = quoteEl.querySelector('button')
    cancelReply.setAttribute('aria-label', t('cancelReply'))
    cancelReply.title = t('cancelReply')
    quoteEl.querySelector('strong').textContent = t('quoted') + ':'
    if (quoteTarget) quoteText.textContent = quoteTarget.text || mediaLabel(quoteTarget.type)
    if (attachment) renderAttachment()
    else if (textarea) { textarea.placeholder = t('composer'); textarea.setAttribute('aria-label', t('composer')) }
    if (emojiOpen) composerEmojiPicker.refresh()
    updateStatus()
  }

  function updateStatus() {
    const syncing = root?._chatStatus?.syncing && online
    const label = !online ? t('offline')
      : syncing ? t('syncing') : (waStatus === 'connected' ? (typeof i18n !== 'undefined' ? i18n.text('connected') : 'Conectado') : t('offline'))
    const header = document.querySelector('#status')
    if (header && opened) {
      header.hidden = false
      header.textContent = label
      header.classList.toggle('connected', online && !syncing)
    }
    updateComposer()
  }

  function updateComposer() {
    if (!sendBtn) return
    const blocked = currentConversation?.canSend === false
    const notice = blocked ? i18n.text('chatSendBlocked') : ''
    if (sendBlockedNotice.textContent !== notice) sendBlockedNotice.textContent = notice
    textarea.readOnly = attachBtn.disabled = emojiBtn.disabled = quoteEl.querySelector('button').disabled = !!sending
    sendBtn.disabled = !online || !currentJid || !!sending || blocked || !!blockedKey || (!textarea.value.trim() && !attachment)
    if (newBtn) newBtn.disabled = !online || !!sending
    updateMessageSelection()
  }

  function autoGrow() {
    textarea.style.height = 'auto'
    textarea.style.height = textarea.scrollHeight + (textarea.offsetHeight - textarea.clientHeight) + 'px'
  }

  function replaceEmoticon() {
    const { value, selectionStart: end, selectionEnd } = textarea
    if (end !== selectionEnd || /^[\p{L}\p{N}_]/u.test(value.slice(end, end + 2))) return
    for (const [shortcut, emoji] of emoticonShortcuts) {
      const start = end - shortcut.length
      if (!value.endsWith(shortcut, end) || (start > 0 && !emoticonBoundary.test(value.slice(0, start)))) continue
      textarea.setRangeText(emoji, start, end, 'end')
      emoticonReplacement = { shortcut, emoji, start }
      return
    }
  }

  function undoEmoticon(event) {
    if (!emoticonReplacement || event.inputType !== 'deleteContentBackward' || !event.cancelable || event.isComposing) return
    const { shortcut, emoji, start } = emoticonReplacement
    const end = start + emoji.length
    if (textarea.selectionStart !== end || textarea.selectionEnd !== end || textarea.value.slice(start, end) !== emoji) return
    event.preventDefault()
    textarea.setRangeText(shortcut, start, end, 'end')
    textarea.dispatchEvent(new Event('input', { bubbles: true }))
  }

  async function request(path, { method = 'GET', body, signal } = {}) {
    const context = generation, session = sessionId
    const headers = {}
    if (session) headers['X-WhatsApp-Session'] = session
    if (body !== undefined) headers['Content-Type'] = 'application/json'
    const timeout = AbortSignal.timeout(25000)
    const requestSignal = signal ? AbortSignal.any([signal, timeout]) : timeout
    let response
    try {
      response = await panelFetch(path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), signal: requestSignal })
    } catch (error) {
      if (signal?.aborted) throw error
      if (error?.name === 'TimeoutError' || error?.name === 'AbortError') throw new Error(i18n.text('couldNotReachTheServer'))
      throw error
    }
    signal?.throwIfAborted()
    if (response.status === 401) throw Object.assign(new Error(t('offline')), { status: 401 })
    if (response.headers.get('X-Session-Changed')) {
      if (context === generation && session === sessionId) handleSessionChanged()
      throw Object.assign(new Error(t('offline')), { status: 409 })
    }
    const data = await response.json().catch(() => ({}))
    if (!response.ok) {
      const error = new Error(i18n.error(data) || tr('couldNotCompleteTheRequest'))
      error.status = response.status
      error.errorKey = data.errorKey
      error.submission = data.submission
      throw error
    }
    return data
  }

  function clearMedia() {
    if (photoDialog.open) photoDialog.close()
    if (viewOnceDialog?.open) viewOnceDialog.close()
    cleanupViewOnce()
    mediaObserver.disconnect()
    quoteThumbnailObserver.disconnect()
    mediaRequests.abort()
    mediaRequests = new AbortController()
    for (const url of mediaUrls.values()) { try { URL.revokeObjectURL(url) } catch {} }
    mediaUrls.clear(); mediaLoading.clear(); mediaErrors.clear()
    quoteThumbnails.clear()
    clearAvatars()
  }

  function conversationVisible() {
    if (!currentJid || !shell) return false
    if (document.visibilityState !== 'visible') return false
    if (matchMedia('(max-width: 760px)').matches && shell.dataset.mobileView !== 'chat') return false
    if (!matchMedia('(min-width: 1024px)').matches &&
        ((profileEl && !profileEl.hidden) || (messageDataPanel && !messageDataPanel.hidden))) return false
    return true
  }

  function handleSessionChanged() {
    directory = openingContact = null
    blockedDrafts.clear()
    closeNewConversation()
    showingArchived = false
    sessionId = null; conversations = []; currentJid = null; resetHistory(); listSeq++; listError = null
    clearTimeout(activationRetryTimer)
    activationAsked = false; convLoadedFor = null; clearMedia()
    renderList(); renderConversation(); void pollStatus(true)
  }

  function applyStatus(status) {
    const changed = status.sessionId !== sessionId
    const wasOnline = online
    if (changed) {
      directory = openingContact = null
      closeNewConversation()
      showingArchived = false
      for (const [jid, draft] of blockedDrafts) {
        if (draft.sessionId !== status.sessionId) blockedDrafts.delete(jid)
      }
      sessionId = status.sessionId || null; currentJid = null; resetHistory(); conversations = []; listError = null
      clearTimeout(activationRetryTimer)
      activationAsked = false; convLoadedFor = null; listSeq++; clearMedia()
      renderList(); renderConversation()
    }
    waStatus = status.status
    online = status.status === 'connected'
    if (online && sessionId && (!wasOnline || changed)) chatFavorites.load(sessionId)
    if (wasOnline && !online) {
      clearRemotePresence()
      if (currentJid) renderConversationHeader()
    }
    if (!wasOnline && online) {
      subscribePresence()
      if (!profileEl.hidden) void loadProfile((profileParticipant || currentConversation).jid)
    }
    root._chatStatus = status
    updateStatus()
    if (online && !status.historyRequested && !activationAsked) { activationAsked = true; void activateHistory() }
    if (online && status.historyRequested && (changed || convLoadedFor !== sessionId || !status.syncing)) void refreshAll()
  }

  async function activateHistory() {
    const context = generation, session = sessionId
    const active = () => opened && generation === context && sessionId === session
    try {
      await request('/api/chat/activate', { method: 'POST', body: {} })
      if (active()) await pollStatus(true)
    } catch {
      if (!active()) return
      activationRetryTimer = setTimeout(() => {
        if (!active()) return
        activationAsked = false
        void pollStatus(true)
      }, 5000)
    }
  }

  async function pollStatus(force = false) {
    if (!opened) return
    if (pollBusy) { pollAgain ||= force; return }
    const context = generation
    pollBusy = true
    try {
      const status = await request('/api/chat/status')
      if (!opened || generation !== context) return
      const wasSyncing = !!root._chatStatus?.syncing
      applyStatus(status)
      clearTimeout(pollTimer)
      if (status.syncing) pollTimer = setTimeout(() => { if (opened) void pollStatus() }, 2000)
      else if (force) void refreshAll()
      if (wasSyncing && !status.syncing) void refreshAll()
    } catch {
      if (opened && generation === context) {
        clearTimeout(pollTimer)
        pollTimer = setTimeout(() => { if (opened) void pollStatus() }, 3000)
      }
    }
    finally {
      if (generation === context) {
        pollBusy = false
        if (pollAgain) {
          pollAgain = false
          void pollStatus(true)
        }
      }
    }
  }

  async function refreshAll() {
    if (!opened || !online || !sessionId) return
    convLoadedFor = sessionId
    await loadConversations()
    if (currentJid) await loadMessages(currentJid)
  }

  function loadConversations() {
    if (!opened || !sessionId) return
    const query = searchEl.value.trim()
    const params = query ? '?' + new URLSearchParams({ q: query, locale: i18n.locale }) : ''
    if (listLoad?.seq === listSeq && listLoad.params === params) {
      listLoad.again = true
      return listLoad.promise
    }
    const load = { seq: ++listSeq, params, again: false }
    listLoad = load
    load.promise = request('/api/chat/conversations' + params).then(data => {
      if (load.seq !== listSeq || !opened) return
      listError = null
      conversations = Array.isArray(data) ? data : []
      sortConversations()
      const selected = conversations.find(conv => conv.jid === currentJid)
      if (selected) updateCurrentConversation(selected)
      renderList()
    }).catch(error => {
      if (load.seq === listSeq && opened) { listError = error?.message || t('offline'); renderList() }
    }).finally(() => {
      if (listLoad !== load) return
      listLoad = undefined
      if (load.again && load.seq === listSeq) void loadConversations()
    })
    return load.promise
  }

  function createConversationItem(jid) {
    const item = el('button', 'chat-conversation-item')
    item.type = 'button'
    item.dataset.jid = jid
    const main = el('span', 'chat-conversation-main')
    const name = el('span', 'chat-conversation-name')
    const preview = el('span', 'chat-conversation-preview')
    name.dir = preview.dir = 'auto'
    main.append(name, preview)
    const side = el('span', 'chat-conversation-side')
    side.append(el('span', 'chat-conversation-time'), el('span', 'chat-indicators'))
    item.append(el('span', 'chat-avatar'), main, side)
    item.onclick = () => {
      const current = conversations.find(conv => conv.jid === jid)
      if (current) void selectConversation(current)
    }
    const row = el('div', 'chat-conversation-row')
    row.dataset.jid = jid
    const trigger = actionButton('', () => openListMenu(trigger, jid), 'chat-icon-button chat-list-toggle')
    trigger.setAttribute('aria-controls', 'chat-list-menu')
    trigger.setAttribute('aria-expanded', 'false')
    trigger.append(menuIcon('chevron-down'))
    row.oncontextmenu = event => {
      event.preventDefault()
      openListMenu(trigger, jid, { x: event.clientX, y: event.clientY })
    }
    row.append(item, trigger)
    return row
  }

  function updateConversationItem(row, conv) {
    const item = row.firstElementChild
    const title = conversationName(conv)
    row.lastElementChild.setAttribute('aria-label', t('listMenu') + ' · ' + title)
    const updateText = (node, text) => {
      if (node.textContent !== text) node.textContent = text
    }
    item.setAttribute('aria-current', String(conv.jid === currentJid))
    setAvatar(item.querySelector('.chat-avatar'), title, conv.jid, conv.kind)
    updateText(item.querySelector('.chat-conversation-name'), title)
    updateText(item.querySelector('.chat-conversation-preview'), previewText(conv))
    updateText(item.querySelector('.chat-conversation-time'), conv.lastAt ? formatTime(conv.lastAt) : '')
    const indicators = item.querySelector('.chat-indicators')
    const pin = indicators.querySelector('.chat-menu-icon')
    if (conv.pinnedAt && !pin) indicators.prepend(menuIcon('chat-pin'))
    else if (!conv.pinnedAt) pin?.remove()
    const badge = item.querySelector('.chat-unread')
    if (conv.unread > 0 || conv.manualUnread) {
      const count = conv.unread > 999 ? '999+' : conv.unread ? String(conv.unread) : ''
      const marker = badge || el('span', 'chat-unread')
      updateText(marker, count)
      marker.setAttribute('role', 'img')
      marker.setAttribute('aria-label', count || t('unreadLabel'))
      if (!badge) indicators.append(marker)
    } else badge?.remove()
  }

  function hasChatHistory() {
    return conversations.some(item => item.lastText || item.lastType !== 'text')
  }

  function renderList() {
    if (!listEl) return
    listEl.querySelector('.chat-directory')?.remove()
    const archiveCount = conversations.filter(conv => conv.archived === true).length
    archiveEntry.hidden = showingArchived || !archiveCount
    archiveEntry.querySelector('.chat-archive-count').textContent = archiveCount
    archiveBack.hidden = !showingArchived
    root.querySelector('#chat-heading').textContent = showingArchived ? t('archivedChats') : tr('conversations')
    const visible = conversations.filter(conv => (conv.archived === true) === showingArchived)
    const items = new Map([...listEl.querySelectorAll('.chat-conversation-row')].map(item => [item.dataset.jid, item]))
    let position = listEl.firstElementChild
    for (const conv of visible) {
      const item = items.get(conv.jid) || createConversationItem(conv.jid)
      items.delete(conv.jid)
      updateConversationItem(item, conv)
      if (item !== position) listEl.insertBefore(item, position)
      position = item.nextElementSibling
    }
    for (const item of items.values()) {
      avatarObserver.unobserve(item.querySelector('.chat-avatar'))
      item.remove()
    }
    renderListMenu()
    if (!visible.length) {
      const text = online ? (listError || t(showingArchived ? 'emptyArchive' : root._chatStatus?.syncing ? 'syncing' : 'emptyList')) : t('offline')
      const empty = el('p', 'chat-list-empty' + (online && listError ? ' is-error' : ''), text)
      listEl.replaceChildren(empty)
    } else listEl.querySelector('.chat-list-empty')?.remove()
    if (online && sessionId && !showingArchived && !listError && (!hasChatHistory() || searchEl.value.trim())) {
      showContacts()
    }
  }

  // A agenda pode chegar antes do histórico. Só criar uma conversa ao escolher o contacto.
  function showContacts() {
    if (!directory) {
      const pending = directory = { contacts: null }
      request('/api/contacts').then(contacts => {
        if (directory !== pending) return
        pending.contacts = Array.isArray(contacts) ? contacts : []
        renderList()
      }).catch(() => { if (directory === pending) directory = null })
    }
    if (!directory.contacts?.length) return
    const normalize = value => value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
    const query = normalize(searchEl.value.trim())
    const listed = new Set(conversations.map(item => item.jid))
    const section = el('section', 'chat-directory')
    section.append(el('h2', '', tr('contacts')))
    for (const { phone, name } of directory.contacts) {
      if (!phone || listed.has(phone + '@s.whatsapp.net') || (query && !normalize(name + ' +' + phone).includes(query))) continue
      const item = el('button', 'chat-new-item')
      item.type = 'button'
      const avatar = el('span', 'chat-avatar', initials(name))
      avatar.setAttribute('aria-hidden', 'true')
      avatar.style.background = colorFor(phone)
      const info = el('span', 'chat-new-info')
      info.append(el('strong', '', name), el('small', '', '+' + phone))
      item.append(avatar, info)
      item.onclick = () => void openListedContact(phone)
      section.append(item)
    }
    if (section.childElementCount > 1) listEl.append(section)
  }

  async function openListedContact(to) {
    if (openingContact || sending || newStarting) return
    const operation = openingContact = {}
    try {
      const conversation = await request('/api/chat/conversations', { method: 'POST', body: { to } })
      if (operation !== openingContact) return
      searchEl.value = ''
      mergeConversation(conversation)
      void loadConversations()
      await selectConversation(conversation)
    } catch (error) {
      if (operation === openingContact) {
        listError = error.message || t('failed')
        renderList()
      }
    } finally {
      if (operation === openingContact) openingContact = null
    }
  }

  function showArchive(show) {
    showingArchived = show
    renderList()
    listEl.scrollTop = 0
    if (show) archiveBack.focus()
    else (archiveEntry.hidden ? searchEl : archiveEntry).focus()
  }

  function setNewDialogBackground(inert) {
    for (const element of [shell?.querySelector('.chat-sidebar'), shell?.querySelector('.chat-conversation'), document.querySelector('body > header')]) {
      if (element) element.inert = inert
    }
  }

  function closeNewConversation(restoreFocus = true) {
    if (!newBackdrop || newBackdrop.hidden) return
    newConversationRequest?.abort()
    newConversationRequest = null
    newBackdrop.hidden = true
    setNewDialogBackground(false)
    newTargets = null
    newError = ''
    newLoading = false
    newStarting = false
    if (restoreFocus) newBtn?.focus()
  }

  async function openNewConversation() {
    if (!newBackdrop || !newBackdrop.hidden || sending || openingContact) return
    newConversationRequest = new AbortController()
    const { signal } = newConversationRequest
    resetMessageActions()
    newBackdrop.hidden = false
    setNewDialogBackground(true)
    newSearch.value = ''
    newHint.textContent = ''
    newHint.classList.remove('is-error')
    newSearch.focus()
    newLoading = true; newError = ''; newTargets = null
    renderNewResults()
    try {
      const [people, memberships] = await Promise.allSettled([request('/api/contacts', { signal }), request('/api/groups', { signal })])
      if (signal.aborted) return
      const contacts = people.value, groups = memberships.value
      const failed = [people, memberships].find(result => result.status === 'rejected')
      if (failed) newError = failed.reason?.message || t('offline')
      newTargets = [
        ...(Array.isArray(contacts) ? contacts : []).map(person => ({ kind: 'person', id: String(person.phone || ''), name: String(person.name || ''), detail: '+' + String(person.phone || '') })),
        ...(Array.isArray(groups) ? groups : []).map(group => ({ kind: 'group', id: String(group.id || ''), name: String(group.name || group.id || ''), detail: t('group') + (group.canSend === false ? ' · ' + i18n.text('noPermission') : ''), canSend: group.canSend !== false }))
      ].filter(target => target.id)
    } catch (error) {
      if (!signal.aborted) newError = error.message || t('offline')
    } finally {
      if (!signal.aborted) {
        newLoading = false
        renderNewResults()
      }
    }
  }

  function renderNewResults() {
    if (!newResults) return
    const fragment = document.createDocumentFragment()
    if (newLoading) {
      newHint.textContent = t('loadingContacts'); newHint.classList.remove('is-error')
      newResults.replaceChildren()
      return
    }
    newHint.textContent = newStarting ? t('loadingContacts') : newError
    newHint.classList.toggle('is-error', !!newError)
    if (newError && !newTargets) {
      newResults.replaceChildren()
      return
    }
    const raw = newSearch.value.trim()
    const term = raw.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
    const { digits, international } = resolvePhone(raw)
    const lookups = [...new Set([digits, international].filter(Boolean))]
    const items = (newTargets || []).filter(target =>
      !term || (target.name + ' ' + target.id).normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().includes(term) ||
      (lookups.length && target.kind === 'person' && lookups.some(value => target.id.includes(value))))
    for (const target of items) {
      const button = el('button', 'chat-new-item')
      button.type = 'button'
      button.disabled = newStarting || target.canSend === false
      button.setAttribute('role', 'option')
      const avatar = el('span', 'chat-avatar' + (target.kind === 'group' ? ' is-group' : ''), initials(target.name))
      if (target.kind !== 'group') avatar.style.background = colorFor(target.id)
      const info = el('span', 'chat-new-info')
      info.append(el('strong', '', target.name), el('small', '', target.detail))
      button.append(avatar, info)
      button.onclick = () => void startNewConversation(target.id)
      fragment.append(button)
    }
    const exists = (newTargets || []).some(target => target.kind === 'person' &&
      (target.id === digits || target.id === international))
    if (international.length >= 8 && international.length <= 15 && international[0] !== '0' && !exists) {
      const manual = el('button', 'chat-new-item is-manual')
      manual.type = 'button'
      manual.disabled = newStarting
      manual.setAttribute('role', 'option')
      const avatar = el('span', 'chat-avatar', '＋')
      avatar.style.background = colorFor(international)
      const info = el('span', 'chat-new-info')
      info.append(el('strong', '', t('openWith') + international), el('small', '', '+' + international))
      manual.append(avatar, info)
      manual.onclick = () => void startNewConversation(international)
      fragment.append(manual)
    }
    if (!fragment.childNodes.length) fragment.append(el('p', 'chat-new-empty', t('noResults')))
    newResults.replaceChildren(fragment)
  }

  async function startNewConversation(to) {
    const signal = newConversationRequest?.signal
    if (!signal || signal.aborted || newStarting || sending) return
    newStarting = true
    newError = ''
    newSearch.focus()
    renderNewResults()
    try {
      const conversation = await request('/api/chat/conversations', { method: 'POST', body: { to }, signal })
      if (signal.aborted) return
      closeNewConversation(false)
      mergeConversation(conversation)
      await selectConversation(conversation)
    } catch (error) {
      if (signal.aborted) return
      newStarting = false
      newError = error.message || t('failed')
      renderNewResults()
    }
  }

  async function selectConversation(conversation) {
    const { jid } = conversation
    if (!jid || sending) return
    const changed = currentJid !== jid
    const switching = changed && currentJid && shell.dataset.mobileView === 'chat'
    if (changed) {
      saveBlockedDraft()
      if (photoDialog.open) photoDialog.close()
      if (viewOnceDialog?.open) viewOnceDialog.close()
      cleanupViewOnce()
      resetMessageActions()
      setProfileOpen(false)
      if (currentJid) stopTyping()
      expandedMessages.clear()
      currentJid = jid; resetHistory(); clearRemotePresence()
      historyState = 'loading'
      currentConversation = conversation
      retainBlockedDraft = conversation.canSend === false
      clearQuote(); hintEl.textContent = ''; hintEl.classList.remove('is-error'); blockedKey = null; attemptKey = null
      emoticonReplacement = null
      textarea.value = ''; autoGrow(); clearAttachment(true); closeEmojiPicker(); updateComposer()
      restoreBlockedDraft(jid)
    } else {
      updateCurrentConversation(conversation)
      if (shell.dataset.mobileView === 'list') clearRemotePresence()
    }
    shell.dataset.mobileView = 'chat'
    followBottom = true
    const seq = messageSeq
    const selected = listEl.querySelector('[aria-current="true"]')
    if (selected?.dataset.jid !== jid) {
      selected?.setAttribute('aria-current', 'false')
      listEl.querySelector('.chat-conversation-item[data-jid="' + CSS.escape(jid) + '"]')?.setAttribute('aria-current', 'true')
    }
    if (switching) {
      // Trocar cabeçalho e histórico juntos. Só mostrar o carregamento se o pedido demorar.
      const url = avatars.get(avatarKey(jid, false))?.url
      if (url) pendingHeadPhoto = avatarImage(url)
      conversationEl.inert = true
      switchTimer = setTimeout(renderConversation, 150)
    } else renderConversation()
    subscribePresence()
    const focused = document.activeElement
    openingRead = true
    await loadMessages(jid)
    if (currentHistory(jid, seq) && shell.dataset.mobileView === 'chat' && profileEl.hidden &&
        !messageDataTarget && !conversationMenuState && !messageSelection &&
        document.activeElement === focused && focused !== profileToggle) {
      textarea.focus()
    }
  }

  function resetHistory() {
    clearTimeout(switchTimer)
    clearTimeout(typingTimer)
    typing = false
    pendingHeadPhoto = null
    historyState = 'idle'
    latestReady = false
    openingRead = false
    historyError = undefined
    messages = []; nextCursor = null; latestPageStart = null; messageSeq++
    sending = null
    oldestPage = undefined; historyImported = false; historyUpdates = false
    historyEl?.replaceChildren()
  }

  function currentHistory(jid, seq) {
    return opened && currentJid === jid && messageSeq === seq
  }

  function messagePage(jid, before, limit = 50) {
    const params = new URLSearchParams({ limit: String(limit) })
    if (before) params.set('before', before)
    return request('/api/chat/conversations/' + encodeURIComponent(jid) + '/messages?' + params)
  }

  function compareMessageOrder(a, b) {
    return a.timestamp - b.timestamp || (a.id < b.id ? -1 : Number(a.id > b.id))
  }

  function rememberOldestPage(page) {
    const first = page.messages?.[0]
    if (page.start && first && (!oldestPage || compareMessageOrder(first, oldestPage.first) < 0)) {
      oldestPage = { first, cursor: page.start }
    }
  }

  async function checkForOlderHistory(jid, seq) {
    if (!historyImported) return
    historyImported = false
    if (nextCursor || !oldestPage) return
    const boundary = oldestPage
    try {
      const { messages } = await messagePage(jid, boundary.cursor, 1)
      if (currentHistory(jid, seq) && oldestPage === boundary && !nextCursor && messages.length) nextCursor = boundary.cursor
    } catch {
      if (currentHistory(jid, seq)) historyImported = true
    }
  }

  function mergeMessages(incoming, keepPosition) {
    const top = historyEl.getBoundingClientRect().top
    const anchor = keepPosition ? [...historyEl.querySelectorAll('.chat-message')]
      .find(node => node.getBoundingClientRect().bottom > top)
      : undefined
    const offset = anchor?.getBoundingClientRect().top
    const previousTop = historyEl.scrollTop
    const byId = new Map(messages.map(message => [message.id, message]))
    for (const message of incoming) {
      discardRestrictedMedia(message)
      byId.set(message.id, { ...byId.get(message.id), ...message })
    }
    messages = [...byId.values()].sort(compareMessageOrder)
    if (messageDataTarget) {
      const updated = messages.find(message => message.id === messageDataTarget.message.id)
      if (updated) {
        messageDataTarget.message = updated
        if (messageDataPanel && !messageDataPanel.hidden) renderMessageData(messageDataTarget)
      }
    }
    renderConversation()
    if (!keepPosition) {
      scrollToBottom()
      return
    }
    const restored = anchor && historyEl.querySelector('.chat-message[data-id="' + CSS.escape(anchor.dataset.id) + '"]')
    if (restored) historyEl.scrollTop += restored.getBoundingClientRect().top - offset
    else historyEl.scrollTop = previousTop
  }

  async function loadMessages(jid, { before } = {}) {
    const seq = messageSeq
    if (!jid || !currentHistory(jid, seq)) return
    if (before && olderLoad?.seq === seq) return
    if (!before && latestLoad?.seq === seq) {
      latestLoad.again = true
      return
    }
    const load = { seq, again: false }
    if (before) olderLoad = load
    else { latestLoad = load; latestReady = false }
    const refreshLoaded = !before && historyUpdates
    if (refreshLoaded) historyUpdates = false
    try {
      let data = await messagePage(jid, before)
      if (!currentHistory(jid, seq)) return
      let incoming = [...(data.messages ?? [])]
      if (!before) {
        const previousStart = refreshLoaded ? oldestPage?.first.timestamp ?? latestPageStart : latestPageStart
        let page = data
        // Os IDs não seguem a ordem de chegada. Incluir todos os empates
        // no início da página anterior antes de parar.
        while (previousStart !== null && page.next && page.messages[0]?.timestamp >= previousStart) {
          page = await messagePage(jid, page.next)
          if (!currentHistory(jid, seq)) return
          incoming.unshift(...page.messages.filter(message => message.timestamp >= previousStart))
        }
        if (previousStart === null) nextCursor = data.next ?? null
        latestPageStart = data.messages?.[0]?.timestamp ?? previousStart
        rememberOldestPage(data)
        await checkForOlderHistory(jid, seq)
        if (!currentHistory(jid, seq)) return
        if (data.conversation) updateCurrentConversation(data.conversation)
      } else {
        const existing = new Set(messages.map(message => message.id))
        while (data.next && data.messages.every(message => existing.has(message.id))) {
          data = await messagePage(jid, data.next)
          if (!currentHistory(jid, seq)) return
        }
        nextCursor = data.next ?? null
        rememberOldestPage(data)
        incoming = data.messages.filter(message => !existing.has(message.id))
      }
      historyState = 'ready'
      mergeMessages(incoming, !!before || !followBottom)
      if (!before && data.conversation && (!searchEl.value.trim() || conversations.some(conv => conv.jid === data.conversation.jid))) {
        mergeConversation(data.conversation)
      }
      if (!before) {
        latestReady = true
        void markRead()
      }
      if (historyError?.older === !!before) {
        if (hintEl.textContent === historyError.message) {
          hintEl.textContent = ''
          hintEl.classList.remove('is-error')
        }
        historyError = undefined
      }
    } catch (error) {
      if (refreshLoaded && currentHistory(jid, seq)) historyUpdates = true
      if (currentHistory(jid, seq) && historyState === 'loading') {
        historyState = 'failed'
        renderConversation()
      }
      if (currentHistory(jid, seq) && error.status !== 409 && error.status !== 401) {
        historyError = { older: !!before, message: error.message }
        hintEl.textContent = error.message; hintEl.classList.add('is-error')
      }
    } finally {
      if (before && olderLoad === load) {
        olderLoad = undefined
        if (currentHistory(jid, seq)) {
          const button = historyEl.querySelector('.chat-older')
          if (button) { button.disabled = false; button.textContent = t('older') }
        }
      } else if (latestLoad === load) {
        latestLoad = undefined
        if (load.again && currentHistory(jid, seq)) void loadMessages(jid)
      }
    }
  }

  function mergeConversation(conv) {
    if (!conv) return
    const index = conversations.findIndex(item => item.jid === conv.jid)
    if (index >= 0) conversations[index] = conv
    else conversations.unshift(conv)
    sortConversations()
    renderList()
  }
  function sortConversations() {
    conversations.sort((a, b) => (b.pinnedAt || 0) - (a.pinnedAt || 0) || b.lastAt - a.lastAt)
    if (conversations.length > 500) {
      let active = 0, archived = 0
      conversations = conversations.filter(conv => conv.archived ? ++archived <= 500 : ++active <= 500)
    }
  }

  function updateCurrentConversation(conversation) {
    const previous = currentConversation
    currentConversation = conversation
    retainBlockedDraft ||= conversation.canSend === false
    if (previous?.archived !== conversation.archived && conversationMenuState) {
      renderArchiveAction(conversationMenuState.archiveButton)
    }
    if (previous?.canSend !== conversation.canSend) {
      updateComposer()
      closeMessageMenu()
      if (conversation.canSend === false) {
        stopTyping()
        if (messageDialogTarget?.action === 'react' && messageDialog.open) messageDialog.close()
      }
    }
    if (previous?.name !== conversation.name || previous?.fallbackName !== conversation.fallbackName ||
        previous?.jid !== conversation.jid || previous?.kind !== conversation.kind) {
      renderContactDetails()
      if (!profileEl.hidden) renderProfile()
    }
  }

  function contactPresenceText() {
    if (!currentConversation || currentConversation.kind === 'group') return ''
    if (remoteOnline) return t('presenceOnline')
    return remoteLastSeen ? t('lastSeen') + ' · ' + formatDateTime(remoteLastSeen) : ''
  }

  function renderProfilePresence(text) {
    profilePresence.textContent = profileParticipant ? '' : text
    profilePresence.hidden = !profilePresence.textContent
    profilePresence.classList.toggle('is-online', remoteOnline && !profilePresence.hidden)
  }

  function renderConversationHeader() {
    if (conversationEl.inert) return
    const presence = contactPresenceText()
    headSub.classList.toggle('is-online', !remoteActivity && remoteOnline && !!presence)
    headSub.textContent = remoteActivity ? t(remoteActivity)
      : presence || t(currentConversation?.kind === 'group' ? 'group' : 'member')
    if (!profileEl.hidden) renderProfilePresence(presence)
  }

  function clearRemotePresence() {
    clearTimeout(remoteActivityTimer)
    remoteActivity = null; remoteOnline = false; remoteLastSeen = null; remotePresenceKnown = false
  }

  function subscribePresence() {
    clearTimeout(presenceRenewTimer)
    if (opened && online && currentJid && sessionId && shell.dataset.mobileView === 'chat' && document.visibilityState === 'visible') {
      void request('/api/chat/conversations/' + encodeURIComponent(currentJid) + '/presence', { method: 'POST' }).catch(() => {})
      if (currentConversation?.kind !== 'group') presenceRenewTimer = setTimeout(subscribePresence, 20000)
    }
  }

  function renderContactDetails() {
    if (conversationEl.inert) return
    const { jid, kind } = currentConversation
    const name = conversationName(currentConversation)
    headTitle.textContent = name
    renderConversationHeader()
    setAvatar(headAvatar, name, jid, kind)
    pendingHeadPhoto = null
  }

  function formatProfileNumber(digits) {
    if (!digits) return ''
    const phone = globalThis.libphonenumber?.parsePhoneNumberFromString('+' + digits)
    return phone?.isPossible() ? phone.formatInternational() : '+' + digits
  }

  function renderProfile() {
    const contact = profileParticipant || currentConversation
    const { name, jid, kind, phone } = contact
    profileChatButton.parentElement.hidden = jid.endsWith('@g.us')
    const digits = phone || /^([1-9]\d{0,14})@s\.whatsapp\.net$/.exec(jid)?.[1]
    const number = formatProfileNumber(digits)
    const copyNumber = kind !== 'group' && digits ? '+' + digits : ''
    const internalId = /^(\d+)@lid$/.exec(jid)?.[1]
    const hasName = name && name !== jid && (!internalId || (name !== internalId && name !== '+' + internalId))
    const title = kind === 'group' ? conversationName(contact) : hasName ? name : number || t('contact')
    profileName.textContent = title
    profileDetail.textContent = kind === 'group' ? t('group') : number || t('numberUnavailable')
    profileDetail.dir = number ? 'ltr' : 'auto'
    if (profileCopyButton.dataset.phone !== copyNumber) profileCopyStatus.textContent = ''
    profileCopyButton.dataset.phone = copyNumber
    profileCopyButton.hidden = !copyNumber
    renderProfilePresence(contactPresenceText())
    setAvatar(profileAvatar, title, jid, kind, '', mentionProfileQuery())
    renderProfileFields(jid)
  }

  async function copyProfilePhone() {
    const phone = profileCopyButton.dataset.phone
    if (!phone || profileEl.hidden) return
    const request = profileRequest
    const active = () => opened && !profileEl.hidden && profileRequest === request && profileCopyButton.dataset.phone === phone
    profileCopyStatus.textContent = ''
    const copied = await copyToClipboard(phone, active)
    if (!active()) return
    profileCopyStatus.textContent = copied ? tr('copied') : t('actionFailed')
    profileCopyStatus.classList.toggle('is-error', !copied)
  }

  async function openProfileConversation(member, button = profileChatButton, status = profileChatStatus) {
    if (!currentJid || sending || profileEl.hidden || profileEl.hasAttribute('aria-busy')) return
    const participant = member || profileParticipant
    const jid = currentJid, seq = messageSeq, session = sessionId
    if (!participant) {
      setProfileOpen(false)
      textarea.focus()
      return
    }
    const { signal } = profileRequest
    const active = () => currentHistory(jid, seq) && sessionId === session && !signal.aborted
    profileEl.setAttribute('aria-busy', 'true')
    button.disabled = true
    status.textContent = ''
    if (member) button.after(status)
    try {
      const query = member ? new URLSearchParams({ group: jid }).toString() : mentionProfileQuery()
      const endpoint = '/api/chat/conversations/' + encodeURIComponent(participant.jid) + '/open'
      const conversation = await request(query ? endpoint + '?' + query : endpoint, { method: 'POST', signal })
      if (!active()) return
      setProfileOpen(false)
      mergeConversation(conversation)
      await selectConversation(conversation)
    } catch (error) {
      if (active()) status.textContent = error.message || t('actionFailed')
    } finally {
      if (!signal.aborted) {
        profileEl.removeAttribute('aria-busy')
        button.disabled = false
      }
    }
  }

  async function deleteConversation() {
    const dialog = deleteConversationDialog
    const jid = currentJid, session = sessionId, context = generation
    const button = dialog.querySelector('.chat-message-confirm')
    if (!jid || !session || sending || button.disabled) return
    button.disabled = true
    try {
      const { jid: deleted } = await request('/api/chat/conversations/' + encodeURIComponent(jid), { method: 'DELETE' })
      if (opened && generation === context && sessionId === session) forgetConversation(deleted, jid)
    } catch (error) {
      if (dialog.open) dialog.querySelector('[role=status]').textContent = error.message || t('actionFailed')
    } finally {
      button.disabled = false
    }
  }

  function closeListMenu(restoreFocus = false) {
    if (!listMenuState) return
    const { trigger } = listMenuState
    listMenuState = null
    trigger.setAttribute('aria-expanded', 'false')
    listMenu.hidePopover()
    if (restoreFocus) trigger.focus({ preventScroll: true })
  }

  function positionListMenu() {
    if (!listMenuState) return
    const { trigger, point } = listMenuState
    const anchor = trigger.getBoundingClientRect()
    const rtl = trigger.matches(':dir(rtl)')
    const x = point ? point.x : rtl ? anchor.left : anchor.right
    const y = point ? point.y : anchor.bottom
    const width = listMenu.offsetWidth, height = listMenu.offsetHeight
    const left = point ? (rtl ? x - width : x) : (rtl ? x : x - width)
    const top = y + height + 8 <= innerHeight ? y + 4 : (point ? y : anchor.top) - height - 4
    listMenu.style.left = Math.max(6, Math.min(left, innerWidth - width - 6)) + 'px'
    listMenu.style.top = Math.max(6, Math.min(top, innerHeight - height - 6)) + 'px'
  }

  function openListMenu(trigger, jid, point) {
    if (!sessionId) return
    if (listMenuState?.trigger === trigger && !point) return closeListMenu(true)
    closeListMenu()
    closeConversationMenu()
    closeMessageMenu()
    chatFavorites.load(sessionId)
    listNotice.textContent = ''
    listMenuState = { trigger, jid, point, session: sessionId, context: generation }
    trigger.setAttribute('aria-expanded', 'true')
    renderListMenu()
    if (!listMenuState) return
    listMenu.showPopover()
    positionListMenu()
    listMenu.firstElementChild.focus({ preventScroll: true })
  }

  function renderListMenu() {
    const state = listMenuState
    if (!state) return
    const conv = conversations.find(item => item.jid === state.jid)
    if (!conv || !state.trigger.isConnected || state.session !== sessionId) return closeListMenu()
    const favorite = chatFavorites.get(sessionId, conv.kind, conv.favoriteId)
    const unread = conv.manualUnread || conv.unread > 0
    const signature = JSON.stringify([i18n.locale, conversationName(conv), conv.archived, conv.pinnedAt,
      unread, conv.favoriteId, favorite?.active, favorite?.saving])
    if (state.signature === signature) return positionListMenu()
    state.signature = signature
    const action = (label, icon, path, body) => {
      const button = actionButton(label, () => {
        closeListMenu(true)
        void runListAction(state, path, body)
      })
      button.prepend(menuIcon(icon))
      return button
    }
    const archive = action(t(conv.archived ? 'unarchiveConversation' : 'archiveConversation'),
      conv.archived ? 'unarchive-chat' : 'archive-chat', 'archive', { archived: !conv.archived })
    const pin = action(t(conv.pinnedAt ? 'unpinConversation' : 'pinConversation'),
      conv.pinnedAt ? 'chat-unpin' : 'chat-pin', 'pin', { pinned: !conv.pinnedAt })
    const read = action(t(unread ? 'markRead' : 'markUnread'), unread ? 'chat-read' : 'chat-unread', 'unread', { unread: !unread })
    const star = action(tr(favorite?.active ? 'removeFromFavorites' : 'addToFavorites'), 'star', 'favorite', favorite)
    star.disabled = !favorite || favorite.saving
    if (!conv.favoriteId) star.title = t('favoriteNeedsPhone')
    star.classList.toggle('is-favorite', !!favorite?.active)
    const clear = actionButton(t('clearConversation'), () => {
      closeListMenu(true)
      clearDialog.querySelector('bdi').textContent = conversationName(conv)
      clearDialog.querySelector('[role=status]').textContent = ''
      const confirm = clearDialog.querySelector('.chat-message-confirm')
      confirm.disabled = false
      confirm.onclick = () => void runListAction(state, 'messages')
      clearDialog.showModal()
    }, 'is-danger')
    clear.prepend(menuIcon('trash'))
    const focused = [...listMenu.children].indexOf(document.activeElement)
    listMenu.replaceChildren(archive, pin, read, star, el('hr'), clear)
    if (focused >= 0) listMenu.children[focused].focus({ preventScroll: true })
    positionListMenu()
  }

  async function runListAction(state, path, body) {
    const active = () => opened && generation === state.context && sessionId === state.session
    if (!active()) return
    const clearing = path === 'messages'
    const confirm = clearDialog.querySelector('.chat-message-confirm')
    if (clearing) {
      clearRequest = state
      confirm.disabled = true
    }
    try {
      if (path === 'favorite') return await body.toggle()
      const result = await request('/api/chat/conversations/' + encodeURIComponent(state.jid) + '/' + path,
        clearing ? { method: 'DELETE' } : { method: 'PUT', body })
      if (!active()) return
      if (clearing) {
        if (clearRequest === state) clearDialog.close()
        if (!state.cleared) clearLocalHistory(result.jid, state.jid)
        return
      }
      applyConversationChange(state.jid, result)
    } catch (error) {
      if (!active()) return
      const notice = clearRequest === state && clearDialog.open ? clearDialog.querySelector('[role=status]') : listNotice
      notice.textContent = error.message || t('actionFailed')
      if (clearRequest === state) confirm.disabled = false
    } finally {
      if (clearRequest === state) clearRequest = null
    }
  }

  function applyConversationChange(previousJid, { jid, ...changes }) {
    listSeq++
    const matches = id => id === previousJid || id === jid
    conversations = conversations.map(conv => matches(conv.jid) ? { ...conv, ...changes } : conv)
    if (matches(currentJid) || matches(currentConversation?.jid)) {
      updateCurrentConversation({ ...currentConversation, ...changes })
    }
    sortConversations()
    renderList()
    void loadConversations()
  }

  function clearLocalHistory(jid, previousJid = jid) {
    listSeq++
    const matches = id => id === jid || id === previousJid
    for (const id of [jid, previousJid]) {
      const draft = blockedDrafts.get(id)
      if (draft) draft.quote = null
    }
    const cleared = { lastAt: 0, lastText: '', lastType: 'text', lastFromMe: false, manualUnread: false, unread: 0 }
    conversations = conversations.map(item => matches(item.jid) ? { ...item, ...cleared } : item)
    sortConversations()
    if (matches(currentJid) || matches(currentConversation?.jid)) {
      stopTyping()
      resetMessageActions()
      setProfileOpen(false)
      clearQuote()
      expandedMessages.clear()
      clearMedia()
      resetHistory()
      historyState = 'ready'
      updateCurrentConversation({ ...currentConversation, ...cleared })
      renderConversation()
      void loadMessages(currentJid)
    } else {
      purgeConversationMedia(jid)
      if (previousJid !== jid) purgeConversationMedia(previousJid)
    }
    renderList()
    void loadConversations()
  }

  function dismissConversationMenu(event) {
    if (listMenuState) {
      if (event.type === 'keydown') {
        if (event.key === 'Escape' && !event.isComposing) {
          event.preventDefault()
          closeListMenu(true)
        } else if (event.key === 'Tab') closeListMenu(true)
      } else if (!listMenu.contains(event.target) && !listMenuState.trigger.contains(event.target)) {
        closeListMenu()
      }
    }
    if (!conversationMenuState || blockContactDialog.open) return
    if (event.type === 'keydown') {
      if (event.key !== 'Escape' || event.isComposing) return
      event.preventDefault()
      closeConversationMenu(true)
    } else if (!conversationMenu.contains(event.target) && !conversationMenuButton.contains(event.target)) {
      closeConversationMenu(true)
    }
  }

  function positionConversationMenu() {
    positionListMenu()
    if (!conversationMenuState) return
    const anchor = conversationMenuButton.getBoundingClientRect()
    const width = conversationMenu.offsetWidth
    const left = conversationMenuButton.matches(':dir(rtl)') ? anchor.left : anchor.right - width
    conversationMenu.style.left = Math.max(6, Math.min(left, window.innerWidth - width - 6)) + 'px'
    conversationMenu.style.top = anchor.bottom + 6 + 'px'
  }

  function closeConversationMenu(restoreFocus = false) {
    if (!conversationMenuState) return
    conversationMenuState = null
    conversationMenu.hidePopover()
    conversationMenuButton.setAttribute('aria-expanded', 'false')
    if (restoreFocus) conversationMenuButton.focus({ preventScroll: true })
  }

  function toggleConversationMenu() {
    if (conversationMenuState) { closeConversationMenu(true); return }
    if (!currentJid || !sessionId || sending) return
    closeMessageMenu()
    const state = conversationMenuState = { jid: currentJid, session: sessionId, context: generation }
    const archive = state.archiveButton = actionButton('', () => void changeArchive(state))
    renderArchiveAction(archive)
    const select = actionButton(t('selectMessages'), () => {
      closeConversationMenu()
      startMessageSelection()
    })
    select.prepend(menuIcon('sent-check'))
    const remove = actionButton(t('deleteConversation'), () => {
      closeConversationMenu(true)
      deleteConversationDialog.querySelector('[role=status]').textContent = ''
      deleteConversationDialog.showModal()
    }, 'is-danger')
    remove.prepend(menuIcon('trash'))
    conversationMenu.replaceChildren(archive, select, remove)
    conversationMenuButton.setAttribute('aria-expanded', 'true')
    conversationMenu.showPopover()
    positionConversationMenu()
    archive.focus({ preventScroll: true })
    if (currentConversation?.kind === 'person') {
      const block = actionButton('', () => void changeContactBlock(state, block, status))
      const status = el('p', 'chat-message-dialog-status', t('loading'))
      status.setAttribute('role', 'status')
      conversationMenu.append(block, status)
      block.hidden = true
      void changeContactBlock(state, block, status)
    }
  }

  function menuIcon(name) {
    const icon = el('span', 'chat-menu-icon')
    icon.innerHTML = '<svg aria-hidden="true"><use href="#' + name + '"/></svg>'
    return icon
  }

  function renderArchiveAction(button) {
    const archived = currentConversation?.archived === true
    button.replaceChildren(menuIcon(archived ? 'unarchive-chat' : 'archive-chat'),
      document.createTextNode(t(archived ? 'unarchiveConversation' : 'archiveConversation')))
  }

  async function changeArchive(state) {
    const button = state.archiveButton
    if (button.disabled) return
    button.disabled = true
    const sameSession = () => opened && generation === state.context && sessionId === state.session
    try {
      const path = '/api/chat/conversations/' + encodeURIComponent(state.jid) + '/archive'
      const result = await request(path, { method: 'PUT', body: { archived: !currentConversation?.archived } })
      if (!sameSession()) return
      applyConversationChange(state.jid, result)
      if (conversationMenuState === state) closeConversationMenu(true)
    } catch (error) {
      if (sameSession() && currentJid === state.jid) {
        if (conversationMenuState === state) closeConversationMenu(true)
        messageFeedback(error.message || t('actionFailed'), true)
      }
    } finally { button.disabled = false }
  }

  function confirmContactBlock(name, final) {
    const dialog = blockContactDialog
    const confirm = dialog.querySelector('[value=confirm]')
    const cancel = dialog.querySelector('[value=cancel]')
    const help = dialog.querySelector('#chat-block-dialog-help')
    dialog.querySelector('h2').textContent = t(final ? 'confirmContactBlock' : 'blockContact')
    dialog.querySelector('bdi').textContent = name
    help.textContent = final ? t('contactBlockHelp') : ''
    help.hidden = !final
    confirm.textContent = final ? t('blockContact') : tr('continue')
    cancel.textContent = tr('cancel')
    dialog.classList.toggle('is-final', final)
    if (final) cancel.before(confirm)
    else cancel.after(confirm)
    dialog.returnValue = 'cancel'
    dialog.showModal()
    return new Promise(resolve => {
      dialog.addEventListener('close', () => resolve(dialog.returnValue === 'confirm'), { once: true })
    })
  }

  async function changeContactBlock(state, button, status) {
    const next = state.blocked === undefined ? undefined : !state.blocked
    const sameConversation = () => opened && generation === state.context && sessionId === state.session && currentJid === state.jid
    const active = () => sameConversation() && conversationMenuState === state
    if (button.getAttribute('aria-disabled') === 'true') return
    button.setAttribute('aria-disabled', 'true')
    try {
      if (next === true) {
        const name = conversationName(currentConversation)
        if (!await confirmContactBlock(name, false) || !active()) return
        if (!await confirmContactBlock(name, true) || !active()) return
      }
      status.textContent = t('loading')
      status.classList.remove('is-error')
      const path = '/api/chat/conversations/' + encodeURIComponent(state.jid) + '/block'
      const { blocked } = await request(path, next === undefined ? undefined : { method: 'PUT', body: { blocked: next } })
      if (!active()) return
      state.blocked = blocked
      button.replaceChildren(menuIcon(blocked ? 'unlock' : 'blocked-icon'), document.createTextNode(t(blocked ? 'unblockContact' : 'blockContact')))
      button.classList.toggle('is-danger', !blocked)
      button.hidden = false
      status.textContent = ''
    } catch (error) {
      if (active()) {
        status.classList.add('is-error')
        status.textContent = error.message || t('actionFailed')
      } else if (next !== undefined && sameConversation()) messageFeedback(error.message || t('actionFailed'), true)
    } finally { button.removeAttribute('aria-disabled') }
  }

  function discardRestrictedMedia(message) {
    if (!message.deleted && !isViewOnce(message)) return
    const key = message.chatJid + '\n' + message.id
    if (quoteTarget?.id === message.id) clearQuote()
    for (const cacheKey of [key, 'thumbnail\n' + key]) {
      const url = mediaUrls.get(cacheKey)
      if (url) {
        if (photoDialog.open && photoDialog.querySelector('img').src === url) photoDialog.close()
        URL.revokeObjectURL(url)
        mediaUrls.delete(cacheKey)
      }
      quoteThumbnails.delete(cacheKey)
    }
    // A abertura autorizada também recebe o evento de consumo enquanto descarrega.
    if (message.deleted || !mediaLoading.get(key)?.viewOnce) mediaLoading.delete(key)
    if (message.deleted && viewOnceTarget?.id === message.id && viewOnceTarget.jid === message.chatJid) {
      viewOnceDialog.close()
      cleanupViewOnce()
    }
    if (profileHistoryDialog.open) {
      const entry = profileHistoryDialog.querySelector('[data-media-key="' + CSS.escape(key) + '"]')
      if (entry && (message.deleted || !entry.dataset.viewOnce)) entry.remove()
    }
  }

  function purgeConversationMedia(jid) {
    for (const map of [mediaUrls, mediaLoading, mediaErrors, quoteThumbnails]) {
      for (const key of [...map.keys()]) {
        if (key === jid || key.startsWith(jid + '\n') || key.startsWith('thumbnail\n' + jid + '\n')) {
          if (map === mediaUrls) {
            const url = map.get(key)
            if (url) { try { URL.revokeObjectURL(url) } catch {} }
          }
          map.delete(key)
        }
      }
    }
    for (const [key, entry] of [...avatars]) {
      try {
        const [target, , group, mention] = JSON.parse(key)
        if (target === jid || group === jid ||
            (typeof mention === 'string' && mention.includes('chat=' + encodeURIComponent(jid)))) {
          if (entry.url) { try { URL.revokeObjectURL(entry.url) } catch {} }
          avatars.delete(key)
        }
      } catch {}
    }
  }

  function forgetConversation(jid, previousJid = jid) {
    listSeq++
    conversations = conversations.filter(item => item.jid !== jid && item.jid !== previousJid)
    blockedDrafts.delete(jid)
    blockedDrafts.delete(previousJid)
    if (currentJid === previousJid || currentJid === jid || currentConversation?.jid === jid) {
      deleteConversationDialog.close()
      clearTimeout(typingTimer)
      typing = false
      clearAttachment(true)
      clearQuote()
      clearMedia()
      currentJid = null
      resetHistory()
      renderConversation()
      searchEl.focus({ preventScroll: true })
    } else {
      purgeConversationMedia(jid)
      if (previousJid !== jid) purgeConversationMedia(previousJid)
    }
    renderList()
    void loadConversations()
  }

  function renderBusinessHours(hours) {
    const config = hours?.business_config
    if (!config?.length) return null
    const days = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat']
    const locale = typeof i18n !== 'undefined' ? i18n.locale : 'pt-PT'
    const weekday = new Intl.DateTimeFormat(locale, { weekday: 'short', timeZone: 'UTC' })
    const time = new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit', timeZone: 'UTC' })
    const list = el('ul')
    for (const day of config) {
      const index = days.indexOf(day.day_of_week)
      if (index < 0) continue
      let value
      if (day.mode === 'open_24h') value = t('allDay')
      if (day.mode === 'appointment_only') value = t('appointment')
      if (day.mode === 'specific_hours' && /^\d+$/.test(day.open_time) && /^\d+$/.test(day.close_time)) {
        const start = Number(day.open_time)
        const end = Number(day.close_time)
        if (start < 1440 && end <= 1440) value = time.format(start * 60000) + ' – ' + time.format(end * 60000)
      }
      if (value) list.append(el('li', '', weekday.format(Date.UTC(2026, 0, 4 + index)) + ' · ' + value))
    }
    if (!list.childElementCount) return null
    const result = el('div')
    result.append(list)
    if (hours.timezone) result.append(el('small', '', hours.timezone))
    return result
  }

  function renderGroupMembers(group) {
    const section = el('section')
    const members = profileData?.members
    const count = members ? ' (' + members.length.toLocaleString(typeof i18n !== 'undefined' ? i18n.locale : 'pt-PT') + ')' : ''
    section.append(el('h4', '', t('groupMembers') + count))
    if (!members?.length) {
      const state = profileData === undefined ? 'loading' : members ? 'noMembers' : 'membersUnavailable'
      section.append(el('p', '', t(state)))
      return section
    }
    const list = el('ul', 'chat-group-members')
    list.setAttribute('role', 'list')
    const status = el('p')
    status.setAttribute('role', 'status')
    for (const member of members) {
      const row = el('li')
      const button = el('button')
      button.type = 'button'
      button.disabled = !member.jid
      button.title = t('openContactConversation')
      button.onclick = () => void openProfileConversation(member, button, status)
      const number = formatProfileNumber(member.phone)
      const name = member.self ? t('self') : member.name?.trim()
      const avatar = el('span', 'chat-avatar')
      setAvatar(avatar, name, member.jid, 'person', group)
      const identity = el('span', 'chat-group-member-identity')
      const title = el('span', '', name || number || t('numberUnavailable'))
      title.dir = !name && number ? 'ltr' : 'auto'
      identity.append(title)
      if (name) {
        const detail = el('small', '', number || t('numberUnavailable'))
        detail.dir = number ? 'ltr' : 'auto'
        identity.append(detail)
      }
      button.append(avatar, identity)
      if (member.admin) button.append(el('small', '', t('groupAdmin')))
      row.append(button)
      list.append(row)
    }
    section.append(list)
    return section
  }

  function renderProfileFields(jid = '') {
    for (const avatar of profileFields.querySelectorAll('.chat-avatar')) avatarObserver.unobserve(avatar)
    profileFields.replaceChildren()
    profileShortcuts.hidden = profileData?.lastMessageAt == null
    if (jid.endsWith('@g.us')) profileFields.append(renderGroupMembers(jid))
    if (!profileData) return
    const { about, business, lastMessageAt } = profileData
    if (about?.trim()) {
      const section = el('section')
      const text = el('p', '', about.trim())
      text.dir = 'auto'
      section.append(el('h4', '', t('about')), text)
      profileFields.append(section)
    }
    if (business) {
      const details = el('dl')
      const add = (key, value) => {
        if (!value || (typeof value === 'string' && !value.trim())) return
        const item = el('dd')
        item.dir = 'auto'
        item.append(value)
        details.append(el('dt', '', t(key)), item)
      }
      add('description', business.description)
      add('category', business.category)
      add('email', business.email)
      add('address', business.address)
      for (const site of business.website || []) {
        const address = site.trim()
        if (!address) continue
        let url
        try { url = new URL(address.includes('://') ? address : 'https://' + address) } catch {}
        if (url && ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password) {
          const link = el('a', '', address)
          link.href = url.href; link.target = '_blank'; link.rel = 'noopener noreferrer'
          add('website', link)
        }
      }
      add('hours', renderBusinessHours(business.hours))
      if (details.childElementCount) {
        const section = el('section')
        section.append(el('h4', '', t('business')), details)
        profileFields.append(section)
      }
    }
    if (lastMessageAt != null) {
      const section = el('section', 'chat-profile-last')
      const date = el('time', '', formatDateTime(lastMessageAt))
      date.dateTime = new Date(lastMessageAt).toISOString()
      section.append(el('h4', '', t('lastMessage')), date)
      profileFields.prepend(section)
    }
  }

  function mentionProfileQuery() {
    if (profileParticipant?.mentionStart === undefined) return ''
    return new URLSearchParams({ chat: currentJid, message: profileParticipant.messageId }).toString()
  }

  async function loadProfile(jid) {
    profileRequest?.abort()
    profileEl.removeAttribute('aria-busy')
    profileChatButton.disabled = false
    const { signal } = profileRequest = new AbortController()
    try {
      const query = mentionProfileQuery()
      const endpoint = '/api/chat/conversations/' + encodeURIComponent(jid) + '/profile'
      const data = await request(query ? endpoint + '?' + query : endpoint, { signal })
      if (signal.aborted) return
      profileData = data
      renderProfileFields(jid)
    } catch {
      if (signal.aborted) return
      profileData = null
      renderProfileFields(jid)
    }
  }

  function closeDialogOnBackdropClick(dialog) {
    const isBackdrop = event => {
      if (event.target !== dialog) return false
      const { left, right, top, bottom } = dialog.getBoundingClientRect()
      return event.clientX < left || event.clientX >= right || event.clientY < top || event.clientY >= bottom
    }
    let pressedBackdrop = false
    dialog.addEventListener('pointerdown', event => { pressedBackdrop = isBackdrop(event) })
    dialog.addEventListener('click', event => {
      if (pressedBackdrop && isBackdrop(event)) dialog.close()
      pressedBackdrop = false
    })
  }

  function openProfileHistory(jid, filter) {
    profileHistoryRequest?.abort()
    const { signal } = profileHistoryRequest = new AbortController()
    const dialog = profileHistoryDialog
    const results = dialog.querySelector('.chat-profile-history-results')
    const status = dialog.querySelector('[role="status"]')
    const more = dialog.querySelector('.chat-profile-history-more')
    dialog.querySelector('h2').textContent = t(filter)
    results.replaceChildren()
    more.hidden = true
    dialog.showModal()
    dialog.querySelector('.chat-profile-history-body').scrollTop = 0
    const load = async before => {
      more.disabled = true
      status.textContent = t('loading')
      const params = new URLSearchParams({ filter, limit: '25' })
      if (before) params.set('before', before)
      try {
        const data = await request('/api/chat/conversations/' + encodeURIComponent(jid) + '/messages?' + params, { signal })
        if (signal.aborted || !dialog.open) return
        for (const message of data.messages.reverse()) {
          const entry = el('article')
          entry.dataset.mediaKey = message.chatJid + '\n' + message.id
          if (isViewOnce(message)) entry.dataset.viewOnce = 'true'
          entry.append(el('small', '', formatDateTime(message.timestamp)))
          if (message.text || message.mediaName) {
            const text = el('p', '', message.displayText || message.text || message.mediaName)
            text.dir = 'auto'
            entry.append(text)
          }
          if (message.mediaStatus) {
            const media = el('div', 'chat-media')
            entry.append(media)
            renderMedia(media, message, false)
          } else if (!message.text && !message.mediaName) entry.append(el('p', '', mediaLabel(message.type)))
          results.append(entry)
        }
        status.textContent = results.childElementCount ? '' : t('emptyHistory')
        more.hidden = !data.next
        more.onclick = () => void load(data.next)
      } catch {
        if (!signal.aborted) status.textContent = t('historyFailed')
      } finally {
        if (!signal.aborted) more.disabled = false
      }
    }
    void load()
  }

  function setProfileOpen(show, restoreFocus = false, participant = null) {
    if (!show && profileEl.hidden) return
    if (photoDialog.open) photoDialog.close()
    if (profileHistoryDialog.open) profileHistoryDialog.close()
    profileHistoryRequest?.abort()
    profileRequest?.abort()
    profileData = undefined
    const preserveScroll = show || restoreFocus
    const atBottom = preserveScroll && historyEl.scrollHeight - historyEl.clientHeight - historyEl.scrollTop <= 1
    const historyTop = preserveScroll ? historyEl.getBoundingClientRect().top : 0
    const anchor = preserveScroll && !atBottom
      ? Array.from(historyEl.children).find(node => node.getBoundingClientRect().bottom > historyTop)
      : null
    const offset = anchor?.getBoundingClientRect().top

    const previousSender = participantProfileTrigger(profileParticipant)
    previousSender?.setAttribute('aria-expanded', 'false')
    profileParticipant = participant
    profileEl.hidden = !show
    profileToggle.setAttribute('aria-expanded', String(show && !participant))
    if (show) {
      profileChatStatus.textContent = ''
      profileCopyStatus.textContent = ''
      resetMessageActions()
      closeEmojiPicker()
      participantProfileTrigger(participant)?.setAttribute('aria-expanded', 'true')
      renderProfile()
      profileEl.querySelector('.chat-profile-content').scrollTop = 0
      void loadProfile((participant || currentConversation).jid)
      profileClose.focus({ preventScroll: true })
    } else {
      if (restoreFocus) void markRead()
      setAvatar(profileAvatar, '')
      profileName.textContent = ''
      profileDetail.textContent = ''
      profileCopyButton.hidden = true
      profileCopyButton.dataset.phone = ''
      profileCopyStatus.textContent = ''
      renderProfilePresence('')
      renderProfileFields()
      if (restoreFocus) (previousSender || profileToggle).focus({ preventScroll: true })
    }

    // At desktop widths, resizing the chat can wrap messages onto different lines.
    if (anchor) historyEl.scrollTop += anchor.getBoundingClientRect().top - offset
    else if (atBottom) historyEl.scrollTop = historyEl.scrollHeight
  }

  function renderConversation() {
    clearTimeout(switchTimer)
    conversationEl.inert = false
    conversationHead.hidden = profileToggle.disabled = !currentJid
    if (!currentJid) {
      deleteConversationDialog.close()
      clearDialog.close()
      clearRequest = null
      closeListMenu()
      listNotice.textContent = ''
      resetMessageActions()
      expandedMessages.clear()
      setProfileOpen(false)
      clearRemotePresence()
      shell.dataset.mobileView = 'list'
      currentConversation = null
      emptyEl.hidden = false; emptyEl.textContent = t('emptyChat'); historyEl.hidden = true; composerEl.hidden = true
      headTitle.textContent = ''; headSub.textContent = ''
      setAvatar(headAvatar, '?')
      return
    }
    emptyEl.hidden = true; historyEl.hidden = false
    renderContactDetails()
    updateComposer()
    renderMessages()
  }

  function scrollToBottom() {
    followBottom = true
    requestAnimationFrame(() => { if (historyEl) historyEl.scrollTop = historyEl.scrollHeight })
  }

  function groupParticipant(message) {
    // History imports can use the group JID when the participant is missing.
    return message.sender !== message.chatJid ? message.sender : null
  }

  function renderMessages() {
    const active = document.activeElement
    const focusedCheckbox = historyEl.contains(active) && active.matches('.chat-message-checkbox') ? active.dataset.messageId : null
    const focusedMessageId = historyEl.contains(active) ? active.closest('.chat-message')?.dataset.id : null
    const focusedPhotoId = focusedMessageId && active.matches('.chat-media-expand') ? focusedMessageId : null
    const focusedParticipant = focusedMessageId && active.matches('button.chat-message-sender, .chat-message-mention')
      ? { messageId: focusedMessageId, mentionStart: active.dataset.mentionStart } : null
    const focusedControl = focusedMessageId && !focusedCheckbox && !focusedPhotoId && !focusedParticipant
      ? ['chat-message-toggle', 'chat-status-button', 'chat-media-button', 'chat-message-read-more'].find(name => active.matches('.' + name)) : null
    const focusedOlder = historyEl.contains(active) && active.matches('.chat-older')
    const audioPlayers = new Map([...historyEl.querySelectorAll('.chat-audio')].map(player => [player.src, player]))
    mediaObserver.disconnect()
    for (const tile of historyEl.querySelectorAll('.chat-quote-thumbnail')) quoteThumbnailObserver.unobserve(tile)
    for (const avatar of historyEl.querySelectorAll('.chat-message-avatar')) avatarObserver.unobserve(avatar)
    const fragment = document.createDocumentFragment()
    if (nextCursor) {
      const loading = olderLoad?.seq === messageSeq
      const older = el('button', 'chat-older', t(loading ? 'loading' : 'older'))
      older.type = 'button'
      older.disabled = loading
      older.onclick = () => { older.disabled = true; older.textContent = t('loading'); void loadMessages(currentJid, { before: nextCursor }) }
      fragment.append(older)
    }
    const visibleMessages = messages.filter(message => !message.hidden)
    if (messageSelection) {
      const eligible = new Set(visibleMessages.filter(canSelectMessage).map(message => message.id))
      for (const id of messageSelection.ids) {
        if (!eligible.has(id)) messageSelection.ids.delete(id)
      }
    }
    if (!visibleMessages.length && historyState === 'ready') {
      fragment.append(el('div', 'chat-history-empty', t('noMessages')))
    } else if (!visibleMessages.length && historyState === 'loading') {
      fragment.append(el('div', 'chat-history-loading', t('loading')))
    }
    let previousDay = ''
    let previousSender = null
    for (const message of visibleMessages) {
      const day = dates.day(message.timestamp)
      if (day !== previousDay) {
        fragment.append(el('div', 'chat-day', dayLabel(message.timestamp)))
        previousDay = day
        previousSender = null
      }
      const sender = message.fromMe ? 'me' : currentConversation?.kind === 'group' ? groupParticipant(message) : message.chatJid
      const continuation = sender != null && sender === previousSender
      previousSender = sender
      const audio = message.type === 'audio' && audioPlayers.get(mediaUrls.get(message.chatJid + '\n' + message.id))
      const article = messageNode(message, audio, continuation)
      fragment.append(messageSelection ? selectableMessageRow(message, article) : article)
    }
    historyEl.replaceChildren(fragment)
    const restoredFocus = selectionCheckbox(focusedCheckbox) || participantProfileTrigger(focusedParticipant) || messagePhotoTrigger(focusedPhotoId) ||
      (focusedControl && focusedMessageId ? historyEl.querySelector('[data-id="' + CSS.escape(focusedMessageId) + '"] .' + focusedControl) : null) ||
      (focusedOlder ? historyEl.querySelector('.chat-older') || historyEl : null) ||
      (active?.matches('.chat-audio') && historyEl.contains(active) ? active : null) ||
      (focusedCheckbox ? selectionBar.querySelector('button') : null)
    restoredFocus?.focus({ preventScroll: true })
    updateMessageSelection()
    if (messageMenu.matches(':popover-open')) {
      const trigger = messageTrigger(messageMenuTrigger?.closest('.chat-message')?.dataset.id)
      if (trigger) {
        messageMenuTrigger = trigger
        trigger.setAttribute('aria-expanded', 'true')
        positionMessageMenu()
      } else {
        closeMessageMenu()
      }
    }
  }

  function messageStatus(status) {
    return status >= 5 ? 'played' : status >= 4 ? 'read' : status >= 3 ? 'delivered' : status >= 2 ? 'sent' : status === 1 ? 'pending' : 'failedStatus'
  }

  function statusLabel(message, state = messageStatus(message.status)) {
    return message.chatJid.endsWith('@g.us') && message.status >= 3
      ? t(state) + ' (' + t('atLeastOneParticipant') + ')' : t(state)
  }

  function statusMark(message) {
    const state = messageStatus(message.status)
    const label = statusLabel(message, state)
    const symbols = { played: 'delivered-check', read: 'delivered-check', delivered: 'delivered-check', sent: 'sent-check', pending: 'clock', failedStatus: 'warning' }
    const button = el('button', 'chat-status-button')
    button.type = 'button'
    button.title = label + ' · ' + t('messageData')
    button.setAttribute('aria-label', label)
    button.addEventListener('click', () => openMessageData(message))
    const mark = el('span', 'chat-status-mark')
    if (message.status >= 4 && (!message.chatJid.endsWith('@g.us') || message.allRead === true)) mark.classList.add('is-read')
    if (state === 'failedStatus') mark.classList.add('is-failed')
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
    const use = document.createElementNS(svg.namespaceURI, 'use')
    svg.setAttribute('aria-hidden', 'true')
    svg.setAttribute('viewBox', '0 0 24 24')
    use.setAttribute('href', '#' + symbols[state])
    svg.append(use)
    mark.append(svg)
    button.append(mark)
    return button
  }

  function messageTextNode(message) {
    const text = el('span', 'chat-message-text')
    const render = () => appendFormatted(text, message.text, message.mentions, mention => mentionLink(message, mention))
    render()
    if (expandedMessages.has(message.id)) return text

    const fullText = text.textContent
    const firstLines = fullText.split('\n', 30).slice(0, 29).join('\n')
    const preview = firstLines.length > 750 ? Array.from(firstLines).slice(0, 750).join('') : firstLines
    if (preview === fullText) return text

    let remaining = preview.trimEnd().length
    const walker = document.createTreeWalker(text, NodeFilter.SHOW_TEXT)
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (remaining <= node.length) {
        const tail = document.createRange()
        tail.setStart(node, remaining)
        tail.setEnd(text, text.childNodes.length)
        tail.deleteContents()
        break
      }
      remaining -= node.length
    }

    const readMore = actionButton(t('readMore'), () => {
      expandedMessages.add(message.id)
      text.replaceChildren()
      render()
      text.tabIndex = -1
      text.focus({ preventScroll: true })
    }, 'chat-message-read-more')
    text.append('… ', readMore)
    return text
  }

  function messageNode(message, audio, continuation) {
    const article = el('article', 'chat-message' + (message.fromMe ? ' is-me' : '') + (message.deleted ? ' is-deleted' : ''))
    article.dataset.id = message.id
    if (continuation) article.classList.add('is-continuation')
    const incomingGroupMessage = !message.fromMe && currentConversation?.kind === 'group'
    if (incomingGroupMessage) article.classList.add('has-sender-avatar')
    const showSender = incomingGroupMessage && !continuation
    const senderJid = groupParticipant(message)
    if (showSender) {
      const avatar = el('span', 'chat-avatar chat-message-avatar')
      setAvatar(avatar, message.senderName || '?', senderJid, 'person')
      article.append(avatar)
    }
    const bubble = el('div', 'chat-message-bubble')
    article.append(bubble)
    const actions = el('button', 'chat-message-toggle')
    actions.type = 'button'
    actions.setAttribute('aria-label', t('messageActions'))
    actions.setAttribute('aria-expanded', 'false')
    actions.setAttribute('aria-controls', 'chat-message-menu')
    actions.title = t('messageActions')
    actions.addEventListener('click', () => openMessageMenu(actions, message))
    bubble.append(actions)
    if (showSender && message.senderName) {
      const sender = el(senderJid ? 'button' : 'div', 'chat-message-sender', message.senderName)
      sender.style.setProperty('--chat-sender-hue', String(hueFor(senderJid || message.senderName)))
      if (senderJid) {
        sender.type = 'button'
        sender.setAttribute('aria-controls', 'chat-contact-profile')
        sender.setAttribute('aria-expanded', String(profileParticipant?.messageId === message.id && profileParticipant.mentionStart === undefined))
        sender.addEventListener('click', () => setProfileOpen(true, false, {
          messageId: message.id, name: message.senderName, jid: senderJid, kind: 'person'
        }))
      }
      bubble.append(sender)
    }
    if (message.forwarded && !message.deleted) {
      const label = el('div', 'chat-message-forwarded')
      label.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><use href="#forward-icon"/></svg>'
      label.append(t('forwardedLabel'))
      bubble.append(label)
    }
    if ((message.quotedId || message.quotedText) && !message.deleted) {
      const fallback = message.quotedType && message.quotedType !== 'text' ? mediaLabel(message.quotedType) : t('quotedMessage')
      const quote = el('div', 'chat-quote')
      quote.append(el('span', 'chat-quote-text', message.quotedText || fallback))
      if (message.quotedType === 'image' && message.quotedId) quote.append(quoteThumbnail(message.chatJid, message.quotedId))
      bubble.append(quote)
    }
    const body = el('div', 'chat-message-body')
    body.dir = 'auto'
    if (message.deleted) {
      body.append(el('span', 'chat-message-text', t('deleted')))
    } else if (isViewOnce(message)) {
      const media = el('div', 'chat-media')
      bubble.append(media)
      renderMedia(media, message, false)
    } else if (message.type === 'unsupported') {
      if (!message.text) body.append(el('span', 'chat-message-text', t('unsupported')))
    } else if (['image', 'video', 'audio', 'sticker', 'document'].includes(message.type)) {
      if (message.type === 'image' || message.type === 'sticker') article.classList.add('has-visual-media')
      const media = el('div', 'chat-media')
      bubble.append(media)
      if (audio) media.append(audio)
      else renderMedia(media, message)
    }
    if (message.text && !message.deleted) body.append(messageTextNode(message))
    const meta = el('div', 'chat-message-meta')
    if (message.edited && !message.deleted) meta.append(el('span', '', t('edited')))
    if (message.starred) {
      const star = el('span', 'chat-message-star', '★')
      star.setAttribute('role', 'img')
      star.setAttribute('aria-label', t('starredMessage'))
      star.title = t('starredMessage')
      meta.append(star)
    }
    meta.append(el('time', '', formatTime(message.timestamp, true)))
    if (message.fromMe) meta.append(statusMark(message))
    body.append(meta)
    bubble.append(body)
    if (message.reactions?.length) {
      const counts = new Map()
      for (const emoji of message.reactions) counts.set(emoji, (counts.get(emoji) || 0) + 1)
      const reactions = el('div', 'chat-message-reactions')
      reactions.setAttribute('aria-label', t('react'))
      for (const [emoji, count] of counts) {
        const pill = el('span', 'chat-reaction' + (emoji === message.myReaction ? ' is-mine' : ''), emoji + (count > 1 ? ' ' + count : ''))
        reactions.append(pill)
      }
      article.append(reactions)
    }
    return article
  }

  function participantProfileTrigger(participant) {
    if (!participant) return null
    const message = historyEl.querySelector('[data-id="' + CSS.escape(participant.messageId) + '"]')
    return message?.querySelector(participant.mentionStart === undefined
      ? 'button.chat-message-sender' : '[data-mention-start="' + participant.mentionStart + '"]')
  }

  function mentionLink(message, mention) {
    const link = el('a', 'chat-message-mention', mention.label)
    link.href = '#chat-contact-profile'
    link.dataset.mentionStart = String(mention.start)
    link.setAttribute('aria-controls', 'chat-contact-profile')
    link.setAttribute('aria-expanded', String(profileParticipant?.messageId === message.id && profileParticipant.mentionStart === mention.start))
    link.addEventListener('click', event => {
      event.preventDefault()
      setProfileOpen(true, false, {
        messageId: message.id, mentionStart: mention.start, jid: mention.jid, phone: mention.phone,
        name: mention.label === '@…' ? '' : mention.label.slice(1), kind: 'person'
      })
    })
    return link
  }

  function messageTrigger(id) {
    return id ? historyEl.querySelector('[data-id="' + CSS.escape(id) + '"] .chat-message-toggle') : null
  }

  function messagePhotoTrigger(id) {
    return id ? historyEl.querySelector('[data-id="' + CSS.escape(id) + '"] .chat-media-expand') : null
  }

  function positionMessageMenu() {
    if (!messageMenu.matches(':popover-open') || !messageMenuTrigger) return
    const anchor = messageMenuTrigger.getBoundingClientRect()
    const bounds = historyEl.getBoundingClientRect()
    if (anchor.bottom <= bounds.top || anchor.top >= bounds.bottom) { closeMessageMenu(); return }
    const gap = 6
    messageMenu.style.maxHeight = Math.max(0, bounds.height - gap * 2) + 'px'
    const { width, height } = messageMenu.getBoundingClientRect()
    const above = anchor.top - bounds.top
    const below = bounds.bottom - anchor.bottom
    const top = below >= height + gap || below >= above ? anchor.bottom + gap : anchor.top - height - gap
    const left = messageMenuTrigger.matches(':dir(rtl)') ? anchor.left : anchor.right - width
    messageMenu.style.left = Math.max(bounds.left + gap, Math.min(left, bounds.right - width - gap)) + 'px'
    messageMenu.style.top = Math.max(bounds.top + gap, Math.min(top, bounds.bottom - height - gap)) + 'px'
  }

  function closeMessageMenu(restoreFocus = false) {
    if (messageMenu.matches(':popover-open')) messageMenu.hidePopover()
    if (messageMenuTrigger) {
      messageMenuTrigger.setAttribute('aria-expanded', 'false')
      if (restoreFocus) messageMenuTrigger.focus({ preventScroll: true })
    }
    messageMenuTrigger = null
  }

  function resetMessageActions() {
    blockContactDialog.close()
    closeConversationMenu()
    closeMessageMenu()
    closeMessageData()
    messageDialogTarget = null
    if (messageDialog.open) messageDialog.close()
    if (messageSelection) endMessageSelection(false)
  }

  function canSelectMessage(message) {
    return !message.deleted && !message.hidden && (message.canModify || message.canForward)
  }

  function selectedMessages() {
    return messages.filter(message => messageSelection?.ids.has(message.id) && canSelectMessage(message))
  }

  function updateMessageSelection() {
    selectionBar.hidden = !messageSelection
    composerEl.hidden = !currentJid || !!messageSelection
    if (!messageSelection) return
    const selected = selectedMessages()
    const count = new Intl.NumberFormat(i18n.locale).format(selected.length)
    const label = t('selectedMessages').replace('{count}', count)
    const status = selectionBar.querySelector('.chat-selection-count')
    if (status.textContent !== label) status.textContent = label
    selectionBar.querySelector('[data-selection=forward]').disabled = !online || !selected.length || selected.some(message => !message.canForward)
    selectionBar.querySelector('[data-selection=deleteMessage]').disabled = !online || !selected.length || selected.some(message => !message.canModify)
  }

  function selectionCheckbox(id) {
    return id ? historyEl.querySelector('.chat-message-checkbox[data-message-id="' + CSS.escape(id) + '"]') : null
  }

  function selectableMessageRow(message, article) {
    const row = el('div', 'chat-message-selection-row')
    article.inert = true
    if (canSelectMessage(message)) {
      const checkbox = el('input', 'chat-message-checkbox')
      checkbox.type = 'checkbox'
      checkbox.dataset.messageId = message.id
      checkbox.checked = messageSelection.ids.has(message.id)
      const preview = (message.displayText || message.text || mediaLabel(message.type)).slice(0, 120)
      checkbox.setAttribute('aria-label', t('selectMessage') + ' · ' + preview + ' · ' + formatTime(message.timestamp, true))
      checkbox.onchange = () => {
        if (checkbox.checked) messageSelection.ids.add(message.id)
        else messageSelection.ids.delete(message.id)
        updateMessageSelection()
      }
      row.onclick = event => {
        if (event.target !== checkbox) {
          checkbox.focus({ preventScroll: true })
          checkbox.click()
        }
      }
      row.append(checkbox)
    }
    row.append(article)
    return row
  }

  function startMessageSelection(id = null) {
    if (!messageSelection) {
      messageSelection = { id, ids: new Set(id ? [id] : []), keys: new Map() }
      closeEmojiPicker()
      stopTyping()
      renderMessageSelection(id)
    }
    const focusTarget = selectionCheckbox(id) || historyEl
    focusTarget.focus({ preventScroll: true })
  }

  function endMessageSelection(restoreFocus = true) {
    const { id } = messageSelection
    messageSelection = null
    renderMessageSelection(id)
    if (restoreFocus) (id ? messageTrigger(id) || historyEl : conversationMenuButton).focus({ preventScroll: true })
  }

  function renderMessageSelection(id) {
    const offset = messageTrigger(id)?.closest('.chat-message')?.getBoundingClientRect().top
    const previousTop = historyEl.scrollTop
    renderMessages()
    const updated = messageTrigger(id)?.closest('.chat-message')
    if (followBottom) historyEl.scrollTop = historyEl.scrollHeight
    else if (offset !== undefined && updated) historyEl.scrollTop += updated.getBoundingClientRect().top - offset
    else historyEl.scrollTop = previousTop
  }

  function actionButton(label, run, className = '') {
    const button = el('button', className, label)
    button.type = 'button'
    button.addEventListener('click', run)
    return button
  }

  function openMessageMenu(trigger, message) {
    if (messageMenuTrigger === trigger && messageMenu.matches(':popover-open')) { closeMessageMenu(true); return }
    closeMessageMenu()
    closeConversationMenu()
    const options = [
      [t('messageData'), () => openMessageData(message)]
    ]
    if (!message.deleted) {
      const viewOnce = isViewOnce(message)
      if (!viewOnce && !message.id.startsWith('local-')) options.push([t('reply'), () => startQuote(message)])
      if (message.text) options.push([t('copyMessage'), () => void copyMessage(message.displayText ?? message.text)])
      if (message.canModify) options.push([t('react'), () => showMessageDialog('react', message), !online || currentConversation?.canSend === false])
      if (message.canForward) options.push([t('forward'), () => showMessageDialog('forward', message), !online])
      if (message.canModify) {
        if (!viewOnce) options.push([t(message.starred ? 'unstarMessage' : 'starMessage'),
          () => void applyMessageAction(message, { action: 'star', starred: !message.starred }), !online])
        options.push([t('deleteMessage'), () => showMessageDialog('deleteMessage', message), !online, 'is-danger'])
      }
      if (canSelectMessage(message)) options.push([t('selectMessages'), () => startMessageSelection(message.id)])
    }
    messageMenu.replaceChildren(...options.map(([label, run, disabled, className]) => {
      const button = actionButton(label, () => { closeMessageMenu(true); run() }, className)
      button.disabled = !!disabled
      return button
    }))
    messageMenuTrigger = trigger
    trigger.setAttribute('aria-expanded', 'true')
    messageMenu.showPopover()
    positionMessageMenu()
    if (messageMenuTrigger) messageMenu.querySelector('button').focus({ preventScroll: true })
  }

  function messageFeedback(text, error = false) {
    hintEl.textContent = text
    hintEl.classList.toggle('is-error', error)
  }

  async function copyMessage(text) {
    const context = generation
    const jid = currentJid
    const active = () => opened && generation === context && jid === currentJid
    const copied = await copyToClipboard(text, active)
    if (active()) messageFeedback(t(copied ? 'copiedMessage' : 'copyFailed'), !copied)
  }

  async function copyToClipboard(text, active) {
    let copied = false
    try {
      if (navigator.clipboard) {
        await navigator.clipboard.writeText(text)
        copied = true
      }
    } catch {}
    if (!active()) return false
    if (!copied) {
      const previousFocus = document.activeElement
      const field = el('textarea', 'chat-clipboard')
      field.value = text
      field.readOnly = true
      shell.append(field)
      field.select()
      try { copied = document.execCommand('copy') } catch {}
      field.remove()
      previousFocus?.focus({ preventScroll: true })
    }
    return copied
  }

  function closeMessageData(restoreFocus = false) {
    if (!messageDataTarget) return
    const { message, controller } = messageDataTarget
    controller?.abort()
    messageDataTarget = null
    messageDataPanel.hidden = true
    if (restoreFocus) {
      (messageTrigger(message.id) || historyEl).focus({ preventScroll: true })
      void markRead()
    }
  }

  function openMessageData(message) {
    closeMessageData()
    setProfileOpen(false)
    closeEmojiPicker()
    const target = messageDataTarget = { message, jid: currentJid }
    messageDataPanel.hidden = false
    messageDataPanel.querySelector('.chat-message-data-content').scrollTop = 0
    messageDataPanel.querySelector('[role=status]').textContent = ''
    renderMessageData(target)
    messageDataPanel.querySelector('button').focus({ preventScroll: true })
    void refreshMessageData()
  }

  function renderMessageData(target) {
    const { message, receipts } = target
    const preview = messageDataPanel.querySelector('.chat-message-data-preview')
    const text = message.deleted ? t('deleted') : message.displayText || message.text || message.mediaName || mediaLabel(message.type)
    const quote = el('p', 'chat-message-dialog-quote', text)
    quote.dir = 'auto'
    const details = el('dl', 'chat-message-details')
    const sender = message.fromMe ? t('self') : message.senderName || currentConversation?.name || t('contact')
    const status = receipts?.status ?? message.status
    const data = [[t('messageFrom'), sender], [t('messageDate'), formatDateTime(message.timestamp)],
      [t('messageStatus'), message.deleted ? t('deleted') : message.fromMe ? statusLabel({ ...message, status }) : t('received')]]
    for (const [label, value] of data) details.append(el('dt', '', label), el('dd', '', value))
    preview.replaceChildren(quote, details)

    const sections = messageDataPanel.querySelector('.chat-message-receipts')
    sections.replaceChildren()
    if (!message.fromMe || message.deleted || message.id.startsWith('local-')) return
    const group = message.chatJid.endsWith('@g.us')
    const states = [['read', 4], ['delivered', 3]]
    if (message.type === 'audio' && (status >= 5 || receipts?.played.length)) states.unshift(['played', 5])
    for (const [key, level] of states) {
      const section = el('section', 'chat-message-receipt')
      section.append(el('h3', '', t(key)))
      const entries = receipts?.[key]
      if (entries?.length) {
        const list = el('ul')
        for (const entry of entries) {
          const item = el('li')
          if (group) {
            const name = el('bdi', '', entry.name)
            item.append(name)
          }
          if (entry.timestamp === null) item.append(el('span', '', t('receiptTimeUnavailable')))
          else {
            const time = el('time', '', formatDateTime(entry.timestamp))
            time.dateTime = new Date(entry.timestamp).toISOString()
            item.append(time)
          }
          list.append(item)
        }
        section.append(list)
      } else {
        section.append(el('p', '', status >= level ? t('receiptTimeUnavailable') : '—'))
      }
      sections.append(section)
    }
  }

  async function refreshMessageData() {
    const target = messageDataTarget
    if (!target || !target.message.fromMe || target.message.deleted || target.message.id.startsWith('local-') || !sessionId) return
    target.controller?.abort()
    const { signal } = target.controller = new AbortController()
    const status = messageDataPanel.querySelector('[role=status]')
    try {
      const path = '/api/chat/conversations/' + encodeURIComponent(target.jid) + '/messages/' + encodeURIComponent(target.message.id) + '/receipts'
      const receipts = await request(path, { signal })
      if (signal.aborted || messageDataTarget !== target) return
      target.receipts = receipts
      status.textContent = ''
      renderMessageData(target)
    } catch (error) {
      if (!signal.aborted && messageDataTarget === target) {
        status.classList.add('is-error')
        status.textContent = error.message || t('actionFailed')
      }
    }
  }

  function showMessageDialog(action, message, selection = null) {
    const body = messageDialog.querySelector('.chat-message-dialog-body')
    const status = messageDialog.querySelector('.chat-message-dialog-status')
    const items = selection ? message : [message]
    if (!items.length) return
    const target = { id: selection?.id ?? message.id, action, selection }
    const apply = selection
      ? actionBody => void applySelectedMessageAction(actionBody, target)
      : actionBody => void applyMessageAction(message, actionBody, target)
    messageDialogTarget = target
    body.replaceChildren()
    status.textContent = ''
    status.classList.remove('is-error')
    messageDialog.querySelector('h2').textContent = t(action)
    messageDialog.showModal()

    if (action === 'react') {
      const choices = el('div', 'chat-message-emoji')
      const react = text => apply({ action: 'react', text })
      const chooseEmoji = emoji => react(message.myReaction === emoji ? '' : emoji)
      for (const emoji of reactionChoices) {
        const button = actionButton(emoji, () => chooseEmoji(emoji))
        button.setAttribute('aria-pressed', String(message.myReaction === emoji))
        choices.append(button)
      }
      const panel = el('div', 'chat-emoji-panel chat-reaction-picker')
      const picker = setupEmojiPicker(panel, chooseEmoji, message.myReaction)
      body.append(choices, panel)
      if (message.myReaction) body.append(actionButton(t('removeReaction'), () => react('')))
      picker.refresh()
    } else if (action === 'forward') {
      target.refresh = () => { if (!target.busy) void renderForwardTargets(apply, target, body, status) }
      target.refresh()
    } else if (action === 'deleteMessage') {
      const canDeleteForEveryone = items.every(item => item.canDeleteForEveryone)
      const buttons = el('div', 'chat-message-dialog-actions')
      buttons.append(actionButton(t('deleteForMe'),
        () => apply({ action: 'delete', scope: 'me' }), 'chat-message-confirm is-danger'))
      if (canDeleteForEveryone) {
        buttons.append(actionButton(t('deleteForEveryone'),
          () => apply({ action: 'delete', scope: 'everyone' }), 'chat-message-confirm is-danger'))
      }
      const prompt = canDeleteForEveryone
        ? (selection ? 'deleteSelectedScope' : 'deleteScope')
        : (selection ? 'deleteSelectedPrompt' : 'deletePrompt')
      body.append(el('p', '', t(prompt)), buttons)
    }
  }

  async function renderForwardTargets(apply, target, body, status) {
    const load = target.load = (target.load || 0) + 1
    const selected = body.querySelector('select')?.value
    const active = () => messageDialogTarget === target && messageDialog.open && target.load === load
    body.replaceChildren()
    status.textContent = t('loading')
    status.classList.remove('is-error')
    try {
      const items = await request('/api/chat/conversations')
      if (!active()) return
      if (!items.length) { status.textContent = t('emptyList'); return }
      status.textContent = ''
      const label = el('label', '', t('forwardTo'))
      const select = el('select')
      select.append(new Option('', ''))
      for (const conversation of items) {
        const option = new Option(conversationName(conversation), conversation.jid)
        option.disabled = conversation.canSend === false
        select.append(option)
        if (conversation.jid === selected && !option.disabled) select.value = conversation.jid
      }
      label.append(select)
      const keys = target.keys ??= new Map()
      const button = actionButton(t('forward'), () => {
        const to = select.value
        if (!to || select.selectedOptions[0]?.disabled) return
        if (!target.selection && !keys.has(to)) keys.set(to, makeKey())
        apply({ action: 'forward', to, key: keys.get(to) })
      }, 'chat-message-confirm')
      const update = () => { button.disabled = !select.value || select.selectedOptions[0]?.disabled }
      update()
      select.addEventListener('change', update)
      body.append(label, button)
      select.focus()
    } catch (error) {
      if (!active()) return
      status.textContent = error.message || t('actionFailed')
      status.classList.add('is-error')
    }
  }

  function submitMessageAction(jid, id, body) {
    const path = '/api/chat/conversations/' + encodeURIComponent(jid) + '/messages/' + encodeURIComponent(id) + '/actions'
    return request(path, { method: 'POST', body })
  }

  function updateMessageAfterAction(changed) {
    messages = messages.map(item => item.id === changed.id ? { ...item, ...changed } : item)
    discardRestrictedMedia(changed)
    if (messageDataTarget?.message.id === changed.id) {
      const updated = messages.find(item => item.id === changed.id)
      if (updated) messageDataTarget.message = updated
      if (messageDataPanel && !messageDataPanel.hidden) renderMessageData(messageDataTarget)
    }
  }

  async function applySelectedMessageAction(body, target) {
    const { selection } = target
    if (target.busy || selection !== messageSelection) return
    const jid = currentJid, session = sessionId, seq = messageSeq
    const active = () => currentHistory(jid, seq) && sessionId === session && messageSelection === selection &&
      messageDialogTarget === target && messageDialog.open
    const selected = selectedMessages()
    const status = messageDialog.querySelector('.chat-message-dialog-status')
    const forwarding = body.action === 'forward'
    if (!selected.length || selected.some(message => forwarding ? !message.canForward :
      !message.canModify || (body.scope === 'everyone' && !message.canDeleteForEveryone))) {
      status.textContent = t('actionFailed')
      status.classList.add('is-error')
      return
    }

    const controls = [...messageDialog.querySelectorAll(':is(button, select):enabled')]
    target.busy = true
    for (const control of controls) control.disabled = true
    status.textContent = t('loading')
    status.classList.remove('is-error')
    let completed = 0
    try {
      for (const message of selected) {
        const { id } = message
        const pending = session + '\n' + jid + '\n' + id
        if (pendingMessageActions.has(pending)) throw new Error(t('actionFailed'))
        pendingMessageActions.add(pending)
        try {
          const action = { ...body }
          if (forwarding) {
            const key = body.to + '\n' + id
            if (!selection.keys.has(key)) selection.keys.set(key, makeKey())
            action.key = selection.keys.get(key)
          }
          const changed = await submitMessageAction(jid, id, action)
          if (!active()) return
          if (!forwarding) updateMessageAfterAction(changed)
          selection.ids.delete(id)
          completed++
        } finally {
          pendingMessageActions.delete(pending)
        }
      }
      endMessageSelection(false)
      messageDialog.close()
      if (forwarding) messageFeedback(t('forwardedSelection'))
    } catch (error) {
      if (!active()) return
      renderMessageSelection(selection.id)
      if (forwarding && error.errorKey === 'recipientBlocked' && error.submission === 'not_submitted') {
        await renderForwardTargets(actionBody => void applySelectedMessageAction(actionBody, target), target,
          messageDialog.querySelector('.chat-message-dialog-body'), status)
        if (!active()) return
      }
      const detail = error.message || t('actionFailed')
      status.textContent = completed ? t('selectionPartiallyCompleted') + ' ' + detail : detail
      status.classList.add('is-error')
    } finally {
      target.busy = false
      for (const control of controls) control.disabled = false
    }
  }

  async function applyMessageAction(message, body, target = null) {
    if (body.action === 'react' && currentConversation?.canSend === false) return
    const { id } = message
    const jid = currentJid, session = sessionId, context = generation
    const pending = session + '\n' + jid + '\n' + id
    if (pendingMessageActions.has(pending)) return
    pendingMessageActions.add(pending)
    const activeChat = () => opened && generation === context && currentJid === jid && sessionId === session
    const activeDialog = () => target && messageDialogTarget === target && messageDialog.open
    const controls = activeDialog() ? [...messageDialog.querySelectorAll('.chat-message-dialog-body :is(button, select, input):enabled')] : []
    for (const control of controls) control.disabled = true
    try {
      const changed = await submitMessageAction(jid, id, body)
      if (!activeChat()) return
      if (body.action === 'forward') messageFeedback(t('forwarded'))
      else {
        const focusedTrigger = document.activeElement === messageTrigger(id)
        const previousTop = historyEl.scrollTop
        updateMessageAfterAction(changed)
        renderMessages()
        if (followBottom) scrollToBottom()
        else historyEl.scrollTop = previousTop
        if (focusedTrigger) (messageTrigger(id) || historyEl).focus({ preventScroll: true })
      }
      if (activeDialog()) messageDialog.close()
    } catch (error) {
      if (!activeChat()) return
      if (error.errorKey === 'recipientBlocked' && error.submission === 'not_submitted') {
        if (body.action === 'react') {
          updateCurrentConversation({ ...currentConversation, canSend: false })
          void loadMessages(jid)
        } else if (body.action === 'forward' && activeDialog()) {
          target.refresh()
        }
        return
      }
      if (activeDialog()) {
        const status = messageDialog.querySelector('.chat-message-dialog-status')
        status.textContent = error.message || t('actionFailed')
        status.classList.add('is-error')
      } else {
        messageFeedback(error.message || t('actionFailed'), true)
      }
    } finally {
      pendingMessageActions.delete(pending)
      for (const control of controls) control.disabled = false
    }
  }

  function renderMedia(container, message, allowAutoload = true) {
    if (message.mediaStatus === 'view_once_unavailable') {
      container.replaceChildren(el('p', 'chat-media-note', t('viewOncePhoneOnly')))
      return
    }
    if (message.mediaStatus === 'view_once_opened') {
      container.replaceChildren(el('p', 'chat-media-note', t('viewOnceOpened')))
      return
    }
    const key = message.chatJid + '\n' + message.id
    if (message.mediaStatus === 'view_once') {
      const pending = mediaLoading.has(key)
      const error = mediaErrors.get(key)
      const button = el('button', 'chat-media-button chat-view-once-button')
      button.type = 'button'
      button.innerHTML = '<svg aria-hidden="true"><use href="#eye"/></svg>'
      const label = message.type === 'video' ? t('viewOnceVideo')
        : message.type === 'audio' ? t('viewOnceAudio') : t('viewOncePhoto')
      button.append(el('span', '', error ? t('retry') + ' · ' + label : label))
      button.disabled = pending
      button.onclick = () => void loadViewOnce(container, message, button)
      container.replaceChildren(button)
      if (error) container.prepend(el('p', 'chat-media-note', error))
      return
    }
    const cached = mediaUrls.get(key)
    if (cached) { renderMediaContent(container, message, cached); return }
    const pending = mediaLoading.get(key)
    const error = mediaErrors.get(key)
    const button = el('button', 'chat-media-button')
    button.type = 'button'
    button.innerHTML = '<svg aria-hidden="true"><use href="#chat-download"/></svg>'
    const label = message.type === 'audio' ? t('openAudio') : t('loadMedia') + mediaLabel(message.type)
    button.append(el('span', '', error ? t('retry') + ' · ' + mediaLabel(message.type) : label))
    if (pending) {
      pending.containers.set(container, allowAutoload)
      button.disabled = true
    }
    button.onclick = () => {
      mediaObserver.unobserve(button)
      void loadMedia(container, message, button, allowAutoload)
    }
    container.replaceChildren(button)
    if (error) container.prepend(el('p', 'chat-media-note', error))
    if (!pending && !error && allowAutoload && autoLoadMedia) mediaObserver.observe(button)
  }

  function quoteThumbnail(jid, id) {
    const tile = el('span', 'chat-quote-thumbnail')
    tile.dataset.jid = jid
    tile.dataset.id = id
    quoteThumbnailObserver.observe(tile)
    return tile
  }

  async function showQuoteThumbnail(tile) {
    const { jid, id } = tile.dataset
    const key = 'thumbnail\n' + jid + '\n' + id
    const { signal } = mediaRequests
    let pending = quoteThumbnails.get(key)
    if (!pending) {
      const headers = { 'X-WhatsApp-Session': sessionId }
      const params = new URLSearchParams({ jid, id, thumbnail: '1' })
      const current = () => quoteThumbnails.get(key) === pending && !signal.aborted
      const forget = () => { if (current()) quoteThumbnails.delete(key) }
      pending = panelFetch('/api/chat/media?' + params, { headers, signal }).then(async response => {
        if (!current()) return null
        if (response.headers.get('X-Session-Changed')) { handleSessionChanged(); return null }
        if (!response.ok) {
          if (response.status === 429 || response.status >= 500) forget()
          return null
        }
        const blob = await response.blob()
        if (!current()) return null
        const url = URL.createObjectURL(blob)
        mediaUrls.set(key, url)
        return url
      }).catch(() => { forget(); return null })
      quoteThumbnails.set(key, pending)
    }
    const url = await pending
    if (!tile.isConnected || signal.aborted) return
    if (!url || quoteThumbnails.get(key) !== pending) { tile.remove(); return }
    const image = el('img')
    image.alt = ''
    image.src = url
    tile.append(image)
  }

  function cleanupViewOnce() {
    const target = viewOnceTarget
    viewOnceTarget = null
    if (!viewOnceDialog) return target
    const content = viewOnceDialog.querySelector('.chat-view-once-content')
    for (const media of content.querySelectorAll('video, audio')) {
      try { media.pause() } catch {}
      media.removeAttribute('src')
      try { media.load() } catch {}
    }
    content.replaceChildren()
    if (target?.url) { try { URL.revokeObjectURL(target.url) } catch {} }
    return target
  }

  function openViewOnce(message, url) {
    if (viewOnceDialog.open) viewOnceDialog.close()
    cleanupViewOnce()
    const content = viewOnceDialog.querySelector('.chat-view-once-content')
    const label = message.type === 'video' ? 'viewOnceVideo'
      : message.type === 'audio' ? 'viewOnceAudio' : 'viewOncePhoto'
    viewOnceDialog.dataset.label = label
    viewOnceDialog.setAttribute('aria-label', t(label))
    let node
    if (message.type === 'image') {
      node = el('img')
      node.alt = t(label)
      node.src = url
    } else if (message.type === 'video') {
      node = el('video')
      node.src = url
      node.controls = true
      node.setAttribute('controlslist', 'nodownload')
      node.autoplay = true
      node.playsInline = true
    } else {
      node = el('audio')
      node.src = url
      node.controls = true
      node.setAttribute('controlslist', 'nodownload')
      node.autoplay = true
    }
    content.append(node)
    viewOnceTarget = { id: message.id, jid: message.chatJid, url, context: generation }
    viewOnceDialog.showModal()
    if (node.matches('video, audio')) node.play().catch(() => {})
  }

  // Os URLs blob não conservam Content-Disposition nem a política da resposta.
  async function mediaBlob(response) {
    const blob = await response.blob()
    return response.headers.get('Content-Disposition')?.startsWith('inline;')
      ? blob : blob.slice(0, blob.size, 'application/octet-stream')
  }

  async function loadViewOnce(container, message, button) {
    const key = message.chatJid + '\n' + message.id
    if (mediaLoading.has(key)) return
    const activeChat = currentJid
    const pending = { viewOnce: true }
    const { signal } = mediaRequests
    const current = () => !signal.aborted && mediaLoading.get(key) === pending
    mediaLoading.set(key, pending)
    mediaErrors.delete(key)
    button.disabled = true
    try {
      const headers = {}
      if (sessionId) headers['X-WhatsApp-Session'] = sessionId
      const params = new URLSearchParams({ jid: message.chatJid, id: message.id })
      const response = await panelFetch('/api/chat/media?' + params, { headers, signal })
      if (!current()) return
      if (response.headers.get('X-Session-Changed')) { handleSessionChanged(); return }
      if (!response.ok) throw new Error(t('unavailable'))
      const blob = await mediaBlob(response)
      if (!current() || currentJid !== activeChat) return
      const url = URL.createObjectURL(blob)
      const opened = { ...message, mediaStatus: 'view_once_opened' }
      const local = messages.find(item => item.id === message.id && item.chatJid === message.chatJid)
      if (local) local.mediaStatus = 'view_once_opened'
      if (messageDataTarget?.message.id === message.id) messageDataTarget.message.mediaStatus = 'view_once_opened'
      if (container.isConnected) renderMedia(container, opened, false)
      openViewOnce(message, url)
    } catch (error) {
      if (!current()) return
      mediaErrors.set(key, error.message || t('unavailable'))
      mediaLoading.delete(key)
      if (container.isConnected) renderMedia(container, message, false)
    } finally {
      if (current()) mediaLoading.delete(key)
    }
  }

  async function loadMedia(container, message, button, allowAutoload = true) {
    const key = message.chatJid + '\n' + message.id
    if (mediaLoading.has(key)) return
    const pending = { containers: new Map([[container, allowAutoload]]) }
    const { signal } = mediaRequests
    const current = () => !signal.aborted && mediaLoading.get(key) === pending
    mediaLoading.set(key, pending)
    mediaErrors.delete(key)
    button.disabled = true
    try {
      const headers = {}
      if (sessionId) headers['X-WhatsApp-Session'] = sessionId
      const params = new URLSearchParams({ jid: message.chatJid, id: message.id })
      const response = await panelFetch('/api/chat/media?' + params, { headers, signal })
      if (!current()) return
      if (response.headers.get('X-Session-Changed')) { handleSessionChanged(); return }
      if (!response.ok) throw new Error(t('unavailable'))
      const blob = await mediaBlob(response)
      if (!current()) return
      const url = URL.createObjectURL(blob)
      mediaUrls.set(key, url)
      for (const target of pending.containers.keys()) {
        if (!target.isConnected) continue
        renderMediaContent(target, message, url)
        if (followBottom && historyEl.contains(target)) scrollToBottom()
      }
    } catch (error) {
      if (!current()) return
      mediaErrors.set(key, error.message || t('unavailable'))
      mediaLoading.delete(key)
      for (const [target, auto] of pending.containers) {
        if (target.isConnected) renderMedia(target, message, auto)
      }
    } finally { if (current()) mediaLoading.delete(key) }
  }

  function renderMediaContent(container, message, url) {
    const mime = message.mediaMime || ''
    const name = message.mediaName || mediaLabel(message.type)
    let node
    if (message.type === 'image' || message.type === 'sticker') {
      node = el('img', 'chat-media-image' + (message.type === 'sticker' ? ' chat-media-sticker' : '')); node.src = url; node.alt = name; node.loading = 'lazy'
      node.addEventListener('load', () => { if (followBottom && currentJid === message.chatJid) scrollToBottom() })
    } else if (message.type === 'video') {
      node = el('video', 'chat-media-video'); node.src = url; node.controls = true; node.preload = 'metadata'
    } else if (message.type === 'audio') {
      node = el('audio', 'chat-audio'); node.src = url; node.controls = true; node.preload = 'metadata'
    } else if (/^image\/(?:jpeg|png|gif|webp|avif|bmp)$/i.test(mime)) {
      node = el('img', 'chat-media-image'); node.src = url; node.alt = name
    } else {
      node = el('a', 'chat-media-link', name); node.href = url; node.download = name
    }
    if (node.matches('img:not(.chat-media-sticker)')) {
      const thumbnail = node
      node = el('button', 'chat-media-expand')
      node.type = 'button'
      node.setAttribute('aria-label', message.mediaName ? t('expandImage') + ' · ' + name : t('expandImage'))
      node.setAttribute('aria-haspopup', 'dialog')
      node.append(thumbnail)
      node.onclick = () => openPhoto(thumbnail, node, 'image', name)
    }
    container.replaceChildren(node)
  }

  function openPhoto(image, trigger, label, alt) {
    if (photoDialog.open) return
    const photo = photoDialog.querySelector('img')
    const message = trigger.closest('.chat-message')
    photoTrigger = message ? { element: trigger, id: message.dataset.id, jid: currentJid, context: generation } : null
    photoDialog.dataset.label = label
    photoDialog.setAttribute('aria-label', t(label))
    photoDialog.style.setProperty('--chat-photo-ratio', image.naturalWidth / image.naturalHeight || 1)
    photo.alt = alt
    photo.src = image.src
    trigger.focus({ preventScroll: true })
    photoDialog.showModal()
  }

  function startQuote(message) {
    if (sending || !message || message.deleted || isViewOnce(message)) return
    clearQuote()
    quoteTarget = message
    quoteText.textContent = message.displayText || message.text || mediaLabel(message.type)
    quoteEl.hidden = false
    if (message.type === 'image') quoteEl.insertBefore(quoteThumbnail(message.chatJid, message.id), quoteEl.lastElementChild)
    textarea.focus()
  }
  function clearQuote() {
    quoteTarget = null
    quoteEl.hidden = true
    const thumbnail = quoteEl.querySelector('.chat-quote-thumbnail')
    if (thumbnail) {
      quoteThumbnailObserver.unobserve(thumbnail)
      thumbnail.remove()
    }
    if (blockedKey) {
      blockedKey = null
      attemptKey = null
      hintEl.textContent = ''
      hintEl.classList.remove('is-error')
    }
  }

  function saveBlockedDraft() {
    if (!currentJid || !sessionId || sending || !retainBlockedDraft || (!textarea.value && !attachment)) return
    blockedDrafts.set(currentConversation.jid, {
      sessionId, text: textarea.value, attachment, quote: quoteTarget, blockedKey, attemptKey, hint: hintEl.textContent
    })
  }

  function restoreBlockedDraft(jid) {
    const draft = blockedDrafts.get(jid)
    if (!draft || draft.sessionId !== sessionId) return
    blockedDrafts.delete(jid)
    retainBlockedDraft = true
    textarea.value = draft.text
    if (draft.attachment) {
      attachment = { ...draft.attachment, previewUrl: URL.createObjectURL(draft.attachment.file) }
      renderAttachment()
    }
    if (draft.quote) startQuote(draft.quote)
    blockedKey = draft.blockedKey
    attemptKey = draft.attemptKey
    hintEl.textContent = draft.hint
    hintEl.classList.toggle('is-error', !!blockedKey)
    autoGrow()
  }

  function renderAttachment() {
    if (!attachment) return
    attachmentEl.hidden = false
    attachmentImg.src = attachment.previewUrl
    attachmentImg.alt = attachment.name
    attachmentName.textContent = attachment.name
    const kb = Math.max(1, Math.round(attachment.file.size / 1024))
    attachmentMeta.textContent = t('imageReady') + ' · ' + kb + ' KB'
    textarea.placeholder = t('caption')
    textarea.setAttribute('aria-label', t('caption'))
  }

  function clearAttachment(revoke = true) {
    if (revoke && attachment?.previewUrl) {
      try { URL.revokeObjectURL(attachment.previewUrl) } catch {}
    }
    attachment = null
    if (attachmentEl) {
      attachmentEl.hidden = true
      attachmentImg.removeAttribute('src')
      attachmentImg.alt = ''
    }
    if (fileInput) fileInput.value = ''
    if (textarea) {
      textarea.placeholder = t('composer')
      textarea.setAttribute('aria-label', t('composer'))
    }
    if (sendBtn) updateComposer()
  }

  async function handleFileSelected() {
    const input = fileInput
    const file = input.files?.[0]
    if (!file || sending) return
    input.value = ''
    const jid = currentJid
    const seq = messageSeq
    const current = () => currentHistory(jid, seq) && !sending
    if (!/^image\/(jpeg|png|webp)$/.test(file.type)) {
      hintEl.textContent = t('invalidImage'); hintEl.classList.add('is-error'); return
    }
    if (file.size > 5 * 1024 * 1024) {
      hintEl.textContent = t('imageTooLarge'); hintEl.classList.add('is-error'); return
    }
    try {
      const dataUrl = await new Promise((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => resolve(String(reader.result || ''))
        reader.onerror = () => reject(new Error(t('invalidImage')))
        reader.readAsDataURL(file)
      })
      if (!current()) return
      clearAttachment(true)
      attachment = { dataUrl, mime: file.type, name: file.name || 'imagem', file, previewUrl: URL.createObjectURL(file) }
      hintEl.textContent = ''; hintEl.classList.remove('is-error')
      blockedKey = null; attemptKey = null
      renderAttachment()
      updateComposer()
      textarea.focus()
    } catch (error) {
      if (current()) { hintEl.textContent = error.message || t('invalidImage'); hintEl.classList.add('is-error') }
    }
  }

  function normalizeEmojiQuery(value) {
    return String(value || '').normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase(typeof i18n !== 'undefined' ? i18n.locale : 'pt-PT')
  }

  function setupEmojiPicker(panel, onChoose, selected) {
    panel.innerHTML = `
      <div class="chat-emoji-search"><input type="search" autocomplete="off" maxlength="80"></div>
      <div class="chat-emoji-tabs" role="tablist"></div>
      <div class="chat-emoji-list" role="listbox"></div>`
    const emojiSearch = panel.querySelector('input')
    const emojiTabs = panel.querySelector('.chat-emoji-tabs')
    const emojiList = panel.querySelector('.chat-emoji-list')
    const groups = Array.isArray(window.WHATSAPP_EMOJIS) ? window.WHATSAPP_EMOJIS : []
    let emojiCategory = groups[0]?.id

    emojiSearch.addEventListener('input', renderEmojiList)

    function refresh() {
      emojiSearch.placeholder = t('searchEmojis')
      emojiSearch.setAttribute('aria-label', t('searchEmojis'))
      renderEmojiTabs()
      renderEmojiList()
    }

    function renderEmojiTabs() {
      const fragment = document.createDocumentFragment()
      for (const group of groups) {
        const button = el('button', '', group.icon)
        button.type = 'button'
        button.setAttribute('role', 'tab')
        button.setAttribute('aria-selected', String(group.id === emojiCategory))
        button.setAttribute('aria-label', group.name)
        button.title = group.name
        button.onclick = () => { emojiCategory = group.id; emojiSearch.value = ''; renderEmojiTabs(); renderEmojiList() }
        fragment.append(button)
      }
      emojiTabs.replaceChildren(fragment)
    }

    function renderEmojiList() {
      const query = normalizeEmojiQuery(emojiSearch.value.trim())
      const terms = query.split(/\s+/).filter(Boolean)
      let items = []
      if (terms.length) {
        for (const group of groups) {
          for (const [emoji, keywords] of group.emojis) {
            const text = normalizeEmojiQuery(emoji + ' ' + keywords)
            if (terms.every(term => text.includes(term))) items.push(emoji)
            if (items.length >= 240) break
          }
          if (items.length >= 240) break
        }
      } else {
        const group = groups.find(item => item.id === emojiCategory) || groups[0]
        if (group) items = group.emojis.map(([emoji]) => emoji)
      }
      const fragment = document.createDocumentFragment()
      if (!items.length) fragment.append(el('p', 'chat-emoji-empty', t('noEmojis')))
      for (const emoji of items) {
        const button = el('button', '', emoji)
        button.type = 'button'
        button.setAttribute('role', 'option')
        button.setAttribute('aria-label', emoji)
        if (selected !== undefined) button.setAttribute('aria-selected', String(selected === emoji))
        button.onclick = () => onChoose(emoji)
        fragment.append(button)
      }
      emojiList.replaceChildren(fragment)
      emojiList.scrollTop = 0
    }

    return { refresh, reset() { emojiSearch.value = ''; refresh() } }
  }

  function insertEmoji(emoji) {
    const start = textarea.selectionStart ?? textarea.value.length
    const end = textarea.selectionEnd ?? start
    if (textarea.value.length - (end - start) + emoji.length > 4096) return
    textarea.setRangeText(emoji, start, end, 'end')
    textarea.focus()
    textarea.dispatchEvent(new Event('input', { bubbles: true }))
  }

  function closeEmojiPicker() {
    if (!emojiPanel) return
    emojiOpen = false
    emojiPanel.hidden = true
    emojiBtn?.setAttribute('aria-expanded', 'false')
  }

  function toggleEmojiPicker() {
    if (!emojiPanel) return
    if (emojiOpen) { closeEmojiPicker(); textarea.focus(); return }
    emojiOpen = true
    emojiPanel.hidden = false
    emojiBtn.setAttribute('aria-expanded', 'true')
    composerEmojiPicker.reset()
  }

  function makeKey() {
    const bytes = crypto.getRandomValues(new Uint8Array(16))
    return Array.from(bytes, value => value.toString(16).padStart(2, '0')).join('')
  }

  async function sendMessage() {
    const text = textarea.value
    const outgoingAttachment = attachment
    if (sending || blockedKey || !online || !currentJid || currentConversation?.canSend === false) return
    if (!text.trim() && !outgoingAttachment) return
    if (text.length > 4096 || (text.trim() && !chatVisible.test(text))) {
      hintEl.textContent = t('invalid'); hintEl.classList.add('is-error'); return
    }
    const jid = currentJid
    const seq = messageSeq
    const key = attemptKey || makeKey()
    const quoted = quoteTarget
    attemptKey = key
    const operation = sending = {}
    const stillCurrent = () => sending === operation && currentHistory(jid, seq)
    hintEl.textContent = ''; hintEl.classList.remove('is-error')
    stopTyping(); closeEmojiPicker()
    updateComposer()
    const optimisticId = 'local-' + key
    const localMediaKey = jid + '\n' + optimisticId
    if (outgoingAttachment) mediaUrls.set(localMediaKey, outgoingAttachment.previewUrl)
    const optimistic = {
      id: optimisticId, chatJid: jid, fromMe: true, sender: null, senderName: null, timestamp: Date.now(),
      type: outgoingAttachment ? 'image' : 'text', text, status: 1,
      quotedId: quoted?.id ?? null, quotedText: quoted?.text ?? null, quotedType: quoted?.type ?? null,
      mediaMime: outgoingAttachment?.mime ?? null, mediaName: outgoingAttachment?.name ?? null,
      mediaStatus: outgoingAttachment ? 'local' : null, deleted: false, edited: false
    }
    messages.push(optimistic)
    renderMessages(); scrollToBottom()
    emoticonReplacement = null
    textarea.value = ''; autoGrow(); clearAttachment(false)
    try {
      const body = { text, key, ...(quoted ? { replyTo: quoted.id } : {}), ...(outgoingAttachment ? { image: outgoingAttachment.dataUrl } : {}) }
      const saved = await request('/api/chat/conversations/' + encodeURIComponent(jid) + '/messages', { method: 'POST', body })
      if (stillCurrent()) {
        messages = messages.filter(message => message.id !== optimistic.id)
        const index = messages.findIndex(message => message.id === saved.id)
        if (index >= 0) messages[index] = saved; else messages.push(saved)
        messages.sort((a, b) => a.timestamp - b.timestamp || a.id.localeCompare(b.id))
        if (outgoingAttachment) {
          mediaUrls.delete(localMediaKey)
          mediaUrls.set(jid + '\n' + saved.id, outgoingAttachment.previewUrl)
        }
        attemptKey = null; blockedKey = null; clearQuote()
        retainBlockedDraft = currentConversation?.canSend === false
        renderMessages(); scrollToBottom()
      } else if (outgoingAttachment) {
        mediaUrls.delete(localMediaKey)
        URL.revokeObjectURL(outgoingAttachment.previewUrl)
      }
      if (stillCurrent()) void loadConversations()
    } catch (error) {
      mediaUrls.delete(localMediaKey)
      if (stillCurrent()) {
        messages = messages.filter(message => message.id !== optimistic.id)
        textarea.value = text; autoGrow()
        if (outgoingAttachment) { attachment = outgoingAttachment; renderAttachment() }
        renderMessages()
        if (error.errorKey === 'recipientBlocked' && error.submission === 'not_submitted') {
          attemptKey = null
          updateCurrentConversation({ ...currentConversation, canSend: false })
        } else if (error.submission === 'unknown') {
          blockedKey = key
          hintEl.textContent = t('uncertain')
          hintEl.classList.add('is-error')
        } else if (error.submission === 'not_submitted' || error.status === 409) {
          attemptKey = null
          hintEl.textContent = error.message
          hintEl.classList.remove('is-error')
        } else {
          blockedKey = key
          hintEl.textContent = error.status && error.status < 500 ? error.message : t('uncertain')
          hintEl.classList.add('is-error')
        }
        void loadMessages(jid)
      } else if (outgoingAttachment) URL.revokeObjectURL(outgoingAttachment.previewUrl)
    } finally {
      if (stillCurrent()) {
        sending = null
        updateComposer()
      }
    }
  }

  async function markRead() {
    const jid = currentJid, seq = messageSeq, session = sessionId
    const sameConversation = () => currentHistory(jid, seq) && sessionId === session
    const canRead = () => sameConversation() && latestReady && online && session && conversationVisible()
    if (!canRead() || reading?.seq === seq) return
    // Consumir a abertura apenas quando o histórico estiver visível. Uma atualização
    // posterior deve preservar uma marca manual feita na conversa já aberta.
    const opening = openingRead && currentConversation?.manualUnread
    openingRead = false
    if (currentConversation?.manualUnread ? !opening : currentConversation?.unread === 0) return
    const batch = { seq }
    reading = batch
    try {
      do {
        const { read, unread } = await request('/api/chat/conversations/' + encodeURIComponent(jid) + '/read', { method: 'POST', body: {} })
        if (!sameConversation()) return
        if (currentConversation) Object.assign(currentConversation, { unread, manualUnread: false })
        const found = conversations.find(item => item.jid === jid)
        if (found) { Object.assign(found, { unread, manualUnread: false }); renderList() }
        if (!read || !unread) return
      } while (canRead())
    } catch (error) {
      if (opening && sameConversation()) messageFeedback(error.message || t('actionFailed'), true)
    } finally {
      if (reading === batch) reading = undefined
    }
  }

  function notifyTyping() {
    if (!online || !currentJid || currentConversation?.canSend === false) return
    if (!typing) { typing = true; void request('/api/chat/conversations/' + encodeURIComponent(currentJid) + '/typing', { method: 'POST', body: { typing: true } }).catch(() => {}) }
    clearTimeout(typingTimer)
    typingTimer = setTimeout(stopTyping, 2500)
  }
  function stopTyping() {
    clearTimeout(typingTimer)
    if (!typing) return
    typing = false
    if (online && currentJid) void request('/api/chat/conversations/' + encodeURIComponent(currentJid) + '/typing', { method: 'POST', body: { typing: false } }).catch(() => {})
  }

  function onVisibility() {
    subscribePresence()
    if (!opened) return
    if (document.visibilityState === 'visible') { void markRead(); void pollStatus() }
    else {
      clearRemotePresence()
      if (currentJid) renderConversationHeader()
    }
  }
  function onLocale() {
    if (!opened) return
    configureDates()
    updateTexts(); renderList(); renderConversation()
    blockContactDialog.close()
    closeConversationMenu(true)
    if (messageDataTarget) renderMessageData(messageDataTarget)
    if (!profileEl.hidden) renderProfile()
    if (searchEl.value.trim()) void loadConversations()
  }

  function scheduleEventRefresh(event) {
    if (event?.type === 'favorite') {
      chatFavorites.update(sessionId, event.recipient)
      return
    }
    if (event?.type === 'conversation-cleared') {
      if (clearRequest?.jid === event.jid) clearRequest.cleared = true
      clearLocalHistory(event.jid)
      return
    }
    if (event?.type === 'conversation-deleted') {
      forgetConversation(event.jid)
      return
    }
    if (event?.type === 'connection') {
      if (event.reset) handleSessionChanged()
      if (event.online === false) {
        clearRemotePresence()
        if (currentJid) renderConversationHeader()
      }
      if (event.online === true) subscribePresence()
      void pollStatus(true)
      return
    }
    if (event?.type === 'clear') {
      directory = openingContact = null
      stopTyping(); closeNewConversation(false); blockedDrafts.clear(); clearMedia(); resetHistory(); listSeq++; conversations = []; currentJid = null; showingArchived = false; listError = null
      renderList(); renderConversation()
      return
    }
    if (event?.type === 'history') historyImported = true
    if (event?.type === 'history-done') { void refreshAll(); return }
    if (event?.type === 'blocks') {
      messageDialogTarget?.refresh?.()
      void loadConversations()
      if (currentJid) void loadMessages(currentJid)
      return
    }
    if (event?.type === 'conversation') {
      directory = null
      messageDialogTarget?.refresh?.()
      void refreshMessageData()
    }
    if (event?.type === 'presence') {
      if (event.jid === currentJid && online && shell.dataset.mobileView === 'chat' && document.visibilityState === 'visible') {
        if (event.snapshot && remotePresenceKnown) return
        if (!event.snapshot) {
          clearTimeout(remoteActivityTimer)
          remoteActivity = event.status === 'composing' ? 'typing' : event.status === 'recording' ? 'recording' : null
          if (remoteActivity) remoteActivityTimer = setTimeout(() => { remoteActivity = null; renderConversationHeader() }, 8000)
        }
        if (event.status === 'available' || event.status === 'unavailable') {
          // A transição pode chegar antes de o WhatsApp disponibilizar a hora.
          const refreshLastSeen = !event.snapshot && remoteOnline && event.status === 'unavailable' && event.lastSeen == null
          remotePresenceKnown = true
          remoteOnline = event.status === 'available'
          remoteLastSeen = remoteOnline ? null : event.lastSeen
          if (refreshLastSeen) subscribePresence()
        }
        renderConversationHeader()
      }
      return
    }
    if (event?.type === 'message' && (event.jid === currentJid || event.jid === currentConversation?.jid)) {
      if (event.update) {
        const ids = event.receiptIds ?? event.ids ?? (event.id ? [event.id] : null)
        historyUpdates ||= !ids || (latestPageStart !== null &&
          messages.some(message => message.timestamp <= latestPageStart && ids.includes(message.id)))
      }
      if (messageDataTarget) {
        const id = messageDataTarget.message.id
        if (event.receiptIds ? event.receiptIds.includes(id) : !event.id || event.id === id) void refreshMessageData()
      }
      if (event.update || !event.history) {
        const message = messages.find(item => item.id === event.id)
        if (message) { if (message.status < 2) message.status = 2; renderMessages() }
      }
    }
    if (eventTimer !== null) return
    eventTimer = setTimeout(() => {
      eventTimer = null
      if (!opened) return
      void loadConversations()
      if (currentJid) void loadMessages(currentJid)
    }, 350)
  }

  async function readStream(streamGeneration) {
    let attempt = 0
    let waitOverride = 0
    while (opened && continueStream && streamGeneration === generation) {
      const controller = new AbortController()
      streamAbort = controller
      try {
        const headers = {}
        if (sessionId) headers['X-WhatsApp-Session'] = sessionId
        const response = await panelFetch('/api/chat/events', { headers, signal: controller.signal })
        if (!response.ok || !response.body) {
          if (response.headers.get('X-Session-Changed')) handleSessionChanged()
          if ([400, 401, 403, 404, 405, 415].includes(response.status)) return
          const seconds = Number(response.headers.get('Retry-After'))
          if (Number.isFinite(seconds) && seconds > 0) waitOverride = Math.min(seconds * 1000, 60000)
          throw new Error('stream')
        }
        waitOverride = 0
        const reconnected = attempt > 0 || !root._chatStatus
        subscribePresence()
        if (oldestPage) historyUpdates = true
        if (reconnected) void pollStatus(true)
        else if (root._chatStatus?.historyRequested) void refreshAll()
        messageDialogTarget?.refresh?.()
        void refreshMessageData()
        attempt = 0
        const reader = response.body.getReader()
        const decoder = new TextDecoder()
        let buffer = ''
        while (opened && continueStream && streamGeneration === generation) {
          const { value, done } = await reader.read()
          if (done) break
          buffer += decoder.decode(value, { stream: true })
          let boundary
          while ((boundary = buffer.indexOf('\n\n')) >= 0) {
            const block = buffer.slice(0, boundary); buffer = buffer.slice(boundary + 2)
            for (const line of block.split('\n')) {
              if (line.startsWith('data: ')) {
                try { scheduleEventRefresh(JSON.parse(line.slice(6))) } catch {}
              }
            }
          }
        }
      } catch (error) {
        if (controller.signal.aborted) return
      }
      if (!opened || !continueStream || streamGeneration !== generation) return
      clearRemotePresence()
      if (currentJid) renderConversationHeader()
      attempt++
      const delay = waitOverride || Math.min(10000, 1000 * 2 ** Math.min(attempt, 3))
      waitOverride = 0
      await new Promise(resolve => setTimeout(resolve, delay))
      if (!opened || !continueStream || streamGeneration !== generation) return
    }
  }

  async function open(options) {
    if (opened) { if (options.navigate) navigate = options.navigate; return }
    navigate = options.navigate || (() => {})
    chatFavorites = options.chatFavorites
    autoLoadMedia = options.autoLoadMedia === true
    opened = true
    const currentGeneration = ++generation
    root = document.querySelector('#chat-view')
    if (!root) return
    root._chatStatus = null
    configureDates()
    build()
    updateTexts()
    renderConversation()
    continueStream = true
    activationAsked = false
    await pollStatus()
    if (opened && currentGeneration === generation) void readStream(currentGeneration)
  }

  function close() {
    if (!opened) return
    directory = openingContact = null
    saveBlockedDraft()
    stopTyping()
    opened = false
    emoticonReplacement = null
    continueStream = false
    generation++; listSeq++
    closeListMenu()
    clearDialog.close()
    clearTimeout(eventTimer); clearTimeout(searchTimer); clearTimeout(typingTimer); clearTimeout(pollTimer)
    clearTimeout(activationRetryTimer)
    eventTimer = null
    clearTimeout(presenceRenewTimer)
    clearRemotePresence()
    streamAbort?.abort(); streamAbort = null
    resetMessageActions()
    expandedMessages.clear()
    setProfileOpen(false)
    closeEmojiPicker()
    closeNewConversation(false)
    if (attachment) { try { URL.revokeObjectURL(attachment.previewUrl) } catch {} }
    attachment = null
    clearMedia()
    document.removeEventListener('visibilitychange', onVisibility)
    document.removeEventListener('localechange', onLocale)
    window.removeEventListener('resize', positionMessageMenu)
    window.removeEventListener('resize', positionConversationMenu)
    document.removeEventListener('click', dismissConversationMenu, true)
    document.removeEventListener('keydown', dismissConversationMenu, true)
    conversations = []; showingArchived = false; resetHistory(); currentJid = null; currentConversation = null; sessionId = null; online = false
    blockedKey = null; attemptKey = null; quoteTarget = null; typing = false; pollBusy = false; pollAgain = false; activationAsked = false
    if (root) { root._chatStatus = null; root.replaceChildren() }
    const header = document.querySelector('#status'); if (header) { header.classList.remove('connected'); header.textContent = '' }
  }

  window.WhatsAppChat = { open, close, refreshFavorites: renderListMenu, createAvatarLoader, clearDrafts: () => blockedDrafts.clear() }
})()
