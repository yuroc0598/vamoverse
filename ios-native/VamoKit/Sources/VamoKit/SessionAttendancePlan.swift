import Foundation

public enum SessionAttendancePlan: Sendable {
    public static func writes(roster: [RosterEntry], present: Set<String>) -> [(bookingId: String, outcome: String)] {
        roster.compactMap { entry in
            guard entry.actions?.attendance ?? false else { return nil }
            let wanted = present.contains(entry.bookingId) ? "attended" : "no_show"
            guard entry.status != wanted else { return nil }
            return (entry.bookingId, wanted)
        }
    }

    public static func writesUngated(roster: [RosterEntry], present: Set<String>) -> [(bookingId: String, outcome: String)] {
        roster.compactMap { entry in
            let wanted = present.contains(entry.bookingId) ? "attended" : "no_show"
            guard entry.status != wanted else { return nil }
            return (entry.bookingId, wanted)
        }
    }

    public static func seated(_ roster: [RosterEntry]) -> [RosterEntry] {
        roster.filter { ["invited", "waitlisted", "withdrawn", "cancelled", "late_cancelled"].contains($0.status) == false }
    }

    public static func recorded(_ roster: [RosterEntry]) -> Bool {
        let players = seated(roster)
        return !players.isEmpty && players.allSatisfy { $0.status == "attended" || $0.status == "no_show" }
    }

    public static func came(_ roster: [RosterEntry]) -> Int {
        seated(roster).filter { $0.status == "attended" }.count
    }
}
