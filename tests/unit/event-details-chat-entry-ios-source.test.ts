import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const inbox = readFileSync('ios-native/Vamoverse/InboxScreens.swift', 'utf8')
const rows = readFileSync('ios-native/VamoKit/Sources/VamoKit/ChatRows.swift', 'utf8')
const model = readFileSync('ios-native/VamoKit/Sources/VamoKit/PlayerModels.swift', 'utf8')

describe('E2 chat Details opens the same event-details page for the next upcoming occurrence (coach only)', () => {
  it('routes the group Details destination through the thread-to-occurrence mapping behind the shell flag', () => {
    expect(inbox).toContain('if capabilities.enabled(.eventDetails), let sessionId = EventDetailsLink.sessionId')
    expect(inbox).toContain('if capabilities.enabled(.eventDetails), let sessionId = EventDetailsLink.sessionId(for: conversation.thread, coachSide: coachSide) {')
    expect(inbox).toContain('EventDetailsScreen(sessionId: sessionId)')
    expect(inbox).toContain('GroupDetailsScreen(threadId: threadId, subtitle: GroupChat.header(conversation.thread)?.subtitle, kind: conversation.thread.kind, context: { currentContext() })')
    expect(inbox).toContain('AdultGroupMemberListScreen(threadId: threadId, thread: conversation.thread, context: { currentContext() })')
  })

  it('maps only date threads with a server next occurrence, and only for the coach side', () => {
    expect(rows).toContain('public enum EventDetailsLink {')
    expect(rows).toContain('public static func sessionId(for thread: Conversation.Thread, coachSide: Bool) -> String? {')
    expect(rows).toContain('guard coachSide, thread.kind != ChatList.adultGroupKind, ChatList.isGroup(thread.kind),')
    expect(rows).toContain('let own = thread.sessionId?.trimmingCharacters(in: .whitespacesAndNewlines), !own.isEmpty,')
    expect(rows).toContain("let id = thread.nextOccurrenceSessionId?.trimmingCharacters(in: .whitespacesAndNewlines), !id.isEmpty else { return nil }")
  })

  it('the archived row taps everywhere and counts one chat right', () => {
    const start = inbox.indexOf('private func archivedRow(')
    const body = inbox.slice(start, inbox.indexOf('private func loadArchived(', start))
    expect(body).toContain('.contentShape(Rectangle())')
    expect(body).toContain('Text(count == 1 ? "1 chat" : "\\(count) chats")')
  })

  it('the coach General chat of a class skips the date page and opens the list', () => {
    expect(rows).toContain('public static func showsList(thread: Conversation.Thread, listedSessionId: String?, coachSide: Bool) -> Bool {')
    expect(rows).toContain('guard coachSide, thread.kind == "offering" else { return false }')
    expect(inbox).toContain('if EventDetailsLink.showsList(thread: thread, listedSessionId: match?.sessionId, coachSide: coachSide) { return nil }')
  })

  it('decodes the server next occurrence tolerantly on the thread', () => {
    expect(model).toContain('public let nextOccurrenceSessionId: String?')
    expect(model).toContain('nextOccurrenceSessionId: String? = nil')
    expect(model).toContain('nextOccurrenceSessionId = (try? c.decodeIfPresent(String.self, forKey: .nextOccurrenceSessionId)) ?? nil')
  })
})
