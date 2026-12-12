import { getSnap } from './store'
import { applySay, sayList, type SayList } from './say'
import { japaneseVoices, pickVoice } from './voice'
import { milestoneLevel, streakTier } from './streak'

// ---------------------------------------------------------------- Ljud
//
// Ljudmotorn på iPhone. Reglerna här kommer från felsökningen av ljudet på iPhone 17 (iOS 26),
// gjord i systerappen Swechan, som delar den här koden:
//
//  1. En motor (AudioContext) byggs och startas bara i en riktig tryckning. iOS räknar en
//     tryckning först när fingret släpps (pointerup, touchend, click) eller en tangent trycks –
//     inte vid pointerdown. En motor som startas utanför en riktig tryckning kan säga "running"
//     och ändå vara tyst.
//  2. Varje ny motor startas en gång i en tryckning, även om den redan säger "running".
//  3. En trasig motor lagas inte, den byts: när iOS har avbrutit den ("interrupted"), när den
//     säger "running" men klockan står still, eller när en start aldrig blev klar.
//  4. När appen göms stängs motorn helt (close, inte suspend) och en ny byggs vid nästa
//     tryckning. En webbapp på hemskärmen kan annars bli tyst efter att ha legat i bakgrunden
//     (WebKit-fel 291892).
//  5. Ett ljud som inte kommer direkt efter en tryckning får aldrig bygga en motor.
//  6. Ljudläget står kvar på "playback" (hörs även i ljudlöst läge) och växlas inte.

interface Engine { ctx: AudioContext; out: AudioNode; wet: AudioNode; noise: AudioBuffer }
let engine: Engine | null = null
/** Den nuvarande motorn har startats i en riktig tryckning. */
let gestureStarted = false
/** Motorn är avbruten av telefonen och ska bytas vid nästa tryckning. */
let needsRebuild = false
/** När en start (resume) begärdes utan att ha blivit klar än; 0 = ingen väntar. */
let resumeAskedAt = 0
/** Motorns klocka vid förra tryckningen, för att upptäcka en motor som står still. */
let clockSample: { ctx: number; real: number } | null = null

/** Felsökning: räknare och en logg över de senaste händelserna. */
const diag = { engines: 0, spoken: 0, started: 0, ended: 0, guarded: 0, speechErrors: 0, lastSpeechError: '', cuts: 0, warmups: 0, warmSpeech: 0 }
/** Röstens startfördröjning för de senaste meningarna: [till rösten, från appens begäran] i ms. */
const startDelays: [number, number][] = []
function noteStart(voiceMs: number, totalMs: number) {
  startDelays.push([Math.round(voiceMs), Math.round(totalMs)])
  if (startDelays.length > 12) startDelays.shift()
  if (voiceMs > 400) log(`rösten startade efter ${Math.round(voiceMs)} ms`)
}
const median = (xs: number[]) => {
  if (!xs.length) return 0
  const s = [...xs].sort((a, b) => a - b)
  return s[Math.floor(s.length / 2)]
}

// Förskjutning för ljud som spelas just nu. Två lägen behöver en kort marginal innan en
// ljudeffekt får börja:
//  – rösten har just tystats för att ge plats åt effekten: utan en kort tystnad emellan blir
//    övergången ful (rösten klipps och effekten slår i samtidigt);
//  – en ny ljudmotor har just startats: utgången på telefonen behöver en stund på sig, annars
//    klipps början av det första ljudet eller kommer det för sent.
// Animationerna som hör till ljudet förskjuts lika mycket (lagMs), så att de följs åt.
let shiftSec = 0
let shiftUntil = 0
let shiftTimer: ReturnType<typeof setTimeout> | undefined
function currentShift(): number {
  return typeof performance !== 'undefined' && performance.now() < shiftUntil ? shiftSec : 0
}
function setShift(sec: number, holdMs: number) {
  shiftSec = Math.max(currentShift(), sec)
  shiftUntil = performance.now() + holdMs
  syncLag()
  clearTimeout(shiftTimer)
  shiftTimer = setTimeout(syncLag, holdMs + 20)
}
/** Tystnaden mellan en avbruten röst och ljudeffekten. */
const CUT_GAP = 0.15
/** När en ljudeffekt senast började spelas (performance.now()). */
let lastEffectAt = -Infinity
const audioLog: string[] = []
const logStart = typeof performance !== 'undefined' ? performance.now() : 0
function log(text: string) {
  const t = typeof performance !== 'undefined' ? ((performance.now() - logStart) / 1000).toFixed(1) : '0'
  audioLog.push(`${t}s ${text}`)
  if (audioLog.length > 40) audioLog.shift()
}

// Ekot och bruset räknas ut en gång per samplingsfrekvens och kopieras in i varje ny motor.
// Motorn byggs om ofta (varje gång appen varit gömd), och annars tar den första tryckningen
// efter bakgrunden onödigt lång tid.
const shared = new Map<number, { impulse: Float32Array[]; noise: Float32Array }>()
function sharedData(sampleRate: number) {
  let s = shared.get(sampleRate)
  if (!s) {
    const len = Math.floor(sampleRate * 1.4)
    const impulse = [0, 1].map(() => {
      const d = new Float32Array(len)
      for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3.2)
      return d
    })
    const noise = new Float32Array(sampleRate)
    for (let i = 0; i < noise.length; i++) noise[i] = Math.random() * 2 - 1
    s = { impulse, noise }
    shared.set(sampleRate, s)
  }
  return s
}

/** Bygger ljudkedjan: allt går genom en kompressor (jämn nivå) och en liten del genom
 *  ett syntetiskt rumseko, vilket ger ljuden kropp i stället för torra pip. */
function build(existing?: AudioContext): Engine {
  const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext
  // 'interactive' ber om minsta möjliga fördröjning mellan kod och högtalare.
  let ctx: AudioContext
  if (existing) ctx = existing
  else
    try {
      ctx = new Ctor({ latencyHint: 'interactive' })
    } catch {
      ctx = new Ctor()
    }
  const comp = ctx.createDynamicsCompressor()
  comp.threshold.value = -18
  comp.ratio.value = 4
  comp.attack.value = 0.003
  comp.release.value = 0.2
  const master = ctx.createGain()
  master.gain.value = 0.9
  master.connect(comp).connect(ctx.destination)

  const data = sharedData(ctx.sampleRate)
  const impulse = ctx.createBuffer(2, data.impulse[0].length, ctx.sampleRate)
  impulse.getChannelData(0).set(data.impulse[0])
  impulse.getChannelData(1).set(data.impulse[1])
  const reverb = ctx.createConvolver()
  reverb.buffer = impulse
  const wet = ctx.createGain()
  wet.gain.value = 0.22
  wet.connect(reverb).connect(master)
  // Ett delat brus som alla brusljud klipper ur, i stället för att skapa nytt varje gång.
  const noise = ctx.createBuffer(1, data.noise.length, ctx.sampleRate)
  noise.getChannelData(0).set(data.noise)

  return { ctx, out: master, wet, noise }
}

/** Bygger en ny motor (bara i en riktig tryckning) och lyssnar på om telefonen avbryter den. */
function newEngine(): Engine {
  const e = build()
  diag.engines++
  gestureStarted = false
  needsRebuild = false
  resumeAskedAt = 0
  clockSample = null
  log(`ny motor nr ${diag.engines} (${e.ctx.state}, ${e.ctx.sampleRate} Hz)`)
  e.ctx.addEventListener?.('statechange', () => {
    if (engine?.ctx !== e.ctx) return
    const state = e.ctx.state as string
    log(`läge: ${state}`)
    // Avbruten av telefonen (samtal, Siri, en annan app): byt motor vid nästa tryckning.
    if (state === 'interrupted') {
      needsRebuild = true
      flushLive()
    }
  })
  return e
}

/** Stänger motorn helt. En ny byggs vid nästa tryckning. */
function dropEngine(reason: string) {
  if (!engine) return
  log(`motorn stängd: ${reason}`)
  stopKeepAlive()
  flushLive()
  const old = engine.ctx
  engine = null
  gestureStarted = false
  needsRebuild = false
  resumeAskedAt = 0
  clockSample = null
  try {
    void old.close().catch(() => {})
  } catch {
    /* redan stängd */
  }
}

// En helt tyst signal (bara nollor) som hålls igång så länge motorn finns. Den hindrar att
// ljudutgången somnar, så att nästa ljud inte kommer för sent. Den stoppas när motorn stängs.
let keepAlive: AudioBufferSourceNode | null = null

function startKeepAlive() {
  if (!engine || keepAlive) return
  const src = engine.ctx.createBufferSource()
  src.buffer = engine.ctx.createBuffer(1, engine.ctx.sampleRate, engine.ctx.sampleRate)
  src.loop = true
  src.connect(engine.ctx.destination)
  src.start()
  keepAlive = src
}

function stopKeepAlive() {
  try {
    keepAlive?.stop()
  } catch {
    /* redan stoppad */
  }
  try {
    keepAlive?.disconnect()
  } catch {
    /* motorn är redan stängd */
  }
  keepAlive = null
}

/** Ett pass börjar. Förr väcktes ljudet här och stängdes efter passet; nu hålls motorn vaken
 *  så länge appen syns, så det finns inget att göra. Funktionerna finns kvar för passets skull. */
export function audioSessionStart() {
  startSpeechWarmth()
}

/** Ett pass är slut. Motorn får stå kvar; den stängs först när appen göms. */
export function audioSessionEnd(_afterMs = 0) {
  stopSpeechWarmth()
}

// Rösten på iPhone somnar efter ett par sekunders tystnad. Nästa mening får då en startsträcka
// och början klipps. Under ett pass hålls rösten därför varm: när den har varit tyst en stund
// sägs en tyst, tom mening i bakgrunden. Då är den redan vaken när en fråga ska läsas upp, och
// meningen börjar direkt och hel.
const WARM_AFTER_MS = 1500
let warmTimer: ReturnType<typeof setInterval> | undefined
let warming = false
let lastWarmAt = -Infinity
function keepSpeechWarm() {
  if (!canSpeak || !speechPrimed || warming || override) return
  if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return
  if (liveUtterance !== null || speechBusy()) return
  const nowMs = performance.now()
  if (nowMs - Math.max(lastSpeechAt, lastWarmAt) < WARM_AFTER_MS) return
  const u = new SpeechSynthesisUtterance(' ')
  u.volume = 0
  u.lang = 'ja-JP'
  u.rate = 2
  const v = currentVoice()
  if (v) u.voice = v
  warming = true
  lastWarmAt = nowMs
  diag.warmSpeech++
  const done = () => {
    warming = false
    lastWarmAt = performance.now()
  }
  u.onend = done
  u.onerror = done
  // Ger rösten aldrig besked om den tysta meningen räknas den som klar efter en sekund.
  setTimeout(() => warming && done(), 1000)
  try {
    speechSynthesis.speak(u)
  } catch {
    done()
  }
}
function startSpeechWarmth() {
  if (warmTimer || !canSpeak) return
  warmTimer = setInterval(keepSpeechWarm, 400)
}
function stopSpeechWarmth() {
  clearInterval(warmTimer)
  warmTimer = undefined
}

/** Ljud som är startade eller står på tur. Stängs eller avbryts motorn stoppas de, så att de
 *  inte kommer i en klump senare. */
const live = new Set<AudioScheduledSourceNode>()
function track(node: AudioScheduledSourceNode) {
  live.add(node)
  node.addEventListener('ended', () => live.delete(node))
}
function flushLive() {
  for (const n of live) {
    try {
      n.stop()
    } catch {
      /* redan stoppad */
    }
  }
  live.clear()
}

/** Rösten läser, eller har något på kö. */
function speechBusy(): boolean {
  return typeof speechSynthesis !== 'undefined' && (speechSynthesis.speaking || speechSynthesis.pending)
}

/** Sant om motorns klocka har rört sig sedan förra tryckningen. En motor kan säga "running"
 *  och ändå stå still – då hörs ingenting, och den ska bytas. */
function clockMoves(): boolean {
  if (!engine || !clockSample) return true
  const real = performance.now() - clockSample.real
  const moved = engine.ctx.currentTime - clockSample.ctx
  return !(real > 800 && moved < 0.05)
}

function sampleClock() {
  if (engine) clockSample = { ctx: engine.ctx.currentTime, real: performance.now() }
}

/** Ber motorn starta, och håller reda på om starten blir klar. */
function askResume(ctx: AudioContext) {
  if (!resumeAskedAt) resumeAskedAt = performance.now()
  try {
    void ctx.resume().then(
      () => {
        if (engine?.ctx === ctx) resumeAskedAt = 0
      },
      (err) => log(`start nekad: ${String(err?.name ?? err)}`),
    )
  } catch (err) {
    log(`start nekad: ${String((err as Error)?.name ?? err)}`)
  }
}

/** Väcker eller startar ljudet. `real` = anropet kommer från en riktig tryckning (fingret
 *  släpptes eller en tangent trycktes). Bara då får en motor byggas, bytas eller få sin start. */
function unlock(real: boolean) {
  if (!getSnap().settings.sound) return
  try {
    if (!real) {
      // pointerdown: väck bara en motor som redan har fått en riktig start. Då är den igång
      // när fingret släpps och svaret räknas.
      if (engine && gestureStarted && engine.ctx.state !== 'running') askResume(engine.ctx)
      return
    }
    const session = (navigator as unknown as { audioSession?: { type: string } }).audioSession
    if (session && session.type !== 'playback') session.type = 'playback'
    if (engine) {
      // Byt en trasig motor: avbruten, stillastående, eller en start som aldrig blev klar.
      if (needsRebuild) dropEngine('avbruten av telefonen')
      else if (gestureStarted && engine.ctx.state === 'running' && !clockMoves()) dropEngine('klockan står still')
      else if (resumeAskedAt && performance.now() - resumeAskedAt > 400 && engine.ctx.state !== 'running') dropEngine('starten blev aldrig klar')
      else if ((engine.ctx.state as string) === 'closed') dropEngine('stängd')
    }
    engine ??= newEngine()
    const { ctx } = engine
    if (!gestureStarted || ctx.state !== 'running') {
      // Starten: resume och ett enda tyst sampel som spelas direkt. Görs en gång per motor
      // även om den redan säger "running".
      askResume(ctx)
      const src = ctx.createBufferSource()
      src.buffer = ctx.createBuffer(1, 1, 22050)
      src.connect(ctx.destination)
      src.start(0)
      if (!gestureStarted) {
        log(`startad i en tryckning (${ctx.state})`)
        engineStartedAt = performance.now()
        latencyFixedForEngine = false
        // De första ljuden från en ny motor väntar en kort stund, så att utgången hinner starta.
        setShift(0.08, 350)
        diag.warmups++
      }
      gestureStarted = true
    }
    startKeepAlive()
    sampleClock()
    syncLag()
  } catch (err) {
    log(`fel vid start: ${String((err as Error)?.message ?? err)}`)
  }
}

/** En tryckning ger flera händelser. pointerdown får bara väcka; de övriga är riktiga
 *  tryckningar. Är motorn redan startad på riktigt och dess klocka rör sig behövs inget mer. */
function onInput(e: Event) {
  if (e.type === 'pointerdown') return unlock(false)
  if (engine && gestureStarted && !needsRebuild && engine.ctx.state === 'running' && keepAlive && clockMoves()) return sampleClock()
  unlock(true)
}

if (typeof window !== 'undefined') {
  for (const ev of ['pointerdown', 'pointerup', 'touchend', 'click', 'keydown'] as const) window.addEventListener(ev, onInput, { capture: true, passive: true })
  // Göms appen stängs motorn helt; en ny byggs vid nästa tryckning.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') dropEngine('appen gömdes')
    else clearStuckSpeech()
  })
  window.addEventListener('pagehide', () => dropEngine('sidan lämnades'))
  window.addEventListener('pageshow', (e) => {
    if ((e as PageTransitionEvent).persisted) dropEngine('sidan återställdes')
  })
}

// Eko och brus för de vanliga samplingsfrekvenserna räknas ut i förväg, när appen har en ledig
// stund, så att den första tryckningen (som bygger motorn) inte får vänta på det.
if (typeof window !== 'undefined') {
  const ric = (window as unknown as { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => void }).requestIdleCallback
  const prep = () => [48000, 44100].forEach((r) => sharedData(r))
  if (ric) ric(prep, { timeout: 3000 })
  else setTimeout(prep, 1500)
}

/** Bygger om ljudmotorn (knapp i ljuddiagnosen; anropas i en tryckning). */
export function rebuildAudio() {
  dropEngine('ombyggd för hand')
  unlock(true)
}

const isStandalone = () =>
  typeof window !== 'undefined' &&
  (window.matchMedia?.('(display-mode: standalone)').matches || (navigator as unknown as { standalone?: boolean }).standalone === true)

/** Ljudets läge, för ljuddiagnosen i inställningarna. */
export function audioStatus() {
  const ctx = engine?.ctx as (AudioContext & { outputLatency?: number }) | undefined
  const session = (navigator as unknown as { audioSession?: { type: string } }).audioSession
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : ''
  const os = ua.match(/OS (\d+[_\d]*) like Mac/)?.[1]?.replace(/_/g, '.') ?? ua.match(/Android [\d.]+/)?.[0] ?? 'okänt'
  const speech = typeof speechSynthesis !== 'undefined' ? speechSynthesis : undefined
  return {
    os,
    standalone: isStandalone(),
    state: ctx ? (ctx.state as string) : 'ingen motor',
    gestureStarted,
    clock: ctx ? Number(ctx.currentTime.toFixed(2)) : 0,
    clockMoves: clockMoves(),
    keepAlive: !!keepAlive,
    sampleRate: ctx?.sampleRate ?? 0,
    latencyMs: Math.round(outputLatencyMs()),
    session: session?.type ?? 'saknas',
    voice: currentVoice()?.name ?? (listVoices().length ? '–' : 'systemets (tom röstlista)'),
    voices: listVoices().length,
    speechState: speech ? [speech.speaking && 'läser', speech.pending && 'på kö', speech.paused && 'pausad'].filter(Boolean).join(', ') || 'tyst' : 'saknas',
    primed: speechPrimed,
    startVoiceMs: median(startDelays.map((d) => d[0])),
    startTotalMs: median(startDelays.map((d) => d[1])),
    startLastMs: startDelays.length ? startDelays[startDelays.length - 1][0] : 0,
    startCount: startDelays.length,
    lagMs: lagMs(),
    ...diag,
    log: [...audioLog],
  }
}

/** Hela läget som text, att kopiera och skicka vid felsökning. */
export function audioReport(): string {
  const s = audioStatus()
  return [
    `Japanskan ljudrapport`,
    `System: ${s.os} · hemskärmsapp: ${s.standalone ? 'ja' : 'nej'}`,
    `Motor: ${s.state} · startad i tryckning: ${s.gestureStarted ? 'ja' : 'nej'} · klocka: ${s.clock} s (${s.clockMoves ? 'rör sig' : 'står still'}) · håll-vaken: ${s.keepAlive ? 'på' : 'av'}`,
    `${s.sampleRate} Hz · ${s.latencyMs} ms · ljudläge: ${s.session} · motorer byggda: ${s.engines}`,
    `Röst: ${s.voice} (${s.voices} japanska) · tal: ${s.speechState} · upplåst: ${s.primed ? 'ja' : 'nej'}`,
    `Uppläsningar: ${s.spoken} begärda, ${s.started} startade, ${s.ended} klara, ${s.guarded} utan besked, ${s.speechErrors} fel${s.lastSpeechError ? ` (${s.lastSpeechError})` : ''}`,
    `Röst tystad för effekt: ${s.cuts} · uppvärmningar: motor ${s.warmups}, röst ${s.warmSpeech} · fördröjning för animationer: ${s.lagMs} ms`,
    `Röstens start (median av ${s.startCount}): ${s.startVoiceMs} ms från att meningen lämnades, ${s.startTotalMs} ms från appens begäran · senaste ${s.startLastMs} ms`,
    `Logg:`,
    ...s.log.map((l) => '  ' + l),
  ].join('\n')
}

/** Hur många millisekunder ljudet når örat efter att det startats. Enheten rapporterar
 *  sin egen fördröjning; därtill kommer det användaren ställt in själv. Animationer som
 *  hör ihop med ett ljud väntar lika länge, så att de syns och hörs samtidigt. */
export function lagMs(): number {
  const settings = getSnap().settings
  if (!settings.sound) return 0
  return Math.round(Math.min(500, Math.max(0, outputLatencyMs() + (settings.audioLag || 0) + currentShift() * 1000)))
}

// Utgångens fördröjning, som telefonen rapporterar den. Den kan vara 0 en stund efter start och
// sedan hoppa till sitt rätta värde, och då förskjuts animationerna mot ljudet. Därför sparas
// det värde som uppmättes när motorn varit igång en stund, och det används i fortsättningen –
// även för nästa motor (motorn byggs om varje gång appen har varit gömd).
const LATENCY_KEY = 'audioLatency'
let latencyFixed: number | null = (() => {
  try {
    const v = Number(localStorage.getItem(LATENCY_KEY))
    return Number.isFinite(v) && v > 0 ? v : null
  } catch {
    return null
  }
})()
let engineStartedAt = 0
let latencyFixedForEngine = false
function measuredLatencyMs(): number {
  const ctx = engine?.ctx as (AudioContext & { outputLatency?: number }) | undefined
  return ctx ? ((ctx.baseLatency || 0) + (ctx.outputLatency || 0)) * 1000 : 0
}
function outputLatencyMs(): number {
  if (!latencyFixedForEngine && engine && engine.ctx.state === 'running' && performance.now() - engineStartedAt > 1000) {
    const m = Math.round(measuredLatencyMs())
    latencyFixedForEngine = true
    if (m > 0 && m !== latencyFixed) {
      latencyFixed = m
      try {
        localStorage.setItem(LATENCY_KEY, String(m))
      } catch {
        /* används då bara tills appen stängs */
      }
    }
  }
  return latencyFixed ?? measuredLatencyMs()
}

/** Lägger fördröjningen i en CSS-variabel som stilmallen använder för sina animationer. */
let lagShown = ''
export function syncLag() {
  if (typeof document === 'undefined') return
  // Variabeln sitter på sidans rot, så att ändra den räknar om stilen för hela sidan. Den
  // skrivs därför bara när värdet faktiskt har ändrats (funktionen anropas vid varje tryckning).
  const value = lagMs() + 'ms'
  if (value === lagShown) return
  lagShown = value
  document.documentElement.style.setProperty('--lag', value)
}

/** Satt när ljud renderas offline (för mätning och ljudprov) i stället för att spelas upp. */
let override: Engine | null = null

function audio(): Engine | null {
  if (override) return override
  if (!getSnap().settings.sound) return null
  // Ett ljud får aldrig bygga en motor: det får bara en riktig tryckning göra, och den har
  // redan gjort det när ett ljud för ett svar ska spelas (lyssnarna ligger först på sidan).
  if (!engine) return null
  if (engine.ctx.state !== 'running') {
    // Avbruten eller ännu inte startad: hoppa över ljudet hellre än att lägga det på kö.
    if (!gestureStarted || needsRebuild) return null
    askResume(engine.ctx)
  }
  quiet()
  lastEffectAt = performance.now()
  return engine
}

/** En ljudeffekt (eller animationen till den) ska börja. Läser rösten tystas den, och effekten
 *  väntar en kort stund. Annars spelas rösten och effekten över varandra, och övergången blir
 *  ful. Gäller bara när en effekt verkligen ska spelas. */
export function quiet() {
  if (!canSpeak || override) return
  if (liveUtterance === null && (warming || !speechBusy())) return
  stopSpeaking()
  diag.cuts++
  log('rösten tystades för en ljudeffekt')
  setShift(CUT_GAP, 450)
}

/** Starttiden för ett ljud, med förskjutningen ovan. */
const at = (e: Engine, start: number) => e.ctx.currentTime + start + (override ? 0 : currentShift())

interface ToneOpts { type?: OscillatorType; gain?: number; slideTo?: number; attack?: number; wet?: number }

function tone(freq: number, start: number, dur: number, opts: ToneOpts = {}) {
  const e = audio()
  if (!e) return
  const t = at(e, start)
  const osc = e.ctx.createOscillator()
  const g = e.ctx.createGain()
  osc.type = opts.type ?? 'sine'
  osc.frequency.setValueAtTime(freq, t)
  if (opts.slideTo) osc.frequency.exponentialRampToValueAtTime(opts.slideTo, t + dur)
  g.gain.setValueAtTime(0.0001, t)
  g.gain.exponentialRampToValueAtTime(opts.gain ?? 0.2, t + (opts.attack ?? 0.006))
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur)
  osc.connect(g)
  g.connect(e.out)
  if (opts.wet !== 0) {
    const send = e.ctx.createGain()
    send.gain.value = opts.wet ?? 1
    g.connect(send).connect(e.wet)
  }
  osc.start(t)
  track(osc)
  osc.stop(t + dur + 0.05)
}

/** Kort brusstöt genom ett filter – används för anslag, svep och "luft". */
function noise(start: number, dur: number, opts: { from: number; to?: number; q?: number; gain?: number; type?: BiquadFilterType; attack?: number }) {
  const e = audio()
  if (!e) return
  const t = at(e, start)
  const src = e.ctx.createBufferSource()
  src.buffer = e.noise
  const f = e.ctx.createBiquadFilter()
  f.type = opts.type ?? 'bandpass'
  f.Q.value = opts.q ?? 1.2
  f.frequency.setValueAtTime(opts.from, t)
  if (opts.to) f.frequency.exponentialRampToValueAtTime(opts.to, t + dur)
  const g = e.ctx.createGain()
  g.gain.setValueAtTime(0.0001, t)
  g.gain.exponentialRampToValueAtTime(opts.gain ?? 0.1, t + (opts.attack ?? Math.min(0.02, dur / 3)))
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur)
  src.connect(f).connect(g).connect(e.out)
  src.start(t, Math.random() * Math.max(0, 1 - dur), dur + 0.05)
  track(src)
}

/** Marimbaliknande ton: grundton, en snabbt avklingande överton och ett litet anslag. */
function mallet(freq: number, start: number, dur = 0.5, gain = 0.3) {
  tone(freq, start, dur, { gain, attack: 0.004 })
  tone(freq * 4, start, dur * 0.22, { gain: gain * 0.28, attack: 0.002 })
  tone(freq * 2.01, start, dur * 0.5, { gain: gain * 0.12 })
  noise(start, 0.018, { from: Math.min(freq * 3, 6000), gain: gain * 0.25, q: 0.8 })
}

/** Glittrande skimmer ovanpå en ton. */
function sparkle(freq: number, start: number, count = 4, gain = 0.06) {
  for (let i = 0; i < count; i++) tone(freq * (1 + i * 0.5), start + i * 0.045, 0.28, { gain: gain * (1 - i * 0.15), type: 'triangle' })
}

// Harpa: en knäppt sträng enligt Karplus–Strong. En kort brusstöt får cirkulera i en
// fördröjningsslinga som är exakt en svängning lång och mjukas upp för varje varv – det
// ger den naturliga, avklingande strängklangen. Varje ton räknas ut en gång och sparas.
const strings = new Map<number, AudioBuffer>()

function stringBuffer(ctx: AudioContext, freq: number): AudioBuffer {
  const key = Math.round(freq * 10)
  const cached = strings.get(key)
  if (cached) return cached
  const sr = ctx.sampleRate
  const total = Math.floor(sr * 2.6)
  const period = Math.max(2, Math.round(sr / freq))
  const ring = new Float32Array(period)
  for (let i = 0; i < period; i++) ring[i] = Math.random() * 2 - 1
  // Mjukare anslag (fingertopp i stället för plektrum): jämna ut bruset några varv.
  for (let pass = 0; pass < 3; pass++) for (let i = 0; i < period; i++) ring[i] = (ring[i] + ring[(i + 1) % period]) / 2
  const buffer = ctx.createBuffer(1, total, sr)
  const out = buffer.getChannelData(0)
  // Höga strängar tappar energi fortare per sekund, så de får klinga lite längre per varv.
  const keepEnergy = 0.9935 + 0.0055 * Math.min(1, freq / 1400)
  let peak = 0
  for (let i = 0, at = 0; i < total; i++) {
    const next = (at + 1) % period
    const v = ring[at]
    out[i] = v
    ring[at] = keepEnergy * 0.5 * (v + ring[next])
    at = next
    if (Math.abs(v) > peak) peak = Math.abs(v)
  }
  const fade = Math.floor(sr * 0.25)
  for (let i = 0; i < total; i++) out[i] = (out[i] / (peak || 1)) * (i > total - fade ? (total - i) / fade : 1)
  strings.set(key, buffer)
  // Cachen hålls liten (ett par tiotal toner) så att minnet inte växer.
  if (strings.size > 56) strings.delete(strings.keys().next().value as number)
  return buffer
}

function harp(freq: number, start: number, gain = 0.2) {
  const e = audio()
  if (!e) return
  const src = e.ctx.createBufferSource()
  src.buffer = stringBuffer(e.ctx, freq)
  const g = e.ctx.createGain()
  g.gain.value = gain
  const send = e.ctx.createGain()
  send.gain.value = 1.4
  src.connect(g)
  g.connect(e.out)
  g.connect(send).connect(e.wet)
  src.start(at(e, start))
  track(src)
}

// Avslutningens toner, i halvtoner från C5.
const HARP_GLISS = [-24, -22, -20, -17, -15, -12, -10, -8, -5, -3, 0, 2, 4, 7, 9, 12]
const HARP_FINALE = [-12, -8, -5, 0, 4, 7, 12, 16, 19, 24, 28, 31, 36]
const CHORDS = [
  { at: 0.6, bass: -24, harp: [-12, -5, 0, 4, 7, 12], bell: 16, mallets: [0, 4, 7, 12] }, // C
  { at: 1.2, bass: -19, harp: [-19, -12, -7, -3, 0, 5], bell: 17, mallets: [5, 9, 12] }, // F
  { at: 1.8, bass: -17, harp: [-17, -10, -5, -1, 2, 7], bell: 19, mallets: [7, 11, 14] }, // G
]
/** När slutackordet slår. Animationerna i sammanfattningen är tajmade mot samma tider. */
export const FINALE_AT = 2.4
export const HIT_TIMES = [...CHORDS.map((c) => c.at), FINALE_AT]

/** Räknar ut harpans strängar i förväg, lite i taget, så att avslutningen startar direkt. */
export function prepareHarp() {
  if (!getSnap().settings.sound || !engine) return
  const ctx = engine.ctx
  const notes = [...new Set([...HARP_GLISS, ...HARP_FINALE, ...CHORDS.flatMap((c) => c.harp)])]
  // En sträng i taget, när webbläsaren har en ledig stund, så att det inte stör frågorna.
  const idle = (run: () => void) => {
    const ric = (window as unknown as { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => void }).requestIdleCallback
    if (ric) ric(run, { timeout: 4000 })
    else setTimeout(run, 60)
  }
  const next = (i: number) => {
    if (i >= notes.length) return
    // Motorn kan ha stängts under tiden (appen gömdes): då avbryts förberedelsen.
    if (engine?.ctx !== ctx) return
    stringBuffer(ctx, note(notes[i]))
    idle(() => next(i + 1))
  }
  setTimeout(() => idle(() => next(0)), 400)
}

function vibrate(pattern: number | number[]) {
  if (getSnap().settings.haptics) navigator.vibrate?.(pattern)
}

/** Klockton: grundton med ostämda övertoner och lång efterklang. */
function bell(freq: number, start: number, dur = 0.9, gain = 0.12) {
  tone(freq, start, dur, { gain, attack: 0.003 })
  tone(freq * 2.76, start, dur * 0.45, { gain: gain * 0.35, attack: 0.002 })
  tone(freq * 5.4, start, dur * 0.2, { gain: gain * 0.18, attack: 0.002 })
}

/** Mjuk baston som ger tyngd åt längre sviter. */
function bass(freq: number, start: number, dur = 0.5, gain = 0.2) {
  tone(freq, start, dur, { gain, type: 'triangle', attack: 0.01, wet: 0.4 })
  tone(freq * 2, start, dur * 0.5, { gain: gain * 0.3 })
}

// Pentatonisk skala från C5: alla toner låter bra ihop, i vilken ordning som helst.
const PENTA = [0, 2, 4, 7, 9]
const note = (semi: number) => 523.25 * Math.pow(2, semi / 12)
/** Skalsteg nummer i, uppåt över oktaverna. */
const deg = (i: number) => note(PENTA[((i % 5) + 5) % 5] + 12 * Math.floor(i / 5))

// Små melodier (i skalsteg räknat från grundtonen) som turas om, så att två rätt
// i rad aldrig låter likadant.
const MOTIFS = [
  [0, 2],
  [0, 3],
  [1, 3],
  [0, 2, 4],
  [2, 4],
  [0, 1, 3],
  [3, 1, 4],
  [0, 2, 3, 5],
  [4, 2, 5],
  [0, 4],
]
// Avslutningar vid var femte rätt, en ny för varje nivå.
const FLOURISH = [
  [0, 2, 4, 5],
  [5, 4, 2, 5, 7],
  [0, 2, 4, 5, 7, 9],
  [4, 5, 7, 5, 7, 9, 10],
]

/** Renderar ljud offline till ljudspår (vänster, höger) utan att något spelas upp. Används för
 *  att mäta ljuden – toppnivå, tonläge, variation – och för att göra ljudprov. */
export async function renderOffline(seconds: number, schedule: () => void, sampleRate = 44100): Promise<Float32Array[]> {
  const ctx = new OfflineAudioContext(2, Math.ceil(seconds * sampleRate), sampleRate)
  const previous = override
  override = build(ctx as unknown as AudioContext)
  try {
    schedule()
  } finally {
    override = previous
  }
  const rendered = await ctx.startRendering()
  return [rendered.getChannelData(0), rendered.getChannelData(1)]
}

export const fx = {
  /** Rätt svar. `n` är hur många rätt i rad det här var (1 för det första). Varje rätt i rad får
   *  en egen liten melodi, och ljudet växer med sviten: klockor, stämmor, bas och eko kommer till
   *  nivå för nivå. Var femte rätt avslutas med en löpning. I en lång svit stannar ljudet inte
   *  på den högsta nivån utan går i vågor (se streakTier), så att det fortsätter att förändras. */
  correct(n = 1) {
    const combo = Math.max(0, Math.floor(n) - 1)
    const tier = streakTier(combo)
    const root = (combo % 5) + tier
    const motif = MOTIFS[(combo * 3 + tier) % MOTIFS.length]
    const step = tier >= 2 ? 0.07 : 0.085
    motif.forEach((d, i) => {
      const last = i === motif.length - 1
      const t = i * step
      mallet(deg(root + d), t, last ? 0.6 : 0.4, 0.3)
      if (tier >= 1 && last) bell(deg(root + d + 5), t + 0.02, 0.9, 0.09)
      if (tier >= 2) mallet(deg(root + d - 2), t, last ? 0.5 : 0.32, 0.14)
      if (tier >= 4) mallet(deg(root + d + 5), t + 0.16, 0.3, 0.07)
    })
    const end = (motif.length - 1) * step
    if (tier >= 3) bass(deg(root - 10), 0, 0.55, 0.2)
    sparkle(deg(root + motif[motif.length - 1] + 10), end + 0.04, 2 + Math.min(tier, 3), 0.04)

    const fifth = combo > 0 && (combo + 1) % 5 === 0
    if (fifth) {
      const run = FLOURISH[Math.min(tier, FLOURISH.length - 1)]
      run.forEach((d, i) => mallet(deg(root + d), end + 0.16 + i * 0.06, 0.45, 0.2))
      const top = end + 0.16 + run.length * 0.06
      ;[0, 2, 4].forEach((d) => bell(deg(root + d + 5), top, 1.2, 0.08))
      bass(deg(root - 10), top, 0.9, 0.18)
      sparkle(deg(root + 12), top + 0.05, 5, 0.06)
      noise(top - 0.05, 0.4, { from: 2500, to: 8000, gain: 0.03 })
    }
    vibrate(fifth ? [15, 40, 25] : 15)
  },
  /** Fel svar – mjuk, dov och kort, så att det inte känns som ett straff. */
  wrong() {
    tone(233, 0, 0.2, { type: 'triangle', gain: 0.32, slideTo: 196 })
    tone(155, 0.13, 0.34, { type: 'triangle', gain: 0.3, slideTo: 123 })
    noise(0, 0.07, { from: 300, gain: 0.12, type: 'lowpass' })
    vibrate([40, 60, 40])
  },
  /** Ett par hamnar rätt i dra-övningen. */
  pop(i = 0) {
    const f = deg(i + 2)
    tone(f, 0, 0.14, { gain: 0.26, slideTo: f * 1.5, attack: 0.003 })
    mallet(f * 1.5, 0.06, 0.3, 0.16)
    vibrate(8)
  },
  /** Knapptryck. */
  tap() {
    tone(1400, 0, 0.035, { gain: 0.09, slideTo: 900, wet: 0 })
    noise(0, 0.012, { from: 3500, gain: 0.05 })
  },
  /** Nästa fråga glider in. */
  whoosh() {
    noise(0, 0.2, { from: 500, to: 2600, q: 0.9, gain: 0.05 })
  },
  /** Ny del av ordkortet visas. */
  reveal() {
    mallet(note(7), 0, 0.3, 0.14)
    noise(0, 0.12, { from: 900, to: 2400, gain: 0.03 })
  },
  /** Ett nytt ord presenteras. */
  newWord() {
    mallet(note(0), 0, 0.5, 0.18)
    mallet(note(7), 0.09, 0.5, 0.18)
    mallet(note(12), 0.18, 0.7, 0.18)
  },
  /** Passet är klart: ett harpsvep uppåt, tre ackord som stiger (C–F–G) med harpan
   *  rullande under, och ett stort slutackord med ett sista svep upp i diskanten. */
  complete() {
    // Uppåtsvepet och den inledande figuren.
    HARP_GLISS.forEach((semi, i) => harp(note(semi), i * 0.034, 0.1 + i * 0.008))
    ;[0, 4, 7, 12].forEach((semi, i) => mallet(note(semi), 0.1 + i * 0.1, 0.5, 0.22))

    for (const c of CHORDS) {
      c.harp.forEach((semi, i) => harp(note(semi), c.at + i * 0.085, 0.2))
      c.mallets.forEach((semi) => mallet(note(semi), c.at, 0.9, 0.17))
      bell(note(c.bell), c.at, 1.3, 0.11)
      bass(note(c.bass), c.at, 0.7, 0.24)
      noise(c.at - 0.02, 0.22, { from: 3000, to: 7000, gain: 0.025 })
    }

    // Slutackordet.
    const t = FINALE_AT
    ;[0, 4, 7, 12, 16].forEach((semi) => mallet(note(semi), t, 1.8, 0.22))
    ;[12, 19, 24].forEach((semi) => bell(note(semi), t, 2.2, 0.1))
    bass(note(-24), t, 1.6, 0.28)
    bass(note(-36), t, 1.6, 0.18)
    HARP_FINALE.forEach((semi, i) => harp(note(semi), t + i * 0.045, 0.2))
    noise(t - 0.25, 0.3, { from: 800, to: 6000, gain: 0.04 })
    noise(t, 0.9, { from: 6000, to: 9000, gain: 0.035 })
    sparkle(note(24), t + 0.25, 6, 0.06)
    sparkle(note(31), t + 0.55, 6, 0.05)
    sparkle(note(36), t + 0.9, 5, 0.035)
    // Efterklang: harpan faller mjukt tillbaka.
    ;[24, 19, 16, 12, 7, 4, 0].forEach((semi, i) => harp(note(semi), t + 1.1 + i * 0.11, 0.09))
    vibrate([20, 560, 20, 560, 20, 560, 30, 560, 80])
  },
}

// ---------------------------------------------------------------- Uppläsning

let voices: SpeechSynthesisVoice[] = []
const voiceListeners = new Set<() => void>()
if (typeof speechSynthesis !== 'undefined') {
  const load = () => {
    voices = speechSynthesis.getVoices()
    voiceListeners.forEach((l) => l())
  }
  load()
  speechSynthesis.addEventListener?.('voiceschanged', load)
}

// Vilken röst man valt sparas på enheten (rösterna heter olika på olika enheter).
const VOICE_KEY = 'voice'
export const getVoiceChoice = (): string => {
  try {
    return localStorage.getItem(VOICE_KEY) ?? ''
  } catch {
    return ''
  }
}
export function setVoiceChoice(uri: string) {
  try {
    if (uri) localStorage.setItem(VOICE_KEY, uri)
    else localStorage.removeItem(VOICE_KEY)
  } catch {
    /* valet gäller då bara tills appen stängs */
  }
  voiceListeners.forEach((l) => l())
}
/** De japanska röster som finns på enheten, bästa först. */
export const listVoices = () => japaneseVoices(voices)
export function onVoices(l: () => void) {
  voiceListeners.add(l)
  return () => voiceListeners.delete(l)
}
/** Rösten som används just nu. */
export const currentVoice = () => pickVoice(voices, getVoiceChoice())

export const canSpeak = typeof speechSynthesis !== 'undefined'

// Ökar för varje ny uppläsning, så att en väntande fortsättning vet om den har blivit avbruten.
let speechRun = 0

// Egna uttal (se say.ts), omräknade när orden ändras.
let sayFor = -1
let sayCache: SayList = []
function pronounced(text: string): string {
  const snap = getSnap()
  if (snap.version !== sayFor) {
    sayFor = snap.version
    sayCache = sayList(snap.words.values())
  }
  return sayCache.length ? applySay(text, sayCache) : text
}

/** `raw`: läs texten precis som den står, utan egna uttal (används när man provlyssnar). */
function utter(text: string, raw = false): SpeechSynthesisUtterance {
  const u = new SpeechSynthesisUtterance(raw ? text : pronounced(text))
  u.lang = 'ja-JP'
  // Rösterna kan ha kommit efter att appen startade (på iPhone laddas de sent).
  if (!voices.length && canSpeak) voices = speechSynthesis.getVoices()
  const v = currentVoice()
  if (v) u.voice = v
  u.rate = 0.9
  return u
}

/** Läser upp en japansk text. Avbryter det som eventuellt redan läses. */
export function speak(text: string, onDone?: () => void, raw = false) {
  speakAll([text], 0, 0, onDone, raw)
}

/** Läser upp flera texter i följd med en paus emellan. Nästa text startar först när den
 *  förra har lästs klart och pausen har gått; en ny uppläsning eller `stopSpeaking`
 *  avbryter resten. */
// Den uppläsning som pågår hålls kvar här. På iPhone kan en uppläsning som inget längre pekar
// på städas bort mitt i, och då hörs den inte och meddelar aldrig att den är klar.
let liveUtterance: SpeechSynthesisUtterance | null = null
/** När rösten senast läste klart (performance.now()). */
let lastSpeechAt = -Infinity

/** Avbryter rösten om den läser. Att avbryta när inget läses gör inget nytta, och på nyare
 *  iPhone kan ett avbrott direkt före en ny uppläsning göra att den nya aldrig hörs. */
function cancelSpeech(): boolean {
  if (!canSpeak || !speechBusy()) return false
  // Bara uppvärmningen pågår: den är kort och tyst, och den riktiga meningen får vänta bakom den.
  // Att avbryta den skulle ge en längre väntan (se nedan).
  if (warming && liveUtterance === null) return false
  speechSynthesis.cancel()
  return true
}

export function speakAll(texts: string[], gapMs = 1500, delayMs = 0, onDone?: () => void, raw = false) {
  const queue = texts.filter(Boolean)
  if (!canSpeak || !queue.length) {
    onDone?.()
    return
  }
  const run = ++speechRun
  const askedAt = performance.now()
  // Måste något avbrytas först får rösten en kort stund på sig innan nästa mening startas.
  const settle = cancelSpeech() ? 120 : 0
  // Började en ljudeffekt nyss väntar rösten tills effektens början är spelad: startar båda i
  // samma ögonblick klipps början av meningen på iPhone.
  const sinceEffect = performance.now() - lastEffectAt
  const afterEffect = sinceEffect < 150 ? Math.ceil(150 - sinceEffect) : 0
  const next = (i: number) => {
    if (run !== speechRun) return
    if (i >= queue.length) return onDone?.()
    const u = utter(queue[i], raw)
    liveUtterance = u
    let done = false
    const after = (how: 'end' | 'error' | 'guard', error = '') => {
      if (done) return
      done = true
      clearTimeout(guard)
      if (how === 'end') diag.ended++
      else if (how === 'guard') diag.guarded++
      // "canceled" och "interrupted" är avbrott appen själv gjort, inte fel.
      else if (error !== 'canceled' && error !== 'interrupted') {
        // Felkoden (not-allowed, audio-busy, synthesis-failed …) är den viktigaste ledtråden
        // när rösten är tyst.
        diag.speechErrors++
        diag.lastSpeechError = error || 'okänt'
        log(`talfel: ${error || 'okänt'}`)
      }
      if (liveUtterance === u) liveUtterance = null
      lastSpeechAt = performance.now()
      if (i + 1 < queue.length) setTimeout(() => next(i + 1), gapMs)
      else next(i + 1)
    }
    let requestedAt = 0
    u.onstart = () => {
      diag.started++
      // Tid från att meningen lämnades till rösten tills den hördes, och från att appen bad om
      // uppläsningen (med appens egna väntetider). De två visar var en tystnad uppstår.
      if (requestedAt) noteStart(performance.now() - requestedAt, performance.now() - askedAt)
    }
    u.onend = () => after('end')
    u.onerror = (e) => after('error', (e as SpeechSynthesisErrorEvent).error)
    // Om rösten aldrig meddelar att den är klar (händer på vissa enheter) går vi vidare
    // efter ungefär den tid meningen borde ta att läsa.
    const guard = setTimeout(() => after('guard'), 1500 + [...queue[i]].length * 260)
    diag.spoken++
    try {
      // Rösten kan ha fastnat i pausat läge efter att appen legat i bakgrunden. resume() anropas
      // bara då: på en röst som inte är pausad kan det störa starten av nästa mening.
      if (speechSynthesis.paused) speechSynthesis.resume()
    } catch {
      /* finns inte överallt */
    }
    // Rösten hålls varm i förväg under passet (se keepSpeechWarm). En uppvärmning här, direkt
    // före meningen, gav en hel extra startsträcka och märktes som en sekunds tystnad.
    requestedAt = performance.now()
    speechSynthesis.speak(u)
  }
  const wait = Math.max(delayMs + settle, afterEffect)
  if (wait > 0) setTimeout(() => next(0), wait)
  else next(0)
}

export function stopSpeaking() {
  speechRun++
  cancelSpeech()
  liveUtterance = null
}

/** iPhone tillåter den första uppläsningen bara i en tryckning. Därför sägs en tom, tyst
 *  mening vid den första tryckningen; efter det får appen läsa upp på egen hand, till
 *  exempel när ett ordkort visas. */
let speechPrimed = false
function primeSpeech() {
  if (speechPrimed || !canSpeak) return
  speechPrimed = true
  try {
    const u = new SpeechSynthesisUtterance(' ')
    u.volume = 0
    u.lang = 'ja-JP'
    speechSynthesis.speak(u)
    log('talet upplåst')
  } catch (err) {
    log(`talet kunde inte låsas upp: ${String((err as Error)?.message ?? err)}`)
  }
}
if (typeof window !== 'undefined' && canSpeak) {
  for (const ev of ['touchend', 'click', 'keydown'] as const) window.addEventListener(ev, primeSpeech, { capture: true, passive: true, once: true })
}

/** Talkön kan fastna efter att appen legat i bakgrunden. När appen visas igen töms den. */
function clearStuckSpeech() {
  if (!canSpeak) return
  try {
    if (speechSynthesis.speaking || speechSynthesis.pending || speechSynthesis.paused) {
      speechSynthesis.cancel()
      liveUtterance = null
      log('talkön tömd')
    }
  } catch {
    /* inget att göra */
  }
}

// ---------------------------------------------------------------- Partiklar

interface Particle { x: number; y: number; vx: number; vy: number; s: number; r: number; vr: number; color: string; life: number; age: number; shape: 0 | 1 | 2; g: number }
let canvas: HTMLCanvasElement | null = null
let parts: Particle[] = []
let running = false
const reduced = () => typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches

/** Ritytans upplösning. Telefoner med tre bildpunkter per punkt får två: partiklarna är små och
 *  rör sig, så skillnaden syns inte, men ytan att rensa och rita varje bildruta blir mindre än hälften. */
const scale = () => Math.min(2, devicePixelRatio || 1)

function stage(): CanvasRenderingContext2D | null {
  if (!canvas) {
    canvas = document.createElement('canvas')
    canvas.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;pointer-events:none;z-index:100;display:none'
    document.body.appendChild(canvas)
  }
  const dpr = scale()
  const w = Math.round(innerWidth * dpr)
  const h = Math.round(innerHeight * dpr)
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w
    canvas.height = h
  }
  return canvas.getContext('2d')
}

// En fyruddig stjärna med storleken 1, uträknad en gång.
const STAR = Array.from({ length: 8 }, (_, i) => {
  const rad = i % 2 ? 0.22 : 0.6
  return [Math.cos((i * Math.PI) / 4) * rad, Math.sin((i * Math.PI) / 4) * rad] as const
})

function loop(prev: number) {
  const c = stage()
  if (!c) return
  const dpr = scale()
  // Ytan ligger över hela skärmen. Den visas bara medan något ritas, så att webbläsaren
  // inte behöver lägga ett genomskinligt lager över allt annat resten av tiden.
  canvas!.style.display = 'block'
  const frame = (t: number) => {
    const dt = Math.min(40, t - prev) / 16.7
    prev = t
    c.setTransform(1, 0, 0, 1, 0, 0)
    c.clearRect(0, 0, canvas!.width, canvas!.height)
    // Döda partiklar tas bort på plats, utan att en ny lista skapas varje bildruta.
    let alive = 0
    for (let i = 0; i < parts.length; i++) {
      const p = parts[i]
      if (p.age >= p.life) continue
      parts[alive++] = p
      p.age += dt * 16.7
      p.vy += p.g * dt
      p.vx *= Math.pow(0.985, dt)
      p.x += p.vx * dt
      p.y += p.vy * dt
      p.r += p.vr * dt
      const k = 1 - p.age / p.life
      const cos = Math.cos(p.r)
      const sin = Math.sin(p.r)
      c.setTransform(cos, sin, -sin, cos, p.x * dpr, p.y * dpr)
      c.globalAlpha = Math.max(0, Math.min(1, k * 1.6))
      c.fillStyle = p.color
      const s = p.s * dpr * (p.shape === 2 ? k : 1)
      if (p.shape === 0) c.fillRect(-s / 2, -s / 4, s, s / 2)
      else if (p.shape === 1) {
        c.beginPath()
        c.arc(0, 0, s / 2, 0, Math.PI * 2)
        c.fill()
      } else {
        c.beginPath()
        for (const [x, y] of STAR) c.lineTo(x * s, y * s)
        c.closePath()
        c.fill()
      }
    }
    parts.length = alive
    if (alive) requestAnimationFrame(frame)
    else {
      running = false
      c.setTransform(1, 0, 0, 1, 0, 0)
      c.clearRect(0, 0, canvas!.width, canvas!.height)
      canvas!.style.display = 'none'
    }
  }
  requestAnimationFrame(frame)
}

function emit(list: Particle[]) {
  if (reduced() || typeof document === 'undefined') return
  parts.push(...list)
  if (!running) {
    running = true
    loop(performance.now())
  }
}

const COLORS = ['#e5484d', '#f5a524', '#30a46c', '#3e63dd', '#8e4ec6', '#ffd60a']
const GOOD = ['#3fbf7c', '#8fe3b6', '#ffd60a', '#ffffff']

/** Liten gnistkaskad från ett element – används när ett svar är rätt. */
export function burst(el: Element | null | undefined, count = 14) {
  if (!el) return
  quiet()
  const lag = lagMs()
  if (lag > 0) return void setTimeout(() => burstNow(el, count), lag)
  burstNow(el, count)
}

function burstNow(el: Element, count: number) {
  if (!el.isConnected) return
  const r = el.getBoundingClientRect()
  const cx = r.left + r.width / 2
  const cy = r.top + r.height / 2
  emit(
    Array.from({ length: count }, (_, i): Particle => {
      const a = (i / count) * Math.PI * 2 + Math.random() * 0.4
      const v = 2.2 + Math.random() * 3.2
      return {
        x: cx + (Math.cos(a) * r.width) / 3,
        y: cy + (Math.sin(a) * r.height) / 3,
        vx: Math.cos(a) * v,
        vy: Math.sin(a) * v - 1.2,
        s: 7 + Math.random() * 7,
        r: Math.random() * Math.PI,
        vr: (Math.random() - 0.5) * 0.3,
        color: GOOD[i % GOOD.length],
        life: 520 + Math.random() * 280,
        age: 0,
        shape: i % 3 === 0 ? 1 : 2,
        g: 0.12,
      }
    }),
  )
}

/** Konfettiregn från båda sidor – används när passet är klart. */
export function confetti() {
  const make = (side: -1 | 1) =>
    Array.from({ length: 80 }, (): Particle => ({
      x: side < 0 ? 0 : innerWidth,
      y: innerHeight * 0.62,
      vx: -side * (4 + Math.random() * 9),
      vy: -(8 + Math.random() * 12),
      s: 6 + Math.random() * 7,
      r: Math.random() * Math.PI,
      vr: (Math.random() - 0.5) * 0.5,
      color: COLORS[Math.floor(Math.random() * COLORS.length)],
      life: 2200 + Math.random() * 900,
      age: 0,
      shape: Math.random() < 0.75 ? 0 : 1,
      g: 0.38,
    }))
  emit([...make(-1), ...make(1)])
}

/** Fyrverkeri: en rund smäll av gnistor på en plats på skärmen (0–1 i bredd och höjd). */
export function firework(x: number, y: number, palette: string[], count = 46, power = 1) {
  const cx = x * innerWidth
  const cy = y * innerHeight
  emit(
    Array.from({ length: count }, (_, i): Particle => {
      const a = (i / count) * Math.PI * 2 + Math.random() * 0.25
      const v = (3.5 + Math.random() * 5.5) * power
      return {
        x: cx,
        y: cy,
        vx: Math.cos(a) * v,
        vy: Math.sin(a) * v,
        s: 6 + Math.random() * 8,
        r: Math.random() * Math.PI,
        vr: (Math.random() - 0.5) * 0.3,
        color: palette[i % palette.length],
        life: 900 + Math.random() * 500,
        age: 0,
        shape: i % 2 ? 2 : 1,
        g: 0.09,
      }
    }),
  )
}

/** Långsamt fallande konfetti från överkanten. */
function rain(count = 70) {
  emit(
    Array.from({ length: count }, (): Particle => ({
      x: Math.random() * innerWidth,
      y: -20 - Math.random() * innerHeight * 0.5,
      vx: (Math.random() - 0.5) * 2,
      vy: 2 + Math.random() * 3,
      s: 6 + Math.random() * 7,
      r: Math.random() * Math.PI,
      vr: (Math.random() - 0.5) * 0.4,
      color: COLORS[Math.floor(Math.random() * COLORS.length)],
      life: 3200 + Math.random() * 1400,
      age: 0,
      shape: Math.random() < 0.7 ? 0 : 1,
      g: 0.03,
    })),
  )
}

/** Firandet när ett pass är klart: musiken, och fyrverkerier som smäller på ackorden. */
export function celebrate() {
  fx.complete()
  const lag = lagMs()
  const at = (seconds: number, run: () => void) => setTimeout(run, seconds * 1000 + lag)
  const GOLD = ['#ffd60a', '#ffe98a', '#ffffff', '#f5a524']
  const ROSE = ['#f0595e', '#ffb1b3', '#ffffff', '#ffd60a']
  const MINT = ['#3fbf7c', '#8fe3b6', '#ffffff', '#6ea8ff']
  at(HIT_TIMES[0], () => firework(0.5, 0.3, GOLD))
  at(HIT_TIMES[1], () => firework(0.2, 0.24, ROSE))
  at(HIT_TIMES[2], () => firework(0.8, 0.24, MINT))
  at(FINALE_AT, () => {
    firework(0.5, 0.3, [...GOLD, ...ROSE, ...MINT], 90, 1.5)
    confetti()
  })
  at(FINALE_AT + 0.35, () => rain())
  at(FINALE_AT + 0.6, () => {
    firework(0.15, 0.5, GOLD, 30, 0.8)
    firework(0.85, 0.5, GOLD, 30, 0.8)
  })
}

/** Fyrverkerier på skärmen för det 10:e, 20:e, 30:e … svaret i rad – fler och större för varje
 *  nivå, i takt med fanfaren. Returnerar hur många sekunder firandet pågår. */
export function streakFireworks(n: number) {
  const level = milestoneLevel(n)
  if (!level) return
  const lag = lagMs()
  const at = (seconds: number, run: () => void) => setTimeout(run, seconds * 1000 + lag)
  const GOLD = ['#ffd60a', '#ffe98a', '#ffffff', '#f5a524']
  const ROSE = ['#f0595e', '#ffb1b3', '#ffffff', '#ffd60a']
  const MINT = ['#3fbf7c', '#8fe3b6', '#ffffff', '#6ea8ff']
  const SKY = ['#6ea8ff', '#b7d2ff', '#ffffff', '#c58af0']
  const power = 1 + Math.min(level, 6) * 0.12
  // Löpningen vid var femte rätt når sin topp efter ungefär en halv sekund.
  const hit = 0.5
  at(hit, () => firework(0.5, 0.3, GOLD, 40 + level * 6, power))
  if (level >= 2) at(hit + 0.1, () => firework(0.22, 0.26, ROSE, 36, power))
  if (level >= 2) at(hit + 0.16, () => firework(0.78, 0.26, MINT, 36, power))
  if (level >= 3) at(hit + 0.3, () => confetti())
  if (level >= 4) at(hit + 0.4, () => firework(0.5, 0.18, SKY, 60, power * 1.2))
  if (level >= 5) {
    at(hit + 0.9, () => firework(0.3, 0.4, GOLD, 50, power))
    at(hit + 1.0, () => firework(0.7, 0.4, ROSE, 50, power))
    at(hit + 1.3, () => firework(0.5, 0.3, [...GOLD, ...ROSE, ...MINT, ...SKY], 110, power * 1.4))
  }
  if (level >= 10) at(hit + 1.6, () => rain(110))
}

// ---------------------------------------------------------------- Tema

/** Avgör om mörkt läge ska gälla just nu enligt inställningarna. */
export function isDark(theme: string, from: string, to: string, now = new Date()): boolean {
  if (theme === 'dark') return true
  if (theme === 'light') return false
  if (theme === 'schedule') {
    const mins = (s: string) => {
      const [h, m] = s.split(':').map(Number)
      return (h || 0) * 60 + (m || 0)
    }
    const cur = now.getHours() * 60 + now.getMinutes()
    const a = mins(from)
    const b = mins(to)
    return a <= b ? cur >= a && cur < b : cur >= a || cur < b
  }
  return typeof matchMedia !== 'undefined' && matchMedia('(prefers-color-scheme: dark)').matches
}
