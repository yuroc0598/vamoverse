import Foundation

public enum PayWayCopy: Sendable {
    public static let cashAtCourt = "Cash at court"

    public static func label(_ method: String) -> String {
        if method == "cash" { return cashAtCourt }
        return Labels.shared.payMethod(method)
    }
}
