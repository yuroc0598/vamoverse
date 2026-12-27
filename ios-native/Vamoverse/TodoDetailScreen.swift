import SwiftUI
import VamoKit

struct TodoDetailScreen: View {
    @Environment(\.dismiss) private var dismiss
    let itemId: String
    @Environment(SessionStore.self) private var session
    @Environment(\.scenePhase) private var scenePhase
    @State private var item: TodoThread.Item?
    @State private var loadedFor: TodoReadScope?
    @State private var missing = false

    private var scope: TodoReadScope {
        let confirmed = session.account != nil && session.confirmedGeneration == session.signInGeneration
        return TodoReadScope(userId: confirmed ? session.account?.userId : nil, generation: session.signInGeneration)
    }

    private var visible: TodoThread.Item? { loadedFor == scope && scope.userId != nil ? item : nil }

    var body: some View {
        Group {
            if let item = visible, item.kind == "attendance", let sessionId = TodoAttendanceCopy.sessionId(for: item) {
                TodoAttendanceScreen(sessionId: sessionId, item: item)
            } else {
                EPPageScreen(title: nil, header: {
            EPPageHeader(title: TodoThreadCopy.detailsTitle, back: { dismiss() })
        }) {
                    content
                        .toolbar(.hidden, for: .navigationBar)
                }
            }
        }
        .task(id: itemId) { await load() }
        .onChange(of: session.dataVersion) { _, _ in Task { await load() } }
        .onChange(of: scenePhase) { _, phase in if phase == .active { Task { await load() } } }
        .onChange(of: scope) { _, _ in
            item = nil
            loadedFor = nil
            missing = false
            Task { await load() }
        }
        .accessibilityIdentifier("todo.detail")
    }

    @ViewBuilder private var content: some View {
        if let item = visible {
            ScrollView {
                VStack(alignment: .leading, spacing: 10) {
                    Text(item.title).font(.system(size: 15, weight: .semibold)).epText(.primary).fixedSize(horizontal: false, vertical: true)
                        .accessibilityAddTraits(.isHeader)
                        .accessibilityIdentifier("todo.detail.title")
                    Text(item.detail).font(.system(size: 13)).epText(.secondary).fixedSize(horizontal: false, vertical: true)
                        .accessibilityIdentifier("todo.detail.copy")
                    if item.kind == "join_request", let join = item.join {
                        let shown = JoinCardShown.shown(card: join, viewerIsCoach: session.account?.isProvider ?? false, fallbackZone: TimeZone(identifier: defaultTimeZone) ?? .current)
                        if let level = shown.level {
                            Text(level).font(.system(size: 13)).epText(.secondary).fixedSize(horizontal: false, vertical: true)
                                .accessibilityIdentifier("todo.detail.level")
                        }
                        Text(shown.price).font(.system(size: 13)).epText(.secondary)
                            .accessibilityIdentifier("todo.detail.price")
                        if let spots = shown.spots {
                            Text(spots).font(.system(size: 13)).epText(.secondary).fixedSize(horizontal: false, vertical: true)
                                .accessibilityIdentifier("todo.detail.spots")
                        }
                    }
                    if item.isDone, let outcome = item.outcome, !outcome.isEmpty {
                        HStack(spacing: 5) {
                            Image(systemName: "checkmark").font(.system(size: 12, weight: .bold)).accessibilityHidden(true)
                            Text("Done · \(outcome)")
                        }
                        .font(.system(size: 12, weight: .bold)).epText(.accent)
                        .accessibilityElement(children: .combine)
                        .accessibilityIdentifier("todo.detail.result")
                    } else if let pending = item.pending {
                        Text(pending).font(.system(size: 12, weight: .semibold)).epText(.secondary)
                            .accessibilityIdentifier("todo.detail.pending")
                    }
                    TodoThreadActionLine(item: item, reload: load)
                }
                .padding(.vertical, 16)
                .epSheetPadding()
                .frame(maxWidth: .infinity, alignment: .leading)
            }
        } else if missing {
            Text(TodoThreadCopy.unavailable).epText(.secondary)
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .accessibilityIdentifier("todo.detail.unavailable")
        } else {
            ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
        }
    }

    private func load() async {
        let started = scope
        guard started.userId != nil else { return }
        do throws(APIError) {
            let fresh = try await session.api.run(.getTodoItem, TodoItemInput(itemId: itemId))
            guard started == scope else { return }
            item = fresh
            loadedFor = started
            missing = false
        } catch {
            guard started == scope, !error.isSuperseded else { return }
            if error.reason == "not_found" || error.code == "not_found" { item = nil; missing = true }
            else if item == nil { missing = true }
            session.handle(error)
        }
    }
}
