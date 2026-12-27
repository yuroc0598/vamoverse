import { describe, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { CalendarContent } from '@/components/calendar-list/calendar-content'
import { agendaTitle, buildAgenda, isDashed } from '@/lib/calendar-agenda'
import { monthEnd, monthModel, monthStart, nextMonth, prevMonth } from '@/lib/calendar-month'
import { inScope, mergeSessionItems, opaqueKeyFor, scopeOf as scopeOfList, selectedKey, validWho, type CalendarScope, type ScopeItem } from '@/lib/calendar-scope'
import { calendarScopeMarker } from '@/server/auth/calendar-scope'
import { coachSeatsLabel, seatsLabel } from '@/lib/format'
import { coachStateOf, payLabelOf, rowTitleOf } from '@/lib/calendar-row'
import { COACH_CALENDAR_COPY } from '@/lib/calendar-format'
import { TYPE_FILL } from '@/lib/calendar-type-color'
import type { CalendarList, ListItem } from '@/api/types.gen'

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }) }))

type CalendarListRead = CalendarList

const TODAY = '2026-12-04'
const NY = 'America/New_York'
const MIA_ID = 'ply_mia_secret_id'
const LEO_ID = 'ply_leo_secret_id'

const who = { teach: { key: 'teach', label: 'I teach', color: 0 }, me: { key: 'me', label: 'I play', color: 1 }, mia: { key: MIA_ID, label: 'Mia', color: 2 }, leo: { key: LEO_ID, label: 'Leo', color: 3 } }

let n = 0
const listItem = (date: string, over: Partial<ListItem> = {}): ListItem => ({
  id: `i${++n}`, kind: 'lesson', startsAt: new Date(`${date}T22:00:00Z`), endsAt: new Date(`${date}T23:00:00Z`), timezone: NY, zoneNote: null, date, timeText: '5:00 – 6:00 PM',
  title: 'Private lesson', place: 'Fremont Tennis Center', who: 'Alex Rivera', whose: who.me, pay: null, payTag: null, photoUrl: null, notPaid: null, status: null, alerts: [], clash: null, path: `/b/${n}`,
  link: { sessionId: null, eventId: null, dayId: null, bookingId: `b${n}`, registrationId: null }, invitees: [], isInvite: false, ...over,
}) as ListItem

const read = (items: ListItem[], chips: unknown[] = [], over: Record<string, unknown> = {}) => ({ today: TODAY, chips, items, empty: null, nextDate: null, ...over }) as CalendarListRead
const MARK = 'marker-a'
const scopeOf = (r: CalendarListRead, marker = MARK) => scopeOfList(r, marker)
const ALL = { key: 'all', label: 'All', color: null }
const twoKids = () => read(
  [listItem('2026-12-06', { title: 'Mia Clinic', whose: who.mia, who: 'Mia · Alex Rivera' }), listItem('2026-12-06', { title: 'Leo Clinic', whose: who.leo, who: 'Leo · Alex Rivera' }), listItem('2026-12-07', { title: 'Own Lesson', whose: who.me })],
  [ALL, { ...who.me, label: 'I play' }, who.mia, who.leo],
)
const scopeItem = (date: string, over: Partial<ScopeItem> = {}): ScopeItem => scopeOf(read([listItem(date)])).items[0] && { ...scopeOf(read([listItem(date)])).items[0], ...over }

describe('siblings in one session merge into one entry (flow 36)', () => {
  const kid = (name: string, key: string, over: Record<string, unknown> = {}) => listItem('2026-12-06', {
    kind: 'group', title: 'Group lesson', whose: { key, label: name, color: 2 }, who: `${name} · Alex Rivera`,
    link: { sessionId: 'ses1', eventId: null, dayId: null, bookingId: `b-${name}`, registrationId: null }, ...over,
  }) as ListItem
  const scoped = (items: ListItem[]) => scopeOf(read(items, [ALL, { key: 'k-noah', label: 'Noah', color: 2 }, { key: 'k-leo', label: 'Leo', color: 3 }])).items

  it('merges Noah and Leo into one row with both bookings and the unpaid word on mixed pay', () => {    const merged = mergeSessionItems(scoped([
      kid('Noah', 'k-noah', { pay: { key: 'paid', label: 'Paid' } }),
      kid('Leo', 'k-leo', { pay: { key: 'not_paid', label: 'Not paid' } }),
    ]))
    expect(merged).toHaveLength(1)
    expect(merged[0].who).toBe('Noah and Leo · Alex Rivera')
    expect(merged[0].bookingIds).toEqual(['b-Noah', 'b-Leo'])
    expect(merged[0].pay).toEqual({ key: 'not_paid', label: 'Not paid' })
    expect(rowTitleOf({ title: merged[0].title, kind: merged[0].kind, who: merged[0].who, teach: false })).toBe('Noah and Leo · Group lesson · 2 players')
  })

  it('opens the child who still has to pay, whoever comes first', () => {
    const paid = kid('Noah', 'k-noah', { pay: { key: 'paid', label: 'Paid' } })
    const open = kid('Leo', 'k-leo', { pay: { key: 'not_paid', label: 'Not paid' } })
    const [noahs] = scoped([paid])
    const [leos] = scoped([open])
    expect(noahs.path).not.toBe(leos.path)
    for (const order of [[paid, open], [open, paid]]) expect(mergeSessionItems(scoped(order))[0].path).toBe(leos.path)
    expect(mergeSessionItems(scoped([paid, { ...open, pay: { key: 'paid', label: 'Paid' } } as unknown as ListItem]))[0].path).toBe(noahs.path)
  })

  it('names merged children oldest-first like the chips, whatever order they arrive in', () => {
    const items = scoped([
      kid('Leo', 'k-leo', { pay: { key: 'not_paid', label: 'Not paid' } }),
      kid('Noah', 'k-noah', { pay: { key: 'paid', label: 'Paid' } }),
    ])
    const merged = mergeSessionItems(items, ['all', 'kid0', 'kid1'])
    expect(merged).toHaveLength(1)
    expect(merged[0].who).toBe('Noah and Leo · Alex Rivera')
  })

  it('keeps different sessions, statuses, teach rows and me rows apart', () => {
    const items = scoped([
      kid('Noah', 'k-noah'),
      kid('Leo', 'k-leo', { link: { sessionId: 'ses2', eventId: null, dayId: null, bookingId: 'b-Leo', registrationId: null } }),
      kid('Mia', 'k-mia', { status: { key: 'cancelled', label: 'Cancelled' } }),
      listItem('2026-12-06', { kind: 'group', title: 'Teach clinic', whose: who.teach, who: 'group · 12', link: { sessionId: 'ses1', eventId: null, dayId: null, bookingId: 'b-t', registrationId: null } }),
      listItem('2026-12-06', { kind: 'group', title: 'Own clinic', whose: who.me, who: 'Alex Rivera', link: { sessionId: 'ses1', eventId: null, dayId: null, bookingId: 'b-me', registrationId: null } }),
    ])
    expect(mergeSessionItems(items)).toHaveLength(5)
  })

  it('keeps the current and new time of one request apart, and never merges a child with itself', () => {
    const move = (which: 'current' | 'new') => ({ pendingMove: { changeId: 'chg1', which, changes: ['time'], waitingFor: 'Dave', counts: null } }) as Record<string, unknown>
    const items = scoped([
      { ...kid('Noah', 'k-noah'), startsAt: '2026-12-02T16:00:00.000Z', ...move('current') } as unknown as ListItem,
      { ...kid('Noah', 'k-noah'), startsAt: '2026-12-02T15:00:00.000Z', ...move('new') } as unknown as ListItem,
    ])
    const kept = mergeSessionItems(items)
    expect(kept).toHaveLength(2)
    expect(kept.map((i) => i.who)).toEqual(['Noah · Alex Rivera', 'Noah · Alex Rivera'])
  })

  it('merges two children at the same requested time into one entry per time', () => {
    const at = (name: string, key: string, which: 'current' | 'new', startsAt: string) => ({
      ...kid(name, key), startsAt,
      pendingMove: { changeId: 'chg1', which, changes: ['time'], waitingFor: 'Dave', counts: null },
    }) as unknown as ListItem
    const merged = mergeSessionItems(scoped([
      at('Noah', 'k-noah', 'current', '2026-12-02T16:00:00.000Z'),
      at('Leo', 'k-leo', 'current', '2026-12-02T16:00:00.000Z'),
      at('Noah', 'k-noah', 'new', '2026-12-02T15:00:00.000Z'),
      at('Leo', 'k-leo', 'new', '2026-12-02T15:00:00.000Z'),
    ]))
    expect(merged).toHaveLength(2)
    expect(merged.map((i) => i.who)).toEqual(['Noah and Leo · Alex Rivera', 'Noah and Leo · Alex Rivera'])
    expect(merged.map((i) => i.pendingMove?.which)).toEqual(['current', 'new'])
  })

  it('merges two children on one camp day by event and day, with no player count', () => {
    const day = (name: string, key: string, dayId: string) => listItem('2026-12-21', {
      kind: 'camp', title: 'Winter Junior Camp day 1', whose: { key, label: name, color: 2 }, who: `${name} · Alex Rivera`,
      link: { sessionId: null, eventId: 'evt1', dayId, bookingId: null, registrationId: `r-${name}` },
    }) as ListItem
    const merged = mergeSessionItems(scoped([day('Noah', 'k-noah', 'd1'), day('Leo', 'k-leo', 'd1'), day('Noah', 'k-noah', 'd2')]))
    expect(merged).toHaveLength(2)
    expect(merged[0].who).toBe('Noah and Leo · Alex Rivera')
    expect(rowTitleOf({ title: merged[0].title, kind: merged[0].kind, who: merged[0].who, teach: false })).toBe('Noah and Leo · Winter Junior Camp day 1')
    expect(merged[1].who).toBe('Noah · Alex Rivera')
  })

  it('renders one box in List and opens from either booking', () => {
    const rows = read([
      kid('Noah', 'k-noah', { title: 'Junior Development (10–14)' }),
      kid('Leo', 'k-leo', { title: 'Junior Development (10–14)' }),
    ], [ALL, { key: 'k-noah', label: 'Noah', color: 2 }, { key: 'k-leo', label: 'Leo', color: 3 }])
    const html = renderToStaticMarkup(createElement(CalendarContent, { frame: { tabs: null }, scope: scopeOf(rows), mode: 'list', zone: NY, date: TODAY, entry: 'b-Leo' }))
    expect(html).toContain('Noah and Leo · Junior Development (10–14) · 2 players')
    expect(html.match(/Noah and Leo/g)).toHaveLength(1)
    expect(html).toContain('bg-[#E8F6EF]')
  })
})

describe('agenda titles', () => {
  it('names today and tomorrow and gives every other day its short date', () => {
    expect(agendaTitle('2026-12-04', TODAY)).toBe('Today · Fri, Dec 4')
    expect(agendaTitle('2026-12-05', TODAY)).toBe('Tomorrow · Sat, Dec 5')
    expect(agendaTitle('2026-12-09', TODAY)).toBe('Wed, Dec 9')
  })

  it('a family class shows the server capacity as up to N players', () => {
    expect(rowTitleOf({ title: 'Junior Development (10–14)', kind: 'group', who: 'Leo · Alex Rivera', teach: false, capacity: 8 }))
      .toBe('Leo · Junior Development (10–14) · up to 8 players')
  })

  it('a sent payment reads Payment sent in Calendar, other pay keeps its label', () => {
    expect(payLabelOf({ key: 'sent', label: 'You paid $35 · waiting for Alex' })).toBe('Payment sent')
    expect(payLabelOf({ key: 'not_paid', label: 'Not paid' })).toBe('Not paid')
    expect(payLabelOf(null)).toBeNull()
  })

  it('Check payment stands before the unpaid count, Paid alone stays alone', () => {
    expect(coachStateOf({ kind: 'group', who: 'group · 12', payTagText: 'Check payment', payTagKind: 'check', notPaid: '2 hasn’t paid' }))
      .toBe('Check payment · 2 not paid')
    expect(coachStateOf({ kind: 'lesson', who: 'Maya Chen', payTagText: 'Paid', payTagKind: 'paid', notPaid: null })).toBe('Paid')
  })
})

describe('agenda model', () => {
  it('always shows today, skips empty days and lists the next 21 days in order', () => {
    const days = buildAgenda([scopeItem('2026-12-06'), scopeItem('2026-12-06'), scopeItem('2026-12-09')], TODAY)
    expect(days.map((d) => [d.date, d.items.length, d.emptyToday])).toEqual([['2026-12-04', 0, true], ['2026-12-06', 2, false], ['2026-12-09', 1, false]])
  })

  it('at first shows strictly three weeks, with cancelled rows wherever they fall', () => {
    const days = buildAgenda([scopeItem('2026-12-30'), scopeItem('2026-12-05', { status: { key: 'cancelled', label: 'Cancelled' } })], TODAY)
    expect(days.map((d) => d.date)).toEqual([TODAY, '2026-12-05'])
  })

  it('every tap adds three more weeks, reaching into an empty span for the next day with something', () => {
    const days = buildAgenda([scopeItem('2026-12-30')], TODAY, { extraDays: 21, extend: true })
    expect(days.map((d) => d.date)).toEqual([TODAY, '2026-12-30'])
    const far = buildAgenda([scopeItem('2027-02-10')], TODAY, { extraDays: 21, extend: true })
    expect(far.map((d) => d.date)).toEqual([TODAY, '2027-02-10'])
    const none = buildAgenda([scopeItem('2027-02-10')], TODAY, { extraDays: 21, extend: false })
    expect(none.map((d) => d.date)).toEqual([TODAY])
  })

  it('a type filter starts with the next one, skipping the empty today, but keeps it when nothing matches', () => {
    const days = buildAgenda([scopeItem('2026-12-30')], TODAY, { skipEmptyToday: true, extend: true })
    expect(days.map((d) => d.date)).toEqual(['2026-12-30'])
    const none = buildAgenda([], TODAY, { skipEmptyToday: true, extend: true })
    expect(none.map((d) => [d.date, d.emptyToday])).toEqual([[TODAY, true]])
    const unfiltered = buildAgenda([scopeItem('2026-12-30')], TODAY)
    expect(unfiltered.map((d) => d.date)).toEqual([TODAY])
  })

  it('an initial type from the address filters the list and rides home on row links (walk)', () => {
    const rows = read([
      listItem('2026-12-06', { kind: 'tournament', title: 'Holiday Junior Open', path: '/events/e1?from=%2Fcalendar%3Fview%3Dlist' }),
      listItem('2026-12-06', { title: 'Private lesson' }),
    ])
    const html = renderToStaticMarkup(createElement(CalendarContent, { frame: { tabs: null }, scope: scopeOf(read(rows.items)), mode: 'list', zone: NY, date: TODAY, initialType: 'tournament' }))
    expect(html).toContain('Holiday Junior Open')
    expect(html).not.toContain('Private lesson')
    expect(html).toContain('Tournaments ▾')
    expect(decodeURIComponent(html)).toContain('type=tournament')
  })

  it('draws invites, requests, waitlist, offers and holds dashed, and nothing else', () => {
    for (const key of ['invited', 'requested', 'waitlisted', 'offered', 'held']) expect(isDashed(scopeItem(TODAY, { status: { key, label: key } }))).toBe(true)
    expect(isDashed(scopeItem(TODAY, { status: { key: 'cancelled', label: 'Cancelled' } }))).toBe(false)
    expect(isDashed(scopeItem(TODAY))).toBe(false)
  })
})

describe('the viewer-scoped filter keeps children out of the URL and out of the props', () => {
  // CTO ruling (A): child faces render only under strict viewer gating. The
  // server sends a photoUrl only for the viewer-gated subject (own kid for a
  // guardian, consented student for a coach) and null otherwise; web renders
  // exactly what it receives and falls back to initials on null.
  it('a guardian sees their own kid’s face on the row', () => {
    const PHOTO = '/api/photos/pho_eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee'
    const scope = scopeOf(read([listItem('2026-12-06', { whose: who.mia, who: 'Mia', photoUrl: PHOTO, photoUrlMia: undefined } as never)]))
    expect(scope.items[0].photoUrl).toBe(PHOTO)
    const m = renderToStaticMarkup(createElement(CalendarContent, { frame: { tabs: null }, scope, mode: 'list', zone: NY, date: TODAY }))
    expect(m).toContain(PHOTO)
  })

  it('a coach sees a consented student’s face on the row', () => {
    const PHOTO = '/api/photos/pho_ffffffffffffffffffffffffffffffff'
    const scope = scopeOf(read([listItem('2026-12-06', { whose: who.mia, who: 'Mia', photoUrl: PHOTO } as never)]))
    expect(scope.items[0].photoUrl).toBe(PHOTO)
    const m = renderToStaticMarkup(createElement(CalendarContent, { frame: { tabs: null }, scope, mode: 'list', zone: NY, date: TODAY }))
    expect(m).toContain(PHOTO)
  })

  it('an unconsented or cross-family minor renders no photo and no disc', () => {
    const scope = scopeOf(read([listItem('2026-12-06', { whose: who.mia, who: 'Mia', photoUrl: null })]))
    expect(scope.items[0].photoUrl).toBeNull()
    const m = renderToStaticMarkup(createElement(CalendarContent, { frame: { tabs: null }, scope, mode: 'list', zone: NY, date: TODAY }))
    expect(m).not.toContain('/api/photos/')
    expect(m).not.toContain('width:20px')
  })

  it('kid chips never carry a portrait path; only the viewer’s own chip does', () => {
    const PHOTO = '/api/photos/pho_eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee'
    const scope = scopeOf(read([listItem('2026-12-06', { whose: who.mia })], [ALL, { ...who.me, label: 'I play', photoUrl: PHOTO }, { ...who.mia, photoUrl: PHOTO }]))
    expect(scope.chips.find((c) => c.key === 'me')).toMatchObject({ photoUrl: PHOTO })
    expect(scope.chips.filter((c) => c.key !== 'me').map((c) => Object.keys(c).sort())).toEqual(Array(2).fill(['color', 'key', 'label']))
  })

  it('replaces every managed-child key with an opaque local one, in the chips and on the items, and carries no identifier', () => {
    const scope = scopeOf(twoKids())
    expect(scope.chips.map((c) => [c.key, c.label])).toEqual([['all', 'All'], ['me', 'I play'], ['kid0', 'Mia'], ['kid1', 'Leo']])
    expect(scope.items.map((i) => [i.title, i.whose.key])).toEqual([['Mia Clinic', 'kid0'], ['Leo Clinic', 'kid1'], ['Own Lesson', 'me']])
    expect(JSON.stringify(scope)).not.toContain(MIA_ID)
    expect(JSON.stringify(scope)).not.toContain(LEO_ID)
    expect(scope.signature).not.toContain(MIA_ID)
  })

  it('filters exactly one child, the other child, or everyone, and never To do', () => {
    const scope = scopeOf(twoKids())
    expect(inScope(scope.items, 'all').map((i) => i.title)).toEqual(['Mia Clinic', 'Leo Clinic', 'Own Lesson'])
    expect(inScope(scope.items, 'kid0').map((i) => i.title)).toEqual(['Mia Clinic'])
    expect(inScope(scope.items, 'kid1').map((i) => i.title)).toEqual(['Leo Clinic'])
    expect(inScope(scope.items, 'me').map((i) => i.title)).toEqual(['Own Lesson'])
  })

  it('ignores a chosen key that is not one of the current chips, so a stale choice never filters another family', () => {
    const scope = scopeOf(twoKids())
    expect(selectedKey(scope.chips, 'kid1')).toBe('kid1')
    expect(selectedKey(scope.chips, 'kid7')).toBe('all')
    expect(selectedKey(scope.chips, 'all')).toBe('all')
    expect(selectedKey(scope.chips, null)).toBe('all')
    expect(selectedKey([], 'kid0')).toBe('all')
    const oneChild = scopeOf(read([listItem('2026-12-06', { whose: who.mia })], [ALL, who.mia, who.me]))
    expect(oneChild.signature).not.toBe(scope.signature)
  })

  it('maps a sole child’s key even though the server sends no chips for a single scope, so no raw identifier reaches the client', () => {
    const only = read([listItem('2026-12-06', { title: 'Mia Clinic', whose: who.mia })], [])
    const scope = scopeOf(only)
    expect(scope.chips).toEqual([])
    expect(scope.items.map((i) => i.whose.key)).toEqual(['kid0'])
    expect(JSON.stringify(scope)).not.toContain(MIA_ID)
    const mixed = scopeOf(read([listItem('2026-12-06', { whose: who.mia }), listItem('2026-12-07', { whose: who.leo }), listItem('2026-12-08', { whose: who.teach })], [ALL]))
    expect(mixed.items.map((i) => i.whose.key)).toEqual(['kid0', 'kid1', 'teach'])
    expect(JSON.stringify(mixed)).not.toContain(MIA_ID)
    expect(JSON.stringify(mixed)).not.toContain(LEO_ID)
  })

  it('derives the reset marker from the viewer session and the exact managed scope, never from a name, and keeps it only for the same session and scope', () => {
    const chips = [{ key: MIA_ID, label: 'Mia' }, { key: LEO_ID, label: 'Leo' }]
    const same = calendarScopeMarker('aus_session_1', 'usr_dave', chips)
    expect(calendarScopeMarker('aus_session_1', 'usr_dave', [...chips].reverse())).toBe(same)
    expect(calendarScopeMarker('aus_session_2', 'usr_dave', chips)).not.toBe(same)
    expect(calendarScopeMarker('aus_session_1', 'usr_other', chips)).not.toBe(same)
    expect(calendarScopeMarker('aus_session_1', 'usr_dave', [{ key: 'ply_replaced', label: 'Mia' }, chips[1]])).not.toBe(same)
    expect(calendarScopeMarker('aus_session_1', 'usr_dave', [chips[0]])).not.toBe(same)
    expect(same).toMatch(/^[A-Za-z0-9_-]{22}$/)
    for (const secret of [MIA_ID, LEO_ID, 'Mia', 'Leo', 'usr_dave', 'aus_session_1']) expect(same).not.toContain(secret)
  })

  it('gives the client a different reset signature for a replacement of the same shape, and the same one while the scope is unchanged', () => {
    const mine = twoKids()
    const a = scopeOf(mine, calendarScopeMarker('s1', 'u1', mine.chips))
    expect(scopeOf(mine, calendarScopeMarker('s1', 'u1', mine.chips)).signature).toBe(a.signature)
    expect(scopeOf(mine, calendarScopeMarker('s2', 'u1', mine.chips)).signature).not.toBe(a.signature)
    const renamedRoster = read(mine.items, [ALL, { ...who.me }, { ...who.mia, key: 'ply_new_mia' }, who.leo])
    expect(scopeOf(renamedRoster, calendarScopeMarker('s1', 'u1', renamedRoster.chips)).signature).not.toBe(a.signature)
    expect(a.signature).not.toContain(MIA_ID)
  })

  it('sends no chips unless there is more than one kind, and keeps the teach, me and all keys readable', () => {
    expect(scopeOf(read([listItem('2026-12-06')], [ALL])).chips).toEqual([])
    expect(scopeOf(read([listItem('2026-12-06')])).chips).toEqual([])
    const coach = scopeOf(read([listItem('2026-12-06', { whose: who.teach })], [ALL, who.teach, who.me]))
    expect(coach.chips.map((c) => c.key)).toEqual(['all', 'teach', 'me'])
  })
})

describe('month model', () => {
  it('finds the month edges, the leading blanks and the neighbouring months across a year end', () => {
    expect([monthStart('2026-12-17'), monthEnd('2026-12-17')]).toEqual(['2026-12-01', '2026-12-31'])
    expect(monthEnd('2028-02-10')).toBe('2028-02-29')
    expect(monthEnd('2027-02-10')).toBe('2027-02-28')
    expect([prevMonth('2027-01-15'), nextMonth('2026-12-17')]).toEqual(['2026-12-01', '2027-01-01'])
    const model = monthModel('2026-12-17', TODAY, [])
    expect(model.title).toBe('December 2026')
    expect(model.weeks.every((w) => w.length === 7)).toBe(true)
    expect(model.weeks[0].slice(0, 3)).toEqual([null, null, expect.objectContaining({ date: '2026-12-01', day: 1 })])
    expect(model.weeks.flat().filter(Boolean)).toHaveLength(31)
    expect(model.weeks.flat().find((c) => c?.date === TODAY)?.isToday).toBe(true)
  })

  it('marks a day by type colour, one mark per kind, at most three, and never from cancelled ones', () => {
    const items = [
      scopeItem('2026-12-09', { kind: 'lesson' }), scopeItem('2026-12-09', { kind: 'lesson' }),
      scopeItem('2026-12-09', { kind: 'camp' }), scopeItem('2026-12-09', { kind: 'group' }),
      scopeItem('2026-12-10', { status: { key: 'cancelled', label: 'Cancelled' } }), scopeItem('2026-12-11', { kind: 'tournament' }), scopeItem('2026-12-11', { kind: 'tournament' }),
    ]
    const cells = monthModel('2026-12-01', TODAY, items).weeks.flat().filter(Boolean)
    const at = (d: string) => cells.find((c) => c?.date === d)!
    expect(at('2026-12-09')).toMatchObject({ marks: ['lesson', 'camp', 'group'], items: 4 })
    expect(at('2026-12-10')).toMatchObject({ marks: [], items: 0 })
    expect(at('2026-12-11')).toMatchObject({ marks: ['tournament'], items: 2 })
    expect(at('2026-12-12')).toMatchObject({ marks: [], items: 0 })
  })
})

describe('rendering', () => {
  const scopeOfRead = (r: CalendarListRead): CalendarScope => scopeOf(r)

  it('renders the agenda sections and rows with their status, pay tag, clash and dashed styling, and Nothing today', () => {
    const rows = read([
      listItem('2026-12-06', { title: 'Adult Clinic', pay: { key: 'not_paid', label: 'Not paid' }, clash: 'Clashes with your group lesson at 8 PM', status: { key: 'waitlisted', label: 'Waitlist' } }),
      listItem('2026-12-06', { title: 'Junior Clinic', whose: who.mia, who: 'Mia · Alex Rivera', zoneNote: 'Pacific Time' }),
    ])
    const html = renderToStaticMarkup(createElement(CalendarContent, { frame: { tabs: null }, scope: scopeOfRead(rows), mode: 'list', zone: NY, date: TODAY }))
    for (const text of ['Today · Fri, Dec 4', 'Nothing today.', 'Sun, Dec 6', 'Adult Clinic', 'Not paid', 'Fremont Tennis Center', 'Alex Rivera', 'Waitlist', 'Clashes with your group lesson at 8 PM', 'Mia', 'Alex Rivera', 'Pacific Time', 'border-dashed', '5 PM', '6 PM', 'href="/b/']) expect(html).toContain(text)
    expect(html).not.toContain(MIA_ID)
  })

  it('a sent payment reads Payment sent and the family right side stays narrow', () => {
    const rows = read([
      listItem('2026-12-06', { title: 'Leo’s private lesson', whose: who.leo, who: 'Leo · Alex Rivera', pay: { key: 'sent', label: 'You paid $35 · waiting for Alex' } }),
    ])
    const html = renderToStaticMarkup(createElement(CalendarContent, { frame: { tabs: null }, scope: scopeOfRead(rows), mode: 'list', zone: NY, date: TODAY }))
    expect(html).toContain('Payment sent')
    expect(html).not.toContain('waiting for Alex')
    expect(html).toContain('w-[76px]')
    expect(html).toContain('flex w-full flex-wrap items-start')
    expect(html).toContain('ml-auto flex w-[76px] shrink-0')
    expect(html).toContain('flex-1 break-words')
  })

  it('a cancelled class stays crossed out with Cancelled and the reason', () => {
    const rows = read([
      listItem('2026-12-06', { title: 'Junior Development (10–14)', whose: who.leo, who: 'Leo · Alex Rivera', status: { key: 'cancelled', label: 'Cancelled' }, cancelReason: { key: 'sick', label: 'Sick' }, pay: { key: 'paid', label: 'Paid' } }),
    ])
    const html = renderToStaticMarkup(createElement(CalendarContent, { frame: { tabs: null }, scope: scopeOfRead(rows), mode: 'list', zone: NY, date: TODAY }))
    expect(html).toContain('line-through')
    expect(html).toContain('text-[#61686B]')
    expect(html).toContain('Cancelled')
    expect(html).toContain('Sick')
    expect(html).toContain('text-[13px] font-[650] text-[#A7202D]')
    expect(html).not.toContain('>Paid</span>')
    expect(html).toContain('Leo · Junior Development (10–14)')
  })

  it('month date cells open in-month details, never the Day view (77-15)', () => {
    const html = renderToStaticMarkup(createElement(CalendarContent, { frame: { tabs: null }, scope: scopeOfRead(read([listItem('2026-12-06', { title: 'Adult Clinic' })])), mode: 'month', zone: NY, date: '2026-12-01' }))
    expect(html).toContain('role="gridcell" data-date="2026-12-06"')
    expect(html).toContain('href="/calendar?view=month&amp;date=2026-12-06"')
    expect(html).not.toContain('view=day')
    expect(html).not.toContain('Back to month')
  })

  it('says what to do when there is nothing at all, with the server’s link', () => {
    const html = renderToStaticMarkup(createElement(CalendarContent, { frame: { tabs: null }, scope: scopeOfRead(read([], [], { empty: { text: 'Nothing booked yet.', action: { label: 'Find a coach', path: '/find' } } })), mode: 'list', zone: NY, date: TODAY }))
    expect(html).toContain('Nothing booked yet.')
    expect(html).toContain('href="/find"')
    expect(html).not.toContain('Today ·')
  })

  it('draws the chips as pressed-state buttons with no link, no identifier and everyone chosen first', () => {
    const html = renderToStaticMarkup(createElement(CalendarContent, { frame: { tabs: null }, scope: scopeOfRead(twoKids()), mode: 'list', zone: NY, date: TODAY }))
    expect(html).toContain('role="group"')
    for (const label of ['All', 'I play', 'Mia', 'Leo']) expect(html).toContain(`>${label}</button>`)
    expect(html.match(/<button type="button" aria-pressed="(true|false)"/g)).toHaveLength(4)
    expect(html.match(/aria-pressed="true"/g)).toHaveLength(1)
    expect(html).not.toContain('who=')
    expect(html).not.toContain(MIA_ID)
    expect(html).not.toContain(LEO_ID)
    expect(html).not.toMatch(/<a[^>]*>(All|Mia|Leo|I play)</)
  })

  it('Today never switches views: Day stays Day, Week stays Week, Month stays Month (77-14)', () => {
    const rows = read([listItem('2026-12-06')])
    const day = renderToStaticMarkup(createElement(CalendarContent, { frame: { tabs: null }, scope: scopeOfRead(rows), mode: 'day', zone: NY, date: '2026-12-20' }))
    expect(day).not.toContain('date=2026-12-04&amp;now=1')
    const week = renderToStaticMarkup(createElement(CalendarContent, { frame: { tabs: null }, scope: scopeOfRead(rows), mode: 'week', zone: NY, date: '2026-12-20' }))
    expect(week).toContain('href="/calendar?view=week&amp;date=2026-12-04"')
    expect(week).not.toContain('view=day&amp;date=2026-12-04')
    const month = renderToStaticMarkup(createElement(CalendarContent, { frame: { tabs: null }, scope: scopeOfRead(rows), mode: 'month', zone: NY, date: '2026-11-01' }))
    expect(month).toContain('href="/calendar?view=month&amp;date=2026-12-04"')
    expect(month).not.toContain('view=day&amp;date=2026-12-04')
  })

  it('marks the agenda today section so List Today scrolls to it (77-14)', () => {
    const html = renderToStaticMarkup(createElement(CalendarContent, { frame: { tabs: null }, scope: scopeOfRead(read([listItem('2026-12-06')])), mode: 'list', zone: NY, date: TODAY }))
    expect(html).toContain('id="today"')
  })

  it('renders the month grid with day links to their in-month date, today marked, dots, and month links that carry only a view and a date', () => {
    const html = renderToStaticMarkup(createElement(CalendarContent, { frame: { tabs: null }, scope: scopeOfRead(twoKids()), mode: 'month', zone: NY, date: '2026-12-01' }))
    for (const text of ['December 2026', 'data-date="2026-12-06"', 'data-date="2026-12-04"', 'bg-emerald-pearl-pearl-white font-bold text-emerald-pearl-emerald-green', 'bg-emerald-pearl-emerald-green', 'href="/calendar?view=month&amp;date=2027-01-01"', 'href="/calendar?view=month&amp;date=2026-11-01"']) expect(html).toContain(text)
    expect(html).toContain('href="/calendar?view=month&amp;date=2026-12-04"')
    expect(html).not.toContain('view=day&amp;date=2026-12-06')
    expect(html.match(/aria-current="date"/g)).toHaveLength(1)
    expect(html).toMatch(/data-date="2026-12-04"[^>]*aria-current="date"|aria-current="date"[^>]*data-date="2026-12-04"/)
    const away = renderToStaticMarkup(createElement(CalendarContent, { frame: { tabs: null }, scope: scopeOfRead(twoKids()), mode: 'month', zone: NY, date: '2026-11-01' }))
    expect(away).toContain('href="/calendar?view=month&amp;date=2026-12-04"')
    expect(away).not.toContain('aria-current')
    expect(html).toContain('bg-[#1F5FA8]')
    const list = renderToStaticMarkup(createElement(CalendarContent, { frame: { tabs: null }, scope: scopeOfRead(twoKids()), mode: 'list', zone: NY, date: '2026-12-06' }))
    expect(list).toContain('text-[#1F5FA8]')
    expect(list).toContain('rounded-full')
    expect(list).toContain('M18,15A4,4')
    expect(html).not.toContain('who=')
    expect(html).not.toContain(MIA_ID)
  })
  it('a list row shows the coach photo when present and no thumb otherwise', () => {
    const withPhoto = renderToStaticMarkup(createElement(CalendarContent, { frame: { tabs: null }, scope: scopeOf(read([listItem('2026-12-06', { photoUrl: '/api/photos/pho_eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee' })])), mode: 'list', zone: NY, date: TODAY }))
    expect(withPhoto).toContain('/api/photos/pho_eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee')
    const without = renderToStaticMarkup(createElement(CalendarContent, { frame: { tabs: null }, scope: scopeOf(read([listItem('2026-12-06')])), mode: 'list', zone: NY, date: TODAY }))
    expect(without).not.toContain('/api/photos/')
  })

  it('the who avatar is 20pt inline with a 6pt gap, initials on the locked tones', () => {
    const m = renderToStaticMarkup(createElement(CalendarContent, { frame: { tabs: null }, scope: scopeOf(read([listItem('2026-12-06', { who: 'Mia', photoUrl: null })])), mode: 'list', zone: NY, date: TODAY }))
    expect(m).toContain('width:20px;height:20px')
    expect(m).toContain('gap-1.5')
    expect(m).toContain('bg-[#E8EFEB]')
    expect(m).toContain('text-[#4F7463]')
    expect(m).not.toContain('width:44px')
  })

  // Every occupancy-builder branch produces coach-scope rows with no avatar
  // markup; family-scope named rows keep the 20pt slot (face or initials).
  it('no occupancy shape renders an avatar or initials', () => {
    const occupancy = [
      coachSeatsLabel(1, 12), coachSeatsLabel(0, 12), coachSeatsLabel(1, 12, 0, 1),
      coachSeatsLabel(3, 4, 2), seatsLabel(0, 1), seatsLabel(1, 1), seatsLabel(0, 12),
      seatsLabel(12, 12), seatsLabel(12, 12, 2), COACH_CALENDAR_COPY.noOneBooked,
      '0 signed up', '3 signed up', '8 of 12',
    ]
    expect(occupancy.length).toBeGreaterThan(10)
    for (const whoText of occupancy) {
      const m = renderToStaticMarkup(createElement(CalendarContent, {
        frame: { tabs: null },
        scope: scopeOf(read([listItem('2026-12-06', { who: whoText, whose: who.teach, photoUrl: null })])),
        mode: 'list', zone: NY, date: TODAY,
      }))
      expect(m).toContain(whoText)
      expect(m).not.toContain('width:20px')
      expect(m).not.toContain('bg-[#E8EFEB]')
    }
  })

  it('a coach row naming a student renders no disc and no photo', () => {
    for (const over of [{ who: 'Mia Kim' }, { who: 'Mia Kim cancelled late' }, { who: 'Mia Kim', photoUrl: '/api/photos/pho_eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee' }]) {
      const m = renderToStaticMarkup(createElement(CalendarContent, {
        frame: { tabs: null },
        scope: scopeOf(read([listItem('2026-12-06', { whose: who.teach, ...(over as { who: string; photoUrl?: string }) })])),
        mode: 'list', zone: NY, date: TODAY,
      }))
      expect(m).not.toContain('width:20px;height:20px')
      expect(m).not.toContain('/api/photos/')
    }
  })

  it('a family-scope named row keeps the 20pt slot with initials when faceless', () => {
    const named = renderToStaticMarkup(createElement(CalendarContent, { frame: { tabs: null }, scope: scopeOf(read([listItem('2026-12-06', { who: 'Mia · Alex Rivera', photoUrl: null })])), mode: 'list', zone: NY, date: TODAY }))
    expect(named).toContain('width:20px;height:20px')
  })

  it('a group row stacks mate faces with an overflow count, deduping the own photo', () => {
    const photos = ['/api/photos/pho_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', '/api/photos/pho_bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb', '/api/photos/pho_cccccccccccccccccccccccccccccccc', '/api/photos/pho_dddddddddddddddddddddddddddddddd']
    const m = renderToStaticMarkup(createElement(CalendarContent, {
      frame: { tabs: null },
      scope: scopeOf(read([listItem('2026-12-06', { kind: 'group', photoUrl: photos[0], whoPhotos: photos, whoTotal: 4 } as never)])),
      mode: 'list', zone: NY, date: TODAY,
    }))
    for (const ph of photos.slice(0, 3)) expect(m).toContain(ph)
    expect(m).not.toContain(photos[3])
    expect(m).toContain('+1')
  })

  it('the me chip shows the viewer photo; kid chips show none', () => {
    const PHOTO = '/api/photos/pho_eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee'
    const m = renderToStaticMarkup(createElement(CalendarContent, {
      frame: { tabs: null },
      scope: scopeOf(read([listItem('2026-12-06', { whose: who.me })], [ALL, { ...who.me, label: 'I play', photoUrl: PHOTO }, { ...who.mia, label: 'Mia', photoUrl: PHOTO }])),
      mode: 'list', zone: NY, date: TODAY,
    }))
    expect(m).toContain(PHOTO)
    expect(m.split(PHOTO)).toHaveLength(2)
  })

  it('renders the Show later row in list mode only while extended ranges remain', () => {
    const list = renderToStaticMarkup(createElement(CalendarContent, {
      frame: { tabs: null }, scope: scopeOfRead(read([listItem('2026-12-06')])),
      mode: 'list', zone: NY, date: TODAY, laterHref: '/calendar?view=list&later=1',
    }))
    expect(list).toContain('>Show later<')
    expect(list).toContain('href="/calendar?view=list&amp;later=1"')
    const bare = renderToStaticMarkup(createElement(CalendarContent, {
      frame: { tabs: null }, scope: scopeOfRead(read([listItem('2026-12-06')])),
      mode: 'list', zone: NY, date: TODAY,
    }))
    expect(bare).not.toContain('Show later')
    const month = renderToStaticMarkup(createElement(CalendarContent, {
      frame: { tabs: null }, scope: scopeOfRead(read([listItem('2026-12-06')])),
      mode: 'month', zone: NY, date: '2026-12-01', laterHref: '/calendar?view=list&later=1',
    }))
    expect(month).not.toContain('Show later')
  })

  it('renders the All types chip in list mode only', () => {
    const rows = read([listItem('2026-12-06', { title: 'Adult Clinic' })])
    const list = renderToStaticMarkup(createElement(CalendarContent, { frame: { tabs: null }, scope: scopeOfRead(rows), mode: 'list', zone: NY, date: TODAY }))
    expect(list).toContain('All types')
    expect(list).toContain('aria-label="Show: All types"')
    const month = renderToStaticMarkup(createElement(CalendarContent, { frame: { tabs: null }, scope: scopeOfRead(rows), mode: 'month', zone: NY, date: '2026-12-01' }))
    expect(month).not.toContain('All types')
  })

  it('a newcomer gets two rows with arrows and no type filter or later link', () => {
    const empty = read([], [], { empty: { text: 'Your bookings will appear here.', action: { label: 'Find coaches', path: '/find' } } })
    const m = renderToStaticMarkup(createElement(CalendarContent, { frame: { tabs: null }, scope: scopeOfRead(empty), mode: 'list', zone: NY, date: TODAY, familyNew: true, laterHref: '/calendar?view=list&later=1' }))
    expect(m).toContain('Find coaches')
    expect(m).toContain('Group lessons')
    expect(m).toContain('lucide-chevron-right')
    expect(m).not.toContain('All types')
    expect(m).not.toContain('Show later')
  })

  it('family rows start with the child and name the place and coach below', () => {
    const one = renderToStaticMarkup(createElement(CalendarContent, { frame: { tabs: null }, scope: scopeOf(read([listItem('2026-12-06', { title: 'Junior Development (10–14)', whose: who.mia, who: 'Leo · Alex Rivera' })])), mode: 'list', zone: NY, date: TODAY }))
    expect(one).toContain('Leo · Junior Development (10–14)')
    expect(one).toContain('Fremont Tennis Center · Coach Alex')
    const both = renderToStaticMarkup(createElement(CalendarContent, { frame: { tabs: null }, scope: scopeOf(read([listItem('2026-12-06', { kind: 'group', title: 'Group lesson', whose: who.mia, who: 'Noah and Leo · Alex Rivera' })])), mode: 'list', zone: NY, date: TODAY }))
    expect(both).toContain('Noah and Leo · Group lesson · 2 players')
  })

  it('coach rows name capacity or the one player without occupancy counts', () => {
    const group = renderToStaticMarkup(createElement(CalendarContent, { frame: { tabs: null }, scope: scopeOf(read([listItem('2026-12-06', { kind: 'group', title: '3.5 Doubles Clinic', whose: who.teach, who: '6 of 8' })])), mode: 'list', zone: NY, date: TODAY }))
    expect(group).toContain('3.5 Doubles Clinic · up to 8 players')
    expect(group).not.toContain('6 of 8')
    const named = renderToStaticMarkup(createElement(CalendarContent, { frame: { tabs: null }, scope: scopeOf(read([listItem('2026-12-06', { title: 'Private lesson', whose: who.teach, who: 'Maya Chen' })])), mode: 'list', zone: NY, date: TODAY }))
    expect(named).toContain('Private lesson · 1 player · Maya Chen')
  })

  it('an invite row opens its detail and shows no buttons in the list', () => {
    const m = renderToStaticMarkup(createElement(CalendarContent, { frame: { tabs: null }, scope: scopeOf(read([listItem('2026-12-06', { title: 'Sunday Hitting', whose: who.me, status: { key: 'invited', label: 'Invited' } })])), mode: 'list', zone: NY, date: TODAY }))
    expect(m).toContain('Invited')
    expect(m).not.toContain('>Accept</button>')
    expect(m).not.toContain('>Decline</button>')
  })

  it('booking rows carry their entry id and the open one gets the mint backing', () => {
    const scoped = scopeOf(read([listItem('2026-12-06', { title: 'Sunday Hitting', whose: who.me })]))
    const id = scoped.items[0].bookingId!
    const open = renderToStaticMarkup(createElement(CalendarContent, { frame: { tabs: null }, scope: scoped, mode: 'list', zone: NY, date: TODAY, entry: id }))
    expect(open).toContain(`data-entry="${id}"`)
    expect(open).toContain('bg-[#E8F6EF]')
    expect(open).toContain('focus-visible:bg-[#E8F6EF]')
    expect(open).not.toContain('[outline:2px_solid_#4F7463]')
    const closed = renderToStaticMarkup(createElement(CalendarContent, { frame: { tabs: null }, scope: scoped, mode: 'list', zone: NY, date: TODAY }))
    expect(closed).toContain(`data-entry="${id}"`)
    expect(closed).not.toContain('bg-[#E8F6EF]')
  })

  it('a title that already starts with the child’s name is not doubled', () => {
    const m = renderToStaticMarkup(createElement(CalendarContent, { frame: { tabs: null }, scope: scopeOf(read([listItem('2026-12-06', { title: 'Leo’s private lesson', whose: who.leo, who: 'Leo · Alex Rivera' })])), mode: 'list', zone: NY, date: TODAY }))
    expect(m).toContain('Leo’s private lesson')
    expect(m).not.toContain('Leo · Leo’s private lesson')
  })

  it('a longer name that only starts the same way is still prepended', () => {
    const m = renderToStaticMarkup(createElement(CalendarContent, { frame: { tabs: null }, scope: scopeOf(read([listItem('2026-12-06', { title: 'Leona’s private lesson', whose: who.leo, who: 'Leo · Alex Rivera' })])), mode: 'list', zone: NY, date: TODAY }))
    expect(m).toContain('Leo · Leona’s private lesson')
  })

  it('an invite keeps its kind colour behind the dashed line and shows no price', () => {
    const m = renderToStaticMarkup(createElement(CalendarContent, { frame: { tabs: null }, scope: scopeOf(read([listItem('2026-12-06', { title: 'Sunday Hitting', whose: who.me, kind: 'hitting', priceCents: 9000, status: { key: 'invited', label: 'Invited' } })])), mode: 'list', zone: NY, date: TODAY }))
    expect(m).toContain('Invited')
    expect(m).toContain('border-dashed')
    expect(m).toContain(TYPE_FILL.hitting)
    expect(m).not.toContain('$90')
  })

  it('rows are padded boxes with gaps between them', () => {
    const m = renderToStaticMarkup(createElement(CalendarContent, { frame: { tabs: null }, scope: scopeOf(read([listItem('2026-12-06', { title: 'Sunday Hitting', whose: who.me }), listItem('2026-12-07', { title: 'Monday Hitting', whose: who.me })])), mode: 'list', zone: NY, date: TODAY }))
    expect(m).toContain('rounded-xl p-2.5')
    expect(m).toContain('space-y-[5px]')
  })

  it('a player= id resolves to the same opaque key the scope uses, or null', () => {
    const r = read([listItem('2026-12-06', { whose: who.leo }), listItem('2026-12-06', { whose: who.mia })])
    const scoped = scopeOf(r)
    expect(opaqueKeyFor(r, LEO_ID)).toBe(scoped.items[0].whose.key)
    expect(opaqueKeyFor(r, MIA_ID)).toBe(scoped.items[1].whose.key)
    expect(opaqueKeyFor(r, 'ply_gone')).toBeNull()
    expect(opaqueKeyFor(r, 'me')).toBe('me')
  })

  it('a coach row shows its pay state on the right', () => {
    const teach = (item: ScopeItem) => renderToStaticMarkup(createElement(CalendarContent, { frame: { tabs: null }, scope: { today: TODAY, signature: 't|', chips: [], items: [item], empty: null }, mode: 'list', zone: NY, date: TODAY }))
    const paid = teach(scopeItem('2026-12-06', { whose: who.teach, title: 'Private lesson', who: 'Mia Kim', payTagText: 'Paid' }))
    expect(paid).toContain('>Paid</span>')
    const owing = teach(scopeItem('2026-12-06', { whose: who.teach, kind: 'group', title: 'Junior Development (10–14)', who: '8 of 12', notPaid: '1 hasn’t paid' }))
    expect(owing).toContain('>1 not paid</span>')
    const one = teach(scopeItem('2026-12-06', { whose: who.teach, title: 'Private lesson', who: 'Mia Kim', notPaid: '1 hasn’t paid' }))
    expect(one).toContain('>Not paid</span>')
    const quiet = teach(scopeItem('2026-12-06', { whose: who.teach, title: 'Private lesson', who: 'Mia Kim' }))
    expect(quiet).not.toContain('not paid</span>')
  })

  it('a lesson for two players reads as a group lesson without names', () => {
    const m = renderToStaticMarkup(createElement(CalendarContent, { frame: { tabs: null }, scope: scopeOf(read([listItem('2026-12-06', { whose: who.teach, kind: 'lesson', title: 'Small group lesson', who: 'Maya Chen, Sarah Patel' })])), mode: 'list', zone: NY, date: TODAY }))
    expect(m).toContain('Small group lesson · 2 players')
    expect(m).not.toContain('Maya Chen')
    expect(m).toContain(TYPE_FILL.group)
  })

  it('a who= value passes only when it names a chip, or nothing passes', () => {
    const chips = [{ key: 'all', label: 'All', color: null }, { key: 'kid0', label: 'Leo', color: 2 }]
    expect(validWho(chips, 'kid0')).toBe('kid0')
    expect(validWho(chips, 'Leo')).toBe('Leo')
    expect(validWho(chips, 'ply_real_id')).toBeNull()
    expect(validWho(chips, null)).toBeNull()
    expect(validWho([], 'kid0')).toBeNull()
  })

})
