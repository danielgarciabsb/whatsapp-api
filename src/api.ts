import { Channels, type ChannelInput, type Selection, type HistoryQuery } from './channels.ts'
import { timingSafeEqual } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import Fastify from 'fastify'
import rateLimit from '@fastify/rate-limit'
import swagger from '@fastify/swagger'
import { ApiError, type WhatsApp } from './whatsapp.ts'

const require = createRequire(import.meta.url)
const asset = (file: string) => readFileSync(new URL('../public/' + file, import.meta.url))
const html = 'text/html; charset=utf-8'
const css = 'text/css; charset=utf-8'
const js = 'text/javascript; charset=utf-8'
const hidden = { hide: true }
const string = { type: 'string' }
const boolean = { type: 'boolean' }
const object = (properties: Record<string, unknown>) => ({
  type: 'object', additionalProperties: false, required: Object.keys(properties), properties
})
const failure = object({ error: string })
const responses = (success: object, status = 200) => ({ [status]: success, default: failure })

const destination = {
  type: 'string', description: 'Número internacional sem + ou identificador do grupo',
  pattern: '^(?:[1-9][0-9]{7,14}|[0-9]{5,20}(?:-[0-9]{5,15})?@g[.]us)$',
  examples: ['351912345678']
}
const message = { type: 'string', maxLength: 4096, pattern: '\\S', examples: ['Olá!'] }

export async function buildApp(wa: WhatsApp, token: string, channelsPath = ':memory:') {
  if (!/^[\w.~-]{32,256}$/.test(token)) {
    throw new Error('API_TOKEN inválido. Configure .env conforme .env.example.')
  }
  const expected = Buffer.from('Bearer ' + token)
  const app = Fastify({
    logger: false, bodyLimit: 32768,
    ajv: { customOptions: { coerceTypes: false, removeAdditional: false } }
  })
  app.addHook('onRequest', async (_, reply) => {
    reply.header('Cache-Control', 'no-store')
    reply.header('X-Content-Type-Options', 'nosniff')
    reply.header('Referrer-Policy', 'no-referrer')
    reply.header('Content-Security-Policy', "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; object-src 'none'")
  })
  await app.register(rateLimit, { max: 120, timeWindow: '1 minute' })
  await app.register(swagger, {
    openapi: {
      info: { title: 'WhatsApp API', version: '1.0.0',
        description: 'Uma conta local. O identificador de envio não confirma a entrega.' },
      components: { securitySchemes: { bearerAuth: { type: 'http', scheme: 'bearer' } } },
      security: [{ bearerAuth: [] }]
    }
  })
  app.setErrorHandler((error: Error & { statusCode?: number }, _, reply) => {
    if (error instanceof ApiError) return reply.code(error.statusCode).send({ error: error.message })
    switch (error.statusCode) {
      case 400: case 413: case 415:
        return reply.code(error.statusCode).send({ error: 'Pedido inválido. Verifique o formato e os limites em /docs.' })
      case 429:
        return reply.code(429).send({ error: 'Limite de pedidos atingido. Aguarde um minuto.' })
      default:
        return reply.code(502).send({ error: 'Falha ao comunicar com o WhatsApp. Confirme o resultado antes de repetir.' })
    }
  })
  app.setNotFoundHandler((_, reply) => reply.code(404).send({ error: 'Rota inexistente.' }))

  const channels = new Channels(wa, channelsPath)
  app.addHook('onClose', async () => channels.close())
  const login = asset('index.html')
  const panel = asset('panel.html')
  const guide = asset('guide.html')
  const assets = [
    ['/style.css', css, asset('style.css')],
    ['/theme.js', js, asset('theme.js')],
    ['/app.js', js, asset('app.js')],
    ['/phone.svg', 'image/svg+xml', asset('phone.svg')],
    ['/swagger.css', css, readFileSync(require.resolve('swagger-ui-dist/swagger-ui.css'))],
    ['/swagger.js', js, readFileSync(require.resolve('swagger-ui-dist/swagger-ui-bundle.js'))]
  ] as const
  for (const [url, type, content] of assets) {
    app.get(url, { schema: hidden }, async (_, reply) => reply.type(type).send(content))
  }
  for (const url of ['/', '/settings']) {
    app.get(url, { schema: hidden }, async (_, reply) => reply.type(html).send(login))
  }

  await app.register(async protectedApp => {
    protectedApp.addHook('onRequest', async (request, reply) => {
      const provided = Buffer.from(request.headers.authorization ?? '')
      if (provided.length === expected.length && timingSafeEqual(expected, provided)) return
      reply.code(401).header('WWW-Authenticate', 'Bearer')
      if (request.routeOptions.url === '/docs' && request.headers.accept?.includes('text/html')) {
        return reply.type(html).send(login)
      }
      return reply.send({ error: 'Token ausente ou inválido.' })
    })
    protectedApp.get('/panel', { schema: hidden }, async (_, reply) => reply.type(html).send(panel))
    protectedApp.get('/docs', { schema: hidden }, async (_, reply) => reply.type(html).send(login))
    protectedApp.get('/docs/guide', { schema: hidden }, async (_, reply) => reply.type(html).send(guide))
    protectedApp.get('/docs/json', { schema: hidden }, async () => app.swagger())
    protectedApp.get('/api/status', {
      schema: {
        summary: 'Consultar ligação',
        response: responses(object({
          status: { type: 'string', enum: ['connecting', 'connected', 'disconnected', 'reconnecting'] },
          paired: boolean, qrAvailable: boolean
        }))
      }
    }, async () => wa.getStatus())
    protectedApp.get('/api/qrcode', {
      schema: {
        summary: 'Obter o QR Code em PNG (data URL) ou null',
        response: responses(object({ qrcode: { type: 'string', nullable: true } }))
      }
    }, async () => wa.qrcode())
    protectedApp.get('/api/contacts', {
      schema: {
        summary: 'Listar contactos sincronizados com número de telefone',
        response: responses({ type: 'array', items: object({ name: string, phone: string }) })
      }
    }, async () => wa.contacts())
    protectedApp.get('/api/groups', {
      config: { rateLimit: { max: 15 } },
      schema: {
        summary: 'Listar os grupos da conta',
        response: responses({ type: 'array', items: object({ id: string, name: string, canSend: boolean }) })
      }
    }, async () => wa.groups())
    protectedApp.post<{ Body: { to: string, message: string } }>('/api/messages/send', {
      config: { rateLimit: { max: 10 } },
      schema: {
        summary: 'Submeter uma mensagem de texto',
        body: object({
          to: destination, message
        }),
        response: responses(object({ id: string }), 202)
      }
    }, async ({ body }, reply) => {
      const result = await channels.sendDirect(body.to, body.message)
      return reply.code(202).send(result)
    })
    const base = '/api/channels'
    const item = base + '/:id'
    const params = object({ id: string })
    const tags = ['Canal']
    const total = { type: 'integer' }
    const nullable = { ...string, nullable: true }
    const recipients = { type: 'array', minItems: 1, uniqueItems: true, items: destination }
    const body = object({ name: { ...string, pattern: '\\S' }, recipients })
    const channel = { id: string, name: string, total, createdAt: string, updatedAt: string }
    const detail = responses(object({ ...channel, recipients }))
    const receipt = { sendId: string, status: { type: 'string', enum: ['pending'] }, total }
    const report = {
      ...receipt, message: { ...nullable, description: 'Texto do envio ou null para envios antigos.' },
      createdAt: string, finishedAt: nullable,
      status: { type: 'string', enum: ['pending', 'running', 'completed', 'completed_with_errors', 'interrupted'] }
    }
    const results = { type: 'array', items: object({
      recipient: string, status: { type: 'string', enum: ['pending', 'sent', 'failed', 'interrupted'] },
      messageId: nullable, error: nullable
    }) }
    const selection = {
      recipients: { type: 'array', items: destination },
      channelIds: { type: 'array', items: { ...string, format: 'uuid' } }
    }
    const batch = '/api/messages/batch'
    protectedApp.post<{ Body: Selection }>(batch + '/preview', {
      schema: { summary: 'Rever destinos únicos de uma seleção múltipla', body: object(selection),
        response: responses(object({ recipients, version: string })) }
    }, async req => channels.preview(req.body))
    protectedApp.post<{ Body: Selection & { message: string, version: string } }>(batch, {
      config: { rateLimit: { max: 10 } },
      schema: { summary: 'Enviar à seleção revista', body: object({ ...selection, version: string, message }),
        response: responses(object(receipt), 202) }
    }, async ({ body }, reply) => reply.code(202).send(channels.submitBatch(body, body.message, body.version)))
    protectedApp.get<{ Params: { sendId: string } }>(batch + '/:sendId', {
      schema: { summary: 'Consultar resultados da seleção múltipla', params: object({ sendId: string }),
        response: responses(object({ ...report, results })) }
    }, async req => channels.batchHistory(req.params.sendId))
    const mode = { type: 'string', enum: ['person', 'group', 'channel', 'batch'] }
    const historyStatus = { type: 'string', enum: [...report.status.enum, 'sent', 'failed'] }
    const historyItem = object({
      ...report, status: historyStatus, mode, target: string, name: nullable, messageId: nullable, error: nullable
    })
    protectedApp.get<{ Querystring: HistoryQuery }>('/api/history', {
      schema: {
        tags: ['Histórico'], summary: 'Listar envios da conta, 30 por página',
        querystring: { type: 'object', additionalProperties: false, properties: {
          mode, status: historyStatus, q: { ...string, maxLength: 256 },
          offset: { ...string, pattern: '^[0-9]{1,9}$' }
        } },
        response: responses(object({ items: { type: 'array', items: historyItem }, hasMore: boolean }))
      }
    }, async req => channels.allHistory(req.query))
    protectedApp.delete<{ Params: { sendId: string } }>('/api/history/:sendId', {
      schema: { tags: ['Histórico'], summary: 'Excluir um envio terminado e os respetivos resultados locais',
        params: object({ sendId: string }), response: responses(object({ deleted: boolean })) }
    }, async req => channels.deleteSend(req.params.sendId))
    type Route = { Params: { id: string } }
    protectedApp.get(base, {
      schema: { tags, summary: 'Listar canais da conta', response: responses({ type: 'array', items: object(channel) }) }
    }, async () => channels.list())
    protectedApp.post<{ Body: ChannelInput }>(base, {
      schema: { tags, summary: 'Criar canal', body, response: responses(object({ ...channel, recipients }), 201) }
    }, async (req, reply) => reply.code(201).send(channels.save(req.body)))
    protectedApp.get<Route>(item, {
      schema: { tags, summary: 'Consultar canal e destinatários', params, response: detail }
    }, async req => channels.get(req.params.id))
    protectedApp.put<Route & { Body: ChannelInput }>(item, {
      schema: { tags, summary: 'Substituir nome e destinatários', params, body, response: detail }
    }, async req => channels.save(req.body, req.params.id))
    protectedApp.delete<Route>(item, {
      schema: { tags, summary: 'Excluir canal e histórico', params, response: responses(object({ deleted: boolean })) }
    }, async req => channels.remove(req.params.id))
    protectedApp.post<Route & { Body: { message: string } }>(item + '/send', {
      config: { rateLimit: { max: 10 } },
      schema: { tags, summary: 'Agendar envio sequencial', params, body: object({ message }),
        response: responses(object(receipt), 202) }
    }, async (req, reply) => reply.code(202).send(channels.submit(req.params.id, req.body.message)))
    protectedApp.get<Route>(item + '/sends', {
      schema: { tags, summary: 'Listar envios do canal', params, response: responses({ type: 'array', items: object(report) }) }
    }, async req => channels.history(req.params.id))
    protectedApp.get<{ Params: { id: string, sendId: string } }>(item + '/sends/:sendId', {
      schema: { tags, summary: 'Consultar progresso e resultados por destinatário',
        params: object({ id: string, sendId: string }), response: responses(object({ ...report, results })) }
    }, async req => channels.history(req.params.id, req.params.sendId))
    protectedApp.post('/api/logout', {
      config: { rateLimit: { max: 5 } },
      schema: {
        summary: 'Apagar a sessão local e iniciar um novo vínculo',
        response: responses(object({ remoteLogoutRequested: boolean }))
      }
    }, async () => wa.logout())
  })
  return app
}
