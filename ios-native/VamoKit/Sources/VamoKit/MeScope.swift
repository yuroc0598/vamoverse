import Foundation

public enum MeScope {
    public static func key(userId: String, generation: Int) -> String { "\(userId)#\(generation)" }
}
