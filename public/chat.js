(() => {
  'use strict'
  const labels = {
    'pt-PT': {
      title: 'Conversas', search: 'Pesquisar conversas', emptyList: 'Sem conversas para mostrar. As mensagens recebidas aparecem aqui.',
      emptyChat: 'Escolha uma conversa para ler e responder.', back: 'Voltar às conversas', composer: 'Escreva uma mensagem', send: 'Enviar',
      hint: 'Enter envia · Shift+Enter muda de linha', offline: 'Ligação indisponível', syncing: 'A sincronizar conversas…',
      activate: 'A preparar o histórico de conversas…', older: 'Mensagens anteriores', deleted: 'Mensagem apagada', unsupported: 'Mensagem não suportada',
      you: 'Você: ', group: 'Grupo', member: 'Conversa', typing: 'a escrever…', loadMedia: 'Abrir ', unavailable: 'Multimédia indisponível', retry: 'Tentar novamente',
      reply: 'Responder', cancelReply: 'Cancelar resposta', quoted: 'A responder a', newMessage: 'Nova mensagem', loading: 'A carregar…',
      uncertain: 'O resultado é incerto. Confirme na conversa antes de tentar novamente; altere o texto para iniciar outra tentativa.',
      invalid: 'Escreva uma mensagem visível com até 4096 caracteres.', failed: 'Não foi possível enviar a mensagem.', read: 'Lida', delivered: 'Entregue', sent: 'Enviada', pending: 'A enviar', failedStatus: 'Falhou',
      image: 'Imagem', video: 'Vídeo', audio: 'Áudio', document: 'Documento', sticker: 'Figurinha', location: 'Localização', contact: 'Contacto',
      emoji: 'Emojis', searchEmojis: 'Pesquisar emojis', noEmojis: 'Nenhum emoji encontrado.', attach: 'Anexar imagem', removeImage: 'Remover imagem',
      invalidImage: 'Escolha uma imagem JPEG, PNG ou WebP.', imageTooLarge: 'A imagem excede 5 MiB.', imageReady: 'Imagem pronta a enviar', caption: 'Escreva uma legenda ou mensagem', newConversation: 'Nova conversa', refresh: 'Atualizar conversas', searchNew: 'Pesquisar contacto, grupo ou número', loadingContacts: 'A carregar contactos…', noResults: 'Nenhum contacto ou grupo encontrado.', openWith: 'Abrir conversa com +', close: 'Fechar', noMessages: 'Sem mensagens nesta conversa. Escreva a primeira.'
    },
    'pt-BR': {
      title: 'Conversas', search: 'Pesquisar conversas', emptyList: 'Nenhuma conversa para mostrar. As mensagens recebidas aparecem aqui.',
      emptyChat: 'Escolha uma conversa para ler e responder.', back: 'Voltar às conversas', composer: 'Escreva uma mensagem', send: 'Enviar',
      hint: 'Enter envia · Shift+Enter quebra a linha', offline: 'Conexão indisponível', syncing: 'Sincronizando conversas…',
      activate: 'Preparando o histórico de conversas…', older: 'Mensagens anteriores', deleted: 'Mensagem apagada', unsupported: 'Mensagem não suportada',
      you: 'Você: ', group: 'Grupo', member: 'Conversa', typing: 'digitando…', loadMedia: 'Abrir ', unavailable: 'Mídia indisponível', retry: 'Tentar novamente',
      reply: 'Responder', cancelReply: 'Cancelar resposta', quoted: 'Respondendo a', newMessage: 'Nova mensagem', loading: 'Carregando…',
      uncertain: 'O resultado é incerto. Confirme na conversa antes de tentar novamente; altere o texto para iniciar outra tentativa.',
      invalid: 'Escreva uma mensagem visível com até 4096 caracteres.', failed: 'Não foi possível enviar a mensagem.', read: 'Lida', delivered: 'Entregue', sent: 'Enviada', pending: 'Enviando', failedStatus: 'Falhou',
      image: 'Imagem', video: 'Vídeo', audio: 'Áudio', document: 'Documento', sticker: 'Figurinha', location: 'Localização', contact: 'Contato',
      emoji: 'Emojis', searchEmojis: 'Pesquisar emojis', noEmojis: 'Nenhum emoji encontrado.', attach: 'Anexar imagem', removeImage: 'Remover imagem',
      invalidImage: 'Escolha uma imagem JPEG, PNG ou WebP.', imageTooLarge: 'A imagem excede 5 MiB.', imageReady: 'Imagem pronta para enviar', caption: 'Escreva uma legenda ou mensagem', newConversation: 'Nova conversa', refresh: 'Atualizar conversas', searchNew: 'Pesquisar contato, grupo ou número', loadingContacts: 'Carregando contatos…', noResults: 'Nenhum contato ou grupo encontrado.', openWith: 'Abrir conversa com +', close: 'Fechar', noMessages: 'Sem mensagens nesta conversa. Escreva a primeira.'
    },
    en: {
      title: 'Chats', search: 'Search chats', emptyList: 'No conversations to show. Incoming messages appear here.',
      emptyChat: 'Choose a conversation to read and reply.', back: 'Back to conversations', composer: 'Write a message', send: 'Send',
      hint: 'Enter sends · Shift+Enter adds a line break', offline: 'Connection unavailable', syncing: 'Syncing conversations…',
      activate: 'Preparing conversation history…', older: 'Older messages', deleted: 'Message deleted', unsupported: 'Unsupported message',
      you: 'You: ', group: 'Group', member: 'Chat', typing: 'typing…', loadMedia: 'Open ', unavailable: 'Media unavailable', retry: 'Try again',
      reply: 'Reply', cancelReply: 'Cancel reply', quoted: 'Replying to', newMessage: 'New message', loading: 'Loading…',
      uncertain: 'The result is uncertain. Check the conversation before trying again; change the text to start another attempt.',
      invalid: 'Write a visible message with up to 4096 characters.', failed: 'Could not send the message.', read: 'Read', delivered: 'Delivered', sent: 'Sent', pending: 'Sending', failedStatus: 'Failed',
      image: 'Image', video: 'Video', audio: 'Audio', document: 'Document', sticker: 'Sticker', location: 'Location', contact: 'Contact',
      emoji: 'Emojis', searchEmojis: 'Search emojis', noEmojis: 'No emoji found.', attach: 'Attach image', removeImage: 'Remove image',
      invalidImage: 'Choose a JPEG, PNG or WebP image.', imageTooLarge: 'The image exceeds 5 MiB.', imageReady: 'Image ready to send', caption: 'Write a caption or message', newConversation: 'New chat', refresh: 'Refresh chats', searchNew: 'Search contact, group or number', loadingContacts: 'Loading contacts…', noResults: 'No contact or group found.', openWith: 'Open chat with +', close: 'Close', noMessages: 'No messages in this chat. Write the first one.'
    },
    es: {
      title: 'Conversaciones', search: 'Buscar conversaciones', emptyList: 'No hay conversaciones. Los mensajes recibidos aparecen aquí.',
      emptyChat: 'Elige una conversación para leer y responder.', back: 'Volver a las conversaciones', composer: 'Escribe un mensaje', send: 'Enviar',
      hint: 'Enter envía · Shift+Enter añade una línea', offline: 'Conexión no disponible', syncing: 'Sincronizando conversaciones…',
      activate: 'Preparando el historial de conversaciones…', older: 'Mensajes anteriores', deleted: 'Mensaje eliminado', unsupported: 'Mensaje no compatible',
      you: 'Tú: ', group: 'Grupo', member: 'Conversación', typing: 'escribiendo…', loadMedia: 'Abrir ', unavailable: 'Contenido no disponible', retry: 'Intentar de nuevo',
      reply: 'Responder', cancelReply: 'Cancelar respuesta', quoted: 'Respondiendo a', newMessage: 'Nuevo mensaje', loading: 'Cargando…',
      uncertain: 'El resultado es incierto. Comprueba la conversación antes de intentarlo de nuevo; cambia el texto para iniciar otro intento.',
      invalid: 'Escribe un mensaje visible de hasta 4096 caracteres.', failed: 'No se pudo enviar el mensaje.', read: 'Leído', delivered: 'Entregado', sent: 'Enviado', pending: 'Enviando', failedStatus: 'Falló',
      image: 'Imagen', video: 'Vídeo', audio: 'Audio', document: 'Documento', sticker: 'Sticker', location: 'Ubicación', contact: 'Contacto',
      emoji: 'Emojis', searchEmojis: 'Buscar emojis', noEmojis: 'No se encontró ningún emoji.', attach: 'Adjuntar imagen', removeImage: 'Quitar imagen',
      invalidImage: 'Elige una imagen JPEG, PNG o WebP.', imageTooLarge: 'La imagen supera 5 MiB.', imageReady: 'Imagen lista para enviar', caption: 'Escribe un texto o mensaje', newConversation: 'Nueva conversación', refresh: 'Actualizar conversaciones', searchNew: 'Buscar contacto, grupo o número', loadingContacts: 'Cargando contactos…', noResults: 'No se encontró ningún contacto o grupo.', openWith: 'Abrir conversación con +', close: 'Cerrar', noMessages: 'No hay mensajes en esta conversación. Escribe el primero.'
    }
  }
  function t(key) {
    const locale = typeof i18n !== 'undefined' ? i18n.locale : 'pt-PT'
    return labels[locale]?.[key] ?? labels[locale.split('-')[0]]?.[key] ?? labels['pt-PT'][key] ?? key
  }
  function el(tag, className, text) {
    const node = document.createElement(tag)
    if (className) node.className = className
    if (text !== undefined && text !== null) node.textContent = text
    return node
  }
  function formatTime(ts, withDate = false) {
    const date = new Date(ts)
    const locale = typeof i18n !== 'undefined' ? i18n.locale : 'pt-PT'
    try {
      if (withDate) return new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit' }).format(date)
      const now = new Date()
      if (date.toDateString() === now.toDateString()) return new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit' }).format(date)
      return new Intl.DateTimeFormat(locale, { day: '2-digit', month: '2-digit' }).format(date)
    } catch { return date.toLocaleTimeString() }
  }
  function dayLabel(ts) {
    const date = new Date(ts)
    const now = new Date()
    const locale = typeof i18n !== 'undefined' ? i18n.locale : 'pt-PT'
    if (date.toDateString() === now.toDateString()) return new Intl.DateTimeFormat(locale, { weekday: 'long', day: 'numeric', month: 'long' }).format(date)
    return new Intl.DateTimeFormat(locale, { weekday: 'short', day: 'numeric', month: 'short', year: date.getFullYear() === now.getFullYear() ? undefined : 'numeric' }).format(date)
  }
  function mediaLabel(type) { return t(type) || t('document') }
  function previewText(conv) {
    const body = conv.lastText || (conv.lastType !== 'text' ? mediaLabel(conv.lastType) : '')
    return (conv.lastFromMe ? t('you') : '') + body
  }
  function initials(name) {
    const parts = String(name || '').trim().split(/\s+/).filter(Boolean)
    return (parts.length > 1 ? parts[0][0] + parts[parts.length - 1][0] : (parts[0] || '?').slice(0, 2)).toUpperCase()
  }
  function colorFor(text) {
    let sum = 0
    for (const char of String(text)) sum = (sum * 31 + char.codePointAt(0)) % 360
    return `hsl(${sum} 42% 38%)`
  }
  function appendFormatted(container, text) {
    const source = String(text ?? '')
    const pattern = /```([\s\S]*?)```|(https?:\/\/[^\s<]+)|(\*[^*\n]+\*)|(_[^_\n]+_)|(~[^~\n]+~)/g
    let last = 0
    let match
    while ((match = pattern.exec(source))) {
      if (match.index > last) container.append(document.createTextNode(source.slice(last, match.index)))
      if (match[1] !== undefined) container.append(el('code', '', match[1]))
      else if (match[2]) {
        const link = el('a', '', match[2])
        link.href = match[2]
        link.target = '_blank'
        link.rel = 'noopener noreferrer'
        container.append(link)
      } else if (match[3]) container.append(el('strong', '', match[3].slice(1, -1)))
      else if (match[4]) container.append(el('em', '', match[4].slice(1, -1)))
      else if (match[5]) container.append(el('s', '', match[5].slice(1, -1)))
      last = pattern.lastIndex
    }
    if (last < source.length) container.append(document.createTextNode(source.slice(last)))
  }

  let root, shell, statusEl, listEl, searchEl, headTitle, headSub, historyEl, emptyEl, composerEl, textarea, sendBtn, hintEl, quoteEl, quoteText, backBtn
  let emojiBtn, emojiPanel, emojiSearch, emojiTabs, emojiList, attachBtn, fileInput, attachmentEl, attachmentImg, attachmentName, attachmentMeta, removeAttachmentBtn
  let newBtn, refreshBtn, newBackdrop, newDialog, newClose, newSearch, newResults, newHint
  let token = '', navigate = () => {}, opened = false, sessionId = null, online = false, waStatus = 'connecting'
  let conversations = [], currentJid = null, messages = [], nextCursor = null
  let pollTimer = null, pollBusy = false, continueStream = false, streamAbort = null, activationAsked = false, generation = 0
  let listSeq = 0, messageSeq = 0, eventTimer = null, searchTimer = null, convLoadedFor = null
  let sending = false, blockedKey = null, attemptKey = null, quoteTarget = null, typing = false, typingTimer = null
  let remoteTyping = false, remoteTypingTimer = null
  let followBottom = true
  let attachment = null, emojiOpen = false, emojiCategory = '', newTargets = null, newLoading = false, newError = ''
  let autoLoadMedia = false
  let mediaRequests = new AbortController()
  const mediaUrls = new Map()
  const mediaLoading = new Map()
  const mediaErrors = new Map()
  const mediaObserver = new IntersectionObserver(entries => {
    for (const { target, isIntersecting } of entries) {
      if (!isIntersecting || !target.isConnected) continue
      mediaObserver.unobserve(target)
      target.click()
    }
  })
  const avatars = new Map()
  let avatarRequests = new AbortController()
  const avatarObserver = new IntersectionObserver(entries => {
    for (const { target, isIntersecting } of entries) {
      if (!isIntersecting) continue
      avatarObserver.unobserve(target)
      if (target.isConnected) void showAvatar(target)
    }
  })

  function setAvatar(avatar, name, jid, kind) {
    avatarObserver.unobserve(avatar)
    avatar.textContent = initials(name)
    avatar.setAttribute('aria-hidden', 'true')
    avatar.classList.toggle('is-group', kind === 'group')
    avatar.style.background = jid && kind !== 'group' ? colorFor(jid) : ''
    avatar.dataset.jid = jid || ''
    if (jid && sessionId) avatarObserver.observe(avatar)
  }

  async function showAvatar(avatar) {
    const jid = avatar.dataset.jid
    const { signal } = avatarRequests
    if (!sessionId || !jid) return
    let entry = avatars.get(jid)
    if (!entry || entry.expires <= Date.now()) {
      if (!online) return
      if (entry?.url) URL.revokeObjectURL(entry.url)
      entry = { expires: Infinity, url: null }
      entry.pending = fetchAvatar(jid, sessionId, signal).then(blob => {
        if (signal.aborted) return
        if (blob) entry.url = URL.createObjectURL(blob)
        entry.expires = Date.now() + (blob ? 300000 : 30000)
      })
      avatars.set(jid, entry)
    }
    await entry.pending
    if (!entry.url || signal.aborted || !avatar.isConnected || avatar.dataset.jid !== jid) return
    const image = el('img', 'chat-avatar-image')
    image.alt = ''
    image.onload = () => {
      if (!signal.aborted && avatar.isConnected && avatar.dataset.jid === jid) avatar.replaceChildren(image)
    }
    image.src = entry.url
  }

  async function fetchAvatar(jid, session, signal) {
    try {
      const response = await fetch('/api/chat/conversations/' + encodeURIComponent(jid) + '/avatar', {
        headers: { Authorization: 'Bearer ' + token, 'X-WhatsApp-Session': session }, signal
      })
      if (response.ok) return await response.blob()
    } catch {}
  }

  function build() {
    root.innerHTML = `
      <div class="chat-shell" data-mobile-view="list">
        <aside class="chat-sidebar" aria-label="Conversas">
          <div class="chat-sidebar-head">
            <h1></h1>
            <div class="chat-sidebar-actions">
              <span class="chat-status" role="status"></span>
              <button type="button" class="chat-icon-button chat-refresh"></button>
              <button type="button" class="chat-icon-button chat-new"></button>
            </div>
          </div>
          <div class="chat-search"><input type="search" autocomplete="off" maxlength="200"></div>
          <div class="chat-list" role="list"></div>
        </aside>
        <section class="chat-conversation" aria-label="Conversa">
          <header class="chat-conversation-head">
            <button type="button" class="chat-back" aria-label=""></button>
            <div class="chat-avatar" aria-hidden="true">?</div>
            <div class="chat-conversation-title"><h2></h2><p></p></div>
          </header>
          <div class="chat-history" role="log" aria-live="polite" tabindex="0"></div>
          <div class="chat-empty"></div>
          <div class="chat-composer" hidden>
            <div class="chat-quote-preview" hidden><span></span><button type="button" aria-label=""></button></div>
            <div class="chat-attachment-preview" hidden>
              <img alt="">
              <div class="chat-attachment-info"><strong></strong><small></small></div>
              <button type="button" class="chat-attachment-remove"></button>
            </div>
            <div class="chat-emoji-panel" hidden>
              <div class="chat-emoji-search"><input type="search" autocomplete="off" maxlength="80"></div>
              <div class="chat-emoji-tabs" role="tablist"></div>
              <div class="chat-emoji-list" role="listbox"></div>
            </div>
            <div class="chat-composer-row">
              <button type="button" class="chat-tool chat-emoji-toggle" aria-expanded="false">
                <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M8.5 14.5a4.5 4.5 0 0 0 7 0M9 9.5h.01M15 9.5h.01"/></svg>
              </button>
              <button type="button" class="chat-tool chat-attach">
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m21 11.5-8.6 8.6a6 6 0 0 1-8.5-8.5l9.2-9.2a4 4 0 0 1 5.7 5.7l-9.2 9.2a2 2 0 0 1-2.9-2.9l8.3-8.3"/></svg>
              </button>
              <input type="file" class="chat-file" accept="image/jpeg,image/png,image/webp" hidden>
              <textarea rows="1" maxlength="4096" aria-label=""></textarea>
              <button type="button" class="chat-send" aria-label=""></button>
            </div>
            <p class="chat-composer-hint"></p>
          </div>
        </section>
        <div class="chat-new-backdrop" hidden>
          <section class="chat-new-dialog" role="dialog" aria-modal="true">
            <header><h2></h2><button type="button" class="chat-new-close"></button></header>
            <div class="chat-new-search"><input type="search" autocomplete="off" maxlength="120"></div>
            <div class="chat-new-results" role="listbox"></div>
            <p class="chat-new-hint" role="status"></p>
          </section>
        </div>
      </div>`
    shell = root.querySelector('.chat-shell')
    statusEl = root.querySelector('.chat-status')
    listEl = root.querySelector('.chat-list')
    searchEl = root.querySelector('.chat-search input')
    headTitle = root.querySelector('.chat-conversation-title h2')
    headSub = root.querySelector('.chat-conversation-title p')
    historyEl = root.querySelector('.chat-history')
    historyEl.addEventListener('scroll', () => {
      if (!historyEl) return
      followBottom = historyEl.scrollTop + historyEl.clientHeight >= historyEl.scrollHeight - 40
    })
    emptyEl = root.querySelector('.chat-empty')
    composerEl = root.querySelector('.chat-composer')
    textarea = root.querySelector('.chat-composer textarea')
    sendBtn = root.querySelector('.chat-send')
    hintEl = root.querySelector('.chat-composer-hint')
    quoteEl = root.querySelector('.chat-quote-preview')
    quoteText = quoteEl.querySelector('span')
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
    emojiSearch = emojiPanel.querySelector('.chat-emoji-search input')
    emojiTabs = emojiPanel.querySelector('.chat-emoji-tabs')
    emojiList = emojiPanel.querySelector('.chat-emoji-list')
    attachBtn = root.querySelector('.chat-attach')
    fileInput = root.querySelector('.chat-file')
    attachmentEl = root.querySelector('.chat-attachment-preview')
    attachmentImg = attachmentEl.querySelector('img')
    attachmentName = attachmentEl.querySelector('strong')
    attachmentMeta = attachmentEl.querySelector('small')
    removeAttachmentBtn = attachmentEl.querySelector('.chat-attachment-remove')
    backBtn.textContent = '‹'
    sendBtn.textContent = '➤'
    refreshBtn.textContent = '↻'
    newBtn.textContent = '＋'
    searchEl.addEventListener('input', () => { clearTimeout(searchTimer); searchTimer = setTimeout(() => { if (opened) void loadConversations() }, 150) })
    backBtn.addEventListener('click', () => { shell.dataset.mobileView = 'list'; closeEmojiPicker(); stopTyping() })
    sendBtn.addEventListener('click', () => void sendMessage())
    newBtn.addEventListener('click', openNewConversation)
    newClose.addEventListener('click', closeNewConversation)
    refreshBtn.addEventListener('click', () => { void refreshAll(); refreshBtn.classList.add('is-spinning'); setTimeout(() => refreshBtn.classList.remove('is-spinning'), 700) })
    newSearch.addEventListener('input', () => renderNewResults())
    newSearch.addEventListener('keydown', event => {
      if (event.key === 'Enter') { event.preventDefault(); newResults.querySelector('button')?.click() }
      if (event.key === 'Escape') closeNewConversation()
    })
    newBackdrop.addEventListener('pointerdown', event => { if (event.target === newBackdrop) closeNewConversation() })
    emojiBtn.addEventListener('click', toggleEmojiPicker)
    attachBtn.addEventListener('click', () => fileInput.click())
    fileInput.addEventListener('change', () => void handleFileSelected())
    removeAttachmentBtn.addEventListener('click', () => {
      if (blockedKey) { blockedKey = null; attemptKey = null; hintEl.textContent = ''; hintEl.classList.remove('is-error') }
      clearAttachment(true); updateComposer(); textarea.focus()
    })
    emojiSearch.addEventListener('input', () => renderEmojiList())
    shell.addEventListener('pointerdown', event => {
      if (emojiOpen && !emojiPanel.contains(event.target) && !emojiBtn.contains(event.target)) closeEmojiPicker()
    })
    shell.addEventListener('keydown', event => {
      if (event.key === 'Escape' && emojiOpen) { closeEmojiPicker(); emojiBtn.focus() }
    })
    textarea.addEventListener('input', () => {
      if (blockedKey) { blockedKey = null; attemptKey = null; hintEl.textContent = ''; hintEl.classList.remove('is-error') }
      autoGrow()
      if (!sending) updateComposer()
      notifyTyping()
    })
    textarea.addEventListener('keydown', event => {
      if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) { event.preventDefault(); void sendMessage() }
    })
    quoteEl.querySelector('button').addEventListener('click', clearQuote)
    textarea.addEventListener('blur', () => { if (typing) stopTyping() })
    document.addEventListener('visibilitychange', onVisibility)
    document.addEventListener('localechange', onLocale)
  }

  function updateTexts() {
    const h1 = root.querySelector('.chat-sidebar-head h1'); if (h1) h1.textContent = t('title')
    if (searchEl) searchEl.placeholder = t('search')
    if (backBtn) backBtn.setAttribute('aria-label', t('back'))
    if (textarea) { textarea.placeholder = t('composer'); textarea.setAttribute('aria-label', t('composer')) }
    if (sendBtn) sendBtn.setAttribute('aria-label', t('send'))
    if (newBtn) { newBtn.setAttribute('aria-label', t('newConversation')); newBtn.title = t('newConversation') }
    if (refreshBtn) { refreshBtn.setAttribute('aria-label', t('refresh')); refreshBtn.title = t('refresh') }
    if (newClose) newClose.setAttribute('aria-label', t('close'))
    if (newDialog) newDialog.setAttribute('aria-label', t('newConversation'))
    if (newSearch) { newSearch.placeholder = t('searchNew'); newSearch.setAttribute('aria-label', t('searchNew')) }
    if (newDialog && !newBackdrop.hidden) renderNewResults()
    if (emojiBtn) { emojiBtn.setAttribute('aria-label', t('emoji')); emojiBtn.title = t('emoji') }
    if (attachBtn) { attachBtn.setAttribute('aria-label', t('attach')); attachBtn.title = t('attach') }
    if (removeAttachmentBtn) removeAttachmentBtn.setAttribute('aria-label', t('removeImage'))
    if (emojiSearch) { emojiSearch.placeholder = t('searchEmojis'); emojiSearch.setAttribute('aria-label', t('searchEmojis')) }
    if (emptyEl) emptyEl.textContent = currentJid ? '' : t('emptyChat')
    if (quoteEl && quoteTarget) quoteText.textContent = t('quoted') + ': ' + (quoteTarget.text || mediaLabel(quoteTarget.type))
    if (attachment) renderAttachment()
    else if (textarea) { textarea.placeholder = t('composer'); textarea.setAttribute('aria-label', t('composer')) }
    if (emojiPanel && !emojiPanel.hidden) { renderEmojiTabs(); renderEmojiList() }
    updateStatus()
  }

  function updateStatus() {
    const syncing = root?._chatStatus?.syncing && online
    const label = !online ? t('offline')
      : syncing ? t('syncing') : (waStatus === 'connected' ? (typeof i18n !== 'undefined' ? i18n.text('connected') : 'Conectado') : t('offline'))
    if (statusEl) { statusEl.textContent = label; statusEl.classList.toggle('is-online', online && !syncing) }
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
    sendBtn.disabled = !online || !currentJid || sending || !!blockedKey || (!textarea.value.trim() && !attachment)
  }

  function autoGrow() {
    textarea.style.height = 'auto'
    textarea.style.height = Math.min(140, Math.max(42, textarea.scrollHeight)) + 'px'
  }

  async function request(path, { method = 'GET', body, signal } = {}) {
    const headers = { Authorization: 'Bearer ' + token }
    if (sessionId) headers['X-WhatsApp-Session'] = sessionId
    if (body !== undefined) headers['Content-Type'] = 'application/json'
    const response = await fetch(path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), signal })
    if (response.status === 401) { location.replace('/'); throw Object.assign(new Error(t('offline')), { status: 401 }) }
    if (response.headers.get('X-Session-Changed')) { handleSessionChanged(); throw Object.assign(new Error(t('offline')), { status: 409 }) }
    const data = await response.json().catch(() => ({}))
    if (!response.ok) {
      const error = new Error(data.error || t('failed'))
      error.status = response.status
      error.errorKey = data.errorKey
      throw error
    }
    return data
  }

  function clearMedia() {
    mediaObserver.disconnect()
    mediaRequests.abort()
    mediaRequests = new AbortController()
    for (const url of mediaUrls.values()) { try { URL.revokeObjectURL(url) } catch {} }
    mediaUrls.clear(); mediaLoading.clear(); mediaErrors.clear()
    avatarObserver.disconnect()
    avatarRequests.abort()
    avatarRequests = new AbortController()
    for (const { url } of avatars.values()) { if (url) URL.revokeObjectURL(url) }
    avatars.clear()
  }

  function conversationVisible() {
    if (!currentJid || !shell) return false
    return document.visibilityState === 'visible' &&
      (!matchMedia('(max-width: 760px)').matches || shell.dataset.mobileView === 'chat')
  }

  function handleSessionChanged() {
    sessionId = null; conversations = []; currentJid = null; messages = []; nextCursor = null; listSeq++; messageSeq++
    activationAsked = false; convLoadedFor = null; clearMedia()
    renderList(); renderConversation(); void pollStatus(true)
  }

  function applyStatus(status) {
    const changed = status.sessionId !== sessionId
    if (changed) {
      sessionId = status.sessionId || null; currentJid = null; messages = []; nextCursor = null; conversations = []
      activationAsked = false; convLoadedFor = null; messageSeq++; listSeq++; clearMedia()
      renderList(); renderConversation()
    }
    waStatus = status.status
    online = status.status === 'connected'
    root._chatStatus = status
    updateStatus()
    if (online && !status.historyRequested && !activationAsked) { activationAsked = true; void activateHistory() }
    if (online && status.historyRequested && (changed || convLoadedFor !== sessionId || !status.syncing)) void refreshAll()
  }

  async function activateHistory() {
    try { await request('/api/chat/activate', { method: 'POST', body: {} }) } catch { activationAsked = false }
    await pollStatus(true)
  }

  async function pollStatus(force = false) {
    if (!opened || pollBusy) return
    pollBusy = true
    try {
      const status = await request('/api/chat/status')
      if (!opened) return
      const wasSyncing = !!root._chatStatus?.syncing
      applyStatus(status)
      clearTimeout(pollTimer)
      if (status.syncing) pollTimer = setTimeout(() => { if (opened) void pollStatus() }, 2000)
      else if (force) void refreshAll()
      if (wasSyncing && !status.syncing) void refreshAll()
    } catch {}
    finally { pollBusy = false }
  }

  async function refreshAll() {
    if (!opened || !online || !sessionId) return
    convLoadedFor = sessionId
    await loadConversations()
    if (currentJid) await loadMessages(currentJid, { replace: true })
  }

  async function loadConversations() {
    if (!opened || !sessionId) return
    const seq = ++listSeq
    const query = searchEl.value.trim()
    try {
      const data = await request('/api/chat/conversations' + (query ? '?q=' + encodeURIComponent(query) : ''))
      if (seq !== listSeq || !opened) return
      conversations = Array.isArray(data) ? data : []
      renderList()
    } catch {}
  }

  function renderList() {
    if (!listEl) return
    for (const avatar of listEl.querySelectorAll('.chat-avatar')) avatarObserver.unobserve(avatar)
    const fragment = document.createDocumentFragment()
    if (!conversations.length) {
      const empty = el('p', 'chat-list-empty', online ? t('emptyList') : t('offline'))
      fragment.append(empty)
    }
    for (const conv of conversations) {
      const item = el('button', 'chat-conversation-item')
      item.type = 'button'
      item.setAttribute('role', 'listitem')
      item.setAttribute('aria-current', String(conv.jid === currentJid))
      const avatar = el('span', 'chat-avatar')
      setAvatar(avatar, conv.name, conv.jid, conv.kind)
      const main = el('span', 'chat-conversation-main')
      main.append(el('span', 'chat-conversation-name', conv.name || conv.jid), el('span', 'chat-conversation-preview', previewText(conv) || t('unsupported')))
      const side = el('span', 'chat-conversation-side')
      side.append(el('span', '', conv.lastAt ? formatTime(conv.lastAt) : ''))
      if (conv.unread > 0) side.append(el('span', 'chat-unread', conv.unread > 999 ? '999+' : String(conv.unread)))
      item.append(avatar, main, side)
      item.addEventListener('click', () => void selectConversation(conv.jid))
      fragment.append(item)
    }
    listEl.replaceChildren(fragment)
  }

  function closeNewConversation() {
    if (!newBackdrop) return
    newBackdrop.hidden = true
    newTargets = null
    newError = ''
    newLoading = false
    newBtn?.focus()
  }

  async function openNewConversation() {
    if (!newBackdrop) return
    newBackdrop.hidden = false
    newSearch.value = ''
    newHint.textContent = ''
    newHint.classList.remove('is-error')
    newSearch.focus()
    newLoading = true; newError = ''; newTargets = null
    renderNewResults()
    try {
      const [contacts, groups] = await Promise.all([request('/api/contacts'), request('/api/groups')])
      newTargets = [
        ...(Array.isArray(contacts) ? contacts : []).map(person => ({ kind: 'person', id: String(person.phone || ''), name: String(person.name || ''), detail: '+' + String(person.phone || '') })),
        ...(Array.isArray(groups) ? groups : []).map(group => ({ kind: 'group', id: String(group.id || ''), name: String(group.name || group.id || ''), detail: t('group') }))
      ].filter(target => target.id)
    } catch (error) {
      newError = error.message || t('offline')
    } finally {
      newLoading = false
      if (opened && !newBackdrop.hidden) renderNewResults()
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
    if (newError) {
      newHint.textContent = newError; newHint.classList.add('is-error')
      newResults.replaceChildren()
      return
    }
    newHint.textContent = ''; newHint.classList.remove('is-error')
    const raw = newSearch.value.trim()
    const term = raw.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
    let digits = raw.replace(/\D/g, '')
    if (digits.startsWith('00')) digits = digits.slice(2)
    const items = (newTargets || []).filter(target =>
      !term || (target.name + ' ' + target.id).normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().includes(term) ||
      (digits && target.kind === 'person' && target.id.includes(digits)))
    for (const target of items) {
      const button = el('button', 'chat-new-item')
      button.type = 'button'
      button.setAttribute('role', 'option')
      const avatar = el('span', 'chat-avatar' + (target.kind === 'group' ? ' is-group' : ''), initials(target.name))
      if (target.kind !== 'group') avatar.style.background = colorFor(target.id)
      const info = el('span', 'chat-new-info')
      info.append(el('strong', '', target.name), el('small', '', target.detail))
      button.append(avatar, info)
      button.onclick = () => void startNewConversation(target.kind === 'group' ? target.id : target.id)
      fragment.append(button)
    }
    const exists = (newTargets || []).some(target => target.kind === 'person' && target.id === digits)
    if (digits.length >= 8 && digits.length <= 15 && digits[0] !== '0' && !exists) {
      const manual = el('button', 'chat-new-item is-manual')
      manual.type = 'button'
      manual.setAttribute('role', 'option')
      const avatar = el('span', 'chat-avatar', '＋')
      avatar.style.background = colorFor(digits)
      const info = el('span', 'chat-new-info')
      info.append(el('strong', '', t('openWith') + digits), el('small', '', '+' + digits))
      manual.append(avatar, info)
      manual.onclick = () => void startNewConversation(digits)
      fragment.append(manual)
    }
    if (!fragment.childNodes.length) fragment.append(el('p', 'chat-new-empty', t('noResults')))
    newResults.replaceChildren(fragment)
  }

  async function startNewConversation(to) {
    newHint.textContent = t('loadingContacts'); newHint.classList.remove('is-error')
    try {
      const conversation = await request('/api/chat/conversations', { method: 'POST', body: { to } })
      newBackdrop.hidden = true
      newTargets = null
      mergeConversation(conversation)
      await selectConversation(conversation.jid)
    } catch (error) {
      newHint.textContent = error.message || t('failed')
      newHint.classList.add('is-error')
    }
  }

  async function selectConversation(jid) {
    if (!jid || sending) return
    if (currentJid !== jid) {
      if (currentJid) stopTyping()
      currentJid = jid; messages = []; nextCursor = null; remoteTyping = false; clearTimeout(remoteTypingTimer)
      clearQuote(); hintEl.textContent = ''; hintEl.classList.remove('is-error'); blockedKey = null; attemptKey = null
      textarea.value = ''; autoGrow(); clearAttachment(true); closeEmojiPicker(); updateComposer()
    }
    shell.dataset.mobileView = 'chat'
    followBottom = true
    renderList(); renderConversation()
    await loadMessages(jid, { replace: true })
    textarea.focus()
  }

  async function loadMessages(jid, { before, replace = false } = {}) {
    if (!jid || !opened) return
    const seq = ++messageSeq
    try {
      const params = new URLSearchParams({ limit: '50' })
      if (before) params.set('before', before)
      const data = await request('/api/chat/conversations/' + encodeURIComponent(jid) + '/messages?' + params)
      if (seq !== messageSeq || !opened || currentJid !== jid) return
      if (replace) {
        const incoming = Array.isArray(data.messages) ? data.messages : []
        const byId = new Map(messages.map(message => [message.id, message]))
        for (const message of incoming) byId.set(message.id, { ...(byId.get(message.id) || {}), ...message })
        messages = [...byId.values()].sort((a, b) => a.timestamp - b.timestamp || a.id.localeCompare(b.id))
        nextCursor = data.next ?? null
        const stick = followBottom
        const previousTop = historyEl.scrollTop
        renderConversation()
        if (stick) scrollToBottom()
        else historyEl.scrollTop = previousTop
      } else if (before) {
        const existing = new Set(messages.map(message => message.id))
        const older = (data.messages || []).filter(message => !existing.has(message.id))
        messages = [...older, ...messages].sort((a, b) => a.timestamp - b.timestamp || a.id.localeCompare(b.id))
        nextCursor = data.next ?? null
        const previousHeight = historyEl.scrollHeight
        const previousTop = historyEl.scrollTop
        renderMessages()
        historyEl.scrollTop = historyEl.scrollHeight - previousHeight + previousTop
      }
      if (data.conversation) mergeConversation(data.conversation)
      if (!before) void markRead()
    } catch (error) {
      if (seq === messageSeq && opened && error.status !== 409 && error.status !== 401) {
        hintEl.textContent = error.message; hintEl.classList.add('is-error')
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
  function sortConversations() { conversations.sort((a, b) => b.lastAt - a.lastAt) }

  function renderConversationHeader() {
    const conv = conversations.find(item => item.jid === currentJid)
    headSub.textContent = remoteTyping ? t('typing') : conv?.kind === 'group' ? t('group') : t('member')
  }

  function renderConversation() {
    const conv = conversations.find(item => item.jid === currentJid)
    const avatar = root.querySelector('.chat-conversation-head .chat-avatar')
    if (!currentJid) {
      emptyEl.hidden = false; emptyEl.textContent = t('emptyChat'); historyEl.hidden = true; composerEl.hidden = true
      headTitle.textContent = ''; headSub.textContent = ''
      if (avatar) setAvatar(avatar, '?')
      return
    }
    emptyEl.hidden = true; historyEl.hidden = false; composerEl.hidden = false
    const name = conv?.name || currentJid
    headTitle.textContent = name
    renderConversationHeader()
    if (avatar) setAvatar(avatar, name, currentJid, conv?.kind)
    updateComposer()
    renderMessages()
  }

  function scrollToBottom() {
    followBottom = true
    requestAnimationFrame(() => { if (historyEl) historyEl.scrollTop = historyEl.scrollHeight })
  }

  function renderMessages() {
    mediaObserver.disconnect()
    const fragment = document.createDocumentFragment()
    if (nextCursor) {
      const older = el('button', 'chat-older', t('older'))
      older.type = 'button'
      older.onclick = () => { older.disabled = true; older.textContent = t('loading'); void loadMessages(currentJid, { before: nextCursor }) }
      fragment.append(older)
    }
    if (!messages.length) {
      const empty = el('div', 'chat-history-empty', t('noMessages'))
      fragment.append(empty)
    }
    let previousDay = ''
    for (const message of messages) {
      const day = dayLabel(message.timestamp)
      if (day !== previousDay) { fragment.append(el('div', 'chat-day', day)); previousDay = day }
      fragment.append(messageNode(message))
    }
    historyEl.replaceChildren(fragment)
  }

  function statusMark(status) {
    const state = status >= 4 ? 'read' : status >= 3 ? 'delivered' : status >= 2 ? 'sent' : status === 1 ? 'pending' : 'failedStatus'
    const symbols = { read: 'delivered-check', delivered: 'delivered-check', sent: 'sent-check', pending: 'clock', failedStatus: 'warning' }
    const mark = el('span', 'chat-status-mark')
    mark.title = t(state)
    mark.setAttribute('role', 'img')
    mark.setAttribute('aria-label', mark.title)
    if (state === 'read') mark.classList.add('is-read')
    if (state === 'failedStatus') mark.classList.add('is-failed')
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
    const use = document.createElementNS(svg.namespaceURI, 'use')
    svg.setAttribute('aria-hidden', 'true')
    svg.setAttribute('viewBox', '0 0 24 24')
    use.setAttribute('href', '#' + symbols[state])
    svg.append(use)
    mark.append(svg)
    return mark
  }

  function messageNode(message) {
    const bubble = el('article', 'chat-message' + (message.fromMe ? ' is-me' : '') + (message.deleted ? ' is-deleted' : ''))
    bubble.dataset.id = message.id
    const conv = conversations.find(item => item.jid === message.chatJid)
    if (!message.fromMe && conv?.kind === 'group' && message.senderName) bubble.append(el('div', 'chat-message-sender', message.senderName))
    if (message.quotedText && !message.deleted) {
      const quote = el('div', 'chat-quote', message.quotedText)
      bubble.append(quote)
    }
    if (message.deleted) {
      bubble.append(el('p', 'chat-message-text', t('deleted')))
    } else if (message.type === 'unsupported') {
      if (!message.text) bubble.append(el('p', 'chat-message-text', t('unsupported')))
    } else if (['image', 'video', 'audio', 'sticker', 'document'].includes(message.type)) {
      const media = el('div', 'chat-media'); bubble.append(media); renderMedia(media, message)
    }
    if (message.text && !message.deleted) {
      const text = el('p', 'chat-message-text'); appendFormatted(text, message.text); bubble.append(text)
    }
    const meta = el('div', 'chat-message-meta')
    if (message.edited && !message.deleted) meta.append(el('span', '', 'editada'))
    meta.append(el('time', '', formatTime(message.timestamp, true)))
    if (message.fromMe) meta.append(statusMark(message.status))
    if (!message.deleted && !String(message.id).startsWith('local-')) {
      const reply = el('button', 'chat-reply-button', '↩')
      reply.type = 'button'; reply.title = t('reply'); reply.setAttribute('aria-label', t('reply'))
      reply.onclick = () => startQuote(message)
      meta.prepend(reply)
    }
    bubble.append(meta)
    return bubble
  }

  function renderMedia(container, message) {
    const key = message.chatJid + '\n' + message.id
    const cached = mediaUrls.get(key)
    if (cached) { renderMediaContent(container, message, cached); return }
    const pending = mediaLoading.get(key)
    const error = mediaErrors.get(key)
    const button = el('button', 'chat-media-button')
    button.type = 'button'
    button.append(el('span', '', '↓'), el('span', '', error ? t('retry') + ' · ' + mediaLabel(message.type) : t('loadMedia') + mediaLabel(message.type)))
    if (pending) {
      pending.container = container
      button.disabled = true
    }
    button.onclick = () => {
      mediaObserver.unobserve(button)
      void loadMedia(container, message, button)
    }
    container.replaceChildren(button)
    if (error) container.prepend(el('p', 'chat-media-note', error))
    if (!pending && !error && autoLoadMedia && ['image', 'sticker', 'video', 'document'].includes(message.type)) mediaObserver.observe(button)
  }

  async function loadMedia(container, message, button) {
    const key = message.chatJid + '\n' + message.id
    if (mediaLoading.has(key)) return
    const pending = { container }
    const { signal } = mediaRequests
    mediaLoading.set(key, pending)
    mediaErrors.delete(key)
    button.disabled = true
    try {
      const headers = { Authorization: 'Bearer ' + token }
      if (sessionId) headers['X-WhatsApp-Session'] = sessionId
      const params = new URLSearchParams({ jid: message.chatJid, id: message.id })
      const response = await fetch('/api/chat/media?' + params, { headers, signal })
      if (signal.aborted) return
      if (response.status === 401) { location.replace('/'); return }
      if (response.headers.get('X-Session-Changed')) { handleSessionChanged(); return }
      if (!response.ok) throw new Error((await response.json().catch(() => ({}))).error || t('unavailable'))
      const blob = await response.blob()
      if (signal.aborted) return
      const url = URL.createObjectURL(blob)
      mediaUrls.set(key, url)
      if (pending.container.isConnected) {
        renderMediaContent(pending.container, message, url)
        if (followBottom) scrollToBottom()
      }
    } catch (error) {
      if (signal.aborted) return
      mediaErrors.set(key, error.message || t('unavailable'))
      mediaLoading.delete(key)
      if (pending.container.isConnected) renderMedia(pending.container, message)
    } finally { if (!signal.aborted) mediaLoading.delete(key) }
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
    } else if (mime.startsWith('image/')) {
      node = el('img', 'chat-media-image'); node.src = url; node.alt = name
    } else {
      node = el('a', 'chat-media-link', name); node.href = url; node.download = name
    }
    container.replaceChildren(node)
  }

  function startQuote(message) {
    if (!message || message.deleted) return
    quoteTarget = message
    quoteText.textContent = t('quoted') + ': ' + (message.text || mediaLabel(message.type))
    quoteEl.hidden = false
    textarea.focus()
  }
  function clearQuote() { quoteTarget = null; quoteEl.hidden = true }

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
    const file = fileInput.files?.[0]
    if (!file) return
    const jid = currentJid
    const started = generation
    if (!/^image\/(jpeg|png|webp)$/.test(file.type)) {
      hintEl.textContent = t('invalidImage'); hintEl.classList.add('is-error'); fileInput.value = ''; return
    }
    if (file.size > 5 * 1024 * 1024) {
      hintEl.textContent = t('imageTooLarge'); hintEl.classList.add('is-error'); fileInput.value = ''; return
    }
    try {
      const dataUrl = await new Promise((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => resolve(String(reader.result || ''))
        reader.onerror = () => reject(new Error(t('invalidImage')))
        reader.readAsDataURL(file)
      })
      if (!opened || started !== generation || currentJid !== jid) return
      clearAttachment(true)
      attachment = { dataUrl, mime: file.type, name: file.name || 'imagem', file, previewUrl: URL.createObjectURL(file) }
      hintEl.textContent = ''; hintEl.classList.remove('is-error')
      blockedKey = null; attemptKey = null
      renderAttachment()
      updateComposer()
      textarea.focus()
    } catch (error) {
      if (opened && started === generation) { hintEl.textContent = error.message || t('invalidImage'); hintEl.classList.add('is-error') }
    } finally { if (fileInput) fileInput.value = '' }
  }

  function emojiGroups() {
    return Array.isArray(window.WHATSAPP_EMOJIS) ? window.WHATSAPP_EMOJIS : []
  }

  function normalizeEmojiQuery(value) {
    return String(value || '').normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase(typeof i18n !== 'undefined' ? i18n.locale : 'pt-PT')
  }

  function renderEmojiTabs() {
    const groups = emojiGroups()
    if (!groups.length) { emojiTabs.replaceChildren(); return }
    if (!groups.some(group => group.id === emojiCategory)) emojiCategory = groups[0].id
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
    if (!emojiList) return
    const groups = emojiGroups()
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
      button.onclick = () => insertEmoji(emoji)
      fragment.append(button)
    }
    emojiList.replaceChildren(fragment)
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
    emojiSearch.value = ''
    renderEmojiTabs(); renderEmojiList()
  }

  function makeKey() {
    const bytes = crypto.getRandomValues(new Uint8Array(16))
    return Array.from(bytes, value => value.toString(16).padStart(2, '0')).join('')
  }

  async function sendMessage() {
    const text = textarea.value
    const outgoingAttachment = attachment
    if (sending || blockedKey || !online || !currentJid) return
    if (!text.trim() && !outgoingAttachment) return
    if (text.length > 4096 || text.includes('\u0000') || (text.trim() && !/[^\s\u0000-\u001F\u007F-\u009F\u200B-\u200F\u202A-\u202E]/u.test(text))) {
      hintEl.textContent = t('invalid'); hintEl.classList.add('is-error'); return
    }
    const jid = currentJid
    const key = attemptKey || makeKey()
    const quoted = quoteTarget
    attemptKey = key
    sending = true
    hintEl.textContent = ''; hintEl.classList.remove('is-error')
    stopTyping(); closeEmojiPicker()
    updateComposer()
    const optimisticId = 'local-' + key
    const localMediaKey = jid + '\n' + optimisticId
    if (outgoingAttachment) mediaUrls.set(localMediaKey, outgoingAttachment.previewUrl)
    const optimistic = {
      id: optimisticId, chatJid: jid, fromMe: true, sender: null, senderName: null, timestamp: Date.now(),
      type: outgoingAttachment ? 'image' : 'text', text, status: 1,
      quotedId: quoted?.id ?? null, quotedText: quoted?.text ?? null,
      mediaMime: outgoingAttachment?.mime ?? null, mediaName: outgoingAttachment?.name ?? null,
      mediaStatus: outgoingAttachment ? 'local' : null, deleted: false, edited: false
    }
    messages.push(optimistic)
    renderMessages(); scrollToBottom()
    textarea.value = ''; autoGrow(); clearAttachment(false)
    try {
      const body = { text, key, ...(quoted ? { replyTo: quoted.id } : {}), ...(outgoingAttachment ? { image: outgoingAttachment.dataUrl } : {}) }
      const saved = await request('/api/chat/conversations/' + encodeURIComponent(jid) + '/messages', { method: 'POST', body })
      if (currentJid === jid) {
        messages = messages.filter(message => message.id !== optimistic.id)
        const index = messages.findIndex(message => message.id === saved.id)
        if (index >= 0) messages[index] = saved; else messages.push(saved)
        messages.sort((a, b) => a.timestamp - b.timestamp || a.id.localeCompare(b.id))
        if (outgoingAttachment) {
          mediaUrls.delete(localMediaKey)
          mediaUrls.set(jid + '\n' + saved.id, outgoingAttachment.previewUrl)
        }
        attemptKey = null; blockedKey = null; clearQuote()
        renderMessages(); scrollToBottom()
      } else if (outgoingAttachment) {
        mediaUrls.delete(localMediaKey)
        URL.revokeObjectURL(outgoingAttachment.previewUrl)
      }
      void loadConversations()
    } catch (error) {
      mediaUrls.delete(localMediaKey)
      if (currentJid === jid) {
        messages = messages.filter(message => message.id !== optimistic.id)
        textarea.value = text; autoGrow()
        if (outgoingAttachment) { attachment = outgoingAttachment; renderAttachment() }
        renderMessages()
        if (error.status === 409 && !/resultado|incerto/i.test(error.message)) { attemptKey = null; hintEl.textContent = error.message; hintEl.classList.remove('is-error') }
        else { blockedKey = key; hintEl.textContent = error.status && error.status < 500 ? error.message : t('uncertain'); hintEl.classList.add('is-error') }
        void loadMessages(jid, { replace: true })
      } else if (outgoingAttachment) URL.revokeObjectURL(outgoingAttachment.previewUrl)
    } finally {
      sending = false
      if (opened) updateComposer()
    }
  }

  async function markRead() {
    if (!currentJid || !online || !sessionId || !conversationVisible()) return
    const jid = currentJid
    const conv = conversations.find(item => item.jid === jid)
    if (conv && conv.unread === 0) return
    try {
      await request('/api/chat/conversations/' + encodeURIComponent(jid) + '/read', { method: 'POST', body: {} })
      const found = conversations.find(item => item.jid === jid)
      if (found) { found.unread = 0; renderList() }
    } catch {}
  }

  function notifyTyping() {
    if (!online || !currentJid) return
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
    if (document.visibilityState === 'visible' && opened) { void markRead(); void pollStatus() }
  }
  function onLocale() {
    if (!opened) return
    updateTexts(); renderList(); renderConversation()
    if (currentJid) renderMessages()
  }

  function scheduleEventRefresh(event) {
    if (event?.type === 'connection') {
      if (event.reset) handleSessionChanged()
      void pollStatus(true)
      return
    }
    if (event?.type === 'clear') { messages = []; conversations = []; currentJid = null; nextCursor = null; renderList(); renderConversation(); return }
    if (event?.type === 'history-done') { void refreshAll(); return }
    if (event?.type === 'presence') {
      if (event.jid === currentJid) {
        remoteTyping = !!event.composing
        clearTimeout(remoteTypingTimer)
        if (remoteTyping) remoteTypingTimer = setTimeout(() => { remoteTyping = false; if (opened) renderConversationHeader() }, 8000)
        if (opened) renderConversationHeader()
      }
      return
    }
    if (event?.type === 'message' && event.jid === currentJid) {
      if (event.update || !event.history) {
        const message = messages.find(item => item.id === event.id)
        if (message) { if (message.status < 2) message.status = 2; renderMessages() }
      }
    }
    clearTimeout(eventTimer)
    eventTimer = setTimeout(() => {
      if (!opened) return
      void loadConversations()
      if (currentJid) void loadMessages(currentJid, { replace: true })
    }, 120)
  }

  async function readStream(streamGeneration) {
    let attempt = 0
    while (opened && continueStream && token && streamGeneration === generation) {
      const controller = new AbortController()
      streamAbort = controller
      try {
        const response = await fetch('/api/chat/events', { headers: { Authorization: 'Bearer ' + token }, signal: controller.signal })
        if (!response.ok || !response.body) throw new Error('stream')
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
      attempt++
      await new Promise(resolve => setTimeout(resolve, Math.min(10000, 1000 * 2 ** Math.min(attempt, 3))))
      if (!opened || !continueStream || streamGeneration !== generation) return
    }
  }

  async function open(options) {
    if (opened && options.token === token) { if (options.navigate) navigate = options.navigate; return }
    close()
    token = options.token || ''
    navigate = options.navigate || (() => {})
    autoLoadMedia = options.autoLoadMedia === true
    opened = true
    const currentGeneration = ++generation
    root = document.querySelector('#chat-view')
    if (!root) return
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
    opened = false
    continueStream = false
    generation++; listSeq++; messageSeq++
    clearTimeout(eventTimer); clearTimeout(searchTimer); clearTimeout(typingTimer); clearTimeout(remoteTypingTimer); clearTimeout(pollTimer)
    streamAbort?.abort(); streamAbort = null
    closeEmojiPicker()
    if (newBackdrop) newBackdrop.hidden = true
    newTargets = null
    if (attachment) { try { URL.revokeObjectURL(attachment.previewUrl) } catch {} }
    attachment = null
    clearMedia()
    document.removeEventListener('visibilitychange', onVisibility)
    document.removeEventListener('localechange', onLocale)
    conversations = []; messages = []; currentJid = null; nextCursor = null; sessionId = null; online = false
    sending = false; blockedKey = null; attemptKey = null; quoteTarget = null; typing = false; remoteTyping = false; pollBusy = false; activationAsked = false
    if (root) root.replaceChildren()
    const header = document.querySelector('#status'); if (header) { header.classList.remove('connected'); header.textContent = '' }
  }

  window.WhatsAppChat = { open, close }
})()
