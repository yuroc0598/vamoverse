import Testing
@testable import VamoKit

struct CampDaysTextTests {
    @Test func onlyTheDaysThatAreOnAndNoneLeftOut() {
        #expect(ChatEventDates.days(["2026-12-21", "2026-12-22", "2026-12-23"]) == "Dec 21–23")
        #expect(ChatEventDates.days(["2026-12-23", "2026-12-21"]) == "Dec 21 and Dec 23")
        #expect(ChatEventDates.days(["2026-12-21"]) == "Dec 21")
        #expect(ChatEventDates.days(["2026-12-21", "2026-12-23", "2026-12-28"]) == "Dec 21, 23 and 28")
        #expect(ChatEventDates.days(["2026-11-30", "2026-12-01", "2026-12-04"]) == "Nov 30, Dec 1 and 4")
        #expect(ChatEventDates.days(["2026-12-30", "2027-01-02"]) == "Dec 30 and Jan 2, 2027")
        #expect(ChatEventDates.days(["2026-12-31", "2027-01-01"]) == "Dec 31, 2026–Jan 1, 2027")
        #expect(ChatEventDates.days([]) == nil)
    }
}
