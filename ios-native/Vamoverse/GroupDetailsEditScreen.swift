import SwiftUI
import VamoKit

struct GroupDetailsEditScreen: View {
    let threadId: String
    let opened: GroupContext
    let context: @MainActor () -> GroupContext
    let adopt: @MainActor (GroupDetails) -> Void
    @Environment(\.dismiss) private var dismiss
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @State private var draft: GroupDetailsEditDraft
    @State private var busy = false
    @State private var attempted = false
    @State private var notice: Notice?

    private enum Notice { case refreshFailed, unconfirmed }

    init(threadId: String, details: GroupDetails, opened: GroupContext, context: @escaping @MainActor () -> GroupContext, adopt: @escaping @MainActor (GroupDetails) -> Void) {
        self.threadId = threadId
        self.opened = opened
        self.context = context
        self.adopt = adopt
        _draft = State(initialValue: GroupDetailsEditDraft(details: details))
    }

    var body: some View { chatBody.chatScreen() }

    @ViewBuilder private var chatBody: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                fieldBox(GroupDetailsEditCopy.time) {
                    TextField(GroupDetailsEditCopy.time, text: $draft.time, prompt: Text(GroupDetailsEditCopy.time).foregroundStyle(SagePaint.secondaryText))
                        .textFieldStyle(.plain)
                        .accessibilityIdentifier("edit.time")
                }
                problemLine(.time)
                fieldBox(GroupDetailsEditCopy.place) {
                    TextField(GroupDetailsEditCopy.place, text: $draft.place, prompt: Text(GroupDetailsEditCopy.place).foregroundStyle(SagePaint.secondaryText))
                        .textFieldStyle(.plain)
                        .accessibilityIdentifier("edit.place")
                }
                problemLine(.place)
                fieldBox(GroupDetailsEditCopy.description, minHeight: 66) {
                    MultilineField(label: GroupDetailsEditCopy.description, text: $draft.description, lines: 2...6, identifier: "edit.description")
                }
                problemLine(.description)
                fieldBox(GroupDetailsEditCopy.plan, minHeight: 66) {
                    MultilineField(label: GroupDetailsEditCopy.plan, text: $draft.plan, lines: 2...6, identifier: "edit.plan")
                }
                problemLine(.plan)
                if let notice {
                    Text(notice == .refreshFailed ? GroupDetailsEditCopy.savedRefreshFailed : GroupDetailsEditCopy.saveUnconfirmed)
                        .epText(.secondary)
                        .accessibilityIdentifier("edit.notice")
                    if notice == .refreshFailed {
                        Button(GroupDetailsEditCopy.retryRead) { Task { await retryRead() } }
                            .frame(minHeight: 44)
                            .disabled(busy)
                            .accessibilityIdentifier("edit.retryRead")
                    }
                }
                Button(GroupDetailsEditCopy.save) { endEditingThen { Task { await save() } } }
                    .frame(minHeight: 44)
                    .buttonStyle(EPButtonStyle(role: .primary))
                    .disabled(busy || notice == .refreshFailed || !live)
                    .accessibilityIdentifier("edit.save")
            }
            .padding()
        }
        .navigationTitle(GroupDetailsEditCopy.title)
        .navigationBarTitleDisplayMode(.inline)
    }

    private func fieldBox<Field: View>(_ label: String, minHeight: CGFloat? = nil, @ViewBuilder _ field: () -> Field) -> some View {
        VStack(alignment: .leading, spacing: 7) {
            HStack(spacing: 4) {
                editIcon(label)
                Text(label).font(.footnote).epText(.primary)
            }
            EPFieldBox {
                if let minHeight {
                    field().frame(minHeight: minHeight, alignment: .topLeading)
                } else {
                    field()
                }
            }
        }
    }

    private func editIcon(_ label: String) -> some View {
        let symbol: String
        switch label {
        case GroupDetailsEditCopy.time: symbol = "clock"
        case GroupDetailsEditCopy.place: symbol = "mappin.and.ellipse"
        case GroupDetailsEditCopy.description: symbol = "text.alignleft"
        case GroupDetailsEditCopy.plan: symbol = "list.bullet"
        default: symbol = "circle"
        }
        return Image(systemName: symbol).font(.footnote).foregroundStyle(EP.green).accessibilityHidden(true)
    }

    private var live: Bool { opened.accepts(context()) }

    @ViewBuilder private func problemLine(_ field: GroupDetailsEditDraft.Field) -> some View {
        if let problem = draft.problem(field), attempted || problem != .blank {
            Text(Self.text(for: problem))
                .font(.footnote)
                .epText(.destructive)
                .accessibilityIdentifier("edit.problem")
        }
    }

    private static func text(for problem: GroupDetailsEditDraft.Problem) -> String {
        switch problem {
        case .blank: return GroupDetailsEditCopy.needTimeAndPlace
        case .tooLong(let limit): return GroupDetailsEditCopy.tooLong(limit)
        }
    }

    private func save() async {
        guard !busy, opened.accepts(context()) else { return }
        guard let input = draft.input(threadId: threadId) else {
            attempted = true
            if draft.problem(.time) == .blank || draft.problem(.place) == .blank { toasts.alert = GroupDetailsEditCopy.needTimeAndPlace }
            return
        }
        busy = true
        notice = nil
        defer { busy = false }
        let api = session.api
        let id = threadId
        let started = opened
        let current = context
        let stillCurrent: @Sendable () async -> Bool = { await MainActor.run { started.accepts(current()) } }
        let outcome = await GroupDetailsEdit.run(
            threadId: id,
            save: { try await api.runBound(.messagesUpdateGroupDetails, input, stillCurrent: stillCurrent) },
            read: { try await api.runBound(.messagesGroupDetails, ThreadIdInput(threadId: id), stillCurrent: stillCurrent) })
        guard started.accepts(context()) else { return }
        switch outcome {
        case .notSent:
            break
        case .saved(let fresh, let changed):
            if changed { session.dataChanged() }
            adopt(fresh)
            toasts.success(GroupDetailsEditCopy.saved)
            dismiss()
        case .savedButRefreshFailed(let changed):
            if changed { session.dataChanged() }
            notice = .refreshFailed
        case .rejected(let error):
            session.handle(error)
            toasts.error(error)
        case .unconfirmed(let reconciled):
            if let reconciled { adopt(reconciled) }
            notice = .unconfirmed
        }
    }

    private func retryRead() async {
        guard !busy, opened.accepts(context()) else { return }
        busy = true
        defer { busy = false }
        let api = session.api
        let id = threadId
        let started = opened
        let current = context
        let stillCurrent: @Sendable () async -> Bool = { await MainActor.run { started.accepts(current()) } }
        do {
            let read = try await api.runBound(.messagesGroupDetails, ThreadIdInput(threadId: id), stillCurrent: stillCurrent)
            guard started.accepts(context()) else { return }
            guard let fresh = GroupDetailsEdit.verified(read, threadId: id) else { return }
            adopt(fresh)
            toasts.success(GroupDetailsEditCopy.saved)
            dismiss()
        } catch {
            guard started.accepts(context()) else { return }
            session.handle(error)
        }
    }
}
