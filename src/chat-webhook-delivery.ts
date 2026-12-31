// Copyright (c) 2026 https://github.com/danielgarciabsb
import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from 'node:crypto'
import { closeSync, constants, fstatSync, linkSync, openSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import { validateHeaderName, validateHeaderValue } from 'node:http'
import { ApiError } from './resilience.ts'

export const webhookAuthTypes = ['apiKey', 'basic'] as const
export const webhookMaxEntries = 32
export const webhookMaxHeaderName = 128
export const webhookMaxSecret = 4096
type AuthType = typeof webhookAuthTypes[number]
type EntryInput = { id?: string, enabled: boolean, name?: string, value?: string, username?: string }
type CredentialInput = EntryInput & { type: AuthType }
export type WebhookDeliveryInput = { enabledTypes: AuthType[], credentials: CredentialInput[], headers: EntryInput[] }
type Entry = Omit<EntryInput, 'id' | 'value'> & { id: string, type: AuthType | 'header', value: string }
type Config = { enabledTypes: AuthType[], entries: Entry[] }
type StoredConfig = {
  enabledTypes: (AuthType | 'bearer')[]
  entries: (Entry | (Omit<Entry, 'type'> & { type: 'bearer' }))[]
}
type SecretField = 'username' | 'value'

const nonceLength = 12
const authTagLength = 16
const sealedPrefixLength = nonceLength + authTagLength

const protectedHeaders = new Set([
  'connection', 'content-encoding', 'content-length', 'content-type', 'expect', 'host', 'http2-settings', 'idempotency-key',
  'keep-alive', 'te', 'trailer', 'transfer-encoding', 'upgrade', 'via'
])

function invalid(key: string, message: string, status = 400) {
  const error = new ApiError(status, message)
  error.errorKey = key
  return error
}

function invalidDelivery() {
  return invalid('chatWebhookInvalidDelivery', 'Verifique os nomes e os valores das credenciais e dos cabeçalhos.')
}

function newValuesRequired() {
  return invalid('chatWebhookOriginChanged', 'Para mudar de origem, substitua todos os valores guardados ou remova as entradas.')
}

function headerName(entry: Pick<Entry, 'type' | 'name'>) {
  return entry.type === 'basic' ? 'Authorization' : entry.name!
}

function activeEntries(config: Config) {
  return config.entries.filter(entry => entry.enabled && (entry.type === 'header' || config.enabledTypes.includes(entry.type)))
}

function checkName(name: string) {
  try { validateHeaderName(name) } catch { throw invalidDelivery() }
  const lower = name.toLowerCase()
  if (protectedHeaders.has(lower) || lower.startsWith('proxy-')) {
    throw invalid('chatWebhookProtectedHeader', 'Este cabeçalho está reservado ao transporte do webhook.')
  }
}

function checkSecret(type: Entry['type'], field: SecretField, value: string) {
  if (type === 'basic') {
    if (/[\u0000-\u001f\u007f]/u.test(value) || (field === 'username' && value.includes(':'))) throw invalidDelivery()
  } else {
    try { validateHeaderValue('webhook', value) } catch { throw invalidDelivery() }
  }
}

function checkConflicts(config: Config) {
  const names = new Set<string>()
  for (const entry of activeEntries(config)) {
    const name = headerName(entry).toLowerCase()
    if (names.has(name)) throw invalid('chatWebhookHeaderConflict', 'As entradas ativas precisam de nomes de cabeçalho diferentes.')
    names.add(name)
  }
}

export function webhookDeliveryMetadata(stored: string | null) {
  if (!stored) return undefined
  const { enabledTypes, entries } = JSON.parse(stored) as StoredConfig
  return {
    enabledTypes: enabledTypes.filter(type => type !== 'bearer'),
    credentials: entries.filter(({ type }) => type === 'apiKey' || type === 'basic')
      .map(({ id, type, enabled, name }) => ({ id, type, enabled, name })),
    headers: entries.filter(({ type }) => type === 'header').map(({ id, enabled, name }) => ({ id, enabled, name }))
  }
}

export class WebhookCredentialsUnavailable extends Error {}

export class WebhookCredentials {
  private keyPath?: string
  private memoryKey?: Buffer

  constructor(databasePath: string) {
    if (databasePath !== ':memory:') this.keyPath = databasePath + '.webhook-key'
  }

  private readKey(create: boolean): Buffer {
    const path = this.keyPath
    if (!path) {
      if (create) this.memoryKey ??= randomBytes(32)
      if (!this.memoryKey) throw new WebhookCredentialsUnavailable()
      return this.memoryKey
    }

    try {
      const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
      try {
        const stat = fstatSync(fd)
        if (!stat.isFile() || stat.size !== 32 || (process.platform !== 'win32' && (stat.mode & 0o077) !== 0)) {
          throw new WebhookCredentialsUnavailable()
        }
        return readFileSync(fd)
      } finally { closeSync(fd) }
    } catch (error) {
      if (!create || (error as NodeJS.ErrnoException).code !== 'ENOENT') throw new WebhookCredentialsUnavailable()
    }

    const key = randomBytes(32)
    const temporary = path + '.' + randomUUID()
    try {
      writeFileSync(temporary, key, { flag: 'wx', mode: 0o600, flush: true })
      linkSync(temporary, path)
      return key
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') return this.readKey(false)
      throw new WebhookCredentialsUnavailable()
    } finally { try { unlinkSync(temporary) } catch {} }
  }

  private context(owner: string, origin: string | undefined, entry: Entry, field: SecretField) {
    return Buffer.from(JSON.stringify([owner, origin, entry.id, entry.type, field]))
  }

  save(owner: string, previousUrl: string, url: string, stored: string | null, input?: WebhookDeliveryInput) {
    const previousOrigin = URL.parse(previousUrl)?.origin
    const origin = URL.parse(url)?.origin
    const originChanged = previousOrigin !== origin
    const previous = stored ? JSON.parse(stored) as StoredConfig : undefined
    if (!input) {
      if (originChanged && previous?.entries.length) throw newValuesRequired()
      return stored
    }

    const replacements: { entry: Entry, field: SecretField, value: string }[] = []
    const existing = new Map(previous?.entries.map(entry => [entry.id, entry]))
    const entries = [
      ...input.credentials,
      ...input.headers.map(entry => ({ ...entry, type: 'header' as const }))
    ].map(({ id, type, enabled, name, value, username }): Entry => {
      const old = id ? existing.get(id) : undefined
      if (id && old?.type !== type) throw invalidDelivery()
      if (id) existing.delete(id)
      const entry: Entry = { id: id ?? randomUUID(), type, enabled, name, value: old?.value ?? '', username: old?.username }
      checkName(headerName(entry))
      const fields: SecretField[] = type === 'basic' ? ['username', 'value'] : ['value']
      for (const field of fields) {
        const replacement = field === 'value' ? value : username
        if (replacement !== undefined) {
          checkSecret(type, field, replacement)
          replacements.push({ entry, field, value: replacement })
        } else if (old && originChanged) {
          throw newValuesRequired()
        } else if (!entry[field]) {
          throw invalidDelivery()
        }
      }
      return entry
    })
    const config = { enabledTypes: webhookAuthTypes.filter(type => input.enabledTypes.includes(type)), entries }
    checkConflicts(config)

    if (replacements.length) {
      try {
        const key = this.readKey(true)
        for (const { entry, field, value } of replacements) {
          const nonce = randomBytes(nonceLength)
          const cipher = createCipheriv('aes-256-gcm', key, nonce, { authTagLength })
          cipher.setAAD(this.context(owner, origin, entry, field))
          const bytes = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()])
          entry[field] = Buffer.concat([nonce, cipher.getAuthTag(), bytes]).toString('base64')
        }
      } catch {
        throw invalid('chatWebhookSecretsUnavailable', 'Os valores protegidos do webhook estão indisponíveis.', 503)
      }
    }
    return JSON.stringify(config)
  }

  headers(owner: string, url: string, stored: string | null) {
    if (!stored) return {}
    try {
      const { enabledTypes, entries: saved } = JSON.parse(stored) as StoredConfig
      // Do not deliver without an authentication header the owner enabled.
      if (enabledTypes.includes('bearer') && saved.some(entry => entry.type === 'bearer' && entry.enabled)) {
        throw new WebhookCredentialsUnavailable()
      }
      const config = {
        enabledTypes: enabledTypes.filter(type => type !== 'bearer'),
        entries: saved.filter(entry => entry.type !== 'bearer')
      }
      const entries = activeEntries(config)
      if (!entries.length) return {}
      checkConflicts(config)
      const key = this.readKey(false)
      const origin = URL.parse(url)?.origin
      return Object.fromEntries(entries.map(entry => {
        const read = (field: SecretField) => {
          const sealed = Buffer.from(entry[field]!, 'base64')
          const decipher = createDecipheriv('aes-256-gcm', key, sealed.subarray(0, nonceLength), { authTagLength })
          decipher.setAAD(this.context(owner, origin, entry, field))
          decipher.setAuthTag(sealed.subarray(nonceLength, sealedPrefixLength))
          return Buffer.concat([decipher.update(sealed.subarray(sealedPrefixLength)), decipher.final()]).toString('utf8')
        }
        const name = headerName(entry)
        checkName(name)
        const value = read('value')
        const header = entry.type === 'basic' ? 'Basic ' + Buffer.from(read('username') + ':' + value).toString('base64')
          : value
        validateHeaderValue(name, header)
        return [name, header]
      }))
    } catch { throw new WebhookCredentialsUnavailable() }
  }
}
