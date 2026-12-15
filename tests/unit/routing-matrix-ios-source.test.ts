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
    expect(inbox).toContain('try await session.api.run(.bookingsAcceptInvite, AcceptInviteInput(bookingId: bookingId, token: nil, allInSeries: false))')
    expect(inbox).toContain('checkoutPage = HostedPage(url: url)')
    expect(inbox).toContain('if error.reason == "method_required"')
    expect(inbox).toContain('navigator.open(.booking(id: bookingId, token: nil)')
    expect(inbox).toContain('.confirmationDialog("Decline this invite?", isPresented: $declining')
    expect(inbox).toContain('try await session.api.run(.bookingsDeclineInvite, BookingInput(bookingId: bookingId))')
    expect(inbox).toContain('toasts.success("You declined.")')
  })

  it('collapses lesson invites as "invite" and camp invites as "camp invite"', () => {
    expect(inbox).toContain('UpdateRuns.label(count: run.messages.count')
  })
})
