import SwiftUI
import VamoKit

struct TodoSection: View {
    let list: TodoList
    let reload: @MainActor () async -> Void
    var coachLayout = false
    @Environment(SessionStore.self) private var session
    @Environment(Navigator.self) private var navigator

    private var slots: [TodoRowSlot] {
        let present = Set(list.cards.map(\.id))
        var heldPositions: [String: Int] = [:]
        for key in session.letIn.lines.keys where !present.contains(key) { heldPositions[key] = session.letInPositions[key] ?? 0 }
        return TodoHeldRows.order(cardIds: list.cards.map(\.id), held: heldPositions)
    }

    private var navigationSignature: String {
        "\(navigator.selected.rawValue)|\(navigator.paths[navigator.selected]?.count ?? 0)|\(navigator.sheet == nil ? 0 : 1)"
    }

    var body: some View {
        let rows = slots
        if !rows.isEmpty {
            Section {
                ForEach(rows) { slot in
                    switch slot {
                    case .card(let id, let index):
                        if let line = session.letIn.confirmation(for: id) {
                            LetInConfirmedRow(line: line)
                        } else if let card = list.cards.first(where: { $0.id == id }) {
                            TodoCardRow(card: card, position: index, reload: reload, coachLayout: coachLayout)
                        }
                    case .held(let id):
                        if let line = session.letIn.confirmation(for: id) { LetInConfirmedRow(line: line) }
                    }
                }
            } header: { SageCopy {
                Text(TodoLayout.heading(cardCount: list.cards.count, coach: coachLayout)).calendarHeaderCase()
            } }
            .calendarRowBackground()
            .onChange(of: navigationSignature) { _, _ in session.clearLetIn() }
        }
    }
}

private struct LetInConfirmedRow: View {
    let line: String

    var body: some View {
        Text(line)
            .font(.subheadline)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.vertical, 4)
            .accessibilityElement(children: .combine)
            .accessibilityIdentifier("todo.letIn.confirmed")
    }
}

private struct TodoCardRow: View {
    let card: TodoList.Card
    let position: Int
    let reload: @MainActor () async -> Void
    var coachLayout = false
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @Environment(Navigator.self) private var navigator
    @State private var confirming: TodoList.Action?
    @State private var busy = false

    var body: some View {
        if coachLayout {
            HStack(alignment: .top, spacing: TodoLayout.coachAvatarGap) {
                if let person = card.person { Avatar(name: person.name, photoUrl: person.photoUrl, size: TodoLayout.coachAvatarSize) }
                column(showsAvatar: false)
            }
            .disabled(busy)
            .padding(.vertical, 4)
        } else {
            column(showsAvatar: true)
                .disabled(busy)
                .padding(.vertical, 4)
        }
    }

    private func column(showsAvatar: Bool) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            Button { open(card.path) } label: {
                HStack(alignment: .top, spacing: 10) {
                    if showsAvatar { if let person = card.person { Avatar(name: person.name, photoUrl: person.photoUrl, size: 32) } }
                    VStack(alignment: .leading, spacing: 2) {
                        Text(card.text).font(.subheadline).foregroundStyle(CalendarInkStyle()).fixedSize(horizontal: false, vertical: true)
                        if let detail = card.detail { Text(detail).font(.caption).foregroundStyle(CalendarMutedStyle()) }
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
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
                        .buttonStyle(AppActionStyle(role: .primary))
                        .accessibilityIdentifier("todo.confirm.yes")
                    Button("Back") { confirming = nil }
                        .buttonStyle(AppActionStyle(role: .secondary))
                        .accessibilityIdentifier("todo.confirm.back")
                }
            } else if !card.actions.isEmpty {
                HStack {
                    ForEach(card.actions, id: \.key) { action in
                        Button(action.label) { tap(action) }
                            .buttonStyle(AppActionStyle(role: action.style == "primary" ? .primary : .secondary))
                            .accessibilityIdentifier("todo.\(card.kind).\(action.key)")
                    }
                }
            }
        }
    }

    private func open(_ path: String) {
        navigator.open(AppLink.parse(path), isProvider: session.account?.isProvider ?? false)
    }

    private func tap(_ action: TodoList.Action) {
        if let path = action.path { open(path); return }
        if action.confirm != nil { confirming = action; return }
        Task { await run(action) }
    }

    private func messageRequest(_ action: TodoList.Action) async {
        guard let request = action.request,
              let userId = session.account?.userId, session.confirmedGeneration == session.signInGeneration else { return }
        let generation = session.signInGeneration
        let tab = navigator.selected
        let link = navigator.currentLink
        func isCurrent() -> Bool {
            session.signInGeneration == generation && session.confirmedGeneration == generation &&
                session.account?.userId == userId && navigator.selected == tab && navigator.currentLink == link
        }
        do throws(APIError) {
            let started: ThreadStarted = try await session.api.runAction(request.method, request.path, request.body)
            guard isCurrent(), !started.threadId.isEmpty else { return }
            navigator.open(.conversation(id: started.threadId), isProvider: true)
        } catch {
            guard isCurrent() else { return }
            session.handle(error)
            toasts.error(error)
        }
    }

    private func run(_ action: TodoList.Action) async {
        guard !busy else { return }
        busy = true
        defer { busy = false }
        let request: TodoList.ActionRequest
        switch TodoActionPlan.plan(action, confirmed: true) {
        case .messageRequest:
            await messageRequest(action)
            return
        case .run(let planned):
            request = planned
        default:
            return
        }
        let isLetIn = action.key == "approve"
        if let output = await perform(session, toasts, refresh: !isLetIn, { () async throws(APIError) in try await session.api.runAction(request.method, request.path, request.body, as: JSONValue.self) }) {
            confirming = nil
            if isLetIn {
                let result = session.recordLetIn(rowKey: card.id, position: position, output: output)
                if let line = result.confirmation { AccessibilityNotification.Announcement(line).post() }
                session.dataChanged()
            } else if case .object(let fields) = output, case .string(let message)? = fields["message"], !message.isEmpty {
                toasts.success(message)
            }
            await reload()
        }
    }
}
