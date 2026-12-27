import Foundation

public enum LessonAskLogic {
    public static func noTimesLine(coachFirst: String) -> String {
        "\(coachFirst) has no open times right now."
    }

    public static func kindLine(kind: String, lengthMinutes: Int, priceCents: Int) -> String {
        let what = kind == "hitting" ? "Paid hitting" : "Private lesson"
        return "\(what) · \(lengthMinutes) min · \(VamoFormat.money(priceCents))"
    }

    public static func kindLine(kind: String, player: LessonAvailability.AskPlayer, coachFirst: String) -> String {
        if let minutes = player.lengthMinutes, let cents = player.priceCents {
            return kindLine(kind: kind, lengthMinutes: minutes, priceCents: cents)
        }
        return "Ask \(coachFirst) for \(kind == "hitting" ? "paid hitting" : "a private lesson")"
    }

    public static func inviteLine(coachFirst: String) -> String {
        "\(coachFirst) picks the time and sends you an invite. Asking costs nothing."
    }

    public static func askButton(kind: String, forChild: String?) -> String {
        let what = kind == "hitting" ? "Request a session" : "Request a lesson"
        if let child = forChild { return "\(what) for \(child)" }
        return what
    }

    public static func sentToast(coachFirst: String) -> String {
        "Sent. \(coachFirst) picks a time and sends you an invite."
    }

    public static func openTimesToast(coachFirst: String) -> String {
        "\(coachFirst) has open times now. Pick one. Nothing was sent."
    }

    public static func alreadyAskedToast(coachFirst: String) -> String {
        "You already asked. \(coachFirst) hasn’t picked a time yet."
    }

    public static let tookBackToast = "You took the request back. Nothing was charged."

    public static func cardBand(kind: String) -> String {
        kind == "hitting" ? "You asked to hit" : "You asked for a private lesson"
    }

    public static func lengthLine(lengthMinutes: Int, coachFirst: String) -> String {
        "\(lengthMinutes) min · \(coachFirst) picks the time"
    }

    public static func whoLine(forChild: String?, level: String?) -> String? {
        if let child = forChild {
            let first = InviteOptions.firstName(child)
            if let level { return "\(first) · \(level)" }
            return first
        }
        return level
    }

    public static func span(startsAt: Date, endsAt: Date, timeZone: String) -> String {
        "\(VamoFormat.date(startsAt, timeZone: timeZone)) · \(WaitPlaceLogic.range(start: startsAt, end: endsAt, timeZone: timeZone))"
    }

    public static func stateLines(_ card: LessonCard, timeZone: String) -> (title: String, body: String, takeBack: Bool) {
        let coach = InviteOptions.firstName(card.coach.name)
        if card.endReason == "blocked" {
            return ("This request is closed", "Nothing was charged.", false)
        }
        switch card.state {
        case "open":
            return ("Waiting for \(coach)", "Nothing is booked or charged.", true)
        case "waitlisted":
            let position = card.position ?? 1
            return ("You’re #\(position) on \(coach)’s waitlist", "When \(coach) picks a time, you get an invite.", true)
        case "invited":
            if let invite = card.invite {
                return ("\(coach) sent you an invite for \(span(startsAt: invite.startsAt, endsAt: invite.endsAt, timeZone: timeZone))", "", false)
            }
            return ("\(coach) sent you an invite", "", false)
        case "answered", "accepted":
            if let booked = card.answeredBooking {
                return ("You’re booked for \(span(startsAt: booked.startsAt, endsAt: booked.endsAt, timeZone: timeZone))", "", false)
            }
            if let invite = card.invite {
                return ("\(coach) sent you an invite for \(span(startsAt: invite.startsAt, endsAt: invite.endsAt, timeZone: timeZone))", "", false)
            }
            return ("\(coach) answered your request", "", false)
        case "declined":
            return ("\(coach) declined", "Nothing was charged.", false)
        case "removed":
            return ("\(coach) took you off the waitlist", "Nothing was charged.", false)
        case "withdrawn":
            return ("You took this request back", "", false)
        default:
            return ("This request ended", "Nothing was charged.", false)
        }
    }
}

public protocol LessonAskTransport: Sendable {
    func ask(_ input: CreateLessonRequestInput) async throws(APIError) -> LessonCard
    func card(_ input: LessonRequestInput) async throws(APIError) -> LessonCard
    func takeBack(_ input: LessonTakeBackInput, key: String) async throws(APIError) -> LessonCard
}

public struct LiveLessonAskTransport: LessonAskTransport {
    public let api: APIClient
    public init(api: APIClient) { self.api = api }
    public func ask(_ input: CreateLessonRequestInput) async throws(APIError) -> LessonCard { try await api.run(.createLessonRequest, input) }
    public func card(_ input: LessonRequestInput) async throws(APIError) -> LessonCard { try await api.run(.getLessonRequest, input) }
    public func takeBack(_ input: LessonTakeBackInput, key: String) async throws(APIError) -> LessonCard { try await api.run(.takeBackLessonRequest, input, idempotencyKey: key) }
}
