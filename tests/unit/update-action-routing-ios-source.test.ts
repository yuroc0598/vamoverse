import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const rows = readFileSync('ios-native/VamoKit/Sources/VamoKit/ChatRows.swift', 'utf8')
const inbox = readFileSync('ios-native/Vamoverse/InboxScreens.swift', 'utf8')

describe('update-action routing by viewer side (P1)', () => {
  it('View booking resolves to the provider screen only on the coach side', () => {
    expect(rows).toContain('return coachSide ? .manageSession(id: id) : .session(id: id)')
    expect(rows).toContain('public static func recapLink(_ action: UpdateAction, coachSide: Bool = true, focus: String? = nil) -> AppLink?')
    expect(rows).toContain('public static func actionLink(_ message: ChatMessage, coachSide: Bool = true)')
  })
  it('every tap site passes the thread viewer side', () => {
    expect(inbox).toContain('private var coachSide: Bool { (session.account?.isProvider ?? false) && conversation?.thread.coach == true }')
    expect(inbox).toContain('ChatRowCopy.recapLink($0, coachSide: coachSide, focus: ChatRowCopy.focusRef(message))')
    expect(inbox).toContain('ChatRowCopy.actionLink(message, coachSide: coachSide)')
    expect(inbox).toContain('activateUpdate(message.id, expecting:')
    expect(inbox).not.toContain('openLine')
  })
})
