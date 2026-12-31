// Copyright (c) 2026 https://github.com/danielgarciabsb
import test from 'node:test'
import assert from 'node:assert/strict'
import { setTimeout as sleep } from 'node:timers/promises'
import { settings } from '../dist/config.js'
import { ApiError, Gateway, retryAfterDelay } from '../dist/resilience.js'

test('circuito • erro local numa sondagem não o deixa suspenso para sempre', async t => {
  const gateway = new Gateway({ ...settings(), threshold: 1, cooldown: 15, timeout: 100, retries: 0 }, () => {})
  const controller = new AbortController()
  t.after(() => controller.abort())
  const account = { owner: 'A', signal: controller.signal }
  await assert.rejects(gateway.call(account, 'send', async () => { throw new Error('offline') }),
    error => error instanceof ApiError && error.statusCode === 502 && error.message === 'Falha ao comunicar com o WhatsApp. Confirme o resultado antes de repetir.')
  assert.equal(gateway.circuits.send.state, 'open')
  await sleep(20)
  assert.equal(gateway.circuits.send.state, 'half_open')
  const local = new ApiError(429, 'Fora da janela')
  local.local = true
  await assert.rejects(gateway.call(account, 'send', async () => { throw local }), /Fora da janela/)
  assert.equal(gateway.circuits.send.probing, false)
  assert.equal(await gateway.call(account, 'send', async () => 'ok'), 'ok')
  assert.equal(gateway.circuits.send.state, 'closed')
})

test('circuito • normaliza erros externos crus por tipo e preserva ApiError e armazenamento', async t => {
  const config = { ...settings(), threshold: 1, cooldown: 15, timeout: 100, retries: 0 }
  const gateway = new Gateway(config, () => {})
  const controller = new AbortController()
  t.after(() => controller.abort())
  const account = { owner: 'A', signal: controller.signal }
  await assert.rejects(gateway.call(account, 'read', async () => { throw new Error('raw-secret') }),
    error => error instanceof ApiError && error.statusCode === 502 && error.message === 'Falha ao consultar o WhatsApp.' && !error.message.includes('raw-secret'))
  await assert.rejects(gateway.call(account, 'send', async () => { throw new Error('raw-secret') }),
    error => error instanceof ApiError && error.statusCode === 502 && error.message === 'Falha ao comunicar com o WhatsApp. Confirme o resultado antes de repetir.' && !error.message.includes('raw-secret'))
  await sleep(20)
  const explicit = new ApiError(403, 'Sem permissão.')
  await assert.rejects(gateway.call(account, 'read', async () => { throw explicit }), error => error === explicit)
  await sleep(20)
  const storage = Object.assign(new Error('storage-secret'), { code: 'ERR_SQLITE_ERROR' })
  await assert.rejects(gateway.call(account, 'send', async () => { throw storage }), error => error === storage)
})

test('Retry-After • ignora valores malformados e prazos não representáveis', () => {
  const now = Date.UTC(2026, 0, 1)
  for (const invalid of ['1e308', '0x10', '9'.repeat(30), '2030-01-01', '1.2', -1, Infinity]) {
    assert.equal(retryAfterDelay(invalid, now), 0, String(invalid))
  }
  assert.equal(retryAfterDelay(' 120 ', now), 120000)
  assert.equal(retryAfterDelay(new Date(now + 60000).toUTCString(), now), 60000)
  assert.equal(retryAfterDelay(new Date(now - 60000).toUTCString(), now), 0)
})

test('Retry-After • o circuito reconhece Headers e nomes de cabeçalho sem distinguir maiúsculas', async () => {
  for (const headers of [new Headers({ 'retry-after': '30' }), { 'RETRY-AFTER': '30' }]) {
    const gateway = new Gateway({ ...settings(), threshold: 5, retries: 0 }, () => {})
    const account = { owner: 'A', signal: new AbortController().signal }
    await assert.rejects(gateway.call(account, 'read', async () => {
      throw { response: { status: 429, headers } }
    }), error => error.statusCode === 503 && error.retryAfter === 30)
    assert.equal(gateway.state, 'open')
  }
})
