import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const inbox = readFileSync('ios-native/Vamoverse/InboxScreens.swift', 'utf8')

describe('Recap band falls back to inline lines when recap is empty (231/233)', () => {
  it('renders the inline update lines instead of nothing when recap is empty', () => {
    expect(inbox).toContain('if events.recap.isEmpty {')
    expect(inbox).toContain('ForEach(lines) { message in fallbackLine(message) }')
    expect(inbox).toContain('ThreadEventsSummary(events: events, lines: todayUpdates(conversation)')
    expect(inbox).toContain('ChatMessageTime.civilDay(Date(), calendar: calendar)')
  })

  it('shows minus when expanded and chevron when collapsed, per the mock', () => {
    expect(inbox).toContain('Image(systemName: collapsed ? "chevron.right" : "minus")')
  })

  it('routes fallback line taps through the same tap verification with distinct identifiers', () => {
    expect(inbox).toContain('openLine(message, link)')
    expect(inbox).toContain('.accessibilityIdentifier("conversation.recap.line.\\(message.id)")')
    expect(inbox).toContain('firstId: "conversation.recap.line.answer.\\(message.id)"')
  })
})
