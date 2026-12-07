import Foundation
import Testing
@testable import VamoKit

struct AdultGroupMountWiringTests {
    private static let appSources: URL? = {
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { directory.deleteLastPathComponent() }
        let candidate = directory.appendingPathComponent("Vamoverse", isDirectory: true)
        return FileManager.default.fileExists(atPath: candidate.appendingPathComponent("AdultGroupMounts.swift").path) ? candidate : nil
    }()

    private static func source(_ name: String) -> String {
        guard let root = appSources else { return "" }
        return (try? String(contentsOf: root.appendingPathComponent(name), encoding: .utf8)) ?? ""
    }

    private static func count(of needle: String, in text: String) -> Int { text.components(separatedBy: needle).count - 1 }

    @Test func theAppSourceAnchorIsPresentWhenTheVerificationRunRequiresIt() {
        let required = ProcessInfo.processInfo.environment["VAMO_REQUIRE_APP_SOURCES"] == "1"
        #expect(Self.appSources != nil || !required, "the app sources are reachable")
    }

    @Test(.enabled(if: AdultGroupMountWiringTests.appSources != nil)) func theThreadMountsTheAdultViewsAtExactlyThreeHooks() {
        let inbox = Self.source("InboxScreens.swift")
        #expect(inbox.contains("if let conversation, GroupChat.isAdultGroup(conversation.thread), ChatRead.visible(loaded: loadedContext, current: currentContext()) {\n                AdultGroupMemberListScreen(threadId: threadId, thread: conversation.thread, context: { currentContext() })\n            } else if let conversation, GroupChat.isGroup(conversation.thread), ChatRead.visible(loaded: loadedContext, current: currentContext()) {"), "Details routes an adult group to its own member list and every other group to the legacy screen")
        #expect(inbox.contains("if thread.coach == false { memberRows }\n            if GroupChat.isAdultGroup(thread) { AdultGroupSettingsMount(threadId: threadId, thread: thread, context: context, store: adultStore, openAddPeople: { push = .addPeople }) }"), "Settings gains the admin section for adult groups only")
        #expect(inbox.contains("Text(GroupChat.isAdultGroup(thread) ? AdultGroupCopy.leaveGroup : GroupChatCopy.leave)"), "the Leave row reads Leave group for an adult group")
        #expect(inbox.contains("Text(GroupChat.isAdultGroup(thread) ? AdultGroupAdminCopy.leaveMessage(isAdmin: thread.admin == true) : GroupChatCopy.leaveConfirmMessage)"), "the admin confirmation names the succession")
        #expect(Self.count(of: "AdultGroupMemberListScreen(", in: inbox) == 1 && Self.count(of: "AdultGroupSettingsMount(", in: inbox) == 1, "one construction each")
        #expect(Self.count(of: "GroupDetailsScreen(", in: inbox) == 1, "the legacy Details push is unchanged and single")
    }

    @Test(.enabled(if: AdultGroupMountWiringTests.appSources != nil)) func theMountsReadTheMembersFeedNeverTheLegacyRecordsAndBindEveryCallToTheThreadContext() {
        let mounts = Self.source("AdultGroupMounts.swift")
        for forbidden in ["messagesGroupDetails", "messagesGroupPins", "messagesGroupAnnouncements", "messagesAnnounce", "messagesPin", "groupRecords", "providerId", "coach"] {
            #expect(!mounts.contains(forbidden), "no legacy provider or records dependency")
        }
        #expect(!mounts.contains("api.run(") && !mounts.contains("session.api.run("), "every call is bound")
        #expect(Self.count(of: "runBound(", in: mounts) == 8, "eight bound calls: rename, add, remove, mode, leave, leave probe, candidates, members read")
        #expect(mounts.contains("let bound: @Sendable () async -> Bool = { await MainActor.run { started.accepts(context()) } }"), "the thread context binds the calls")
        #expect(Self.count(of: "guard started.accepts(context()) else { return nil }", in: mounts) == 2, "each of the two loads drops a stale result before touching state")
        #expect(Self.count(of: "session.handle(error)", in: mounts) == 2, "two handlers")
        #expect(mounts.contains("let phase = AdultGroupSettingsPhase.of(loaded: visible, failed: store.failed)"), "the Settings mount renders from the phase")
        #expect(mounts.contains("            case .loading:\n                ProgressView().frame(maxWidth: .infinity, minHeight: 44).accessibilityIdentifier(\"adultgroup.settings.loading\")"), "an unloaded roster is a visible row that hosts the load")
        #expect(mounts.contains("            case .failed:\n                VStack(alignment: .leading, spacing: 8) {\n                    Text(GroupChatCopy.membershipFailed).foregroundStyle(.secondary)\n                    Button(GroupChatCopy.tryAgain) { store.failed = false; Task { _ = await store.load(session: session, threadId: threadId, context: context) } }"), "a failed roster read offers Try again")
        #expect(mounts.contains("            case .admin:\n                if let state = store.state(threadId: threadId, thread: thread, context: context()) {"), "the admin sections show only for the current admin")
        #expect(mounts.contains("            case .member:\n                EmptyView()"), "a member sees nothing")
        #expect(mounts.contains("admissionsAvailable: admissionsClosed ? false : nil"), "admissions only disable Add")
        #expect(mounts.contains("if outcome == .refused(.unavailable) { await onUnavailable() }"), "a 403 adult_groups_unavailable closes Add only")
        #expect(mounts.contains("ThreadModeInput(threadId: threadId, mode: posting.rawValue)"), "the posting values are the wire values")
        #expect(mounts.contains("AdultGroupMemberRef") == false, "refs are validated in the runner, not here")
        #expect(mounts.contains("AdultGroupRunner.removeMember(ref: ref,"), "remove goes through the runner that never sends a malformed ref")
    }
}
