import Foundation
import Testing
@testable import VamoKit

struct GroupDetailsNotificationsTests {
    private static let appSources: URL? = {
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { directory.deleteLastPathComponent() }
        let candidate = directory.appendingPathComponent("Vamoverse", isDirectory: true)
        return FileManager.default.fileExists(atPath: candidate.appendingPathComponent("GroupDetailsScreen.swift").path) ? candidate : nil
    }()

    private static func source(_ name: String) -> String {
        guard let root = appSources else { return "" }
        return (try? String(contentsOf: root.appendingPathComponent(name), encoding: .utf8)) ?? ""
    }

    @Test(.enabled(if: GroupDetailsNotificationsTests.appSources != nil)) func theDetailsShowANotificationsRowIntoTheSharedScreen() {
        let details = Self.source("GroupDetailsScreen.swift")
        for token in ["DetailsNotificationsRow(threadId: threadId, context: context)",
                      "GroupSettingsRowLabel(title: NotifyCopy.title, summary: NotifyOptions.summary(setting))",
                      ".accessibilityIdentifier(\"details.notifications\")",
                      "VStack(spacing: 0) {",
                      ".onAppear { Task { await reload() } }",
                      "NotificationsScreen(threadId: threadId, notify: $notify, mute: $mute, context: context, reconcile:"] {
            #expect(details.contains(token), "\(token)")
        }
        #expect(!details.contains(".task { await reload() }"), "single reload path: no .task competing with .onAppear")
        let inbox = Self.source("InboxScreens.swift")
        #expect(inbox.contains("struct NotificationsScreen: View {"))
        #expect(!inbox.contains("private struct NotificationsScreen: View {"))
    }
}
