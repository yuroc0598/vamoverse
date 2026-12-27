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
        #expect(Call<PayHowMethodInput, PayHow>.updatePayMethods.operation == .updatePayMethods)
        let venmo = try body(.venmo("alex"))
        #expect(Set(venmo.keys) == ["venmoHandle"] && venmo["venmoHandle"] as? String == "alex")
        let zelle = try body(.zelle("a@b.test"))
        #expect(Set(zelle.keys) == ["zelleContact"])
        let cash = try body(.cash(false))
        #expect(Set(cash.keys) == ["takesCash"] && cash["takesCash"] as? Bool == false)
        let cleared = try JSONSerialization.jsonObject(with: JSONEncoder().encode(PayHowMethodInput(.venmo(nil)))) as? [String: Any]
        #expect(cleared?["venmoHandle"] is NSNull, "removing the handle sends null")
    }

    @Test func untouchedPayStepSendsTheShownMethodExactlyOnce() throws {
        let fresh = try payHow(venmo: nil, zelle: nil)
        #expect(PayHowMethodInput.nextSaves(venmoOn: false, venmo: nil, zelleOn: false, zelle: nil, cashOn: true, cashInitial: true, payHow: fresh) == [.cash(true)])
        let venmoSaved = try payHow(zelle: nil)
        #expect(PayHowMethodInput.nextSaves(venmoOn: true, venmo: "alex-rivera-tennis", zelleOn: false, zelle: nil, cashOn: false, cashInitial: false, payHow: venmoSaved) == [.venmo("alex-rivera-tennis")])
        let zelleSaved = try payHow(venmo: nil)
        #expect(PayHowMethodInput.nextSaves(venmoOn: false, venmo: nil, zelleOn: true, zelle: "alex@riveratennis.com", cashOn: false, cashInitial: false, payHow: zelleSaved) == [.zelle("alex@riveratennis.com")])
        #expect(PayHowMethodInput.nextSaves(venmoOn: false, venmo: nil, zelleOn: false, zelle: nil, cashOn: false, cashInitial: false, payHow: fresh) == [])
    }

    @Test func cardIntentAloneIsNotAWayToGetPaid() {
        #expect(!PayHowMethodInput.hasPayableWay(venmoOn: false, zelleOn: false, cardOn: true, cashOn: false, chargesEnabled: false))
        #expect(PayHowMethodInput.hasPayableWay(venmoOn: false, zelleOn: false, cardOn: true, cashOn: false, chargesEnabled: true))
        #expect(PayHowMethodInput.hasPayableWay(venmoOn: false, zelleOn: false, cardOn: false, cashOn: true, chargesEnabled: false))
        #expect(!PayHowMethodInput.hasPayableWay(venmoOn: false, zelleOn: false, cardOn: false, cashOn: false, chargesEnabled: false))
    }

    @Test func theApprovedTitlesAndLabelsAreUsed() {
        #expect(PayHowMethodEdit.title(.venmo) == "Edit Venmo" && PayHowMethodEdit.title(.zelle) == "Edit Zelle")
        #expect(PayHowMethodEdit.fieldLabel(.venmo) == "@handle")
        #expect(PayHowMethodEdit.uploadQR == "Upload QR code" && PayHowMethodEdit.removeQR == "Remove QR code" && PayHowMethodEdit.save == "Save")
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

    private static func source(_ name: String) throws -> String {
        let root = try #require(appSources)
        return try String(contentsOf: root.appendingPathComponent(name), encoding: .utf8)
    }

    @Test func theAppSourceAnchorIsPresentWhenTheVerificationRunRequiresIt() {
        let required = ProcessInfo.processInfo.environment["VAMO_REQUIRE_APP_SOURCES"] == "1"
        #expect(Self.appSources != nil || !required)
    }

    @Test(.enabled(if: PayHowMethodEditTests.appSources != nil)) func howIGetPaidListsEachMethodWithItsOwnEditAndAJustCashToggleThatSendsOnlyCash() throws {
        let screens = try Self.source("HowIGetPaidMethodScreens.swift")
        let main = try Self.source("HowIGetPaidScreen.swift")
        #expect(main.contains("EPPageHeader(title: \"How I get paid\", back: { dismiss() })") && main.contains("HowIGetPaidRows(paid: paid, store: store)"))
        #expect(!main.contains("getpaid.edit"), "the shared Edit methods row is replaced by one Edit per method")
        #expect(screens.contains("Text(HowIGetPaid.subtitleTitle(for: row.id))"))
        #expect(screens.contains("case \"venmo\", \"zelle\":") && screens.contains("case \"card\":") && screens.contains("case \"cash\":"))
        #expect(screens.contains("NavigationLink(value: AppLink.payouts(returned: false))") && screens.contains("Text(PayHowMethodEdit.editButton)"))
        #expect(screens.contains("session.api.run(.updatePayMethods, PayHowMethodInput(.cash(on)))"))
        #expect(screens.components(separatedBy: "PayHowMethodInput(.cash(").count - 1 == 1)
        #expect(screens.contains("await store.refresh(session)\n            cashOverride = nil"), "the toggle shows the server answer afterwards")
        #expect(screens.contains("EPPageHeader(title: PayHowMethodEdit.title(kind), back: { dismiss() })"))
        #expect(screens.contains("PayHowMethodInput(PayHowMethodEdit.change(kind, text: text))"))
        #expect(screens.contains(".disabled(!PayHowMethodEdit.changed(kind, text: text, payHow: payHow) || saving)"))
        #expect(screens.contains("Button(PayHowMethodEdit.removeQR)") && screens.contains("PhotosPicker(selection: $picked, matching: .images)"))
        #expect(screens.contains("session.api.run(.setPayQr, input)") && screens.contains("session.api.run(.removePayQr, input)"))
        #expect(screens.components(separatedBy: ".frame(width: 110, height: 110)").count - 1 == 1, "only the editor shows QR at the locked size")
    }
}
