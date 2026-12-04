import Foundation
import Testing
@testable import VamoKit

struct AppIconBadgeTests {
    private func account(_ extra: String) throws -> Account {
        let json = "{\"userId\":\"usr_1\",\"displayName\":\"Maya Chen\",\"isAdmin\":false,\"adultConfirmed\":true,\"onboarded\":true,\"playerId\":\"ply_1\",\"tabs\":[{\"key\":\"calendar\",\"label\":\"Calendar\",\"badge\":3},{\"key\":\"chat\",\"label\":\"Chat\",\"badge\":4}]\(extra)}"
        return try VamoJSON.decoder().decode(Account.self, from: Data(json.utf8))
    }

    @Test func theIconCountIsTheServersAbsoluteTotalAndNothingIsComputedFromTheTabs() throws {
        let withTotal = try account(",\"iconCount\":9")
        let zero = try account(",\"iconCount\":0")
        let counted = AppIconBadge.count(iconCount: withTotal.iconCount)
        let countedZero = AppIconBadge.count(iconCount: zero.iconCount)
        #expect(counted == 9)
        #expect(countedZero == 0)
    }

    @Test func aResponseWithoutTheFieldStillDecodesAndYieldsNoIconValueSoNothingIsInvented() throws {
        let without = try account("")
        let counted = AppIconBadge.count(iconCount: without.iconCount)
        #expect(without.iconCount == nil)
        #expect(without.tabs?.count == 2)
        #expect(counted == nil)
    }

    @Test func aNegativeServerValueIsClampedToZeroAndALargeOneIsKept() {
        let negative = AppIconBadge.count(iconCount: -5)
        let large = AppIconBadge.count(iconCount: Int.max)
        let missing = AppIconBadge.count(iconCount: nil)
        #expect(negative == 0)
        #expect(large == Int.max)
        #expect(missing == nil)
    }

    static let appSources: URL? = {
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { directory.deleteLastPathComponent() }
        let candidate = directory.appendingPathComponent("Vamoverse", isDirectory: true)
        return FileManager.default.fileExists(atPath: candidate.appendingPathComponent("SessionStore.swift").path) ? candidate : nil
    }()

    private static func source(_ name: String) -> String {
        guard let root = appSources else { return "" }
        return (try? String(contentsOf: root.appendingPathComponent(name), encoding: .utf8)) ?? ""
    }

    private static func section(of text: String, from start: String, to end: String) -> String {
        guard let from = text.range(of: start), let to = text.range(of: end, range: from.upperBound..<text.endIndex) else { return "" }
        return String(text[from.lowerBound..<to.lowerBound])
    }

    @Test func theAppSourceAnchorIsPresentWhenTheVerificationRunRequiresIt() {
        let required = ProcessInfo.processInfo.environment["VAMO_REQUIRE_APP_SOURCES"] == "1"
        let present = Self.appSources != nil
        print("ICON BADGE gate: required=\(required) appSourcesPresent=\(present)")
        #expect(present || !required)
    }

    @Test(.enabled(if: AppIconBadgeTests.appSources != nil)) func theIconBadgeIsSetOnlyFromTheServersIconCountWithAGenerationGuardASerialChainAndZeroOnSignOut() {
        let store = Self.source("SessionStore.swift")
        let push = Self.source("Push.swift")
        let unread = Self.section(of: store, from: "func refreshUnread() async {", to: "private static let deviceTokenKey")
        let signOut = Self.section(of: store, from: "    func signOut() {", to: "    func passwordSaved() async {")
        let sync = Self.section(of: store, from: "private func syncIconBadge(generation: Int) {", to: "    func refreshAccount() async {")
        let refresh = Self.section(of: store, from: "    func refreshAccount() async {", to: "    private(set) var wantsPhoneStep")
        let willPresent = Self.section(of: push, from: "willPresent notification: UNNotification", to: "didReceive response: UNNotificationResponse")
        let setCalls = store.components(separatedBy: "setBadgeCount(").count - 1
        let oneSetterInASerialChain = setCalls == 1 && store.contains("            await previous?.value\n            try? await UNUserNotificationCenter.current().setBadgeCount(count)")
        let countFromTheServerTotal = sync.contains("guard generation == signInGeneration, let account, ") && sync.contains("let count = AppIconBadge.count(iconCount: account.iconCount) else { return }") && sync.contains("setIconBadge(count)")
        let noSecondFormula = !store.contains("account.tabs") && !store.contains("countedTabs") && !sync.contains("unread")
        let notificationUnreadNeverSetsTheIcon = !unread.contains("setBadgeCount") && !unread.contains("setIconBadge")
        let syncedOnEnterAndRefresh = store.contains("        confirmedGeneration = generation\n        syncIconBadge(generation: generation)") && refresh.contains("syncIconBadge(generation: generation)")
        let signOutClearsToZero = signOut.contains("signInGeneration += 1") && signOut.contains("setIconBadge(0)")
        let foregroundPayloadCannotOverrideTheCount = willPresent.contains("return [.banner, .list, .sound]") && !willPresent.contains(".badge") && willPresent.contains("await session?.refreshAccount()")
        let nothingMarksRead = !store.contains("markRead") && !store.contains("notificationsRead") && !willPresent.contains("markRead")
        #expect(!unread.isEmpty && !signOut.isEmpty && !sync.isEmpty && !refresh.isEmpty && !willPresent.isEmpty)
        #expect(oneSetterInASerialChain)
        #expect(countFromTheServerTotal)
        #expect(noSecondFormula)
        #expect(notificationUnreadNeverSetsTheIcon)
        #expect(syncedOnEnterAndRefresh)
        #expect(signOutClearsToZero)
        #expect(foregroundPayloadCannotOverrideTheCount)
        #expect(nothingMarksRead)
    }

    @Test(.enabled(if: AppIconBadgeTests.appSources != nil)) func signOutSendsTheExactProofOrASessionOnlyRevokeWithNoDeviceTokenAndOnlyTheBadgeClearIsBoundedAndALateCompletionNeverOverwritesALaterSignIn() {
        let store = Self.source("SessionStore.swift")
        let signOut = Self.section(of: store, from: "    func signOut() {", to: "    func passwordSaved() async {")
        let deadlineAt = signOut.range(of: "Deadline.race(seconds: Self.signOutBadgeSeconds) { await request.value }")?.lowerBound
        let clearAt = signOut.range(of: "if generation == signInGeneration { setIconBadge(0) }")?.lowerBound
        var ordered = false
        if let deadlineAt, let clearAt { ordered = deadlineAt < clearAt }
        let sessionOnlyNeverCarriesADeviceToken = signOut.contains("SignOutRequest.input(refreshToken: tokens.readRefreshToken(), accessToken: $0, deviceToken: nil)") && !signOut.contains("deviceToken: device") && !signOut.contains("deviceToken: token")
        let oneProofRequestAndOneSessionOnlyRequest = signOut.contains("SignOutDelivery.run(") && Self.count(of: ".authSignOutWithProof", in: signOut) == 1 && Self.count(of: ".authSignOut, sessionOnly", in: signOut) == 1
        let requestIsDetachedSoTheDeadlineNeverCancelsIt = signOut.contains("let request = Task.detached { () async -> Bool in") && !Self.section(of: signOut, from: "Deadline.race(seconds: Self.signOutBadgeSeconds)", to: "setIconBadge(0)").contains(".authSignOut")
        let shortBound = store.contains("private static let signOutBadgeSeconds = 3.0")
        let generationCapturedAfterTheBump = signOut.contains("signInGeneration += 1\n        let generation = signInGeneration")
        let localSignOutDoesNotWait = store.contains("    func signOut() {") && !store.contains("func signOut() async") && signOut.contains("tokens.clear()") && signOut.contains("phase = .signedOut")
        let noDeviceClearsAtOnce = signOut.contains("if !awaitsSignOut { setIconBadge(0) }") && signOut.contains("awaitsSignOut = waits") && signOut.contains("let waits = device != nil")
        let noRotationNoSeparateUnregister = !store.contains("freshBearer") && !store.contains("SignOutUnregister") && !signOut.contains(".devicesUnregister") && !signOut.contains(".authRefresh")
        let nothingMarkedRead = !signOut.contains("markRead") && !signOut.contains("notificationsRead")
        let noStructuredGroupHoldsTheDeadline = !store.contains("withTaskGroup") && !store.contains("withThrowingTaskGroup")
        #expect(!signOut.isEmpty)
        #expect(noStructuredGroupHoldsTheDeadline)
        #expect(sessionOnlyNeverCarriesADeviceToken)
        #expect(oneProofRequestAndOneSessionOnlyRequest)
        #expect(requestIsDetachedSoTheDeadlineNeverCancelsIt)
        #expect(ordered)
        #expect(shortBound)
        #expect(generationCapturedAfterTheBump)
        #expect(localSignOutDoesNotWait)
        #expect(noDeviceClearsAtOnce)
        #expect(noRotationNoSeparateUnregister)
        #expect(nothingMarkedRead)
    }

    private static func count(of needle: String, in text: String) -> Int { text.components(separatedBy: needle).count - 1 }
}
