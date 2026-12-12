import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const commands = readFileSync('ios-native/VamoKit/Sources/VamoKit/PlayerCommands.swift', 'utf8')
const rows = readFileSync('ios-native/VamoKit/Sources/VamoKit/ChatRows.swift', 'utf8')
const screen = readFileSync('ios-native/Vamoverse/InboxScreens.swift', 'utf8')

describe('thread update strip + recap actions (build #9)', () => {
  it('renders the collapsed strip with today count and labels', () => {
    expect(screen).toContain('Text(events.collapsedSummary)')
    expect(screen).toContain('.accessibilityIdentifier("conversation.updatesToggle")')
  })

  it('collapses the strip only at two or more updates', () => {
    expect(screen).toContain('let events = threadEvents, events.todayCount >= 2')
    expect(screen).not.toContain('todayCount > 0')
  })

  it('decodes a tolerant action payload on each recap row', () => {
    expect(commands).toContain('public let action: UpdateAction?')
    expect(commands).toContain('action = try? c.decodeIfPresent(UpdateAction.self, forKey: .action)')
  })

  it('renders the recap action button only when it resolves to a destination', () => {
    expect(screen).toContain('.accessibilityIdentifier("conversation.recap.\\(row.id)")')
    expect(screen).toContain('.accessibilityIdentifier("conversation.recap.action.\\(row.id)")')
    expect(rows).toContain('public static func recapLink(_ action: UpdateAction, coachSide: Bool = true) -> AppLink?')
    expect(rows).toContain('return coachSide ? .manageSession(id: id) : .session(id: id)')
    expect(rows).toContain('return .session(id: id)')
    expect(rows).toContain('return .eventAttendance(eventId: parts[1], dayId: parts[3])')
    expect(rows).toContain('return .event(id: parts[1], option: option, partner: nil)')
    expect(screen).toContain('.accessibilityIdentifier("conversation.recap.secondAction.\\(row.id)")')
  })

  it('notes payment-sent lines as visible only to the viewer', () => {
    expect(rows).toContain('public static let paymentSentKind = "payment_sent"')
    expect(rows).toContain('public static let paymentReceivedKind = "payment_received"')
    expect(screen).toContain('if message.updateKind == ChatRowCopy.paymentSentKind || message.updateKind == ChatRowCopy.paymentReceivedKind {')
    expect(screen).toContain('Text("Only I can see this")')
  })

  it('renders the inline second action through the same tap verification', () => {
    expect(screen).toContain('.accessibilityIdentifier("conversation.update.secondAction")')
  })
})
