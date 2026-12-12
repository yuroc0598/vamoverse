import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const kit = (name: string) => readFileSync(`ios-native/VamoKit/Sources/VamoKit/${name}`, 'utf8')
const read = (name: string) => readFileSync(`ios-native/Vamoverse/${name}`, 'utf8')
const copy = kit('SentConfirmCopy.swift')
const card = read('PaymentViews.swift')
const sheet = read('PackPaySheet.swift')
const ledger = read('MoneyRowActions.swift')

describe('Report-a-payment confirm dialog (216)', () => {
  it('shares one copy builder with the mock wording', () => {
    expect(copy).toContain('public static let title = "Report a payment?"')
    expect(copy).toContain('outside Vamoverse.')
    expect(copy).toContain('still needs to confirm receipt.')
  })

  it('confirms HowToPayCard sends after the method is chosen, keeping markSent unchanged', () => {
    expect(card).toContain('pendingSentMethod = method')
    expect(card).toContain('Button(SentConfirmCopy.confirm) { confirmSent() }')
    expect(card).toContain('await markSent(method)')
  })

  it('confirms PackPaySheet non-card balance sends, leaving card checkout and cash direct', () => {
    expect(sheet).toContain('if needsSentConfirm { confirmingSent = true; return }')
    expect(sheet).toContain('guard method != "card", method != "cash" else { return false }')
    expect(sheet).toContain('Button(SentConfirmCopy.confirm) { Task { guard let method else { return }; await payConfirmed(method: method) } }')
  })

  it('confirms ledger I-paid taps with the row amount and person', () => {
    expect(ledger).toContain('confirmingSent = SentConfirmation(action: action, method: method)')
    expect(ledger).toContain('SentConfirmCopy.message(amount: VamoFormat.money(abs(row.amountCents)), coachName: row.person)')
  })

  it('uses the absolute amount in both confirm dialogs (no stray dash)', () => {
    expect(ledger).toContain('VamoFormat.money(abs(row.amountCents))')
    expect(sheet).toContain('VamoFormat.money(abs(quote.amountCents))')
  })
})
