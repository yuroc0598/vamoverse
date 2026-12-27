import Foundation
import Testing
@testable import VamoKit

struct OnboardingToggleTests {
    private static let appSources: URL? = {
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { directory.deleteLastPathComponent() }
        let candidate = directory.appendingPathComponent("Vamoverse", isDirectory: true)
        return FileManager.default.fileExists(atPath: candidate.appendingPathComponent("OnboardingScreen.swift").path) ? candidate : nil
    }()

    private static func source(_ name: String) -> String {
        guard let root = appSources else { return "" }
        return (try? String(contentsOf: root.appendingPathComponent(name), encoding: .utf8)) ?? ""
    }

    private static var style: String {
        let look = source("EmeraldPearl.swift")
        guard let start = look.range(of: "struct VamoToggleStyle: ToggleStyle"), let end = look.range(of: "\n}\n", range: start.upperBound..<look.endIndex) else { return "" }
        return String(look[start.lowerBound..<end.upperBound])
    }

    @Test func theOnboardingTogglesAreButtonDriven() throws {
        try #require(Self.appSources != nil)
        let onboarding = Self.source("OnboardingScreen.swift")
        #expect(!onboarding.contains("struct OnboardingSwitchStyle"), "one shared style for every switch")
        #expect(Self.style.contains("Button { configuration.isOn.toggle() }"), "taps flip through a Button like the proven EP switches, never the dead UISwitch path")
        #expect(!onboarding.contains("accessibilityIdentifier(\"epToggle\")"), "row identifiers stay per-row so AX targeting is unchanged")
    }

    @Test func everyOnboardingToggleUsesTheStyle() throws {
        try #require(Self.appSources != nil)
        let onboarding = Self.source("OnboardingScreen.swift")
        #expect(onboarding.components(separatedBy: ".toggleStyle(VamoToggleStyle())").count - 1 == 1, "only kid consent rides the style now; roles and adult are checkbox buttons")
        #expect(!onboarding.contains(".toggleStyle(EPToggleStyle"), "the EP style would drop the custom labels and clash identifiers")
    }

    @Test func theSwitchKeepsTheSystemFootprint() throws {
        try #require(Self.appSources != nil)
        #expect(Self.style.contains(".frame(width: 51, height: 31)"), "same 51x31 footprint as the system switch")
        #expect(Self.style.contains("configuration.isOn ? EP.green : EP.line"), "same on/off colors as the app's working switches")
    }
}
