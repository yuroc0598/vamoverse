import Foundation

public struct LessonPastInput: Encodable, Sendable, Equatable {
    public let sessionId: String
    public let playerId: String
    public init(sessionId: String, playerId: String) { self.sessionId = sessionId; self.playerId = playerId }
}

public struct LessonSetWorkedOnInput: Encodable, Sendable, Equatable {
    public let sessionId: String
    public let playerId: String
    public let skills: [String]
    public init(sessionId: String, playerId: String, skills: [String]) { self.sessionId = sessionId; self.playerId = playerId; self.skills = skills }
}

public struct LessonSaveNoteInput: Encodable, Sendable, Equatable {
    public let sessionId: String
    public let playerId: String
    public let note: String
    public init(sessionId: String, playerId: String, note: String) { self.sessionId = sessionId; self.playerId = playerId; self.note = note }
}

public enum LessonNotePlan: Sendable {
    public static func recipients(roster: [RosterEntry], present: Set<String>, notes: [String: String], text: String, lastSaved: String) -> [String] {
        roster.compactMap { entry in
            guard let playerId = entry.playerId, present.contains(entry.bookingId) else { return nil }
            guard let current = notes[playerId], current.isEmpty || current == lastSaved, current != text else { return nil }
            return playerId
        }
    }
}

public struct LessonSetLevelInput: Encodable, Sendable, Equatable {
    public let sessionId: String
    public let playerId: String
    public let skill: String
    public let tier: Int
    public init(sessionId: String, playerId: String, skill: String, tier: Int) { self.sessionId = sessionId; self.playerId = playerId; self.skill = skill; self.tier = tier }
}

public struct LessonsHistoryInput: Encodable, Sendable, Equatable {
    public let playerId: String
    public init(playerId: String) { self.playerId = playerId }
}

public struct LessonHistoryRow: Decodable, Sendable, Equatable, Identifiable, Hashable {
    public let sessionId: String
    public let playerId: String
    public let title: String
    public let kind: String
    public let dateText: String
    public let timeText: String
    public let paymentText: String?
    public let photoUrl: String?
    public let hasRecap: Bool
    public let workedOnText: String?
    public let recapPreview: String?
    public var id: String { "\(sessionId)·\(playerId)" }

    public init(sessionId: String, playerId: String, title: String, kind: String, dateText: String, timeText: String, paymentText: String? = nil, photoUrl: String? = nil, hasRecap: Bool = false, workedOnText: String? = nil, recapPreview: String? = nil) {
        self.sessionId = sessionId; self.playerId = playerId; self.title = title; self.kind = kind; self.dateText = dateText; self.timeText = timeText; self.paymentText = paymentText; self.photoUrl = photoUrl; self.hasRecap = hasRecap
        self.workedOnText = workedOnText; self.recapPreview = recapPreview
    }

    private enum Keys: String, CodingKey {
        case sessionId, playerId, title, kind, dateText, timeText, paymentText, photoUrl, hasRecap, workedOnText, recapPreview
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        sessionId = try c.decode(String.self, forKey: .sessionId)
        playerId = try c.decode(String.self, forKey: .playerId)
        title = try c.decode(String.self, forKey: .title)
        kind = try c.decode(String.self, forKey: .kind)
        dateText = try c.decode(String.self, forKey: .dateText)
        timeText = try c.decode(String.self, forKey: .timeText)
        paymentText = try c.decodeIfPresent(String.self, forKey: .paymentText)
        photoUrl = try c.decodeIfPresent(String.self, forKey: .photoUrl)
        hasRecap = try c.decodeIfPresent(Bool.self, forKey: .hasRecap) ?? false
        workedOnText = try c.decodeIfPresent(String.self, forKey: .workedOnText)
        recapPreview = try c.decodeIfPresent(String.self, forKey: .recapPreview)
    }
}

public struct LessonsHistory: Decodable, Sendable, Equatable {
    public let history: [LessonHistoryRow]
}

public struct LessonPast: Decodable, Sendable, Equatable {
    public struct Court: Decodable, Sendable, Equatable {
        public let name: String?
        public let status: String
    }

    public struct Session: Decodable, Sendable, Equatable {
        public let id: String
        public let offeringId: String?
        public let kind: String
        public let title: String
        public let startsAt: Date
        public let endsAt: Date
        public let timeZone: String
        public let dateText: String
        public let timeText: String
        public let court: Court
    }

    public struct Payment: Decodable, Sendable, Equatable {
        public let status: String
        public let text: String
        public let paidState: String?
        public let seenCents: Int?
        public let gotItCents: Int?
        public var isOpen: Bool { paidState.map { $0 != "paid" } ?? !status.hasPrefix("paid") }
        public var openText: String { VamoFormat.pastOpen(reported: paidState == "reported", cents: gotItCents) }
    }

    public struct Participant: Decodable, Sendable, Equatable {
        public let bookingId: String?
        public let playerId: String
        public let name: String
        public let guardianName: String?
        public let photoUrl: String?
        public let attendance: String
        public let payment: Payment
    }

    public struct WorkedOn: Decodable, Sendable, Equatable {
        public let skills: [String]
        public let text: String?
    }

    public struct RadarAxis: Decodable, Sendable, Equatable, Identifiable {
        public let skill: String
        public let label: String
        public let tier: Int?
        public let tierLabel: String
        public var id: String { skill }
    }

    public struct Axis: Decodable, Sendable, Equatable, Identifiable {
        public let skill: String
        public let label: String
        public let tier: Int?
        public let tierLabel: String
        public let setByText: String?
        public let lessonsText: String?
        public var id: String { skill }
    }

    public struct Tier: Decodable, Sendable, Equatable, Identifiable {
        public let tier: Int
        public let label: String
        public var id: Int { tier }
    }

    public struct Levels: Decodable, Sendable, Equatable {
        public let title: String?
        public let axes: [Axis]
        public let tiers: [Tier]
        public let canSetLevel: Bool
    }

    public struct RosterRow: Decodable, Sendable, Equatable, Identifiable {
        public let bookingId: String?
        public let playerId: String
        public let name: String
        public let guardianName: String?
        public let photoUrl: String?
        public let attendance: String
        public let payment: Payment
        public var id: String { playerId }
    }

    public let role: String
    public let mayEdit: Bool
    public let progressAvailable: Bool
    public let session: Session
    public let participant: Participant
    public let workedOn: WorkedOn?
    public let note: String?
    public let noteMax: Int?
    public let radar: [RadarAxis]?
    public let levels: Levels?
    public let playerTags: [String]?
    public let roster: [RosterRow]?
}

extension Call where Input == LessonPastInput, Output == LessonPast { public static var getLesson: Self { .init(.getLesson) } }

extension Call where Input == LessonSetWorkedOnInput, Output == LessonPast { public static var setLessonSkills: Self { .init(.setLessonSkills) } }

extension Call where Input == LessonSaveNoteInput, Output == LessonPast { public static var setLessonNote: Self { .init(.setLessonNote) } }

extension Call where Input == LessonSetLevelInput, Output == LessonPast { public static var setLessonLevel: Self { .init(.setLessonLevel) } }

extension Call where Input == LessonsHistoryInput, Output == Page<LessonHistoryRow> { public static var listLessons: Self { .init(.listLessons) } }

public enum LessonHistoryFilter: String, CaseIterable, Sendable, Identifiable {
    case all, privateLessons, group, camps

    public var id: String { rawValue }

    public var label: String {
        switch self {
        case .all: "All"
        case .privateLessons: "Private"
        case .group: "Group"
        case .camps: "Camps"
        }
    }

    public var sectionTitle: String {
        switch self {
        case .all: "PAST LESSONS"
        case .privateLessons: "PRIVATE LESSONS"
        case .group: "GROUP LESSONS"
        case .camps: "CAMPS"
        }
    }

    public func includes(_ row: LessonHistoryRow) -> Bool {
        switch self {
        case .all: true
        case .privateLessons: row.kind == "private" || row.kind == "hitting"
        case .group: row.kind == "group" || row.kind == "semi_private"
        case .camps: row.kind == "camp"
        }
    }

    public func rows(_ rows: [LessonHistoryRow]) -> [LessonHistoryRow] { rows.filter(includes) }

    public static func detailLines(_ row: LessonHistoryRow) -> [String] {
        let worked = row.workedOnText.map { $0.replacingOccurrences(of: ", ", with: " · ") }
        let lines = [worked, row.recapPreview].compactMap { $0 }.filter { !$0.isEmpty }
        if !lines.isEmpty { return lines }
        return [[row.timeText, row.paymentText].compactMap { $0 }.joined(separator: " · ")]
    }
}

public enum SessionKindPaint {
    public static func key(kind: String?) -> String? {
        switch kind {
        case "private", "lesson": "lesson"
        case "semi_private", "semi-private", "group", "group_lesson", "clinic": "group"
        case "hitting": "hitting"
        case "camp": "camp"
        case "tournament", "event", "match": "tournament"
        default: nil
        }
    }
}

public enum LessonGlyph {
    public static func styleKey(kind: String, isEvent: Bool) -> String {
        if isEvent { return kind == "tournament" ? "tournament" : "camp" }
        switch kind {
        case "private": return "lesson"
        case "semi_private", "group": return "group_lesson"
        case "hitting": return "hitting"
        default: return kind
        }
    }
}

public enum LessonDetail {
    public static let skills = ["forehand", "backhand", "serve", "return", "volley", "footwork", "strategy", "mental"]
    public static let notesCaption = "Notes save automatically"
    public static let sharedNoteCaption = "Shared with the player and their parent or guardian."
    public static let learnerNoteCaption = "From your coach"
    public static let autosaveDelayMilliseconds = 800
    public static let noteLimit = 2000

    public static func skillLabel(_ skill: String) -> String { skill.prefix(1).uppercased() + skill.dropFirst() }

    public static func toggled(_ skill: String, in current: [String]) -> [String] {
        let next = current.contains(skill) ? current.filter { $0 != skill } : current + [skill]
        return skills.filter { next.contains($0) }
    }

    public static func facts(_ past: LessonPast) -> [(label: String, value: String)] {
        [("Date", past.session.dateText), ("Time", past.session.timeText), ("Court", courtText(past.session.court)), ("Payment", past.participant.payment.text)]
    }

    public static func courtText(_ court: LessonPast.Court) -> String {
        if let name = court.name, !name.isEmpty { return name }
        switch court.status {
        case "walk_up": return "Walk-up"
        case "needs_booking": return "Needs booking"
        case "booked": return "Booked"
        default: return "Not set"
        }
    }

    public static func title(_ past: LessonPast) -> String { past.session.title }

    public static func subtitle(_ past: LessonPast) -> String {
        "\(past.participant.name) · \(past.session.dateText) · \(past.session.timeText)"
    }

    public static func showsRoster(_ past: LessonPast) -> Bool { !(past.roster ?? []).isEmpty && past.role == "coach" }

    public static func parentLine(_ guardianName: String?) -> String? {
        let name = (guardianName ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        return name.isEmpty ? nil : "Parent \(name)"
    }

    public static func showsLevels(_ past: LessonPast) -> Bool { past.progressAvailable && past.mayEdit && past.levels != nil }

    public static func levelRows(_ past: LessonPast) -> [LessonPast.Axis] {
        guard let levels = past.levels, let worked = past.workedOn?.skills else { return [] }
        return levels.axes.filter { worked.contains($0.skill) }
    }

    public static func noteIsSavable(_ text: String, original: String?) -> Bool {
        text.count <= noteLimit && text != (original ?? "")
    }

    public static func clamp(_ text: String) -> String { String(text.prefix(noteLimit)) }

    public static func tierLabel(_ axis: LessonPast.Axis) -> String { axis.tierLabel }
}
