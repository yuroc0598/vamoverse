import Foundation
import Testing
@testable import VamoKit

struct PayHowMethodEditTests {
    private func payHow(venmo: String? = "alex-rivera-tennis", zelle: String? = "alex@riveratennis.com") throws -> PayHow {
        let json = """
        {"venmoHandle":\(venmo.map { "\"\($0)\"" } ?? "null"),"venmoQr":null,"zelleQr":null,"zelleContact":\(zelle.map { "\"\($0)\"" } ?? "null"),"methodChoices":[]}
        """
        return try JSONDecoder().decode(PayHow.self, from: Data(json.utf8))
    }

    private func body(_ change: PayHowMethodChange) throws -> [String: Any?] {
        let data = try JSONEncoder().encode(PayHowMethodInput(change))
        let object = try #require(try JSONSerialization.jsonObject(with: data) as? [String: Any])
        return object.mapValues { $0 is NSNull ? nil : $0 }
    }

    @Test func eachChangeSendsOnlyItsOwnFieldSoNothingElseIsCleared() throws {
        #expect(Command<PayHowMethodInput, PayHow>.payHowUpdateMethod.name == "payHow.update")
        let venmo = try body(.venmo("alex"))
        #expect(Set(venmo.keys) == ["venmoHandle"] && venmo["venmoHandle"] as? String == "alex")
        let zelle = try body(.zelle("a@b.test"))
        #expect(Set(zelle.keys) == ["zelleContact"])
        let cash = try body(.cash(false))
        #expect(Set(cash.keys) == ["takesCash"] && cash["takesCash"] as? Bool == false)
        let cleared = try JSONSerialization.jsonObject(with: JSONEncoder().encode(PayHowMethodInput(.venmo(nil)))) as? [String: Any]
        #expect(cleared?["venmoHandle"] is NSNull, "removing the handle sends null")
    }

    @Test func theApprovedTitlesAndLabelsAreUsed() {
        #expect(PayHowMethodEdit.title(.venmo) == "Edit Venmo" && PayHowMethodEdit.title(.zelle) == "Edit Zelle")
        #expect(PayHowMethodEdit.fieldLabel(.venmo) == "@handle")
        #expect(PayHowMethodEdit.uploadQR == "Upload QR code" && PayHowMethodEdit.removeQR == "Remove QR" && PayHowMethodEdit.save == "Save")
    }

    @Test func aHandleLosesItsAtSignAndBlankIsNil() {
        #expect(PayHowMethodEdit.normalizedHandle("@alex") == "alex")
        #expect(PayHowMethodEdit.normalizedHandle("  alex  ") == "alex")
        #expect(PayHowMethodEdit.normalizedHandle("@") == nil)
        #expect(PayHowMethodEdit.normalizedHandle("   ") == nil)
        #expect(PayHowMethodEdit.normalizedContact("  a@b.test ") == "a@b.test")
        #expect(PayHowMethodEdit.normalizedContact("") == nil)
    }

    @Test func theFieldStartsFromTheSavedValueAndSaveIsOnlyOfferedForARealChange() throws {
        let saved = try payHow()
        #expect(PayHowMethodEdit.initialText(.venmo, payHow: saved) == "@alex-rivera-tennis")
        #expect(PayHowMethodEdit.initialText(.zelle, payHow: saved) == "alex@riveratennis.com")
        #expect(!PayHowMethodEdit.changed(.venmo, text: "@alex-rivera-tennis", payHow: saved))
        #expect(!PayHowMethodEdit.changed(.venmo, text: "  @alex-rivera-tennis ", payHow: saved))
        #expect(PayHowMethodEdit.changed(.venmo, text: "@alex", payHow: saved))
        #expect(PayHowMethodEdit.changed(.zelle, text: "", payHow: saved))
        let empty = try payHow(venmo: nil, zelle: nil)
        #expect(PayHowMethodEdit.initialText(.venmo, payHow: empty) == "" && !PayHowMethodEdit.changed(.venmo, text: "", payHow: empty))
        #expect(PayHowMethodEdit.change(.venmo, text: "@alex") == .venmo("alex"))
        #expect(PayHowMethodEdit.change(.zelle, text: " ") == .zelle(nil))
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

    @Test(.enabled(if: PayHowMethodEditTests.appSources != nil)) func howIGetPaidListsEachMethodWithItsOwnEditAndAJustCashToggleThatSendsOnlyCash() {
        let screens = Self.source("HowIGetPaidMethodScreens.swift")
        let main = Self.source("HowIGetPaidScreen.swift")
        #expect(main.contains("EPPageHeader(title: \"How you get paid\", back: { dismiss() })") && main.contains("HowIGetPaidRows(paid: paid, store: store)"))
        #expect(!main.contains("getpaid.edit"), "the shared Edit methods row is replaced by one Edit per method")
        #expect(screens.contains("Text(HowIGetPaid.subtitleTitle(for: row.id))"))
        #expect(screens.contains("case \"venmo\", \"zelle\":") && screens.contains("case \"card\":") && screens.contains("case \"cash\":"))
        #expect(screens.contains("NavigationLink(value: AppLink.payouts(returned: false)) { Text(PayHowMethodEdit.editButton) }"))
        #expect(screens.contains("session.api.run(.payHowUpdateMethod, PayHowMethodInput(.cash(on)))"))
        #expect(screens.components(separatedBy: "PayHowMethodInput(.cash(").count - 1 == 1)
        #expect(screens.contains("await store.refresh(session)\n            cashOverride = nil"), "the toggle shows the server answer afterwards")
        #expect(screens.contains("EPPageHeader(title: PayHowMethodEdit.title(kind), back: { dismiss() })"))
        #expect(screens.contains("PayHowMethodInput(PayHowMethodEdit.change(kind, text: text))"))
        #expect(screens.contains(".disabled(!PayHowMethodEdit.changed(kind, text: text, payHow: payHow) || saving)"))
        #expect(screens.contains("Button(PayHowMethodEdit.removeQR)") && screens.contains("PhotosPicker(selection: $picked, matching: .images)"))
        #expect(screens.contains("session.api.run(.payHowUploadQr, input)") && screens.contains("session.api.run(.payHowRemoveQr, input)"))
        #expect(screens.components(separatedBy: ".frame(width: 110, height: 110)").count - 1 == 2, "list and edit QR match the locked size")
    }
}
