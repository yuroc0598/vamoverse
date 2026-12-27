import Foundation
import Testing
@testable import VamoKit

struct WeeklyPayOptionsTests {
    private func data(_ file: String) throws -> Data {
        try #require(FixtureTests.fixtures.first { $0.file == file }, "missing \(file)").data
    }

    @Test func seriesListCarriesNoPayOptions() throws {
        let series = try FixtureTests.decode(try data("series.get.weekly.json"), as: SeriesView.self)
        #expect(series.sessions.count == 4)
        #expect(series.sessions.allSatisfy { $0.payOptions == nil })
        #expect(SeriesBooking.weeklyPayOptions(pickedPage: nil).isEmpty)
    }

    @Test func pickedPageCarriesAllFourWays() throws {
        let page = try FixtureTests.decode(try data("sessions.view.weekly-pay.json"), as: SessionPage.self)
        let options = SeriesBooking.weeklyPayOptions(pickedPage: page)
        #expect(options.map(\.method) == ["card", "venmo", "zelle", "cash"])
        #expect(SeriesBooking.weeklySuggestedMethod(pickedPage: page) == "venmo")
        #expect(SeriesBooking.weeklySuggestedMethod(pickedPage: nil) == nil)
    }

    @Test func bookStaysOffUntilThePageIsThere() {
        #expect(SeriesBooking.weeklyBookDisabled(pending: false, pageLoaded: false, visitor: false, playersEmpty: false, needsChoice: false, hasIneligible: false))
        #expect(SeriesBooking.weeklyBookDisabled(pending: false, pageLoaded: false, visitor: true, playersEmpty: true, needsChoice: false, hasIneligible: false))
        #expect(SeriesBooking.weeklyBookDisabled(pending: false, pageLoaded: true, visitor: false, playersEmpty: false, needsChoice: true, hasIneligible: false))
        #expect(!SeriesBooking.weeklyBookDisabled(pending: false, pageLoaded: true, visitor: false, playersEmpty: false, needsChoice: false, hasIneligible: false))
        #expect(!SeriesBooking.weeklyBookDisabled(pending: false, pageLoaded: true, visitor: true, playersEmpty: true, needsChoice: false, hasIneligible: false))
        #expect(SeriesBooking.weeklyBookDisabled(pending: true, pageLoaded: true, visitor: false, playersEmpty: false, needsChoice: false, hasIneligible: false))
        #expect(SeriesBooking.weeklyBookDisabled(pending: false, pageLoaded: true, visitor: false, playersEmpty: true, needsChoice: false, hasIneligible: false))
    }
}
