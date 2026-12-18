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

    @Test func theOnboardingTogglesAreButtonDriven() {
        guard Self.appSources != nil else { return }
        let onboarding = Self.source("OnboardingScreen.swift")
        #expect(onboarding.contains("struct OnboardingSwitchStyle: ToggleStyle"))
        #expect(onboarding.contains("Button { configuration.isOn.toggle() }"), "taps flip through a Button like the proven EP switches, never the dead UISwitch path")
        #expect(!onboarding.contains("accessibilityIdentifier(\"epToggle\")"), "row identifiers stay per-row so AX targeting is unchanged")
    }

    @Test func everyOnboardingToggleUsesTheStyle() {
        guard Self.appSources != nil else { return }
        let onboarding = Self.source("OnboardingScreen.swift")
        #expect(onboarding.components(separatedBy: ".toggleStyle(OnboardingSwitchStyle())").count - 1 == 2, "box rows and kid consent both ride the style")
        #expect(!onboarding.contains(".toggleStyle(EPToggleStyle"), "the EP style would drop the custom labels and clash identifiers")
    }

    @Test func theSwitchKeepsTheSystemFootprint() {
        guard Self.appSources != nil else { return }
        let onboarding = Self.source("OnboardingScreen.swift")
        #expect(onboarding.contains(".frame(width: 51, height: 31)"), "same 51x31 footprint as the system switch")
        #expect(onboarding.contains("configuration.isOn ? EP.green : EP.line"), "same on/off colors as the app's working switches")
    }
}
