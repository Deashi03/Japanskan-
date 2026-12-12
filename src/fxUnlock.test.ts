// Reglerna för hur ljudmotorn startas och byts på iPhone, prövade mot en låtsad AudioContext.
// Riktigt ljud på en iPhone går inte att pröva här (inte heller i webbläsartesterna), så det
// här är det som håller reglerna på plats. Modulen importeras en gång för hela filen, eftersom
// varje import lägger nya lyssnare på window.
import 'fake-indexeddb/auto'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

class FakeCtx extends EventTarget {
  static all: FakeCtx[] = []
  /** Läget en ny motor har när den skapas. */
  static initial = 'suspended'
  /** resume() blir aldrig klar. */
  static hang = false
  state = FakeCtx.initial
  currentTime = 0
  sampleRate = 48000
  baseLatency = 0
  destination = {}
  resumes = 0
  starts = 0
  constructor() {
    super()
    FakeCtx.all.push(this)
  }
  resume() {
    this.resumes++
    if (FakeCtx.hang) return new Promise<void>(() => {})
    this.state = 'running'
    this.dispatchEvent(new Event('statechange'))
    return Promise.resolve()
  }
  close() {
    this.state = 'closed'
    return Promise.resolve()
  }
  createBuffer(_channels: number, length: number) {
    return { length, getChannelData: () => new Float32Array(length) }
  }
  createBufferSource() {
    return { buffer: null, loop: false, connect: (x: unknown) => x, disconnect() {}, stop() {}, addEventListener() {}, start: () => void this.starts++ }
  }
  private param() {
    return { value: 0, setValueAtTime() {}, exponentialRampToValueAtTime() {} }
  }
  private node(extra: object = {}) {
    return { connect: (x: unknown) => x, disconnect() {}, addEventListener() {}, start: () => void this.starts++, stop() {}, ...extra }
  }
  createGain() {
    return this.node({ gain: this.param() })
  }
  createDynamicsCompressor() {
    return this.node({ threshold: this.param(), ratio: this.param(), attack: this.param(), release: this.param() })
  }
  createConvolver() {
    return this.node({ buffer: null })
  }
  createOscillator() {
    return this.node({ type: 'sine', frequency: this.param(), detune: this.param() })
  }
  createBiquadFilter() {
    return this.node({ type: 'lowpass', frequency: this.param(), Q: this.param() })
  }
}

let now = 1000
const win = new EventTarget() as EventTarget & Record<string, unknown>
const doc = new EventTarget() as EventTarget & Record<string, unknown>
let fxm: typeof import('./fx')

const send = (type: string) => win.dispatchEvent(new Event(type))
const last = () => FakeCtx.all[FakeCtx.all.length - 1]
/** Tiden går, och motorns klocka följer med (eller står still). */
const pass = (ms: number, clockRuns = true) => {
  now += ms
  if (clockRuns && last()) last().currentTime += ms / 1000
}
/** En hel tryckning, som en telefon skickar den. */
const tap = () => ['pointerdown', 'pointerup', 'touchend', 'click'].forEach(send)

beforeAll(async () => {
  win.AudioContext = FakeCtx
  win.matchMedia = () => ({ matches: false })
  doc.visibilityState = 'visible'
  doc.documentElement = { style: { setProperty() {} } }
  vi.stubGlobal('window', win)
  vi.stubGlobal('document', doc)
  vi.spyOn(performance, 'now').mockImplementation(() => now)
  fxm = await import('./fx')
})

beforeEach(() => {
  // Varje test börjar utan motor, som efter att appen varit gömd.
  doc.visibilityState = 'hidden'
  doc.dispatchEvent(new Event('visibilitychange'))
  doc.visibilityState = 'visible'
  FakeCtx.all = []
  FakeCtx.initial = 'suspended'
  FakeCtx.hang = false
  now += 5000
})

describe('ljudmotorn startas bara i en riktig tryckning', () => {
  it('pointerdown bygger ingen motor, och inte heller ett ljud från en timer', () => {
    send('pointerdown')
    expect(FakeCtx.all).toHaveLength(0)
    fxm.fx.tap()
    fxm.fx.correct(3)
    expect(FakeCtx.all).toHaveLength(0)
    expect(fxm.audioStatus().state).toBe('ingen motor')
  })

  it('när fingret släpps byggs motorn och får sin start: resume och ett tyst sampel', () => {
    send('pointerdown')
    send('pointerup')
    expect(FakeCtx.all).toHaveLength(1)
    expect(last().resumes).toBe(1)
    // Det tysta samplet och håll-vaken-signalen.
    expect(last().starts).toBe(2)
    const s = fxm.audioStatus()
    expect(s).toMatchObject({ state: 'running', gestureStarted: true, keepAlive: true, engines: expect.any(Number) })
  })

  it('en motor som redan säger "running" får ändå en riktig start i tryckningen', () => {
    FakeCtx.initial = 'running'
    send('pointerdown')
    expect(FakeCtx.all).toHaveLength(0)
    send('pointerup')
    expect(last().resumes).toBe(1)
    expect(last().starts).toBe(2)
    expect(fxm.audioStatus().gestureStarted).toBe(true)
  })

  it('tangenttryck och click räknas också som riktiga tryckningar', () => {
    send('keydown')
    expect(FakeCtx.all).toHaveLength(1)
    doc.visibilityState = 'hidden'
    doc.dispatchEvent(new Event('visibilitychange'))
    doc.visibilityState = 'visible'
    send('click')
    expect(FakeCtx.all).toHaveLength(2)
  })

  it('en frisk motor rörs inte av de övriga händelserna i samma tryckning eller av nästa tryckning', () => {
    tap()
    const ctx = last()
    expect(ctx.resumes).toBe(1)
    pass(1500)
    tap()
    pass(3000)
    tap()
    expect(FakeCtx.all).toHaveLength(1)
    expect(ctx.resumes).toBe(1)
  })
})

describe('en trasig motor byts i nästa riktiga tryckning', () => {
  it('avbruten av telefonen: pointerdown rör den inte, släppet bygger en ny', () => {
    tap()
    const old = last()
    old.state = 'interrupted'
    old.dispatchEvent(new Event('statechange'))
    pass(2000, false)
    send('pointerdown')
    expect(FakeCtx.all).toHaveLength(1)
    send('pointerup')
    expect(FakeCtx.all).toHaveLength(2)
    expect(old.state).toBe('closed')
    expect(last().resumes).toBe(1)
    expect(fxm.audioStatus().log.join('\n')).toMatch(/motorn stängd: avbruten av telefonen/)
  })

  it('säger "running" men klockan står still: den byts', () => {
    tap()
    const old = last()
    // En sekund går på riktigt, men motorns klocka rör sig inte.
    pass(1000, false)
    expect(fxm.audioStatus().clockMoves).toBe(false)
    tap()
    expect(FakeCtx.all).toHaveLength(2)
    expect(old.state).toBe('closed')
    expect(fxm.audioStatus().log.join('\n')).toMatch(/klockan står still/)
  })

  it('en start som aldrig blir klar: motorn byts vid nästa tryckning', () => {
    FakeCtx.hang = true
    tap()
    const old = last()
    expect(old.state).toBe('suspended')
    pass(600, false)
    // Fingret trycks ned: starten begärs igen, men blir fortfarande inte klar.
    send('pointerdown')
    expect(old.state).toBe('suspended')
    // När fingret släpps har det gått för lång tid: motorn byts mot en ny, som startar.
    FakeCtx.hang = false
    send('pointerup')
    expect(FakeCtx.all).toHaveLength(2)
    expect(old.state).toBe('closed')
    expect(last().state).toBe('running')
    expect(fxm.audioStatus().log.join('\n')).toMatch(/starten blev aldrig klar/)
  })

  it('en start som är på väg får tid på sig: ingen ny motor inom 0,4 sekunder', () => {
    FakeCtx.hang = true
    tap()
    pass(200, false)
    tap()
    expect(FakeCtx.all).toHaveLength(1)
  })
})

describe('när appen göms', () => {
  it('stängs motorn helt, och en ny byggs vid nästa tryckning', () => {
    tap()
    const old = last()
    doc.visibilityState = 'hidden'
    doc.dispatchEvent(new Event('visibilitychange'))
    expect(old.state).toBe('closed')
    expect(fxm.audioStatus()).toMatchObject({ state: 'ingen motor', keepAlive: false, gestureStarted: false })
    doc.visibilityState = 'visible'
    doc.dispatchEvent(new Event('visibilitychange'))
    // Att appen visas igen bygger ingenting; det gör först en tryckning.
    expect(FakeCtx.all).toHaveLength(1)
    send('pointerdown')
    expect(FakeCtx.all).toHaveLength(1)
    send('touchend')
    expect(FakeCtx.all).toHaveLength(2)
    expect(last().state).toBe('running')
  })

  it('även när sidan lämnas eller återställs ur webbläsarens minne', () => {
    tap()
    const a = last()
    send('pagehide')
    expect(a.state).toBe('closed')
    tap()
    const b = last()
    const show = new Event('pageshow') as Event & { persisted?: boolean }
    show.persisted = true
    win.dispatchEvent(show)
    expect(b.state).toBe('closed')
  })
})

describe('ljud och diagnos', () => {
  it('ett ljud spelas på den motor som finns, och väcker den om den somnat', () => {
    tap()
    const ctx = last()
    const before = ctx.starts
    fxm.fx.tap()
    expect(ctx.starts).toBeGreaterThan(before)
    // Somnat utan att vara avbruten: ljudet ber om start igen men bygger ingen ny motor.
    ctx.state = 'suspended'
    fxm.fx.tap()
    expect(ctx.resumes).toBe(2)
    expect(FakeCtx.all).toHaveLength(1)
  })

  it('en avbruten motor spelar inga ljud (de skulle annars komma i en klump senare)', () => {
    tap()
    const ctx = last()
    ctx.state = 'interrupted'
    ctx.dispatchEvent(new Event('statechange'))
    const before = ctx.starts
    fxm.fx.correct(2)
    expect(ctx.starts).toBe(before)
    expect(ctx.resumes).toBe(1)
  })

  it('"Bygg om ljudmotorn" stänger den gamla och startar en ny', () => {
    tap()
    const old = last()
    fxm.rebuildAudio()
    expect(old.state).toBe('closed')
    expect(FakeCtx.all).toHaveLength(2)
    expect(fxm.audioStatus()).toMatchObject({ state: 'running', gestureStarted: true })
  })

  it('rapporten innehåller läget och loggen', () => {
    tap()
    const report = fxm.audioReport()
    expect(report).toMatch(/Motor: running · startad i tryckning: ja/)
    expect(report).toMatch(/ny motor nr \d+/)
    expect(report).toMatch(/startad i en tryckning/)
  })
})
