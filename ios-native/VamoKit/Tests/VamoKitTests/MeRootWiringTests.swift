import Foundation
import Testing
@testable import VamoKit

struct MeRootWiringTests {
    private static let appSources: URL? = {
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { directory.deleteLastPathComponent() }
        let candidate = directory.appendingPathComponent("Vamoverse", isDirectory: true)
        return FileManager.default.fileExists(atPath: candidate.appendingPathComponent("MeLook.swift").path) ? candidate : nil
    }()

    private static func source(_ name: String) -> String {
        guard let root = appSources else { return "" }
        return (try? String(contentsOf: root.appendingPathComponent(name), encoding: .utf8)) ?? ""
    }

    @Test(.enabled(if: MeRootWiringTests.appSources != nil)) func theMeRootLeavesPublicPagePackagesPricesAndCancelRulesOffAndTheProviderHeaderOpensThePublicPage() {
        let me = Self.source("MeScreen.swift")
        #expect(me.contains("private static let leftOffRoot: Set<String> = [\"publicPage\", \"packages\", \"prices\", \"cancelRules\"]"))
        #expect(me.contains("let rows = block.rows.filter { !Self.leftOffRoot.contains($0.key) }"))
        #expect(me.contains("NavigationLink(value: AppLink.provider(slug: slug)) { nameBlock }") && me.contains(".accessibilityHint(\"Open my public page\")"))
        #expect(me.contains("Button { editingName = true } label: { nameBlock }") && me.contains("guard account.isProvider,"))
    }

    @Test(.enabled(if: MeRootWiringTests.appSources != nil)) func lessonsAndPaidHittingOpenWithWhenAndWhereCalendarAndKeepPackagesPricesAndCancelRules() {
        let lessons = Self.source("LessonsScreen.swift")
        let when = lessons.range(of: "Section(\"When and where\")")
        let current = lessons.range(of: "Section(\"Current\")")
        #expect(when != nil && current != nil && when!.lowerBound < current!.lowerBound)
        #expect(lessons.contains("navigator.open(.coachCalendar(), isProvider: true)") && lessons.contains("Text(\"Set when I’m available\")"))
        for token in ["AppLink.parse(\"/settings/payouts\")", "AppLink.prices", "AppLink.cancelRules", ".accessibilityIdentifier(\"me.packages\")", ".accessibilityIdentifier(\"me.prices\")", ".accessibilityIdentifier(\"me.cancelRules\")"] {
            #expect(lessons.contains(token), "\(token)")
        }
    }

    @Test(.enabled(if: MeRootWiringTests.appSources != nil)) func nameAndUsernameStayEditableFromProfile() {
        let settings = Self.source("SettingsScreens.swift")
        #expect(settings.contains(".accessibilityIdentifier(\"profile.name\")") && settings.contains("NameSheet(details: data.details) { await reload() }"))
    }
}

struct MeRootPolishWiringTests {
    private static let appSources: URL? = {
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { directory.deleteLastPathComponent() }
        let candidate = directory.appendingPathComponent("Vamoverse", isDirectory: true)
        return FileManager.default.fileExists(atPath: candidate.appendingPathComponent("MeLook.swift").path) ? candidate : nil
    }()

    private static func source(_ name: String) -> String {
        guard let root = appSources else { return "" }
        return (try? String(contentsOf: root.appendingPathComponent(name), encoding: .utf8)) ?? ""
    }

    @Test(.enabled(if: MeRootPolishWiringTests.appSources != nil)) func lessonsCarriesTheRacketAndThePortraitIsPlainWithPhotoEditingInProfile() {
        let look = Self.source("MeLook.swift")
        #expect(look.contains("case \"lessons\": \"tennis.racket\"") && !look.contains("case \"lessons\": \"calendar\""))
        let me = Self.source("MeScreen.swift")
        #expect(me.contains("MePortrait(name: data.details.displayName, photoUrl: data.details.photoUrl)"))
        let settings = Self.source("SettingsScreens.swift")
        #expect(settings.contains("PhotoButton(playerId: nil, name: data.details.displayName, photoUrl: data.details.photoUrl, size: 44, saved: reload)"))
    }
}
