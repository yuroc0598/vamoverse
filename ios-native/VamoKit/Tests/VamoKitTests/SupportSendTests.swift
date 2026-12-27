import Foundation
import Testing
@testable import VamoKit

struct SupportSendTests {
    @Test func theCommandAndCopyAreTheApprovedOnes() throws {
        #expect(Call.sendSupportMessage.operation == .sendSupportMessage)
        #expect(ContactUsCopy.rowTitle == "Contact us")
        #expect(ContactUsCopy.title == "Send a message")
        #expect(ContactUsCopy.fieldLabel == "Message")
        #expect(ContactUsCopy.placeholder == "How can we help?")
        #expect(ContactUsCopy.send == "Send")
        let body = try JSONEncoder().encode(SupportSendInput(message: "Hello"))
        #expect(String(decoding: body, as: UTF8.self) == #"{"message":"Hello"}"#)
        let sent = try VamoJSON.decoder().decode(SupportSent.self, from: Data(#"{"id":"spm_1","createdAt":"2026-12-08T10:00:00.000Z"}"#.utf8))
        #expect(sent == SupportSent(id: "spm_1"))
    }

    @Test func aMessageIsTrimmedAndOnlyASendableOneIsSent() {
        #expect(ContactUsCopy.prepared("  I need help  \n") == "I need help")
        #expect(ContactUsCopy.prepared("") == nil)
        #expect(ContactUsCopy.prepared(" \n\t ") == nil)
        #expect(ContactUsCopy.prepared(String(repeating: "x", count: 2000)) != nil)
        #expect(ContactUsCopy.prepared(String(repeating: "x", count: 2001)) == nil)
    }

    @Test func theEditorNeverHoldsMoreThanTheServerAccepts() {
        let long = String(repeating: "é", count: 2500)
        #expect(ContactUsCopy.clamped(long).utf16.count == 2000)
        #expect(ContactUsCopy.clamped("short") == "short")
        let emoji = String(repeating: "🎾", count: 1200)
        let cut = ContactUsCopy.clamped(emoji)
        #expect(cut.utf16.count <= 2000)
        #expect(cut.utf16.count % 2 == 0)
        #expect(cut.allSatisfy { $0 == "🎾" })
    }

    @Test func theHelpCenterTopicsAndTheLegalLinksAreUnchanged() {
        let topics = MeLayout.helpCenter.map(\.title)
        let legal = MeLayout.legalURLs(base: URL(string: "http://127.0.0.1:3000")!).map(\.title)
        #expect(topics == ["Bookings", "Payments"])
        #expect(legal == ["Terms", "Privacy"])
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

    @Test(.enabled(if: SupportSendTests.appSources != nil)) func helpListsTheTopicsAndOneContactRowAndTheScreenSendsThroughTheSupportCommand() {
        let help = Self.source("HelpSupportScreens.swift")
        #expect(help.contains("ForEach(MeLayout.helpCenter, id: \\.title)"))
        #expect(help.contains("EPSectionHeading(entry.title)"))
        #expect(help.contains("NavigationLink(value: AppLink.contactUs)"))
        #expect(help.contains("EPRowLabel(title: ContactUsCopy.rowTitle, symbol: \"envelope\", iconStyle: .plain, emphasis: true, minHeight: EmeraldPearl.Geometry.cardRowHeight) { EPChevron() }"))
        #expect(help.components(separatedBy: "AppLink.contactUs").count - 1 == 1)
        #expect(help.contains(".accessibilityIdentifier(\"help.contactUs\")"))
        #expect(help.contains("session.api.run(.sendSupportMessage, SupportSendInput(message: message))"))
        #expect(help.contains("ContactUsCopy.prepared(text)"))
        #expect(help.contains("text = ContactUsCopy.clamped($0)") || help.contains("ContactUsCopy.clamped(value)"))
        #expect(!help.contains("mailto") && !help.contains("MFMailCompose") && !help.contains("openURL"))
        let me = Self.source("MeScreen.swift")
        #expect(!me.contains("struct HelpScreen: View {") && !me.contains("struct ContactUsScreen: View {"))
    }
}
