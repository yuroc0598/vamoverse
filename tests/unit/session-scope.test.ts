import { describe, expect, it } from 'vitest'
import { SESSION_SCOPE_COPY, offeringMoveInputOf, scopeDateLabel, seriesDenied } from '@/lib/session-scope'
import { AppError } from '@/server/errors'
import type { Offering } from '@/server/modules/schedule/offerings'

type OfferingSchedule = Pick<Offering, 'id' | 'title' | 'description' | 'discipline' | 'audience' | 'ageMin' | 'ageMax' | 'capacity' | 'priceCents' | 'methods' | 'cardTiming' | 'acceptsCredits' | 'levelSystem' | 'levelMin' | 'levelMax' | 'levelTiers' | 'visibility' | 'courtId' | 'locationName' | 'locationNote' | 'startDate' | 'startTime' | 'durationMinutes' | 'slotsPerDay' | 'repeatWeekdays' | 'repeatEveryWeeks' | 'endDate'>

const offering = {
  id: 'off_1', title: '3.5 Doubles Clinic', description: null, discipline: null, audience: 'adults',
  ageMin: null, ageMax: null, capacity: 8, priceCents: 2500, methods: ['venmo'], cardTiming: null,
  acceptsCredits: false, levelSystem: null, levelMin: null, levelMax: null, levelTiers: null,
  visibility: 'public', courtId: null, locationName: 'Rally Park', locationNote: null,
  startDate: '2026-12-16', startTime: '18:00', durationMinutes: 90, slotsPerDay: 1,
  repeatWeekdays: [3], repeatEveryWeeks: 1, endDate: null,
} satisfies OfferingSchedule

describe('per-date session scope (78-2)', () => {
  it('merges a new start into the stored series schedule with the future starting at the picked session', () => {
    const input = offeringMoveInputOf(offering, { startDate: '2026-12-23', startTime: '19:00', durationMinutes: 60, fromSessionId: 'ses_9' })
    expect(input).toMatchObject({
      path: { offeringId: 'off_1' },
      body: {
        startDate: '2026-12-23', startTime: '19:00', durationMinutes: 60, fromSessionId: 'ses_9',
        title: '3.5 Doubles Clinic', repeatWeekdays: [3], locationName: 'Rally Park',
      },
    })
  })

  it('turns a series forbidden into a deny message and lets everything else throw', () => {
    expect(seriesDenied(new AppError('forbidden', 'This series is by invitation from the coach.'))).toBe('This series is by invitation from the coach.')
    expect(seriesDenied(new AppError('not_found', 'Series not found.'))).toBeNull()
    expect(seriesDenied(new Error('boom'))).toBeNull()
  })

  it('labels the scope sheet with the session date in its timezone', () => {
    expect(scopeDateLabel('2026-12-10T02:00:00Z', 'America/Los_Angeles')).toBe('Wed, Dec 9')
    expect(SESSION_SCOPE_COPY.changeTimeOn('Wed, Dec 9')).toBe('Change time on Wed, Dec 9?')
    expect(SESSION_SCOPE_COPY.thisDateOnly).toBe('This date only')
    expect(SESSION_SCOPE_COPY.thisAndFutureDates).toBe('This and future dates')
    expect(SESSION_SCOPE_COPY.groupChat).toBe('Group chat')
  })
})
