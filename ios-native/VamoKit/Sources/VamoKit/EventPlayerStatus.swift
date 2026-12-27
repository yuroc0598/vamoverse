import Foundation

public enum EventPlayerStatus: String, Sendable {
    case paid, unpaid, booked, waitlisted, offered, requested, reported, invited

    public static func of(entry: RosterEntry, eventFree: Bool) -> EventPlayerStatus {
        if entry.status == "invited" { return .invited }
        if entry.status == "waitlisted" { return .waitlisted }
        if entry.status == "offered" { return .offered }
        if entry.status == "requested" { return .requested }
        if entry.paid == "reported" || entry.sentClaim != nil { return .reported }
        if eventFree { return .booked }
        switch entry.paymentStatus {
        case "paid", "paid_external", "credit": return .paid
        default: return .unpaid
        }
    }

    public static func payerName(entry: RosterEntry) -> String {
        entry.contactName ?? entry.playerName
    }

    public static func reasonReader(entry: RosterEntry) -> String {
        let name = (entry.junior ? entry.contactName : entry.playerName) ?? ""
        let first = firstName(name).trimmingCharacters(in: .whitespacesAndNewlines)
        return first.isEmpty ? (entry.junior ? "The family" : "The player") : first
    }

    public static func firstName(_ name: String) -> String {
        name.trimmingCharacters(in: .whitespacesAndNewlines).split(separator: " ").first.map(String.init) ?? name
    }
}
