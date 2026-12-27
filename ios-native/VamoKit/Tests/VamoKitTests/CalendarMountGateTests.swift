import Foundation
import Testing
@testable import VamoKit

struct CalendarMountGateTests {
    private static let appFolder: String? = {
        if let path = ProcessInfo.processInfo.environment["VK_APP_SOURCES"] { return path }
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { directory.deleteLastPathComponent() }
        let candidate = directory.appendingPathComponent("Vamoverse", isDirectory: true)
        return FileManager.default.fileExists(atPath: candidate.appendingPathComponent("CalendarDayGrid.swift").path) ? candidate.path : nil
    }()

    @Test(.enabled(if: CalendarMountGateTests.appFolder != nil))
    func theFoundationIsReferencedOnlyByTheGridScreenAndItsSheetAndTheOneMountIsUnconditional() throws {
        let root = try #require(Self.appFolder)
        let names = try FileManager.default.contentsOfDirectory(atPath: root).filter { $0.hasSuffix(".swift") }
        #expect(!names.isEmpty)
        let allowed: Set<String> = ["CalendarDayGrid.swift", "CalendarAvailabilitySheet.swift"]
        for name in names where !allowed.contains(name) {
            let source = try String(contentsOfFile: root + "/" + name, encoding: .utf8)
            for forbidden in ["DayGridLayout", "GridSelection", "CalendarDaySession", "CalendarScope", "AnchoredMenu", "GridFocus", "GridCopy", "AvailabilityRead", "CalendarDayModel"] where !(name == "CalendarReadOnlyViews.swift" && forbidden == "DayGridLayout") {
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
        #expect(mounts == 1)
        let grid = try String(contentsOfFile: root + "/CalendarDayGrid.swift", encoding: .utf8)
        #expect(!coach.contains("CalendarGridFlag") && !grid.contains("CalendarGridFlag") && !grid.contains("VamoCalendarGrid"))
    }

    @Test(.enabled(if: CalendarMountGateTests.hasKitSources)) func theOldSessionAndTheUncheckedLayoutBuildersAreGoneFromThePublicSurfaceSoTheModelIsTheOnlyPath() throws {
        let read = try kit("CalendarDayRead.swift")
        for gone in ["CalendarDaySession", "DayGridRender", "DayBounds", "mayShowAvailable", "func layout()"] { #expect(!read.contains(gone), "\(gone)") }
        let grid = try kit("DayGridLayout.swift")
        #expect(grid.contains("    static func make(date: String, timeZoneId: String, items: [CalendarItem], blocks: [GridBusyBlock]?) -> DayGridLayout? {") && !grid.contains("public static func make(date: String, timeZoneId: String, items:"))
        #expect(grid.contains("    static func build(date: String, timeZoneId: String, sources: [GridSource], busyKnown: Bool, itemCount: Int, blockCount: Int) -> DayGridLayout? {") && !grid.contains("public static func build("))
        let model = try kit("CalendarModel.swift")
        #expect(model.contains("    public func renderDay(_ date: String) -> DayModelRender {"))
    }

    @Test(.enabled(if: CalendarMountGateTests.appFolder != nil))
    func noAppSourceBuildsALayoutOutsideTheModelOrUsesTheRemovedSession() throws {
        let root = try #require(Self.appFolder)
        let names = try FileManager.default.contentsOfDirectory(atPath: root).filter { $0.hasSuffix(".swift") }
        #expect(!names.isEmpty)
        for name in names {
            let source = try String(contentsOfFile: root + "/" + name, encoding: .utf8)
            for forbidden in [".layout()", "DayGridLayout.make", "DayGridLayout.build", "CalendarDaySession", "DayGridRender"] { #expect(!source.contains(forbidden), "\(name) \(forbidden)") }
        }
    }

    private func kit(_ name: String) throws -> String {
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<3 { directory.deleteLastPathComponent() }
        let candidates = [directory.appendingPathComponent("Sources/VamoKit/\(name)"), URL(fileURLWithPath: ProcessInfo.processInfo.environment["VK_KIT_SOURCES"] ?? "/nonexistent").appendingPathComponent(name)]
        for url in candidates { if let text = try? String(contentsOf: url, encoding: .utf8) { return text } }
        throw Missing()
    }

    private static var hasKitSources: Bool {
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<3 { directory.deleteLastPathComponent() }
        let candidates = [directory.appendingPathComponent("Sources/VamoKit/CalendarDayRead.swift"), URL(fileURLWithPath: ProcessInfo.processInfo.environment["VK_KIT_SOURCES"] ?? "/nonexistent").appendingPathComponent("CalendarDayRead.swift")]
        return candidates.contains { FileManager.default.fileExists(atPath: $0.path) }
    }

    private struct Missing: Error {}
}
