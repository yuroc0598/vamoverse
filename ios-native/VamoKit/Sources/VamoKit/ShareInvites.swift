import Foundation

public struct ShareTextInviteInput: Encodable, Sendable, Equatable {
    public let phone: String
    public let requestId: String?

    public init(phone: String, requestId: String? = nil) {
        self.phone = phone
        self.requestId = requestId
    }
}

public struct ShareTextInviteSent: Decodable, Sendable, Equatable {
    public let shareTextId: String
    public let phoneText: String?
    public let texted: Int

    public init(shareTextId: String, phoneText: String?, texted: Int) {
        self.shareTextId = shareTextId
        self.phoneText = phoneText
        self.texted = texted
    }
}

public struct ShareTextInvite: Decodable, Sendable, Equatable, Identifiable {
    public let id: String
    public let name: String?
    public let phone: String?
    public let email: String?
    public let phoneText: String?
    public let sentAt: Date?
    public let status: String

    public var wasSent: Bool { status == "sent" }
    public var needsSending: Bool { sentAt == nil }

    public init(id: String, name: String? = nil, phone: String? = nil, email: String? = nil, phoneText: String?, sentAt: Date?, status: String) {
        self.id = id
        self.name = name
        self.phone = phone
        self.email = email
        self.phoneText = phoneText
        self.sentAt = sentAt
        self.status = status
    }
}

public struct ShareTextInviteList: Decodable, Sendable, Equatable {
    public let invites: [ShareTextInvite]

    public init(invites: [ShareTextInvite]) { self.invites = invites }
}

public struct ShareTextInviteIdInput: Encodable, Sendable, Equatable {
    public let inviteId: String
    public let requestId: String?

    public init(inviteId: String, requestId: String? = nil) {
        self.inviteId = inviteId
        self.requestId = requestId
    }
}

public struct ShareTextResent: Decodable, Sendable, Equatable {
    public let texted: Int

    public init(texted: Int) { self.texted = texted }
}

extension Call where Input == ShareTextInviteInput, Output == ShareTextInviteSent { public static var sendShareTextInvite: Self { .init(.sendShareText) } }
extension Call where Input == NoInput, Output == ShareTextInviteList { public static var listShareTextInvites: Self { .init(.listShareTexts) } }
extension Call where Input == ShareTextInviteIdInput, Output == ShareTextResent { public static var resendShareTextInvite: Self { .init(.resendShareText) } }
extension Call where Input == ShareTextInviteIdInput, Output == Ignored { public static var removeShareTextInvite: Self { .init(.removeShareText) } }

public enum ShareTextPhone {
    public static func normalized(_ text: String) -> String? {
        let digits = text.unicodeScalars.filter({ $0.value >= 48 && $0.value <= 57 }).map({ String($0) }).joined()
        let local: String
        if digits.count == 10 {
            local = digits
        } else if digits.count == 11 && digits.hasPrefix("1") {
            local = String(digits.dropFirst())
        } else {
            return nil
        }
        return local
    }
}

public enum ShareTextText {
    public static let notSentYet = "Not sent yet"
    public static let invalidPhone = "Check the number. It needs 10 digits."
    public static let sendFailed = "Couldn’t send the text. Try again."

    public static func isFieldError(_ error: APIError) -> Bool {
        error.reason == "invalid_phone" || error.code == "invalid_phone" || error.detail("field") == "phone"
    }

    public static func message(_ error: APIError) -> String {
        if isFieldError(error) { return invalidPhone }
        let words = error.plainMessage.trimmingCharacters(in: .whitespacesAndNewlines)
        if !words.isEmpty && (error.status == 409 || error.status == 403 || error.code == "conflict" || error.code == "forbidden") {
            return error.plainMessage
        }
        return sendFailed
    }
}
