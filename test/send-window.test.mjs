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
  assert.deepEqual(controls.limits('B'), { intervalMs: 120000, hourly: 20, daily: 50, sendWindow: weekdays })
  assert.deepEqual(controls.limits('A'), { intervalMs: 73000, hourly: 10, daily: 35, sendWindow: weekdays })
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
  assert.throws(() => controls.record('A', '351910000000', true, 'fp'),
    error => error instanceof OutsideWindow && error.statusCode === 429 &&
      error.retryAfter === Math.ceil((Date.parse('2026-03-30T08:00Z') - closed) / 1000))
  assert.equal(db.prepare('SELECT count(*) AS n FROM send_usage').get().n, 0)
  Date.now = () => Date.parse('2026-03-27T09:00Z')
  controls.record('A', '351910000000', true, 'fp')
  assert.equal(db.prepare('SELECT count(*) AS n FROM send_usage').get().n, 1)
  assert.equal(controls.availability('A').at, Date.parse('2026-03-27T10:00Z'))
})
