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
    public static let listBookings = Operation(name: "listBookings", method: .get, path: "/v1/bookings", pathFields: [], queryFields: ["scope", "from", "to", "limit", "cursor"], headerFields: [], hasBody: false, idempotent: false, paged: true)
    public static let createBooking = Operation(name: "createBooking", method: .post, path: "/v1/bookings", pathFields: [], queryFields: [], headerFields: ["requestId"], hasBody: true, idempotent: true, paged: false)
    public static let getBooking = Operation(name: "getBooking", method: .get, path: "/v1/bookings/{bookingId}", pathFields: ["bookingId"], queryFields: [], headerFields: ["token"], hasBody: false, idempotent: false, paged: false)
    public static let acceptLessonChange = Operation(name: "acceptLessonChange", method: .post, path: "/v1/bookings/{bookingId}/accept-change", pathFields: ["bookingId"], queryFields: [], headerFields: ["token", "requestId"], hasBody: false, idempotent: true, paged: false)
    public static let acceptInvite = Operation(name: "acceptInvite", method: .post, path: "/v1/bookings/{bookingId}/accept-invite", pathFields: ["bookingId"], queryFields: [], headerFields: ["token", "requestId"], hasBody: true, idempotent: true, paged: false)
    public static let answerBookingMove = Operation(name: "answerBookingMove", method: .post, path: "/v1/bookings/{bookingId}/answer-move", pathFields: ["bookingId"], queryFields: [], headerFields: ["token", "requestId"], hasBody: true, idempotent: true, paged: false)
    public static let cancelBooking = Operation(name: "cancelBooking", method: .post, path: "/v1/bookings/{bookingId}/cancel", pathFields: ["bookingId"], queryFields: [], headerFields: ["token", "requestId"], hasBody: true, idempotent: true, paged: false)
    public static let openBookingCheckout = Operation(name: "openBookingCheckout", method: .post, path: "/v1/bookings/{bookingId}/checkout", pathFields: ["bookingId"], queryFields: [], headerFields: ["token", "requestId"], hasBody: false, idempotent: true, paged: false)
    public static let declineLessonChange = Operation(name: "declineLessonChange", method: .post, path: "/v1/bookings/{bookingId}/decline-change", pathFields: ["bookingId"], queryFields: [], headerFields: ["token", "requestId"], hasBody: false, idempotent: true, paged: false)
    public static let declineInvite = Operation(name: "declineInvite", method: .post, path: "/v1/bookings/{bookingId}/decline-invite", pathFields: ["bookingId"], queryFields: [], headerFields: ["token", "requestId"], hasBody: true, idempotent: true, paged: false)
    public static let declineOffer = Operation(name: "declineOffer", method: .post, path: "/v1/bookings/{bookingId}/decline-offer", pathFields: ["bookingId"], queryFields: [], headerFields: ["token", "requestId"], hasBody: true, idempotent: true, paged: false)
    public static let getJoinRequest = Operation(name: "getJoinRequest", method: .get, path: "/v1/bookings/{bookingId}/join-request", pathFields: ["bookingId"], queryFields: [], headerFields: ["token"], hasBody: false, idempotent: false, paged: false)
    public static let leaveWaitlist = Operation(name: "leaveWaitlist", method: .post, path: "/v1/bookings/{bookingId}/leave-waitlist", pathFields: ["bookingId"], queryFields: [], headerFields: ["token", "requestId"], hasBody: true, idempotent: true, paged: false)
    public static let markBookingSent = Operation(name: "markBookingSent", method: .post, path: "/v1/bookings/{bookingId}/mark-sent", pathFields: ["bookingId"], queryFields: [], headerFields: ["token", "requestId"], hasBody: true, idempotent: true, paged: false)
    public static let moveBooking = Operation(name: "moveBooking", method: .post, path: "/v1/bookings/{bookingId}/move", pathFields: ["bookingId"], queryFields: [], headerFields: ["token", "requestId"], hasBody: true, idempotent: true, paged: false)
    public static let createBookingMoveRequest = Operation(name: "createBookingMoveRequest", method: .post, path: "/v1/bookings/{bookingId}/move-requests", pathFields: ["bookingId"], queryFields: [], headerFields: ["requestId"], hasBody: true, idempotent: true, paged: false)
    public static let listBookingMoveTargets = Operation(name: "listBookingMoveTargets", method: .get, path: "/v1/bookings/{bookingId}/move-targets", pathFields: ["bookingId"], queryFields: [], headerFields: ["token"], hasBody: false, idempotent: false, paged: false)
    public static let payBookingBalance = Operation(name: "payBookingBalance", method: .post, path: "/v1/bookings/{bookingId}/pay-balance", pathFields: ["bookingId"], queryFields: [], headerFields: ["token", "requestId"], hasBody: false, idempotent: true, paged: false)
    public static let changePayMethod = Operation(name: "changePayMethod", method: .put, path: "/v1/bookings/{bookingId}/pay-method", pathFields: ["bookingId"], queryFields: [], headerFields: ["token"], hasBody: true, idempotent: false, paged: false)
    public static let releaseBookingCheckout = Operation(name: "releaseBookingCheckout", method: .post, path: "/v1/bookings/{bookingId}/release-checkout", pathFields: ["bookingId"], queryFields: [], headerFields: ["requestId"], hasBody: true, idempotent: true, paged: false)
    public static let setBookingSkills = Operation(name: "setBookingSkills", method: .put, path: "/v1/bookings/{bookingId}/skills", pathFields: ["bookingId"], queryFields: [], headerFields: ["token"], hasBody: true, idempotent: false, paged: false)
    public static let takeBackRequest = Operation(name: "takeBackRequest", method: .post, path: "/v1/bookings/{bookingId}/take-back", pathFields: ["bookingId"], queryFields: [], headerFields: ["token", "requestId"], hasBody: true, idempotent: true, paged: false)
    public static let takeOffer = Operation(name: "takeOffer", method: .post, path: "/v1/bookings/{bookingId}/take-offer", pathFields: ["bookingId"], queryFields: [], headerFields: ["token", "requestId"], hasBody: true, idempotent: true, paged: false)
    public static let usePrepaidLesson = Operation(name: "usePrepaidLesson", method: .post, path: "/v1/bookings/{bookingId}/use-prepaid", pathFields: ["bookingId"], queryFields: [], headerFields: ["token", "requestId"], hasBody: false, idempotent: true, paged: false)
    public static let getWaitPlace = Operation(name: "getWaitPlace", method: .get, path: "/v1/bookings/{bookingId}/wait-place", pathFields: ["bookingId"], queryFields: [], headerFields: ["token"], hasBody: false, idempotent: false, paged: false)
    public static let getCalendar = Operation(name: "getCalendar", method: .get, path: "/v1/calendar", pathFields: [], queryFields: ["from", "to", "timezone"], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let getCalendarConnections = Operation(name: "getCalendarConnections", method: .get, path: "/v1/calendar/connections", pathFields: [], queryFields: [], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let disconnectCalendarConnection = Operation(name: "disconnectCalendarConnection", method: .delete, path: "/v1/calendar/connections/{provider}", pathFields: ["provider"], queryFields: [], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let chooseConnectionCalendar = Operation(name: "chooseConnectionCalendar", method: .put, path: "/v1/calendar/connections/{provider}", pathFields: ["provider"], queryFields: [], headerFields: [], hasBody: true, idempotent: false, paged: false)
    public static let startCalendarAuthorization = Operation(name: "startCalendarAuthorization", method: .post, path: "/v1/calendar/connections/{provider}/authorization", pathFields: ["provider"], queryFields: [], headerFields: [], hasBody: true, idempotent: false, paged: false)
    public static let listConnectionCalendars = Operation(name: "listConnectionCalendars", method: .get, path: "/v1/calendar/connections/{provider}/calendars", pathFields: ["provider"], queryFields: [], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let claimCalendarGrant = Operation(name: "claimCalendarGrant", method: .post, path: "/v1/calendar/connections/{provider}/grant", pathFields: ["provider"], queryFields: [], headerFields: [], hasBody: true, idempotent: false, paged: false)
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
    public static let admitBooking = Operation(name: "admitBooking", method: .post, path: "/v1/coach/bookings/{bookingId}/admit", pathFields: ["bookingId"], queryFields: [], headerFields: ["requestId"], hasBody: true, idempotent: true, paged: false)
    public static let approveBooking = Operation(name: "approveBooking", method: .post, path: "/v1/coach/bookings/{bookingId}/approve", pathFields: ["bookingId"], queryFields: [], headerFields: ["requestId"], hasBody: true, idempotent: true, paged: false)
    public static let setAttendance = Operation(name: "setAttendance", method: .put, path: "/v1/coach/bookings/{bookingId}/attendance", pathFields: ["bookingId"], queryFields: [], headerFields: [], hasBody: true, idempotent: false, paged: false)
    public static let changeBookingPaid = Operation(name: "changeBookingPaid", method: .post, path: "/v1/coach/bookings/{bookingId}/change-paid", pathFields: ["bookingId"], queryFields: [], headerFields: ["requestId"], hasBody: true, idempotent: true, paged: false)
    public static let declineBooking = Operation(name: "declineBooking", method: .post, path: "/v1/coach/bookings/{bookingId}/decline", pathFields: ["bookingId"], queryFields: [], headerFields: ["requestId"], hasBody: false, idempotent: true, paged: false)
    public static let markBookingNotPaid = Operation(name: "markBookingNotPaid", method: .post, path: "/v1/coach/bookings/{bookingId}/mark-not-paid", pathFields: ["bookingId"], queryFields: [], headerFields: ["requestId"], hasBody: false, idempotent: true, paged: false)
    public static let markBookingPaid = Operation(name: "markBookingPaid", method: .post, path: "/v1/coach/bookings/{bookingId}/mark-paid", pathFields: ["bookingId"], queryFields: [], headerFields: ["requestId"], hasBody: true, idempotent: true, paged: false)
    public static let markBookingRefundSent = Operation(name: "markBookingRefundSent", method: .post, path: "/v1/coach/bookings/{bookingId}/refund-sent", pathFields: ["bookingId"], queryFields: [], headerFields: ["requestId"], hasBody: true, idempotent: true, paged: false)
    public static let removeFromWaitlist = Operation(name: "removeFromWaitlist", method: .post, path: "/v1/coach/bookings/{bookingId}/remove-from-waitlist", pathFields: ["bookingId"], queryFields: [], headerFields: ["requestId"], hasBody: true, idempotent: true, paged: false)
    public static let removeBookingPreview = Operation(name: "removeBookingPreview", method: .get, path: "/v1/coach/bookings/{bookingId}/remove-preview", pathFields: ["bookingId"], queryFields: [], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let undoMarkBookingPaid = Operation(name: "undoMarkBookingPaid", method: .post, path: "/v1/coach/bookings/{bookingId}/undo-mark-paid", pathFields: ["bookingId"], queryFields: [], headerFields: ["requestId"], hasBody: false, idempotent: true, paged: false)
    public static let waiveBookingFee = Operation(name: "waiveBookingFee", method: .post, path: "/v1/coach/bookings/{bookingId}/waive-fee", pathFields: ["bookingId"], queryFields: [], headerFields: ["requestId"], hasBody: false, idempotent: true, paged: false)
    public static let listBroadcasts = Operation(name: "listBroadcasts", method: .get, path: "/v1/coach/broadcasts", pathFields: [], queryFields: ["limit", "cursor"], headerFields: [], hasBody: false, idempotent: false, paged: true)
    public static let createBroadcast = Operation(name: "createBroadcast", method: .post, path: "/v1/coach/broadcasts", pathFields: [], queryFields: [], headerFields: ["requestId"], hasBody: true, idempotent: true, paged: false)
    public static let broadcastAudience = Operation(name: "broadcastAudience", method: .get, path: "/v1/coach/broadcasts/audience", pathFields: [], queryFields: [], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let deleteBroadcast = Operation(name: "deleteBroadcast", method: .delete, path: "/v1/coach/broadcasts/{broadcastId}", pathFields: ["broadcastId"], queryFields: [], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let getBroadcast = Operation(name: "getBroadcast", method: .get, path: "/v1/coach/broadcasts/{broadcastId}", pathFields: ["broadcastId"], queryFields: [], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let editBroadcast = Operation(name: "editBroadcast", method: .patch, path: "/v1/coach/broadcasts/{broadcastId}", pathFields: ["broadcastId"], queryFields: [], headerFields: [], hasBody: true, idempotent: false, paged: false)
    public static let retryBroadcast = Operation(name: "retryBroadcast", method: .post, path: "/v1/coach/broadcasts/{broadcastId}/retry", pathFields: ["broadcastId"], queryFields: [], headerFields: ["requestId"], hasBody: false, idempotent: true, paged: false)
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
    public static let previewCancelLessonsDay = Operation(name: "previewCancelLessonsDay", method: .get, path: "/v1/coach/days/{date}/cancel-lessons-preview", pathFields: ["date"], queryFields: [], headerFields: [], hasBody: false, idempotent: false, paged: false)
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
    public static let getCoachJoinRequest = Operation(name: "getCoachJoinRequest", method: .get, path: "/v1/coach/join-requests/{requestId}", pathFields: ["requestId"], queryFields: [], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let acceptJoinRequest = Operation(name: "acceptJoinRequest", method: .post, path: "/v1/coach/join-requests/{requestId}/accept", pathFields: ["requestId"], queryFields: [], headerFields: [], hasBody: true, idempotent: true, paged: false)
    public static let waitlistJoinRequest = Operation(name: "waitlistJoinRequest", method: .post, path: "/v1/coach/join-requests/{requestId}/add-to-waitlist", pathFields: ["requestId"], queryFields: [], headerFields: [], hasBody: true, idempotent: true, paged: false)
    public static let declineJoinRequest = Operation(name: "declineJoinRequest", method: .post, path: "/v1/coach/join-requests/{requestId}/decline", pathFields: ["requestId"], queryFields: [], headerFields: [], hasBody: true, idempotent: true, paged: false)
    public static let setLessonGap = Operation(name: "setLessonGap", method: .put, path: "/v1/coach/lesson-gap", pathFields: [], queryFields: [], headerFields: [], hasBody: true, idempotent: false, paged: false)
    public static let listWaitingForLessons = Operation(name: "listWaitingForLessons", method: .get, path: "/v1/coach/lesson-requests", pathFields: [], queryFields: [], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let getCoachLessonRequest = Operation(name: "getCoachLessonRequest", method: .get, path: "/v1/coach/lesson-requests/{requestId}", pathFields: ["requestId"], queryFields: [], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let waitlistLessonRequest = Operation(name: "waitlistLessonRequest", method: .post, path: "/v1/coach/lesson-requests/{requestId}/add-to-waitlist", pathFields: ["requestId"], queryFields: [], headerFields: [], hasBody: true, idempotent: true, paged: false)
    public static let declineLessonRequest = Operation(name: "declineLessonRequest", method: .post, path: "/v1/coach/lesson-requests/{requestId}/decline", pathFields: ["requestId"], queryFields: [], headerFields: [], hasBody: true, idempotent: true, paged: false)
    public static let removeLessonRequest = Operation(name: "removeLessonRequest", method: .post, path: "/v1/coach/lesson-requests/{requestId}/remove", pathFields: ["requestId"], queryFields: [], headerFields: [], hasBody: true, idempotent: true, paged: false)
    public static let answerPaymentCheck = Operation(name: "answerPaymentCheck", method: .post, path: "/v1/coach/money/checks/{checkId}/answer", pathFields: ["checkId"], queryFields: [], headerFields: ["requestId"], hasBody: true, idempotent: true, paged: false)
    public static let answerPaymentClaims = Operation(name: "answerPaymentClaims", method: .post, path: "/v1/coach/money/claim-answers", pathFields: [], queryFields: [], headerFields: ["requestId"], hasBody: true, idempotent: true, paged: false)
    public static let getMoneyMonth = Operation(name: "getMoneyMonth", method: .get, path: "/v1/coach/money/months/{month}", pathFields: ["month"], queryFields: [], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let exportMoneyMonth = Operation(name: "exportMoneyMonth", method: .get, path: "/v1/coach/money/months/{month}/csv", pathFields: ["month"], queryFields: [], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let remindToPay = Operation(name: "remindToPay", method: .post, path: "/v1/coach/money/reminders", pathFields: [], queryFields: [], headerFields: ["requestId"], hasBody: true, idempotent: true, paged: false)
    public static let getMoneySummary = Operation(name: "getMoneySummary", method: .get, path: "/v1/coach/money/summary", pathFields: [], queryFields: ["days"], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let moveCoachNow = Operation(name: "moveCoachNow", method: .post, path: "/v1/coach/move-now", pathFields: [], queryFields: [], headerFields: ["requestId"], hasBody: true, idempotent: true, paged: false)
    public static let previewCoachMove = Operation(name: "previewCoachMove", method: .post, path: "/v1/coach/move-preview", pathFields: [], queryFields: [], headerFields: [], hasBody: true, idempotent: false, paged: false)
    public static let createCoachMoveRequest = Operation(name: "createCoachMoveRequest", method: .post, path: "/v1/coach/move-requests", pathFields: [], queryFields: [], headerFields: ["requestId"], hasBody: true, idempotent: true, paged: false)
    public static let getCoachMoveRequest = Operation(name: "getCoachMoveRequest", method: .get, path: "/v1/coach/move-requests/{changeId}", pathFields: ["changeId"], queryFields: [], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let answerCoachMoveRequest = Operation(name: "answerCoachMoveRequest", method: .post, path: "/v1/coach/move-requests/{changeId}/answer", pathFields: ["changeId"], queryFields: [], headerFields: ["requestId"], hasBody: true, idempotent: true, paged: false)
    public static let moveNowOpenRequest = Operation(name: "moveNowOpenRequest", method: .post, path: "/v1/coach/move-requests/{changeId}/move-now", pathFields: ["changeId"], queryFields: [], headerFields: ["requestId"], hasBody: true, idempotent: true, paged: false)
    public static let retractCoachMoveRequest = Operation(name: "retractCoachMoveRequest", method: .post, path: "/v1/coach/move-requests/{changeId}/retract", pathFields: ["changeId"], queryFields: [], headerFields: ["requestId"], hasBody: true, idempotent: true, paged: false)
    public static let getCoachNav = Operation(name: "getCoachNav", method: .get, path: "/v1/coach/nav", pathFields: [], queryFields: [], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let listOfferedSessions = Operation(name: "listOfferedSessions", method: .get, path: "/v1/coach/offered-sessions", pathFields: [], queryFields: ["scope", "from", "to", "limit", "cursor"], headerFields: [], hasBody: false, idempotent: false, paged: true)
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
    public static let setOpenClassVisibility = Operation(name: "setOpenClassVisibility", method: .put, path: "/v1/coach/open-classes/{offeringId}/visibility", pathFields: ["offeringId"], queryFields: [], headerFields: [], hasBody: true, idempotent: false, paged: false)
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
    public static let disconnectPayouts = Operation(name: "disconnectPayouts", method: .post, path: "/v1/coach/payouts/disconnect", pathFields: [], queryFields: [], headerFields: [], hasBody: false, idempotent: false, paged: false)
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
    public static let getSessionAttendance = Operation(name: "getSessionAttendance", method: .get, path: "/v1/coach/sessions/{sessionId}/attendance", pathFields: ["sessionId"], queryFields: [], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let cancelSession = Operation(name: "cancelSession", method: .post, path: "/v1/coach/sessions/{sessionId}/cancel", pathFields: ["sessionId"], queryFields: [], headerFields: ["requestId"], hasBody: true, idempotent: true, paged: false)
    public static let cancelSessionPreview = Operation(name: "cancelSessionPreview", method: .get, path: "/v1/coach/sessions/{sessionId}/cancel-preview", pathFields: ["sessionId"], queryFields: [], headerFields: [], hasBody: false, idempotent: false, paged: false)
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
    public static let acceptConnection = Operation(name: "acceptConnection", method: .post, path: "/v1/connection-requests/{requestId}/accept", pathFields: ["requestId"], queryFields: [], headerFields: [], hasBody: false, idempotent: true, paged: false)
    public static let blockConnection = Operation(name: "blockConnection", method: .post, path: "/v1/connection-requests/{requestId}/block", pathFields: ["requestId"], queryFields: [], headerFields: [], hasBody: false, idempotent: true, paged: false)
    public static let declineConnection = Operation(name: "declineConnection", method: .post, path: "/v1/connection-requests/{requestId}/decline", pathFields: ["requestId"], queryFields: [], headerFields: [], hasBody: false, idempotent: true, paged: false)
    public static let hideConnectionRequest = Operation(name: "hideConnectionRequest", method: .post, path: "/v1/connection-requests/{requestId}/hide", pathFields: ["requestId"], queryFields: [], headerFields: [], hasBody: false, idempotent: true, paged: false)
    public static let reportConnection = Operation(name: "reportConnection", method: .post, path: "/v1/connection-requests/{requestId}/report", pathFields: ["requestId"], queryFields: [], headerFields: [], hasBody: true, idempotent: true, paged: false)
    public static let listCredits = Operation(name: "listCredits", method: .get, path: "/v1/credits", pathFields: [], queryFields: [], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let registerDevice = Operation(name: "registerDevice", method: .post, path: "/v1/devices", pathFields: [], queryFields: [], headerFields: ["requestId"], hasBody: true, idempotent: true, paged: false)
    public static let unregisterDevice = Operation(name: "unregisterDevice", method: .post, path: "/v1/devices/unregister", pathFields: [], queryFields: [], headerFields: ["requestId"], hasBody: true, idempotent: true, paged: false)
    public static let listEventDays = Operation(name: "listEventDays", method: .get, path: "/v1/event-days", pathFields: [], queryFields: ["from", "to", "days", "offsetDays"], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let listEvents = Operation(name: "listEvents", method: .get, path: "/v1/events", pathFields: [], queryFields: ["kind", "area", "query", "limit", "cursor"], headerFields: [], hasBody: false, idempotent: false, paged: true)
    public static let getEvent = Operation(name: "getEvent", method: .get, path: "/v1/events/{eventId}", pathFields: ["eventId"], queryFields: ["partner"], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let getDraw = Operation(name: "getDraw", method: .get, path: "/v1/events/{eventId}/options/{optionId}/draw", pathFields: ["eventId", "optionId"], queryFields: [], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let quoteEvent = Operation(name: "quoteEvent", method: .post, path: "/v1/events/{eventId}/options/{optionId}/quote", pathFields: ["eventId", "optionId"], queryFields: [], headerFields: [], hasBody: true, idempotent: false, paged: false)
    public static let registerForEvent = Operation(name: "registerForEvent", method: .post, path: "/v1/events/{eventId}/registrations", pathFields: ["eventId"], queryFields: [], headerFields: ["requestId"], hasBody: true, idempotent: true, paged: false)
    public static let followPerson = Operation(name: "followPerson", method: .post, path: "/v1/follows", pathFields: [], queryFields: [], headerFields: ["requestId"], hasBody: true, idempotent: true, paged: false)
    public static let listConnected = Operation(name: "listConnected", method: .get, path: "/v1/follows/connected", pathFields: [], queryFields: ["limit", "cursor"], headerFields: [], hasBody: false, idempotent: false, paged: true)
    public static let listFollowers = Operation(name: "listFollowers", method: .get, path: "/v1/follows/followers", pathFields: [], queryFields: ["limit", "cursor"], headerFields: [], hasBody: false, idempotent: false, paged: true)
    public static let markFollowersSeen = Operation(name: "markFollowersSeen", method: .post, path: "/v1/follows/followers/seen", pathFields: [], queryFields: [], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let listFollowing = Operation(name: "listFollowing", method: .get, path: "/v1/follows/following", pathFields: [], queryFields: ["limit", "cursor"], headerFields: [], hasBody: false, idempotent: false, paged: true)
    public static let unfollowPerson = Operation(name: "unfollowPerson", method: .delete, path: "/v1/follows/{userId}", pathFields: ["userId"], queryFields: [], headerFields: [], hasBody: false, idempotent: false, paged: false)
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
    public static let moveDayNow = Operation(name: "moveDayNow", method: .post, path: "/v1/host/events/{eventId}/days/{dayId}/move-now", pathFields: ["eventId", "dayId"], queryFields: [], headerFields: ["requestId"], hasBody: true, idempotent: true, paged: false)
    public static let previewDayMove = Operation(name: "previewDayMove", method: .post, path: "/v1/host/events/{eventId}/days/{dayId}/move-preview", pathFields: ["eventId", "dayId"], queryFields: [], headerFields: [], hasBody: true, idempotent: false, paged: false)
    public static let requestDayMove = Operation(name: "requestDayMove", method: .post, path: "/v1/host/events/{eventId}/days/{dayId}/move-requests", pathFields: ["eventId", "dayId"], queryFields: [], headerFields: ["requestId"], hasBody: true, idempotent: true, paged: false)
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
    public static let getEventRefunds = Operation(name: "getEventRefunds", method: .get, path: "/v1/host/events/{eventId}/refunds", pathFields: ["eventId"], queryFields: [], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let listEventRegistrations = Operation(name: "listEventRegistrations", method: .get, path: "/v1/host/events/{eventId}/registrations", pathFields: ["eventId"], queryFields: ["optionId", "dayId", "limit", "cursor"], headerFields: [], hasBody: false, idempotent: false, paged: true)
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
    public static let takeoffRegistrationDays = Operation(name: "takeoffRegistrationDays", method: .post, path: "/v1/host/registrations/{registrationId}/days/takeoff", pathFields: ["registrationId"], queryFields: [], headerFields: ["requestId"], hasBody: true, idempotent: true, paged: false)
    public static let previewTakeoffDays = Operation(name: "previewTakeoffDays", method: .post, path: "/v1/host/registrations/{registrationId}/days/takeoff-preview", pathFields: ["registrationId"], queryFields: [], headerFields: [], hasBody: true, idempotent: false, paged: false)
    public static let setEventAttendance = Operation(name: "setEventAttendance", method: .put, path: "/v1/host/registrations/{registrationId}/days/{dayId}/attendance", pathFields: ["registrationId", "dayId"], queryFields: [], headerFields: [], hasBody: true, idempotent: false, paged: false)
    public static let removeRegistrationDay = Operation(name: "removeRegistrationDay", method: .post, path: "/v1/host/registrations/{registrationId}/days/{dayId}/remove", pathFields: ["registrationId", "dayId"], queryFields: [], headerFields: ["requestId"], hasBody: true, idempotent: true, paged: false)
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
    public static let createLessonRequest = Operation(name: "createLessonRequest", method: .post, path: "/v1/lesson-requests", pathFields: [], queryFields: [], headerFields: ["requestId"], hasBody: true, idempotent: true, paged: false)
    public static let getLessonAvailability = Operation(name: "getLessonAvailability", method: .get, path: "/v1/lesson-requests/availability", pathFields: [], queryFields: ["coachProviderId", "slug"], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let getLessonRequest = Operation(name: "getLessonRequest", method: .get, path: "/v1/lesson-requests/{requestId}", pathFields: ["requestId"], queryFields: [], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let takeBackLessonRequest = Operation(name: "takeBackLessonRequest", method: .post, path: "/v1/lesson-requests/{requestId}/take-back", pathFields: ["requestId"], queryFields: [], headerFields: [], hasBody: true, idempotent: true, paged: false)
    public static let listLevels = Operation(name: "listLevels", method: .get, path: "/v1/levels", pathFields: [], queryFields: ["junior", "playerId"], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let getMePage = Operation(name: "getMePage", method: .get, path: "/v1/me", pathFields: [], queryFields: [], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let getAccount = Operation(name: "getAccount", method: .get, path: "/v1/me/account", pathFields: [], queryFields: [], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let updateAccount = Operation(name: "updateAccount", method: .patch, path: "/v1/me/account", pathFields: [], queryFields: [], headerFields: [], hasBody: true, idempotent: false, paged: false)
    public static let deleteAccount = Operation(name: "deleteAccount", method: .post, path: "/v1/me/account/delete", pathFields: [], queryFields: [], headerFields: [], hasBody: true, idempotent: false, paged: false)
    public static let listDeleteBlockers = Operation(name: "listDeleteBlockers", method: .get, path: "/v1/me/account/delete/blockers", pathFields: [], queryFields: [], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let sendDeleteCode = Operation(name: "sendDeleteCode", method: .post, path: "/v1/me/account/delete/codes", pathFields: [], queryFields: [], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let verifyDeleteCode = Operation(name: "verifyDeleteCode", method: .post, path: "/v1/me/account/delete/codes/verify", pathFields: [], queryFields: [], headerFields: [], hasBody: true, idempotent: false, paged: false)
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
    public static let managePaymentMethods = Operation(name: "managePaymentMethods", method: .post, path: "/v1/me/payment-methods/manage", pathFields: [], queryFields: [], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let startPhoneChange = Operation(name: "startPhoneChange", method: .post, path: "/v1/me/phone-change", pathFields: [], queryFields: [], headerFields: [], hasBody: true, idempotent: false, paged: false)
    public static let resendPhoneChangeCode = Operation(name: "resendPhoneChangeCode", method: .post, path: "/v1/me/phone-change/resend", pathFields: [], queryFields: [], headerFields: [], hasBody: true, idempotent: false, paged: false)
    public static let finishPhoneChange = Operation(name: "finishPhoneChange", method: .post, path: "/v1/me/phone-change/verify", pathFields: [], queryFields: [], headerFields: [], hasBody: true, idempotent: false, paged: false)
    public static let removeMyPhoto = Operation(name: "removeMyPhoto", method: .delete, path: "/v1/me/photo", pathFields: [], queryFields: [], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let setMyPhoto = Operation(name: "setMyPhoto", method: .put, path: "/v1/me/photo", pathFields: [], queryFields: [], headerFields: [], hasBody: true, idempotent: false, paged: false)
    public static let getPrivacy = Operation(name: "getPrivacy", method: .get, path: "/v1/me/privacy", pathFields: [], queryFields: [], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let updatePrivacy = Operation(name: "updatePrivacy", method: .patch, path: "/v1/me/privacy", pathFields: [], queryFields: [], headerFields: [], hasBody: true, idempotent: false, paged: false)
    public static let getProfileVisibility = Operation(name: "getProfileVisibility", method: .get, path: "/v1/me/profile-visibility", pathFields: [], queryFields: [], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let updateProfileVisibility = Operation(name: "updateProfileVisibility", method: .patch, path: "/v1/me/profile-visibility", pathFields: [], queryFields: [], headerFields: [], hasBody: true, idempotent: false, paged: false)
    public static let setupLater = Operation(name: "setupLater", method: .post, path: "/v1/me/setup/later", pathFields: [], queryFields: [], headerFields: ["requestId"], hasBody: true, idempotent: true, paged: false)
    public static let suggestUsername = Operation(name: "suggestUsername", method: .post, path: "/v1/me/username-suggestions", pathFields: [], queryFields: [], headerFields: [], hasBody: true, idempotent: false, paged: false)
    public static let listLedger = Operation(name: "listLedger", method: .get, path: "/v1/money/ledger", pathFields: [], queryFields: ["timezone", "before", "messageRefs", "limit", "cursor"], headerFields: [], hasBody: false, idempotent: false, paged: true)
    public static let messageAboutMoney = Operation(name: "messageAboutMoney", method: .post, path: "/v1/money/messages", pathFields: [], queryFields: [], headerFields: ["requestId"], hasBody: true, idempotent: true, paged: false)
    public static let confirmRefund = Operation(name: "confirmRefund", method: .post, path: "/v1/money/refunds/{refundId}/got-it", pathFields: ["refundId"], queryFields: [], headerFields: ["requestId"], hasBody: false, idempotent: true, paged: false)
    public static let getMoveRequest = Operation(name: "getMoveRequest", method: .get, path: "/v1/move-requests/{changeId}", pathFields: ["changeId"], queryFields: [], headerFields: ["token"], hasBody: false, idempotent: false, paged: false)
    public static let answerMoveRequest = Operation(name: "answerMoveRequest", method: .post, path: "/v1/move-requests/{changeId}/answers", pathFields: ["changeId"], queryFields: [], headerFields: ["token", "requestId"], hasBody: true, idempotent: true, paged: false)
    public static let cantMakeItMoveRequest = Operation(name: "cantMakeItMoveRequest", method: .post, path: "/v1/move-requests/{changeId}/cant-make-it", pathFields: ["changeId"], queryFields: [], headerFields: ["token", "requestId"], hasBody: true, idempotent: true, paged: false)
    public static let okMoveRequest = Operation(name: "okMoveRequest", method: .post, path: "/v1/move-requests/{changeId}/ok", pathFields: ["changeId"], queryFields: [], headerFields: ["token", "requestId"], hasBody: true, idempotent: true, paged: false)
    public static let retractMoveRequest = Operation(name: "retractMoveRequest", method: .post, path: "/v1/move-requests/{changeId}/retract", pathFields: ["changeId"], queryFields: [], headerFields: ["requestId"], hasBody: true, idempotent: true, paged: false)
    public static let listNotifications = Operation(name: "listNotifications", method: .get, path: "/v1/notifications", pathFields: [], queryFields: ["limit", "cursor"], headerFields: [], hasBody: false, idempotent: false, paged: true)
    public static let markNotificationsRead = Operation(name: "markNotificationsRead", method: .post, path: "/v1/notifications/read", pathFields: [], queryFields: [], headerFields: ["requestId"], hasBody: false, idempotent: true, paged: false)
    public static let getSeries = Operation(name: "getSeries", method: .get, path: "/v1/offerings/{offeringId}", pathFields: ["offeringId"], queryFields: [], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let bookOpenTime = Operation(name: "bookOpenTime", method: .post, path: "/v1/open-times/book", pathFields: [], queryFields: [], headerFields: ["requestId"], hasBody: true, idempotent: true, paged: false)
    public static let quoteOpenTime = Operation(name: "quoteOpenTime", method: .post, path: "/v1/open-times/quote", pathFields: [], queryFields: [], headerFields: [], hasBody: true, idempotent: false, paged: false)
    public static let markOrderPaid = Operation(name: "markOrderPaid", method: .post, path: "/v1/orders/{orderId}/mark-paid", pathFields: ["orderId"], queryFields: [], headerFields: ["requestId"], hasBody: true, idempotent: true, paged: false)
    public static let markOrderSent = Operation(name: "markOrderSent", method: .post, path: "/v1/orders/{orderId}/mark-sent", pathFields: ["orderId"], queryFields: [], headerFields: ["requestId"], hasBody: true, idempotent: true, paged: false)
    public static let payOrderByCard = Operation(name: "payOrderByCard", method: .post, path: "/v1/orders/{orderId}/pay-by-card", pathFields: ["orderId"], queryFields: [], headerFields: ["requestId"], hasBody: false, idempotent: true, paged: false)
    public static let getOrderPayment = Operation(name: "getOrderPayment", method: .get, path: "/v1/orders/{orderId}/payment", pathFields: ["orderId"], queryFields: [], headerFields: [], hasBody: false, idempotent: false, paged: false)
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
    public static let getPublicPerson = Operation(name: "getPublicPerson", method: .get, path: "/v1/public/people/{code}", pathFields: ["code"], queryFields: [], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let getMyQr = Operation(name: "getMyQr", method: .get, path: "/v1/qr", pathFields: [], queryFields: [], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let connectByQr = Operation(name: "connectByQr", method: .post, path: "/v1/qr/connect", pathFields: [], queryFields: [], headerFields: ["requestId"], hasBody: true, idempotent: true, paged: false)
    public static let resolveQr = Operation(name: "resolveQr", method: .post, path: "/v1/qr/resolve", pathFields: [], queryFields: [], headerFields: [], hasBody: true, idempotent: false, paged: false)
    public static let quoteOrder = Operation(name: "quoteOrder", method: .post, path: "/v1/quotes", pathFields: [], queryFields: [], headerFields: [], hasBody: true, idempotent: false, paged: false)
    public static let listRegistrations = Operation(name: "listRegistrations", method: .get, path: "/v1/registrations", pathFields: [], queryFields: ["scope", "from", "to", "limit", "cursor"], headerFields: [], hasBody: false, idempotent: false, paged: true)
    public static let cancelRegistrations = Operation(name: "cancelRegistrations", method: .post, path: "/v1/registrations/cancel", pathFields: [], queryFields: [], headerFields: ["token", "requestId"], hasBody: true, idempotent: true, paged: false)
    public static let previewCancelRegistrations = Operation(name: "previewCancelRegistrations", method: .post, path: "/v1/registrations/cancel-preview", pathFields: [], queryFields: [], headerFields: ["token"], hasBody: true, idempotent: false, paged: false)
    public static let cancelRegistrationDays = Operation(name: "cancelRegistrationDays", method: .post, path: "/v1/registrations/days/cancel", pathFields: [], queryFields: [], headerFields: ["token", "requestId"], hasBody: true, idempotent: true, paged: false)
    public static let previewCancelRegistrationDays = Operation(name: "previewCancelRegistrationDays", method: .post, path: "/v1/registrations/days/cancel-preview", pathFields: [], queryFields: [], headerFields: ["token"], hasBody: true, idempotent: false, paged: false)
    public static let getRegistration = Operation(name: "getRegistration", method: .get, path: "/v1/registrations/{registrationId}", pathFields: ["registrationId"], queryFields: [], headerFields: ["token"], hasBody: false, idempotent: false, paged: false)
    public static let cancelRegistration = Operation(name: "cancelRegistration", method: .post, path: "/v1/registrations/{registrationId}/cancel", pathFields: ["registrationId"], queryFields: [], headerFields: ["token", "requestId"], hasBody: true, idempotent: true, paged: false)
    public static let openRegistrationCheckout = Operation(name: "openRegistrationCheckout", method: .post, path: "/v1/registrations/{registrationId}/checkout", pathFields: ["registrationId"], queryFields: [], headerFields: ["token", "requestId"], hasBody: false, idempotent: true, paged: false)
    public static let cancelRegistrationDay = Operation(name: "cancelRegistrationDay", method: .post, path: "/v1/registrations/{registrationId}/days/{dayId}/cancel", pathFields: ["registrationId", "dayId"], queryFields: [], headerFields: ["token", "requestId"], hasBody: true, idempotent: true, paged: false)
    public static let previewCancelRegistrationDay = Operation(name: "previewCancelRegistrationDay", method: .get, path: "/v1/registrations/{registrationId}/days/{dayId}/cancel-preview", pathFields: ["registrationId", "dayId"], queryFields: [], headerFields: ["token"], hasBody: false, idempotent: false, paged: false)
    public static let declineRegistrationInvite = Operation(name: "declineRegistrationInvite", method: .post, path: "/v1/registrations/{registrationId}/decline", pathFields: ["registrationId"], queryFields: [], headerFields: ["token", "requestId"], hasBody: true, idempotent: true, paged: false)
    public static let previewDeclineRegistrationInvite = Operation(name: "previewDeclineRegistrationInvite", method: .get, path: "/v1/registrations/{registrationId}/decline-preview", pathFields: ["registrationId"], queryFields: [], headerFields: ["token"], hasBody: false, idempotent: false, paged: false)
    public static let joinRegistrationWaitlist = Operation(name: "joinRegistrationWaitlist", method: .post, path: "/v1/registrations/{registrationId}/join-waitlist", pathFields: ["registrationId"], queryFields: [], headerFields: ["requestId"], hasBody: false, idempotent: true, paged: false)
    public static let markRegistrationSent = Operation(name: "markRegistrationSent", method: .post, path: "/v1/registrations/{registrationId}/mark-sent", pathFields: ["registrationId"], queryFields: [], headerFields: ["token", "requestId"], hasBody: true, idempotent: true, paged: false)
    public static let payRegistrationBalance = Operation(name: "payRegistrationBalance", method: .post, path: "/v1/registrations/{registrationId}/pay-balance", pathFields: ["registrationId"], queryFields: [], headerFields: ["token", "requestId"], hasBody: false, idempotent: true, paged: false)
    public static let releaseRegistrationCheckout = Operation(name: "releaseRegistrationCheckout", method: .post, path: "/v1/registrations/{registrationId}/release-checkout", pathFields: ["registrationId"], queryFields: [], headerFields: ["requestId"], hasBody: true, idempotent: true, paged: false)
    public static let search = Operation(name: "search", method: .get, path: "/v1/search", pathFields: [], queryFields: ["limit", "cursor", "what", "forPlayerId", "audience", "matchLevel", "days", "times", "q", "area", "maxPriceCents", "minPriceCents", "dateFrom", "dateTo", "timeFromMinutes", "timeToMinutes"], headerFields: [], hasBody: false, idempotent: false, paged: true)
    public static let listSessions = Operation(name: "listSessions", method: .get, path: "/v1/sessions", pathFields: [], queryFields: ["type", "area", "query", "limit", "cursor"], headerFields: [], hasBody: false, idempotent: false, paged: true)
    public static let getSession = Operation(name: "getSession", method: .get, path: "/v1/sessions/{sessionId}", pathFields: ["sessionId"], queryFields: [], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let getJoinQuote = Operation(name: "getJoinQuote", method: .get, path: "/v1/sessions/{sessionId}/join-quote", pathFields: ["sessionId"], queryFields: ["playerId"], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let getLesson = Operation(name: "getLesson", method: .get, path: "/v1/sessions/{sessionId}/players/{playerId}", pathFields: ["sessionId", "playerId"], queryFields: [], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let listShareTexts = Operation(name: "listShareTexts", method: .get, path: "/v1/share/text-invites", pathFields: [], queryFields: [], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let sendShareText = Operation(name: "sendShareText", method: .post, path: "/v1/share/text-invites", pathFields: [], queryFields: [], headerFields: ["requestId"], hasBody: true, idempotent: true, paged: false)
    public static let removeShareText = Operation(name: "removeShareText", method: .delete, path: "/v1/share/text-invites/{inviteId}", pathFields: ["inviteId"], queryFields: [], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let resendShareText = Operation(name: "resendShareText", method: .post, path: "/v1/share/text-invites/{inviteId}/resend", pathFields: ["inviteId"], queryFields: [], headerFields: ["requestId"], hasBody: false, idempotent: true, paged: false)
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
    public static let listThreadCourts = Operation(name: "listThreadCourts", method: .get, path: "/v1/threads/{threadId}/courts", pathFields: ["threadId"], queryFields: [], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let listThreadDates = Operation(name: "listThreadDates", method: .get, path: "/v1/threads/{threadId}/dates", pathFields: ["threadId"], queryFields: ["archived"], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let getThreadDetails = Operation(name: "getThreadDetails", method: .get, path: "/v1/threads/{threadId}/details", pathFields: ["threadId"], queryFields: [], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let updateThreadDetails = Operation(name: "updateThreadDetails", method: .put, path: "/v1/threads/{threadId}/details", pathFields: ["threadId"], queryFields: [], headerFields: [], hasBody: true, idempotent: false, paged: false)
    public static let getThreadEvents = Operation(name: "getThreadEvents", method: .get, path: "/v1/threads/{threadId}/events", pathFields: ["threadId"], queryFields: [], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let reportThreadGroup = Operation(name: "reportThreadGroup", method: .post, path: "/v1/threads/{threadId}/group-report", pathFields: ["threadId"], queryFields: [], headerFields: ["requestId"], hasBody: true, idempotent: true, paged: false)
    public static let restoreThreadDate = Operation(name: "restoreThreadDate", method: .delete, path: "/v1/threads/{threadId}/hidden-dates/{date}", pathFields: ["threadId", "date"], queryFields: [], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let hideThreadDate = Operation(name: "hideThreadDate", method: .put, path: "/v1/threads/{threadId}/hidden-dates/{date}", pathFields: ["threadId", "date"], queryFields: [], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let restoreThreadSession = Operation(name: "restoreThreadSession", method: .delete, path: "/v1/threads/{threadId}/hidden-sessions/{sessionId}", pathFields: ["threadId", "sessionId"], queryFields: [], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let hideThreadSession = Operation(name: "hideThreadSession", method: .put, path: "/v1/threads/{threadId}/hidden-sessions/{sessionId}", pathFields: ["threadId", "sessionId"], queryFields: [], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let hideThread = Operation(name: "hideThread", method: .post, path: "/v1/threads/{threadId}/hide", pathFields: ["threadId"], queryFields: [], headerFields: ["requestId"], hasBody: false, idempotent: true, paged: false)
    public static let leaveThread = Operation(name: "leaveThread", method: .post, path: "/v1/threads/{threadId}/leave", pathFields: ["threadId"], queryFields: [], headerFields: ["requestId"], hasBody: false, idempotent: true, paged: false)
    public static let listThreadLocations = Operation(name: "listThreadLocations", method: .get, path: "/v1/threads/{threadId}/locations", pathFields: ["threadId"], queryFields: [], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let listThreadMembers = Operation(name: "listThreadMembers", method: .get, path: "/v1/threads/{threadId}/members", pathFields: ["threadId"], queryFields: ["mentionPicker"], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let addThreadMembers = Operation(name: "addThreadMembers", method: .post, path: "/v1/threads/{threadId}/members", pathFields: ["threadId"], queryFields: [], headerFields: ["requestId"], hasBody: true, idempotent: true, paged: false)
    public static let removeThreadMember = Operation(name: "removeThreadMember", method: .delete, path: "/v1/threads/{threadId}/members/{memberRef}", pathFields: ["threadId", "memberRef"], queryFields: [], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let listMessages = Operation(name: "listMessages", method: .get, path: "/v1/threads/{threadId}/messages", pathFields: ["threadId"], queryFields: ["limit", "cursor"], headerFields: [], hasBody: false, idempotent: false, paged: true)
    public static let sendMessage = Operation(name: "sendMessage", method: .post, path: "/v1/threads/{threadId}/messages", pathFields: ["threadId"], queryFields: [], headerFields: ["requestId"], hasBody: true, idempotent: true, paged: false)
    public static let deleteMessage = Operation(name: "deleteMessage", method: .delete, path: "/v1/threads/{threadId}/messages/{messageId}", pathFields: ["threadId", "messageId"], queryFields: [], headerFields: ["requestId"], hasBody: false, idempotent: true, paged: false)
    public static let editMessage = Operation(name: "editMessage", method: .patch, path: "/v1/threads/{threadId}/messages/{messageId}", pathFields: ["threadId", "messageId"], queryFields: [], headerFields: ["requestId"], hasBody: true, idempotent: true, paged: false)
    public static let listMessagesAround = Operation(name: "listMessagesAround", method: .get, path: "/v1/threads/{threadId}/messages/{messageId}/around", pathFields: ["threadId", "messageId"], queryFields: ["before", "after"], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let deleteReaction = Operation(name: "deleteReaction", method: .delete, path: "/v1/threads/{threadId}/messages/{messageId}/reaction", pathFields: ["threadId", "messageId"], queryFields: [], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let putReaction = Operation(name: "putReaction", method: .put, path: "/v1/threads/{threadId}/messages/{messageId}/reaction", pathFields: ["threadId", "messageId"], queryFields: [], headerFields: [], hasBody: true, idempotent: false, paged: false)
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
    public static let listTodo = Operation(name: "listTodo", method: .get, path: "/v1/todo", pathFields: [], queryFields: ["includeDone"], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let getTodoItem = Operation(name: "getTodoItem", method: .get, path: "/v1/todo/items/{itemId}", pathFields: ["itemId"], queryFields: ["includeDone"], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let getTodoThread = Operation(name: "getTodoThread", method: .get, path: "/v1/todo/thread", pathFields: [], queryFields: ["includeDone"], headerFields: [], hasBody: false, idempotent: false, paged: false)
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
        declineOffer,
        getJoinRequest,
        leaveWaitlist,
        markBookingSent,
        moveBooking,
        createBookingMoveRequest,
        listBookingMoveTargets,
        payBookingBalance,
        changePayMethod,
        releaseBookingCheckout,
        setBookingSkills,
        takeBackRequest,
        takeOffer,
        usePrepaidLesson,
        getWaitPlace,
        getCalendar,
        getCalendarConnections,
        disconnectCalendarConnection,
        chooseConnectionCalendar,
        startCalendarAuthorization,
        listConnectionCalendars,
        claimCalendarGrant,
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
        removeFromWaitlist,
        removeBookingPreview,
        undoMarkBookingPaid,
        waiveBookingFee,
        listBroadcasts,
        createBroadcast,
        broadcastAudience,
        deleteBroadcast,
        getBroadcast,
        editBroadcast,
        retryBroadcast,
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
        previewCancelLessonsDay,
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
        getCoachJoinRequest,
        acceptJoinRequest,
        waitlistJoinRequest,
        declineJoinRequest,
        setLessonGap,
        listWaitingForLessons,
        getCoachLessonRequest,
        waitlistLessonRequest,
        declineLessonRequest,
        removeLessonRequest,
        answerPaymentCheck,
        answerPaymentClaims,
        getMoneyMonth,
        exportMoneyMonth,
        remindToPay,
        getMoneySummary,
        moveCoachNow,
        previewCoachMove,
        createCoachMoveRequest,
        getCoachMoveRequest,
        answerCoachMoveRequest,
        moveNowOpenRequest,
        retractCoachMoveRequest,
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
        setOpenClassVisibility,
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
        disconnectPayouts,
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
        getSessionAttendance,
        cancelSession,
        cancelSessionPreview,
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
        followPerson,
        listConnected,
        listFollowers,
        markFollowersSeen,
        listFollowing,
        unfollowPerson,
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
        moveDayNow,
        previewDayMove,
        requestDayMove,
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
        getEventRefunds,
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
        takeoffRegistrationDays,
        previewTakeoffDays,
        setEventAttendance,
        removeRegistrationDay,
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
        createLessonRequest,
        getLessonAvailability,
        getLessonRequest,
        takeBackLessonRequest,
        listLevels,
        getMePage,
        getAccount,
        updateAccount,
        deleteAccount,
        listDeleteBlockers,
        sendDeleteCode,
        verifyDeleteCode,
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
        managePaymentMethods,
        startPhoneChange,
        resendPhoneChangeCode,
        finishPhoneChange,
        removeMyPhoto,
        setMyPhoto,
        getPrivacy,
        updatePrivacy,
        getProfileVisibility,
        updateProfileVisibility,
        setupLater,
        suggestUsername,
        listLedger,
        messageAboutMoney,
        confirmRefund,
        getMoveRequest,
        answerMoveRequest,
        cantMakeItMoveRequest,
        okMoveRequest,
        retractMoveRequest,
        listNotifications,
        markNotificationsRead,
        getSeries,
        bookOpenTime,
        quoteOpenTime,
        markOrderPaid,
        markOrderSent,
        payOrderByCard,
        getOrderPayment,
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
        getPublicPerson,
        getMyQr,
        connectByQr,
        resolveQr,
        quoteOrder,
        listRegistrations,
        cancelRegistrations,
        previewCancelRegistrations,
        cancelRegistrationDays,
        previewCancelRegistrationDays,
        getRegistration,
        cancelRegistration,
        openRegistrationCheckout,
        cancelRegistrationDay,
        previewCancelRegistrationDay,
        declineRegistrationInvite,
        previewDeclineRegistrationInvite,
        joinRegistrationWaitlist,
        markRegistrationSent,
        payRegistrationBalance,
        releaseRegistrationCheckout,
        search,
        listSessions,
        getSession,
        getJoinQuote,
        getLesson,
        listShareTexts,
        sendShareText,
        removeShareText,
        resendShareText,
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
        listThreadCourts,
        listThreadDates,
        getThreadDetails,
        updateThreadDetails,
        getThreadEvents,
        reportThreadGroup,
        restoreThreadDate,
        hideThreadDate,
        restoreThreadSession,
        hideThreadSession,
        hideThread,
        leaveThread,
        listThreadLocations,
        listThreadMembers,
        addThreadMembers,
        removeThreadMember,
        listMessages,
        sendMessage,
        deleteMessage,
        editMessage,
        listMessagesAround,
        deleteReaction,
        putReaction,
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
