import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { CalendarContent } from '@/components/calendar-list/calendar-content'
import { heldChip, holdChip, scopeOf, type CalendarScope } from '@/lib/calendar-scope'
import type { CalendarList, ListItem } from '@/api/types.gen'

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }) }))

type CalendarListRead = CalendarList

const MIA = 'ply_mia_hidden'
const LEO = 'ply_leo_hidden'
let n = 0
const item = (title: string, key: string, label: string, color: number): ListItem => ({
  id: `i${++n}`, kind: 'lesson', startsAt: new Date('2026-12-06T22:00:00Z'), endsAt: new Date('2026-12-06T23:00:00Z'), timezone: 'America/New_York', zoneNote: null, date: '2026-12-06',
  timeText: '5:00 – 6:00 PM', title, place: null, who: null, whose: { key, label, color }, pay: null, payTag: null, photoUrl: null, notPaid: null, status: null, alerts: [], clash: null, path: `/b/${n}`,
  link: { sessionId: null, eventId: null, dayId: null, bookingId: `b${n}`, registrationId: null }, invitees: [], isInvite: false, pendingMove: null, cancelReason: null,
}) as ListItem

const family = (): CalendarListRead => ({ today: '2026-12-04', chips: [{ key: 'all', label: 'All', color: null }, { key: 'me', label: 'I play', color: 1 }, { key: MIA, label: 'Mia', color: 2 }, { key: LEO, label: 'Leo', color: 3 }], empty: null, nextDate: null,
  items: [item('Mia Clinic', MIA, 'Mia', 2), item('Leo Clinic', LEO, 'Leo', 3), item('Own Lesson', 'me', 'I play', 1)] }) as CalendarListRead

const render = (scope: CalendarScope) => renderToStaticMarkup(createElement(CalendarContent, { scope, mode: 'list', zone: 'America/New_York', date: '2026-12-04', frame: { tabs: null } }))
const pressed = (html: string) => [...html.matchAll(/aria-pressed="true"[^>]*>([^<]*)</g)].map((m) => m[1])
const shown = (html: string) => ['Mia Clinic', 'Leo Clinic', 'Own Lesson'].filter((t) => html.includes(t))

beforeEach(() => { heldChip('reset') })

describe('the chosen Show chip survives leaving the Calendar and coming back', () => {
  it('a fresh mount restores a held choice for the same session and family, with no identifier anywhere in the markup', () => {
    const scope = scopeOf(family(), 'marker-session-1')
    expect(pressed(render(scope))).toEqual(['All'])
    const leo = scope.chips.find((c) => c.label === 'Leo')!.key
    holdChip(scope.signature, leo)
    const html = render(scopeOf(family(), 'marker-session-1'))
    expect(pressed(html)).toEqual(['Leo'])
    expect(shown(html)).toEqual(['Leo Clinic'])
    for (const text of [MIA, LEO, 'who=', 'ply_']) expect(html).not.toContain(text)
    expect(leo).toMatch(/^kid\d+$/)
  })

  it('does not carry the choice to another viewer session or another family, and a dropped hold stays dropped', () => {
    const scope = scopeOf(family(), 'marker-session-1')
    holdChip(scope.signature, scope.chips.find((c) => c.label === 'Mia')!.key)
    expect(pressed(render(scopeOf(family(), 'marker-session-2')))).toEqual(['All'])
    expect(pressed(render(scopeOf(family(), 'marker-session-1')))).toEqual(['All'])
    holdChip(scope.signature, scope.chips.find((c) => c.label === 'Mia')!.key)
    const other = scopeOf({ ...family(), chips: [{ key: 'all', label: 'All', color: null }, { key: 'me', label: 'I play', color: 1 }, { key: 'ply_other', label: 'Noah', color: 2 }], items: [item('Noah Clinic', 'ply_other', 'Noah', 2), item('Own Lesson', 'me', 'I play', 1)] } as CalendarListRead, 'marker-session-1')
    expect(other.signature).not.toBe(scope.signature)
    expect(pressed(render(other))).toEqual(['All'])
  })

  it('holds only an opaque chip key in module memory: nothing about the choice is in the scope, the props or the rendered tree', () => {
    const scope = scopeOf(family(), 'marker-session-1')
    holdChip(scope.signature, scope.chips.find((c) => c.label === 'Leo')!.key)
    const tree = createElement(CalendarContent, { scope, mode: 'list', zone: 'America/New_York', date: '2026-12-04', frame: { tabs: null } })
    expect(JSON.stringify(tree.props)).not.toMatch(/ply_|who=|selected|picked|held/)
    expect(JSON.stringify(scope)).not.toMatch(/ply_/)
  })
})
