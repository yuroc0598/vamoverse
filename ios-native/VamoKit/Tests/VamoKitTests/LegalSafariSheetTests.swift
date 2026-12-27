import Foundation
import Testing
@testable import VamoKit

struct LegalSafariSheetTests {
    private static let appSources: URL? = {
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { directory.deleteLastPathComponent() }
        let candidate = directory.appendingPathComponent("Vamoverse", isDirectory: true)
        return FileManager.default.fileExists(atPath: candidate.appendingPathComponent("LegalSafariSheet.swift").path) ? candidate : nil
    }()

    private static func source(_ name: String) -> String {
        guard let root = appSources else { return "" }
        return (try? String(contentsOf: root.appendingPathComponent(name), encoding: .utf8)) ?? ""
    }

    private static func section(of text: String, from start: String, to end: String) -> String {
        guard let from = text.range(of: start), let to = text.range(of: end, range: from.upperBound..<text.endIndex) else { return "" }
        return String(text[from.lowerBound..<to.lowerBound])
    }

    @Test func theDocumentsAreTheExistingTermsAndPrivacyUrlsInTheSameOrder() {
        let base = URL(string: "http://127.0.0.1:3000")!
        let documents = LegalDocument.documents(base: base)
        #expect(documents.map(\.title) == ["Terms", "Privacy"])
        #expect(documents.map { $0.url.absoluteString } == ["http://127.0.0.1:3000/terms", "http://127.0.0.1:3000/privacy"])
        #expect(documents.map { $0.url } == MeLayout.legalURLs(base: base).map(\.url))
        #expect(documents.allSatisfy { $0.opensInSheet })
        #expect(Set(documents.map(\.id)).count == 2)
    }

    @Test func onlyHttpAndHttpsWithAHostOpenInTheSheetAndNothingElseIsHandedOff() {
        #expect(LegalDocument(title: "Terms", url: URL(string: "https://example.invalid/terms")!).opensInSheet)
        #expect(LegalDocument(title: "Terms", url: URL(string: "HTTP://example.invalid/terms")!).opensInSheet)
        for raw in ["mailto:someone@example.invalid", "tel:+15555550100", "file:///etc/hosts", "vamoverse://terms", "https:///terms", "/terms"] {
            #expect(!LegalDocument(title: "Terms", url: URL(string: raw)!).opensInSheet, "\(raw)")
        }
    }

    @Test(.enabled(if: LegalSafariSheetTests.appSources != nil)) func theHubKeepsItsCopyAndIdentifiersAndPushesInAppDocumentPages() {
        let me = Self.source("MeScreen.swift")
        let hub = Self.section(of: me, from: "struct LegalScreen: View {", to: "private struct MeRow: View {")
        #expect(!hub.isEmpty)
        #expect(hub.contains("EPRowLabel(title: \"Read \\(document.displayTitle)\", minHeight: 56) { SvgChevron() }") && hub.contains(".accessibilityIdentifier(\"legal.\\(document.title.lowercased())\")"))
        #expect(hub.contains("AccountPageHeader(title: \"Terms & privacy\", back: { dismiss() }, backId: \"legal.back\")") && hub.contains(".toolbar(.hidden, for: .navigationBar)") && !hub.contains(".navigationTitle(") && hub.contains("WhiteCard(rows:") && !hub.contains("EPGroupedCard") && !hub.contains("EPCardDivider()"))
        #expect(!hub.contains("Section(") && !hub.contains("Color(") && !hub.contains(".foregroundStyle("))
        #expect(hub.contains("LegalDocument.documents(base: session.api.baseURL)") && hub.contains("Button { reading = document }"))
        #expect(hub.components(separatedBy: ".navigationDestination(item: $reading)").count - 1 == 1 && hub.components(separatedBy: "@State private var reading: LegalDocument?").count - 1 == 1)
        #expect(hub.contains("LegalDocumentScreen(document: document)"))
        for forbidden in ["Link(destination", "openURL", "UIApplication", "NavigationLink", "NavigationStack", "navigator", "session.signOut", "session.api.run(", "fullScreenCover", ".sheet(item: $reading)", "SFSafariViewController", "LegalSafariSheet("] { #expect(!hub.contains(forbidden), "\(forbidden)") }
        #expect(hub.components(separatedBy: "LegalDocumentScreen(document: document)").count - 1 == 1)
        let settings = Self.section(of: me, from: "private struct SettingsContent: View {", to: "struct PrivacyScreen: View {")
        #expect(settings.components(separatedBy: "LegalDocumentScreen(document: document)").count - 1 == 1, "settings rows open the same in-app page")
        #expect(me.components(separatedBy: "LegalDocumentScreen(document: document)").count - 1 == 2)
    }

    @Test func theDocumentPagesCarryTheirFullNames() {
        #expect(LegalDocument(title: "Terms", url: URL(string: "https://example.invalid/terms")!).displayTitle == "Terms of Service")
        #expect(LegalDocument(title: "Privacy", url: URL(string: "https://example.invalid/privacy")!).displayTitle == "Privacy Policy")
    }

    @Test(.enabled(if: LegalSafariSheetTests.appSources != nil)) func theDocumentPageIsInAppWithTheFifteenHeaderAndTheLockedCopyAndNoBrowser() {
        let sheet = Self.source("LegalSafariSheet.swift")
        #expect(sheet.contains("struct LegalDocumentScreen: View {") && sheet.contains("AccountPageHeader(title: document.displayTitle, back: { dismiss() }, backId: \"legal.document.back\")") && sheet.contains("EPSectionHeading(section.label, uppercased: false)") && sheet.contains("WhiteCard(rows:") && sheet.contains(".toolbar(.hidden, for: .navigationBar)"))
        #expect(!sheet.contains("No bookings or payments leave this tour.") && !sheet.contains("Only synthetic names and activity appear in this draft."))
        #expect(sheet.contains("LegalText.document(title: document.title)") && sheet.contains("LegalVisibilityLink()") && sheet.contains(".accessibilityIdentifier(\"legal.document.\\(document.title.lowercased())\")"))
        for forbidden in ["SafariServices", "SFSafariViewController", "URLSession", "UIApplication", "open(", "openURL", "WKWebView", "Navigator", "SessionStore", "AppLink", "NavigationLink", "UserDefaults"] { #expect(!sheet.contains(forbidden), "\(forbidden)") }
    }
}
