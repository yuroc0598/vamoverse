import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const inbox = readFileSync('ios-native/Vamoverse/InboxScreens.swift', 'utf8')
const joins = readFileSync('ios-native/Vamoverse/JoinCardViews.swift', 'utf8')
const lessons = readFileSync('ios-native/Vamoverse/LessonCardViews.swift', 'utf8')
const moves = readFileSync('ios-native/Vamoverse/MoveCardViews.swift', 'utf8')
const invites = readFileSync('ios-native/Vamoverse/InviteCardViews.swift', 'utf8')
const todoLines = readFileSync('ios-native/Vamoverse/TodoLines.swift', 'utf8')
const todoSection = readFileSync('ios-native/Vamoverse/TodoSection.swift', 'utf8')
const todoThread = readFileSync('ios-native/Vamoverse/TodoThreadScreen.swift', 'utf8')
const todoDetail = readFileSync('ios-native/Vamoverse/TodoDetailScreen.swift', 'utf8')

describe('card side comes from the card, not the account', () => {
  it('chat bubbles derive coach side per card', () => {
    expect(inbox).toContain('CardSide.joinViewerIsCoach')
    expect(inbox).toContain('CardSide.lessonViewerIsCoach')
    expect(inbox).toContain('CardSide.moveViewerIsCoach')
    expect(inbox).toContain('CardSide.inviteViewerIsCoach')
  })

  it('to do lines derive coach side per card', () => {
    expect(joins).toContain('CardSide.joinViewerIsCoach')
    expect(lessons).toContain('CardSide.lessonViewerIsCoach')
    expect(moves).toContain('CardSide.moveViewerIsCoach')
    expect(invites).toContain('CardSide.inviteViewerIsCoach')
  })

  it('no card or to do file asks through the system dialog', () => {
    for (const [name, text] of [['joins', joins], ['lessons', lessons], ['moves', moves], ['invites', invites], ['todoLines', todoLines], ['todoSection', todoSection], ['todoThread', todoThread], ['todoDetail', todoDetail]] as Array<[string, string]>) {
      expect(text, name).not.toContain('confirmationDialog(')
    }
    expect(inbox).toContain('cardId: "update.cancel.card"')
    expect(inbox).toContain('backLabel: "Keep invite"')
    expect(inbox).toContain('cardId: "update.decline.card"')
    expect(inbox).toContain('cardId: "update.changeDecline.card"')
  })

  it('a checkoutUrl opens the payment page and reloads on return', () => {
    expect(todoThread).toContain('case .string(let link)? = fields["checkoutUrl"], let url = URL(string: link) {')
    expect(todoThread).toContain('if case .string(let bookingId)? = action.input?["bookingId"],')
    expect(todoThread).toContain('bookingPage = page')
    expect(todoThread).toContain('checkoutPage = HostedPage(url: url)')
    expect(todoThread).toContain('.bookingCheckout($bookingPage) { _ in Task { await reload() } }')
    expect(todoThread).toContain('.checkoutSession($checkoutPage) { _ in\n            Task {\n                await reload()')
  })

  it('iPaid asks the way with the sent box, like Money', () => {
    expect(todoThread).toContain('if action.key == "iPaid", let methods = action.methods, !methods.isEmpty {')
    expect(todoThread).toContain('SentQuestionBox(title: sentTitle(pending), message: sentMessage(pending),')
    expect(todoThread).toContain('Task { await run(pending.action, method: pending.methods.count > 1 ? id : pending.method) }')
    expect(todoThread).toContain('fields["seenAmountCents"] = .number(Double(abs(cents)))')
    expect(todoThread).toContain('SentConfirmCopy.changedAmount(VamoFormat.money(cents))')
  })
})
