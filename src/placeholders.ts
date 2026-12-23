import { parsePhoneNumberFromString } from 'libphonenumber-js'
import { ApiError } from './resilience.ts'

export const automatic = [
  ['nome', 'Nome completo do contacto ou grupo', 'João Silva'],
  ['primeironome', 'Primeiro nome ou nome do grupo', 'João'],
  ['numero', 'Número internacional', '351912345678'],
  ['numero_formatado', 'Número com formatação internacional', '+351 912 345 678'],
  ['data', 'Data do envio', '23/12/2026'],
  ['hora', 'Hora do envio', '14:35'],
  ['datahora', 'Data e hora do envio', '23/12/2026 14:35'],
  ['dia', 'Dia do mês', '23'],
  ['mes', 'Mês numérico', '12'],
  ['mesextenso', 'Nome do mês', 'dezembro'],
  ['ano', 'Ano do envio', '2026'],
  ['diasemana', 'Dia da semana', 'quarta-feira'],
  ['saudacao', 'Saudação conforme a hora', 'Boa tarde']
].map(([name, description, example]) => ({ name, description, example }))

export const reserved = new Set(automatic.map(item => item.name))
export const defaultZone = 'Europe/Lisbon'
export type Personalization = { resolvePlaceholders?: boolean, timeZone?: string }
export type Snapshot = { timeZone: string, values: Record<string, string> }
export const visibleText = String.raw`^(?![\s\S]*[\u0000\p{Cs}])[\s\S]*[^\s\p{Cc}\p{Cf}\p{M}\p{Default_Ignorable_Code_Point}\u2800]`
const visible = new RegExp(visibleText, 'u')
const temporal = /\{(?:data|hora|datahora|dia|mes|mesextenso|ano|diasemana|saudacao)\}/u
const tokens = /\{\{([^{}]*)\}\}|\{([^{}]*)\}/gu

export function references(message: string) {
  const names = new Set<string>()
  for (const match of message.matchAll(tokens)) {
    if (match[2] !== undefined) names.add(match[2])
  }
  return names
}

function clock(timeZone: string, now: Date) {
  const parts = (month: 'long' | '2-digit') => Object.fromEntries(
    new Intl.DateTimeFormat('pt-PT', {
      timeZone, year: 'numeric', month, day: '2-digit', weekday: 'long',
      hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
    }).formatToParts(now).map(({ type, value }) => [type, value]))
  const { day, month, year, hour, minute, weekday } = parts('2-digit')
  const data = [day, month, year].join('/')
  const hora = hour + ':' + minute
  return {
    data, hora, datahora: data + ' ' + hora, dia: day, mes: month, ano: year,
    mesextenso: parts('long').month, diasemana: weekday,
    saudacao: +hour < 5 || +hour >= 19 ? 'Boa noite' : +hour < 12 ? 'Bom dia' : 'Boa tarde'
  }
}

function fill(message: string, values: Record<string, string>) {
  let length = 0
  // Uma única passagem também impede que os valores introduzam novos placeholders.
  const text = message.replace(tokens, (_, literal, key) => {
    const value = literal !== undefined ? '{' + literal + '}' : values[key]
    length += Array.from(value).length
    if (length > 4096) throw new ApiError(400, 'A mensagem preenchida excede 4096 caracteres.')
    return value
  })
  if (Array.from(text).length > 4096) throw new ApiError(400, 'A mensagem preenchida excede 4096 caracteres.')
  if (!visible.test(text)) throw new ApiError(400, 'Mensagem preenchida inválida.')
  return text
}

const formatted = (phone: string) => parsePhoneNumberFromString('+' + phone)?.formatInternational() ?? '+' + phone

export function snapshot(message: string, timeZone = defaultZone, recipients: string[], lookup: (key: string) => string | undefined) {
  try {
    if (timeZone !== defaultZone) new Intl.DateTimeFormat('pt-PT', { timeZone })
  } catch {
    throw new ApiError(400, 'Fuso horário inválido.')
  }
  const names = references(message)
  const values: Record<string, string> = Object.create(null)
  const unknown = []
  for (const key of names) {
    if (reserved.has(key)) continue
    const value = lookup(key)
    if (value === undefined) unknown.push('{' + key + '}')
    else values[key] = value
  }
  if (unknown.length) throw new ApiError(400, 'Placeholders inexistentes: ' + unknown.join(', '))
  const formatPhone = names.has('numero_formatado')
  const phones = names.has('numero') || formatPhone
  if (phones) {
    const groups = recipients.filter(to => to.endsWith('@g.us'))
    if (groups.length) throw new ApiError(400, 'Placeholders de telefone incompatíveis com os grupos: ' + groups.join(', '))
  }
  // Limite inferior para campos que só se conhecem após a verificação ou no instante do envio.
  const minimum = {
    ...values, nome: 'x', primeironome: 'x', data: '00/00/0000', hora: '00:00', datahora: '00/00/0000 00:00',
    dia: '00', mes: '00', mesextenso: 'maio', ano: '0000', diasemana: 'sábado', saudacao: 'Bom dia'
  }
  for (const to of phones && recipients.length ? recipients : ['']) {
    fill(message, { ...minimum, numero: to || '12345678', numero_formatado: to && formatPhone ? formatted(to) : '+12345678' })
  }
  return { timeZone, values }
}

export function resolveMessage(message: string, snapshot: Snapshot, to: string, name?: string, now = new Date()) {
  if (!message.includes('{')) return message // Texto literal já validado na admissão.
  const nome = name?.trim() || to
  const group = to.endsWith('@g.us')
  return fill(message, {
    ...snapshot.values, ...(temporal.test(message) ? clock(snapshot.timeZone, now) : {}), nome,
    primeironome: group ? nome : nome.split(/\s+/u)[0],
    numero: to, numero_formatado: !group && message.includes('{numero_formatado}') ? formatted(to) : ''
  })
}
