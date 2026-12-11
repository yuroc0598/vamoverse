import Foundation

public enum DirectActionGate {
    public static func contextValid(userId: String?) -> Bool { userId.map { !$0.isEmpty } ?? false }
}
