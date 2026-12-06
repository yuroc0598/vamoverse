import Foundation

public enum GroupRowStyle: Sendable, Equatable {
    case bubble
    case neutralLine

    public static func of(kind: String?) -> GroupRowStyle { kind == "system" ? .neutralLine : .bubble }
}
