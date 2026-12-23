import Foundation
import Testing
@testable import VamoKit

struct MoneyMessageRowTests {
    private func rowJSON(extra: String = "") -> String {
        """
        {"id":"p:1","kind":"booking","ref":"1","side":"receive","amountCents":3500,"amountText":"+$35","person":"Dave","what":"Clinic","dateText":"Thu, Dec 3","photoUrl":null,
         "title":"Clinic","whenText":"Thu","at":"2026-12-03T22:00:00.000Z","state":"sent","label":"Waiting","method":"venmo","actions":[],"destination":null\(extra)}
        """
    }

    @Test func theCommandAndTheOptInAreTheServerOnes() throws {
        #expect(Call<MoneyMessageRowInput, ThreadStarted>.messageAboutMoney.operation.name == "messageAboutMoney")
        let body = try JSONEncoder().encode(MoneyMessageRowInput(messageRef: "abc.def"))
        #expect(String(decoding: body, as: UTF8.self) == #"{"messageRef":"abc.def"}"#)
        let plain = try JSONSerialization.jsonObject(with: JSONEncoder().encode(MoneyLedgerInput(timezone: "America/Los_Angeles"))) as? [String: Any]
        #expect(plain?["messageRefs"] == nil, "an ordinary read never asks for references")
        let asked = try JSONSerialization.jsonObject(with: JSONEncoder().encode(MoneyLedgerInput(timezone: "America/Los_Angeles", messageRefs: true))) as? [String: Any]
        #expect(asked?["messageRefs"] as? Bool == true)
    }

    @Test func aRowDecodesWithOrWithoutItsReferenceAndNothingElseChanges() throws {
        let without = try VamoJSON.decoder().decode(MoneyLedgerRow.self, from: Data(rowJSON().utf8))
        #expect(without.messageRef == nil && without.person == "Dave")
        let with = try VamoJSON.decoder().decode(MoneyLedgerRow.self, from: Data(rowJSON(extra: #","messageRef":"abc.def""#).utf8))
        #expect(with.messageRef == "abc.def" && with.person == "Dave" && with.amountText == "+$35")
    }

    private static let appSources: URL? = {
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { directory.deleteLastPathComponent() }
        let candidate = directory.appendingPathComponent("Vamoverse", isDirectory: true)
        return FileManager.default.fileExists(atPath: candidate.appendingPathComponent("MeScreen.swift").path) ? candidate : nil
    }()

    private static func source(_ name: String) -> String {
        guard let root = appSources else { return "" }
        return (try? String(contentsOf: root.appendingPathComponent(name), encoding: .utf8)) ?? ""
    }

    @Test func theAppSourceAnchorIsPresentWhenTheVerificationRunRequiresIt() {
        let required = ProcessInfo.processInfo.environment["VAMO_REQUIRE_APP_SOURCES"] == "1"
        #expect(Self.appSources != nil || !required)
    }

    @Test(.enabled(if: MoneyMessageRowTests.appSources != nil)) func messageIsOnlyOnPaymentDetailsAndOnlyWhenTheRowCarriesAReference() {
        let actions = Self.source("MoneyRowActions.swift")
        let detail = Self.source("MoneyPaymentDetailScreen.swift")
        let row = Self.source("MoneyLedgerRowView.swift")
        let screen = Self.source("MoneyLedgerScreen.swift")
        let bar = Self.source("Components.swift")
        #expect(actions.contains("guard includeMessage, let ref = row.messageRef, !ref.isEmpty else { return nil }"))
        #expect(actions.contains("label: \"Message \\(row.person)\""))
        #expect(actions.contains("session.api.run(.messageAboutMoney, MoneyMessageRowInput(messageRef: ref))"))
        #expect(actions.contains("navigator.open(.conversation(id: started.threadId)"))
        #expect(actions.contains("if error.reason == \"message_ref_expired\" { Task { await reload() } }"))
        #expect(actions.components(separatedBy: ".messageAboutMoney").count - 1 == 1)
        #expect(detail.contains("MoneyRowActionBar(row: row, reload: reload, includeMessage: true)"))
        #expect(row.contains("MoneyRowActionBar(row: row, reload: reload)") && !row.contains("includeMessage"))
        #expect(screen.contains("MoneyLedgerInput(timezone: timezone, before: before, messageRefs: true)"))
        #expect(bar.contains("var inlineLimit = 2") && bar.contains("ForEach(Array(shown.prefix(inlineLimit)))") && bar.contains("if shown.count > inlineLimit {"))
        #expect(!actions.contains("messageUserId") && !actions.contains("userId"))
    }
}
