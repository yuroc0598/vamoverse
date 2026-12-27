import Foundation
import Testing
@testable import VamoKit

struct ChangeMethodCardTests {
    private static let appSources: URL? = {
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { directory.deleteLastPathComponent() }
        let candidate = directory.appendingPathComponent("Vamoverse", isDirectory: true)
        return FileManager.default.fileExists(atPath: candidate.appendingPathComponent("BookingScreen.swift").path) ? candidate : nil
    }()

    private func option(_ method: String) -> PayOption {
        PayOption(method: method, priceCents: 9000, processingFeeCents: 0, totalCents: 9000, cardTiming: nil, timingText: nil)
    }

    @Test func cardLeavesTheList() {
        let change = ChangeMethodChoice(title: "How will you pay?", options: [option("card"), option("venmo"), option("zelle")])
        #expect(change.usable.map(\.method) == ["venmo", "zelle"])
    }

    @Test func listWithoutCardStays() {
        let change = ChangeMethodChoice(title: "How will you pay?", options: [option("venmo"), option("cash")])
        #expect(change.usable.map(\.method) == ["venmo", "cash"])
    }

    @Test func onlyCardLeavesNothing() {
        let change = ChangeMethodChoice(title: "How will you pay?", options: [option("card")])
        #expect(change.usable.isEmpty)
        #expect(ChangeMethodChoice(title: "How will you pay?", options: []).usable.isEmpty)
    }

    @Test(.enabled(if: ChangeMethodCardTests.appSources != nil)) func sheetShowsOnlyUsable() throws {
        let root = try #require(Self.appSources)
        let sheet = try String(contentsOf: root.appendingPathComponent("BookingScreen.swift"), encoding: .utf8)
        #expect(sheet.contains("!change.usable.isEmpty"))
        #expect(sheet.contains("PayOptionPicker(options: change.usable,"))
    }
}
