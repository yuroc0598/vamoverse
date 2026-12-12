import Foundation
import Testing
@testable import VamoKit

struct DirectActionGateTests {
    private static let root: URL = {
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { directory.deleteLastPathComponent() }
        return directory.appendingPathComponent("Vamoverse", isDirectory: true)
    }()

    private static func source(_ name: String) -> String {
        (try? String(contentsOf: root.appendingPathComponent(name), encoding: .utf8)) ?? ""
    }

    @Test func aMissingUserIdIsNeverAValidActionContext() {
        #expect(!DirectActionGate.contextValid(userId: nil))
        #expect(DirectActionGate.contextValid(userId: "u1"))
        #expect(!DirectActionGate.contextValid(userId: ""))
    }

    @Test(.enabled(if: !DirectActionGateTests.source("InboxScreens.swift").isEmpty)) func blockRowStaysTappableWithoutAConfirmedContextAndSaysSoWhileItRevalidates() {
        let inbox = Self.source("InboxScreens.swift")
        #expect(inbox.contains("private var contextValid: Bool { DirectActionGate.contextValid(userId: liveContext().userId) }"))
        #expect(inbox.contains(".disabled(machine.activeID != nil || actions.busy)"))
        #expect(inbox.contains("if available.contains(action) && !contextValid {\n                toasts.warn(\"That didn’t go through — please try again.\")\n                Task { await session.reload() }\n            }"))
        #expect(inbox.contains(".task(id: contextValid) { if !contextValid { await session.reload() } }"))
        #expect(inbox.contains("if !contextValid {\n            Task { await session.reload() }\n            return\n        }"))
        #expect(inbox.contains(".navigationDestination(isPresented: $showSettings)"))
        #expect(inbox.contains("DirectSettingsScreen(threadId: threadId, thread: conversation.thread, mute: $muteState)"))
        #expect(inbox.contains(".alert(asking.flatMap { DirectActionCopy.title($0, name: confirmName) } ?? \"\""))
        #expect(inbox.contains("chatBody.chatScreen()\n        }\n        .alert(asking.flatMap"))
    }

    @Test(.enabled(if: !DirectActionGateTests.source("InboxScreens.swift").isEmpty)) func confirmingBlockBindsTheBlockCommand() {
        let inbox = Self.source("InboxScreens.swift")
        #expect(inbox.contains("Button(asking.map(DirectActionCopy.label) ?? \"\", role: .destructive) { answer(true) }"))
        #expect(inbox.contains("case .block: _ = try await session.api.run(.messagesBlock, ThreadActionInput(threadId: threadId))"))
        #expect(inbox.contains("toasts.success(DirectActionCopy.done(dispatch.action))"))
    }
}
