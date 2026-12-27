import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const app = (name: string) => readFileSync(`ios-native/Vamoverse/${name}`, 'utf8')

describe('group lesson Group chat (269b)', () => {
  it('shows Group chat to somebody booked in a class and starts that date thread', () => {
    const screen = app('BookingScreen.swift')
    const rule = screen.slice(screen.indexOf('private var groupChat: Bool {'), screen.indexOf('private var paid: Bool'))
    expect(rule).toContain('(detail.session.kind == "group" || detail.session.kind == "semi_private")')
    expect(rule).toContain('status != "invited" && status != "waitlisted"')
    expect(rule).not.toContain('oneTime')
    expect(screen).toMatch(/if groupChat \{\n\s+pageButton\("Group chat", systemImage: "bubble\.left\.and\.bubble\.right", id: "booking\.groupChat"\)/)
    expect(screen).toContain('detail.session.eventId.map { StartThreadInput(eventId: $0) } ?? StartThreadInput(sessionId: detail.session.id)')
    expect(screen).toContain('navigator.open(.conversation(id: started.threadId), isProvider: session.account?.isProvider ?? false)')
    expect(screen).toContain('private func messageGroup() async')
  })
})
