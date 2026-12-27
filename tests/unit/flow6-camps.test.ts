import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'
import { capacityNoticeOf } from '@/lib/capacity-notice'

const form = readFileSync('src/app/(public)/e/[id]/signup-form.tsx', 'utf8')

describe('flow 6 camps', () => {
  it('guards over-picked options with the shared words', () => {
    expect(capacityNoticeOf(1)).toBe('Only 1 spot is left. Nothing was booked or charged.')
    expect(capacityNoticeOf(0)).toBe('The last spot was just taken. Nothing was booked or charged.')
    expect(form).toContain('count > option.seatsLeft')
    expect(form).toContain('disabled={busy || capacityBlocked')
  })
})

describe('lost spot, join the waitlist', () => {
  it('sends the form to the sign-up after a full-house 409', () => {
    expect(form).toContain("details?.reason === 'event_full' || details?.reason === 'not_payable'")
    expect(form).toContain('router.push(`/r/${ids[0]}`)')
    expect(form).toContain("details?.reason === 'not_enough_spots'")
  })
  it('sends the payment sheet to the sign-up after a full-house 409', () => {
    const sheet = readFileSync('src/components/pay-sheet.tsx', 'utf8')
    expect(sheet).toContain("details?.reason === 'event_full' || details?.reason === 'not_payable'")
    expect(sheet).toContain('window.location.assign(`/r/${ids[0]}`)')
  })
  it('offers Join the waitlist only when the server allows it, and asks again after a refusal', () => {
    const page = readFileSync('src/app/(app)/r/[id]/page.tsx', 'utf8')
    expect(page).toContain('{d.canJoinWaitlist && <JoinWaitlistButton registrationId={r.id} />}')
    expect(page).not.toContain("r.status === 'expired'")
    const button = readFileSync('src/app/(app)/r/[id]/join-waitlist-button.tsx', 'utf8')
    expect(button).toContain('joinRegistrationWaitlist(registrationId)')
    expect(button).toContain('EVENT_MINE_COPY.waitlisted')
    expect(button.match(/router\.refresh\(\)/g)).toHaveLength(2)
    expect(button).toContain('Join the waitlist')
    const calls = readFileSync('src/lib/client/registration-calls.ts', 'utf8')
    expect(calls).toContain("`/v1/registrations/${registrationId}/join-waitlist`")
  })
  it('refreshes the held page when opening payment fails', () => {
    const hold = readFileSync('src/components/hold-notice.tsx', 'utf8')
    expect(hold).toContain('if (result?.checkoutUrl) return window.location.assign(result.checkoutUrl)')
  })
})

describe('lost spot, every way ends on the sign-up', () => {
  it('sends Money to the sign-up after a full-house 409', () => {
    const money = readFileSync('src/app/(app)/money/money-ledger-row.tsx', 'utf8')
    expect(money).toContain("fullDetails?.reason === 'event_full' || fullDetails?.reason === 'not_payable'")
    expect(money).toContain('window.location.assign(`/r/${fullIds[0]}`)')
  })
  it('refreshes the sign-up when opening payment fails', () => {
    const actions = readFileSync('src/app/(app)/r/[id]/registration-actions.tsx', 'utf8')
    expect(actions).toContain('else if (!r) router.refresh()')
  })
})
