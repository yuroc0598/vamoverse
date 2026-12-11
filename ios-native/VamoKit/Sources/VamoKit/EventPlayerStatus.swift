import Foundation

public enum EventPlayerStatus: String, Sendable {
    case paid, unpaid, booked, waitlisted, invited

    public static func of(entry: RosterEntry, eventFree: Bool) -> EventPlayerStatus {
        if entry.status == "invited" { return .invited }
        if entry.status == "waitlisted" { return .waitlisted }
        if eventFree { return .booked }
        switch entry.paymentStatus {
        case "paid", "paid_external", "credit": return .paid
        default: return .unpaid
        }
    }

    public static func payerName(entry: RosterEntry) -> String {
        entry.contactName ?? entry.playerName
    }

    public static func firstName(_ name: String) -> String {
        name.trimmingCharacters(in: .whitespacesAndNewlines).split(separator: " ").first.map(String.init) ?? name
    }
}
