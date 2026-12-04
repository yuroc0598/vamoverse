import Foundation
import Testing
@testable import VamoKit

struct MoneyLedgerReadTests {
    private struct Fixtures: Decodable {
        let first: MoneyLedger
        let older: MoneyLedger
        let empty: MoneyLedger
        let incomplete: MoneyLedger
    }

    private func fixtures() throws -> Fixtures {
        let url = try #require(Bundle.module.url(forResource: "money.ledger.read-states", withExtension: "json", subdirectory: "Fixtures"))
        return try VamoJSON.decoder().decode(Fixtures.self, from: Data(contentsOf: url))
    }

    @Test func onlyACompleteSuccessfulReadCanBeEmpty() throws {
        let fixture = try fixtures()
        var ledger = MoneyLedgerRead()
        #expect(ledger.status(.pending) == .loading)
        #expect(ledger.status(.completed) == .loading)
        let failure = try #require(ledger.begin())
        ledger.finish(failure, page: nil)
        #expect(ledger.status(.pending) == .failed)
        #expect(ledger.status(.completed) == .failed)
        let retry = try #require(ledger.begin())
        ledger.finish(retry, page: fixture.incomplete)
        #expect(ledger.status(.pending) == .incomplete)
        #expect(ledger.status(.completed) == .empty)
        let complete = try #require(ledger.begin())
        ledger.finish(complete, page: fixture.empty)
        #expect(ledger.status(.pending) == .empty)
        #expect(ledger.status(.completed) == .empty)
        let refresh = try #require(ledger.begin())
        ledger.finish(refresh, page: nil)
        #expect(ledger.status(.completed) == .failed)
    }

    @Test func aFailedRefreshKeepsThePriorRowsWhileRetryReplacesThem() throws {
        let fixture = try fixtures()
        var ledger = MoneyLedgerRead()
        let first = try #require(ledger.begin())
        ledger.finish(first, page: fixture.first)
        #expect(ledger.status(.pending) == .incomplete)
        let refresh = try #require(ledger.begin())
        #expect(ledger.status(.pending) == .loading)
        ledger.finish(refresh, page: nil)
        #expect(ledger.status(.pending) == .failed)
        #expect(ledger.status(.completed) == .failed)
        #expect(ledger.snapshot?.pending.map(\.id) == fixture.first.pending.map(\.id))
        #expect(ledger.snapshot?.completed.map(\.id) == fixture.first.completed.map(\.id))
        let retry = try #require(ledger.begin())
        ledger.finish(retry, page: fixture.empty)
        #expect(ledger.status(.pending) == .empty)
        #expect(ledger.snapshot?.pending.isEmpty == true)
    }

    @Test func aFailedOlderPageRetriesItsCursorWithoutChangingPendingOrDates() throws {
        let fixture = try fixtures()
        var ledger = MoneyLedgerRead()
        let first = try #require(ledger.begin())
        ledger.finish(first, page: fixture.first)
        let cursor = try #require(fixture.first.nextBefore)
        let page = try #require(ledger.begin(before: cursor))
        ledger.finish(page, before: cursor, page: nil)
        #expect(ledger.status(.completed) == .incomplete)
        #expect(ledger.retryBefore(.completed) == cursor)
        #expect(ledger.retryBefore(.pending) == nil)
        #expect(ledger.status(.pending) == .incomplete)
        let retry = try #require(ledger.begin(before: cursor))
        ledger.finish(retry, before: cursor, page: fixture.older)
        #expect(ledger.snapshot?.pendingCount == fixture.first.pendingCount)
        #expect(ledger.snapshot?.pendingIncomplete == true)
        #expect(ledger.snapshot?.completed.map(\.monthText) == ["November 2026", "October 2026"])
        #expect(ledger.snapshot?.completed.flatMap(\.rows).map(\.whenText) == ["Nov 28", "Oct 31"])
        #expect(ledger.snapshot?.nextBefore == nil)
        #expect(ledger.status(.completed) == .loaded)
    }

    @Test func aNewFirstPageSupersedesAnOlderRequestEvenWithTheSameCursor() throws {
        let fixture = try fixtures()
        var ledger = MoneyLedgerRead()
        let first = try #require(ledger.begin())
        ledger.finish(first, page: fixture.first)
        let cursor = try #require(fixture.first.nextBefore)
        let page = try #require(ledger.begin(before: cursor))
        let refresh = try #require(ledger.begin())
        ledger.finish(refresh, page: fixture.first)
        #expect(!ledger.finish(page, before: cursor, page: fixture.older))
        #expect(ledger.snapshot?.completed.map(\.id) == ["2026-11"])
    }
}
