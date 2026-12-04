import Foundation

public enum BookingOutcome: Sendable, Equatable {
    case confirmed, waitlisted, offered
}

public struct LetInOutcome: Sendable, Equatable, Decodable {
    public let outcome: BookingOutcome?
    public let whenText: String?
    private let confirmedLine: String?

    public init(output: JSONValue?) {
        guard case .object(let fields)? = output else {
            outcome = nil
            whenText = nil
            confirmedLine = nil
            return
        }
        switch fields["outcome"] {
        case .string("confirmed")?: outcome = .confirmed
        case .string("waitlisted")?: outcome = .waitlisted
        case .string("offered")?: outcome = .offered
        default: outcome = nil
        }
        if case .string(let text)? = fields["whenText"] { whenText = text } else { whenText = nil }
        if case .string(let line)? = fields["confirmedLine"] { confirmedLine = line } else { confirmedLine = nil }
    }

    public init(from decoder: Decoder) throws {
        self.init(output: try JSONValue(from: decoder))
    }

    public var confirmation: String? {
        guard outcome == .confirmed, let line = confirmedLine, !line.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return nil }
        return line
    }
}

public struct LetInFeedback: Sendable, Equatable {
    public private(set) var lines: [String: String] = [:]

    public init() {}

    @discardableResult
    public mutating func record(rowKey: String, output: JSONValue?) -> LetInOutcome {
        let result = LetInOutcome(output: output)
        if let line = result.confirmation { lines[rowKey] = line }
        return result
    }

    public func confirmation(for rowKey: String) -> String? { lines[rowKey] }

    public mutating func clear() { lines = [:] }
}
