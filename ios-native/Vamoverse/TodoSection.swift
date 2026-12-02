import SwiftUI
import VamoKit

struct TodoSection: View {
    let list: TodoList
    let reload: @MainActor () async -> Void

    var body: some View {
        if !list.cards.isEmpty {
            Section {
                ForEach(list.cards) { card in TodoCardRow(card: card, reload: reload) }
            } header: {
                Text(list.cards.isEmpty ? "To do" : "To do · \(list.cards.count)")
            }
        }
    }
}

private struct TodoCardRow: View {
    let card: TodoList.Card
    let reload: @MainActor () async -> Void
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @Environment(Navigator.self) private var navigator
    @State private var confirming: TodoList.Action?
    @State private var busy = false

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Button { open(card.path) } label: {
                VStack(alignment: .leading, spacing: 2) {
                    Text(card.text).font(.subheadline).foregroundStyle(.primary).fixedSize(horizontal: false, vertical: true)
                    if let detail = card.detail { Text(detail).font(.caption).foregroundStyle(.secondary) }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("todo.\(card.kind)")
            if let action = confirming, let confirm = action.confirm {
                Text(confirm.text).font(.subheadline).fixedSize(horizontal: false, vertical: true).accessibilityIdentifier("todo.confirm")
                HStack {
                    Button(confirm.confirmLabel) { Task { await run(action) } }
                        .buttonStyle(.borderedProminent)
                        .accessibilityIdentifier("todo.confirm.yes")
                    Button("Back") { confirming = nil }
                        .buttonStyle(.bordered)
                        .accessibilityIdentifier("todo.confirm.back")
                }
                .controlSize(.large)
            } else if !card.actions.isEmpty {
                HStack {
                    ForEach(card.actions, id: \.key) { action in
                        if action.style == "primary" {
                            Button(action.label) { tap(action) }.buttonStyle(.borderedProminent).accessibilityIdentifier("todo.\(card.kind).\(action.key)")
                        } else {
                            Button(action.label) { tap(action) }.buttonStyle(.bordered).accessibilityIdentifier("todo.\(card.kind).\(action.key)")
                        }
                    }
                }
                .controlSize(.large)
            }
        }
        .disabled(busy)
        .padding(.vertical, 4)
    }

    private func open(_ path: String) {
        navigator.open(AppLink.parse(path), isProvider: session.account?.isProvider ?? false)
    }

    private func tap(_ action: TodoList.Action) {
        if let path = action.path { open(path); return }
        if action.confirm != nil { confirming = action; return }
        Task { await run(action) }
    }

    private func run(_ action: TodoList.Action) async {
        guard let name = action.command else { return }
        busy = true
        defer { busy = false }
        let input = action.input ?? .object([:])
        if let output = await perform(session, toasts, { () async throws(APIError) in try await session.api.run(Command<JSONValue, JSONValue>(name), input) }) {
            confirming = nil
            if case .object(let fields) = output, case .string(let message)? = fields["message"], !message.isEmpty { toasts.success(message) }
            await reload()
        }
    }
}
