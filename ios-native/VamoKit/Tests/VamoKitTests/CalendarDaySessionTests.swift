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
    func theFoundationIsReferencedOnlyByTheFlaggedGridScreenAndTheOneMountIsBehindTheDefaultOffFlag() throws {
        let root = try #require(ProcessInfo.processInfo.environment["VK_APP_SOURCES"])
        let names = try FileManager.default.contentsOfDirectory(atPath: root).filter { $0.hasSuffix(".swift") }
        #expect(!names.isEmpty)
        let allowed: Set<String> = ["CalendarDayGrid.swift"]
        for name in names where !allowed.contains(name) {
            let source = try String(contentsOfFile: root + "/" + name, encoding: .utf8)
            for forbidden in ["DayGridLayout", "GridSelection", "CalendarDaySession", "CalendarScope", "AnchoredMenu", "GridFocus", "GridCopy", "AvailabilityRead", "CalendarDayModel"] {
                #expect(!source.contains(forbidden), "\(name) \(forbidden)")
            }
        }
        let coach = try String(contentsOfFile: root + "/CoachCalendar.swift", encoding: .utf8)
        let mounts = coach.components(separatedBy: "CalendarDayGridScreen(").count - 1
        #expect(mounts <= 1)
        if mounts == 1 {
            let lines = coach.components(separatedBy: "\n")
            let index = try #require(lines.firstIndex { $0.contains("CalendarDayGridScreen(") })
            let guardLine = lines[..<index].last { $0.contains("if ") || $0.contains("else if") } ?? ""
            #expect(guardLine.contains("CalendarGridFlag.enabled"))
            let grid = try String(contentsOfFile: root + "/CalendarDayGrid.swift", encoding: .utf8)
            #expect(grid.contains("static var enabled: Bool { UserDefaults.standard.bool(forKey: key) }"))
        }
    }

    private func bounds(_ date: String, zone: String = CalendarTestData.zoneId) throws -> DayBounds {
        let layout = try #require(DayGridLayout.make(date: date, timeZoneId: zone, items: [], blocks: []))
        return DayBounds(start: layout.dayStart, end: layout.dayEnd)
    }

    @Test func theGridRendersOnlyWhenTheComputedProviderDayBoundsEqualTheAdvertisedUtcBoundsExactly() throws {
        let session = try loaded()
        let exact = try bounds(date)
        guard case .layout(let layout, let coverage) = session.render(advertised: exact) else { Issue.record("expected a grid"); return }
        #expect(layout.dayStart == exact.start && layout.dayEnd == exact.end && coverage.isComplete)
        let viewerZone = try bounds(date, zone: "Asia/Tokyo")
        let other = session.render(advertised: viewerZone)
        #expect(other == .useList(.boundsMismatch(advertised: viewerZone, computed: exact)))
        let oneSecondOff = DayBounds(start: exact.start.addingTimeInterval(1), end: exact.end)
        let shortDay = DayBounds(start: exact.start, end: exact.end.addingTimeInterval(-3600))
        let wrongDate = try bounds("2026-12-08")
        for wrong in [oneSecondOff, shortDay, wrongDate] {
            #expect(session.render(advertised: wrong) == .useList(.boundsMismatch(advertised: wrong, computed: exact)))
        }
        #expect(session.render(advertised: nil) == .useList(.boundsNotAdvertised))
    }

    @Test func daylightSavingDaysCompareByTheirTrueElapsedBoundsNotAFixedTwentyFourHours() throws {
        for (day, hours) in [("2026-03-08", 23), ("2026-11-01", 25), ("2026-12-07", 24)] {
            let advertised = try bounds(day)
            #expect(advertised.end.timeIntervalSince(advertised.start) == TimeInterval(hours * 3600), "\(day)")
            var session = CalendarDaySession()
            let dayScope = CalendarScope(userId: "usr_alex", signInGeneration: 3, providerKey: "prov_1", date: day, view: .day)
            let issued = session.begin(scope: dayScope)
            let ticket = try #require(issued)
            let applied = session.apply(try D.days(day, items: [], blocks: []), ticket: ticket, current: dayScope, cancelled: false)
            #expect(applied)
            guard case .layout(let layout, _) = session.render(advertised: advertised) else { Issue.record("expected a grid for \(day)"); return }
            #expect(layout.dayLengthMinutes == hours * 60, "\(day)")
            let fixed = DayBounds(start: advertised.start, end: advertised.start.addingTimeInterval(24 * 3600))
            if hours != 24 { #expect(session.render(advertised: fixed) != .layout(layout, coverage: session.coverage), "\(day)") }
        }
    }

    @Test func bookedAndBusyCoverageIsExposedSeparatelySoAMissingOrPartialDayNeverLooksCompleteOrEmpty() throws {
        let complete = try loaded()
        #expect(complete.coverage == DayCoverage(booked: .complete, busy: .complete) && complete.coverage.isComplete)
        let noBusy = try loaded(blocks: nil)
        #expect(noBusy.coverage == DayCoverage(booked: .complete, busy: .unknown) && !noBusy.coverage.isComplete)
        let exact = try bounds(date)
        guard case .layout(_, let partial) = noBusy.render(advertised: exact) else { Issue.record("expected a grid"); return }
        #expect(partial.busy == .unknown && !partial.isComplete)
        var failing = try loaded()
        let refreshIssued = failing.begin(scope: scope)
        let refresh = try #require(refreshIssued)
        let failed = failing.fail(network, ticket: refresh, current: scope, cancelled: false)
        #expect(failed && failing.coverage == DayCoverage(booked: .stale, busy: .stale) && !failing.coverage.isComplete)
        var first = CalendarDaySession()
        #expect(first.coverage == DayCoverage(booked: .loading, busy: .loading))
        let firstIssued = first.begin(scope: scope)
        let firstTicket = try #require(firstIssued)
        let firstFailed = first.fail(network, ticket: firstTicket, current: scope, cancelled: false)
        #expect(firstFailed && first.coverage == DayCoverage(booked: .unknown, busy: .unknown))
        let missing = try loaded(includeDay: false)
        #expect(missing.coverage == DayCoverage(booked: .unknown, busy: .unknown))
    }

    @Test func anUnloadedUnknownFailedOrUnreadableReadUsesTheListAndNeverRendersAnEmptyGrid() throws {
        let exact = try bounds(date)
        let fresh = CalendarDaySession()
        #expect(fresh.render(advertised: exact) == .useList(.notLoaded))
        var loading = CalendarDaySession()
        let loadingTicket = loading.begin(scope: scope)
        #expect(loadingTicket != nil && loading.render(advertised: exact) == .useList(.notLoaded))
        let missingDay = try loaded(includeDay: false)
        #expect(missingDay.render(advertised: exact) == .useList(.unknown))
        var failedFirst = CalendarDaySession()
        let firstIssued = failedFirst.begin(scope: scope)
        let first = try #require(firstIssued)
        let failed = failedFirst.fail(network, ticket: first, current: scope, cancelled: false)
        #expect(failed && failedFirst.render(advertised: exact) == .useList(.unknown))
        var stale = try loaded()
        let refreshIssued = stale.begin(scope: scope)
        let refresh = try #require(refreshIssued)
        let staleFailed = stale.fail(network, ticket: refresh, current: scope, cancelled: false)
        guard case .layout(let kept, let coverage) = stale.render(advertised: exact) else { Issue.record("expected the last known grid"); return }
        #expect(staleFailed && stale.isStale && kept.entries.count == 1 && coverage.booked == .stale && !coverage.isComplete)
        var badZone = CalendarDaySession()
        let zoneIssued = badZone.begin(scope: scope)
        let zoneTicket = try #require(zoneIssued)
        let zoneApplied = badZone.apply(try D.days(date, items: [], blocks: [], timezone: "Not/AZone"), ticket: zoneTicket, current: scope, cancelled: false)
        #expect(zoneApplied && badZone.render(advertised: exact) == .useList(.unreadable))
    }

    private func apply(_ response: CalendarDays, on day: String? = nil) throws -> CalendarDaySession {
        var session = CalendarDaySession()
        let dayScope = CalendarScope(userId: "usr_alex", signInGeneration: 3, providerKey: "prov_1", date: day ?? date, view: .day)
        let issued = session.begin(scope: dayScope)
        let ticket = try #require(issued)
        let applied = session.apply(response, ticket: ticket, current: dayScope, cancelled: false)
        #expect(applied)
        return session
    }

    private func frameBounds(_ day: String? = nil, zone: String = CalendarTestData.zoneId) throws -> DayBounds {
        let frame = try #require(DayFrame.make(date: day ?? date, timeZoneId: zone))
        return DayBounds(start: frame.start, end: frame.end)
    }

    @Test func aLayerWhollyOutsideTheDayFallsBackToTheListAndASomeOutsideLayerIsPartialNeverCompleteForBookedAndBusySeparately() throws {
        let exact = try frameBounds()
        let inside = try D.item("in", D.at(date, 10), D.at(date, 11))
        let stray = try D.item("stray", D.at("2026-12-09", 10), D.at("2026-12-09", 11))
        let busyInside = try D.block("blk_in", D.at(date, 12), D.at(date, 13))
        let busyStray = try D.block("blk_stray", D.at("2026-12-09", 12), D.at("2026-12-09", 13))
        let cases: [(String, [CalendarItem], [CalendarBlock], LayerFit.Status, LayerFit.Status)] = [
            ("all booked outside", [stray], [busyInside], .mismatch, .ok),
            ("some booked outside", [inside, stray], [busyInside], .partial, .ok),
            ("all busy outside", [inside], [busyStray], .ok, .mismatch),
            ("some busy outside", [inside], [busyInside, busyStray], .ok, .partial),
            ("both wholly outside", [stray], [busyStray], .mismatch, .mismatch),
            ("booked partial and busy mismatch", [inside, stray], [busyStray], .partial, .mismatch),
        ]
        for (label, items, blocks, booked, busy) in cases {
            let session = try apply(try D.days(date, items: items, blocks: blocks))
            #expect(session.render(advertised: exact) == .useList(.layerFit(booked: booked, busy: busy)), "\(label)")
            #expect(!session.mayShowAvailable(advertised: exact), "\(label)")
        }
        let clean = try apply(try D.days(date, items: [inside], blocks: [busyInside]))
        guard case .layout(_, let coverage) = clean.render(advertised: exact) else { Issue.record("expected a grid"); return }
        #expect(coverage.isComplete && clean.mayShowAvailable(advertised: exact))
    }

    @Test func reversedZeroLengthOrNonsenseSpansMakeTheLayerInvalidSoTheListIsKept() throws {
        let exact = try frameBounds()
        let good = try D.item("good", D.at(date, 10), D.at(date, 11))
        let reversed = try D.item("reversed", D.at(date, 12), D.at(date, 11))
        let zero = try D.item("zero", D.at(date, 13), D.at(date, 13))
        let busyReversed = try D.block("blk_rev", D.at(date, 15), D.at(date, 14))
        let busyGood = try D.block("blk_good", D.at(date, 16), D.at(date, 17))
        let bookedBad = try apply(try D.days(date, items: [good, reversed], blocks: [busyGood]))
        #expect(bookedBad.render(advertised: exact) == .useList(.layerFit(booked: .invalid, busy: .ok)))
        let zeroBad = try apply(try D.days(date, items: [good, zero], blocks: [busyGood]))
        #expect(zeroBad.render(advertised: exact) == .useList(.layerFit(booked: .invalid, busy: .ok)))
        let busyBad = try apply(try D.days(date, items: [good], blocks: [busyReversed]))
        #expect(busyBad.render(advertised: exact) == .useList(.layerFit(booked: .ok, busy: .invalid)))
        for session in [bookedBad, zeroBad, busyBad] { #expect(!session.mayShowAvailable(advertised: exact)) }
    }

    @Test func genuineMidnightOverlapsStillClipAndRenderACompleteGrid() throws {
        let exact = try frameBounds()
        let spanning = try D.item("span", D.at(date, 23), D.at("2026-12-08", 1))
        let carried = try D.item("carried", D.at("2026-12-06", 23), D.at(date, 1))
        let busySpan = try D.block("blk_span", D.at(date, 22), D.at("2026-12-08", 1))
        let session = try apply(try D.days(date, items: [spanning, carried], blocks: [busySpan]))
        guard case .layout(let layout, let coverage) = session.render(advertised: exact) else { Issue.record("expected a grid"); return }
        #expect(layout.entries.count == 3 && layout.entries.filter { $0.clippedStart || $0.clippedEnd }.count == 3 && coverage.isComplete)
        #expect(session.mayShowAvailable(advertised: exact))
    }

    @Test func aDayThatIsNotTwentyThreeToTwentyFiveWholeHoursFallsBackToTheList() throws {
        let any = DayBounds(start: Date(timeIntervalSince1970: 0), end: Date(timeIntervalSince1970: 3600))
        for (day, minutes) in [("2026-10-04", 1410), ("2026-04-05", 1470)] {
            let session = try apply(try D.days(day, items: [], blocks: [], timezone: "Australia/Lord_Howe"), on: day)
            let frame = try #require(DayFrame.make(date: day, timeZoneId: "Australia/Lord_Howe"))
            let exact = DayBounds(start: frame.start, end: frame.end)
            #expect(session.render(advertised: exact) == .useList(.unsupportedFrame(minutes: minutes)), "\(day)")
            #expect(session.render(advertised: any) == .useList(.unsupportedFrame(minutes: minutes)), "\(day)")
            #expect(session.render(advertised: nil) == .useList(.unsupportedFrame(minutes: minutes)), "\(day)")
            #expect(!session.mayShowAvailable(advertised: exact) && session.layout() == nil, "\(day)")
        }
        for day in ["2026-03-08", "2026-11-01", "2026-12-07"] {
            let session = try apply(try D.days(day, items: [], blocks: []), on: day)
            guard case .layout = session.render(advertised: try frameBounds(day)) else { Issue.record("expected a grid for \(day)"); return }
        }
    }

    @Test func theAvailableLayerIsPermittedOnlyWithExactBoundsCompleteCoverageAndAFittingFrame() throws {
        let exact = try frameBounds()
        let good = try D.item("good", D.at(date, 10), D.at(date, 11))
        let full = try apply(try D.days(date, items: [good], blocks: []))
        #expect(full.mayShowAvailable(advertised: exact))
        #expect(!full.mayShowAvailable(advertised: nil))
        #expect(!full.mayShowAvailable(advertised: try frameBounds(zone: "Asia/Tokyo")))
        #expect(!full.mayShowAvailable(advertised: DayBounds(start: exact.start, end: exact.end.addingTimeInterval(60))))
        let noBusy = try apply(try D.days(date, items: [good], blocks: nil))
        #expect(!noBusy.mayShowAvailable(advertised: exact))
        var stale = try apply(try D.days(date, items: [good], blocks: []))
        let refreshIssued = stale.begin(scope: scope)
        let refresh = try #require(refreshIssued)
        let failed = stale.fail(network, ticket: refresh, current: scope, cancelled: false)
        #expect(failed && stale.isStale && !stale.mayShowAvailable(advertised: exact))
        let missing = try apply(try D.days(date, items: [], blocks: [], includeDay: false))
        #expect(!missing.mayShowAvailable(advertised: exact))
        let fresh = CalendarDaySession()
        #expect(!fresh.mayShowAvailable(advertised: exact))
    }

    @Test func theGridDataHoldsNoBusyTitleOrNoteAnywhereInTheSessionOrTheLayout() throws {
        let note = "Dentist appointment with Dr. Okafor"
        let once = try D.block("blk_1", D.at(date, 16), D.at(date, 17), note: note)
        let weekly = try D.block("blk_2", D.at(date, 18), D.at(date, 19), note: "Therapy", weekly: true, timeText: "6 – 7 PM")
        #expect(once.title == note && once.note == note)
        let session = try apply(try D.days(date, items: [try D.item("a", D.at(date, 10), D.at(date, 11))], blocks: [once, weekly]))
        let busy = try #require(session.busy.knownValue)
        #expect(busy.map(\.id) == ["blk_1", "blk_2"] && busy.map(\.timeText) == ["4 – 5 PM", "6 – 7 PM"] && busy[1].weekly && busy[1].repeatText == "Every week")
        let labels = Set(Mirror(reflecting: busy[0]).children.compactMap(\.label))
        #expect(labels == ["id", "startsAt", "endsAt", "timeText", "weekly", "repeatText"])
        let layout = try #require(session.layout())
        let everything = [String(reflecting: session), String(reflecting: layout), String(reflecting: session.render(advertised: try frameBounds()))].joined(separator: "\n")
        for secret in [note, "Dentist", "Okafor", "Therapy", "Blocked"] { #expect(!everything.contains(secret), "\(secret)") }
        #expect(layout.entries.filter { $0.kind == .busy }.map(\.visibleLabel) == ["Busy", "Busy"])
        #expect(layout.entries.filter { $0.kind == .busy }.map(\.accessibilityLabel) == ["Busy, 4 – 5 PM", "Busy, 6 – 7 PM, Every week"])
        var stale = session
        let refreshIssued = stale.begin(scope: scope)
        let refresh = try #require(refreshIssued)
        let failed = stale.fail(network, ticket: refresh, current: scope, cancelled: false)
        #expect(failed && !String(reflecting: stale).contains("Dentist"))
    }
}
