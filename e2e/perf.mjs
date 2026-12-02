// Prestandamätning med full ordmängd: npm run perf (eller node e2e/perf.mjs <dist> <port> [profil.txt]).
// Importerar båda ordlistorna med tillägg (828 ord), gör alla till repetitioner och kör ett
// pass med sex gånger långsammare processor. Mäter skripttid, layout och långa uppgifter.
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import { DAY, DAY0, importFile, knowledge, newPage, openBrowser, read, step } from './helpers.mjs'

// Porten slumpas, så att två mätningar efter varandra aldrig råkar mäta samma, kvarlevande server.
const [dir = 'dist', port = String(4400 + Math.floor(Math.random() * 500)), profileOut] = process.argv.slice(2)
const proc = spawn('npx', ['vite', 'preview', '--outDir', dir, '--port', port, '--strictPort'], { stdio: 'ignore', cwd: new URL('..', import.meta.url).pathname })
const url = `http://localhost:${port}/`
for (let i = 0; i < 100; i++) {
  try { if ((await fetch(url)).ok) break } catch {}
  await new Promise((r) => setTimeout(r, 200))
}
const browser = await openBrowser()
const lists = ['Horimiya', 'Ordlista']
const words = lists.flatMap((l) => read(`ordlistor/${l}.json`).words)
const extra = lists.flatMap((l) => read(`ordlistor/${l}-tillagg.json`).enrich)
const K = knowledge(words, extra)
const { page, ctx } = await newPage(browser, url)
await ctx.addInitScript(() => {
  window.__lt = []
  new PerformanceObserver((l) => l.getEntries().forEach((e) => window.__lt.push(Math.round(e.duration)))).observe({ entryTypes: ['longtask'] })
})
for (const l of lists) {
  await importFile(page, `ordlistor/${l}.json`)
  await importFile(page, `ordlistor/${l}-tillagg.json`)
}
await page.click('.nav-item:nth-of-type(2)')
await page.click('text=Välj flera')
await page.click('button:text-is("Markera alla")')
await page.click('.bulk-bar .btn:text-matches("Kan redan")')
await page.waitForTimeout(1500)
await page.clock.setSystemTime(DAY0 + 32 * DAY)
await page.reload()
await page.waitForSelector('.home')
await page.click('.nav-item:nth-of-type(4)')
for (let i = 0; i < 5; i++) await page.click('[aria-label="Minska Nya ord per pass"]')
await page.click('.nav-item:nth-of-type(1)')
const due = await page.$eval('.tiles .tile strong', (e) => e.textContent)

const cdp = await ctx.newCDPSession(page)
await cdp.send('Performance.enable')
await cdp.send('Emulation.setCPUThrottlingRate', { rate: 6 })
const metrics = async () => Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map((m) => [m.name, m.value]))
await page.evaluate(() => (window.__lt = []))
if (profileOut) { await cdp.send('Profiler.enable'); await cdp.send('Profiler.start') }
const m0 = await metrics()
const t0 = Date.now()
await page.click('text=Starta')
await page.waitForSelector('.session')
const startMs = Date.now() - t0
let answers = 0
for (let i = 0; i < 400 && answers < 30; i++) {
  const t = await step(page, K)
  if (t && !['sheet', 'intro', 'summary'].includes(t)) answers++
}
const m1 = await metrics()
const lt = await page.evaluate(() => window.__lt)
if (profileOut) {
  const { profile } = await cdp.send('Profiler.stop')
  // Egen tid per funktion.
  const dt = profile.timeDeltas
  const self = new Map()
  const byId = new Map(profile.nodes.map((n) => [n.id, n]))
  profile.samples.forEach((id, i) => {
    const n = byId.get(id)
    const key = `${n.callFrame.functionName || '(anonym)'} ${n.callFrame.url.split('/').pop()}:${n.callFrame.lineNumber}`
    self.set(key, (self.get(key) ?? 0) + (dt[i] ?? 0))
  })
  const top = [...self.entries()].sort((a, b) => b[1] - a[1]).slice(0, 25).map(([k, v]) => `${Math.round(v / 1000)} ms  ${k}`)
  fs.writeFileSync(profileOut, top.join('\n'))
}
const d = (k) => Math.round((m1[k] - m0[k]) * 1000)
console.log(JSON.stringify({ dir: dir.split('/').pop(), due, answers, startMs, scriptMs: d('ScriptDuration'), taskMs: d('TaskDuration'), layoutMs: d('LayoutDuration'), styleMs: d('RecalcStyleDuration'), longTasks: lt.length, longTaskMs: lt.reduce((a, b) => a + b, 0), worst: Math.max(0, ...lt), over150: lt.filter((x) => x > 150).length }))
await browser.close()
proc.kill()
