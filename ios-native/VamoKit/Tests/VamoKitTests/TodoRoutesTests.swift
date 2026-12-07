import Foundation
import Testing
@testable import VamoKit

struct TodoRoutesTests {
    private static let appSources: URL? = {
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { directory.deleteLastPathComponent() }
        let candidate = directory.appendingPathComponent("Vamoverse", isDirectory: true)
        return FileManager.default.fileExists(atPath: candidate.appendingPathComponent("MainTabs.swift").path) ? candidate : nil
    }()

    private static func source(_ name: String) -> String {
        guard let root = appSources else { return "" }
        return (try? String(contentsOf: root.appendingPathComponent(name), encoding: .utf8)) ?? ""
    }

    private static func section(of text: String, from start: String, to end: String) -> String {
        guard let from = text.range(of: start), let to = text.range(of: end, range: from.upperBound..<text.endIndex) else { return "" }
        return String(text[from.lowerBound..<to.lowerBound])
    }

    @Test func theTodoRoutesAreInAppOnlyValuesThatParsingNeverProduces() {
        let routes: [AppLink] = [.todo, .todoItem(id: "item-1")]
        #expect(AppLink.todoItem(id: "a") != AppLink.todoItem(id: "b") && AppLink.todo != AppLink.todoItem(id: "a") && Set(routes).count == 2)
        for route in routes { #expect(route.path == "/messages") }
        for text in ["/messages", "/messages/todo", "/todo", "/todo/item-1", "vamoverse://todo", "/messages?todo=1"] { #expect(!routes.contains(AppLink.parse(text)), "\(text)") }
        #expect(AppLink.parse("/messages") == .messages && AppLink.parse("/settings") == .settings)
    }

    @Test(.enabled(if: TodoRoutesTests.appSources != nil)) func eachTodoRouteHasOneDestinationAndNeitherIsATabRoot() {
        let navigator = Self.source("Navigator.swift")
        let destination = Self.section(of: navigator, from: "struct LinkDestination: View {", to: "struct WebOnlyScreen: View {")
        for line in ["case .todo: TodoThreadScreen()", "case .todoItem(let id): TodoDetailScreen(itemId: id)"] { #expect(destination.components(separatedBy: line).count - 1 == 1, "\(line)") }
        let root = Self.section(of: navigator, from: "    private func rootTab(for link: AppLink, isProvider: Bool) -> AppTab? {", to: "struct LinkDestination: View {")
        #expect(!root.contains(".todo") && root.contains("default: nil"))
    }
}
