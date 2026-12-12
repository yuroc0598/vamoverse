import Foundation

public enum AdultGroupAdminCopy {
    public static let members = "Members"
    public static let renameRow = "Rename group"
    public static let renameTitle = "Rename group"
    public static let renameField = "Group name"
    public static let save = "Save"
    public static let cancel = "Cancel"
    public static let remove = "Remove"
    public static let removeHeader = "Remove people"
    public static let addPeople = "Add people"
    public static let addConfirm = "Add"
    public static let adminHeader = "Admin"
    public static let posting = "Who can post"
    public static let leaveTitle = "Leave this group?"
    public static let leaveMemberMessage = "You will no longer see this group."
    public static let leaveAdminMessage = "Another member will become Admin. If no one else can take over, the group is archived."
    public static let enterName = "Enter a group name."
    public static let notAdmin = "Only the Admin can do that."
    public static let memberGone = "That person is no longer in the group."
    public static let groupGone = "This group is no longer available."
    public static let setupRequired = "Finish setting up your account to continue."
    public static let signedOut = "Please sign in again."
    public static let busy = "Vamoverse is busy. Nothing changed. Try again."
    public static let generic = "That didn’t work. Try again."
    public static let noOneLeft = "No one else to add right now."

    public static let provisional: Set<String> = ["leaveTitle", "leaveMemberMessage", "leaveAdminMessage", "enterName", "notAdmin", "memberGone", "groupGone", "setupRequired", "signedOut", "busy", "generic", "noOneLeft", "removeHeader", "renameRow", "renameTitle", "addConfirm", "posting", "members"]

    public static func leaveMessage(isAdmin: Bool) -> String { isAdmin ? leaveAdminMessage : leaveMemberMessage }
}

public struct AdultGroupPickerSelection: Equatable, Sendable {
    public private(set) var ids: [String] = []
    public let limit: Int

    public init(limit: Int) { self.limit = max(0, limit) }

    public var count: Int { ids.count }
    public var isEmpty: Bool { ids.isEmpty }
    public var isFull: Bool { ids.count >= limit }
    public func contains(_ id: String) -> Bool { ids.contains(id) }

    @discardableResult
    public mutating func toggle(_ id: String) -> Bool {
        if let index = ids.firstIndex(of: id) { ids.remove(at: index); return true }
        guard !isFull else { return false }
        ids.append(id)
        return true
    }

    public mutating func keep(only available: [AdultGroupPerson]) {
        let live = Set(available.map(\.userId))
        ids = ids.filter { live.contains($0) }
    }
}

public enum AdultGroupPickerContent: Equatable, Sendable {
    case people([AdultGroupPerson])
    case empty
    case failed(String)

    public static func from(_ result: Result<[AdultGroupPerson], AdultGroupFailure>) -> AdultGroupPickerContent {
        switch result {
        case .success(let people):
            var seen = Set<String>()
            let unique = people.filter { seen.insert($0.userId).inserted }
            return unique.isEmpty ? .empty : .people(unique)
        case .failure(let failure):
            switch failure {
            case .unavailable: return .failed(AdultGroupCopy.addUnavailable)
            case .notAdmin: return .failed(AdultGroupAdminCopy.notAdmin)
            case .notFound: return .failed(AdultGroupAdminCopy.groupGone)
            case .signedOut: return .failed(AdultGroupAdminCopy.signedOut)
            default: return .failed(AdultGroupCopy.loadFailed)
            }
        }
    }
}

public struct AdultGroupAdminFlow: Equatable, Sendable {
    public enum Action: Equatable, Sendable {
        case rename(String)
        case add([String])
        case remove(String)
        case setPosting(AdultGroupPosting)
        case leave
    }

    public struct Ticket: Equatable, Sendable {
        public let id: Int
        public let threadId: String
        public let action: Action
    }

    public enum Banner: Equatable, Sendable {
        case error(String)
        case neutral(String)

        public var text: String {
            switch self {
            case .error(let text), .neutral(let text): text
            }
        }
    }

    public enum Effect: Equatable, Sendable {
        case none
        case refresh
        case left
    }

    public private(set) var busy: Ticket?
    public private(set) var banner: Banner?
    private var issued = 0

    public init() {}

    public var isBusy: Bool { busy != nil }

    private mutating func issue(_ action: Action, _ state: AdultGroupAdminState) -> Ticket? {
        guard busy == nil else { return nil }
        issued += 1
        let ticket = Ticket(id: issued, threadId: state.threadId, action: action)
        busy = ticket
        banner = nil
        return ticket
    }

    public mutating func beginRename(_ text: String, state: AdultGroupAdminState) -> Ticket? {
        guard state.canRename, busy == nil else { return nil }
        let name = AdultGroupName.trimmed(text)
        if name.isEmpty { banner = .error(AdultGroupAdminCopy.enterName); return nil }
        if AdultGroupName.tooLong(text) { banner = .error(AdultGroupCopy.nameTooLong); return nil }
        guard name != state.title else { return nil }
        return issue(.rename(name), state)
    }

    public mutating func beginAdd(_ ids: [String], state: AdultGroupAdminState) -> Ticket? {
        guard state.canAdd, busy == nil else { return nil }
        var seen = Set<String>()
        let unique = ids.filter { seen.insert($0).inserted }
        guard !unique.isEmpty, unique.count <= state.admissionsSlots else { return nil }
        return issue(.add(unique), state)
    }

    public mutating func beginRemove(_ member: AdultGroupMember, state: AdultGroupAdminState) -> Ticket? {
        guard state.canRemove(member), state.members.contains(where: { $0.ref == member.ref }), busy == nil else { return nil }
        return issue(.remove(member.ref), state)
    }

    public mutating func beginPosting(_ posting: AdultGroupPosting, state: AdultGroupAdminState) -> Ticket? {
        guard state.canSetPosting, posting != state.posting, busy == nil else { return nil }
        return issue(.setPosting(posting), state)
    }

    public mutating func beginLeave(state: AdultGroupAdminState) -> Ticket? {
        guard state.showsLeave, busy == nil else { return nil }
        return issue(.leave, state)
    }

    public mutating func finish(_ ticket: Ticket, _ outcome: AdultGroupActionOutcome, current threadId: String) -> Effect {
        guard busy == ticket, ticket.threadId == threadId else { return .none }
        busy = nil
        switch outcome {
        case .stale:
            return .none
        case .done:
            banner = nil
            return ticket.action == .leave ? .left : .refresh
        case .unconfirmed:
            banner = .neutral(AdultGroupCopy.actionUnconfirmed)
            return .refresh
        case .refused(let failure):
            banner = failure == .unconfirmed ? .neutral(AdultGroupCopy.actionUnconfirmed) : .error(Self.message(failure, ticket.action))
            switch failure {
            case .notFound, .notAdmin, .full, .unconfirmed: return .refresh
            default: return .none
            }
        }
    }

    public mutating func dismissBanner() { banner = nil }

    public static func message(_ failure: AdultGroupFailure, _ action: Action) -> String {
        switch failure {
        case .unavailable:
            if case .add = action { return AdultGroupCopy.addUnavailable }
            return AdultGroupAdminCopy.generic
        case .setupRequired: return AdultGroupAdminCopy.setupRequired
        case .notAdmin: return AdultGroupAdminCopy.notAdmin
        case .signedOut: return AdultGroupAdminCopy.signedOut
        case .notFound:
            switch action {
            case .add: return AdultGroupCopy.someoneCouldNotBeAdded
            case .remove: return AdultGroupAdminCopy.memberGone
            default: return AdultGroupAdminCopy.groupGone
            }
        case .full: return AdultGroupCopy.full
        case .rateLimited: return AdultGroupCopy.rateLimited
        case .busy: return AdultGroupAdminCopy.busy
        case .invalid:
            if case .rename = action { return AdultGroupAdminCopy.enterName }
            return AdultGroupAdminCopy.generic
        case .requestReused, .requestClosed: return AdultGroupAdminCopy.generic
        case .unconfirmed: return AdultGroupCopy.actionUnconfirmed
        }
    }
}
