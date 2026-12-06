import Foundation

public enum PlayerProfileField: CaseIterable, Sendable {
    case displayName, birthDate, gender, ntrp, utrSingles, utrDoubles, wtn, utrProfileId, tier
}

public struct PlayerProfileValues: Equatable, Sendable {
    public var displayName: String
    public var birthDate: String
    public var gender: String
    public var ntrp: String
    public var utrSingles: String
    public var utrDoubles: String
    public var wtn: String
    public var utrProfileId: String
    public var tier: String

    public init(displayName: String = "", birthDate: String = "", gender: String = "", ntrp: String = "", utrSingles: String = "",
                utrDoubles: String = "", wtn: String = "", utrProfileId: String = "", tier: String = "") {
        self.displayName = displayName; self.birthDate = birthDate; self.gender = gender; self.ntrp = ntrp; self.utrSingles = utrSingles
        self.utrDoubles = utrDoubles; self.wtn = wtn; self.utrProfileId = utrProfileId; self.tier = tier
    }

    public init(player: Player) {
        self.init(displayName: player.displayName, birthDate: player.birthDate ?? "", gender: player.gender ?? "",
                  ntrp: Self.text(player.ntrp), utrSingles: Self.text(player.utrSingles), utrDoubles: Self.text(player.utrDoubles),
                  wtn: Self.text(player.wtn), utrProfileId: player.utrProfileId ?? "", tier: player.tier ?? "")
    }

    public static func text(_ value: Double?) -> String {
        guard let value else { return "" }
        return value == value.rounded() ? String(Int(value)) : String(value)
    }

    public subscript(field: PlayerProfileField) -> String {
        get {
            switch field {
            case .displayName: displayName
            case .birthDate: birthDate
            case .gender: gender
            case .ntrp: ntrp
            case .utrSingles: utrSingles
            case .utrDoubles: utrDoubles
            case .wtn: wtn
            case .utrProfileId: utrProfileId
            case .tier: tier
            }
        }
        set {
            switch field {
            case .displayName: displayName = newValue
            case .birthDate: birthDate = newValue
            case .gender: gender = newValue
            case .ntrp: ntrp = newValue
            case .utrSingles: utrSingles = newValue
            case .utrDoubles: utrDoubles = newValue
            case .wtn: wtn = newValue
            case .utrProfileId: utrProfileId = newValue
            case .tier: tier = newValue
            }
        }
    }
}

public struct PlayerProfilePatch: Encodable, Sendable, Equatable {
    public let playerId: String
    public let field: PlayerProfileField
    public let value: String?

    public init(playerId: String, field: PlayerProfileField, text: String) {
        self.playerId = playerId
        self.field = field
        let trimmed = text.trimmingCharacters(in: .whitespaces)
        switch field {
        case .displayName: self.value = text
        case .birthDate: self.value = trimmed.isEmpty ? nil : trimmed
        case .gender, .tier, .utrProfileId, .ntrp, .utrSingles, .utrDoubles, .wtn: self.value = trimmed.isEmpty ? nil : trimmed
        }
    }

    private enum Keys: String, CodingKey { case playerId, displayName, birthDate, gender, ntrp, utrSingles, utrDoubles, wtn, utrProfileId, tier }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: Keys.self)
        try c.encode(playerId, forKey: .playerId)
        switch field {
        case .displayName: try c.encode(value, forKey: .displayName)
        case .birthDate: try c.encode(value, forKey: .birthDate)
        case .gender: try c.encode(value, forKey: .gender)
        case .ntrp: try c.encode(value, forKey: .ntrp)
        case .utrSingles: try c.encode(value, forKey: .utrSingles)
        case .utrDoubles: try c.encode(value, forKey: .utrDoubles)
        case .wtn: try c.encode(value, forKey: .wtn)
        case .utrProfileId: try c.encode(value, forKey: .utrProfileId)
        case .tier: try c.encode(value, forKey: .tier)
        }
    }
}

extension Command where Input == PlayerProfilePatch, Output == Player { public static var playersPatch: Self { .init("players.update") } }

public struct PlayerProfileAutosave: Equatable, Sendable {
    public enum Status: Equatable, Sendable {
        case idle
        case saving
        case saved
        case failed(String)
    }

    public struct Write: Equatable, Sendable {
        public let field: PlayerProfileField
        public let sent: String
        public let patch: PlayerProfilePatch
    }

    public struct FieldUpdate: Equatable, Sendable {
        public let field: PlayerProfileField
        public let value: String
    }

    public let playerId: String
    public let isJunior: Bool
    public let showsName: Bool
    public private(set) var committed: PlayerProfileValues
    public private(set) var queue: [PlayerProfileField] = []
    public private(set) var inFlight: PlayerProfileField?
    public private(set) var status: Status = .idle
    public private(set) var rejected: [PlayerProfileField: String] = [:]

    public init(player: Player, showsName: Bool) {
        self.playerId = player.id
        self.isJunior = player.isJunior
        self.showsName = showsName
        self.committed = PlayerProfileValues(player: player)
    }

    public var isIdle: Bool { inFlight == nil && queue.isEmpty }

    public static func isRejection(_ error: APIError) -> Bool { error.code == "bad_request" && error.status == 400 }

    public mutating func request(_ field: PlayerProfileField) {
        if !queue.contains(field) { queue.append(field) }
    }

    public func unsaved(draft: PlayerProfileValues) -> [PlayerProfileField] {
        PlayerProfileField.allCases.filter { field in
            guard draft[field] != committed[field], rejected[field] != draft[field] else { return false }
            if field == .displayName { return showsName }
            if field == .birthDate { return isJunior }
            return true
        }
    }

    public mutating func edited() {
        if inFlight == nil { status = .idle }
    }

    public mutating func begin(draft: PlayerProfileValues) -> Write? {
        guard inFlight == nil else { return nil }
        while !queue.isEmpty {
            let field = queue.removeFirst()
            guard draft[field] != committed[field] else { continue }
            if field == .displayName && !showsName { continue }
            if field == .birthDate && !isJunior { continue }
            inFlight = field
            status = .saving
            rejected[field] = nil
            return Write(field: field, sent: draft[field], patch: PlayerProfilePatch(playerId: playerId, field: field, text: draft[field]))
        }
        if status == .saving { status = .idle }
        return nil
    }

    public mutating func succeeded(_ write: Write, authoritative: PlayerProfileValues, current: PlayerProfileValues) -> FieldUpdate? {
        guard inFlight == write.field else { return nil }
        inFlight = nil
        committed = authoritative
        rejected[write.field] = nil
        status = .saved
        guard current[write.field] == write.sent, authoritative[write.field] != current[write.field] else { return nil }
        return FieldUpdate(field: write.field, value: authoritative[write.field])
    }

    public mutating func failed(_ write: Write, error: APIError, current: PlayerProfileValues) -> FieldUpdate? {
        guard inFlight == write.field else { return nil }
        inFlight = nil
        status = .failed(error.message)
        if Self.isRejection(error) {
            rejected[write.field] = write.sent
            return nil
        }
        guard current[write.field] == write.sent, committed[write.field] != current[write.field] else { return nil }
        return FieldUpdate(field: write.field, value: committed[write.field])
    }

    public mutating func adopt(_ player: Player, current: PlayerProfileValues) -> [FieldUpdate] {
        let previous = committed
        let fresh = PlayerProfileValues(player: player)
        committed = fresh
        return PlayerProfileField.allCases.compactMap { field in
            guard current[field] == previous[field], fresh[field] != current[field], inFlight != field, !queue.contains(field) else { return nil }
            return FieldUpdate(field: field, value: fresh[field])
        }
    }
}
