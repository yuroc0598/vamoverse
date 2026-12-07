import SwiftUI
import VamoKit

@MainActor
enum AdultGroupLive {
    static func actions(session: SessionStore, threadId: String, context: @escaping @MainActor () -> GroupContext,
                        reload: @escaping @MainActor () async -> AdultGroupMembers?, onUnavailable: @escaping @MainActor () -> Void) -> AdultGroupAdminActions {
        let api = session.api
        let started = context()
        let bound: @Sendable () async -> Bool = { await MainActor.run { started.accepts(context()) } }
        return AdultGroupAdminActions(
            rename: { name in
                await AdultGroupRunner.write({ () async throws(APIError) -> RenameGroupResult in
                    try await api.runBound(.messagesRenameGroup, RenameGroupInput(threadId: threadId, name: name), stillCurrent: bound)
                }, reload: { _ = await reload() })
            },
            add: { userIds in
                let outcome = await AdultGroupRunner.write({ () async throws(APIError) -> AddGroupMembersResult in
                    try await api.runBound(.messagesAddGroupMembers, AddGroupMembersInput(threadId: threadId, userIds: userIds), stillCurrent: bound)
                }, reload: { _ = await reload() })
                if outcome == .refused(.unavailable) { await onUnavailable() }
                return outcome
            },
            remove: { ref in
                await AdultGroupRunner.removeMember(ref: ref, { () async throws(APIError) -> RemoveGroupMemberResult in
                    try await api.runBound(.messagesRemoveGroupMember, RemoveGroupMemberInput(threadId: threadId, memberRef: ref), stillCurrent: bound)
                }, reload: { await reload() })
            },
            setPosting: { posting in
                await AdultGroupRunner.write({ () async throws(APIError) -> ThreadModeResult in
                    try await api.runBound(.messagesSetMode, ThreadModeInput(threadId: threadId, mode: posting.rawValue), stillCurrent: bound)
                }, reload: { _ = await reload() })
            },
            leave: {
                await AdultGroupRunner.leave({ () async throws(APIError) -> LeaveResult in
                    try await api.runBound(.messagesLeave, ThreadIdInput(threadId: threadId), stillCurrent: bound)
                }, stillMember: {
                    do throws(APIError) {
                        _ = try await api.runBound(.messagesAdultGroupMembers, ThreadIdInput(threadId: threadId), stillCurrent: bound)
                        return true
                    } catch {
                        return AdultGroupFailure.classify(error) == .notFound ? false : nil
                    }
                })
            },
            candidates: {
                do throws(APIError) {
                    let people = try await api.runBound(.messagesNewGroupPeople, NoInput(), stillCurrent: bound).people
                    return .success(people)
                } catch {
                    let failure = AdultGroupFailure.classify(error)
                    if failure == .unavailable { await onUnavailable() }
                    return .failure(failure)
                }
            }
        )
    }

    static func read(session: SessionStore, threadId: String, context: @escaping @MainActor () -> GroupContext) async -> Result<AdultGroupMembers, APIError> {
        let started = context()
        let bound: @Sendable () async -> Bool = { await MainActor.run { started.accepts(context()) } }
        do throws(APIError) {
            return .success(try await session.api.runBound(.messagesAdultGroupMembers, ThreadIdInput(threadId: threadId), stillCurrent: bound))
        } catch {
            return .failure(error)
        }
    }
}

struct AdultGroupMemberListScreen: View {
    let threadId: String
    let thread: Conversation.Thread
    let context: @MainActor () -> GroupContext
    @Environment(SessionStore.self) private var session
    @State private var members: AdultGroupMembers?
    @State private var membersFor: GroupContext?
    @State private var failed = false
    @State private var admissionsClosed = false

    private var visible: AdultGroupMembers? { membersFor?.accepts(context()) == true ? members : nil }

    var body: some View { chatBody.chatScreen() }

    @ViewBuilder private var chatBody: some View {
        List {
            if let loaded = visible {
                AdultGroupDetailsBody(
                    state: AdultGroupAdminState.make(threadId: threadId, title: thread.title, mode: thread.mode, members: loaded, admissionsAvailable: admissionsClosed ? false : nil),
                    actions: AdultGroupLive.actions(session: session, threadId: threadId, context: context, reload: { await load() }, onUnavailable: { admissionsClosed = true }),
                    refresh: { _ = await load() }
                )
            } else if failed {
                VStack(spacing: 12) {
                    Text(GroupChatCopy.membershipFailed).epText(.secondary)
                    Button(GroupChatCopy.tryAgain) { failed = false; Task { _ = await load() } }
                }
                .frame(maxWidth: .infinity).padding(.vertical, 24).listRowSeparator(.hidden)
                .accessibilityIdentifier("adultgroup.details.failed")
            } else {
                ProgressView().frame(maxWidth: .infinity, minHeight: 44).accessibilityIdentifier("adultgroup.details.loading")
            }
        }
        .navigationTitle(GroupDetailsCopy.details)
        .navigationBarTitleDisplayMode(.inline)
        .task(id: context()) { _ = await load() }
    }

    @discardableResult private func load() async -> AdultGroupMembers? {
        let started = context()
        let result = await AdultGroupLive.read(session: session, threadId: threadId, context: context)
        guard started.accepts(context()) else { return nil }
        switch result {
        case .success(let fresh):
            members = fresh
            membersFor = started
            failed = false
            session.dataChanged()
            return fresh
        case .failure(let error):
            if error.isSuperseded { return nil }
            session.handle(error)
            if members == nil { failed = true }
            return nil
        }
    }
}

@MainActor @Observable
final class AdultGroupSettingsStore {
    var members: AdultGroupMembers?
    var membersFor: GroupContext?
    var admissionsClosed = false
    var failed = false

    func visible(_ context: GroupContext) -> AdultGroupMembers? { membersFor?.accepts(context) == true ? members : nil }

    @discardableResult func load(session: SessionStore, threadId: String, context: @escaping @MainActor () -> GroupContext) async -> AdultGroupMembers? {
        let started = context()
        let result = await AdultGroupLive.read(session: session, threadId: threadId, context: context)
        guard started.accepts(context()) else { return nil }
        switch result {
        case .success(let fresh):
            members = fresh
            membersFor = started
            failed = false
            return fresh
        case .failure(let error):
            if error.isSuperseded { return nil }
            session.handle(error)
            if visible(context()) == nil { failed = true }
            return nil
        }
    }

    func state(threadId: String, thread: Conversation.Thread, context: GroupContext) -> AdultGroupAdminState? {
        guard let loaded = visible(context), loaded.viewerIsAdmin else { return nil }
        return AdultGroupAdminState.make(threadId: threadId, title: thread.title, mode: thread.mode, members: loaded, admissionsAvailable: admissionsClosed ? false : nil)
    }

    func actions(session: SessionStore, threadId: String, context: @escaping @MainActor () -> GroupContext) -> AdultGroupAdminActions {
        AdultGroupLive.actions(session: session, threadId: threadId, context: context, reload: { [self] in await load(session: session, threadId: threadId, context: context) }, onUnavailable: { [self] in admissionsClosed = true })
    }

    func addPeopleScreen(session: SessionStore, threadId: String, thread: Conversation.Thread, context: @escaping @MainActor () -> GroupContext) -> AdultGroupAddPeopleScreen? {
        guard let state = state(threadId: threadId, thread: thread, context: context()) else { return nil }
        return AdultGroupAddPeopleScreen(state: state, actions: actions(session: session, threadId: threadId, context: context),
                                         refresh: { [self] in _ = await load(session: session, threadId: threadId, context: context) })
    }
}

struct AdultGroupSettingsMount: View {
    let threadId: String
    let thread: Conversation.Thread
    let context: @MainActor () -> GroupContext
    let store: AdultGroupSettingsStore
    let openAddPeople: () -> Void
    @Environment(SessionStore.self) private var session

    var body: some View {
        let visible = store.visible(context())
        let phase = AdultGroupSettingsPhase.of(loaded: visible, failed: store.failed)
        return Group {
            switch phase {
            case .loading:
                ProgressView().frame(maxWidth: .infinity, minHeight: 44).epRow().accessibilityIdentifier("adultgroup.settings.loading")
            case .failed:
                VStack(alignment: .leading, spacing: 8) {
                    Text(GroupChatCopy.membershipFailed).epText(.secondary)
                    Button(GroupChatCopy.tryAgain) { store.failed = false; Task { _ = await store.load(session: session, threadId: threadId, context: context) } }
                }
                .frame(minHeight: 44)
                .epRow()
                .accessibilityIdentifier("adultgroup.settings.failed")
            case .admin:
                if let state = store.state(threadId: threadId, thread: thread, context: context()) {
                    AdultGroupSettingsAdminSection(
                        state: state,
                        actions: store.actions(session: session, threadId: threadId, context: context),
                        refresh: { _ = await store.load(session: session, threadId: threadId, context: context) },
                        openAddPeople: openAddPeople
                    )
                }
            case .member:
                EmptyView()
            }
        }
        .task(id: context()) { _ = await store.load(session: session, threadId: threadId, context: context) }
    }
}
