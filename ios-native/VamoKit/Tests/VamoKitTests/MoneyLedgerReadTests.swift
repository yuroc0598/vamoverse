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

    private struct Envelope: Decodable {
        let data: Fixtures
    }

    private func fixtures() throws -> Fixtures {
        let directory: URL
        if let override = ProcessInfo.processInfo.environment["VAMO_FIXTURES_DIR"] {
            directory = URL(fileURLWithPath: override, isDirectory: true)
        } else {
            directory = try #require(Bundle.module.url(forResource: "Fixtures", withExtension: nil))
        }
        return try VamoJSON.decoder().decode(Envelope.self, from: Data(contentsOf: directory.appending(path: "money.ledger.read-states.json"))).data
    }

    private func start(_ ledger: inout MoneyLedgerRead, before: String? = nil) throws -> Int {
        let request = ledger.begin(before: before)
        return try #require(request)
    }

    @Test func onlyACompleteSuccessfulReadCanBeEmpty() throws {
        let fixture = try fixtures()
        var ledger = MoneyLedgerRead()
        #expect(ledger.status(.pending) == .loading)
        #expect(ledger.status(.completed) == .loading)
        let failure = try start(&ledger)
        ledger.finish(failure, page: nil)
        #expect(ledger.status(.pending) == .failed)
        #expect(ledger.status(.completed) == .failed)
        let retry = try start(&ledger)
        ledger.finish(retry, page: fixture.incomplete)
        #expect(ledger.status(.pending) == .incomplete)
        #expect(ledger.status(.completed) == .empty)
        let complete = try start(&ledger)
        ledger.finish(complete, page: fixture.empty)
        #expect(ledger.status(.pending) == .empty)
        #expect(ledger.status(.completed) == .empty)
        let refresh = try start(&ledger)
        ledger.finish(refresh, page: nil)
        #expect(ledger.status(.completed) == .failed)
    }

    @Test func aFailedRefreshKeepsThePriorRowsWhileRetryReplacesThem() throws {
        let fixture = try fixtures()
        var ledger = MoneyLedgerRead()
        let first = try start(&ledger)
        ledger.finish(first, page: fixture.first)
        #expect(ledger.status(.pending) == .incomplete)
        let refresh = try start(&ledger)
        #expect(ledger.status(.pending) == .loading)
        ledger.finish(refresh, page: nil)
        #expect(ledger.status(.pending) == .failed)
        #expect(ledger.status(.completed) == .failed)
        #expect(ledger.snapshot?.pending.map(\.id) == fixture.first.pending.map(\.id))
        #expect(ledger.snapshot?.completed.map(\.id) == fixture.first.completed.map(\.id))
        let retry = try start(&ledger)
        ledger.finish(retry, page: fixture.empty)
        #expect(ledger.status(.pending) == .empty)
        #expect(ledger.snapshot?.pending.isEmpty == true)
    }

    @Test func aFailedOlderPageRetriesItsCursorWithoutChangingPendingOrDates() throws {
        let fixture = try fixtures()
        var ledger = MoneyLedgerRead()
        let first = try start(&ledger)
        ledger.finish(first, page: fixture.first)
        let cursor = try #require(fixture.first.nextBefore)
        let page = try start(&ledger, before: cursor)
        ledger.finish(page, before: cursor, page: nil)
        #expect(ledger.status(.completed) == .incomplete)
        #expect(ledger.retryBefore(.completed) == cursor)
        #expect(ledger.retryBefore(.pending) == nil)
        #expect(ledger.status(.pending) == .incomplete)
        let retry = try start(&ledger, before: cursor)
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
        let first = try start(&ledger)
        ledger.finish(first, page: fixture.first)
        let cursor = try #require(fixture.first.nextBefore)
        let page = try start(&ledger, before: cursor)
        let refresh = try start(&ledger)
        ledger.finish(refresh, page: fixture.first)
        let applied = ledger.finish(page, before: cursor, page: fixture.older)
        #expect(!applied)
        #expect(ledger.snapshot?.completed.map(\.id) == ["2026-11"])
    }
}
