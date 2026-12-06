import Foundation

public enum AccountFieldCheck<Value: Equatable & Sendable>: Equatable, Sendable {
    case unchanged
    case invalid(String)
    case save(Value)
}

public enum AccountFields {
    public static let nameRequired = "Enter a name."
    public static let nameTooLong = "Use 80 characters or fewer."
    public static let usernameRule = "Use 3 to 20 letters, numbers, dots or underscores."
    public static let emailRule = "Enter a valid email."
    public static let emailForNotifications = "Add an email in Profile to get emails."
    public static let cityTooLong = "Use 80 characters or fewer."
    public static let notConfirmed = "I couldn’t confirm that change."
    public static let notSaved = "That change didn’t go through."

    public static func normalizedName(_ text: String) -> String { text.trimmingCharacters(in: .whitespacesAndNewlines) }
    public static func normalizedCity(_ text: String) -> String { text.trimmingCharacters(in: .whitespacesAndNewlines) }
    public static func normalizedEmail(_ text: String) -> String { text.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() }
    public static func normalizedUsername(_ text: String) -> String {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        return (trimmed.hasPrefix("@") ? String(trimmed.dropFirst()) : trimmed).lowercased()
    }

    public static func outcomeUncertain(_ error: APIError) -> Bool { error.mayHaveCommitted }

    public static func city(_ draft: String, saved: String?) -> AccountFieldCheck<AccountPatchInput.CityChange> {
        let clean = normalizedCity(draft)
        if clean == (saved ?? "") { return .unchanged }
        if clean.isEmpty { return .save(.clear) }
        guard clean.count <= 80 else { return .invalid(cityTooLong) }
        return .save(.set(clean))
    }

    public static func name(_ draft: String, saved: String) -> AccountFieldCheck<String> {
        let clean = draft.trimmingCharacters(in: .whitespacesAndNewlines)
        if clean == saved { return .unchanged }
        if clean.isEmpty { return .invalid(nameRequired) }
        if clean.count > 80 { return .invalid(nameTooLong) }
        return .save(clean)
    }

    public static func username(_ draft: String, saved: String) -> AccountFieldCheck<String> {
        let clean = normalizedUsername(draft)
        if clean == saved.lowercased() { return .unchanged }
        guard (3...20).contains(clean.count),
              clean.allSatisfy({ $0.isASCII && ($0.isLetter || $0.isNumber || $0 == "." || $0 == "_") }) else { return .invalid(usernameRule) }
        return .save(clean)
    }

    public static func email(_ draft: String, saved: String?) -> AccountFieldCheck<AccountUpdateInput.EmailChange> {
        let clean = normalizedEmail(draft)
        if clean == normalizedEmail(saved ?? "") { return .unchanged }
        if clean.isEmpty { return .save(.clear) }
        guard clean.count <= 200, isEmail(clean) else { return .invalid(emailRule) }
        return .save(.set(clean))
    }

    static func isEmail(_ text: String) -> Bool {
        guard !text.contains(where: { $0.isWhitespace }) else { return false }
        let parts = text.split(separator: "@", omittingEmptySubsequences: false)
        guard parts.count == 2, !parts[0].isEmpty, !parts[1].isEmpty else { return false }
        let labels = parts[1].split(separator: ".", omittingEmptySubsequences: false)
        return labels.count >= 2 && labels.allSatisfy { !$0.isEmpty }
    }

    public static func notificationPatch(email: Bool? = nil, sms: Bool? = nil, push: Bool? = nil) -> AccountPatchInput {
        AccountPatchInput(notifyEmail: email, notifySms: sms, notifyPush: push)
    }

    public static func emailClearPatch(notifyEmail: Bool) -> AccountPatchInput {
        AccountPatchInput(notifyEmail: notifyEmail ? false : nil, email: .clear)
    }
}

public struct TextAutosave: Equatable, Sendable {
    public struct Send: Equatable, Sendable {
        public let token: Int
        public let value: String
    }

    public private(set) var saved: String
    public private(set) var submitted: String?
    public private(set) var unconfirmed: String?
    private var issued = 0
    private var active: Int?

    public init(saved: String) { self.saved = saved }

    public var isWriting: Bool { active != nil }

    public mutating func begin(_ value: String) -> Send? {
        guard active == nil, value != saved, value != unconfirmed else { return nil }
        issued += 1
        active = issued
        submitted = value
        return Send(token: issued, value: value)
    }

    @discardableResult
    public mutating func acknowledge(_ token: Int, canonical: String) -> Bool {
        guard token == active else { return false }
        saved = canonical
        submitted = nil
        unconfirmed = nil
        active = nil
        return true
    }

    @discardableResult
    public mutating func reject(_ token: Int) -> Bool {
        guard token == active else { return false }
        submitted = nil
        active = nil
        return true
    }

    @discardableResult
    public mutating func leaveUnconfirmed(_ token: Int) -> Bool {
        guard token == active else { return false }
        unconfirmed = submitted
        submitted = nil
        active = nil
        return true
    }

    @discardableResult
    public mutating func adopt(_ canonical: String) -> SaveResolution {
        guard active == nil else { return .none }
        let guessed = unconfirmed
        saved = canonical
        unconfirmed = nil
        guard let guessed else { return .none }
        return guessed == canonical ? .confirmed : .rejected
    }
}

public struct TextReadEffect: Equatable, Sendable {
    public enum Note: Equatable, Sendable {
        case keep
        case clear
        case saved
        case notSaved
    }

    public let replaceDraft: String?
    public let note: Note
}

extension TextAutosave {
    /// Applies one authoritative read of this field. A read that is not allowed (older than a settled write, or than an applied read) changes nothing.
    public mutating func apply(read canonical: String, draft: String, allowed: Bool) -> TextReadEffect {
        guard allowed, !isWriting else { return TextReadEffect(replaceDraft: nil, note: .keep) }
        let before = saved
        let atSaved = draft == before
        let atGuess = unconfirmed != nil && draft == unconfirmed
        switch adopt(canonical) {
        case .confirmed:
            return atGuess ? TextReadEffect(replaceDraft: canonical, note: .saved) : TextReadEffect(replaceDraft: nil, note: .clear)
        case .rejected:
            return atGuess ? TextReadEffect(replaceDraft: canonical, note: .notSaved) : TextReadEffect(replaceDraft: nil, note: .clear)
        case .none:
            return TextReadEffect(replaceDraft: atSaved && canonical != before ? canonical : nil, note: .keep)
        }
    }
}
