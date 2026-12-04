import Foundation
import Testing
@testable import VamoKit

struct ContactUsPlaceholderTests {
    @Test func theTitleAndTheOnlyLineAreExactlyTheApprovedStaticCopy() {
        #expect(ContactUsPlaceholder.title == "Contact us")
        #expect(ContactUsPlaceholder.line == "Support email is not configured in this draft.")
        #expect(!ContactUsPlaceholder.line.contains("\n"))
    }

    @Test func theHelpCenterTopicsAndTheLegalLinksAreUnchanged() {
        let topics = MeLayout.helpCenter.map(\.title)
        let legal = MeLayout.legalURLs(base: URL(string: "http://127.0.0.1:3000")!).map(\.title)
        #expect(topics == ["Bookings", "Payments"])
        #expect(legal == ["Terms", "Privacy"])
    }

    static let appSources: URL? = {
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { directory.deleteLastPathComponent() }
        let candidate = directory.appendingPathComponent("Vamoverse", isDirectory: true)
        return FileManager.default.fileExists(atPath: candidate.appendingPathComponent("MeScreen.swift").path) ? candidate : nil
    }()

    private static func source() -> String {
        guard let root = appSources else { return "" }
        return (try? String(contentsOf: root.appendingPathComponent("MeScreen.swift"), encoding: .utf8)) ?? ""
    }

    private static func section(of text: String, from start: String, to end: String) -> String {
        guard let from = text.range(of: start), let to = text.range(of: end, range: from.upperBound..<text.endIndex) else { return "" }
        return String(text[from.lowerBound..<to.lowerBound])
    }

    @Test func theAppSourceAnchorIsPresentWhenTheVerificationRunRequiresIt() {
        let required = ProcessInfo.processInfo.environment["VAMO_REQUIRE_APP_SOURCES"] == "1"
        let present = Self.appSources != nil
        print("CONTACT US gate: required=\(required) appSourcesPresent=\(present)")
        #expect(present || !required)
    }

    @Test(.enabled(if: ContactUsPlaceholderTests.appSources != nil)) func contactUsIsOneRowInHelpAndSupportThatOpensAStaticScreenWithNoControlsAndNoExternalAction() {
        let source = Self.source()
        let help = Self.section(of: source, from: "struct HelpScreen: View {", to: "struct ContactUsScreen: View {")
        let screen = Self.section(of: source, from: "struct ContactUsScreen: View {", to: "struct LegalScreen: View {")
        let rowInHelp = help.contains("NavigationLink { ContactUsScreen() } label: { Text(ContactUsPlaceholder.title)") && help.contains(".accessibilityIdentifier(\"help.contactUs\")")
        let oneRow = help.components(separatedBy: "ContactUsScreen()").count - 1 == 1
        let titleAndLineFromTheConstants = screen.contains("Text(ContactUsPlaceholder.line)") && screen.contains(".navigationTitle(ContactUsPlaceholder.title)")
        let forbidden = ["TextField", "TextEditor", "SecureField", "Button", "Link(", "ShareLink", "mailto", "MFMailCompose", "openURL", "UIApplication", "sendAction", "perform(", "session.api", "toasts"]
        let found = forbidden.filter { screen.contains($0) }
        let onlyOneText = screen.components(separatedBy: "Text(").count - 1 == 1
        let helpUnchanged = help.contains("ForEach(MeLayout.helpCenter, id: \\.title) { entry in") && help.contains(".navigationTitle(\"Help & support\")")
        print("CONTACT US executed: helpChars=\(help.count) screenChars=\(screen.count)")
        #expect(!help.isEmpty && !screen.isEmpty)
        #expect(rowInHelp)
        #expect(oneRow)
        #expect(titleAndLineFromTheConstants)
        #expect(found.isEmpty)
        #expect(onlyOneText)
        #expect(helpUnchanged)
    }
}
