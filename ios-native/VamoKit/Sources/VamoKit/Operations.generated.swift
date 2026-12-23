public struct Operation: Sendable, Hashable {
    public let name: String
    public let method: HTTPMethod
    public let path: String
    public let pathFields: [String]
    public let queryFields: [String]
    public let headerFields: [String]
    public let hasBody: Bool
    public let idempotent: Bool
    public let paged: Bool
    public init(name: String, method: HTTPMethod, path: String, pathFields: [String], queryFields: [String], headerFields: [String], hasBody: Bool, idempotent: Bool, paged: Bool) {
        self.name = name
        self.method = method
        self.path = path
        self.pathFields = pathFields
        self.queryFields = queryFields
        self.headerFields = headerFields
        self.hasBody = hasBody
        self.idempotent = idempotent
        self.paged = paged
    }
}

public enum HTTPMethod: String, Sendable {
    case get
    case post
    case put
    case patch
    case delete
}

extension Operation {
    public static let listSafetyChecks = Operation(name: "listSafetyChecks", method: .get, path: "/v1/admin/safety-checks", pathFields: [], queryFields: [], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let reviewSafetyCheck = Operation(name: "reviewSafetyCheck", method: .post, path: "/v1/admin/safety-checks/{providerId}/review", pathFields: ["providerId"], queryFields: [], headerFields: ["requestId"], hasBody: true, idempotent: true, paged: false)
    public static let listAgents = Operation(name: "listAgents", method: .get, path: "/v1/ai-agents", pathFields: [], queryFields: [], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let allowAgent = Operation(name: "allowAgent", method: .post, path: "/v1/ai-agents", pathFields: [], queryFields: [], headerFields: ["requestId"], hasBody: true, idempotent: true, paged: false)
    public static let disconnectAgent = Operation(name: "disconnectAgent", method: .delete, path: "/v1/ai-agents/{clientId}", pathFields: ["clientId"], queryFields: [], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let updateAgent = Operation(name: "updateAgent", method: .patch, path: "/v1/ai-agents/{clientId}", pathFields: ["clientId"], queryFields: [], headerFields: [], hasBody: true, idempotent: false, paged: false)
    public static let getCapabilities = Operation(name: "getCapabilities", method: .get, path: "/v1/app/capabilities", pathFields: [], queryFields: [], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let resolveAssistantAction = Operation(name: "resolveAssistantAction", method: .post, path: "/v1/assistant/actions/{actionId}/resolve", pathFields: ["actionId"], queryFields: [], headerFields: ["requestId"], hasBody: true, idempotent: true, paged: false)
    public static let clearAssistant = Operation(name: "clearAssistant", method: .delete, path: "/v1/assistant/messages", pathFields: [], queryFields: [], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let listAssistantMessages = Operation(name: "listAssistantMessages", method: .get, path: "/v1/assistant/messages", pathFields: [], queryFields: [], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let sendAssistantMessage = Operation(name: "sendAssistantMessage", method: .post, path: "/v1/assistant/messages", pathFields: [], queryFields: [], headerFields: ["requestId"], hasBody: true, idempotent: true, paged: false)
    public static let sendCode = Operation(name: "sendCode", method: .post, path: "/v1/auth/codes", pathFields: [], queryFields: [], headerFields: [], hasBody: true, idempotent: false, paged: false)
    public static let verifyCode = Operation(name: "verifyCode", method: .post, path: "/v1/auth/codes/verify", pathFields: [], queryFields: [], headerFields: [], hasBody: true, idempotent: false, paged: false)
    public static let completePasswordReset = Operation(name: "completePasswordReset", method: .post, path: "/v1/auth/password-reset", pathFields: [], queryFields: [], headerFields: [], hasBody: true, idempotent: false, paged: false)
    public static let refreshSession = Operation(name: "refreshSession", method: .post, path: "/v1/auth/refresh", pathFields: [], queryFields: [], headerFields: [], hasBody: true, idempotent: false, paged: false)
    public static let getSignedIn = Operation(name: "getSignedIn", method: .get, path: "/v1/auth/session", pathFields: [], queryFields: [], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let signIn = Operation(name: "signIn", method: .post, path: "/v1/auth/sign-in", pathFields: [], queryFields: [], headerFields: [], hasBody: true, idempotent: false, paged: false)
    public static let sendSignInCode = Operation(name: "sendSignInCode", method: .post, path: "/v1/auth/sign-in-codes", pathFields: [], queryFields: [], headerFields: [], hasBody: true, idempotent: false, paged: false)
    public static let verifySignInCode = Operation(name: "verifySignInCode", method: .post, path: "/v1/auth/sign-in-codes/verify", pathFields: [], queryFields: [], headerFields: [], hasBody: true, idempotent: false, paged: false)
    public static let signOut = Operation(name: "signOut", method: .post, path: "/v1/auth/sign-out", pathFields: [], queryFields: [], headerFields: [], hasBody: true, idempotent: false, paged: false)
    public static let getSignOutProof = Operation(name: "getSignOutProof", method: .post, path: "/v1/auth/sign-out/proof", pathFields: [], queryFields: [], headerFields: [], hasBody: true, idempotent: false, paged: false)
    public static let signOutWithProof = Operation(name: "signOutWithProof", method: .post, path: "/v1/auth/sign-out/with-proof", pathFields: [], queryFields: [], headerFields: [], hasBody: true, idempotent: false, paged: false)
    public static let completeSignUp = Operation(name: "completeSignUp", method: .post, path: "/v1/auth/sign-up", pathFields: [], queryFields: [], headerFields: [], hasBody: true, idempotent: false, paged: false)
    public static let startSignIn = Operation(name: "startSignIn", method: .post, path: "/v1/auth/start", pathFields: [], queryFields: [], headerFields: [], hasBody: true, idempotent: false, paged: false)
    public static let listAvailableAgents = Operation(name: "listAvailableAgents", method: .get, path: "/v1/available-ai-agents", pathFields: [], queryFields: [], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let listBookings = Operation(name: "listBookings", method: .get, path: "/v1/bookings", pathFields: [], queryFields: ["scope", "limit", "cursor"], headerFields: [], hasBody: false, idempotent: false, paged: true)
    public static let createBooking = Operation(name: "createBooking", method: .post, path: "/v1/bookings", pathFields: [], queryFields: [], headerFields: ["requestId"], hasBody: true, idempotent: true, paged: false)
    public static let getBooking = Operation(name: "getBooking", method: .get, path: "/v1/bookings/{bookingId}", pathFields: ["bookingId"], queryFields: [], headerFields: ["token"], hasBody: false, idempotent: false, paged: false)
    public static let acceptLessonChange = Operation(name: "acceptLessonChange", method: .post, path: "/v1/bookings/{bookingId}/accept-change", pathFields: ["bookingId"], queryFields: [], headerFields: ["token", "requestId"], hasBody: false, idempotent: true, paged: false)
    public static let acceptInvite = Operation(name: "acceptInvite", method: .post, path: "/v1/bookings/{bookingId}/accept-invite", pathFields: ["bookingId"], queryFields: [], headerFields: ["token", "requestId"], hasBody: true, idempotent: true, paged: false)
    public static let answerBookingMove = Operation(name: "answerBookingMove", method: .post, path: "/v1/bookings/{bookingId}/answer-move", pathFields: ["bookingId"], queryFields: [], headerFields: ["token", "requestId"], hasBody: true, idempotent: true, paged: false)
    public static let cancelBooking = Operation(name: "cancelBooking", method: .post, path: "/v1/bookings/{bookingId}/cancel", pathFields: ["bookingId"], queryFields: [], headerFields: ["token", "requestId"], hasBody: true, idempotent: true, paged: false)
    public static let openBookingCheckout = Operation(name: "openBookingCheckout", method: .post, path: "/v1/bookings/{bookingId}/checkout", pathFields: ["bookingId"], queryFields: [], headerFields: ["token", "requestId"], hasBody: false, idempotent: true, paged: false)
    public static let declineLessonChange = Operation(name: "declineLessonChange", method: .post, path: "/v1/bookings/{bookingId}/decline-change", pathFields: ["bookingId"], queryFields: [], headerFields: ["token", "requestId"], hasBody: false, idempotent: true, paged: false)
    public static let declineInvite = Operation(name: "declineInvite", method: .post, path: "/v1/bookings/{bookingId}/decline-invite", pathFields: ["bookingId"], queryFields: [], headerFields: ["token", "requestId"], hasBody: true, idempotent: true, paged: false)
    public static let markBookingSent = Operation(name: "markBookingSent", method: .post, path: "/v1/bookings/{bookingId}/mark-sent", pathFields: ["bookingId"], queryFields: [], headerFields: ["token", "requestId"], hasBody: true, idempotent: true, paged: false)
    public static let moveBooking = Operation(name: "moveBooking", method: .post, path: "/v1/bookings/{bookingId}/move", pathFields: ["bookingId"], queryFields: [], headerFields: ["token", "requestId"], hasBody: true, idempotent: true, paged: false)
    public static let listBookingMoveTargets = Operation(name: "listBookingMoveTargets", method: .get, path: "/v1/bookings/{bookingId}/move-targets", pathFields: ["bookingId"], queryFields: [], headerFields: ["token"], hasBody: false, idempotent: false, paged: false)
    public static let payBookingBalance = Operation(name: "payBookingBalance", method: .post, path: "/v1/bookings/{bookingId}/pay-balance", pathFields: ["bookingId"], queryFields: [], headerFields: ["token", "requestId"], hasBody: false, idempotent: true, paged: false)
    public static let changePayMethod = Operation(name: "changePayMethod", method: .put, path: "/v1/bookings/{bookingId}/pay-method", pathFields: ["bookingId"], queryFields: [], headerFields: ["token"], hasBody: true, idempotent: false, paged: false)
    public static let releaseBookingCheckout = Operation(name: "releaseBookingCheckout", method: .post, path: "/v1/bookings/{bookingId}/release-checkout", pathFields: ["bookingId"], queryFields: [], headerFields: ["requestId"], hasBody: true, idempotent: true, paged: false)
    public static let setBookingSkills = Operation(name: "setBookingSkills", method: .put, path: "/v1/bookings/{bookingId}/skills", pathFields: ["bookingId"], queryFields: [], headerFields: ["token"], hasBody: true, idempotent: false, paged: false)
    public static let usePrepaidLesson = Operation(name: "usePrepaidLesson", method: .post, path: "/v1/bookings/{bookingId}/use-prepaid", pathFields: ["bookingId"], queryFields: [], headerFields: ["token", "requestId"], hasBody: false, idempotent: true, paged: false)
    public static let getCalendar = Operation(name: "getCalendar", method: .get, path: "/v1/calendar", pathFields: [], queryFields: ["from", "to", "timezone"], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let createCalendarFeed = Operation(name: "createCalendarFeed", method: .put, path: "/v1/calendar/feed", pathFields: [], queryFields: [], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let resetCalendarFeed = Operation(name: "resetCalendarFeed", method: .post, path: "/v1/calendar/feed/reset", pathFields: [], queryFields: [], headerFields: ["requestId"], hasBody: false, idempotent: true, paged: false)
    public static let getCalendarFeeds = Operation(name: "getCalendarFeeds", method: .get, path: "/v1/calendar/feeds", pathFields: [], queryFields: [], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let disconnectCalendarFeed = Operation(name: "disconnectCalendarFeed", method: .delete, path: "/v1/calendar/feeds/{provider}", pathFields: ["provider"], queryFields: [], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let connectCalendarFeed = Operation(name: "connectCalendarFeed", method: .put, path: "/v1/calendar/feeds/{provider}", pathFields: ["provider"], queryFields: [], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let listAvailability = Operation(name: "listAvailability", method: .get, path: "/v1/coach/availability", pathFields: [], queryFields: ["from", "to", "role"], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let addAvailability = Operation(name: "addAvailability", method: .post, path: "/v1/coach/availability", pathFields: [], queryFields: [], headerFields: ["requestId"], hasBody: true, idempotent: true, paged: false)
    public static let blockTime = Operation(name: "blockTime", method: .post, path: "/v1/coach/availability-blocks", pathFields: [], queryFields: [], headerFields: ["requestId"], hasBody: true, idempotent: true, paged: false)
    public static let editAvailability = Operation(name: "editAvailability", method: .patch, path: "/v1/coach/availability/{occurrenceRef}", pathFields: ["occurrenceRef"], queryFields: [], headerFields: [], hasBody: true, idempotent: false, paged: false)
    public static let removeAvailability = Operation(name: "removeAvailability", method: .post, path: "/v1/coach/availability/{occurrenceRef}/remove", pathFields: ["occurrenceRef"], queryFields: [], headerFields: ["requestId"], hasBody: true, idempotent: true, paged: false)
    public static let admitBooking = Operation(name: "admitBooking", method: .post, path: "/v1/coach/bookings/{bookingId}/admit", pathFields: ["bookingId"], queryFields: [], headerFields: ["requestId"], hasBody: false, idempotent: true, paged: false)
    public static let approveBooking = Operation(name: "approveBooking", method: .post, path: "/v1/coach/bookings/{bookingId}/approve", pathFields: ["bookingId"], queryFields: [], headerFields: ["requestId"], hasBody: false, idempotent: true, paged: false)
    public static let setAttendance = Operation(name: "setAttendance", method: .put, path: "/v1/coach/bookings/{bookingId}/attendance", pathFields: ["bookingId"], queryFields: [], headerFields: [], hasBody: true, idempotent: false, paged: false)
    public static let changeBookingPaid = Operation(name: "changeBookingPaid", method: .post, path: "/v1/coach/bookings/{bookingId}/change-paid", pathFields: ["bookingId"], queryFields: [], headerFields: ["requestId"], hasBody: true, idempotent: true, paged: false)
    public static let declineBooking = Operation(name: "declineBooking", method: .post, path: "/v1/coach/bookings/{bookingId}/decline", pathFields: ["bookingId"], queryFields: [], headerFields: ["requestId"], hasBody: false, idempotent: true, paged: false)
    public static let markBookingNotPaid = Operation(name: "markBookingNotPaid", method: .post, path: "/v1/coach/bookings/{bookingId}/mark-not-paid", pathFields: ["bookingId"], queryFields: [], headerFields: ["requestId"], hasBody: false, idempotent: true, paged: false)
    public static let markBookingPaid = Operation(name: "markBookingPaid", method: .post, path: "/v1/coach/bookings/{bookingId}/mark-paid", pathFields: ["bookingId"], queryFields: [], headerFields: ["requestId"], hasBody: true, idempotent: true, paged: false)
    public static let markBookingRefundSent = Operation(name: "markBookingRefundSent", method: .post, path: "/v1/coach/bookings/{bookingId}/refund-sent", pathFields: ["bookingId"], queryFields: [], headerFields: ["requestId"], hasBody: true, idempotent: true, paged: false)
    public static let undoMarkBookingPaid = Operation(name: "undoMarkBookingPaid", method: .post, path: "/v1/coach/bookings/{bookingId}/undo-mark-paid", pathFields: ["bookingId"], queryFields: [], headerFields: ["requestId"], hasBody: false, idempotent: true, paged: false)
    public static let waiveBookingFee = Operation(name: "waiveBookingFee", method: .post, path: "/v1/coach/bookings/{bookingId}/waive-fee", pathFields: ["bookingId"], queryFields: [], headerFields: ["requestId"], hasBody: false, idempotent: true, paged: false)
    public static let getCoachDays = Operation(name: "getCoachDays", method: .get, path: "/v1/coach/calendar/days", pathFields: [], queryFields: ["from", "to"], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let getCoachWeeks = Operation(name: "getCoachWeeks", method: .get, path: "/v1/coach/calendar/weeks", pathFields: [], queryFields: ["from", "count", "weekStart"], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let listCertifications = Operation(name: "listCertifications", method: .get, path: "/v1/coach/certifications", pathFields: [], queryFields: [], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let addCertification = Operation(name: "addCertification", method: .post, path: "/v1/coach/certifications", pathFields: [], queryFields: [], headerFields: ["requestId"], hasBody: true, idempotent: true, paged: false)
    public static let removeCertification = Operation(name: "removeCertification", method: .delete, path: "/v1/coach/certifications/{certificationId}", pathFields: ["certificationId"], queryFields: [], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let changeCertification = Operation(name: "changeCertification", method: .patch, path: "/v1/coach/certifications/{certificationId}", pathFields: ["certificationId"], queryFields: [], headerFields: [], hasBody: true, idempotent: false, paged: false)
    public static let getClientContext = Operation(name: "getClientContext", method: .get, path: "/v1/coach/client-context/{userId}", pathFields: ["userId"], queryFields: [], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let listClientInvites = Operation(name: "listClientInvites", method: .get, path: "/v1/coach/client-invites", pathFields: [], queryFields: [], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let addClientInvites = Operation(name: "addClientInvites", method: .post, path: "/v1/coach/client-invites", pathFields: [], queryFields: [], headerFields: ["requestId"], hasBody: true, idempotent: true, paged: false)
    public static let previewClientInvites = Operation(name: "previewClientInvites", method: .post, path: "/v1/coach/client-invites/preview", pathFields: [], queryFields: [], headerFields: [], hasBody: true, idempotent: false, paged: false)
    public static let removeClientInvite = Operation(name: "removeClientInvite", method: .delete, path: "/v1/coach/client-invites/{inviteId}", pathFields: ["inviteId"], queryFields: [], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let listClients = Operation(name: "listClients", method: .get, path: "/v1/coach/clients", pathFields: [], queryFields: ["includeArchived", "booked", "limit", "cursor"], headerFields: [], hasBody: false, idempotent: false, paged: true)
    public static let searchClients = Operation(name: "searchClients", method: .post, path: "/v1/coach/clients/search", pathFields: [], queryFields: ["limit", "cursor"], headerFields: [], hasBody: true, idempotent: false, paged: true)
    public static let removeClient = Operation(name: "removeClient", method: .delete, path: "/v1/coach/clients/{playerId}", pathFields: ["playerId"], queryFields: [], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let getClient = Operation(name: "getClient", method: .get, path: "/v1/coach/clients/{playerId}", pathFields: ["playerId"], queryFields: [], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let updateClient = Operation(name: "updateClient", method: .patch, path: "/v1/coach/clients/{playerId}", pathFields: ["playerId"], queryFields: [], headerFields: [], hasBody: true, idempotent: false, paged: false)
    public static let listInviteTargets = Operation(name: "listInviteTargets", method: .get, path: "/v1/coach/clients/{playerId}/invite-targets", pathFields: ["playerId"], queryFields: [], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let orderCourts = Operation(name: "orderCourts", method: .put, path: "/v1/coach/court-order", pathFields: [], queryFields: [], headerFields: [], hasBody: true, idempotent: false, paged: false)
    public static let listCourts = Operation(name: "listCourts", method: .get, path: "/v1/coach/courts", pathFields: [], queryFields: ["activeOnly"], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let addCourt = Operation(name: "addCourt", method: .post, path: "/v1/coach/courts", pathFields: [], queryFields: [], headerFields: ["requestId"], hasBody: true, idempotent: true, paged: false)
    public static let removeCourt = Operation(name: "removeCourt", method: .delete, path: "/v1/coach/courts/{courtId}", pathFields: ["courtId"], queryFields: [], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let changeCourt = Operation(name: "changeCourt", method: .patch, path: "/v1/coach/courts/{courtId}", pathFields: ["courtId"], queryFields: [], headerFields: [], hasBody: true, idempotent: false, paged: false)
    public static let listSoldCredits = Operation(name: "listSoldCredits", method: .get, path: "/v1/coach/credits", pathFields: [], queryFields: [], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let cancelDay = Operation(name: "cancelDay", method: .post, path: "/v1/coach/days/{date}/cancel", pathFields: ["date"], queryFields: [], headerFields: ["requestId"], hasBody: true, idempotent: true, paged: false)
    public static let cancelLessonsOnDay = Operation(name: "cancelLessonsOnDay", method: .post, path: "/v1/coach/days/{date}/cancel-lessons", pathFields: ["date"], queryFields: [], headerFields: ["requestId"], hasBody: true, idempotent: true, paged: false)
    public static let previewCancelDay = Operation(name: "previewCancelDay", method: .get, path: "/v1/coach/days/{date}/cancel-preview", pathFields: ["date"], queryFields: [], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let createGroup = Operation(name: "createGroup", method: .post, path: "/v1/coach/groups", pathFields: [], queryFields: [], headerFields: ["requestId"], hasBody: true, idempotent: true, paged: false)
    public static let deleteGroup = Operation(name: "deleteGroup", method: .delete, path: "/v1/coach/groups/{groupId}", pathFields: ["groupId"], queryFields: [], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let renameGroup = Operation(name: "renameGroup", method: .patch, path: "/v1/coach/groups/{groupId}", pathFields: ["groupId"], queryFields: [], headerFields: [], hasBody: true, idempotent: false, paged: false)
    public static let addToGroup = Operation(name: "addToGroup", method: .post, path: "/v1/coach/groups/{groupId}/members", pathFields: ["groupId"], queryFields: [], headerFields: ["requestId"], hasBody: true, idempotent: true, paged: false)
    public static let removeFromGroup = Operation(name: "removeFromGroup", method: .post, path: "/v1/coach/groups/{groupId}/members/remove", pathFields: ["groupId"], queryFields: [], headerFields: ["requestId"], hasBody: true, idempotent: true, paged: false)
    public static let getHours = Operation(name: "getHours", method: .get, path: "/v1/coach/hours", pathFields: [], queryFields: [], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let setHours = Operation(name: "setHours", method: .put, path: "/v1/coach/hours", pathFields: [], queryFields: [], headerFields: [], hasBody: true, idempotent: false, paged: false)
    public static let getInvitePage = Operation(name: "getInvitePage", method: .get, path: "/v1/coach/invite-page", pathFields: [], queryFields: [], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let sendInvites = Operation(name: "sendInvites", method: .post, path: "/v1/coach/invites", pathFields: [], queryFields: [], headerFields: ["requestId"], hasBody: true, idempotent: true, paged: false)
    public static let setLessonGap = Operation(name: "setLessonGap", method: .put, path: "/v1/coach/lesson-gap", pathFields: [], queryFields: [], headerFields: [], hasBody: true, idempotent: false, paged: false)
    public static let answerPaymentCheck = Operation(name: "answerPaymentCheck", method: .post, path: "/v1/coach/money/checks/{checkId}/answer", pathFields: ["checkId"], queryFields: [], headerFields: ["requestId"], hasBody: true, idempotent: true, paged: false)
    public static let getMoneyMonth = Operation(name: "getMoneyMonth", method: .get, path: "/v1/coach/money/months/{month}", pathFields: ["month"], queryFields: [], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let exportMoneyMonth = Operation(name: "exportMoneyMonth", method: .get, path: "/v1/coach/money/months/{month}/csv", pathFields: ["month"], queryFields: [], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let remindToPay = Operation(name: "remindToPay", method: .post, path: "/v1/coach/money/reminders", pathFields: [], queryFields: [], headerFields: ["requestId"], hasBody: true, idempotent: true, paged: false)
    public static let getMoneySummary = Operation(name: "getMoneySummary", method: .get, path: "/v1/coach/money/summary", pathFields: [], queryFields: ["days"], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let getCoachNav = Operation(name: "getCoachNav", method: .get, path: "/v1/coach/nav", pathFields: [], queryFields: [], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let listOfferedSessions = Operation(name: "listOfferedSessions", method: .get, path: "/v1/coach/offered-sessions", pathFields: [], queryFields: ["scope", "limit", "cursor"], headerFields: [], hasBody: false, idempotent: false, paged: true)
    public static let listOfferings = Operation(name: "listOfferings", method: .get, path: "/v1/coach/offerings", pathFields: [], queryFields: ["kind"], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let createOffering = Operation(name: "createOffering", method: .post, path: "/v1/coach/offerings", pathFields: [], queryFields: [], headerFields: ["requestId"], hasBody: true, idempotent: true, paged: false)
    public static let getOfferingsOverview = Operation(name: "getOfferingsOverview", method: .get, path: "/v1/coach/offerings-overview", pathFields: [], queryFields: ["kind", "schedule"], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let getOffering = Operation(name: "getOffering", method: .get, path: "/v1/coach/offerings/{offeringId}", pathFields: ["offeringId"], queryFields: [], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let updateOffering = Operation(name: "updateOffering", method: .patch, path: "/v1/coach/offerings/{offeringId}", pathFields: ["offeringId"], queryFields: [], headerFields: [], hasBody: true, idempotent: false, paged: false)
    public static let addOfferingDate = Operation(name: "addOfferingDate", method: .post, path: "/v1/coach/offerings/{offeringId}/dates", pathFields: ["offeringId"], queryFields: [], headerFields: ["requestId"], hasBody: true, idempotent: true, paged: false)
    public static let moveOffering = Operation(name: "moveOffering", method: .post, path: "/v1/coach/offerings/{offeringId}/move", pathFields: ["offeringId"], queryFields: [], headerFields: ["requestId"], hasBody: true, idempotent: true, paged: false)
    public static let previewMoveOffering = Operation(name: "previewMoveOffering", method: .post, path: "/v1/coach/offerings/{offeringId}/move-preview", pathFields: ["offeringId"], queryFields: [], headerFields: [], hasBody: true, idempotent: false, paged: false)
    public static let removeEmptyDates = Operation(name: "removeEmptyDates", method: .post, path: "/v1/coach/offerings/{offeringId}/remove-empty-dates", pathFields: ["offeringId"], queryFields: [], headerFields: ["requestId"], hasBody: false, idempotent: true, paged: false)
    public static let setOfferingSkills = Operation(name: "setOfferingSkills", method: .put, path: "/v1/coach/offerings/{offeringId}/skills", pathFields: ["offeringId"], queryFields: [], headerFields: [], hasBody: true, idempotent: false, paged: false)
    public static let stopOffering = Operation(name: "stopOffering", method: .post, path: "/v1/coach/offerings/{offeringId}/stop", pathFields: ["offeringId"], queryFields: [], headerFields: ["requestId"], hasBody: true, idempotent: true, paged: false)
    public static let previewStopOffering = Operation(name: "previewStopOffering", method: .get, path: "/v1/coach/offerings/{offeringId}/stop-preview", pathFields: ["offeringId"], queryFields: [], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let markPurchaseNotReceived = Operation(name: "markPurchaseNotReceived", method: .post, path: "/v1/coach/package-purchases/{purchaseId}/mark-not-received", pathFields: ["purchaseId"], queryFields: [], headerFields: ["requestId"], hasBody: false, idempotent: true, paged: false)
    public static let markPurchasePaid = Operation(name: "markPurchasePaid", method: .post, path: "/v1/coach/package-purchases/{purchaseId}/mark-paid", pathFields: ["purchaseId"], queryFields: [], headerFields: ["requestId"], hasBody: false, idempotent: true, paged: false)
    public static let listPackages = Operation(name: "listPackages", method: .get, path: "/v1/coach/packages", pathFields: [], queryFields: [], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let addPackage = Operation(name: "addPackage", method: .post, path: "/v1/coach/packages", pathFields: [], queryFields: [], headerFields: ["requestId"], hasBody: true, idempotent: true, paged: false)
    public static let removePackage = Operation(name: "removePackage", method: .delete, path: "/v1/coach/packages/{packageId}", pathFields: ["packageId"], queryFields: [], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let changePackage = Operation(name: "changePackage", method: .patch, path: "/v1/coach/packages/{packageId}", pathFields: ["packageId"], queryFields: [], headerFields: [], hasBody: true, idempotent: false, paged: false)
    public static let getCoachPage = Operation(name: "getCoachPage", method: .get, path: "/v1/coach/page", pathFields: [], queryFields: [], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let updateCoachPage = Operation(name: "updateCoachPage", method: .patch, path: "/v1/coach/page", pathFields: [], queryFields: [], headerFields: [], hasBody: true, idempotent: false, paged: false)
    public static let getPayMethods = Operation(name: "getPayMethods", method: .get, path: "/v1/coach/pay-methods", pathFields: [], queryFields: [], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let updatePayMethods = Operation(name: "updatePayMethods", method: .patch, path: "/v1/coach/pay-methods", pathFields: [], queryFields: [], headerFields: [], hasBody: true, idempotent: false, paged: false)
    public static let removePayQr = Operation(name: "removePayQr", method: .delete, path: "/v1/coach/pay-methods/{kind}/qr", pathFields: ["kind"], queryFields: [], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let setPayQr = Operation(name: "setPayQr", method: .put, path: "/v1/coach/pay-methods/{kind}/qr", pathFields: ["kind"], queryFields: [], headerFields: [], hasBody: true, idempotent: false, paged: false)
    public static let connectPayouts = Operation(name: "connectPayouts", method: .post, path: "/v1/coach/payouts/connect", pathFields: [], queryFields: [], headerFields: ["requestId"], hasBody: false, idempotent: true, paged: false)
    public static let refreshPayouts = Operation(name: "refreshPayouts", method: .post, path: "/v1/coach/payouts/refresh", pathFields: [], queryFields: [], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let getPlan = Operation(name: "getPlan", method: .get, path: "/v1/coach/plan", pathFields: [], queryFields: [], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let managePlan = Operation(name: "managePlan", method: .post, path: "/v1/coach/plan/manage", pathFields: [], queryFields: [], headerFields: ["requestId"], hasBody: false, idempotent: true, paged: false)
    public static let subscribeToPlan = Operation(name: "subscribeToPlan", method: .post, path: "/v1/coach/plan/subscribe", pathFields: [], queryFields: [], headerFields: ["requestId"], hasBody: false, idempotent: true, paged: false)
    public static let getCoachPlayer = Operation(name: "getCoachPlayer", method: .get, path: "/v1/coach/players/{playerId}", pathFields: ["playerId"], queryFields: [], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let setProgressLevel = Operation(name: "setProgressLevel", method: .put, path: "/v1/coach/players/{playerId}/progress/{skill}", pathFields: ["playerId", "skill"], queryFields: [], headerFields: [], hasBody: true, idempotent: false, paged: false)
    public static let submitSafetyCheck = Operation(name: "submitSafetyCheck", method: .post, path: "/v1/coach/safety-check", pathFields: [], queryFields: [], headerFields: ["requestId"], hasBody: true, idempotent: true, paged: false)
    public static let listCoachSessions = Operation(name: "listCoachSessions", method: .get, path: "/v1/coach/sessions", pathFields: [], queryFields: ["from", "to", "days", "offsetDays"], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let getCoachSession = Operation(name: "getCoachSession", method: .get, path: "/v1/coach/sessions/{sessionId}", pathFields: ["sessionId"], queryFields: [], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let updateSession = Operation(name: "updateSession", method: .patch, path: "/v1/coach/sessions/{sessionId}", pathFields: ["sessionId"], queryFields: [], headerFields: [], hasBody: true, idempotent: false, paged: false)
    public static let cancelSession = Operation(name: "cancelSession", method: .post, path: "/v1/coach/sessions/{sessionId}/cancel", pathFields: ["sessionId"], queryFields: [], headerFields: ["requestId"], hasBody: true, idempotent: true, paged: false)
    public static let markEveryoneCame = Operation(name: "markEveryoneCame", method: .post, path: "/v1/coach/sessions/{sessionId}/everyone-came", pathFields: ["sessionId"], queryFields: [], headerFields: ["requestId"], hasBody: true, idempotent: true, paged: false)
    public static let inviteToSession = Operation(name: "inviteToSession", method: .post, path: "/v1/coach/sessions/{sessionId}/invites", pathFields: ["sessionId"], queryFields: [], headerFields: ["requestId"], hasBody: true, idempotent: true, paged: false)
    public static let moveSession = Operation(name: "moveSession", method: .post, path: "/v1/coach/sessions/{sessionId}/move", pathFields: ["sessionId"], queryFields: [], headerFields: ["requestId"], hasBody: true, idempotent: true, paged: false)
    public static let previewMoveSession = Operation(name: "previewMoveSession", method: .post, path: "/v1/coach/sessions/{sessionId}/move-preview", pathFields: ["sessionId"], queryFields: [], headerFields: [], hasBody: true, idempotent: false, paged: false)
    public static let invitePhoneToSession = Operation(name: "invitePhoneToSession", method: .post, path: "/v1/coach/sessions/{sessionId}/phone-invites", pathFields: ["sessionId"], queryFields: [], headerFields: ["requestId"], hasBody: true, idempotent: true, paged: false)
    public static let addPlayerToSession = Operation(name: "addPlayerToSession", method: .post, path: "/v1/coach/sessions/{sessionId}/players", pathFields: ["sessionId"], queryFields: [], headerFields: ["requestId"], hasBody: true, idempotent: true, paged: false)
    public static let setLessonLevel = Operation(name: "setLessonLevel", method: .put, path: "/v1/coach/sessions/{sessionId}/players/{playerId}/levels/{skill}", pathFields: ["sessionId", "playerId", "skill"], queryFields: [], headerFields: [], hasBody: true, idempotent: false, paged: false)
    public static let setLessonNote = Operation(name: "setLessonNote", method: .put, path: "/v1/coach/sessions/{sessionId}/players/{playerId}/note", pathFields: ["sessionId", "playerId"], queryFields: [], headerFields: [], hasBody: true, idempotent: false, paged: false)
    public static let setLessonSkills = Operation(name: "setLessonSkills", method: .put, path: "/v1/coach/sessions/{sessionId}/players/{playerId}/skills", pathFields: ["sessionId", "playerId"], queryFields: [], headerFields: [], hasBody: true, idempotent: false, paged: false)
    public static let removeSessionSeries = Operation(name: "removeSessionSeries", method: .post, path: "/v1/coach/sessions/{sessionId}/remove-series", pathFields: ["sessionId"], queryFields: [], headerFields: ["requestId"], hasBody: false, idempotent: true, paged: false)
    public static let getRoster = Operation(name: "getRoster", method: .get, path: "/v1/coach/sessions/{sessionId}/roster", pathFields: ["sessionId"], queryFields: [], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let setSessionSkills = Operation(name: "setSessionSkills", method: .put, path: "/v1/coach/sessions/{sessionId}/skills", pathFields: ["sessionId"], queryFields: [], headerFields: [], hasBody: true, idempotent: false, paged: false)
    public static let previewSessionUpdate = Operation(name: "previewSessionUpdate", method: .post, path: "/v1/coach/sessions/{sessionId}/update-preview", pathFields: ["sessionId"], queryFields: [], headerFields: [], hasBody: true, idempotent: false, paged: false)
    public static let getCoachSettings = Operation(name: "getCoachSettings", method: .get, path: "/v1/coach/settings", pathFields: [], queryFields: [], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let updateCoachSettings = Operation(name: "updateCoachSettings", method: .patch, path: "/v1/coach/settings", pathFields: [], queryFields: [], headerFields: [], hasBody: true, idempotent: false, paged: false)
    public static let getCoachSetup = Operation(name: "getCoachSetup", method: .get, path: "/v1/coach/setup", pathFields: [], queryFields: [], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let dismissCoachSetup = Operation(name: "dismissCoachSetup", method: .post, path: "/v1/coach/setup/dismiss", pathFields: [], queryFields: [], headerFields: ["requestId"], hasBody: false, idempotent: true, paged: false)
    public static let getCoachSetupSteps = Operation(name: "getCoachSetupSteps", method: .get, path: "/v1/coach/setup/steps", pathFields: [], queryFields: [], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let textInvites = Operation(name: "textInvites", method: .post, path: "/v1/coach/text-invites", pathFields: [], queryFields: [], headerFields: ["requestId"], hasBody: true, idempotent: true, paged: false)
    public static let getBookingDraft = Operation(name: "getBookingDraft", method: .get, path: "/v1/coach/threads/{threadId}/booking-draft", pathFields: ["threadId"], queryFields: [], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let listTimeOff = Operation(name: "listTimeOff", method: .get, path: "/v1/coach/time-off", pathFields: [], queryFields: [], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let addTimeOff = Operation(name: "addTimeOff", method: .post, path: "/v1/coach/time-off", pathFields: [], queryFields: [], headerFields: ["requestId"], hasBody: true, idempotent: true, paged: false)
    public static let removeTimeOff = Operation(name: "removeTimeOff", method: .delete, path: "/v1/coach/time-off/{timeOffId}", pathFields: ["timeOffId"], queryFields: [], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let getCoachTodo = Operation(name: "getCoachTodo", method: .get, path: "/v1/coach/todo", pathFields: [], queryFields: [], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let listWeeklySeries = Operation(name: "listWeeklySeries", method: .get, path: "/v1/coach/weekly-series", pathFields: [], queryFields: [], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let listCoaches = Operation(name: "listCoaches", method: .get, path: "/v1/coaches", pathFields: [], queryFields: ["type", "area", "query", "limit", "cursor"], headerFields: [], hasBody: false, idempotent: false, paged: true)
    public static let getCoach = Operation(name: "getCoach", method: .get, path: "/v1/coaches/{slug}", pathFields: ["slug"], queryFields: [], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let listOpenTimes = Operation(name: "listOpenTimes", method: .get, path: "/v1/coaches/{slug}/open-times", pathFields: ["slug"], queryFields: ["role", "from", "days", "forPlayerId"], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let listCoachPackages = Operation(name: "listCoachPackages", method: .get, path: "/v1/coaches/{slug}/packages", pathFields: ["slug"], queryFields: [], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let getCoachSchedule = Operation(name: "getCoachSchedule", method: .get, path: "/v1/coaches/{slug}/schedule", pathFields: ["slug"], queryFields: [], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let listConnectionRequests = Operation(name: "listConnectionRequests", method: .get, path: "/v1/connection-requests", pathFields: [], queryFields: [], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let requestConnection = Operation(name: "requestConnection", method: .post, path: "/v1/connection-requests", pathFields: [], queryFields: [], headerFields: ["requestId"], hasBody: true, idempotent: true, paged: false)
    public static let acceptConnection = Operation(name: "acceptConnection", method: .post, path: "/v1/connection-requests/{requestId}/accept", pathFields: ["requestId"], queryFields: [], headerFields: ["requestId"], hasBody: false, idempotent: true, paged: false)
    public static let blockConnection = Operation(name: "blockConnection", method: .post, path: "/v1/connection-requests/{requestId}/block", pathFields: ["requestId"], queryFields: [], headerFields: ["requestId"], hasBody: false, idempotent: true, paged: false)
    public static let declineConnection = Operation(name: "declineConnection", method: .post, path: "/v1/connection-requests/{requestId}/decline", pathFields: ["requestId"], queryFields: [], headerFields: ["requestId"], hasBody: false, idempotent: true, paged: false)
    public static let hideConnectionRequest = Operation(name: "hideConnectionRequest", method: .post, path: "/v1/connection-requests/{requestId}/hide", pathFields: ["requestId"], queryFields: [], headerFields: ["requestId"], hasBody: false, idempotent: true, paged: false)
    public static let reportConnection = Operation(name: "reportConnection", method: .post, path: "/v1/connection-requests/{requestId}/report", pathFields: ["requestId"], queryFields: [], headerFields: ["requestId"], hasBody: true, idempotent: true, paged: false)
    public static let listCredits = Operation(name: "listCredits", method: .get, path: "/v1/credits", pathFields: [], queryFields: [], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let registerDevice = Operation(name: "registerDevice", method: .post, path: "/v1/devices", pathFields: [], queryFields: [], headerFields: ["requestId"], hasBody: true, idempotent: true, paged: false)
    public static let unregisterDevice = Operation(name: "unregisterDevice", method: .post, path: "/v1/devices/unregister", pathFields: [], queryFields: [], headerFields: ["requestId"], hasBody: true, idempotent: true, paged: false)
    public static let listEventDays = Operation(name: "listEventDays", method: .get, path: "/v1/event-days", pathFields: [], queryFields: ["from", "to", "days", "offsetDays"], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let listEvents = Operation(name: "listEvents", method: .get, path: "/v1/events", pathFields: [], queryFields: ["kind", "area", "query", "limit", "cursor"], headerFields: [], hasBody: false, idempotent: false, paged: true)
    public static let getEvent = Operation(name: "getEvent", method: .get, path: "/v1/events/{eventId}", pathFields: ["eventId"], queryFields: ["partner"], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let getDraw = Operation(name: "getDraw", method: .get, path: "/v1/events/{eventId}/options/{optionId}/draw", pathFields: ["eventId", "optionId"], queryFields: [], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let quoteEvent = Operation(name: "quoteEvent", method: .post, path: "/v1/events/{eventId}/options/{optionId}/quote", pathFields: ["eventId", "optionId"], queryFields: [], headerFields: [], hasBody: true, idempotent: false, paged: false)
    public static let registerForEvent = Operation(name: "registerForEvent", method: .post, path: "/v1/events/{eventId}/registrations", pathFields: ["eventId"], queryFields: [], headerFields: ["requestId"], hasBody: true, idempotent: true, paged: false)
    public static let getEventDefaults = Operation(name: "getEventDefaults", method: .get, path: "/v1/host/event-defaults", pathFields: [], queryFields: [], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let cancelEventInvite = Operation(name: "cancelEventInvite", method: .post, path: "/v1/host/event-invites/{inviteId}/cancel", pathFields: ["inviteId"], queryFields: [], headerFields: ["requestId"], hasBody: false, idempotent: true, paged: false)
    public static let makeDraw = Operation(name: "makeDraw", method: .post, path: "/v1/host/event-options/{optionId}/draw", pathFields: ["optionId"], queryFields: [], headerFields: ["requestId"], hasBody: true, idempotent: true, paged: false)
    public static let publishDraw = Operation(name: "publishDraw", method: .post, path: "/v1/host/event-options/{optionId}/draw/publish", pathFields: ["optionId"], queryFields: [], headerFields: ["requestId"], hasBody: false, idempotent: true, paged: false)
    public static let setSeeds = Operation(name: "setSeeds", method: .put, path: "/v1/host/event-options/{optionId}/draw/seeds", pathFields: ["optionId"], queryFields: [], headerFields: [], hasBody: true, idempotent: false, paged: false)
    public static let listHostedEvents = Operation(name: "listHostedEvents", method: .get, path: "/v1/host/events", pathFields: [], queryFields: ["scope", "kind", "limit", "cursor"], headerFields: [], hasBody: false, idempotent: false, paged: true)
    public static let createEvent = Operation(name: "createEvent", method: .post, path: "/v1/host/events", pathFields: [], queryFields: [], headerFields: ["requestId"], hasBody: true, idempotent: true, paged: false)
    public static let deleteEvent = Operation(name: "deleteEvent", method: .delete, path: "/v1/host/events/{eventId}", pathFields: ["eventId"], queryFields: [], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let getHostedEvent = Operation(name: "getHostedEvent", method: .get, path: "/v1/host/events/{eventId}", pathFields: ["eventId"], queryFields: [], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let updateEvent = Operation(name: "updateEvent", method: .patch, path: "/v1/host/events/{eventId}", pathFields: ["eventId"], queryFields: [], headerFields: [], hasBody: true, idempotent: false, paged: false)
    public static let cancelEvent = Operation(name: "cancelEvent", method: .post, path: "/v1/host/events/{eventId}/cancel", pathFields: ["eventId"], queryFields: [], headerFields: ["requestId"], hasBody: true, idempotent: true, paged: false)
    public static let previewCancelEvent = Operation(name: "previewCancelEvent", method: .get, path: "/v1/host/events/{eventId}/cancel-preview", pathFields: ["eventId"], queryFields: [], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let getEventAttendance = Operation(name: "getEventAttendance", method: .get, path: "/v1/host/events/{eventId}/days/{dayId}/attendance", pathFields: ["eventId", "dayId"], queryFields: [], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let cancelEventDay = Operation(name: "cancelEventDay", method: .post, path: "/v1/host/events/{eventId}/days/{dayId}/cancel", pathFields: ["eventId", "dayId"], queryFields: [], headerFields: ["requestId"], hasBody: true, idempotent: true, paged: false)
    public static let previewCancelEventDay = Operation(name: "previewCancelEventDay", method: .get, path: "/v1/host/events/{eventId}/days/{dayId}/cancel-preview", pathFields: ["eventId", "dayId"], queryFields: [], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let markEveryoneCameToEvent = Operation(name: "markEveryoneCameToEvent", method: .post, path: "/v1/host/events/{eventId}/days/{dayId}/everyone-came", pathFields: ["eventId", "dayId"], queryFields: [], headerFields: ["requestId"], hasBody: true, idempotent: true, paged: false)
    public static let setDayPlan = Operation(name: "setDayPlan", method: .put, path: "/v1/host/events/{eventId}/days/{dayId}/plan", pathFields: ["eventId", "dayId"], queryFields: [], headerFields: [], hasBody: true, idempotent: false, paged: false)
    public static let postDayPlan = Operation(name: "postDayPlan", method: .post, path: "/v1/host/events/{eventId}/days/{dayId}/plan/post", pathFields: ["eventId", "dayId"], queryFields: [], headerFields: ["requestId"], hasBody: true, idempotent: true, paged: false)
    public static let answerHostInvite = Operation(name: "answerHostInvite", method: .post, path: "/v1/host/events/{eventId}/host-invite/respond", pathFields: ["eventId"], queryFields: [], headerFields: ["requestId"], hasBody: true, idempotent: true, paged: false)
    public static let inviteHost = Operation(name: "inviteHost", method: .post, path: "/v1/host/events/{eventId}/hosts", pathFields: ["eventId"], queryFields: [], headerFields: ["requestId"], hasBody: true, idempotent: true, paged: false)
    public static let removeHost = Operation(name: "removeHost", method: .delete, path: "/v1/host/events/{eventId}/hosts/{hostId}", pathFields: ["eventId", "hostId"], queryFields: [], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let allowHost = Operation(name: "allowHost", method: .post, path: "/v1/host/events/{eventId}/hosts/{hostId}/allow", pathFields: ["eventId", "hostId"], queryFields: [], headerFields: ["requestId"], hasBody: false, idempotent: true, paged: false)
    public static let denyHost = Operation(name: "denyHost", method: .post, path: "/v1/host/events/{eventId}/hosts/{hostId}/deny", pathFields: ["eventId", "hostId"], queryFields: [], headerFields: ["requestId"], hasBody: false, idempotent: true, paged: false)
    public static let leaveEvent = Operation(name: "leaveEvent", method: .post, path: "/v1/host/events/{eventId}/leave", pathFields: ["eventId"], queryFields: [], headerFields: ["requestId"], hasBody: false, idempotent: true, paged: false)
    public static let inviteToEvent = Operation(name: "inviteToEvent", method: .post, path: "/v1/host/events/{eventId}/options/{optionId}/invites", pathFields: ["eventId", "optionId"], queryFields: [], headerFields: ["requestId"], hasBody: true, idempotent: true, paged: false)
    public static let invitePhoneToEvent = Operation(name: "invitePhoneToEvent", method: .post, path: "/v1/host/events/{eventId}/options/{optionId}/phone-invites", pathFields: ["eventId", "optionId"], queryFields: [], headerFields: ["requestId"], hasBody: true, idempotent: true, paged: false)
    public static let publishEvent = Operation(name: "publishEvent", method: .post, path: "/v1/host/events/{eventId}/publish", pathFields: ["eventId"], queryFields: [], headerFields: ["requestId"], hasBody: false, idempotent: true, paged: false)
    public static let listEventRegistrations = Operation(name: "listEventRegistrations", method: .get, path: "/v1/host/events/{eventId}/registrations", pathFields: ["eventId"], queryFields: ["optionId", "limit", "cursor"], headerFields: [], hasBody: false, idempotent: false, paged: true)
    public static let exportEventRegistrations = Operation(name: "exportEventRegistrations", method: .get, path: "/v1/host/events/{eventId}/registrations/csv", pathFields: ["eventId"], queryFields: [], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let getRosterSummary = Operation(name: "getRosterSummary", method: .get, path: "/v1/host/events/{eventId}/roster-summary", pathFields: ["eventId"], queryFields: ["optionId"], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let previewEventUpdate = Operation(name: "previewEventUpdate", method: .post, path: "/v1/host/events/{eventId}/update-preview", pathFields: ["eventId"], queryFields: [], headerFields: [], hasBody: true, idempotent: false, paged: false)
    public static let setWaiver = Operation(name: "setWaiver", method: .put, path: "/v1/host/events/{eventId}/waiver", pathFields: ["eventId"], queryFields: [], headerFields: [], hasBody: true, idempotent: false, paged: false)
    public static let clearMatchResult = Operation(name: "clearMatchResult", method: .delete, path: "/v1/host/matches/{matchId}/result", pathFields: ["matchId"], queryFields: [], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let setMatchResult = Operation(name: "setMatchResult", method: .put, path: "/v1/host/matches/{matchId}/result", pathFields: ["matchId"], queryFields: [], headerFields: [], hasBody: true, idempotent: false, paged: false)
    public static let scheduleMatch = Operation(name: "scheduleMatch", method: .put, path: "/v1/host/matches/{matchId}/schedule", pathFields: ["matchId"], queryFields: [], headerFields: [], hasBody: true, idempotent: false, paged: false)
    public static let admitRegistration = Operation(name: "admitRegistration", method: .post, path: "/v1/host/registrations/{registrationId}/admit", pathFields: ["registrationId"], queryFields: [], headerFields: ["requestId"], hasBody: false, idempotent: true, paged: false)
    public static let cancelRegistrationInvite = Operation(name: "cancelRegistrationInvite", method: .post, path: "/v1/host/registrations/{registrationId}/cancel-invite", pathFields: ["registrationId"], queryFields: [], headerFields: ["requestId"], hasBody: false, idempotent: true, paged: false)
    public static let changeRegistrationPaid = Operation(name: "changeRegistrationPaid", method: .post, path: "/v1/host/registrations/{registrationId}/change-paid", pathFields: ["registrationId"], queryFields: [], headerFields: ["requestId"], hasBody: true, idempotent: true, paged: false)
    public static let setEventAttendance = Operation(name: "setEventAttendance", method: .put, path: "/v1/host/registrations/{registrationId}/days/{dayId}/attendance", pathFields: ["registrationId", "dayId"], queryFields: [], headerFields: [], hasBody: true, idempotent: false, paged: false)
    public static let markRegistrationNotPaid = Operation(name: "markRegistrationNotPaid", method: .post, path: "/v1/host/registrations/{registrationId}/mark-not-paid", pathFields: ["registrationId"], queryFields: [], headerFields: ["requestId"], hasBody: false, idempotent: true, paged: false)
    public static let markRegistrationPaid = Operation(name: "markRegistrationPaid", method: .post, path: "/v1/host/registrations/{registrationId}/mark-paid", pathFields: ["registrationId"], queryFields: [], headerFields: ["requestId"], hasBody: true, idempotent: true, paged: false)
    public static let moveRegistration = Operation(name: "moveRegistration", method: .post, path: "/v1/host/registrations/{registrationId}/move", pathFields: ["registrationId"], queryFields: [], headerFields: ["requestId"], hasBody: true, idempotent: true, paged: false)
    public static let listRegistrationMoveTargets = Operation(name: "listRegistrationMoveTargets", method: .get, path: "/v1/host/registrations/{registrationId}/move-targets", pathFields: ["registrationId"], queryFields: [], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let pairRegistration = Operation(name: "pairRegistration", method: .post, path: "/v1/host/registrations/{registrationId}/pair", pathFields: ["registrationId"], queryFields: [], headerFields: ["requestId"], hasBody: true, idempotent: true, paged: false)
    public static let markRegistrationRefundSent = Operation(name: "markRegistrationRefundSent", method: .post, path: "/v1/host/registrations/{registrationId}/refund-sent", pathFields: ["registrationId"], queryFields: [], headerFields: ["requestId"], hasBody: true, idempotent: true, paged: false)
    public static let remindRegistration = Operation(name: "remindRegistration", method: .post, path: "/v1/host/registrations/{registrationId}/remind", pathFields: ["registrationId"], queryFields: [], headerFields: ["requestId"], hasBody: false, idempotent: true, paged: false)
    public static let remindEventInvite = Operation(name: "remindEventInvite", method: .post, path: "/v1/host/registrations/{registrationId}/remind-invite", pathFields: ["registrationId"], queryFields: [], headerFields: ["requestId"], hasBody: false, idempotent: true, paged: false)
    public static let removeRegistration = Operation(name: "removeRegistration", method: .post, path: "/v1/host/registrations/{registrationId}/remove", pathFields: ["registrationId"], queryFields: [], headerFields: ["requestId"], hasBody: true, idempotent: true, paged: false)
    public static let undoMarkRegistrationPaid = Operation(name: "undoMarkRegistrationPaid", method: .post, path: "/v1/host/registrations/{registrationId}/undo-mark-paid", pathFields: ["registrationId"], queryFields: [], headerFields: ["requestId"], hasBody: false, idempotent: true, paged: false)
    public static let unpairRegistration = Operation(name: "unpairRegistration", method: .post, path: "/v1/host/registrations/{registrationId}/unpair", pathFields: ["registrationId"], queryFields: [], headerFields: ["requestId"], hasBody: false, idempotent: true, paged: false)
    public static let waiveRegistrationFee = Operation(name: "waiveRegistrationFee", method: .post, path: "/v1/host/registrations/{registrationId}/waive-fee", pathFields: ["registrationId"], queryFields: [], headerFields: ["requestId"], hasBody: false, idempotent: true, paged: false)
    public static let withdrawRegistration = Operation(name: "withdrawRegistration", method: .post, path: "/v1/host/registrations/{registrationId}/withdraw", pathFields: ["registrationId"], queryFields: [], headerFields: ["requestId"], hasBody: true, idempotent: true, paged: false)
    public static let listLevels = Operation(name: "listLevels", method: .get, path: "/v1/levels", pathFields: [], queryFields: ["junior", "playerId"], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let getMePage = Operation(name: "getMePage", method: .get, path: "/v1/me", pathFields: [], queryFields: [], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let getAccount = Operation(name: "getAccount", method: .get, path: "/v1/me/account", pathFields: [], queryFields: [], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let updateAccount = Operation(name: "updateAccount", method: .patch, path: "/v1/me/account", pathFields: [], queryFields: [], headerFields: [], hasBody: true, idempotent: false, paged: false)
    public static let deleteAccount = Operation(name: "deleteAccount", method: .post, path: "/v1/me/account/delete", pathFields: [], queryFields: [], headerFields: [], hasBody: true, idempotent: false, paged: false)
    public static let listMyCoaches = Operation(name: "listMyCoaches", method: .get, path: "/v1/me/coaches", pathFields: [], queryFields: [], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let joinCoach = Operation(name: "joinCoach", method: .post, path: "/v1/me/coaches", pathFields: [], queryFields: [], headerFields: ["requestId"], hasBody: true, idempotent: true, paged: false)
    public static let leaveCoach = Operation(name: "leaveCoach", method: .delete, path: "/v1/me/coaches/{providerId}", pathFields: ["providerId"], queryFields: [], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let setUpCoaching = Operation(name: "setUpCoaching", method: .put, path: "/v1/me/coaching", pathFields: [], queryFields: [], headerFields: [], hasBody: true, idempotent: false, paged: false)
    public static let setMyLevel = Operation(name: "setMyLevel", method: .put, path: "/v1/me/level", pathFields: [], queryFields: [], headerFields: [], hasBody: true, idempotent: false, paged: false)
    public static let getNotificationPreferences = Operation(name: "getNotificationPreferences", method: .get, path: "/v1/me/notification-preferences", pathFields: [], queryFields: [], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let updateNotificationPreferences = Operation(name: "updateNotificationPreferences", method: .patch, path: "/v1/me/notification-preferences", pathFields: [], queryFields: [], headerFields: [], hasBody: true, idempotent: false, paged: false)
    public static let completeOnboarding = Operation(name: "completeOnboarding", method: .post, path: "/v1/me/onboarding", pathFields: [], queryFields: [], headerFields: ["requestId"], hasBody: true, idempotent: true, paged: false)
    public static let setPassword = Operation(name: "setPassword", method: .put, path: "/v1/me/password", pathFields: [], queryFields: [], headerFields: [], hasBody: true, idempotent: false, paged: false)
    public static let changePassword = Operation(name: "changePassword", method: .post, path: "/v1/me/password/change", pathFields: [], queryFields: [], headerFields: [], hasBody: true, idempotent: false, paged: false)
    public static let sendPasswordCode = Operation(name: "sendPasswordCode", method: .post, path: "/v1/me/password/codes", pathFields: [], queryFields: [], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let verifyPasswordCode = Operation(name: "verifyPasswordCode", method: .post, path: "/v1/me/password/codes/verify", pathFields: [], queryFields: [], headerFields: [], hasBody: true, idempotent: false, paged: false)
    public static let provePassword = Operation(name: "provePassword", method: .post, path: "/v1/me/password/proof", pathFields: [], queryFields: [], headerFields: [], hasBody: true, idempotent: false, paged: false)
    public static let startPhoneChange = Operation(name: "startPhoneChange", method: .post, path: "/v1/me/phone-change", pathFields: [], queryFields: [], headerFields: [], hasBody: true, idempotent: false, paged: false)
    public static let resendPhoneChangeCode = Operation(name: "resendPhoneChangeCode", method: .post, path: "/v1/me/phone-change/resend", pathFields: [], queryFields: [], headerFields: [], hasBody: true, idempotent: false, paged: false)
    public static let finishPhoneChange = Operation(name: "finishPhoneChange", method: .post, path: "/v1/me/phone-change/verify", pathFields: [], queryFields: [], headerFields: [], hasBody: true, idempotent: false, paged: false)
    public static let removeMyPhoto = Operation(name: "removeMyPhoto", method: .delete, path: "/v1/me/photo", pathFields: [], queryFields: [], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let setMyPhoto = Operation(name: "setMyPhoto", method: .put, path: "/v1/me/photo", pathFields: [], queryFields: [], headerFields: [], hasBody: true, idempotent: false, paged: false)
    public static let getPrivacy = Operation(name: "getPrivacy", method: .get, path: "/v1/me/privacy", pathFields: [], queryFields: [], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let updatePrivacy = Operation(name: "updatePrivacy", method: .patch, path: "/v1/me/privacy", pathFields: [], queryFields: [], headerFields: [], hasBody: true, idempotent: false, paged: false)
    public static let suggestUsername = Operation(name: "suggestUsername", method: .post, path: "/v1/me/username-suggestions", pathFields: [], queryFields: [], headerFields: [], hasBody: true, idempotent: false, paged: false)
    public static let listLedger = Operation(name: "listLedger", method: .get, path: "/v1/money/ledger", pathFields: [], queryFields: ["timezone", "before", "messageRefs", "limit", "cursor"], headerFields: [], hasBody: false, idempotent: false, paged: true)
    public static let messageAboutMoney = Operation(name: "messageAboutMoney", method: .post, path: "/v1/money/messages", pathFields: [], queryFields: [], headerFields: ["requestId"], hasBody: true, idempotent: true, paged: false)
    public static let confirmRefund = Operation(name: "confirmRefund", method: .post, path: "/v1/money/refunds/{refundId}/got-it", pathFields: ["refundId"], queryFields: [], headerFields: ["requestId"], hasBody: false, idempotent: true, paged: false)
    public static let listNotifications = Operation(name: "listNotifications", method: .get, path: "/v1/notifications", pathFields: [], queryFields: ["limit", "cursor"], headerFields: [], hasBody: false, idempotent: false, paged: true)
    public static let markNotificationsRead = Operation(name: "markNotificationsRead", method: .post, path: "/v1/notifications/read", pathFields: [], queryFields: [], headerFields: ["requestId"], hasBody: false, idempotent: true, paged: false)
    public static let getSeries = Operation(name: "getSeries", method: .get, path: "/v1/offerings/{offeringId}", pathFields: ["offeringId"], queryFields: [], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let bookOpenTime = Operation(name: "bookOpenTime", method: .post, path: "/v1/open-times/book", pathFields: [], queryFields: [], headerFields: ["requestId"], hasBody: true, idempotent: true, paged: false)
    public static let quoteOpenTime = Operation(name: "quoteOpenTime", method: .post, path: "/v1/open-times/quote", pathFields: [], queryFields: [], headerFields: [], hasBody: true, idempotent: false, paged: false)
    public static let markOrderPaid = Operation(name: "markOrderPaid", method: .post, path: "/v1/orders/{orderId}/mark-paid", pathFields: ["orderId"], queryFields: [], headerFields: ["requestId"], hasBody: true, idempotent: true, paged: false)
    public static let markOrderSent = Operation(name: "markOrderSent", method: .post, path: "/v1/orders/{orderId}/mark-sent", pathFields: ["orderId"], queryFields: [], headerFields: ["requestId"], hasBody: true, idempotent: true, paged: false)
    public static let payOrderByCard = Operation(name: "payOrderByCard", method: .post, path: "/v1/orders/{orderId}/pay-by-card", pathFields: ["orderId"], queryFields: [], headerFields: ["requestId"], hasBody: false, idempotent: true, paged: false)
    public static let listPackagePurchases = Operation(name: "listPackagePurchases", method: .get, path: "/v1/package-purchases", pathFields: [], queryFields: [], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let buyPackage = Operation(name: "buyPackage", method: .post, path: "/v1/packages/{packageId}/purchases", pathFields: ["packageId"], queryFields: [], headerFields: ["requestId"], hasBody: true, idempotent: true, paged: false)
    public static let quotePackage = Operation(name: "quotePackage", method: .get, path: "/v1/packages/{packageId}/quote", pathFields: ["packageId"], queryFields: [], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let listPayments = Operation(name: "listPayments", method: .get, path: "/v1/payments", pathFields: [], queryFields: ["limit", "cursor"], headerFields: [], hasBody: false, idempotent: false, paged: true)
    public static let getToPay = Operation(name: "getToPay", method: .get, path: "/v1/payments/to-pay", pathFields: [], queryFields: [], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let searchPeople = Operation(name: "searchPeople", method: .post, path: "/v1/people/search", pathFields: [], queryFields: ["limit", "cursor"], headerFields: [], hasBody: true, idempotent: false, paged: true)
    public static let getPerson = Operation(name: "getPerson", method: .get, path: "/v1/people/{userId}", pathFields: ["userId"], queryFields: [], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let listPlayers = Operation(name: "listPlayers", method: .get, path: "/v1/players", pathFields: [], queryFields: [], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let addJunior = Operation(name: "addJunior", method: .post, path: "/v1/players", pathFields: [], queryFields: [], headerFields: ["requestId"], hasBody: true, idempotent: true, paged: false)
    public static let removeJunior = Operation(name: "removeJunior", method: .delete, path: "/v1/players/{playerId}", pathFields: ["playerId"], queryFields: [], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let updatePlayer = Operation(name: "updatePlayer", method: .patch, path: "/v1/players/{playerId}", pathFields: ["playerId"], queryFields: [], headerFields: [], hasBody: true, idempotent: false, paged: false)
    public static let listLessons = Operation(name: "listLessons", method: .get, path: "/v1/players/{playerId}/lessons", pathFields: ["playerId"], queryFields: ["limit", "cursor"], headerFields: [], hasBody: false, idempotent: false, paged: true)
    public static let removePlayerPhoto = Operation(name: "removePlayerPhoto", method: .delete, path: "/v1/players/{playerId}/photo", pathFields: ["playerId"], queryFields: [], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let setPlayerPhoto = Operation(name: "setPlayerPhoto", method: .put, path: "/v1/players/{playerId}/photo", pathFields: ["playerId"], queryFields: [], headerFields: [], hasBody: true, idempotent: false, paged: false)
    public static let getProgress = Operation(name: "getProgress", method: .get, path: "/v1/players/{playerId}/progress", pathFields: ["playerId"], queryFields: [], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let getMyQr = Operation(name: "getMyQr", method: .get, path: "/v1/qr", pathFields: [], queryFields: [], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let connectByQr = Operation(name: "connectByQr", method: .post, path: "/v1/qr/connect", pathFields: [], queryFields: [], headerFields: ["requestId"], hasBody: true, idempotent: true, paged: false)
    public static let resolveQr = Operation(name: "resolveQr", method: .post, path: "/v1/qr/resolve", pathFields: [], queryFields: [], headerFields: [], hasBody: true, idempotent: false, paged: false)
    public static let quoteOrder = Operation(name: "quoteOrder", method: .post, path: "/v1/quotes", pathFields: [], queryFields: [], headerFields: [], hasBody: true, idempotent: false, paged: false)
    public static let listRegistrations = Operation(name: "listRegistrations", method: .get, path: "/v1/registrations", pathFields: [], queryFields: ["scope", "limit", "cursor"], headerFields: [], hasBody: false, idempotent: false, paged: true)
    public static let getRegistration = Operation(name: "getRegistration", method: .get, path: "/v1/registrations/{registrationId}", pathFields: ["registrationId"], queryFields: [], headerFields: ["token"], hasBody: false, idempotent: false, paged: false)
    public static let cancelRegistration = Operation(name: "cancelRegistration", method: .post, path: "/v1/registrations/{registrationId}/cancel", pathFields: ["registrationId"], queryFields: [], headerFields: ["token", "requestId"], hasBody: false, idempotent: true, paged: false)
    public static let openRegistrationCheckout = Operation(name: "openRegistrationCheckout", method: .post, path: "/v1/registrations/{registrationId}/checkout", pathFields: ["registrationId"], queryFields: [], headerFields: ["token", "requestId"], hasBody: false, idempotent: true, paged: false)
    public static let cancelRegistrationDay = Operation(name: "cancelRegistrationDay", method: .post, path: "/v1/registrations/{registrationId}/days/{dayId}/cancel", pathFields: ["registrationId", "dayId"], queryFields: [], headerFields: ["token", "requestId"], hasBody: false, idempotent: true, paged: false)
    public static let previewCancelRegistrationDay = Operation(name: "previewCancelRegistrationDay", method: .get, path: "/v1/registrations/{registrationId}/days/{dayId}/cancel-preview", pathFields: ["registrationId", "dayId"], queryFields: [], headerFields: ["token"], hasBody: false, idempotent: false, paged: false)
    public static let markRegistrationSent = Operation(name: "markRegistrationSent", method: .post, path: "/v1/registrations/{registrationId}/mark-sent", pathFields: ["registrationId"], queryFields: [], headerFields: ["token", "requestId"], hasBody: true, idempotent: true, paged: false)
    public static let payRegistrationBalance = Operation(name: "payRegistrationBalance", method: .post, path: "/v1/registrations/{registrationId}/pay-balance", pathFields: ["registrationId"], queryFields: [], headerFields: ["token", "requestId"], hasBody: false, idempotent: true, paged: false)
    public static let releaseRegistrationCheckout = Operation(name: "releaseRegistrationCheckout", method: .post, path: "/v1/registrations/{registrationId}/release-checkout", pathFields: ["registrationId"], queryFields: [], headerFields: ["requestId"], hasBody: true, idempotent: true, paged: false)
    public static let search = Operation(name: "search", method: .get, path: "/v1/search", pathFields: [], queryFields: ["limit", "cursor", "what", "forPlayerId", "audience", "matchLevel", "days", "times", "q", "area", "maxPriceCents", "minPriceCents", "dateFrom", "dateTo", "timeFromMinutes", "timeToMinutes"], headerFields: [], hasBody: false, idempotent: false, paged: true)
    public static let listSessions = Operation(name: "listSessions", method: .get, path: "/v1/sessions", pathFields: [], queryFields: ["type", "area", "query", "limit", "cursor"], headerFields: [], hasBody: false, idempotent: false, paged: true)
    public static let getSession = Operation(name: "getSession", method: .get, path: "/v1/sessions/{sessionId}", pathFields: ["sessionId"], queryFields: [], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let getLesson = Operation(name: "getLesson", method: .get, path: "/v1/sessions/{sessionId}/players/{playerId}", pathFields: ["sessionId", "playerId"], queryFields: [], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let sendSupportMessage = Operation(name: "sendSupportMessage", method: .post, path: "/v1/support/messages", pathFields: [], queryFields: [], headerFields: ["requestId"], hasBody: true, idempotent: true, paged: false)
    public static let listThreads = Operation(name: "listThreads", method: .get, path: "/v1/threads", pathFields: [], queryFields: ["limit", "cursor"], headerFields: [], hasBody: false, idempotent: false, paged: true)
    public static let startThread = Operation(name: "startThread", method: .post, path: "/v1/threads", pathFields: [], queryFields: [], headerFields: ["requestId"], hasBody: true, idempotent: true, paged: false)
    public static let listChatContacts = Operation(name: "listChatContacts", method: .get, path: "/v1/threads/contacts", pathFields: [], queryFields: [], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let createChatGroup = Operation(name: "createChatGroup", method: .post, path: "/v1/threads/groups", pathFields: [], queryFields: [], headerFields: ["requestId"], hasBody: true, idempotent: true, paged: false)
    public static let listChatGroupPeople = Operation(name: "listChatGroupPeople", method: .get, path: "/v1/threads/groups/people", pathFields: [], queryFields: [], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let searchThreads = Operation(name: "searchThreads", method: .post, path: "/v1/threads/search", pathFields: [], queryFields: ["limit", "cursor"], headerFields: [], hasBody: true, idempotent: false, paged: true)
    public static let announce = Operation(name: "announce", method: .post, path: "/v1/threads/{threadId}/announcements", pathFields: ["threadId"], queryFields: [], headerFields: ["requestId"], hasBody: true, idempotent: true, paged: false)
    public static let unblockThread = Operation(name: "unblockThread", method: .delete, path: "/v1/threads/{threadId}/block", pathFields: ["threadId"], queryFields: [], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let blockThread = Operation(name: "blockThread", method: .put, path: "/v1/threads/{threadId}/block", pathFields: ["threadId"], queryFields: [], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let listThreadDates = Operation(name: "listThreadDates", method: .get, path: "/v1/threads/{threadId}/dates", pathFields: ["threadId"], queryFields: [], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let getThreadDetails = Operation(name: "getThreadDetails", method: .get, path: "/v1/threads/{threadId}/details", pathFields: ["threadId"], queryFields: [], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let updateThreadDetails = Operation(name: "updateThreadDetails", method: .put, path: "/v1/threads/{threadId}/details", pathFields: ["threadId"], queryFields: [], headerFields: [], hasBody: true, idempotent: false, paged: false)
    public static let getThreadEvents = Operation(name: "getThreadEvents", method: .get, path: "/v1/threads/{threadId}/events", pathFields: ["threadId"], queryFields: [], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let reportThreadGroup = Operation(name: "reportThreadGroup", method: .post, path: "/v1/threads/{threadId}/group-report", pathFields: ["threadId"], queryFields: [], headerFields: ["requestId"], hasBody: true, idempotent: true, paged: false)
    public static let restoreThreadDate = Operation(name: "restoreThreadDate", method: .delete, path: "/v1/threads/{threadId}/hidden-dates/{date}", pathFields: ["threadId", "date"], queryFields: [], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let hideThreadDate = Operation(name: "hideThreadDate", method: .put, path: "/v1/threads/{threadId}/hidden-dates/{date}", pathFields: ["threadId", "date"], queryFields: [], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let hideThread = Operation(name: "hideThread", method: .post, path: "/v1/threads/{threadId}/hide", pathFields: ["threadId"], queryFields: [], headerFields: ["requestId"], hasBody: false, idempotent: true, paged: false)
    public static let leaveThread = Operation(name: "leaveThread", method: .post, path: "/v1/threads/{threadId}/leave", pathFields: ["threadId"], queryFields: [], headerFields: ["requestId"], hasBody: false, idempotent: true, paged: false)
    public static let listThreadLocations = Operation(name: "listThreadLocations", method: .get, path: "/v1/threads/{threadId}/locations", pathFields: ["threadId"], queryFields: [], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let listThreadMembers = Operation(name: "listThreadMembers", method: .get, path: "/v1/threads/{threadId}/members", pathFields: ["threadId"], queryFields: ["mentionPicker"], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let addThreadMembers = Operation(name: "addThreadMembers", method: .post, path: "/v1/threads/{threadId}/members", pathFields: ["threadId"], queryFields: [], headerFields: ["requestId"], hasBody: true, idempotent: true, paged: false)
    public static let removeThreadMember = Operation(name: "removeThreadMember", method: .delete, path: "/v1/threads/{threadId}/members/{memberRef}", pathFields: ["threadId", "memberRef"], queryFields: [], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let listMessages = Operation(name: "listMessages", method: .get, path: "/v1/threads/{threadId}/messages", pathFields: ["threadId"], queryFields: ["limit", "cursor"], headerFields: [], hasBody: false, idempotent: false, paged: true)
    public static let sendMessage = Operation(name: "sendMessage", method: .post, path: "/v1/threads/{threadId}/messages", pathFields: ["threadId"], queryFields: [], headerFields: ["requestId"], hasBody: true, idempotent: true, paged: false)
    public static let listMessagesAround = Operation(name: "listMessagesAround", method: .get, path: "/v1/threads/{threadId}/messages/{messageId}/around", pathFields: ["threadId", "messageId"], queryFields: ["before", "after"], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let setThreadMode = Operation(name: "setThreadMode", method: .put, path: "/v1/threads/{threadId}/mode", pathFields: ["threadId"], queryFields: [], headerFields: [], hasBody: true, idempotent: false, paged: false)
    public static let muteThread = Operation(name: "muteThread", method: .put, path: "/v1/threads/{threadId}/muted", pathFields: ["threadId"], queryFields: [], headerFields: [], hasBody: true, idempotent: false, paged: false)
    public static let renameThread = Operation(name: "renameThread", method: .put, path: "/v1/threads/{threadId}/name", pathFields: ["threadId"], queryFields: [], headerFields: [], hasBody: true, idempotent: false, paged: false)
    public static let updateThreadNotifications = Operation(name: "updateThreadNotifications", method: .patch, path: "/v1/threads/{threadId}/notifications", pathFields: ["threadId"], queryFields: [], headerFields: [], hasBody: true, idempotent: false, paged: false)
    public static let unpinThread = Operation(name: "unpinThread", method: .delete, path: "/v1/threads/{threadId}/pin", pathFields: ["threadId"], queryFields: [], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let pinThread = Operation(name: "pinThread", method: .put, path: "/v1/threads/{threadId}/pin", pathFields: ["threadId"], queryFields: [], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let moveThreadPin = Operation(name: "moveThreadPin", method: .post, path: "/v1/threads/{threadId}/pin/move", pathFields: ["threadId"], queryFields: [], headerFields: ["requestId"], hasBody: true, idempotent: true, paged: false)
    public static let pinMessage = Operation(name: "pinMessage", method: .post, path: "/v1/threads/{threadId}/pinned-messages", pathFields: ["threadId"], queryFields: [], headerFields: ["requestId"], hasBody: true, idempotent: true, paged: false)
    public static let unpinMessage = Operation(name: "unpinMessage", method: .delete, path: "/v1/threads/{threadId}/pinned-messages/{pinId}", pathFields: ["threadId", "pinId"], queryFields: [], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let setReadPosition = Operation(name: "setReadPosition", method: .put, path: "/v1/threads/{threadId}/read-position", pathFields: ["threadId"], queryFields: [], headerFields: [], hasBody: true, idempotent: false, paged: false)
    public static let listThreadRecords = Operation(name: "listThreadRecords", method: .get, path: "/v1/threads/{threadId}/records", pathFields: ["threadId"], queryFields: ["which", "after", "limit", "cursor"], headerFields: [], hasBody: false, idempotent: false, paged: true)
    public static let reportThread = Operation(name: "reportThread", method: .post, path: "/v1/threads/{threadId}/report", pathFields: ["threadId"], queryFields: [], headerFields: ["requestId"], hasBody: true, idempotent: true, paged: false)
    public static let searchMessages = Operation(name: "searchMessages", method: .post, path: "/v1/threads/{threadId}/search", pathFields: ["threadId"], queryFields: [], headerFields: [], hasBody: true, idempotent: false, paged: false)
    public static let openSearchHit = Operation(name: "openSearchHit", method: .get, path: "/v1/threads/{threadId}/search-hits/{messageId}", pathFields: ["threadId", "messageId"], queryFields: ["before", "after"], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let setThreadShowName = Operation(name: "setThreadShowName", method: .put, path: "/v1/threads/{threadId}/show-name", pathFields: ["threadId"], queryFields: [], headerFields: [], hasBody: true, idempotent: false, paged: false)
    public static let markThreadUnread = Operation(name: "markThreadUnread", method: .put, path: "/v1/threads/{threadId}/unread", pathFields: ["threadId"], queryFields: [], headerFields: [], hasBody: true, idempotent: false, paged: false)
    public static let listTodo = Operation(name: "listTodo", method: .get, path: "/v1/todo", pathFields: [], queryFields: [], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let getTodoItem = Operation(name: "getTodoItem", method: .get, path: "/v1/todo/items/{itemId}", pathFields: ["itemId"], queryFields: [], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let getTodoThread = Operation(name: "getTodoThread", method: .get, path: "/v1/todo/thread", pathFields: [], queryFields: [], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let all: [Operation] = [
        listSafetyChecks,
        reviewSafetyCheck,
        listAgents,
        allowAgent,
        disconnectAgent,
        updateAgent,
        getCapabilities,
        resolveAssistantAction,
        clearAssistant,
        listAssistantMessages,
        sendAssistantMessage,
        sendCode,
        verifyCode,
        completePasswordReset,
        refreshSession,
        getSignedIn,
        signIn,
        sendSignInCode,
        verifySignInCode,
        signOut,
        getSignOutProof,
        signOutWithProof,
        completeSignUp,
        startSignIn,
        listAvailableAgents,
        listBookings,
        createBooking,
        getBooking,
        acceptLessonChange,
        acceptInvite,
        answerBookingMove,
        cancelBooking,
        openBookingCheckout,
        declineLessonChange,
        declineInvite,
        markBookingSent,
        moveBooking,
        listBookingMoveTargets,
        payBookingBalance,
        changePayMethod,
        releaseBookingCheckout,
        setBookingSkills,
        usePrepaidLesson,
        getCalendar,
        createCalendarFeed,
        resetCalendarFeed,
        getCalendarFeeds,
        disconnectCalendarFeed,
        connectCalendarFeed,
        listAvailability,
        addAvailability,
        blockTime,
        editAvailability,
        removeAvailability,
        admitBooking,
        approveBooking,
        setAttendance,
        changeBookingPaid,
        declineBooking,
        markBookingNotPaid,
        markBookingPaid,
        markBookingRefundSent,
        undoMarkBookingPaid,
        waiveBookingFee,
        getCoachDays,
        getCoachWeeks,
        listCertifications,
        addCertification,
        removeCertification,
        changeCertification,
        getClientContext,
        listClientInvites,
        addClientInvites,
        previewClientInvites,
        removeClientInvite,
        listClients,
        searchClients,
        removeClient,
        getClient,
        updateClient,
        listInviteTargets,
        orderCourts,
        listCourts,
        addCourt,
        removeCourt,
        changeCourt,
        listSoldCredits,
        cancelDay,
        cancelLessonsOnDay,
        previewCancelDay,
        createGroup,
        deleteGroup,
        renameGroup,
        addToGroup,
        removeFromGroup,
        getHours,
        setHours,
        getInvitePage,
        sendInvites,
        setLessonGap,
        answerPaymentCheck,
        getMoneyMonth,
        exportMoneyMonth,
        remindToPay,
        getMoneySummary,
        getCoachNav,
        listOfferedSessions,
        listOfferings,
        createOffering,
        getOfferingsOverview,
        getOffering,
        updateOffering,
        addOfferingDate,
        moveOffering,
        previewMoveOffering,
        removeEmptyDates,
        setOfferingSkills,
        stopOffering,
        previewStopOffering,
        markPurchaseNotReceived,
        markPurchasePaid,
        listPackages,
        addPackage,
        removePackage,
        changePackage,
        getCoachPage,
        updateCoachPage,
        getPayMethods,
        updatePayMethods,
        removePayQr,
        setPayQr,
        connectPayouts,
        refreshPayouts,
        getPlan,
        managePlan,
        subscribeToPlan,
        getCoachPlayer,
        setProgressLevel,
        submitSafetyCheck,
        listCoachSessions,
        getCoachSession,
        updateSession,
        cancelSession,
        markEveryoneCame,
        inviteToSession,
        moveSession,
        previewMoveSession,
        invitePhoneToSession,
        addPlayerToSession,
        setLessonLevel,
        setLessonNote,
        setLessonSkills,
        removeSessionSeries,
        getRoster,
        setSessionSkills,
        previewSessionUpdate,
        getCoachSettings,
        updateCoachSettings,
        getCoachSetup,
        dismissCoachSetup,
        getCoachSetupSteps,
        textInvites,
        getBookingDraft,
        listTimeOff,
        addTimeOff,
        removeTimeOff,
        getCoachTodo,
        listWeeklySeries,
        listCoaches,
        getCoach,
        listOpenTimes,
        listCoachPackages,
        getCoachSchedule,
        listConnectionRequests,
        requestConnection,
        acceptConnection,
        blockConnection,
        declineConnection,
        hideConnectionRequest,
        reportConnection,
        listCredits,
        registerDevice,
        unregisterDevice,
        listEventDays,
        listEvents,
        getEvent,
        getDraw,
        quoteEvent,
        registerForEvent,
        getEventDefaults,
        cancelEventInvite,
        makeDraw,
        publishDraw,
        setSeeds,
        listHostedEvents,
        createEvent,
        deleteEvent,
        getHostedEvent,
        updateEvent,
        cancelEvent,
        previewCancelEvent,
        getEventAttendance,
        cancelEventDay,
        previewCancelEventDay,
        markEveryoneCameToEvent,
        setDayPlan,
        postDayPlan,
        answerHostInvite,
        inviteHost,
        removeHost,
        allowHost,
        denyHost,
        leaveEvent,
        inviteToEvent,
        invitePhoneToEvent,
        publishEvent,
        listEventRegistrations,
        exportEventRegistrations,
        getRosterSummary,
        previewEventUpdate,
        setWaiver,
        clearMatchResult,
        setMatchResult,
        scheduleMatch,
        admitRegistration,
        cancelRegistrationInvite,
        changeRegistrationPaid,
        setEventAttendance,
        markRegistrationNotPaid,
        markRegistrationPaid,
        moveRegistration,
        listRegistrationMoveTargets,
        pairRegistration,
        markRegistrationRefundSent,
        remindRegistration,
        remindEventInvite,
        removeRegistration,
        undoMarkRegistrationPaid,
        unpairRegistration,
        waiveRegistrationFee,
        withdrawRegistration,
        listLevels,
        getMePage,
        getAccount,
        updateAccount,
        deleteAccount,
        listMyCoaches,
        joinCoach,
        leaveCoach,
        setUpCoaching,
        setMyLevel,
        getNotificationPreferences,
        updateNotificationPreferences,
        completeOnboarding,
        setPassword,
        changePassword,
        sendPasswordCode,
        verifyPasswordCode,
        provePassword,
        startPhoneChange,
        resendPhoneChangeCode,
        finishPhoneChange,
        removeMyPhoto,
        setMyPhoto,
        getPrivacy,
        updatePrivacy,
        suggestUsername,
        listLedger,
        messageAboutMoney,
        confirmRefund,
        listNotifications,
        markNotificationsRead,
        getSeries,
        bookOpenTime,
        quoteOpenTime,
        markOrderPaid,
        markOrderSent,
        payOrderByCard,
        listPackagePurchases,
        buyPackage,
        quotePackage,
        listPayments,
        getToPay,
        searchPeople,
        getPerson,
        listPlayers,
        addJunior,
        removeJunior,
        updatePlayer,
        listLessons,
        removePlayerPhoto,
        setPlayerPhoto,
        getProgress,
        getMyQr,
        connectByQr,
        resolveQr,
        quoteOrder,
        listRegistrations,
        getRegistration,
        cancelRegistration,
        openRegistrationCheckout,
        cancelRegistrationDay,
        previewCancelRegistrationDay,
        markRegistrationSent,
        payRegistrationBalance,
        releaseRegistrationCheckout,
        search,
        listSessions,
        getSession,
        getLesson,
        sendSupportMessage,
        listThreads,
        startThread,
        listChatContacts,
        createChatGroup,
        listChatGroupPeople,
        searchThreads,
        announce,
        unblockThread,
        blockThread,
        listThreadDates,
        getThreadDetails,
        updateThreadDetails,
        getThreadEvents,
        reportThreadGroup,
        restoreThreadDate,
        hideThreadDate,
        hideThread,
        leaveThread,
        listThreadLocations,
        listThreadMembers,
        addThreadMembers,
        removeThreadMember,
        listMessages,
        sendMessage,
        listMessagesAround,
        setThreadMode,
        muteThread,
        renameThread,
        updateThreadNotifications,
        unpinThread,
        pinThread,
        moveThreadPin,
        pinMessage,
        unpinMessage,
        setReadPosition,
        listThreadRecords,
        reportThread,
        searchMessages,
        openSearchHit,
        setThreadShowName,
        markThreadUnread,
        listTodo,
        getTodoItem,
        getTodoThread,
    ]
}
