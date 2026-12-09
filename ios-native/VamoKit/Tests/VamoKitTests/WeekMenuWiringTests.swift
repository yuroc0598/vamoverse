import Foundation
import Testing
@testable import VamoKit

struct WeekMenuWiringTests {
    static let appSources: URL? = {
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { directory.deleteLastPathComponent() }
        let candidate = directory.appendingPathComponent("Vamoverse", isDirectory: true)
        return FileManager.default.fileExists(atPath: candidate.appendingPathComponent("CalendarDayGrid.swift").path) ? candidate : nil
    }()

    private static func source() -> String {
        guard let root = appSources else { return "" }
        return (try? String(contentsOf: root.appendingPathComponent("CalendarDayGrid.swift"), encoding: .utf8)) ?? ""
    }

    private static func section(of text: String, from start: String, to end: String) -> String {
        guard let from = text.range(of: start), let to = text.range(of: end, range: from.upperBound..<text.endIndex) else { return "" }
        return String(text[from.lowerBound..<to.lowerBound])
    }

    @Test func theAppSourceAnchorIsPresentWhenTheVerificationRunRequiresIt() {
        let required = ProcessInfo.processInfo.environment["VAMO_REQUIRE_APP_SOURCES"] == "1"
        let present = Self.appSources != nil
        print("WEEK MENU gate: required=\(required) appSourcesPresent=\(present)")
        #expect(present || !required)
    }

    @Test(.enabled(if: WeekMenuWiringTests.appSources != nil)) func theWeekMenuIsClampedToTheVisibleHorizontalViewportNotTheWholeSevenColumnContent() {
        let screen = Self.source()
        let week = Self.section(of: screen, from: "struct WeekGridCanvas: View {", to: "struct CalendarDayGridScreen: View {")
        let menu = Self.section(of: week, from: "    private var menu: some View {", to: "\n    }\n}\n")
        let viewportIsTracked = week.contains("@State private var horizontal = GridHorizontalViewport()") && week.contains("preference(key: GridHorizontalOffsetKey.self, value: -proxy.frame(in: .named(\"weekgrid.hscroll\")).minX)") && week.contains(".coordinateSpace(name: \"weekgrid.hscroll\")") && week.contains(".onPreferenceChange(GridHorizontalOffsetKey.self) { horizontal.offset = $0 }") && week.contains("horizontal.width = proxy.size.width") && week.contains(".onChange(of: proxy.size.width) { _, width in horizontal.width = width }")
        let viewportExcludesTheFixedGutter = week.contains("gutterColumn\n                    ScrollView(.horizontal, showsIndicators: true) {") && week.contains(".coordinateSpace(name: \"weekgrid.hscroll\")\n                    .onPreferenceChange(GridHorizontalOffsetKey.self)")
        let usesThePureClamp = menu.contains("AnchoredMenu.placeHorizontally(slotLeft: Double(GridConstants.weekColumn) * Double(columnIndex), menuWidth: Double(GridConstants.menuWidth),") && menu.contains("visibleLeft: Double(horizontal.offset), visibleRight: Double(horizontal.offset + (horizontal.width > 0 ? horizontal.width : GridConstants.menuWidth + 16)))")
        let oldWholeContentClampIsGone = !menu.contains("GridConstants.weekColumn * CGFloat(week.columns.count) - GridConstants.menuWidth")
        let menuUsesTheClampedPlacement = menu.contains("GridMenuView(actions: menuActions, menuFocused: menuFocused, width: CGFloat(across.width))") && menu.contains(".offset(x: CGFloat(across.x), y: placement.y)")
        #expect(!week.isEmpty && !menu.isEmpty)
        #expect(viewportIsTracked)
        #expect(viewportExcludesTheFixedGutter)
        #expect(usesThePureClamp)
        #expect(oldWholeContentClampIsGone)
        #expect(menuUsesTheClampedPlacement)
    }

    @Test(.enabled(if: WeekMenuWiringTests.appSources != nil)) func theMenuKeepsItsActionsOrderWidthVerticalPlacementOneInstanceAndDismissal() {
        let screen = Self.source()
        let week = Self.section(of: screen, from: "struct WeekGridCanvas: View {", to: "struct CalendarDayGridScreen: View {")
        let menuView = Self.section(of: screen, from: "struct GridMenuView: View {", to: "struct DayGridCanvas: View {")
        let verticalFlipUnchanged = week.contains("let placement = AnchoredMenu.place(slotTop: slotTop, slotBottom: slotTop + Double(GridConstants.weekHourHeight), menuHeight: height,") && week.contains("visibleTop: viewport.offset, visibleBottom: viewport.offset + viewport.height)")
        let sameDefaultWidth = menuView.contains("var width: CGFloat = GridConstants.menuWidth") && menuView.contains(".frame(width: width)") && screen.contains("static let menuWidth: CGFloat = 220")
        let sameActionsAndOrder = menuView.contains("ForEach(Array(actions.enumerated()), id: \\.element.id) { position, action in") && menuView.contains(".accessibilityFocused(menuFocused)") && menuView.contains(".onAppear { menuFocused.wrappedValue = true }")
        let oneMenuAndDismissLayer = week.components(separatedBy: "GridMenuView(").count - 1 == 1 && week.contains("dismissLayer\n                                menu")
        let selectedCellUntouched = week.contains("GridSlotButton(target: target, selected: highlighted == target,")
        #expect(!week.isEmpty && !menuView.isEmpty)
        #expect(verticalFlipUnchanged)
        #expect(sameDefaultWidth)
        #expect(sameActionsAndOrder)
        #expect(oneMenuAndDismissLayer)
        #expect(selectedCellUntouched)
    }
}
