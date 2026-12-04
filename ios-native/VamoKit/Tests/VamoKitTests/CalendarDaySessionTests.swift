import Foundation
import Testing
@testable import VamoKit

struct CalendarDaySessionTests {
    private typealias D = CalendarTestData
    private let date = "2026-12-07"
    private let scope = CalendarScope(userId: "usr_alex", signInGeneration: 3, providerKey: "prov_1", date: "2026-12-07", view: .day)
    private let later = CalendarScope(userId: "usr_alex", signInGeneration: 4, providerKey: "prov_1", date: "2026-12-07", view: .day)
    private let network = APIError(code: "network", message: "offline", status: 0)

    private func loaded(items: [CalendarItem]? = nil, blocks: [CalendarBlock]? = [], includeDay: Bool = true) throws -> CalendarDaySession {
        var session = CalendarDaySession()
        let issued = session.begin(scope: scope)
        let ticket = try #require(issued)
        let shown = try items ?? [D.item("a", D.at(date, 10), D.at(date, 11))]
        let applied = session.apply(try D.days(date, items: shown, blocks: blocks, includeDay: includeDay), ticket: ticket, current: scope, cancelled: false)
        #expect(applied)
        return session
    }

    @Test func aViewerlessScopeCannotBeginAndTheFirstReadIsLoadingNotEmpty() throws {
        var session = CalendarDaySession()
        let signedOut = CalendarScope(userId: nil, signInGeneration: 3, providerKey: "prov_1", date: date, view: .day)
        let refused = session.begin(scope: signedOut)
        #expect(refused == nil && session.load == .notLoaded && session.scope == nil)
        let ticket = session.begin(scope: scope)
        #expect(ticket != nil && session.load == .loading && session.items == .loading && session.busy == .loading && session.layout() == nil)
        #expect(!session.items.isKnownEmpty && !session.busy.isKnownEmpty)
    }

    @Test func aSuccessfulReadKnowsItemsAndBusySeparatelyAndBuildsTheLayoutFromThem() throws {
        let blocks = [try D.block("blk_1", D.at(date, 16), D.at(date, 17), note: "Dentist")]
        let session = try loaded(blocks: blocks)
        #expect(session.load == .ready && session.timeZoneId == D.zoneId && session.items.knownValue?.count == 1 && session.busy.knownValue?.count == 1 && !session.isStale)
        let layoutIssued = session.layout()
        let layout = try #require(layoutIssued)
        #expect(layout.busyKnown && layout.entries.map(\.sourceId) == ["a", "blk_1"] && layout.entries.last?.visibleLabel == "Busy")
    }

    @Test func missingBusyIsUnknownNotEmptyWhileAnEmptyBusyListIsKnownEmpty() throws {
        let unknown = try loaded(blocks: nil)
        #expect(unknown.busy == .unknown && !unknown.busy.isKnownEmpty && unknown.items.knownValue != nil)
        let layout = try #require(unknown.layout())
        #expect(!layout.busyKnown)
        let empty = try loaded(blocks: [])
        #expect(empty.busy.isKnownEmpty && empty.busy.knownValue?.isEmpty == true)
        let none = try loaded(items: [], blocks: [])
        #expect(none.items.isKnownEmpty && none.layout()?.entries.isEmpty == true)
    }

    @Test func aResponseWithoutTheRequestedDayIsUnknownNeverEmptyAndHasNoLayout() throws {
        let session = try loaded(includeDay: false)
        #expect(session.load == .ready && session.items == .unknown && session.busy == .unknown)
        #expect(!session.items.isKnownEmpty && session.layout() == nil)
    }

    @Test func staleSupersededCancelledAndChangedScopeResultsNeverApply() throws {
        var session = CalendarDaySession()
        let firstIssued = session.begin(scope: scope)
        let first = try #require(firstIssued)
        let secondIssued = session.begin(scope: scope)
        let second = try #require(secondIssued)
        let response = try D.days(date, items: [try D.item("a", D.at(date, 10), D.at(date, 11))], blocks: [])
        let old = session.apply(response, ticket: first, current: scope, cancelled: false)
        let oldFail = session.fail(network, ticket: first, current: scope, cancelled: false)
        let cancelled = session.apply(response, ticket: second, current: scope, cancelled: true)
        let moved = session.apply(response, ticket: second, current: later, cancelled: false)
        #expect(!old && !oldFail && !cancelled && !moved && session.load == .loading && session.items == .loading)
        let current = session.apply(response, ticket: second, current: scope, cancelled: false)
        #expect(current && session.load == .ready)
        let lateAfter = session.apply(response, ticket: first, current: scope, cancelled: false)
        #expect(!lateAfter)
    }

    @Test func aFailedRefreshKeepsTheLastKnownLayerMarkedStaleAndAFailedFirstReadHasNothingToShow() throws {
        var session = try loaded(blocks: [try D.block("blk_1", D.at(date, 16), D.at(date, 17))])
        let beforeIssued = session.layout()
        let before = try #require(beforeIssued)
        let refreshIssued = session.begin(scope: scope)
        let refresh = try #require(refreshIssued)
        #expect(session.load == .ready && session.items.knownValue != nil)
        let failed = session.fail(network, ticket: refresh, current: scope, cancelled: false)
        #expect(failed && session.load == .failed(network) && session.isStale && session.items.knownValue == nil && !session.items.isKnownEmpty && !session.busy.isKnownEmpty)
        #expect(session.items.displayValue?.count == 1 && session.busy.displayValue?.count == 1)
        #expect(session.layout() == before)
        let againIssued = session.begin(scope: scope)
        let again = try #require(againIssued)
        let fresh = session.apply(try D.days(date, items: [], blocks: []), ticket: again, current: scope, cancelled: false)
        #expect(fresh && session.load == .ready && !session.isStale && session.items.isKnownEmpty)

        var first = CalendarDaySession()
        let ticketIssued = first.begin(scope: scope)
        let ticket = try #require(ticketIssued)
        let failedFirst = first.fail(network, ticket: ticket, current: scope, cancelled: false)
        #expect(failedFirst && first.items == .failed(network, lastKnown: nil) && !first.isStale && first.layout() == nil && !first.items.isKnownEmpty)
    }

    @Test func aChangedScopeClearsTheSessionAndABeginForAnotherScopeStartsFresh() throws {
        var session = try loaded()
        session.scopeChanged(current: scope)
        #expect(session.items.knownValue != nil)
        session.scopeChanged(current: later)
        #expect(session == CalendarDaySession() && session.load == .notLoaded && session.layout() == nil)
        var other = try loaded()
        let nextDay = CalendarScope(userId: "usr_alex", signInGeneration: 3, providerKey: "prov_1", date: "2026-12-08", view: .day)
        let ticket = other.begin(scope: nextDay)
        #expect(ticket != nil && other.load == .loading && other.items == .loading && other.layout() == nil)
    }

    @Test func theLayerStateNeverTreatsLoadingUnknownOrFailureAsKnownEmpty() {
        let states: [CalendarLayerState<[Int]>] = [.loading, .unknown, .failed(network, lastKnown: []), .failed(network, lastKnown: nil)]
        for state in states { #expect(!state.isKnownEmpty && state.knownValue == nil) }
        let empty: CalendarLayerState<[Int]> = .known([])
        #expect(empty.isKnownEmpty && empty.displayValue == [] && !empty.isStale)
        let stale: CalendarLayerState<[Int]> = .failed(network, lastKnown: [1])
        #expect(stale.isStale && stale.displayValue == [1])
    }

    @Test(.enabled(if: ProcessInfo.processInfo.environment["VK_APP_SOURCES"] != nil))
    func noScreenReadsTheFoundationSoNothingChangesOnScreenAndTheCurrentCalendarStaysRouted() throws {
        let root = try #require(ProcessInfo.processInfo.environment["VK_APP_SOURCES"])
        let names = try FileManager.default.contentsOfDirectory(atPath: root).filter { $0.hasSuffix(".swift") }
        #expect(!names.isEmpty)
        for name in names {
            let source = try String(contentsOfFile: root + "/" + name, encoding: .utf8)
            for forbidden in ["DayGridLayout", "GridSelection", "CalendarDaySession", "CalendarScope", "AnchoredMenu", "GridFocus", "GridCopy"] {
                #expect(!source.contains(forbidden), "\(name) \(forbidden)")
            }
        }
    }
}
