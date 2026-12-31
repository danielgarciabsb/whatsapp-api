// Copyright (c) 2026 https://github.com/danielgarciabsb
import { readFileSync, readdirSync } from 'node:fs'

type Catalog = {
  label: string
  dir: 'ltr' | 'rtl'
  fields: Record<string, { name: string, description: string }>
  greetings: { morning: string, afternoon: string, evening: string }
  ui: Record<string, string>
  chat: Record<string, string>
  guide: Record<string, string>
}
const directory = new URL('../public/locales/', import.meta.url)
export const fallback = 'pt-PT'
export const catalogs: Record<string, Catalog> = Object.fromEntries(
  readdirSync(directory).filter(file => file.endsWith('.json')).map(file => [
    file.slice(0, -5), JSON.parse(readFileSync(new URL(file, directory), 'utf8'))
  ]))
export const locales = Object.keys(catalogs)
export const catalog = (locale: string) => Object.hasOwn(catalogs, locale) ? catalogs[locale] : catalogs[fallback]

// Existing API consumers and stored history retain the original Portuguese error.
const errors = new Map(Object.entries(catalogs[fallback].ui).map(([key, text]) => [text, key]))
export function failureDetails(error: string) {
  if (/^O (destinatário|grupo|canal) [\s\S]+ foi bloqueado\.$/.test(error)) return { error, errorKey: 'recipientBlocked' }
  const blocked = /^Não é possível enviar a mensagem\. Há (\d+) destinatários bloqueados\.$/.exec(error)
  if (blocked) return { error, errorKey: 'recipientBlocked', params: { count: Number(blocked[1]) } }
  const match = /^Máximo de (\d+) destinos por envio\.$/.exec(error)
  if (match) return { error, errorKey: 'batchLimit', params: { count: Number(match[1]) } }
  for (const key of ['unknownPlaceholders', 'phoneGroups', 'placeholderInUse']) {
    const prefix = catalogs[fallback].ui[key]
    if (error.startsWith(prefix)) return { error, errorKey: key, params: { detail: error.slice(prefix.length) } }
  }
  return { error, errorKey: errors.get(error) }
}
