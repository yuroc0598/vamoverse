import Foundation
import Testing
@testable import VamoKit

struct CalendarMountGateTests {
    @Test(.enabled(if: ProcessInfo.processInfo.environment["VK_APP_SOURCES"] != nil))
    func theFoundationIsReferencedOnlyByTheFlaggedGridScreenAndItsSheetAndTheOneMountRetainsItsOverride() throws {
        let root = try #require(ProcessInfo.processInfo.environment["VK_APP_SOURCES"])
        let names = try FileManager.default.contentsOfDirectory(atPath: root).filter { $0.hasSuffix(".swift") }
        #expect(!names.isEmpty)
        let allowed: Set<String> = ["CalendarDayGrid.swift", "CalendarAvailabilitySheet.swift"]
        for name in names where !allowed.contains(name) {
            let source = try String(contentsOfFile: root + "/" + name, encoding: .utf8)
            for forbidden in ["DayGridLayout", "GridSelection", "CalendarDaySession", "CalendarScope", "AnchoredMenu", "GridFocus", "GridCopy", "AvailabilityRead", "CalendarDayModel"] {
                #expect(!source.contains(forbidden), "\(name) \(forbidden)")
            }
        }
        for name in names where name != "CalendarAvailabilitySheet.swift" && name != "CalendarDayGrid.swift" {
            let source = try String(contentsOfFile: root + "/" + name, encoding: .utf8)
            #expect(!source.contains("CalendarAvailabilitySheet"), "\(name)")
        }
        let coach = try String(contentsOfFile: root + "/CoachCalendar.swift", encoding: .utf8)
        let mounts = coach.components(separatedBy: "CalendarDayGridScreen(").count - 1
        #expect(mounts <= 1)
        if mounts == 1 {
            let lines = coach.components(separatedBy: "\n")
            let index = try #require(lines.firstIndex { $0.contains("CalendarDayGridScreen(") })
            let guardLine = lines[..<index].last { $0.contains("if ") || $0.contains("else if") } ?? ""
            #expect(guardLine.contains("CalendarGridFlag.enabled"))
            let grid = try String(contentsOfFile: root + "/CalendarDayGrid.swift", encoding: .utf8)
            #expect(grid.contains("return defaults.object(forKey: key) == nil ? true : defaults.bool(forKey: key)"))
        }
    }

    @Test func theOldSessionAndTheUncheckedLayoutBuildersAreGoneFromThePublicSurfaceSoTheModelIsTheOnlyPath() throws {
        let read = try kit("CalendarDayRead.swift")
        for gone in ["CalendarDaySession", "DayGridRender", "DayBounds", "mayShowAvailable", "func layout()"] { #expect(!read.contains(gone), "\(gone)") }
        let grid = try kit("DayGridLayout.swift")
        #expect(grid.contains("    static func make(date: String, timeZoneId: String, items: [CalendarItem], blocks: [GridBusyBlock]?) -> DayGridLayout? {") && !grid.contains("public static func make(date: String, timeZoneId: String, items:"))
        #expect(grid.contains("    static func build(date: String, timeZoneId: String, sources: [GridSource], busyKnown: Bool, itemCount: Int, blockCount: Int) -> DayGridLayout? {") && !grid.contains("public static func build("))
        let model = try kit("CalendarModel.swift")
        #expect(model.contains("    public func renderDay(_ date: String) -> DayModelRender {"))
    }

    @Test(.enabled(if: ProcessInfo.processInfo.environment["VK_APP_SOURCES"] != nil))
    func noAppSourceBuildsALayoutOutsideTheModelOrUsesTheRemovedSession() throws {
        let root = try #require(ProcessInfo.processInfo.environment["VK_APP_SOURCES"])
        let names = try FileManager.default.contentsOfDirectory(atPath: root).filter { $0.hasSuffix(".swift") }
        #expect(!names.isEmpty)
        for name in names {
            let source = try String(contentsOfFile: root + "/" + name, encoding: .utf8)
            for forbidden in [".layout()", "DayGridLayout.make", "DayGridLayout.build", "CalendarDaySession", "DayGridRender"] { #expect(!source.contains(forbidden), "\(name) \(forbidden)") }
        }
    }

    private func kit(_ name: String) throws -> String {
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<2 { directory.deleteLastPathComponent() }
        let candidates = [directory.appendingPathComponent("Sources/VamoKit/\(name)"), URL(fileURLWithPath: ProcessInfo.processInfo.environment["VK_KIT_SOURCES"] ?? "/nonexistent").appendingPathComponent(name)]
        for url in candidates { if let text = try? String(contentsOf: url, encoding: .utf8) { return text } }
        throw Missing()
    }

    private struct Missing: Error {}
}
