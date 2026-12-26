// Mäter tiden från tryck till bild: npm run taps (eller node e2e/taps.mjs <dist> [fördröjning i ms]).
// Kör ett pass med riktig klocka, fyra gånger långsammare processor och en ljudfördröjning som med
// trådlösa hörlurar, och mäter för varje tryck hur länge det dröjer tills resultatet syns:
//   svar     = tills svarsrutan står stilla på sin plats
//   fortsätt = tills nästa fråga och alla dess svar syns helt
//   hål      = hur länge en tom yta syns där svarsrutan ska komma
import { spawn } from 'node:child_process'
import { importFile, openBrowser } from './helpers.mjs'

const [dir = 'dist', lag = '150'] = process.argv.slice(2)
const port = String(4900 + Math.floor(Math.random() * 90))
const proc = spawn('npx', ['vite', 'preview', '--outDir', dir, '--port', port, '--strictPort'], { stdio: 'ignore', cwd: new URL('..', import.meta.url).pathname })
const url = `http://localhost:${port}/`
for (let i = 0; i < 100; i++) {
  try { if ((await fetch(url)).ok) break } catch {}
  await new Promise((r) => setTimeout(r, 200))
}
const browser = await openBrowser()
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, colorScheme: 'dark', hasTouch: true })
await ctx.addInitScript(() => {
  window.__log = []
  // Följer varje bildruta efter ett tryck tills `done` är sant, och noterar det tomma fältet.
  window.__watch = (kind, el) => {
    el.addEventListener('click', () => {
      const t0 = performance.now()
      let hole = 0, last = t0
      const frame = () => {
        const now = performance.now()
        const sheet = document.querySelector('.sheet')
        const body = document.querySelector('.session-body')
        if (kind === 'svar') {
          const top = sheet?.getBoundingClientRect().top
          if (sheet && body.getBoundingClientRect().bottom < Math.min(top, innerHeight) - 2) hole += now - last
          if (sheet && sheet.getAnimations().every((a) => a.playState === 'finished')) return window.__log.push({ kind, ms: now - t0, hole })
        } else {
          const els = [...document.querySelectorAll('.option, .intro, .type-input, .chip.meaning')]
          const shown = (e) => { for (let o = 1; e; e = e.parentElement) { o *= +getComputedStyle(e).opacity; if (o < 0.95) return false } return true }
          if (!sheet && els.length && els.every(shown)) return window.__log.push({ kind, ms: now - t0 })
        }
        last = now
        if (now - t0 < 4000) requestAnimationFrame(frame)
      }
      requestAnimationFrame(frame)
    }, { once: true, capture: true })
  }
  if (window.speechSynthesis) {
    window.speechSynthesis.speak = (u) => setTimeout(() => u.onend && u.onend(), 50)
    window.speechSynthesis.cancel = () => {}
  }
})
const page = await ctx.newPage()
await page.goto(url)
await page.waitForSelector('.home')
await importFile(page, 'exempel-ordlista.json').catch(() => importFile(page, 'ordlistor/Horimiya.json'))
await importFile(page, 'ordlistor/Horimiya.json')
await page.evaluate((ms) => { localStorage.setItem('audioLatency', ms) }, lag)
await page.reload()
await page.click('text=Starta')
const cdp = await ctx.newCDPSession(page)
await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 })
const tap = async (kind, el) => {
  const n = await page.evaluate(() => window.__log.length)
  await el.evaluate((e, k) => window.__watch(k, e), kind)
  await el.click({ force: true })
  await page.waitForFunction((k) => window.__log.length > k, n, { timeout: 6000 }).catch(() => {})
}
for (let i = 0, answers = 0; i < 200 && answers < 25; i++) {
  await page.waitForTimeout(500)
  if (await page.$('.summary')) break
  const next = await page.$('.sheet .btn.primary')
  if (next) { await tap('fortsätt', next); continue }
  const intro = await page.$('.intro')
  if (intro) { await tap('fortsätt', await page.$('.session-foot .btn.primary')); continue }
  if (await page.$('.match')) {
    const chips = await page.$$('.chip.word:not(.gone)')
    for (const c of chips) for (const m of await page.$$('.chip.meaning:not(.done)')) {
      if (await c.evaluate((e) => !e.isConnected || e.classList.contains('gone'))) break
      await c.click({ force: true }).catch(() => {}); await m.click({ force: true }).catch(() => {}); await page.waitForTimeout(500)
    }
    answers++
    continue
  }
  if (await page.$('.listen-wait')) { await page.waitForTimeout(1200) }
  const el = (await page.$('.option')) ?? (await page.$('button:text-is("Vet inte")'))
  if (el) { answers++; await tap('svar', el) }
}
const log = await page.evaluate(() => window.__log)
const med = (a) => { const s = a.slice().sort((x, y) => x - y); return Math.round(s[s.length >> 1] ?? 0) }
for (const kind of ['svar', 'fortsätt']) {
  const l = log.filter((x) => x.kind === kind)
  console.log(JSON.stringify({ dir, lag, kind, antal: l.length, median: med(l.map((x) => x.ms)), max: Math.round(Math.max(...l.map((x) => x.ms))), ...(kind === 'svar' ? { hålMedian: med(l.map((x) => x.hole)) } : {}) }))
}
await browser.close()
proc.kill()
