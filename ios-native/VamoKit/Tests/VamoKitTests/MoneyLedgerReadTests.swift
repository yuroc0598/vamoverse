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
        let directory: URL
        if let override = ProcessInfo.processInfo.environment["VAMO_FIXTURES_DIR"] {
            directory = URL(fileURLWithPath: override, isDirectory: true)
        } else {
            directory = try #require(Bundle.module.url(forResource: "Fixtures", withExtension: nil))
        }
        return try VamoJSON.decoder().decode(Fixtures.self, from: Data(contentsOf: directory.appending(path: "money.ledger.read-states.json")))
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

    @Test func completedRowsShowForTextVerbatimAndFallBackToWhenText() {
        #expect(MoneyLedgerRow.forLine(forText: "For Dec 21 and Dec 23", dateText: "Dec 15", whenText: "Dec 21–23") == "For Dec 21 and Dec 23")
        #expect(MoneyLedgerRow.forLine(forText: "Dec 21 + Dec 23 late fee", dateText: "Dec 15", whenText: "Dec 21–23") == "Dec 21 + Dec 23 late fee")
        #expect(MoneyLedgerRow.forLine(forText: nil, dateText: "Dec 15", whenText: "Dec 21–23") == "For Dec 21–23")
        #expect(MoneyLedgerRow.forLine(forText: nil, dateText: "Dec 15", whenText: "Dec 15") == nil)
        #expect(MoneyLedgerRow.forLine(forText: nil, dateText: nil, whenText: "Dec 21–23") == nil)
    }

    @Test func detailRowSeparatesThePaymentFromItsRefund() throws {
        let ledger = try VamoJSON.decoder().decode(MoneyLedger.self, from: Data("""
        {"timezone":"America/Los_Angeles","pendingCount":1,"pendingIncomplete":false,"nextBefore":null,
         "pending":[{"id":"l1","kind":"booking","ref":"bkg_1","side":"receive","amountCents":5680,"amountText":"+$56.80",
          "person":"Alex","personFull":"Alex Rivera","title":"Refund for Noah's Winter Junior Camp","whenText":"Dec 20",
          "at":"2026-12-03T22:00:00.000Z","state":"sent","label":"Refund sent","actions":[]}],
         "completed":[{"month":"2026-12","monthText":"December","rows":[
          {"id":"l2","kind":"booking","ref":"bkg_1","side":"receive","amountCents":9000,"amountText":"+$90",
           "person":"Dave","personFull":"Dave Kim","title":"Noah's private lesson","whenText":"Dec 3",
           "at":"2026-12-03T22:00:00.000Z","state":"paid","label":"Paid","actions":[]},
          {"id":"l4","kind":"booking","ref":"bkg_2","side":"receive","amountCents":4000,"amountText":"+$40",
           "person":"Alex","personFull":"Alex Rivera","title":"Refund for Ava's lesson","whenText":"Dec 20",
           "at":"2026-12-03T22:00:00.000Z","state":"refunded","label":"Refunded","refund":true,"actions":[]},
          {"id":"l5","kind":"order","ref":"ord_aa1d","side":"receive","amountCents":30000,"amountText":"+$300",
           "person":"Dave","personFull":"Dave Kim","title":"Winter Junior Camp · Noah and Leo","whenText":"Dec 21–23",
           "at":"2026-12-03T22:00:00.000Z","state":"paid","label":"Paid","refund":false,
           "covers":["reg_31bc","reg_5af9"],"childrenText":"Noah and Leo","actions":[]},
          {"id":"l6","kind":"registration","ref":"reg_31bc","side":"receive","amountCents":15000,"amountText":"+$150",
           "person":"Alex","personFull":"Alex Rivera","title":"Refund for Noah's Winter Junior Camp","whenText":"Dec 21",
           "at":"2026-12-03T22:00:00.000Z","state":"refunded","label":"Refunded","refund":true,"actions":[]},
          {"id":"l7","kind":"order","ref":"ord_bb2c","side":"receive","amountCents":15000,"amountText":"+$150",
           "person":"Alex","personFull":"Alex Rivera","title":"Refund for Leo's Winter Junior Camp","whenText":"Dec 21",
           "at":"2026-12-03T22:00:00.000Z","state":"refunded","label":"Refunded","refund":true,
           "covers":["reg_5af9"],"actions":[]},
          {"id":"l8","kind":"order","ref":"ord_dates","side":"receive","amountCents":18000,"amountText":"+$180",
           "person":"Dave","personFull":"Dave Kim","title":"Private lessons · Dec 3 and Dec 10","whenText":"Dec 3–10",
           "at":"2026-12-03T22:00:00.000Z","state":"paid","label":"Paid","refund":false,
           "covers":["bkg_d1","bkg_d2"],"childrenText":"Noah","actions":[]}]}]}
        """.utf8))
        #expect(MoneyLedger.isRefundRow(ledger.pending[0]) && !MoneyLedger.isRefundRow(ledger.completed[0].rows[0]))
        #expect(MoneyLedger.shownRow(ledger, id: "l1", ref: "bkg_1", refund: true)?.id == "l1", "the row that was tapped, as long as it is there")
        #expect(MoneyLedger.shownRow(ledger, id: "pending:order:ord_aa1d:receive", ref: "ord_aa1d", refund: false)?.id == "l5", "after Got it the same payment, now paid")
        #expect(MoneyLedger.shownRow(ledger, id: "pending:registration:reg_31bc:receive", ref: "reg_31bc", refund: false)?.id == "l5")
        #expect(MoneyLedger.shownRow(ledger, id: "pending:x", ref: "bkg_none", refund: false) == nil)
        #expect(MoneyLedger.detailRow(ledger, ref: "bkg_1", refund: false)?.id == "l2")
        #expect(MoneyLedger.detailRow(ledger, ref: "bkg_1", refund: true)?.id == "l1")
        #expect(MoneyLedger.detailRow(ledger, ref: "bkg_2", refund: true)?.id == "l4")
        #expect(MoneyLedger.detailRow(ledger, ref: "bkg_2", refund: false)?.id == "l4")
        #expect(MoneyLedger.detailRow(ledger, ref: "reg_31bc", refund: false)?.id == "l5")
        #expect(MoneyLedger.detailRow(ledger, ref: "reg_5af9", refund: false)?.id == "l5")
        #expect(MoneyLedger.detailRow(ledger, ref: "bkg_d2", refund: false)?.id == "l8")
        #expect(MoneyLedger.detailRow(ledger, ref: "reg_31bc", refund: true)?.id == "l6")
        #expect(MoneyLedger.detailRow(ledger, ref: "reg_5af9", refund: true)?.id == "l7")
        #expect(MoneyLedger.detailRow(ledger, ref: "bkg_9", refund: false) == nil)
        #expect(MoneyLedger.detailRow(ledger, ref: "bkg_9", refund: true) == nil)
    }
}

struct MoneyLedgerAmountTests {
    @Test func aBillWithTheShownAmountIsRead() throws {
        let data = Data(#"{"timezone":"America/Los_Angeles","pendingCount":1,"pendingIncomplete":false,"nextBefore":null,"completed":[],"pending":[{"id":"pending:order:ord_1:receive","kind":"order","ref":"ord_1","side":"receive","amountCents":30000,"amountText":"+$300","person":"Pat","personFull":"Pat Parent","what":"Winter Junior Camp","title":"Winter Junior Camp · Noah and Leo","whenText":"Jan 4–7","dateText":"Fri, Dec 25","at":"2026-12-25T14:28:27.481Z","state":"sent","label":"Pat paid","method":"venmo","actions":[{"key":"gotIt","command":"orders.markPaid","input":{"orderId":"ord_1","ledgerSnapshot":"7197de29","seenCents":30000},"methods":null,"defaultMethod":null,"confirm":"Received $300 from Pat by Venmo?","request":{"method":"POST","path":"/v1/orders/ord_1/mark-paid","body":{"ledgerSnapshot":"7197de29","seenCents":30000}}},{"key":"remind","input":{"orderId":"ord_1"}}]}]}"#.utf8)
        let ledger = try VamoJSON.decoder().decode(MoneyLedger.self, from: data)
        let action = try #require(ledger.pending.first?.actions.first)
        #expect(action.request?.path == "/v1/orders/ord_1/mark-paid")
        guard case .object(let sent)? = action.request?.body, case .object(let shown)? = action.input else {
            Issue.record("the action lost its fields")
            return
        }
        #expect(sent["seenCents"] == .number(30000))
        #expect(shown["seenCents"] == .number(30000))
        #expect(ledger.pending[0].actions[1].key == "remind")
    }
}
