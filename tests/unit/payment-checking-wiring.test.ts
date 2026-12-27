import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const actions = readFileSync('src/app/(app)/r/[id]/registration-actions.tsx', 'utf8')
const page = readFileSync('src/app/(app)/r/[id]/page.tsx', 'utf8')
const hold = readFileSync('src/components/hold-notice.tsx', 'utf8')

describe('still checking wiring (230)', () => {
  it('shows the checking notice only while a payment is really being checked and no pay entry is shown', () => {
    expect(actions).toContain('<PaymentChecking pending={(pendingPayment || returnChecking) && !payEntryShown} />')
    expect(actions.indexOf('<PaymentChecking pending={(pendingPayment || returnChecking) && !payEntryShown} />')).toBeLessThan(actions.indexOf('Pay to confirm'))
    expect(actions).toContain("const payEntryShown = held || status === 'held' || status === 'offered' || Boolean(payByCard)")
    expect(page).toContain("returnChecking={checkoutNoticeOf({ checkout }) === 'checking'}")
  })

  it('keeps every registration pay button live past an open payment page', () => {
    expect(actions).toContain('disabled={checkout.pending}')
    expect(actions).not.toContain('checkout.pending || pendingPayment')
    expect(actions).toContain('disabled={pay.pending}')
    expect(actions).not.toContain('pay.pending || pendingPayment')
  })

  it('feeds no pending flag into the hold pay button, like the booking page', () => {
    expect(page).not.toContain('checking={d.pendingPayment}')
    expect(hold).toContain('checking = false')
  })
})
