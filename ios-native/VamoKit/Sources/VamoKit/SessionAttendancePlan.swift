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
}
