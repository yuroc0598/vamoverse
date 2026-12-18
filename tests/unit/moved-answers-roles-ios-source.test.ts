import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const read = (name: string) => readFileSync(`ios-native/Vamoverse/${name}`, 'utf8')
const inbox = read('InboxScreens.swift')

describe('Moved answers render for every viewer role (P1)', () => {
  it('wires moved-kind answers through the change endpoints on inline, recap and fallback lines', () => {
    expect(inbox).toContain('ChatRowCopy.bookingMovedKind')
    expect(inbox).toContain('runAnswer')
    expect(inbox).toContain('bookingsAcceptChange')
    expect(inbox).toContain('acceptedToast')
    expect(inbox).toContain('confirmingChangeDecline')
    expect(inbox).toContain('runDeclineChange')
    expect(inbox).toContain('UpdateAnswerButtons(kind: message.updateKind, bookingId: message.updateBookingId')
    expect(inbox).toContain('isOwnInvite: coachSide')
  })

  it('keys answers off kind and null-path only, with no viewer or role gate', () => {
    expect(inbox).toContain('action.path == nil, canAnswer(second: second)')
    const gate = inbox.match(/private func canAnswer\(second: Bool\) -> Bool \{[\s\S]*?\n    \}/)?.[0] ?? ''
    expect(gate).not.toBe('')
    expect(gate).not.toMatch(/isProvider|coachSide|account/)
  })
})
