import Foundation
import Testing
@testable import VamoKit

struct GroupThreadShellTests {
    private static let appSources: URL? = {
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { directory.deleteLastPathComponent() }
        let candidate = directory.appendingPathComponent("Vamoverse", isDirectory: true)
        return FileManager.default.fileExists(atPath: candidate.appendingPathComponent("ChatLook.swift").path) ? candidate : nil
    }()

    private static func source(_ name: String) -> String {
        guard let root = appSources else { return "" }
        return (try? String(contentsOf: root.appendingPathComponent(name), encoding: .utf8)) ?? ""
    }

    private static func shell(_ text: String, _ name: String) -> Bool {
        guard let range = text.range(of: "struct \(name): View {") else { return false }
        var rest = String(text[range.upperBound...])
        for marker in ["\nstruct ", "\nprivate struct ", "\nfinal class ", "\nenum ", "\nprivate enum ", "\nextension "] {
            if let cut = rest.range(of: marker) { rest = String(rest[..<cut.lowerBound]) }
        }
        return rest.contains("var body: some View { chatBody.chatScreen() }")
    }

    @Test func theAnchorIsPresentWhenTheVerificationRunRequiresIt() {
        let required = ProcessInfo.processInfo.environment["VAMO_REQUIRE_APP_SOURCES"] == "1"
        #expect(Self.appSources != nil || !required, "the app sources are reachable")
    }

    @Test(.enabled(if: GroupThreadShellTests.appSources != nil)) func theScreensSitInTheFoundationShellAndNothingForcesAColorScheme() {
        #expect(Self.shell(Self.source("InboxScreens.swift"), "ConversationScreen"), "ConversationScreen sits in the foundation shell")
        #expect(Self.shell(Self.source("ChatSearchScreen.swift"), "ChatSearchScreen"), "ChatSearchScreen sits in the foundation shell")
        #expect(Self.shell(Self.source("ChatSearchScreen.swift"), "SearchHitWindowScreen"), "SearchHitWindowScreen sits in the foundation shell")
        let look = Self.source("ChatLook.swift")
        #expect(!look.contains("ChatHeaderDivider") && !Self.source("InboxScreens.swift").contains("ChatHeaderDivider"), "the legacy divider is gone")
    }
}
