// 0.21: svaret syns direkt, utan att vänta på ljudet, och svarsrutan lämnar aldrig ett tomt fält.
import test, { after, before } from 'node:test'
import assert from 'node:assert/strict'
import { importFile, knowledge, newPage, openBrowser, read, startServer, step } from './helpers.mjs'

let server, browser
before(async () => {
  server = await startServer(4361)
  browser = await openBrowser()
})
after(async () => {
  await browser?.close()
  server?.stop()
})

test('svarsrutan ligger ovanpå frågan och väntar inte på ljudets fördröjning', async () => {
  const { page, errors } = await newPage(browser, server.url)
  const K = knowledge(read('exempel-ordlista.json').words)
  await importFile(page, 'exempel-ordlista.json')
  // Som med trådlösa hörlurar.
  await page.evaluate(() => document.documentElement.style.setProperty('--lag', '300ms'))
  await page.click('.nav-item:nth-of-type(1)')
  await page.click('text=Starta')
  let seen = 0
  for (let i = 0; i < 80 && seen < 4; i++) {
    const before = await page.$eval('.session-body', (e) => e.getBoundingClientRect().bottom).catch(() => null)
    const type = await step(page, K)
    if (type === 'summary') break
    if (!type || ['sheet', 'intro'].includes(type)) continue
    seen++
    const now = await page.evaluate(() => {
      const box = (s) => document.querySelector(s).getBoundingClientRect()
      const body = document.querySelector('.session-body')
      const anim = (s) => [...document.querySelectorAll(s)].flatMap((e) => e.getAnimations()).map((a) => a.effect.getTiming().delay)
      document.querySelector('.sheet').getAnimations().forEach((a) => a.finish())
      const sheet = box('.sheet')
      body.scrollTop = body.scrollHeight
      const last = body.lastElementChild.getBoundingClientRect().bottom
      return { body: box('.session-body').bottom, sheetTop: sheet.top, sheetBottom: sheet.bottom, last, screen: innerHeight, delays: anim('.sheet, .option, .type-input') }
    })
    assert.equal(now.body, before, `frågan trycks inte ihop av svarsrutan (${type})`)
    assert.ok(Math.abs(now.sheetBottom - now.screen) < 1, 'rutan når skärmens nederkant')
    assert.ok(now.last <= now.sheetTop + 1, `det som ligger under rutan går att rulla fram (${type})`)
    assert.ok(now.delays.every((d) => d === 0), `inget i svaret väntar på ljudet (${type}): ${now.delays}`)
  }
  assert.ok(seen >= 3, 'minst tre svar prövade')
  assert.deepEqual(errors, [])
})
