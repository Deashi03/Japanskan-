import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { cardOf, DAY, DAY0, importFile, knowledge, newPage, openBrowser, read, startServer, step, wordRow } from './helpers.mjs'

let server, browser
before(async () => {
  server = await startServer(4308)
  browser = await openBrowser()
})
after(async () => {
  await browser?.close()
  server?.stop()
})

const HOUR = 3_600_000

test('rätt svar på ett inlärt ord sent på kvällen visar "i morgon", inte ett antal timmar', async () => {
  const hori = read('ordlistor/Horimiya.json').words
  const K = knowledge(hori, read('ordlistor/Horimiya-tillagg.json').enrich)
  const { page, errors } = await newPage(browser, server.url)
  await importFile(page, 'ordlistor/Horimiya.json')
  await importFile(page, 'ordlistor/Horimiya-tillagg.json')
  await page.click('.nav-item:nth-of-type(2)')
  await page.click('text=Välj flera')
  for (const row of (await page.$$('.wordrow')).slice(0, 8)) await row.click()
  await page.click('.bulk-bar .btn:text-matches("Kan redan")')
  await page.waitForTimeout(300)
  // Klockan 01:00 en månad senare: nästa dygn börjar om tre timmar.
  await page.clock.setSystemTime(DAY0 + 32 * DAY + 15 * HOUR)
  await page.reload()
  await page.waitForSelector('.home')
  assert.equal(await page.evaluate(() => new Date().getHours()), 1)
  await page.click('#repeat .btn.primary')
  await page.waitForSelector('.session')
  let checked = 0
  for (let i = 0; i < 40 && checked < 3; i++) {
    const t = await step(page, K)
    if (!t || ['sheet', 'intro', 'summary', 'match'].includes(t)) continue
    const due = await page.$eval('.sheet-due', (e) => e.textContent).catch(() => null)
    if (!due) continue
    assert.match(due, /Kommer igen i morgon/, `visar i morgon: ${due}`)
    assert.doesNotMatch(due, /\d+ h/)
    // Förklaringen: ordet har inte klarat alla färdigheter än.
    assert.match(await page.$eval('.soon-note', (e) => e.textContent), /kommer tillbaka varje dag tills det också har klarat/)
    checked++
  }
  assert.equal(checked, 3)
  assert.deepEqual(errors, [])
})

test('eget uttal: rösten läser det man angett, ensamt och i exempelmeningar', async () => {
  const words = read('exempel-ordlista.json').words
  const w = words[0]
  const { page, errors } = await newPage(browser, server.url)
  await importFile(page, 'exempel-ordlista.json')
  await page.click('.nav-item:nth-of-type(2)')
  await page.fill('.search', w.word)
  await page.waitForTimeout(300)
  await page.click('.wordrow')
  await page.waitForSelector('.modal')
  const spokenLast = () => page.evaluate(() => window.__spoken[window.__spoken.length - 1])

  // Från början läses ordet som det står.
  await page.click('.modal .wc-speak .speak')
  assert.equal(await spokenLast(), w.word)

  await page.click('.modal .say-btn')
  await page.waitForSelector('#say-input')
  // Rutan föreslår ordets läsning.
  assert.equal(await page.inputValue('#say-input'), w.reading)
  await page.fill('#say-input', 'てすとよみ')
  await page.click('button:text-is("Provlyssna")')
  assert.equal(await spokenLast(), 'てすとよみ')
  await page.click('button:text-is("Så läser rösten själv")')
  assert.equal(await spokenLast(), w.word)
  await page.click('button:text-is("Spara")')
  await page.waitForSelector('#say-input', { state: 'detached' })
  assert.equal((await wordRow(page, w.word)).say, 'てすとよみ')
  assert.equal(await page.$eval('.modal .say-btn', (e) => e.textContent.trim()), 'Eget uttal')

  // Ordet ensamt och i sin exempelmening läses nu med det egna uttalet.
  await page.click('.modal .wc-speak .speak')
  assert.equal(await spokenLast(), 'てすとよみ')
  const ex = w.examples[0]
  assert.ok(ex.ja.includes(w.word), 'exemplet innehåller ordet')
  await page.click('.modal .wc-example .speak')
  assert.equal(await spokenLast(), ex.ja.split(w.word).join('てすとよみ'))

  // Ta bort det egna uttalet.
  await page.click('.modal .say-btn')
  await page.click('button:text-is("Ta bort eget uttal")')
  await page.waitForSelector('#say-input', { state: 'detached' })
  assert.equal((await wordRow(page, w.word)).say, undefined)
  await page.click('.modal .wc-speak .speak')
  assert.equal(await spokenLast(), w.word)
  assert.deepEqual(errors, [])
})

test('eget uttal går att ändra i svarsrutan under ett pass, och Enter i rutan går inte vidare i passet', async () => {
  const words = read('exempel-ordlista.json').words
  const K = knowledge(words)
  const { page, errors } = await newPage(browser, server.url)
  await importFile(page, 'exempel-ordlista.json')
  await page.click('.nav-item:nth-of-type(1)')
  await page.click('text=Starta')
  // Introduktionen har knappen också.
  await page.waitForSelector('.intro .say-btn')
  let done = false
  for (let i = 0; i < 80 && !done; i++) {
    const t = await step(page, K)
    if (!t || ['sheet', 'intro', 'summary', 'match'].includes(t)) continue
    const btn = await page.$('.sheet .say-btn')
    assert.ok(btn, `knappen finns i svarsrutan efter ${t}`)
    const word = await page.$eval('.sheet-word .strong', (e) => e.textContent)
    await btn.click()
    await page.waitForSelector('#say-input')
    await page.fill('#say-input', 'ためし')
    await page.press('#say-input', 'Enter')
    await page.waitForTimeout(150)
    // Enter gick inte vidare: svarsrutan och redigeringen är kvar.
    assert.ok(await page.$('#say-input'), 'redigeringen är kvar efter Enter')
    assert.ok(await page.$('.sheet'), 'svarsrutan är kvar efter Enter')
    await page.click('button:text-is("Spara")')
    await page.waitForSelector('#say-input', { state: 'detached' })
    assert.equal((await wordRow(page, word)).say, 'ためし')
    await page.click('.sheet .sheet-speak .speak')
    assert.equal(await page.evaluate(() => window.__spoken[window.__spoken.length - 1]), 'ためし')
    done = true
  }
  assert.ok(done)
  assert.deepEqual(errors, [])
})

test('"Studera inte det här ordet": ordet pausas, nästa ord presenteras, och det går att ångra', async () => {
  const words = read('exempel-ordlista.json').words
  const { page, errors } = await newPage(browser, server.url)
  await importFile(page, 'exempel-ordlista.json')
  await page.click('.nav-item:nth-of-type(1)')
  await page.click('text=Starta')
  await page.waitForSelector('.intro')
  const shown = () => page.$eval('.intro .wc-word', (e) => e.textContent)
  const first = await shown()
  assert.equal(first, words[0].word)

  await page.click('.intro-tab')
  await page.click('.skip-btn')
  await page.waitForSelector('.undo-bar')
  assert.match(await page.$eval('.undo-bar', (e) => e.innerText), new RegExp(first + '\\s*studeras inte'))
  assert.equal((await wordRow(page, first)).suspended, true)
  // Ett annat ord presenteras i stället.
  await page.waitForFunction((w) => document.querySelector('.intro .wc-word')?.textContent !== w, first)
  const second = await shown()
  assert.notEqual(second, first)

  // Ångra: ordet studeras igen och presenteras nu.
  await page.click('.undo-bar .btn')
  await page.waitForFunction((w) => document.querySelector('.intro .wc-word')?.textContent === w, first)
  assert.equal(await page.$('.undo-bar'), null)
  assert.equal(!!(await wordRow(page, first)).suspended, false)

  // Välj bort det igen och låt ångra-knappen försvinna av sig själv efter några sekunder.
  await page.click('.intro-tab')
  await page.click('.skip-btn')
  await page.waitForSelector('.undo-bar')
  await page.clock.runFor(6500)
  await page.waitForSelector('.undo-bar', { state: 'detached' })
  assert.equal((await wordRow(page, first)).suspended, true)
  // Ordet har inget kort: det ligger varken bland nya ord eller i repetitionslistan.
  assert.equal(await cardOf(page, first), undefined)

  // Avsluta och kontrollera startsidan och ordlistan.
  await page.click('[aria-label="Avsluta passet"]')
  await page.waitForSelector('.home')
  assert.match(await page.$eval('.tiles', (e) => e.innerText), /av 6/)
  await page.click('.nav-item:nth-of-type(2)')
  await page.fill('.search', first)
  await page.waitForTimeout(300)
  assert.match(await page.$eval('.wordrow', (e) => e.innerText), /Pausat/)
  assert.deepEqual(errors, [])
})
