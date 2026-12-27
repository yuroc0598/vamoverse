import Foundation

public struct WaitPlace: Decodable, Sendable, Equatable, Identifiable {
    public var id: String { bookingId }
    public struct Player: Decodable, Sendable, Equatable {
        public let playerId: String?
        public let name: String
        public let photoUrl: String?
    }
    public let bookingId: String
    public let version: String
    public let sessionId: String
    public let title: String
    public let startsAt: Date
    public let endsAt: Date
    public let place: String?
    public let player: Player
    public let state: String
    public let endReason: String?
    public let position: Int?
    public let waitingCount: Int
    public let offerExpiresAt: Date?
    public let priceCents: Int
    public let allowed: [String]
    public let payOptions: [PayOption]?
    public let cancelState: String?

    public var isOffered: Bool { state == "offered" }
    public var isEnded: Bool { state == "ended" }
    public func allows(_ action: String) -> Bool { allowed.contains(action) }
}

public struct WaitlistClassPlayer: Decodable, Sendable, Equatable {
    public struct AdmitPreview: Decodable, Sendable, Equatable {
        public let wouldMake: Int
        public let priceCents: Int
    }
    public let bookingId: String
    public let playerId: String
    public let name: String
    public let state: String
    public let position: Int?
    public let heldUntil: Date?
    public let paid: String?
    public let admitPreview: AdmitPreview?
    public let allowed: [String]

    public func allows(_ action: String) -> Bool { allowed.contains(action) }
}

public struct JoinCard: Decodable, Sendable, Equatable {
    public struct Player: Decodable, Sendable, Equatable {
        public let playerId: String?
        public let name: String
        public let level: String?
        public let levelNote: String?
        public let photoUrl: String?
    }
    public struct Klass: Decodable, Sendable, Equatable {
        public let sessionId: String
        public let title: String
        public let startsAt: Date
        public let endsAt: Date
        public let place: String?
        public let priceCents: Int
        public let spotsLeft: Int?
        public let capacity: Int
        public let booked: Int
        public let offeredHeld: Int?
    }
    public struct Seen: Decodable, Sendable, Equatable {
        public let startsAt: Date?
        public let place: String?
        public let priceCents: Int?
        public let cancelWindowHours: Int?
    }
    public let requestId: String
    public let version: String
    public let requestedAt: Date
    public let state: String
    public let endReason: String?
    public let supersededBy: String?
    public let player: Player
    public let coachName: String
    public let klass: Klass
    public let seen: Seen
    public let changed: [JoinChange]?
    public let changedNote: String?
    public let acceptAllowed: Bool
    public let overLimitWouldMake: Int?
    public let position: Int?
    public let waitingCount: Int?
    public let allowed: [String]

    public var isChanged: Bool { !(changed ?? []).isEmpty }
    public func allows(_ action: String) -> Bool { allowed.contains(action) }

    private enum Keys: String, CodingKey {
        case requestId, version, requestedAt, state, endReason, supersededBy, player, coachName, klass,
             position, waitingCount, seen, changed, changedNote, acceptAllowed, overLimitWouldMake, allowed
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        requestId = try c.decode(String.self, forKey: .requestId)
        player = try c.decode(Player.self, forKey: .player)
        klass = try c.decode(Klass.self, forKey: .klass)
        requestedAt = try c.decode(Date.self, forKey: .requestedAt)
        version = (try? c.decodeIfPresent(String.self, forKey: .version)) ?? ""
        state = (try? c.decodeIfPresent(String.self, forKey: .state)) ?? ""
        endReason = try? c.decodeIfPresent(String.self, forKey: .endReason)
        supersededBy = try? c.decodeIfPresent(String.self, forKey: .supersededBy)
        coachName = (try? c.decodeIfPresent(String.self, forKey: .coachName)) ?? ""
        position = try? c.decodeIfPresent(Int.self, forKey: .position)
        waitingCount = try? c.decodeIfPresent(Int.self, forKey: .waitingCount)
        seen = (try? c.decodeIfPresent(Seen.self, forKey: .seen)) ?? Seen(startsAt: nil, place: nil, priceCents: nil, cancelWindowHours: nil)
        changed = try? c.decodeIfPresent([JoinChange].self, forKey: .changed)
        changedNote = try? c.decodeIfPresent(String.self, forKey: .changedNote)
        acceptAllowed = (try? c.decodeIfPresent(Bool.self, forKey: .acceptAllowed)) ?? false
        overLimitWouldMake = try? c.decodeIfPresent(Int.self, forKey: .overLimitWouldMake)
        allowed = (try? c.decodeIfPresent([String].self, forKey: .allowed)) ?? []
    }
}

public struct JoinChange: Decodable, Sendable, Equatable {
    public let field: String
    public let old: JSONValue?
    public let new: JSONValue?

    public var oldCents: Int? {
        if case .number(let value)? = old { return Int(value) }
        return nil
    }
    public var newCents: Int? {
        if case .number(let value)? = new { return Int(value) }
        return nil
    }
    public var oldText: String? {
        if case .string(let value)? = old { return value }
        return nil
    }
    public var newText: String? {
        if case .string(let value)? = new { return value }
        return nil
    }
}

public struct LessonCard: Decodable, Sendable, Equatable {
    public struct Coach: Decodable, Sendable, Equatable {
        public let providerId: String
        public let name: String
    }
    public struct Player: Decodable, Sendable, Equatable {
        public let playerId: String
        public let name: String
        public let level: String?
        public let photoUrl: String?
        public let forChild: String?
    }
    public struct Invite: Decodable, Sendable, Equatable {
        public let bookingId: String
        public let startsAt: Date
        public let endsAt: Date
        public let place: String?
        public let timezone: String?
    }
    public struct AnsweredBooking: Decodable, Sendable, Equatable {
        public let bookingId: String
        public let startsAt: Date
        public let endsAt: Date
        public let timezone: String?
    }
    public struct AskedBy: Decodable, Sendable, Equatable {
        public let userId: String
        public let name: String
    }
    public let requestId: String
    public let version: String
    public let requestedAt: Date
    public let state: String
    public let endReason: String?
    public let answeredBy: String?
    public let answeredRef: String?
    public let coach: Coach
    public let askedBy: AskedBy?
    public let player: Player
    public let kind: String
    public let lengthMinutes: Int
    public let priceCents: Int
    public let position: Int?
    public let waitingCount: Int?
    public let invite: Invite?
    public let answeredBooking: AnsweredBooking?
    public let allowed: [String]

    public func allows(_ action: String) -> Bool { allowed.contains(action) }

    private enum Keys: String, CodingKey {
        case requestId, version, requestedAt, state, endReason, answeredBy, answeredRef
        case coach, askedBy, player, kind, lengthMinutes, priceCents
        case position, waitingCount, invite, answeredBooking, allowed
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        requestId = try c.decode(String.self, forKey: .requestId)
        coach = try c.decode(Coach.self, forKey: .coach)
        player = try c.decode(Player.self, forKey: .player)
        kind = try c.decode(String.self, forKey: .kind)
        lengthMinutes = try c.decode(Int.self, forKey: .lengthMinutes)
        priceCents = (try? c.decodeIfPresent(Int.self, forKey: .priceCents)) ?? 0
        requestedAt = try c.decode(Date.self, forKey: .requestedAt)
        version = (try? c.decodeIfPresent(String.self, forKey: .version)) ?? ""
        state = (try? c.decodeIfPresent(String.self, forKey: .state)) ?? ""
        endReason = try? c.decodeIfPresent(String.self, forKey: .endReason)
        answeredBy = try? c.decodeIfPresent(String.self, forKey: .answeredBy)
        answeredRef = try? c.decodeIfPresent(String.self, forKey: .answeredRef)
        askedBy = try? c.decodeIfPresent(AskedBy.self, forKey: .askedBy)
        position = try? c.decodeIfPresent(Int.self, forKey: .position)
        waitingCount = try? c.decodeIfPresent(Int.self, forKey: .waitingCount)
        invite = try? c.decodeIfPresent(Invite.self, forKey: .invite)
        answeredBooking = try? c.decodeIfPresent(AnsweredBooking.self, forKey: .answeredBooking)
        allowed = (try? c.decodeIfPresent([String].self, forKey: .allowed)) ?? []
    }
}

public struct WaitingLessonList: Decodable, Sendable, Equatable {
    public let items: [WaitingLessonRow]
}

public struct WaitingLessonRow: Decodable, Sendable, Equatable, Identifiable {
    public let requestId: String
    public let playerId: String
    public let name: String
    public let photoUrl: String?
    public let sub: String?
    public let position: Int
    public let allowed: [String]
    public var id: String { requestId }

    public func allows(_ action: String) -> Bool { allowed.contains(action) }
}

public struct JoinQuoteTerms: Decodable, Sendable, Equatable {
    public let sentences: [String: String]

    private enum Keys: String, CodingKey { case sentences }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        sentences = (try? c.decodeIfPresent([String: String].self, forKey: .sentences)) ?? [:]
    }
}

public struct JoinQuote: Decodable, Sendable, Equatable {
    public let version: String
    public let sessionId: String
    public let startsAt: Date
    public let endsAt: Date
    public let place: String?
    public let priceCents: Int
    public let spotsLeft: Int?
    public let capacity: Int
    public let levelNote: String?
    public let owesIfAcceptedCents: Int
    public let freeCancelUntil: Date?
    public let lateCancelCents: Int
    public let cancelState: String
    public let cancelWindowHours: Int?
    public let terms: JoinQuoteTerms?

    public var cancellingIsTooLate: Bool { cancelState == "too_late" }
    public var hasNoLateFee: Bool { cancelState == "no_fee" }
}

public struct LessonAvailability: Decodable, Sendable, Equatable {
    public struct AskPlayer: Decodable, Sendable, Equatable {
        public let playerId: String
        public let name: String
        public let junior: Bool?
        public let lengthMinutes: Int?
        public let priceCents: Int?
        public let alreadyAsked: Bool
        public let requestId: String?
    }
    public let coachProviderId: String
    public let coachName: String
    public let version: String
    public let hasOpenTimes: Bool
    public let kind: String?
    public let players: [AskPlayer]

    public var askable: [AskPlayer] { players.filter { !$0.alreadyAsked } }
}

public struct LeaveWaitlistInput: Encodable, Sendable, Equatable {
    public let bookingId: String
    public let version: String
    public let token: String?
    public let requestId: String
    public init(bookingId: String, version: String, token: String? = nil, requestId: String) {
        self.bookingId = bookingId; self.version = version; self.token = token; self.requestId = requestId
    }
}

public struct TakeOfferInput: Encodable, Sendable, Equatable {
    public let bookingId: String
    public let version: String
    public let method: PayMethod?
    public let sent: Bool?
    public let useCredit: Bool?
    public let token: String?
    public let requestId: String
    public init(bookingId: String, version: String, method: PayMethod? = nil, sent: Bool? = nil, useCredit: Bool? = nil, token: String? = nil, requestId: String) {
        self.bookingId = bookingId; self.version = version; self.method = method; self.sent = sent; self.useCredit = useCredit; self.token = token; self.requestId = requestId
    }
}

public struct DeclineOfferInput: Encodable, Sendable, Equatable {
    public let bookingId: String
    public let version: String
    public let token: String?
    public let requestId: String
    public init(bookingId: String, version: String, token: String? = nil, requestId: String) {
        self.bookingId = bookingId; self.version = version; self.token = token; self.requestId = requestId
    }
}

public struct TakeBackRequestInput: Encodable, Sendable, Equatable {
    public let bookingId: String
    public let version: String
    public let token: String?
    public let requestId: String
    public init(bookingId: String, version: String, token: String? = nil, requestId: String) {
        self.bookingId = bookingId; self.version = version; self.token = token; self.requestId = requestId
    }
}

public struct BookingCardInput: Encodable, Sendable, Equatable {
    public let bookingId: String
    public let token: String?
    public init(bookingId: String, token: String? = nil) {
        self.bookingId = bookingId; self.token = token
    }
}

public struct CreateLessonRequestInput: Encodable, Sendable, Equatable {
    public let coachProviderId: String?
    public let slug: String?
    public let playerId: String
    public let kind: String?
    public let version: String?
    public let requestId: String
    public init(coachProviderId: String? = nil, slug: String? = nil, playerId: String, kind: String? = nil, version: String? = nil, requestId: String) {
        self.coachProviderId = coachProviderId; self.slug = slug; self.playerId = playerId; self.kind = kind; self.version = version; self.requestId = requestId
    }
}

public struct LessonRequestInput: Encodable, Sendable, Equatable {
    public let requestId: String
    public let token: String?
    public init(requestId: String, token: String? = nil) {
        self.requestId = requestId; self.token = token
    }
}

public struct LessonAvailabilityInput: Encodable, Sendable, Equatable {
    public let coachProviderId: String?
    public let slug: String?
    public let playerId: String?
    public let token: String?
    public init(coachProviderId: String? = nil, slug: String? = nil, playerId: String? = nil, token: String? = nil) {
        self.coachProviderId = coachProviderId; self.slug = slug; self.playerId = playerId; self.token = token
    }
}

public struct JoinQuoteInput: Encodable, Sendable, Equatable {
    public let sessionId: String
    public let playerId: String?
    public let token: String?
    public init(sessionId: String, playerId: String? = nil, token: String? = nil) {
        self.sessionId = sessionId; self.playerId = playerId; self.token = token
    }
}

public struct LessonTakeBackInput: Encodable, Sendable, Equatable {
    public let requestId: String
    public let version: String
    public init(requestId: String, version: String) {
        self.requestId = requestId; self.version = version
    }
}

public struct JoinRequestInput: Encodable, Sendable, Equatable {
    public let requestId: String
    public init(requestId: String) { self.requestId = requestId }
}

public struct AcceptJoinInput: Encodable, Sendable, Equatable {
    public let requestId: String
    public let version: String
    public let allowOverLimit: Bool?
    public init(requestId: String, version: String, allowOverLimit: Bool? = nil) {
        self.requestId = requestId; self.version = version; self.allowOverLimit = allowOverLimit
    }
}

public struct WaitlistJoinInput: Encodable, Sendable, Equatable {
    public let requestId: String
    public let version: String
    public init(requestId: String, version: String) {
        self.requestId = requestId; self.version = version
    }
}

public struct DeclineJoinInput: Encodable, Sendable, Equatable {
    public let requestId: String
    public let version: String
    public init(requestId: String, version: String) {
        self.requestId = requestId; self.version = version
    }
}

public struct AdmitWaitlistInput: Encodable, Sendable, Equatable {
    public let bookingId: String
    public let version: String?
    public let allowOverLimit: Bool?
    public let requestId: String
    public init(bookingId: String, version: String? = nil, allowOverLimit: Bool? = nil, requestId: String) {
        self.bookingId = bookingId; self.version = version; self.allowOverLimit = allowOverLimit; self.requestId = requestId
    }
}

public struct RemoveFromWaitlistInput: Encodable, Sendable, Equatable {
    public let bookingId: String
    public let version: String?
    public let requestId: String
    public init(bookingId: String, version: String? = nil, requestId: String) {
        self.bookingId = bookingId; self.version = version; self.requestId = requestId
    }
}

public struct LessonWaitlistInput: Encodable, Sendable, Equatable {
    public let requestId: String
    public let version: String
    public init(requestId: String, version: String) {
        self.requestId = requestId; self.version = version
    }
}

public struct LessonDeclineInput: Encodable, Sendable, Equatable {
    public let requestId: String
    public let version: String
    public init(requestId: String, version: String) {
        self.requestId = requestId; self.version = version
    }
}

public struct LessonRemoveInput: Encodable, Sendable, Equatable {
    public let requestId: String
    public let version: String
    public init(requestId: String, version: String) {
        self.requestId = requestId; self.version = version
    }
}

public struct TakeOfferResult: Decodable, Sendable, Equatable {
    public let booking: Booking
    public let next: String
    public let checkoutUrl: String?

    public var isConfirmed: Bool { next == "confirmed" }
    public var needsCheckout: Bool { next == "checkout" }
    public var needsMarkSent: Bool { next == "mark_sent" }
}

public struct CapacitySaved: Decodable, Sendable, Equatable {
    public let sessionId: String
    public let capacity: Int
    public let booked: Int
    public let offeredCount: Int
    public let offeredTo: [String]
    public let message: String?
}

public struct ClassFullInfo: Decodable, Sendable, Equatable {
    public let wouldMake: Int?
    public let priceCents: Int?
}

public struct LimitTooLowInfo: Decodable, Sendable, Equatable {
    public let lowestThatWorks: Int
    public let booked: Int
    public let held: Int
}

public struct ConflictBooking: Decodable, Sendable, Equatable {
    public let id: String
    public let status: String?
}

public struct ClashOther: Decodable, Sendable, Equatable {
    public let title: String
    public let startsAt: Date
    public let endsAt: Date
}

extension Call where Input == LeaveWaitlistInput, Output == WaitPlace { public static var leaveWaitlist: Self { .init(.leaveWaitlist) } }
extension Call where Input == TakeOfferInput, Output == TakeOfferResult { public static var takeOffer: Self { .init(.takeOffer) } }
extension Call where Input == DeclineOfferInput, Output == WaitPlace { public static var declineOffer: Self { .init(.declineOffer) } }
extension Call where Input == TakeBackRequestInput, Output == JoinCard { public static var takeBackRequest: Self { .init(.takeBackRequest) } }
extension Call where Input == BookingCardInput, Output == JoinCard { public static var getJoinRequest: Self { .init(.getJoinRequest) } }
extension Call where Input == BookingCardInput, Output == WaitPlace { public static var getWaitPlace: Self { .init(.getWaitPlace) } }
extension Call where Input == CreateLessonRequestInput, Output == LessonCard { public static var createLessonRequest: Self { .init(.createLessonRequest) } }
extension Call where Input == LessonRequestInput, Output == LessonCard { public static var getLessonRequest: Self { .init(.getLessonRequest) } }
extension Call where Input == LessonAvailabilityInput, Output == LessonAvailability { public static var getLessonAvailability: Self { .init(.getLessonAvailability) } }
extension Call where Input == JoinQuoteInput, Output == JoinQuote { public static var getJoinQuote: Self { .init(.getJoinQuote) } }
extension Call where Input == LessonTakeBackInput, Output == LessonCard { public static var takeBackLessonRequest: Self { .init(.takeBackLessonRequest) } }
extension Call where Input == JoinRequestInput, Output == JoinCard { public static var getCoachJoinRequest: Self { .init(.getCoachJoinRequest) } }
extension Call where Input == AcceptJoinInput, Output == JoinCard { public static var acceptJoinRequest: Self { .init(.acceptJoinRequest) } }
extension Call where Input == WaitlistJoinInput, Output == JoinCard { public static var waitlistJoinRequest: Self { .init(.waitlistJoinRequest) } }
extension Call where Input == DeclineJoinInput, Output == JoinCard { public static var declineJoinRequest: Self { .init(.declineJoinRequest) } }
extension Call where Input == AdmitWaitlistInput, Output == AdmitResult { public static var admitWaitlisted: Self { .init(.admitBooking) } }
extension Call where Input == RemoveFromWaitlistInput, Output == WaitPlace { public static var removeFromWaitlist: Self { .init(.removeFromWaitlist) } }
extension Call where Input == NoInput, Output == WaitingLessonList { public static var listWaitingForLessons: Self { .init(.listWaitingForLessons) } }
extension Call where Input == JoinRequestInput, Output == LessonCard { public static var getCoachLessonRequest: Self { .init(.getCoachLessonRequest) } }
extension Call where Input == LessonWaitlistInput, Output == LessonCard { public static var waitlistLessonRequest: Self { .init(.waitlistLessonRequest) } }
extension Call where Input == LessonDeclineInput, Output == LessonCard { public static var declineLessonRequest: Self { .init(.declineLessonRequest) } }
extension Call where Input == LessonRemoveInput, Output == LessonCard { public static var removeLessonRequest: Self { .init(.removeLessonRequest) } }

extension APIError {
    private func typedDetail<T: Decodable>(_ key: String) -> T? {
        guard let value = details?[key], let data = try? JSONEncoder().encode(value) else { return nil }
        return try? VamoJSON.decoder().decode(T.self, from: data)
    }

    public func waitPlaceConflict() -> WaitPlace? { typedDetail("place") }
    public func joinCardConflict() -> JoinCard? { typedDetail("card") }
    public func lessonCardConflict() -> LessonCard? { typedDetail("card") }
    public func joinQuoteConflict() -> JoinQuote? { typedDetail("quote") }
    public func termsChangedConflict() -> TermsChangedConflict? {
        guard let details, let data = try? JSONEncoder().encode(details) else { return nil }
        return try? VamoJSON.decoder().decode(TermsChangedConflict.self, from: data)
    }
    public func lessonAvailabilityConflict() -> LessonAvailability? { typedDetail("availability") }
    public func openAvailabilityConflict() -> OpenAvailability? { typedDetail("openAvailability") }
    public func classFullConflict() -> ClassFullInfo? {
        if let info: ClassFullInfo = typedDetail("card") { return info }
        guard let data = try? JSONEncoder().encode(details ?? .null) else { return nil }
        return try? VamoJSON.decoder().decode(ClassFullInfo.self, from: data)
    }
    public func limitTooLowConflict() -> LimitTooLowInfo? {
        if let info: LimitTooLowInfo = typedDetail("card") { return info }
        guard let data = try? JSONEncoder().encode(details ?? .null) else { return nil }
        return try? VamoJSON.decoder().decode(LimitTooLowInfo.self, from: data)
    }
    public func clashConflict() -> ClashOther? { typedDetail("other") }
    public func bookingConflict() -> ConflictBooking? { typedDetail("booking") }
}

public enum WaitlistRequests {
    public static func idempotencyKey() -> String { UUID().uuidString }
}
