import SwiftUI
import VamoKit

private struct TodoHostHeightKey: PreferenceKey {
    static let defaultValue: CGFloat = 0
    static func reduce(value: inout CGFloat, nextValue: () -> CGFloat) { value = max(value, nextValue()) }
}

struct CalendarTodoHost: View {
    @Environment(SessionStore.self) private var session
    @Environment(\.scenePhase) private var scenePhase
    @State private var todo: TodoList?
    @State private var loading = false
    @State private var again = false
    @State private var contentHeight: CGFloat = 0

    private static let tallest: CGFloat = 280

    private var showing: Bool {
        guard let todo else { return false }
        return !todo.cards.isEmpty || !session.letIn.lines.isEmpty
    }

    var body: some View {
        Group {
            if let todo, showing {
                ScrollView {
                    VStack(alignment: .leading, spacing: 0) {
                        TodoSection(list: todo, reload: load)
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
        .task { await load() }
        .onChange(of: session.dataVersion) { _, _ in Task { await load() } }
        .onChange(of: scenePhase) { _, phase in if phase == .active { Task { await load() } } }
        .onChange(of: session.account?.userId) { _, _ in todo = nil }
    }

    private func load() async {
        if loading {
            again = true
            return
        }
        loading = true
        defer { loading = false }
        repeat {
            again = false
            if let fresh = try? await session.api.run(.todoList), fresh != todo { todo = fresh }
        } while again
    }
}
