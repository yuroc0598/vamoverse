import Foundation
import Testing
@testable import VamoKit

struct ChatTimeTests {
    private static func at(_ iso: String) -> Date { ISO8601DateFormatter().date(from: iso)! }
    private static let now = at("2026-12-04T20:00:00Z")
    private static let zone = "America/Los_Angeles"

    @Test func theChatListRecencyMatchesTheWebRule() {
        let cases: [(String, String)] = [
            ("2026-12-04T20:37:00Z", "12:37 PM"),
            ("2026-12-05T01:00:00Z", "5:00 PM"),
            ("2026-12-04T08:05:00Z", "12:05 AM"),
            ("2026-12-04T08:00:00Z", "12:00 AM"),
            ("2026-12-04T07:59:00Z", "Thu 11:59 PM"),
            ("2026-12-03T04:05:00Z", "Wed 8:05 PM"),
            ("2026-12-03T18:30:00Z", "Thu 10:30 AM"),
            ("2026-11-28T18:30:00Z", "Sat 10:30 AM"),
            ("2026-11-27T18:30:00Z", "Nov 27"),
            ("2026-11-20T02:00:00Z", "Nov 19"),
            ("2026-12-09T18:00:00Z", "Wed 10:00 AM"),
            ("2027-01-03T18:00:00Z", "Sun 10:00 AM"),
        ]
        for (iso, expected) in cases {
            #expect(VamoFormat.chatTime(Self.at(iso), timeZone: Self.zone, now: Self.now) == expected, "\(iso)")
        }
    }

    @Test func aDayIsCountedInTheSessionTimeZoneNotInUTC() {
        let late = Self.at("2026-12-05T06:30:00Z")
        #expect(VamoFormat.chatTime(late, timeZone: Self.zone, now: Self.at("2026-12-05T06:45:00Z")) == "10:30 PM")
        #expect(VamoFormat.chatTime(late, timeZone: Self.zone, now: Self.at("2026-12-05T20:00:00Z")) == "Thu 10:30 PM")
    }
}
