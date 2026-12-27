import Foundation
import Testing
@testable import VamoKit

struct DayMoveShownTests {
    private func day(starts: String = "2026-12-21T17:00:00.000Z", status: String = "scheduled", move: String = "null") throws -> SessionView {
        try VamoJSON.decoder().decode(SessionView.self, from: Data("""
            {"id":"ses_day","offeringId":"off_1","providerId":"pro_1","providerSlug":"alex","providerName":"Alex Rivera",
             "kind":"camp","title":"Winter Junior Camp","audience":"juniors","startsAt":"\(starts)","endsAt":"2026-12-21T23:00:00.000Z",
             "timezone":"America/Los_Angeles","capacity":16,"priceCents":15000,"methods":["venmo"],
             "acceptsCredits":false,"status":"\(status)","seatsTaken":14,"waitlistCount":0,"cancelWindowHours":24,
             "lateCancelFeePct":0,"noShowFeePct":0,
             "eventId":"ev_camp","moveRequest":\(move),
             "actions":{"change":false,"cancel":true,"rainOut":false}}
            """.utf8))
    }

    private var before: Date { ISO8601DateFormatter().date(from: "2026-12-20T00:00:00Z")! }

    @Test func campDayShowsMoveDespiteChangeFalse() throws {
        let view = try day()
        #expect(view.actions?.change == false)
        #expect(view.dayMoveShown(now: before, canEditEvent: true))
        #expect(view.dayMoveShown(now: before, canEditEvent: nil))
    }

    @Test func campDayHidesMoveWithoutEditRights() throws {
        #expect(try !day().dayMoveShown(now: before, canEditEvent: false))
    }

    @Test func campDayHidesMoveWhenCancelledStartedOrOpen() throws {
        #expect(try !day(status: "cancelled").dayMoveShown(now: before, canEditEvent: true))
        #expect(try !day(starts: "2026-12-19T17:00:00.000Z").dayMoveShown(now: before, canEditEvent: true))
        #expect(try !day(move: MoveCardTests.example).dayMoveShown(now: before, canEditEvent: true))
    }
}
