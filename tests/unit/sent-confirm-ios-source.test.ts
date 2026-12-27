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
    expect(copy).toContain('public static let noMoneyMoves = "No money moves here. Only report what you already sent."')
    expect(copy).toContain('public static let confirm = "Report payment sent"')
    expect(copy).toContain('"Report \\(amount) sent"')
  })

  it('confirms HowToPayCard sends after the method is chosen, keeping markSent unchanged', () => {
    expect(card).toContain('pendingSentMethod = method')
    expect(card).toContain('SentQuestionBox(title: sentTitle')
    expect(card).toContain('await markSent(method)')
  })

  it('confirms PackPaySheet non-card balance sends, leaving card checkout and cash direct', () => {
    expect(sheet).toContain('if needsSentConfirm { confirmingSent = true; return }')
    expect(sheet).toContain('guard method != "card", method != "cash" else { return false }')
    expect(sheet).toContain('SentQuestionBox(title: SentConfirmCopy.question(amount: VamoFormat.money(abs(quote.amountCents))')
  })

  it('asks every report-a-payment in the shared middle box', () => {
    expect(ledger).toContain('SentQuestionBox(title: sentDialogTitle()')
    expect(card).toContain('.presentationBackground(.clear)')
    expect(sheet).toContain('.presentationBackground(.clear)')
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

describe('Seen amount on report-a-payment (157)', () => {
  const kit = (name: string) => readFileSync(`ios-native/VamoKit/Sources/VamoKit/${name}`, 'utf8')
  const payments = kit('Payments.swift')
  const signup = read('EventSignup.swift')

  it('carries the seen amount on both mark-sent inputs', () => {
    expect(payments).toContain('public let seenAmountCents: Int?')
    expect(payments).toContain('seenAmountCents: Int? = nil')
  })

  it('sends the shown amount from the ledger and re-asks when it changed', () => {
    expect(ledger).toContain('fields["seenAmountCents"] = .number(Double(abs(row.amountCents)))')
    expect(ledger).toContain('SentConfirmCopy.changedAmount(VamoFormat.money(cents))')
    expect(ledger).toContain('if error.reason == "amount_changed" { confirmingSent = SentConfirmation(action: action, method: method) }')
    expect(ledger).toContain('if error.reason == "nothing_owed" { return SentConfirmCopy.nothingOwed }')
    expect(ledger).toContain('backTitle: pending.methods.count > 1 ? SentConfirmCopy.methodCancel : SentConfirmCopy.back')
  })

  it('sends the shown amount from the signup and balance sheets', () => {
    expect(signup).toContain('EventMarkSentInput(registrationId: registrationId, token: token, method: method, seenAmountCents: cents)')
    expect(sheet).toContain('seenAmountCents: registration.priceCents')
    expect(sheet).toContain('seenAmountCents: abs(quote?.amountCents ?? 0)')
    expect(sheet).toContain('if await sentFailed(error) { return }')
  })
})

describe('Coach asks in the middle box (106, 51)', () => {
  const read = (name: string) => readFileSync(`ios-native/Vamoverse/${name}`, 'utf8')
  const kit = (name: string) => readFileSync(`ios-native/VamoKit/Sources/VamoKit/${name}`, 'utf8')
  const ledger = read('MoneyRowActions.swift')
  const copy = kit('MoneyAskCopy.swift')

  it('asks Got it with amount, payer, way, bill and day in the shared box', () => {
    expect(copy).toContain('"Received \\(amount) from \\(payerFirst)\\(way) for \\(what), \\(day)?"')
    expect(copy).toContain('if method == "cash"')
    expect(copy).toContain('item == "Private lesson" ? "a private lesson" : item')
    expect(copy).toContain('public static let message = "Only confirm money you already have. This moves it to Completed."')
    expect(ledger).toContain('SentQuestionBox(title: GotItCopy.question(amount: VamoFormat.money(abs(row.amountCents)), payerFirst: personFirst, item: row.title, method: row.method, day: row.whenText)')
    expect(ledger).toContain('let choices = row.method == nil ? (action.methods ?? []) : []')
    expect(ledger).toContain('await run(action, method: choices.isEmpty ? (action.defaultMethod ?? row.method) : id)')
    expect(ledger).toContain('else if action.key == "gotIt" { toasts.success(GotItCopy.done) }')
  })

  it('asks Remind with amount, payer and bill in the shared box', () => {
    expect(copy).toContain('"Remind \\(payerFirst) about \\(amount) for \\(item)?"')
    expect(copy).toContain('public static let message = "They get one reminder for this payment."')
    expect(ledger).toContain('?? RemindCopy.question(amount: VamoFormat.money(abs(row.amountCents)), payerFirst: personFirst, item: row.title)')
    expect(ledger).toContain('else if action.key == "remind" { toasts.success(RemindCopy.done(payerFirst: personFirst)) }')
  })

  it('names the card button Pay', () => {
    expect(ledger).toContain('case "pay", "checkout": return "Pay"')
  })
})
