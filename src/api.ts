// Copyright (c) 2026 https://github.com/danielgarciabsb
import type { BlockChange, Recipient } from './blocks.ts'
import type { Limits, ControlAction } from './send-controls.ts'
import { catalog, catalogs, failureDetails, fallback, locales } from './i18n.ts'
import { automaticFor, automaticReferences, resolveMessage, visibleText } from './placeholders.ts'
import { messageKey, type Entry, type MessageSource } from './library.ts'
import type { SendBody } from './queue.ts'
import { ChatService, type MessageAction } from './chat.ts'
import { webhookMaxUrl, type WebhookSettings } from './chat-webhook.ts'
import { webhookAuthTypes, webhookMaxEntries, webhookMaxHeaderName, webhookMaxSecret } from './chat-webhook-delivery.ts'
import { Channels, normalize, type ChannelInput, type Favorite, type Selection, type SelectionPreview, type HistoryPeriod, type HistoryQuery, type ScheduleSelection } from './channels.ts'
import { decodeImage, maxImages, maxImageUrlLength } from './images.ts'
import { isUtf8 } from 'node:buffer'
import { apiTokenPattern, type SaveApiToken } from './api-token-file.ts'
import { PanelAuth, credentialLimit, invalidPanelSession, type PanelAuthInput } from './panel-auth.ts'
import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { clockPattern, settings } from './config.ts'
import { isStorageError } from './resilience.ts'
import { retryBusy } from './storage.ts'
import { StorageUsage } from './storage-usage.ts'
import { Installation, type ResetMode } from './factory-reset.ts'
import { Metrics } from './metrics.ts'
import Fastify, { type FastifyRequest, type FastifyReply, type FastifySchema } from 'fastify'
import rateLimit from '@fastify/rate-limit'
import swagger from '@fastify/swagger'
import { ApiError, type WhatsApp } from './whatsapp.ts'

const require = createRequire(import.meta.url)
const asset = (file: string) => readFileSync(new URL('../public/' + file, import.meta.url))
const html = 'text/html; charset=utf-8'
const css = 'text/css; charset=utf-8'
const js = 'text/javascript; charset=utf-8'
const hidden = { hide: true }
const bodyLimit = 32 * 1024
// ID de grupo com 20 + 15 dígitos, separador, sufixo, aspas e vírgula.
const recipientJsonBytes = 44

declare module 'fastify' {
  interface FastifyContextConfig {
    bodyLimitWithoutImages?: number
  }
}
const string = { type: 'string' } as const
const boolean = { type: 'boolean' } as const
const integer = { type: 'integer' } as const
const object = <T extends Record<string, unknown>>(properties: T) => ({
  type: 'object' as const, additionalProperties: false, required: Object.keys(properties), properties
})
const optional = <T extends Record<string, unknown>>(properties: T, keys: string[]) => ({
  type: 'object' as const, additionalProperties: false,
  required: Object.keys(properties).filter(key => !keys.includes(key)), properties
})
const failure = optional({
  error: string, errorKey: string,
  total: integer,
  params: optional({ count: { type: 'number' } as const, detail: string }, ['count', 'detail'])
}, ['errorKey', 'params', 'total'])
const sendFailure = { ...failure, properties: { ...failure.properties,
  submission: { ...string, enum: ['not_submitted', 'unknown'], description: 'Só not_submitted permite nova tentativa com outra chave sem risco de duplicação.' }
} }
const responses = (success: object, status = 200) => ({ [status]: success, default: failure })

const sessionHeaders = { type: 'object', properties: {
  'X-WhatsApp-Session': { ...string, description: 'sessionId de /api/status. Se indicado, a sessão tem de coincidir ou o pedido falha com 409.' }
} }
const requiredSessionHeaders = object({
  'X-WhatsApp-Session': { ...string, description: 'sessionId atual de /api/status.' }
})
const sendHeaders = { type: 'object', properties: {
  ...sessionHeaders.properties,
  'Idempotency-Key': { ...string, pattern: '^[!-~]{1,128}$', description: 'Chave por conta. Utilize a mesma chave para consultar o recibo.' }
} }
const keyOf = (req: FastifyRequest) => req.headers['idempotency-key'] as string | undefined
const accepted = (schema: object) => ({
  202: schema, default: sendFailure,
  404: { ...sendFailure, description: 'Modelo, canal ou destinatário inexistente.' },
  409: { ...sendFailure, description: 'Destinatário bloqueado (recipientBlocked, not_submitted) ou conflito de sessão, chave, revisão do modelo ou versão dos destinatários.', headers: {
    'X-Session-Changed': { ...string, description: 'Vale 1 quando a sessão indicada deixou de corresponder à conta.' }
  } },
  429: { ...sendFailure, description: 'Limite de pedidos ou capacidade.', headers: {
    'Retry-After': { type: 'integer', description: 'Espera em segundos.' }
  } },
  502: { ...sendFailure, description: 'Falha externa. Verifique a conversa.' },
  503: { ...sendFailure, description: 'Armazenamento, ligação ou circuito indisponível.' },
  504: { ...sendFailure, description: 'Prazo esgotado. O resultado pode ser incerto.' }
})
const sendRoutes = new Set(['/api/messages/send', '/api/messages/async', '/api/messages/batch', '/api/channels/:id/send'])
const factoryResetPath = '/auth/factory-reset'
const clearStoragePath = '/auth/storage/clear'
const isReset = (path?: string) => path === factoryResetPath || path === clearStoragePath
const chatAvatarRoute = '/api/chat/conversations/:jid/avatar'
function quota(req: FastifyRequest) {
  const path = req.routeOptions.url ?? ''
  if (req.method === 'POST' && path === '/auth/session') return 'panelLogin'
  if (req.method === 'POST' && sendRoutes.has(path)) return 'ipSends'
  if (path === '/api/logout' || isReset(path)) return 'logout'
  if (path === '/api/groups') return 'groups'
  if (['PUT', 'DELETE'].includes(req.method) || (req.method === 'POST' && ['/api/channels', '/api/templates', '/api/templates/:id/duplicate', '/api/placeholders'].includes(path))) return 'admin'
  return 'queries'
}

const destination = {
  type: 'string', description: 'Número internacional sem + ou identificador do grupo',
  pattern: '^(?:[1-9][0-9]{7,14}|[0-9]{5,20}(?:-[0-9]{5,15})?@g[.]us)$',
  examples: ['351912345678']
}
const message = { type: 'string', pattern: visibleText, examples: ['Olá!'],
  description: 'Texto Unicode visível sem NUL. Máximo de 4096 pontos de código após substituição.' }
const image = { ...string, description: 'Uma imagem até 5 MiB e 25 megapíxeis em Base64. Use o prefixo `data:image/jpeg;base64,`, `data:image/png;base64,` ou `data:image/webp;base64,`. Formato ou dimensões inválidos devolvem 400. Tamanho excessivo devolve 413.' }
const timestamp = { type: 'integer', format: 'int64', description: 'Instante Unix em milissegundos.' } as const
const nullableString = { ...string, nullable: true }
const arrayOf = <T extends object>(items: T) => ({ type: 'array' as const, items })
const connectionStatus = object({
  status: { ...string, enum: ['connecting', 'connected', 'disconnected', 'reconnecting'] },
  paired: boolean, qrAvailable: boolean,
  sessionId: { ...nullableString, description: 'Identificador opaco da associação. Mantém-se durante a reconexão.' }
})
const chatJid = { ...string, description: 'Identificador WhatsApp de GET /api/chat/conversations, por exemplo 351912345678@s.whatsapp.net ou 12345@g.us.' }
const chatId = { ...string, maxLength: 200, description: 'ID da mensagem na conversa.' }
const chatParams = object({ jid: chatJid })
const chatMessageParams = object({ jid: chatJid, id: chatId })
const chatMessageType = { ...string, enum: ['text', 'image', 'video', 'audio', 'sticker', 'document', 'location', 'contact', 'unsupported'] }
const chatConversation = optional({
  jid: chatJid, kind: { ...string, enum: ['person', 'group'] }, name: string,
  lastAt: timestamp, lastText: string, lastType: chatMessageType, lastFromMe: boolean,
  unread: { ...integer, description: 'Mensagens por ler, sem contar a marca manual.' },
  manualUnread: boolean, pinnedAt: { ...timestamp, description: 'Instante da fixação em milissegundos ou zero se não estiver fixada.' },
  favoriteId: { ...string, description: 'Telefone ou identificador de grupo para /api/favorites, quando disponível.' },
  archived: boolean, fallbackName: boolean,
  canSend: { ...boolean, description: 'Indica se os bloqueios locais permitem o envio para a conversa.' }
}, ['fallbackName', 'favoriteId'])
const chatMessage = optional({
  id: chatId, chatJid, fromMe: boolean, sender: nullableString, senderName: nullableString,
  timestamp, type: chatMessageType, text: string, displayText: nullableString,
  mentions: arrayOf(object({ jid: chatJid, label: string, phone: nullableString,
    start: integer, end: integer })),
  status: { ...integer, description: 'Estado numérico do WhatsApp (por exemplo, 2 aceite pelo servidor, 3 entregue, 4 lida, 5 reproduzida).' },
  quotedId: nullableString, quotedText: nullableString, quotedType: { ...chatMessageType, nullable: true, enum: [...chatMessageType.enum, null] },
  mediaMime: nullableString, mediaName: nullableString, mediaStatus: nullableString,
  deleted: boolean, hidden: boolean, edited: boolean, forwarded: boolean, starred: boolean,
  reactions: arrayOf(string), myReaction: string, canForward: boolean, canModify: boolean, canDeleteForEveryone: boolean,
  allRead: { ...boolean, description: 'Quando incluído no histórico de grupo, indica se todos os outros membros leram a mensagem.' }
}, ['allRead'])
const webhookPath = '/api/chat/webhook'
const webhookQueuePath = webhookPath + '/queue'
const webhookQueuePage = '/settings/webhook-queue'
const panelPages = ['/', '/settings', webhookQueuePage, '/compose', '/templates', '/placeholders', '/chat']
const signedOutCookie = 'whatsapp-panel-reauth'
const signedOutMarker = (req: FastifyRequest) => req.headers.cookie?.split(';')
  .map(value => value.trim()).find(value => value.startsWith(signedOutCookie + '='))?.slice(signedOutCookie.length + 1)
const panelCookie = (req: FastifyRequest, marker?: string) =>
  signedOutCookie + '=' + (marker ?? '; Max-Age=0') + '; Path=/; HttpOnly; SameSite=Lax' +
  (req.protocol === 'https' ? '; Secure' : '')
const webhookId = { ...string, format: 'uuid', description: 'ID devolvido pela API. Omita-o para criar uma entrada.' }
const webhookHeaderName = { ...string, minLength: 1, maxLength: webhookMaxHeaderName }
const webhookSecret = { ...string, minLength: 1, maxLength: webhookMaxSecret, writeOnly: true,
  description: 'Obrigatório ao criar a entrada ou mudar de origem. Numa entrada existente, omita para manter o valor guardado.' }
const webhookEntry = { id: webhookId, enabled: boolean }
const webhookType = (type: typeof webhookAuthTypes[number]) => ({ ...string, enum: [type] })
const webhookDelivery = <C extends object, H extends object>(credentials: C, headers: H) => object({
  enabledTypes: { ...arrayOf({ ...string, enum: webhookAuthTypes }), uniqueItems: true, description: 'Tipos de credencial ativos. Desativar um tipo preserva as suas entradas.' },
  credentials: { ...arrayOf(credentials), maxItems: webhookMaxEntries },
  headers: { ...arrayOf(headers), maxItems: webhookMaxEntries }
})
const webhookSettings = optional({
  enabled: boolean,
  url: { ...string, maxLength: webhookMaxUrl, examples: ['https://integracao.example.com/webhooks/whatsapp?origem=chat'],
    description: 'URL HTTPS público ou origem autorizada no servidor. Pode incluir caminho e parâmetros fixos. Use uma cadeia vazia para limpar o URL com o webhook desativado.' },
  delivery: { ...webhookDelivery({ oneOf: [
    optional({ ...webhookEntry, type: webhookType('apiKey'), name: webhookHeaderName, value: webhookSecret }, ['id', 'value']),
    optional({ ...webhookEntry, type: webhookType('basic'), username: webhookSecret, value: webhookSecret }, ['id', 'username', 'value'])
  ] }, optional({ ...webhookEntry, name: webhookHeaderName, value: webhookSecret }, ['id', 'value'])),
  description: 'Omitir preserva a configuração. Quando presente, as listas substituem as anteriores. Retirar uma entrada elimina-a.' }
}, ['delivery'])
const webhookDeliveryError = {
  status: { ...integer, nullable: true },
  error: { ...nullableString, enum: ['network', 'timeout', 'destination', 'credentials', null] }
}
const webhookStatus = optional({
  enabled: webhookSettings.properties.enabled, url: webhookSettings.properties.url,
  delivery: { ...webhookDelivery({ oneOf: [
    object({ ...webhookEntry, type: webhookType('apiKey'), name: webhookHeaderName }),
    object({ ...webhookEntry, type: webhookType('basic') })
  ] }, object({ ...webhookEntry, name: webhookHeaderName })), description: 'Metadados das entradas guardadas.' },
  pending: { ...integer, minimum: 0 },
  lastAttempt: { ...object({
    at: timestamp, result: { ...string, enum: ['delivered', 'failed'] },
    ...webhookDeliveryError
  }), nullable: true }
}, ['delivery'])
const webhookEventId = { ...string, format: 'uuid', description: 'ID estável do evento, usado também no cabeçalho Idempotency-Key.' }
const webhookQueueItem = object({
  id: webhookEventId, messageType: chatMessageType,
  state: { ...string, enum: ['ready', 'waiting', 'in_flight'] },
  attempts: { ...integer, minimum: 0, description: 'Número de tentativas concluídas enquanto a entrega está pendente.' },
  nextAttemptAt: { ...timestamp, nullable: true, description: 'Instante em que a próxima tentativa fica elegível. Null enquanto o pedido está em curso.' },
  lastError: { ...object(webhookDeliveryError), nullable: true, description: 'Última falha da entrega, quando disponível.' }
})
const webhookQueueResult = object({
  total: { ...integer, minimum: 0 },
  items: arrayOf(webhookQueueItem),
  next: { ...nullableString, description: 'Cursor para a página seguinte, ou null no fim.' }
})
const webhookEvent = object({
  type: { ...string, enum: ['chat.message.received'] }, id: webhookEventId,
  message: object({ id: chatId, chatJid, sender: nullableString, timestamp, type: chatMessageType,
    text: { ...string, description: 'Texto ou legenda. Vazio quando indisponível.' }, mediaMime: nullableString, mediaName: nullableString })
})
const chatKey = { ...string, pattern: '^[!-~]{1,128}$', examples: ['tentativa-exemplo-01'],
  description: 'Chave por conta. Reutilize a mesma chave e os mesmos dados ao repetir uma tentativa. Use uma nova chave para um novo envio.' }
const chatText = { ...string, description: 'Até 4096 unidades UTF-16, sem NUL. Exige texto visível sem imagem. Com imagem, serve de legenda opcional.' }
const chatReplyTo = { ...chatId, description: 'ID de uma mensagem disponível na mesma conversa para citar.' }
const chatSendBody = {
  description: 'Envie texto ou uma imagem com legenda opcional. Inclua replyTo para citar uma mensagem.',
  oneOf: [
    { title: 'Texto', ...optional({ text: chatText, key: chatKey, replyTo: chatReplyTo }, ['replyTo']) },
    { title: 'Imagem', ...optional({ image, text: chatText, key: chatKey, replyTo: chatReplyTo }, ['text', 'replyTo']) }
  ]
}
const chatAction = (action: string) => ({ ...string, enum: [action] })
const chatActionBody = {
  oneOf: [
    { title: 'Reagir', ...object({ action: chatAction('react'), text: { ...string, description: 'Um emoji. Use texto vazio para retirar a sua reação.' } }) },
    { title: 'Marcar como favorita', ...object({ action: chatAction('star'), starred: boolean }) },
    { title: 'Encaminhar', ...object({ action: chatAction('forward'), to: chatJid, key: chatKey }) },
    { title: 'Apagar', ...optional({ action: chatAction('delete'), scope: { ...string, enum: ['me', 'everyone'], description: 'Omitir equivale a me.' } }, ['scope']) }
  ]
}
const chatTypingBody = optional({ typing: { ...boolean, default: false } }, ['typing'])
const chatMentionQuery = {
  chat: { ...chatJid, description: 'JID da conversa onde aparece a menção. Forneça em conjunto com message.' },
  message: { ...chatId, description: 'ID da mensagem que contém a menção. Forneça em conjunto com chat.' }
}
const chatMention = optional(chatMentionQuery, ['chat', 'message'])
const chatMemberGroup = { ...chatJid, description: 'JID do grupo para verificar a pertença do contacto. Para uma menção, use chat e message.' }
const chatReceipt = arrayOf(object({ jid: chatJid, name: string, timestamp: { ...timestamp, nullable: true } }))
const chatBusiness = optional({
  description: string, category: string, website: arrayOf(string), email: string, address: string,
  hours: { type: 'object', description: 'Horário comercial fornecido pelo WhatsApp.' }
}, ['description', 'category', 'website', 'email', 'address', 'hours'])
const chatProfile = optional({
  about: string, business: { ...chatBusiness, nullable: true }, lastMessageAt: { ...timestamp, nullable: true },
  jid: chatJid,
  members: { ...arrayOf(object({ jid: nullableString, name: nullableString, phone: nullableString,
    self: boolean, admin: boolean })), nullable: true }
}, ['jid', 'members'])
const chatSchemas = { ChatConversation: chatConversation, ChatMessage: chatMessage, ChatError: sendFailure }
const chatSchema = (name: keyof typeof chatSchemas) => ({ $ref: '#/components/schemas/' + name })
const chatError = (description: string) => ({
  description, content: { 'application/json': { schema: chatSchema('ChatError') } }
})
const chatConflict = { ...chatError('A sessão mudou ou a operação entra em conflito com o estado atual.'),
  headers: { 'X-Session-Changed': { ...string, description: 'Vale 1 quando a sessão indicada mudou.' } } }
const chatResponses = (success: object, status = 200) => ({
  [status]: success, default: chatError('Falha no pedido. Consulte o campo error.'),
  401: chatError('Chave de API ausente ou inválida.'), 409: chatConflict
})
const chatSendResponses = (status: number) => ({
  ...chatResponses(chatSchema('ChatMessage'), status),
  502: chatError('Falha externa. Se o resultado for incerto, verifique a conversa antes de tentar novamente.')
})
const binaryContent = (...types: string[]) => Object.fromEntries(types.map(type => [type, { schema: { ...string, format: 'binary' } }]))
const chatNotFound = chatError('Recurso indisponível para esta conta.')

function chatRoute(schema: FastifySchema, bodyLimitWithoutImages?: number) {
  return {
    schema: hidden,
    config: {
      bodyLimitWithoutImages,
      // O contrato de Conversas é apenas documental. Os handlers mantêm a validação e as respostas atuais.
      swaggerTransform: ({ url }: { url: string }) => ({
        url, schema: { tags: ['Conversas'], headers: sessionHeaders, ...schema }
      })
    }
  }
}
const options = {
  image,
  images: { type: 'array', minItems: 1, maxItems: maxImages, items: image,
    description: 'Imagens na ordem de envio. Com duas ou mais, o WhatsApp recebe um álbum e a primeira imagem recebe a legenda opcional.' },
  locale: { type: 'string', enum: locales, description: 'Idioma de preenchimento. Por omissão, pt-PT.' },
  resolvePlaceholders: { ...boolean, description: 'Preencher {nome} e outros placeholders. Por omissão, true com templateId e false com message.' },
  placeholderRevisions: { type: 'object', additionalProperties: { type: 'string' },
    description: 'Revisões dos valores personalizados vistas na última prévia. Se um valor usado tiver mudado, a submissão falha com 409 sem nova admissão.' },
  allowDuplicate: { ...boolean, description: 'Confirma um envio repetido recente quando o alerta de envio repetido está ativo na conta. Sem este campo, a API devolve 409 duplicateSend nessa situação.' },
  timeZone: { ...string, description: 'Fuso horário IANA para o preenchimento. Por omissão, Europe/Lisbon.' }
}
function messageBody(required: Record<string, unknown>, extras: Record<string, unknown>) {
  const keys = Object.keys(extras)
  return {
    ...('image' in extras ? { not: { type: 'object', required: ['image', 'images'] } } : {}),
    description: ('image' in extras ? 'Use message ou templateId para texto ou legenda. Para anexar imagens, escolha apenas um dos campos image ou images.'
      : 'Escolha message ou templateId.') + ' Para conferir a revisão do modelo, inclua templateRevision.',
    oneOf: [
      { title: 'Texto livre', ...optional({ ...required, message, ...extras }, keys) },
      { title: 'Mensagem predefinida', ...optional({
        ...required,
        templateId: { ...string, format: 'uuid', description: 'Id de uma mensagem de GET /api/templates da conta ligada.' },
        templateRevision: { ...string, format: 'uuid', description: 'revision do modelo revisto. Se mudou, a API devolve 409.' },
        ...extras
      }, [...keys, 'templateRevision']) },
      ...('image' in extras ? [{ title: 'Imagens sem legenda', anyOf: [{ type: 'object', required: ['image'] }, { type: 'object', required: ['images'] }], ...optional({
        ...required, ...extras, message: { ...string, maxLength: 0 }
      }, [...keys, 'message']) }] : [])
    ]
  }
}
type Search = { Querystring: { q?: string } }
const search = (description: string) => optional({ q: { ...string, description } }, ['q'])
function filterTargets<T>(items: T[], query: string | undefined, fields: (item: T) => [string, string]) {
  const term = normalize(query?.trim() ?? '')
  if (!term) return items
  const number = term.replace(/[+\s().-]/g, '')
  const numeric = /^\d+$/.test(number)
  const international = numeric && number.startsWith('00') ? number.slice(2) : ''
  return items.filter(item => {
    const [name, id] = fields(item)
    return normalize(name + ' ' + id).includes(term) || (numeric && id.includes(number))
      || (!!international && /^\d+$/.test(id) && id.startsWith(international))
  })
}
const scheduledAt = { type: 'string', description: 'Data e hora no futuro (ISO 8601), por exemplo 2030-01-02T09:00:00Z. Omita o campo para envio imediato. Texto vazio é inválido.' }
type Schedule = { scheduledAt?: string, scheduledAts?: string[] }
const scheduling = {
  scheduledAt,
  scheduledAts: { type: 'array', minItems: 1, items: scheduledAt,
    description: 'Instantes futuros distintos. Não combinar com scheduledAt. Admissão atómica, com recibos por ordem cronológica.' }
}
function parseSchedule({ scheduledAt, scheduledAts }: Schedule) {
  if (!scheduledAts) return parseScheduledAt(scheduledAt)
  const times = scheduledAts.map(value => parseScheduledAt(value)!).sort((a, b) => a - b)
  if (scheduledAt !== undefined || new Set(times).size !== times.length) {
    throw new ApiError(400, 'Data de agendamento inválida.')
  }
  return times
}
const scheduleFormat = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})(?::\d{2}(?:\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?$/i
function parseScheduledAt(value?: string) {
  if (value === undefined) return undefined
  const parts = scheduleFormat.exec(value)
  const ms = Date.parse(value)
  if (!parts || !Number.isFinite(ms)) throw new ApiError(400, 'Data de agendamento inválida.')
  // Date.parse aceita dias inexistentes, 24:00 e avança horas locais na mudança de horário.
  const [, date, hour, minute, zone] = parts
  const hours = Number(hour)
  const minutes = Number(minute)
  if (hours > 23 || minutes > 59) throw new ApiError(400, 'Data de agendamento inválida.')
  const local = new Date(ms)
  if (new Date(date).getUTCDate() !== Number(date.slice(-2)) ||
      (!zone && (local.getHours() !== hours || local.getMinutes() !== minutes))) {
    throw new ApiError(400, 'Data de agendamento inválida.')
  }
  return ms
}

// Normalizar só a cópia publicada. O Fastify valida com JSON Schema e
// expressões Unicode, incluindo os ramos aninhados de oneOf.
function normalizeOpenApi30(node: unknown) {
  if (!node || typeof node !== 'object') return
  const schema = node as Record<string, unknown>
  if (Array.isArray(schema.required) && !schema.required.length) delete schema.required
  if (schema.type === 'string') {
    if (Array.isArray(schema.examples) && schema.examples.length === 1) {
      schema.example = schema.examples[0]
      delete schema.examples
    }
    if (schema.pattern === visibleText) {
      // Os importadores sem a opção Unicode não reconhecem as classes \p{…}.
      schema['x-pattern-unicode'] = visibleText
      schema.pattern = String.raw`^(?![\s\S]*\u0000)[\s\S]*[^\s\u2800]`
      schema.description ??= 'Texto Unicode visível sem NUL.'
    }
  }
  for (const child of Object.values(schema)) normalizeOpenApi30(child)
}

export async function buildApp(wa: WhatsApp, token: string, channelsPath = ':memory:', config = settings(), logging = false, chatPath = ':memory:', saveApiToken?: SaveApiToken) {
  if (!new RegExp(apiTokenPattern).test(token)) {
    throw new Error('API_TOKEN inválido. Configure .env conforme .env.example.')
  }
  const installation = await retryBusy(() => new Installation(channelsPath, chatPath, wa.dbPath, config.imageCacheDirectory))
  try {
    const services = await openServices(wa, token, installation, config)
    try {
      return await configureApp(wa, token, installation, services, config, logging, saveApiToken)
    } catch (error) {
      services.close()
      throw error
    }
  } catch (error) {
    installation.close()
    throw error
  }
}

async function openServices(wa: WhatsApp, token: string, storage: Installation, config: ReturnType<typeof settings>, retainedAuth?: PanelAuth) {
  const channels = await retryBusy(() => new Channels(wa, storage.channels, config, storage.channelsLock))
  let chat: ChatService | undefined
  const close = () => {
    try { chat?.close() } finally { channels.close() }
  }
  try {
    chat = await retryBusy(() => new ChatService(wa, storage.chat, channels.queue.blocks, undefined,
      config.chatWebhookAllowedOrigins, storage.chatLock))
    retainedAuth?.rebind(channels.panelCredentials)
    const panelAuth = retainedAuth ?? new PanelAuth(channels.panelCredentials, token, config.uiAuthRecovery)
    return { channels, chat, queue: channels.queue, panelAuth, close }
  } catch (error) {
    close()
    throw error
  }
}

async function configureApp(wa: WhatsApp, token: string, storage: Installation,
    services: Awaited<ReturnType<typeof openServices>>, config: ReturnType<typeof settings>, logging: boolean, saveApiToken?: SaveApiToken) {
  let { channels, chat, queue, panelAuth } = services
  const app = Fastify({
    logger: logging, logController: new Fastify.LogController({ disableRequestLogging: true }),
    requestIdHeader: false, bodyLimit,
    requestTimeout: 25000, connectionTimeout: 30000, keepAliveTimeout: 5000,
    ajv: { customOptions: { coerceTypes: false, removeAdditional: false } }
  })
  const parseJson = app.getDefaultJsonParser('error', 'error')
  const selectionBodyLimit = bodyLimit + config.batchSize * recipientJsonBytes
  app.removeContentTypeParser('application/json')
  app.addContentTypeParser('application/json', { parseAs: 'buffer' }, (request, body, done) => {
    if (typeof body !== 'string' && !isUtf8(body)) return done(new ApiError(400, 'UTF-8 inválido.'))
    const limit = request.routeOptions.config.bodyLimitWithoutImages
    const bytes = body.length
    if (limit === undefined || bytes <= limit) return parseJson(request, body.toString(), done)
    parseJson(request, body.toString(), (error, value) => {
      // Nas rotas com anexos, excluir apenas os valores Base64 do limite JSON.
      let imageBytes = typeof value?.image === 'string' ? value.image.length : 0
      if (Array.isArray(value?.images)) {
        for (const url of value.images) if (typeof url === 'string') imageBytes += url.length
      }
      if (!error && bytes - imageBytes > limit) {
        return done(new ApiError(413, 'Pedido inválido. Verifique o formato e os limites em /docs.'))
      }
      done(error, value)
    })
  })
  let resetting: Promise<void> | undefined
  let failed = false
  let generation = new WeakSet<FastifyRequest>()
  let active = 0
  let drained: (() => void) | undefined
  const unavailable = () => new ApiError(503, 'Servidor indisponível.')
  // Bloquear também pedidos cujo corpo ainda estava a chegar e aguardar os
  // handlers em curso, mesmo se o cliente já tiver fechado a ligação.
  app.addHook('onRoute', route => {
    const handler = route.handler
    route.handler = async function (request, reply) {
      if (!generation.has(request)) throw unavailable()
      if (isReset(request.routeOptions.url)) return handler.call(this, request, reply)
      active++
      try { return await handler.call(this, request, reply) }
      finally { if (--active === 0) drained?.() }
    }
  })
  app.addHook('onRequest', async (request, reply) => {
    reply.header('Cache-Control', 'no-store')
    reply.header('X-Content-Type-Options', 'nosniff')
    reply.header('Vary', 'Sec-Fetch-Site')
    reply.header('Cross-Origin-Resource-Policy', 'same-origin')
    reply.header('X-Frame-Options', 'DENY')
    reply.header('Referrer-Policy', 'no-referrer')
    reply.header('Content-Security-Policy', "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; object-src 'none'")
    if (failed || resetting) {
      if (resetting && isReset(request.routeOptions.url)) throw new ApiError(409, 'Desconexão em curso.')
      throw unavailable()
    }
    // O painel é servido na mesma origem. Clientes REST podem omitir Fetch Metadata.
    const site = request.headers['sec-fetch-site']
    const consumesMedia = request.method === 'GET' && request.routeOptions.url === '/api/chat/media'
    if ((site === 'cross-site' || site === 'same-site') && (consumesMedia || !['GET', 'HEAD', 'OPTIONS'].includes(request.method))) {
      throw new ApiError(403, 'Pedido inválido.')
    }
    generation.add(request)
  })
  let metrics = new Metrics()
  app.addHook('onResponse', async (req, reply) => {
    const status = reply.statusCode
    const category = ({ 401: 'auth', 403: 'permission', 409: 'conflict', 429: 'limit',
      502: 'external', 503: 'unavailable', 504: 'timeout' } as Record<number, string>)[status]
    metrics.observe(reply.elapsedTime, status)
    req.log.info({ route: req.routeOptions.url, durationMs: reply.elapsedTime, status,
      category: category ?? (status >= 400 ? 'request' : 'success') }, 'http')
  })
  const hasSignedOutCookie = (req: FastifyRequest) => panelAuth.hasSignedOutMarker(signedOutMarker(req))
  const getPanelSession = (req: FastifyRequest) =>
    hasSignedOutCookie(req) ? undefined : panelAuth.session(req.headers.authorization)
  const usesPanelAuth = (req: FastifyRequest) => /^Panel /i.test(req.headers.authorization ?? '')
  // Uma chave antiga pode voltar a ser configurada. O pedido continua vinculado
  // à autorização que existia quando chegaram os cabeçalhos.
  const accessByRequest = new WeakMap<FastifyRequest, AbortSignal>()
  const currentAccess = (req: FastifyRequest) => usesPanelAuth(req)
    ? getPanelSession(req) : panelAuth.restSession(req.headers['x-api-key'])
  const requireCurrentAccess = (req: FastifyRequest) => {
    const access = accessByRequest.get(req)
    if (access && !access.aborted && access === currentAccess(req)) return access
    if (usesPanelAuth(req)) throw invalidPanelSession()
    throw new ApiError(401, 'Chave de API ausente ou inválida.')
  }
  const allowsDocsLogin = (req: FastifyRequest) => req.routeOptions.url === '/docs' &&
    (panelAuth.isOpen() || panelAuth.requiresBasicGate() || hasSignedOutCookie(req))
  const isBasicAttempt = (req: FastifyRequest) => panelAuth.requiresBasicGate() && !hasSignedOutCookie(req) &&
    (req.method === 'GET' || req.method === 'HEAD') && /^Basic /i.test(req.headers.authorization ?? '') &&
    (req.routeOptions.url === '/docs' || panelPages.includes(req.routeOptions.url ?? ''))
  await app.register(rateLimit, {
    global: false, max: req => config[isBasicAttempt(req) ? 'panelLogin' : quota(req)], timeWindow: '1 minute',
    keyGenerator: req => {
      const bucket = isBasicAttempt(req) ? 'panelBasic'
        : req.routeOptions.url === chatAvatarRoute ? 'avatars'
        : isReset(req.routeOptions.url) ? 'factoryReset' : quota(req)
      return bucket + ':' + rateLimit.normalizeIP(req.ip)
    },
    allowList: req => req.routeOptions.config.rateLimit === false
  })
  app.addHook('onRequest', app.rateLimit())
  await app.register(swagger, {
    transform: ({ schema, url }) => ({
      schema: url.startsWith('/api/') && !schema.headers ? { ...schema, headers: sessionHeaders } : schema, url
    }),
    transformObject: document => {
      if (!('openapiObject' in document)) return document.swaggerObject
      const openapiObject = structuredClone(document.openapiObject)
      const operation = openapiObject.paths?.[webhookPath]?.put
      if (operation) operation.callbacks = {
        chatMessageReceived: { '{$request.body#/url}': { post: {
          summary: 'Entregar uma nova mensagem recebida por POST',
          description: 'Inclui os cabeçalhos das credenciais e das entradas personalizadas ativas na conta.',
          security: [],
          parameters: [{ name: 'Idempotency-Key', in: 'header', required: true, schema: webhookEventId }],
          requestBody: { required: true, content: { 'application/json': { schema: webhookEvent } } },
          responses: {
            '2XX': { description: 'Entrega concluída.' },
            '408': { description: 'Tempo de espera do destino. Será feita uma nova tentativa.' },
            '429': { description: 'Limite do destino. Será feita uma nova tentativa.' },
            '5XX': { description: 'Falha temporária do destino. Será feita uma nova tentativa.' },
            default: { description: 'Entrega terminada. Os redirecionamentos são recusados.' }
          }
        } } }
      }
      const typing = (openapiObject.paths as Record<string, any> | undefined)?.['/api/chat/conversations/{jid}/typing']?.post as
        { requestBody?: { required?: boolean } } | undefined
      if (typing?.requestBody) typing.requestBody.required = false
      normalizeOpenApi30(openapiObject)
      return openapiObject
    },
    openapi: {
      info: { title: 'WhatsApp API', version: '1.0.0',
        description: 'Uma conta local. O identificador de envio não confirma a entrega.\n\nCopyright (c) 2026 https://github.com/danielgarciabsb' },
      components: { securitySchemes: { apiKeyAuth: { type: 'apiKey', in: 'header', name: 'X-API-Key' } }, schemas: chatSchemas },
      security: [{ apiKeyAuth: [] }]
    }
  })
  app.setErrorHandler((error: Error & { statusCode?: number, code?: string }, request, reply) => {
    if (error instanceof ApiError) {
      if (error.retryAfter) reply.header('Retry-After', error.retryAfter)
      if (error.sessionChanged) reply.header('X-Session-Changed', '1')
      const details = error.errorKey ? { error: error.message, errorKey: error.errorKey } : failureDetails(error.message)
      return reply.code(error.statusCode).send({ ...details, ...(error.total !== undefined ? { total: error.total } : {}), submission: error.submission })
    }
    if (isStorageError(error)) {
      queue.storageFailures++
      return reply.code(503).send(failureDetails('Armazenamento indisponível.'))
    }
    switch (error.statusCode) {
      case 400: case 413: case 415:
        return reply.code(error.statusCode).send(failureDetails('Pedido inválido. Verifique o formato e os limites em /docs.'))
      case 429:
        return reply.code(429).send(failureDetails('Limite de pedidos atingido.'))
      default: {
        const context = { reqId: request.id, route: request.routeOptions.url, method: request.method }
        if (logging) request.log.error(context, 'Erro interno inesperado.')
        else console.error('Erro interno inesperado.', context)
        return reply.code(500).send(failureDetails(catalogs[fallback].ui.couldNotCompleteTheRequest))
      }
    }
  })
  app.setNotFoundHandler((_, reply) => reply.code(404).send(failureDetails('Rota inexistente.')))

  // Uma espera pelo SQLite pode atravessar uma mudança de associação.
  const write = async <T>(req: FastifyRequest, work: () => T) => {
    const { sessionId } = wa.account()
    const { value } = await retryBusy(() => {
      requireCurrentAccess(req)
      if (sessionId !== wa.account().sessionId) {
        const error = new ApiError(409, 'A sessão mudou.')
        error.sessionChanged = true
        throw error
      }
      return { value: work() }
    })
    return value
  }
  let ready = false
  app.addHook('onReady', async () => { ready = true })
  const health = (summary: string) => ({ config: { rateLimit: false as const }, schema: {
    summary, security: [], response: responses(object({ ok: boolean }))
  } })
  app.get('/health/live', health('Verificar o processo'), async () => ({ ok: true }))
  app.get('/health/ready', health('Verificar a escrita na fila, na sessão e nas conversas SQLite'), async (_, reply) => {
    if (!ready || !queue.ready()) return reply.code(503).send(failureDetails('Servidor indisponível.'))
    chat.ready()
    return { ok: true }
  })
  const streams = new Set<import('node:http').ServerResponse>()
  function closeStreams() {
    for (const stream of streams) { try { stream.end() } catch {} }
    streams.clear()
  }
  let servicesClosed = false
  function closeServices() {
    if (servicesClosed) return
    servicesClosed = true
    services.close()
  }
  app.addHook('preClose', async () => {
    ready = false
    await resetting?.catch(() => {})
    if (!servicesClosed) await queue.drain()
    panelAuth.close()
    closeStreams()
  })
  app.addHook('onClose', async () => {
    try { closeServices() } finally { storage.close() }
  })

  async function resetInstallation(mode: ResetMode) {
    storage.beginReset(mode)
    generation = new WeakSet()
    try {
      if (mode === 'factory') panelAuth.close()
      closeStreams()
      queue.stop()
      chat.suspend()
      const idle = active ? new Promise<void>(resolve => { drained = resolve }) : Promise.resolve()
      await Promise.all([idle, wa.stop?.(mode === 'factory')])
      drained = undefined
      closeServices()
      storage.erase(mode)
      services = await openServices(wa, token, storage, config, mode === 'storage' ? panelAuth : undefined)
      servicesClosed = false
      ;({ channels, chat, queue, panelAuth } = services)
      metrics = new Metrics()
      await wa.start?.()
    } catch (error) {
      // Nunca reabrir os serviços antigos após uma remoção parcial.
      failed = true
      throw error
    }
  }
  const login = asset('index.html').toString('utf8')
  const panel = asset('panel.html')
  const guide = asset('guide.html')
  const phoneLib = readFileSync(require.resolve('libphonenumber-js').replace(/index\.cjs$/, 'bundle/libphonenumber-js.min.js'))
  const languages = Object.fromEntries(locales.map(code => {
    const { guide, ...language } = catalogs[code]
    return [code, { ...language, automatic: automaticFor(code) }]
  }))
  const assets = [
    ['/favicon.svg', 'image/svg+xml', asset('favicon.svg')],
    ['/style.css', css, asset('style.css')],
    ['/catalogs.js', js, Buffer.from('window.catalogs = ' + JSON.stringify(languages))],
    ['/i18n.js', js, asset('i18n.js')],
    ['/theme.js', js, asset('theme.js')],
    ['/app.js', js, asset('app.js')],
    ['/chat.js', js, asset('chat.js')],
    ['/chat.css', css, asset('chat.css')],
    ['/library.js', js, asset('library.js')],
    ['/temporal.js', js, readFileSync(require.resolve('@js-temporal/polyfill').replace(/index\.cjs$/, 'index.umd.js'))],
    ['/timezone.js', js, asset('timezone.js')],
    ['/datepicker.js', js, asset('datepicker.js')],
    ['/emojis.js', js, asset('emojis.js')],
    ['/phone-lib.js', js, phoneLib],
    ['/phone.svg', 'image/svg+xml', asset('phone.svg')],
    ['/swagger.css', css, readFileSync(require.resolve('swagger-ui-dist/swagger-ui.css'))],
    ['/swagger.js', js, readFileSync(require.resolve('swagger-ui-dist/swagger-ui-bundle.js'))]
  ] as const
  for (const [url, type, content] of assets) {
    app.get(url, { schema: hidden }, async (_, reply) => reply.type(type).send(content))
  }
  for (const code of locales) {
    const file = new URL('../public/emoji/' + code + '.json', import.meta.url)
    if (existsSync(file)) {
      const keywords = readFileSync(file)
      app.get('/emoji/' + code + '.json', { schema: hidden }, async (_, reply) => reply.type('application/json').send(keywords))
    }
  }
  const serveLogin = async (req: FastifyRequest, reply: FastifyReply) => {
    if (!panelAuth.requiresBasicGate() || hasSignedOutCookie(req)) return reply.type(html).send(login)
    const entry = await panelAuth.admitLoginPage(req.headers.authorization)
    if (!entry) {
      return reply.code(401).header('WWW-Authenticate', 'Basic realm="WhatsApp API", charset="UTF-8"')
        .type('text/plain; charset=utf-8').send('Autenticação Basic Auth necessária.')
    }
    return reply.type(html).send(login.replace('<!-- panel-entry -->', `<meta name="panel-entry" content="${entry}">`))
  }
  for (const url of panelPages) {
    app.get(url, { schema: hidden }, serveLogin)
  }

  const requirePanel = async (request: FastifyRequest) => {
    if (!getPanelSession(request)) throw invalidPanelSession()
  }
  const credentialField = { ...string, maxLength: credentialLimit }
  const credential = optional({ enabled: boolean, secret: credentialField }, ['secret'])
  const basicCredential = optional({ ...credential.properties, username: credentialField }, ['secret', 'username'])
  function resetHeader(reply: FastifyReply) {
    const id = storage.resetId
    if (id) reply.header(id.startsWith('storage:') ? 'X-Storage-Clear' : 'X-Factory-Reset', id)
  }
  app.get('/auth/methods', { schema: hidden }, async (req, reply) => {
    resetHeader(reply)
    return { methods: panelAuth.methods(), ...(hasSignedOutCookie(req) ? { signedOut: true } : {}) }
  })
  for (const path of [factoryResetPath, clearStoragePath]) {
    app.post<{ Body: { apiToken: string } }>(path, {
      schema: { ...hidden, body: object({ apiToken: credentialField }) }, onRequest: requirePanel
    }, async (req, reply) => {
      await requirePanel(req)
      if (!panelAuth.restAuthorized(req.body.apiToken)) throw new ApiError(403, 'Chave de API ausente ou inválida.')
      if (resetting) throw new ApiError(409, 'Desconexão em curso.')
      const mode = path === factoryResetPath ? 'factory' : 'storage'
      resetting = resetInstallation(mode)
      try { await resetting }
      finally { resetting = undefined }
      if (mode === 'factory') reply.header('Set-Cookie', panelCookie(req))
      resetHeader(reply)
      return reply.code(204).send()
    })
  }
  app.post('/auth/session', { schema: hidden }, async (req, reply) => {
    const signedOut = hasSignedOutCookie(req)
    const session = await panelAuth.login(req.headers, signedOut)
    if (signedOut) reply.header('Set-Cookie', panelCookie(req))
    return session
  })
  app.delete('/auth/session', { schema: hidden, config: { rateLimit: false } }, async (req, reply) => {
    const marker = panelAuth.logout(req.headers.authorization)
    reply.header('Set-Cookie', panelCookie(req, marker))
    return reply.code(204).send()
  })
  app.get('/auth/settings', { schema: hidden, onRequest: requirePanel }, async (req, reply) => {
    if (panelAuth.canManageApiToken(req.headers.authorization)) {
      reply.header('X-API-Token-Access', saveApiToken ? 'write' : 'read')
    }
    return panelAuth.status()
  })
  const usage = new StorageUsage({
    channels: storage.channels, chat: storage.chat, session: wa.dbPath, cache: config.imageCacheDirectory
  })
  app.get('/auth/storage', { schema: hidden, onRequest: requirePanel }, async req => {
    const report = await usage.measure().catch(() => { throw new ApiError(503, 'Armazenamento indisponível.') })
    await requirePanel(req)
    return report
  })
  app.get('/auth/api-token', { schema: hidden, onRequest: requirePanel }, async req => ({
    apiToken: panelAuth.revealApiToken(req.headers.authorization)
  }))
  app.put<{ Body: { apiToken: string } }>('/auth/api-token', {
    schema: { ...hidden, body: object({ apiToken: { ...credentialField, pattern: apiTokenPattern } }) },
    onRequest: requirePanel
  }, async (req, reply) => {
    const save = saveApiToken
    const changed = await panelAuth.rotateApiToken(req.headers.authorization, req.body.apiToken, (previous, next) => {
      if (!generation.has(req)) throw unavailable()
      if (!save) throw new ApiError(409, 'Altere o API_TOKEN na configuração do servidor.')
      try { save(previous, next) }
      catch { throw new ApiError(503, 'Não foi possível guardar o API_TOKEN.') }
      token = next
    })
    if (changed) reply.header('Set-Cookie', panelCookie(req))
    return { changed }
  })
  app.put<{ Body: PanelAuthInput }>('/auth/settings', {
    schema: { ...hidden, body: optional({ apiKey: object({ enabled: boolean }), basic: basicCredential, currentApiToken: credentialField }, ['currentApiToken']) },
    onRequest: requirePanel
  }, async req => ({ changed: await panelAuth.update(req.body, req.headers.authorization) }))

  await app.register(async protectedApp => {
    protectedApp.addHook('onRequest', async (request, reply) => {
      if (allowsDocsLogin(request) && !usesPanelAuth(request)) return
      const access = currentAccess(request)
      if (access) {
        accessByRequest.set(request, access)
        return
      }
      if (usesPanelAuth(request)) throw invalidPanelSession()
      reply.code(401)
      if (request.routeOptions.url === '/docs' && request.headers.accept?.includes('text/html')) {
        return reply.type(html).send(login)
      }
      return reply.send(failureDetails('Chave de API ausente ou inválida.'))
    })
    protectedApp.addHook('preHandler', async (req, reply) => {
      if (usesPanelAuth(req) || !allowsDocsLogin(req)) requireCurrentAccess(req)
      const expected = req.headers['x-whatsapp-session']
      if (expected !== undefined && expected !== wa.getStatus().sessionId) {
        reply.header('X-Session-Changed', '1')
        throw new ApiError(409, 'A sessão mudou. Reveja os destinatários.')
      }
    })
    // Uma operação já submetida pode concluir depois da revogação. Proteger
    // também o conteúdo privado devolvido nas respostas às escritas.
    protectedApp.addHook('preSerialization', async (req, reply, payload) => {
      if (reply.statusCode < 400) requireCurrentAccess(req)
      return payload
    })
    protectedApp.get('/panel', { schema: hidden }, async (_, reply) => reply.type(html).send(panel))
    protectedApp.get('/docs', { schema: hidden }, serveLogin)
    protectedApp.get('/docs/translations', { schema: hidden }, async () =>
      Object.fromEntries(locales.map(locale => [locale, catalogs[locale].guide])))
    protectedApp.get('/docs/guide', { schema: hidden }, async (_, reply) => reply.type(html).send(guide))
    protectedApp.get('/docs/json', { schema: hidden }, async () => app.swagger())
    protectedApp.get('/metrics', { schema: { summary: 'Métricas Prometheus',
      response: { 200: { content: { 'text/plain': { schema: string } } }, default: failure } } }, async (_, reply) =>
      reply.type('text/plain; version=0.0.4; charset=utf-8').send(metrics.render(queue)))
    const count = { type: 'integer' }
    const nullable = { ...string, nullable: true }
    const flag = { type: 'boolean' }
    const progress = { canControl: flag, paused: flag }
    const clock = { ...string, pattern: clockPattern.source }
    const interval = {
      start: { ...clock, description: 'Hora local incluída.' },
      end: { ...clock, description: 'Hora excluída. Se anterior ao início, termina no dia seguinte.' }
    }
    const weekly = {
      enabled: { ...flag, description: 'Quando false, a janela não restringe envios.' },
      days: { type: 'array', uniqueItems: true, minItems: 1, maxItems: 7,
        items: { ...count, minimum: 1, maximum: 7 }, description: '1 = segunda-feira, 7 = domingo. Dia de abertura.' },
      allDay: { ...flag, description: 'Quando true, permite todo o dia selecionado.' },
      timeZone: { ...string, minLength: 1, maxLength: 100, description: 'Fuso IANA, por exemplo Europe/Lisbon.' }
    }
    const single = object({ ...weekly, ...interval })
    const multiple = object({ ...weekly, intervals: { type: 'array', minItems: 1, items: object(interval),
      description: 'Ordenados ao guardar. Podem ser consecutivos. Sobreposições, duplicados e horas iguais devolvem 400.' } })
    const sendWindow = {
      oneOf: [single, multiple],
      description: 'Janela semanal. Use start e end ou intervals. Fora dela, envios síncronos devolvem 429 com Retry-After e envios assíncronos aguardam a próxima abertura sem consumir quota.'
    }
    const limits = {
      sendWindow,
      intervalMs: { ...count, minimum: 1000, maximum: 3600000, description: 'Intervalo mínimo entre submissões, em milissegundos. Predefinição 120000.' },
      hourly: { ...count, minimum: 1, maximum: 100000, description: 'Quota de destinos por hora. Predefinição 20.' },
      daily: { ...count, minimum: 1, maximum: 100000, description: 'Quota de destinos em 24 horas. Predefinição 50.' },
      partialChannelSend: { ...flag, description: 'Excluir membros bloqueados dos envios por canal. Por omissão false, um membro bloqueado impede o envio ao canal.' },
      duplicateAlert: { ...flag, description: 'Pedir confirmação antes de reenviar a mesma mensagem ao mesmo destinatário. Por omissão false.' }
    }
    const controlStatus = responses(object({ ...limits, intervalEnabled: flag,
      scheduleLimit: { ...count, description: 'Máximo de envios por operação, sujeito à quota da conta por minuto.' },
      queueCapacity: { ...count, description: 'Capacidade total da fila em destinos, incluindo todas as ocorrências.' },
      batchLimit: { ...count, description: 'Máximo de destinos por lote ao criar ou editar um canal.' },
      hourlyUsed: { ...count, description: 'Destinos submetidos na última hora.' },
      dailyUsed: { ...count, description: 'Destinos submetidos nas últimas 24 horas.' },
      pending: { ...count, description: 'Destinos não pausados já elegíveis na fila.' },
      waitMs: { ...count, description: 'Espera estimada até à próxima submissão possível, incluindo intervalo, quotas e janela de envio.' },
      restricted: { ...flag, description: 'Conta suspensa para envios.' },
      until: { ...nullable, description: 'Fim do bloqueio indicado pelo WhatsApp, quando conhecido.' } }))
    const controls = '/api/send-controls'
    protectedApp.get(controls, { schema: { summary: 'Limites, consumo e suspensão da conta', response: controlStatus } },
      async () => queue.controls.status(wa.account().owner))
    protectedApp.put<{ Body: Partial<Limits> }>(controls, { schema: { summary: 'Alterar limites da conta', headers: sessionHeaders,
      body: { ...optional(limits, Object.keys(limits)), minProperties: 1, description: 'Os campos omitidos mantêm o valor atual.' },
      response: controlStatus } }, async req => write(req, () => queue.updateLimits(req.body)))
    protectedApp.put<{ Body: { intervalEnabled: boolean } }>(controls + '/interval', { schema: {
      summary: 'Ativar ou desativar o intervalo sem alterar o valor configurado',
      headers: sessionHeaders, body: object({ intervalEnabled: flag }), response: controlStatus
    } }, async req => write(req, () => queue.setIntervalEnabled(req.body.intervalEnabled)))
    protectedApp.put<{ Body: { restricted: boolean } }>(controls + '/hold', { schema: {
      summary: 'Suspender envios e interromper pendentes ou verificar a conta para retomar',
      headers: sessionHeaders, body: object({ restricted: flag }), response: controlStatus
    } }, async req => queue.setHold(req.body.restricted, () => requireCurrentAccess(req)))
    protectedApp.put<{ Params: { sendId: string }, Body: { action: ControlAction } }>('/api/history/:sendId/control', {
      schema: { summary: 'Pausar, retomar ou cancelar os destinos pendentes', headers: sessionHeaders,
        params: object({ sendId: string }), body: object({ action: { ...string, enum: ['pause', 'resume', 'cancel'] } }),
        response: responses(object({ changed: count })) }
    }, async req => write(req, () => queue.control(req.params.sendId, req.body.action)))
    protectedApp.get('/api/queue', { schema: { summary: 'Ocupação e processamento da fila',
      response: responses(object({ pending: count, scheduled: count, pendingReads: count, blocked: count, capacity: count, active: count, oldestSeconds: { type: 'number' },
        state: { ...string, enum: ['paused', 'processing', 'idle'] }, circuit: { ...string, enum: ['closed', 'open', 'half_open'] } }))
    } }, async () => queue.status())
    protectedApp.get('/api/status', {
      schema: {
        summary: 'Consultar ligação',
        response: responses(connectionStatus)
      }
    }, async () => wa.getStatus())
    protectedApp.get('/api/qrcode', {
      schema: {
        summary: 'Obter o QR Code em PNG (data URL) ou null',
        response: responses(object({ qrcode: { type: 'string', nullable: true } }))
      }
    }, async () => wa.qrcode())
    protectedApp.get<Search>('/api/contacts', {
      schema: {
        summary: 'Listar contactos sincronizados com número de telefone',
        querystring: search('Parte do nome ou número, incluindo números formatados.'),
        response: responses({ type: 'array', items: object({ name: string, phone: string }) })
      }
    }, async req => filterTargets(await queue.gateway.shared(wa.account(), 'contacts', () => wa.contacts()),
      req.query.q, person => [person.name, person.phone]))
    protectedApp.get<Search>('/api/groups', {
      schema: {
        summary: 'Listar os grupos da conta',
        querystring: search('Parte do nome ou ID do grupo.'),
        response: responses({ type: 'array', items: object({ id: string, name: string, canSend: boolean }) })
      }
    }, async req => filterTargets(await queue.gateway.shared(wa.account(), 'groups', () => wa.groups()),
      req.query.q, group => [group.name, group.id]))
    const recipientKey = { type: { ...string, enum: ['person', 'group', 'channel'] }, id: string }
    const recipientVariants = [
      { properties: { type: { enum: ['person'] }, id: { ...string, pattern: '^[1-9][0-9]{7,14}$' } } },
      { properties: { type: { enum: ['group'] }, id: { ...string, pattern: '^[0-9]{5,20}(?:-[0-9]{5,15})?@g[.]us$' } } },
      { properties: { type: { enum: ['channel'] }, id: { ...string, format: 'uuid' } } }
    ]
    const blockState = object({ ...recipientKey, blocked: boolean })
    protectedApp.get('/api/blocks', { schema: {
      tags: ['Bloqueados'], summary: 'Listar bloqueios locais da conta', headers: sessionHeaders,
      response: responses({ type: 'array', items: object({ ...recipientKey, name: nullable, blockedAt: { ...string, format: 'date-time' } }) })
    } }, async () => queue.blocks.list(wa.account().owner))
    protectedApp.put<{ Body: BlockChange }>('/api/blocks', { schema: {
      tags: ['Bloqueados'], summary: 'Bloquear ou desbloquear um destinatário nesta conta', headers: sessionHeaders,
      description: 'Os agendamentos futuros mantêm-se pendentes. A fila verifica o bloqueio ao tentar enviar. Desbloquear não repete envios que já falharam.',
      body: { ...blockState, oneOf: recipientVariants }, response: responses(blockState)
    } }, async req => write(req, () => {
      channels.setBlocks([req.body], req.body.blocked)
      chat.blocksChanged()
      return req.body
    }))
    protectedApp.put<{ Body: { recipients: Recipient[], blocked: boolean } }>('/api/blocks/batch', {
      bodyLimit: 1024 * 1024,
      schema: {
        tags: ['Bloqueados'], summary: 'Bloquear ou desbloquear uma seleção numa única transação', headers: sessionHeaders,
        body: object({ blocked: boolean, recipients: { type: 'array', minItems: 1, uniqueItems: true,
          items: { ...object(recipientKey), oneOf: recipientVariants } } }),
        response: responses(object({ blocked: boolean, total: count }))
      }
    }, async req => write(req, () => {
      const { recipients, blocked } = req.body
      channels.setBlocks(recipients, blocked)
      chat.blocksChanged()
      return { blocked, total: recipients.length }
    }))
    const favoriteState = object({ ...recipientKey, favorite: boolean })
    protectedApp.get('/api/favorites', { schema: {
      tags: ['Favoritos'], summary: 'Listar favoritos da conta', headers: sessionHeaders,
      response: responses({ type: 'array', items: object(recipientKey) })
    } }, async () => channels.favorites())
    protectedApp.put<{ Body: Favorite }>('/api/favorites', { schema: {
      tags: ['Favoritos'], summary: 'Adicionar ou remover um favorito da conta', headers: sessionHeaders,
      body: { ...favoriteState, oneOf: recipientVariants },
      response: responses(favoriteState)
    } }, async req => write(req, () => {
      const recipient = channels.setFavorite(req.body)
      chat.favoriteChanged(recipient)
      return recipient
    }))

    const base = '/api/channels'
    const item = base + '/:id'
    const params = object({ id: string })
    const tags = ['Canal']
    const total = { type: 'integer' }
    const recipients = { type: 'array', minItems: 1, uniqueItems: true, items: destination }
    const channelWindow = { oneOf: [{ ...single, nullable: true }, multiple],
      description: 'Restringe a janela global. Omitir na edição conserva o valor. null repõe a herança global.' }
    const fields = { sendWindow: channelWindow, name: { ...string, pattern: message.pattern }, recipients: { ...recipients, maxItems: config.batchSize } }
    const body = optional(fields, ['sendWindow'])
    const revision = { ...string, description: 'Revisão do nome, janela e destinatários. Se indicada, uma alteração concorrente devolve 409.' }
    const conflict = { ...failure, description: 'Revisão desatualizada ou operação pendente.' }
    const channel = { sendWindow: channelWindow, id: string, name: string, total, version: string, revision, createdAt: string, updatedAt: string }
    const detail = responses(object({ ...channel, recipients }))
    const receipt = { sendId: string, status: { type: 'string', enum: ['pending'] }, total, scheduledAt: nullable }
    const receipts = { type: 'array', items: object(receipt) }
    const admission = optional({ ...receipt, receipts }, ['scheduledAt', 'receipts'])
    const { library } = queue
    const hasImage = { ...boolean, description: 'Indica se há imagens, mesmo após a eliminação dos bytes. Sem legenda, message é uma cadeia vazia.' }
    const imageCount = { type: 'integer', minimum: 0, maximum: maxImages, description: 'Número de imagens do envio, mesmo após a eliminação dos bytes.' }
    const submittedMessage = { ...nullable, description: 'Texto entregue ao cliente WhatsApp, ou null antes da submissão ou em registos antigos.' }
    const automaticItem = object({ name: string, description: string, example: string,
      aliases: { type: 'array', items: string, description: 'Nomes reservados deste campo nos restantes idiomas.' } })
    const editRevision = { ...string, description: 'Revisão atual obrigatória para alterar ou excluir.' }
    for (const kind of ['templates', 'placeholders'] as const) {
      const templates = kind === 'templates'
      const tags = [templates ? 'Mensagens predefinidas' : 'Placeholders']
      const label = templates ? 'mensagem predefinida' : 'placeholder'
      const path = '/api/' + kind
      const itemPath = path + '/:id'
      const fields = templates ? { name: { ...string, pattern: visibleText }, message }
        : { name: { ...string, pattern: '^[a-z][a-z0-9_]*$' }, value: { ...string, pattern: visibleText, maxLength: 4096 } }
      const record = object({ ...fields, id: string, revision: editRevision, createdAt: string, updatedAt: string })
      const list = { type: 'array', items: record }
      type Edit = { Params: { id: string }, Body: Entry }
      protectedApp.get<{ Querystring: { q?: string, filterAutomatic?: string, locale?: string } }>(path, { schema: {
        tags, summary: 'Pesquisar ' + tags[0].toLowerCase(),
        querystring: templates ? search('Parte do nome ou texto da mensagem.') : optional({
          q: { ...string, description: 'Nome com ou sem chavetas ou parte do valor personalizado.' },
          locale: options.locale,
          filterAutomatic: { ...string, enum: ['true', 'false'], description: 'Com true, aplicar q também ao nome, descrição e exemplo dos campos automáticos.' }
        }, ['q', 'filterAutomatic', 'locale']),
        response: responses(templates ? list : object({ automatic: { type: 'array', items: automaticItem }, custom: list }))
      } }, async req => {
        const items = library.list(kind, req.query.q)
        if (templates) return items
        const term = normalize(req.query.q?.trim() ?? '')
        const custom = items
        const automatic = automaticFor(req.query.locale, new Set(custom.map(row => String(row.name))))
        const fields = req.query.filterAutomatic === 'true'
          ? automatic.filter(item => normalize('{' + item.name + '} ' + item.aliases.map(alias => '{' + alias + '}').join(' ')
            + ' ' + item.description + ' ' + item.example).includes(term))
          : automatic
        return { automatic: fields, custom: items }
      })
      if (templates) {
        protectedApp.post<Route & { Body: { name?: string, revision?: string } }>(itemPath + '/duplicate', {
          schema: { tags, summary: 'Duplicar uma mensagem predefinida',
            description: 'Envie {} para copiar o texto e acrescentar “ (cópia)” ao nome. A cópia tem ID e revisão próprios.',
            params, body: optional({ name: fields.name, revision: { ...string, description: 'Revisão esperada do original.' } }, ['name', 'revision']),
            response: { ...responses(record, 201), 409: conflict } }
        }, async (req, reply) => reply.code(201).send(await write(req, () => library.duplicate(req.params.id, req.body))))
      }
      protectedApp.post<{ Body: Entry }>(path, { schema: {
        tags, summary: 'Criar ' + label, body: object(fields), response: { ...responses(record, 201), 409: conflict }
      } }, async (req, reply) => reply.code(201).send(await write(req, () => library.save(kind, req.body))))
      protectedApp.get<Route>(itemPath, { schema: {
        tags, summary: 'Consultar ' + label, params, response: responses(record)
      } }, async req => library.get(kind, req.params.id))
      protectedApp.put<Edit>(itemPath, { schema: {
        tags, summary: 'Editar ' + label, params, body: object({ ...fields, revision: editRevision }),
        response: { ...responses(record), 409: conflict }
      } }, async req => write(req, () => library.save(kind, req.body, req.params.id)))
      protectedApp.delete<Route & { Querystring: { revision: string } }>(itemPath, { schema: {
        tags, summary: 'Excluir ' + label, params, querystring: object({ revision: editRevision }),
        response: { ...responses(object({ deleted: boolean })), 409: conflict }
      } }, async req => write(req, () => library.remove(kind, req.params.id, req.query.revision)))
    }

    type Preview = { Body: MessageSource & { to?: string, recipients?: string[], timeZone?: string, locale?: string } }
    protectedApp.post<Preview>('/api/messages/preview', {
      bodyLimit: selectionBodyLimit,
      schema: { summary: 'Pré-visualizar sem enviar. Omita o destino para usar dados de exemplo.',
        description: 'Preenche os placeholders à hora atual. Use um destino do canal ou da seleção para rever o texto individual.',
        body: messageBody({}, {
          to: destination, timeZone: options.timeZone, locale: options.locale,
          recipients: { ...fields.recipients, description: 'Destinos a validar em conjunto com o destino da prévia.' }
        }),
        response: { ...responses(object({ message: string, length: count, placeholderRevisions: { type: 'object', additionalProperties: { type: 'string' } } })), 409: sendFailure } }
    }, async req => {
      const { to, timeZone } = req.body
      const account = wa.account()
      const message = library.text(req.body)
      const targets = new Set(req.body.recipients)
      if (to) targets.add(to)
      queue.blocks.check(account.owner, targets)
      const data = library.snapshot(message, timeZone, [...targets], req.body.locale)
      let name: string | undefined
      const names = automaticReferences(message, data.values)
      if (to && (names.has('nome') || names.has('primeironome'))) {
        if (to.endsWith('@g.us')) {
          const groups = await queue.gateway.shared(account, 'groups', () => wa.groups())
          name = groups.find(group => group.id === to)?.name
          if (!name) throw new ApiError(404, 'Grupo indisponível.')
        } else {
          const contacts = await queue.gateway.shared(account, 'contacts', () => wa.contacts())
          name = contacts.find(person => person.phone === to)?.name
        }
      }
      if (account.signal.aborted || account.sessionId !== wa.account().sessionId) {
        const error = new ApiError(409, 'A sessão mudou.')
        error.sessionChanged = true
        throw error
      }
      requireCurrentAccess(req)
      queue.blocks.check(account.owner, targets)
      const text = resolveMessage(message, data, to ?? '351912345678', to ? name : 'João Silva')
      return { message: text, length: Array.from(text).length, placeholderRevisions: data.revisions ?? {} }
    })

    // O esquema valida o JSON. O handler recebe os bytes verificados e uma
    // legenda vazia quando o pedido inclui apenas imagens.
    const sendOptions = {
      bodyLimit: bodyLimit + maxImages * maxImageUrlLength,
      config: { bodyLimitWithoutImages: bodyLimit },
      preHandler: async (req: FastifyRequest, reply: FastifyReply) => {
        const { image, images, ...body } = req.body as { image?: string, images?: string[], message?: string, templateId?: string }
        const urls = image === undefined ? images : [image]
        if (!urls) return
        const { sessionId } = wa.account()
        // Descodificar uma de cada vez para limitar a memória ocupada pelos píxeis.
        const decoded = []
        for (const url of urls) {
          decoded.push(await decodeImage(url))
          requireCurrentAccess(req)
          if (sessionId !== wa.account().sessionId) {
            reply.header('X-Session-Changed', '1')
            throw new ApiError(409, 'A sessão mudou. Reveja os destinatários.')
          }
        }
        if (body.templateId === undefined) body.message ??= ''
        req.body = { ...body, images: decoded }
      }
    }
    const selectionSendOptions = {
      ...sendOptions,
      bodyLimit: selectionBodyLimit + maxImages * maxImageUrlLength,
      config: { bodyLimitWithoutImages: selectionBodyLimit }
    }
    type Direct = { Body: SendBody & { to: string } }
    type Scheduled = SendBody & Schedule
    const editPath = '/api/history/:sendId/schedule'
    const editParams = object({ sendId: string })
    protectedApp.get<{ Params: { sendId: string } }>(editPath, {
      schema: { summary: 'Abrir agendamento pendente para edição', params: editParams,
        response: { ...responses(object({ revision: string, recipients, scheduledAt: string, message: string,
          images: { type: 'array', items: image } })), 409: conflict } }
    }, async req => queue.scheduleDraft(req.params.sendId))
    protectedApp.put<{ Params: { sendId: string }, Body: SendBody & { scheduledAt: string, revision: string } }>(editPath, {
      ...sendOptions,
      schema: { summary: 'Editar texto, imagens e horário de um agendamento pendente', params: editParams,
        description: 'Mantém o ID e os destinatários originais. Envie o conteúdo completo, incluindo as imagens a manter.',
        headers: sessionHeaders, body: messageBody({ revision: string, scheduledAt: { ...string, description: 'Data e hora futuras em ISO 8601.' } }, options),
        response: { ...responses(object(receipt)), 409: sendFailure } }
    }, async req => write(req, () => queue.editSchedule(req.params.sendId, req.body.revision, parseScheduledAt(req.body.scheduledAt)!, req.body)))
    protectedApp.get('/api/messages/receipt', {
      schema: { summary: 'Recuperar o recibo da conta sem voltar a enviar',
        headers: { ...sendHeaders, required: ['Idempotency-Key'] },
        response: { ...responses(optional({ receipts, sendId: string, messageId: nullable, code: { type: 'integer', nullable: true },
          status: { ...string, enum: ['pending', 'accepted', 'not_submitted', 'unknown'] } }, ['receipts'])),
          404: { ...failure, description: 'Recibo ausente ou expirado. Não garante que o envio não ocorreu.' } }
      }
    }, async req => queue.receipt(keyOf(req)!))
    protectedApp.post<Direct>('/api/messages/send', {
      ...sendOptions,
      schema: { body: messageBody({ to: destination }, options), headers: { ...sendHeaders, properties: { ...sendHeaders.properties,
          'Idempotency-Replay-Only': { ...string, enum: ['1'], description: 'Devolve apenas um resultado existente. Impede nova admissão.' }
        } }, summary: 'Submeter texto, imagem ou álbum e aguardar o ID do WhatsApp',
        description: 'Prazo total de 20 segundos por omissão. Para álbuns, devolve o ID do álbum após submeter todas as imagens. Um resultado incerto exige verificação manual.', response: accepted(object({ id: string })) }
    }, async (req, reply) => {
      const { to } = req.body
      const result = await write(req, () => queue.admit({
        replayOnly: req.headers['idempotency-replay-only'] === '1',
        key: keyOf(req), content: ['sync', to, messageKey(req.body)], direct: true, body: req.body,
        deadline: Date.now() + config.syncTimeout - Math.floor(reply.elapsedTime), expand: () => ({ recipients: [to] })
      }))
      return reply.code(202).send({ id: result.id })
    })
    protectedApp.post<{ Body: Scheduled & { to: string } }>('/api/messages/async', {
      ...sendOptions,
      schema: { headers: sendHeaders, body: messageBody({ to: destination }, { ...options, ...scheduling }),
        summary: 'Enviar em segundo plano ou agendar para pessoa ou grupo', response: accepted(admission) }
    }, async (req, reply) => {
      const { to } = req.body
      const scheduledAtMs = parseSchedule(req.body)
      return reply.code(202).send(await write(req, () => queue.admit({
        key: keyOf(req), content: ['async', to, messageKey(req.body), scheduledAtMs], direct: true, body: req.body, scheduledAt: scheduledAtMs,
        expand: () => ({ recipients: [to] })
      })))
    })
    protectedApp.get<{ Params: { sendId: string } }>('/api/messages/async/:sendId', {
      schema: { summary: 'Consultar um envio direto', params: object({ sendId: string }),
        response: responses(object({ ...progress, sendId: string, recipient: string, messageId: nullable, error: nullable, message: string, hasImage, imageCount, submittedMessage,
          scheduledAt: nullable, createdAt: string, finishedAt: nullable,
          status: { ...string, enum: ['pending','running','sent','failed','interrupted'] } })) }
    }, async req => channels.directHistory(req.params.sendId))
    const report = {
      ...receipt, ...progress, name: string, hasImage, imageCount, message: { ...nullable, description: 'Texto do envio ou null para envios antigos.' },
      createdAt: string, finishedAt: nullable,
      status: { type: 'string', enum: ['pending', 'running', 'completed', 'completed_with_errors', 'interrupted'] }
    }
    const results = { type: 'array', items: object({
      recipient: string, name: nullable, status: { type: 'string', enum: ['pending', 'sent', 'failed', 'interrupted'] },
      messageId: nullable, error: nullable, submittedMessage
    }) }
    const selection = {
      recipients: { type: 'array', items: destination },
      channelIds: { type: 'array', items: { ...string, format: 'uuid' } }
    }
    const batch = '/api/messages/batch'
    const channelVersions = { type: 'object', additionalProperties: string,
      description: 'Versão por ID de canal. Se indicado, todos os canais selecionados devem ter a versão esperada.' }
    protectedApp.post<{ Body: SelectionPreview }>(batch + '/preview', {
      bodyLimit: selectionBodyLimit,
      schema: { summary: 'Rever destinos únicos de uma seleção múltipla',
        body: optional({ ...selection, channelVersions }, ['channelVersions']),
        response: { ...responses(object({ recipients, version: string, skipped: count })), 409: sendFailure } }
    }, async req => channels.preview(req.body))
    protectedApp.post<{ Body: Selection & Scheduled & { version: string } }>(batch, {
      ...selectionSendOptions,
      schema: { headers: sendHeaders, summary: 'Enviar à seleção revista',
        body: messageBody({ ...selection, version: string }, { ...scheduling, ...options }),
        response: accepted(admission) }
    }, async (req, reply) => reply.code(202).send(await write(req, () => channels.submitBatch(req.body, keyOf(req), parseSchedule(req.body)))))
    protectedApp.get<{ Params: { sendId: string } }>(batch + '/:sendId', {
      schema: { summary: 'Consultar resultados da seleção múltipla', params: object({ sendId: string }),
        response: responses(object({ ...report, results })) }
    }, async req => channels.batchHistory(req.params.sendId))
    const mode = { type: 'string', enum: ['person', 'group', 'channel', 'batch'] }
    const timing = { nextAt: nullable, estimatedAt: nullable }
    protectedApp.get('/api/queues', { schema: {
      summary: 'Acompanhar as filas da conta, com progresso e previsão por envio',
      response: responses(object({ hourly: count, daily: count, hourlyUsed: count, dailyUsed: count, intervalMs: count,
        items: { type: 'array', items: object({ ...timing, mode, sendId: string, target: string, name: nullable,
          state: { ...string, enum: ['paused','submitting','scheduled','blocked','hourly','daily','waiting','processing','incompatible'] },
          status: string, paused: flag, createdAt: string, scheduledAt: nullable, total: count,
          pending: count, sent: count, failed: count, interrupted: count }) } }))
    } }, async () => queue.queues())
    protectedApp.post<{ Body: SelectionPreview & Schedule & { direct?: boolean } }>('/api/queues/estimate', {
      bodyLimit: selectionBodyLimit,
      schema: { summary: 'Prever um envio com as janelas de todos os canais selecionados',
        body: optional({ ...selection, channelVersions, direct: boolean, ...scheduling }, ['channelVersions', 'scheduledAt', 'scheduledAts', 'direct']),
        response: { ...responses(object(timing)), 409: sendFailure } }
    }, async req => {
      const { recipients, origins } = channels.preview(req.body)
      if (req.body.direct && (recipients.length !== 1 || req.body.channelIds.length)) throw new ApiError(400, 'Pedido inválido. Verifique o formato e os limites em /docs.')
      return queue.estimate(recipients.length, !!req.body.direct, parseSchedule(req.body),
        recipients.map(to => origins.get(to) ?? []))
    })
    protectedApp.get<{ Querystring: { total: string, direct?: string, scheduledAt?: string } }>('/api/queues/estimate', {
      schema: { summary: 'Prever a primeira e última submissão de um novo envio sem reservar vagas',
        querystring: optional({ total: { ...string, pattern: '^[1-9][0-9]{0,4}$' },
          direct: { ...string, enum: ['true','false'] }, scheduledAt }, ['direct','scheduledAt']),
        response: responses(object(timing)) }
    }, async req => {
      const { total, direct, scheduledAt } = req.query
      if (Number(total) > config.batchSize || (direct === 'true' && total !== '1')) {
        throw new ApiError(400, 'Pedido inválido. Verifique o formato e os limites em /docs.')
      }
      return queue.estimate(Number(total), direct === 'true', parseScheduledAt(scheduledAt))
    })
    const historyStatus = { type: 'string', enum: [...report.status.enum, 'sent', 'failed', 'scheduled'] }
    const historyItem = object({
      ...report, submittedMessage, status: historyStatus, mode, target: string, name: nullable, messageId: nullable, error: nullable,
      destinations: { type: 'array', items: object({ recipient: string, name: nullable, status: historyStatus, messageId: nullable, submittedMessage, error: nullable }) },
      sources: { type: 'array', items: object({ id: string, name: nullable }) },
      cachedImages: { type: 'array', items: object({ position: count, mimetype: string }) }
    })
    const period = {
      from: { ...string, format: 'date-time', description: 'Início do período de conclusão, inclusive, com fuso horário.' },
      until: { ...string, format: 'date-time', description: 'Fim do período de conclusão, exclusivo, com fuso horário.' }
    }
    protectedApp.get<{ Querystring: HistoryPeriod }>('/api/history/summary', {
      schema: {
        tags: ['Histórico'], summary: 'Resumir a atividade da conta ligada',
        description: 'sent e failed contam destinos no período, incluindo interrupções em failed. scheduled conta todos os agendamentos pendentes. done e total referem-se aos destinos dos envios em curso.',
        querystring: object(period),
        response: responses(object({ sent: count, failed: count, scheduled: count, done: count, total: count, paused: boolean }))
      }
    }, async req => channels.summary(req.query))
    const scheduleKey = { ...string, pattern: '^[a-f0-9]{64}$' }
    const scheduleSelection = { sendId: { ...string, format: 'uuid' }, revision: scheduleKey }
    protectedApp.get<{ Querystring: HistoryQuery }>('/api/history', {
      schema: {
        tags: ['Histórico'], summary: 'Listar envios da conta, 30 por página',
        querystring: { type: 'object', additionalProperties: false, properties: {
          mode, status: { type: 'string', enum: [...historyStatus.enum, 'success', 'errors'],
            description: 'success inclui sent e completed. errors inclui failed e completed_with_errors. scheduled inclui apenas agendamentos pendentes.' },
          order: { ...string, enum: ['scheduled'], description: 'Com status=scheduled, ordena pela data e hora agendadas mais próximas.' },
          ...period,
          scheduledFrom: { ...string, format: 'date-time', description: 'Com status=scheduled, início inclusivo da data agendada.' },
          scheduledUntil: { ...string, format: 'date-time', description: 'Com status=scheduled, fim exclusivo da data agendada.' },
          scheduleIndex: { ...string, enum: ['1'], description: 'Inclui textos distintos e seleção de todas as páginas dos agendamentos pendentes.' },
          messageKey: { ...scheduleKey, description: 'Filtrar agendamentos pelo texto exato de scheduleIndex.messages.' },
          activity: { ...string, enum: ['sent', 'failed', 'processing'],
            description: 'sent e failed exigem from e until e incluem lotes com pelo menos um destino correspondente. processing lista envios em curso sem período.' },
          q: { ...string, maxLength: 256,
            description: 'Texto, nome, número ou identificador de envio, mensagem do WhatsApp, canal ou destinatário.' },
          offset: { ...string, pattern: '^[0-9]{1,9}$' }
        } },
        response: responses(optional({ items: { type: 'array', items: historyItem }, hasMore: boolean,
          scheduleIndex: object({
            messages: { type: 'array', items: object({ key: scheduleKey, message: string, count }) },
            matches: { type: 'array', items: object({ ...scheduleSelection, mode, target: string, name: nullable,
              scheduledAt: string, messageKey: scheduleKey }) }
          })
        }, ['scheduleIndex']))
      }
    }, async req => channels.allHistory(req.query))
    protectedApp.put<{ Body: { schedules: ScheduleSelection[] } }>('/api/history/cancel-schedules', {
      bodyLimit: 1024 * 1024,
      schema: {
        tags: ['Histórico'], summary: 'Cancelar uma seleção de agendamentos pendentes numa única transação',
        description: 'Use os identificadores e revisões de scheduleIndex.matches. Se algum envio mudou, desapareceu ou já começou, nenhum é cancelado.',
        body: object({ schedules: { type: 'array', minItems: 1, items: object(scheduleSelection) } }),
        response: { ...responses(object({ deleted: count })), 409: conflict }
      }
    }, async req => write(req, () => channels.cancelSchedules(req.body.schedules)))
    protectedApp.get('/api/history/availability', {
      schema: { tags: ['Histórico'], summary: 'Verificar se existem registos que podem ser excluídos',
        response: responses(object({ canClear: boolean })) }
    }, async () => ({ canClear: channels.hasClearableHistory() }))
    protectedApp.delete('/api/history', {
      schema: { tags: ['Histórico'], summary: 'Excluir todos os envios terminados e os resultados locais da conta',
        response: responses(object({ deleted: count })) }
    }, async req => write(req, () => channels.clearHistory()))
    protectedApp.delete<{ Params: { sendId: string }, Querystring: { cancel?: string } }>('/api/history/:sendId', {
      schema: { tags: ['Histórico'], summary: 'Cancelar um agendamento pendente (cancel=1) ou excluir um envio terminado e os resultados locais',
        description: 'Com cancel=1, só um agendamento ainda pendente é cancelado e um envio iniciado ou concluído devolve 409. Sem cancel, um envio terminado é excluído conforme o contrato anterior.',
        params: object({ sendId: string }),
        querystring: { type: 'object', additionalProperties: false, properties: { cancel: { ...string, enum: ['1'], description: 'Intentar apenas o cancelamento de um agendamento pendente.' } } },
        response: { ...responses(object({ deleted: boolean })), 409: conflict } }
    }, async req => write(req, () => channels.deleteSend(req.params.sendId, req.query.cancel === '1')))
    protectedApp.get<{ Params: { sendId: string, position: string } }>('/api/history/:sendId/images/:position', {
      schema: { tags: ['Histórico'], summary: 'Obter uma imagem do cache para preencher novamente um envio',
        description: 'Devolve a imagem em data URL quando ainda existe no cache local. O cache mantém no máximo IMAGE_CACHE_LIMIT imagens e remove as mais antigas.',
        params: object({ sendId: string, position: { ...string, pattern: '^[0-9]{1,2}$' } }),
        response: { ...responses(object({ image: string })), 404: failure } }
    }, async req => {
      const cached = channels.cachedImage(req.params.sendId, Number(req.params.position))
      if (!cached) throw new ApiError(404, 'Imagem já não está disponível no cache.')
      return { image: 'data:' + cached.mimetype + ';base64,' + cached.data.toString('base64') }
    })
    type Route = { Params: { id: string } }
    protectedApp.get<Search>(base, {
      schema: { tags, summary: 'Listar canais da conta', querystring: search('Parte do nome ou ID do canal.'),
        response: responses({ type: 'array', items: optional({ ...channel, preview: { ...recipients, maxItems: 3 } }, ['preview']) }) }
    }, async req => filterTargets(channels.list(), req.query.q, item => [item.name, item.id]))
    protectedApp.post<{ Body: ChannelInput }>(base, {
      bodyLimit: selectionBodyLimit,
      schema: { tags, summary: 'Criar canal', body, response: responses(object({ ...channel, recipients }), 201) }
    }, async (req, reply) => reply.code(201).send(await write(req, () => channels.save(req.body))))
    protectedApp.get<Route>(item, {
      schema: { tags, summary: 'Consultar canal e destinatários', params, response: detail }
    }, async req => channels.get(req.params.id))
    protectedApp.put<Route & { Body: ChannelInput }>(item, {
      bodyLimit: selectionBodyLimit,
      schema: { tags, summary: 'Substituir nome e destinatários', params,
        body: { ...body, properties: { ...fields, revision } }, response: { ...detail, 409: conflict } }
    }, async req => write(req, () => channels.save(req.body, req.params.id)))
    protectedApp.delete<Route & { Querystring: { revision?: string } }>(item, {
      schema: { tags, summary: 'Excluir canal e histórico', params,
        querystring: { type: 'object', properties: { revision } }, response: { ...responses(object({ deleted: boolean })), 409: conflict } }
    }, async req => write(req, () => channels.remove(req.params.id, req.query.revision)))
    protectedApp.post<Route & { Body: Scheduled & { version?: string, expectedRecipients?: string[] } }>(item + '/send', {
      ...selectionSendOptions,
      schema: { tags, headers: sendHeaders, summary: 'Enviar de forma assíncrona ao canal', params,
        body: messageBody({}, { ...options, version: { ...string, description: 'Versão opcional dos destinatários devolvida pelo canal.' },
          expectedRecipients: { ...recipients, description: 'Destinos efetivos revistos, pela ordem do canal. Se mudarem, devolve 409.' }, ...scheduling }),
        response: accepted(admission) }
    }, async (req, reply) => reply.code(202).send(await write(req, () => channels.submit(req.params.id, req.body, keyOf(req), parseSchedule(req.body)))))
    protectedApp.get<Route>(item + '/sends', {
      schema: { tags, summary: 'Listar envios do canal', params, response: responses({ type: 'array', items: object(report) }) }
    }, async req => channels.history(req.params.id))
    protectedApp.get<{ Params: { id: string, sendId: string } }>(item + '/sends/:sendId', {
      schema: { tags, summary: 'Consultar progresso e resultados por destinatário',
        params: object({ id: string, sendId: string }), response: responses(object({ ...report, results })) }
    }, async req => channels.history(req.params.id, req.params.sendId))
    const hiddenRoute = { schema: { hide: true } }
    const chatOwner = () => {
      const owner = chat.owner()
      if (!owner) throw new ApiError(503, 'Conta indisponível.')
      return owner
    }
    const localChatSession = () => {
      const owner = chatOwner()
      const { sessionId } = wa.getStatus()
      if (!sessionId) throw new ApiError(503, 'Sessão indisponível.')
      return { owner, sessionId }
    }
    const confirmChatSession = ({ owner, sessionId }: { owner: string, sessionId: string | null }) => {
      if (wa.getStatus().sessionId !== sessionId || chat.owner() !== owner) {
        const error = new ApiError(409, 'A sessão mudou.')
        error.sessionChanged = true
        throw error
      }
    }
    const readChat = <T>(req: FastifyRequest, owner: string, read: () => Promise<T>) => {
      const current = { owner, sessionId: wa.getStatus().sessionId }
      return read().finally(() => {
        requireCurrentAccess(req)
        confirmChatSession(current)
      })
    }
    const webhookResponses = { ...chatResponses(webhookStatus), 503: chatError('Conta ou sessão indisponível.') }
    protectedApp.get(webhookPath, chatRoute({
      summary: 'Consultar o webhook das mensagens recebidas',
      response: webhookResponses
    }), async (_, reply) => reply.header('Cache-Control', 'no-store').send(chat.webhook.get(localChatSession().owner)))
    protectedApp.put<{ Body: WebhookSettings }>(webhookPath, {
      ...chatRoute({
        summary: 'Guardar o webhook das mensagens recebidas',
        description: 'Configuração por conta. Desativar o webhook ou alterar o URL cancela as entregas pendentes. Alterar credenciais ou cabeçalhos aplica-se também às tentativas pendentes. As falhas temporárias são repetidas durante até 24 horas.',
        body: webhookSettings,
        response: { ...webhookResponses, 400: chatError('Configuração inválida ou destino não autorizado.'),
          503: chatError('Conta, sessão ou armazenamento de credenciais indisponível.') }
      }),
      schema: { ...hidden, body: webhookSettings }
    }, async (req, reply) => {
      const current = localChatSession()
      const { url: rawUrl, enabled, delivery } = req.body
      const url = await chat.webhook.validate(current.owner, { url: rawUrl, enabled })
      const result = await retryBusy(() => {
        requireCurrentAccess(req)
        confirmChatSession(current)
        return chat.webhook.save(current.owner, { url, enabled, delivery })
      })
      return reply.header('Cache-Control', 'no-store').send(result)
    })
    const queueResponses = (success: object) => ({
      ...chatResponses(success), 503: chatError('Conta, sessão ou armazenamento indisponível.')
    })
    const writeWebhookQueue = <T>(req: FastifyRequest, write: (owner: string) => T) => {
      const expected = req.headers['x-whatsapp-session']
      if (typeof expected !== 'string' || !expected) throw new ApiError(400, 'Indique o cabeçalho X-WhatsApp-Session.')
      const current = localChatSession()
      return retryBusy(() => {
        requireCurrentAccess(req)
        confirmChatSession({ owner: current.owner, sessionId: expected })
        return write(current.owner)
      })
    }
    protectedApp.get<{ Querystring: { after?: string, limit?: string } }>(webhookQueuePath, chatRoute({
      summary: 'Consultar a fila do webhook',
      description: 'Devolve apenas metadados das entregas pendentes da conta, da mais antiga para a mais recente.',
      querystring: optional({
        after: { ...string, maxLength: 80, description: 'Cursor opaco devolvido em next da página anterior.' },
        limit: { ...integer, minimum: 1, maximum: 100, default: 50 }
      }, ['after', 'limit']),
      response: { ...queueResponses(webhookQueueResult), 400: chatError('Limite ou cursor inválido.') }
    }), async req => {
      const { limit, after } = req.query
      const size = limit === undefined ? 50 : Number(limit)
      if (limit !== undefined && (typeof limit !== 'string' || /\D/.test(limit) || size < 1 || size > 100)) {
        throw new ApiError(400, 'Limite inválido. Escolha um inteiro entre 1 e 100.')
      }
      if (after !== undefined && (typeof after !== 'string' || after.length > 80)) throw new ApiError(400, 'Cursor inválido.')
      return chat.webhook.listQueue(localChatSession().owner, size, after)
    })
    const queueIdParams = object({ id: webhookEventId })
    const queueCancelled = object({ cancelled: { ...integer, minimum: 0 } })
    const queueWriteResponses = (success: object) => ({
      ...queueResponses(success), 400: chatError('Cabeçalho X-WhatsApp-Session obrigatório.')
    })
    protectedApp.delete(webhookQueuePath, chatRoute({
      summary: 'Limpar a fila do webhook da conta',
      description: 'Cancela as entregas pendentes, incluindo pedidos em curso. O recetor ainda pode processar um pedido que já recebeu. O webhook continua disponível para mensagens novas.',
      headers: requiredSessionHeaders,
      response: queueWriteResponses(queueCancelled)
    }), async req => writeWebhookQueue(req, owner => chat.webhook.cancelQueue(owner)))
    protectedApp.delete<{ Params: { id: string } }>(webhookQueuePath + '/:id', chatRoute({
      summary: 'Cancelar uma entrega pendente do webhook',
      description: 'Interrompe também o pedido em curso. O recetor ainda pode processar um pedido que já recebeu.',
      headers: requiredSessionHeaders, params: queueIdParams,
      response: { ...queueWriteResponses(queueCancelled), 404: chatNotFound }
    }), async req => writeWebhookQueue(req, owner => chat.webhook.cancelQueue(owner, req.params.id)))
    protectedApp.put<{ Params: { id: string } }>(webhookQueuePath + '/:id/retry', chatRoute({
      summary: 'Antecipar a próxima tentativa de uma entrega',
      description: 'Mantém o ID, a validade original e o limite de concorrência. Uma entrega em curso ou já elegível devolve 409.',
      headers: requiredSessionHeaders, params: queueIdParams,
      response: { ...queueWriteResponses(object({ nextAttemptAt: timestamp })), 404: chatNotFound }
    }), async req => writeWebhookQueue(req, owner => chat.webhook.retryDelivery(owner, req.params.id)))
    protectedApp.get('/api/chat/status', chatRoute({
      summary: 'Consultar ligação e sincronização das conversas',
      response: chatResponses(object({ ...connectionStatus.properties, ownerKnown: boolean,
        historyRequested: boolean, syncing: boolean, progress: { type: 'number', description: 'Progresso comunicado pelo WhatsApp.' } }))
    }), async () => chat.status())
    protectedApp.post('/api/chat/activate', chatRoute({
      summary: 'Ativar a importação do histórico',
      description: 'Na primeira ativação, pode reconectar a conta para importar o histórico. Sem mensagens locais, pode voltar a pedir conversas recentes ao telemóvel a cada 30 segundos. Consulte GET /api/chat/status para acompanhar a sincronização.',
      response: chatResponses(object({ enabled: boolean, already: boolean, reconnecting: boolean }))
    }), async req => {
      const { owner, sessionId } = wa.account()
      return write(req, () => chat.activate(owner, sessionId, () => requireCurrentAccess(req)))
    })
    protectedApp.get<{ Querystring: { q?: string, locale?: string } }>('/api/chat/conversations', chatRoute({
      summary: 'Listar e pesquisar conversas',
      description: 'Devolve até 500 conversas ativas e 500 arquivadas. As fixadas aparecem primeiro, por ordem de fixação mais recente, seguidas das restantes por atividade mais recente. Sem uma conta conhecida, devolve uma lista vazia.',
      querystring: optional({
        q: { ...string, description: 'Pesquise por nome, identificador ou pré-visualização. São usados até 200 caracteres.' },
        locale: { ...string, description: 'Idioma do nome genérico dos grupos, por exemplo pt-PT.' }
      }, ['q', 'locale']),
      response: chatResponses(arrayOf(chatSchema('ChatConversation')))
    }), async req => {
      const { q, locale } = req.query
      if ((q !== undefined && typeof q !== 'string') || (locale !== undefined && typeof locale !== 'string')) {
        throw new ApiError(400, 'Pedido inválido. Verifique o formato e os limites em /docs.')
      }
      const owner = chat.owner()
      if (!owner) return []
      return readChat(req, owner, () => chat.conversations(owner, q ? q.slice(0, 200) : '',
        locale ? catalog(locale).chat.group : undefined))
    })
    protectedApp.post<{ Body: { to?: unknown } }>('/api/chat/conversations', {
      ...chatRoute({
        summary: 'Abrir uma conversa por número ou ID de grupo',
        description: 'Cria ou devolve a conversa existente.',
        body: object({ to: { ...string, pattern: '^(?:[1-9][0-9]{7,14}|[0-9-]+@g[.]us)$',
          description: 'Número internacional sem +, com 8 a 15 dígitos, ou ID de grupo.', examples: ['351912345678'] } }),
        response: { ...chatResponses(chatSchema('ChatConversation'), 201), 404: chatNotFound }
      }),
      schema: { ...hidden, body: object({ to: string }) }
    }, async (req, reply) => {
      const { owner, sessionId } = wa.account()
      const to = req.body && typeof req.body === 'object' && typeof req.body.to === 'string' ? req.body.to : ''
      const conversation = await chat.start(owner, sessionId, to, () => requireCurrentAccess(req))
      return reply.code(201).send(conversation)
    })
    protectedApp.get<{ Params: { jid: string }, Querystring: { before?: string, limit?: string, filter?: string } }>('/api/chat/conversations/:jid/messages', chatRoute({
      summary: 'Consultar o histórico paginado da conversa',
      description: 'Sem cursor, devolve a página mais recente. Dentro de cada página, as mensagens vêm da mais antiga para a mais recente.',
      params: chatParams,
      querystring: optional({
        before: { ...string, description: 'Cursor opaco. Use next da resposta anterior para carregar mensagens mais antigas.' },
        limit: { type: 'integer', minimum: 1, maximum: 100, default: 50 },
        filter: { ...string, enum: ['photos', 'files', 'favorites'],
          description: 'Fotos, ficheiros (documentos, áudio e vídeo) ou mensagens favoritas. Omita para consultar todo o histórico.' }
      }, ['before', 'limit', 'filter']),
      response: chatResponses(object({
        messages: arrayOf(chatSchema('ChatMessage')), start: { ...nullableString, description: 'Cursor da primeira mensagem da página.' },
        next: { ...nullableString, description: 'Cursor para a página anterior no tempo, ou null no fim.' },
        conversation: { ...chatConversation, nullable: true }
      }))
    }),
      async req => {
        const { before, limit, filter } = req.query
        const size = limit === undefined ? 50 : Number(limit)
        if (before !== undefined && typeof before !== 'string') throw new ApiError(400, 'Cursor inválido.')
        if (limit !== undefined && (typeof limit !== 'string' || /\D/.test(limit) || size < 1 || size > 100)) {
          throw new ApiError(400, 'Limite inválido. Escolha um inteiro entre 1 e 100.')
        }
        if (filter !== undefined && (typeof filter !== 'string' || !['photos', 'files', 'favorites'].includes(filter))) {
          throw new ApiError(400, 'Filtro inválido.')
        }
        const owner = chatOwner()
        return readChat(req, owner, () => chat.messages(owner, req.params.jid, before, size, filter))
      })
    const mentionSource = ({ chat, message }: { chat?: unknown, message?: unknown }) => {
      if (chat === undefined && message === undefined) return undefined
      if (typeof chat !== 'string' || typeof message !== 'string' || !chat || !message || message.length > 200) {
        throw new ApiError(400, 'Pedido inválido. Verifique o formato e os limites em /docs.')
      }
      return { chat, message }
    }
    const chatBlockPath = '/api/chat/conversations/:jid/block'
    protectedApp.get<{ Params: { jid: string } }>(chatBlockPath, chatRoute({
      summary: 'Consultar o bloqueio de um contacto no WhatsApp',
      params: chatParams, response: chatResponses(object({ blocked: boolean }))
    }), async (req, reply) => {
      const { owner, sessionId } = wa.account()
      return reply.header('Cache-Control', 'no-store').send(await chat.contactBlock(owner, sessionId, req.params.jid, () => requireCurrentAccess(req)))
    })
    protectedApp.put<{ Params: { jid: string }, Body: { blocked?: unknown } }>(chatBlockPath, {
      ...chatRoute({
        summary: 'Bloquear ou desbloquear um contacto no WhatsApp',
        params: chatParams, body: object({ blocked: boolean }), response: chatResponses(object({ blocked: boolean }))
      }),
      schema: { ...hidden, body: object({ blocked: boolean }) }
    }, async req => {
      if (typeof req.body?.blocked !== 'boolean') throw new ApiError(400, 'Indique se o contacto deve ser bloqueado.')
      const { owner, sessionId } = wa.account()
      return chat.contactBlock(owner, sessionId, req.params.jid, () => requireCurrentAccess(req), req.body.blocked)
    })
    for (const [path, field, summary, description, response] of [
      ['archive', 'archived', 'Arquivar ou desarquivar uma conversa',
        'Sincronize o histórico se a mensagem mais recente estiver indisponível.', { archived: boolean }],
      ['pin', 'pinned', 'Fixar ou desafixar uma conversa',
        'Sincroniza a fixação com o WhatsApp. pinnedAt é zero ao desafixar.', { pinned: boolean, pinnedAt: timestamp }],
      ['unread', 'unread', 'Marcar uma conversa como não lida ou lida',
        'true guarda uma marca manual sem alterar recibos anteriores. false remove a marca e lê as mensagens pendentes. Sincroniza com o WhatsApp.',
        { manualUnread: boolean, unread: integer }]
    ] as const) {
      const body = object({ [field]: boolean })
      protectedApp.put<{ Params: { jid: string }, Body: Record<string, unknown> }>(
        '/api/chat/conversations/:jid/' + path, {
          ...chatRoute({ summary, description, params: chatParams, body,
            response: { ...chatResponses(object({ jid: chatJid, ...response })), 404: chatNotFound }
          }),
          schema: { ...hidden, body }
        }, async req => {
          const value = req.body?.[field]
          if (typeof value !== 'boolean') throw new ApiError(400, 'Pedido inválido. Verifique o formato e os limites em /docs.')
          const { owner, sessionId } = wa.account()
          return chat.changeConversation(owner, sessionId, req.params.jid, field, value)
        })
    }
    protectedApp.get<{ Params: { jid: string, id: string } }>(
      '/api/chat/conversations/:jid/messages/:id/receipts', chatRoute({
        summary: 'Consultar recibos de entrega, leitura e reprodução',
        description: 'Os recibos disponíveis por destinatário referem-se a mensagens enviadas pela conta.',
        params: chatMessageParams,
        response: { ...chatResponses(object({ status: chatMessage.properties.status,
          delivered: chatReceipt, read: chatReceipt, played: chatReceipt })), 404: chatNotFound }
      }), async (req, reply) => {
        if (!req.params.id || req.params.id.length > 200) throw new ApiError(400, 'Mensagem inválida.')
        const owner = chatOwner()
        const receipts = await readChat(req, owner, () => chat.receipts(owner, req.params.jid, req.params.id))
        return reply.header('Cache-Control', 'no-store').send(receipts)
      })
    protectedApp.post<{ Params: { jid: string }, Querystring: { group?: string, chat?: string, message?: string } }>(
      '/api/chat/conversations/:jid/open', chatRoute({
        summary: 'Abrir uma conversa individual a partir de um perfil',
        description: 'Use o JID de um contacto conhecido. Para um membro de um grupo, indique group. Para uma menção, indique chat e message.',
        params: chatParams, querystring: optional({ ...chatMentionQuery, group: chatMemberGroup }, ['chat', 'message', 'group']),
        response: { ...chatResponses(chatSchema('ChatConversation')), 404: chatNotFound }
      }), async req => {
        const { owner, sessionId } = wa.account()
        const { group } = req.query
        const mention = mentionSource(req.query)
        if (group !== undefined && (typeof group !== 'string' || !group || mention)) throw new ApiError(400, 'Pedido inválido.')
        return chat.openContact(owner, sessionId, req.params.jid, () => requireCurrentAccess(req), group ? { group } : mention)
      })
    for (const keepConversation of [false, true]) {
      const path = '/api/chat/conversations/:jid' + (keepConversation ? '/messages' : '')
      protectedApp.delete<{ Params: { jid: string } }>(path, chatRoute({
        summary: keepConversation ? 'Limpar o histórico local de uma conversa' : 'Excluir uma conversa e o seu histórico local',
        description: keepConversation
          ? 'Remove mensagens, recibos e anexos locais. Preserva a conversa, a fixação, o arquivo, o favorito e o histórico no telemóvel.'
          : 'Remove a conversa, mensagens, recibos e multimédia locais. A conversa no WhatsApp é preservada. Aguarde o fim dos envios em curso.',
        params: chatParams, response: { ...chatResponses(object({ jid: chatJid })), ...(keepConversation && { 404: chatNotFound }) }
      }), async req => {
        const session = localChatSession()
        return retryBusy(() => {
          requireCurrentAccess(req)
          confirmChatSession(session)
          return chat.deleteConversation(session.owner, req.params.jid, keepConversation)
        })
      })
    }
    protectedApp.get<{ Params: { jid: string }, Querystring: { chat?: string, message?: string } }>('/api/chat/conversations/:jid/profile', chatRoute({
      summary: 'Consultar o perfil de um contacto ou grupo',
      description: 'Devolve informações de contacto e, num grupo, os membros quando disponíveis. Use chat e message para consultar o perfil de uma menção.',
      params: chatParams, querystring: chatMention,
      response: { ...chatResponses(chatProfile), 404: chatNotFound }
    }), async (req, reply) => {
      const owner = chatOwner()
      const profile = await readChat(req, owner, () => chat.profile(owner, req.params.jid, mentionSource(req.query)))
      return reply.header('Cache-Control', 'no-store').send(profile)
    })
    protectedApp.post<{ Params: { jid: string } }>('/api/chat/conversations/:jid/presence', chatRoute({
      summary: 'Subscrever a presença de uma conversa',
      description: 'Os estados disponíveis chegam como eventos de presença em GET /api/chat/events.',
      params: chatParams,
      response: { ...chatResponses({ type: 'null', description: 'Subscrição aceite.' }, 204), 404: chatNotFound }
    }), async (req, reply) => {
      const { owner, sessionId } = wa.account()
      await chat.subscribePresence(owner, req.params.jid, sessionId)
      return reply.code(204).send()
    })
    protectedApp.get<{ Params: { jid: string }, Querystring: { size?: string, group?: string, chat?: string, message?: string } }>(chatAvatarRoute, chatRoute({
      summary: 'Obter a foto de perfil',
      params: chatParams,
      querystring: optional({ ...chatMentionQuery, size: { ...string, enum: ['full'], description: 'Use full para o tamanho completo. Omita para obter a pré-visualização.' },
        group: chatMemberGroup
      }, ['size', 'group', 'chat', 'message']),
      response: { ...chatResponses({ description: 'Imagem do perfil.', content: binaryContent('image/jpeg', 'image/png', 'image/webp') }), 404: chatNotFound }
    }), async (req, reply) => {
      if ((req.query.size !== undefined && req.query.size !== 'full') ||
          (req.query.group !== undefined && typeof req.query.group !== 'string')) throw new ApiError(400, 'Pedido inválido.')
      const owner = chatOwner()
      const avatar = await readChat(req, owner, () => chat.avatar(owner, req.params.jid,
        req.query.size === 'full' ? 'image' : 'preview', req.query.group, mentionSource(req.query)))
      return reply.type(avatar.mime).send(avatar.buffer)
    })
    protectedApp.post<{ Params: { jid: string }, Body: { text?: unknown, key?: unknown, replyTo?: unknown, image?: unknown } }>('/api/chat/conversations/:jid/messages', {
      ...chatRoute({
        summary: 'Enviar texto ou imagem numa conversa',
        description: 'Envia diretamente para a conversa. Reutilize key com o mesmo JID, texto, imagem e citação se precisar de repetir a tentativa.',
        params: chatParams, body: chatSendBody, response: chatSendResponses(201)
      }, bodyLimit),
      schema: { ...hidden, body: chatSendBody },
      bodyLimit: bodyLimit + maxImageUrlLength + 4096
    }, async (req, reply) => {
        const { owner, sessionId } = wa.account()
        const body = req.body && typeof req.body === 'object' ? req.body : {}
        const text = typeof body.text === 'string' ? body.text : ''
        const key = typeof body.key === 'string' ? body.key : ''
        const replyTo = typeof body.replyTo === 'string' ? body.replyTo : undefined
        if (replyTo !== undefined && (!replyTo || replyTo.length > 200)) throw new ApiError(400, 'Citação inválida.')
        const message = await chat.send(owner, sessionId, req.params.jid, text, key, () => requireCurrentAccess(req), replyTo, body.image)
        return reply.code(201).send(message)
      })
    protectedApp.post<{ Params: { jid: string, id: string }, Body: MessageAction }>('/api/chat/conversations/:jid/messages/:id/actions',
      { ...chatRoute({
        summary: 'Reagir, marcar como favorita, encaminhar ou apagar uma mensagem',
        description: 'Envie uma ação por mensagem. Use canForward e canDeleteForEveryone do histórico para verificar as ações disponíveis. Reutilize key para repetir o mesmo encaminhamento para o mesmo destino. A resposta contém a mensagem atualizada ou, ao encaminhar, a mensagem enviada ao destino.',
        params: chatMessageParams, body: chatActionBody,
        response: { ...chatSendResponses(200), 404: chatNotFound }
      }), schema: { ...hidden, body: chatActionBody }, bodyLimit: 4096 }, async req => {
        const owner = chatOwner()
        const account = wa.account()
        const body = req.body && typeof req.body === 'object' ? req.body : {}
        return chat.messageAction(owner, account.sessionId, req.params.jid, req.params.id, body, () => requireCurrentAccess(req))
      })
    protectedApp.post<{ Params: { jid: string } }>('/api/chat/conversations/:jid/read', chatRoute({
      summary: 'Marcar mensagens recebidas como lidas',
      description: 'Remove a marca manual de não lida e marca até 500 mensagens por pedido. Repita enquanto unread for superior a zero para ler as restantes.',
      params: chatParams, response: chatResponses(object({ read: { type: 'integer' }, unread: { type: 'integer' } }))
    }), async req => {
      const { owner, sessionId } = wa.account()
      return chat.markRead(owner, sessionId, req.params.jid)
    })
    protectedApp.post<{ Params: { jid: string }, Body: { typing: boolean } }>('/api/chat/conversations/:jid/typing', {
      ...chatRoute({
        summary: 'Indicar início ou fim da digitação',
        params: chatParams, body: chatTypingBody, response: chatResponses(object({ ok: boolean }))
      }),
      schema: { ...hidden, body: chatTypingBody },
      preValidation: async req => { if (req.body === undefined) req.body = { typing: false } }
    }, async req => {
      const { owner, sessionId } = wa.account()
      return chat.typing(owner, req.params.jid, req.body.typing, sessionId)
    })
    protectedApp.get<{ Querystring: { jid?: string, id?: string, thumbnail?: string } }>('/api/chat/media', chatRoute({
      summary: 'Descarregar multimédia de uma mensagem',
      description: 'A resposta contém bytes no tipo MIME do ficheiro. Imagens, áudio e vídeo são apresentados em linha. Outros ficheiros são devolvidos como anexos.',
      querystring: optional({ jid: chatJid, id: chatId, thumbnail: { ...string, enum: ['1'],
        description: 'Use 1 para obter uma miniatura JPEG de uma imagem.' } }, ['thumbnail']),
      response: { ...chatResponses({ description: 'Ficheiro binário ou miniatura JPEG.',
        content: binaryContent('image/jpeg', 'image/*', 'audio/*', 'video/*', 'application/octet-stream', '*/*') }),
        404: chatNotFound, 502: chatError('Falha ao descarregar a multimédia do WhatsApp. Tente novamente.'),
        503: chatError('Conta ou armazenamento indisponível. Tente novamente.') }
    }), async (req, reply) => {
      const owner = chatOwner()
      const jid = typeof req.query.jid === 'string' ? req.query.jid : ''
      const id = typeof req.query.id === 'string' ? req.query.id : ''
      if (!jid || !id || id.length > 200 ||
          (req.query.thumbnail !== undefined && req.query.thumbnail !== '1')) throw new ApiError(400, 'Pedido inválido.')
      if (req.query.thumbnail === '1') {
        const thumbnail = await readChat(req, owner, () => chat.imageThumbnail(owner, jid, id))
        return reply.type('image/jpeg').header('Cache-Control', 'no-store').send(thumbnail)
      }
      const checkViewOnceAccess = req.method === 'GET' ? () => requireCurrentAccess(req) : undefined
      const media = await readChat(req, owner, () => chat.media(owner, jid, id, checkViewOnceAccess))
      const safe = (media.name || 'multimedia').replace(/[^\w.,() -]/g, '_').slice(0, 120) || 'multimedia'
      const mime = /^[\w.+-]+\/[\w.+-]+$/.test(media.mime) ? media.mime : 'application/octet-stream'
      const inline = /^(?:image\/(?:jpeg|png|gif|webp|avif|bmp)|audio\/[\w.+-]+|video\/[\w.+-]+)$/i.test(mime)
      return reply.type(mime)
        .header('Content-Disposition', (inline ? 'inline' : 'attachment') + '; filename="' + safe + '"')
        .header('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'; sandbox")
        .send(media.buffer)
    })
    protectedApp.get('/api/chat/events', { ...chatRoute({
      summary: 'Receber eventos em tempo real (SSE)',
      description: 'Abre um fluxo SSE autenticado. Cada linha `data:` contém JSON com o campo `type`. `conversation` indica alterações à lista. `favorite` inclui o estado do favorito em `recipient`. `conversation-cleared` inclui `jid` e indica que o histórico local foi limpo. `conversation-deleted` indica que a conversa foi removida. O servidor envia comentários de manutenção a cada 15 segundos. Após uma reconexão, volte a consultar GET /api/chat/status e GET /api/chat/conversations e atualize o histórico da conversa aberta via REST. O fluxo não repete eventos perdidos.\n\n```bash\nprintf \'X-API-Key: %s\\n\' "$API_TOKEN" | curl -N -H @- http://127.0.0.1:3000/api/chat/events\n```',
      response: {
        ...chatResponses({ description: 'Fluxo SSE de ligação, histórico, mensagens, conversas e presença.',
          content: { 'text/event-stream': { schema: string, example: ': connected\n\ndata: {"type":"connection","online":true}\n\n' } } }),
        429: chatError('Limite de pedidos ou de ligações SSE atingido.')
      }
    }), exposeHeadRoute: false }, async (req, reply) => {
      const access = requireCurrentAccess(req)
      if (streams.size >= 8) throw new ApiError(429, 'Demasiadas ligações em tempo real.')
      const session = req.headers['x-whatsapp-session']
      reply.hijack()
      const res = reply.raw
      for (const [name, value] of Object.entries(reply.getHeaders())) {
        if (value !== undefined) res.setHeader(name, value)
      }
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8', 'X-Accel-Buffering': 'no'
      })
      streams.add(res)
      let closed = false
      const cleanup = () => {
        if (closed) return
        closed = true
        clearInterval(ping)
        unsubscribe()
        streams.delete(res)
        access.removeEventListener('abort', end)
      }
      const end = () => { cleanup(); res.end() }
      const send = (chunk: string) => {
        if (closed) return
        try {
          // Uma escrita pode ficar pendente durante uma rajada normal de eventos.
          // Fechar apenas quando o cliente deixa acumular demasiado no buffer.
          if (res.writableLength + Buffer.byteLength(chunk) > 256 * 1024) {
            cleanup()
            res.destroy()
          } else res.write(chunk)
        } catch { cleanup() }
      }
      const unsubscribe = chat.subscribe(event => {
        if (session && (event.reset || session !== wa.getStatus().sessionId)) return end()
        send('data: ' + JSON.stringify(event) + '\n\n')
      })
      const ping = setInterval(() => send(': ping\n\n'), 15000)
      ping.unref()
      access.addEventListener('abort', end, { once: true })
      req.raw.on('close', cleanup)
      res.on('close', cleanup)
      res.on('error', cleanup)
      send(': connected\n\n')
    })
    protectedApp.delete('/api/chat', hiddenRoute, async req => write(req, () => chat.clear(chatOwner())))
    protectedApp.post('/api/logout', {
      schema: {
        summary: 'Apagar a sessão local e iniciar um novo vínculo',
        response: responses(object({ remoteLogoutRequested: boolean }))
      }
    }, async () => wa.logout())
  })
  return app
}
