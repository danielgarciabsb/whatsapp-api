// Copyright (c) 2026 https://github.com/danielgarciabsb
import test from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { settings } from '../dist/config.js'
import { SendControls, OutsideWindow } from '../dist/send-controls.js'

const weekdays = { enabled: true, days: [1, 2, 3, 4, 5], start: '09:00', end: '18:00', allDay: false, timeZone: 'Europe/Lisbon' }

test('limites iniciais e migração de contas com limites personalizados', t => {
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  db.exec(`CREATE TABLE send_limits(owner TEXT PRIMARY KEY,interval_ms INTEGER,hourly INTEGER,daily INTEGER);
    INSERT INTO send_limits VALUES ('A',73000,10,35)`)
  const controls = new SendControls(db, settings())
  const initialWindow = { ...weekdays, enabled: false }
  assert.deepEqual(controls.limits('B'), { intervalEnabled: true, intervalMs: 120000, hourly: 20, daily: 50, duplicateAlert: false, partialChannelSend: false, sendWindow: initialWindow })
  assert.deepEqual(controls.limits('A'), { intervalEnabled: true, intervalMs: 73000, hourly: 10, daily: 35, duplicateAlert: false, partialChannelSend: false, sendWindow: initialWindow })
  controls.save('A', { ...controls.limits('A'), partialChannelSend: true })
  assert.equal(controls.limits('A').partialChannelSend, true)
  assert.equal(controls.limits('B').partialChannelSend, false)
})

function check(from, to, options = {}) {
  const next = SendControls.nextAllowed(Date.parse(from), { ...weekdays, ...options })
  assert.equal(new Date(next).toISOString(), new Date(to).toISOString(), from)
}

test('horário • início incluído, fim excluído e fim de semana em Lisboa', () => {
  for (const date of ['2026-03-27T09:00Z', '2026-03-27T17:59:59.999Z']) check(date, date)
  for (const date of ['2026-03-27T18:00Z', '2026-03-28T11:00Z', '2026-03-30T07:30Z']) {
    check(date, '2026-03-30T08:00Z')
  }
  check('2026-10-23T17:05Z', '2026-10-26T09:00Z')
  check('2026-03-28T11:00Z', '2026-03-28T11:00Z', { enabled: false })
  check('2026-03-27T03:00Z', '2026-03-27T03:15Z', { timeZone: 'Asia/Kathmandu' })
})

test('horário • dia inteiro e noite de domingo para segunda', () => {
  const night = { days: [7], start: '22:00', end: '02:00', timeZone: 'UTC' }
  check('2026-01-04T01:00Z', '2026-01-04T22:00Z', night)
  check('2026-01-05T01:59Z', '2026-01-05T01:59Z', night)
  check('2026-01-05T02:00Z', '2026-01-11T22:00Z', night)
  check('2026-01-05T02:00Z', '2026-01-11T00:00Z', { ...night, allDay: true })
})

test('horário • hora inexistente e hora repetida na mudança de hora', () => {
  const sunday = { days: [7], start: '01:30', end: '02:15' }
  check('2026-03-29T00:00Z', '2026-03-29T01:00Z', sunday)
  check('2026-03-29T00:00Z', '2026-04-05T00:30Z', { ...sunday, end: '01:45' })
  check('2026-10-24T23:00Z', '2026-10-25T00:30Z', sunday)
  check('2026-10-25T00:50Z', '2026-10-25T01:30Z', { ...sunday, end: '01:45' })
  check('2026-10-25T01:05Z', '2026-10-25T01:30Z', sunday)
})

test('horário • disponibilidade, previsão e registo respeitam a janela', t => {
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  const controls = new SendControls(db, settings())
  controls.save('A', { intervalMs: 3600000, hourly: 2, daily: 3, sendWindow: weekdays })

  const friday = Date.parse('2026-03-27T09:00Z')
  assert.deepEqual(controls.availability('A', undefined, friday), {
    at: friday, hourly: 0, daily: 0
  })
  assert.equal(controls.availability('A', undefined, Date.parse('2026-03-28T11:00Z')).at,
    Date.parse('2026-03-30T08:00Z'))

  const reserve = controls.projection('A', Date.parse('2026-03-27T16:30Z'))
  const first = Date.parse('2026-03-27T16:30Z')
  assert.equal(reserve(first), first)
  assert.equal(reserve(first), Date.parse('2026-03-27T17:30Z'))
  assert.equal(reserve(first), Date.parse('2026-03-30T08:00Z'))

  controls.setIntervalEnabled('A', false)
  assert.equal(controls.limits('B').intervalEnabled, true)
  const immediate = controls.projection('A', first)
  assert.equal(immediate(first), first)
  assert.equal(immediate(first), first)
  assert.equal(immediate(first), first + 3600000)
  assert.equal(immediate(first), Date.parse('2026-03-30T08:00Z'))
  controls.setIntervalEnabled('A', true)
  const restored = controls.projection('A', first)
  assert.equal(restored(first), first)
  assert.equal(restored(first), first + 3600000)
})

test('horário • registo fora da janela é rejeitado sem consumir quota', t => {
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  const controls = new SendControls(db, settings())
  controls.save('A', { intervalMs: 3600000, hourly: 10, daily: 10, sendWindow: weekdays })
  const closed = Date.parse('2026-03-28T11:00Z')
  const originalNow = Date.now
  t.after(() => { Date.now = originalNow })
  Date.now = () => closed
  assert.throws(() => controls.record('A', '351910000000', 'fp'),
    error => error instanceof OutsideWindow && error.statusCode === 429 &&
      error.retryAfter === Math.ceil((Date.parse('2026-03-30T08:00Z') - closed) / 1000))
  assert.equal(db.prepare('SELECT count(*) AS n FROM send_usage').get().n, 0)
  Date.now = () => Date.parse('2026-03-27T09:00Z')
  controls.record('A', '351910000000', 'fp')
  assert.equal(db.prepare('SELECT count(*) AS n FROM send_usage').get().n, 1)
  assert.equal(controls.availability('A').at, Date.parse('2026-03-27T10:00Z'))
})

test('janelas comuns • sobreposição, meia-noite, horas repetidas e mudanças de fuso', () => {
  const utc = { ...weekdays, timeZone: 'UTC' }
  const next = (from, ...windows) => SendControls.nextCommon(Date.parse(from), windows)
  const monday = '2026-01-05T09:00Z'
  assert.equal(next(monday, utc, utc), Date.parse(monday))
  assert.equal(next(monday, utc, { ...utc, start: '15:00', end: '21:00' }), Date.parse('2026-01-05T15:00Z'))
  assert.equal(next(monday, utc, { ...utc, start: '18:00', end: '21:00' }), Infinity)
  assert.equal(next(monday, { ...utc, days: [1], start: '23:00', end: '02:00' },
    { ...utc, days: [2], allDay: true }), Date.parse('2026-01-06T00:00Z'))
  const repeated = { ...weekdays, days: [7], start: '01:30', end: '01:45' }
  assert.equal(next('2026-10-25T00:50Z', repeated, { ...utc, allDay: true, days: [7] }),
    Date.parse('2026-10-25T01:30Z'))
  assert.equal(next(monday, { ...utc, start: '08:00', end: '09:00' }, weekdays), Date.parse('2026-03-30T08:00Z'))
  assert.equal(next(monday, { ...utc, start: '20:00', end: '21:00' }, weekdays), Infinity)
})

test('horários múltiplos • três aberturas comuns, fim excluído e mudança de hora', () => {
  const base = { enabled: true, days: [1, 2, 3, 4, 5], allDay: false, timeZone: 'Europe/Lisbon' }
  const global = { ...base, intervals: [{ start: '09:00', end: '11:00' }, { start: '12:00', end: '18:00' }] }
  const channel = { ...base, intervals: [{ start: '10:00', end: '13:00' }, { start: '15:00', end: '19:00' }] }
  const at = hour => Date.UTC(2026, 0, 5, hour)
  for (const [from, to] of [[9, 10], [10, 10], [11, 12], [12, 12], [13, 15], [15, 15], [17, 17], [18, 34]]) {
    assert.equal(SendControls.nextCommon(at(from), [global, channel]), at(to))
  }
  const sunday = { ...base, days: [7], intervals: [{ start: '01:15', end: '01:30' }, { start: '03:00', end: '04:00' }] }
  for (const [from, to] of [['2026-03-29T00:50Z', '2026-03-29T02:00Z'], ['2026-10-25T00:45Z', '2026-10-25T01:15Z']]) {
    assert.equal(SendControls.nextAllowed(Date.parse(from), sunday), Date.parse(to))
    assert.equal(SendControls.nextCommon(Date.parse(from), [sunday, sunday]), Date.parse(to))
  }
})

test('previsão • respeita o intervalo desde a submissão efetiva mesmo após um commit lento', t => {
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  const controls = new SendControls(db, settings())
  controls.save('A', { sendWindow: weekdays })
  const start = Date.parse('2026-03-27T17:57:59.950Z')
  t.mock.timers.enable({ apis: ['Date'], now: start })
  controls.record('A', '351910000000', 'fp')
  t.mock.timers.tick(100)
  controls.submitted('A')
  const now = Date.now()
  const reserve = controls.projection('A', now)
  const available = controls.availability('A').at
  assert.equal(available, Date.parse('2026-03-30T08:00:00Z'))
  assert.equal(reserve(now, false), available)
  assert.equal(reserve(now), available)
  assert.equal(reserve(now), available + 120000)
  assert.equal(controls.projection('B', now)(now), now)
  assert.equal(controls.availability('A').at, available)
})
