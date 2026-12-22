import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const commands = readFileSync('ios-native/VamoKit/Sources/VamoKit/PlayerCommands.swift', 'utf8')
const rows = readFileSync('ios-native/VamoKit/Sources/VamoKit/ChatRows.swift', 'utf8')
const screen = readFileSync('ios-native/Vamoverse/InboxScreens.swift', 'utf8')

describe('thread update strip + recap actions (build #9)', () => {
  it('renders the in-thread run row with today count and labels', () => {
    expect(screen).toContain('UpdateRuns.label(count: run.messages.count')
    expect(screen).toContain('.accessibilityIdentifier("conversation.updates")')
    expect(screen).not.toContain('conversation.updatesToggle')
  })

  it('shows no bottom-bar gate; the run row lives inside the scroll', () => {
    expect(screen).not.toContain('let events = threadEvents, events.todayCount >= 2')
    expect(screen).not.toContain('todayCount > 0')
    expect(screen).not.toContain('ThreadEventsSummary')
  })

  it('decodes a tolerant action payload on each recap row', () => {
    expect(commands).toContain('public let action: UpdateAction?')
    expect(commands).toContain('action = try? c.decodeIfPresent(UpdateAction.self, forKey: .action)')
  })

  it('renders the in-thread action button only when it resolves to a destination', () => {
    expect(screen).toContain('.accessibilityIdentifier("conversation.update.action")')
    expect(screen).toContain('ChatRowCopy.actionLink(message, coachSide: coachSide)')
    expect(rows).toContain('public static func recapLink(_ action: UpdateAction, coachSide: Bool = true, focus: String? = nil) -> AppLink?')
    expect(rows).toContain('return coachSide ? .manageSession(id: id) : .session(id: id)')
    expect(rows).toContain('return .session(id: id)')
    expect(rows).toContain('if coachSide { return .eventAttendance(eventId: parts[1], dayId: parts[3]) }')
    expect(rows).toContain('return .event(id: parts[1], option: nil, partner: nil)')
    expect(rows).toContain('return .event(id: parts[1], option: option, partner: nil)')
    expect(screen).toContain('.accessibilityIdentifier("conversation.update.secondAction")')
  })

  it('notes payment-sent lines as visible only to the viewer', () => {
    expect(rows).toContain('public static let paymentSentKind = "payment_sent"')
    expect(rows).toContain('public static let paymentReceivedKind = "payment_received"')
    expect(screen).toContain('? "Only you can see this" : nil')
    expect(screen).toContain('.joined(separator: " · ")')
  })

  it('renders the inline second action through the same tap verification', () => {
    expect(screen).toContain('.accessibilityIdentifier("conversation.update.secondAction")')
  })

  it('shows answer buttons only to the recipient, never the sender', () => {
    expect(screen).toContain('canAct: Bool = true')
    expect(screen).toContain('if canAct { slot(first, second: false, id: firstId) }')
    expect(screen).toContain('if canAct, showsAccept, let bookingId {')
    expect(screen).toContain('if canAct { slot(second, second: true, id: secondId) }')
    expect(screen).toContain('canAct: !message.mine')
    expect(screen).toContain('let link = !message.mine && !stale ? ChatRowCopy.actionLink(message, coachSide: coachSide) : nil')
    expect(screen).toContain('ChatRowCopy.hidesStaleAction(kind: message.updateKind)')
  })

  it('renders the v6 system line: centered footnote grey, 56pt margins, whole-row 44pt tap', () => {
    expect(screen).toContain('Text(viewerLine(message, viewerId: viewerId)).font(.footnote).multilineTextAlignment(.center).foregroundStyle(ChatMutedStyle())')
    expect(screen).toContain('.padding(.horizontal, 56)')
    expect(screen).toContain('.frame(maxWidth: .infinity, minHeight: 44)')
    expect(screen).toContain('+ Text(cueWords(action.label)).font(.footnote.weight(.semibold)).foregroundStyle(EP.green)')
    expect(screen).toContain('Text(meta).font(.caption2).foregroundStyle(ChatMutedStyle())')
  })

  it('renders answer rows as pill-button cards driven by the same predicates', () => {
    expect(screen).toContain('static func answersShown(kind: String?, bookingId: String?, first: UpdateAction?, second: UpdateAction?, canAct: Bool) -> Bool')
    expect(screen).toContain('let answers = UpdateAnswerButtons.answersShown(')
    expect(screen).toContain('.background(primary ? (accent ?? EP.green) : EP.white, in: RoundedRectangle(cornerRadius: 18))')
    expect(screen).toContain('RoundedRectangle(cornerRadius: 18).stroke(EP.green, lineWidth: 1)')
    expect(screen).toContain('.contentShape(RoundedRectangle(cornerRadius: 18))')
    expect(screen).toContain('.frame(maxWidth: .infinity, minHeight: 44)')
    expect(screen).toContain('card: true')
  })

  it('renders the ruled collapse strip with a Hide label when open', () => {
    expect(screen).toContain('Rectangle().fill(EP.syslineBorder).frame(minWidth: 0, maxWidth: .infinity).frame(height: 1)')
    expect(screen).toContain('.lineLimit(1)')
    expect(screen).toContain('Text(open ? "Hide \\(run.messages.count) updates ⌃"')
    expect(screen).toContain('UpdateRuns.label(count: run.messages.count)')
    expect(screen).toContain('.accessibilityIdentifier("conversation.updates")')
  })

  it('anchors 1:1 rows with stable ids and settles without animation', () => {
    expect(screen).toContain('ForEach(rows) { row in directRow(row, threadKind: threadKind, firstOfDay: firsts).id(row.id) }')
    expect(screen).toContain('let rows = DirectChat.isOneToOne(conversation.thread) ? directRows(conversation) : groupRows(conversation)')
    expect(screen).toContain('proxy.scrollTo(last.id, anchor: .bottom)')
    expect(screen).not.toContain('withAnimation { proxy.scrollTo("bottom") }')
  })
})
