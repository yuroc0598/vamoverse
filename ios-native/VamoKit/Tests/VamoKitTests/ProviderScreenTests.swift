import Foundation
import Testing
@testable import VamoKit

struct ProviderScreenTests {
    private static let directory: URL = {
        var url = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { url.deleteLastPathComponent() }
        return url.appendingPathComponent("Vamoverse", isDirectory: true)
    }()

    private static func source(_ name: String) -> String { (try? String(contentsOf: directory.appendingPathComponent(name), encoding: .utf8)) ?? "" }

    @Test(.enabled(if: !ProviderScreenTests.source("ProviderScreen.swift").isEmpty)) func thePublicPageCallsAHittingOnlyCoachPaidHitter() {
        let screen = Self.source("ProviderScreen.swift")
        #expect(screen.contains(#"else if provider.offersHitting { out.append("Paid hitter") }"#))
        #expect(!screen.contains("Hitting partner"))
    }
}
