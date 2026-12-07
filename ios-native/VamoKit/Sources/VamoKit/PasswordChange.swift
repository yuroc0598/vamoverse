import Foundation

public enum PasswordChange {
    public enum Failure: Equatable, Sendable {
        case currentRequired
        case weak
        case mismatch
    }

    public static let minimumLength = 8
    public static let mismatchMessage = "The passwords don’t match."

    public static func failure(current: String, new: String, confirm: String, hasPassword: Bool) -> Failure? {
        if hasPassword && current.isEmpty { return .currentRequired }
        if new.count < minimumLength { return .weak }
        if new != confirm { return .mismatch }
        return nil
    }

    public static func canSubmit(current: String, new: String, confirm: String, hasPassword: Bool, busy: Bool) -> Bool {
        !busy && (!hasPassword || !current.isEmpty) && !new.isEmpty && !confirm.isEmpty
    }

    public static func input(current: String, new: String, hasPassword: Bool) -> SetPasswordInput {
        SetPasswordInput(password: new, currentPassword: hasPassword ? current : nil)
    }
}
