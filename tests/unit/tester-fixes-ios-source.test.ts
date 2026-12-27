import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const signup = readFileSync('ios-native/Vamoverse/EventSignup.swift', 'utf8')
const detail = readFileSync('ios-native/VamoKit/Sources/VamoKit/MoneyPaymentDetail.swift', 'utf8')
const paySheet = readFileSync('ios-native/Vamoverse/PackPaySheet.swift', 'utf8')
const session = readFileSync('ios-native/Vamoverse/SessionScreen.swift', 'utf8')
const actions = readFileSync('ios-native/Vamoverse/MoneyRowActions.swift', 'utf8')
const booking = readFileSync('ios-native/Vamoverse/BookingScreen.swift', 'utf8')

describe('tester fixes on the iPhone (waiver row, payment days)', () => {
  it('flips the waiver from anywhere on its row', () => {
    expect(signup).toContain('Toggle("You agree to the waiver", isOn: $agree)')
    expect(signup).toContain('.toggleStyle(VamoToggleStyle())')
    expect(signup).toContain('.accessibilityIdentifier("signup.agree")')
    expect(signup).not.toContain('SignupSwitchStyle')
  })

  it('lists the camp days on the payment page', () => {
    expect(detail).toContain('if row.kind == "registration", !row.whenText.isEmpty')
    expect(detail).toContain('Fact(label: "Dates", value: row.whenText)')
  })

  it('lets the pack Buy sheet go back', () => {
    expect(paySheet).toContain('Button("Back") { dismiss() }')
    expect(paySheet).toContain('.accessibilityIdentifier("packs.pay.back")')
  })

  it('waits first in a full class, no approval needed', () => {
    expect(session).toContain('guard !full, !visitor, selected.count == 1')
  })

  it('opens card checkout even when the booking bind fails', () => {
    expect(actions).toContain('if let page = HostedPage.booking')
    expect(actions.match(/checkoutPage = HostedPage\(url: url\)/g)?.length).toBe(4)
    expect(booking).toContain('.checkoutSession($checkoutPlain)')
    expect(booking).toContain('if let page = HostedPage.booking')
  })

  it('lets the sheet close before card checkout opens', () => {
    expect(paySheet).toContain('try? await Task.sleep(for: .milliseconds(600))')
    expect(paySheet.match(/await openCheckout\(url\)/g)?.length).toBe(4)
  })

  it('pays a whole order through the first member detail', () => {
    expect(actions).toContain('if row.kind == "order"')
    expect(actions).toContain('path.hasPrefix("/r/")')
    expect(actions).toContain('path.hasPrefix("/b/")')
    expect(actions).toContain('orderId: row.ref')
    expect(paySheet).toContain('.payOrderByCard, OrderIdInput(orderId: orderId)')
    expect(paySheet).toContain('.markOrderSent, OrderMarkSentInput(orderId: orderId, method: method)')
  })
})
