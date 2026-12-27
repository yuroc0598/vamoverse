import SwiftUI
import VamoKit

struct ReplyPrivatelyFooter: View {
    let text: String
    let thread: Conversation.Thread
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @Environment(Navigator.self) private var navigator
    @State private var busy = false

    var body: some View {
        VStack(spacing: 8) {
            Text(text)
                .font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                .multilineTextAlignment(.center)
                .frame(maxWidth: .infinity, minHeight: 44)
            if thread.replyPrivately?.providerId != nil {
                Button(GroupChatCopy.reply) { Task { await reply() } }
                    .buttonStyle(EPButtonStyle(role: .secondary, fillsWidth: false))
                    .disabled(busy)
                    .accessibilityIdentifier("conversation.replyPrivately")
            }
        }
        .padding(.horizontal).padding(.vertical, 8)
        .background(.bar)
        .accessibilityIdentifier("conversation.restricted")
    }

    private func reply() async {
        guard !busy, let providerId = thread.replyPrivately?.providerId else { return }
        busy = true
        defer { busy = false }
        do throws(APIError) {
            let started: ThreadStarted = try await session.api.run(.startThread, StartThreadInput(providerId: providerId))
            let prefill = GroupChatCopy.replyPrefill(classTitle: thread.title)
            navigator.open(.conversation(id: started.threadId), isProvider: session.account?.isProvider ?? false)
            Task {
                try? await Task.sleep(for: .milliseconds(350))
                NotificationCenter.default.post(name: Notification.Name("vv.prefillComposer"), object: nil, userInfo: ["threadId": started.threadId, "text": prefill])
            }
        } catch {
            session.handle(error)
            toasts.error(error)
        }
    }
}
