import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'

describe('prepaid lessons on the iPhone (103)', () => {
  it('a prepaid-paid lesson offers no second prepaid button', () => {
    const booking = readFileSync('ios-native/Vamoverse/BookingScreen.swift', 'utf8')
    const start = booking.indexOf('if let left = PrepaidLesson.offered(left: detail.prepaidLessonsLeft)')
    const cond = booking.slice(start, booking.indexOf('{', start))
    expect(cond).toContain('booking.paymentStatus != "credit"')
    expect(cond).toContain('booking.paymentStatus != "paid"')
    expect(cond).toContain('booking.paymentStatus != "paid_external"')
    expect(cond).toContain('booking.payMethod == nil')
  })

  it('prepaid ticked hides the money blocks and the total', () => {
    const book = readFileSync('ios-native/Vamoverse/AvailabilityBookScreen.swift', 'utf8')
    expect(book).toContain('if invite == nil && step == .pay, !creditPays, let how = slotQuote?.howToPay {')
    expect(book).toContain('if !creditPays {\n                                    EPCardDivider()')
  })
})
