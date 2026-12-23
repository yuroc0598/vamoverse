import SwiftUI
import VamoKit

struct TodoThreadScreen: View {
    @Environment(\.dismiss) private var dismiss
    @Environment(SessionStore.self) private var session
    @Environment(\.scenePhase) private var scenePhase
    @State private var gate = TodoReadGate<TodoThread>()
    @State private var doneOpen = false
    @State private var failed = false

    private var scope: TodoReadScope {
        let confirmed = session.account != nil && session.confirmedGeneration == session.signInGeneration
        return TodoReadScope(userId: confirmed ? session.account?.userId : nil, generation: session.signInGeneration)
    }

    var body: some View {
        EPPageScreen(title: nil, header: {
            EPPageHeader(title: TodoThreadCopy.title, back: { dismiss() })
        }) {
            content
        }
        .task { await load() }
        .onChange(of: session.dataVersion) { _, _ in Task { await load() } }
        .onChange(of: scenePhase) { _, phase in if phase == .active { Task { await load() } } }
        .onChange(of: scope) { _, current in
            gate.scopeChanged(current: current)
            doneOpen = false
            Task { await load() }
        }
        .accessibilityIdentifier("todo.thread")
    }

    @ViewBuilder private var content: some View {
        if let thread = gate.value(for: scope) {
            ScrollView {
                VStack(alignment: .leading, spacing: 12) {
                    openLabel(thread)
                    openCard(thread)
                    doneSection(thread)
                }
                .epSheetPadding()
                .padding(.vertical, 12)
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            .refreshable { await load() }
        } else if failed {
            VStack(spacing: 12) {
                Text(TodoThreadCopy.unavailable).epText(.secondary)
                Button(TodoThreadCopy.tryAgain) { Task { await load() } }.buttonStyle(EPButtonStyle(role: .primary, fillsWidth: false))
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .accessibilityIdentifier("todo.failed")
        } else {
            ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity).accessibilityIdentifier("todo.loading")
        }
    }

    private func openLabel(_ thread: TodoThread) -> some View {
        HStack(spacing: 8) {
            Text(TodoThreadCopy.open).font(.system(size: 15, weight: .bold)).epText(.primary)
            Text("\(thread.count)").font(.system(size: 13, weight: .semibold)).epText(.secondary)
                .accessibilityLabel("\(thread.count) open")
        }
        .frame(minHeight: 20, alignment: .leading)
        .accessibilityIdentifier("todo.count")
    }

    @ViewBuilder private func openCard(_ thread: TodoThread) -> some View {
        VStack(alignment: .leading, spacing: 13) {
            if thread.open.isEmpty {
                Text(TodoThreadCopy.empty).font(.system(size: 14)).epText(.secondary)
                    .padding(.vertical, 12)
                    .accessibilityIdentifier("todo.empty")
            }
            ForEach(thread.open) { item in
                TodoThreadRow(item: item, reload: load)
                    .todoCard()
            }
        }
    }

    @ViewBuilder private func doneSection(_ thread: TodoThread) -> some View {
        Button { doneOpen.toggle() } label: {
            HStack(spacing: 9) {
                Text(TodoThreadCopy.doneToggle(count: thread.done.count)).font(.system(size: 14, weight: .semibold)).epText(.primary)
                Spacer(minLength: 0)
                Image(systemName: "chevron.right").font(.system(size: 13, weight: .semibold)).epText(.accent)
                    .rotationEffect(.degrees(doneOpen ? 90 : 0))
                    .accessibilityHidden(true)
            }
            .frame(minHeight: 47)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("todo.done.toggle")
        .accessibilityValue(doneOpen ? "Expanded" : "Collapsed")
        .epRow()
        if doneOpen {
            if thread.done.isEmpty {
                Text(TodoThreadCopy.noDone).font(.system(size: 14)).epText(.secondary).padding(.vertical, 12)
                    .accessibilityIdentifier("todo.done.empty")
                    .epRow()
            }
            VStack(spacing: 13) {
                ForEach(thread.done) { item in
                    TodoThreadRow(item: item, reload: load)
                        .todoCard()
                }
            }
        }
    }

    private func load() async {
        while let ticket = gate.begin(current: scope) {
            let fetched = try? await session.api.run(.getTodoThread, NoInput())
            if !gate.finish(ticket, result: fetched, current: scope) { break }
            if fetched == nil { break }
        }
        failed = gate.value(for: scope) == nil
    }
}

struct TodoThreadRow: View {
    let item: TodoThread.Item
    let reload: @MainActor () async -> Void
    @Environment(SessionStore.self) private var session
    @Environment(Navigator.self) private var navigator

    var body: some View {
        HStack(alignment: .top, spacing: 12) {
            EPCheck(isDone: false).padding(.top, 14)
            VStack(alignment: .leading, spacing: 4) {
                Button {
                    navigator.open(AppLink.todoItem(id: item.id), isProvider: session.account?.isProvider ?? false)
                } label: {
                    TodoThreadSummary(item: item).frame(maxWidth: .infinity, alignment: .leading).contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("todo.row.\(item.id)")
                TodoThreadActionLine(item: item, reload: reload)
            }
        }
        .padding(.vertical, 4)
    }
}

struct TodoThreadSummary: View {
    let item: TodoThread.Item

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            HStack(spacing: 8) {
                Text(todoKindLabel(item.kind)).font(.system(size: 11, weight: .semibold)).foregroundStyle(EP.green).textCase(.uppercase)
                    .accessibilityIdentifier("todo.type.\(item.id)")
                Spacer(minLength: 8)
                Text(TodoThreadLayout.moment(item.at, now: Date(), timeZone: TimeZone(identifier: defaultTimeZone) ?? .current))
                    .font(.system(size: 11)).epText(.secondary).lineLimit(1)
                    .accessibilityIdentifier("todo.time.\(item.id)")
            }
            Text(item.title).font(.system(size: 15, weight: .semibold)).epText(.primary).multilineTextAlignment(.leading)
            Text(item.secondLine).font(.system(size: 13)).epText(.secondary).fixedSize(horizontal: false, vertical: true)
        }
        .frame(minHeight: 44, alignment: .leading)
        .accessibilityElement(children: .combine)
    }
}

private extension View {
    func todoCard() -> some View {
        self
            .padding(12)
            .background(EP.white, in: RoundedRectangle(cornerRadius: EmeraldPearl.Geometry.cardRadius, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: EmeraldPearl.Geometry.cardRadius, style: .continuous).strokeBorder(EP.hairline, lineWidth: 1))
    }
}

private func todoKindLabel(_ kind: String) -> String {
    switch kind {
    case "invite", "invite_series", "event_invite": return "Invite"
    case "pay", "claim", "claim_check": return "Payment"
    case "attendance": return "Attendance"
    case "offer", "move_ok", "join_request", "waiting": return "Booking"
    default: return "Booking"
    }
}

struct TodoThreadActionLine: View {
    let item: TodoThread.Item
    let reload: @MainActor () async -> Void
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @Environment(Navigator.self) private var navigator
    @State private var confirming: TodoList.Action?
    @State private var busy = false

    var body: some View {
        if let action = confirming, let confirm = action.confirm {
            VStack(alignment: .leading, spacing: 8) {
                Text(confirm.text).font(.system(size: 14)).epText(.primary).fixedSize(horizontal: false, vertical: true)
                    .accessibilityIdentifier("todo.confirm")
                HStack(spacing: 6) {
                    Button(confirm.confirmLabel) { Task { await run(action) } }
                        .buttonStyle(EPButtonStyle(role: .primary, fillsWidth: false))
                        .accessibilityIdentifier("todo.confirm.yes")
                    Button(TodoThreadCopy.cancel) { confirming = nil }
                        .buttonStyle(EPButtonStyle(role: .secondary, fillsWidth: false))
                        .accessibilityIdentifier("todo.confirm.back")
                }
            }
            .disabled(busy)
        } else if item.primary != nil || shownSecondary != nil {
            HStack(spacing: 16) {
                if let primary = item.primary { button(primary, role: .primary) }
                if let secondary = shownSecondary { textButton(secondary, role: item.secondaryIsDestructive ? .destructive : .secondary) }
            }
            .frame(maxWidth: .infinity, alignment: .center)
            .disabled(busy)
        }
    }

    private var shownSecondary: TodoList.Action? { item.kind == "attendance" ? nil : item.secondary }

    private func button(_ action: TodoList.Action, role: EPButtonRole) -> some View {
        Button(action.label) { tap(action) }
            .font(.subheadline.weight(.semibold))
            .foregroundStyle(EP.white)
            .padding(.horizontal, item.kind == "attendance" ? 6 : 10)
            .frame(minHeight: 44)
            .background(EP.green, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
            .accessibilityIdentifier("todo.\(item.kind).\(action.key)")
    }

    private func textButton(_ action: TodoList.Action, role: EPButtonRole) -> some View {
        Button(action.label) { tap(action) }
            .font(.subheadline.weight(.semibold))
            .foregroundStyle(role == .destructive ? EP.red : EP.green)
            .frame(minHeight: 44)
            .accessibilityIdentifier("todo.\(item.kind).\(action.key)")
    }

    private func tap(_ action: TodoList.Action) {
        switch TodoActionPlan.plan(action, confirmed: false) {
        case .open(let path):
            navigator.open(AppLink.parse(path), isProvider: session.account?.isProvider ?? false)
        case .confirm:
            confirming = action
        case .run:
            Task { await run(action) }
        case .messageRequest, .unavailable:
            break
        }
    }

    private func run(_ action: TodoList.Action) async {
        guard !busy, case .run(let request) = TodoActionPlan.plan(action, confirmed: true) else { return }
        busy = true
        defer { busy = false }
        if let output = await perform(session, toasts, { () async throws(APIError) in try await session.api.runAction(request.method, request.path, request.body, as: JSONValue.self) }) {
            confirming = nil
            if case .object(let fields) = output, case .string(let message)? = fields["message"], !message.isEmpty { toasts.success(message) }
            await reload()
        }
    }
}
