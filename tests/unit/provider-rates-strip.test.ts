import { readFileSync } from 'fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { BookByDate } from '@/app/(public)/p/[slug]/book-by-date'

const session = (id: string, startsAt: string, title = 'Private lesson') => ({
  id,
  offeringId: 'off_1',
  providerId: 'pro_1',
  providerUserId: 'usr_1',
  providerSlug: 'alex-rivera',
  providerName: 'Alex Rivera',
  kind: 'private',
  title,
  description: null,
  discipline: null,
  audience: 'all',
  visibility: 'public',
  startsAt: new Date(startsAt),
  endsAt: new Date(startsAt),
  timezone: 'America/Los_Angeles',
  capacity: 1,
  priceCents: 9000,
  methods: ['card'],
  cardTiming: null,
  takesCards: true,
  acceptsCredits: false,
  levelSystem: null,
  levelMin: null,
  levelMax: null,
  levelTiers: null,
  status: 'scheduled',
  oneTime: true,
  offeringStatus: 'active',
  started: false,
  cancelReason: null,
  courtStatus: 'unknown',
  courtConfirmation: null,
  locationName: 'Fremont Tennis Center',
  locationAddress: null,
  locationNote: null,
  courtBookingUrl: null,
  courtBookingNote: null,
  note: null,
  seatsTaken: 0,
  waitlistCount: 0,
  mine: null,
  mineChild: null,
}) as never

describe('provider page date strip', () => {
  it('shows All plus one chip per open day, with every session listed initially', () => {
    const m = renderToStaticMarkup(createElement(BookByDate, {
      sessions: [
        session('s1', '2026-12-04T18:00:00-08:00'),
        session('s2', '2026-12-04T19:00:00-08:00', 'Group lesson'),
        session('s3', '2026-12-05T18:00:00-08:00'),
      ],
    }))
    expect(m).toContain('role="tablist"')
    expect(m.match(/role="tab"/g)).toHaveLength(3)
    expect(m).toContain('aria-selected="true"')
    expect(m).toContain('/s/s1')
    expect(m).toContain('/s/s2')
    expect(m).toContain('/s/s3')
  })

  it('a single open day renders the plain grouped list with no strip', () => {
    const m = renderToStaticMarkup(createElement(BookByDate, { sessions: [session('s1', '2026-12-04T18:00:00-08:00')] }))
    expect(m).not.toContain('role="tablist"')
    expect(m).toContain('/s/s1')
  })

  it('source: rates carry per player below the amount on the right, fed by public group rates', () => {
    const view = readFileSync('src/app/(public)/p/[slug]/provider-view.tsx', 'utf8')
    expect(view).toContain('rateGroupCents')
    expect(view).toContain('rateSemiPrivateCents')
    expect(view).toContain('per player')
    expect(view).toMatch(/text-right[\s\S]{0,200}per player/)
    const profile = readFileSync('src/server/modules/providers/profile.ts', 'utf8')
    expect(profile).toContain('rate_group_cents AS "rateGroupCents"')
    expect(profile).toContain('rate_semi_private_cents AS "rateSemiPrivateCents"')
  })
})
