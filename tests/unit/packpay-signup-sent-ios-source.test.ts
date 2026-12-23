import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const sheet = readFileSync('ios-native/Vamoverse/PackPaySheet.swift', 'utf8')
const copy = readFileSync('ios-native/VamoKit/Sources/VamoKit/SentConfirmCopy.swift', 'utf8')

describe('Camp signup sent-report (H6)', () => {
  it('asks Did-you-send after signup with an off-app method instead of only signing up', () => {
    expect(sheet).toContain('signupNeedsSentConfirm')
    expect(sheet).toContain('pendingSignup = result')
    expect(sheet).toContain('SentConfirmCopy.signupSentTitle(amount:')
    expect(sheet).toContain('Button(SentConfirmCopy.signupYes)')
    expect(sheet).toContain('Button(SentConfirmCopy.signupNotYet, role: .cancel)')
  })

  it('reports via orders.markSent (several) or events.markSent per registration (one)', () => {
    expect(sheet).toContain('.markOrderSent, OrderMarkSentInput(orderId: order.id, method: method)')
    expect(sheet).toContain('.markRegistrationSent, EventMarkSentInput(registrationId: registration.id, token: nil, method: method)')
  })

  it('uses the specified copy (Yes/Not yet, signed-up + told-Alex)', () => {
    expect(copy).toContain('"Did you send \\(amount) to \\(coachFirst)?"')
    expect(copy).toContain('public static let signupYes = "Yes"')
    expect(copy).toContain('public static let signupNotYet = "Not yet"')
    expect(copy).toContain('"\\(player) is signed up. We told \\(coachFirst) you sent \\(amount)."')
    expect(copy).toContain('"\\(player) is signed up."')
  })

  it('keeps card/cash and checkout/onSignup paths untouched', () => {
    expect(sheet).toContain('method != "card", method != "cash"')
    expect(sheet).toContain('dismiss()\n                    checkout(url)')
  })
})
