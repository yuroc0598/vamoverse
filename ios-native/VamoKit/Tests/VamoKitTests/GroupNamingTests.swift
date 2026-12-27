import Foundation
import Testing
@testable import VamoKit

struct GroupNamingTests {
    private static let appDirectory: URL? = {
        if let path = ProcessInfo.processInfo.environment["VK_APP_SOURCES"] { return URL(fileURLWithPath: path, isDirectory: true) }
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { directory.deleteLastPathComponent() }
        let candidate = directory.appendingPathComponent("Vamoverse", isDirectory: true)
        return FileManager.default.fileExists(atPath: candidate.appendingPathComponent("OfferingScreens.swift").path) ? candidate : nil
    }()

    private static let kitDirectory: URL? = {
        if let path = ProcessInfo.processInfo.environment["VK_KIT_SOURCES"] { return URL(fileURLWithPath: path, isDirectory: true) }
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { directory.deleteLastPathComponent() }
        let candidate = directory.appendingPathComponent("VamoKit/Sources/VamoKit", isDirectory: true)
        return FileManager.default.fileExists(atPath: candidate.appendingPathComponent("Labels.swift").path) ? candidate : nil
    }()

    private static func read(_ directory: URL?, _ name: String) -> String {
        guard let directory else { return "" }
        return (try? String(contentsOf: directory.appendingPathComponent(name), encoding: .utf8)) ?? ""
    }

    private static func text(_ relative: String) -> String {
        if relative.hasPrefix("Vamoverse/") { return read(appDirectory, String(relative.dropFirst("Vamoverse/".count))) }
        return read(kitDirectory, String(relative.dropFirst("VamoKit/Sources/VamoKit/".count)))
    }

    private static var appPresent: Bool { appDirectory != nil && kitDirectory != nil }

    private static func swiftSources() -> [(name: String, text: String)] {
        var found: [(String, String)] = []
        for (folder, directory) in [("Vamoverse", appDirectory), ("VamoKit/Sources/VamoKit", kitDirectory)] {
            guard let directory, let names = try? FileManager.default.contentsOfDirectory(atPath: directory.path) else { continue }
            for name in names.sorted() where name.hasSuffix(".swift") { found.append(("\(folder)/\(name)", read(directory, name))) }
        }
        return found
    }

    @Test func freshCreationOffersExactlyPrivateGroupAndPaidHittingWithNoDuplicateGroupChoice() {
        let kinds = Labels.shared.selectableOfferingKinds
        #expect(kinds == ["private", "group", "hitting"])
        let labels = kinds.map { Labels.shared.offeringKindSelectable($0) }
        #expect(labels == ["Private lesson", "Group lesson", "Paid hitting"] && Set(labels).count == labels.count)
        #expect(!kinds.contains("semi_private") && !labels.contains { $0.localizedCaseInsensitiveContains("semi") })
    }

    @Test func aStoredLegacyKindStillReadsAsGroupWhileItsRateKeepsTheDistinctUpToFourLabel() {
        #expect(Labels.shared.offeringKind("semi_private") == "Group lesson" && Labels.shared.offeringKind("group") == "Group lesson")
        #expect(Labels.shared.offeringKind("private") == "Private lesson" && Labels.shared.offeringKind("hitting") == "Paid hitting")
        let rates = ["private", "semi_private", "group", "hitting"].map { Labels.shared.offeringRate($0) }
        #expect(rates == ["Private lesson", "Group lesson, up to 4 players", "Group lesson", "Paid hitting"] && Set(rates).count == 4)
    }

    @Test func aDeepLinkAskingForTheLegacyKindOpensGroupAndOtherKindsPassThrough() {
        #expect(Labels.shared.presentedOfferingKind("semi_private") == "group")
        for kind in ["private", "group", "hitting", "unknown"] { #expect(Labels.shared.presentedOfferingKind(kind) == kind) }
        #expect(Labels.shared.selectableOfferingKinds.contains(Labels.shared.presentedOfferingKind("semi_private")))
    }

    @Test(.enabled(if: GroupNamingTests.appPresent)) func theCatalogFileCarriesNoSemiPrivateWordingButKeepsTheStoredEnumKeys() {
        let catalog = Self.text("VamoKit/Sources/VamoKit/Resources/strings.json")
        #expect(!catalog.isEmpty)
        for banned in ["Semi-private", "semi-private", "Semi private", "semi private", "Semiprivate"] { #expect(!catalog.contains(banned), "\(banned)") }
        #expect(catalog.contains("\"semi_private\"") && catalog.contains("\"offeringKindSelectable\"") && catalog.contains("\"offeringRate\""))
        #expect(catalog.contains("\"semi_private\": \"Group lesson, up to 4 players\"") && catalog.contains("\"groupSmall\": \"Group, up to 4 players\""))
    }

    @Test(.enabled(if: GroupNamingTests.appPresent)) func noSwiftSourceHardCodesSemiPrivateWording() {
        let sources = Self.swiftSources()
        #expect(!sources.isEmpty)
        let allowed = ["InviteOptions.Row(id: \"semi-private\", kind: .group(sessionId: sessionId), title: semiPrivateTitle, subtitle: subtitle)",
                       "case \"semi_private\", \"semi-private\", \"group\", \"group_lesson\", \"clinic\": \"group\""]
        for line in allowed {
            #expect(sources.filter { $0.text.contains(line) }.count == 1, "\(line)")
        }
        for (name, text) in sources {
            let checked = allowed.reduce(text) { $0.replacingOccurrences(of: $1, with: "") }
            for banned in ["Semi-private", "semi-private", "Semi private", "semi private", "Semiprivate", "semiprivate"] { #expect(!checked.contains(banned), "\(name) \(banned)") }
        }
    }

    @Test(.enabled(if: GroupNamingTests.appPresent)) func theCreationPickerReadsTheSelectableCatalogOnlyOnFreshCreationAndEditsKeepTheStoredKind() {
        let screen = Self.text("Vamoverse/OfferingScreens.swift")
        for token in ["Labels.shared.selectableOfferingKinds.filter { $0 == \"hitting\" ? settings.offersHitting : settings.offersCoaching }",
                      "if offering == nil && kinds.count > 1 {", "ForEach(kinds, id: \\.self) { Text(Labels.shared.offeringKindSelectable($0)).tag($0) }",
                      "initialKind.map { Labels.shared.presentedOfferingKind($0) }.flatMap { kinds.contains($0) ? $0 : nil } ?? kinds.first ?? \"group\"",
                      "(form.kind == \"semi_private\" ? 2 : 1)...", "[\"private\": 1, \"semi_private\": 2, \"group\": 8, \"hitting\": 1]",
                      "private var canPickStudent: Bool { offering == nil && form.repeatMode != \"slots\" && (form.kind == \"private\" || form.kind == \"semi_private\") }"] {
            #expect(screen.contains(token), "\(token)")
        }
        #expect(!screen.contains("[\"private\", \"semi_private\", \"group\", \"hitting\"].filter"))
        #expect(screen.components(separatedBy: "Labels.shared.offeringKindSelectable(").count - 1 == 1)
    }

    @Test(.enabled(if: GroupNamingTests.appPresent)) func theRatesFormKeepsFourDistinctRowsAndTheirStoredFieldsWithTheCatalogRateLabels() {
        let settings = Self.text("Vamoverse/SettingsScreens.swift")
        for kind in ["private", "semi_private", "group", "hitting"] { #expect(settings.contains("rate(Labels.shared.offeringRate(\"\(kind)\"), \"\(kind)\")"), "\(kind)") }
        #expect(!settings.contains("Labels.shared.offeringKind(\"semi_private\")") && !settings.contains("Labels.shared.offeringKind(\"group\")"))
        #expect(settings.contains("private static let rateField = [\"private\": \"ratePrivateCents\", \"semi_private\": \"rateSemiPrivateCents\", \"group\": \"rateGroupCents\", \"hitting\": \"rateHittingCents\"]"))
        #expect(settings.contains("input.ratePrivateCents = cents(\"private\"); input.rateSemiPrivateCents = cents(\"semi_private\")"))
    }

    @Test(.enabled(if: GroupNamingTests.appPresent)) func theLessonsListStillQuickEditsStoredLegacyRowsAndNoOtherOwnersScreenChanged() {
        let lessons = Self.text("Vamoverse/LessonsScreen.swift")
        #expect(lessons.contains("private static let quickKinds: Set<String> = [\"private\", \"semi_private\", \"hitting\"]"))
        for other in ["LessonsScreen.swift", "MeScreen.swift", "HomeScreen.swift", "CoachCalendar.swift", "FindScreen.swift", "MoneyScreen.swift"] {
            let text = Self.text("Vamoverse/\(other)")
            for token in ["selectableOfferingKinds", "offeringKindSelectable", "presentedOfferingKind", "offeringRate("] { #expect(!text.contains(token), "\(other) \(token)") }
        }
    }
}
