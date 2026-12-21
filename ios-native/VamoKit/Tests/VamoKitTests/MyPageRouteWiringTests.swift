import Foundation
import Testing
@testable import VamoKit

/// Routing wiring only: these pins show which values the Me stack is wired to push and in what order.
/// They do not show that SwiftUI delivers or honours a tap; that needs the native UI tests on a Mac.
struct MyPageRouteWiringTests {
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

    private static func count(of token: String, in text: String) -> Int {
        text.components(separatedBy: token).count - 1
    }

    @Test(.enabled(if: MyPageRouteWiringTests.appSources != nil)) func theNonProviderHeaderPushesTheMyPageValueOnTheMeStackAndTheOtherBranchesAreUnchanged() {
        let me = Self.source("MeScreen.swift")
        #expect(!me.contains("MyPageScreen("), "the Me screen no longer builds My page itself")
        #expect(!me.contains("navigationDestination(for:"), "the destination is registered once, on the stack, not by the Me screen")
        let header = me.range(of: "if !account.isProvider {")
        let slug = me.range(of: "} else if let link = providerPublicLink {")
        let fallback = me.range(of: "NavigationLink(value: AppLink.account) { nameBlock }")
        #expect(header != nil && slug != nil && fallback != nil && header!.lowerBound < slug!.lowerBound && slug!.lowerBound < fallback!.lowerBound)
        #expect(me.contains(".accessibilityIdentifier(\"me.name\")"))
        #expect(me.contains("NavigationLink(value: AppLink.settingsHub) { MeHubLabel(title: \"Settings\", symbol: HubSymbol.settings) }"), "Settings is the in-app hub value route over the shared store")
    }

    @Test(.enabled(if: MyPageRouteWiringTests.appSources != nil)) func theMeSnapshotStoreIsBuiltOnceOnTheNavigatorAndSharedByTheMeScreenAndTheMyPageDestination() {
        let me = Self.source("MeScreen.swift")
        let navigator = Self.source("Navigator.swift")
        #expect(me.contains("@Environment(Navigator.self) private var navigator") && me.contains("private var store: MeSnapshotStore { navigator.meStore }"))
        #expect(!me.contains("MeSnapshotStore()") && !me.contains("@State private var store"))
        #expect(Self.count(of: "MeSnapshotStore()", in: navigator) == 1 && navigator.contains("@ObservationIgnored let meStore = MeSnapshotStore()"))
        let destination = navigator.range(of: "struct LinkDestination: View")
        let account = navigator.range(of: "case .account: ProfileScreen(account: account)")
        let myPage = navigator.range(of: "case .myPage: MyPageScreen(store: navigator.meStore)")
        #expect(destination != nil && account != nil && myPage != nil && destination!.lowerBound < account!.lowerBound && account!.upperBound <= myPage!.lowerBound)
        #expect(navigator.contains("let account: Account\n    @Environment(Navigator.self) private var navigator"))
        #expect(Self.count(of: "MyPageScreen(", in: navigator) == 1)
    }

    @Test(.enabled(if: MyPageRouteWiringTests.appSources != nil)) func editOpensTheMyPageEditorFromTheHeaderAndStartCoachingIsUntouched() {
        let screen = Self.source("MyPageScreen.swift")
        #expect(screen.contains("NavigationLink(value: AppLink.myPageEdit) { pillLabel(\"Edit\") }") && screen.contains(".accessibilityIdentifier(\"mypage.edit\")"))
        #expect(screen.contains("Capsule().fill(Color.white)") && screen.contains(".accessibilityIdentifier(\"mypage.share\")"), "white Share/Edit pills on the mint band (frame 142)")
        #expect(!screen.contains("MyPageEditLabel()") && !screen.contains("AccountScreen("))
        #expect(screen.contains(".navigationDestination(item: $openingSetup) { intended in") && screen.contains("Button { openSetup(key) } label: { Text(\"Start coaching\").frame(maxWidth: .infinity) }"))
        #expect(screen.contains(".accessibilityIdentifier(\"mypage.startCoaching\")"))
    }

    @Test(.enabled(if: MyPageRouteWiringTests.appSources != nil)) func bothValuesResolveThroughTheSameStackRegistrationInOrder() {
        let tabs = Self.source("MainTabs.swift")
        #expect(Self.count(of: ".navigationDestination(for: AppLink.self)", in: tabs) == 2, "one registration on the tab stack and one on the sheet stack")
        #expect(tabs.contains("NavigationStack(path: navigator.path(for: tab))") && tabs.contains("LinkDestination(link: link, account: account)"))
        let navigator = Self.source("Navigator.swift")
        #expect(navigator.contains("func path(for tab: AppTab) -> Binding<[AppLink]> {"))
        let path: [AppLink] = [.myPage, .account]
        #expect(path.map { $0.path } == ["/me/my-page", "/settings/account"])
    }

    @Test(.enabled(if: MyPageRouteWiringTests.appSources != nil)) func theProgressScreenMountsRadarAndHistoryBehindAMyPageEntry() {
        let screen = Self.source("MyPageScreen.swift")
        #expect(screen.contains(".task { hasLearner = await myPageLearnerContent(session) }"), "the entry follows the learner-content read")
        #expect(screen.contains("if hasLearner {") && screen.contains("navigator.open(.myProgress, isProvider: session.account?.isProvider ?? false)") && screen.contains(".accessibilityIdentifier(\"mypage.progress\")"), "a value push with no target id in the page")
        #expect(!screen.contains("struct PlayerProgressScreen: View {"), "the destination lives in the navigator, not the page")
        let progress = Self.source("PlayerProgressScreen.swift")
        #expect(progress.contains("struct PlayerProgressScreen: View {") && progress.contains("EPPageHeader(title: \"Progress\", back: { playerId == nil ? navigator.pop() : dismiss() })"), "the destination is its own F15 screen without avatar")
        #expect(progress.contains("session.api.run(.progressGet, ProgressInput(playerId: pid))") && progress.contains("session.api.run(.lessonsHistory, LessonsHistoryInput(playerId: pid))"), "radar and history come from the user-scoped reads")
        #expect(progress.contains("ProgressRadarView(axes: axes)") && progress.contains("LessonHistorySection(rows: rows, person:"), "radar and history reuse the learner components")
        let link = Self.source("Navigator.swift")
        #expect(link.contains("case .myProgress: PlayerProgressScreen()"), "the value resolves where myPage does")
    }
}
