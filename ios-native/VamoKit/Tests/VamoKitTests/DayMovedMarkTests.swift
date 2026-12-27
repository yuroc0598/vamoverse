import Foundation
import Testing
@testable import VamoKit

struct DayMovedMarkTests {
    @Test func movedMarksDecode() throws {
        let day = try VamoJSON.decoder().decode(EventDayView.self, from: Data("""
            {"id":"d1","date":"2026-12-23","startsAt":"2026-12-23T09:00:00-08:00","endsAt":"2026-12-23T15:00:00-08:00",
             "status":"scheduled","cancelReason":null,"seatsTaken":6,"canCancel":true,"plan":null,"planSkills":null,"planNote":null,
             "movedByCoach":true,
             "movedFrom":{"startsAt":"2026-12-21T09:00:00-08:00","endsAt":"2026-12-21T15:00:00-08:00","place":"Fremont"},
             "sessionLabel":"3 PM"}
            """.utf8))
        #expect(day.movedByCoach == true)
        #expect(day.movedFrom?.place == "Fremont")
        #expect(day.sessionLabel == "3 PM")
    }

    @Test func oldDaysWithoutMarksStillDecode() throws {
        let day = try VamoJSON.decoder().decode(EventDayView.self, from: Data("""
            {"id":"d1","date":"2026-12-23","startsAt":"2026-12-23T09:00:00-08:00","endsAt":"2026-12-23T15:00:00-08:00",
             "status":"scheduled","cancelReason":null,"seatsTaken":6,"canCancel":true,"plan":null,"planSkills":null,"planNote":null}
            """.utf8))
        #expect(day.movedByCoach == nil)
        #expect(day.movedFrom == nil)
        #expect(day.sessionLabel == nil)
    }

    @Test func cancelledLineMatchesTheWeb() throws {
        func day(_ reason: String?) throws -> EventDayView {
            try VamoJSON.decoder().decode(EventDayView.self, from: Data("""
                {"id":"d1","date":"2026-12-23","startsAt":"2026-12-23T09:00:00-08:00","endsAt":"2026-12-23T15:00:00-08:00",
                 "status":"cancelled","cancelReason":\(reason.map { "\"\($0)\"" } ?? "null"),"seatsTaken":6,"canCancel":false,"plan":null,"planSkills":null,"planNote":null}
                """.utf8))
        }
        #expect(try day("Rain").cancelledLine == "Cancelled because of rain.")
        #expect(try day("Rain. Courts closed").cancelledLine == "Cancelled because of rain. Courts closed.")
        #expect(try day(nil).cancelledLine == nil)
    }
}
