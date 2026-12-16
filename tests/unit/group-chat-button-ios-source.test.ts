import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

// Source pins: player's group-lesson details carry a Group-chat button (269b)
// opening the group thread via the session offering.
const app = (name: string) => readFileSync(`ios-native/Vamoverse/${name}`, 'utf8')

describe('group lesson Group chat (269b)', () => {
  it('shows Group chat on non-private bookings and starts that date thread', () => {
    const screen = app('BookingScreen.swift')
    expect(screen).toContain('if detail.session.kind != "private" {')
    expect(screen).toContain('Label("Group chat", systemImage: "bubble.left.and.bubble.right")')
    expect(screen).toContain('accessibilityIdentifier("booking.groupChat")')
    expect(screen).toContain('detail.session.eventId.map { StartThreadInput(eventId: $0) } ?? StartThreadInput(sessionId: detail.session.id)')
    expect(screen).toContain('navigator.open(.conversation(id: started.threadId), isProvider: session.account?.isProvider ?? false)')
    expect(screen).toContain('private func messageGroup() async')
  })
})
