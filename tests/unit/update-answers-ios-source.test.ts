import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const read = (name: string) => readFileSync(`ios-native/Vamoverse/${name}`, 'utf8')
const readKit = (name: string) => readFileSync(`ios-native/VamoKit/Sources/VamoKit/${name}`, 'utf8')
const inbox = read('InboxScreens.swift')
const rows = readKit('ChatRows.swift')
const actions = readKit('DirectActions.swift') + readKit('ProviderModels.swift')

describe('Inline update answer buttons (Got it / Remind, OK / Can\'t make it)', () => {
  it('treats an explicit null path as the write-command marker, keeping garbage paths dropped', () => {
    expect(rows).toContain('public let path: String?')
    expect(rows).toContain('guard let path = action.path else { return nil }')
    expect(inbox).toContain('action.path == nil')
  })

  it('wires Got it to markPaid and Remind to money.remind with the update bookingId', () => {
    expect(actions).toContain('public static var markBookingPaid: Self { .init(.markBookingPaid) }')
    expect(actions).toContain('public static var remindToPay: Self { .init(.remindToPay) }')
    expect(actions).toContain('public static var answerBookingMove: Self { .init(.answerBookingMove) }')
    expect(actions).toContain('public static var cancelBooking: Self { .init(.cancelBooking) }')
    expect(inbox).toContain('case (ChatRowCopy.paymentSentKind, false):')
    expect(inbox).toContain('case (ChatRowCopy.bookingMovedKind, true):')
    expect(inbox).toContain('bookingId: message.updateBookingId')
    expect(inbox).toContain('inviteState: message.updateInviteState')
  })

  it('drops the stale View payment button once the line is answered, leaving status only', () => {
    expect(rows).toContain('public static func hidesStaleAction(kind: String?) -> Bool { kind == paymentReceivedKind }')
    expect(inbox).toContain('ChatRowCopy.hidesStaleAction(kind: message.updateKind)')
    expect(inbox).toContain('ChatRowCopy.focusRef(message)')
    expect(inbox).not.toContain('focusRef(row)')
  })

  it('keeps the existing button slots and navigation identifiers', () => {
    expect(inbox).toContain('firstId: "conversation.update.answer", secondId: "conversation.update.secondAnswer"')
    expect(inbox).toContain('secondId: "conversation.update.secondAnswer"')
    expect(inbox).not.toContain('conversation.recap.answer')
    expect(inbox).not.toContain('Venmo')
    expect(inbox).not.toContain('Zelle')
  })
})
