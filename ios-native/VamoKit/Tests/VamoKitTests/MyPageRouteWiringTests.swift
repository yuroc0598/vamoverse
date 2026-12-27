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

    @Test(.enabled(if: MyPageRouteWiringTests.appSources != nil)) func theMeScreenRendersTheProfileItselfWithNoPublicPageBranches() {
        let me = Self.source("MeScreen.swift")
        let profile = Self.source("MeProfile.swift")
        #expect(!me.contains("MyPageScreen("), "the Me screen no longer builds My page itself")
        #expect(!me.contains("navigationDestination(for:"), "the destination is registered once, on the stack, not by the Me screen")
        #expect(!me.contains("MyPublicPageScreen") && !profile.contains("providerPublicLink"), "no public-page branches on Me")
        #expect(!profile.contains("Open My page") && !profile.contains("Open your public page"))
        #expect(profile.contains("NavigationLink(value: AppLink.editProfile)") && profile.contains("NavigationLink(value: AppLink.shareProfile)"))
        #expect(profile.contains(".accessibilityIdentifier(\"me.editProfile\")") && profile.contains(".accessibilityIdentifier(\"me.share\")"))
        #expect(profile.contains("NavigationLink(value: AppLink.settingsHub)"), "Settings stays a value route over the shared store")
    }

    @Test(.enabled(if: MyPageRouteWiringTests.appSources != nil)) func theFollowCountsRouteEachNumberToItsListTab() {
        let profile = Self.source("MeProfile.swift")
        #expect(profile.contains("AppLink.followList(tab: \"following\")") && profile.contains("AppLink.followList(tab: \"followers\")") && profile.contains("AppLink.followList(tab: \"connected\")"))
        let navigator = Self.source("Navigator.swift")
        #expect(navigator.contains("case .followList(let tab): FollowScreen(startTab: tab)"))
    }

    @Test(.enabled(if: MyPageRouteWiringTests.appSources != nil)) func theMeSnapshotStoreIsBuiltOnceOnTheNavigatorAndSharedByTheMeScreen() {
        let me = Self.source("MeScreen.swift")
        let navigator = Self.source("Navigator.swift")
        #expect(me.contains("@Environment(Navigator.self) private var navigator") && me.contains("private var store: MeSnapshotStore { navigator.meStore }"))
        #expect(!me.contains("MeSnapshotStore()") && !me.contains("@State private var store"))
        #expect(Self.count(of: "MeSnapshotStore()", in: navigator) == 1 && navigator.contains("@ObservationIgnored let meStore = MeSnapshotStore()"))
        let destination = navigator.range(of: "struct LinkDestination: View")
        let account = navigator.range(of: "case .account: ProfileScreen(account: account)")
        let edit = navigator.range(of: "case .editProfile: EditProfileScreen(account: account)")
        #expect(destination != nil && account != nil && edit != nil && destination!.lowerBound < account!.lowerBound && account!.upperBound <= edit!.lowerBound)
        #expect(navigator.contains("let account: Account\n    @Environment(Navigator.self) private var navigator"))
        #expect(navigator.contains("case .myPage: MeScreen(account: account, back: { navigator.pop() })") && navigator.contains("case .myPublicPage: MeScreen(account: account, back: { navigator.pop() })"), "the old values land on the new Me")
        #expect(navigator.contains("case .settings: MeScreen(account: account, back: { navigator.pop() })"), "settings pushes Me with a back arrow")
        #expect(navigator.contains("case .myPageEdit: EditProfileScreen(account: account)"), "the old editor value lands on Edit profile")
    }

    @Test(.enabled(if: MyPageRouteWiringTests.appSources != nil)) func pushedMeShowsOneBackArrowAndTheTabShowsNone() {
        let profile = Self.source("MeProfile.swift")
        #expect(profile.contains("if let back {") && profile.contains("Button(action: back)") && profile.contains(".accessibilityIdentifier(\"epPageBack\")"), "pushed Me draws the back arrow")
        #expect(profile.contains(".contentShape(Rectangle())") && profile.contains(".epSwipeBack()"), "the arrow takes touches and swipes work")
        let tabs = Self.source("MainTabs.swift")
        #expect(tabs.contains("case .me: MeScreen(account: account)"), "the tab keeps Me without back")
        let provider = Self.source("ProviderScreen.swift")
        #expect(provider.contains("MeScreen(account: account, back: { navigator.pop() })"), "the own public page pushes Me with a back arrow")
        let details = Self.source("GroupDetailsScreen.swift")
        #expect(details.contains("push = .me") && details.contains("MeScreen(account: account, back: { self.push = nil })"), "the list pushes Me the same way it was pushed")
    }

    @Test(.enabled(if: MyPageRouteWiringTests.appSources != nil)) func editProfileOpensFromMeAndStartCoachingGoesThroughTheSetupForm() {
        let profile = Self.source("MeProfile.swift")
        #expect(profile.contains("NavigationLink(value: AppLink.editProfile)"))
        let edit = Self.source("EditProfileScreen.swift")
        #expect(edit.contains("PhotoButton(playerId: nil, name: details.displayName, photoUrl: details.photoUrl, size: 96, badge: true, badgeLight: true, saved: reload)"))
        #expect(!edit.contains("BusinessScreen(") && !edit.contains("AccountScreen("))
        #expect(profile.contains("if extras?.startCoaching == true") && profile.contains("NavigationLink(value: AppLink.business(welcome: true))"))
        #expect(profile.contains(".accessibilityIdentifier(\"me.startCoaching\")"))
    }

    @Test(.enabled(if: MyPageRouteWiringTests.appSources != nil)) func bothValuesResolveThroughTheSameStackRegistrationInOrder() {
        let tabs = Self.source("MainTabs.swift")
        #expect(Self.count(of: ".navigationDestination(for: AppLink.self)", in: tabs) == 2, "one registration on the tab stack and one on the sheet stack")
        #expect(tabs.contains("NavigationStack(path: navigator.path(for: tab))") && tabs.contains("LinkDestination(link: link, account: account)"))
        let navigator = Self.source("Navigator.swift")
        #expect(navigator.contains("func path(for tab: AppTab) -> Binding<[AppLink]> {"))
        let path: [AppLink] = [.myPage, .account]
        #expect(path.map { $0.path } == ["/me/my-page", "/settings/account"])
        let editor: [AppLink] = [.editProfile, .shareProfile]
        #expect(editor.map { $0.path } == ["/me/edit-profile", "/me/share"])
    }

    @Test(.enabled(if: MyPageRouteWiringTests.appSources != nil)) func theProgressScreenMountsRadarAndHistoryBehindAMeEntry() {
        let profile = Self.source("MeProfile.swift")
        #expect(profile.contains("if extras?.familyOn == true, !(extras?.juniors.isEmpty ?? true) {"), "the entry follows the family read")
        #expect(profile.contains("NavigationLink(value: AppLink.myProgress)"), "a value push with no target id on Me")
        #expect(!profile.contains("struct PlayerProgressScreen: View {"), "the destination lives in the navigator, not the page")
        let progress = Self.source("PlayerProgressScreen.swift")
        #expect(progress.contains("struct PlayerProgressScreen: View {") && progress.contains("Button { playerId == nil ? navigator.pop() : dismiss() }") && progress.contains(".accessibilityIdentifier(\"progress.title\")"), "the destination is its own screen without avatar")
        #expect(progress.contains("session.api.run(.getProgress, ProgressInput(playerId: pid))") && progress.contains("session.api.allPages(.listLessons, LessonsHistoryInput(playerId: pid))"), "radar and history come from the user-scoped reads")
        #expect(progress.contains("ProgressRadarView(axes: shown.axes)") && progress.contains("LessonHistorySection(rows: rows, person:"), "radar and history reuse the learner components")
        let link = Self.source("Navigator.swift")
        #expect(link.contains("case .myProgress: PlayerProgressScreen()"), "the value resolves where editProfile does")
    }
}
