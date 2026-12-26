import test from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import sharp from 'sharp'
import { chromium } from 'playwright'
import { EventEmitter } from 'node:events'
import { settings } from '../dist/config.js'
import { buildApp } from '../dist/api.js'
import { ApiError } from '../dist/whatsapp.js'

const phone = '351912345678'
const group = { id: '120363012345678901@g.us', name: 'Projeto <teste>', canSend: true }

const testWindow = () => {
  const base = settings()
  return { ...base, sendWindow: { ...base.sendWindow, enabled: false } }
}

async function setup(t, mobile = false, config = {}, locale = 'pt-PT', firstTab = 'people') {
  const token = randomBytes(32).toString('hex')
  const sent = []
  const wa = {
    session: new EventEmitter(),
    status: 'connected', sessionId: 'session-A', owner: 'A',
    async prepare(to, text) {
      const recipientName = to === group.id ? group.name : this.contacts().find(contact => contact.phone === to)?.name
      return Object.assign((message = text, image) => this.send(to, message, image), { recipientName })
    },
    account() { return { owner: this.owner, sessionId: this.sessionId, signal: new AbortController().signal } },
    getStatus() { return { status: this.status, sessionId: this.sessionId, paired: true, qrAvailable: false } },
    contacts() { return [{ name: 'João <Teste>', phone }, { name: 'Ana', phone: '351900000000' }] },
    groups() { return [group, { id: '12345@g.us', name: 'Avisos', canSend: false }] },
    async send(to, message, image) {
      sent.push({ to, message, ...(image ? { image } : {}) })
      return { id: 'msg-' + sent.length }
    }
  }
  const app = await buildApp(wa, token, ':memory:', { ...testWindow(), duplicateWindow: 0, requireConsent: false, interval: 0, ...config })
  const url = await app.listen({ port: 0, host: '127.0.0.1' })
  let browser
  t.after(async () => {
    try { await browser?.close() } finally { await app.close() }
  })
  browser = await chromium.launch()
  const page = await browser.newPage({
    ...(mobile
      ? { viewport: { width: 360, height: 640 }, isMobile: true, hasTouch: true }
      : { viewport: { width: 1280, height: 800 } }),
    ...(locale ? { locale } : {})
  })
  page.setDefaultTimeout(8000)
  await page.goto(url)
  const nativeDialogs = []
  page.on('dialog', dialog => {
    nativeDialogs.push(dialog.type())
    return dialog.dismiss()
  })
  t.after(() => assert.deepEqual(nativeDialogs, []))
  await page.fill('#token', token)
  await page.click('#access button[type=submit]')
  await page.waitForSelector('#new-message:enabled')
  if (firstTab === 'people') await page.click('#people-tab')
  return { page, wa, sent, token }
}

for(const [width,locale] of [[320,'ar'],[360,'pt-PT'],[1024,'en'],[390,'en'],[768,'ar'],[1440,'pt-PT']]) test(String(width),async t=>{
 const {page}=await setup(t,width<500,{interval:30000},locale)
 await page.setViewportSize({width,height:800})
 await page.evaluate(d=>document.documentElement.dataset.theme=d,[320,390,1024].includes(width)?'dark':'light')
 const shot=async name=>{
   await page.waitForTimeout(100)
   assert.ok(await page.evaluate(()=>[document.documentElement,...document.querySelectorAll('dialog[open],.time-steps,.time-steps input,.window-details')].every(el=>el.scrollWidth<=el.clientWidth)))
   await page.screenshot({path:'docs/ux-capturas/painel/depois/'+width+'-'+name+'.png'})
 }
 await page.click('#channels-tab')
 await page.click('#new-channel')
 await page.check('#channel-window-enabled')
 await page.locator('#channel-window-start').evaluate(el=>el.scrollIntoView({block:'center'}))
 await shot('channel')
 await page.click('#cancel-edit')
 await page.click('#settings')
 await page.check('#window-enabled')
 await page.locator('#window-start').evaluate(el=>el.scrollIntoView({block:'center'}))
 if(width===1440)await shot('window')
 await page.click('#window-start')
 await page.keyboard.type('1435')
 assert.equal(await page.inputValue('#window-start'),'14:35')
 await shot('settings')
 await page.click('[aria-controls="window-start"][data-minutes="1"]')
 assert.equal(await page.inputValue('#window-start'),'14:36')
 await page.check('#window-allday')
 assert.equal(await page.locator('#send-window .time-step:enabled').count(),0)
})
