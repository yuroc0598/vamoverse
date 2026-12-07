import Foundation
import Testing
@testable import VamoKit

struct CalendarVisualWiringTests {
    private static let appSources: URL? = {
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { directory.deleteLastPathComponent() }
        let candidate = directory.appendingPathComponent("Vamoverse", isDirectory: true)
        return FileManager.default.fileExists(atPath: candidate.appendingPathComponent("CalendarPalette.swift").path) ? candidate : nil
    }()

    private static func source(_ name: String) -> String {
        guard let root = appSources else { return "" }
        return (try? String(contentsOf: root.appendingPathComponent(name), encoding: .utf8)) ?? ""
    }

    private static func allSources() -> [(name: String, text: String)] {
        guard let root = appSources, let names = try? FileManager.default.contentsOfDirectory(atPath: root.path) else { return [] }
        return names.filter { $0.hasSuffix(".swift") }.sorted().map { ($0, source($0)) }
    }

    @Test func theAppSourceAnchorIsPresentWhenTheVerificationRunRequiresIt() {
        let required = ProcessInfo.processInfo.environment["VAMO_REQUIRE_APP_SOURCES"] == "1"
        let present = Self.appSources != nil
        print("CALENDAR VISUAL gate: required=\(required) appSourcesPresent=\(present)")
        #expect(present || !required)
    }

    @Test(.enabled(if: CalendarVisualWiringTests.appSources != nil)) func theStylingAppliesInLightOnlyAndEveryDarkBranchResolvesToTheOriginalValue() {
        let palette = Self.source("CalendarPalette.swift")
        for token in ["Color(hex: CalendarPaletteSpec.ink)", "Color(hex: CalendarPaletteSpec.muted)", "Color(hex: CalendarPaletteSpec.line)", "Color(hex: CalendarPaletteSpec.quiet)", "Color(hex: CalendarPaletteSpec.surface)", "Color(hex: CalendarPaletteSpec.accent)", "Color(hex: CalendarPaletteSpec.tint)"] {
            #expect(palette.contains(token), "\(token)")
        }
        #expect(!palette.contains("UIColor") && !palette.contains("trait") && !palette.contains("AccentColor\"") && !palette.contains("systemGroupedBackground"))
        let list = Self.section(of: palette, from: "struct CalendarListStyle: ViewModifier {", to: "struct CalendarRowBackground")
        for token in ["let light = scheme == .light", ".scrollContentBackground(light ? .hidden : .automatic)", ".background(light ? CalendarPalette.quiet : Color.clear)", ".listSectionSpacing(light ? .compact : .default)", ".listRowSeparatorTint(light ? CalendarPalette.line : nil)", ".tint(light ? CalendarPalette.accent : nil)"] {
            #expect(list.contains(token), "\(token)")
        }
        let row = Self.section(of: palette, from: "struct CalendarRowBackground: ViewModifier {", to: "struct CalendarHeaderCase")
        #expect(row.contains("if scheme == .light { return isToday ? CalendarPalette.tint : CalendarPalette.surface }") && row.contains("return legacyTodayWash && isToday ? Color.accentColor.opacity(0.08) : nil") && row.contains("content.listRowBackground(background)"))
        let header = Self.section(of: palette, from: "struct CalendarHeaderCase: ViewModifier {", to: "struct CalendarInkStyle")
        #expect(header.contains("if scheme == .light {\n            content.textCase(nil)\n        } else {\n            content\n        }"))
        #expect(palette.contains("environment.colorScheme == .light ? AnyShapeStyle(CalendarPalette.ink) : AnyShapeStyle(HierarchicalShapeStyle.primary)"))
        #expect(palette.contains("environment.colorScheme == .light ? AnyShapeStyle(CalendarPalette.muted) : AnyShapeStyle(HierarchicalShapeStyle.secondary)"))
        #expect(palette.contains("if environment.colorScheme == .light { return AnyShapeStyle(isToday ? CalendarPalette.accent : CalendarPalette.muted) }") && palette.contains("return isToday ? AnyShapeStyle(Color.accentColor) : AnyShapeStyle(Color.secondary)"))
        for (name, text) in Self.allSources() {
            #expect(!text.contains("preferredColorScheme") && !text.contains("overrideUserInterfaceStyle") && !text.contains("UIUserInterfaceStyle"), "\(name)")
        }
        let uses = Self.allSources().filter { $0.name != "CalendarPalette.swift" && $0.text.contains("CalendarPalette.") }.map(\.name)
        #expect(uses.filter { $0 != "MyPageScreen.swift" }.allSatisfy { ["ChatLook.swift", "FindLook.swift", "MeLook.swift", "MoneyLedgerScreen.swift", "CalendarAgendaLook.swift", "CalendarAgendaViews.swift", "CalendarReadOnlyViews.swift", "Components.swift"].contains($0) })
        let myPage = Self.source("MyPageScreen.swift")
        let editLabel = Self.section(of: myPage, from: "private struct MyPageEditLabel: View {", to: "struct MyPageScreen: View {")
        let outsideEditLabel = myPage.replacingOccurrences(of: editLabel, with: "")
        #expect(uses.contains("MyPageScreen.swift") && !editLabel.isEmpty && outsideEditLabel.count < myPage.count, "My page and its Edit label are present")
        #expect(outsideEditLabel.components(separatedBy: "CalendarPalette.").count - 1 == 2, "outside the Edit label My page uses the palette exactly twice (line and quiet)")
        #expect(editLabel.components(separatedBy: "CalendarPalette.").count - 1 == 1 && editLabel.components(separatedBy: "CalendarPalette.accent").count - 1 == 1, "the Edit label uses exactly one palette reference and it is accent")
        #expect(editLabel.contains("let accent: Color = scheme == .light ? CalendarPalette.accent : Color.accentColor"), "the Edit accent is the palette accent in light and the system accent otherwise")
        #expect(myPage.components(separatedBy: "CalendarPalette.accent").count - 1 == 1, "no other My page palette accent use")
        #expect(myPage.contains(".overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(CalendarPalette.line, lineWidth: 1))"), "the card border is CalendarPalette.line")
        #expect(myPage.contains(".background(scheme == .light ? CalendarPalette.quiet : Color.clear)"), "the page background is CalendarPalette.quiet in light and clear otherwise")
        #expect(myPage.components(separatedBy: "CalendarPalette.line").count - 1 == 1 && myPage.components(separatedBy: "CalendarPalette.quiet").count - 1 == 1 && !myPage.contains("CalendarPaletteSpec") && !myPage.contains("Color(hex:"))
        let components = Self.source("Components.swift")
        let actions = Self.section(of: components, from: "struct AppActionStyle: ButtonStyle {", to: "struct KeypadField")
        #expect(components.components(separatedBy: "CalendarPalette.").count == 2)
        #expect(actions.contains("let accent: Color = light ? CalendarPalette.accent : Color.accentColor"))
    }

    private static func section(of text: String, from start: String, to end: String) -> String {
        guard let from = text.range(of: start), let to = text.range(of: end, range: from.upperBound..<text.endIndex) else { return "" }
        return String(text[from.lowerBound..<to.lowerBound])
    }

    @Test(.enabled(if: CalendarVisualWiringTests.appSources != nil)) func theStyleIsAppliedOnlyToTheLegacyCalendarListsAndNeverToTheMountedGridItsSheetOrTheSharedCalendarRoot() {
        let users = Self.allSources().filter { $0.text.contains("calendarListStyle()") && $0.name != "CalendarPalette.swift" }.map(\.name)
        #expect(users.isEmpty)
        let coach = Self.source("CoachCalendar.swift")
        #expect(coach.components(separatedBy: ".calendarListStyle()").count - 1 == 0)
        #expect(Self.source("HomeScreen.swift").components(separatedBy: ".calendarListStyle()").count - 1 == 0)
        for mounted in ["CalendarDayGrid.swift", "CalendarAvailabilitySheet.swift"] {
            let text = Self.source(mounted)
            for token in ["CalendarPalette", "calendarListStyle", "calendarRowBackground", "calendarHeaderCase", "CalendarInkStyle", "CalendarMutedStyle", "CalendarDayTitleStyle"] {
                #expect(!text.contains(token), "\(mounted) \(token)")
            }
        }
        let root = Self.section(of: coach, from: "struct CoachCalendarScreen: View {", to: "struct CalendarWeekScreen: View {")
        #expect(!root.contains(".tint(") && !root.contains("CalendarPalette") && !root.contains("calendarListStyle") && !root.contains("calendarRowBackground") && !root.contains("calendarHeaderCase"))
        #expect(coach.contains("CalendarDayGridScreen(date: tab == .week ? CalendarDates.startOfWeek(current) : (dayDate ?? today), view: tab == .week ? .week : .day,\n                                          onDate: { anchor = $0 }, onSides: { read in if read != .loading { sides = read } })") && !coach.contains("CalendarGridFlag"))
    }

    @Test(.enabled(if: CalendarVisualWiringTests.appSources != nil)) func headersAreNormalCaseTodayUsesTheTintAndNoStringIdentifierOrActionChanged() {
        let coach = Self.source("CoachCalendar.swift")
        let todo = Self.source("TodoSection.swift")
        #expect(todo.contains("Text(TodoLayout.heading(cardCount: list.cards.count, coach: coachLayout)).calendarHeaderCase()"))
        #expect(todo.contains(".calendarRowBackground()"))
        let weekScreen = Self.section(of: coach, from: "struct CalendarWeekScreen: View {", to: "struct CancelDayLink: View {")
        #expect(weekScreen.contains("Text(day.title).fontWeight(day.isToday ? .bold : .regular).epText(day.isToday ? .accent : .secondary)"))
        #expect(weekScreen.contains("EPScreen(controls: {") && weekScreen.contains("ForEach(day.items) { item in CalendarItemRow(item: item).epRow() }") && weekScreen.contains(".epNavigationBar()"))
        #expect(!weekScreen.contains("calendarListStyle") && !weekScreen.contains("calendarRowBackground") && !weekScreen.contains("calendarHeaderCase") && !weekScreen.contains("CalendarDayTitleStyle") && !weekScreen.contains("CalendarMutedStyle") && !weekScreen.contains("safeAreaInset"))
        let framedPlus = Self.section(of: coach, from: "struct CoachAddMenu: View {", to: "    private func link(_ key: String) -> AppLink? {")
        let moreMenu = Self.section(of: coach, from: "struct CoachCalendarMoreMenu: View {", to: "struct CoachCalendarScreen: View {")
        #expect(coach.components(separatedBy: "Color.accentColor").count - 1 == 3 && framedPlus.components(separatedBy: "Color.accentColor").count - 1 == 2 && moreMenu.components(separatedBy: "Color.accentColor").count - 1 == 1 && !coach.contains(".opacity(0.08)"))
        #expect(moreMenu.contains(".foregroundStyle(epActive ? EP.white : (scheme == .light ? Color(hex: CoachCalendarChrome.plusGlyph) : Color.accentColor))") && moreMenu.components(separatedBy: "Color.accentColor").count - 1 == 1 && !moreMenu.contains("opacity(") && !moreMenu.contains(".background"), "More has only the glyph's dark fallback and no fill")
        #expect(coach.components(separatedBy: "opacity(").count - 1 == 3 && framedPlus.components(separatedBy: "opacity(").count - 1 == 1 && framedPlus.contains("Color.accentColor.opacity(0.15)"), "the More menu adds no opacity; the file keeps its three existing uses, one of them the Add dark fill")
        #expect(framedPlus.contains(".foregroundStyle(light ? Color(hex: CoachCalendarChrome.plusGlyph) : Color.accentColor)") && framedPlus.contains(".background(light ? Color(hex: CoachCalendarChrome.plusFill) : Color.accentColor.opacity(0.15), in: RoundedRectangle(cornerRadius: CoachCalendarChrome.plusRadius))"))
        #expect(framedPlus.contains("if framed {\n            let light = scheme == .light"))
        #expect(coach.components(separatedBy: ".textCase(nil)").count - 1 == 2)
        for identifier in ["calendar.cancelDay.", "week.previous", "week.next", "week.title"] {
            #expect(coach.contains("\"\(identifier)"), "\(identifier)")
        }
        for identifier in ["todo.\\(card.kind)", "todo.confirm", "todo.confirm.yes", "todo.confirm.back", "todo.\\(card.kind).\\(action.key)"] {
            #expect(todo.contains("\"\(identifier)\""), "\(identifier)")
        }
        for label in ["EPSegmented(selection: selection,", "Labels.shared.coachCalendar(\"free\")", ".navigationBarTitleDisplayMode(.inline)"] {
            #expect(coach.contains(label), "\(label)")
        }
        #expect(todo.contains("toasts.success(message)"))
        #expect(todo.contains("Button(confirm.confirmLabel) { Task { await run(action) } }") && todo.contains(".buttonStyle(AppActionStyle(role: .primary))") && !todo.contains(".controlSize("))
    }

    @Test(.enabled(if: CalendarVisualWiringTests.appSources != nil)) func theTodoRowsKeepTheirSemanticColorsAndTapTargetsAndOnlyTheNeutralTextUsesTheTokens() {
        let todo = Self.source("TodoSection.swift")
        let coach = Self.source("CoachCalendar.swift")
        #expect(todo.contains("Text(card.text).font(.subheadline).foregroundStyle(CalendarInkStyle())") && todo.contains("Text(detail).font(.caption).foregroundStyle(CalendarMutedStyle())"))
        #expect(coach.components(separatedBy: ".frame(width: 44, height: 44)").count - 1 == 3 && coach.contains(".frame(minHeight: 44)"))
        for banned in [".foregroundStyle(.red)", ".foregroundStyle(.green)", ".foregroundStyle(.orange)"] { #expect(!Self.source("CalendarPalette.swift").contains(banned)) }
    }
}
