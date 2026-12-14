import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const inbox = readFileSync('ios-native/Vamoverse/InboxScreens.swift', 'utf8')

describe('Recap band falls back to inline lines when recap is empty (231/233)', () => {
  it('renders the inline update lines instead of nothing when recap is empty', () => {
    expect(inbox).toContain('if events.recap.isEmpty {')
    expect(inbox).toContain('ForEach(lines) { message in fallbackLine(message) }')
    expect(inbox).toContain('ThreadEventsSummary(events: events, needsAction: conversation.thread.needsAction ?? false, lines: todayUpdates(conversation)')
    expect(inbox).toContain('ChatMessageTime.civilDay(Date(), calendar: calendar)')
  })

  it('toggle is the v6 collapse row with hairlines and one-line label', () => {
    expect(inbox).toContain('UpdateRuns.label(count: recapCount, day: recapDay')
    expect(inbox).toContain('Rectangle().fill(EP.syslineBorder).frame(minWidth: 0, maxWidth: .infinity).frame(height: 1)')
    expect(inbox).toContain('.accessibilityValue(collapsed ? "Expanded" : "Collapsed")')
  })

  it('routes fallback line taps through the same tap verification with distinct identifiers', () => {
    expect(inbox).toContain('openLine(message, link)')
    expect(inbox).toContain('.accessibilityIdentifier("conversation.recap.line.\\(message.id)")')
    expect(inbox).toContain('firstId: "conversation.recap.line.answer.\\(message.id)"')
  })
})
