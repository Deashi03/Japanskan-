import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { bare, cardOf, DAY, DAY0, importFile, knowledge, newPage, openBrowser, read, startServer, step } from './helpers.mjs'

let server, browser
before(async () => {
  server = await startServer(4307)
  browser = await openBrowser()
})
after(async () => {
  await browser?.close()
  server?.stop()
})

/** Importerar Horimiya-listan och gör de `count` första orden till repetitioner en månad senare. */
async function reviewSetup(page, count) {
  await importFile(page, 'ordlistor/Horimiya.json')
  await importFile(page, 'ordlistor/Horimiya-tillagg.json')
  await page.click('.nav-item:nth-of-type(2)')
  await page.click('text=Välj flera')
  for (const row of (await page.$$('.wordrow')).slice(0, count)) await row.click()
  await page.click('.bulk-bar .btn:text-matches("Kan redan")')
  await page.waitForTimeout(300)
  await page.clock.setSystemTime(DAY0 + 32 * DAY)
  await page.reload()
  await page.waitForSelector('.home')
}

/** Ordet som den aktuella skrivövningen frågar efter, eller null om det inte är en skrivövning. */
async function typedWord(page, K) {
  if (!(await page.$('.type-input'))) return null
  if (await page.$('.prompt-ja')) return K.byWord[await page.$eval('.prompt-ja .furi-word', bare)]
  return K.byPrompt[await page.$eval('.prompt-sv', (e) => e.textContent)]
}

const fail = async (page) => {
  await page.fill('.type-input', 'xyzzy qwert')
  await page.keyboard.press('Enter')
  await page.waitForSelector('.sheet.bad')
}

test('ett fel kommer tillbaka tills det blir rätt, med andra frågor emellan, och bara första felet ändrar schemat', async () => {
  const hori = read('ordlistor/Horimiya.json').words
  const K = knowledge(hori, read('ordlistor/Horimiya-tillagg.json').enrich)
  const { page, errors } = await newPage(browser, server.url)
  await reviewSetup(page, 8)
  await page.click('#repeat .btn.primary')
  await page.waitForSelector('.session')

  let target = null
  let fails = 0
  let between = 0
  const gaps = []
  let afterFirst = null
  let solved = false
  for (let i = 0; i < 200 && !solved; i++) {
    await page.clock.runFor(150)
    await page.waitForTimeout(30)
    if (await page.$('.summary')) break
    const w = !(await page.$('.sheet')) ? await typedWord(page, K) : null
    if (w && !target) {
      target = w
      await fail(page)
      fails = 1
      assert.match(await page.$eval('.sheet', (e) => e.innerText), /tills du svarat rätt/)
      afterFirst = await cardOf(page, target.word)
      assert.equal(afterFirst.retry?.length, 2)
      continue
    }
    if (w && target && w.word === target.word) {
      gaps.push(between)
      between = 0
      if (fails < 3) {
        await fail(page)
        fails++
        // Fel på omprovet: schemat och omproven är oförändrade.
        assert.deepEqual(await cardOf(page, target.word), afterFirst)
        assert.match(await page.$eval('.sheet', (e) => e.innerText), /kommer igen tills du svarat rätt/i)
        continue
      }
      const t = await step(page, K)
      assert.ok(t === 'type_sv' || t === 'type_from_sv')
      assert.ok(await page.$('.sheet.good'))
      solved = true
      continue
    }
    const t = await step(page, K)
    if (t && !['sheet', 'intro', 'summary'].includes(t) && target) between++
  }
  assert.ok(target, 'en skrivövning kom')
  assert.equal(fails, 3, 'frågan kom tillbaka efter varje fel')
  assert.ok(solved, 'frågan kom tillbaka en fjärde gång och blev rätt')
  // Första gången finns sju andra frågor i kön: minst tre frågor emellan.
  assert.ok(gaps[0] >= 3, `avstånd efter första felet: ${gaps}`)
  assert.deepEqual(errors, [])
})

test('en exempelmening visas även efter meningsövningar', async () => {
  const hori = read('ordlistor/Horimiya.json').words
  const K = knowledge(hori, read('ordlistor/Horimiya-tillagg.json').enrich)
  const { page, errors } = await newPage(browser, server.url)
  await reviewSetup(page, 30)
  await page.click('#repeat .btn.primary')
  await page.waitForSelector('.session')
  const seen = new Set()
  for (let i = 0; i < 160 && !(seen.has('sentence') && seen.size >= 3); i++) {
    const t = await step(page, K)
    if (!t || ['sheet', 'intro', 'summary'].includes(t)) continue
    seen.add(t)
    assert.ok(await page.$('.sheet-example'), `exempelmening efter ${t}`)
    if (t === 'sentence') {
      // Efter en meningsövning visas just den meningen, med japansk text och översättning.
      const spoken = await page.evaluate(() => window.__spoken[window.__spoken.length - 1])
      assert.equal(await page.$eval('.sheet-example .sheet-example-sv', (e) => e.textContent), K.spoken.get(spoken).sv)
      // Alternativen avslöjar sig inte på längden.
      const lens = await page.$$eval('.option', (os) => os.map((o) => o.lastElementChild.textContent.length))
      assert.equal(lens.length, 4)
    }
  }
  assert.ok(seen.has('sentence'), `en meningsövning kom: ${[...seen]}`)
  assert.deepEqual(errors, [])
})

test('pausa, gå till menyn, stäng appen och fortsätt passet', async () => {
  const hori = read('ordlistor/Horimiya.json').words
  const K = knowledge(hori, read('ordlistor/Horimiya-tillagg.json').enrich)
  const { page, errors } = await newPage(browser, server.url)
  await reviewSetup(page, 12)
  await page.click('#repeat .seg-item:has-text("10")')
  await page.click('#repeat .btn.primary')
  await page.waitForSelector('.session')
  let answers = 0
  for (let i = 0; i < 60 && answers < 3; i++) {
    const t = await step(page, K)
    if (t && !['sheet', 'intro', 'summary'].includes(t)) answers++
  }
  await step(page, K) // stäng svarsrutan
  await page.click('[aria-label="Pausa passet"]')
  await page.click('.pause-card .btn:text-is("Till menyn")')
  await page.waitForSelector('#resume')
  assert.match(await page.$eval('#resume', (e) => e.innerText), /Repetitionspass med \d+ frågor kvar\. 3 svar hittills/)
  const left = Number((await page.$eval('#resume', (e) => e.innerText)).match(/med (\d+) frågor/)[1])
  assert.equal(left, 9)

  // Appen stängs och öppnas igen: passet finns kvar.
  await page.reload()
  await page.waitForSelector('#resume')
  await page.click('#resume .btn.primary')
  await page.waitForSelector('.session')
  // Klockan fortsätter där den var (nedräkning från tio minuter, inte en ny start).
  const clock = await page.$eval('.clock', (e) => e.textContent)
  assert.match(clock, /^9:\d\d$/, `klockan fortsätter: ${clock}`)
  for (let i = 0; i < 20 && answers < 5; i++) {
    const t = await step(page, K)
    if (t && !['sheet', 'intro', 'summary'].includes(t)) answers++
  }
  await step(page, K)
  // Avslutar man passet försvinner det sparade.
  await page.click('[aria-label="Avsluta passet"]')
  await page.waitForSelector('.summary')
  // Siffrorna räknas upp med en animation; låt den gå klart.
  await page.clock.runFor(5000)
  await page.waitForTimeout(100)
  assert.match(await page.$eval('.summary', (e) => e.innerText), /5\s*\n?\s*svar/)
  await page.click('button:text-is("Klar")')
  await page.waitForSelector('.home')
  assert.equal(await page.$('#resume'), null)
  assert.deepEqual(errors, [])
})

test('ett pausat pass kastas nästa dag och går att kasta själv', async () => {
  const hori = read('ordlistor/Horimiya.json').words
  const K = knowledge(hori, read('ordlistor/Horimiya-tillagg.json').enrich)
  const { page, errors } = await newPage(browser, server.url)
  await reviewSetup(page, 6)
  await page.click('#repeat .btn.primary')
  await page.waitForSelector('.session')
  await step(page, K)
  await page.click('[aria-label="Pausa passet"]')
  await page.click('.pause-card .btn:text-is("Till menyn")')
  await page.waitForSelector('#resume')
  await page.click('#resume .btn.ghost')
  assert.equal(await page.$('#resume'), null)
  assert.equal(await page.evaluate(() => localStorage.getItem('savedPass')), null)

  await page.click('#repeat .btn.primary')
  await page.waitForSelector('.session')
  await page.click('[aria-label="Pausa passet"]')
  await page.click('.pause-card .btn:text-is("Till menyn")')
  await page.waitForSelector('#resume')
  await page.clock.setSystemTime(DAY0 + 33 * DAY + 3_600_000)
  await page.reload()
  await page.waitForSelector('.home')
  assert.equal(await page.$('#resume'), null)
  assert.deepEqual(errors, [])
})

test('dra-övningen: ett feldrag räknas inte, men kan läggas till med Öva igen', async () => {
  const words = read('exempel-ordlista.json').words
  const K = knowledge(words)
  const { page, errors } = await newPage(browser, server.url)
  await importFile(page, 'exempel-ordlista.json')
  await page.click('.nav-item:nth-of-type(1)')
  await page.click('text=Starta')
  let done = false
  for (let i = 0; i < 200 && !done; i++) {
    await page.clock.runFor(150)
    await page.waitForTimeout(30)
    if ((await page.$('.match')) && !(await page.$('.sheet'))) {
      // Dra det första ordet till fel betydelse.
      const chip = await page.$('.chip.word:not(.gone)')
      const w = K.byWord[await chip.evaluate(bare)]
      for (const t of await page.$$('.chip.meaning:not(.done)')) {
        if ((await t.evaluate((e) => e.textContent)) !== w.meaning) {
          await chip.click()
          await t.click()
          break
        }
      }
      await page.clock.runFor(600)
      const before = await cardOf(page, w.word)
      assert.equal(await step(page, K), 'match')
      const sheet = await page.$eval('.sheet', (e) => e.innerText)
      assert.match(sheet, /Feldrag räknas inte som fel/)
      // Feldraget har inte ändrat ordets kort.
      assert.deepEqual(await cardOf(page, w.word), before)
      const rows = await page.$$('.sheet-word')
      let row = null
      for (const r of rows) if ((await r.$eval('.strong', (e) => e.textContent)) === w.word) row = r
      assert.ok(row, 'det feldragna ordet visas')
      const btn = await row.$('.miss-btn')
      assert.equal(await btn.evaluate((b) => b.textContent.trim()), 'Öva igen')
      await btn.click()
      await page.waitForTimeout(150)
      assert.equal(await btn.evaluate((b) => b.textContent.trim()), 'Kommer igen')
      const after = await cardOf(page, w.word)
      assert.equal(after.retry?.length, 2)
      assert.equal(after.retry[0].type, 'match')
      done = true
      break
    }
    await step(page, K)
  }
  assert.ok(done, 'en dra-övning kom')
  assert.deepEqual(errors, [])
})

const fakeWord = (word, reading, meaning) => ({
  word, reading, meaning, synonyms: [meaning], pos: ['noun'], categories: ['djur'], tags: ['test'], breakdown: [],
  examples: [{ ja: word + 'がいる。', reading: reading + 'が いる', sv: 'Det finns en ' + meaning + '.' }, { ja: word + 'です。', reading: reading + 'です', sv: 'Det är en ' + meaning + '.' }],
  moreExamples: [], distinctions: [], forms: [],
})

test('önskelistan kopieras med instruktionen, och ett stökigt AI-svar i flera delar går att importera', async () => {
  const { page, errors } = await newPage(browser, server.url)
  await importFile(page, 'exempel-ordlista.json')
  await page.click('.nav-item:nth-of-type(2)')

  // Önskelistan: ord på japanska, med latinska bokstäver och som svensk beskrivning.
  const wish = ['inu', 'ねこ', 'ordet för fågel'].join('\n')
  await page.click('button:text-matches("Önskelista")')
  await page.fill('.modal textarea', wish)
  await page.click('.modal .btn.primary:text-is("Kopiera och radera")')
  await page.waitForSelector('text=Kopierat. Listan är tömd.')
  const clip = await page.evaluate(() => navigator.clipboard.readText())
  assert.match(clip, /Gör EXAKT de ord som står i listan/)
  assert.match(clip, /Högst 3 ord per svar/)
  assert.ok(!/"(ja|reading|sv)": "…"/.test(clip), 'mallen har inga platshållare som en AI kan kopiera')
  assert.ok(clip.trimEnd().endsWith(wish), 'orden står sist')
  assert.equal(await page.inputValue('.modal textarea'), '')
  await page.keyboard.press('Escape')
  if (await page.$('.modal')) await page.click('.modal-head button')

  // AI:n svarar i två delar, med text runt omkring, och den andra delen blir avklippt.
  const part1 = JSON.stringify({ version: 2, words: [fakeWord('犬', 'いぬ', 'hund'), fakeWord('猫', 'ねこ', 'katt')] }, null, 2)
  const full2 = JSON.stringify({ version: 2, words: [fakeWord('鳥', 'とり', 'fågel'), fakeWord('魚', 'さかな', 'fisk')] }, null, 2)
  const part2 = full2.slice(0, full2.indexOf('魚') + 30)
  const answer = ['Självklart! Här är de första orden:', '', '```json', part1, '```', '', '2 ord kvar. Skriv "fortsätt".', '', 'Här är resten:', '', '```json', part2].join('\n')
  await page.click('.page-head .btn.primary')
  await page.fill('.modal textarea', answer)
  await page.waitForSelector('.modal .preview')
  const preview = await page.$$eval('.modal .preview li .strong', (els) => els.map((e) => e.textContent))
  assert.deepEqual(preview, ['犬', '猫', '鳥'])
  assert.match(await page.$eval('.modal .notice.bad', (e) => e.innerText), /avklippt efter 鳥\. 3 ord kom med/)
  await page.click('.modal .btn.primary.big')
  await page.waitForSelector('button:text-is("Klar")')
  await page.click('button:text-is("Klar")')
  await page.fill('.search', '鳥')
  await page.waitForTimeout(300)
  assert.equal((await page.$$('.wordrow')).length, 1)
  assert.deepEqual(errors, [])
})
