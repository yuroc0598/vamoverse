import Foundation

public enum AdultGroupsFeature {
    public static let newGroupEntry = true
}

public enum AdultGroupLimits {
    public static let nameMax = 60
    public static let membersMax = 100
    public static let selectedMax = 99
}

public struct AdultGroupPerson: Decodable, Sendable, Equatable, Identifiable {
    public let userId: String
    public let name: String
    public let username: String?
    public let photoUrl: String?
    public let area: String?
    public let ntrp: Double?
    public let utr: Double?
    public let roleLabel: String?
    public let isStudent: Bool?
    public var id: String { userId }

    public init(userId: String, name: String, username: String? = nil, photoUrl: String? = nil, area: String? = nil, ntrp: Double? = nil, utr: Double? = nil, roleLabel: String? = nil, isStudent: Bool? = nil) {
        self.userId = userId; self.name = name; self.username = username; self.photoUrl = photoUrl
        self.area = area; self.ntrp = ntrp; self.utr = utr; self.roleLabel = roleLabel; self.isStudent = isStudent
    }

    private enum Keys: String, CodingKey { case userId, name, username, photoUrl, area, ntrp, utr, roleLabel, isStudent }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        userId = try c.decode(String.self, forKey: .userId)
        name = try c.decode(String.self, forKey: .name)
        username = try c.decodeIfPresent(String.self, forKey: .username)
        photoUrl = try c.decodeIfPresent(String.self, forKey: .photoUrl)
        area = try c.decodeIfPresent(String.self, forKey: .area)
        ntrp = PlayerPickerModel.decodeNtrp(c, forKey: .ntrp)
        utr = PlayerPickerModel.decodeNtrp(c, forKey: .utr)
        roleLabel = try c.decodeIfPresent(String.self, forKey: .roleLabel)
        isStudent = try c.decodeIfPresent(Bool.self, forKey: .isStudent)
    }
}

public struct AdultGroupPeople: Decodable, Sendable, Equatable {
    public let people: [AdultGroupPerson]
    public init(people: [AdultGroupPerson]) { self.people = people }
}

public struct NewGroupInput: Encodable, Sendable, Equatable {
    public let requestId: String
    public let name: String
    public let userIds: [String]
    public init(requestId: String, name: String, userIds: [String]) { self.requestId = requestId; self.name = name; self.userIds = userIds }

    func sameContent(as other: NewGroupInput) -> Bool { name == other.name && userIds == other.userIds }
}

public struct NewGroupResult: Decodable, Sendable, Equatable {
    public let threadId: String
    public let created: Bool?
    public init(threadId: String, created: Bool? = nil) { self.threadId = threadId; self.created = created }
}

public struct AddGroupMembersInput: Encodable, Sendable, Equatable {
    public let threadId: String
    public let userIds: [String]
    public init(threadId: String, userIds: [String]) { self.threadId = threadId; self.userIds = userIds }
}

public struct AddGroupMembersResult: Decodable, Sendable, Equatable {
    public let memberCount: Int
}

public struct RemoveGroupMemberInput: Encodable, Sendable, Equatable {
    public let threadId: String
    public let memberRef: String
    public init(threadId: String, memberRef: String) { self.threadId = threadId; self.memberRef = memberRef }
}

public struct RemoveGroupMemberResult: Decodable, Sendable, Equatable { public let removed: Bool }

public struct RenameGroupInput: Encodable, Sendable, Equatable {
    public let threadId: String
    public let name: String
    public init(threadId: String, name: String) { self.threadId = threadId; self.name = name }
}

public struct RenameGroupResult: Decodable, Sendable, Equatable { public let title: String }

public struct AdultGroupMember: Decodable, Sendable, Equatable, Identifiable {
    public let ref: String
    public let admin: Bool
    public let me: Bool
    public let label: String
    public let username: String?
    public let photoUrl: String?
    public let mention: String?
    public let shownAs: String?
    public var id: String { ref }

    public init(ref: String, admin: Bool = false, me: Bool = false, label: String, username: String? = nil, photoUrl: String? = nil, mention: String? = nil, shownAs: String? = nil) {
        self.ref = ref; self.admin = admin; self.me = me; self.label = label; self.username = username
        self.photoUrl = photoUrl; self.mention = mention; self.shownAs = shownAs
    }

    private enum Keys: String, CodingKey { case ref, admin, me, label, username, photoUrl, mention, shownAs }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        ref = try c.decode(String.self, forKey: .ref)
        label = try c.decode(String.self, forKey: .label)
        admin = (try? c.decodeIfPresent(Bool.self, forKey: .admin)) ?? false
        me = (try? c.decodeIfPresent(Bool.self, forKey: .me)) ?? false
        username = (try? c.decodeIfPresent(String.self, forKey: .username)) ?? nil
        photoUrl = (try? c.decodeIfPresent(String.self, forKey: .photoUrl)) ?? nil
        mention = (try? c.decodeIfPresent(String.self, forKey: .mention)) ?? nil
        shownAs = (try? c.decodeIfPresent(String.self, forKey: .shownAs)) ?? nil
    }
}

public enum AdultGroupMemberRef {
    public static func isValid(_ ref: String) -> Bool {
        ref.utf8.count == 22 && ref.utf8.allSatisfy { ($0 >= 48 && $0 <= 57) || ($0 >= 65 && $0 <= 90) || ($0 >= 97 && $0 <= 122) || $0 == 45 || $0 == 95 }
    }
}

public struct AdultGroupMembers: Decodable, Sendable, Equatable {
    public let members: [AdultGroupMember]
    public let canLeave: Bool
    public let muted: Bool?
    public let showName: Bool?

    public init(members: [AdultGroupMember], canLeave: Bool = true, muted: Bool? = nil, showName: Bool? = nil) {
        self.members = members; self.canLeave = canLeave; self.muted = muted; self.showName = showName
    }

    private enum Keys: String, CodingKey { case members, canLeave, muted, showName }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        members = try c.decode([AdultGroupMember].self, forKey: .members)
        canLeave = (try? c.decodeIfPresent(Bool.self, forKey: .canLeave)) ?? false
        muted = (try? c.decodeIfPresent(Bool.self, forKey: .muted)) ?? nil
        showName = (try? c.decodeIfPresent(Bool.self, forKey: .showName)) ?? nil
    }

    public var viewerIsAdmin: Bool { members.contains { $0.me && $0.admin } }
    public var memberCount: Int { members.count }
}

extension Command where Input == NoInput, Output == AdultGroupPeople { public static var messagesNewGroupPeople: Self { .init("messages.newGroupPeople") } }
extension Command where Input == NewGroupInput, Output == NewGroupResult { public static var messagesNewGroup: Self { .init("messages.newGroup") } }
extension Command where Input == AddGroupMembersInput, Output == AddGroupMembersResult { public static var messagesAddGroupMembers: Self { .init("messages.addGroupMembers") } }
extension Command where Input == RemoveGroupMemberInput, Output == RemoveGroupMemberResult { public static var messagesRemoveGroupMember: Self { .init("messages.removeGroupMember") } }
extension Command where Input == RenameGroupInput, Output == RenameGroupResult { public static var messagesRenameGroup: Self { .init("messages.renameGroup") } }
extension Command where Input == ThreadIdInput, Output == AdultGroupMembers { public static var messagesAdultGroupMembers: Self { .init("messages.members") } }

public enum AdultGroupFailure: Error, Sendable, Equatable {
    case unavailable
    case setupRequired
    case notAdmin
    case signedOut
    case notFound
    case full
    case rateLimited
    case requestReused
    case requestClosed
    case busy
    case invalid
    case unconfirmed

    public static func classify(_ error: APIError) -> AdultGroupFailure {
        let reason = error.reason ?? ""
        if error.status == 503, reason == "adult_groups_busy" || reason == "deletion_busy" { return .busy }
        guard error.status >= 400, error.status < 500 else { return .unconfirmed }
        switch error.status {
        case 401: return .signedOut
        case 403:
            if reason == "adult_groups_unavailable" || error.code == "adult_groups_unavailable" { return .unavailable }
            if reason == "setup_required" || error.code == "setup_required" { return .setupRequired }
            if reason == "not_group_admin" { return .notAdmin }
            return .invalid
        case 404: return .notFound
        case 400: return reason == "group_full" ? .full : .invalid
        case 409:
            if reason == "request_reused" { return .requestReused }
            if reason == "request_closed" { return .requestClosed }
            return .invalid
        case 429: return .rateLimited
        default: return .invalid
        }
    }

    public var wroteNothing: Bool { self != .unconfirmed }
}

public enum AdultGroupCopy {
    public static let newGroup = "New group"
    public static let pickerTitle = "Your connections"
    public static let nameTitle = "Name the group"
    public static let stepPeople = "1 of 2 · People"
    public static let stepName = "2 of 2 · Name"
    public static let pickerHelper = "You can add eligible adults from your connections. You'll be the admin of this group."
    public static let connectionsHeader = "MY CONNECTIONS"
    public static let nameHeader = "NAME THE GROUP"
    public static let groupNamePrompt = "For example, Saturday hitting"
    public static let groupNameLabel = "Group name"
    public static let continueLabel = "Continue"
    public static let createLabel = "Create group"
    public static let cancel = "Cancel"
    public static let empty = "No eligible connections yet."
    public static let refused = "Couldn’t create the group. Your draft is still here."
    public static let selectionGone = "One of your selections is no longer available. You can go back to choose again."
    public static let admin = "Admin"
    public static let leaveGroup = "Leave group"

    public static let unconfirmed = "Couldn’t confirm whether the group was created. Your draft is still here."
    public static let retry = "Retry"
    public static let unavailable = "New groups aren’t available right now."
    public static let addUnavailable = "Adding people isn’t available right now."
    public static let setupRequired = "Finish setting up your account to start a group."
    public static let full = "A group can have up to 100 people."
    public static let rateLimited = "Too many tries. Try again later."
    public static let busy = "Vamoverse is busy. Nothing was created. Try again."
    public static let nameTooLong = "The group name can be up to 60 characters."
    public static let loadFailed = "Couldn’t load your connections."
    public static let someoneCouldNotBeAdded = "Someone could not be added."
    public static let actionUnconfirmed = "Not sure that went through. The list shows the current group."

    public static func selected(_ count: Int) -> String { "\(count) selected" }

    public static let provisional: Set<String> = ["setupRequired", "full", "rateLimited", "busy", "nameTooLong", "loadFailed", "someoneCouldNotBeAdded", "actionUnconfirmed", "selected", "stepPeople", "stepName", "pickerHelper", "connectionsHeader", "nameHeader", "groupNamePrompt"]

    public static func message(_ failure: AdultGroupFailure) -> String {
        switch failure {
        case .unavailable: unavailable
        case .setupRequired: setupRequired
        case .full: full
        case .rateLimited: rateLimited
        case .busy: busy
        case .unconfirmed: unconfirmed
        case .notFound: selectionGone
        case .signedOut, .notAdmin, .requestReused, .requestClosed, .invalid: refused
        }
    }
}
