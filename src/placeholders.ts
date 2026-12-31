// Copyright (c) 2026 https://github.com/danielgarciabsb
import { parsePhoneNumberFromString } from 'libphonenumber-js'
import { ApiError } from './resilience.ts'
import { catalog, catalogs, fallback } from './i18n.ts'

const canonical = Object.keys(catalogs[fallback].fields)
const aliases = new Map<string, string>()
for (const language of Object.values(catalogs)) {
  for (const [id, field] of Object.entries(language.fields)) {
    if (aliases.has(field.name) && aliases.get(field.name) !== id) throw new Error('Ambiguous placeholder: ' + field.name)
    aliases.set(field.name, id)
  }
}
export const reserved = new Set(aliases.keys())
export const canonicalFields = canonical
export function aliasNames(id: string) {
  return Object.entries(catalogs).flatMap(([, language]) => {
    const field = language.fields[id]
    return field ? [field.name] : []
  })
}

export function automaticFor(locale = fallback, custom = new Set<string>()) {
  const examples = { ...clock('UTC', new Date('2026-12-23T14:35Z'), locale),
    nome: 'João Silva', primeironome: 'João', numero: '351912345678', numero_formatado: '+351 912 345 678' }
  return canonical.map(id => {
    const { name, description } = catalog(locale).fields[id] ?? catalogs[fallback].fields[id]
    return { name: custom.has(name) ? id : name, description, example: examples[id as keyof typeof examples],
      aliases: aliasNames(id) }
  })
}

export const defaultZone = 'Europe/Lisbon'
export type Personalization = { locale?: string, resolvePlaceholders?: boolean, timeZone?: string, placeholderRevisions?: Record<string, string> }
export type Snapshot = { locale?: string, timeZone: string, values: Record<string, string>, revisions?: Record<string, string> }
export const visibleText = String.raw`^(?![\s\S]*[\u0000\p{Cs}])[\s\S]*[^\s\p{Cc}\p{Cf}\p{M}\p{Default_Ignorable_Code_Point}\u2800]`
const visible = new RegExp(visibleText, 'u')
const tokens = /\{\{([^{}]*)\}\}|\{([^{}]*)\}/gu

export function references(message: string) {
  const names = new Set<string>()
  for (const match of message.matchAll(tokens)) {
    if (match[2] !== undefined) names.add(match[2])
  }
  return names
}

function clock(timeZone: string, now: Date, locale: string) {
  const format = (options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(locale, { timeZone, ...options })
  const parts = format({ year: 'numeric', month: '2-digit', day: '2-digit' })
  const { day, month, year } = Object.fromEntries(parts.formatToParts(now).map(part => [part.type, part.value]))
  const hour = Number(format({ hour: 'numeric', hourCycle: 'h23', numberingSystem: 'latn' }).formatToParts(now)
    .find(part => part.type === 'hour')!.value)
  const data = locale === fallback ? [day, month, year].join('/') : parts.format(now)
  const hora = format({ hour: '2-digit', minute: '2-digit' }).format(now)
  const period = hour < 5 || hour >= 19 ? 'evening' : hour < 12 ? 'morning' : 'afternoon'
  return {
    data, hora, datahora: data + ' ' + hora, dia: day, mes: month, ano: year,
    mesextenso: format({ month: 'long' }).format(now), diasemana: format({ weekday: 'long' }).format(now),
    saudacao: catalog(locale).greetings[period] ?? catalogs[fallback].greetings[period]
  }
}

export function automaticReferences(message: string, values: Record<string, string>) {
  const ids = new Set<string>()
  for (const name of references(message)) {
    const id = aliases.get(name)
    if (id && !Object.hasOwn(values, name)) ids.add(id)
  }
  return ids
}

function fill(message: string, values: Record<string, string>) {
  let length = 0
  // Uma única passagem também impede que os valores introduzam novos placeholders.
  const text = message.replace(tokens, (_, literal, key) => {
    const value = literal !== undefined ? '{' + literal + '}' : Object.hasOwn(values, key) ? values[key] : values[aliases.get(key)!]
    length += Array.from(value).length
    if (length > 4096) throw new ApiError(400, 'A mensagem preenchida excede 4096 caracteres.')
    return value
  })
  if (Array.from(text).length > 4096) throw new ApiError(400, 'A mensagem preenchida excede 4096 caracteres.')
  if (!visible.test(text)) throw new ApiError(400, 'Mensagem preenchida inválida.')
  return text
}

const formatted = (phone: string) => parsePhoneNumberFromString('+' + phone)?.formatInternational() ?? '+' + phone

// Format each month, weekday and time period once per locale for admission checks.
const minimums = new Map<string, Record<string, string>>()
function minimumClock(locale: string) {
  const cached = minimums.get(locale)
  if (cached) return cached
  const shortest: Record<string, string> = {}
  for (let index = 0; index < 12; index++) {
    const now = new Date(Date.UTC(2026, index, 1, index * 2))
    for (const [key, value] of Object.entries(clock('UTC', now, locale))) {
      if (!shortest[key] || Array.from(value).length < Array.from(shortest[key]).length) shortest[key] = value
    }
  }
  // The first of each month need not cover every weekday.
  const weekday = new Intl.DateTimeFormat(locale, { weekday: 'long', timeZone: 'UTC' })
  for (let day = 1; day <= 7; day++) {
    const value = weekday.format(Date.UTC(2026, 0, day))
    if (Array.from(value).length < Array.from(shortest.diasemana).length) shortest.diasemana = value
  }
  minimums.set(locale, shortest)
  return shortest
}

export function snapshot(message: string, timeZone = defaultZone, recipients: string[], lookup: (key: string) => string | undefined, locale = fallback) {
  try {
    if (timeZone !== defaultZone) new Intl.DateTimeFormat('pt-PT', { timeZone })
  } catch {
    throw new ApiError(400, 'Fuso horário inválido.')
  }
  const keys = references(message)
  const values: Record<string, string> = Object.create(null)
  const unknown = []
  for (const key of keys) {
    if (canonical.includes(key)) continue
    const value = lookup(key)
    if (value !== undefined) values[key] = value
    else if (!reserved.has(key)) unknown.push('{' + key + '}')
  }
  if (unknown.length) throw new ApiError(400, 'Placeholders inexistentes: ' + unknown.join(', '))
  validateRecipients(message, { timeZone, values, locale }, recipients)
  return { timeZone, values, locale }
}

// Ao ampliar um agendamento, validar com os valores guardados na admissão.
export function validateRecipients(message: string, { values, locale = fallback }: Snapshot, recipients: string[]) {
  const names = automaticReferences(message, values)
  const formatPhone = names.has('numero_formatado')
  const phones = names.has('numero') || formatPhone
  if (phones) {
    const groups = recipients.filter(to => to.endsWith('@g.us'))
    if (groups.length) throw new ApiError(400, 'Placeholders de telefone incompatíveis com os grupos: ' + groups.join(', '))
  }
  // Limite inferior para campos que só se conhecem após a verificação ou no instante do envio.
  const minimum = { ...values, ...minimumClock(locale), nome: 'x', primeironome: 'x' }
  for (const to of phones && recipients.length ? recipients : ['']) {
    fill(message, { ...minimum, numero: to || '12345678', numero_formatado: to && formatPhone ? formatted(to) : '+12345678' })
  }
}

export function resolveMessage(message: string, snapshot: Snapshot, to: string, name?: string, now = new Date()) {
  if (!message.includes('{')) return message // Texto literal já validado na admissão.
  const nome = name?.trim() || to
  const group = to.endsWith('@g.us')
  const ids = automaticReferences(message, snapshot.values)
  const timed = [...ids].some(id => !['nome', 'primeironome', 'numero', 'numero_formatado'].includes(id))
  return fill(message, {
    ...snapshot.values, ...(timed ? clock(snapshot.timeZone, now, snapshot.locale ?? fallback) : {}), nome,
    primeironome: group ? nome : nome.split(/\s+/u)[0],
    numero: to, numero_formatado: !group && ids.has('numero_formatado') ? formatted(to) : ''
  })
}
