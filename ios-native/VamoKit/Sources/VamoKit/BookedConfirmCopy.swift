import Foundation

public struct JustBooked: Sendable, Equatable {
    public let prepaidUsed: Bool
    public let reported: Bool
    public init(prepaidUsed: Bool = false, reported: Bool = false) {
        self.prepaidUsed = prepaidUsed; self.reported = reported
    }
}

public enum BookedConfirmCopy: Sendable {
    public static func bookedHead(kids: [String], isSelf: Bool, coach: String, isClass: Bool) -> String {
        let self_ = isSelf || kids.isEmpty
        let who = kids.count > 2 ? "\(kids.dropLast().joined(separator: ", ")) and \(kids.last!)" : kids.joined(separator: " and ")
        let head = self_ ? "You’re booked. \(coach) was told." : kids.count > 1 ? "\(who) are booked. \(coach) was told." : "\(who)’s booked. \(coach) was told."
        if !isClass { return head }
        return self_ ? "\(head) You’re in its group chat." : kids.count > 1 ? "\(head) \(who) are in its group chat." : "\(head) \(who) is in its group chat."
    }

    public static func prepaidUsedLine(left: Int) -> String {
        "1 prepaid lesson used · \(left) left."
    }
}
