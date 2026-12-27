import Foundation
import Testing
@testable import VamoKit

struct FindRangesWiringTests {
    private static let appSources: URL? = {
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { directory.deleteLastPathComponent() }
        let candidate = directory.appendingPathComponent("Vamoverse", isDirectory: true)
        return FileManager.default.fileExists(atPath: candidate.appendingPathComponent("FindScreen.swift").path) ? candidate : nil
    }()

    private static func source(_ name: String) -> String {
        guard let root = appSources else { return "" }
        return (try? String(contentsOf: root.appendingPathComponent(name), encoding: .utf8)) ?? ""
    }

    @Test func theAppSourceAnchorIsPresentWhenTheVerificationRunRequiresIt() {
        let required = ProcessInfo.processInfo.environment["VAMO_REQUIRE_APP_SOURCES"] == "1"
        #expect(Self.appSources != nil || !required)
    }

    @Test(.enabled(if: FindRangesWiringTests.appSources != nil)) func theWhatRowKeepsOneLineWithWidthBasedMoreAndOnlyOneMenu() {
        let find = Self.source("FindScreen.swift")
        #expect(find.contains("private var whatChips: some View {") && find.contains("private var playersRoleChips: some View {"))
        for token in ["FindWhat.moreTitle(selected: filters.what, more: FindWhat.more)", "active: FindWhat.more.contains(filters.what)", "identifier: \"find.what.more\"", ".fixedSize(horizontal: true, vertical: false)", "FindOneLineChip(title: what.label, selected: filters.what == what, identifier: \"find.what.\\(what.label)\")", "FindMenuChip(title:"] {
            #expect(find.contains(token), "\(token)")
        }
        #expect(find.components(separatedBy: "Menu {").count - 1 == 0 && find.components(separatedBy: "FindFilterRow(").count - 1 == 6)
        #expect(find.contains(".popover(isPresented: $open) {") && find.contains(".presentationCompactAdaptation(.popover)") && find.contains(".frame(width: 156)"), "the More menu is an anchored opaque popover, never a system Menu")
        #expect(find.contains(".toolbar(.hidden, for: .navigationBar)"), "the Find root hides the nav bar so the mint band starts at the safe area")
        #expect(!find.contains("FindWhat.allCases"))
    }

    @Test(.enabled(if: FindRangesWiringTests.appSources != nil)) func dayTimeAndPriceOpenTheirSheetsAndKeepTheirIdentifiers() {
        let find = Self.source("FindScreen.swift")
        for token in ["identifier: \"find.day\") { open(.dates) }", "identifier: \"find.time\") { open(.times) }", "identifier: \"find.price\") { open(.price) }",
                      "filters.dates?.label(today: today) ?? FindDateRange.anyLabel", "filters.times?.label ?? FindTimeRange.anyLabel", "filters.price?.label ?? FindPriceRange.anyLabel",
                      ".sheet(item: $sheet) { kind in", "FindFilterSheet(kind: kind, filters: $filters, today: today)", ".epSheetPresentation(height: kind.sheetHeight)", "FindCalendar.civilDate(now: Business.now(), timeZone: Business.timeZone)"] {
            #expect(find.contains(token), "\(token)")
        }
        for gone in ["FindDay", "FindTime.", "FindPrice.", "filters.day", "filters.maxPrice", "Button(FindPrice"] { #expect(!find.contains(gone), "\(gone)") }
    }

    @Test(.enabled(if: FindRangesWiringTests.appSources != nil)) func theSheetsAreTheApprovedControlsWithLivePriceAndADismissOnlyApply() {
        let sheets = Self.source("FindFilterSheets.swift")
        for token in ["FindSheetFrame(title: \"Day\", height: 542)", "FindSheetFrame(title: \"Time\", height: 417)", "FindSheetFrame(title: \"Price\", height: 313)", "\"Apply dates\"", "\"Apply time\"", "\"Apply price\"", "\"Reset\"",
                      "FindDateRange.anyLabel", "FindDateRange.Quick.allCases", "FindTimeRange.Quick.allCases", "FindTimeRange.shortcutLabel", "filters.applyTomorrowAfternoon(today: today)",
                      "\"Quick dates\"", "\"Quick times\"", "timeBoxRow(title: \"From\"", "timeBoxRow(title: \"To\"",
                      "FindTimeRange.validated(from:", "case .failure(let error): notice = error.message", "\"Previous month\"", "\"Next month\"", "FindCalendar.longLabel(date)", "pick.canGoForward(today: today)"] {
            #expect(sheets.contains(token), "\(token)")
        }
        #expect(sheets.contains(".onChange(of: low) { _, _ in filters.setPrice(low: low, high: high) }") && sheets.contains(".onChange(of: high) { _, _ in filters.setPrice(low: low, high: high) }"))
        #expect(sheets.contains("Button(\"Apply price\") { dismiss() }") && sheets.contains("filters.resetPrice()"))
        #expect(sheets.components(separatedBy: "filters.setPrice(").count - 1 == 2)
        #expect(sheets.contains("FindPriceRange.text(low: low, high: high)") && sheets.contains("accessibilityAdjustableAction") && sheets.components(separatedBy: "accessibilityAdjustableAction").count - 1 == 2)
    }

    @Test(.enabled(if: FindRangesWiringTests.appSources != nil)) func everySheetControlHasAStableIdentifierAndNoHexColorOrPaletteOfItsOwn() {
        let sheets = Self.source("FindFilterSheets.swift")
        for id in ["find.dates.previous", "find.dates.next", "find.dates.hint", "find.dates.apply", "find.dates.day.\\(date)", "find.times.shortcut", "find.times.from", "find.times.to", "find.times.error", "find.times.apply",
                   "find.price.value", "find.price.low", "find.price.high", "find.price.reset", "find.price.apply"] { #expect(sheets.contains("\"\(id)\""), "\(id)") }
        #expect(sheets.range(of: #"#[0-9A-Fa-f]{6}"#, options: .regularExpression) == nil && sheets.range(of: #"Color\((hex|red):"#, options: .regularExpression) == nil && !sheets.contains(".colorScheme"))
        #expect(sheets.contains("timeBoxRow(title: \"From\"") && sheets.contains("timeBoxRow(title: \"To\"") && sheets.contains("boxClock(minutes)") && sheets.contains("Image(systemName: \"clock\")") && sheets.contains("\"find.times.done\"") && sheets.contains(".stroke(EP.green, lineWidth: 1)"), "From/To are bare text values with clock icons and zero-padded times; the selected date carries the primary outline")
        #expect(sheets.contains("FindSheetFrame(title: \"Day\", height: 542)") && sheets.contains("FindSheetFrame(title: \"Time\", height: 417)") && sheets.contains("FindSheetFrame(title: \"Price\", height: 313)"), "F9 band frames carry their approved heights")
        #expect(sheets.contains("case .dates: 542") && sheets.contains("case .times: 417") && sheets.contains("case .price: 313"), "F9 content-height sheets (frames 27/28/29)")
        #expect(sheets.contains("FindSheetFrame(title: \"Day\", height: 542)") && sheets.contains("FindSheetFrame(title: \"Time\", height: 417)") && sheets.contains("FindSheetFrame(title: \"Price\", height: 313)"), "ScrollView pinned below the 51 band so iOS 26 honors the detent")
        #expect(sheets.contains(".frame(height: height)"), "outer frame caps the sheet at h even if iOS 26 sizes to content (frames 27/28/29)")
        #expect(!sheets.contains(".stroke(EP.sage"), "no outline boxes on the From/To values (frame 28)")
        #expect(sheets.components(separatedBy: "EPButtonStyle(role: .primary, minHeight: 46)").count - 1 == 3 && !sheets.contains(".frame(minHeight: 49)"), "all three Apply fills render 46 (frames 27/28/29)")
        #expect(sheets.contains(".epSheetPresentation(height: 320)") && !sheets.contains("presentationDetents("), "every sheet rides the shared F9 modifier (no raw detents)")
        #expect(!sheets.contains("TextField(") && sheets.range(of: #"(^|[^A-Za-z])Slider\("#, options: .regularExpression) == nil)
    }
}
