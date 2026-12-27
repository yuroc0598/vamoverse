import Foundation

public struct SessionView: Codable, Sendable, Equatable, Identifiable, Hashable {
    public let id: String
    public let offeringId: String
    public let providerId: String
    public let providerSlug: String
    public let providerName: String
    public let kind: String
    public let title: String
    public let description: String?
    public let audience: String
    public let startsAt: Date
    public let endsAt: Date
    public let timezone: String
    public let capacity: Int
    public let priceCents: Int
    public let methods: [PayMethod]
    public let cardTiming: String?
    public let takesCards: Bool?
    public let payOptions: [PayOption]?
    public let acceptsCredits: Bool
    public let levelSystem: String?
    public let levelMin: Double?
    public let levelMax: Double?
    public let levelTiers: [String]?
    public let ageMin: Int?
    public let ageMax: Int?
    public let status: String
    public let cancelReason: String?
    public let courtStatus: String?
    public let courtConfirmation: String?
    public let clash: String?
    public let locationName: String?
    public let locationAddress: String?
    public let locationNote: String?
    public let note: String?
    public let seatsTaken: Int
    public let waitlistCount: Int
    public let requestedCount: Int?
    public let started: Bool?
    public let ended: Bool?
    public let actions: SessionActions?
    public let courtBookingUrl: String?
    public let courtBookingNote: String?
    public let cancelWindowHours: Int
    public let oneTime: Bool?
    public let invitedCount: Int?
    public let offeredCount: Int?
    public var bookedCount: Int { max(0, seatsTaken - (invitedCount ?? 0) - (offeredCount ?? 0)) }
    public let queueText: String?
    public let seatsText: String?
    public let statusLabel: String?
    public let cancelConfirm: String?
    public let rainOutConfirm: String?
    public let whoText: String?
    public let inviteText: String?
    public let lateCancelFeePct: Int
    public let noShowFeePct: Int
    public let mine: String?
    public let mineChild: MineChildField?
    public let invitees: [SessionInvitee]?
    public let isInvite: Bool?
    public let eventId: String?
    public let optionId: String?
    public let eventTitle: String?
    public let focus: SessionFocus?
    public let priceFromCents: Int?

    public let changeCounts: ChangeCounts?
    public let moveRequest: MoveCard?
    public var isFull: Bool { seatsTaken >= capacity }
    public var isCancelled: Bool { status == "cancelled" }
    public var invitePending: Bool { isInvite == true }
    /// Camp-day Move button: the lesson `change` flag is always false for camp days, so gate on event edit rights instead.
    public func dayMoveShown(now: Date, canEditEvent: Bool?) -> Bool {
        eventId != nil
            && status != "cancelled"
            && now < startsAt
            && moveRequest?.isOpen != true
            && canEditEvent != false
    }
}

public struct SessionActions: Codable, Sendable, Equatable, Hashable {
    public let change: Bool
    public let cancel: Bool
    public let rainOut: Bool
    public let addStudent: Bool?
    public let addEveryWeek: Bool?
    public let editSeries: Bool?
}

public struct Player: Codable, Sendable, Equatable, Identifiable, Hashable {
    public let id: String
    public let userId: String?
    public let guardianUserId: String?
    public let displayName: String
    public let birthDate: String?
    public let gender: String?
    public let utrSingles: Double?
    public let utrDoubles: Double?
    public let ntrp: Double?
    public let wtn: Double?
    public let utrProfileId: String?
    public let ratings: [Rating]?
    public let tier: String?
    public let needsRatingOrTier: Bool?
    public let eligibility: Eligibility?
    public let photoUrl: String?
    public let upcomingCount: Int?
    public let settling: Bool?
    public let birthYear: Int?
    public let openRequests: [FamilyOpenRequest]?
    public let coaches: [FamilyCoach]?

    public var isJunior: Bool { guardianUserId != nil }
}

public struct FamilyOpenRequest: Codable, Sendable, Equatable, Hashable {
    public let coachName: String
    public let providerId: String
}

public struct FamilyCoach: Codable, Sendable, Equatable, Hashable {
    public let providerId: String
    public let name: String
}

public struct Eligibility: Codable, Sendable, Equatable, Hashable {
    public let eligible: Bool
    public let needsApproval: Bool?
    public let reason: String?
    public let message: String?
}

public struct Booking: Codable, Sendable, Equatable, Identifiable, Hashable {
    public let id: String
    public let sessionId: String
    public let offeringId: String
    public let providerId: String
    public let playerId: String?
    public let playerName: String
    public let status: String
    public let payMethod: PayMethod?
    public let cardTiming: String?
    public let processingFeeCents: Int
    public let priceCents: Int
    public let paymentStatus: String
    public let holdExpiresAt: Date?
    public let offerExpiresAt: Date?
    public let createdAt: Date
    public let rescheduledFrom: String?
    public let rescheduledBy: String?
    public let movedByCoach: Bool?
    public let cancelReasonKey: String?
    public let cancelNote: String?
    public let position: Int?

    public static let openStatuses: Set<String> = ["held", "invited", "requested", "confirmed", "waitlisted", "offered"]
    public var isOpen: Bool { Self.openStatuses.contains(status) }
}

public struct MyBooking: Decodable, Sendable, Equatable, Identifiable {
    public struct InviteGroup: Decodable, Sendable, Equatable {
        public let text: String
        public let count: Int
        public let actionLabel: String?
    }
    public let booking: Booking
    public let priceText: String?
    public let inviteGroup: InviteGroup?
    public let session: SessionView
    public let canShowPayerCardStatus: Bool?
    public var id: String { booking.id }

    private enum Keys: String, CodingKey { case session, priceText, inviteGroup, canShowPayerCardStatus }

    public init(from decoder: Decoder) throws {
        booking = try Booking(from: decoder)
        let c = try decoder.container(keyedBy: Keys.self)
        session = try c.decode(SessionView.self, forKey: .session)
        priceText = try c.decodeIfPresent(String.self, forKey: .priceText)
        inviteGroup = try c.decodeIfPresent(InviteGroup.self, forKey: .inviteGroup)
        canShowPayerCardStatus = (try? c.decodeIfPresent(Bool.self, forKey: .canShowPayerCardStatus)) ?? nil
    }
}

public struct PlannedCharge: Decodable, Sendable, Equatable {
    public let amountCents: Int
    public let processingFeeCents: Int
    public let totalCents: Int
    public let chargeAt: Date
}

public struct BookingDetail: Decodable, Sendable, Equatable {
    public struct ConfirmAll: Decodable, Sendable, Equatable {
        public let count: Int
        public let allLabel: String
        public let oneLabel: String
        public let subtotalCents: Int?
        public let feeCents: Int?
        public let totalCents: Int?
        public let method: PayMethod?
        public let even: Bool?
        public let unitCents: Int?
        public struct Series: Decodable, Sendable, Equatable {
            public let method: PayMethod
            public let totalCents: Int
            public let feeCents: Int
            public let unitCents: Int?
            public let even: Bool
        }
        public let series: [Series]?
    }

    public let confirmAll: ConfirmAll?
    public struct Invite: Decodable, Sendable, Equatable {
        public struct CardAtBooking: Decodable, Sendable, Equatable {
            public let label: String
            public let note: String?
        }
        public let payOptions: [PayOption]
        public let preferredMethod: PayMethod?
        public let payTitle: String?
        public let cardAtBooking: CardAtBooking?
        public let seriesText: String?
        public struct SaveCard: Decodable, Sendable, Equatable {
            public let allLabel: String
            public let oneLabel: String
        }
        public let saveCard: SaveCard?
    }
    public let priceText: String?
    public let coachPhoto: String?
    public let cancelLabel: String?
    public let cancelConfirm: String?
    public let calendarUrl: String?
    public let claimState: ClaimState?
    public let changeMethod: ChangeMethodChoice?
    public let order: OrderSummary?
    public struct CancelAll: Decodable, Sendable, Equatable {
        public let label: String
        public let count: Int
        public let confirm: String
    }
    public let cancelAll: CancelAll?
    public let invite: Invite?
    public struct SeriesWaiting: Decodable, Sendable, Equatable {
        public let text: String
        public let nextBookingId: String
        public let nextLabel: String
        public let nextToken: String?
    }
    public let seriesWaiting: SeriesWaiting?
    public let summaryText: String?
    public let confirmationTitle: String?
    public struct CancelTerms: Decodable, Sendable, Equatable {
        public let late: Bool
        public let refundCents: Int
        public let feeCents: Int
        public let claimBackCents: Int
        public let summary: String
        public let rule: String?
    }

    public struct Headline: Decodable, Sendable, Equatable {
        public let tone: String
        public let title: String
        public let body: String?
    }

    public let booking: Booking
    public let session: SessionView
    public let focus: SessionFocus?
    public let playerName: String
    public let pendingPayment: Bool
    public let refundedCents: Int
    public let paidCents: Int
    public let paidFeeCents: Int?
    public let balanceDueCents: Int?
    public let orderStatus: OrderStatus?
    public struct HoldNotice: Decodable, Sendable, Equatable {
        public let expiresAt: Date?
        public let text: String
        public let payLabel: String
        public let letGoLabel: String?
    }
    public let hold: HoldNotice?
    public let payFor: PayFor?
    public let plannedCharge: PlannedCharge?
    public let canPayBalance: Bool?
    public let payByCard: PayByCard?
    public let howToPay: HowToPay?
    public let refundDirect: RefundDirect?
    public let refundSent: RefundSent?
    public let access: String
    public let cancelTerms: CancelTerms?
    public let headline: Headline
    public let prepaidLessonsLeft: Int?
    public let rescheduledFrom: String?
    public let rescheduledBy: String?
    public let moveAsk: MoveAsk?
    public let paymentReview: PaymentReview?
    public let change: BookingChange?
    public let moveRequest: MoveCard?
    public let cancelQuote: CancelQuote?
    public let waitPlace: WaitPlace?
    public let joinCard: JoinCard?
    public let lessonRequestCard: LessonCard?

    public struct MoveAsk: Decodable, Sendable, Equatable {
        public let text: String
        public let okLabel: String
        public let cantLabel: String
    }
}

public struct SessionPage: Decodable, Sendable, Equatable {
    public struct ExistingBooking: Decodable, Sendable, Equatable {
        public let id: String
        public let playerId: String?
        public let status: String
    }

    public let session: SessionView
    public let focus: SessionFocus?
    public let family: [Player]
    public let bookings: [ExistingBooking]
    public let credits: Int
    public let suggestedMethod: String?
    public let isOwner: Bool
    public let bookable: Bool
    public let invited: Bool?
    public let invitedPlayers: [InvitedPlayer]?
    public let busyText: String?
    public let signedOutNote: String?
    public let howToPay: HowToPay?

    public var activeBooking: ExistingBooking? { bookings.first { Booking.openStatuses.contains($0.status) } }
}

public struct ProviderCard: Decodable, Sendable, Equatable, Identifiable {
    public let id: String
    public let slug: String
    public let name: String
    public let headline: String?
    public let homeArea: String?
    public let offersCoaching: Bool
    public let offersHitting: Bool
    public let ratePrivateCents: Int?
    public let rateHittingCents: Int?
    public let safetyVerified: Bool
    public let ownNtrp: Double?
    public let ownUtr: Double?
    public let nextOpening: Date?
    public let ratings: [Rating]?
    public let tier: String?
}

public struct PublicSchedule: Decodable, Sendable, Equatable {
    public struct Provider: Decodable, Sendable, Equatable {
        public let id: String
        public let userId: String?
        public let slug: String
        public let displayName: String
        public let username: String?
        public let avatarUrl: String?
        public let offersCoaching: Bool
        public let offersHitting: Bool
        public let headline: String?
        public let bio: String?
        public let homeArea: String?
        public let timezone: String
        public let ratePrivateCents: Int?
        public let rateJuniorPrivateCents: Int?
        public let rateHittingCents: Int?
        public let cancelWindowHours: Int
        public let lateCancelFeePct: Int
        public let noShowFeePct: Int
        public let safetyVerified: Bool
        public let acceptsPayments: Bool
        public let certifications: [PublicCertification]?
        public let ratings: [Rating]?
        public let tier: String?
        public let roleLabel: String?
        public let aboutMe: String?
        public let blocked: String?
    }

    public struct PublicCourt: Decodable, Sendable, Equatable, Identifiable {
        public let id: String
        public let name: String
    }

    public let provider: Provider
    public let sessions: [SessionView]
    public let events: [EventCard]?
    public let courts: [PublicCourt]?
    /// Pair-block state, TOP-LEVEL on schedule.public (siblings of provider/
    /// sessions). Provider.blocked is legacy and stays as fallback.
    public let blocked: String?
}

public struct CreditPackage: Decodable, Sendable, Equatable, Identifiable {
    public let id: String
    public let name: String
    public let credits: Int
    public let priceCents: Int
    public let processingFeeCents: Int
    public let totalCents: Int
    public let validDays: Int?
    public let durationMinutes: Int?
    public let kinds: [String]
    public let blocked: String?
}

public struct PackagePurchase: Decodable, Sendable, Equatable, Identifiable {
    public let id: String
    public let providerId: String
    public let providerName: String
    public let name: String
    public let creditsTotal: Int
    public let creditsUsed: Int
    public let status: String
    public let expiresAt: Date?

    public var creditsLeft: Int { creditsTotal - creditsUsed }
    public var isUsable: Bool { status == "active" && creditsUsed < creditsTotal }
}

public struct CoachNextLesson: Decodable, Sendable, Equatable {
    public let id: String
    public let ref: String
    public let kind: String
    public let title: String
    public let startsAt: Date
    public let childName: String?
}

public struct MyCoachPack: Decodable, Sendable, Equatable, Identifiable {
    public let id: String
    public let label: String
    public let left: Int
    public let of: Int
    public let expiresAt: Date?
}

public struct MyCoach: Decodable, Sendable, Equatable, Identifiable {
    public let providerId: String
    public let slug: String
    public let name: String
    public let photoUrl: String?
    public let roleLabel: String
    public let headline: String?
    public let nextLesson: CoachNextLesson?
    public let prepaidLeft: Int
    public let packs: [MyCoachPack]
    public let bookPath: String
    public let messagePath: String?
    public var id: String { providerId }

    public init(providerId: String, slug: String, name: String, photoUrl: String? = nil, roleLabel: String = "", headline: String? = nil, nextLesson: CoachNextLesson? = nil, prepaidLeft: Int = 0, packs: [MyCoachPack] = [], bookPath: String = "", messagePath: String? = nil) {
        self.providerId = providerId
        self.slug = slug
        self.name = name
        self.photoUrl = photoUrl
        self.roleLabel = roleLabel
        self.headline = headline
        self.nextLesson = nextLesson
        self.prepaidLeft = prepaidLeft
        self.packs = packs
        self.bookPath = bookPath
        self.messagePath = messagePath
    }
}

public struct CoachPageHead: Decodable, Sendable, Equatable {
    public let userId: String?
    public let follow: DirectFollowState?
    public let prices: [PagePrice]

    private enum Keys: String, CodingKey { case userId, follow, prices }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        userId = try c.decodeIfPresent(String.self, forKey: .userId)
        follow = (try? c.decodeIfPresent(DirectFollowState.self, forKey: .follow)) ?? nil
        prices = try c.decodeIfPresent([PagePrice].self, forKey: .prices) ?? []
    }
}

public struct PagePrice: Decodable, Sendable, Equatable {
    public let label: String
    public let priceText: String
    public let durationMinutes: Int?
}

public enum OfferRates {
    public static func kind(label: String) -> String {
        if label == "Private" || label == "Junior private" { return "lesson" }
        if label == "Paid hitting" { return "hitting" }
        return "group"
    }

    public static func title(label: String, minutes: Int?) -> String {
        if label == "Group, up to 4 players" { return "Group · 2 players" }
        if let minutes, minutes > 0 { return "\(label) \(minutes) min" }
        return label
    }

    public static func price(_ price: PagePrice) -> String {
        kind(label: price.label) == "group" ? "\(price.priceText) per player" : price.priceText
    }
}

public struct ThreadPhotoTile: Decodable, Sendable, Equatable {
    public let photoUrl: String?

    public init(photoUrl: String?) { self.photoUrl = photoUrl }
}

public struct ThreadEventDates: Decodable, Sendable, Equatable {
    public let startDate: String
    public let endDate: String

    public init(startDate: String, endDate: String) { self.startDate = startDate; self.endDate = endDate }
}

public struct MessageThread: Decodable, Sendable, Equatable, Identifiable {
    public let id: String
    public let kind: String
    public let title: String
    public let username: String?
    public let photoUrl: String?
    public let subtitle: String?
    public let providerId: String?
    public let mode: String?
    public let muted: Bool
    public let past: Bool
    public let lastMessageAt: Date?
    public let lastMessage: String?
    public let lastMessageMine: Bool
    public let mentionSpans: [MentionSpan]?
    public let photoTiles: [ThreadPhotoTile]
    public let unread: Int
    public let swipeLeft: String?
    public let eventDates: ThreadEventDates?
    public let needsAction: Bool
    public let sessionId: String?
    public let offeringId: String?
    public let sessionStartsAt: Date?
    public let sessionEndsAt: Date?
    public let sessionTimezone: String?
    public let nextOccurrenceSessionId: String?
    public let viewerBookingId: String?
    public let viewerRegistrationId: String?
    public let pairBlocked: Bool?
    public let showUsername: Bool?
    public let datesCount: Int?
    public let people: [ThreadPerson]
    public let pinned: Bool

    public init(id: String, kind: String, title: String, username: String? = nil, photoUrl: String? = nil, subtitle: String? = nil,
                providerId: String? = nil, mode: String? = nil, muted: Bool = false, past: Bool = false, lastMessageAt: Date? = nil,
                lastMessage: String? = nil, unread: Int = 0, swipeLeft: String? = nil, lastMessageMine: Bool = false, mentionSpans: [MentionSpan]? = nil, photoTiles: [ThreadPhotoTile] = [],
                eventDates: ThreadEventDates? = nil, needsAction: Bool = false, sessionId: String? = nil, offeringId: String? = nil,
                sessionStartsAt: Date? = nil, sessionEndsAt: Date? = nil, sessionTimezone: String? = nil,
                nextOccurrenceSessionId: String? = nil, viewerBookingId: String? = nil, viewerRegistrationId: String? = nil,
                pairBlocked: Bool? = nil, showUsername: Bool? = nil, datesCount: Int? = nil, people: [ThreadPerson] = [], pinned: Bool = false) {
        self.id = id; self.kind = kind; self.title = title; self.username = username; self.photoUrl = photoUrl; self.subtitle = subtitle
        self.providerId = providerId; self.mode = mode; self.muted = muted; self.past = past; self.lastMessageAt = lastMessageAt
        self.lastMessage = lastMessage; self.unread = unread; self.swipeLeft = swipeLeft
        self.lastMessageMine = lastMessageMine; self.mentionSpans = MentionText.validated(mentionSpans, in: lastMessage ?? ""); self.photoTiles = photoTiles; self.eventDates = eventDates; self.needsAction = needsAction
        self.sessionId = sessionId; self.offeringId = offeringId
        self.sessionStartsAt = sessionStartsAt; self.sessionEndsAt = sessionEndsAt; self.sessionTimezone = sessionTimezone
        self.nextOccurrenceSessionId = nextOccurrenceSessionId; self.viewerBookingId = viewerBookingId
        self.viewerRegistrationId = viewerRegistrationId; self.pairBlocked = pairBlocked; self.showUsername = showUsername; self.datesCount = datesCount; self.people = people; self.pinned = pinned
    }

    private enum Keys: String, CodingKey {
        case id, kind, title, username, photoUrl, subtitle, providerId, mode, muted, past, lastMessageAt, lastMessage, lastMessageMine, mentionSpans, photoTiles, unread, swipeLeft, eventDates, needsAction, sessionId, offeringId, sessionStartsAt, sessionEndsAt, sessionTimezone, nextOccurrenceSessionId, viewerBookingId, viewerRegistrationId, pairBlocked, showUsername, datesCount, people, pinned
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        self.init(id: try c.decode(String.self, forKey: .id), kind: try c.decode(String.self, forKey: .kind), title: try c.decode(String.self, forKey: .title),
                  username: try c.decodeIfPresent(String.self, forKey: .username), photoUrl: try c.decodeIfPresent(String.self, forKey: .photoUrl),
                  subtitle: try c.decodeIfPresent(String.self, forKey: .subtitle), providerId: try c.decodeIfPresent(String.self, forKey: .providerId),
                  mode: try c.decodeIfPresent(String.self, forKey: .mode), muted: try c.decodeIfPresent(Bool.self, forKey: .muted) ?? false,
                  past: try c.decodeIfPresent(Bool.self, forKey: .past) ?? false, lastMessageAt: try c.decodeIfPresent(Date.self, forKey: .lastMessageAt),
                  lastMessage: try c.decodeIfPresent(String.self, forKey: .lastMessage), unread: try c.decodeIfPresent(Int.self, forKey: .unread) ?? 0,
                  swipeLeft: try? c.decodeIfPresent(String.self, forKey: .swipeLeft),
                  lastMessageMine: try c.decodeIfPresent(Bool.self, forKey: .lastMessageMine) ?? false,
                  mentionSpans: try c.decodeIfPresent([MentionSpan].self, forKey: .mentionSpans),
                  photoTiles: try c.decodeIfPresent([ThreadPhotoTile].self, forKey: .photoTiles) ?? [],
                  eventDates: try? c.decodeIfPresent(ThreadEventDates.self, forKey: .eventDates),
                  needsAction: try c.decodeIfPresent(Bool.self, forKey: .needsAction) ?? false,
                  sessionId: try c.decodeIfPresent(String.self, forKey: .sessionId),
                  offeringId: try c.decodeIfPresent(String.self, forKey: .offeringId),
                  sessionStartsAt: try c.decodeIfPresent(Date.self, forKey: .sessionStartsAt),
                  sessionEndsAt: try c.decodeIfPresent(Date.self, forKey: .sessionEndsAt),
                  sessionTimezone: try c.decodeIfPresent(String.self, forKey: .sessionTimezone),
                  nextOccurrenceSessionId: try c.decodeIfPresent(String.self, forKey: .nextOccurrenceSessionId),
                  viewerBookingId: try c.decodeIfPresent(String.self, forKey: .viewerBookingId),
                  viewerRegistrationId: try c.decodeIfPresent(String.self, forKey: .viewerRegistrationId),
                  pairBlocked: try c.decodeIfPresent(Bool.self, forKey: .pairBlocked),
                  showUsername: try c.decodeIfPresent(Bool.self, forKey: .showUsername),
                  datesCount: try c.decodeIfPresent(Int.self, forKey: .datesCount),
                  people: try c.decodeIfPresent([ThreadPerson].self, forKey: .people) ?? [],
                  pinned: try c.decodeIfPresent(Bool.self, forKey: .pinned) ?? false)
    }
}

public struct Conversation: Decodable, Sendable, Equatable {
    public struct Thread: Decodable, Sendable, Equatable {
        public let id: String
        public let title: String
        public let kind: String
        public let subtitle: String?
        public let muted: Bool?
        public let coach: Bool?
        public let cantSend: String?
        public let cantSendReason: String?
        public let replyPrivately: ReplyPrivate?
        public let peer: ChatPeer?
        public let notify: NotifySetting?
        public let canBlock: Bool?
        public let iBlocked: Bool?
        public let mode: String?
        public let username: String?
        public let admin: Bool?
        public let nextOccurrenceSessionId: String?
        public let viewerBookingId: String?
        public let viewerRegistrationId: String?
        public let pairBlocked: Bool?
        public let needsAction: Bool?
        public let sessionId: String?
        public let offeringId: String?
        public let eventId: String?
        public let follow: DirectFollowState?
        public let comingBooking: Bool?
        public let messagesLeft: Int?
        public let showUsername: Bool?
        public let players: Int?
        public let people: [ThreadPerson]
        public let dates: [ThreadDate]
        public let pins: [ThreadPin]
        public let pinned: Bool
        public var displayTitle: String { kind == "offering" ? "👥 \(title)" : title }

        public init(id: String, title: String, kind: String, subtitle: String? = nil, muted: Bool? = nil, coach: Bool? = nil, cantSend: String? = nil, cantSendReason: String? = nil, replyPrivately: ReplyPrivate? = nil, peer: ChatPeer? = nil, notify: NotifySetting? = nil, canBlock: Bool? = nil, iBlocked: Bool? = nil, mode: String? = nil, username: String? = nil, admin: Bool? = nil, nextOccurrenceSessionId: String? = nil, viewerBookingId: String? = nil, viewerRegistrationId: String? = nil, pairBlocked: Bool? = nil, needsAction: Bool? = nil, sessionId: String? = nil, offeringId: String? = nil, eventId: String? = nil, follow: DirectFollowState? = nil, comingBooking: Bool? = nil, messagesLeft: Int? = nil, showUsername: Bool? = nil, players: Int? = nil, people: [ThreadPerson] = [], dates: [ThreadDate] = [], pins: [ThreadPin] = [], pinned: Bool = false) {
            self.mode = mode
            self.admin = admin
            self.id = id; self.title = title; self.kind = kind; self.subtitle = subtitle; self.muted = muted; self.coach = coach; self.cantSend = cantSend; self.cantSendReason = cantSendReason; self.replyPrivately = replyPrivately; self.peer = peer; self.notify = notify; self.canBlock = canBlock; self.iBlocked = iBlocked; self.username = username
            self.nextOccurrenceSessionId = nextOccurrenceSessionId
            self.viewerBookingId = viewerBookingId
            self.viewerRegistrationId = viewerRegistrationId
            self.needsAction = needsAction
            self.sessionId = sessionId
            self.offeringId = offeringId
            self.eventId = eventId
            self.follow = follow
            self.comingBooking = comingBooking
            self.messagesLeft = messagesLeft
            self.showUsername = showUsername
            self.pairBlocked = pairBlocked
            self.players = players
            self.people = people
            self.dates = dates
            self.pins = pins
            self.pinned = pinned
        }

        public func keepingCapabilities(of known: Thread?) -> Thread {
            guard let known, known.id == id else { return self }
            return Thread(id: id, title: title, kind: kind, subtitle: subtitle, muted: muted, coach: coach ?? known.coach, cantSend: cantSend, cantSendReason: cantSendReason ?? known.cantSendReason, replyPrivately: replyPrivately ?? known.replyPrivately, peer: peer ?? known.peer, notify: notify, canBlock: canBlock ?? known.canBlock, iBlocked: iBlocked ?? known.iBlocked, mode: mode, username: username, admin: admin, nextOccurrenceSessionId: nextOccurrenceSessionId ?? known.nextOccurrenceSessionId, viewerBookingId: viewerBookingId ?? known.viewerBookingId, viewerRegistrationId: viewerRegistrationId ?? known.viewerRegistrationId, pairBlocked: pairBlocked ?? known.pairBlocked, needsAction: needsAction ?? known.needsAction, sessionId: sessionId ?? known.sessionId, offeringId: offeringId ?? known.offeringId, eventId: eventId ?? known.eventId, follow: follow ?? known.follow, comingBooking: comingBooking ?? known.comingBooking, messagesLeft: messagesLeft ?? known.messagesLeft, showUsername: showUsername ?? known.showUsername, players: players ?? known.players, people: people.isEmpty ? known.people : people, dates: dates.isEmpty ? known.dates : dates, pins: pins.isEmpty ? known.pins : pins, pinned: pinned)
        }

        private enum Keys: String, CodingKey { case id, title, kind, subtitle, muted, coach, cantSend, cantSendReason, replyPrivately, peer, canBlock, iBlocked, mode, username, admin, nextOccurrenceSessionId, viewerBookingId, viewerRegistrationId, pairBlocked, needsAction, sessionId, offeringId, eventId, follow, comingBooking, messagesLeft, showUsername, players, people, dates, pins, pinned }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: Keys.self)
            id = try c.decode(String.self, forKey: .id)
            title = try c.decode(String.self, forKey: .title)
            kind = try c.decode(String.self, forKey: .kind)
            subtitle = (try? c.decodeIfPresent(String.self, forKey: .subtitle)) ?? nil
            muted = (try? c.decodeIfPresent(Bool.self, forKey: .muted)) ?? nil
            coach = (try? c.decodeIfPresent(Bool.self, forKey: .coach)) ?? nil
            cantSend = (try? c.decodeIfPresent(String.self, forKey: .cantSend)) ?? nil
            cantSendReason = (try? c.decodeIfPresent(String.self, forKey: .cantSendReason)) ?? nil
            replyPrivately = (try? c.decodeIfPresent(ReplyPrivate.self, forKey: .replyPrivately)) ?? nil
            peer = (try? c.decodeIfPresent(ChatPeer.self, forKey: .peer)) ?? nil
            canBlock = (try? c.decodeIfPresent(Bool.self, forKey: .canBlock)) ?? nil
            iBlocked = (try? c.decodeIfPresent(Bool.self, forKey: .iBlocked)) ?? nil
            username = (try? c.decodeIfPresent(String.self, forKey: .username)) ?? nil
            admin = (try? c.decodeIfPresent(Bool.self, forKey: .admin)) ?? nil
            nextOccurrenceSessionId = (try? c.decodeIfPresent(String.self, forKey: .nextOccurrenceSessionId)) ?? nil
            viewerBookingId = (try? c.decodeIfPresent(String.self, forKey: .viewerBookingId)) ?? nil
            viewerRegistrationId = (try? c.decodeIfPresent(String.self, forKey: .viewerRegistrationId)) ?? nil
            pairBlocked = (try? c.decodeIfPresent(Bool.self, forKey: .pairBlocked)) ?? nil
            needsAction = (try? c.decodeIfPresent(Bool.self, forKey: .needsAction)) ?? nil
            sessionId = (try? c.decodeIfPresent(String.self, forKey: .sessionId)) ?? nil
            offeringId = (try? c.decodeIfPresent(String.self, forKey: .offeringId)) ?? nil
            eventId = (try? c.decodeIfPresent(String.self, forKey: .eventId)) ?? nil
            follow = (try? c.decodeIfPresent(DirectFollowState.self, forKey: .follow)) ?? nil
            comingBooking = (try? c.decodeIfPresent(Bool.self, forKey: .comingBooking)) ?? nil
            messagesLeft = (try? c.decodeIfPresent(Int.self, forKey: .messagesLeft)) ?? nil
            showUsername = (try? c.decodeIfPresent(Bool.self, forKey: .showUsername)) ?? nil
            players = (try? c.decodeIfPresent(Int.self, forKey: .players)) ?? nil
            people = (try? c.decodeIfPresent([ThreadPerson].self, forKey: .people)) ?? []
            dates = (try? c.decodeIfPresent([ThreadDate].self, forKey: .dates)) ?? []
            pins = (try? c.decodeIfPresent([ThreadPin].self, forKey: .pins)) ?? []
            pinned = (try? c.decodeIfPresent(Bool.self, forKey: .pinned)) ?? false
            notify = try? NotifySetting(from: decoder)
            let rawMode = (try? c.decodeIfPresent(String.self, forKey: .mode)) ?? nil
            mode = rawMode == "chat" || rawMode == "announcement" ? rawMode : nil
        }
    }

    public let thread: Thread
    public let messages: [ChatMessage]
    public let nextCursor: String?

    public init(thread: Thread, messages: [ChatMessage], nextCursor: String? = nil) {
        self.thread = thread
        self.messages = messages
        self.nextCursor = nextCursor
    }
}

public enum ChatShownAs: String, Sendable, Equatable {
    case real
    case alias
}

public enum ChatProfileTarget: Sendable, Equatable {
    case provider(slug: String)
    case person(playerId: String)
    case account(userId: String)
}

public struct ThreadPerson: Codable, Sendable, Equatable, Identifiable {
    public let playerId: String
    public let name: String
    public var id: String { playerId }
    public init(playerId: String, name: String) { self.playerId = playerId; self.name = name }
    private enum Keys: String, CodingKey { case playerId, name }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        playerId = (try? c.decode(String.self, forKey: .playerId)) ?? ""
        name = (try? c.decode(String.self, forKey: .name)) ?? ""
    }
}

public struct MessageBroadcast: Decodable, Sendable, Equatable {
    public let id: String
    public let deleted: Bool?
    public let current: Bool?

    public init(id: String, deleted: Bool? = nil, current: Bool? = nil) {
        self.id = id; self.deleted = deleted; self.current = current
    }
}

public struct ChatMessage: Decodable, Sendable, Equatable, Identifiable {
    public let id: String
    public let senderName: String
    public let body: String
    public let createdAt: Date
    public let mine: Bool
    public let kind: String?
    public let senderPhotoUrl: String?
    public let senderShownAs: ChatShownAs?
    public let senderProfile: ChatProfileTarget?
    public let mentionSpans: [MentionSpan]?
    public let isAnnouncement: Bool
    public let updateKind: String?
    public let updateTitle: String?
    public let updateDetail: String?
    public let updateAction: UpdateAction?
    public let secondAction: UpdateAction?
    public let updateBookingId: String?
    public let updateInviteState: String?
    public let updateInviteKind: String?
    public let updateRegistrationId: String?
    public let moveCard: MoveCard?
    public let inviteCard: InviteCard?
    public let joinCard: JoinCard?
    public let lessonRequestCard: LessonCard?
    public let cohostInvite: CohostCard?
    public let sentViaAgent: String?
    public let personSpans: [PersonSpan]
    public let paymentId: String?
    public let location: SharedLocation?
    public let contact: SharedContact?
    public let quote: MessageQuote?
    public let editedAt: Date?
    public let deleted: Bool
    public let reactions: [MessageReaction]
    public let can: MessageCan?
    public let parentOf: [MessageParent]?
    public let broadcastId: String?
    public let broadcastCurrent: Bool?
    public let broadcast: MessageBroadcast?

    public var displayText: AttributedString { MentionText.attributed(body: body, spans: mentionSpans) }
    public var displayString: String { MentionText.plain(body: body, spans: mentionSpans) }

    public init(id: String, senderName: String, body: String, createdAt: Date, mine: Bool, kind: String? = nil, senderPhotoUrl: String? = nil,
                senderShownAs: ChatShownAs? = nil, senderProfile: ChatProfileTarget? = nil, mentionSpans: [MentionSpan]? = nil, isAnnouncement: Bool = false,
                updateKind: String? = nil, updateTitle: String? = nil, updateDetail: String? = nil, updateAction: UpdateAction? = nil, secondAction: UpdateAction? = nil,
                updateBookingId: String? = nil, updateInviteState: String? = nil, updateInviteKind: String? = nil, updateRegistrationId: String? = nil, moveCard: MoveCard? = nil, inviteCard: InviteCard? = nil, joinCard: JoinCard? = nil, lessonRequestCard: LessonCard? = nil, cohostInvite: CohostCard? = nil, sentViaAgent: String? = nil, personSpans: [PersonSpan] = [], paymentId: String? = nil, location: SharedLocation? = nil, contact: SharedContact? = nil,
                quote: MessageQuote? = nil, editedAt: Date? = nil, deleted: Bool = false, reactions: [MessageReaction] = [], can: MessageCan? = nil, parentOf: [MessageParent]? = nil, broadcastId: String? = nil, broadcastCurrent: Bool? = nil, broadcast: MessageBroadcast? = nil) {
        self.id = id; self.senderName = senderName; self.body = body; self.createdAt = createdAt; self.mine = mine; self.kind = kind
        self.senderPhotoUrl = senderPhotoUrl; self.senderShownAs = senderShownAs; self.senderProfile = senderProfile
        self.mentionSpans = MentionText.isTextKind(kind) ? MentionText.validated(mentionSpans, in: body) : nil
        self.isAnnouncement = isAnnouncement && MentionText.isTextKind(kind)
        self.updateKind = updateKind; self.updateTitle = updateTitle; self.updateDetail = updateDetail; self.updateAction = updateAction; self.secondAction = secondAction
        self.updateBookingId = updateBookingId
        self.updateInviteState = updateInviteState
        self.updateInviteKind = updateInviteKind
        self.updateRegistrationId = updateRegistrationId
        self.moveCard = moveCard
        self.inviteCard = inviteCard
        self.joinCard = joinCard
        self.lessonRequestCard = lessonRequestCard
        self.cohostInvite = cohostInvite
        self.sentViaAgent = sentViaAgent
        self.personSpans = personSpans
        self.paymentId = paymentId
        self.location = location
        self.contact = contact
        self.quote = quote
        self.editedAt = editedAt
        self.deleted = deleted
        self.reactions = reactions
        self.can = can
        self.parentOf = parentOf
        self.broadcastId = broadcastId
        self.broadcastCurrent = broadcastCurrent
        self.broadcast = broadcast
    }

    private enum Keys: String, CodingKey { case id, senderName, body, createdAt, mine, kind, senderPhotoUrl, senderShownAs, senderProfile, mentionSpans, isAnnouncement, update, sentVia, personSpans, location, contact, quote, editedAt, deleted, reactions, can, parentOf, broadcastId, broadcastCurrent, broadcast }

    private struct UpdateMeta: Decodable {
        let kind: String?
        let title: String?
        let detail: String?
        let action: ActionMeta?
        let secondAction: ActionMeta?
        let bookingId: String?
        let inviteState: String?
        let inviteKind: String?
        let registrationId: String?
        let paymentId: String?
        let personSpans: [PersonSpan]?
        let change: MoveCard?
        let invite: InviteCard?
        let join: JoinCard?
        let lessonRequest: LessonCard?
        let cohostInvite: CohostCard?

        private enum Keys: String, CodingKey { case kind, title, detail, action, secondAction, bookingId, inviteState, inviteKind, registrationId, paymentId, personSpans, change, invite, join, lessonRequest, cohostInvite }

        init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: Keys.self)
            kind = (try? c.decodeIfPresent(String.self, forKey: .kind)) ?? nil
            title = (try? c.decodeIfPresent(String.self, forKey: .title)) ?? nil
            detail = (try? c.decodeIfPresent(String.self, forKey: .detail)) ?? nil
            action = (try? c.decodeIfPresent(ActionMeta.self, forKey: .action)) ?? nil
            secondAction = (try? c.decodeIfPresent(ActionMeta.self, forKey: .secondAction)) ?? nil
            bookingId = (try? c.decodeIfPresent(String.self, forKey: .bookingId)) ?? nil
            inviteState = (try? c.decodeIfPresent(String.self, forKey: .inviteState)) ?? nil
            inviteKind = (try? c.decodeIfPresent(String.self, forKey: .inviteKind)) ?? nil
            registrationId = (try? c.decodeIfPresent(String.self, forKey: .registrationId)) ?? nil
            paymentId = (try? c.decodeIfPresent(String.self, forKey: .paymentId)) ?? nil
            personSpans = (try? c.decodeIfPresent([PersonSpan].self, forKey: .personSpans)) ?? nil
            change = (try? c.decodeIfPresent(MoveCard.self, forKey: .change)) ?? nil
            invite = (try? c.decodeIfPresent(InviteCard.self, forKey: .invite)) ?? nil
            join = (try? c.decodeIfPresent(JoinCard.self, forKey: .join)) ?? nil
            lessonRequest = (try? c.decodeIfPresent(LessonCard.self, forKey: .lessonRequest)) ?? nil
            cohostInvite = (try? c.decodeIfPresent(CohostCard.self, forKey: .cohostInvite)) ?? nil
        }
    }

    private struct ActionMeta: Decodable {
        let label: String?
        let path: String?

        private enum Keys: String, CodingKey { case label, path }

        init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: Keys.self)
            label = (try? c.decodeIfPresent(String.self, forKey: .label)) ?? nil
            path = (try? c.decodeIfPresent(String.self, forKey: .path)) ?? nil
        }
    }

    private struct Target: Decodable {
        let type: String?
        let slug: String?
        let playerId: String?
        let userId: String?
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        id = try c.decode(String.self, forKey: .id)
        senderName = try c.decode(String.self, forKey: .senderName)
        body = try c.decode(String.self, forKey: .body)
        createdAt = try c.decode(Date.self, forKey: .createdAt)
        mine = try c.decode(Bool.self, forKey: .mine)
        kind = (try? c.decodeIfPresent(String.self, forKey: .kind)) ?? nil
        senderPhotoUrl = (try? c.decodeIfPresent(String.self, forKey: .senderPhotoUrl)) ?? nil
        senderShownAs = ((try? c.decodeIfPresent(String.self, forKey: .senderShownAs)) ?? nil).flatMap(ChatShownAs.init(rawValue:))
        let target = (try? c.decodeIfPresent(Target.self, forKey: .senderProfile)) ?? nil
        switch (target?.type, target?.slug, target?.playerId, target?.userId) {
        case ("provider", let slug?, _, _): senderProfile = .provider(slug: slug)
        case ("person", _, let playerId?, _): senderProfile = .person(playerId: playerId)
        case ("account", _, _, let userId?): senderProfile = userId.isEmpty ? nil : .account(userId: userId)
        default: senderProfile = nil
        }
        let spans = (try? c.decodeIfPresent([MentionSpan].self, forKey: .mentionSpans)) ?? nil
        mentionSpans = MentionText.isTextKind(kind) ? MentionText.validated(spans, in: body) : nil
        isAnnouncement = MentionText.isTextKind(kind) && ((try? c.decodeIfPresent(Bool.self, forKey: .isAnnouncement)) ?? nil) == true
        let meta = (try? c.decodeIfPresent(UpdateMeta.self, forKey: .update)) ?? nil
        updateKind = kind == "system" ? meta?.kind : nil
        updateTitle = kind == "system" ? meta?.title : nil
        updateDetail = kind == "system" ? meta?.detail : nil
        updateAction = kind == "system" ? UpdateAction.make(kind: meta?.kind, title: meta?.title, label: meta?.action?.label, path: meta?.action?.path) : nil
        secondAction = kind == "system" ? UpdateAction.make(kind: meta?.kind, title: meta?.title, label: meta?.secondAction?.label, path: meta?.secondAction?.path) : nil
        updateBookingId = kind == "system" ? meta?.bookingId : nil
        updateInviteState = kind == "system" ? meta?.inviteState : nil
        updateInviteKind = kind == "system" ? meta?.inviteKind : nil
        updateRegistrationId = kind == "system" ? meta?.registrationId : nil
        moveCard = kind == "system" ? meta?.change : nil
        inviteCard = kind == "system" ? meta?.invite : nil
        joinCard = kind == "system" ? meta?.join : nil
        lessonRequestCard = kind == "system" ? meta?.lessonRequest : nil
        cohostInvite = kind == "system" ? meta?.cohostInvite : nil
        sentViaAgent = (try? c.decodeIfPresent(String.self, forKey: .sentVia)) ?? nil
        paymentId = kind == "system" ? meta?.paymentId : nil
        let topSpans = (try? c.decodeIfPresent([PersonSpan].self, forKey: .personSpans)) ?? nil
        personSpans = topSpans ?? meta?.personSpans ?? []
        location = (try? c.decodeIfPresent(SharedLocation.self, forKey: .location)) ?? nil
        contact = (try? c.decodeIfPresent(SharedContact.self, forKey: .contact)) ?? nil
        quote = (try? c.decodeIfPresent(MessageQuote.self, forKey: .quote)) ?? nil
        editedAt = (try? c.decodeIfPresent(Date.self, forKey: .editedAt)) ?? nil
        deleted = (try? c.decodeIfPresent(Bool.self, forKey: .deleted)) ?? false
        reactions = (try? c.decodeIfPresent([MessageReaction].self, forKey: .reactions)) ?? []
        can = (try? c.decodeIfPresent(MessageCan.self, forKey: .can)) ?? nil
        parentOf = (try? c.decodeIfPresent([MessageParent].self, forKey: .parentOf)) ?? nil
        broadcastId = (try? c.decodeIfPresent(String.self, forKey: .broadcastId)) ?? nil
        broadcastCurrent = (try? c.decodeIfPresent(Bool.self, forKey: .broadcastCurrent)) ?? nil
        broadcast = (try? c.decodeIfPresent(MessageBroadcast.self, forKey: .broadcast)) ?? nil
    }
}

public struct SharedLocation: Codable, Sendable, Equatable {
    public let lat: Double
    public let lng: Double
    public let label: String?
    public init(lat: Double, lng: Double, label: String? = nil) { self.lat = lat; self.lng = lng; self.label = label }
    private enum Keys: String, CodingKey { case lat, lng, label }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        guard let lat = try? c.decode(Double.self, forKey: .lat), let lng = try? c.decode(Double.self, forKey: .lng) else {
            throw DecodingError.dataCorrupted(.init(codingPath: decoder.codingPath, debugDescription: "location needs lat/lng"))
        }
        self.lat = lat; self.lng = lng
        label = try? c.decodeIfPresent(String.self, forKey: .label)
    }
}

public struct SharedContact: Codable, Sendable, Equatable {
    public let playerId: String?
    public let providerId: String?
    public let name: String?
    public let slug: String?
    public let username: String?
    public let viewHref: String?
    public init(playerId: String? = nil, providerId: String? = nil, name: String? = nil) { self.playerId = playerId; self.providerId = providerId; self.name = name; self.slug = nil; self.username = nil; self.viewHref = nil }
    private enum Keys: String, CodingKey { case playerId, providerId, name, slug, username, viewHref }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        playerId = try c.decodeIfPresent(String.self, forKey: .playerId)
        providerId = try c.decodeIfPresent(String.self, forKey: .providerId)
        name = try c.decodeIfPresent(String.self, forKey: .name)
        slug = try c.decodeIfPresent(String.self, forKey: .slug)
        username = try c.decodeIfPresent(String.self, forKey: .username)
        viewHref = try c.decodeIfPresent(String.self, forKey: .viewHref)
    }
    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: SendKeys.self)
        try c.encodeIfPresent(playerId, forKey: .playerId)
        try c.encodeIfPresent(providerId, forKey: .providerId)
    }
    private enum SendKeys: String, CodingKey { case playerId, providerId }
}

public struct Ignored: Decodable, Sendable, Equatable {
    public init(from decoder: Decoder) throws {}
}

public struct NoAnswer: Decodable, Sendable, Equatable {
    public init(from decoder: Decoder) throws {
        let answer = try decoder.singleValueContainer()
        guard answer.decodeNil() else { throw DecodingError.dataCorruptedError(in: answer, debugDescription: "expected no answer") }
    }
}

public struct CheckoutLink: Decodable, Sendable, Equatable {
    public let checkoutUrl: URL
}

public struct SpotCheckout: Decodable, Sendable, Equatable {
    public struct Repriced: Decodable, Sendable, Equatable {
        public let wasCents: Int
        public let nowCents: Int
        public let line: String
    }
    public let checkoutUrl: URL?
    public let repriced: Repriced?
}

public struct ReportedClaim: Decodable, Sendable, Equatable {
    public let totalCents: Int
    public let method: String?
}

public struct BookingCreated: Decodable, Sendable, Equatable {
    public let bookings: [Booking]
    public let order: OrderSummary?
    public let message: String?
    public let checkoutUrl: URL?
    public let manageUrl: String
    public let checkoutBookingIds: [String]?
    public let waitlisted: [Booking]?
    public let requested: [Booking]?
    public let reported: ReportedClaim?
}

public struct InviteAccepted: Decodable, Sendable, Equatable {
    public let confirmed: Int
    public let checkoutUrl: URL?
    public let filledUp: Int?
}

public struct BookingCancelled: Decodable, Sendable, Equatable {
    public let summary: String
    public let message: String?

    public init(summary: String, message: String? = nil) { self.summary = summary; self.message = message }
}

public struct ThreadStarted: Decodable, Sendable, Equatable {
    public let threadId: String
}
