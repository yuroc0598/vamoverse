import Foundation

public struct CancelPreviewLine: Decodable, Sendable, Equatable {
    public let way: String
    public let method: String?
    public let amountCents: Int
    public let priceCents: Int?
    public let cardFeeCents: Int?
    public let lessons: Int?
    public let ifArrived: Bool?
}

public struct CancelPreviewFamily: Decodable, Sendable, Equatable {
    public let name: String
    public let lines: [CancelPreviewLine]
}

public struct CancelPreviewSession: Decodable, Sendable, Equatable {
    public let id: String
    public let title: String
    public let startsAt: Date
}

public struct CancelPreviewReported: Decodable, Sendable, Equatable {
    public let name: String
    public let amountCents: Int
}

public struct CancelPreviewTold: Decodable, Sendable, Equatable {
    public let count: Int
    public let unit: String
    public let names: [String]
}

public struct CoachCancelPreview: Decodable, Sendable, Equatable {
    public let version: String
    public let reasonNeeded: Bool
    public let empty: Bool
    public let sessions: [CancelPreviewSession]
    public let told: CancelPreviewTold
    public let waitlistCount: Int
    public let invitesClose: Int
    public let invitesStay: Int
    public let cardCents: Int
    public let coachCents: Int
    public let reportedPayments: [CancelPreviewReported]
    public let families: [CancelPreviewFamily]
}

extension Call where Input == SessionIdInput, Output == CoachCancelPreview { public static var cancelSessionPreview: Self { .init(.cancelSessionPreview) } }

public enum CancelQuestionCopy: Sendable {
    public static let changedNotice = "Something changed. Check the list again."
    public static let requiredReason = "Choose a reason first."
    public static let tooLong = "Keep the reason and note shorter."
    public static let noteLabel = "Add a note (optional)"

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
        public let onlySession: Bool
        public let empty: Bool
        public let reasonSees: String
        public let redLabel: String
        public let keepLabel: String
    }

    public static func familyRefundLine(way: String, method: String?, cents: Int, lessons: Int?, ifArrived: Bool? = nil) -> String {
        switch way {
        case "card": return "\(VamoFormat.money(cents)) goes back to the card."
        case "direct":
            let how = method == "venmo" || method == "zelle" ? VamoFormat.upperFirst(method ?? "") : "Cash"
            if ifArrived == true { return "\(VamoFormat.money(cents)) goes back by \(how), if it arrived." }
            return "I send \(VamoFormat.money(cents)) back by \(how)."
        case "open": return "\(VamoFormat.money(cents)) comes off the open bill."
        case "card_later": return "The card isn't charged."
        case "prepaid":
            let count = lessons ?? 1
            return count == 1 ? "1 prepaid lesson goes back." : "\(count) prepaid lessons go back."
        case "nothing": return "Hadn't paid. Nothing goes back."
        default: return ""
        }
    }

    public static func joinNames(_ names: [String]) -> String {
        if names.count <= 2 { return names.joined(separator: " and ") }
        return "\(names.dropLast().joined(separator: ", ")) and \(names.last!)"
    }

    public static func make(preview: CoachCancelPreview, title: String, dayLabel: String, timeLabel: String?) -> Model {
        let questionTitle = "Cancel \(title) on \(dayLabel)?"
        let what = timeLabel.map { "\(title) at \($0)." } ?? "\(title)."
        return core(preview: preview, questionTitle: questionTitle, what: what,
                    redLabel: "Cancel \(dayLabel) session", keepLabel: "Keep session", onlySession: !preview.empty)
    }

    public static func makeDay(preview: CoachCancelPreview, dayLabel: String, lessons: String) -> Model {
        core(preview: preview, questionTitle: "Cancel everything you teach on \(dayLabel)?", what: lessons,
             redLabel: "Cancel all events", keepLabel: "Keep events", onlySession: false)
    }

    public static func dayWhat(sessionsText: String?, items: [(title: String, timeText: String)]) -> String {
        if let sessionsText, !sessionsText.isEmpty { return sessionsText }
        return joinNames(items.map { "\($0.title) at \($0.timeText.replacingOccurrences(of: ":00 ", with: " "))" })
    }

    private static func core(preview: CoachCancelPreview, questionTitle: String, what: String, redLabel: String, keepLabel: String, onlySession: Bool) -> Model {
        let familyUnit = preview.told.unit == "family"
        let told: String
        if preview.empty {
            told = "No one is booked yet."
        } else if preview.told.count == 1 {
            if let first = preview.told.names.first {
                told = "1 \(familyUnit ? "family" : "player") will be told: \(first)."
            } else {
                told = "1 \(familyUnit ? "family" : "player") will be told."
            }
        } else if preview.told.count <= 3 && preview.told.names.count >= preview.told.count {
            told = "\(preview.told.count) \(familyUnit ? "families" : "players") will be told: \(joinNames(Array(preview.told.names.prefix(preview.told.count))))."
        } else {
            told = "\(preview.told.count) \(familyUnit ? "families" : "players") will be told."
        }
        var extra: [String] = []
        let invitePart = preview.invitesClose == 1 ? "1 open invite closes" : "\(preview.invitesClose) open invites close"
        let waitPart = preview.waitlistCount == 1 ? "1 on the waitlist is told" : "\(preview.waitlistCount) on the waitlist are told"
        if preview.invitesClose > 0 && preview.waitlistCount > 0 {
            extra.append("\(invitePart) and \(preview.waitlistCount) on the waitlist are told.")
        } else if preview.invitesClose > 0 {
            extra.append("\(invitePart).")
        } else if preview.waitlistCount > 0 {
            extra.append("\(waitPart).")
        }
        if preview.invitesStay > 0 {
            extra.append("The open invite stays, for the days that are left.")
        }
        if !preview.reportedPayments.isEmpty {
            extra.append(preview.reportedPayments.map { "\($0.name) reported \(VamoFormat.money($0.amountCents))." }.joined(separator: " "))
        }
        let showTotals = !preview.empty && preview.told.count > 2
        let cardLine = showTotals && preview.cardCents > 0 ? "\(VamoFormat.money(preview.cardCents)) goes back to cards." : nil
        let coachLine = showTotals && preview.coachCents > 0 ? "You send \(VamoFormat.money(preview.coachCents)) back yourself." : nil
        return Model(
            title: questionTitle,
            what: what,
            told: told,
            extra: extra,
            cardLine: cardLine,
            coachLine: coachLine,
            familiesTitle: familyUnit ? "What each family gets back" : "What each player gets back",
            families: preview.empty ? [] : preview.families.map { family in
                Family(name: family.name, lines: family.lines.map {
                    familyRefundLine(way: $0.way, method: $0.method, cents: $0.amountCents, lessons: $0.lessons, ifArrived: $0.ifArrived)
                }.filter { !$0.isEmpty })
            },
            onlySession: onlySession,
            empty: preview.empty,
            reasonSees: preview.told.count == 1 && preview.told.names.first != nil && !preview.empty ? "\(SessionCancelCopy.firstName(preview.told.names[0])) sees this." : "Everyone who is told sees this.",
            redLabel: redLabel,
            keepLabel: keepLabel
        )
    }

    public static func reasonError(key: String?, note: String) -> String? {
        guard let key, MoveReasonList.ordered.contains(where: { $0.key == key }) else { return requiredReason }
        let label = MoveReasonList.label(key: key) ?? ""
        let clean = note.trimmingCharacters(in: .whitespacesAndNewlines)
        let text = clean.isEmpty ? label : "\(label) — \(clean)"
        if text.count > 300 { return tooLong }
        return nil
    }
}
