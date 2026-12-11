import type { Snapshot } from './store'
import { dueWords } from './session'
import { isProblem, statusOf, type Status } from './srs'
import { dayIndex, dayKey, dayStart } from './days'
export { dayKey }

function addDays(ts: number, n: number): number {
  const d = new Date(ts)
  d.setDate(d.getDate() + n)
  return d.getTime()
}

/** Så många dagar i rad som ger en streak freeze. */
export const FREEZE_EVERY = 10

/** Streak med streak freeze. En dag räknas om minst ett ord övats den dagen. Var tionde dag i
 *  rad ger en kupong ("streak freeze"). Missar man en dag används en kupong av sig själv:
 *  streaken ligger kvar (men växer inte den dagen). Utan kupong nollställs den.
 *
 *  Allt räknas fram ur vilka dagar man har övat, från den första dagen och framåt. Inget sparas
 *  för sig, så kuponger och streak blir alltid lika på alla enheter. Dagen i dag räknas som
 *  missad först när den är slut. */
/** Dagen då streak freeze infördes (11 december 2026). Missade dagar före den bröt streaken
 *  på riktigt, och den historien skrivs inte om i efterhand: kuponger används bara från den här
 *  dagen. Det man tjänat ihop i sin pågående streak finns däremot med från början. */
export const FREEZE_SINCE = dayIndex(new Date(2026, 11, 11, 12).getTime())

export function streaks(days: Set<string>, now: number, since = FREEZE_SINCE) {
  const today = dayIndex(now)
  const keyOf = (day: number) => dayKey(dayStart(day) + 12 * 3_600_000)
  const doneToday = days.has(keyOf(today))
  let first = Infinity
  for (const key of days) {
    const [y, m, d] = key.split('-').map(Number)
    first = Math.min(first, dayIndex(new Date(y, m - 1, d, 12).getTime()))
  }
  let current = 0
  let longest = 0
  let freezes = 0
  let earned = 0
  const frozen: string[] = []
  let earnedToday = false
  const last = doneToday ? today : today - 1
  for (let day = first; day <= last; day++) {
    const key = keyOf(day)
    if (days.has(key)) {
      current++
      longest = Math.max(longest, current)
      if (current % FREEZE_EVERY === 0) {
        freezes++
        earned++
        if (day === today) earnedToday = true
      }
    } else if (day >= since && current > 0 && freezes > 0) {
      freezes--
      frozen.push(key)
    } else {
      current = 0
      // Före införandet fanns inga kuponger att spara: bara den pågående streaken räknas.
      if (day < since) freezes = 0
    }
  }
  return {
    current,
    longest,
    doneToday,
    /** Kuponger som finns kvar att använda. */
    freezes,
    /** Kuponger som tjänats ihop totalt. */
    freezesEarned: earned,
    /** Dagar som räddats av en kupong. */
    frozen,
    /** En kupong användes för gårdagen. */
    frozenYesterday: frozen.includes(keyOf(today - 1)),
    /** Dagens pass gav en ny kupong. */
    earnedToday,
    /** Dagar i rad som återstår till nästa kupong. */
    nextFreezeIn: FREEZE_EVERY - (current % FREEZE_EVERY),
  }
}

export function computeStats(snap: Snapshot, now: number) {
  // Bygger på dagssummeringarna i store – aldrig på de enskilda svaren.
  const days = new Set(snap.days.keys())
  const perDay = snap.days
  let total = 0
  let correct = 0
  let ms = 0
  for (const d of perDay.values()) {
    total += d.total
    correct += d.correct
    ms += d.ms
  }
  const status: Record<Status, number> = { new: 0, learning: 0, young: 0, mature: 0 }
  let problems = 0
  let suspended = 0
  for (const w of snap.words.values()) {
    const c = snap.cards.get(w.id)
    status[statusOf(c)]++
    if (isProblem(c)) problems++
    if (w.suspended) suspended++
  }
  const history = Array.from({ length: 14 }, (_, i) => {
    const t = addDays(now, i - 13)
    const d = perDay.get(dayKey(t))
    return { ts: t, key: dayKey(t), total: d?.total ?? 0, correct: d?.correct ?? 0 }
  })
  // Prognos per dag (dygnsgräns 04:00). Allt som redan är försenat räknas till i dag.
  const today = dayIndex(now)
  const forecast = Array.from({ length: 7 }, (_, i) => ({ ts: dayStart(today + i) + 12 * 3_600_000, count: 0 }))
  for (const w of snap.words.values()) {
    const c = snap.cards.get(w.id)
    if (!c || w.suspended || c.state === 0) continue
    const idx = Math.max(0, dayIndex(c.due) - today)
    if (idx < 7) forecast[idx].count++
  }
  // Dagens repetitioner: hur många som återstår och hur många som redan är gjorda.
  const todayLeft = dueWords(snap, now).length
  const reviewedToday = perDay.get(dayKey(now))?.reviewed.size ?? 0
  const week = history.slice(-7).reduce((a, d) => ({ total: a.total + d.total, correct: a.correct + d.correct }), { total: 0, correct: 0 })
  return {
    words: snap.words.size,
    learned: status.young + status.mature,
    status,
    problems,
    suspended,
    total,
    accuracy: total ? correct / total : 0,
    weekAccuracy: week.total ? week.correct / week.total : 0,
    weekTotal: week.total,
    minutes: Math.round(ms / 60_000),
    history,
    forecast,
    todayLeft,
    reviewedToday,
    ...streaks(days, now),
  }
}
