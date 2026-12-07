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
        #expect(documents.allSatisfy(\.opensInSheet))
        #expect(Set(documents.map(\.id)).count == 2)
    }

    @Test func onlyHttpAndHttpsWithAHostOpenInTheSheetAndNothingElseIsHandedOff() {
        #expect(LegalDocument(title: "Terms", url: URL(string: "https://example.invalid/terms")!).opensInSheet)
        #expect(LegalDocument(title: "Terms", url: URL(string: "HTTP://example.invalid/terms")!).opensInSheet)
        for raw in ["mailto:someone@example.invalid", "tel:+15555550100", "file:///etc/hosts", "vamoverse://terms", "https:///terms", "/terms"] {
            #expect(!LegalDocument(title: "Terms", url: URL(string: raw)!).opensInSheet, "\(raw)")
        }
    }

    @Test(.enabled(if: LegalSafariSheetTests.appSources != nil)) func theHubKeepsItsCopyAndIdentifiersAndPresentsOneSheetPerDocument() {
        let me = Self.source("MeScreen.swift")
        let hub = Self.section(of: me, from: "struct LegalScreen: View {", to: "private struct MeRow: View {")
        #expect(!hub.isEmpty)
        #expect(hub.contains("Text(document.title)") && hub.contains(".accessibilityAddTraits(.isHeader)") && hub.contains("Text(\"Read \\(document.title.lowercased())\")") && hub.contains(".accessibilityIdentifier(\"legal.\\(document.title.lowercased())\")"))
        #expect(hub.contains("EPScreen(title: \"Terms & privacy\")") && !hub.contains(".navigationTitle(") && hub.contains(".epText(.accent)") && hub.components(separatedBy: ".epRow()").count - 1 == 2)
        #expect(!hub.contains("Section(") && !hub.contains("Color(") && !hub.contains(".foregroundStyle("))
        #expect(hub.contains("LegalDocument.documents(base: session.api.baseURL)") && hub.contains("if document.opensInSheet { reading = document }"))
        #expect(hub.components(separatedBy: ".sheet(item: $reading)").count - 1 == 1 && hub.components(separatedBy: "@State private var reading: LegalDocument?").count - 1 == 1)
        #expect(hub.contains("LegalSafariSheet(url: document.url) { if reading?.id == document.id { reading = nil } }"))
        for forbidden in ["Link(destination", "openURL", "UIApplication", "NavigationLink", "NavigationStack", "navigator", "session.signOut", "session.api.run(", "fullScreenCover"] { #expect(!hub.contains(forbidden), "\(forbidden)") }
        #expect(me.components(separatedBy: "LegalSafariSheet(").count - 1 == 1)
    }

    @Test(.enabled(if: LegalSafariSheetTests.appSources != nil)) func theSheetIsTheSystemBrowserWithTheSystemDoneAndNoOtherBehavior() {
        let sheet = Self.source("LegalSafariSheet.swift")
        #expect(sheet.contains("import SafariServices") && sheet.contains("SFSafariViewController(url: url, configuration: configuration)"))
        #expect(sheet.contains("controller.dismissButtonStyle = .done") && sheet.contains("controller.delegate = context.coordinator") && sheet.contains("func safariViewControllerDidFinish(_ controller: SFSafariViewController) {") && sheet.contains("let done = onDone") && sheet.contains("Task { @MainActor in done() }") && !sheet.contains("assumeIsolated"))
        #expect(sheet.contains("configuration.entersReaderIfAvailable = false"))
        for forbidden in ["URLSession", "UIApplication", "open(", "openURL", "WKWebView", "Navigator", "SessionStore", "AppLink", "NavigationLink", "UserDefaults"] { #expect(!sheet.contains(forbidden), "\(forbidden)") }
    }
}
