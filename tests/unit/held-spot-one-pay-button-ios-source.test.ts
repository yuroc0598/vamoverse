import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const screen = readFileSync('ios-native/Vamoverse/BookingScreen.swift', 'utf8')
const sheet = readFileSync('ios-native/Vamoverse/PackPaySheet.swift', 'utf8')

describe('a spot that is held until it is paid', () => {
  it('has one pay button, and it opens the payment page', () => {
    const start = screen.indexOf('if status == "held" {', screen.indexOf('if payRow, let amount = payAmount {'))
    const held = screen.slice(start, screen.indexOf('} else if chargeChip == nil {', start))
    expect(held).toMatch(/if let hold = detail\.hold \{\s+Text\(hold\.text\)[^\n]+\n\s+pageButton\(hold\.payLabel, kind: \.pay, id: "booking\.pay"\) \{ Task \{ await pay\(\) \} \}\s+\} else \{\s+pageButton\("Pay to confirm", kind: \.pay, id: "booking\.pay"\) \{ Task \{ await pay\(\) \} \}\s+\}/)
    expect(held.match(/"booking\.pay"/g)).toHaveLength(2)
    expect(screen.match(/"booking\.pay"/g)).toHaveLength(2)
    const holds = readFileSync('backend/app/domains/payments/service/holds.py', 'utf8')
    expect(holds).toContain('"payLabel": HOLD_COPY["payNow"]')
    expect(holds).toContain('"text": fill(HOLD_COPY["saveToKeep"]), "payLabel": HOLD_COPY["saveCard"]')
  })

  it('says until when the spot is held', () => {
    const line = screen.slice(screen.lastIndexOf('if status == "held" {', screen.indexOf('"booking.hold"')), screen.indexOf('"booking.hold"'))
    expect(line).toContain('Text(hold.text)')
    const words = readFileSync('backend/app/shared/wording.py', 'utf8')
    for (const held of ['"held": "You didn’t finish paying. Your spot is held until {time}."', '"payToKeep": "Pay {amount} by card to keep {whose} (until {time})."', '"saveToKeep": "Save a card to keep {whose} (until {time}). Nothing is charged now."']) expect(words).toContain(held)
    expect(readFileSync('backend/app/domains/bookings/service/headline.py', 'utf8')).toContain('Your spot is held until {until(booking.get(\'holdExpiresAt\'))}.')
  })

  it('never reads an empty bill as paid where a payment page is meant', () => {
    expect(sheet).toContain('BalancePayQuote.usable(try await balanceQuote(pay), opensCheckout: pay.kind == .bookingCheckout || pay.kind == .eventCheckout)')
    expect(sheet).toMatch(/if quote == nil, pay\.kind == \.bookingCheckout \|\| pay\.kind == \.eventCheckout \{\s+await legacyCardCheckout\(pay\)/)
  })
})
