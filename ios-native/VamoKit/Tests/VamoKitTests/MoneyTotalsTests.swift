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

    private func cases() throws -> [Case] {
        let directory: URL
        if let override = ProcessInfo.processInfo.environment["VAMO_FIXTURES_DIR"] {
            directory = URL(fileURLWithPath: override, isDirectory: true)
        } else {
            directory = try #require(Bundle.module.url(forResource: "Fixtures", withExtension: nil))
        }
        return try VamoJSON.decoder().decode(Fixtures.self, from: Data(contentsOf: directory.appending(path: "money.ledger.totals.json"))).cases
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

    @Test func completedTotalsSplitRefundsTheCoachSentBack() throws {
        let page = try VamoJSON.decoder().decode(MoneyLedger.self, from: Data("""
            {"timezone":"America/Los_Angeles","pendingCount":0,"pendingIncomplete":false,"pending":[],
             "completed":[{"month":"2026-11","monthText":"November 2026","rows":[
              {"id":"c1","kind":"booking","ref":"ref-c1","side":"receive","amountCents":4000,"amountText":"+$40",
               "person":"Tina","title":"3.5 Doubles Clinic","whenText":"Wed, Nov 25","at":"2026-11-25T20:00:00.000Z",
               "state":"paid","label":"Received","actions":[]},
              {"id":"c2","kind":"booking","ref":"ref-c2","side":"receive","amountCents":-3500,"amountText":"−$35",
               "person":"Dave","title":"Leo’s private lesson","whenText":"Mon, Nov 30","at":"2026-11-30T20:00:00.000Z",
               "state":"refunded","label":"Refunded","remindedText":null,"actions":[]}]}],
             "nextBefore":null}
            """.utf8))
        var ledger = MoneyLedgerRead()
        let started = ledger.begin(before: nil)
        ledger.finish(try #require(started), before: nil, page: page)
        #expect(ledger.totals(.completed) == MoneyTotals(receiveCents: 4000, payCents: 3500, refundedCents: 3500))
        #expect(page.completed[0].rows[1].remindedText == nil)
    }

    @Test func pendingToPayLeavesReportedAndScheduledBillsListedButUncounted() throws {
        let page = try VamoJSON.decoder().decode(MoneyLedger.self, from: Data("""
            {"timezone":"America/Los_Angeles","pendingCount":4,"pendingIncomplete":false,"pending":[
              {"id":"p1","kind":"booking","ref":"ref-p1","side":"pay","amountCents":-3500,"amountText":"−$35",
               "person":"Alex","title":"Leo’s private lesson","whenText":"Thu, Dec 3","at":"2026-12-03T20:00:00.000Z",
               "state":"sent","label":"You paid $35 · waiting for Alex","method":"venmo","actions":[]},
              {"id":"p2","kind":"booking","ref":"ref-p2","side":"pay","amountCents":-2500,"amountText":"−$25",
               "person":"Alex","title":"Cardio Tennis","whenText":"Fri, Dec 4","at":"2026-12-04T20:00:00.000Z",
               "state":"due","label":"To pay","method":"card","actions":[]},
              {"id":"p3","kind":"booking","ref":"ref-p3","side":"pay","amountCents":-9300,"amountText":"−$93",
               "person":"Alex","title":"Winter Junior Camp · Noah and Leo","whenText":"Dec 21 and Dec 23","at":"2026-12-14T20:00:00.000Z",
               "state":"due","label":"To pay","method":"card","chargeAt":"2026-12-20T07:00:00.000Z","actions":[]},
              {"id":"p4","kind":"booking","ref":"ref-p4","side":"receive","amountCents":6000,"amountText":"+$60",
               "person":"Dave","title":"Leo’s lesson","whenText":"Sat, Dec 5","at":"2026-12-05T20:00:00.000Z",
               "state":"sent","label":"Dave says they paid $60","method":"venmo","actions":[]}],
             "completed":[],"nextBefore":null}
            """.utf8))
        var ledger = MoneyLedgerRead()
        let started = ledger.begin(before: nil)
        ledger.finish(try #require(started), before: nil, page: page)
        #expect(ledger.totals(.pending) == MoneyTotals(receiveCents: 6000, payCents: 2500, scheduledCents: 9300))
        #expect(page.pending.map(\.id) == ["p1", "p2", "p3", "p4"])
    }
}
