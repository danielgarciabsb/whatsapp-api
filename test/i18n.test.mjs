// Copyright (c) 2026 https://github.com/danielgarciabsb
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { catalogs } from '../dist/i18n.js'
import { automaticFor, snapshot, resolveMessage } from '../dist/placeholders.js'

const phone = '351912345678'
const date = new Date('2026-12-23T14:35:00Z')
const fallback = catalogs['pt-PT']
const variables = text => text.match(/\{[a-z]+\}/g)?.sort() ?? []

test('all catalogs share keys and interpolation variables', () => {
  for (const code of ['pt-PT', 'pt-BR', 'en', 'es', 'fr', 'de', 'it', 'nl', 'zh', 'hi', 'ar', 'bn', 'ru', 'ur', 'id']) assert.ok(catalogs[code])
  for (const [locale, catalog] of Object.entries(catalogs)) {
    for (const section of ['ui', 'chat', 'guide', 'fields', 'greetings']) {
      assert.deepEqual(Object.keys(catalog[section]).sort(), Object.keys(fallback[section]).sort(), locale)
      for (const [key, value] of Object.entries(catalog[section])) {
        assert.ok(value, locale + key)
        if (section === 'ui' || section === 'chat') assert.deepEqual(variables(value), variables(fallback[section][key]), locale + key)
      }
    }
  }
})

test('localized aliases, examples and snapshot replay at the same instant', () => {
  for (const locale of Object.keys(catalogs)) {
    const fields = automaticFor(locale)
    assert.equal(fields.length, 13)
    const source = fields.map(item => '{' + item.name + '}').join('|')
    const data = snapshot(source, 'UTC', [phone], () => undefined, locale)
    const render = snapshot => resolveMessage(source, snapshot, phone, 'João Silva', date)
    const actual = render(data)
    assert.equal(actual, render(JSON.parse(JSON.stringify(data))))
    assert.deepEqual(actual.split('|'), fields.map(item => item.example))
    assert.ok(actual.includes(new Intl.DateTimeFormat(locale, { weekday: 'long' }).format(date)))
    assert.ok(actual.includes(new Intl.DateTimeFormat(locale, { month: 'long' }).format(date)))
  }
})

test('legacy custom aliases override automatic fields, including phone fields in groups', () => {
  const source = '{name}/{nome}/{{name}}/{number}/{greeting}'
  const data = snapshot(source, 'UTC', ['12345@g.us'], key => ({ name: '{nome}', number: 'custom' })[key], 'en')
  assert.equal(resolveMessage(source, data, '12345@g.us', 'A B', date), '{nome}/A B/{name}/custom/Good afternoon')
  assert.throws(() => snapshot('{formatted_number}', 'UTC', ['12345@g.us'], () => undefined))
})

test('all languages resolve the same canonical and localized dates and greetings', () => {
  for (const [locale, { fields, greetings }] of Object.entries(catalogs)) {
    const source = '{saudacao}|{' + fields.saudacao.name + '}|{monthname}|{weekday}|{date}|{time}'
    const data = snapshot(source, 'UTC', [phone], () => undefined, locale)
    for (const [hour, greeting] of [[5, greetings.morning], [12, greetings.afternoon], [19, greetings.evening]]) {
      const now = new Date(Date.UTC(2026, 11, 23, hour, 35))
      const format = options => new Intl.DateTimeFormat(locale, { timeZone: 'UTC', ...options }).format(now)
      assert.deepEqual(resolveMessage(source, data, phone, undefined, now).split('|'), [
        greeting, greeting, format({ month: 'long' }), format({ weekday: 'long' }),
        locale === 'pt-PT' ? '23/12/2026' : format({ day: '2-digit', month: '2-digit', year: 'numeric' }),
        format({ hour: '2-digit', minute: '2-digit' })
      ])
    }
  }
})

test('admission rejects messages that exceed the limit even with shortest localized values', () => {
  for (const [locale, field] of [['pt-PT', '{saudacao}'], ['en', '{greeting}'], ['de', '{begruessung}']]) {
    assert.throws(() => snapshot('a'.repeat(4090) + field, 'UTC', [phone], () => undefined, locale), /4096/)
  }
})

test('translated guide keeps executable commands, paths and configuration keys', () => {
  for (const [locale, { guide }] of Object.entries(catalogs)) {
    for (const [key, source] of Object.entries(fallback.guide)) {
      for (const literal of ['API_TOKEN', 'BATCH_LIMIT', 'PORT', 'sessionStorage', 'iniciar.cmd', 'sh iniciar.sh',
        'npm ci --include=dev --ignore-scripts', 'npm run setup', 'npm run build', 'npm start',
        'docs/sistema.md', 'data/session.sqlite', 'data/channels.sqlite', 'http://localhost:3000', '.env']) {
        if (source.includes(literal)) assert.ok(guide[key].includes(literal), locale + ' ' + key + ' ' + literal)
      }
    }
  }
})

test('emoji search catalogs cover the entire picker', () => {
  const window = {}
  runInNewContext(readFileSync(new URL('../public/emojis.js', import.meta.url), 'utf8'), { window })
  const emojis = window.WHATSAPP_EMOJIS.flatMap(group => group.emojis)
  const directory = new URL('../public/emoji/', import.meta.url)
  for (const file of readdirSync(directory).filter(name => name.endsWith('.json'))) {
    const keywords = JSON.parse(readFileSync(new URL(file, directory), 'utf8'))
    for (const [emoji] of emojis) assert.ok(keywords[emoji]?.trim(), file + ' ' + emoji)
  }
})
