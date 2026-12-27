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

    @Test(.enabled(if: EventDetailsRegressionTests.appSources != nil)) func newEventFormResumesTheOwnDraft() {
        let form = Self.appSource("EventForm.swift")
        #expect(form.contains("HostingInput(scope: \"drafts\""), "new form asks for drafts first")
        #expect(form.contains("first(where: { $0.role != \"cohost\" })"), "a co-hosted draft does not count")
        let screens = Self.appSource("EventScreens.swift")
        #expect(screens.contains("error.reason == \"incomplete\""), "publish notices the incomplete answer")
        #expect(screens.contains("navigator.open(.editEvent(id: e.id)"), "incomplete publish opens the form")
    }

    @Test func onlyACoachSideMappedGroupThreadResolvesAnEventDetailsSession() {
        let groups = ["offering", "event", "group"]
        for kind in groups + ["adult_group", "direct", "pair", "mystery", ""] {
            for coachSide in [true, false] {
                for next in ["ses_9", nil, "", "  "] {
                    for own in ["ses_8", nil] {
                        let thread = Conversation.Thread(id: "c", title: "T", kind: kind, coach: coachSide, nextOccurrenceSessionId: next, sessionId: own)
                        let got = EventDetailsLink.sessionId(for: thread, coachSide: coachSide)
                        if coachSide && groups.contains(kind) && next == "ses_9" && own == "ses_8" {
                            #expect(got == "ses_9", "\(kind)")
                        } else {
                            #expect(got == nil, "\(kind) coachSide=\(coachSide) next=\(next ?? "nil") own=\(own ?? "nil")")
                        }
                    }
                }
            }
        }
    }

    @Test(.enabled(if: EventDetailsRegressionTests.appSources != nil)) func theChatDetailsDestinationKeepsEveryNonCoachAndUnmappedThreadOnIts65Screen() {
        let inbox = Self.appSource("InboxScreens.swift")
        #expect(inbox.contains("capabilities.enabled(.eventDetails)"))
        #expect(inbox.contains("if capabilities.enabled(.eventDetails), let sessionId = EventDetailsLink.sessionId(for: conversation.thread, coachSide: coachSide) {"))
        #expect(inbox.contains("EventDetailsScreen(sessionId: sessionId)"))
        #expect(inbox.contains("GroupDetailsScreen(threadId: threadId, subtitle: GroupChat.header(conversation.thread)?.subtitle, kind: conversation.thread.kind, context: { currentContext() })"))
        #expect(inbox.contains("AdultGroupMemberListScreen(threadId: threadId, thread: conversation.thread, context: { currentContext() })"))
    }

    @Test(.enabled(if: EventDetailsRegressionTests.appSources != nil)) func theCalendarRouteKeepsThe65ScreenWhenTheFlagIsOff() {
        let nav = Self.appSource("Navigator.swift")
        #expect(nav.contains("if capabilities.enabled(.eventDetails) {"))
        #expect(nav.contains("EventDetailsScreen(sessionId: id)"))
        #expect(nav.contains("ManageSessionScreen(sessionId: id)"))
    }

    @Test(.enabled(if: EventDetailsRegressionTests.appSources != nil)) func anInvitedRegistrationOpensTheCampPageInstead() {
        let page = Self.appSource("EventSignup.swift")
        #expect(page.contains("struct RegistrationRouter: View {"))
        #expect(page.contains("if d.registration.status == \"invited\" {"))
        #expect(page.contains("EventScreen(eventId: d.registration.eventId, optionId: d.registration.optionId.isEmpty ? nil : d.registration.optionId, partnerCode: nil)"))
        #expect(page.contains("RegistrationScreen(registrationId: registrationId, token: token, day: day, preloaded: d)"))
        #expect(page.contains("if let ready = preloaded { preloaded = nil; return ready }"))
        #expect(Self.appSource("Navigator.swift").contains("case .registration(let id, let token, let day): RegistrationRouter(registrationId: id, token: token, day: day)"))
    }

    @Test func campDaysPreferTheServersLabelAndFallBackWithoutIt() throws {
        let card = try VamoJSON.decoder().decode(EventCard.self, from: Data("""
        {"id":"e1","kind":"camp","status":"published","title":"Winter Camp","hosts":[],"timezone":"America/Los_Angeles","startDate":"2026-12-21","endDate":"2026-12-23","daysLabel":"Dec 21 and Dec 23","dayCount":3,"audience":"all","levels":[],"methods":[],"priceFromCents":15000,"full":false,"waitlistOpen":false,"open":true}
        """.utf8))
        #expect(card.daysLabel == "Dec 21 and Dec 23")
        let bare = try VamoJSON.decoder().decode(EventCard.self, from: Data("""
        {"id":"e1","kind":"camp","status":"published","title":"Winter Camp","hosts":[],"timezone":"America/Los_Angeles","startDate":"2026-12-21","endDate":"2026-12-23","dayCount":3,"audience":"all","levels":[],"methods":[],"priceFromCents":15000,"full":false,"waitlistOpen":false,"open":true}
        """.utf8))
        #expect(bare.daysLabel == nil)
        let view = try VamoJSON.decoder().decode(EventView.self, from: Data("""
        {"id":"e1","kind":"camp","status":"published","title":"Winter Camp","audience":"all","timezone":"America/Los_Angeles","methods":[],"refund":{"fullRefundDaysBefore":7,"lateRefundPct":50},"refundSummary":"x","listed":true,"startDate":"2026-12-21","endDate":"2026-12-23","daysLabel":"Dec 23 at 9 AM and 3 PM"}
        """.utf8))
        #expect(view.daysLabel == "Dec 23 at 9 AM and 3 PM")
    }

    @Test(.enabled(if: EventDetailsRegressionTests.appSources != nil)) func theFiveCampDateLinesPreferTheServersLabel() {
        let screens = Self.appSource("EventScreens.swift")
        #expect(screens.contains("event.daysLabel ?? EventText.dateRange(event.startDate, event.endDate)"))
        #expect(screens.components(separatedBy: "e.daysLabel ?? EventText.dateRange(e.startDate, e.endDate)").count - 1 == 3)
        let signup = Self.appSource("EventSignup.swift")
        #expect(signup.contains("if let place = d.event.locationName {"))
        #expect(!signup.contains("d.event.daysLabel"))
    }
}
