import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { cardOf, importFile, knowledge, newPage, openBrowser, read, startServer, step } from './helpers.mjs'

let server, browser
before(async () => {
  server = await startServer(4309)
  browser = await openBrowser()
})
after(async () => {
  await browser?.close()
  server?.stop()
})

const progress = async (page) => Number(await page.getAttribute('.progress', 'aria-valuenow'))

test('framstegsfältet följer hur mycket av passet som är gjort, inte tiden', async () => {
  const words = read('exempel-ordlista.json').words
  const K = knowledge(words)
  const { page, errors } = await newPage(browser, server.url)
  await importFile(page, 'exempel-ordlista.json')
  await page.click('.nav-item:nth-of-type(1)')
  await page.click('text=Starta')
  await page.waitForSelector('.intro')
  assert.equal(await page.getAttribute('.progress', 'aria-label'), 'Framsteg')
  assert.equal(await progress(page), 0)

  // Tiden går, men ingenting är gjort: fältet står still medan klockan räknar ned.
  const clockBefore = await page.$eval('.clock', (e) => e.textContent)
  await page.clock.runFor(60_000)
  await page.waitForTimeout(100)
  assert.notEqual(await page.$eval('.clock', (e) => e.textContent), clockBefore)
  assert.equal(await progress(page), 0)

  // Fältet växer med det som görs, backar aldrig, och når 100 % när de fem orden är inlärda.
  let last = 0
  const seen = []
  for (let i = 0; i < 200; i++) {
    if (await page.$('.notice.slim')) break
    const t = await step(page, K)
    if (t === 'summary') break
    const p = await progress(page)
    assert.ok(p >= last, `fältet backar inte (${last} → ${p})`)
    if (p !== last) seen.push(p)
    last = p
  }
  assert.ok(seen.length >= 15, `fältet rör sig i många små steg: ${seen}`)
  assert.equal(last, 100)
  // Fem nya ord à sex steg: efter första ordets presentation är 1 av 30 steg gjort.
  assert.ok(seen[0] <= 4, `första steget är litet: ${seen[0]}`)
  assert.deepEqual(errors, [])
})

test('valen för ett nytt ord ligger i en meny som dras ut från högerkanten', async () => {
  const words = read('exempel-ordlista.json').words
  const { page, errors } = await newPage(browser, server.url)
  await importFile(page, 'exempel-ordlista.json')
  await page.click('.nav-item:nth-of-type(1)')
  await page.click('text=Starta')
  await page.waitForSelector('.intro')
  const width = page.viewportSize().width

  // Stängd: bara fliken syns vid kanten, och foten har bara knappen Nästa.
  const tab = await page.$('.intro-tab')
  const tb = await tab.boundingBox()
  assert.ok(tb.x + tb.width <= width + 1 && tb.x >= width - 40, `fliken sitter vid högerkanten: ${JSON.stringify(tb)}`)
  // Fliken ryms i marginalen: den ligger inte ovanpå ordkortet.
  const card = await (await page.$('.intro')).boundingBox()
  assert.ok(tb.x >= card.x + card.width, `fliken (${tb.x}) ligger utanför kortet (${card.x + card.width})`)
  assert.equal(await tab.getAttribute('aria-expanded'), 'false')
  const panelClosed = await (await page.$('.intro-panel')).boundingBox()
  assert.ok(panelClosed.x >= width - 1, 'menyn är utanför skärmen när den är stängd')
  assert.equal((await page.$$('.session-foot button')).length, 1)
  assert.equal(await page.$eval('.session-foot button', (b) => b.textContent.trim()), 'Nästa')
  // Fliken ligger långt från Nästa-knappen.
  const next = await (await page.$('.session-foot button')).boundingBox()
  assert.ok(next.y - (tb.y + tb.height) > 150, `avstånd mellan fliken och Nästa: ${next.y - (tb.y + tb.height)}`)

  // Öppen: menyn glider in på skärmen med de två valen.
  await tab.click()
  await page.waitForFunction((w) => document.querySelector('.intro-panel').getBoundingClientRect().right <= w + 1, width)
  await page.waitForTimeout(500)
  const panelOpen = await (await page.$('.intro-panel')).boundingBox()
  assert.ok(panelOpen.x > 0 && panelOpen.x + panelOpen.width <= width + 1, `menyn ryms på skärmen: ${JSON.stringify(panelOpen)}`)
  assert.equal(await tab.getAttribute('aria-expanded'), 'true')
  const items = await page.$$eval('.intro-choice strong', (els) => els.map((e) => e.textContent))
  assert.deepEqual(items, ['Jag kan redan det här ordet', 'Studera inte det här ordet'])

  // Ett tryck utanför stänger menyn utan att något väljs.
  await page.mouse.click(40, 200)
  await page.waitForFunction((w) => document.querySelector('.intro-panel').getBoundingClientRect().left >= w - 1, width)
  assert.equal(await page.$eval('.intro .wc-word', (e) => e.textContent), words[0].word)

  // "Jag kan redan det här ordet" fungerar från menyn: ordet får ett kort och nästa ord visas.
  await tab.click()
  await page.click('.intro-choice.known-btn')
  await page.waitForFunction((w) => document.querySelector('.intro .wc-word')?.textContent !== w, words[0].word)
  assert.equal((await cardOf(page, words[0].word)).known, true)
  // Menyn är stängd igen för nästa ord.
  assert.equal(await page.getAttribute('.intro-tab', 'aria-expanded'), 'false')
  assert.deepEqual(errors, [])
})
