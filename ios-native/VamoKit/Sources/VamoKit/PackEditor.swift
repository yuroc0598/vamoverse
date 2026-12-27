import Foundation

public enum PackKind: CaseIterable, Hashable, Sendable {
    case privateLesson, group, hitting

    public var label: String {
        switch self {
        case .privateLesson: "Private"
        case .group: "Group"
        case .hitting: "Paid hitting"
        }
    }

    public var apiKinds: [String] {
        switch self {
        case .privateLesson: ["private"]
        case .group: ["semi_private", "group"]
        case .hitting: ["hitting"]
        }
    }

    public var needsDuration: Bool { self != .group }
}

public enum PackKinds {
    public static let canonical = ["private", "semi_private", "group", "hitting"]

    public static func api(_ chips: Set<PackKind>) -> [String] {
        let wanted = Set(chips.flatMap(\.apiKinds))
        return canonical.filter(wanted.contains)
    }

    public static func chips(_ api: [String]) -> Set<PackKind> {
        var out = Set<PackKind>()
        for kind in api {
            switch kind {
            case "private": out.insert(.privateLesson)
            case "semi_private", "group": out.insert(.group)
            case "hitting": out.insert(.hitting)
            default: break
            }
        }
        return out
    }

    public static func needsDuration(_ chips: Set<PackKind>) -> Bool { chips.contains(where: \.needsDuration) }

    public static func words(_ api: [String]) -> String {
        var words: [String] = []
        if api.contains("private") { words.append("Private") }
        if api.contains("semi_private") { words.append("Group · 2 players") }
        if api.contains("group") { words.append("Group") }
        if api.contains("hitting") { words.append("Paid hitting") }
        return words.joined(separator: " · ")
    }
}

public enum PackProblem: Equatable, Sendable {
    case name, kinds, price

    public var message: String {
        switch self {
        case .name: "Enter a pack name."
        case .kinds: "Select at least one lesson type."
        case .price: "Enter a price greater than $0."
        }
    }
}

public enum PackIdentity {
    public static func newId(bytes: () -> [UInt8] = { (0..<16).map { _ in UInt8.random(in: 0...255) } }) -> String {
        "pkg_" + bytes().prefix(16).map { String(format: "%02x", $0) }.joined()
    }

    public static func isClientId(_ id: String) -> Bool {
        guard id.hasPrefix("pkg_") else { return false }
        let tail = id.dropFirst(4)
        return tail.utf8.count == 32 && tail.utf8.allSatisfy { ($0 >= 48 && $0 <= 57) || ($0 >= 97 && $0 <= 102) }
    }
}

public struct PackSaveInput: Encodable, Sendable, Equatable {
    public let id: String
    public let name: String
    public let credits: Int
    public let priceCents: Int
    public let validDays: Int?
    public let durationMinutes: Int?
    public let kinds: [String]
    public let active: Bool

    private enum Keys: String, CodingKey { case id, name, credits, priceCents, validDays, durationMinutes, kinds, active }

    public init(id: String, name: String, credits: Int, priceCents: Int, validDays: Int?, durationMinutes: Int?, kinds: [String], active: Bool) {
        self.id = id
        self.name = name
        self.credits = credits
        self.priceCents = priceCents
        self.validDays = validDays
        self.durationMinutes = durationMinutes
        self.kinds = kinds
        self.active = active
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: Keys.self)
        try c.encode(id, forKey: .id)
        try c.encode(name, forKey: .name)
        try c.encode(credits, forKey: .credits)
        try c.encode(priceCents, forKey: .priceCents)
        if let validDays { try c.encode(validDays, forKey: .validDays) } else { try c.encodeNil(forKey: .validDays) }
        try c.encodeIfPresent(durationMinutes, forKey: .durationMinutes)
        try c.encode(kinds, forKey: .kinds)
        try c.encode(active, forKey: .active)
    }
}


public struct PackCreateInput: Encodable, Sendable, Equatable {
    public let name: String
    public let credits: Int
    public let priceCents: Int
    public let validDays: Int?
    public let durationMinutes: Int?
    public let kinds: [String]
    public let active: Bool

    public init(_ save: PackSaveInput) {
        self.name = save.name
        self.credits = save.credits
        self.priceCents = save.priceCents
        self.validDays = save.validDays
        self.durationMinutes = save.durationMinutes
        self.kinds = save.kinds
        self.active = save.active
    }

    private enum Keys: String, CodingKey { case name, credits, priceCents, validDays, durationMinutes, kinds, active }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: Keys.self)
        try c.encode(name, forKey: .name)
        try c.encode(credits, forKey: .credits)
        try c.encode(priceCents, forKey: .priceCents)
        if let validDays { try c.encode(validDays, forKey: .validDays) } else { try c.encodeNil(forKey: .validDays) }
        if let durationMinutes { try c.encode(durationMinutes, forKey: .durationMinutes) } else { try c.encodeNil(forKey: .durationMinutes) }
        try c.encode(kinds, forKey: .kinds)
        try c.encode(active, forKey: .active)
    }
}

public struct PackChangeInput: Encodable, Sendable, Equatable {
    public let packageId: String
    public let name: String
    public let credits: Int
    public let priceCents: Int
    public let validDays: Int?
    public let durationMinutes: Int?
    public let kinds: [String]
    public let active: Bool

    public init(_ save: PackSaveInput) {
        self.packageId = save.id
        self.name = save.name
        self.credits = save.credits
        self.priceCents = save.priceCents
        self.validDays = save.validDays
        self.durationMinutes = save.durationMinutes
        self.kinds = save.kinds
        self.active = save.active
    }

    private enum Keys: String, CodingKey { case packageId, name, credits, priceCents, validDays, durationMinutes, kinds, active }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: Keys.self)
        try c.encode(packageId, forKey: .packageId)
        try c.encode(name, forKey: .name)
        try c.encode(credits, forKey: .credits)
        try c.encode(priceCents, forKey: .priceCents)
        if let validDays { try c.encode(validDays, forKey: .validDays) } else { try c.encodeNil(forKey: .validDays) }
        if let durationMinutes { try c.encode(durationMinutes, forKey: .durationMinutes) } else { try c.encodeNil(forKey: .durationMinutes) }
        try c.encode(kinds, forKey: .kinds)
        try c.encode(active, forKey: .active)
    }
}
extension Call where Input == PackCreateInput, Output == OwnPackage { public static var addPackage: Self { .init(.addPackage) } }
extension Call where Input == PackChangeInput, Output == OwnPackage { public static var changePackage: Self { .init(.changePackage) } }

public struct PackDraft: Equatable, Sendable {
    public static let defaultName = "10 private lessons"
    public static let lengthChoices = [60, 90, 120]
    public static let validityChoices: [(label: String, days: Int?)] = [("3 months", 90), ("6 months", 180), ("12 months", 365), ("No expiry", nil)]
    public static let maxLessons = 99

    public var id: String
    public var isNew: Bool
    public var name: String
    public var kinds: Set<PackKind>
    public var lengthMinutes: Int
    public var lessons: Int
    public var priceText: String
    public var validDays: Int?
    public var active: Bool

    public init(id: String, isNew: Bool, name: String, kinds: Set<PackKind>, lengthMinutes: Int, lessons: Int, priceText: String, validDays: Int?, active: Bool) {
        self.id = id
        self.isNew = isNew
        self.name = name
        self.kinds = kinds
        self.lengthMinutes = lengthMinutes
        self.lessons = lessons
        self.priceText = priceText
        self.validDays = validDays
        self.active = active
    }

    public static func fresh(id: String = PackIdentity.newId(), hittingOnly: Bool = false) -> PackDraft {
        PackDraft(id: id, isNew: true, name: defaultName, kinds: [hittingOnly ? .hitting : .privateLesson], lengthMinutes: 60, lessons: 10, priceText: "", validDays: 180, active: true)
    }

    public init(_ pack: OwnPackage) {
        self.init(id: pack.id, isNew: false, name: pack.name, kinds: PackKinds.chips(pack.kinds), lengthMinutes: pack.durationMinutes ?? 60, lessons: min(max(pack.credits, 1), Self.maxLessons),
                  priceText: PackPrice.text(cents: pack.priceCents), validDays: pack.validDays, active: pack.active)
    }

    public var lengthOptions: [Int] { Self.lengthChoices.contains(lengthMinutes) ? Self.lengthChoices : (Self.lengthChoices + [lengthMinutes]).sorted() }

    public var validityOptions: [(label: String, days: Int?)] {
        Self.validityChoices.contains(where: { $0.days == validDays }) ? Self.validityChoices : Self.validityChoices + [("\(validDays ?? 0) days", validDays)]
    }

    public var priceCents: Int? { PackPrice.cents(priceText) }

    public var problem: PackProblem? {
        if name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { return .name }
        if kinds.isEmpty { return .kinds }
        guard let cents = priceCents, cents > 0 else { return .price }
        return nil
    }

    public mutating func toggle(_ kind: PackKind) {
        if kinds.contains(kind) { kinds.remove(kind) } else { kinds.insert(kind) }
    }

    public mutating func setLessons(_ value: Int) { lessons = min(max(value, 1), Self.maxLessons) }

    public func input() -> PackSaveInput? {
        guard problem == nil, let cents = priceCents else { return nil }
        return PackSaveInput(id: id, name: name.trimmingCharacters(in: .whitespacesAndNewlines), credits: lessons, priceCents: cents, validDays: validDays,
                             durationMinutes: PackKinds.needsDuration(kinds) ? lengthMinutes : nil, kinds: PackKinds.api(kinds), active: active)
    }

    public func hidden() -> PackDraft {
        var next = self
        next.active = false
        return next
    }

    public var unit: String { kinds == [.hitting] ? "session" : "lesson" }

    public var priceLabel: String {
        let noun = lessons == 1 ? unit : unit + "s"
        return "Total price for \(lessons) \(noun)"
    }

    public var countLabel: String { "Number of \(unit)s" }

    public var perLessonHint: String {
        guard let cents = priceCents, cents > 0, lessons > 0 else { return "Price per \(unit) appears here." }
        let each = Int((Double(cents) / Double(lessons)).rounded())
        return "\(VamoFormat.money(each)) per \(unit)"
    }
}

public enum PackPrice {
    public static func cents(_ text: String) -> Int? { MoneyParse.cents(text) }

    public static func text(cents: Int) -> String {
        let whole = cents / 100, rest = cents % 100
        return rest == 0 ? "\(whole)" : "\(whole).\(rest < 10 ? "0" : "")\(rest)"
    }
}

public struct PackSaveQueue: Equatable, Sendable {
    public private(set) var inFlight = false
    public private(set) var dirty = false

    public init() {}

    public mutating func requested() -> Bool {
        if inFlight { dirty = true; return false }
        inFlight = true
        dirty = false
        return true
    }

    public mutating func finished() -> Bool {
        guard dirty else { inFlight = false; return false }
        dirty = false
        return true
    }
}

public enum PackText {
    public static let heading = "Packs"
    public static let newPack = "New pack"
    public static let active = "Active"
    public static let hidden = "Hidden"
    public static let autosaves = "Changes save automatically."
    public static let needsPrice = "Add a price to save this pack."
    public static let saved = "Saved"
    public static let hideAction = "Hide pack"
    public static let hideTitle = "Hide pack?"
    public static let hideBody = "Existing buyers keep their credits. This pack will be removed from your profile and will no longer be available to buy."
    public static let hideConfirm = "Hide pack"
    public static let hiddenToast = "Pack hidden"
    public static let deleteAction = "Delete pack"
    public static let deleteTitle = "Delete pack?"
    public static let deleteBody = "Existing buyers keep their credits. This pack will no longer be available to buy."
    public static let deleteConfirm = "Delete"
    public static let deletedToast = "Pack deleted"
    public static let cancel = "Cancel"
    public static let showOnProfile = "Show on your profile"

    public static func state(active isActive: Bool) -> String { isActive ? active : hidden }

    public static func validity(days: Int?) -> String {
        guard let days else { return "No expiry" }
        switch days {
        case 90: return "Valid 3 months"
        case 180: return "Valid 6 months"
        case 365: return "Valid 12 months"
        default: return "Valid \(days) days"
        }
    }

    public static func useWithin(days: Int?) -> String? {
        guard let days else { return nil }
        switch days {
        case 90: return "use within 3 months"
        case 180: return "use within 6 months"
        case 365: return "use within 12 months"
        default: return "use within \(days) days"
        }
    }

    public static func useByLine(kinds: [String], minutes: Int?, validDays: Int?, zone: String, now: Date = Business.now()) -> String {
        var head: [String] = []
        let types = PackKind.allCases.filter(PackKinds.chips(kinds).contains).map(\.label).joined(separator: "/")
        if !types.isEmpty { head.append(types) }
        if let minutes { head.append("\(minutes) min each") }
        if let days = validDays {
            var calendar = Calendar(identifier: .gregorian)
            calendar.timeZone = TimeZone(identifier: zone) ?? TimeZone.current
            let end = calendar.date(byAdding: .day, value: days, to: now) ?? now
            let stamp = VamoFormat.monthDay(end, timeZone: zone)
            if calendar.component(.year, from: end) == calendar.component(.year, from: now) {
                head.append("Use by \(stamp).")
            } else {
                head.append("Use by \(stamp), \(calendar.component(.year, from: end)).")
            }
        } else {
            head.append("No expiry.")
        }
        return head.joined(separator: " · ")
    }

    private static func terms(minutes: Int?, cents: Int, days: Int?) -> String {
        [minutes.map { "\($0) min" }, VamoFormat.money(cents), validity(days: days)].compactMap { $0 }.joined(separator: " · ")
    }

    private static func summary(credits: Int, kinds: [String]) -> String {
        let chips = PackKinds.chips(kinds)
        let unit = chips == [.hitting] ? "sessions" : "lessons"
        let types = PackKind.allCases.filter(chips.contains).map(\.label).joined(separator: " · ")
        return types.isEmpty ? "\(credits) \(unit)" : "\(credits) \(unit) · \(types)"
    }

    public static func terms(_ pack: OwnPackage) -> String { terms(minutes: pack.durationMinutes, cents: pack.priceCents, days: pack.validDays) }

    public static func summary(_ pack: OwnPackage) -> String { summary(credits: pack.credits, kinds: pack.kinds) }

    public static func publicTerms(_ pack: CreditPackage) -> String {
        [pack.durationMinutes.map { "\($0) min" }, useWithin(days: pack.validDays), perLesson(priceCents: pack.priceCents, credits: pack.credits, kinds: pack.kinds)]
            .compactMap { $0 }.joined(separator: " · ")
    }

    public static func perLesson(priceCents: Int, credits: Int, kinds: [String]) -> String? {
        guard credits > 0 else { return nil }
        let each = Int((Double(priceCents) / Double(credits)).rounded())
        let unit = PackKinds.chips(kinds) == [.hitting] ? "session" : "lesson"
        return "\(VamoFormat.money(each)) a \(unit)"
    }

    public static func publicSummary(_ pack: CreditPackage) -> String { summary(credits: pack.credits, kinds: pack.kinds) }

    public static func publicSummary(_ pack: PackageQuote.Package) -> String { summary(credits: pack.credits, kinds: pack.kinds) }

    public static func status(isNew: Bool, savedOnce: Bool, notice: String?) -> String {
        notice ?? ((!isNew || savedOnce) ? autosaves : needsPrice)
    }
}
