(() => {
  'use strict'
  const labels = {
    'pt-PT': {
      readMore: 'Ler mais',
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
      profile: 'Perfil', profilePhoto: 'Foto de perfil', expandProfilePhoto: 'Ampliar foto de perfil', expandImage: 'Ampliar imagem', numberUnavailable: 'Número indisponível', quotedMessage: 'Mensagem citada',
      groupMembers: 'Membros', groupAdmin: 'Administrador', membersUnavailable: 'Não foi possível carregar os membros.', noMembers: 'Sem membros para mostrar.',
      about: 'Recado', business: 'Perfil comercial', description: 'Descrição', category: 'Categoria', website: 'Site', email: 'E-mail', address: 'Morada', hours: 'Horário', allDay: 'Aberto 24 horas', appointment: 'Por marcação', lastMessage: 'Última mensagem', photos: 'Fotos', files: 'Ficheiros', favorites: 'Mensagens favoritas', emptyHistory: 'Sem resultados no histórico.', historyFailed: 'Não foi possível carregar o histórico.', presenceOnline: 'Online', lastSeen: 'Visto por último', recording: 'a gravar áudio…',
      messageActions: 'Opções da mensagem', messageData: 'Dados da mensagem', copyMessage: 'Copiar', copiedMessage: 'Mensagem copiada.',
      react: 'Reagir', removeReaction: 'Remover reação', forward: 'Encaminhar', forwardTo: 'Conversa de destino', forwarded: 'Mensagem encaminhada.',
      forwardedLabel: 'Encaminhada',
      starMessage: 'Favoritar', unstarMessage: 'Remover dos favoritos', starredMessage: 'Mensagem favorita',
      deleteMessage: 'Apagar', deleteForMe: 'Apagar para mim', deletePrompt: 'A mensagem será apagada nos seus dispositivos.',
      deleteForEveryone: 'Apagar para todos', deleteScope: 'Como quer apagar esta mensagem?',
      messageFrom: 'Remetente', messageDate: 'Data e hora', messageStatus: 'Estado', received: 'Recebida', self: 'Eu',
      actionFailed: 'Não foi possível concluir a ação.', copyFailed: 'Não foi possível copiar a mensagem.',
      invalidImage: 'Escolha uma imagem JPEG, PNG ou WebP.', imageTooLarge: 'A imagem excede 5 MiB.', imageReady: 'Imagem pronta a enviar', caption: 'Escreva uma legenda ou mensagem', newConversation: 'Nova conversa', refresh: 'Atualizar conversas', searchNew: 'Pesquisar contacto, grupo ou número', loadingContacts: 'A carregar contactos…', noResults: 'Nenhum contacto ou grupo encontrado.', openWith: 'Abrir conversa com +', close: 'Fechar', noMessages: 'Sem mensagens nesta conversa. Escreva a primeira.'
    },
    'pt-BR': {
      readMore: 'Ler mais',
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
      profile: 'Perfil', profilePhoto: 'Foto de perfil', expandProfilePhoto: 'Ampliar foto de perfil', expandImage: 'Ampliar imagem', numberUnavailable: 'Número indisponível', quotedMessage: 'Mensagem citada',
      groupMembers: 'Membros', groupAdmin: 'Administrador', membersUnavailable: 'Não foi possível carregar os membros.', noMembers: 'Nenhum membro para mostrar.',
      about: 'Recado', business: 'Perfil comercial', description: 'Descrição', category: 'Categoria', website: 'Site', email: 'E-mail', address: 'Endereço', hours: 'Horário', allDay: 'Aberto 24 horas', appointment: 'Com agendamento', lastMessage: 'Última mensagem', photos: 'Fotos', files: 'Arquivos', favorites: 'Mensagens favoritas', emptyHistory: 'Nenhum resultado no histórico.', historyFailed: 'Não foi possível carregar o histórico.', presenceOnline: 'Online', lastSeen: 'Visto por último', recording: 'gravando áudio…',
      messageActions: 'Opções da mensagem', messageData: 'Dados da mensagem', copyMessage: 'Copiar', copiedMessage: 'Mensagem copiada.',
      react: 'Reagir', removeReaction: 'Remover reação', forward: 'Encaminhar', forwardTo: 'Conversa de destino', forwarded: 'Mensagem encaminhada.',
      forwardedLabel: 'Encaminhada',
      starMessage: 'Favoritar', unstarMessage: 'Remover dos favoritos', starredMessage: 'Mensagem favorita',
      deleteMessage: 'Apagar', deleteForMe: 'Apagar para mim', deletePrompt: 'A mensagem será apagada nos seus dispositivos.',
      deleteForEveryone: 'Apagar para todos', deleteScope: 'Como você quer apagar esta mensagem?',
      messageFrom: 'Remetente', messageDate: 'Data e hora', messageStatus: 'Status', received: 'Recebida', self: 'Eu',
      actionFailed: 'Não foi possível concluir a ação.', copyFailed: 'Não foi possível copiar a mensagem.',
      invalidImage: 'Escolha uma imagem JPEG, PNG ou WebP.', imageTooLarge: 'A imagem excede 5 MiB.', imageReady: 'Imagem pronta para enviar', caption: 'Escreva uma legenda ou mensagem', newConversation: 'Nova conversa', refresh: 'Atualizar conversas', searchNew: 'Pesquisar contato, grupo ou número', loadingContacts: 'Carregando contatos…', noResults: 'Nenhum contato ou grupo encontrado.', openWith: 'Abrir conversa com +', close: 'Fechar', noMessages: 'Sem mensagens nesta conversa. Escreva a primeira.'
    },
    en: {
      readMore: 'Read more',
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
      profile: 'Profile', profilePhoto: 'Profile photo', expandProfilePhoto: 'Enlarge profile photo', expandImage: 'Enlarge image', numberUnavailable: 'Number unavailable', quotedMessage: 'Quoted message',
      groupMembers: 'Members', groupAdmin: 'Admin', membersUnavailable: 'Could not load group members.', noMembers: 'No members to show.',
      about: 'About', business: 'Business profile', description: 'Description', category: 'Category', website: 'Website', email: 'Email', address: 'Address', hours: 'Hours', allDay: 'Open 24 hours', appointment: 'By appointment', lastMessage: 'Last message', photos: 'Photos', files: 'Files', favorites: 'Starred messages', emptyHistory: 'No results in the chat history.', historyFailed: 'Could not load the chat history.', presenceOnline: 'Online', lastSeen: 'Last seen', recording: 'recording audio…',
      messageActions: 'Message options', messageData: 'Message info', copyMessage: 'Copy', copiedMessage: 'Message copied.',
      react: 'React', removeReaction: 'Remove reaction', forward: 'Forward', forwardTo: 'Destination chat', forwarded: 'Message forwarded.',
      forwardedLabel: 'Forwarded',
      starMessage: 'Star', unstarMessage: 'Unstar', starredMessage: 'Starred message',
      deleteMessage: 'Delete', deleteForMe: 'Delete for me', deletePrompt: 'The message will be deleted from your devices.',
      deleteForEveryone: 'Delete for everyone', deleteScope: 'How do you want to delete this message?',
      messageFrom: 'Sender', messageDate: 'Date and time', messageStatus: 'Status', received: 'Received', self: 'Me',
      actionFailed: 'Could not complete the action.', copyFailed: 'Could not copy the message.',
      invalidImage: 'Choose a JPEG, PNG or WebP image.', imageTooLarge: 'The image exceeds 5 MiB.', imageReady: 'Image ready to send', caption: 'Write a caption or message', newConversation: 'New chat', refresh: 'Refresh chats', searchNew: 'Search contact, group or number', loadingContacts: 'Loading contacts…', noResults: 'No contact or group found.', openWith: 'Open chat with +', close: 'Close', noMessages: 'No messages in this chat. Write the first one.'
    },
    es: {
      readMore: 'Leer más',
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
      profile: 'Perfil', profilePhoto: 'Foto de perfil', expandProfilePhoto: 'Ampliar foto de perfil', expandImage: 'Ampliar imagen', numberUnavailable: 'Número no disponible', quotedMessage: 'Mensaje citado',
      groupMembers: 'Miembros', groupAdmin: 'Administrador', membersUnavailable: 'No se pudo cargar la lista de miembros.', noMembers: 'No hay miembros para mostrar.',
      about: 'Información', business: 'Perfil de empresa', description: 'Descripción', category: 'Categoría', website: 'Sitio web', email: 'Correo electrónico', address: 'Dirección', hours: 'Horario', allDay: 'Abierto 24 horas', appointment: 'Con cita previa', lastMessage: 'Último mensaje', photos: 'Fotos', files: 'Archivos', favorites: 'Mensajes destacados', emptyHistory: 'No hay resultados en el historial.', historyFailed: 'No se pudo cargar el historial.', presenceOnline: 'En línea', lastSeen: 'Última vez', recording: 'grabando audio…',
      messageActions: 'Opciones del mensaje', messageData: 'Datos del mensaje', copyMessage: 'Copiar', copiedMessage: 'Mensaje copiado.',
      react: 'Reaccionar', removeReaction: 'Quitar reacción', forward: 'Reenviar', forwardTo: 'Conversación de destino', forwarded: 'Mensaje reenviado.',
      forwardedLabel: 'Reenviado',
      starMessage: 'Destacar', unstarMessage: 'Quitar de destacados', starredMessage: 'Mensaje destacado',
      deleteMessage: 'Eliminar', deleteForMe: 'Eliminar para mí', deletePrompt: 'El mensaje se eliminará de tus dispositivos.',
      deleteForEveryone: 'Eliminar para todos', deleteScope: '¿Cómo quieres eliminar este mensaje?',
      messageFrom: 'Remitente', messageDate: 'Fecha y hora', messageStatus: 'Estado', received: 'Recibido', self: 'Yo',
      actionFailed: 'No se pudo completar la acción.', copyFailed: 'No se pudo copiar el mensaje.',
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
  function formatDateTime(timestamp) {
    const locale = typeof i18n !== 'undefined' ? i18n.locale : 'pt-PT'
    return new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(timestamp)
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
  function hueFor(text) {
    let sum = 0
    for (const char of String(text)) sum = (sum * 31 + char.codePointAt(0)) % 360
    return sum
  }
  function colorFor(text) {
    return `hsl(${hueFor(text)} 42% 38%)`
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
  let headAvatar, profileToggle, profileEl, profileClose, profileAvatar, profileName, profileDetail, profilePresence, sendBlockedNotice
  let photoDialog, profileFields, profileShortcuts, profileHistoryDialog
  let photoTrigger
  let profileRequest, profileData, profileHistoryRequest
  let messageMenu, messageMenuTrigger, messageDialog, messageDialogTarget
  let emojiBtn, emojiPanel, composerEmojiPicker, attachBtn, fileInput, attachmentEl, attachmentImg, attachmentName, attachmentMeta, removeAttachmentBtn
  let newBtn, refreshBtn, newBackdrop, newDialog, newClose, newSearch, newResults, newHint
  let token = '', navigate = () => {}, opened = false, sessionId = null, online = false, waStatus = 'connecting'
  let conversations = [], currentJid = null, currentConversation = null, messages = [], nextCursor = null
  let profileParticipant = null
  let pollTimer = null, pollBusy = false, continueStream = false, streamAbort = null, activationAsked = false, generation = 0
  let listSeq = 0, messageSeq = 0, eventTimer = null, searchTimer = null, convLoadedFor = null
  let sending = false, blockedKey = null, attemptKey = null, quoteTarget = null, typing = false, typingTimer = null
  let remoteActivity = null, remoteActivityTimer = null, remoteOnline = false, remoteLastSeen = null, remotePresenceKnown = false
  let presenceRenewTimer
  let followBottom = true
  let attachment = null, emojiOpen = false, newTargets = null, newLoading = false, newError = ''
  let emoticonReplacement = null
  let autoLoadMedia = false
  const pendingMessageActions = new Set()
  const blockedDrafts = new Map()
  const expandedMessages = new Set()
  const reactionChoices = ['👍', '❤️', '😂', '😮', '😢', '🙌']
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

  function setAvatar(avatar, name, jid, kind, group = '', mention = '') {
    avatarObserver.unobserve(avatar)
    avatar.textContent = initials(name)
    avatar.setAttribute('aria-hidden', 'true')
    if (avatar === profileAvatar) avatar.disabled = true
    avatar.classList.toggle('is-group', kind === 'group')
    avatar.style.background = jid && kind !== 'group' ? colorFor(jid) : ''
    avatar.dataset.jid = jid || ''
    avatar.dataset.group = group
    avatar.dataset.mention = mention
    if (jid && sessionId) avatarObserver.observe(avatar)
  }

  async function showAvatar(avatar) {
    const { jid, group, mention } = avatar.dataset
    const { signal } = avatarRequests
    if (!sessionId || !jid) return
    const isCurrent = () => !signal.aborted && avatar.isConnected && avatar.dataset.jid === jid &&
      avatar.dataset.group === group && avatar.dataset.mention === mention
    let url = avatar === profileAvatar ? await avatarUrl(jid, true, signal, group, mention) : null
    if (!isCurrent()) return
    url ||= await avatarUrl(jid, false, signal, group, mention)
    if (!url || !isCurrent()) return
    const image = el('img', 'chat-avatar-image')
    image.alt = ''
    image.onload = () => {
      if (!isCurrent()) return
      avatar.replaceChildren(image)
      if (avatar === profileAvatar) {
        avatar.disabled = false
        avatar.removeAttribute('aria-hidden')
      }
    }
    image.src = url
  }

  async function avatarUrl(jid, fullSize, signal, group, mention) {
    const key = JSON.stringify([jid, fullSize, group, mention])
    let entry = avatars.get(key)
    if (!entry || entry.expires <= Date.now()) {
      if (signal.aborted) return null
      if (!online || Date.now() < avatarRetryAt) return entry?.url ?? null
      entry = { expires: Infinity, url: entry?.url ?? null }
      entry.pending = fetchAvatar(jid, fullSize, sessionId, signal, group, mention).then(({ blob, maxAge }) => {
        if (signal.aborted) return
        if (blob !== undefined) {
          if (entry.url) URL.revokeObjectURL(entry.url)
          entry.url = blob ? URL.createObjectURL(blob) : null
        }
        entry.expires = Date.now() + maxAge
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
      const response = await fetch(query.size ? endpoint + '?' + query : endpoint, {
        headers: { Authorization: 'Bearer ' + token, 'X-WhatsApp-Session': session }, signal
      })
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

  function build() {
    root.innerHTML = `
      <div class="chat-shell" data-mobile-view="list">
        <aside class="chat-sidebar" aria-label="Conversas">
          <div class="chat-sidebar-head">
            <h1></h1>
            <div class="chat-sidebar-actions">
              <button type="button" class="chat-icon-button chat-refresh"><svg aria-hidden="true"><use href="#refresh"/></svg></button>
              <button type="button" class="chat-icon-button chat-new"><svg aria-hidden="true"><use href="#pencil"/></svg></button>
            </div>
          </div>
          <div class="chat-search">
            <svg aria-hidden="true"><use href="#search"/></svg>
            <input type="search" autocomplete="off" maxlength="200">
          </div>
          <div class="chat-list" role="list"></div>
        </aside>
        <section class="chat-conversation" aria-label="Conversa">
          <header class="chat-conversation-head" hidden>
            <button type="button" class="chat-back"><svg aria-hidden="true"><use href="#chevron-left"/></svg></button>
            <h2 class="chat-conversation-heading">
              <button type="button" class="chat-profile-toggle" aria-expanded="false" aria-controls="chat-contact-profile" aria-labelledby="chat-contact-name" disabled>
                <span class="chat-avatar" aria-hidden="true">?</span>
                <span class="chat-conversation-title"><span id="chat-contact-name" dir="auto"></span><span class="chat-conversation-subtitle" aria-live="polite"></span></span>
              </button>
            </h2>
          </header>
          <div class="chat-history" role="log" aria-live="polite" tabindex="0"></div>
          <div class="chat-empty"></div>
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
                <p><bdi></bdi></p>
                <p class="chat-profile-presence" hidden></p>
              </div>
            </div>
            <div class="chat-profile-shortcuts" hidden>
              <button type="button" data-filter="photos"><svg aria-hidden="true"><use href="#chat-photos"/></svg><span></span></button>
              <button type="button" data-filter="files"><svg aria-hidden="true"><use href="#chat-files"/></svg><span></span></button>
              <button type="button" data-filter="favorites"><svg aria-hidden="true"><use href="#star"/></svg><span></span></button>
            </div>
            <div class="chat-profile-fields"></div>
          </div>
        </section>
        <dialog class="chat-photo-dialog">
          <button type="button" class="chat-photo-close" autofocus><svg viewBox="0 0 24 24" aria-hidden="true"><use href="#x"/></svg></button>
          <img alt="">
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
    listEl = root.querySelector('.chat-list')
    searchEl = root.querySelector('.chat-search input')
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
    profilePresence = profileEl.querySelector('.chat-profile-presence')
    profileFields = profileEl.querySelector('.chat-profile-fields')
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
    messageMenu = root.querySelector('#chat-message-menu')
    messageDialog = root.querySelector('#chat-message-dialog')
    messageDialog.querySelector('.chat-message-dialog-close').addEventListener('click', () => messageDialog.close())
    messageDialog.addEventListener('close', () => {
      if (messageDialog.open || !messageDialogTarget) return
      const { id } = messageDialogTarget
      messageDialogTarget = null
      const target = messageTrigger(id) || historyEl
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
    shell.addEventListener('pointerdown', event => {
      if (emojiOpen && !emojiPanel.contains(event.target) && !emojiBtn.contains(event.target)) closeEmojiPicker()
    })
    shell.addEventListener('keydown', event => {
      if (event.key !== 'Escape' || event.isComposing || newBackdrop.contains(event.target)) return
      if (messageDialog.open || photoDialog.open || profileHistoryDialog.open) return
      if (messageMenu.matches(':popover-open')) { event.preventDefault(); closeMessageMenu(true) }
      else if (emojiOpen) { closeEmojiPicker(); emojiBtn.focus() }
      else if (!profileEl.hidden) { event.preventDefault(); setProfileOpen(false, true) }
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
  }

  function updateTexts() {
    const h1 = root.querySelector('.chat-sidebar-head h1'); if (h1) h1.textContent = t('title')
    searchEl.placeholder = t('search')
    searchEl.setAttribute('aria-label', t('search'))
    if (backBtn) backBtn.setAttribute('aria-label', t('back'))
    profileToggle.title = t('profile')
    profileEl.querySelector('h2').textContent = t('profile')
    profileClose.setAttribute('aria-label', t('close'))
    profileClose.title = t('close')
    profileAvatar.setAttribute('aria-label', t('expandProfilePhoto'))
    photoDialog.setAttribute('aria-label', t(photoDialog.dataset.label || 'image'))
    photoDialog.querySelector('button').setAttribute('aria-label', t('close'))
    for (const button of profileShortcuts.children) button.querySelector('span').textContent = t(button.dataset.filter)
    profileHistoryDialog.querySelector('.chat-profile-history-close').setAttribute('aria-label', t('close'))
    profileHistoryDialog.querySelector('.chat-profile-history-more').textContent = t('older')
    messageMenu.setAttribute('aria-label', t('messageActions'))
    messageDialog.querySelector('.chat-message-dialog-close').textContent = t('close')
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
    sendBtn.disabled = !online || !currentJid || sending || blocked || !!blockedKey || (!textarea.value.trim() && !attachment)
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
      error.submission = data.submission
      throw error
    }
    return data
  }

  function clearMedia() {
    if (photoDialog.open) photoDialog.close()
    mediaObserver.disconnect()
    quoteThumbnailObserver.disconnect()
    mediaRequests.abort()
    mediaRequests = new AbortController()
    for (const url of mediaUrls.values()) { try { URL.revokeObjectURL(url) } catch {} }
    mediaUrls.clear(); mediaLoading.clear(); mediaErrors.clear()
    quoteThumbnails.clear()
    avatarObserver.disconnect()
    avatarRequests.abort()
    avatarRequests = new AbortController()
    avatarRetryAt = 0
    for (const { url } of avatars.values()) { if (url) URL.revokeObjectURL(url) }
    avatars.clear()
  }

  function conversationVisible() {
    if (!currentJid || !shell) return false
    return document.visibilityState === 'visible' &&
      (!matchMedia('(max-width: 760px)').matches || shell.dataset.mobileView === 'chat')
  }

  function handleSessionChanged() {
    blockedDrafts.clear()
    sessionId = null; conversations = []; currentJid = null; messages = []; nextCursor = null; listSeq++; messageSeq++
    activationAsked = false; convLoadedFor = null; clearMedia()
    renderList(); renderConversation(); void pollStatus(true)
  }

  function applyStatus(status) {
    const changed = status.sessionId !== sessionId
    const wasOnline = online
    if (changed) {
      for (const [jid, draft] of blockedDrafts) {
        if (draft.sessionId !== status.sessionId) blockedDrafts.delete(jid)
      }
      sessionId = status.sessionId || null; currentJid = null; messages = []; nextCursor = null; conversations = []
      activationAsked = false; convLoadedFor = null; messageSeq++; listSeq++; clearMedia()
      renderList(); renderConversation()
    }
    waStatus = status.status
    online = status.status === 'connected'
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
      const selected = conversations.find(conv => conv.jid === currentJid)
      if (selected) updateCurrentConversation(selected)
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
      const name = el('span', 'chat-conversation-name', conv.name || conv.jid)
      const preview = el('span', 'chat-conversation-preview', previewText(conv) || t('unsupported'))
      name.dir = preview.dir = 'auto'
      main.append(name, preview)
      const side = el('span', 'chat-conversation-side')
      side.append(el('span', '', conv.lastAt ? formatTime(conv.lastAt) : ''))
      if (conv.unread > 0) side.append(el('span', 'chat-unread', conv.unread > 999 ? '999+' : String(conv.unread)))
      item.append(avatar, main, side)
      item.addEventListener('click', () => void selectConversation(conv))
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
    resetMessageActions()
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
      await selectConversation(conversation)
    } catch (error) {
      newHint.textContent = error.message || t('failed')
      newHint.classList.add('is-error')
    }
  }

  async function selectConversation(conversation) {
    const { jid } = conversation
    if (!jid || sending) return
    const changed = currentJid !== jid
    if (changed) {
      saveBlockedDraft()
      if (photoDialog.open) photoDialog.close()
      resetMessageActions()
      setProfileOpen(false)
      if (currentJid) stopTyping()
      expandedMessages.clear()
      currentJid = jid; messages = []; nextCursor = null; clearRemotePresence()
      currentConversation = conversation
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
    renderList(); renderConversation()
    subscribePresence()
    await loadMessages(jid, { replace: true })
    if (opened && currentJid === jid && shell.dataset.mobileView === 'chat' && profileEl.hidden && document.activeElement !== profileToggle) {
      textarea.focus()
    }
  }

  async function loadMessages(jid, { before, replace = false } = {}) {
    if (!jid || !opened) return
    const seq = ++messageSeq
    try {
      const params = new URLSearchParams({ limit: '50' })
      if (before) params.set('before', before)
      const data = await request('/api/chat/conversations/' + encodeURIComponent(jid) + '/messages?' + params)
      if (seq !== messageSeq || !opened || currentJid !== jid) return
      if (data.conversation) updateCurrentConversation(data.conversation)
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
      if (data.conversation && (!searchEl.value.trim() || conversations.some(conv => conv.jid === data.conversation.jid))) {
        mergeConversation(data.conversation)
      }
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

  function updateCurrentConversation(conversation) {
    const previous = currentConversation
    currentConversation = conversation
    if (previous?.canSend !== conversation.canSend) {
      updateComposer()
      closeMessageMenu()
      if (conversation.canSend === false) {
        stopTyping()
        if (messageDialogTarget?.action === 'react' && messageDialog.open) messageDialog.close()
      }
    }
    if (previous?.name !== conversation.name || previous?.jid !== conversation.jid || previous?.kind !== conversation.kind) {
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
    const { name, jid, kind } = currentConversation
    headTitle.textContent = name || jid
    renderConversationHeader()
    setAvatar(headAvatar, name || jid, jid, kind)
  }

  function formatProfileNumber(digits) {
    if (!digits) return ''
    const phone = globalThis.libphonenumber?.parsePhoneNumberFromString('+' + digits)
    return phone?.isPossible() ? phone.formatInternational() : '+' + digits
  }

  function renderProfile() {
    const { name, jid, kind, phone } = profileParticipant || currentConversation
    const number = formatProfileNumber(phone || /^([1-9]\d{0,14})@s\.whatsapp\.net$/.exec(jid)?.[1])
    const internalId = /^(\d+)@lid$/.exec(jid)?.[1]
    const hasName = name && name !== jid && (!internalId || (name !== internalId && name !== '+' + internalId))
    const title = hasName ? name : kind === 'group' ? t('group') : number || t('contact')
    profileName.textContent = title
    profileDetail.textContent = kind === 'group' ? t('group') : number || t('numberUnavailable')
    profileDetail.dir = number ? 'ltr' : 'auto'
    renderProfilePresence(contactPresenceText())
    setAvatar(profileAvatar, title, jid, kind, '', mentionProfileQuery())
    renderProfileFields(jid)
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
    for (const member of members) {
      const row = el('li')
      const number = formatProfileNumber(member.phone)
      const name = member.self ? t('self') : member.name?.trim()
      const avatar = el('span', 'chat-avatar')
      setAvatar(avatar, name, member.jid, 'person', group)
      const identity = el('div', 'chat-group-member-identity')
      const title = el('span', '', name || number || t('numberUnavailable'))
      title.dir = !name && number ? 'ltr' : 'auto'
      identity.append(title)
      if (name) {
        const detail = el('small', '', number || t('numberUnavailable'))
        detail.dir = number ? 'ltr' : 'auto'
        identity.append(detail)
      }
      row.append(avatar, identity)
      if (member.admin) row.append(el('small', '', t('groupAdmin')))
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
      resetMessageActions()
      closeEmojiPicker()
      participantProfileTrigger(participant)?.setAttribute('aria-expanded', 'true')
      renderProfile()
      profileEl.querySelector('.chat-profile-content').scrollTop = 0
      void loadProfile((participant || currentConversation).jid)
      profileClose.focus({ preventScroll: true })
    } else {
      setAvatar(profileAvatar, '')
      profileName.textContent = ''
      profileDetail.textContent = ''
      renderProfilePresence('')
      renderProfileFields()
      if (restoreFocus) (previousSender || profileToggle).focus({ preventScroll: true })
    }

    // At desktop widths, resizing the chat can wrap messages onto different lines.
    if (anchor) historyEl.scrollTop += anchor.getBoundingClientRect().top - offset
    else if (atBottom) historyEl.scrollTop = historyEl.scrollHeight
  }

  function renderConversation() {
    conversationHead.hidden = profileToggle.disabled = !currentJid
    if (!currentJid) {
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
    emptyEl.hidden = true; historyEl.hidden = false; composerEl.hidden = false
    renderContactDetails()
    updateComposer()
    renderMessages()
  }

  function scrollToBottom() {
    followBottom = true
    requestAnimationFrame(() => { if (historyEl) historyEl.scrollTop = historyEl.scrollHeight })
  }

  function renderMessages() {
    const active = document.activeElement
    const focusedPhotoId = historyEl.contains(active) && active.matches('.chat-media-expand')
      ? active.closest('.chat-message')?.dataset.id : null
    mediaObserver.disconnect()
    for (const tile of historyEl.querySelectorAll('.chat-quote-thumbnail')) quoteThumbnailObserver.unobserve(tile)
    const fragment = document.createDocumentFragment()
    if (nextCursor) {
      const older = el('button', 'chat-older', t('older'))
      older.type = 'button'
      older.onclick = () => { older.disabled = true; older.textContent = t('loading'); void loadMessages(currentJid, { before: nextCursor }) }
      fragment.append(older)
    }
    const visibleMessages = messages.filter(message => !message.hidden)
    if (!visibleMessages.length) {
      const empty = el('div', 'chat-history-empty', t('noMessages'))
      fragment.append(empty)
    }
    let previousDay = ''
    for (const message of visibleMessages) {
      const day = dayLabel(message.timestamp)
      if (day !== previousDay) { fragment.append(el('div', 'chat-day', day)); previousDay = day }
      fragment.append(messageNode(message))
    }
    historyEl.replaceChildren(fragment)
    messagePhotoTrigger(focusedPhotoId)?.focus({ preventScroll: true })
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
    return status >= 4 ? 'read' : status >= 3 ? 'delivered' : status >= 2 ? 'sent' : status === 1 ? 'pending' : 'failedStatus'
  }

  function statusMark(status) {
    const state = messageStatus(status)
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

  function messageTextNode(message) {
    const text = el('p', 'chat-message-text')
    text.dir = 'auto'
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

  function messageNode(message) {
    const article = el('article', 'chat-message' + (message.fromMe ? ' is-me' : '') + (message.deleted ? ' is-deleted' : ''))
    article.dataset.id = message.id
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
    if (!message.fromMe && currentConversation?.kind === 'group' && message.senderName) {
      const canOpenProfile = message.sender && message.sender !== message.chatJid
      const sender = el(canOpenProfile ? 'button' : 'div', 'chat-message-sender', message.senderName)
      sender.style.setProperty('--chat-sender-hue', String(hueFor(canOpenProfile ? message.sender : message.senderName)))
      if (canOpenProfile) {
        sender.type = 'button'
        sender.setAttribute('aria-controls', 'chat-contact-profile')
        sender.setAttribute('aria-expanded', String(profileParticipant?.messageId === message.id && profileParticipant.mentionStart === undefined))
        sender.addEventListener('click', () => setProfileOpen(true, false, {
          messageId: message.id, name: message.senderName, jid: message.sender, kind: 'person'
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
    if (message.deleted) {
      bubble.append(el('p', 'chat-message-text', t('deleted')))
    } else if (message.type === 'unsupported') {
      if (!message.text) bubble.append(el('p', 'chat-message-text', t('unsupported')))
    } else if (['image', 'video', 'audio', 'sticker', 'document'].includes(message.type)) {
      if (message.type === 'image' || message.type === 'sticker') article.classList.add('has-visual-media')
      const media = el('div', 'chat-media'); bubble.append(media); renderMedia(media, message)
    }
    if (message.text && !message.deleted) bubble.append(messageTextNode(message))
    const meta = el('div', 'chat-message-meta')
    if (message.edited && !message.deleted) meta.append(el('span', '', 'editada'))
    if (message.starred) {
      const star = el('span', 'chat-message-star', '★')
      star.setAttribute('role', 'img')
      star.setAttribute('aria-label', t('starredMessage'))
      star.title = t('starredMessage')
      meta.append(star)
    }
    meta.append(el('time', '', formatTime(message.timestamp, true)))
    if (message.fromMe) meta.append(statusMark(message.status))
    if (message.type === 'text' && bubble.children.length === 2 && bubble.lastElementChild.matches('.chat-message-text') &&
        !message.deleted && !message.edited && !message.starred) article.classList.add('is-plain-text')
    bubble.append(meta)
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
    closeMessageMenu()
    messageDialogTarget = null
    if (messageDialog.open) messageDialog.close()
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
    const options = [
      [t('messageData'), () => showMessageDialog('messageData', message)]
    ]
    if (!message.deleted) {
      if (!message.id.startsWith('local-')) options.push([t('reply'), () => startQuote(message)])
      if (message.text) options.push([t('copyMessage'), () => void copyMessage(message.displayText ?? message.text)])
      if (message.canModify) options.push([t('react'), () => showMessageDialog('react', message), !online || currentConversation?.canSend === false])
      if (message.canForward) options.push([t('forward'), () => showMessageDialog('forward', message), !online])
      if (message.canModify) {
        options.push([t(message.starred ? 'unstarMessage' : 'starMessage'),
          () => void applyMessageAction(message, { action: 'star', starred: !message.starred }), !online])
        options.push([t('deleteMessage'), () => showMessageDialog('deleteMessage', message), !online, 'is-danger'])
      }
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
    let copied = false
    try {
      if (navigator.clipboard) {
        await navigator.clipboard.writeText(text)
        copied = true
      }
    } catch {}
    if (!opened || generation !== context || jid !== currentJid) return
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
    messageFeedback(t(copied ? 'copiedMessage' : 'copyFailed'), !copied)
  }

  function showMessageDialog(action, message) {
    const body = messageDialog.querySelector('.chat-message-dialog-body')
    const status = messageDialog.querySelector('.chat-message-dialog-status')
    const target = { id: message.id, action }
    messageDialogTarget = target
    body.replaceChildren()
    status.textContent = ''
    status.classList.remove('is-error')
    messageDialog.querySelector('h2').textContent = t(action)
    messageDialog.showModal()

    if (action === 'messageData') {
      if (message.text && !message.deleted) body.append(el('p', 'chat-message-dialog-quote', message.displayText ?? message.text))
      const details = el('dl', 'chat-message-details')
      const sender = message.fromMe ? t('self') : message.senderName || currentConversation?.name || t('contact')
      const date = formatDateTime(message.timestamp)
      for (const [label, value] of [[t('messageFrom'), sender], [t('messageDate'), date],
        [t('messageStatus'), t(message.deleted ? 'deleted' : message.fromMe ? messageStatus(message.status) : 'received')]]) {
        details.append(el('dt', '', label), el('dd', '', value))
      }
      body.append(details)
    } else if (action === 'react') {
      const choices = el('div', 'chat-message-emoji')
      const react = text => void applyMessageAction(message, { action: 'react', text }, target)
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
      target.refresh = () => void renderForwardTargets(message, target, body, status)
      target.refresh()
    } else if (action === 'deleteMessage') {
      const buttons = el('div', 'chat-message-dialog-actions')
      buttons.append(actionButton(t('deleteForMe'),
        () => void applyMessageAction(message, { action: 'delete', scope: 'me' }, target), 'chat-message-confirm is-danger'))
      if (message.canDeleteForEveryone) {
        buttons.append(actionButton(t('deleteForEveryone'),
          () => void applyMessageAction(message, { action: 'delete', scope: 'everyone' }, target), 'chat-message-confirm is-danger'))
      }
      body.append(el('p', '', t(message.canDeleteForEveryone ? 'deleteScope' : 'deletePrompt')), buttons)
    }
  }

  async function renderForwardTargets(message, target, body, status) {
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
      for (const { jid, name, canSend } of items) {
        const option = new Option(name || jid, jid)
        option.disabled = canSend === false
        select.append(option)
        if (jid === selected && !option.disabled) select.value = jid
      }
      label.append(select)
      const keys = target.keys ??= new Map()
      const button = actionButton(t('forward'), () => {
        const to = select.value
        if (!to || select.selectedOptions[0]?.disabled) return
        if (!keys.has(to)) keys.set(to, makeKey())
        void applyMessageAction(message, { action: 'forward', to, key: keys.get(to) }, target)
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
      const changed = await request('/api/chat/conversations/' + encodeURIComponent(jid) + '/messages/' + encodeURIComponent(id) + '/actions', {
        method: 'POST', body
      })
      if (!activeChat()) return
      if (body.action === 'forward') messageFeedback(t('forwarded'))
      else {
        const focusedTrigger = document.activeElement === messageTrigger(id)
        const previousTop = historyEl.scrollTop
        messages = messages.map(item => item.id === id ? changed : item)
        if (changed.deleted && quoteTarget?.id === id) clearQuote()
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
          void loadMessages(jid, { replace: true })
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
    const key = message.chatJid + '\n' + message.id
    const cached = mediaUrls.get(key)
    if (cached) { renderMediaContent(container, message, cached); return }
    const pending = mediaLoading.get(key)
    const error = mediaErrors.get(key)
    const button = el('button', 'chat-media-button')
    button.type = 'button'
    button.innerHTML = '<svg aria-hidden="true"><use href="#chat-download"/></svg>'
    button.append(el('span', '', error ? t('retry') + ' · ' + mediaLabel(message.type) : t('loadMedia') + mediaLabel(message.type)))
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
    if (!pending && !error && allowAutoload && autoLoadMedia && ['image', 'sticker', 'video', 'document'].includes(message.type)) mediaObserver.observe(button)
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
      const headers = { Authorization: 'Bearer ' + token, 'X-WhatsApp-Session': sessionId }
      const params = new URLSearchParams({ jid, id, thumbnail: '1' })
      pending = fetch('/api/chat/media?' + params, { headers, signal }).then(async response => {
        if (signal.aborted) return null
        if (response.status === 401) { location.replace('/'); return null }
        if (response.headers.get('X-Session-Changed')) { handleSessionChanged(); return null }
        if (!response.ok) return null
        const blob = await response.blob()
        if (signal.aborted) return null
        const url = URL.createObjectURL(blob)
        mediaUrls.set(key, url)
        return url
      }).catch(() => null)
      quoteThumbnails.set(key, pending)
    }
    const url = await pending
    if (!tile.isConnected || signal.aborted) return
    if (!url) { tile.remove(); return }
    const image = el('img')
    image.alt = ''
    image.src = url
    tile.append(image)
  }

  async function loadMedia(container, message, button, allowAutoload = true) {
    const key = message.chatJid + '\n' + message.id
    if (mediaLoading.has(key)) return
    const pending = { containers: new Map([[container, allowAutoload]]) }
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
      for (const target of pending.containers.keys()) {
        if (!target.isConnected) continue
        renderMediaContent(target, message, url)
        if (followBottom && historyEl.contains(target)) scrollToBottom()
      }
    } catch (error) {
      if (signal.aborted) return
      mediaErrors.set(key, error.message || t('unavailable'))
      mediaLoading.delete(key)
      for (const [target, auto] of pending.containers) {
        if (target.isConnected) renderMedia(target, message, auto)
      }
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
    if (!message || message.deleted) return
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
  }

  function saveBlockedDraft() {
    if (!currentJid || !sessionId || sending || currentConversation?.canSend !== false || (!textarea.value && !attachment)) return
    blockedDrafts.set(currentConversation.jid, {
      sessionId, text: textarea.value, attachment, quote: quoteTarget, blockedKey, attemptKey, hint: hintEl.textContent
    })
  }

  function restoreBlockedDraft(jid) {
    const draft = blockedDrafts.get(jid)
    if (!draft || draft.sessionId !== sessionId) return
    blockedDrafts.delete(jid)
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
        if (error.errorKey === 'recipientBlocked' && error.submission === 'not_submitted') {
          attemptKey = null
          updateCurrentConversation({ ...currentConversation, canSend: false })
        } else if (error.status === 409 && !/resultado|incerto/i.test(error.message)) { attemptKey = null; hintEl.textContent = error.message; hintEl.classList.remove('is-error') }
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
    updateTexts(); renderList(); renderConversation()
    if (!profileEl.hidden) renderProfile()
  }

  function scheduleEventRefresh(event) {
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
    if (event?.type === 'clear') { blockedDrafts.clear(); messages = []; conversations = []; currentJid = null; nextCursor = null; renderList(); renderConversation(); return }
    if (event?.type === 'history-done') { void refreshAll(); return }
    if (event?.type === 'blocks') {
      messageDialogTarget?.refresh?.()
      void loadConversations()
      if (currentJid) void loadMessages(currentJid, { replace: true })
      return
    }
    if (event?.type === 'conversation') messageDialogTarget?.refresh?.()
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
        subscribePresence()
        if (root._chatStatus?.historyRequested) void refreshAll()
        messageDialogTarget?.refresh?.()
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
      await new Promise(resolve => setTimeout(resolve, Math.min(10000, 1000 * 2 ** Math.min(attempt, 3))))
      if (!opened || !continueStream || streamGeneration !== generation) return
    }
  }

  async function open(options) {
    if (opened && options.token === token) { if (options.navigate) navigate = options.navigate; return }
    close()
    if (options.token !== token) blockedDrafts.clear()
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
    saveBlockedDraft()
    opened = false
    emoticonReplacement = null
    continueStream = false
    generation++; listSeq++; messageSeq++
    clearTimeout(eventTimer); clearTimeout(searchTimer); clearTimeout(typingTimer); clearTimeout(pollTimer)
    clearTimeout(presenceRenewTimer)
    clearRemotePresence()
    streamAbort?.abort(); streamAbort = null
    resetMessageActions()
    expandedMessages.clear()
    setProfileOpen(false)
    closeEmojiPicker()
    if (newBackdrop) newBackdrop.hidden = true
    newTargets = null
    if (attachment) { try { URL.revokeObjectURL(attachment.previewUrl) } catch {} }
    attachment = null
    clearMedia()
    document.removeEventListener('visibilitychange', onVisibility)
    document.removeEventListener('localechange', onLocale)
    window.removeEventListener('resize', positionMessageMenu)
    conversations = []; messages = []; currentJid = null; currentConversation = null; nextCursor = null; sessionId = null; online = false
    sending = false; blockedKey = null; attemptKey = null; quoteTarget = null; typing = false; pollBusy = false; activationAsked = false
    if (root) root.replaceChildren()
    const header = document.querySelector('#status'); if (header) { header.classList.remove('connected'); header.textContent = '' }
  }

  window.WhatsAppChat = { open, close }
})()
