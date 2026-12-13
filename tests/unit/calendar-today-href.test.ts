import { describe, expect, it } from 'vitest'
import { calendarHref, calendarState } from '@/lib/calendar-view'
import { nowMinutesIn } from '@/lib/time'

describe('Today-tap Day hrefs', () => {
  it('encodes the now flag only when set', () => {
    expect(calendarHref({ view: 'day', date: '2026-12-12', now: '1' })).toBe('/calendar?view=day&date=2026-12-12&now=1')
    expect(calendarHref({ view: 'day', date: '2026-12-12' })).toBe('/calendar?view=day&date=2026-12-12')
  })
  it('never leaks now into parsed state (prev/next hops stay clean)', () => {
    const state = calendarState({ view: 'day', date: '2026-12-12', now: '1' } as never, { today: '2026-12-12', saved: null, fallback: 'list', available: ['list', 'day', 'week', 'month'] })
    expect(state).toEqual({ view: 'day', date: '2026-12-12', who: null })
    expect(calendarHref({ ...state, date: '2026-12-13' })).toBe('/calendar?view=day&date=2026-12-13')
  })
  it('nowMinutesIn stays inside the day', () => {
    const m = nowMinutesIn('America/Los_Angeles')
    expect(m).toBeGreaterThanOrEqual(0)
    expect(m).toBeLessThan(24 * 60)
  })
})
