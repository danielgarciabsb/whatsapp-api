import test from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { settings } from '../dist/config.js'
import { SendControls } from '../dist/send-controls.js'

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
