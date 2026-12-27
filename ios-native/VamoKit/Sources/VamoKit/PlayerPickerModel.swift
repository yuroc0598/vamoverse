import Foundation

public struct PickedPlayer: Equatable, Sendable, Identifiable {
    public let key: String
    public let playerId: String?
    public let userId: String?
    public let name: String
    public let subtitle: String?
    public let photoUrl: String?
    public let isStudent: Bool
    public let isPhoneInvite: Bool

    public var id: String { key }

    public init(key: String, playerId: String?, userId: String?, name: String, subtitle: String?, photoUrl: String? = nil, isStudent: Bool, isPhoneInvite: Bool = false) {
        self.key = key
        self.playerId = playerId
        self.userId = userId
        self.name = name
        self.subtitle = subtitle
        self.photoUrl = photoUrl
        self.isStudent = isStudent
        self.isPhoneInvite = isPhoneInvite
    }

    public init(student: Client) {
        self.init(key: "player:" + student.playerId, playerId: student.playerId, userId: student.contactUserId,
                  name: student.playerName, subtitle: PlayerPickerModel.personSubtitle(area: student.area, ntrp: student.ntrp, utr: student.utr, roleLabel: student.roleLabel),
                  photoUrl: student.photoUrl, isStudent: true)
    }

    public init(result: FindPlayerResult) {
        let student = result.isStudent ?? false
        self.init(key: result.playerId.map { "player:" + $0 } ?? "user:" + result.userId,
                  playerId: result.playerId, userId: result.userId, name: result.name,
                  subtitle: PlayerPickerModel.personSubtitle(area: result.area, ntrp: result.ntrp, utr: result.utr, roleLabel: result.roleLabel),
                  photoUrl: result.photoUrl, isStudent: student)
    }

    public init(request: LessonCard) {
        self.init(key: "player:" + request.player.playerId, playerId: request.player.playerId, userId: request.askedBy?.userId, name: request.player.name,
                  subtitle: request.player.level, photoUrl: request.player.photoUrl, isStudent: false)
    }

    public init(person: AdultGroupPerson) {
        self.init(key: "user:" + person.userId, playerId: nil, userId: person.userId, name: person.name,
                  subtitle: PlayerPickerModel.personSubtitle(area: person.area, ntrp: person.ntrp, utr: person.utr, roleLabel: person.roleLabel),
                  photoUrl: person.photoUrl, isStudent: person.isStudent ?? false)
    }

    public static func invite(digits: String) -> PickedPlayer {
        PickedPlayer(key: "phone:" + digits, playerId: nil, userId: nil, name: formatInvitePhone(digits),
                     subtitle: "They get a link to join Vamoverse", isStudent: false, isPhoneInvite: true)
    }

    public static func formatInvitePhone(_ digits: String) -> String {
        let tail = String(digits.suffix(10))
        guard tail.count == 10 else { return digits }
        return "(" + String(tail.prefix(3)) + ") " + String(tail.dropFirst(3).prefix(3)) + "-" + String(tail.suffix(4))
    }

}

public enum PlayerPickerModel {
    public static func personSubtitle(area: String?, ntrp: Double?, utr: Double? = nil, roleLabel: String?) -> String? {
        var parts: [String] = []
        let a = (area ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        if !a.isEmpty { parts.append(a) }
        if let n = ntrp {
            let whole = Int(n)
            parts.append("NTRP " + (Double(whole) == n ? String(whole) : String(n)))
        }
        if let u = utr {
            let whole = Int(u)
            parts.append("UTR " + (Double(whole) == u ? String(whole) : String(u)))
        }
        let r = (roleLabel ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        if !r.isEmpty { parts.append(r) }
        return parts.isEmpty ? nil : parts.joined(separator: " · ")
    }

    public static func decodeNtrp<K: CodingKey>(_ c: KeyedDecodingContainer<K>, forKey key: K) -> Double? {
        if let d = try? c.decode(Double.self, forKey: key) { return d }
        guard let s = try? c.decode(String.self, forKey: key) else { return nil }
        return Double(s.trimmingCharacters(in: .whitespacesAndNewlines))
    }

    public static func isSelectedRow(selectedRows: [PickedPlayer], row: PickedPlayer) -> Bool {
        selectedRows.contains {
            $0.key == row.key
                || ($0.playerId != nil && $0.playerId == row.playerId)
                || ($0.userId != nil && $0.userId == row.userId)
        }
    }

    public static func firstName(_ name: String) -> String {
        name.split(separator: " ").first.map(String.init) ?? name
    }

    public static func fieldChips(_ chips: [PickedPlayer]) -> (show: [PickedPlayer], overflow: Int) {
        (Array(chips.prefix(2)), max(chips.count - 2, 0))
    }

    public static func sheetHeight(rowUnits: Int, chipsVisible: Bool, showAdd: Bool) -> CGFloat {
        var h: CGFloat = 51 + 8 + 12
        var parts = 0
        if chipsVisible { h += 40; parts += 1 }
        h += 44; parts += 1
        let units = min(max(rowUnits, 0), 6)
        h += units > 0 ? CGFloat(units) * 56 - 8 : 28
        if units > 0 { parts += units }
        if showAdd { h += 42; parts += 1 }
        h += CGFloat(max(parts - 1, 0)) * 8
        return min(h, 640)
    }
    public static let studentTag = "Student"
    public static let searchPlaceholder = "Search name or phone"
    public static let inviteTitlePrefix = "Text an invite to "
    public static let noMatchNameHint = "No one by that name."
    public static let keepTypingPhoneHint = "Keep typing the phone number."
    public static let emptyHint = "No one yet."

    public static func digits(_ text: String) -> String {
        text.filter(\.isNumber)
    }

    public static func isPhoneShaped(_ text: String) -> Bool {
        guard !text.isEmpty else { return false }
        return text.allSatisfy { $0.isNumber || " ()+-.".contains($0) }
    }

    public static func phonePrefix(_ query: String) -> String? {
        guard isPhoneShaped(query) else { return nil }
        let d = digits(query)
        return d.count >= 3 ? d : nil
    }

    public static func inviteDigits(_ query: String) -> String? {
        guard isPhoneShaped(query) else { return nil }
        let d = digits(query)
        return d.count >= 10 ? d : nil
    }

    public static func orderedBeforeTyping(students: [PickedPlayer], recentTitles: [String]) -> [PickedPlayer] {
        var rank: [String: Int] = [:]
        for (i, title) in recentTitles.enumerated() {
            if rank[title] == nil {
                rank[title] = i
            }
        }
        return students.sorted {
            let a = rank[$0.name] ?? rank[$0.subtitle?.components(separatedBy: " · ").first ?? ""]
            let b = rank[$1.name] ?? rank[$1.subtitle?.components(separatedBy: " · ").first ?? ""]
            switch (a, b) {
            case let (x?, y?): return x == y ? $0.name < $1.name : x < y
            case (_?, nil): return true
            case (nil, _?): return false
            default: return $0.name < $1.name
            }
        }
    }

    public static func chosen(playerId: String, students: [Client], picked: PickedPlayer?) -> PickedPlayer? {
        guard !playerId.isEmpty else { return nil }
        if let student = students.first(where: { $0.playerId == playerId }) { return PickedPlayer(student: student) }
        return picked?.playerId == playerId ? picked : nil
    }

    public static func withoutOwn(_ rows: [PickedPlayer], userId: String?) -> [PickedPlayer] {
        guard let userId else { return rows }
        return rows.filter { $0.userId != userId }
    }

    public static func matches(_ student: PickedPlayer, query: String) -> Bool {
        let q = query.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        guard !q.isEmpty else { return true }
        if student.name.lowercased().contains(q) { return true }
        if let sub = student.subtitle?.lowercased(), sub.contains(q) { return true }
        let qd = digits(q)
        if qd.count >= 3, let sub = student.subtitle, digits(sub).contains(qd) { return true }
        return false
    }

    public static func matchingStudents(_ students: [PickedPlayer], query: String) -> [PickedPlayer] {
        students.filter { matches($0, query: query) }
    }

    public static func mergedTyping(students: [PickedPlayer], server: [PickedPlayer], query: String) -> [PickedPlayer] {
        let local = matchingStudents(students, query: query)
        let knownPlayer = Set(local.compactMap(\.playerId))
        let knownUser = Set(local.compactMap(\.userId))
        var out = local
        for row in server {
            if let pid = row.playerId, knownPlayer.contains(pid) { continue }
            if let uid = row.userId, knownUser.contains(uid) { continue }
            if out.contains(where: { $0.key == row.key }) { continue }
            out.append(row)
        }
        return out.sorted {
            if $0.isStudent != $1.isStudent { return $0.isStudent }
            return $0.name < $1.name
        }
    }

    public static func inviteRow(query: String, rows: [PickedPlayer]) -> PickedPlayer? {
        guard let d = inviteDigits(query.trimmingCharacters(in: .whitespacesAndNewlines)), rows.isEmpty else { return nil }
        return PickedPlayer.invite(digits: d)
    }

    public static func emptyHint(query: String) -> String {
        let q = query.trimmingCharacters(in: .whitespacesAndNewlines)
        if q.isEmpty { return emptyHint }
        if phonePrefix(q) != nil && inviteDigits(q) == nil { return keepTypingPhoneHint }
        return noMatchNameHint
    }
}
