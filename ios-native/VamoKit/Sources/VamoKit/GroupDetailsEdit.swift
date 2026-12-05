import Foundation

public enum GroupDetailsEditCopy {
    public static let edit = "Edit"
    public static let title = "Edit details"
    public static let save = "Save"
    public static let time = "Time"
    public static let place = "Place"
    public static let description = "Description"
    public static let plan = "Plan"
    public static let saved = "Saved."
    public static let needTimeAndPlace = "Add a time and place."
    public static let savedRefreshFailed = "Saved, but couldn’t refresh details."
    public static let saveUnconfirmed = "Couldn’t confirm the save."
    public static let retryRead = "Try again"

    public static func tooLong(_ limit: Int) -> String { "Use \(limit) characters or fewer." }
}

public struct GroupDetailsSaved: Decodable, Sendable, Equatable {
    public let changed: Bool

    public init(changed: Bool) { self.changed = changed }
}

public struct GroupDetailsEditInput: Encodable, Sendable, Equatable {
    public let threadId: String
    public let time: String
    public let placeName: String
    public let placeNote: String?
    public let description: String?
    public let plan: String?

    public init(threadId: String, time: String, placeName: String, placeNote: String?, description: String?, plan: String?) {
        self.threadId = threadId
        self.time = time
        self.placeName = placeName
        self.placeNote = placeNote
        self.description = description
        self.plan = plan
    }

    private enum Keys: String, CodingKey { case threadId, time, place, description, plan }
    private enum PlaceKeys: String, CodingKey { case name, note }

    public func encode(to encoder: Encoder) throws {
        var container = encoder.container(keyedBy: Keys.self)
        try container.encode(threadId, forKey: .threadId)
        try container.encode(time, forKey: .time)
        var place = container.nestedContainer(keyedBy: PlaceKeys.self, forKey: .place)
        try place.encode(placeName, forKey: .name)
        if let placeNote { try place.encode(placeNote, forKey: .note) } else { try place.encodeNil(forKey: .note) }
        if let description { try container.encode(description, forKey: .description) } else { try container.encodeNil(forKey: .description) }
        if let plan { try container.encode(plan, forKey: .plan) } else { try container.encodeNil(forKey: .plan) }
    }
}

extension Command where Input == GroupDetailsEditInput, Output == GroupDetailsSaved {
    public static var messagesUpdateGroupDetails: Self { .init("messages.updateGroupDetails") }
}

public struct GroupDetailsEditDraft: Equatable, Sendable {
    public static let timeLimit = 120
    public static let placeLimit = 120
    public static let noteLimit = 500
    public static let descriptionLimit = 4000
    public static let planLimit = 2000

    public enum Field: Sendable, Equatable { case time, place, description, plan }
    public enum Problem: Sendable, Equatable { case blank, tooLong(Int) }

    public var time: String
    public var place: String
    public var description: String
    public var plan: String
    public let placeNote: String?

    public init(time: String, place: String, description: String, plan: String, placeNote: String?) {
        self.time = time
        self.place = place
        self.description = description
        self.plan = plan
        self.placeNote = placeNote
    }

    public init(details: GroupDetails) {
        self.init(time: details.time ?? "", place: details.place?.name ?? "", description: details.description ?? "", plan: details.plan ?? "", placeNote: details.place?.note)
    }

    private static func trimmed(_ text: String) -> String { text.trimmingCharacters(in: .whitespacesAndNewlines) }

    public var normalizedNote: String? {
        guard let note = placeNote.map(Self.trimmed), !note.isEmpty else { return nil }
        return note
    }

    public func problem(_ field: Field) -> Problem? {
        switch field {
        case .time: return Self.requiredProblem(time, limit: Self.timeLimit)
        case .place: return Self.requiredProblem(place, limit: Self.placeLimit)
        case .description: return Self.trimmed(description).count > Self.descriptionLimit ? .tooLong(Self.descriptionLimit) : nil
        case .plan: return Self.trimmed(plan).count > Self.planLimit ? .tooLong(Self.planLimit) : nil
        }
    }

    private static func requiredProblem(_ text: String, limit: Int) -> Problem? {
        let value = trimmed(text)
        if value.isEmpty { return .blank }
        return value.count > limit ? .tooLong(limit) : nil
    }

    public var isValid: Bool {
        [Field.time, .place, .description, .plan].allSatisfy { problem($0) == nil } && (normalizedNote.map { $0.count <= Self.noteLimit } ?? true)
    }

    public func input(threadId: String) -> GroupDetailsEditInput? {
        guard isValid else { return nil }
        let descriptionText = Self.trimmed(description)
        let planText = Self.trimmed(plan)
        return GroupDetailsEditInput(threadId: threadId, time: Self.trimmed(time), placeName: Self.trimmed(place), placeNote: normalizedNote,
                                     description: descriptionText.isEmpty ? nil : descriptionText, plan: planText.isEmpty ? nil : planText)
    }
}

public enum GroupDetailsEditOutcome: Sendable, Equatable {
    case notSent
    case saved(GroupDetails, changed: Bool)
    case savedButRefreshFailed(changed: Bool)
    case rejected(APIError)
    case unconfirmed(reconciled: GroupDetails?)
}

public enum GroupDetailsEdit {
    public static func canEdit(_ details: GroupDetails) -> Bool { details.can.edit && !details.ended }

    public static func offered(_ details: GroupDetails, loaded: GroupContext, current: GroupContext) -> Bool {
        loaded.accepts(current) && loaded.threadId == details.threadId && canEdit(details)
    }

    public static let wrongThread = APIError(code: "wrong_thread", message: "That is not this group’s details.", status: 0)

    public static func verified(_ details: GroupDetails, threadId: String) -> GroupDetails? {
        details.threadId == threadId ? details : nil
    }

    public static func run(threadId: String, save: @Sendable () async throws -> GroupDetailsSaved, read: @Sendable () async throws -> GroupDetails) async -> GroupDetailsEditOutcome {
        @Sendable func checkedRead() async throws -> GroupDetails {
            let fresh = try await read()
            guard let verified = verified(fresh, threadId: threadId) else { throw wrongThread }
            return verified
        }
        let saved: GroupDetailsSaved
        do {
            saved = try await save()
        } catch {
            if let api = error as? APIError {
                if api.isSuperseded { return .notSent }
                if !api.mayHaveCommitted { return .rejected(api) }
            }
            return .unconfirmed(reconciled: try? await checkedRead())
        }
        do {
            return .saved(try await checkedRead(), changed: saved.changed)
        } catch {
            return .savedButRefreshFailed(changed: saved.changed)
        }
    }
}
