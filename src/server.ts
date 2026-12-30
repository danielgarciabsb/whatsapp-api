import { existsSync, mkdirSync } from 'node:fs'
import { saveApiTokenFile, type SaveApiToken } from './api-token-file.ts'
import { buildApp } from './api.ts'
import { WhatsApp } from './whatsapp.ts'

process.umask(0o077)
const dotenvExists = existsSync('.env')
const tokenFromEnvironment = process.env.API_TOKEN !== undefined
if (dotenvExists) process.loadEnvFile()
const saveApiToken: SaveApiToken | undefined = dotenvExists && !tokenFromEnvironment
  ? (previous, next) => {
      saveApiTokenFile('.env', previous, next)
      process.env.API_TOKEN = next
    }
  : undefined
const port = Number(process.env.PORT ?? 3000)
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PORT inválido.')
const host = process.env.CONTAINER === 'true' ? '0.0.0.0' : '127.0.0.1'
mkdirSync('data', { recursive: true, mode: 0o700 })
const wa = new WhatsApp('data/session.sqlite')
const logging = process.env.LOG_HTTP === 'true' || process.argv.includes('--http-log')
const app = await buildApp(wa, process.env.API_TOKEN ?? '', 'data/channels.sqlite', undefined, logging, 'data/chat.sqlite', saveApiToken)
app.addHook('onClose', async () => wa.stop())

try {
  await wa.start()
  await app.listen({ port, host })
  console.log(`Painel disponível em http://localhost:${port}`)
} catch {
  console.error('Falha ao iniciar. Verifique a porta e as permissões de data/.')
  await app.close()
  process.exitCode = 1
}
let closing = false
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => {
    if (closing) return
    closing = true
    setTimeout(() => process.exit(1), 25000).unref()
    void app.close().catch(() => { process.exitCode = 1 })
  })
}
