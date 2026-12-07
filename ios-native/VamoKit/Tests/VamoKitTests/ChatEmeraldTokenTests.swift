import Foundation
import Testing
@testable import VamoKit

struct ChatEmeraldTokenTests {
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

    private static func count(of needle: String, in text: String) -> Int { text.components(separatedBy: needle).count - 1 }

    @Test func theAnchorIsPresentWhenTheVerificationRunRequiresIt() {
        let required = ProcessInfo.processInfo.environment["VAMO_REQUIRE_APP_SOURCES"] == "1"
        #expect(Self.appSources != nil || !required, "the app sources are reachable")
    }

    @Test(.enabled(if: ChatEmeraldTokenTests.appSources != nil)) func theChatStylesReadTheFoundationTokensOnlyInsideFoundationContainers() {
        let look = Self.source("ChatLook.swift")
        #expect(look.contains("extension View {\n    func chatScreen() -> some View { EPScreen { self } }\n}"), "one shared wrapper over EPScreen")
        #expect(Self.count(of: "@Environment(\\.epActive) private var ep", in: look) >= 9, "bubble, badge, field, bar, send, strip, author, direct settings and request thumb read epActive")
        #expect(look.contains("if ep { return mine ? EP.green : EP.pearl }"), "own bubbles Emerald, others Pearl")
        #expect(look.contains(".foregroundStyle(mine ? Color.white : (ep ? EP.ink : (scheme == .light ? CalendarPalette.ink : Color.primary)))"))
        #expect(look.contains(".background(ep ? EP.red : (scheme == .light ? ChatLook.unread : Color.accentColor), in: Capsule())"))
        #expect(look.contains("struct ChatHeaderDivider: View {"), "the legacy divider is kept by the frame and removed with the Group thread slice")
        for name in ["ChatLook.swift", "InboxScreens.swift"] { let text = Self.source(name); #expect(!text.contains("preferredColorScheme") && !text.contains("overrideUserInterfaceStyle"), "no forced color scheme") }
    }
}
