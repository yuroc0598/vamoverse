import Foundation

public enum AdultGroupName {
    public static func trimmed(_ text: String) -> String { text.trimmingCharacters(in: .whitespacesAndNewlines) }
    public static func isValid(_ text: String) -> Bool {
        let name = trimmed(text)
        return !name.isEmpty && name.utf16.count <= AdultGroupLimits.nameMax
    }
    public static func tooLong(_ text: String) -> Bool { trimmed(text).utf16.count > AdultGroupLimits.nameMax }
}

public enum AdultGroupPosting: String, Sendable, Equatable, CaseIterable {
    case everyone = "chat"
    case adminOnly = "announcement"

    public init?(mode: String?) { self.init(rawValue: mode ?? "") }

    public var label: String {
        switch self {
        case .everyone: "Everyone"
        case .adminOnly: "Only you"
        }
    }
}

public enum AdultGroupActionOutcome: Sendable, Equatable {
    case done
    case refused(AdultGroupFailure)
    case unconfirmed
    case stale
}

public struct AdultGroupAdminState: Sendable, Equatable {
    public let threadId: String
    public let title: String
    public let isAdmin: Bool
    public let members: [AdultGroupMember]
    public let posting: AdultGroupPosting
    public let canLeave: Bool
    public let admissionsAvailable: Bool?

    public init(threadId: String, title: String, isAdmin: Bool, members: [AdultGroupMember], posting: AdultGroupPosting, canLeave: Bool, admissionsAvailable: Bool? = nil) {
        self.threadId = threadId; self.title = title; self.isAdmin = isAdmin; self.members = members
        self.posting = posting; self.canLeave = canLeave; self.admissionsAvailable = admissionsAvailable
    }

    public var memberCount: Int { members.count }
    public var canRename: Bool { isAdmin }
    public var canSetPosting: Bool { isAdmin }
    public var canAdd: Bool { isAdmin && admissionsAvailable != false && members.count < AdultGroupLimits.membersMax }
    public var showsLeave: Bool { canLeave }

    public func canRemove(_ member: AdultGroupMember) -> Bool {
        isAdmin && !member.me && !member.admin && AdultGroupMemberRef.isValid(member.ref)
    }

    public var admissionsSlots: Int { max(0, min(AdultGroupLimits.selectedMax, AdultGroupLimits.membersMax - members.count)) }
}

public struct AdultGroupAdminActions: Sendable {
    public var rename: @Sendable (String) async -> AdultGroupActionOutcome
    public var add: @Sendable ([String]) async -> AdultGroupActionOutcome
    public var remove: @Sendable (String) async -> AdultGroupActionOutcome
    public var setPosting: @Sendable (AdultGroupPosting) async -> AdultGroupActionOutcome
    public var leave: @Sendable () async -> AdultGroupActionOutcome
    public var candidates: @Sendable () async -> Result<[AdultGroupPerson], AdultGroupFailure>

    public init(
        rename: @escaping @Sendable (String) async -> AdultGroupActionOutcome,
        add: @escaping @Sendable ([String]) async -> AdultGroupActionOutcome,
        remove: @escaping @Sendable (String) async -> AdultGroupActionOutcome,
        setPosting: @escaping @Sendable (AdultGroupPosting) async -> AdultGroupActionOutcome,
        leave: @escaping @Sendable () async -> AdultGroupActionOutcome,
        candidates: @escaping @Sendable () async -> Result<[AdultGroupPerson], AdultGroupFailure>
    ) {
        self.rename = rename; self.add = add; self.remove = remove; self.setPosting = setPosting; self.leave = leave; self.candidates = candidates
    }
}

public enum AdultGroupRunner {
    public static func write<T: Sendable>(_ call: @Sendable () async throws(APIError) -> T, reload: @Sendable () async -> Void) async -> AdultGroupActionOutcome {
        do throws(APIError) {
            _ = try await call()
            await reload()
            return .done
        } catch {
            if error.isSuperseded { return .stale }
            let failure = AdultGroupFailure.classify(error)
            if failure == .unconfirmed {
                await reload()
                return .unconfirmed
            }
            return .refused(failure)
        }
    }

    public static func removeMember<T: Sendable>(ref: String, _ call: @Sendable () async throws(APIError) -> T, reload: @Sendable () async -> AdultGroupMembers?) async -> AdultGroupActionOutcome {
        guard AdultGroupMemberRef.isValid(ref) else { return .refused(.notFound) }
        do throws(APIError) {
            _ = try await call()
            _ = await reload()
            return .done
        } catch {
            if error.isSuperseded { return .stale }
            let failure = AdultGroupFailure.classify(error)
            switch failure {
            case .unconfirmed:
                let fresh = await reload()
                if let fresh, !fresh.members.contains(where: { $0.ref == ref }) { return .done }
                return .unconfirmed
            case .notFound:
                let fresh = await reload()
                if let fresh, !fresh.members.contains(where: { $0.ref == ref }) { return .done }
                return .refused(.notFound)
            default:
                return .refused(failure)
            }
        }
    }

    public static func leave<T: Sendable>(_ call: @Sendable () async throws(APIError) -> T, stillMember: @Sendable () async -> Bool?) async -> AdultGroupActionOutcome {
        do throws(APIError) {
            _ = try await call()
            return .done
        } catch {
            if error.isSuperseded { return .stale }
            let failure = AdultGroupFailure.classify(error)
            switch failure {
            case .unconfirmed:
                let member = await stillMember()
                return member == false ? .done : .unconfirmed
            case .notFound:
                return .done
            default:
                return .refused(failure)
            }
        }
    }
}

extension AdultGroupAdminState {
    public static func make(threadId: String, title: String, mode: String?, members: AdultGroupMembers, admissionsAvailable: Bool? = nil) -> AdultGroupAdminState {
        AdultGroupAdminState(threadId: threadId, title: title, isAdmin: members.viewerIsAdmin, members: members.members,
                             posting: AdultGroupPosting(mode: mode) ?? .everyone, canLeave: members.canLeave, admissionsAvailable: admissionsAvailable)
    }
}
