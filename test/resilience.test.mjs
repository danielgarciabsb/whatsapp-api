import test from 'node:test'
import assert from 'node:assert/strict'
import { setTimeout as sleep } from 'node:timers/promises'
import { settings } from '../dist/config.js'
import { ApiError, Gateway } from '../dist/resilience.js'

test('circuito • erro local numa sondagem não o deixa suspenso para sempre', async t => {
  const gateway = new Gateway({ ...settings(), threshold: 1, cooldown: 15, timeout: 100, retries: 0 }, () => {})
  const controller = new AbortController()
  t.after(() => controller.abort())
  const account = { owner: 'A', signal: controller.signal }
  await assert.rejects(gateway.call(account, 'send', async () => { throw new Error('offline') }), /offline/)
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
