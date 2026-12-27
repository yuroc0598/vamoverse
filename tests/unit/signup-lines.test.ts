import { describe, expect, it } from 'vitest'
import { campDaysText, daysOfGroup, joinFirsts, signupDatesText, signupHeaderLines } from '@/lib/signup-lines'

const TZ = 'America/Los_Angeles'
const day = (date: string, start: string, end: string) => ({ startsAt: `${date}T${start}:00.000Z`, endsAt: `${date}T${end}:00.000Z` })

const CAMP = [day('2026-12-21', '17:00', '23:00'), day('2026-12-23', '17:00', '23:00')]
const child = (first: string, days: ReturnType<typeof day>[], more = {}) => ({ first, optionId: 'o1', groupLabel: 'Per day', priceCents: 15000, days, ...more })

describe('signup header lines', () => {
  it('writes one child whole camp from the mock', () => {
    const days = [day('2026-12-28', '17:00', '20:00'), day('2026-12-29', '17:00', '20:00'), day('2026-12-30', '17:00', '20:00')]
    expect(signupHeaderLines({ kind: 'camp', timeZone: TZ, children: [child('Leo', days, { groupLabel: 'Full camp', priceCents: 25500 })] })).toEqual(['Leo · Dec 28–30 · 9 AM–noon'])
  })
  it('writes two children from the mock', () => {
    expect(signupHeaderLines({ kind: 'camp', timeZone: TZ, children: [child('Noah', CAMP), child('Leo', CAMP)] })).toEqual(['Noah and Leo · Dec 21 and Dec 23 · 9 AM–3 PM · 2 × $150'])
  })
  it('names only the day that was chosen', () => {
    expect(signupHeaderLines({ kind: 'camp', timeZone: TZ, children: [child('Lily', [CAMP[0]], { priceCents: 7500 })] })).toEqual(['Lily · Dec 21 · 9 AM–3 PM'])
    expect(signupHeaderLines({ kind: 'camp', timeZone: TZ, children: [child('Noah', [CAMP[1]], { priceCents: 7500 }), child('Leo', [CAMP[1]], { priceCents: 7500 })] })).toEqual(['Noah and Leo · Dec 23 · 9 AM–3 PM · 2 × $75'])
  })
  it('writes a tournament from the mock', () => {
    const days = [day('2026-12-12', '16:30', '20:30')]
    expect(signupHeaderLines({
      kind: 'tournament', timeZone: TZ,
      children: [child('Noah', days, { groupLabel: 'Open singles', priceCents: 3000 }), child('Leo', days, { groupLabel: 'Open singles', priceCents: 3000 })],
    })).toEqual(['Noah and Leo · Sat, Dec 12 at 8:30 AM · 2 × $30'])
  })
  it('writes one line per group', () => {
    expect(signupHeaderLines({
      kind: 'camp', timeZone: TZ,
      children: [child('Noah', [CAMP[0]], { groupLabel: 'Full day' }), child('Leo', [CAMP[0]], { optionId: 'o2', groupLabel: 'Half day', priceCents: 9000 })],
    })).toEqual(['Noah · Full day · $150', 'Leo · Half day · $90'])
  })
  it('says nothing for a group without a day', () => {
    expect(signupHeaderLines({ kind: 'camp', timeZone: TZ, children: [child('Leo', [])] })).toEqual([])
  })
  it('joins three firsts', () => {
    expect(joinFirsts(['Noah', 'Leo', 'Mia'])).toBe('Noah, Leo and Mia')
  })
  it('joins three scattered dates', () => {
    expect(signupDatesText([day('2026-12-21', '17:00', '23:00'), day('2026-12-23', '17:00', '23:00'), day('2026-12-28', '17:00', '23:00')], TZ)).toBe('Dec 21, Dec 23 and Dec 28')
  })
})

describe('the days and times of a group', () => {
  const nine = { id: 'd1', ...day('2026-12-23', '17:00', '20:00') }
  const three = { id: 'd2', ...day('2026-12-23', '23:00', '23:59') }
  const monday = { id: 'd0', ...day('2026-12-21', '17:00', '20:00') }

  it('picks the days by their id, all of them without ids', () => {
    expect(daysOfGroup(['d2'], [monday, nine, three])).toEqual([three])
    expect(daysOfGroup(['gone', 'd0'], [monday, nine])).toEqual([monday])
    expect(daysOfGroup([], [monday, nine])).toEqual([monday, nine])
    expect(daysOfGroup(undefined, [monday])).toEqual([monday])
  })
  it('gives the time of the chosen session when a day has two', () => {
    expect(campDaysText([three], TZ)).toBe('Dec 23 · 3–3:59 PM')
    expect(campDaysText([three, nine], TZ)).toBe('Dec 23 · 9 AM–noon and 3–3:59 PM')
  })
  it('gives each day its time when they differ', () => {
    expect(campDaysText([nine, monday], TZ)).toBe('Dec 21 and Dec 23 · 9 AM–noon')
    expect(campDaysText([monday, three], TZ)).toBe('Dec 21 · 9 AM–noon, Dec 23 · 3–3:59 PM')
  })
  it('uses the camp’s own time zone', () => {
    expect(campDaysText([day('2026-12-24', '02:00', '04:00')], TZ)).toBe('Dec 23 · 6–8 PM')
    expect(campDaysText([day('2026-12-24', '02:00', '04:00')], 'Asia/Tokyo')).toBe('Dec 24 · 11 AM–1 PM')
  })
})
