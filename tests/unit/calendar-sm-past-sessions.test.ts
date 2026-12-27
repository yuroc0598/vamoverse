import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { PastSessionsView, type PastSessionsFilters } from '@/app/(app)/sessions/past-sessions-view'
import { PastOfferDetail, type PastOfferLesson, type PastOfferPlayer } from '@/app/(app)/sessions/detail/past-offer-detail'
import { PastAttendance } from '@/app/(app)/sessions/detail/past-attendance'
import { PastPlayDetail } from '@/app/(app)/sessions/detail/past-play-detail'
import { joinNames, playHubRows, playRegHubRows, sessionRow, type HubRow, type PlayRegistration } from '@/lib/sessions-hub'
import type { BookingDetail } from '@/api/types.gen'

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }) }))

const NOW = Date.parse('2026-12-16T08:00:00Z')
const booking = (id: string, sessionId: string, playerName: string, over: Record<string, unknown> = {}) => ({
  id, sessionId, status: 'confirmed', priceCents: 6000, playerId: `ply_${playerName.toLowerCase().split(/\s+/)[0]}`, playerName,
  session: {
    providerName: 'Alex Rivera', kind: 'group' as const, startsAt: '2026-10-31T21:00:00Z', endsAt: '2026-10-31T22:00:00Z',
    timezone: 'America/Los_Angeles', title: 'Junior Development (10–14)', ...over,
  },
})

const monthsOf = (rows: HubRow[]) => [...new Map(rows.map((r) => [r.monthKey, r.monthLabel] as const)).entries()].map(([key, label]) => ({ key, label }))
const yearsOf = (rows: HubRow[]) => [...new Set(rows.map((r) => r.monthKey.slice(0, 4)))].map((key) => ({ key, label: key }))
const view = (rows: HubRow[], kids: { key: string; label: string }[], initial: PastSessionsFilters = { kid: 'all', type: 'all', year: 'all', month: 'all' }, fresh = false, coach = false) =>
  renderToStaticMarkup(createElement(PastSessionsView, { rows, kids, months: monthsOf(rows), years: yearsOf(rows), initial, fresh, coach }))

const campEvent = (over: Record<string, unknown> = {}) => ({
  id: 'evt_1', kind: 'camp' as const, title: 'Winter Junior Camp', timezone: 'America/Los_Angeles', hosts: [{ name: 'Alex Rivera' }], ...over,
})
const campDay = (over: Record<string, unknown> = {}) => ({
  startsAt: '2026-12-05T17:00:00Z', endsAt: '2026-12-05T20:00:00Z', ...over,
})
const signup = (id: string, playerName: string, over: Partial<PlayRegistration> = {}): PlayRegistration => ({
  id, eventId: 'evt_1', status: 'confirmed', priceCents: 15000, orderStatus: null,
  playerId: `ply_${playerName.toLowerCase().split(/\s+/)[0]}`, playerName,
  lastEndsAt: '2026-12-05T20:00:00Z', offerExpiresAt: null, days: [campDay()], event: campEvent(), ...over,
})
const pastRegs = (list: PlayRegistration[]) => playRegHubRows(list, NOW).filter((r) => !r.current).sort((a, b) => b.at - a.at)

describe('past session rows merge a family’s bookings (flow 53)', () => {
  it('joins sibling names with and', () => {
    expect(joinNames(['Noah'])).toBe('Noah')
    expect(joinNames(['Noah', 'Leo'])).toBe('Noah and Leo')
    expect(joinNames(['Noah', 'Leo', 'Mia'])).toBe('Noah, Leo and Mia')
  })

  it('merges one session’s bookings into one row naming every kid, the coach and the month', () => {
    const [row] = playHubRows([booking('b1', 's1', 'Noah Kim'), booking('b2', 's1', 'Leo Kim')], NOW)
    expect(row.title).toBe('Junior Development (10–14)')
    expect(row.sub).toContain('Noah and Leo · Alex')
    expect(row.sub).toContain('Sat, Oct 31 · 2–3 PM')
    expect(row.monthKey).toBe('2026-10')
    expect(row.monthLabel).toBe('October 2026')
    expect(row.kids.map((k) => k.label).sort()).toEqual(['Leo', 'Noah'])
  })

  it('names a private lesson by who gave it', () => {
    const [row] = playHubRows([{ ...booking('b3', 's2', 'Maya Chen'), session: { ...booking('b3', 's2', 'Maya Chen').session, kind: 'private' as const, providerName: 'Maria Lopez' } }], NOW)
    expect(row.title).toBe('Private lessons from Maria')
  })

  it('names one child once when a lesson has a given-up and a new booking, and links the booking that counts', () => {
    const [row] = playHubRows([{ ...booking('b_old', 's1', 'Noah Kim'), status: 'cancelled' }, booking('b_new', 's1', 'Noah Kim')], NOW)
    expect(row.kids).toEqual([{ key: 'ply_noah', label: 'Noah' }])
    expect(row.sub).toBe('Noah · Alex · Sat, Oct 31 · 2–3 PM')
    expect(row).toMatchObject({ bookingId: 'b_new', cancelled: false, kindLabel: 'Group lesson' })
  })
})

describe('past event rows put one camp or tournament on one row', () => {
  it('names the first day that took place, not one the coach called off, and never breaks without any day', () => {
    const off = campDay({ status: 'cancelled' })
    const on = campDay({ startsAt: '2026-12-07T17:00:00Z', endsAt: '2026-12-07T20:00:00Z', status: 'scheduled' })
    expect(playRegHubRows([signup('reg_leo', 'Leo Kim', { days: [off, on] })], NOW).map((r) => r.sub)).toEqual(['Leo · Alex · Mon, Dec 7 · 9 AM–12 PM'])
    expect(playRegHubRows([signup('reg_leo', 'Leo Kim', { days: [off], status: 'cancelled' })], NOW).map((r) => [r.sub, r.cancelled])).toEqual([['Leo · Alex · Sat, Dec 5 · 9 AM–12 PM', true]])
    const replaced = signup('reg_old', 'Noah Kim', { days: [], status: 'cancelled', eventId: 'evt_2' })
    expect(playRegHubRows([replaced, signup('reg_leo', 'Leo Kim')], NOW).map((r) => r.kids.map((k) => k.label))).toEqual([['Leo']])
  })

  it('names one child, the coach and the first day on the second line', () => {
    const [row] = playRegHubRows([signup('reg_leo', 'Leo Kim')], NOW)
    expect(row.title).toBe('Winter Junior Camp')
    expect(row.sub).toBe('Leo · Alex · Sat, Dec 5 · 9 AM–12 PM')
    expect(row).toMatchObject({ side: 'play', kind: 'camp', kindLabel: 'Camp', bookingId: null, registrationId: 'reg_leo', sessionId: 'evt_1', cancelled: false, flow: 'out', due: false, current: false })
    expect(row.monthKey).toBe('2026-12')
    expect(row.monthLabel).toBe('December 2026')
    expect(row.kids).toEqual([{ key: 'ply_leo', label: 'Leo' }])
  })

  it('names both children on one row for one event', () => {
    const [row] = playRegHubRows([signup('reg_noah', 'Noah Kim'), signup('reg_leo', 'Leo Kim')], NOW)
    expect(row.sub).toBe('Noah and Leo · Alex · Sat, Dec 5 · 9 AM–12 PM')
    expect(row.kids.map((k) => k.label)).toEqual(['Noah', 'Leo'])
    expect(row.registrationId).toBe('reg_noah')
  })

  it('labels a tournament, marks every cancelled child cancelled, and keeps a mixed row uncancelled', () => {
    const tournament = { ...signup('reg_mia', 'Mia Kim'), event: { ...campEvent(), id: 'evt_2', kind: 'match' as const, title: 'Holiday Junior Open' }, eventId: 'evt_2' }
    const [row] = playRegHubRows([tournament], NOW)
    expect(row).toMatchObject({ kind: 'tournament', kindLabel: 'Tournament' })
    const [cancelled] = playRegHubRows([signup('reg_noah', 'Noah Kim', { status: 'cancelled' }), signup('reg_leo', 'Leo Kim', { status: 'late_cancelled' })], NOW)
    expect(cancelled).toMatchObject({ cancelled: true, kindLabel: 'Camp · Cancelled' })
    expect(cancelled.kids.map((k) => k.label)).toEqual(['Noah', 'Leo'])
    const [mixed] = playRegHubRows([signup('reg_noah', 'Noah Kim', { status: 'cancelled' }), signup('reg_leo', 'Leo Kim')], NOW)
    expect(mixed).toMatchObject({ cancelled: false, kindLabel: 'Camp' })
    expect(mixed.kids.map((k) => k.label)).toEqual(['Noah', 'Leo'])
  })

  it('leaves out sign-ups the family never held, including invitations that ran out', () => {
    const gone = ['expired', 'declined', 'withdrawn', 'superseded', 'waitlisted'].map((status, i) => signup(`reg_gone_${i}`, `Gone Kid${i}`, { status }))
    const offerRanOut = signup('reg_offer', 'Leo Kim', { status: 'invited', offerExpiresAt: '2026-12-15T08:00:00Z', lastEndsAt: '2026-12-20T20:00:00Z', days: [campDay({ startsAt: '2026-12-20T17:00:00Z', endsAt: '2026-12-20T20:00:00Z' })] })
    const eventRanOut = signup('reg_event', 'Noah Kim', { status: 'invited', offerExpiresAt: null })
    const eventOverOfferOpen = signup('reg_over', 'Mia Kim', { status: 'invited', offerExpiresAt: '2026-12-20T08:00:00Z' })
    expect(playRegHubRows([...gone, offerRanOut, eventRanOut, eventOverOfferOpen], NOW)).toEqual([])
    const [open] = playRegHubRows([signup('reg_open', 'Leo Kim', { status: 'invited', offerExpiresAt: '2026-12-20T08:00:00Z', lastEndsAt: '2026-12-20T20:00:00Z', days: [campDay({ startsAt: '2026-12-20T17:00:00Z', endsAt: '2026-12-20T20:00:00Z' })] })], NOW)
    expect(open.current).toBe(true)
  })
})

describe('past sessions list (flow 53)', () => {
  const rows = playHubRows([booking('b1', 's1', 'Noah Kim'), booking('b2', 's1', 'Leo Kim'), booking('b3', 's2', 'Noah Kim', { startsAt: '2026-11-28T22:00:00Z', endsAt: '2026-11-28T23:00:00Z' })], NOW)
    .sort((a, b) => b.at - a.at)
  const kids = [{ key: 'ply_noah', label: 'Noah' }, { key: 'ply_leo', label: 'Leo' }]

  it('offers the child, type, year and month filters with only the months that have sessions', () => {
    const out = view(rows, kids)
    expect(out).toContain('>All</button>')
    expect(out).toContain('>Noah</button>')
    expect(out).toContain('aria-label="Show: All types"')
    expect(out).toContain('aria-label="Year: All years"')
    expect(out).toContain('aria-label="Month: All months"')
  })

  it('groups by month, newest first', () => {
    const out = view(rows, kids)
    expect(out.indexOf('November 2026')).toBeLessThan(out.indexOf('October 2026'))
    expect(out).toContain('Noah and Leo · Alex ·')
  })

  it('keeps the child when the type and month change', () => {
    const out = view(rows, kids, { kid: 'ply_noah', type: 'group', year: 'all', month: '2026-10' })
    expect(out).toContain('aria-pressed="true"')
    expect(out).toContain('Noah and Leo')
    expect(out).not.toContain('November 2026')
  })

  it('carries the picked filters on every row link so the way back restores them (55)', () => {
    const out = view(rows, kids, { kid: 'ply_noah', type: 'group', year: '2026', month: '2026-10' })
    expect(out).toContain('kid=ply_noah')
    expect(out).toContain('type=group')
    expect(out).toContain('year=2026')
    expect(out).toContain('month=2026-10')
    const plain = view(rows, kids)
    expect(plain).toContain('href="/sessions/detail?side=play&amp;session=s1&amp;booking=b1"')
    expect(plain).not.toContain('kid=')
  })

  it('marks an open payment with a dashed sign a screen reader calls a pending payment', () => {
    const due = sessionRow('play', 'play:b9', 'Alex Rivera', 'group', { id: 's9', startsAt: '2026-10-31T21:00:00Z', endsAt: '2026-10-31T22:00:00Z', seatsTaken: 1, timezone: 'America/Los_Angeles' }, null, 'b9', NOW,
      { flow: 'out', due: true, kid: 'ply_noah', kids: [{ key: 'ply_noah', label: 'Noah' }], title: 'Junior Development (10–14)', sub: 'Noah · Alex Rivera · Sat, Oct 31 · 2–3 PM' })
    const out = view([due], kids)
    expect(out).toContain('aria-label="Pending payment · Expense"')
    expect(out).toContain('border-dashed')
    expect(out).toContain('rounded-[10px]')
    expect(out).toContain('💸')
  })

  it('a paid badge has no frame and the second line wraps instead of cutting the time', () => {
    const paid = sessionRow('offer', 'offer:s9', 'Alex Rivera', 'group', { id: 's9', startsAt: '2026-10-31T21:00:00Z', endsAt: '2026-10-31T22:00:00Z', seatsTaken: 1, timezone: 'America/Los_Angeles' }, null, null, NOW,
      { flow: 'in', due: false, title: 'Junior Development (10–14)', sub: 'Sat, Oct 31 · 2–3 PM' })
    const out = view([paid], kids)
    expect(out).toContain('rounded-[10px]')
    expect(out).not.toContain('border-dashed')
    expect(out).toContain('lucide-piggy-bank')
    expect(out).toContain('block break-words text-sm')
  })

  it('a newcomer gets an explanation and a way to find coaches', () => {
    const out = view([], [], { kid: 'all', type: 'all', year: 'all', month: 'all' }, true)
    expect(out).toContain('Your lessons and events will appear here after they end.')
    expect(out).toContain('href="/find?tab=players&amp;role=coach"')
  })

  it('a coach without past sessions gets an explanation and a way to share a profile', () => {
    const out = view([], [], { kid: 'all', type: 'all', year: 'all', month: 'all' }, true, true)
    expect(out).toContain('Your lessons and events will appear here after they end.')
    expect(out).toContain('href="/me/share"')
  })

  it('filters that match nothing say so plainly', () => {
    const out = view(rows, kids, { kid: 'ply_leo', type: 'camp', year: 'all', month: 'all' })
    expect(out).toContain('No past sessions match these filters.')
  })
})

describe('past event rows on the page', () => {
  const lessons = playHubRows([booking('b1', 's1', 'Noah Kim'), booking('b2', 's1', 'Leo Kim')], NOW)
  const camp = pastRegs([signup('reg_noah', 'Noah Kim'), signup('reg_leo', 'Leo Kim')])
  const tournament = pastRegs([{ ...signup('reg_mia', 'Mia Kim'), event: { ...campEvent(), id: 'evt_2', kind: 'match' as const, title: 'Holiday Junior Open' }, eventId: 'evt_2' }])
  const all = [...lessons, ...camp, ...tournament].sort((a, b) => b.at - a.at)
  const kids = [{ key: 'ply_noah', label: 'Noah' }, { key: 'ply_leo', label: 'Leo' }, { key: 'ply_mia', label: 'Mia' }]

  it('renders one camp row for two children with its icon and a sign-up link', () => {
    const out = view(camp, kids)
    expect(out).toContain('Winter Junior Camp')
    expect(out).toContain('Noah and Leo · Alex · Sat, Dec 5 · 9 AM–12 PM')
    expect(out).toContain('bg-[#DFF3F2]')
    expect(out).toContain('text-[#0B6E73]')
    expect(out).toContain('lucide-tent')
    expect(out).toContain('href="/r/reg_noah?from=%2Fsessions"')
  })

  it('renders a tournament in its colour and marks money and cancelled state like a lesson row', () => {
    const out = view(tournament, kids)
    expect(out).toContain('bg-[#F7E8F6]')
    expect(out).toContain('text-[#93348F]')
    expect(out).toContain('lucide-trophy')
    const due = view(pastRegs([signup('reg_due', 'Leo Kim', { orderStatus: { state: 'due' } })]), kids)
    expect(due).toContain('aria-label="Pending payment · Expense"')
    expect(due).toContain('border-dashed')
    const struck = view(pastRegs([signup('reg_noah', 'Noah Kim', { status: 'cancelled' }), signup('reg_leo', 'Leo Kim', { status: 'late_cancelled' })]), kids)
    expect(struck).toContain('Winter Junior Camp')
    expect(struck).toContain('line-through')
    const free = view(pastRegs([signup('reg_free', 'Leo Kim', { priceCents: 0 })]), kids)
    expect(free).not.toContain('aria-label="Expense"')
    expect(free).not.toContain('💸')
  })

  it('opens the coach’s own camp and tournament on their own page, a lesson on the session’s', () => {
    const own = (id: string, kind: HubRow['kind'], title: string) =>
      sessionRow('offer', `offer:${id}`, title, kind, { id, startsAt: '2026-12-05T17:00:00Z', endsAt: '2026-12-05T20:00:00Z', seatsTaken: 8, timezone: 'America/Los_Angeles' }, null, null, NOW, { title })
    const out = view([own('evt_camp', 'camp', 'Winter Junior Camp'), own('evt_open', 'tournament', 'Fremont Open'), own('ses_1', 'group', 'Junior Development')], [])
    expect(out).toContain('href="/events/evt_camp?from=%2Fsessions"')
    expect(out).toContain('href="/events/evt_open?from=%2Fsessions"')
    expect(out).toContain('href="/sessions/detail?side=offer&amp;session=ses_1"')
    expect(out).not.toContain('session=evt_')
  })

  it('shows events under All types and only camps under Camps', () => {
    const out = view(all, kids)
    expect(out).toContain('Winter Junior Camp')
    expect(out).toContain('Holiday Junior Open')
    expect(out).toContain('Junior Development (10–14)')
    const camps = view(all, kids, { kid: 'all', type: 'camp', year: 'all', month: 'all' })
    expect(camps).toContain('aria-label="Show: Camps"')
    expect(camps).toContain('Winter Junior Camp')
    expect(camps).not.toContain('Holiday Junior Open')
    expect(camps).not.toContain('Junior Development (10–14)')
  })

  it('filters an event row by child and month', () => {
    const noah = view(all, kids, { kid: 'ply_noah', type: 'all', year: 'all', month: 'all' })
    expect(noah).toContain('Winter Junior Camp')
    expect(noah).not.toContain('Holiday Junior Open')
    const december = view(all, kids, { kid: 'all', type: 'all', year: 'all', month: '2026-12' })
    expect(december).toContain('December 2026')
    expect(december).toContain('Winter Junior Camp')
    expect(december).not.toContain('October 2026')
  })

  it('carries the picked filters from an event row into the sign-up return', () => {
    const out = view(all, kids, { kid: 'ply_noah', type: 'camp', year: '2026', month: '2026-12' })
    expect(out).toContain('href="/r/reg_noah?from=%2Fsessions%3Fkid%3Dply_noah%26type%3Dcamp%26year%3D2026%26month%3D2026-12"')
  })
})

describe('past paid hitting details (flow 55)', () => {  const detail = {
    booking: { priceCents: 6000, paymentStatus: 'paid' },
    paymentReview: null,
    coachPhoto: null,
    playerName: 'Maya Chen',
    session: { providerName: 'Sam Okafor', providerId: 'prv_sam', kind: 'hitting', title: 'Paid hitting', startsAt: '2026-11-28T17:00:00Z', endsAt: '2026-11-28T18:30:00Z', timezone: 'America/Los_Angeles', locationName: 'Fremont Tennis Center' },
  } as unknown as BookingDetail
  it('opens with the date, length, price, Paid and Completed', () => {
    const out = renderToStaticMarkup(createElement(PastPlayDetail, { detail, backHref: '/sessions', lesson: null, showLesson: false }))
    expect(out).toContain('Sat, Nov 28')
    expect(out).toContain('90 min')
    expect(out).toContain('$60')
    expect(out).toContain('>Paid</span>')
    expect(out).toContain('Completed.')
    expect(out).toContain('Message Sam')
    expect(out).toContain('Fremont Tennis Center')
  })

  it('a past group lesson keeps the player and the group card with a readable back link', () => {
    const group = { ...detail, playerName: 'Leo Kim', session: { ...detail.session, kind: 'group', title: 'Junior Development (10–14)' } } as unknown as BookingDetail
    const out = renderToStaticMarkup(createElement(PastPlayDetail, { detail: group, backHref: '/sessions', lesson: null, showLesson: false }))
    expect(out).toContain('bg-[#F0EAFA]')
    expect(out).toContain('>Player</span>')
    expect(out).toContain('Leo Kim')
    expect(out).toContain('aria-label="Past Sessions"')
  })
})

describe('a past class for the coach (flow 54)', () => {
  const player = (name: string, over: Partial<PastOfferPlayer> = {}): PastOfferPlayer => ({
    bookingId: `b-${name.replace(/\s+/g, '')}`, playerId: `p-${name.replace(/\s+/g, '')}`, playerName: name, guardianName: `Parent of ${name}`, photoUrl: null,
    paid: true, prepaid: false, reminded: false, attendance: null, priceCents: 3000, ifAbsentText: null, ...over,
  })
  const lesson: PastOfferLesson = { skills: ['forehand'], note: null, noteMax: 500, mayEdit: true, levels: [] }
  const base = {
    backHref: '/sessions', sessionId: 's1', kind: 'group' as const, layout: 'class' as const, title: 'Little Aces (6–9)',
    day: 'Sun, Nov 29', time: '9–10 AM', mins: 60, place: 'Central Park Courts', offeringId: 'o1', editHref: '/sessions/s1',
    oneToOne: null, lesson, writePlayerIds: ['p-Leo'], capacity: 6, playersLabel: 'Players', showSkillsNotes: true, attendanceVersion: 'v1',
  }
  const detail = (players: PastOfferPlayer[]) => {
    const paid = players.filter((p) => p.paid).map((p) => p.priceCents)
    const received = paid.reduce((a, c) => a + c, 0)
    return renderToStaticMarkup(createElement(PastOfferDetail, {
      ...base, receipts: players, attendance: players, booked: players.length,
      totals: [{ label: 'Received', cents: received }, { label: 'Per player', cents: paid.length ? Math.round(received / paid.length) : 0 }],
    }))
  }

  it('shows the card, receipts with payment only, and the attendance sentence above its button', () => {
    const out = detail([player('Leo Kim'), player('Mia Lopez')])
    expect(out).toContain('Little Aces (6–9)')
    expect(out).toContain('Sun, Nov 29')
    expect(out).toContain('60 min')
    expect(out).toContain('>Edit</a>')
    expect(out).toContain('Message group')
    expect(out).toContain('Paid · ')
    expect(out).toContain('receipt in Money')
    expect(out).toContain('Received')
    expect(out).toContain('$60')
    expect(out).toContain('Per player')
    expect(out).toContain('$30')
    expect(out.indexOf('Attendance isn’t recorded yet.')).toBeLessThan(out.indexOf('>Attendance</button>'))
    expect(out).toContain('5 of 6 booked'.replace('5 of 6', '2 of 6'))
    expect(out).toContain('Parent of Leo Kim')
  })

  it('an unpaid player gets Got it and Remind next to Not paid', () => {
    const out = detail([player('Omar Haddad', { paid: false, priceCents: 2500 })])
    expect(out).toContain('>Got it</button>')
    expect(out).toContain('>Remind</button>')
    expect(out).toContain('>Not paid</span>')
  })

  it('a reminded player loses Remind and keeps Not paid · Reminded', () => {
    const out = detail([player('Omar Haddad', { paid: false, reminded: true })])
    expect(out).not.toContain('>Remind</button>')
    expect(out).toContain('Not paid · Reminded')
  })

  it('the row names the amount that Got it records', () => {
    const open = (over: Partial<PastOfferPlayer>) => detail([player('Tina Lee', { paid: false, mayGotIt: true, ...over })])
    expect(open({ gotItCents: 3000, seenCents: 3000 })).toContain('>Not paid · $30</span>')
    expect(open({ gotItCents: 1500, seenCents: 1500 })).toContain('>Not paid · $15</span>')
    expect(open({ gotItCents: 1500, seenCents: 1500, reminded: true })).toContain('>Not paid · $15 · Reminded</span>')
    expect(open({ reported: true, gotItCents: 1500, seenCents: 3000 })).toContain('>Reported paid · $15</span>')
    expect(open({ reported: true, reminded: true, gotItCents: 1500, seenCents: 3000 })).toContain('>Got it</button>')
  })

  it('Got it sends what the row was built from, and an old row is loaded again', () => {
    const source = readFileSync('src/app/(app)/sessions/detail/past-receipts.tsx', 'utf8')
    expect(source).toContain('body: { seenCents: e.seenCents, gotItCents: e.gotItCents }')
    expect(source).toContain("<span className={cn('block text-sm', EP.text.secondary)}>{pastOpenText(e)}</span>")
    expect(source).toMatch(/if \(r\) toast\.success\(C\.markedReceived\)\n\s+router\.refresh\(\)/)
    const page = readFileSync('src/app/(app)/sessions/detail/page.tsx', 'utf8')
    expect(page).toContain('gotItCents: e.gotItCents, seenCents: e.seenCents')
  })

  it('recorded attendance replaces the sentence with the count and marks Came and Absent', () => {
    const out = detail([player('Leo Kim', { attendance: 'attended' }), player('Mia Lopez', { attendance: 'no_show' })])
    expect(out).not.toContain('Attendance isn’t recorded yet.')
    expect(out).toContain('Saved attendance · 1 of 2 came')
    expect(out).toContain('>Came</span>')
    expect(out).toContain('>Absent</span>')
  })

  it('a prepaid lesson reads Prepaid with no receipt link', () => {
    const out = detail([player('Leo Kim', { prepaid: true })])
    expect(out).toContain('>Prepaid</span>')
    expect(out).not.toContain('receipt in Money')
  })

  it('a tap on a player opens the student page', () => {
    const out = detail([player('Leo Kim')])
    expect(out).toContain('href="/people/p-LeoKim?from=%2Fsessions"')
  })
})

describe('past attendance money lines (flow 54)', () => {
  const sheet = (players: { bookingId: string; playerId: string | null; playerName: string; absent: boolean; ifAbsentText: string | null }[]) =>
    renderToStaticMarkup(createElement(PastAttendance, {
      sessionId: 's1', version: 'v1', recorded: false, came: 0, defaultOpen: true,
      players: players.map((p) => ({ ...p, photoUrl: null })),
    }))

  it('shows a plain money line for an absent player whose absence moves money', () => {
    const out = sheet([{ bookingId: 'b1', playerId: 'p1', playerName: 'Rosa Diaz', absent: true, ifAbsentText: '$15 goes back to Rosa’s card.' }])
    expect(out).toContain('$15 goes back to Rosa’s card.')
    expect(out).toContain('text-[14px] font-semibold text-[#1D2124]')
  })

  it('shows no line when nothing changes and names each line when several are absent', () => {
    const out = sheet([
      { bookingId: 'b1', playerId: 'p1', playerName: 'Rosa Diaz', absent: true, ifAbsentText: '$15 goes back to Rosa’s card.' },
      { bookingId: 'b2', playerId: 'p2', playerName: 'Omar Haddad', absent: true, ifAbsentText: '$30 comes off Omar’s bill.' },
      { bookingId: 'b3', playerId: 'p3', playerName: 'Mia Lopez', absent: false, ifAbsentText: '$5 goes back.' },
    ])
    expect(out).toContain('Rosa · $15 goes back to Rosa’s card.')
    expect(out).toContain('Omar · $30 comes off Omar’s bill.')
    expect(out).not.toContain('$5 goes back.')
    const quiet = sheet([{ bookingId: 'b1', playerId: 'p1', playerName: 'Rosa Diaz', absent: true, ifAbsentText: null }])
    expect(quiet).not.toContain('text-[14px]')
  })

  it('a player without an id cannot be marked absent', () => {
    const out = sheet([{ bookingId: 'b1', playerId: null, playerName: 'Walk In', absent: false, ifAbsentText: null }])
    expect(out).toContain('disabled=""')
  })
})
