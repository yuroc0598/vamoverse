import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const inbox = readFileSync('ios-native/Vamoverse/InboxScreens.swift', 'utf8')
const commands = readFileSync('ios-native/VamoKit/Sources/VamoKit/PlayerCommands.swift', 'utf8')
const screen = inbox.slice(inbox.indexOf('struct ConversationScreen'), inbox.indexOf('private enum GroupSettingsPush'))
const summary = inbox.slice(inbox.indexOf('private struct ThreadEventsSummary'), inbox.indexOf('struct ConversationScreen'))

describe('15/113 updates-today summary + booking-recap rows', () => {
  it('declares the threadEvents read exactly on the agreed contract', () => {
    expect(commands).toContain('public struct ThreadEventsInput: Encodable, Sendable {')
    expect(commands).toContain('public let threadId: String')
    expect(commands).toContain('public struct ThreadEventRecap: Decodable, Sendable, Equatable, Identifiable {')
    expect(commands).toContain('public let todayCount: Int')
    expect(commands).toContain('public let labels: [String]')
    expect(commands).toContain('public let recap: [ThreadEventRecap]')
    expect(commands).toContain('public static var messagesThreadEvents: Self { .init("messages.threadEvents") }')
  })

  it('renders the band between the message list and the composer for 1:1 threads with updates today', () => {
    expect(screen).toContain('@State private var threadEvents: ThreadEvents?')
    expect(screen).toContain('if DirectChat.isOneToOne(conversation.thread), let events = threadEvents, events.todayCount >= 2 {')
    expect(screen).toContain('ThreadEventsSummary(events: events, needsAction:')
    const list = screen.indexOf('ThreadEventsSummary(events: events, needsAction:')
    expect(screen.indexOf('.chatThreadBackground()')).toBeLessThan(list)
    expect(list).toBeLessThan(screen.indexOf('switch DirectChat.footer(conversation.thread)'))
  })

  it('keeps the band display-only with the agreed copy and identifiers', () => {
    expect(summary).toContain('Text(collapsed ? UpdateRuns.label(count: recapCount, day: recapDay')
    expect(summary).toContain('.accessibilityIdentifier("conversation.updatesToggle")')
    expect(summary).toContain('.accessibilityIdentifier("conversation.recap.\\(row.id)")')
    expect(summary).toContain('UpdateRuns.label(count: recapCount, day: recapDay')
    expect(summary).not.toMatch(/NavigationLink|onTapGesture/)
    expect(screen).toContain('try? await session.api.run(.messagesThreadEvents, ThreadEventsInput(threadId: threadId))')
  })
})
