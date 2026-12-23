import Foundation
import Testing
@testable import VamoKit

struct CoachingDetailsScreensTests {
    private static let root: URL = {
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { directory.deleteLastPathComponent() }
        return directory.appendingPathComponent("Vamoverse", isDirectory: true)
    }()

    private static func source(_ name: String) -> String {
        (try? String(contentsOf: root.appendingPathComponent(name), encoding: .utf8)) ?? ""
    }

    @Test(.enabled(if: !CoachingDetailsScreensTests.source("CoachingSettings.swift").isEmpty)) func theCancelScreenHasTwoLabeledOptionCards() {
        let screen = Self.source("CoachingSettings.swift")
        #expect(!screen.isEmpty)
        #expect(screen.contains("EPPageHeader(title: \"Cancellation rules\", back: { navigator.pop() })"))
        #expect(screen.contains("Text(\"Free until\").font(.subheadline.weight(.bold))"))
        #expect(screen.contains("Text(\"Late fee\").font(.subheadline.weight(.bold))"))
        #expect(screen.contains("optionCard(options: windows.map") && screen.contains("optionCard(options: fees"))
        #expect(screen.contains("identifier: \"coaching.cancel.window\"") && screen.contains("identifier: \"coaching.cancel.fee\""))
        #expect(screen.contains(".accessibilityIdentifier(\"\\(identifier).\\(option.0)\")"))
        #expect(screen.contains("session.api.run(.providerUpdate, input)"))
    }

    @Test(.enabled(if: !CoachingDetailsScreensTests.source("CoachingSettings.swift").isEmpty)) func theQuietScreenHasATogglePlusFromToRows() {
        let screen = Self.source("CoachingSettings.swift")
        #expect(screen.contains("EPPageHeader(title: \"Quiet hours\", back: { navigator.pop() })"))
        #expect(screen.contains(".toolbar(.hidden, for: .navigationBar)"))
        #expect(screen.contains(".tint(EP.green)"))
        #expect(!screen.contains(".toggleStyle(EPToggleStyle())"))
        #expect(screen.contains("Toggle(\"Quiet hours\", isOn: Binding(get: { prefs.quietHours }"))
        #expect(screen.contains("FormDateTimeRow(label: \"From\""))
        #expect(screen.contains("FormDateTimeRow(label: \"To\""))
        #expect(screen.contains("identifier: \"coaching.quiet.from\", labelWeight: .regular, compact: true)"))
        #expect(screen.contains("identifier: \"coaching.quiet.to\", labelWeight: .regular, compact: true)"))
        #expect(screen.contains("Text(\"Updated.\").accessibilityIdentifier(\"coaching.quiet.updated\")"))
        #expect(screen.contains("session.api.run(.updateNotificationPreferences, patch)"))
    }

    @Test(.enabled(if: !CoachingDetailsScreensTests.source("MeScreen.swift").isEmpty)) func theSettingsRootUsesTheFifteenBandAndRendersDetails() {
        let screen = Self.source("MeScreen.swift")
        #expect(screen.contains("EPPageHeader(title: \"Settings\", back: { dismiss() })"))
        #expect(screen.contains("subtitle: entry.detail"))
    }

    @Test(.enabled(if: !CoachingDetailsScreensTests.source("CoachingSettings.swift").isEmpty)) func theCoachingRowTitleIsCancellationRules() {
        let layout = Self.source("CoachingSettings.swift")
        #expect(layout.contains("EPPageHeader(title: \"Cancellation rules\""))
        #expect(!layout.contains("title: \"Cancel rules\""))
    }
}
