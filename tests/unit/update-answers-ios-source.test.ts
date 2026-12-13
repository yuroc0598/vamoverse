import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const read = (name: string) => readFileSync(`ios-native/Vamoverse/${name}`, 'utf8')
const readKit = (name: string) => readFileSync(`ios-native/VamoKit/Sources/VamoKit/${name}`, 'utf8')
const inbox = read('InboxScreens.swift')
const rows = readKit('ChatRows.swift')
const actions = readKit('DirectActions.swift')

describe('Inline update answer buttons (Got it / Remind, OK / Can\'t make it)', () => {
  it('treats an explicit null path as the write-command marker, keeping garbage paths dropped', () => {
    expect(rows).toContain('public let path: String?')
    expect(rows).toContain('guard let path = action.path else { return nil }')
    expect(inbox).toContain('action.path == nil')
  })

  it('wires Got it to markPaid and Remind to money.remind with the update bookingId', () => {
    expect(actions).toContain('public static var bookingsMarkPaid: Self { .init("bookings.markPaid") }')
    expect(actions).toContain('public static var moneyRemind: Self { .init("money.remind") }')
    expect(actions).toContain('public static var bookingsMoveAnswer: Self { .init("bookings.moveAnswer") }')
    expect(actions).toContain('public static var bookingsCancel: Self { .init("bookings.cancel") }')
    expect(inbox).toContain('case (ChatRowCopy.paymentSentKind, false):')
    expect(inbox).toContain('case (ChatRowCopy.bookingMovedKind, true):')
    expect(inbox).toContain('bookingId: message.updateBookingId')
    expect(inbox).toContain('bookingId: row.bookingId')
  })

  it('drops the stale View payment button once the line is answered, leaving status only', () => {
    expect(rows).toContain('public static func hidesStaleAction(kind: String?) -> Bool { kind == paymentReceivedKind }')
    expect(inbox).toContain('let link = ChatRowCopy.recapLink(action, coachSide: coachSide, focus: ChatRowCopy.focusRef(row)), !ChatRowCopy.hidesStaleAction(kind: row.kind)')
    expect(inbox).toContain('let secondLink = ChatRowCopy.recapLink(second, coachSide: coachSide, focus: ChatRowCopy.focusRef(row)), !ChatRowCopy.hidesStaleAction(kind: row.kind)')
    expect(inbox).toContain('let link = ChatRowCopy.actionLink(message, coachSide: coachSide), !ChatRowCopy.hidesStaleAction(kind: message.updateKind)')
    expect(inbox).toContain('let secondLink = ChatRowCopy.recapLink(second, coachSide: coachSide, focus: ChatRowCopy.focusRef(message)), !ChatRowCopy.hidesStaleAction(kind: message.updateKind)')
  })

  it('keeps the existing button slots and navigation identifiers', () => {
    expect(inbox).toContain('firstId: "conversation.update.answer", secondId: "conversation.update.secondAnswer"')
    expect(inbox).toContain('firstId: "conversation.recap.answer.\\(row.id)"')
    expect(inbox).not.toContain('Venmo')
    expect(inbox).not.toContain('Zelle')
  })
})
