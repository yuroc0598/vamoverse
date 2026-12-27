import Foundation
import Testing
@testable import VamoKit

struct TodoLayoutTests {
    private static let appSources: URL? = {
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { directory.deleteLastPathComponent() }
        let candidate = directory.appendingPathComponent("Vamoverse", isDirectory: true)
        return FileManager.default.fileExists(atPath: candidate.appendingPathComponent("TodoSection.swift").path) ? candidate : nil
    }()

    private static func source(_ name: String) throws -> String {
        let root = try #require(appSources)
        return try String(contentsOf: root.appendingPathComponent(name), encoding: .utf8)
    }

    private static func section(of text: String, from start: String, to end: String) -> String {
        guard let from = text.range(of: start), let to = text.range(of: end, range: from.upperBound..<text.endIndex) else { return "" }
        return String(text[from.lowerBound..<to.lowerBound])
    }

    @Test func theHeadingShowsTheActualCountInParenthesesForEveryRoleAndAHeldOnlyListKeepsThePlainHeading() {
        for count in [1, 2, 4, 5, 12, 99, 100] {
            #expect(TodoLayout.heading(cardCount: count, coach: true) == "To do (\(count))")
            #expect(TodoLayout.heading(cardCount: count, coach: false) == "To do (\(count))")
        }
        #expect(TodoLayout.heading(cardCount: 0, coach: true) == "To do" && TodoLayout.heading(cardCount: 0, coach: false) == "To do", "a held-only list keeps the plain heading")
        #expect(TodoLayout.heading(cardCount: -1, coach: false) == "To do" && TodoLayout.heading(cardCount: -1, coach: true) == "To do", "no negative count is ever rendered")
    }

    @Test(.enabled(if: TodoLayoutTests.appSources != nil)) func theOpenLabelSitsAboveTheCardAndSmallButtonsRemindAndDoneMatchTheMock() throws {
        let screen = try Self.source("TodoThreadScreen.swift")
        #expect(screen.contains("openLabel(thread)\n                    openCard(thread)"), "the 12 Open label sits on white above the card")
        #expect(screen.contains(".padding(.horizontal, item.kind == \"attendance\" ? 6 : 10)"), "Everyone came renders about 115 wide and Got it 58 per frame 13 (fix-1 overshot 67 at 14); Remind is green, Decline red (frames 12/13 pixels)")
        #expect(screen.contains("role == .destructive ? EP.red : EP.green"), "Remind renders green (frames 12/13 pixels)")
        #expect(screen.contains(".background(EP.white, in: RoundedRectangle(cornerRadius: EmeraldPearl.Geometry.cardRadius, style: .continuous))"), "done rows sit in individual white cards")
    }

    @Test(.enabled(if: TodoLayoutTests.appSources != nil)) func noRoleKeepsTheDottedCountAndTheHeadingStillComesFromTheSameActionableCount() throws {
        var kit = URL(fileURLWithPath: #filePath)
        for _ in 0..<3 { kit.deleteLastPathComponent() }
        let layout = try String(contentsOf: kit.appendingPathComponent("Sources/VamoKit/TodoLayout.swift"), encoding: .utf8)
        #expect(layout.contains("return \"To do (\\(cardCount))\"") && !layout.contains("To do ·") && !layout.contains("coach ?"))
        let todo = try Self.source("TodoSection.swift")
        let home = try Self.source("HomeScreen.swift")
        let host = try Self.source("CalendarTodoHost.swift")
        #expect(!todo.contains("To do ·") && !home.contains("To do ·") && !host.contains("To do ·"))
    }

    @Test func theCoachPortraitIsTwentyPointsWithATwelvePointGap() {
        #expect(TodoLayout.coachAvatarSize == 20 && TodoLayout.coachAvatarGap == 12)
    }

    @Test(.enabled(if: TodoLayoutTests.appSources != nil)) func onlyTheCoachCalendarHostOptsInAndPlayerHomeIsUnchanged() throws {
        let host = try Self.source("CalendarTodoHost.swift")
        let home = try Self.source("HomeScreen.swift")
        #expect(host.contains("TodoSection(list: todo, reload: load, coachLayout: true)"))
        #expect(!home.contains("TodoSection") && !home.contains("coachLayout"))
        let todo = try Self.source("TodoSection.swift")
        #expect(todo.contains("var coachLayout = false") && todo.components(separatedBy: "var coachLayout = false").count - 1 == 2)
    }

    @Test(.enabled(if: TodoLayoutTests.appSources != nil)) func theCoachRowLeadsWithTheDecorativePortraitAndSharesOneColumnWithTheTextAndEveryAction() throws {
        let todo = try Self.source("TodoSection.swift")
        let coach = Self.section(of: todo, from: "        if coachLayout {", to: "        } else {")
        #expect(coach.contains("HStack(alignment: .top, spacing: TodoLayout.coachAvatarGap) {"))
        #expect(coach.contains("if let person = card.person { Avatar(name: person.name, photoUrl: person.photoUrl, size: TodoLayout.coachAvatarSize) }"), "the existing Avatar with exactly the projected person, no extra decode")
        #expect(coach.contains("column(showsAvatar: false)"))
        let column = Self.section(of: todo, from: "    private func column(showsAvatar: Bool) -> some View {", to: "    private func open(")
        #expect(column.contains("Button { open(card.path) } label: {") && column.components(separatedBy: "Button { open(card.path) } label: {").count - 1 == 1, "one row navigation target")
        #expect(column.contains("if showsAvatar { if let person = card.person { Avatar(name: person.name, photoUrl: person.photoUrl, size: 32) } }"))
        #expect(column.contains("if let action = confirming, let confirm = action.confirm {") && column.contains("ForEach(card.actions, id: \\.key) { action in"), "the actions live in the same column as the text")
        #expect(column.contains(".buttonStyle(AppActionStyle(role: action.style == \"primary\" ? .primary : .secondary))") && column.contains("tap(action)"))
        #expect(!column.contains(".frame(width: TodoLayout") && !column.contains("padding(.leading"), "no hard-coded indent: the column starts after the portrait slot")
        #expect(!coach.contains("Button") && !coach.contains(".onTapGesture"), "the portrait is decorative, not a tap target")
    }

    @Test(.enabled(if: TodoLayoutTests.appSources != nil)) func aRowWithoutAPersonHasNoPortraitSlotAndNothingElseOnTheRowChanged() throws {
        let todo = try Self.source("TodoSection.swift")
        #expect(!todo.contains("Spacer().frame(width:") && !todo.contains("Color.clear.frame(width: TodoLayout"))
        for token in ["session.recordLetIn(rowKey: card.id, position: position, output: output)", "TodoHeldRows.order(cardIds:", "LetInConfirmedRow(line: line)", "let isLetIn = action.key == \"approve\"", "action.style == \"primary\""] {
            #expect(todo.contains(token), "\(token)")
        }
    }
}
