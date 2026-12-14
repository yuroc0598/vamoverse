import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const inbox = readFileSync('ios-native/Vamoverse/InboxScreens.swift', 'utf8')

describe('Recap band removed: in-thread run expands inline (231/233)', () => {
  it('expands the in-thread run into system lines instead of a recap fallback struct', () => {
    expect(inbox).not.toContain('ThreadEventsSummary')
    expect(inbox).not.toContain('fallbackLine')
    expect(inbox).not.toContain('if events.recap.isEmpty {')
    expect(inbox).toContain('if open { ForEach(run.messages) { directSystemLine($0) } }')
    expect(inbox).toContain('ChatMessageTime.civilDay(Date(), calendar: calendar)')
  })

  it('toggle is the in-thread run row with hairlines and one-line label', () => {
    expect(inbox).toContain('UpdateRuns.label(count: run.messages.count')
    expect(inbox).toContain('Rectangle().fill(EP.syslineBorder).frame(minWidth: 0, maxWidth: .infinity).frame(height: 1)')
    expect(inbox).toContain('.accessibilityValue(open ? "Expanded" : "Collapsed")')
  })

  it('routes in-thread line taps through the same tap verification with distinct identifiers', () => {
    expect(inbox).toContain('activateUpdate(message.id, expecting: link')
    expect(inbox).toContain('.accessibilityIdentifier("conversation.update.action")')
    expect(inbox).toContain('firstId: "conversation.update.answer", secondId: "conversation.update.secondAnswer"')
  })
})
