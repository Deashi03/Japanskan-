import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { DAY, importFile, newPage, openBrowser, startServer } from './helpers.mjs'

let server, browser
before(async () => {
  server = await startServer(4311)
  browser = await openBrowser()
})
after(async () => {
  await browser?.close()
  server?.stop()
})

// Streak freeze infördes 11 december 2026; testerna utspelar sig efter det.
const DEC20 = new Date(2026, 11, 20, 10, 0).getTime()

/** Lägger in ett svar per dag för de angivna dagarna (avstånd från `now`), direkt i databasen. */
async function practiceDays(page, now, offsets) {
  await page.evaluate(
    async ({ now, offsets, DAY }) => {
      const open = indexedDB.open('japanskan')
      const dbx = await new Promise((res, rej) => { open.onsuccess = () => res(open.result); open.onerror = () => rej(open.error) })
      const words = await new Promise((res) => { const r = dbx.transaction('rows').objectStore('rows').getAll(); r.onsuccess = () => res(r.result.filter((x) => x.kind === 'word').map((x) => x.id.slice(2))) })
      const tx = dbx.transaction('rows', 'readwrite')
      for (const o of offsets) {
        const ts = now + o * DAY
        tx.objectStore('rows').put({ id: 'l:test' + o, kind: 'log', deleted: false, updatedAt: ts, dirty: 0, data: { wordId: words[0], ts, rating: 3, correct: true, exercise: 'type_sv', ms: 3000, review: true } })
      }
      await new Promise((res, rej) => { tx.oncomplete = res; tx.onerror = () => rej(tx.error) })
    },
    { now, offsets, DAY },
  )
}

const streakText = (page) => page.$eval('.streak', (e) => e.innerText.replace(/\s+/g, ' ').trim())

test('tolv dagar i rad ger en streak freeze, och en missad dag använder den', async () => {
  const { page, errors } = await newPage(browser, server.url, { time: DEC20 })
  await importFile(page, 'exempel-ordlista.json')
  // Övat varje dag 8–19 december (tolv dagar), inte i dag än.
  await practiceDays(page, DEC20, Array.from({ length: 12 }, (_, i) => -12 + i))
  await page.reload()
  await page.waitForSelector('.home .freeze-count')
  assert.match(await streakText(page), /^12 dagar 1$/)
  assert.equal(await page.$('#freeze-used'), null)
  // Statistiken visar kupongen och hur långt det är till nästa.
  await page.click('.nav-item:nth-of-type(3)')
  assert.match(await page.$eval('#freeze-tile', (e) => e.innerText.replace(/\s+/g, ' ')), /1 streak freeze · nästa om 8 dagar/)

  // Två dagar senare, utan övning den 20:e... och den 21:a är "i går": först en dag fram.
  await page.clock.setSystemTime(DEC20 + DAY)
  await page.reload()
  await page.waitForSelector('.home')
  await page.waitForSelector('#freeze-used')
  // Gårdagen (20 december) missades: kupongen räddade streaken, som ligger kvar på tolv.
  assert.match(await page.$eval('#freeze-used', (e) => e.innerText), /en streak freeze räddade din streak\. Det var din sista\./)
  assert.match(await streakText(page), /^12 dagar$/)
  assert.equal(await page.$('.freeze-count'), null)
  // Den räddade dagen är markerad i diagrammet.
  await page.click('.nav-item:nth-of-type(3)')
  assert.equal((await page.$$('.bar-frozen')).length, 1)

  // Ännu en missad dag, nu utan kupong: streaken nollställs.
  await page.clock.setSystemTime(DEC20 + 2 * DAY)
  await page.reload()
  await page.waitForSelector('.home')
  await page.waitForFunction(() => document.querySelector('.streak strong')?.textContent === '0')
  assert.equal(await page.$('#freeze-used'), null)
  assert.deepEqual(errors, [])
})

test('den tionde dagen i rad ger en kupong direkt, med besked på startsidan', async () => {
  const { page, errors } = await newPage(browser, server.url, { time: DEC20 })
  await importFile(page, 'exempel-ordlista.json')
  // Nio dagar före i dag, och i dag: tio i rad.
  await practiceDays(page, DEC20, Array.from({ length: 10 }, (_, i) => -9 + i))
  await page.reload()
  await page.waitForSelector('#freeze-earned')
  assert.match(await page.$eval('#freeze-earned', (e) => e.innerText), /10 dagar i rad! Du har fått en streak freeze/)
  assert.match(await streakText(page), /^10 dagar 1$/)
  assert.deepEqual(errors, [])
})

test('inställningarna väljer en naturlig japansk röst, låter en byta och visar ljudets läge', async () => {
  const { page, ctx, errors } = await newPage(browser, server.url, { time: DEC20 })
  // En iPhone där de syntetiska rösterna står först i listan.
  await ctx.addInitScript(() => {
    const voice = (name, lang) => ({ name, lang, voiceURI: 'uri:' + name, localService: true, default: false })
    const list = [voice('Eddy', 'ja-JP'), voice('Flo', 'ja-JP'), voice('Kyoko', 'ja-JP'), voice('Samantha', 'en-US')]
    window.speechSynthesis.getVoices = () => list
    // Låtsasröster går inte att sätta på en riktig uppläsning, så även den är en enkel kopia här.
    window.SpeechSynthesisUtterance = class { constructor(text) { this.text = text } }
    window.__voices = []
    window.speechSynthesis.speak = (u) => {
      if (u.volume === 0) return
      window.__spoken.push(u.text)
      window.__voices.push(u.voice ? u.voice.name : null)
      setTimeout(() => { u.onstart && u.onstart(); u.onend && u.onend() }, 50)
    }
  })
  await page.reload()
  await page.waitForSelector('.home')
  await page.click('.nav-item:nth-of-type(4)')
  await page.waitForSelector('#voice-setting')
  assert.match(await page.$eval('#voice-setting', (e) => e.innerText), /Används nu: Kyoko/)
  // Listan har bara japanska röster, den bästa först.
  const options = await page.$$eval('#voice-setting option', (os) => os.map((o) => o.textContent))
  assert.deepEqual(options, ['Automatiskt (bästa röst)', 'Kyoko', 'Eddy', 'Flo'])

  // Ljuddiagnosen: en mening läses med den valda rösten, och ljudets läge skrivs ut.
  await page.click('#sound-diag-open')
  await page.click('#speech-test')
  await page.clock.runFor(600)
  await page.waitForSelector('#sound-status')
  const status = (await page.$eval('#sound-status', (e) => e.innerText)).replace(/\s+/g, ' ')
  assert.match(status, /Ljudmotor running · startad i en tryckning · klockan rör sig/)
  assert.match(status, /håll-vaken på/)
  assert.match(status, /Röst Kyoko \(3 japanska röster\)/)
  assert.match(status, /Uppläsningar 1 begärda, 1 startade, 1 klara, 0 utan besked, 0 fel/)
  assert.equal(await page.evaluate(() => window.__voices.at(-1)), 'Kyoko')
  // Loggen visar att motorn byggdes och startades i en tryckning, och rapporten går att kopiera.
  const logText = await page.$eval('#sound-log', (e) => e.textContent)
  assert.match(logText, /ny motor nr 1/)
  assert.match(logText, /startad i en tryckning/)
  await page.click('#sound-copy')
  await page.waitForFunction(() => document.querySelector('#sound-copy').textContent.includes('Kopierad'))
  const report = await page.evaluate(() => navigator.clipboard.readText())
  assert.match(report, /Japanskan ljudrapport/)
  assert.match(report, /Motor: running · startad i tryckning: ja/)
  // Testton spelar en effekt på samma motor, och "Bygg om" byter den.
  await page.click('#sound-test')
  await page.click('#sound-rebuild')
  await page.clock.runFor(400)
  assert.match((await page.$eval('#sound-status', (e) => e.innerText)).replace(/\s+/g, ' '), /2 motorer byggda/)

  // Byt röst själv: valet används och sparas på enheten.
  await page.selectOption('#voice-setting select', 'uri:Flo')
  await page.clock.runFor(200)
  assert.match(await page.$eval('#voice-setting', (e) => e.innerText), /Används nu: Flo/)
  assert.equal(await page.evaluate(() => window.__voices.at(-1)), 'Flo')
  assert.equal(await page.evaluate(() => localStorage.getItem('voice')), 'uri:Flo')
  await page.reload()
  await page.waitForSelector('.home')
  await page.click('.nav-item:nth-of-type(4)')
  assert.match(await page.$eval('#voice-setting', (e) => e.innerText), /Används nu: Flo/)
  assert.deepEqual(errors, [])
})

test('rösten avbryts bara när den faktiskt läser, och nästa uppläsning väntar då en kort stund', async () => {
  const words = (await import('./helpers.mjs')).read('exempel-ordlista.json').words
  const { page, ctx, errors } = await newPage(browser, server.url, { time: DEC20 })
  // En röst som håller reda på om den läser, som på en riktig telefon.
  await ctx.addInitScript(() => {
    let busy = false
    window.__cancels = 0
    Object.defineProperty(window.speechSynthesis, 'speaking', { get: () => busy, configurable: true })
    window.speechSynthesis.speak = (u) => {
      if (u.volume === 0) return
      window.__spoken.push(u.text)
      busy = true
      setTimeout(() => { busy = false; u.onend && u.onend() }, 2000)
    }
    window.speechSynthesis.cancel = () => { window.__cancels++; busy = false }
  })
  await page.reload()
  await page.waitForSelector('.home')
  await importFile(page, 'exempel-ordlista.json')
  await page.click('.nav-item:nth-of-type(2)')
  await page.fill('.search', words[0].word)
  await page.waitForTimeout(300)
  await page.click('.wordrow')
  await page.waitForSelector('.modal .wc-speak .speak')
  const state = () => page.evaluate(() => ({ spoken: window.__spoken.length, cancels: window.__cancels }))

  // Första uppläsningen: inget att avbryta, och den startar direkt.
  await page.click('.modal .wc-speak .speak')
  assert.deepEqual(await state(), { spoken: 1, cancels: 0 })

  // En ny uppläsning medan den första pågår: den första avbryts, och den nya väntar en kort
  // stund (på iPhone tappas annars en uppläsning som startas direkt efter ett avbrott).
  await page.click('.modal .wc-example .speak')
  assert.deepEqual(await state(), { spoken: 1, cancels: 1 })
  await page.clock.runFor(60)
  assert.equal((await state()).spoken, 1)
  await page.clock.runFor(100)
  assert.deepEqual(await state(), { spoken: 2, cancels: 1 })

  // När rösten läst klart avbryts ingenting vid nästa tryck.
  await page.clock.runFor(2500)
  await page.click('.modal .wc-speak .speak')
  assert.deepEqual(await state(), { spoken: 3, cancels: 1 })

  // Inställningarna räknar uppläsningarna, till hjälp vid felsökning.
  await page.clock.runFor(2500)
  await page.keyboard.press('Escape')
  if (await page.$('.modal')) await page.click('.modal-head button')
  await page.click('.nav-item:nth-of-type(4)')
  await page.click('#sound-diag-open')
  await page.waitForSelector('#sound-status')
  assert.match((await page.$eval('#sound-status', (e) => e.innerText)).replace(/\s+/g, ' '), /Uppläsningar 3 begärda, 0 startade, 3 klara, 0 utan besked, 0 fel/)
  assert.deepEqual(errors, [])
})

test('talet låses upp med en tyst mening vid första tryckningen, en enda gång', async () => {
  const { page, ctx, errors } = await newPage(browser, server.url, { time: DEC20 })
  await ctx.addInitScript(() => {
    window.__primes = []
    window.speechSynthesis.speak = (u) => {
      if (u.volume === 0) return void window.__primes.push({ text: u.text, lang: u.lang })
      window.__spoken.push(u.text)
      setTimeout(() => u.onend && u.onend(), 50)
    }
  })
  await page.reload()
  await page.waitForSelector('.home')
  // Före första tryckningen har ingenting sagts.
  assert.deepEqual(await page.evaluate(() => window.__primes), [])
  await page.click('.nav-item:nth-of-type(2)')
  assert.deepEqual(await page.evaluate(() => window.__primes), [{ text: ' ', lang: 'ja-JP' }])
  // Fler tryckningar låser inte upp igen.
  await page.click('.nav-item:nth-of-type(3)')
  await page.click('.nav-item:nth-of-type(4)')
  assert.equal(await page.evaluate(() => window.__primes.length), 1)
  await page.click('#sound-diag-open')
  assert.match((await page.$eval('#sound-status', (e) => e.innerText)).replace(/\s+/g, ' '), /· upplåst/)
  assert.deepEqual(errors, [])
})
