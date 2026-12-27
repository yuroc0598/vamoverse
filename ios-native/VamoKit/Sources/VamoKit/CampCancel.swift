import Foundation

public struct CampCancelLine: Decodable, Sendable, Equatable {
    public let way: String
    public let method: String?
    public let amountCents: Int
    public let priceCents: Int?
    public let cardFeeCents: Int?
    public let lessons: Int?
}

public struct CampCancelFamily: Decodable, Sendable, Equatable {
    public let name: String
    public let lines: [CampCancelLine]
}

public struct CampCancelSession: Decodable, Sendable, Equatable {
    public let id: String
    public let title: String
    public let startsAt: Date
}

public struct CampCancelReported: Decodable, Sendable, Equatable {
    public let name: String
    public let amountCents: Int
}

public struct CampCancelTold: Decodable, Sendable, Equatable {
    public let count: Int
    public let unit: String
    public let names: [String]
}

public struct CampCancelQuestion: Decodable, Sendable, Equatable, Identifiable {
    public var id: String { version }
    public let version: String
    public let reasonNeeded: Bool
    public let empty: Bool
    public let sessions: [CampCancelSession]
    public let told: CampCancelTold
    public let waitlistCount: Int
    public let invitesClose: Int
    public let invitesStay: Int
    public let cardCents: Int
    public let coachCents: Int
    public let reportedPayments: [CampCancelReported]
    public let families: [CampCancelFamily]
}

public struct CampCancelPreview: Decodable, Sendable, Equatable {
    public let summary: String
    public let question: CampCancelQuestion?
}

public enum CampCancelReason: String, Sendable, CaseIterable {
    case court, weather, sick, injury, work, other

    public static let noteLabel = "Add a note (optional)"
    public static let required = "Choose a reason first."
    public static let tooLong = "Keep the reason and note shorter."

    public var label: String {
        switch self {
        case .court: return "Court availability"
        case .weather: return "Weather"
        case .sick: return "Sick"
        case .injury: return "Injury"
        case .work: return "Work or school"
        case .other: return "Other"
        }
    }

    public var key: String {
        switch self {
        case .court: return "court_availability"
        case .weather: return "weather"
        case .sick: return "sick"
        case .injury: return "injury"
        case .work: return "work_school"
        case .other: return "other"
        }
    }

    public static func error(value: CampCancelReason?, note: String, maxLength: Int = 300) -> String? {
        guard let value else { return required }
        let clean = note.trimmingCharacters(in: .whitespacesAndNewlines)
        let text = clean.isEmpty ? value.label : "\(value.label) — \(clean)"
        return text.count > maxLength ? tooLong : nil
    }
}

public enum CampCancelModel: Sendable {
    public struct Family: Sendable, Equatable {
        public let name: String
        public let lines: [String]
    }

    public struct Model: Sendable, Equatable {
        public let title: String
        public let what: String
        public let told: String
        public let extra: [String]
        public let cardLine: String?
        public let coachLine: String?
        public let familiesTitle: String
        public let families: [Family]
        public let familiesOpen: Bool
        public let empty: Bool
        public let reasonSees: String
        public let redLabel: String
        public let keepLabel = "Keep events"
    }

    public static func dayLabel(startsAt: Date?, timeZone: String) -> String {
        guard let startsAt else { return "" }
        return VamoFormat.date(startsAt, timeZone: timeZone)
    }

    public static func dayButtonLabel(startsAt: Date, timeZone: String) -> String {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: timeZone) ?? TimeZone(identifier: "America/Los_Angeles")!
        let parts = calendar.dateComponents([.weekday, .day], from: startsAt)
        let weekdays = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]
        return "\(weekdays[(parts.weekday ?? 1) - 1]) \(parts.day ?? 0)"
    }

    public static func joinNames(_ names: [String]) -> String {
        if names.count <= 2 { return names.joined(separator: " and ") }
        return "\(names.dropLast().joined(separator: ", ")) and \(names.last ?? "")"
    }

    public static func refundLine(way: String, method: String?, cents: Int, lessons: Int?) -> String {
        switch way {
        case "card": return "\(VamoFormat.money(cents)) goes back to the card."
        case "direct":
            if method == "venmo" || method == "zelle" {
                let capped = method == "venmo" ? "Venmo" : "Zelle"
                return "I send \(VamoFormat.money(cents)) back by \(capped)."
            }
            return "I send \(VamoFormat.money(cents)) back in cash."
        case "open": return "\(VamoFormat.money(cents)) comes off the open bill."
        case "card_later": return "The card isn't charged."
        case "prepaid":
            let count = lessons ?? 1
            return count == 1 ? "1 prepaid lesson goes back." : "\(count) prepaid lessons go back."
        case "nothing": return "Hadn't paid. Nothing goes back."
        default: return "\(VamoFormat.money(cents)) goes back."
        }
    }

    public static func model(question: CampCancelQuestion, title: String, dayLabel: String) -> Model {
        let isDay = !dayLabel.isEmpty
        let modelTitle = isDay ? "Cancel \(title) on \(dayLabel)?" : "Cancel \(title)?"
        let what = "\(title)."
        let empty = question.empty
        let toldCount = question.told.count
        let familyUnit = question.told.unit == "family"
        let told: String
        if empty {
            told = "No one is booked yet."
        } else if toldCount == 1 {
            let unit = familyUnit ? "family" : "player"
            told = question.told.names.first.map { "1 \(unit) will be told: \($0)." } ?? "1 \(unit) will be told."
        } else if toldCount <= 3 && question.told.names.count >= toldCount {
            let units = familyUnit ? "families" : "players"
            let named = joinNames(Array(question.told.names.prefix(toldCount)))
            told = "\(toldCount) \(units) will be told: \(named)."
        } else {
            let units = familyUnit ? "families" : "players"
            told = "\(toldCount) \(units) will be told."
        }
        var extra: [String] = []
        let invitePart = question.invitesClose == 1 ? "1 open invite closes" : "\(question.invitesClose) open invites close"
        let waitPart = question.waitlistCount == 1 ? "1 on the waitlist is told" : "\(question.waitlistCount) on the waitlist are told"
        if question.invitesClose > 0 && question.waitlistCount > 0 {
            extra.append("\(invitePart) and \(question.waitlistCount) on the waitlist are told.")
        } else if question.invitesClose > 0 {
            extra.append("\(invitePart).")
        } else if question.waitlistCount > 0 {
            extra.append("\(waitPart).")
        }
        if question.invitesStay > 0 { extra.append("The open invite stays, for the days that are left.") }
        let reported = question.reportedPayments.map { "\(VamoFormat.money($0.amountCents)) goes back, if it arrived." }
        if !reported.isEmpty { extra.append(reported.joined(separator: " ")) }
        let showTotals = !empty && toldCount > 2
        let cardLine = showTotals && question.cardCents > 0 ? "\(VamoFormat.money(question.cardCents)) goes back to cards." : nil
        let coachLine = showTotals && question.coachCents > 0 ? "You send \(VamoFormat.money(question.coachCents)) back yourself." : nil
        let families = empty ? [] : question.families.map { family in
            Family(name: family.name, lines: family.lines.map { refundLine(way: $0.way, method: $0.method, cents: $0.amountCents, lessons: $0.lessons) })
        }
        let reasonSees: String
        if toldCount == 1, let first = question.told.names.first, !empty {
            let short = first.split(separator: " ").first.map(String.init) ?? first
            reasonSees = "\(short) sees this."
        } else {
            reasonSees = "Everyone who is told sees this."
        }
        return Model(title: modelTitle, what: what, told: told, extra: extra, cardLine: cardLine, coachLine: coachLine,
                     familiesTitle: familyUnit ? "What each family gets back" : "What each player gets back",
                     families: families, familiesOpen: !empty && toldCount <= 2, empty: empty, reasonSees: reasonSees,
                     redLabel: isDay ? "Cancel \(dayLabel) session" : "Cancel \(title)")
    }
}
