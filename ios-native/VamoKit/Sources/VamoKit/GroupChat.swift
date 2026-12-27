import Foundation

public struct MentionMember: Decodable, Sendable, Equatable {
    public let mention: String?
    public let label: String
    public let photoUrl: String?
}

public struct GroupMembership: Decodable, Sendable, Equatable {
    public let members: [MentionMember]
    public let muted: Bool?
    public let showName: Bool?
    public let canLeave: Bool?
    public let leaveReason: String?
    public let showNameParentWarning: Bool?
    public let notify: NotifySetting?
    public let canReportGroup: Bool?

    public init(muted: Bool? = nil, showName: Bool? = nil, canLeave: Bool? = nil, leaveReason: String? = nil, showNameParentWarning: Bool? = nil, notify: NotifySetting? = nil, canReportGroup: Bool? = nil) {
        self.members = []
        self.muted = muted; self.showName = showName; self.canLeave = canLeave; self.leaveReason = leaveReason
        self.showNameParentWarning = showNameParentWarning; self.notify = notify
        self.canReportGroup = canReportGroup
    }

    private enum Keys: String, CodingKey { case members, muted, showName, canLeave, leaveReason, showNameParentWarning, canReportGroup }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        members = (try? c.decode([MentionMember].self, forKey: .members)) ?? []
        muted = (try? c.decodeIfPresent(Bool.self, forKey: .muted)) ?? nil
        showName = (try? c.decodeIfPresent(Bool.self, forKey: .showName)) ?? nil
        canLeave = (try? c.decodeIfPresent(Bool.self, forKey: .canLeave)) ?? nil
        leaveReason = (try? c.decodeIfPresent(String.self, forKey: .leaveReason)) ?? nil
        showNameParentWarning = (try? c.decodeIfPresent(Bool.self, forKey: .showNameParentWarning)) ?? nil
        notify = try? NotifySetting(from: decoder)
        canReportGroup = (try? c.decodeIfPresent(Bool.self, forKey: .canReportGroup)) ?? nil
    }
}

public struct ShowNameInput: Encodable, Sendable, Equatable {
    public let threadId: String
    public let show: Bool
    public init(threadId: String, show: Bool) { self.threadId = threadId; self.show = show }
}

public struct ShowNameResult: Decodable, Sendable, Equatable { public let show: Bool }
public struct ThreadModeInput: Encodable, Sendable, Equatable {
    public let threadId: String
    public let mode: String
    public init(threadId: String, mode: String) { self.threadId = threadId; self.mode = mode }
}
public struct ThreadModeResult: Decodable, Sendable, Equatable { public let mode: String }
public struct LeaveResult: Decodable, Sendable, Equatable { public let left: Bool
    public init(left: Bool) { self.left = left } }

extension Call where Input == ThreadIdInput, Output == GroupMembership { public static var listThreadMembers: Self { .init(.listThreadMembers) } }
extension Call where Input == ShowNameInput, Output == ShowNameResult { public static var setThreadShowName: Self { .init(.setThreadShowName) } }
extension Call where Input == ThreadIdInput, Output == Ignored { public static var leaveThread: Self { .init(.leaveThread) } }
extension Call where Input == ThreadModeInput, Output == ThreadModeResult { public static var setThreadMode: Self { .init(.setThreadMode) } }

public enum GroupChatCopy {
    public static let settings = "Settings"
    public static let profile = "Profile"
    public static let invite = "Invite"
    public static let leave = "Leave"
    public static let leaveDisabledNote = "You can leave after your last booking ends."
    public static let serverBookedReason = "You can leave once you’re not booked in it."
    public static let leaveConfirmTitle = "Leave group?"
    public static let leaveConfirmMessage = "This removes the group from your Chat list."
    public static let leaveConfirmButton = "Leave"
    public static let left = "You left the group."
    public static let showName = "Show your name and photo in this group"
    public static let showNameConfirmTitle = "Show your name and photo?"
    public static let showNameConfirmMessage = "Members see your name and photo, not a child’s."
    public static let showNameConfirmButton = "Show"
    public static let notApplied = "Couldn’t update that — please try again."
    public static let showNameParentWarning = "Other parents may work out which kids are yours."
    public static let whoCanPost = "Who can post"
    public static let everyone = "Everyone"
    public static let onlyMe = "Only you"
    public static let coachPostsHere = "Only the coach can post here."
    public static let reply = "Reply"

    public static func onlyCoachPosts(_ coach: String) -> String { "Only \(coach) posts here." }
    public static func replyPrefill(classTitle: String) -> String { "About \(classTitle): " }

    public static func postingValue(_ mode: String) -> String { mode == "announcement" ? onlyMe : everyone }
    public static let membershipFailed = "Couldn’t load these settings."
    public static let tryAgain = "Try again"
    public static let saved = "Saved."

    public static func showNameConfirmText(parentWarning: Bool) -> String {
        parentWarning ? "\(showNameConfirmMessage) \(showNameParentWarning)" : showNameConfirmMessage
    }

    public static func muteTitle(muted: Bool) -> String { muted ? "Unmute" : "Mute" }
}

public struct GroupHeader: Sendable, Equatable {
    public let title: String
    public let subtitle: String?
}

public enum GroupMenuItem: Sendable, Equatable, Hashable {
    case settings
    case leave(enabled: Bool, note: String?)
}

public enum SettingsRow: Sendable, Equatable, Hashable {
    case mute(muted: Bool)
    case showName(on: Bool)

    public var isMute: Bool {
        if case .mute = self { return true }
        return false
    }
}

public enum ShowNameChange: Sendable, Equatable {
    case confirmThenShow(parentWarning: Bool)
    case hideNow
    case unavailable
}

public enum GroupChat {
    public static func isGroup(_ thread: Conversation.Thread) -> Bool { ChatList.isGroup(thread.kind) }

    public static let privateReplySentence = "Your reply goes to them privately."

    public static func postingNotice(_ thread: Conversation.Thread) -> String? {
        guard isGroup(thread), let text = thread.cantSend, !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return nil }
        if thread.mode == "announcement", text.contains(privateReplySentence) {
            if let coach = thread.replyPrivately?.coach, !coach.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                return GroupChatCopy.onlyCoachPosts(Broadcasts.firstName(coach))
            }
            return GroupChatCopy.coachPostsHere
        }
        return text
    }

    public static func header(_ thread: Conversation.Thread) -> GroupHeader? {
        guard isGroup(thread) else { return nil }
        let subtitle = thread.subtitle?.trimmingCharacters(in: .whitespacesAndNewlines)
        return GroupHeader(title: thread.title, subtitle: subtitle?.isEmpty == false ? subtitle : nil)
    }

    public static func menu(_ thread: Conversation.Thread, membership: GroupMembership?, muted: Bool?) -> [GroupMenuItem] {
        guard isGroup(thread) else { return [] }
        var items: [GroupMenuItem] = []
        if !settingsRows(thread, membership: membership, muted: muted).isEmpty { items.append(.settings) }
        guard thread.coach == false, let membership else { return items }
        if membership.canLeave == true {
            if membership.leaveReason == nil { items.append(.leave(enabled: true, note: nil)) }
        } else if membership.canLeave == false, membership.leaveReason == GroupChatCopy.serverBookedReason {
            items.append(.leave(enabled: false, note: GroupChatCopy.leaveDisabledNote))
        }
        return items
    }

    public static func settingsRows(_ thread: Conversation.Thread, membership: GroupMembership?, muted: Bool?) -> [SettingsRow] {
        guard isGroup(thread) else { return [] }
        var rows: [SettingsRow] = []
        if let muted { rows.append(.mute(muted: muted)) }
        if thread.coach == false, let shown = membership?.showName { rows.append(.showName(on: shown)) }
        return rows
    }

    public static func canSetMode(_ thread: Conversation.Thread) -> Bool { isGroup(thread) && (thread.coach == true || (isAdultGroup(thread) && thread.admin == true)) && thread.mode != nil }

    public static func canDispatchShowName(_ show: Bool, confirmedWarning: Bool? = nil, membership: GroupMembership?) -> Bool {
        switch showNameChange(membership) {
        case .confirmThenShow(let warning): return show && (confirmedWarning == nil || confirmedWarning == warning)
        case .hideNow: return !show
        case .unavailable: return false
        }
    }

    public static func canDispatchLeave(_ thread: Conversation.Thread, membership: GroupMembership?) -> Bool {
        menu(thread, membership: membership, muted: nil).contains(.leave(enabled: true, note: nil))
    }

    public static func canDispatchMode(_ thread: Conversation.Thread, value: String, shown: String?) -> Bool {
        canSetMode(thread) && (value == "chat" || value == "announcement") && value != shown
    }

    public static func isDenial(_ error: APIError) -> Bool { error.status == 403 || error.status == 404 }

    public static func hasMuteRow(_ thread: Conversation.Thread, membership: GroupMembership?, muted: Bool?) -> Bool {
        settingsRows(thread, membership: membership, muted: muted).contains { $0.isMute }
    }

    public static func showNameChange(_ membership: GroupMembership?) -> ShowNameChange {
        guard let membership, let shown = membership.showName else { return .unavailable }
        if shown { return .hideNow }
        guard let warning = membership.showNameParentWarning else { return .unavailable }
        return .confirmThenShow(parentWarning: warning)
    }
}

public struct GroupContext: Sendable, Hashable {
    public let userId: String?
    public let threadId: String
    public let signInGeneration: Int

    public init(userId: String?, threadId: String, signInGeneration: Int) {
        self.userId = userId
        self.threadId = threadId
        self.signInGeneration = signInGeneration
    }

    public func accepts(_ current: GroupContext, cancelled: Bool = false) -> Bool {
        !cancelled && userId != nil && userId == current.userId && threadId == current.threadId && signInGeneration == current.signInGeneration
    }
}

public enum PostingGate {
    public static func accepted(readSucceeded: Bool, loaded: GroupContext?, current: GroupContext) -> Bool {
        readSucceeded && ChatRead.visible(loaded: loaded, current: current)
    }

    public static func capable(canSetMode: Bool, accepted: Bool) -> Bool { canSetMode && accepted }

    public static func allowed(opened: GroupContext, current: GroupContext, capable: Bool, denied: Bool) -> Bool {
        capable && !denied && opened.accepts(current)
    }

    public static func shown(authoritative: String?, override: String?, overrideContext: GroupContext?, current: GroupContext) -> String? {
        overrideContext?.accepts(current) == true ? (override ?? authoritative) : authoritative
    }

    public static func mayDispatch(value: String, shown: String?, opened: GroupContext, current: GroupContext, capable: Bool, denied: Bool, busy: Bool) -> Bool {
        allowed(opened: opened, current: current, capable: capable, denied: denied) && !busy && (value == "chat" || value == "announcement") && value != shown
    }
}

public struct LatestReadGate: Sendable, Equatable {
    private var issued = 0

    public init() {}

    public mutating func begin() -> Int {
        issued += 1
        return issued
    }

    public func isNewest(_ sequence: Int) -> Bool { sequence == issued }
}

public struct MuteState: Sendable, Equatable {
    public struct Token: Sendable, Equatable {
        public let epoch: Int
        public let sequence: Int
    }

    public private(set) var value: Bool?
    public private(set) var epoch = 0
    private var gate = LatestReadGate()

    public init() {}

    public mutating func begin() -> Token { Token(epoch: epoch, sequence: gate.begin()) }

    public func allows(_ token: Token) -> Bool { token.epoch == epoch && gate.isNewest(token.sequence) }

    @discardableResult
    public mutating func read(_ muted: Bool?, token: Token) -> Bool {
        guard allows(token) else { return false }
        value = muted
        return true
    }

    public mutating func applied(_ muted: Bool) {
        value = muted
        epoch += 1
    }
}

public struct MuteMachine: Sendable, Equatable {
    public enum Phase: Sendable, Equatable {
        case idle
        case pending(id: Int, wanted: Bool)
        case inFlight(id: Int, wanted: Bool)
        case reconciling(id: Int)
    }

    public struct Dispatch: Sendable, Equatable {
        public let id: Int
        public let wanted: Bool
        public let context: GroupContext
    }

    public struct Effects: Sendable, Equatable {
        public var call: Bool?
        public var applied: Bool?
        public var toast: Bool?
        public var refresh = false
        public var failed = false
        public static let none = Effects()
    }

    public private(set) var phase: Phase = .idle
    public private(set) var initiating: GroupContext?
    private var counter = 0

    public init() {}

    public var activeID: Int? {
        switch phase {
        case .idle: nil
        case .pending(let id, _), .inFlight(let id, _), .reconciling(let id): id
        }
    }

    public mutating func tap(_ wanted: Bool, context: GroupContext) -> Effects {
        guard phase == .idle else { return .none }
        counter += 1
        phase = .pending(id: counter, wanted: wanted)
        initiating = context
        return Effects(call: wanted)
    }

    public mutating func dispatch(id: Int, current: GroupContext, cancelled: Bool) -> Dispatch? {
        guard case .pending(let pending, let wanted) = phase, pending == id, let initiating else { return nil }
        guard initiating.accepts(current, cancelled: cancelled) else {
            phase = .idle
            self.initiating = nil
            return nil
        }
        phase = .inFlight(id: id, wanted: wanted)
        return Dispatch(id: id, wanted: wanted, context: initiating)
    }

    public mutating func succeeded(id: Int, muted: Bool) -> Effects {
        guard case .inFlight(let current, _) = phase, current == id else { return .none }
        phase = .reconciling(id: id)
        return Effects(applied: muted, toast: muted, refresh: true)
    }

    public mutating func failed(id: Int) -> Effects {
        guard case .inFlight(let current, _) = phase, current == id else { return .none }
        phase = .idle
        initiating = nil
        return Effects(failed: true)
    }

    public mutating func cancelled(id: Int) -> Effects {
        guard activeID == id else { return .none }
        phase = .idle
        initiating = nil
        return .none
    }

    public mutating func refreshed(id: Int) -> Effects {
        guard case .reconciling(let current) = phase, current == id else { return .none }
        phase = .idle
        initiating = nil
        return .none
    }
}

public struct GroupReadStart: Sendable, Equatable {
    public let context: GroupContext
    public let sequence: Int
    public let muteToken: MuteState.Token

    public init(context: GroupContext, sequence: Int, muteToken: MuteState.Token) {
        self.context = context
        self.sequence = sequence
        self.muteToken = muteToken
    }
}

public enum GroupReadGate {
    public static func mayLaunch(initiating: GroupContext, current: GroupContext, cancelled: Bool) -> Bool {
        initiating.accepts(current, cancelled: cancelled)
    }

    public static func mayApplyData(_ start: GroupReadStart, current: GroupContext, cancelled: Bool, gate: LatestReadGate) -> Bool {
        start.context.accepts(current, cancelled: cancelled) && gate.isNewest(start.sequence)
    }

    public static func mayReportError(_ start: GroupReadStart, current: GroupContext, cancelled: Bool, gate: LatestReadGate, mute: MuteState) -> Bool {
        mayApplyData(start, current: current, cancelled: cancelled, gate: gate) && mute.epoch == start.muteToken.epoch
    }
}
