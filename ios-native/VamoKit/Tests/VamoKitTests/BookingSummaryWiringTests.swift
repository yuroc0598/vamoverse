import Foundation
import Testing
@testable import VamoKit

struct BookingSummaryWiringTests {
    private static let appSources: URL? = {
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { directory.deleteLastPathComponent() }
        let candidate = directory.appendingPathComponent("Vamoverse", isDirectory: true)
        return FileManager.default.fileExists(atPath: candidate.appendingPathComponent("BookingScreen.swift").path) ? candidate : nil
    }()

    private static func source(_ name: String) -> String {
        guard let root = appSources else { return "" }
        return (try? String(contentsOf: root.appendingPathComponent(name), encoding: .utf8)) ?? ""
    }

    @Test func theSummaryCardShowsTheAddressOnce() throws {
        try #require(Self.appSources != nil)
        let text = Self.source("BookingScreen.swift")
        guard let start = text.range(of: "private var summaryCard")?.lowerBound,
              let end = text.range(of: "private var peopleCard")?.lowerBound, start < end else {
            Issue.record("summaryCard not found")
            return
        }
        let card = String(text[start..<end])
        #expect(card.contains("placeAddress:"))
        #expect(!card.contains("extras.append(address)"))
        #expect(card.contains("extras.append(note)"))
    }
}
