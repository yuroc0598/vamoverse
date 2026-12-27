import type { ComponentProps } from 'react'
import type { SignupForm } from '@/app/(public)/e/[id]/signup-form'

type Props = ComponentProps<typeof SignupForm>
type Member = Props['family'][number]
type Option = Props['options'][number]

const DAYS = [
  { id: 'monday', status: 'scheduled', startsAt: '2026-12-21T17:00:00.000Z', endsAt: '2026-12-21T23:00:00.000Z' },
  { id: 'tuesday', status: 'cancelled', startsAt: '2026-12-22T17:00:00.000Z', endsAt: '2026-12-22T23:00:00.000Z' },
  { id: 'wednesday', status: 'scheduled', startsAt: '2026-12-23T17:00:00.000Z', endsAt: '2026-12-23T23:00:00.000Z' },
]

const option = (id: string, label: string, dayIds: string[], priceCents: number): Option => ({
  id, label, dayIds, priceCents, currentPriceCents: priceCents, dayCount: dayIds.length, daysText: label, division: null, capacity: 20, groupCapacity: null,
  earlyPriceCents: null, earlyUntil: null, full: false, line: label, publicLine: label, perDayCents: 7500, priceText: `$${priceCents / 100}`, seatsLeft: 20,
  seatsText: '20 spots left', summary: label, waitlistCount: 0,
  payOptions: [{ method: 'venmo', cardTiming: null, priceCents, processingFeeCents: 0, totalCents: priceCents }],
})

const OPTIONS = [option('all', 'All 2 days', ['monday', 'wednesday'], 15000), option('monday', 'Mon, Dec 21', ['monday'], 7500), option('wednesday', 'Wed, Dec 23', ['wednesday'], 7500)]

export const campFamily = (displayName: string): Member => ({
  id: displayName, displayName, age: 10, attend: 'pick', attendText: null, birthDate: '2016-05-01', birthYear: 2016, coaches: [], gender: null, guardianUserId: 'usr_dave',
  lastPhotoConsent: true, needsRatingOrTier: false, ntrp: null, openRequests: [], path: null, photoUrl: null, ratings: [], settling: false, state: 'pick', tier: 'intermediate',
  upcomingCount: 0, userId: null, utrDoubles: null, utrProfileId: null, utrSingles: null, wtn: null,
  options: OPTIONS.map((o) => ({ optionId: o.id, eligible: true, inviteOpen: false, inviteUntil: null, message: null, reason: null, waitlist: false })),
})

export const campForm = (family: Member[], picked: Record<string, string>): Props => ({
  eventId: 'evt_1', eventTitle: 'Winter Junior Camp', free: false, options: OPTIONS, family, waiver: null, partner: null, optionNoun: 'group', kind: 'camp', days: DAYS,
  timeZone: 'America/Los_Angeles', refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 }, refundSummary: 'Free to cancel until 7 days before.', coachFirst: 'Alex',
  picked: Object.keys(picked), pickedOptions: picked,
})
