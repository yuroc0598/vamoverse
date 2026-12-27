import SwiftUI
import VamoKit

struct GroupReportScreen: View {
    let threadId: String
    let opened: GroupContext
    let context: @MainActor () -> GroupContext
    let lost: @MainActor () async -> Void
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @Environment(\.dismiss) private var dismiss
    @State private var flow = GroupReportFlow()
    @State private var live = GroupReportLive()
    @State private var asking: GroupReportReason?

    var body: some View {
        GroupSettingsShell(title: GroupReportCopy.title, groupTitle: nil) { listBody }
        .toastLayer(toasts)
    }

    private var listBody: some View {
        List {
            ForEach(GroupReportReason.allCases, id: \.self) { reason in
                Button {
                    guard !flow.isSending, opened.accepts(context()) else { return }
                    flow.choose(reason)
                    asking = reason
                } label: {
                    Text(reason.label).epText(.primary).frame(maxWidth: .infinity, minHeight: 44, alignment: .leading).contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .epRow()
                .disabled(flow.isSending)
                .accessibilityIdentifier("group.report.\(reason.rawValue)")
            }
        }
        .overlay {
            if let reason = asking {
                EPConfirmCard(
                    title: GroupReportCopy.confirmTitle,
                    message: GroupReportCopy.confirmMessage,
                    actionLabel: GroupReportCopy.confirmButton,
                    cardId: "group.report.card",
                    goId: "group.report.confirm",
                    backId: "group.report.back",
                    onAction: {
                        let intended = context()
                        guard opened.accepts(intended), let ticket = flow.begin(), ticket.reason == reason else { return }
                        live.start(ticket.id)
                        Task { await send(ticket, intended: intended) }
                    },
                    onBack: { asking = nil; flow.back() },
                    backLabel: GroupReportCopy.back
                )
            }
        }
        .onChange(of: context()) { _, _ in
            live.end()
            flow.reset()
            asking = nil
            dismiss()
        }
        .onDisappear {
            live.end()
            asking = nil
            flow.reset()
        }
    }

    private func send(_ ticket: (id: Int, reason: GroupReportReason), intended: GroupContext) async {
        let bound = GroupReport.stillCurrent(live: live, id: ticket.id, intended: intended, current: context)
        let submission = await GroupReport.submit(session.api, threadId: threadId, reason: ticket.reason, stillCurrent: bound)
        guard live.isLive(ticket.id), flow.finish(id: ticket.id), !Task.isCancelled, intended.accepts(context()) else { return }
        live.end()
        switch submission.outcome {
        case .saved:
            toasts.success(GroupReportCopy.saved)
            dismiss()
        case .retryable, .unknown:
            if let shown = GroupReport.failure(submission.outcome) { toasts.error(shown) }
        case .definite:
            if let shown = GroupReport.failure(submission.outcome) { toasts.error(shown) }
            dismiss()
            await lost()
        case .unauthorized:
            if let failure = submission.error { session.handle(failure) }
        case .superseded:
            break
        }
    }
}
