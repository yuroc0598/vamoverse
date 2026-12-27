import Foundation
import Testing
@testable import VamoKit

struct SettingsValueRoutesTests {
    private static let appSources: URL? = {
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { directory.deleteLastPathComponent() }
        let candidate = directory.appendingPathComponent("Vamoverse", isDirectory: true)
        return FileManager.default.fileExists(atPath: candidate.appendingPathComponent("MainTabs.swift").path) ? candidate : nil
    }()

    private static func source(_ name: String) -> String {
        guard let root = appSources else { return "" }
        return (try? String(contentsOf: root.appendingPathComponent(name), encoding: .utf8)) ?? ""
    }

    private static func section(of text: String, from start: String, to end: String) -> String {
        guard let from = text.range(of: start), let to = text.range(of: end, range: from.upperBound..<text.endIndex) else { return "" }
        return String(text[from.lowerBound..<to.lowerBound])
    }

    private static let inAppOnly: [AppLink] = [.settingsHub, .help, .legal, .contactUs, .rating, .cancelDay(date: "2026-12-07")]

    @Test func theSettingsHubIsADistinctRouteAndTheDeepLinkStillOpensTheMeTab() {
        #expect(AppLink.parse("/settings") == .settings && AppLink.settings != AppLink.settingsHub)
        #expect(AppLink.settingsHub.path == "/settings" && AppLink.settings.path == "/settings")
        #expect(Set(Self.inAppOnly).count == Self.inAppOnly.count && !Self.inAppOnly.contains(.settings))
    }

    @Test func theInAppRoutesAreNeverProducedByParsingAndTheirPathsKeepTheExistingWebPaths() {
        #expect(AppLink.help.path == "/help" && AppLink.contactUs.path == "/help/contact" && AppLink.legal.path == "/settings/legal")
        #expect(AppLink.rating.path == "/settings/account" && AppLink.cancelDay(date: "2026-12-07").path == "/calendar")
        for text in ["/settings", "/help", "/help/contact", "/settings/legal", "/settings/account", "/settings/account#rating", "/calendar", "/calendar?view=week", "vamoverse://settings", "vamoverse://help"] {
            #expect(!Self.inAppOnly.contains(AppLink.parse(text)), "\(text)")
        }
        #expect(AppLink.parse("/settings/account#rating") == .account)
        #expect(AppLink.cancelDay(date: "2026-12-07") != AppLink.cancelDay(date: "2026-12-08"))
    }

    @Test func existingValueRoutesAndTheirDeepLinksAreUnchanged() {
        #expect(AppLink.parse("/settings/account#password") == .accountSecurity && AppLink.parse("/settings/account#privacy") == .accountPrivacy && AppLink.parse("/settings/account") == .account)
        #expect(AppLink.accountSecurity.path == "/settings/account#account" && AppLink.myPage.path == "/me/my-page")
    }

    @Test(.enabled(if: SettingsValueRoutesTests.appSources != nil)) func everyInAppRouteHasExactlyOneDestinationAndNoneIsATabRoot() {
        let navigator = Self.source("Navigator.swift")
        let destination = Self.section(of: navigator, from: "struct LinkDestination: View {", to: "struct WebOnlyScreen: View {")
        for line in ["case .settingsHub: SettingsScreen(store: navigator.meStore)", "case .help: HelpScreen()", "case .legal: LegalScreen()", "case .contactUs: ContactUsScreen()", "case .rating: RatingRoute(account: account)", "case .cancelDay(let date): CancelDayScreen(date: date)", "case .settings: MeScreen(account: account, back: { navigator.pop() })"] {
            #expect(destination.components(separatedBy: line).count - 1 == 1, "\(line)")
        }
        let root = Self.section(of: navigator, from: "    private func rootTab(for link: AppLink, isProvider: Bool) -> AppTab? {", to: "struct LinkDestination: View {")
        #expect(root.contains("case .settings: .me") && !root.contains("settingsHub") && !root.contains(".help") && !root.contains(".rating") && !root.contains(".cancelDay") && root.contains("default: nil"))
    }

    @Test(.enabled(if: SettingsValueRoutesTests.appSources != nil)) func theMeAndSettingsRowsAreValueLinksWithTheirIdentifiersAndTitles() {
        let profile = Self.source("MeProfile.swift")
        for line in ["NavigationLink(value: AppLink.settingsHub) {", ".accessibilityIdentifier(\"me.settings\")"] {
            #expect(profile.contains(line), "\(line)")
        }
        let me = Self.source("MeScreen.swift")
        for line in ["SvgSettingsRow(link: .help, title: \"Help & support\", strokes: SettingsIconArt.headset, identifier: \"me.help\")",
                     "svgLegalRow(title: \"Terms of Service\", strokes: SettingsIconArt.scrollText, identifier: \"me.terms\", document: terms)",
                     "svgLegalRow(title: \"Privacy Policy\", strokes: SettingsIconArt.fileText, identifier: \"me.privacyPolicy\", document: privacy)"] {
            #expect(me.contains(line), "\(line)")
        }
        let settingsScreen = Self.section(of: me, from: "struct SettingsScreen: View {", to: "private struct SettingsContent: View {")
        #expect(settingsScreen.contains("SettingsContent(data: data, store: store, reload: { await store.refresh(session) })") && settingsScreen.contains("SettingsHeader(back: { dismiss() })") && settingsScreen.contains("let store: MeSnapshotStore"))
        let meScreen = Self.section(of: me, from: "struct MeScreen: View {", to: "@MainActor\nfunc meScope")
        #expect(meScreen.contains("private var store: MeSnapshotStore { navigator.meStore }"), "the one shared Me store")
        for name in ["MeScreen.swift", "SettingsScreens.swift"] { #expect(!Self.source(name).contains("NavigationLink {"), "\(name)") }
    }

    @Test(.enabled(if: SettingsValueRoutesTests.appSources != nil)) func theRatingRouteReadsItsOwnPlayerAndKeepsItsTitleBackAndLiveReload() {
        let settings = Self.source("SettingsScreens.swift")
        let route = Self.section(of: settings, from: "struct RatingRoute: View {", to: "struct RatingScreen: View {")
        #expect(!route.isEmpty && route.contains("players.first { $0.id == account.playerId }") && route.contains("reloadsOnDataChange: false"))
        #expect(route.contains("RatingScreen(player: me, reload: reload)") && !route.contains(".navigationTitle("))
        let profile = Self.section(of: settings, from: "private struct ProfileForm: View {", to: "struct NotificationsSettingsScreen: View {")
        #expect(profile.contains("if let me = data.me {\n                    Button { ratingShown = true } label: {") && profile.contains(".navigationDestination(isPresented: $ratingShown) { if let me = data.me { RatingScreen(player: me, reload: reload, close: { ratingShown = false }) } }") && profile.contains(".accessibilityIdentifier(\"profile.rating\")"))
        #expect(profile.contains("ratingValue(me) ?? \"Not set\""))
    }

    @Test(.enabled(if: SettingsValueRoutesTests.appSources != nil)) func theProfileEditorsUseThePageHeaderAndStartThirtySixBelowIt() {
        let settings = Self.source("SettingsScreens.swift")
        let leaf = Self.section(of: settings, from: "private func fieldLeaf(_ field: Field) -> some View {", to: "@ViewBuilder private func fieldEditor")
        #expect(leaf.contains("EPPageHeader(title: field.title, back: { open = nil })") && leaf.contains(".padding(.top, 36)") && !leaf.contains("largeTitle") && leaf.contains(".toolbar(.hidden, for: .navigationBar)"))
        let rating = Self.section(of: settings, from: "struct RatingScreen: View {", to: "private struct ProfileForm: View {")
        #expect(rating.contains("EPPageHeader(title: \"Rating\", back: { if let close { close() } else { navigator.pop() } })") && rating.contains(".padding(.top, 36)") && !rating.contains("largeTitle") && rating.contains(".toolbar(.hidden, for: .navigationBar)"))
    }

    @Test(.enabled(if: SettingsValueRoutesTests.appSources != nil)) func theTabAndSheetStacksStillRegisterTheSameOneAppLinkDestination() {
        let tabs = Self.source("MainTabs.swift")
        #expect(tabs.components(separatedBy: ".navigationDestination(for: AppLink.self)").count - 1 == 2)
        #expect(tabs.components(separatedBy: "NavigationStack(path: navigator.path(for: tab))").count - 1 == 1 && tabs.components(separatedBy: "NavigationStack(path: $navigator.sheetPath)").count - 1 == 1)
        #expect(tabs.components(separatedBy: ".safeAreaInset(edge: .bottom, spacing: 0)").count - 1 == 1, "pushed destinations, including Settings, Help, Terms and Rating, receive the bottom clearance from the shell's one bottom safe-area inset")
    }
}
