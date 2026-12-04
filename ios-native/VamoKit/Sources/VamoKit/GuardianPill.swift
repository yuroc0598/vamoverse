import Foundation

public struct MineChild: Codable, Sendable, Equatable, Hashable {
    public let firstName: String

    public init(firstName: String) { self.firstName = firstName }
}

public struct MineChildField: Codable, Sendable, Equatable, Hashable {
    public let child: MineChild?

    public init(child: MineChild?) { self.child = child }

    public init(from decoder: Decoder) throws {
        child = try? MineChild(from: decoder)
    }

    public func encode(to encoder: Encoder) throws {
        var container = encoder.singleValueContainer()
        if let child { try container.encode(child) } else { try container.encodeNil() }
    }
}

public enum GuardianPill {
    public static func text(mine: String?, child: MineChild?) -> String? {
        guard mine == "booked", let name = child?.firstName.trimmingCharacters(in: .whitespacesAndNewlines), !name.isEmpty else { return nil }
        return "\(name) booked"
    }
}

extension SessionView {
    public var guardianPillText: String? { GuardianPill.text(mine: mine, child: mineChild?.child) }
}
