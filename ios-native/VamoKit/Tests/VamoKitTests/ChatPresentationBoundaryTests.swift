import Foundation
import Observation
import Testing
@testable import VamoKit

@Observable final class ObservedSessionHarness {
    private(set) var accountUserId: String?
    private(set) var signInGeneration = 0
    private(set) var confirmedGeneration = 0
    private(set) var unavailableAssigned = false

    init(user: String?) { accountUserId = user }

    func bumpGeneration() { signInGeneration += 1 }

    func accountReadStarted() -> Int { signInGeneration }

    func assignAccount(_ user: String?, startedAt generation: Int? = nil) {
        accountUserId = user
        confirmedGeneration = generation ?? signInGeneration
    }

    func signOut() {
        signInGeneration += 1
        accountUserId = nil
    }

    func reloadSucceeded(user: String?, startedAt generation: Int) {
        guard generation == signInGeneration else { return }
        if let user {
            accountUserId = user
            confirmedGeneration = generation
        } else {
            signOut()
        }
    }

    func reloadFailed(startedAt generation: Int, unauthorized: Bool) {
        guard generation == signInGeneration else { return }
        if unauthorized { signOut() }
    }

    @discardableResult
    func devSignInFailed(startedAt generation: Int) -> Bool {
        guard generation == signInGeneration else { return false }
        accountUserId = nil
        unavailableAssigned = true
        return true
    }

    func refreshSucceeded(user: String, startedAt generation: Int) {
        guard generation == signInGeneration, let current = accountUserId, user == current else { return }
        confirmedGeneration = generation
    }
}

@Observable final class IgnoredGenerationSessionHarness {
    private(set) var accountUserId: String?
    @ObservationIgnored private(set) var signInGeneration = 0
    private(set) var confirmedGeneration = 0
    private(set) var unavailableAssigned = false

    init(user: String?) { accountUserId = user }

    func bumpGeneration() { signInGeneration += 1 }

    func accountReadStarted() -> Int { signInGeneration }

    func assignAccount(_ user: String?, startedAt generation: Int? = nil) {
        accountUserId = user
        confirmedGeneration = generation ?? signInGeneration
    }

    func signOut() {
        signInGeneration += 1
        accountUserId = nil
    }

    func reloadSucceeded(user: String?, startedAt generation: Int) {
        guard generation == signInGeneration else { return }
        if let user {
            accountUserId = user
            confirmedGeneration = generation
        } else {
            signOut()
        }
    }

    func reloadFailed(startedAt generation: Int, unauthorized: Bool) {
        guard generation == signInGeneration else { return }
        if unauthorized { signOut() }
    }

    @discardableResult
    func devSignInFailed(startedAt generation: Int) -> Bool {
        guard generation == signInGeneration else { return false }
        accountUserId = nil
        unavailableAssigned = true
        return true
    }

    func refreshSucceeded(user: String, startedAt generation: Int) {
        guard generation == signInGeneration, let current = accountUserId, user == current else { return }
        confirmedGeneration = generation
    }
}

final class FireCount: @unchecked Sendable {
    var count = 0
}

struct Rendered: Equatable {
    var visible = false
    var names: [String] = []
    var bodies: [String] = []
    var faces: [ChatProfileTap.Face] = []
    var actions: [ChatProfileTap.Action] = []
    var settingsPresentable = false
}

enum FailureEffect: Equatable {
    case dropped
    case clearedStale
    case denialCleared
    case reported
}

final class ChatPresentationHarness {
    let threadId = "cnv_1"
    let user: () -> String?
    let generation: () -> Int
    let confirmed: () -> Int
    var conversation: Conversation?
    var loadedContext: GroupContext?
    var readSucceeded = true
    var failed: APIError?
    var aliasCardMessage: String?
    var returnFocus: String?
    var showSettings = false
    var menuOpen = false
    var readGate = LatestReadGate()
    var muteState = MuteState()
    var handled: [APIError] = []

    init(user: @escaping () -> String?, generation: @escaping () -> Int, confirmed: @escaping () -> Int) {
        self.user = user
        self.generation = generation
        self.confirmed = confirmed
    }

    func currentContext() -> GroupContext {
        GroupContext.live(userId: user(), threadId: threadId, signInGeneration: generation(), confirmedGeneration: confirmed())
    }

    func render() -> Rendered {
        let visible = ChatRead.visible(loaded: loadedContext, current: currentContext())
        guard let conversation, visible else { return Rendered(visible: false) }
        var out = Rendered(visible: true, settingsPresentable: true)
        let current = currentContext()
        for message in conversation.messages {
            if !message.mine { out.names.append(message.senderName) }
            out.bodies.append(message.body)
            if ChatProfileTap.showsAvatar(message, threadKind: conversation.thread.kind) {
                out.faces.append(ChatProfileTap.face(message, threadKind: conversation.thread.kind, loaded: loadedContext, current: current))
                out.actions.append(ChatProfileTap.action(message, threadKind: conversation.thread.kind, loaded: loadedContext, current: current, actionable: readSucceeded))
            }
        }
        return out
    }

    func onVisibleChange(_ nowVisible: Bool) {
        if !nowVisible { clear() }
    }

    func clear() {
        conversation = nil
        loadedContext = nil
        readSucceeded = true
        failed = nil
        aliasCardMessage = nil
        returnFocus = nil
        menuOpen = false
        showSettings = false
    }

    func beginRead() -> GroupReadStart? {
        let started = currentContext()
        guard GroupReadGate.mayLaunch(initiating: started, current: currentContext(), cancelled: false) else { return nil }
        let token = muteState.begin()
        return GroupReadStart(context: started, sequence: readGate.begin(), muteToken: token)
    }

    func complete(_ start: GroupReadStart, success fresh: Conversation, cancelled: Bool = false) {
        guard GroupReadGate.mayApplyData(start, current: currentContext(), cancelled: cancelled, gate: readGate) else {
            if ChatRead.clearsStale(start, current: currentContext(), cancelled: cancelled, gate: readGate) { clear() }
            return
        }
        if fresh != conversation { conversation = fresh }
        loadedContext = start.context
        readSucceeded = true
        if failed != nil { failed = nil }
    }

    @discardableResult
    func complete(_ start: GroupReadStart, failure error: APIError, cancelled: Bool = false) -> FailureEffect {
        if ChatRead.clearsStale(start, current: currentContext(), cancelled: cancelled, gate: readGate) { clear(); return .clearedStale }
        if ChatRead.clearsOnDenial(error, start, current: currentContext(), cancelled: cancelled, gate: readGate) {
            handled.append(error)
            clear()
            failed = error
            return .denialCleared
        }
        guard GroupReadGate.mayReportError(start, current: currentContext(), cancelled: cancelled, gate: readGate, mute: muteState) else { return .dropped }
        handled.append(error)
        readSucceeded = false
        if conversation == nil { failed = error }
        return .reported
    }
}

struct ChatPresentationBoundaryTests {
    private func conversation(_ file: String, extra: [[String: Any]] = []) throws -> Conversation {
        let fixture = try #require(FixtureTests.fixtures.first { $0.file == file }, "missing \(file)")
        var data = try #require(try JSONSerialization.jsonObject(with: fixture.data) as? [String: Any])
        var messages = try #require(data["messages"] as? [[String: Any]])
        messages.append(contentsOf: extra)
        data["messages"] = messages
        return try VamoJSON.decoder().decode(Conversation.self, from: JSONSerialization.data(withJSONObject: data))
    }

    private func providerMessage(_ id: String, name: String, body: String) -> [String: Any] {
        ["id": id, "kind": "text", "senderName": name, "senderUsername": "alexrivera", "senderPhotoUrl": "/api/photos/p1", "senderShownAs": "real",
         "senderProfile": ["type": "provider", "slug": "alex-rivera"], "body": body, "createdAt": "2026-12-03T10:00:00.000Z", "mine": false, "fromCoach": true, "system": NSNull(), "update": NSNull()]
    }

    private func marian(_ id: String) -> [String: Any] {
        ["id": id, "kind": "text", "senderName": "Marian Old", "senderUsername": NSNull(), "senderPhotoUrl": NSNull(), "senderShownAs": "alias",
         "senderProfile": NSNull(), "body": "old viewer's private text", "createdAt": "2026-12-03T10:01:00.000Z", "mine": false, "fromCoach": false, "system": NSNull(), "update": NSNull()]
    }

    private func oldViewerConversation() throws -> Conversation {
        try conversation("messages.read.player.profile-group.json", extra: [providerMessage("msg_p", name: "Alex Rivera", body: "Welcome to the clinic"), marian("msg_old")])
    }

    private func newViewerConversation() throws -> Conversation {
        try conversation("messages.read.parent.profile-group.json")
    }

    private func session(user: String) -> (ObservedSessionHarness, ChatPresentationHarness) {
        let observed = ObservedSessionHarness(user: user)
        let harness = ChatPresentationHarness(user: { observed.accountUserId }, generation: { observed.signInGeneration }, confirmed: { observed.confirmedGeneration })
        return (observed, harness)
    }

    private func loadOld(_ harness: ChatPresentationHarness) throws -> GroupReadStart {
        let start = try #require(harness.beginRead())
        harness.complete(start, success: try oldViewerConversation())
        return start
    }

    private func assertOldContentVisibleAndActionable(_ rendered: Rendered) {
        #expect(rendered.visible && rendered.settingsPresentable)
        #expect(rendered.names.contains("Alex Rivera") && rendered.names.contains("Marian Old"))
        #expect(rendered.bodies.contains("old viewer's private text") && rendered.bodies.contains("Welcome to the clinic"))
        #expect(rendered.actions.contains(.provider(slug: "alex-rivera")) && rendered.actions.contains(.aliasCard(name: "Marian Old")))
        #expect(rendered.faces.contains(.photo(name: "Alex Rivera", url: "/api/photos/p1")) && rendered.faces.contains(.generated(name: "Marian Old")))
    }

    private func assertNothingOfThePreviousViewerRemains(_ rendered: Rendered) {
        #expect(rendered == Rendered())
        #expect(rendered.names.isEmpty && rendered.bodies.isEmpty && rendered.faces.isEmpty && rendered.actions.isEmpty && !rendered.settingsPresentable)
    }

    @Test func sameUserTheObservedGenerationBumpHidesPriorContentAndActionsBeforeTheAccountIsReloadedAndTheyStayHiddenUntilAFreshConversationArrives() throws {
        let (session, harness) = session(user: "usr_maya")
        let stale = try loadOld(harness)
        let beforeBump = harness.render()
        assertOldContentVisibleAndActionable(beforeBump)
        harness.aliasCardMessage = "msg_old"
        harness.showSettings = true

        let fired = FireCount()
        withObservationTracking { _ = harness.render() } onChange: { fired.count += 1 }
        #expect(fired.count == 0)

        session.bumpGeneration()
        #expect(fired.count == 1)
        #expect(session.accountUserId == "usr_maya")
        let atBump = harness.render()
        assertNothingOfThePreviousViewerRemains(atBump)
        harness.onVisibleChange(atBump.visible)
        #expect(harness.conversation == nil && harness.loadedContext == nil && harness.aliasCardMessage == nil && !harness.showSettings && harness.failed == nil)

        harness.complete(stale, success: try oldViewerConversation())
        assertNothingOfThePreviousViewerRemains(harness.render())
        let effect = harness.complete(stale, failure: APIError(code: "unauthorized", message: "m", status: 401))
        #expect(effect == .dropped || effect == .clearedStale)
        #expect(harness.handled.isEmpty)
        assertNothingOfThePreviousViewerRemains(harness.render())

        session.assignAccount("usr_maya")
        assertNothingOfThePreviousViewerRemains(harness.render())
        harness.complete(stale, success: try oldViewerConversation())
        assertNothingOfThePreviousViewerRemains(harness.render())

        let fresh = try #require(harness.beginRead())
        harness.complete(fresh, success: try newViewerConversation())
        let after = harness.render()
        #expect(after.visible)
        #expect(!after.names.contains("Marian Old") && !after.names.contains("Alex Rivera"))
        #expect(!after.bodies.contains("old viewer's private text") && !after.bodies.contains("Welcome to the clinic"))
        #expect(harness.loadedContext == GroupContext(userId: "usr_maya", threadId: "cnv_1", signInGeneration: 1))
    }

    @Test func differentUserThePreviousViewersContentNeverAppearsBeforeDuringOrAfterTheAccountReloadAndOnlyTheNewViewersFreshReadShows() throws {
        let (session, harness) = session(user: "usr_maya")
        let stale = try loadOld(harness)
        assertOldContentVisibleAndActionable(harness.render())

        let fired = FireCount()
        withObservationTracking { _ = harness.render() } onChange: { fired.count += 1 }
        session.bumpGeneration()
        #expect(fired.count == 1 && session.accountUserId == "usr_maya")
        let atBump = harness.render()
        assertNothingOfThePreviousViewerRemains(atBump)
        harness.onVisibleChange(atBump.visible)
        #expect(harness.conversation == nil)

        harness.complete(stale, success: try oldViewerConversation())
        assertNothingOfThePreviousViewerRemains(harness.render())

        session.assignAccount("usr_dave")
        assertNothingOfThePreviousViewerRemains(harness.render())
        harness.complete(stale, success: try oldViewerConversation())
        let staleDenial = harness.complete(stale, failure: APIError(code: "not_found", message: "m", status: 404))
        #expect(staleDenial == .dropped || staleDenial == .clearedStale)
        assertNothingOfThePreviousViewerRemains(harness.render())

        let fresh = try #require(harness.beginRead())
        #expect(fresh.context == GroupContext(userId: "usr_dave", threadId: "cnv_1", signInGeneration: 1))
        harness.complete(fresh, success: try newViewerConversation())
        let after = harness.render()
        #expect(after.visible && !after.names.isEmpty)
        for leaked in ["Marian Old", "old viewer's private text", "Welcome to the clinic"] {
            #expect(!after.names.contains(leaked) && !after.bodies.contains(leaked), "\(leaked)")
        }
        #expect(!after.actions.contains(.provider(slug: "alex-rivera")) && !after.actions.contains(.aliasCard(name: "Marian Old")))
    }

    @Test func signOutHidesAtTheBumpAndThroughThePhaseAssignmentAndAStaleCompletionCannotBringContentBack() throws {
        let (session, harness) = session(user: "usr_maya")
        let stale = try loadOld(harness)
        assertOldContentVisibleAndActionable(harness.render())
        let fired = FireCount()
        withObservationTracking { _ = harness.render() } onChange: { fired.count += 1 }
        session.bumpGeneration()
        #expect(fired.count == 1)
        assertNothingOfThePreviousViewerRemains(harness.render())
        session.assignAccount(nil)
        assertNothingOfThePreviousViewerRemains(harness.render())
        harness.complete(stale, success: try oldViewerConversation())
        assertNothingOfThePreviousViewerRemains(harness.render())
        #expect(harness.beginRead() == nil)
    }

    @Test func theSameUserReSigningInLaterNeverRevivesTheOldSnapshotAndEachBumpIsObservedAgain() throws {
        let (session, harness) = session(user: "usr_maya")
        _ = try loadOld(harness)
        for expectedGeneration in 1...3 {
            let fired = FireCount()
            withObservationTracking { _ = harness.render() } onChange: { fired.count += 1 }
            session.bumpGeneration()
            #expect(fired.count == 1 && session.signInGeneration == expectedGeneration)
            assertNothingOfThePreviousViewerRemains(harness.render())
            session.assignAccount("usr_maya")
        }
        let start = try #require(harness.beginRead())
        harness.complete(start, success: try newViewerConversation())
        #expect(harness.render().visible)
    }

    @Test func aCurrentDenialAfterTheFreshReadStillClearsThroughThePresentationPathEvenAfterAMuteChange() throws {
        let (_, harness) = session(user: "usr_maya")
        let first = try #require(harness.beginRead())
        harness.complete(first, success: try oldViewerConversation())
        let second = try #require(harness.beginRead())
        let token = harness.muteState.begin()
        harness.muteState.applied(true)
        #expect(token.epoch != second.muteToken.epoch || harness.muteState.epoch != second.muteToken.epoch)
        harness.aliasCardMessage = "msg_old"
        harness.returnFocus = "msg_old"
        harness.showSettings = true
        let effect = harness.complete(second, failure: APIError(code: "not_found", message: "Conversation not found.", status: 404))
        #expect(effect == .denialCleared)
        #expect(harness.conversation == nil && harness.loadedContext == nil && harness.aliasCardMessage == nil && harness.returnFocus == nil && !harness.showSettings)
        #expect(harness.failed?.status == 404 && harness.handled.count == 1)
        assertNothingOfThePreviousViewerRemains(harness.render())
    }

    @Test func aTransientFailureKeepsSameScopeContentVisibleButNothingActionableUntilASuccessfulRead() throws {
        let (_, harness) = session(user: "usr_maya")
        let first = try #require(harness.beginRead())
        harness.complete(first, success: try oldViewerConversation())
        let second = try #require(harness.beginRead())
        let effect = harness.complete(second, failure: APIError(code: "unavailable", message: "m", status: 503))
        #expect(effect == .reported)
        let rendered = harness.render()
        #expect(rendered.visible && rendered.names.contains("Alex Rivera") && rendered.bodies.contains("Welcome to the clinic"))
        #expect(!rendered.actions.isEmpty && rendered.actions.allSatisfy { $0 == .inert })
        let third = try #require(harness.beginRead())
        harness.complete(third, success: try oldViewerConversation())
        assertOldContentVisibleAndActionable(harness.render())
    }

    @Test func theControlProvesTheBoundaryTestWouldCatchAnUnobservedGenerationWhichOnlyFiresAtThePhaseAssignment() throws {
        let observed = IgnoredGenerationSessionHarness(user: "usr_maya")
        let harness = ChatPresentationHarness(user: { observed.accountUserId }, generation: { observed.signInGeneration }, confirmed: { observed.confirmedGeneration })
        _ = try loadOld(harness)
        let fired = FireCount()
        withObservationTracking { _ = harness.render() } onChange: { fired.count += 1 }
        observed.bumpGeneration()
        #expect(fired.count == 0)
        observed.assignAccount("usr_maya")
        #expect(fired.count == 1)
    }

    private static let appFolder: String? = {
        if let path = ProcessInfo.processInfo.environment["VK_APP_SOURCES"] { return path }
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { directory.deleteLastPathComponent() }
        let candidate = directory.appendingPathComponent("Vamoverse", isDirectory: true)
        return FileManager.default.fileExists(atPath: candidate.appendingPathComponent("InboxScreens.swift").path) ? candidate.path : nil
    }()

    private func appSource(_ name: String) throws -> String? {
        guard let root = Self.appFolder else { return nil }
        return try String(contentsOfFile: root + "/" + name, encoding: .utf8)
    }

    @Test(.enabled(if: ChatPresentationBoundaryTests.appFolder != nil))
    func theRealSessionStoreObservesTheGenerationAtItsThreeExistingIncrementsAndTheRealScreenReadsItInBody() throws {
        let store = try #require(try appSource("SessionStore.swift"))
        let screen = try #require(try appSource("InboxScreens.swift"))
        #expect(store.contains("\n    private(set) var signInGeneration = 0\n"))
        #expect(!store.contains("@ObservationIgnored private(set) var signInGeneration"))
        #expect(!store.contains("ObservationIgnored private(set) var signInGeneration") && !store.contains("@ObservationIgnored var signInGeneration"))
        #expect(store.components(separatedBy: "signInGeneration += 1").count - 1 == 3)
        #expect(store.contains("@Observable") && store.contains("private(set) var phase: Phase"))
        #expect(store.contains("\n    private(set) var confirmedGeneration = 0\n"))
        #expect(store.contains("private func enter(_ account: Account, generation: Int) {"))
        #expect(store.contains("phase = .signedIn(account)\n        confirmedGeneration = generation\n"))
        #expect(!store.contains("confirmedGeneration = signInGeneration"))
        #expect(store.components(separatedBy: "confirmedGeneration = ").count - 1 == 3)
        #expect(store.components(separatedBy: "phase = .signedIn(").count - 1 == 1)
        #expect(store.components(separatedBy: "enter(").count - 1 == 4)
        #expect(store.components(separatedBy: "guard generation == signInGeneration else { return }").count - 1 == 4)
        func body(_ function: String) throws -> String {
            let start = try #require(store.range(of: function))
            let tail = String(store[start.upperBound...])
            let end = try #require(tail.range(of: "\n    }\n"))
            return String(tail[..<end.lowerBound])
        }
        func inOrder(_ text: String, _ needles: [String]) throws {
            var cursor = text.startIndex
            for needle in needles {
                let found = try #require(text.range(of: needle, range: cursor..<text.endIndex), "missing or out of order: \(needle)")
                cursor = found.upperBound
            }
        }
        try inOrder(try body("func reload() async {"), [
            "let generation = signInGeneration", "let fetched = try await api.run(.getSignedIn, NoInput())", "guard generation == signInGeneration else { return }",
            "enter(account, generation: generation)", "} catch {", "guard generation == signInGeneration else { return }", "signOut(notice: error.message)"])
        try inOrder(try body("func refreshAccount() async {"), [
            "let generation = signInGeneration", "guard case .signedIn(let current) = phase", "api.run(.getSignedIn, NoInput())", "generation == signInGeneration, fresh.userId == current.userId",
            "if fresh != current { enter(fresh, generation: generation) } else { confirmedGeneration = generation }"])
        try inOrder(try body("func devSignIn(email: String) async throws(APIError) {"), [
            "signInGeneration += 1", "let generation = signInGeneration", "do throws(APIError) {", "fetched = try await api.run(.getSignedIn, NoInput())", "} catch {",
            "guard generation == signInGeneration else { return }", "throw error", "guard generation == signInGeneration else { return }",
            "tokens.clear()", "enter(account, generation: generation)"])
        let contextStart = try #require(screen.range(of: "private func currentContext() -> GroupContext {"))
        let contextBody = String(screen[contextStart.upperBound...].prefix(260))
        #expect(contextBody.contains("GroupContext.live(userId: session.account?.userId, threadId: threadId, signInGeneration: session.signInGeneration, confirmedGeneration: session.confirmedGeneration)"))
        func slice(_ start: String, to end: String?) throws -> String {
            let lower = try #require(screen.range(of: start)).lowerBound
            guard let end else { return String(screen[lower...]) }
            let upper = try #require(screen.range(of: end, range: lower..<screen.endIndex)).lowerBound
            return String(screen[lower..<upper])
        }
        func live(_ text: String) -> Int { text.components(separatedBy: "GroupContext.live(").count - 1 }
        let beforeConversation = String(screen[..<(try #require(screen.range(of: "struct ConversationScreen: View {")).lowerBound)])
        let conversation = try slice("struct ConversationScreen: View {", to: "private struct GroupSettingsScreen: View {")
        let groupSettings = try slice("private struct GroupSettingsScreen: View {", to: "struct NotificationsScreen: View {")
        let notificationsAndMenu = try slice("struct NotificationsScreen: View {", to: "private struct DirectSettingsScreen: View {")
        let directSettings = try slice("private struct DirectSettingsScreen: View {", to: "private struct GroupTitleView: View {")
        let afterDirect = try slice("private struct GroupTitleView: View {", to: nil)
        #expect(live(beforeConversation) == 0 && live(notificationsAndMenu) == 0 && live(afterDirect) == 0, "no other screen builds a group context")
        #expect(live(conversation) == 1 && conversation.contains("private func currentContext() -> GroupContext {\n        GroupContext.live(userId: session.account?.userId, threadId: threadId, signInGeneration: session.signInGeneration, confirmedGeneration: session.confirmedGeneration)\n    }"), "the thread screen keeps its single original site")
        #expect(live(groupSettings) == 0 && groupSettings.contains("let context: @MainActor () -> GroupContext") && !groupSettings.contains("session.signInGeneration") && !groupSettings.contains("session.confirmedGeneration"), "Group settings is handed the thread screen's context and builds none")
        let groupMount = String(conversation[(try #require(conversation.range(of: "GroupSettingsScreen(threadId: threadId, thread: conversation.thread,"))).lowerBound...].prefix(while: { $0 != "\n" }))
        #expect(groupMount.contains("context: { currentContext() }"), "the context it is handed is the live one")
        #expect(live(directSettings) == 1 && live(conversation) + live(groupSettings) + live(directSettings) == 2)
        let mute = String(directSettings[(try #require(directSettings.range(of: "private func setMute(_ wanted: Bool) {"))).upperBound...].prefix(700))
        let asksFirst = try #require(mute.range(of: "if !contextValid {\n            Task { await session.reload() }\n            return\n        }"))
        let sends = try #require(mute.range(of: "session.api.run(.muteThread"))
        #expect(asksFirst.upperBound <= sends.lowerBound && directSettings.contains("private var contextValid: Bool { DirectActionGate.contextValid(userId: liveContext().userId) }"), "Direct settings mutes only in a confirmed context")
        #expect(directSettings.contains("private func liveContext() -> GroupContext {\n        GroupContext.live(userId: session.account?.userId, threadId: threadId, signInGeneration: session.signInGeneration, confirmedGeneration: session.confirmedGeneration)\n    }") && screen.components(separatedBy: "func liveContext()").count - 1 == 1, "the one new helper is DirectSettingsScreen.liveContext() with the viewer, thread, sign-in generation and confirmed generation")
        let inside = directSettings.components(separatedBy: "liveContext()").count - 1
        #expect(inside == 13 && screen.components(separatedBy: "liveContext()").count - 1 == inside + 1, "the Direct settings helper is defined and used only inside its screen; the one other call is the message composer's own injected closure")
        #expect(afterDirect.contains("let liveContext: @MainActor () -> GroupContext") && afterDirect.components(separatedBy: "liveContext()").count - 1 == 1 && afterDirect.contains("private var context: GroupContext { liveContext() }") && !afterDirect.contains("func liveContext()"))
        #expect(directSettings.contains("await reconcile(liveContext())") && directSettings.contains("context: liveContext(), muteBusy: muteFlip.busy)") && directSettings.contains("_ = actions.confirm(accepted, available: available, current: liveContext())") && directSettings.contains("actions.begin(id: id, available: available, current: liveContext(), cancelled: Task.isCancelled)") && directSettings.components(separatedBy: "started.accepts(liveContext(), cancelled: Task.isCancelled)").count - 1 == 2)
        #expect(!screen.contains("GroupContext(userId: session.account?.userId"))
        let root = try #require(Self.appFolder)
        let files = try FileManager.default.contentsOfDirectory(atPath: root).filter { $0.hasSuffix(".swift") }
        #expect(files.count > 20)
        var constructions = 0, live = 0
        var liveByFile: [String: Int] = [:]
        for file in files {
            let text = try String(contentsOfFile: root + "/" + file, encoding: .utf8)
            constructions += text.components(separatedBy: "GroupContext(").count - 1
            live += text.components(separatedBy: "GroupContext.live(").count - 1
            if text.contains("GroupContext.live(") { liveByFile[file] = text.components(separatedBy: "GroupContext.live(").count - 1 }
            for call in text.components(separatedBy: "GroupContext.live(").dropFirst() {
                let arguments = String(call.prefix(while: { $0 != ")" }).prefix(300))
                #expect(arguments.contains("confirmedGeneration: session.confirmedGeneration"), "\(file)")
            }
        }
        #expect(constructions == 0 && live == 2 && liveByFile == ["InboxScreens.swift": 2])
        #expect(screen.contains("let visible = ChatRead.visible(loaded: loadedContext, current: currentContext())"))
        #expect(screen.contains("if let conversation, visible {"))
        #expect(screen.contains(".onChange(of: visible) { _, nowVisible in if !nowVisible { clearConversation() } }"))
        #expect(screen.contains("if let conversation, ChatRead.visible(loaded: loadedContext, current: currentContext()) {"))
    }

    @Test(.enabled(if: ChatPresentationBoundaryTests.appFolder != nil))
    func theRealScreensReadHandlingFollowsTheOrderTheHarnessMirrors() throws {
        let screen = try #require(try appSource("InboxScreens.swift"))
        let start = try #require(screen.range(of: "private func refreshResult(initiatedBy initiating: GroupContext? = nil) async -> Bool {"))
        let tail = String(screen[start.upperBound...])
        let body = String(tail.prefix(upTo: try #require(tail.range(of: "\n    }\n}\n"))?.lowerBound ?? tail.endIndex))
        let order = [
            "let started = initiating ?? currentContext()",
            "guard GroupReadGate.mayLaunch(initiating: started, current: currentContext(), cancelled: Task.isCancelled) else { return false }",
            "let muteToken = muteState.begin()",
            "let notifyToken = notifyState.begin()",
            "sequence: readGate.begin()",
            "defer { dismissStaleAlias() }",
            "guard GroupReadGate.mayApplyData(start, current: currentContext(), cancelled: Task.isCancelled, gate: readGate) else {",
            "if ChatRead.clearsStale(start, current: currentContext(), cancelled: Task.isCancelled, gate: readGate) { clearConversation() }\n                return false\n            }",
            "loadedContext = start.context",
            "readSucceeded = true",
            "muteState.read(fresh.thread.muted, token: muteToken)",
            "notifyState.read(fresh.thread.notify, token: notifyToken)",
            "return true",
            "} catch {",
            "if ChatRead.clearsStale(start, current: currentContext(), cancelled: Task.isCancelled, gate: readGate) { clearConversation(); return false }",
            "if ChatRead.clearsOnDenial(error, start, current: currentContext(), cancelled: Task.isCancelled, gate: readGate) {",
            "guard GroupReadGate.mayReportError(start, current: currentContext(), cancelled: Task.isCancelled, gate: readGate, mute: muteState) else { return false }",
            "readSucceeded = false",
        ]
        var cursor = body.startIndex
        for needle in order {
            let found = try #require(body.range(of: needle, range: cursor..<body.endIndex), "missing or out of order: \(needle)")
            cursor = found.upperBound
        }
        #expect(body.components(separatedBy: "muteState.begin()").count - 1 == 1)
        #expect(body.components(separatedBy: "notifyState.begin()").count - 1 == 1 && body.components(separatedBy: "notifyState.read(").count - 1 == 1 && body.components(separatedBy: "muteState.read(").count - 1 == 1)
        let wrappersStart = try #require(screen.range(of: "    private func refreshAccepted(initiatedBy initiating: GroupContext) async -> Bool {"))
        let wrappersEnd = try #require(screen.range(of: "    private func refreshResult(initiatedBy initiating: GroupContext? = nil) async -> Bool {", range: wrappersStart.upperBound..<screen.endIndex))
        let wrappers = String(screen[wrappersStart.lowerBound..<wrappersEnd.lowerBound])
        #expect(wrappers.contains("private func refreshAccepted(initiatedBy initiating: GroupContext) async -> Bool {\n        let accepted = await refreshResult(initiatedBy: initiating)\n        return accepted && initiating.accepts(currentContext())\n    }"), "the recovery wrapper returns that invocation's accepted result and only while its initiating context is still current")
        #expect(wrappers.contains("private func refresh(initiatedBy initiating: GroupContext? = nil) async {\n        _ = await refreshResult(initiatedBy: initiating)\n    }"), "the Void wrapper discards the result")
        #expect(wrappers.components(separatedBy: "await refreshResult(").count - 1 == 2 && screen.components(separatedBy: "refreshResult(").count - 1 == 3)
        #expect(screen.components(separatedBy: "refreshAccepted(").count - 1 == 2 && screen.components(separatedBy: "recover: { await refreshAccepted(initiatedBy: $0) }) { initiating in await refresh(initiatedBy: initiating) }").count - 1 == 1)
        let directScreen = String(screen[(try #require(screen.range(of: "DirectSettingsScreen(threadId: threadId, thread: conversation.thread, messages: conversation.messages, mute: $muteState) {"))).lowerBound...].prefix(while: { $0 != "\n" }))
        #expect(directScreen.contains("{ initiating in await refresh(initiatedBy: initiating) }") && !directScreen.contains("refreshAccepted") && !directScreen.contains("recover:"))
        let clear = try #require(screen.range(of: "private func clearConversation() {"))
        let clearBody = String(screen[clear.upperBound...].prefix(400))
        for line in ["conversation = nil", "loadedContext = nil", "readSucceeded = true", "failed = nil", "aliasCard = nil", "returnFocus = nil", "focusedAvatar = nil", "menuOpen = false", "showSettings = false"] {
            #expect(clearBody.contains(line), "\(line)")
        }
    }
}
