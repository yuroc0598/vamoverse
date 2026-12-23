import Foundation
import Testing
@testable import VamoKit

struct MoneyPaymentDetailTests {
    private func quoted(_ value: String?) -> String {
        guard let value else { return "null" }
        return "\"" + value + "\""
    }

    private func row(kind: String = "booking", title: String = "Dave · Leo’s private lesson", what: String? = "Leo’s private lesson", method: String? = "venmo", dateText: String? = "Thu, Dec 3", label: String = "Dave says he paid $35", destination: String = #"{"kind":"lesson","path":"/sessions/abc"}"#) throws -> MoneyLedgerRow {
        let fields = [
            #""id":"booking:1""#, "\"kind\":" + quoted(kind), #""ref":"1""#, #""side":"receive""#, #""amountCents":3500"#, #""amountText":"+$35""#,
            #""person":"Dave""#, "\"what\":" + quoted(what), "\"dateText\":" + quoted(dateText), #""photoUrl":null"#,
            "\"title\":" + quoted(title), #""whenText":"Thu, Dec 3 · 4 PM""#, #""at":"2026-12-03T22:00:00.000Z""#, #""state":"sent""#,
            "\"label\":" + quoted(label), "\"method\":" + quoted(method), #""actions":[]"#, "\"destination\":" + destination,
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

    private static func source(_ name: String) -> String {
        guard let root = appSources else { return "" }
        return (try? String(contentsOf: root.appendingPathComponent(name), encoding: .utf8)) ?? ""
    }

    @Test(.enabled(if: MoneyPaymentDetailTests.appSources != nil)) func theScreensKeepTheSharedActionsAndOpenTheDetailFromTheRow() {
        let rowSource = Self.source("MoneyLedgerRowView.swift")
        let screen = Self.source("MoneyLedgerScreen.swift")
        let detail = Self.source("MoneyPaymentDetailScreen.swift")
        let actions = Self.source("MoneyRowActions.swift")
        #expect(rowSource.contains("MoneyRowActionBar(row: row, reload: reload)"))
        #expect(rowSource.contains("Button { open(row.id) }"))
        #expect(screen.contains(".navigationDestination(item: $detail)"))
        #expect(screen.contains("open: { detail = MoneyPaymentDetailID(id: $0) }"))
        #expect(detail.contains("MoneyRowActionBar(row: row, reload: reload, includeMessage: true)"))
        #expect(detail.contains("MoneyPaymentDetail(row: row, methodLabel: moneyMethodLabel)"))
        #expect(detail.contains("navigator.open(AppLink.parse(path)"))
        #expect(actions.contains("runAction(request.method, request.path"))
        for key in ["pay", "checkout", "iPaid", "gotIt", "iRefunded", "remind", "letGo", "changePaid", "markNotPaid", "notReceived"] {
            #expect(actions.contains("\"\(key)\""), "\(key)")
        }
        #expect(!actions.contains("request.path.hasPrefix") && !actions.contains(".hasSuffix"))
    }
}
