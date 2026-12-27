import SwiftUI
import VamoKit

private struct TodoHostHeightKey: PreferenceKey {
    static let defaultValue: CGFloat = 0
    static func reduce(value: inout CGFloat, nextValue: () -> CGFloat) { value = max(value, nextValue()) }
}

struct CalendarTodoHost: View {
    let showing: Bool
    @Environment(SessionStore.self) private var session
    @Environment(\.scenePhase) private var scenePhase
    @State private var gate = TodoReadGate<TodoList>()
    @State private var contentHeight: CGFloat = 0

    private static let tallest: CGFloat = 280

    private var scope: TodoReadScope {
        let confirmed = session.account != nil && session.confirmedGeneration == session.signInGeneration
        return TodoReadScope(userId: confirmed ? session.account?.userId : nil, generation: session.signInGeneration)
    }

    private var visible: TodoList? {
        guard showing else { return nil }
        guard let todo = gate.value(for: scope) else { return nil }
        return !todo.cards.isEmpty || !session.letIn.lines.isEmpty ? todo : nil
    }

    var body: some View {
        VStack(spacing: 0) {
            Color.clear.frame(height: 0).accessibilityHidden(true)
                .task { await load() }
                .onChange(of: session.dataVersion) { _, _ in Task { await load() } }
                .onChange(of: scenePhase) { _, phase in if phase == .active { Task { await load() } } }
                .onChange(of: scope) { _, current in
                    gate.scopeChanged(current: current)
                    Task { await load() }
                }
            if let todo = visible {
                ScrollView {
                    VStack(alignment: .leading, spacing: 0) {
                        TodoSection(list: todo, reload: load, coachLayout: true)
                    }
                    .padding(.horizontal)
                    .padding(.vertical, 4)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(GeometryReader { proxy in
                        Color.clear.preference(key: TodoHostHeightKey.self, value: proxy.size.height)
                    })
                }
                .scrollBounceBehavior(.basedOnSize)
                .refreshable {
                    session.clearLetIn()
                    await load()
                }
                .frame(height: contentHeight > 0 ? min(contentHeight, Self.tallest) : Self.tallest)
                .onPreferenceChange(TodoHostHeightKey.self) { contentHeight = $0 }
                .accessibilityIdentifier("calendar.todoHost")
            }
        }
    }

    private func load() async {
        while let ticket = gate.begin(current: scope) {
            let fetched = try? await session.api.run(.listTodo, TodoThreadInput())
            if !gate.finish(ticket, result: fetched, current: scope) { break }
        }
    }
}
