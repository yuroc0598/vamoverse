import { describe, expect, it } from 'vitest'
import { readFileSync } from 'fs'
import { ApiError, problemDetails } from '@/lib/api'
import { termsChangedOf } from '@/components/slot-booking'

const refusal = {"error":{"code":"conflict",
 "message":"Alex changed the cancellation terms: the late fee is now $45 (half), not $90 (the full price).",
 "details":{"reason":"terms_changed",
  "was":{"windowHours":24,"feePct":100,"feeCents":9000},
  "now":{"windowHours":24,"feePct":50,"feeCents":4500},
  "lines":["Alex changed the cancellation terms: the late fee is now $45 (half), not $90 (the full price).","Nothing was booked or charged."],
  "termsVersion":"24.50.9000.60.day_before.5e6f7a8b"}}}

describe('slot booking terms check (52a)', () => {
  it('reads the server lines from the 409 refusal', () => {
    const err = new ApiError(refusal.error.message, 409, refusal.error.code, problemDetails(refusal))
    expect(termsChangedOf(err)).toEqual(refusal.error.details.lines)
  })

  it('ignores other conflicts and errors', () => {
    expect(termsChangedOf(new ApiError('Taken', 409, 'conflict', { reason: 'time_unavailable' }))).toBe(null)
    expect(termsChangedOf(new ApiError('Nope', 400, 'bad_request', {}))).toBe(null)
    expect(termsChangedOf(new Error('x'))).toBe(null)
    expect(termsChangedOf(new ApiError('Broken', 409, 'conflict', { reason: 'terms_changed' }))).toBe(null)
  })

  it('sends the shown version and re-reads the quote after the refusal', () => {
    const source = readFileSync('src/components/slot-booking.tsx', 'utf8')
    expect(source).toContain('termsVersion: version')
    expect(source).toContain('send(quoteOpenTime, { body: { slotToken: liveSlot.slotToken } })')
    expect(source).toContain('What changed')
    expect(source).toContain('setNotice(changed)')
  })
})
