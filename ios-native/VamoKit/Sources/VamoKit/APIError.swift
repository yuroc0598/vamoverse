import Foundation

public struct APIError: Error, Sendable, Equatable, LocalizedError {
    public let code: String
    public let message: String
    public let status: Int
    public let details: JSONValue?
    public let person: Int?

    public init(code: String, message: String, status: Int, details: JSONValue? = nil, person: Int? = nil) {
        self.code = code
        self.message = message
        self.status = status
        self.details = details
        self.person = person
    }

    public func stamped(_ person: Int?) -> APIError {
        APIError(code: code, message: message, status: status, details: details, person: person)
    }

    public var errorDescription: String? { message }

    public var isUnauthorized: Bool { status == 401 }

    public var isInvalidInput: Bool { (status == 400 && code == "bad_request") || (status == 422 && code == "invalid_input") }

    public static let superseded = APIError(code: "superseded", message: "That refresh was replaced by a newer one.", status: 0)

    public var isSuperseded: Bool { code == "superseded" }

    public var reason: String? { detail("reason") }

    public var isUnsure: Bool { reason == "outcome_unknown" || reason == "key_reused" }

    public var plainMessage: String {
        guard let field = detail("field"), !field.isEmpty, message.hasPrefix("\(field): ") else { return message }
        return String(message.dropFirst(field.count + 2))
    }

    public func detail(_ key: String) -> String? {
        if case .string(let value)? = details?[key] { return value }
        return nil
    }

    public func choice(_ key: String) -> String? {
        guard case .object(let choices)? = details?["choices"] else { return nil }
        switch choices[key] {
        case .string(let text)?: return text
        case .object(let object)?: if case .string(let text)? = object["label"] { return text }; return nil
        default: return nil
        }
    }

    public var overlapChoices: OverlapChoices? {
        guard case .object(let choices)? = details?["choices"] else { return nil }
        func label(_ value: JSONValue?) -> String? {
            switch value {
            case .string(let text)?: return text
            case .object(let object)?: if case .string(let text)? = object["label"] { return text }; return nil
            default: return nil
            }
        }
        guard let keep = label(choices["keep"]) else { return nil }
        return OverlapChoices(remove: label(choices["remove"]), keep: keep, cancel: label(choices["cancel"]) ?? "Cancel")
    }

    public func detailNumber(_ key: String) -> Int? {
        if case .number(let value)? = details?[key] { return Int(value) }
        return nil
    }

    public func detailStrings(_ key: String) -> [String]? {
        guard case .array(let items)? = details?[key] else { return nil }
        return items.compactMap { if case .string(let text) = $0 { return text }; return nil }
    }

    public func detailBool(_ key: String) -> Bool? {
        if case .bool(let value)? = details?[key] { return value }
        return nil
    }

    static let fallbackMessage = "Something went wrong."

    static func network(_ error: Error) -> APIError {
        let message = (error as? URLError)?.localizedDescription ?? error.localizedDescription
        return APIError(code: "network", message: message, status: 0)
    }

    static func decoding(_ command: String, _ error: Error, status: Int) -> APIError {
        APIError(code: "decoding", message: fallbackMessage, status: status, details: .string("\(command): \(error)"))
    }
}

public struct OverlapChoices: Sendable, Equatable {
    public let remove: String?
    public let keep: String
    public let cancel: String
}
