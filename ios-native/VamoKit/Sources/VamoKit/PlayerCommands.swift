import Foundation

public struct ListMessagesInput: Encodable, Sendable {
    public let threadId: String
    public let limit: Int
    public init(threadId: String, limit: Int = 200) { self.threadId = threadId; self.limit = limit }
}

public struct SetReadPositionInput: Encodable, Sendable {
    public let threadId: String
    public let throughMessageId: String
    public init(threadId: String, throughMessageId: String) { self.threadId = threadId; self.throughMessageId = throughMessageId }
}

public struct SessionIdInput: Encodable, Sendable {
    public let sessionId: String
    public init(sessionId: String) { self.sessionId = sessionId }
}

public struct CancelBookingInput: Encodable, Sendable {
    public let bookingId: String
    public let token: String?
    public let allInSeries: Bool?
    public let playerIds: [String]?
    public let version: String?
    public let reasonKey: String?
    public let note: String?
    public init(bookingId: String, token: String? = nil, allInSeries: Bool? = nil, playerIds: [String]? = nil, version: String? = nil, reasonKey: String? = nil, note: String? = nil) {
        self.bookingId = bookingId; self.token = token; self.allInSeries = allInSeries
        self.playerIds = playerIds; self.version = version; self.reasonKey = reasonKey; self.note = note
    }
}

public struct BookingInput: Encodable, Sendable {
    public let bookingId: String
    public let token: String?
    public let allInSeries: Bool?
    public init(bookingId: String, token: String? = nil, allInSeries: Bool? = nil) { self.bookingId = bookingId; self.token = token; self.allInSeries = allInSeries }
}

public struct RepeatInput: Encodable, Sendable, Equatable {
    public let untilDate: String
    public init(untilDate: String) { self.untilDate = untilDate }
}

public struct CreateBookingInput: Encodable, Sendable {
    public let sessionId: String
    public let playerIds: [String]
    public let useCredit: Bool
    public let method: PayMethod?
    public let requestId: String
    public let version: String?
    public let supersedesRequestId: String?
    public let waitlistPlayerIds: [String]?
    public let requestPlayerIds: [String]?
    public let `repeat`: RepeatInput?
    public let repeatVersion: String?
    public let sent: Bool?
    public let seenTotalCents: Int?
    public init(sessionId: String, playerIds: [String], useCredit: Bool, method: PayMethod? = nil, requestId: String, version: String? = nil, supersedesRequestId: String? = nil, waitlistPlayerIds: [String]? = nil, requestPlayerIds: [String]? = nil, `repeat`: RepeatInput? = nil, repeatVersion: String? = nil, sent: Bool? = nil, seenTotalCents: Int? = nil) {
        self.sessionId = sessionId; self.playerIds = playerIds; self.useCredit = useCredit; self.method = method; self.requestId = requestId; self.version = version; self.supersedesRequestId = supersedesRequestId; self.waitlistPlayerIds = waitlistPlayerIds; self.requestPlayerIds = requestPlayerIds; self.repeat = `repeat`; self.repeatVersion = repeatVersion; self.sent = sent; self.seenTotalCents = seenTotalCents
    }
}

public struct AcceptInviteInput: Encodable, Sendable {
    public let bookingId: String
    public let token: String?
    public let allInSeries: Bool
    public let method: PayMethod?
    public let sent: Bool?
    public let useCredit: Bool?
    public init(bookingId: String, token: String?, allInSeries: Bool, method: PayMethod? = nil, sent: Bool? = nil, useCredit: Bool? = nil) {
        self.bookingId = bookingId; self.token = token; self.allInSeries = allInSeries; self.method = method; self.sent = sent; self.useCredit = useCredit
    }
}

public struct BookingsMineInput: Encodable, Sendable {
    public let scope: String?
    public let from: String?
    public let to: String?
    public init(scope: String? = nil, from: String? = nil, to: String? = nil) { self.scope = scope; self.from = from; self.to = to }
}

public struct FindInput: Encodable, Sendable {
    public let type: String
    public let area: String?
    public let query: String?
    public init(type: String, area: String?, query: String?) { self.type = type; self.area = area; self.query = query }
}

public struct SlugInput: Encodable, Sendable {
    public let slug: String
    public init(slug: String) { self.slug = slug }
}

public struct ProviderIdInput: Encodable, Sendable {
    public let providerId: String
    public init(providerId: String) { self.providerId = providerId }
}

public struct PackageIdInput: Encodable, Sendable {
    public let packageId: String
    public init(packageId: String) { self.packageId = packageId }
}

public struct ThreadIdInput: Encodable, Sendable {
    public let threadId: String
    public let mentionPicker: Bool?
    public init(threadId: String, mentionPicker: Bool? = nil) { self.threadId = threadId; self.mentionPicker = mentionPicker }
}

public struct ThreadEventsInput: Encodable, Sendable {
    public let threadId: String
    public init(threadId: String) { self.threadId = threadId }
}

public struct ThreadLocation: Decodable, Sendable, Equatable, Identifiable {
    public let id: String
    public let title: String
    public let startsAt: Date
    public let endsAt: Date
    public let timezone: String
    public let lat: Double
    public let lng: Double
    public let address: String?
    public let session: String?
}

public struct ThreadLocations: Decodable, Sendable, Equatable {
    public let locations: [ThreadLocation]
}

public struct ThreadEventRecap: Decodable, Sendable, Equatable, Identifiable {
    public let id: String
    public let title: String
    public let detail: String
    public let date: String
    public let action: UpdateAction?
    public let secondAction: UpdateAction?
    public let kind: String?
    public let bookingId: String?
    public let inviteState: String?
    public let registrationId: String?
    public let paymentId: String?
    public let personSpans: [PersonSpan]

    private enum CodingKeys: String, CodingKey { case id, title, detail, date, action, secondAction, kind, bookingId, inviteState, registrationId, paymentId, personSpans }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        title = try c.decode(String.self, forKey: .title)
        detail = try c.decode(String.self, forKey: .detail)
        date = try c.decode(String.self, forKey: .date)
        action = try? c.decodeIfPresent(UpdateAction.self, forKey: .action)
        secondAction = try? c.decodeIfPresent(UpdateAction.self, forKey: .secondAction)
        kind = try? c.decodeIfPresent(String.self, forKey: .kind)
        bookingId = try? c.decodeIfPresent(String.self, forKey: .bookingId)
        inviteState = try? c.decodeIfPresent(String.self, forKey: .inviteState)
        registrationId = try? c.decodeIfPresent(String.self, forKey: .registrationId)
        paymentId = try? c.decodeIfPresent(String.self, forKey: .paymentId)
        personSpans = (try? c.decodeIfPresent([PersonSpan].self, forKey: .personSpans)) ?? []
    }
}

public struct ThreadEvents: Decodable, Sendable, Equatable {
    public let todayCount: Int
    public let labels: [String]
    public let recap: [ThreadEventRecap]

    public var collapsedSummary: String {
        let shown = Array(labels.prefix(3)).joined(separator: ", ")
        let tail = labels.count > 3 ? " +\(labels.count - 3)" : ""
        return "\(todayCount) updates today" + (shown.isEmpty ? "" : " · " + shown) + tail
    }
}

public struct SendMessageInput: Encodable, Sendable {
    public let threadId: String
    public let body: String
    public let mentions: [String]?
    public let mentionSpans: [MentionSpanInput]?
    public let location: SharedLocation?
    public let contact: SharedContact?
    public let quoteOf: String?
    public init(threadId: String, body: String, mentions: [String]? = nil, mentionSpans: [MentionSpanInput]? = nil, location: SharedLocation? = nil, contact: SharedContact? = nil, quoteOf: String? = nil) {
        self.threadId = threadId; self.body = body; self.mentions = mentions; self.mentionSpans = mentionSpans
        self.location = location; self.contact = contact; self.quoteOf = quoteOf
    }
}

public struct StartThreadInput: Encodable, Sendable {
    public let providerId: String?
    public let playerId: String?
    public let offeringId: String?
    public let eventId: String?
    public let registrationId: String?
    public let userId: String?
    public let sessionId: String?
    public init(providerId: String? = nil, playerId: String? = nil, offeringId: String? = nil, eventId: String? = nil, registrationId: String? = nil,
                userId: String? = nil, sessionId: String? = nil) {
        self.providerId = providerId; self.playerId = playerId; self.offeringId = offeringId
        self.eventId = eventId; self.registrationId = registrationId; self.userId = userId; self.sessionId = sessionId
    }
}

public struct PlayerIdInput: Encodable, Sendable {
    public let playerId: String
    public init(playerId: String) { self.playerId = playerId }
}

public struct AddJuniorInput: Encodable, Sendable {
    public let name: String
    public let birthYear: Int
    public let guardianConsent: Bool
    public init(name: String, birthYear: Int, guardianConsent: Bool) {
        self.name = name; self.birthYear = birthYear; self.guardianConsent = guardianConsent
    }
}

public struct UpdatePlayerInput: Encodable, Sendable {
    public let playerId: String
    public let displayName: String?
    public let birthDate: String?
    public let birthYear: Int?
    public let gender: String?
    public let ntrp: String
    public let utrSingles: String
    public let utrDoubles: String
    public let wtn: String
    public let utrProfileId: String?
    public let tier: String?

    public init(playerId: String, displayName: String?, birthDate: String?, gender: String?, ntrp: String, utrSingles: String, utrDoubles: String,
                wtn: String = "", utrProfileId: String?, tier: String? = nil, birthYear: Int? = nil) {
        self.playerId = playerId; self.displayName = displayName; self.birthDate = birthDate; self.gender = gender
        self.ntrp = ntrp; self.utrSingles = utrSingles; self.utrDoubles = utrDoubles; self.wtn = wtn; self.utrProfileId = utrProfileId
        self.birthYear = birthYear
        let typed = [ntrp, utrSingles, utrDoubles, wtn].contains { !$0.trimmingCharacters(in: .whitespaces).isEmpty }
        self.tier = typed ? nil : tier
    }

    private enum Keys: String, CodingKey { case playerId, displayName, birthDate, birthYear, gender, ntrp, utrSingles, utrDoubles, wtn, utrProfileId, tier }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: Keys.self)
        try c.encode(playerId, forKey: .playerId)
        try c.encodeIfPresent(displayName, forKey: .displayName)
        try c.encodeIfPresent(birthDate, forKey: .birthDate)
        try c.encodeIfPresent(birthYear, forKey: .birthYear)
        try c.encode(gender, forKey: .gender)
        try c.encode(ntrp, forKey: .ntrp)
        try c.encode(utrSingles, forKey: .utrSingles)
        try c.encode(utrDoubles, forKey: .utrDoubles)
        try c.encode(wtn, forKey: .wtn)
        try c.encode(utrProfileId, forKey: .utrProfileId)
        try c.encode(tier, forKey: .tier)
    }
}

extension Call where Input == SessionIdInput, Output == SessionPage { public static var getSession: Self { .init(.getSession) } }

public struct SeriesViewInput: Encodable, Sendable {
    public let offeringId: String
    public init(offeringId: String) { self.offeringId = offeringId }
}

public struct SeriesHeader: Codable, Sendable, Equatable {
    public let id: String
    public let title: String
    public let kind: String?
    public let description: String?
    public let timezone: String?
    public let providerName: String?
    public let providerSlug: String?
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        id = (try? c.decode(String.self, forKey: .id)) ?? ""
        title = (try? c.decode(String.self, forKey: .title)) ?? ""
        kind = try? c.decodeIfPresent(String.self, forKey: .kind)
        description = try? c.decodeIfPresent(String.self, forKey: .description)
        timezone = try? c.decodeIfPresent(String.self, forKey: .timezone)
        providerName = try? c.decodeIfPresent(String.self, forKey: .providerName)
        providerSlug = try? c.decodeIfPresent(String.self, forKey: .providerSlug)
    }
    private enum Keys: String, CodingKey { case id, title, kind, description, timezone, providerName, providerSlug }
}

public struct SeriesView: Codable, Sendable, Equatable {
    public let series: SeriesHeader
    public let sessions: [SessionView]
    public let signedOutNote: String?
}

extension Call where Input == SeriesViewInput, Output == SeriesView { public static var getSeries: Self { .init(.getSeries) } }
extension Call where Input == CreateBookingInput, Output == BookingCreated { public static var createBooking: Self { .init(.createBooking) } }
extension Call where Input == BookingsMineInput, Output == [MyBooking] { public static var listBookings: Self { .init(.listBookings) } }
extension Call where Input == SessionsOfferedInput, Output == [OfferedSession] { public static var listOfferedSessions: Self { .init(.listOfferedSessions) } }
extension Call where Input == BookingInput, Output == BookingDetail { public static var getBooking: Self { .init(.getBooking) } }
extension Call where Input == BookingInput, Output == CheckoutLink { public static var openBookingCheckout: Self { .init(.openBookingCheckout) } }
extension Call where Input == BookingInput, Output == CheckoutLink { public static var payBookingBalance: Self { .init(.payBookingBalance) } }
extension Call where Input == CancelBookingInput, Output == BookingCancelled { public static var cancelBooking: Self { .init(.cancelBooking) } }
extension Call where Input == MarkSentInput, Output == BookingDetail { public static var markBookingSent: Self { .init(.markBookingSent) } }
extension Call where Input == BookingInput, Output == Booking { public static var declineInvite: Self { .init(.declineInvite) } }
extension Call where Input == AcceptInviteInput, Output == InviteAccepted { public static var acceptInvite: Self { .init(.acceptInvite) } }
extension Call where Input == FindInput, Output == [ProviderCard] { public static var listCoaches: Self { .init(.listCoaches) } }
extension Call where Input == FindInput, Output == [SessionView] { public static var listSessions: Self { .init(.listSessions) } }
extension Call where Input == SlugInput, Output == PublicSchedule { public static var getCoachSchedule: Self { .init(.getCoachSchedule) } }
extension Call where Input == SlugInput, Output == CoachPageHead { public static var getCoach: Self { .init(.getCoach) } }
extension Call where Input == SlugInput, Output == [CreditPackage] { public static var listCoachPackages: Self { .init(.listCoachPackages) } }
public struct JoinInput: Encodable, Sendable {
    public let code: String
    public let playerId: String?
    public init(code: String, playerId: String? = nil) { self.code = code; self.playerId = playerId }
}

public struct InvitePage: Decodable, Sendable, Equatable {
    public let inviteUrl: String
    public let pending: [Invite]
}

extension Call where Input == JoinInput, Output == Ignored { public static var joinCoach: Self { .init(.joinCoach) } }
public struct TextInvitesInput: Encodable, Sendable {
    public struct Person: Encodable, Sendable {
        public let name: String?
        public let phone: String
        public init(name: String? = nil, phone: String) { self.name = name; self.phone = phone }
    }
    public let people: [Person]
    public init(people: [Person]) { self.people = people }
}

public struct TextInvitesResult: Decodable, Sendable, Equatable {
    public let invited: Int
    public let texted: Int?
    public let message: String
}

extension Call where Input == NoInput, Output == InvitePage { public static var getInvitePage: Self { .init(.getInvitePage) } }
extension Call where Input == TextInvitesInput, Output == TextInvitesResult { public static var textInvites: Self { .init(.textInvites) } }
public struct PackageQuoteInput: Encodable, Sendable, Equatable {
    public let packageId: String

    public init(packageId: String) { self.packageId = packageId }
}

public struct PackageQuote: Decodable, Sendable, Equatable {
    public struct Package: Decodable, Sendable, Equatable {
        public let id: String
        public let name: String
        public let credits: Int
        public let priceCents: Int
        public let durationMinutes: Int?
        public let kinds: [String]
        public let validDays: Int?
    }

    public let package: Package
    public let version: String?
    public let payOptions: [PayOption]
    public let suggestedMethod: PayMethod?
    public let payHow: PackPayHow?
}

public struct PackPayHow: Decodable, Sendable, Equatable {
    public struct Choice: Decodable, Sendable, Equatable {
        public let value: PayMethod
        public let allowed: Bool
    }

    public let venmoHandle: String?
    public let venmoQr: String?
    public let zelleQr: String?
    public let zelleContact: String?
    public let takesCash: Bool
    public let methodChoices: [Choice]
}

public struct PackageBuyInput: Encodable, Sendable, Equatable {
    public let packageId: String
    public let method: PayMethod?
    public let seenCents: Int?
    public let version: String?

    public init(packageId: String, method: PayMethod? = nil, seenCents: Int? = nil, version: String? = nil) { self.packageId = packageId; self.method = method; self.seenCents = seenCents; self.version = version }
}

public struct PackageBuyResult: Decodable, Sendable, Equatable {
    public let purchase: PackPurchaseRef?
    public let checkoutUrl: URL?
    public let message: String?
}

public struct PackPurchaseRef: Decodable, Sendable, Equatable {
    public let id: String
}

extension Call where Input == PackageQuoteInput, Output == PackageQuote { public static var quotePackage: Self { .init(.quotePackage) } }
extension Call where Input == PackageBuyInput, Output == PackageBuyResult { public static var buyPackage: Self { .init(.buyPackage) } }
extension Call where Input == NoInput, Output == [PackagePurchase] { public static var listCredits: Self { .init(.listCredits) } }
extension Call where Input == NoInput, Output == [MyCoach] { public static var listMyCoaches: Self { .init(.listMyCoaches) } }
extension Call where Input == NoInput, Output == [MessageThread] { public static var listThreads: Self { .init(.listThreads) } }
extension Call where Input == ListMessagesInput, Output == Conversation { public static var listMessages: Self { .init(.listMessages) } }
extension Call where Input == SetReadPositionInput, Output == Ignored { public static var setReadPosition: Self { .init(.setReadPosition) } }
extension Call where Input == ThreadEventsInput, Output == ThreadEvents { public static var getThreadEvents: Self { .init(.getThreadEvents) } }
extension Call where Input == ThreadEventsInput, Output == ThreadLocations { public static var listThreadLocations: Self { .init(.listThreadLocations) } }
extension Call where Input == SendMessageInput, Output == ChatMessage { public static var sendMessage: Self { .init(.sendMessage) } }
extension Call where Input == StartThreadInput, Output == ThreadStarted { public static var startThread: Self { .init(.startThread) } }
extension Call where Input == NoInput, Output == Ignored { public static var markNotificationsRead: Self { .init(.markNotificationsRead) } }
extension Call where Input == NoInput, Output == [Player] { public static var listPlayers: Self { .init(.listPlayers) } }
extension Call where Input == AddJuniorInput, Output == Player { public static var addJunior: Self { .init(.addJunior) } }
extension Call where Input == PlayerIdInput, Output == Ignored { public static var removeJunior: Self { .init(.removeJunior) } }
extension Call where Input == UpdatePlayerInput, Output == Player { public static var updatePlayer: Self { .init(.updatePlayer) } }
