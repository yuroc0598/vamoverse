import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const inbox = readFileSync('ios-native/Vamoverse/InboxScreens.swift', 'utf8')

describe('Update-action routing matrix (#13)', () => {
  it('passes the viewer side (never hardcoded) at every update-action render site', () => {
    expect(inbox).toContain('ChatRowCopy.actionLink(message, coachSide: coachSide)')
    expect(inbox).toContain('ChatRowCopy.recapLink($0, coachSide: coachSide, focus: ChatRowCopy.focusRef(message))')
    expect(inbox).toContain('+ Text(cueWords(action.label))')
    expect(inbox).toContain('private func cueWords(_ label: String) -> String')
    expect(inbox).toContain('.buttonStyle(SyslinePressStyle())')
    expect(inbox).not.toContain('coachSide: true)')
  })

  it('answers lesson invites inline: derived Accept plus null-path Decline', () => {
    expect(inbox).toContain('case (ChatRowCopy.inviteKind, true): return true')
    expect(inbox).toContain('kind == ChatRowCopy.inviteKind && bookingId != nil && second?.path == nil')
    expect(inbox).toContain('try await session.api.run(.acceptInvite, AcceptInviteInput(bookingId: bookingId, token: nil, allInSeries: false))')
    expect(inbox).toContain('checkoutPage = HostedPage(url: url)')
    expect(inbox).toContain('if error.reason == "method_required"')
    expect(inbox).toContain('navigator.open(.booking(id: bookingId, token: nil)')
    expect(inbox).toMatch(/if declining \{\s+EPConfirmCard\(\s+title: "Decline this invite\?",/)
    expect(inbox).toMatch(/backId: "update\.decline\.back",\s+onAction: \{ if let bookingId \{ Task \{ await runDecline\(bookingId: bookingId\) \} \} \},\s+onBack: \{ declining = false \}/)
    expect(inbox).toContain('cardId: "update.decline.card"')
    expect(inbox).toContain('try await session.api.run(.declineInvite, BookingInput(bookingId: bookingId))')
  })

  it('draws only the first invite per booking as a card', () => {
    expect(inbox).toContain('firstInvites.contains(message.id) { inviteBubble(message, threadKind: threadKind) }')
    expect(inbox).toContain('ChatRowCopy.firstInviteIds(messages: conversation.messages)')
    expect(inbox).toContain('toasts.success("You declined.")')
  })

  it('draws only the first move per change as a card', () => {
    expect(inbox).toContain('ChatRowCopy.firstMoveIds(messages: conversation.messages)')
    expect(inbox).toContain('if message.moveCard != nil, firstMoves.contains(message.id) {')
    expect(inbox).toContain('message.updateKind != ChatRowCopy.changeAnswerKind, firstMoves.contains(message.id) { moveBubble(message, threadKind: threadKind) }')
  })

  it('collapses lesson invites as "invite" and camp invites as "camp invite"', () => {
    expect(inbox).toContain('UpdateRuns.label(count: run.messages.count')
  })
})
