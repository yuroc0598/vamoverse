import Foundation

public enum MoneyNav {
    public static func showsPicker(isProvider: Bool, pays: Bool) -> Bool { isProvider && pays }
}
