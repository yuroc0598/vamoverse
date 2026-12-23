import { describe, expect, it } from 'vitest'
import { calendarOrigin, originPath, originScope, validCalendarOrigin, withCalendarOrigin } from '@/lib/calendar-origin'
import type { CalendarScope } from '@/lib/calendar-scope'

describe('the Calendar origin is rebuilt from the view, the civil date and the URL who only', () => {
  it('builds the origin from the validated Calendar state', () => {
    expect(calendarOrigin({ view: 'day', date: '2026-12-07', who: null })).toBe('/calendar?view=day&date=2026-12-07')
    expect(calendarOrigin({ view: 'week', date: '2026-12-07', who: 'kid1' })).toBe('/calendar?view=week&date=2026-12-07&who=kid1')
    expect(withCalendarOrigin('/b/bkg_1', '/calendar?view=day&date=2026-12-07')).toBe('/b/bkg_1?from=%2Fcalendar%3Fview%3Dday%26date%3D2026-12-07')
    expect(withCalendarOrigin('/b/bkg_1?t=abc', '/calendar?view=list')).toBe('/b/bkg_1?t=abc&from=%2Fcalendar%3Fview%3Dlist')
  })

  it('accepts only /calendar and drops everything it does not recognise', () => {
    expect(validCalendarOrigin('/calendar?view=week&date=2026-12-07&who=kid1')).toBe('/calendar?view=week&date=2026-12-07&who=kid1')
    expect(validCalendarOrigin('/calendar')).toBe('/calendar')
    expect(validCalendarOrigin('/calendar?view=week&date=2026-12-07&evil=1&next=https%3A%2F%2Fx.example')).toBe('/calendar?view=week&date=2026-12-07')
    expect(validCalendarOrigin('/calendar?view=year&date=2026-13-45')).toBe('/calendar')
    expect(validCalendarOrigin('/calendar?view=day&date=2026-12-07#frag')).toBe('/calendar?view=day&date=2026-12-07')
    expect(validCalendarOrigin(`/calendar?view=day&who=${'x'.repeat(201)}`)).toBe('/calendar?view=day')
    for (const bad of ['/calendar/courts?view=day', '/calendar/gap', '/calendarx', '//evil.example/calendar', 'https://evil.example/calendar', '/money', '/calendar/../money', 'calendar', '', undefined, null]) {
      expect(validCalendarOrigin(bad as string | undefined)).toBeNull()
    }
    expect(validCalendarOrigin(`/calendar?${'a=1&'.repeat(200)}`)).toBe('/calendar')
    expect(validCalendarOrigin(`/calendar?view=day&date=2026-12-07&who=${'x'.repeat(500)}`)).toBe('/calendar')
    expect(validCalendarOrigin('/calendar?view=day&date=2026-02-31')).toBe('/calendar?view=day')
    expect(validCalendarOrigin('/calendar?view=day&date=2026-02-29')).toBe('/calendar?view=day')
    expect(validCalendarOrigin('/calendar?view=day&date=2028-02-29')).toBe('/calendar?view=day&date=2028-02-29')
    expect(validCalendarOrigin('/calendar?view=day&date=2026-04-31')).toBe('/calendar?view=day')
    expect(validCalendarOrigin('/calendar?view=day&date=2026-00-10')).toBe('/calendar?view=day')
  })

  it('adds the origin only to booking and registration details', () => {
    const o = '/calendar?view=day&date=2026-12-07'
    expect(originPath('/b/bkg_1', o)).toBe('/b/bkg_1?from=%2Fcalendar%3Fview%3Dday%26date%3D2026-12-07')
    expect(originPath('/b/bkg_1?t=sig', o)).toContain('?t=sig&from=')
    expect(originPath('/r/reg_1?t=sig', o)).toContain('?t=sig&from=')
    for (const other of ['/sessions/ses_1', '/events/evt_1/days/day_1', '/money', '/find', '/b', '/bx/1', '/offerings/new']) expect(originPath(other, o)).toBe(other)
    expect(originPath('/b/bkg_1', undefined)).toBe('/b/bkg_1')
  })

  it('rewrites the agenda item paths of booking and registration details and keeps every other field', () => {
    const item = (id: string, path: string) => ({ id, path, kind: 'lesson', date: '2026-12-07', title: id }) as unknown as CalendarScope['items'][number]
    const scope = { today: '2026-12-06', signature: 's', chips: [], empty: null, items: [item('a', '/b/bkg_1'), item('b', '/r/reg_1'), item('c', '/sessions/ses_1')] } as CalendarScope
    const out = originScope(scope, '/calendar?view=list')
    expect(out.items.map((i) => i.path)).toEqual(['/b/bkg_1?from=%2Fcalendar%3Fview%3Dlist', '/r/reg_1?from=%2Fcalendar%3Fview%3Dlist', '/sessions/ses_1'])
    expect(out.signature).toBe('s')
    expect(out.items.map((i) => i.id)).toEqual(['a', 'b', 'c'])
  })
})
