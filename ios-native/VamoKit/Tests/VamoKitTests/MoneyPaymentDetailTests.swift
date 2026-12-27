import Foundation
import Testing
@testable import VamoKit

struct MoneyPaymentDetailTests {
    private func quoted(_ value: String?) -> String {
        guard let value else { return "null" }
        return "\"" + value + "\""
    }

    private func row(children: String? = nil, kind: String = "booking", title: String = "Dave · Leo’s private lesson", what: String? = "Leo’s private lesson", method: String? = "venmo", dateText: String? = "Thu, Dec 3", whenText: String = "Thu, Dec 3 · 4 PM", label: String = "Dave says he paid $35", destination: String = #"{"kind":"lesson","path":"/sessions/abc"}"#, side: String = "receive", person: String = "Dave", personFull: String? = "Dave Kim", amountCents: Int = 3500, amountText: String = "+$35", state: String = "sent", forText: String? = nil, sessionKind: String? = nil) throws -> MoneyLedgerRow {
        let fields = [
            #""id":"booking:1""#, "\"kind\":" + quoted(kind), #""ref":"1""#, "\"side\":" + quoted(side), "\"amountCents\":\(amountCents)", "\"amountText\":" + quoted(amountText),
            "\"person\":" + quoted(person), "\"personFull\":" + quoted(personFull), "\"what\":" + quoted(what), "\"dateText\":" + quoted(dateText), #""photoUrl":null"#,
            "\"title\":" + quoted(title), "\"whenText\":" + quoted(whenText), #""at":"2026-12-03T22:00:00.000Z""#, "\"state\":" + quoted(state),
            "\"label\":" + quoted(label), "\"method\":" + quoted(method), #""actions":[]"#, "\"destination\":" + destination, "\"forText\":" + quoted(forText),
            "\"sessionKind\":" + quoted(sessionKind), "\"childrenText\":" + quoted(children),
        ]
        let json = "{" + fields.joined(separator: ",") + "}"
        return try VamoJSON.decoder().decode(MoneyLedgerRow.self, from: Data(json.utf8))
    }

    private let label: (String) -> String = { $0 == "cash" ? "Cash at court" : $0.capitalized }

    @Test func showsTheApprovedFactsStatusAndLessonLink() throws {
        let detail = MoneyPaymentDetail(row: try row(), methodLabel: label)
        #expect(MoneyPaymentDetail.title == "Payment details")
        #expect(detail.subtitle == "Leo’s private lesson")
        #expect(detail.facts == [.init(label: "Amount", value: "+$35"), .init(label: "Method", value: "Venmo"), .init(label: "Date", value: "Thu, Dec 3")])
        #expect(detail.status == "Dave says he paid $35")
        #expect(detail.viewLabel == "View lesson")
        #expect(detail.viewPath == "/sessions/abc")
    }

    @Test func paidHittingLinksToTheSession() throws {
        let detail = MoneyPaymentDetail(row: try row(title: "Dave · Paid hitting", what: "Paid hitting", sessionKind: "hitting"), methodLabel: label)
        #expect(detail.viewLabel == "View session")
        #expect(detail.viewPath == "/sessions/abc")
    }

    @Test func registrationKeepsDivisionAndPlayerInThePaymentTitle() throws {
        let title = "Fremont Open · Open doubles · Maya"
        let event = try row(kind: "registration", title: title, what: "Fremont Open")
        #expect(MoneyPaymentDetail(row: event, methodLabel: label).subtitle == title)
        let unnamed = try row(kind: "registration", title: "", what: "Fremont Open")
        #expect(MoneyPaymentDetail(row: unnamed, methodLabel: label).subtitle == "Fremont Open")
    }

    @Test func fallsBackWhenThereIsNoMethodDateOrSummary() throws {
        let detail = MoneyPaymentDetail(row: try row(what: nil, method: nil, dateText: nil, destination: "null"), methodLabel: label)
        #expect(detail.subtitle == "Dave · Leo’s private lesson")
        #expect(detail.facts[1].value == "Not selected")
        #expect(detail.facts[2].value == "Thu, Dec 3 · 4 PM")
        #expect(detail.viewLabel == nil)
        #expect(detail.viewPath == nil)
    }

    @Test func linksACampAsACampAndNeverFollowsAnUnsafePath() throws {
        let camp = MoneyPaymentDetail(row: try row(destination: #"{"kind":"event","path":"/events/evt_1"}"#), methodLabel: label)
        #expect(camp.viewLabel == "View camp")
        #expect(camp.viewPath == "/events/evt_1")
        for path in ["//evil.example", "https://evil.example", "javascript:alert(1)", "sessions/abc", "/\\\\evil.example", "/sessions/a\\\\b"] {
            let unsafe = MoneyPaymentDetail(row: try row(destination: #"{"kind":"lesson","path":"\#(path)"}"#), methodLabel: label)
            #expect(unsafe.viewLabel == nil, "\(path)")
            #expect(unsafe.viewPath == nil, "\(path)")
        }
    }

    @Test func theOptionalGroupHintDecodesAsPresentTrueOrAbsentAndNothingElseChangesTheRow() throws {
        let base = try row()
        #expect(base.group == nil)
        let json = """
        {"id":"p:1","kind":"booking","ref":"1","side":"receive","amountCents":3500,"amountText":"+$35","person":"Dave","what":"Clinic","dateText":"Thu, Dec 3","photoUrl":null,
         "title":"Clinic","whenText":"Thu","at":"2026-12-03T22:00:00.000Z","state":"sent","label":"Waiting","method":"venmo","actions":[],"destination":null,"group":true}
        """
        let grouped = try VamoJSON.decoder().decode(MoneyLedgerRow.self, from: Data(json.utf8))
        #expect(grouped.group == true)
        #expect(grouped.person == "Dave" && grouped.photoUrl == nil)
        let absent = try VamoJSON.decoder().decode(MoneyLedgerRow.self, from: Data(json.replacingOccurrences(of: ",\"group\":true", with: "").utf8))
        #expect(absent.group == nil)
    }

    @Test func spellsCashAtCourt() throws {
        #expect(MoneyPaymentDetail(row: try row(method: "cash"), methodLabel: label).facts[1].value == "Cash at court")
    }

    @Test func rowButtonsCarryTheirOwnRequest() throws {
        let json = """
        {"key":"gotIt","command":"orders.markPaid","input":{"orderId":"ord_1"},"methods":null,"defaultMethod":null,"confirm":null,
         "request":{"method":"POST","path":"/v1/orders/ord_1/mark-paid","body":{"ledgerSnapshot":"abc"}}}
        """
        let action = try VamoJSON.decoder().decode(MoneyLedgerAction.self, from: Data(json.utf8))
        #expect(action.request?.method == "POST")
        #expect(action.request?.path == "/v1/orders/ord_1/mark-paid")
        #expect(action.request?.body == .object(["ledgerSnapshot": .string("abc")]))
        let legacy = try VamoJSON.decoder().decode(
            MoneyLedgerAction.self,
            from: Data(#"{"key":"gotIt","command":"orders.markPaid","input":{"orderId":"ord_1"}}"#.utf8))
        #expect(legacy.request == nil)
        #expect(legacy.command == "orders.markPaid")
        let current = try VamoJSON.decoder().decode(
            MoneyLedgerAction.self,
            from: Data(#"{"key":"pay","methods":["card"],"request":{"method":"POST","path":"/v1/orders/ord_1/pay-by-card","body":{}}}"#.utf8))
        #expect(current.command == nil && current.input == nil)
        #expect(current.request?.path == "/v1/orders/ord_1/pay-by-card")
    }

    private static let appSources: URL? = {
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { directory.deleteLastPathComponent() }
        let candidate = directory.appendingPathComponent("Vamoverse", isDirectory: true)
        return FileManager.default.fileExists(atPath: candidate.appendingPathComponent("MoneyLedgerScreen.swift").path) ? candidate : nil
    }()

    private static func source(_ name: String) throws -> String {
        let root = try #require(appSources)
        return try String(contentsOf: root.appendingPathComponent(name), encoding: .utf8)
    }

    @Test(.enabled(if: MoneyPaymentDetailTests.appSources != nil)) func theScreensKeepTheSharedActionsAndOpenTheDetailFromTheRow() throws {
        let rowSource = try Self.source("MoneyLedgerRowView.swift")
        let screen = try Self.source("MoneyLedgerScreen.swift")
        let detail = try Self.source("MoneyPaymentDetailScreen.swift")
        let actions = try Self.source("MoneyRowActions.swift")
        #expect(rowSource.contains("MoneyRowActionBar(row: row, reload: reload)"))
        #expect(rowSource.contains("Button { open(row.id) }"))
        #expect(screen.contains(".navigationDestination(item: $detail)"))
        #expect(screen.contains("open: { _ in detail = MoneyPaymentDetailID(row) }"))
        #expect(detail.contains("MoneyRowActionBar(row: row, reload: reload, includeMessage: true)"))
        #expect(detail.contains("MoneyPaymentDetail(row: row, methodLabel: moneyMethodLabel"))
        #expect(detail.contains("navigator.open(AppLink.parse(path)"))
        #expect(actions.contains("runAction(request.method, request.path"))
        for key in ["pay", "checkout", "iPaid", "gotIt", "iRefunded", "remind", "letGo", "changePaid", "markNotPaid", "notReceived"] {
            #expect(actions.contains("\"\(key)\""), "\(key)")
        }
        #expect(actions.contains("private func isRefundAck(_ action: MoneyLedgerAction) -> Bool") && actions.contains("path.hasPrefix(\"/v1/money/refunds/\") && path.hasSuffix(\"/got-it\")"), "the only request-path sniffing names the refund ack")
        #expect(actions.contains("path.hasPrefix(\"/r/\")") && actions.contains("path.hasPrefix(\"/b/\")") && actions.components(separatedBy: "path.hasPrefix").count - 1 == 3, "order destinations route to their pay sheets and nothing else sniffs paths")
    }

    @Test func campPaymentShowsItsDays() throws {
        let camp = try row(kind: "registration", whenText: "Dec 28-30")
        let facts = MoneyPaymentDetail(row: camp, methodLabel: label).facts
        #expect(facts.count == 4)
        #expect(facts[3] == .init(label: "Dates", value: "Dec 28-30"))
        let lesson = try row(kind: "booking", whenText: "Thu, Dec 3 · 4 PM")
        #expect(MoneyPaymentDetail(row: lesson, methodLabel: label).facts.count == 3)
    }

    @Test func fromNamesTheFullPayerAndPlayerWhenItIsNotHim() throws {
        let party = MoneyPaymentDetail.Party(toName: "Alex Rivera", playerName: "Leo Kim", playerId: "pl_leo", actorPlayerId: "pl_dave")
        let facts = MoneyPaymentDetail(row: try row(), methodLabel: label, party: party).facts
        #expect(facts[1] == .init(label: "From", value: "Dave Kim"))
        #expect(facts[2] == .init(label: "Player", value: "Leo"))
    }

    @Test func toNamesTheCoachAndHidesPlayerOnOnesOwnBill() throws {
        let party = MoneyPaymentDetail.Party(toName: "Alex Rivera", playerName: "Leo Kim", playerId: "pl_leo", actorPlayerId: "pl_leo")
        let facts = MoneyPaymentDetail(row: try row(side: "pay", amountCents: -3500, amountText: "−$35"), methodLabel: label, party: party).facts
        #expect(facts[1] == .init(label: "To", value: "Alex Rivera"))
        #expect(facts.count == 4)
    }

    @Test func refundDirectionFollowsTheMoneyNotTheSide() throws {
        let party = MoneyPaymentDetail.Party(toName: "Alex Rivera", playerName: "Leo Kim", playerId: "pl_leo", actorPlayerId: "pl_dave")
        for kind in ["booking", "registration"] {
            let toFamily = MoneyPaymentDetail(row: try row(kind: kind, side: "pay", person: "Alex", personFull: "Alex Rivera", amountCents: 4000, amountText: "+$40"), methodLabel: label, party: party).facts
            #expect(toFamily[1] == .init(label: "From", value: "Alex Rivera"))
            #expect(toFamily[2] == .init(label: "Player", value: "Leo"))
            let fromCoach = MoneyPaymentDetail(row: try row(kind: kind, amountCents: -4000, amountText: "−$40"), methodLabel: label, party: party).facts
            #expect(fromCoach[1] == .init(label: "To", value: "Dave Kim"))
            #expect(fromCoach[2] == .init(label: "Player", value: "Leo"))
        }
    }

    @Test func fromFallsBackToPersonAndPlayersPlural() throws {
        let party = MoneyPaymentDetail.Party(toName: "Alex Rivera", playerName: "Leo Kim", actorPlayerId: "pl_dave")
        let facts = MoneyPaymentDetail(row: try row(children: "Leo Kim and Ava Patel", personFull: nil), methodLabel: label, party: party).facts
        #expect(facts[1] == .init(label: "From", value: "Dave"))
        #expect(facts[2] == .init(label: "Players", value: "Leo Kim and Ava Patel"))
    }

    @Test func aPaidPartNamesOnlyTheChildInItsRow() throws {
        let party = MoneyPaymentDetail.Party(toName: "Alex Rivera", playerName: "Noah Kim", actorPlayerId: "pl_dave")
        for kind in ["booking", "registration"] {
            for (side, sign) in [("pay", -1), ("receive", 1)] {
                let part = try row(children: "Noah", kind: kind, title: "Winter Junior Camp · Noah", side: side, amountCents: sign * 15000, amountText: "$150", state: "paid")
                #expect(MoneyPaymentDetail(row: part, methodLabel: label, party: party).facts[2] == .init(label: "Player", value: "Noah"))
                let unnamed = try row(kind: kind, title: "Winter Junior Camp", side: side, amountCents: sign * 15000, amountText: "$150", state: "paid")
                #expect(MoneyPaymentDetail(row: unnamed, methodLabel: label, party: party).facts[2] == .init(label: "Player", value: "Noah"))
                let whole = try row(children: "Noah and Leo", kind: kind, title: "Winter Junior Camp · Noah and Leo", side: side, amountCents: sign * 30000, amountText: "$300", state: "paid")
                #expect(MoneyPaymentDetail(row: whole, methodLabel: label, party: party).facts[2] == .init(label: "Players", value: "Noah and Leo"))
            }
        }
    }

    @Test func refundNamesOnlyItsOwnChild() throws {
        let party = MoneyPaymentDetail.Party(toName: "Alex Rivera", playerName: "Noah Kim", actorPlayerId: "pl_dave")
        for kind in ["booking", "registration"] {
            let dave = try row(kind: kind, title: "Refund for Noah's Winter Junior Camp", side: "receive", person: "Alex", personFull: "Alex Rivera", amountCents: 5680, amountText: "+$56.80", state: "refunded")
            #expect(MoneyPaymentDetail(row: dave, methodLabel: label, party: party).facts[2] == .init(label: "Player", value: "Noah"))
            let alex = try row(kind: kind, title: "Refund for Noah's Winter Junior Camp", side: "pay", person: "Dave", personFull: "Dave Kim", amountCents: -5680, amountText: "−$56.80", state: "refunded")
            #expect(MoneyPaymentDetail(row: alex, methodLabel: label, party: party).facts[2] == .init(label: "Player", value: "Noah"))
        }
        let bill = try row(children: "Noah and Leo", kind: "booking", title: "Winter Junior Camp · Noah and Leo", side: "receive", amountCents: 30000, amountText: "+$300", state: "paid")
        #expect(MoneyPaymentDetail(row: bill, methodLabel: label, party: party).facts[2] == .init(label: "Players", value: "Noah and Leo"))
    }

    @Test func orderFactsMirrorTheWebPage() throws {
        let paid = try row(kind: "order", title: "Winter Junior Camp · Noah and Leo", what: "Winter Junior Camp", method: "card",
                            dateText: "Jan 2", whenText: "Fri, Jan 2 – Sun, Jan 4", label: "Received, includes $9.20 card fee",
                            destination: "null", side: "receive", person: "Dave", personFull: "Dave Kim",
                            amountCents: 30000, amountText: "+$300", state: "paid")
        let detail = MoneyPaymentDetail(orderRow: paid, methodLabel: label, payBy: nil)
        #expect(detail.subtitle == "Winter Junior Camp · Noah and Leo")
        guard detail.facts.count == 6 else { Issue.record("expected 6 facts, got \(detail.facts.count)"); return }
        #expect(detail.facts[0] == .init(label: "Amount", value: "$300"))
        #expect(detail.facts[1] == .init(label: "From", value: "Dave Kim"))
        #expect(detail.facts[2] == .init(label: "Players", value: "Noah and Leo"))
        #expect(detail.facts[3] == .init(label: "Method", value: "Card"))
        #expect(detail.facts[4] == .init(label: "Paid on", value: "Jan 2"))
        #expect(detail.facts[5] == .init(label: "Camp days", value: "Fri, Jan 2 – Sun, Jan 4"))
        #expect(detail.facts.count == 6)
        #expect(detail.status == "Received, includes $9.20 card fee")
        #expect(detail.viewLabel == nil)
    }

    @Test func orderCardFeeShowsOnlyToThePayer() throws {
        let paid = try row(kind: "order", title: "Winter Junior Camp · Noah and Leo", what: "Winter Junior Camp", method: "card",
                            dateText: "Jan 2", whenText: "Fri, Jan 2 – Sun, Jan 4", label: "Paid, includes $9.20 card fee",
                            destination: "null", side: "pay", person: "Alex", personFull: "Alex Rivera",
                            amountCents: -30000, amountText: "−$300", state: "paid")
        let detail = MoneyPaymentDetail(orderRow: paid, methodLabel: label, payBy: nil)
        #expect(detail.facts.last == .init(label: "Card fee", value: "$9.20"))
        #expect(detail.status == "Paid, includes $9.20 card fee")
    }

    @Test func orderLiveReadOverridesMethodAndPaidOn() throws {
        let paid = try row(kind: "order", title: "Winter Junior Camp · Noah and Leo", what: "Winter Junior Camp", method: "venmo",
                            dateText: "Jan 2 at 9 AM and 3 PM", whenText: "Fri, Jan 2 – Sun, Jan 4", label: "Paid",
                            destination: "null", side: "pay", person: "Alex", personFull: "Alex Rivera",
                            amountCents: -15479, amountText: "−$154.79", state: "paid")
        let payment = try VamoJSON.decoder().decode(MoneyPaymentDetail.OrderPayment.self, from: Data("""
        {"title":"Winter Junior Camp · Noah and Leo","amountCents":15479,"dateText":"Tue, Dec 15","method":"card","status":"paid",
         "fromName":"Dave Kim","toName":"Alex Rivera","players":["Noah Kim","Leo Kim"],"playersText":"Noah and Leo","cardFeeCents":479,
         "lines":[],"lateFeeCents":0,"leftToPayCents":0,"orderStatus":null,"providerId":"pro_1","eventId":"evt_1","eventKind":"camp",
         "messageTarget":null}
        """.utf8))
        let detail = MoneyPaymentDetail(orderRow: paid, methodLabel: label, payBy: nil, payment: payment)
        #expect(detail.facts.contains(.init(label: "Method", value: "Card")))
        #expect(detail.facts.contains(.init(label: "Paid on", value: "Tue, Dec 15")))
        let rowOnly = MoneyPaymentDetail(orderRow: paid, methodLabel: label, payBy: nil, payment: nil)
        #expect(rowOnly.facts.contains(.init(label: "Method", value: "Venmo")))
    }

    @Test func orderDayRowsAggregateEqualBillsAndSplitTheRest() throws {
        let line: (String, String, Int, Int, Bool) -> MoneyPaymentDetail.OrderLine = { who, when, cents, fee, off in
            MoneyPaymentDetail.OrderLine(whenText: when, playersText: who, amountCents: cents, lateFeeCents: fee, cancelled: off)
        }
        let equal = [line("Noah", "Sun, Dec 21 · 9 AM–12 PM", 7500, 0, false), line("Leo", "Sun, Dec 21 · 9 AM–12 PM", 7500, 0, false),
                   line("Noah", "Tue, Dec 23 · 9 AM–12 PM", 7500, 0, false), line("Leo", "Tue, Dec 23 · 9 AM–12 PM", 7500, 0, false)]
        #expect(MoneyPaymentDetail.dayRows(lines: equal) == [.init(text: "Camp days · Dec 21 and Dec 23")])
        #expect(MoneyPaymentDetail.dayRows(lines: [line("Noah", "Tue, Dec 23 · 9 AM–12 PM", 7500, 0, false)]) == [.init(text: "Camp day · Dec 23")])
        let split = [line("Noah", "Tue, Dec 23 · 9 AM–12 PM", 7500, 0, false),
                     line("Leo", "Sun, Dec 21 · 9 AM–12 PM", 7500, 0, false), line("Leo", "Tue, Dec 23 · 9 AM–12 PM", 7500, 0, false)]
        #expect(MoneyPaymentDetail.dayRows(lines: split) == [.init(text: "Noah · Dec 23 · $75"), .init(text: "Leo · Dec 21 and Dec 23 · $150")])
        #expect(MoneyPaymentDetail.dayRows(lines: [line("Noah", "Tue, Dec 23 · 9 AM–12 PM", 7500, 500, false)]) == [.init(text: "Noah · Dec 23 · late fee · $5")])
        let cancelled = [line("Noah", "Sun, Dec 21 · 9 AM–12 PM", 0, 0, true), line("Noah", "Tue, Dec 23 · 9 AM–12 PM", 7500, 0, false)]
        #expect(MoneyPaymentDetail.dayRows(lines: cancelled) == [.init(text: "Camp day · Dec 23")])
        #expect(MoneyPaymentDetail.dayRows(lines: []) == [])
        let sameTotal = [line("Noah", "Tue, Dec 23 · 9 AM–12 PM", 7500, 0, false), line("Leo", "Sun, Dec 21 · 9 AM–12 PM", 7500, 0, false)]
        #expect(MoneyPaymentDetail.dayRows(lines: sameTotal) == [.init(text: "Noah · Dec 23 · $75"), .init(text: "Leo · Dec 21 · $75")])
        let fee = [line("Leo", "Sun, Dec 21 · 9 AM–12 PM", 7500, 3750, false)]
        #expect(MoneyPaymentDetail.dayRows(lines: fee) == [.init(text: "Leo · Dec 21 · late fee · $37.50")])
        let twoSessions = [line("Noah", "Wed, Dec 23 · 9 AM–12 PM", 15000, 0, false), line("Noah", "Wed, Dec 23 · 2–5 PM", 15000, 0, false)]
        #expect(MoneyPaymentDetail.dayRows(lines: twoSessions) == [.init(text: "Wed, Dec 23 at 9 AM · $150"), .init(text: "Wed, Dec 23 at 2 PM · $150")])
        let twoKidsSessions = [line("Noah", "Wed, Dec 23 · 9 AM–12 PM", 15000, 0, false), line("Noah", "Wed, Dec 23 · 2–5 PM", 15000, 0, false),
                               line("Leo", "Wed, Dec 23 · 9 AM–12 PM", 15000, 0, false)]
        #expect(MoneyPaymentDetail.dayRows(lines: twoKidsSessions) == [.init(text: "Noah · Wed, Dec 23 at 9 AM · $150"), .init(text: "Noah · Wed, Dec 23 at 2 PM · $150"), .init(text: "Leo · Wed, Dec 23 at 9 AM · $150")])
        let sameDayDifferentTimes = [line("Noah", "Tue, Dec 23 · 9 AM–12 PM", 7500, 0, false), line("Leo", "Tue, Dec 23 · 3–5 PM", 7500, 0, false)]
        #expect(MoneyPaymentDetail.dayRows(lines: sameDayDifferentTimes) == [.init(text: "Noah · Tue, Dec 23 at 9 AM · $75"), .init(text: "Leo · Tue, Dec 23 at 3 PM · $75")])
    }

    @Test func orderDayRowsAddUpToTheBill() {
        let line: (String, String, Int, Int, Bool) -> MoneyPaymentDetail.OrderLine = { who, when, cents, fee, off in
            MoneyPaymentDetail.OrderLine(whenText: when, playersText: who, amountCents: cents, lateFeeCents: fee, cancelled: off)
        }
        func cents(_ rows: [MoneyPaymentDetail.DayRow]) -> Int {
            rows.reduce(0) { total, row in
                total + row.text.split(separator: " ").reduce(0) { sub, word in
                    guard word.hasPrefix("$"), let value = Double(word.dropFirst()) else { return sub }
                    return sub + Int((value * 100).rounded())
                }
            }
        }
        let nobodyLeft = [line("Noah", "Tue, Dec 23 · 9 AM–12 PM", 7500, 0, false),
                          line("Leo", "Sun, Dec 21 · 9 AM–12 PM", 7500, 0, false), line("Leo", "Tue, Dec 23 · 9 AM–12 PM", 7500, 0, false)]
        #expect(cents(MoneyPaymentDetail.dayRows(lines: nobodyLeft)) == 22500)
        let oneChildLate = [line("Noah", "Sun, Dec 21 · 9 AM–12 PM", 7500, 0, false), line("Noah", "Tue, Dec 23 · 9 AM–12 PM", 7500, 0, false),
                            line("Leo", "Sun, Dec 21 · 9 AM–12 PM", 7500, 3750, false), line("Leo", "Tue, Dec 23 · 9 AM–12 PM", 7500, 3750, false)]
        #expect(MoneyPaymentDetail.dayRows(lines: oneChildLate).map(\.text) == ["Noah · Dec 21 and Dec 23 · $150", "Leo · Dec 21 · late fee · $37.50", "Leo · Dec 23 · late fee · $37.50"])
        #expect(cents(MoneyPaymentDetail.dayRows(lines: oneChildLate)) == 22500)
        let oneDayLate = [line("Noah", "Tue, Dec 23 · 9 AM–12 PM", 7500, 0, false),
                          line("Noah", "Sun, Dec 21 · 9 AM–12 PM", 7500, 3750, false)]
        #expect(cents(MoneyPaymentDetail.dayRows(lines: oneDayLate)) == 11250)
        let bothLate = [line("Noah", "Tue, Dec 23 · 9 AM–12 PM", 7500, 3750, false),
                        line("Leo", "Sun, Dec 21 · 9 AM–12 PM", 7500, 3750, false)]
        #expect(cents(MoneyPaymentDetail.dayRows(lines: bothLate)) == 7500)
        let paid = [line("Noah", "Tue, Dec 23 · 9 AM–12 PM", 7500, 0, false), line("Leo", "Sun, Dec 21 · 9 AM–12 PM", 7500, 0, false),
                    MoneyPaymentDetail.OrderLine(whenText: "Sat, Dec 20 · 9 AM–12 PM", playersText: "Noah", amountCents: 7500, billed: false)]
        #expect(cents(MoneyPaymentDetail.dayRows(lines: paid)) == 15000)
    }

    @Test func orderDayFactLabelFollowsTheKind() throws {
        let clinic = try row(kind: "order", title: "Clinic · Maya", what: "Clinic", method: nil,
                            dateText: nil, whenText: "Sun, Dec 6", label: "Due", destination: "null",
                            side: "pay", person: "Dave", personFull: "Dave Kim",
                            amountCents: -5000, amountText: "−$50", state: "due")
        func payment(kind: String?) throws -> MoneyPaymentDetail.OrderPayment {
            let raw = kind.map { "\"\($0)\"" } ?? "null"
            return try VamoJSON.decoder().decode(MoneyPaymentDetail.OrderPayment.self, from: Data("""
            {"title":"Clinic · Maya","amountCents":5000,"dateText":null,"method":null,"status":"due",
             "fromName":null,"toName":null,"players":[],"playersText":null,"cardFeeCents":null,
             "lines":[],"lateFeeCents":0,"leftToPayCents":5000,"orderStatus":null,"providerId":"pro_1","eventId":"evt_1","eventKind":\(raw),
             "messageTarget":null}
            """.utf8))
        }
        let labels: (MoneyPaymentDetail.OrderPayment?) -> [String] = { pay in
            MoneyPaymentDetail(orderRow: clinic, methodLabel: label, payBy: nil, payment: pay).facts.map(\.label)
        }
        #expect(labels(try payment(kind: "tournament")).contains("Tournament"))
        #expect(labels(try payment(kind: "clinic")).contains("Lesson date"))
        #expect(labels(try payment(kind: "camp")).contains("Camp day"))
        #expect(labels(try payment(kind: nil)).contains("Lesson date"))
        #expect(labels(nil).contains("Camp day"))
        let multi = try row(kind: "order", title: "Open · Maya", what: "Open", method: nil,
                            dateText: nil, whenText: "Sat, Dec 5 – Sun, Dec 6", label: "Due", destination: "null",
                            side: "pay", person: "Dave", personFull: "Dave Kim",
                            amountCents: -10000, amountText: "−$100", state: "due")
        #expect(MoneyPaymentDetail(orderRow: multi, methodLabel: label, payBy: nil, payment: try payment(kind: "tournament")).facts.map(\.label).contains("Dates"))
    }

    @Test func orderDayFactUsesLiveDaysWhenTheReadIsPresent() throws {
        let row = try row(kind: "order", title: "Winter Junior Camp · All 3 days · Noah and Leo", what: "Winter Junior Camp", method: nil,
                          dateText: nil, whenText: "Dec 22–23", label: "Due", destination: "null",
                          side: "pay", person: "Dave", personFull: "Dave Kim",
                          amountCents: -15000, amountText: "−$150", state: "due")
        let payment = try VamoJSON.decoder().decode(MoneyPaymentDetail.OrderPayment.self, from: Data("""
        {"title":"Winter Junior Camp · Noah and Leo","amountCents":15000,"dateText":null,"method":null,"status":"due",
         "fromName":null,"toName":null,"players":[],"playersText":null,"cardFeeCents":null,
         "lines":[{"whenText":"Mon, Dec 22 · 9 AM–12 PM","place":null,"playersText":"Noah","amountCents":0,"lateFeeCents":0,"cancelled":true,"backText":null},
                  {"whenText":"Tue, Dec 23 · 9 AM–12 PM","place":null,"playersText":"Noah","amountCents":7500,"lateFeeCents":0,"cancelled":false,"backText":null},
                  {"whenText":"Tue, Dec 23 · 9 AM–12 PM","place":null,"playersText":"Leo","amountCents":7500,"lateFeeCents":0,"cancelled":false,"backText":null}],
         "lateFeeCents":0,"leftToPayCents":15000,"orderStatus":null,"providerId":"pro_1","eventId":"evt_1","eventKind":"camp",
         "messageTarget":null}
        """.utf8))
        let facts = MoneyPaymentDetail(orderRow: row, methodLabel: label, payBy: nil, payment: payment).facts
        #expect(!facts.contains(where: { $0.label == "Camp day" || $0.label == "Camp days" }))
        #expect(MoneyPaymentDetail.dayRows(lines: payment.lines) == [.init(text: "Camp day · Dec 23")])
        #expect(MoneyPaymentDetail.liveDayValue(lines: [
            MoneyPaymentDetail.OrderLine(whenText: "Tue, Dec 23 · 9 AM–12 PM"),
            MoneyPaymentDetail.OrderLine(whenText: "Tue, Dec 23 · 3–5 PM")]) == "Dec 23 at 9 AM and 3 PM")
        #expect(MoneyPaymentDetail.liveDayValue(lines: []) == nil)
    }

    @Test func billedDaysStayOnTheBillAfterACancel() throws {
        let line: (String, Bool, Bool?) -> MoneyPaymentDetail.OrderLine = { when, off, billed in
            MoneyPaymentDetail.OrderLine(whenText: when, playersText: "Noah", amountCents: 7500, cancelled: off, billed: billed)
        }
        let kept = [line("Sun, Dec 21 · 9 AM–12 PM", false, nil), line("Tue, Dec 23 · 9 AM–12 PM", true, true)]
        #expect(MoneyPaymentDetail.dayRows(lines: kept) == [.init(text: "Camp days · Dec 21 and Dec 23")])
        #expect(MoneyPaymentDetail.liveDayValue(lines: kept) == "Dec 21 and Dec 23")
        let dropped = [line("Sun, Dec 21 · 9 AM–12 PM", false, false), line("Tue, Dec 23 · 9 AM–12 PM", false, nil)]
        #expect(MoneyPaymentDetail.dayRows(lines: dropped) == [.init(text: "Camp day · Dec 23")])
        #expect(MoneyPaymentDetail.isBilled(line("Tue, Dec 23 · 9 AM–12 PM", true, nil)) == false)
        #expect(MoneyPaymentDetail.isBilled(line("Tue, Dec 23 · 9 AM–12 PM", false, nil)) == true)
    }

    @Test func singleChildDaysComeFromForTextWhenPaid() throws {
        let paid = try row(kind: "registration", title: "Winter Junior Camp · Noah", state: "paid", forText: "For Dec 21 and Dec 23")
        #expect(MoneyPaymentDetail(row: paid, methodLabel: label).facts.contains(.init(label: "Dates", value: "Dec 21 and Dec 23")))
        let fee = try row(kind: "registration", title: "Winter Junior Camp · Noah", state: "paid", forText: "For Dec 21 + Dec 23 late fee")
        #expect(MoneyPaymentDetail(row: fee, methodLabel: label).facts.contains(.init(label: "Dates", value: "Dec 21 + Dec 23 late fee")))
        let reported = try row(kind: "registration", title: "Winter Junior Camp · Noah", whenText: "Dec 21–23", state: "sent", forText: nil)
        #expect(MoneyPaymentDetail(row: reported, methodLabel: label).facts.contains(.init(label: "Dates", value: "Dec 21–23")))
        let unpaid = try row(kind: "registration", title: "Winter Junior Camp · Noah", whenText: "Dec 21–23", state: "due", forText: nil)
        #expect(MoneyPaymentDetail(row: unpaid, methodLabel: label).facts.contains(.init(label: "Dates", value: "Dec 21–23")))
        let lesson = try row(kind: "booking", title: "Lesson", state: "paid", forText: "For Dec 21")
        #expect(MoneyPaymentDetail(row: lesson, methodLabel: label).facts.contains(.init(label: "Dates", value: "Dec 21")))
        #expect(MoneyPaymentDetail.completedDays(nil) == nil && MoneyPaymentDetail.completedDays("  ") == nil)
    }

    @Test func orderDueShowsAmountDuePayByAndLabel() throws {        let due = try row(kind: "order", title: "Cardio · Maya", what: "Cardio", method: nil,
                          dateText: "Dec 20", whenText: "Sun, Dec 27 · 10 AM", label: "To pay $50",
                          destination: "null", side: "pay", person: "Alex", personFull: "Alex Rivera",
                          amountCents: -5000, amountText: "−$50", state: "due")
        let detail = MoneyPaymentDetail(orderRow: due, methodLabel: label, payBy: "Dec 24")
        guard detail.facts.count == 6 else { Issue.record("expected 6 facts, got \(detail.facts.count)"); return }
        #expect(detail.facts[0] == .init(label: "Amount due", value: "$50"))
        #expect(detail.facts[1] == .init(label: "To", value: "Alex Rivera"))
        #expect(detail.facts[2] == .init(label: "Player", value: "Maya"))
        #expect(detail.facts[3] == .init(label: "Method", value: "Not selected"))
        #expect(detail.facts[4] == .init(label: "Camp day", value: "Sun, Dec 27 · 10 AM"))
        #expect(detail.facts[5] == .init(label: "Pay by", value: "Dec 24"))
        #expect(detail.status == "To pay $50")
    }

    @Test func orderRefundNamesTheFamily() throws {
        let refund = try row(kind: "order", title: "Cardio · Maya", what: "Cardio", method: "card",
                             dateText: "Dec 20", whenText: "Sat, Dec 26 · 4–5 PM", label: "Refunded",
                             destination: "null", side: "receive", person: "Dave", personFull: "Dave Kim",
                             amountCents: -5000, amountText: "−$50", state: "refunded")
        let detail = MoneyPaymentDetail(orderRow: refund, methodLabel: label, payBy: nil)
        #expect(detail.facts[0].label == "Amount")
        #expect(detail.facts[1] == .init(label: "To", value: "Dave Kim"))
        #expect(detail.status == "Refunded to Dave")
    }

    @Test func orderHelpersParsePlayersFeesAndPayBy() throws {
        #expect(MoneyPaymentDetail.orderPlayers(title: "Winter Junior Camp · Noah and Leo", what: "Winter Junior Camp") == "Noah and Leo")
        #expect(MoneyPaymentDetail.orderPlayers(title: "Cardio", what: "Cardio") == nil)
        #expect(MoneyPaymentDetail.orderPlayers(title: "Cardio · Maya", what: nil) == nil)
        #expect(MoneyPaymentDetail.cardFee(label: "Received, includes $9.20 card fee") == "$9.20")
        #expect(MoneyPaymentDetail.cardFee(label: "Received") == nil)
        #expect(MoneyPaymentDetail.payBy(dueText: "Pay by Dec 24") == "Dec 24")
        #expect(MoneyPaymentDetail.payBy(dueText: nil) == nil)
    }

    @Test func orderPaymentDecodesTheServerShape() throws {
        let json = """
        {"title":"Winter Junior Camp · Noah and Leo","amountCents":30000,"dateText":"Jan 2 at 9 AM and 3 PM","method":"card","status":"paid",
         "fromName":"Dave Kim","toName":"Alex Rivera","players":["Noah Kim","Leo Kim"],"playersText":"Noah and Leo","cardFeeCents":null,
         "lines":[{"whenText":"Fri, Jan 2 · 9 AM–12 PM","place":"Central Park Courts","playersText":"Noah","amountCents":7500,"lateFeeCents":0,"cancelled":false,"backText":null},
                  {"whenText":"Sat, Dec 26 · 4–5 PM","place":null,"playersText":"Leo","amountCents":5000,"lateFeeCents":0,"cancelled":true,"backText":"$50 back"}],
         "lateFeeCents":0,"leftToPayCents":0,"orderStatus":null,"providerId":"pro_1","eventId":"evt_1","eventKind":"tournament","messageTarget":{"kind":"registration","id":"reg_1"}}
        """
        let payment = try VamoJSON.decoder().decode(MoneyPaymentDetail.OrderPayment.self, from: Data(json.utf8))
        #expect(payment.title == "Winter Junior Camp · Noah and Leo")
        #expect(payment.fromName == "Dave Kim" && payment.toName == "Alex Rivera")
        #expect(payment.players == ["Noah Kim", "Leo Kim"] && payment.cardFeeCents == nil)
        #expect(payment.lines.count == 2)
        #expect(payment.lines[0].place == "Central Park Courts" && !payment.lines[0].cancelled)
        #expect(payment.lines[1].cancelled && payment.lines[1].backText == "$50 back")
        #expect(payment.eventId == "evt_1" && payment.messageTarget == .init(kind: "registration", id: "reg_1"))
        #expect(payment.eventKind == "tournament")
        #expect(MoneyPaymentDetail.daysHeader(eventKind: "tournament") == "Dates")
        #expect(MoneyPaymentDetail.daysHeader(eventKind: "camp") == "Days")
        #expect(MoneyPaymentDetail.daysHeader(eventKind: nil) == "Days")
    }

    @Test func paidReadsPaidForBothSides() throws {
        let alex = try row(kind: "order", title: "Winter Junior Camp · Noah and Leo", what: "Winter Junior Camp", method: "venmo",
                           dateText: "Mon, Nov 30", whenText: "Dec 21 and Dec 23", label: "Received",
                           destination: "null", side: "receive", person: "Dave", personFull: "Dave Kim",
                           amountCents: 30000, amountText: "+$300", state: "paid")
        #expect(MoneyPaymentDetail(orderRow: alex, methodLabel: label, payBy: nil).status == "Paid")
        let dave = try row(kind: "order", title: "Winter Junior Camp · Noah and Leo", what: "Winter Junior Camp", method: "venmo",
                           dateText: "Mon, Nov 30", whenText: "Dec 21 and Dec 23", label: "Paid by Venmo",
                           destination: "null", side: "pay", person: "Alex", personFull: "Alex Rivera",
                           amountCents: -30000, amountText: "−$300", state: "paid")
        #expect(MoneyPaymentDetail(orderRow: dave, methodLabel: label, payBy: nil).status == "Paid")
        let lesson = try row(label: "Received", state: "paid")
        #expect(MoneyPaymentDetail(row: lesson, methodLabel: label).status == "Paid")
        let court = try row(label: "Paid at court", state: "paid")
        #expect(MoneyPaymentDetail(row: court, methodLabel: label).status == "Paid at court")
        let refund = try row(label: "Refunded", amountCents: -3500, amountText: "−$35", state: "refunded")
        #expect(MoneyPaymentDetail(row: refund, methodLabel: label).status == "Refunded")
    }
}
