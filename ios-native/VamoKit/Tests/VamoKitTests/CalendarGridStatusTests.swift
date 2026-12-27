import Foundation
import Testing
@testable import VamoKit

struct CalendarGridStatusTests {
    static let appSources: URL? = {
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { directory.deleteLastPathComponent() }
        let candidate = directory.appendingPathComponent("Vamoverse", isDirectory: true)
        return FileManager.default.fileExists(atPath: candidate.appendingPathComponent("CalendarDayGrid.swift").path) ? candidate : nil
    }()

    private static func source(_ name: String) -> String {
        guard let root = appSources else { return "" }
        return (try? String(contentsOf: root.appendingPathComponent(name), encoding: .utf8)) ?? ""
    }

    private static func section(of text: String, from start: String, to end: String) -> String {
        guard let from = text.range(of: start), let to = text.range(of: end, range: from.upperBound..<text.endIndex) else { return "" }
        return String(text[from.lowerBound..<to.lowerBound])
    }

    private static func kitSource(_ name: String) -> String {
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<2 { directory.deleteLastPathComponent() }
        let url = directory.deletingLastPathComponent().appendingPathComponent("Sources/VamoKit/\(name)")
        return (try? String(contentsOf: url, encoding: .utf8)) ?? ""
    }

    private static let error = APIError(code: "x", message: "m", status: 500)

    private func status(_ availability: CalendarLayerState<Int>, _ calendar: CalendarLayerState<Int>) -> CalendarGridStatus {
        CalendarGridStatus.of(availability: availability, calendar: calendar)
    }

    @Test func firstLoadIsLoadingAndNeverEmptyOrFresh() {
        #expect(status(.loading, .loading) == .loading)
        #expect(status(.known(1), .loading) == .loading && status(.loading, .known(1)) == .loading)
        #expect(!CalendarGridStatus.loading.showsContent && !CalendarGridStatus.loading.showsRetry && CalendarGridStatus.loading.line == "Loading calendar…")
    }

    @Test func aReadFailureWithoutAUsableResultIsFailedWithRetryAndNoGrid() {
        let failed = CalendarLayerState<Int>.failed(Self.error, lastKnown: nil)
        #expect(status(failed, failed) == .failed && status(.known(1), failed) == .failed && status(.loading, failed) == .failed)
        #expect(status(.unknown, .unknown) == .failed && status(.known(1), .unknown) == .failed)
        #expect(CalendarGridStatus.failed.showsRetry && !CalendarGridStatus.failed.showsContent && CalendarGridStatus.failed.line == "Couldn’t load the calendar.")
    }

    @Test func aFailedAvailabilityWithAFreshCalendarShowsOnlyTheScheduleReadOnlyWithRetry() {
        let failed = CalendarLayerState<Int>.failed(Self.error, lastKnown: nil)
        #expect(status(failed, .known(1)) == .availabilityFailed && status(.unknown, .known(1)) == .availabilityFailed)
        #expect(CalendarGridStatus.availabilityFailed.showsRetry && CalendarGridStatus.availabilityFailed.showsContent && CalendarGridStatus.availabilityFailed.line == "Couldn’t load availability.")
        #expect(status(failed, .loading) == .loading)
        #expect(status(failed, .failed(Self.error, lastKnown: 1)) == .failed)
    }

    @Test func aRetainedResultAfterAFailedRefreshIsStaleAndReadOnlyWithRetry() {
        #expect(status(.failed(Self.error, lastKnown: 1), .known(1)) == .stale)
        #expect(status(.known(1), .failed(Self.error, lastKnown: 1)) == .stale)
        #expect(status(.failed(Self.error, lastKnown: 1), .failed(Self.error, lastKnown: 1)) == .stale)
        #expect(CalendarGridStatus.stale.showsRetry && CalendarGridStatus.stale.showsContent && CalendarGridStatus.stale.line == "Couldn’t refresh the calendar. Showing the last loaded schedule.")
    }

    @Test func aSuccessfulRetryClearsTheStatusAndASecondFailureBringsItBack() {
        #expect(status(.known(2), .known(2)) == .fresh && CalendarGridStatus.fresh.line == nil && !CalendarGridStatus.fresh.showsRetry && CalendarGridStatus.fresh.showsContent)
        #expect(status(.failed(Self.error, lastKnown: 2), .known(2)) == .stale)
        #expect(status(.known(3), .known(3)) == .fresh)
        #expect(status(.failed(Self.error, lastKnown: 3), .known(3)) == .stale)
    }

    @Test func theCopyIsExactlyTheApprovedLines() {
        #expect(CalendarGridCopy.loading == "Loading calendar…" && CalendarGridCopy.couldntLoad == "Couldn’t load the calendar.")
        #expect(CalendarGridCopy.couldntRefresh == "Couldn’t refresh the calendar. Showing the last loaded schedule." && CalendarGridCopy.couldntLoadAvailability == "Couldn’t load availability." && CalendarGridCopy.retry == "Retry")
    }

    @Test func theModelsOwnStatesDriveTheStatusAndAScopeChangeOrALateResponseNeverReusesAnotherScopesResult() throws {
        var model = CalendarModel()
        #expect(CalendarGridStatus.of(availability: model.availability, calendar: model.calendar) == .loading)
        let scope = CalendarScope(userId: "u1", signInGeneration: 1, providerKey: "p1", date: "2026-12-06", view: .day)
        let began = model.begin(scope: scope, role: nil)
        let ticket = try #require(began)
        let failedHere = model.failCalendar(Self.error, ticket: ticket, current: scope, cancelled: false)
        #expect(failedHere)
        #expect(CalendarGridStatus.of(availability: model.availability, calendar: model.calendar) == .failed)
        let other = CalendarScope(userId: "u2", signInGeneration: 2, providerKey: "p1", date: "2026-12-06", view: .day)
        let failedElsewhere = model.failCalendar(Self.error, ticket: ticket, current: other, cancelled: false)
        #expect(!failedElsewhere)
        model.scopeChanged(current: other)
        #expect(CalendarGridStatus.of(availability: model.availability, calendar: model.calendar) == .loading)
    }

    @Test(.enabled(if: CalendarGridStatusTests.appSources != nil)) func theGridShowsOneStatusUnderTheDateControlsAndRetriesOnceThroughTheExistingLoadWithoutAWrite() {
        let grid = Self.source("CalendarDayGrid.swift")
        let screen = Self.section(of: grid, from: "struct CalendarDayGridScreen: View {", to: "    private func fetch(")
        #expect(screen.contains("VStack(spacing: 0) {\n            EPGreenRegion(content: {"))
        #expect(screen.contains("VStack(alignment: .leading, spacing: 6)"))
        #expect(screen.contains("if !secondaryCollapsed || status.showsRetry {\n                        statusBar"))
        #expect(screen.contains("}, bottomPadding: view == .day ? 4 : 11)"))
        #expect(screen.contains("private var status: CalendarGridStatus { CalendarGridStatus.of(availability: model.availability, calendar: model.calendar) }"))
        #expect(screen.contains("if status.showsContent {\n            Group { if view == .week { weekContent } else { dayContent } }") && screen.contains("} else {\n            Spacer(minLength: 0)\n        }"))
        #expect(screen.contains("Button(CalendarGridCopy.retry) { retry() }") && screen.contains(".disabled(retrying)") && screen.contains(".frame(minWidth: 44, minHeight: 44)") && screen.contains("if status.showsRetry {"))
        let retry = Self.section(of: screen, from: "    private func retry() {", to: "    @ViewBuilder\n    private var dayContent")
        #expect(retry.contains("guard !retrying else { return }\n        retrying = true\n        Task {\n            await load()\n            retrying = false\n        }"))
        for token in ["availabilityAdd", "availabilityEdit", "availabilityRemove", "availabilityBlock", "submit(", "Timer", "sleep"] { #expect(!retry.contains(token), "\(token)") }
        #expect(!grid.contains("Timer") && !grid.contains("Task.sleep"))
    }

    @Test(.enabled(if: CalendarGridStatusTests.appSources != nil)) func theExistingStaleGatesStillKeepEveryWriteAndOpenFormDisabledWhileEitherReadIsStale() {
        let model = Self.kitSource("CalendarModel.swift")
        #expect(model.contains("public var isStale: Bool { availability.isStale || calendar.isStale || needsReconcile }"))
        #expect(model.contains("if stale { return .stale }") && model.contains("if stale { return .hidden(.stale) }"))
        #expect(model.contains("let stale = isStale\n        let coverage = DayCoverage(booked: stale ? .stale : .complete, busy: stale ? .stale : .complete)"))
        #expect(Self.kitSource("CalendarWriteSession.swift").contains("let revision = model.revision, revision == form.targeting.revision, !model.isStale,"))
        #expect(Self.kitSource("CalendarForm.swift").contains("guard let layout, !layout.isStale, let revision = layout.revision"))
    }
}
