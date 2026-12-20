import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

// Review-status contract (BE2): paymentReview on bookings.get only;
// pending = held; resolved/null = normal; pair only, never who-blocked-whom.
const kit = (name: string) => readFileSync(`ios-native/VamoKit/Sources/VamoKit/${name}`, 'utf8')
const booking = readFileSync('ios-native/Vamoverse/BookingScreen.swift', 'utf8')

describe('review status surfaces', () => {
  it('decodes paymentReview on bookings.get only', () => {
    expect(kit('PlayerModels.swift')).toContain('public let paymentReview: PaymentReview?')
    expect(kit('PaymentReview.swift')).toContain('public var isPending: Bool { status == "pending" }')
  })

  it('shows one held row per booking on pending, keyed on status only', () => {
    expect(booking).toContain('detail.paymentReview?.isPending == true')
    expect(booking).toContain('Text(PaymentReviewCopy.held)')
    expect(booking).toContain('booking.reviewHeld')
    const row = booking.slice(booking.indexOf('booking.reviewHeld') - 400, booking.indexOf('booking.reviewHeld'))
    expect(row).not.toContain('pairBlocked')
  })

  it('maps 409 review_pending to the held copy (no actor, no refund claim)', () => {
    expect(kit('PackPay.swift')).toContain('error.reason == PaymentReviewCopy.reviewPendingReason')
    expect(kit('PaymentReview.swift')).toContain('"Payment held for review."')
  })
})
