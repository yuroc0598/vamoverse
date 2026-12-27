import { describe, expect, it } from 'vitest'
import { backReturnOf, withFromType } from '@/lib/calendar-back'

describe('row links carry the list type filter home (walk)', () => {
  it('leaves all and from-less paths alone', () => {
    expect(withFromType('/sessions/s1?from=%2Fcalendar%3Fview%3Dlist', 'all')).toBe('/sessions/s1?from=%2Fcalendar%3Fview%3Dlist')
    expect(withFromType('/sessions/s1', 'tournament')).toBe('/sessions/s1')
  })

  it('adds the type inside from so the way back restores the filter', () => {
    const out = withFromType('/events/e1?from=%2Fcalendar%3Fview%3Dlist%26date%3D2026-11-30', 'tournament')
    expect(out).toContain('from=')
    expect(decodeURIComponent(out)).toContain('/calendar?view=list&date=2026-11-30&type=tournament')
  })

  it('never breaks a path it cannot read', () => {
    expect(withFromType('/sessions/s1?from=%E0%A4%A', 'camp')).toBe('/sessions/s1?from=%E0%A4%A')
  })
})

describe('scroll restores only on the way back (159, 265)', () => {
  it('restores on a real step back in history', () => {
    expect(backReturnOf('traverse', '/calendar', '')).toBe(true)
  })

  it('restores on the Back link from a lesson that came from Calendar', () => {
    expect(backReturnOf('push', '/calendar', '?from=%2Fcalendar%3Fview%3Dlist')).toBe(true)
  })

  it('opens at the top on a tab tap from elsewhere', () => {
    expect(backReturnOf('push', '/calendar', '')).toBe(false)
  })

  it('opens at the top on a view change inside Calendar', () => {
    expect(backReturnOf('push', '/calendar', '?view=list')).toBe(false)
    expect(backReturnOf('reload', '/calendar', '')).toBe(false)
  })
})
