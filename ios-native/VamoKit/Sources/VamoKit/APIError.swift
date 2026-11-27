import Foundation

public struct APIError: Error, Sendable, Equatable, LocalizedError {
    public let code: String
    public let message: String
    public let status: Int
    public let details: JSONValue?

    public init(code: String, message: String, status: Int, details: JSONValue? = nil) {
        self.code = code
        self.message = message
        self.status = status
        self.details = details
    }

    public var errorDescription: String? { message }

    public var isUnauthorized: Bool { status == 401 }

    public var reason: String? { detail("reason") }

    public func detail(_ key: String) -> String? {
        if case .string(let value)? = details?[key] { return value }
        return nil
    }

    public func detailNumber(_ key: String) -> Int? {
        if case .number(let value)? = details?[key] { return Int(value) }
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
