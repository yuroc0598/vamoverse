import Foundation

public enum PickTimeLogic {
    public static let busyTitle = "You’re busy then"
    public static let addAnyway = "Add anyway"
    public static let backAction = "Back"
    public static let midnightLine = "This would end after midnight. Pick an earlier time."
    public static let passedLine = "Pick a time that hasn’t passed."

    public static func clashBody(other: ClashOther, timeZone: String) -> String {
        let zone = TimeZone(identifier: timeZone) ?? .current
        return "\(other.title), \(SessionsRows.timeRange(start: other.startsAt, end: other.endsAt, timeZone: zone)), is at the same time."
    }

    public static func viewerFirst(_ request: LessonCard) -> String {
        if request.player.forChild != nil {
            return InviteOptions.firstName(request.askedBy?.name ?? request.player.name)
        }
        return InviteOptions.firstName(request.player.name)
    }

    public static func preview(request: LessonCard, day: String, range: String, place: String, priceCents: Int) -> String {
        let tail = place.isEmpty ? "" : " · \(place)"
        return "\(day), \(range)\(tail) · \(VamoFormat.money(priceCents)) for \(request.lengthMinutes) min"
    }

    public static func sentToast(request: LessonCard, day: String, range: String, priceCents: Int) -> String {
        let who = InviteOptions.firstName(request.player.forChild ?? request.player.name)
        let target = request.player.forChild == nil ? who : "\(InviteOptions.firstName(request.askedBy?.name ?? request.player.name)) for \(who)"
        return "Invite sent to \(target): \(day) · \(range), \(VamoFormat.money(priceCents))."
    }

    public static func defaultStart(timeZone: String, now: Date) -> Date {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: timeZone) ?? .gmt
        let morning = calendar.date(byAdding: .day, value: 1, to: now) ?? now
        return calendar.date(bySettingHour: 9, minute: 0, second: 0, of: morning) ?? morning
    }

    public static func input(request: LessonCard, start: Date, timeZone: String, priceCents: Int, courtId: String, place: String, methods: [PayMethod]) -> OfferingInput {
        let when = InviteOffering.local(start, timeZone: timeZone)
        let kind = request.kind == "hitting" ? "hitting" : "private"
        var built = OfferingInput(
            kind: kind, title: Labels.shared.offeringKind(kind), description: nil, discipline: nil,
            audience: request.player.forChild == nil ? "adults" : "juniors", capacity: 1, priceCents: priceCents,
            methods: priceCents == 0 ? [] : methods, cardTiming: nil, acceptsCredits: false,
            levelSystem: nil, levelMin: nil, levelMax: nil, visibility: "invite",
            courtId: courtId.isEmpty ? nil : courtId, locationName: place.isEmpty ? nil : place, locationNote: nil,
            startDate: when.date, startTime: when.time, durationMinutes: request.lengthMinutes,
            slotsPerDay: 1, repeatWeekdays: nil, repeatEveryWeeks: 1, endDate: nil)
        built.forPlayerId = request.player.playerId
        built.lessonRequestId = request.requestId
        return built
    }
}

public struct LessonRequestPrefill: Sendable, Equatable {
    public let requestId: String
    public let playerId: String
    public let playerName: String
    public let viewerName: String
    public let forChild: String?
    public let lengthMinutes: Int
    public let priceCents: Int

    public static func of(_ card: LessonCard) -> LessonRequestPrefill? {
        guard card.state == "open" || card.state == "waitlisted" else { return nil }
        let viewer = (card.askedBy?.name).flatMap { $0.isEmpty ? nil : $0 } ?? card.player.name
        return LessonRequestPrefill(requestId: card.requestId, playerId: card.player.playerId, playerName: card.player.name,
                                    viewerName: viewer, forChild: card.player.forChild,
                                    lengthMinutes: card.lengthMinutes, priceCents: card.priceCents)
    }
}

public protocol PickTimeTransport: Sendable {
    func send(_ input: OfferingInput, key: String) async throws(APIError) -> OfferingSaved
}

public struct LivePickTimeTransport: PickTimeTransport {
    public let api: APIClient
    public init(api: APIClient) { self.api = api }
    public func send(_ input: OfferingInput, key: String) async throws(APIError) -> OfferingSaved {
        try await api.run(.createOffering, input, idempotencyKey: key)
    }
}
