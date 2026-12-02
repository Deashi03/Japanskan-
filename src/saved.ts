// Ett pågående pass sparas på enheten, så att man kan gå till menyn eller stänga appen och
// fortsätta senare samma dag. Svaren i sig sparas alltid direkt; det här är bara var i passet
// man var: kön, tiden, sviten och resultatet så långt.
import { dayIndex } from './days'
import type { QItem } from './session'

export interface PassTally { answered: number; correct: number; newWords: number; combo: number; bestCombo: number }
export type PassMode = 'normal' | 'extra' | 'overtime' | 'asking' | 'bonus'

export interface SavedPass {
  v: 1
  /** Dagen passet hör till (dygnet börjar 04:00). Nästa dag har schemat ändrats och passet kastas. */
  day: number
  /** Passets längd i minuter, eller null för obegränsat. */
  minutes: number | null
  review: boolean
  queue: QItem[]
  held: QItem[]
  mode: PassMode
  tally: PassTally
  known: number
  /** Förfluten tid i millisekunder. */
  elapsed: number
  /** Kön längd när passet började (för framstegsfältet i obegränsade pass). */
  startCount: number
}

const KEY = 'savedPass'

/** Kontrollerar ett sparat pass: rätt form, från i dag och med något kvar att göra. */
export function validPass(raw: unknown, now: number): SavedPass | null {
  const p = raw as Partial<SavedPass> | null
  if (!p || typeof p !== 'object' || p.v !== 1) return null
  if (p.day !== dayIndex(now)) return null
  if (!Array.isArray(p.queue) || !Array.isArray(p.held) || !p.tally || typeof p.elapsed !== 'number') return null
  if (!(p.minutes === null || typeof p.minutes === 'number')) return null
  const okItem = (q: QItem) => !!q && typeof q.wordId === 'string' && (q.kind === 'intro' || q.kind === 'quiz')
  if (![...p.queue, ...p.held].every(okItem)) return null
  if (p.queue.length + p.held.length === 0) return null
  return p as SavedPass
}

export function loadPass(now = Date.now()): SavedPass | null {
  try {
    const pass = validPass(JSON.parse(localStorage.getItem(KEY) ?? 'null'), now)
    if (!pass) localStorage.removeItem(KEY)
    return pass
  } catch {
    return null
  }
}

export function savePass(pass: Omit<SavedPass, 'v' | 'day'>, now = Date.now()) {
  try {
    localStorage.setItem(KEY, JSON.stringify({ ...pass, v: 1, day: dayIndex(now) }))
  } catch {
    /* fullt eller avstängt lagringsutrymme: passet går då inte att återuppta, men inget går förlorat */
  }
}

export function clearPass() {
  try {
    localStorage.removeItem(KEY)
  } catch {
    /* inget att göra */
  }
}

/** Hur många frågor som återstår i ett sparat pass. */
export const passLeft = (p: SavedPass) => p.queue.length + p.held.length
