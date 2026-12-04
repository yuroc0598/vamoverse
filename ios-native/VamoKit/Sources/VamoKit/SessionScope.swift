import Foundation

public enum SessionScope {
    public static func key(userId: String, generation: Int) -> String { "\(userId)#\(generation)" }
}
