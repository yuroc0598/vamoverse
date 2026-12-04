import Foundation

public enum FindTypeLine {
    public static func session(kind: String, capacity: Int) -> String? {
        switch kind {
        case "private": "Private lesson · 1 player"
        case "hitting": "Paid hitting · 1 player"
        case "group": capacity >= 2 ? "Group lesson · \(capacity == 2 ? "2 players" : "up to \(capacity) players")" : "Group lesson"
        default: nil
        }
    }

    public static func event(kind: String, dayCount: Int) -> String? {
        switch kind {
        case "camp": dayCount >= 1 ? "Camp · \(dayCount == 1 ? "1 day" : "\(dayCount) days")" : "Camp"
        case "match": "Tournament"
        default: nil
        }
    }

    public static func eventDayCountText(kind: String, dayCount: Int, typeLine: String?) -> String? {
        guard dayCount > 1 else { return nil }
        if typeLine != nil && kind == "camp" { return nil }
        return "\(dayCount) days"
    }

    public static func eventKindLabelText(kind: String, label: String, typeLine: String?) -> String? {
        typeLine == nil ? label : nil
    }
}
