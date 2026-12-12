import { getSnap } from './store'
import { applySay, sayList, type SayList } from './say'
import { japaneseVoices, pickVoice } from './voice'
import { milestoneLevel, streakTier } from './streak'

// ---------------------------------------------------------------- Ljud

interface Engine { ctx: AudioContext; out: AudioNode; wet: AudioNode; noise: AudioBuffer }
let engine: Engine | null = null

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
  // Avbryter telefonen ljudet under ett pass (läget blir "interrupted" eller "suspended")
  // försöker appen starta det igen direkt, i stället för att vänta på nästa tryckning.
  ctx.addEventListener?.('statechange', () => {
    if ((ctx.state as string) === 'running') return void (selfSuspended = false)
    // Det som stod på tur att spelas kastas, så att det inte kommer i en klump när ljudet
    // startar igen.
    flushLive()
    if (selfSuspended) return
    diag.interruptions++
    if (talking()) {
      // Telefonen stängde ljudeffekterna därför att rösten började läsa: de två delar inte på
      // ljudutgången här. Det kommer appen ihåg, och låter i fortsättningen rösten läsa klart
      // innan ljudeffekterna väcks.
      setConflict(true)
      return
    }
    if (sessionActive) setTimeout(wake, 150)
  })
  const comp = ctx.createDynamicsCompressor()
  comp.threshold.value = -18
  comp.ratio.value = 4
  comp.attack.value = 0.003
  comp.release.value = 0.2
  const master = ctx.createGain()
  master.gain.value = 0.9
  master.connect(comp).connect(ctx.destination)

  const len = Math.floor(ctx.sampleRate * 1.4)
  const impulse = ctx.createBuffer(2, len, ctx.sampleRate)
  for (let ch = 0; ch < 2; ch++) {
    const d = impulse.getChannelData(ch)
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3.2)
  }
  const reverb = ctx.createConvolver()
  reverb.buffer = impulse
  const wet = ctx.createGain()
  wet.gain.value = 0.22
  wet.connect(reverb).connect(master)
  // Ett delat brus som alla brusljud klipper ur, i stället för att skapa nytt varje gång.
  const noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate)
  const nd = noise.getChannelData(0)
  for (let i = 0; i < nd.length; i++) nd[i] = Math.random() * 2 - 1

  return { ctx, out: master, wet, noise }
}

// Mobiler stänger av ljudutgången efter en stunds tystnad, och nästa ljud kommer då för
// sent – efter animationen det hör till. Under ett pass spelas därför en helt tyst signal
// (bara nollor, inget brus) som håller utgången vaken. Utanför pass stängs ljudet av helt.
let keepAlive: AudioBufferSourceNode | null = null
let sessionActive = false
let sleepTimer: ReturnType<typeof setTimeout> | undefined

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
  keepAlive?.disconnect()
  keepAlive = null
}

/** Ett pass börjar: ljudet hålls redo så att effekterna kommer i takt med animationerna. */
export function audioSessionStart() {
  sessionActive = true
  clearTimeout(sleepTimer)
  if (engine) startKeepAlive()
}

/** Ett pass är slut: när sista ljudet klingat ut (`afterMs`) stängs ljudmotorn av helt. */
export function audioSessionEnd(afterMs = 0) {
  sessionActive = false
  clearTimeout(sleepTimer)
  const sleep = () => {
    if (sessionActive) return
    // Läser rösten fortfarande? Vänta. Att stänga ljudet mitt i en mening kan tysta rösten.
    if (speechBusy()) return void (sleepTimer = setTimeout(sleep, 1500))
    stopKeepAlive()
    suspendSelf()
    // Ljudläget ("playback") lämnas som det är. Att växla det fram och tillbaka mellan pass
    // gav på nyare iPhone att ibland rösten och ibland ljudeffekterna föll bort.
  }
  sleepTimer = setTimeout(sleep, afterMs)
}

/** Felsökningsuppgifter om ljudet: hur ofta ljudmotorn avbrutits och hur uppläsningarna gått. */
const diag = { interruptions: 0, resumes: 0, spoken: 0, ended: 0, guarded: 0, speechErrors: 0, lastSpeechError: '', skipped: 0, flushed: 0 }

// På vissa telefoner (sett på iPhone 17) delar rösten och ljudeffekterna inte på ljudutgången:
// när den ena börjar tystnar den andra. Då gällde förut "den som kom sist vinner", vilket gav
// att ibland rösten och ibland ljudeffekterna föll bort. Har appen sett en sådan krock turas
// de om i stället: rösten har företräde, och ljudeffekterna väntar tills den läst klart.
const CONFLICT_KEY = 'audioConflict'
let conflict = (() => {
  try {
    return localStorage.getItem(CONFLICT_KEY) === '1'
  } catch {
    return false
  }
})()
function setConflict(on: boolean) {
  if (conflict === on) return
  conflict = on
  try {
    if (on) localStorage.setItem(CONFLICT_KEY, '1')
    else localStorage.removeItem(CONFLICT_KEY)
  } catch {
    /* gäller då tills appen stängs */
  }
}

/** Satt när appen själv har stängt av ljudmotorn (till skillnad från att telefonen gjort det). */
let selfSuspended = false
function suspendSelf() {
  if (engine?.ctx.state !== 'running') return
  selfSuspended = true
  void engine.ctx.suspend()
}

/** Ljud som är startade eller står på tur. Avbryts ljudmotorn stoppas de. */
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
    diag.flushed++
  }
  live.clear()
}

/** Rösten läser just nu (eller ska strax börja). */
function talking(): boolean {
  return liveUtterance !== null || speechBusy()
}

/** Rösten läser, eller har något på kö. */
function speechBusy(): boolean {
  return typeof speechSynthesis !== 'undefined' && (speechSynthesis.speaking || speechSynthesis.pending)
}

/** Väcker ljudmotorn om den har stannat medan appen syns: iPhone avbryter den ibland själv,
 *  till exempel när rösten börjar eller slutar läsa. Utan det här förblev ljudeffekterna tysta
 *  tills nästa tryckning – och då hann tryckningens eget ljud inte med. */
function wake() {
  if (!engine || typeof document === 'undefined' || document.visibilityState !== 'visible') return
  if (!getSnap().settings.sound || engine.ctx.state === 'running') return
  // Aldrig medan rösten läser: att starta ljudeffekterna då kan tysta den.
  if (talking()) return
  diag.resumes++
  void engine.ctx.resume().catch(() => {})
}

/** iPhone spelar bara upp ljud som startats av en tryckning, och tystar webbljud när
 *  ringsignalen är avstängd. Därför väcks ljudet vid varje tryckning, och appen ber om
 *  att få spela upp som en vanlig mediaapp. */
function unlock() {
  if (!getSnap().settings.sound) return
  try {
    const session = (navigator as unknown as { audioSession?: { type: string } }).audioSession
    if (session && session.type !== 'playback') session.type = 'playback'
    engine ??= build()
    const { ctx } = engine
    if (ctx.state !== 'running' && !(conflict && talking())) {
      void ctx.resume()
      const src = ctx.createBufferSource()
      src.buffer = ctx.createBuffer(1, 1, 22050)
      src.connect(ctx.destination)
      src.start(0)
    }
    if (sessionActive) startKeepAlive()
    else {
      // Utanför pass: väck ljudet för ett enstaka ljud och stäng av igen strax efteråt.
      clearTimeout(sleepTimer)
      const idle = () => {
        if (sessionActive || engine?.ctx.state !== 'running') return
        // Inte medan rösten läser: då kan uppläsningen klippas av.
        if (speechBusy()) return void (sleepTimer = setTimeout(idle, 1500))
        suspendSelf()
      }
      sleepTimer = setTimeout(idle, 4000)
    }
    syncLag()
  } catch {
    /* ljud är inte nödvändigt */
  }
}
if (typeof window !== 'undefined') {
  for (const ev of ['pointerdown', 'touchend', 'keydown'] as const) window.addEventListener(ev, unlock, { capture: true, passive: true })
  // Spara batteri när appen inte syns; ljudet väcks igen vid nästa tryckning.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden' && engine?.ctx.state === 'running') suspendSelf()
    // Tillbaka i appen mitt i ett pass: väck ljudet direkt i stället för vid nästa tryckning.
    // (iPhone kan också ha avbrutit ljudet själv, t.ex. vid ett samtal – läget heter då "interrupted".)
    else if (document.visibilityState === 'visible' && sessionActive && engine && engine.ctx.state !== 'running') void engine.ctx.resume().catch(() => {})
  })
}

/** Ljudmotorns läge, för felsökning i inställningarna. */
export function audioStatus() {
  const ctx = engine?.ctx as (AudioContext & { outputLatency?: number }) | undefined
  const session = (navigator as unknown as { audioSession?: { type: string } }).audioSession
  return {
    state: ctx ? (ctx.state as string) : 'inte startad',
    sampleRate: ctx?.sampleRate ?? 0,
    latencyMs: ctx ? Math.round(((ctx.baseLatency || 0) + (ctx.outputLatency || 0)) * 1000) : 0,
    session: session?.type ?? 'saknas',
    voice: currentVoice()?.name ?? 'ingen japansk röst',
    voices: listVoices().length,
    ...diag,
    conflict,
  }
}

/** Hur många millisekunder ljudet når örat efter att det startats. Enheten rapporterar
 *  sin egen fördröjning; därtill kommer det användaren ställt in själv. Animationer som
 *  hör ihop med ett ljud väntar lika länge, så att de syns och hörs samtidigt. */
export function lagMs(): number {
  const settings = getSnap().settings
  if (!settings.sound) return 0
  const ctx = engine?.ctx as (AudioContext & { outputLatency?: number }) | undefined
  const measured = ctx ? ((ctx.baseLatency || 0) + (ctx.outputLatency || 0)) * 1000 : 0
  return Math.round(Math.min(400, Math.max(0, measured + (settings.audioLag || 0))))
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
  unlock()
  if (!engine) return null
  // Rösten läser och delar inte ljudutgången med ljudeffekterna: hoppa över effekten hellre
  // än att tysta rösten. Likaså om telefonen har avbrutit ljudet – annars läggs effekterna på
  // kö och kommer alla på en gång när ljudet startar igen.
  if ((conflict && talking()) || (engine.ctx.state as string) === 'interrupted') {
    diag.skipped++
    return null
  }
  return engine
}

interface ToneOpts { type?: OscillatorType; gain?: number; slideTo?: number; attack?: number; wet?: number }

function tone(freq: number, start: number, dur: number, opts: ToneOpts = {}) {
  const e = audio()
  if (!e) return
  const t = e.ctx.currentTime + start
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
  const t = e.ctx.currentTime + start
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
  src.start(e.ctx.currentTime + start)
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

/** Avbryter rösten om den läser. Att avbryta när inget läses gör inget nytta, och på nyare
 *  iPhone kan ett avbrott direkt före en ny uppläsning göra att den nya aldrig hörs. */
function cancelSpeech(): boolean {
  if (!canSpeak || !speechBusy()) return false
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
  // Måste något avbrytas först får rösten en kort stund på sig innan nästa mening startas.
  const settle = cancelSpeech() ? 120 : 0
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
        diag.speechErrors++
        diag.lastSpeechError = error || 'okänt'
      }
      if (liveUtterance === u) liveUtterance = null
      // Uppläsningen kan ha fått telefonen att avbryta ljudeffekterna: väck dem igen.
      wake()
      if (i + 1 < queue.length) setTimeout(() => next(i + 1), gapMs)
      else next(i + 1)
    }
    u.onend = () => after('end')
    u.onerror = (e) => after('error', (e as SpeechSynthesisErrorEvent).error)
    // Om rösten aldrig meddelar att den är klar (händer på vissa enheter) går vi vidare
    // efter ungefär den tid meningen borde ta att läsa.
    const guard = setTimeout(() => after('guard'), 1500 + [...queue[i]].length * 260)
    diag.spoken++
    try {
      // Rösten kan ha fastnat i pausat läge efter att appen legat i bakgrunden.
      speechSynthesis.resume()
    } catch {
      /* finns inte överallt */
    }
    speechSynthesis.speak(u)
  }
  if (delayMs + settle > 0) setTimeout(() => next(0), delayMs + settle)
  else next(0)
}

export function stopSpeaking() {
  speechRun++
  const was = liveUtterance !== null
  cancelSpeech()
  liveUtterance = null
  // Rösten är tyst nu: ljudeffekterna kan komma tillbaka.
  if (was) setTimeout(wake, 80)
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
