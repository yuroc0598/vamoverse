import Foundation
import Testing
@testable import VamoKit

struct CalendarListFlatRowTests {
    private static let appSources: URL? = {
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { directory.deleteLastPathComponent() }
        let candidate = directory.appendingPathComponent("Vamoverse", isDirectory: true)
        return FileManager.default.fileExists(atPath: candidate.appendingPathComponent("CalendarAgendaLook.swift").path) ? candidate : nil
    }()

    private static func source(_ name: String) -> String {
        guard let root = appSources else { return "" }
        return (try? String(contentsOf: root.appendingPathComponent(name), encoding: .utf8)) ?? ""
    }

    @Test func everyR6ListRowTextAndTagPairingMeetsAATextContrastOnTheWhiteSheet() {
        let white = EmeraldPearl.white, pearl = EmeraldPearl.pearl
        let pairs: [(String, Int, Int)] = [("title, time, status, clash and day header", EmeraldPearl.ink, white), ("place and who line", EmeraldPearl.readable, white),
                                           ("pay tag on pearl", EmeraldPearl.ink, pearl), ("pending outline", EmeraldPearl.green, white)]
        for (name, foreground, background) in pairs { #expect(EmeraldPearl.contrast(EPColor(foreground), over: background) >= 4.5, "\(name)") }
    }

    @Test(.enabled(if: CalendarListFlatRowTests.appSources != nil)) func theR6ListRowIsFlatInkOnWhiteWithOneHairlineAndAStruckThroughCancelledRow() {
        let look = Self.source("CalendarAgendaLook.swift")
        let views = Self.source("CalendarAgendaViews.swift")
        #expect(look.contains(".foregroundStyle(EP.ink)\n                .strikethrough(cancelled)") && !look.contains("cancelled ? EP.readable : EP.ink"))
        #expect(look.contains("if !dashed { Rectangle().fill(EP.line).frame(height: EmeraldPearl.Geometry.hairline).accessibilityHidden(true) }") && look.contains(".padding(.vertical, AgendaLook.epRowInset)") && look.contains(".frame(maxWidth: .infinity, minHeight: AgendaLook.epRowMinHeight, alignment: .leading)"))
        #expect(views.contains(".listRowSeparator(.hidden)") && !views.contains(".listRowSeparator(epActive ? .visible : .hidden)"))
        #expect(views.contains("private var clashColor: Color { epActive ? EP.ink : AgendaLook.clash(light) }") && !views.contains("epActive ? EP.red"))
        #expect(views.contains("if let status = item.status, epActive || !item.isCancelled {") && views.contains("Text(day.title).font(.footnote.weight(.bold)).foregroundStyle(EP.ink)"))
        #expect(views.contains("Text(CalendarAgenda.nothingToday).font(.subheadline).foregroundStyle(epActive ? EP.ink : AgendaLook.sub(scheme == .light))"))
        #expect(!views.contains("AnyShapeStyle(EP.readable)") && views.components(separatedBy: "navigator.open(").count - 1 == 3)
        #expect(views.contains("if let route = item.route {\n            Button { navigator.open(route, isProvider: session.account?.isProvider ?? false) }"))
    }
}
