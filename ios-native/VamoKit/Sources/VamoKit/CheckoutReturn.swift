import Foundation

public struct ActiveCheckout: Equatable, Sendable {
    public let bookingId: String
    public let viewerKey: String

    public init(bookingId: String, viewerKey: String) {
        self.bookingId = bookingId
        self.viewerKey = viewerKey
    }

    public static func bind(bookingId: String, capturedViewer: String?, currentViewer: String?) -> ActiveCheckout? {
        guard let capturedViewer, capturedViewer == currentViewer else { return nil }
        return ActiveCheckout(bookingId: bookingId, viewerKey: capturedViewer)
    }
}

public enum CheckoutReturn {
    public enum Verdict: Equatable, Sendable {
        case accepted
        case notAReturn
        case otherBooking
        case otherViewer
        case duplicate
    }

    public static func bookingId(in url: URL) -> String? {
        guard url.scheme == "vamoverse", url.host == "b" else { return nil }
        let parts = url.path.split(separator: "/").map(String.init)
        guard parts.count == 1, !parts[0].isEmpty else { return nil }
        return parts[0]
    }

    public static func evaluate(_ url: URL?, active: ActiveCheckout, viewerKey: String, consumed: Bool) -> Verdict {
        guard let url, let id = bookingId(in: url) else { return .notAReturn }
        if consumed { return .duplicate }
        if viewerKey != active.viewerKey { return .otherViewer }
        return id == active.bookingId ? .accepted : .otherBooking
    }
}

public struct CheckoutTracker: Sendable {
    public enum Result: Equatable, Sendable {
        case returned(URL)
        case closed
        case refused

        public var isIgnored: Bool { self == .refused }
    }

    private var expected: [UUID: ActiveCheckout] = [:]
    private var started: Set<UUID> = []
    private var finished: Set<UUID> = []

    public init() {}

    public func hasFinished(_ id: UUID) -> Bool { finished.contains(id) }

    public enum Begin: Equatable, Sendable {
        case started
        case duplicate
        case refused
    }

    public mutating func begin(_ id: UUID, expected active: ActiveCheckout, currentViewer: String?) -> Begin {
        guard currentViewer == active.viewerKey else { return .refused }
        guard started.insert(id).inserted else { return .duplicate }
        expected[id] = active
        return .started
    }

    public func match(_ url: URL) -> UUID? {
        guard let booking = CheckoutReturn.bookingId(in: url) else { return nil }
        for (id, active) in expected where !finished.contains(id) && active.bookingId == booking { return id }
        return nil
    }

    public mutating func complete(_ id: UUID, url: URL?, viewer: String?) -> Result? {
        guard let active = expected.removeValue(forKey: id), finished.insert(id).inserted else { return nil }
        guard viewer == active.viewerKey else { return .refused }
        switch CheckoutReturn.evaluate(url, active: active, viewerKey: active.viewerKey, consumed: false) {
        case .accepted: return url.map(Result.returned) ?? .closed
        case .notAReturn, .otherBooking, .duplicate, .otherViewer: return .closed
        }
    }
}

public enum PaidReadback {
    public enum State: Equatable, Sendable {
        case confirmedPaid
        case pending
        case notPaid
    }

    public static func input(bookingId: String) -> BookingInput { BookingInput(bookingId: bookingId) }

    public static func renderInput(bookingId: String, token: String?, afterAcceptedReturn: Bool) -> BookingInput {
        afterAcceptedReturn ? BookingInput(bookingId: bookingId) : BookingInput(bookingId: bookingId, token: token)
    }

    public static func state(access: String, status: String, paymentStatus: String, tone: String) -> State {
        if access == "owner" && status == "confirmed" && paymentStatus == "paid" { return .confirmedPaid }
        return tone == "wait" ? .pending : .notPaid
    }

    public static func state(_ detail: BookingDetail) -> State {
        state(access: detail.access, status: detail.booking.status, paymentStatus: detail.booking.paymentStatus, tone: detail.headline.tone)
    }
}

public struct BookingPaymentLines: Equatable, Sendable {
    public let paid: String?
    public let external: String?
    public let credit: String?

    public static func make(paidCents: Int, refundedCents: Int, paymentStatus: String, payMethod: PayMethod?) -> BookingPaymentLines {
        BookingPaymentLines(
            paid: VamoFormat.paidLine(paidCents: paidCents, refundedCents: refundedCents),
            external: paymentStatus == "paid_external" ? Labels.shared.paymentLabel(paymentStatus, method: payMethod) : nil,
            credit: paymentStatus == "credit" ? "Paid with your package." : nil)
    }

    public static func make(_ detail: BookingDetail) -> BookingPaymentLines {
        make(paidCents: detail.paidCents, refundedCents: detail.refundedCents, paymentStatus: detail.booking.paymentStatus, payMethod: detail.booking.payMethod)
    }
}

public enum CheckoutConfirmation {
    public enum Outcome: Equatable, Sendable {
        /// The server currently shows this booking as paid in full to its owner. It does not say that this return was the payment that settled it.
        case settled
        case checking
        case notSettled
    }

    public static func outcome(access: String, status: String, paymentStatus: String, paidCents: Int, balanceDueCents: Int?) -> Outcome {
        guard access == "owner", status == "confirmed" else { return paymentStatus == "charging" || status == "held" ? .checking : .notSettled }
        if paymentStatus == "paid" && paidCents > 0 && (balanceDueCents ?? 0) == 0 { return .settled }
        return paymentStatus == "charging" ? .checking : .notSettled
    }

    public static func outcome(_ detail: BookingDetail) -> Outcome {
        outcome(access: detail.access, status: detail.booking.status, paymentStatus: detail.booking.paymentStatus,
                paidCents: detail.paidCents, balanceDueCents: detail.balanceDueCents)
    }
}

public struct BookingReadOrder: Sendable {
    public struct Ticket: Equatable, Sendable {
        let sequence: Int
        let viewer: String?
        let returnEpoch: Int
    }

    private var latest = 0

    public init() {}

    public mutating func begin(viewer: String?, returnEpoch: Int) -> Ticket {
        latest += 1
        return Ticket(sequence: latest, viewer: viewer, returnEpoch: returnEpoch)
    }

    public func accepts(_ ticket: Ticket, currentViewer: String?, currentEpoch: Int) -> Bool {
        ticket.sequence == latest && (ticket.viewer == nil || ticket.viewer == currentViewer) && ticket.returnEpoch == currentEpoch
    }
}

public struct BookingHeadlineText: Equatable, Sendable {
    public let title: String
    public let subtitle: String

    public static func make(title: String, body: String?, summaryText: String?, playerName: String, sessionTitle: String) -> BookingHeadlineText {
        BookingHeadlineText(title: title, subtitle: summaryText ?? "\(playerName) · \(sessionTitle)" + (body.map { " · \($0)" } ?? ""))
    }

    public static func make(_ detail: BookingDetail) -> BookingHeadlineText {
        make(title: detail.headline.title, body: detail.headline.body, summaryText: detail.summaryText, playerName: detail.playerName, sessionTitle: detail.session.title)
    }
}
