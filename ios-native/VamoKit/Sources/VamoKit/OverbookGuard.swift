import Foundation

public enum OverbookGuard {
    public static func notice(ticked: Int, spotsLeft: Int) -> String? {
        guard ticked > spotsLeft else { return nil }
        if spotsLeft <= 0 { return "It’s full, so there isn’t room for everyone you picked." }
        if spotsLeft == 1 { return "Only 1 spot left, so there isn’t room for everyone you picked." }
        return "Only \(spotsLeft) spots left, so there isn’t room for everyone you picked."
    }

    public static func alreadySignedUp(name: String) -> String {
        "\(name) is already signed up. Nothing was booked or charged."
    }
}
