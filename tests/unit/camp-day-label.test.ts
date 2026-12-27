import { describe, expect, it } from 'vitest'
import { campDayLabelOf } from '@/app/(app)/events/[id]/signups'
import type { CoachCancelPreview } from '@/api/types.gen'

const preview = (startsAt: string[]): CoachCancelPreview => ({
  cardCents: 0, coachCents: 0, empty: false, families: [], invitesClose: 0, invitesStay: 0,
  reasonNeeded: false, reportedPayments: [],
  sessions: startsAt.map((s) => ({ id: 's', startsAt: new Date(s), title: 'Winter Junior Camp' })),
  told: { count: 0, unit: 'family', names: [] }, version: 'v1', waitlistCount: 0,
})

describe('camp day cancel label (121)', () => {
  it('names the time only when two sessions share the day', () => {
    const shared = new Set(['2026-12-23'])
    expect(campDayLabelOf(preview(['2026-12-23T23:00:00.000Z']), 'America/Los_Angeles', shared)).toBe('Wed, Dec 23 at 3 PM')
    expect(campDayLabelOf(preview(['2026-12-23T23:00:00.000Z']), 'America/Los_Angeles', new Set())).toBe('Wed, Dec 23')
    expect(campDayLabelOf(preview(['2026-12-23T23:00:00.000Z']), 'America/Los_Angeles')).toBe('Wed, Dec 23')
    expect(campDayLabelOf(preview([]), 'America/Los_Angeles', shared)).toBe('')
  })
})
