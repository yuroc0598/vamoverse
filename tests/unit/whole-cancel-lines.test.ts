import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'
import { keepsText, wholeChildLine, wholeDoneNotice, wholeNarrowedNotice, wholeRule, wholeSessionLine } from '@/lib/whole-cancel-lines'

const TZ = 'America/Los_Angeles'

describe('whole cancel lines', () => {
  it('writes the late rule with keeps', () => {
    expect(wholeRule({ freeBecause: false, freeUntil: '2026-12-14T17:00:00.000Z', started: false, lateFeeCents: 15000, owedCents: 30000, coachFirst: 'Alex', timeZone: TZ }))
      .toBe('Free cancelling ended Mon, Dec 14 at 9 AM. Alex keeps half of the price.')
  })
  it('writes full, odd and started rules', () => {
    expect(keepsText(30000, 30000, 'Alex')).toBe('Alex keeps the full price.')
    expect(keepsText(22500, 30000, 'Alex')).toBe('Alex keeps 75% of the price.')
    expect(wholeRule({ freeBecause: false, freeUntil: null, started: true, lateFeeCents: 15000, owedCents: 30000, coachFirst: 'Alex', timeZone: TZ }))
      .toBe('The camp has started, so you still owe the full price.')
  })
  it('writes the per-child lines', () => {
    expect(wholeChildLine({ first: 'Noah', free: true, freeUntil: '2026-12-16T17:00:00.000Z', offCents: 7500, timeZone: TZ }))
      .toBe('Noah: free until Wed, Dec 16 at 9 AM · $75 comes off your bill.')
    expect(wholeChildLine({ first: 'Leo', free: false, freeUntil: '2026-12-14T17:00:00.000Z', offCents: 7500, timeZone: TZ }))
      .toBe('Leo: free cancelling ended Mon, Dec 14 at 9 AM · $75 comes off your bill.')
  })
  it('writes the notices', () => {
    expect(wholeDoneNotice({ remainingCents: 15000, coachFirst: 'Alex' })).toBe('Cancelled. $150 is left to pay. Alex is told.')
    expect(wholeDoneNotice({ remainingCents: 0, coachFirst: 'Alex' })).toBe('Cancelled. Alex is told.')
    expect(wholeNarrowedNotice({ cancelledFirsts: ['Noah'], leftFirsts: ['Leo'], remainingCents: 22500, coachFirst: 'Alex' }))
      .toBe('Noah’s sign-up cancelled. Leo is still signed up. $225 is left to pay. Alex is told.')
    expect(wholeNarrowedNotice({ cancelledFirsts: ['Noah'], leftFirsts: ['Leo', 'Max'], remainingCents: 22500, coachFirst: 'Alex' }))
      .toBe('Noah’s sign-up cancelled. Leo and Max are still signed up. $225 is left to pay. Alex is told.')
  })
  it('writes one line per session when a day was moved', () => {
    expect(wholeSessionLine({ label: '9 AM', moved: false, free: false, freeUntil: '2026-12-16T17:00:00.000Z', offCents: 7500, coachFirst: 'Alex', timeZone: TZ }))
      .toBe('9 AM: free cancelling ended Wed, Dec 16 at 9 AM · $75 comes off your bill.')
    expect(wholeSessionLine({ label: '3 PM', moved: true, free: true, freeUntil: null, offCents: 15000, coachFirst: 'Alex', timeZone: TZ }))
      .toBe('3 PM: free until it starts, because Alex moved it · $150 comes off your bill.')
  })
  it('pins the moved-free gate to zero fee', () => {
    expect(readFileSync('src/app/(app)/r/[id]/camp-day-cancel.tsx', 'utf8')).toContain('movedOf(p, f.dayId) && f.feeCents === 0')
  })
})
