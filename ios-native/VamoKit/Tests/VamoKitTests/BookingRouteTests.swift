import Foundation
import Testing
@testable import VamoKit

struct BookingRouteTests {
    @Test func coachSideKeepsTheProviderScreen() {
        #expect(ChatRowCopy.recapLink(UpdateAction(label: "View booking", path: "/sessions/ses9"), coachSide: true) == .manageSession(id: "ses9"))
        #expect(ChatRowCopy.recapLink(UpdateAction(label: "View booking", path: "/sessions/ses9")) == .manageSession(id: "ses9"))
    }

    @Test func familySideGoesToLessonDetails() {
        #expect(ChatRowCopy.recapLink(UpdateAction(label: "View booking", path: "/sessions/ses9"), coachSide: false) == .session(id: "ses9"))
    }

    @Test func otherActionsStayViewerNeutral() {
        #expect(ChatRowCopy.recapLink(UpdateAction(label: "View payment", path: "/money"), coachSide: false) == .money(month: nil))
        #expect(ChatRowCopy.recapLink(UpdateAction(label: "View lesson", path: "/s/ses9"), coachSide: false) == .session(id: "ses9"))
        #expect(ChatRowCopy.recapLink(UpdateAction(label: "View invite", path: "/crew"), coachSide: false) == .invite)
    }
}
