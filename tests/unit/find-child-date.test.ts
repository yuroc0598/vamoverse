import { readFileSync } from 'fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { BookPanel } from '@/app/(public)/s/[id]/book-panel'
import type { SessionWithOptions } from '@/api/types.gen'
import { cardHref, civilDayInZone, enrolledInLabel, FIND_R4_COPY, sessionRow, type FindCard } from '@/lib/find-r4'

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/s/ses_1',
  useSearchParams: () => new URLSearchParams(),
}))

const group = (patch: Partial<FindCard> = {}): FindCard => ({
  kind: 'session',
  lessonKind: 'group',
  title: 'Junior Development (10–14)',
  typeText: 'Group lesson · weekly',
  occurrenceText: null,
  rangeText: null,
  whenText: 'Thu, Dec 3 · 4–5:30 PM',
  levelText: null,
  providerName: 'Alex Rivera',
  spotsText: '2 spots left',
  priceText: '$35',
  needsOk: null,
  kidsOnly: false,
  booked: false,
  enrolled: [],
  target: { kind: 'session', id: 'ses_1' },
  startsAt: new Date('2026-12-16T18:00:00-08:00'),
  endsAt: new Date('2026-12-16T19:00:00-08:00'),
  timezone: 'America/Los_Angeles',
  ...patch,
}) as FindCard

const slot = (patch: Partial<FindCard> = {}): FindCard => group({
  lessonKind: 'private',
  title: 'Private lesson',
  typeText: 'Private lesson · 1 player',
  ...patch,
})

describe('flow 6: a class one child takes names that child where the spots would be', () => {
  it('one enrolled child reads "{first} is in" instead of the spots', () => {
    const noah = group({ booked: true, enrolled: [{ playerId: 'ply_noah', name: 'Noah Kim' }] })
    expect(enrolledInLabel(noah, ['ply_noah'])).toBe('Noah is in')
    expect(FIND_R4_COPY.enrolledIn).toBe('{name} is in')
    expect(sessionRow(noah, ['ply_noah']).status).toBe('Noah is in')
  })

  it('names every enrolled child, and stays generic with none, blank names, yourself, or on slots', () => {
    expect(enrolledInLabel(group({ booked: true, enrolled: [] }), ['ply_noah'])).toBeNull()
    expect(enrolledInLabel(group({ booked: true, enrolled: [{ playerId: 'ply_noah', name: 'Noah Kim' }, { playerId: 'ply_leo', name: 'Leo Kim' }] }), ['ply_noah', 'ply_leo'])).toBe('Noah and Leo are in')
    expect(enrolledInLabel(group({ booked: true, enrolled: [{ playerId: 'ply_noah', name: '  ' }] }), ['ply_noah'])).toBeNull()
    expect(enrolledInLabel(group({ booked: false, enrolled: [{ playerId: 'ply_noah', name: 'Noah Kim' }] }), ['ply_noah'])).toBeNull()
    expect(enrolledInLabel(group({ booked: true, enrolled: [{ playerId: 'ply_maya', name: 'Maya Chen' }] }), ['ply_noah'])).toBeNull()
    expect(sessionRow(group({ booked: true })).status).toBe('You’re booked')
    expect(sessionRow(group({ booked: true, enrolled: [{ playerId: 'ply_maya', name: 'Maya Chen' }] }), ['ply_noah']).status).toBe('You’re booked')
    expect(sessionRow(slot({ booked: true, enrolled: [{ playerId: 'ply_noah', name: 'Noah Kim' }] }), ['ply_noah']).status).toBe('You’re booked')
  })

  it('leaves the needs-OK note out of the list (the class page says it)', () => {
    expect(sessionRow(group({ needsOk: 'Alex will need to OK it' })).lines).not.toContain('Alex will need to OK it')
  })
})

describe('flow 298: a class opens with the date from Find', () => {
  it('session cards carry the occurrence date in the session timezone', () => {
    expect(cardHref(group())).toBe('/s/ses_1?date=2026-12-16&from=%2Ffind')
    expect(cardHref(group({ startsAt: new Date('2026-12-17T02:00:00Z') }))).toBe('/s/ses_1?date=2026-12-16&from=%2Ffind')
    expect(cardHref(group({ startsAt: '2026-12-16T18:00:00-08:00' as unknown as Date }))).toBe('/s/ses_1?date=2026-12-16&from=%2Ffind')
  })

  it('leaves the date off without a usable occurrence', () => {
    expect(cardHref(group({ startsAt: null }))).toBe('/s/ses_1?from=%2Ffind')
    expect(cardHref(group({ timezone: 'Not/AZone' }))).toBe('/s/ses_1?from=%2Ffind')
    expect(cardHref(group({ startsAt: 'not a date' as unknown as Date }))).toBe('/s/ses_1?from=%2Ffind')
    expect(civilDayInZone(new Date('x'), 'America/Los_Angeles')).toBeNull()
  })

  it('the class page resolves the date to one occurrence and keeps it through sign-in', () => {
    const session = {
      id: 'ses_1', title: '3.5 Doubles Clinic', providerName: 'Alex Rivera', startsAt: new Date('2026-12-10T02:00:00Z'),
      endsAt: new Date('2026-12-10T03:30:00Z'), timezone: 'America/Los_Angeles', locationName: 'Rally Park',
      priceCents: 4000, cancelWindowHours: 24, lateCancelFeePct: 50, noShowFeePct: 100, methods: ['cash'],
    } as unknown as SessionWithOptions
    const panel = renderToStaticMarkup(createElement(BookPanel, {
      session, signedIn: false, family: [], picked: [], credits: 0, full: false,
      payOptions: [], suggestedMethod: null, noun: 'class', perLesson: false, plan: null,
    }))
    expect(panel).toContain('/login?next=%2Fs%2Fses_1')
    const page = readFileSync('src/app/(public)/s/[id]/page.tsx', 'utf8')
    expect(page).toContain('resolveDateTarget(dates, typeof query.date === \'string\' ? query.date : undefined, id, session.timezone)')
    expect(page).toContain('encodeURIComponent(here)')
  })
})
