import Foundation
import Testing
@testable import VamoKit

struct LocalPushWiringTests {
    private static let appSources: URL? = {
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { directory.deleteLastPathComponent() }
        let candidate = directory.appendingPathComponent("Vamoverse", isDirectory: true)
        return FileManager.default.fileExists(atPath: candidate.appendingPathComponent("LocalPushLabel.swift").path) ? candidate : nil
    }()

    private static func source(_ name: String) -> String {
        guard let root = appSources else { return "" }
        return (try? String(contentsOf: root.appendingPathComponent(name), encoding: .utf8)) ?? ""
    }

    private static func count(of needle: String, in text: String) -> Int { text.components(separatedBy: needle).count - 1 }

    private static func section(of text: String, from start: String, to end: String) -> String {
        guard let from = text.range(of: start), let to = text.range(of: end, range: from.upperBound..<text.endIndex) else { return "" }
        return String(text[from.lowerBound..<to.lowerBound])
    }

    @Test func theAppSourceAnchorIsPresentWhenTheVerificationRunRequiresIt() {
        let required = ProcessInfo.processInfo.environment["VAMO_REQUIRE_APP_SOURCES"] == "1"
        #expect(Self.appSources != nil || !required, "the app sources are reachable")
    }

    @Test(.enabled(if: LocalPushWiringTests.appSources != nil)) func noOwnedFileUsesADestinationStyleLinkAndTheChevronLabelIsOneSharedView() {
        for name in ["GroupDetailsScreen.swift", "AdultGroupAdminViews.swift", "ChatSearchScreen.swift", "AdultGroupMounts.swift", "InboxScreens.swift"] {
            let text = Self.source(name)
            #expect(Self.count(of: "NavigationLink {", in: text) == 0 && Self.count(of: "NavigationLink(destination", in: text) == 0, "\(name)")
        }
        let label = Self.source("LocalPushLabel.swift")
        #expect(label.contains("Image(systemName: \"chevron.right\").font(.footnote.weight(.semibold)).foregroundStyle((epActive && epSurface == .white) ? AnyShapeStyle(EP.mint) : AnyShapeStyle(HierarchicalShapeStyle.tertiary)).accessibilityHidden(true)"), "the chevron keeps the app's existing tertiary look except Mint on a converted white-sheet row")
        #expect(label.contains(".contentShape(Rectangle())") && label.contains("Spacer(minLength: 0)"), "the whole row is the target")
    }

    @Test(.enabled(if: LocalPushWiringTests.appSources != nil)) func eachOwnerRegistersExactlyOneLocalDestinationOutsideItsRowsAndNoOtherOwnedFileRegistersOne() {
        let details = Self.source("GroupDetailsScreen.swift")
        let owner = Self.section(of: details, from: "struct GroupDetailsScreen: View {", to: "struct AnnounceScreen: View {")
        #expect(Self.count(of: ".navigationDestination(", in: owner) == 1 && details.contains("        .task(id: context()) { await load() }\n        .navigationDestination(item: $push) { destination($0) }\n        .onChange(of: context()) { _, _ in push = nil }"), "details: one registration on the root view after its load task")
        let rows = Self.section(of: details, from: "    private func content(", to: "    @ViewBuilder private func fact(")
        #expect(!rows.contains(".navigationDestination("), "details: none inside the List content")
        let search = Self.source("ChatSearchScreen.swift")
        #expect(Self.count(of: ".navigationDestination(", in: search) == 1, "search: one registration")
        let searchRows = Self.section(of: search, from: "    @ViewBuilder\n    private var content: some View {", to: "    private func search() async {")
        #expect(!searchRows.contains(".navigationDestination("), "search: none inside the result rows")
        let inbox = Self.source("InboxScreens.swift")
        let settings = Self.section(of: inbox, from: "private struct GroupSettingsScreen: View {", to: "private struct PostingScreen: View {")
        #expect(Self.count(of: ".navigationDestination(", in: settings) == 1, "settings: one registration")
        for name in ["AdultGroupAdminViews.swift", "AdultGroupMounts.swift"] {
            #expect(!Self.source(name).contains(".navigationDestination("), "\(name): the admin views and mounts register nothing")
        }
    }

    @Test(.enabled(if: LocalPushWiringTests.appSources != nil)) func theGroupSettingsScreenRegistersOneDestinationOnItsListAndBuildsEveryScreenFromLiveState() {
        let inbox = Self.source("InboxScreens.swift")
        let screen = Self.section(of: inbox, from: "private enum GroupSettingsPush: Hashable {", to: "private struct PostingScreen: View {")
        #expect(screen.contains("    case notifications\n    case posting(GroupContext)\n    case addPeople\n"), "one scoped intent per local route")
        #expect(Self.count(of: ".navigationDestination(item: $push) { destination($0) }", in: screen) == 1, "one registration on the owner")
        #expect(screen.contains("GroupChatCopy.leaveConfirmMessage) }\n        .navigationDestination(item: $push) { destination($0) }"), "registered on the List chain, outside the rows")
        #expect(screen.contains("Button { push = .notifications } label: {") && screen.contains("Button { push = .posting(context()) } label: {"), "the rows set the intent; posting captures its opening context at the tap")
        #expect(screen.contains("        case .notifications:\n            NotificationsScreen(threadId: threadId, notify: $notify, mute: $mute, context: context, reconcile: reconcile)"), "live bindings of the owner")
        #expect(screen.contains("        case .posting(let opened):\n            PostingScreen(opened: opened, authoritative: $authoritative, capable: $capable, mode: $mode, modeFor: $modeFor, deniedFor: $deniedFor, working: $working, machine: $machine, live: live, context: context) { value, intended in\n                await setMode(value, intended: intended)\n            }"), "the posting screen keeps its eight live bindings and gets its opening context from the intent itself, never from a separate optional")
        #expect(!screen.contains("postingOpened") && !screen.contains("if let opened"), "the destination cannot be built without its context")
        #expect(screen.contains("        case .addPeople:\n            if let screen = adultStore.addPeopleScreen(session: session, threadId: threadId, thread: thread, context: context) { screen }"), "Add people is built from the live roster store")
        #expect(screen.contains(".onChange(of: context()) { _, _ in clearIntents(); push = nil; mode = nil; modeFor = nil }"), "a context change drops the pushed screen")
        let clear = Self.section(of: screen, from: "    private func clearIntents() {", to: "    private func tapShowName")
        #expect(!clear.contains("push"), "a membership refresh never pops a pushed screen")
        #expect(screen.contains("store: adultStore, openAddPeople: { push = .addPeople }"), "the adult mount opens Add people through the owner")
    }

    @Test func theOpeningContextIsAValueThatKeepsEveryFieldAndDistinguishesIntents() {
        let a = GroupContext(userId: "u1", threadId: "t1", signInGeneration: 1)
        let sameAsA = GroupContext(userId: "u1", threadId: "t1", signInGeneration: 1)
        let otherThread = GroupContext(userId: "u1", threadId: "t2", signInGeneration: 1)
        let otherUser = GroupContext(userId: "u2", threadId: "t1", signInGeneration: 1)
        let otherGeneration = GroupContext(userId: "u1", threadId: "t1", signInGeneration: 2)
        #expect(Set([a, sameAsA, otherThread, otherUser, otherGeneration]).count == 4, "equal contexts collapse, any differing field is a different intent")
        #expect(a.accepts(sameAsA) && !a.accepts(otherThread) && !a.accepts(otherUser) && !a.accepts(otherGeneration), "acceptance is unchanged")
    }

    @Test(.enabled(if: LocalPushWiringTests.appSources != nil)) func thePostingScreenNeverStaysBlankWhenItIsNotAllowedAtItsFirstAppearance() {
        let inbox = Self.source("InboxScreens.swift")
        let posting = Self.section(of: inbox, from: "private struct PostingScreen: View {", to: "private struct NotificationsScreen: View {")
        #expect(posting.contains("        .onAppear { if !allowed { dismiss() } }\n        .onChange(of: allowed) { _, stillAllowed in if !stillAllowed { dismiss() } }"), "an initially disallowed screen leaves at once instead of showing an empty list")
        #expect(posting.contains("            if allowed {\n                Section {"), "the choices still render only when allowed")
    }

    @Test(.enabled(if: LocalPushWiringTests.appSources != nil)) func theAdultSettingsMountOwnsItsRosterInOneObservableStoreThatTheOwnerHolds() {
        let mounts = Self.source("AdultGroupMounts.swift")
        #expect(mounts.contains("@MainActor @Observable\nfinal class AdultGroupSettingsStore {"), "the roster lives outside the List content")
        #expect(mounts.contains("func addPeopleScreen(session: SessionStore, threadId: String, thread: Conversation.Thread, context: @escaping @MainActor () -> GroupContext) -> AdultGroupAddPeopleScreen? {\n        guard let state = state(threadId: threadId, thread: thread, context: context()) else { return nil }"), "Add people exists only for the current admin of the live roster")
        #expect(mounts.contains("    let store: AdultGroupSettingsStore\n    let openAddPeople: () -> Void"), "the mount only reads the store and asks the owner to push")
        #expect(mounts.contains("        guard let loaded = visible(context), loaded.viewerIsAdmin else { return nil }"), "admin only")
        let views = Self.source("AdultGroupAdminViews.swift")
        #expect(views.contains("Button { openAddPeople() } label: {\n                        LocalPushLabel { Text(AdultGroupAdminCopy.addPeople).epText(.primary).frame(minHeight: 44, alignment: .leading) }\n                    }\n                    .buttonStyle(.plain)\n                    .epRow()\n                    .disabled(!state.canAdd || flow.isBusy)"), "Add people keeps its gate")
    }

    @Test(.enabled(if: LocalPushWiringTests.appSources != nil)) func bothCancelDayLinksArePlainValueLinksKeepingTheirLabelsAndIdentifiers() {
        let calendar = Self.source("CoachCalendar.swift")
        let link = Self.section(of: calendar, from: "struct CancelDayLink: View {", to: "\n}\n")
        #expect(link.contains("        NavigationLink(value: AppLink.cancelDay(date: date)) {\n            Text(Labels.shared.coachLesson(\"cancelDay\", fallback: \"Cancel day\")).font(.caption.weight(.medium)).frame(minHeight: 44)\n        }\n        .textCase(nil)\n        .accessibilityIdentifier(\"calendar.cancelDay.\\(date)\")"), "the calendar link")
        #expect(!calendar.contains("CancelDayScreen("), "no direct screen construction in the calendar file")
        let manage = Self.source("ManageSessionScreen.swift")
        #expect(manage.contains("NavigationLink(value: AppLink.cancelDay(date: Zoned.strings(session.startsAt, timeZone: session.timezone).date)) { Text(rainOutLabel).frame(minHeight: 44) }\n                        .disabled(busy).accessibilityIdentifier(\"manage.cancelDay\")"), "the manage-session link keeps its date, label, gate and identifier")
        #expect(!manage.contains("CancelDayScreen("), "no direct screen construction in the manage file")
        #expect(Self.count(of: "AppLink.cancelDay(date:", in: calendar) == 1 && Self.count(of: "AppLink.cancelDay(date:", in: manage) == 1, "one link each")
    }

    @Test(.enabled(if: LocalPushWiringTests.appSources != nil)) func theSearchHitsPushTheSameWindowScreenFromAnIntentOnTheScreenRoot() {
        let search = Self.source("ChatSearchScreen.swift")
        #expect(search.contains("private enum ChatSearchPush: Hashable {\n    case hit(String)\n}"), "one scoped intent carrying the message id")
        #expect(search.contains("Button { push = .hit(hit.messageId) } label: {"), "a hit sets the intent")
        #expect(search.contains("        .navigationDestination(item: $push) { push in\n            switch push {\n            case .hit(let messageId):\n                SearchHitWindowScreen(threadId: threadId, messageId: messageId, context: context, backToChat: backToChat)"), "the destination is registered on the List, not on a row")
        #expect(search.contains(".onChange(of: context()) { _, _ in push = nil; clearIfStale() }"), "a context change drops the pushed window")
        #expect(search.contains(".accessibilityIdentifier(\"chatsearch.hit\")"), "the identifier is unchanged")
    }
}
