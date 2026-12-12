import Foundation

// E3 camp-day Cancel dialog copy (UX locked spec, mock cancelDayDlg).
// Pure copy builder: pinnable, no UI. I/You rule applied.
public struct EventCancelCopy: Sendable, Equatable {
    public struct Breakdown: Sendable, Equatable {
        /// First names of booked families to be told (contact first).
        public var toldNames: [String]
        public var toldCount: Int
        public var cardPaid: Int
        public var manualPaid: Int
        /// First names of booked-but-unpaid campers.
        public var unpaidNames: [String]
        public init(toldNames: [String] = [], toldCount: Int = 0, cardPaid: Int = 0, manualPaid: Int = 0, unpaidNames: [String] = []) {
            self.toldNames = toldNames; self.toldCount = toldCount; self.cardPaid = cardPaid; self.manualPaid = manualPaid; self.unpaidNames = unpaidNames
        }
    }

    public static func firstName(_ name: String?) -> String {
        guard let name, !name.isEmpty else { return "" }
        return String(name.split(separator: " ").first ?? Substring(name))
    }

    public static func dayTitle(day: String) -> String { "Cancel everything on \(day)?" }
    public static func sessionTitle(event: String, day: String) -> String { "Cancel \(event) on \(day)?" }

    public static func body(event: String, dayOrdinal: Int, time: String, breakdown: Breakdown) -> String {
        var s = "\(event) day \(dayOrdinal) at \(time)."
        if breakdown.toldCount == 0 {
            s += " No one is booked yet."
        } else {
            s += breakdown.toldCount == 1 ? " 1 family will be told" : " \(breakdown.toldCount) families will be told"
            if breakdown.toldNames.count <= 3, !breakdown.toldNames.isEmpty {
                s += ": " + breakdown.toldNames.joined(separator: ", ").replacingLast(", ", with: " and ")
            }
            s += "."
        }
        if breakdown.cardPaid > 0 {
            s += breakdown.cardPaid == 1 ? " 1 paid by card gets a full refund." : " \(breakdown.cardPaid) paid by card get a full refund."
        }
        if breakdown.manualPaid > 0 {
            s += " \(breakdown.manualPaid) paid by Venmo or Zelle: You'll need to send the refund yourself."
        }
        if !breakdown.unpaidNames.isEmpty {
            let names = breakdown.unpaidNames.joined(separator: ", ").replacingLast(", ", with: " and ")
            s += " \(names) hadn't paid yet, so there's nothing to refund."
        }
        return s
    }

    public static let cancelledToast = "Cancelled. Everyone is told."
}

private extension String {
    func replacingLast(_ target: String, with replacement: String) -> String {
        guard let range = range(of: target, options: .backwards) else { return self }
        return replacingCharacters(in: range, with: replacement)
    }
}
