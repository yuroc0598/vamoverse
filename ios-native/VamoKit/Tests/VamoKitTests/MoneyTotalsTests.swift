import Foundation
import Testing
@testable import VamoKit

struct MoneyTotalsTests {
    private struct Total: Decodable, Equatable {
        let receiveCents: Int
        let payCents: Int
        var value: MoneyTotals { MoneyTotals(receiveCents: receiveCents, payCents: payCents) }
    }

    private struct Expected: Decodable {
        let pending: Total?
        let completed: Total?
    }

    private struct Step: Decodable {
        let before: String?
        let page: MoneyLedger
    }

    private struct Case: Decodable {
        let name: String
        let pages: [Step]
        let afterFirst: Expected?
        let expect: Expected
    }

    private struct Fixtures: Decodable {
        let cases: [Case]
    }

    private struct Envelope: Decodable {
        let data: Fixtures
    }

    private func cases() throws -> [Case] {
        let directory: URL
        if let override = ProcessInfo.processInfo.environment["VAMO_FIXTURES_DIR"] {
            directory = URL(fileURLWithPath: override, isDirectory: true)
        } else {
            directory = try #require(Bundle.module.url(forResource: "Fixtures", withExtension: nil))
        }
        return try VamoJSON.decoder().decode(Envelope.self, from: Data(contentsOf: directory.appending(path: "money.ledger.totals.json"))).data.cases
    }

    private func apply(_ ledger: inout MoneyLedgerRead, _ step: Step) throws {
        let started = ledger.begin(before: step.before)
        let request = try #require(started)
        ledger.finish(request, before: step.before, page: step.page)
    }

    private func check(_ ledger: MoneyLedgerRead, _ expected: Expected, _ name: String) {
        #expect(ledger.totals(.pending) == expected.pending?.value, "\(name)")
        #expect(ledger.totals(.completed) == expected.completed?.value, "\(name)")
    }

    @Test func totalsFollowTheAcceptedLedgerForEveryFixtureCase() throws {
        for spec in try cases() {
            var ledger = MoneyLedgerRead()
            #expect(ledger.totals(.pending) == nil)
            #expect(ledger.totals(.completed) == nil)
            try apply(&ledger, spec.pages[0])
            if let afterFirst = spec.afterFirst { check(ledger, afterFirst, spec.name) }
            for step in spec.pages.dropFirst() { try apply(&ledger, step) }
            check(ledger, spec.expect, spec.name)
        }
    }

    @Test func aRefreshingOrFailedFirstPageNeverSumsTheStaleSnapshot() throws {
        let spec = try #require(try cases().last)
        var ledger = MoneyLedgerRead()
        try apply(&ledger, spec.pages[0])
        #expect(ledger.totals(.pending) != nil)
        let startedRefresh = ledger.begin()
        let refresh = try #require(startedRefresh)
        #expect(ledger.totals(.pending) == nil)
        #expect(ledger.totals(.completed) == nil)
        ledger.finish(refresh, page: nil)
        #expect(ledger.totals(.pending) == nil)
        #expect(ledger.totals(.completed) == nil)
    }

    @Test func completedTotalsStayUnavailableWhileAnOlderPageLoadsOrFailsThenRecover() throws {
        let paginated = try cases()[2].pages
        var ledger = MoneyLedgerRead()
        try apply(&ledger, paginated[0])
        let before = try #require(paginated[1].before)
        let startedPaging = ledger.begin(before: before)
        let paging = try #require(startedPaging)
        #expect(ledger.totals(.completed) == nil)
        ledger.finish(paging, before: before, page: nil)
        #expect(ledger.totals(.completed) == nil)
        try apply(&ledger, paginated[1])
        #expect(ledger.totals(.completed) == MoneyTotals(receiveCents: 7000, payCents: 1500))
    }

    @Test func labelsMatchTheApprovedR6CopyForEachSegment() {
        #expect(MoneyLedgerSegment.pending.totalLabels == (receive: "To receive", pay: "To pay"))
        #expect(MoneyLedgerSegment.completed.totalLabels == (receive: "Received", pay: "Paid"))
    }
}
