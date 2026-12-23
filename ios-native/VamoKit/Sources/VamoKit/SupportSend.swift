import Foundation

public struct SupportSendInput: Encodable, Sendable, Equatable {
    public let message: String

    public init(message: String) {
        self.message = message
    }
}

public struct SupportSent: Decodable, Sendable, Equatable {
    public let id: String
}

extension Call where Input == SupportSendInput, Output == SupportSent { public static var sendSupportMessage: Self { .init(.sendSupportMessage) } }

public enum ContactUsCopy {
    public static let rowTitle = "Contact us"
    public static let title = "Send a message"
    public static let fieldLabel = "Message"
    public static let placeholder = "How can we help?"
    public static let send = "Send"
    public static let sent = "Message sent"
    public static let limit = 2000

    public static func clamped(_ text: String) -> String {
        guard text.utf16.count > limit else { return text }
        var out = ""
        var used = 0
        for character in text {
            let width = String(character).utf16.count
            if used + width > limit { break }
            out.append(character)
            used += width
        }
        return out
    }

    public static func prepared(_ text: String) -> String? {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        return trimmed.isEmpty || trimmed.utf16.count > limit ? nil : trimmed
    }
}
