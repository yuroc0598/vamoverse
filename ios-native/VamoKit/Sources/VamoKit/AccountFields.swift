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

    public static func name(_ draft: String, saved: String) -> AccountFieldCheck<String> {
        let clean = draft.trimmingCharacters(in: .whitespacesAndNewlines)
        if clean == saved { return .unchanged }
        if clean.isEmpty { return .invalid(nameRequired) }
        if clean.count > 80 { return .invalid(nameTooLong) }
        return .save(clean)
    }

    public static func username(_ draft: String, saved: String) -> AccountFieldCheck<String> {
        let trimmed = draft.trimmingCharacters(in: .whitespacesAndNewlines)
        let clean = (trimmed.hasPrefix("@") ? String(trimmed.dropFirst()) : trimmed).lowercased()
        if clean == saved.lowercased() { return .unchanged }
        guard (3...20).contains(clean.count),
              clean.allSatisfy({ $0.isASCII && ($0.isLetter || $0.isNumber || $0 == "." || $0 == "_") }) else { return .invalid(usernameRule) }
        return .save(clean)
    }

    public static func email(_ draft: String, saved: String?) -> AccountFieldCheck<AccountUpdateInput.EmailChange> {
        let clean = draft.trimmingCharacters(in: .whitespacesAndNewlines)
        if clean == (saved ?? "") { return .unchanged }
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
