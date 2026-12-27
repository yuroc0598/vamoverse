import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const inbox = readFileSync('ios-native/Vamoverse/InboxScreens.swift', 'utf8')
const commands = readFileSync('ios-native/VamoKit/Sources/VamoKit/PlayerCommands.swift', 'utf8')
const screen = inbox.slice(inbox.indexOf('struct ConversationScreen'), inbox.indexOf('private enum GroupSettingsPush'))

describe('15/113 updates-today summary + booking-recap rows', () => {
  it('declares the threadEvents read exactly on the agreed contract', () => {
    expect(commands).toContain('public struct ThreadEventsInput: Encodable, Sendable {')
    expect(commands).toContain('public let threadId: String')
    expect(commands).toContain('public struct ThreadEventRecap: Decodable, Sendable, Equatable, Identifiable {')
    expect(commands).toContain('public let todayCount: Int')
    expect(commands).toContain('public let labels: [String]')
    expect(commands).toContain('public let recap: [ThreadEventRecap]')
    expect(commands).toContain('public static var getThreadEvents: Self { .init(.getThreadEvents) }')
  })

  it('renders no band between the message list and the composer; the single in-thread run carries today updates', () => {
    expect(screen).toContain('@State private var threadEvents: ThreadEvents?')
    expect(screen).not.toContain('ThreadEventsSummary')
    expect(screen).not.toContain('conversation.updatesToggle')
    expect(screen).toContain('ForEach(rows) { row in directRow(row, threadKind: threadKind, firstOfDay: firsts, firstInvites: firstInvites, firstMoves: firstMoves).id(row.id) }')
    expect(screen).toContain('UpdateRuns.label(count: run.messages.count')
    expect(screen).toContain('.accessibilityIdentifier("conversation.updates")')
    expect(screen).toContain('switch DirectChat.footer(conversation.thread)')
  })

  it('keeps update identity on the in-thread run with the agreed copy and identifiers', () => {
    expect(screen).toContain('UpdateRuns.label(count: run.messages.count')
    expect(screen).toContain('.accessibilityIdentifier("conversation.updates")')
    expect(screen).not.toContain('conversation.updatesToggle')
    expect(screen).not.toContain('conversation.recap.\\(row.id)')
    expect(screen).toContain('try? await session.api.run(.getThreadEvents, ThreadEventsInput(threadId: threadId))')
  })
})
