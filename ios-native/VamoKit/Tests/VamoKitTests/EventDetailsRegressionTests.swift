import Foundation
import Testing
@testable import VamoKit

struct EventDetailsRegressionTests {
    private static let appSources: URL? = {
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { directory.deleteLastPathComponent() }
        let candidate = directory.appendingPathComponent("Vamoverse", isDirectory: true)
        return FileManager.default.fileExists(atPath: candidate.appendingPathComponent("InboxScreens.swift").path) ? candidate : nil
    }()

    private static func appSource(_ name: String) -> String {
        guard let root = appSources else { return "" }
        return (try? String(contentsOf: root.appendingPathComponent(name), encoding: .utf8)) ?? ""
    }

    @Test func onlyACoachSideMappedGroupThreadResolvesAnEventDetailsSession() {
        let groups = ["offering", "event", "group"]
        for kind in groups + ["adult_group", "direct", "pair", "mystery", ""] {
            for coachSide in [true, false] {
                for next in ["ses_9", nil, "", "  "] {
                    let thread = Conversation.Thread(id: "c", title: "T", kind: kind, coach: coachSide, nextOccurrenceSessionId: next)
                    let got = EventDetailsLink.sessionId(for: thread, coachSide: coachSide)
                    if coachSide && groups.contains(kind) && next == "ses_9" {
                        #expect(got == "ses_9", "\(kind)")
                    } else {
                        #expect(got == nil, "\(kind) coachSide=\(coachSide) next=\(next ?? "nil")")
                    }
                }
            }
        }
    }

    @Test(.enabled(if: EventDetailsRegressionTests.appSources != nil)) func theChatDetailsDestinationKeepsEveryNonCoachAndUnmappedThreadOnIts65Screen() {
        let inbox = Self.appSource("InboxScreens.swift")
        #expect(inbox.contains("#if VAMO_EVENT_DETAILS"))
        #expect(inbox.contains("if let sessionId = EventDetailsLink.sessionId(for: conversation.thread, coachSide: coachSide) {"))
        #expect(inbox.contains("EventDetailsScreen(sessionId: sessionId)"))
        #expect(inbox.contains("GroupDetailsScreen(threadId: threadId, subtitle: GroupChat.header(conversation.thread)?.subtitle, kind: conversation.thread.kind, context: { currentContext() })"))
        #expect(inbox.contains("AdultGroupMemberListScreen(threadId: threadId, thread: conversation.thread, context: { currentContext() })"))
    }

    @Test(.enabled(if: EventDetailsRegressionTests.appSources != nil)) func theCalendarRouteKeepsThe65ScreenWhenTheFlagIsOff() {
        let nav = Self.appSource("Navigator.swift")
        #expect(nav.contains("#if VAMO_EVENT_DETAILS"))
        #expect(nav.contains("EventDetailsScreen(sessionId: id)"))
        #expect(nav.contains("ManageSessionScreen(sessionId: id)"))
    }
}
