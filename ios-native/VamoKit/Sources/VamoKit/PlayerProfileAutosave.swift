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

extension Call where Input == PlayerProfilePatch, Output == Player { public static var updatePlayer: Self { .init(.updatePlayer) } }

extension Call where Input == PlayerProfilePatch, Output == Player { public static var patchPlayer: Self { .init(.updatePlayer) } }

public struct PlayerProfileScope: Sendable, Equatable {
    public let userId: String?
    public let playerId: String
    public let signInGeneration: Int

    public init(userId: String?, playerId: String, signInGeneration: Int) {
        self.userId = userId
        self.playerId = playerId
        self.signInGeneration = signInGeneration
    }

    public static func live(userId: String?, playerId: String, signInGeneration: Int, confirmedGeneration: Int) -> PlayerProfileScope {
        PlayerProfileScope(userId: confirmedGeneration == signInGeneration ? userId : nil, playerId: playerId, signInGeneration: signInGeneration)
    }

    public func accepts(_ current: PlayerProfileScope, cancelled: Bool = false) -> Bool {
        !cancelled && userId != nil && userId == current.userId && playerId == current.playerId && signInGeneration == current.signInGeneration
    }
}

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

    public enum Failure: Equatable, Sendable {
        case discarded
        case kept
        case reverted(FieldUpdate?)
        case reconcile
    }

    public struct Reconciliation: Equatable, Sendable {
        public let update: FieldUpdate?
        public let landed: Bool?
    }

    public static let unconfirmedMessage = "Couldn’t confirm that change."
    public static let notAppliedMessage = "That change didn’t go through."

    public let scope: PlayerProfileScope
    public let playerId: String
    public let isJunior: Bool
    public let showsName: Bool
    public private(set) var committed: PlayerProfileValues
    public private(set) var queue: [PlayerProfileField] = []
    public private(set) var inFlight: PlayerProfileField?
    public private(set) var reconciling: Write?
    public private(set) var status: Status = .idle
    public private(set) var rejected: [PlayerProfileField: String] = [:]
    public private(set) var isStale = false

    public init(player: Player, showsName: Bool, scope: PlayerProfileScope) {
        self.scope = scope
        self.playerId = player.id
        self.isJunior = player.isJunior
        self.showsName = showsName
        self.committed = PlayerProfileValues(player: player)
    }

    public var isIdle: Bool { inFlight == nil && queue.isEmpty }

    public static func isRejection(_ error: APIError) -> Bool { error.isInvalidInput }

    private mutating func admits(_ current: PlayerProfileScope) -> Bool {
        if isStale { return false }
        if scope.accepts(current) { return true }
        retire()
        return false
    }

    private mutating func retire() {
        isStale = true
        queue = []
        inFlight = nil
        reconciling = nil
        rejected = [:]
        status = .idle
    }

    public mutating func scopeChanged(to current: PlayerProfileScope) {
        _ = admits(current)
    }

    public mutating func request(_ field: PlayerProfileField, current: PlayerProfileScope) {
        guard admits(current) else { return }
        if !queue.contains(field) { queue.append(field) }
    }

    public func unsaved(draft: PlayerProfileValues, scope current: PlayerProfileScope) -> [PlayerProfileField] {
        guard !isStale, scope.accepts(current) else { return [] }
        return PlayerProfileField.allCases.filter { field in
            guard draft[field] != committed[field], rejected[field] != draft[field] else { return false }
            if field == .displayName { return showsName }
            if field == .birthDate { return isJunior }
            return true
        }
    }

    public mutating func edited() {
        if inFlight == nil { status = .idle }
    }

    public mutating func begin(draft: PlayerProfileValues, current: PlayerProfileScope) -> Write? {
        guard admits(current), inFlight == nil else { return nil }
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

    public mutating func succeeded(_ write: Write, authoritative: PlayerProfileValues, current: PlayerProfileValues, scope now: PlayerProfileScope) -> FieldUpdate? {
        guard admits(now), inFlight == write.field else { return nil }
        inFlight = nil
        committed = authoritative
        rejected[write.field] = nil
        status = .saved
        guard current[write.field] == write.sent, authoritative[write.field] != current[write.field] else { return nil }
        return FieldUpdate(field: write.field, value: authoritative[write.field])
    }

    public mutating func notSent(_ write: Write, scope now: PlayerProfileScope) {
        guard admits(now), inFlight == write.field else { return }
        inFlight = nil
        status = .idle
    }

    public mutating func failed(_ write: Write, error: APIError, current: PlayerProfileValues, scope now: PlayerProfileScope) -> Failure {
        guard admits(now), inFlight == write.field else { return .discarded }
        if Self.isRejection(error) {
            inFlight = nil
            status = .failed(error.message)
            rejected[write.field] = write.sent
            return .kept
        }
        if error.mayHaveCommitted {
            reconciling = write
            return .reconcile
        }
        inFlight = nil
        status = .failed(error.message)
        guard current[write.field] == write.sent, committed[write.field] != current[write.field] else { return .reverted(nil) }
        return .reverted(FieldUpdate(field: write.field, value: committed[write.field]))
    }

    public mutating func reconciled(_ write: Write, authoritative: PlayerProfileValues?, current: PlayerProfileValues, scope now: PlayerProfileScope) -> Reconciliation {
        guard admits(now), inFlight == write.field, reconciling == write else { return Reconciliation(update: nil, landed: nil) }
        inFlight = nil
        reconciling = nil
        guard let authoritative else {
            status = .failed(Self.unconfirmedMessage)
            rejected[write.field] = write.sent
            return Reconciliation(update: nil, landed: nil)
        }
        committed = authoritative
        let landed = Self.matches(write.field, sent: write.sent, server: authoritative[write.field])
        status = landed ? .saved : .failed(Self.notAppliedMessage)
        guard current[write.field] == write.sent, authoritative[write.field] != current[write.field] else { return Reconciliation(update: nil, landed: landed) }
        return Reconciliation(update: FieldUpdate(field: write.field, value: authoritative[write.field]), landed: landed)
    }

    public mutating func adopt(_ player: Player, current: PlayerProfileValues, scope now: PlayerProfileScope) -> [FieldUpdate] {
        guard admits(now) else { return [] }
        let previous = committed
        let fresh = PlayerProfileValues(player: player)
        committed = fresh
        return PlayerProfileField.allCases.compactMap { field in
            guard current[field] == previous[field], fresh[field] != current[field], inFlight != field, !queue.contains(field) else { return nil }
            return FieldUpdate(field: field, value: fresh[field])
        }
    }

    private static func matches(_ field: PlayerProfileField, sent: String, server: String) -> Bool {
        let typed = sent.trimmingCharacters(in: .whitespaces)
        switch field {
        case .ntrp, .utrSingles, .utrDoubles, .wtn:
            if typed.isEmpty { return server.isEmpty }
            guard let a = Double(typed.replacingOccurrences(of: ",", with: ".")), let b = Double(server) else { return false }
            return a == b
        case .displayName, .birthDate, .gender, .utrProfileId, .tier:
            return typed == server.trimmingCharacters(in: .whitespaces)
        }
    }
}
