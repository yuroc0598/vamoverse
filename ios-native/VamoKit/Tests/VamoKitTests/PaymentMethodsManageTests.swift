import Foundation
import Testing
@testable import VamoKit

struct PaymentMethodsManageTests {
    @Test func manageReplyDecodesTheSample() throws {
        let decoded = try VamoJSON.decoder().decode(PaymentMethodsManageReply.self, from: Data(#"{"url":"https://example.invalid/x","saved":true}"#.utf8))
        #expect(decoded.url == "https://example.invalid/x" && decoded.saved)
    }

    @Test func paymentsPageReadsCardSavedAndToleratesItsAbsence() throws {
        let page = try VamoJSON.decoder().decode(PaymentsPage.self, from: Data(#"{"payments":[],"cardSaved":true}"#.utf8))
        #expect(page.cardSaved == true)
        let old = try VamoJSON.decoder().decode(PaymentsPage.self, from: Data(#"{"payments":[]}"#.utf8))
        #expect(old.cardSaved == nil)
    }

    @Test func managePaymentMethodsIsABodilessPost() {
        let call = Call<NoInput, PaymentMethodsManageReply>.managePaymentMethods
        #expect(call.operation.path == "/v1/me/payment-methods/manage" && call.operation.method == .post && !call.operation.hasBody)
    }

    private static let appSources: URL? = {
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { directory.deleteLastPathComponent() }
        let candidate = directory.appendingPathComponent("Vamoverse", isDirectory: true)
        return FileManager.default.fileExists(atPath: candidate.appendingPathComponent("MeScreen.swift").path) ? candidate : nil
    }()

    @Test(.enabled(if: PaymentMethodsManageTests.appSources != nil)) func theManageRowOnlyShowsForASavedCardAndReloadsAfterStripe() throws {
        let settings = try String(contentsOf: Self.appSources!.appendingPathComponent("SettingsScreens.swift"), encoding: .utf8)
        for mark in ["if data.cardSaved {", "Text(\"Change or remove your card\")", "Text(\"Opens Stripe\")", "accessibilityIdentifier(\"payments.manageCard\")",
                     "session.api.run(.managePaymentMethods, NoInput())", "session.handle(error)", ".checkoutSession($checkout) { _ in Task { await reload() } }",
                     "guard reply.saved, let url = URL(string: reply.url) else { await reload(); return }"] {
            #expect(settings.contains(mark), Comment(rawValue: mark))
        }
    }
}
