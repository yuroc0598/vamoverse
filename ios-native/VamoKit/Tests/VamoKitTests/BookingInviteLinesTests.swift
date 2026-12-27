import Foundation
import Testing
@testable import VamoKit

struct BookingInviteLinesTests {
    private func quote(cancelState: String, freeCancelUntil: Date? = nil, cancelWindowHours: Int? = 24) -> JoinQuote {
        JoinQuote(version: "v", sessionId: "s", startsAt: Date(), endsAt: Date(), place: nil, priceCents: 9000,
                  spotsLeft: nil, capacity: 1, levelNote: nil, owesIfAcceptedCents: 9000, freeCancelUntil: freeCancelUntil,
                  lateCancelCents: 0, cancelState: cancelState, cancelWindowHours: cancelWindowHours, terms: nil)
    }

    @Test func inviteHeadNamesCoachKindAndPrice() {
        #expect(BookingInviteLines.inviteLine(coach: "Alex Rivera", who: "you", kind: "private", priceCents: 9000) == "Alex invited you to this private lesson · $90.")
        #expect(BookingInviteLines.inviteLine(coach: "Alex Rivera", who: "Noah", kind: "group", priceCents: 6000) == "Alex invited Noah to this group lesson · $60.")
        #expect(BookingInviteLines.kindNoun("semi_private") == "group lesson")
        #expect(BookingInviteLines.kindNoun("hitting") == "hitting session")
        #expect(BookingInviteLines.kindNoun("camp") == "camp")
        #expect(BookingInviteLines.kindNoun("tournament") == "tournament")
    }

    @Test func freeLineFollowsTheQuote() {
        let zone = "America/Los_Angeles"
        let iso = ISO8601DateFormatter()
        let now = iso.date(from: "2026-12-01T10:00:00-08:00")!
        #expect(BookingInviteLines.freeLine(quote: quote(cancelState: "too_late"), series: false, timeZone: zone, now: now) == "It's less than 24 hours away, so it can't be cancelled for free.")
        #expect(BookingInviteLines.freeLine(quote: quote(cancelState: "too_late", cancelWindowHours: 48), series: false, timeZone: zone, now: now) == "It's less than 2 days away, so it can't be cancelled for free.")
        #expect(BookingInviteLines.freeLine(quote: quote(cancelState: "no_fee"), series: false, timeZone: zone, now: now) == "Free to cancel.")
        let free = iso.date(from: "2026-12-02T19:00:00-08:00")!
        #expect(BookingInviteLines.freeLine(quote: quote(cancelState: "ok", freeCancelUntil: free), series: false, timeZone: zone, now: now) == "Free to cancel until Wed 7 PM.")
        #expect(BookingInviteLines.freeLine(quote: quote(cancelState: "ok"), series: false, timeZone: zone, now: now) == nil)
    }

    @Test func answerLineEndsWithAPeriod() {
        let zone = "America/Los_Angeles"
        let iso = ISO8601DateFormatter()
        #expect(BookingInviteLines.answerLine(date: iso.date(from: "2026-12-03T19:00:00-08:00")!, timeZone: zone, now: iso.date(from: "2026-11-30T10:00:00-08:00")!) == "Answer by Thu, Dec 3 at 7 PM.")
    }

    @Test func regRowListsTheDaysThatAreOn() {
        let zone = "America/Los_Angeles"
        let iso = ISO8601DateFormatter()
        func day(_ id: String, _ start: String, status: String = "active") -> EventDayView {
            EventDayView(id: id, date: "", startsAt: iso.date(from: start)!, endsAt: iso.date(from: start)!, status: status,
                         cancelReason: nil, seatsTaken: 0, canCancel: false, plan: nil, planSkills: nil, planNote: nil,
                         movedByCoach: nil, movedFrom: nil, sessionLabel: nil)
        }
        let days = [day("d1", "2026-12-21T09:00:00-08:00"), day("d2", "2026-12-22T09:00:00-08:00", status: "cancelled"), day("d3", "2026-12-23T09:00:00-08:00")]
        #expect(CampWholeCancel.regDaysLabel(optionLabel: "All 3 days", dayIds: ["d1", "d2", "d3"], days: days, timeZone: zone) == "Dec 21 and Dec 23")
        #expect(CampWholeCancel.regDaysLabel(optionLabel: "All 3 days", dayIds: ["d1", "d2", "d3"],
                                             days: [day("d1", "2026-12-21T09:00:00-08:00"), day("d2", "2026-12-22T09:00:00-08:00"), day("d3", "2026-12-23T09:00:00-08:00")], timeZone: zone) == "All 3 days")
        #expect(CampWholeCancel.regDaysLabel(optionLabel: "Winter camp", dayIds: ["d1", "d2", "d3"], days: days, timeZone: zone) == "Winter camp")
    }
}
