import Foundation

public enum CoachAddLink {
    public static func route(_ key: String, date: String?, time: String?) -> AppLink? {
        switch key {
        case "lesson": .newLesson(date: date, time: time)
        case "group": .newOffering(kind: "group", date: date, time: time)
        case "hitting": .newOffering(kind: "hitting", date: date, time: time)
        case "camp": .newEvent(kind: "camp", date: date)
        case "tournament": .newEvent(kind: "match", date: date)
        default: nil
        }
    }
}
