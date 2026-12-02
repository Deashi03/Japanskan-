import 'fake-indexeddb/auto'
import { describe, expect, it } from 'vitest'
import { dayKey } from './days'
import { actions, db, getSnap, loadStore, logsReady, packDays, unpackDays, type DayAgg } from './store'
import type { LogData, Row } from './types'

const NOW = Date.now()
const DAY = 86_400_000
const log = (i: number, more: Partial<LogData> = {}): LogData => ({ wordId: 'w' + (i % 50), ts: NOW - (i % 30) * DAY, rating: 3, correct: i % 5 !== 0, exercise: 'type_sv', ms: 3000, review: true, ...more })
const row = (id: string, kind: Row['kind'], data: unknown, deleted = false): Row => ({ id, kind, data: deleted ? null : data, deleted, updatedAt: NOW, dirty: 0 }) as Row

describe('start med många svarsloggar', () => {
  it('appen startar utan att vänta på loggarna, och summeringen blir densamma när de lästs in', async () => {
    const N = 4500 // fler än en sida (2000), så att inläsningen går i flera bitar
    const rows: Row[] = [
      row('w:w1', 'word', { id: 'w1', word: '犬' }),
      row('c:w1', 'card', { state: 2, due: NOW }),
      row('settings', 'settings', { newPerSession: 7 }),
      ...Array.from({ length: N }, (_, i) => row('l:log' + String(i).padStart(5, '0'), 'log', log(i))),
      // En raderad logg ska inte räknas.
      row('l:zzz-deleted', 'log', log(1), true),
    ]
    await db.rows.bulkPut(rows)
    // En sparad summering från förra gången appen kördes: den visas direkt vid start.
    await db.meta.put({ key: 'dayCache', value: [[dayKey(NOW), 123, 100, 5000, [['w1', 2]]], [dayKey(NOW - DAY), 50, 40, 2000]] })

    await loadStore()
    // Direkt efter start: ord, kort och inställningar finns, och streaken kan visas ur den
    // sparade summeringen. Loggarna är inte inlästa än.
    expect(getSnap().words.size).toBe(1)
    expect(getSnap().cards.size).toBe(1)
    expect(getSnap().settings.newPerSession).toBe(7)
    expect(getSnap().logs.size).toBe(0)
    expect(getSnap().days.get(dayKey(NOW))?.total).toBe(123)
    expect(getSnap().days.get(dayKey(NOW))?.reviewed.get('w1')).toBe(2)

    // Medan loggarna läses in: ett nytt svar ges, ett annat ångras och en gammal logg raderas
    // (som vid synk). Allt ska räknas exakt en gång i den färdiga summeringen.
    // Ändringarna görs utan att vänta emellan: de slår igenom i minnet direkt, medan
    // inläsningen av loggarna ännu inte hunnit få sitt första svar från databasen.
    const writes = [
      actions.apply({ logs: [['nytt', log(0, { ts: NOW, correct: true })]] }),
      actions.apply({ logs: [['angrat', log(0, { ts: NOW })]] }),
      actions.apply({ logs: [['angrat', null]] }),
      actions.apply({ logs: [['log00003', null]] }),
    ]
    expect(getSnap().logs.size).toBe(1)
    const versionBefore = getSnap().version

    await Promise.all(writes)
    await logsReady
    const snap = getSnap()
    expect(snap.version).toBeGreaterThan(versionBefore)
    expect(snap.logs.size).toBe(N + 1 - 1)
    expect(snap.logs.has('nytt')).toBe(true)
    expect(snap.logs.has('angrat')).toBe(false)
    expect(snap.logs.has('log00003')).toBe(false)
    // Summeringen är omräknad från loggarna, inte kvar från den sparade.
    const expected = new Map<string, number>()
    for (let i = 0; i < N; i++) if (i !== 3) expected.set(dayKey(log(i).ts), (expected.get(dayKey(log(i).ts)) ?? 0) + 1)
    expected.set(dayKey(NOW), (expected.get(dayKey(NOW)) ?? 0) + 1)
    expect(snap.days.size).toBe(expected.size)
    for (const [k, n] of expected) expect(snap.days.get(k)?.total).toBe(n)
    const total = [...snap.days.values()].reduce((a, d) => a + d.total, 0)
    expect(total).toBe(N)

    // Ett svar efter att allt är inläst räknas som vanligt.
    await actions.apply({ logs: [['efter', log(0, { ts: NOW })]] })
    expect([...getSnap().days.values()].reduce((a, d) => a + d.total, 0)).toBe(N + 1)

    // Summeringen har sparats till nästa start.
    await new Promise((r) => setTimeout(r, 50))
    const saved = unpackDays((await db.meta.get('dayCache'))?.value)
    expect(saved.get(dayKey(NOW))?.total).toBe(expected.get(dayKey(NOW)))
    expect(saved.size).toBe(expected.size)
  })

  it('den sparade summeringen behåller repeterade ord bara för de senaste dagarna', () => {
    const days = new Map<string, DayAgg>([
      [dayKey(NOW), { total: 10, correct: 8, ms: 4000, reviewed: new Map([['a', 2], ['b', 1]]) }],
      [dayKey(NOW - 10 * DAY), { total: 5, correct: 5, ms: 900, reviewed: new Map([['c', 5]]) }],
    ])
    const back = unpackDays(JSON.parse(JSON.stringify(packDays(days, NOW))))
    expect(back.get(dayKey(NOW))).toEqual(days.get(dayKey(NOW)))
    expect(back.get(dayKey(NOW - 10 * DAY))).toEqual({ total: 5, correct: 5, ms: 900, reviewed: new Map() })
    // Trasig eller gammal data ger en tom summering i stället för ett fel.
    expect(unpackDays(null).size).toBe(0)
    expect(unpackDays([['x'], 5, null]).size).toBe(0)
  })
})
