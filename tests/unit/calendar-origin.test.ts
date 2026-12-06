import { describe, expect, it } from 'vitest'
import { backWithCalendarOrigin, calendarOrigin, originCards, originPath, originScope, validCalendarOrigin, withCalendarOrigin } from '@/lib/calendar-origin'
import type { CalendarScope } from '@/lib/calendar-scope'
import type { TodoCard } from '@/server/modules/calendar/todo-list'

const MONEY = { href: '/money', label: 'Money' }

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

  it('goes Back to the Calendar view, date and filter, keeps Money as the default and other legitimate origins as they were', () => {
    expect(backWithCalendarOrigin('/calendar?view=week&date=2026-12-07&who=kid1&evil=1', MONEY)).toEqual({ href: '/calendar?view=week&date=2026-12-07&who=kid1', label: 'Calendar' })
    expect(backWithCalendarOrigin(undefined, MONEY)).toEqual(MONEY)
    expect(backWithCalendarOrigin('', MONEY)).toEqual(MONEY)
    expect(backWithCalendarOrigin('/money', MONEY)).toEqual({ href: '/money', label: 'Money' })
    expect(backWithCalendarOrigin('/messages/thr_1', MONEY)).toEqual({ href: '/messages/thr_1', label: 'Chat' })
    expect(backWithCalendarOrigin('https://evil.example', MONEY)).toEqual(MONEY)
    const over = `/calendar?view=day&date=2026-12-07&x=${'y'.repeat(600)}&next=https%3A%2F%2Fevil.example`
    expect(backWithCalendarOrigin(over, MONEY)).toEqual({ href: '/calendar', label: 'Calendar' })
    expect(backWithCalendarOrigin(`/calendar?${'a=1&'.repeat(200)}evil`, MONEY)).toEqual({ href: '/calendar', label: 'Calendar' })
    expect(backWithCalendarOrigin('/calendar?view=day&date=2026-02-30&who=kid1', MONEY)).toEqual({ href: '/calendar?view=day&who=kid1', label: 'Calendar' })
    expect(backWithCalendarOrigin('/calendar/courts?view=day&date=2026-12-07', MONEY).label).toBe('Calendar')
    expect(backWithCalendarOrigin('//evil.example', MONEY)).toEqual(MONEY)
  })

  it('adds the origin only to booking and registration details', () => {
    const o = '/calendar?view=day&date=2026-12-07'
    expect(originPath('/b/bkg_1', o)).toBe('/b/bkg_1?from=%2Fcalendar%3Fview%3Dday%26date%3D2026-12-07')
    expect(originPath('/b/bkg_1?t=sig', o)).toContain('?t=sig&from=')
    expect(originPath('/r/reg_1?t=sig', o)).toContain('?t=sig&from=')
    for (const other of ['/sessions/ses_1', '/events/evt_1/days/day_1', '/money', '/find', '/b', '/bx/1', '/offerings/new']) expect(originPath(other, o)).toBe(other)
    expect(originPath('/b/bkg_1', undefined)).toBe('/b/bkg_1')
  })

  it('rewrites a To do card link and the Accept action only, never Pay, confirm or other action paths', () => {
    const action = (key: string, path: string | null) => ({ key, label: key, style: 'primary' as const, command: null, input: null, path, confirm: null })
    const card = (id: string, path: string, actions: ReturnType<typeof action>[]): TodoCard => ({ id, kind: 'k', text: 't', badge: true, path, person: null, actions })
    const cards = [
      card('invite', '/b/bkg_1', [action('accept', '/b/bkg_1'), action('decline', null)]),
      card('offer', '/b/bkg_2', [action('confirm', '/b/bkg_2')]),
      card('pay', '/b/bkg_3?t=s', [action('pay', '/b/bkg_3?t=s')]),
      card('open', '/r/reg_1', [action('open', '/r/reg_1')]),
      card('move', '/b/bkg_4', [action('ok', null), action('cant', '/b/bkg_4')]),
      card('check', '/money', [action('yes', null)]),
    ]
    const out = originCards(cards, '/calendar?view=day&date=2026-12-07')
    expect(out.map((c) => c.path)).toEqual([
      expect.stringContaining('/b/bkg_1?from='), expect.stringContaining('/b/bkg_2?from='), expect.stringContaining('/b/bkg_3?t=s&from='), expect.stringContaining('/r/reg_1?from='), expect.stringContaining('/b/bkg_4?from='), '/money',
    ])
    expect(out[0].actions.map((a) => a.path)).toEqual([expect.stringContaining('/b/bkg_1?from='), null])
    expect(out[1].actions[0].path).toBe('/b/bkg_2')
    expect(out[2].actions[0].path).toBe('/b/bkg_3?t=s')
    expect(out[3].actions[0].path).toBe('/r/reg_1')
    expect(out[4].actions.map((a) => a.path)).toEqual([null, '/b/bkg_4'])
    expect(out.map((c) => c.id)).toEqual(cards.map((c) => c.id))
    expect(JSON.stringify(out.map((c) => c.actions.map((a) => [a.key, a.label, a.command])))).toBe(JSON.stringify(cards.map((c) => c.actions.map((a) => [a.key, a.label, a.command]))))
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
