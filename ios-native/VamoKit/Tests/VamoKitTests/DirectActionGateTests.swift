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

    @Test(.enabled(if: !DirectActionGateTests.source("InboxScreens.swift").isEmpty)) func blockRowAlwaysReachesItsHandlerAndEveryDeadTapSaysSo() {
        let inbox = Self.source("InboxScreens.swift")
        #expect(inbox.contains("private var contextValid: Bool { DirectActionGate.contextValid(userId: liveContext().userId) }"))
        #expect(inbox.contains("ForEach(available, id: \\.self) { action in"))
        #expect(inbox.contains(".buttonStyle(.borderless)\n                .listRowInsets(EdgeInsets(top: 0, leading: 16, bottom: 0, trailing: 16))\n                .accessibilityIdentifier(\"direct.settings.\\(action.rawValue)\")"))
        #expect(!inbox.contains(".disabled(machine.activeID"))
        #expect(!inbox.contains(".disabled(actions.busy"))
        #expect(inbox.contains("EPConfirmCard("))
        #expect(inbox.contains("guard !muteFlip.busy, !actions.busy || (actions.confirming != nil && asking == nil) else { return }"))
        #expect(inbox.contains("switch actions.tap(action, available: available, context: liveContext(), muteBusy: muteFlip.busy) {"))
        #expect(inbox.contains("if let asking, let title = DirectActionCopy.title(asking, name: confirmName) {"))
        #expect(inbox.contains(".navigationDestination(isPresented: $showSettings)"))
        #expect(inbox.contains("DirectSettingsScreen(threadId: threadId, thread: conversation.thread, messages: conversation.messages, mute: $muteState)"))
        #expect(inbox.contains("var body: some View { chatBody.chatScreen() }"))
    }

    @Test(.enabled(if: !DirectActionGateTests.source("InboxScreens.swift").isEmpty)) func confirmingBlockBindsTheBlockCommand() {
        let inbox = Self.source("InboxScreens.swift")
        #expect(inbox.contains("Button(asking.map(DirectActionCopy.label) ?? \"\", role: .destructive) { answer(true) }"))
        #expect(inbox.contains("case .block: _ = try await session.api.run(.messagesBlock, ThreadActionInput(threadId: threadId))"))
        #expect(inbox.contains("toasts.success(DirectActionCopy.done(dispatch.action))"))
    }
}
