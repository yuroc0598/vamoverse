import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const inbox = readFileSync('ios-native/Vamoverse/InboxScreens.swift', 'utf8')
const nav = readFileSync('ios-native/Vamoverse/Navigator.swift', 'utf8')
const session = readFileSync('ios-native/Vamoverse/SessionScreen.swift', 'utf8')

describe('6.6 regression guard: non-coach Details routing is byte-identical in behavior with the flag ON and OFF', () => {
  it('keeps GroupDetailsScreen and the adult screens as the only destinations off the mapped coach path', () => {
    expect(inbox).toContain('if capabilities.enabled(.eventDetails), let sessionId = EventDetailsLink.sessionId')
    expect(inbox).toContain('if capabilities.enabled(.eventDetails), let sessionId = EventDetailsLink.sessionId(for: conversation.thread, coachSide: coachSide) {')
    expect(inbox).toContain('EventDetailsScreen(sessionId: sessionId)')
    expect(inbox.match(/GroupDetailsScreen\(threadId: threadId, subtitle: GroupChat\.header\(conversation\.thread\)\?\.subtitle, kind: conversation\.thread\.kind, context: \{ currentContext\(\) \}\)/g)).toHaveLength(1)
    expect(inbox).toContain('AdultGroupMemberListScreen(threadId: threadId, thread: conversation.thread, context: { currentContext() })')
    expect(inbox).not.toContain('EventDetailsScreen(sessionId: threadId)')
  })

  it('keeps the 6.5 calendar route when capabilities are off (runtime gate)', () => {
    expect(nav).not.toContain('#if VAMO_EVENT_DETAILS')
    expect(nav).toContain('if capabilities.enabled(.eventDetails) {')
    expect(nav).toContain('EventDetailsScreen(sessionId: id)')
    expect(nav).toContain('ManageSessionScreen(sessionId: id)')
  })

  it('gates the player session-page Manage entry on the owner so non-coach calendars never reach the coach route', () => {
    expect(session).toContain('if page.isOwner {')
    expect(session.indexOf('if page.isOwner {')).toBeLessThan(session.indexOf('AppLink.manageSession(id: page.session.id)'))
  })
})
