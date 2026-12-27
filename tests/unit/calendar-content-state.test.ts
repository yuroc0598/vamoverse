import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import type { ReactElement } from 'react'
import { heldChip, scopeOf as scopeOfList, type CalendarScope } from '@/lib/calendar-scope'
import type { CalendarList, ListItem } from '@/api/types.gen'

type CalendarListRead = CalendarList

const store = vi.hoisted(() => ({ value: undefined as unknown, set: (v: unknown) => { store.value = v } }))
vi.mock('react', async (load) => ({ ...(await load<typeof import('react')>()), useState: (initial: unknown) => [store.value === undefined ? (typeof initial === 'function' ? (initial as () => unknown)() : initial) : store.value, store.set] }))

const { CalendarContent } = await import('@/components/calendar-list/calendar-content')

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: () => {}, refresh: () => {}, replace: () => {} }) }))

const scopeOf = (r: CalendarListRead, marker = 'marker-a') => scopeOfList(r, marker)
const MIA = 'ply_mia_hidden'
const LEO = 'ply_leo_hidden'
let n = 0
const item = (title: string, key: string, label: string, color: number): ListItem => ({
  id: `i${++n}`, kind: 'lesson', startsAt: new Date('2026-12-06T22:00:00Z'), endsAt: new Date('2026-12-06T23:00:00Z'), timezone: 'America/New_York', zoneNote: null, date: '2026-12-06',
  timeText: '5:00 – 6:00 PM', title, place: null, who: null, whose: { key, label, color }, pay: null, payTag: null, photoUrl: null, notPaid: null, status: null, alerts: [], clash: null, path: `/b/${n}`,
  link: { sessionId: null, eventId: null, dayId: null, bookingId: `b${n}`, registrationId: null }, invitees: [], isInvite: false, pendingMove: null, cancelReason: null,
}) as ListItem

const chips = (...extra: { key: string; label: string; color: number }[]) => [{ key: 'all', label: 'All', color: null }, { key: 'me', label: 'I play', color: 1 }, ...extra]
const family = (): CalendarListRead => ({ today: '2026-12-04', chips: chips({ key: MIA, label: 'Mia', color: 2 }, { key: LEO, label: 'Leo', color: 3 }), empty: null, nextDate: null,
  items: [item('Mia Clinic', MIA, 'Mia', 2), item('Leo Clinic', LEO, 'Leo', 3), item('Own Lesson', 'me', 'I play', 1)] }) as CalendarListRead

type Node = ReactElement<{ children?: unknown; onClick?: () => void; [key: string]: unknown }>
function buttons(node: unknown, out: Node[] = []): Node[] {
  if (Array.isArray(node)) node.forEach((x) => buttons(x, out))
  else if (node && typeof node === 'object' && 'props' in (node as object)) {
    const el = node as Node
    if (el.type === 'button') out.push(el)
    Object.values(el.props ?? {}).forEach((v) => { if (v && typeof v === 'object') buttons(v, out) })
  }
  return out
}

const draw = (scope: CalendarScope) => CalendarContent({ frame: { tabs: null }, scope, mode: 'list', zone: 'America/New_York', date: '2026-12-04' }) as ReactElement
const titlesShown = (scope: CalendarScope) => { const html = renderToStaticMarkup(draw(scope)); return ['Mia Clinic', 'Leo Clinic', 'Own Lesson'].filter((t) => html.includes(t)) }
const choose = (scope: CalendarScope, label: string) => { const b = buttons(draw(scope)).find((x) => x.props.children === label); b!.props.onClick!() }

beforeEach(() => { store.value = undefined; heldChip('reset') })

describe('choosing a chip is local state, with no URL and no identifier', () => {
  it('starts on everyone, then shows exactly one child, then the other, then everyone again', () => {
    const scope = scopeOf(family())
    expect(titlesShown(scope)).toEqual(['Mia Clinic', 'Leo Clinic', 'Own Lesson'])
    choose(scope, 'Mia')
    expect(titlesShown(scope)).toEqual(['Mia Clinic'])
    choose(scope, 'Leo')
    expect(titlesShown(scope)).toEqual(['Leo Clinic'])
    choose(scope, 'I play')
    expect(titlesShown(scope)).toEqual(['Own Lesson'])
    choose(scope, 'All')
    expect(titlesShown(scope)).toEqual(['Mia Clinic', 'Leo Clinic', 'Own Lesson'])
  })

  it('marks only the chosen chip as pressed and never puts a child key in any attribute', () => {
    const scope = scopeOf(family())
    choose(scope, 'Leo')
    const pressed = buttons(draw(scope)).filter((b) => b.props['aria-pressed'] === true).map((b) => b.props.children)
    expect(pressed).toEqual(['Leo'])
    const html = renderToStaticMarkup(draw(scope))
    expect(html).not.toContain(MIA)
    expect(html).not.toContain(LEO)
    expect(html).not.toContain('who=')
  })

  it('drops the choice when only the viewer session changes, even though the chips look the same', () => {
    choose(scopeOf(family(), 'marker-session-1'), 'Leo')
    expect(titlesShown(scopeOf(family(), 'marker-session-1'))).toEqual(['Leo Clinic'])
    expect(titlesShown(scopeOf(family(), 'marker-session-2'))).toEqual(['Mia Clinic', 'Leo Clinic', 'Own Lesson'])
    expect(buttons(draw(scopeOf(family(), 'marker-session-2'))).filter((b) => b.props['aria-pressed'] === true).map((b) => b.props.children)).toEqual(['All'])
  })

  it('keeps the choice while the session and managed scope stay the same, whatever the date or view', () => {
    const first = scopeOf(family(), 'marker-session-1')
    choose(first, 'Leo')
    const nextMonth = scopeOf({ ...family(), items: [item('Leo Clinic', LEO, 'Leo', 3), item('Mia Clinic', MIA, 'Mia', 2)] } as CalendarListRead, 'marker-session-1')
    expect(nextMonth.signature).toBe(first.signature)
    expect(titlesShown(nextMonth)).toEqual(['Leo Clinic'])
  })

  it('drops the choice when the family changes underneath it, so another family is never filtered by a stale child', () => {
    const scope = scopeOf(family())
    choose(scope, 'Leo')
    expect(titlesShown(scope)).toEqual(['Leo Clinic'])
    const other = scopeOf({ ...family(), chips: chips({ key: 'ply_other', label: 'Noah', color: 2 }), items: [item('Noah Clinic', 'ply_other', 'Noah', 2), item('Own Lesson', 'me', 'I play', 1)] } as CalendarListRead)
    expect(other.signature).not.toBe(scope.signature)
    const html = renderToStaticMarkup(draw(other))
    expect(html).toContain('Noah Clinic')
    expect(html).toContain('Own Lesson')
    expect(buttons(draw(other)).filter((b) => b.props['aria-pressed'] === true).map((b) => b.props.children)).toEqual(['All'])
  })
})
