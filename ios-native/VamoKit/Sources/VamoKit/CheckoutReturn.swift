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

public enum CheckoutEnd: Equatable, Sendable {
    case url(URL)
    case cancelled
    case failed
}

public struct CheckoutTracker: Sendable {
    public enum Reason: Equatable, Sendable {
        case cancelled
        case unmatched
        case noCallback
    }

    public enum Result: Equatable, Sendable {
        case returned(URL)
        case closed(Reason)
        case refused

        public var isIgnored: Bool { self == .refused }

        public var refreshesBooking: Bool { !isIgnored }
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
        complete(id, end: url.map(CheckoutEnd.url) ?? .failed, viewer: viewer)
    }

    public mutating func complete(_ id: UUID, end: CheckoutEnd, viewer: String?) -> Result? {
        guard let active = expected.removeValue(forKey: id), finished.insert(id).inserted else { return nil }
        guard viewer == active.viewerKey else { return .refused }
        switch end {
        case .cancelled: return .closed(.cancelled)
        case .failed: return .closed(.noCallback)
        case .url(let url):
            if CheckoutReturn.evaluate(url, active: active, viewerKey: active.viewerKey, consumed: false) == .accepted { return .returned(url) }
            return .closed(.unmatched)
        }
    }
}

/// Polls a just-paid booking until the server stops saying pending: X after paying still lands on "Paid".
public enum CheckoutPoll {
    @MainActor
    public static func untilSettled(fetch: () async -> PaidReadback.State, attempts: Int = 4, sleep: () async -> Void) async -> PaidReadback.State {
        var state: PaidReadback.State = .pending
        for attempt in 0..<attempts {
            state = await fetch()
            if state != .pending || attempt == attempts - 1 { break }
            await sleep()
        }
        return state
    }
}

public enum PaidReadback {    public enum State: Equatable, Sendable {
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
    public let fee: String?

    public static func make(paidCents: Int, refundedCents: Int, paymentStatus: String, payMethod: PayMethod?, feeCents: Int? = nil) -> BookingPaymentLines {
        BookingPaymentLines(
            paid: VamoFormat.paidLine(paidCents: paidCents, refundedCents: refundedCents),
            external: paymentStatus == "paid_external" ? Labels.shared.paymentLabel(paymentStatus, method: payMethod) : nil,
            credit: paymentStatus == "credit" ? PrepaidLesson.tag : nil,
            fee: (feeCents ?? 0) > 0 ? Labels.shared.pay("feeLine", ["fee": VamoFormat.money(feeCents ?? 0)]) : nil)
    }

    public static func make(_ detail: BookingDetail) -> BookingPaymentLines {
        make(paidCents: detail.paidCents, refundedCents: detail.refundedCents, paymentStatus: detail.booking.paymentStatus, payMethod: detail.booking.payMethod, feeCents: detail.paidFeeCents)
    }
}

public enum ReadScope: Equatable, Sendable {
    case confirmed(viewer: String, generation: Int)
    case unconfirmed(generation: Int)
    case signedOut

    public var viewer: String? {
        if case .confirmed(let viewer, _) = self { return viewer }
        return nil
    }

    public static func accepts(ticket: ReadScope, current: ReadScope) -> Bool {
        switch (ticket, current) {
        case (.confirmed(let a, let g), .confirmed(let b, let h)): return a == b && g == h
        case (.unconfirmed(let g), .unconfirmed(let h)): return g == h
        case (.unconfirmed(let g), .confirmed(_, let h)): return g == h
        case (.signedOut, .signedOut): return true
        default: return false
        }
    }
}

public struct BookingReadOrder: Sendable {
    public struct Ticket: Equatable, Sendable {
        let sequence: Int
        let scope: ReadScope
        let returnEpoch: Int
    }

    private var latest = 0

    public init() {}

    public mutating func begin(scope: ReadScope, returnEpoch: Int) -> Ticket {
        latest += 1
        return Ticket(sequence: latest, scope: scope, returnEpoch: returnEpoch)
    }

    public func accepts(_ ticket: Ticket, current: ReadScope, currentEpoch: Int) -> Bool {
        ticket.sequence == latest && ReadScope.accepts(ticket: ticket.scope, current: current) && ticket.returnEpoch == currentEpoch
    }
}

public enum BookingReadGate {
    public enum Verdict<Value: Sendable>: Sendable {
        case value(Value)
        case failure(APIError)
        case dropped
    }

    public static func settle<Value: Sendable>(_ result: Result<Value, APIError>, accepted: Bool) -> Verdict<Value> {
        guard accepted else { return .dropped }
        switch result {
        case .success(let value): return .value(value)
        case .failure(let error): return .failure(error)
        }
    }
}

public struct CheckoutReturnState: Sendable {
    public private(set) var current: ReadScope = .signedOut
    private var pending: Set<String> = []
    private var refreshes: [String: Set<Int>] = [:]
    private var epochs: [String: Int] = [:]
    private var nextToken = 0

    public init() {}

    private func key(_ bookingId: String, _ viewer: String) -> String { "\(viewer)|\(bookingId)" }

    private func owns(_ viewer: String?) -> String? {
        guard let viewer, current.viewer == viewer else { return nil }
        return viewer
    }

    public mutating func transition(to scope: ReadScope) {
        guard scope != current else { return }
        current = scope
        pending = []
        refreshes = [:]
        epochs = [:]
    }

    @discardableResult
    public mutating func noteReturn(bookingId: String, viewer: String) -> Bool {
        guard let viewer = owns(viewer) else { return false }
        pending.insert(key(bookingId, viewer))
        epochs[key(bookingId, viewer), default: 0] += 1
        return true
    }

    public mutating func takePending(bookingId: String, viewer: String?) -> Bool {
        guard let viewer = owns(viewer) else { return false }
        return pending.remove(key(bookingId, viewer)) != nil
    }

    public mutating func beginRefresh(bookingId: String, viewer: String?) -> Int? {
        guard let viewer = owns(viewer) else { return nil }
        nextToken += 1
        refreshes[key(bookingId, viewer), default: []].insert(nextToken)
        return nextToken
    }

    public mutating func endRefresh(_ token: Int?) {
        guard let token else { return }
        for (k, owners) in refreshes where owners.contains(token) {
            var rest = owners
            rest.remove(token)
            refreshes[k] = rest.isEmpty ? nil : rest
        }
    }

    public func readsTokenless(bookingId: String, viewer: String?) -> Bool {
        guard let viewer = owns(viewer) else { return false }
        let k = key(bookingId, viewer)
        return pending.contains(k) || !(refreshes[k] ?? []).isEmpty
    }

    public func epoch(bookingId: String, viewer: String?) -> Int {
        guard let viewer = owns(viewer) else { return 0 }
        return epochs[key(bookingId, viewer)] ?? 0
    }
}

public struct BookingHeadlineText: Equatable, Sendable {
    public let title: String
    public let subtitle: String

    public static func make(title: String, body: String?, summaryText: String?, playerName: String, sessionTitle: String, confirmationTitle: String? = nil) -> BookingHeadlineText {
        guard let confirmationTitle, !confirmationTitle.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
            return BookingHeadlineText(title: title, subtitle: summaryText ?? "\(playerName) · \(sessionTitle)" + (body.map { " · \($0)" } ?? ""))
        }
        return BookingHeadlineText(title: confirmationTitle, subtitle: summaryText ?? "\(sessionTitle)" + (body.map { " · \($0)" } ?? ""))
    }

    public static func confirmationApplies(access: String, status: String, tone: String) -> Bool {
        access == "owner" && status == "confirmed" && tone == "good"
    }

    public static func make(_ detail: BookingDetail) -> BookingHeadlineText {
        let supplied = confirmationApplies(access: detail.access, status: detail.booking.status, tone: detail.headline.tone) ? detail.confirmationTitle : nil
        if detail.booking.status == "cancelled", detail.booking.paymentStatus == "refunded", detail.booking.payMethod == "card" {
            let total = VamoFormat.money(detail.refundedCents)
            let base = VamoFormat.money(detail.paidCents)
            let title: String
            if let fee = detail.paidFeeCents, fee > 0 {
                title = "Cancelled. \(total) went back to your card (\(base) + \(VamoFormat.money(fee)) card fee)."
            } else {
                title = "Cancelled. \(total) went back to your card."
            }
            return BookingHeadlineText(title: title, subtitle: detail.summaryText ?? "\(detail.playerName) · \(detail.session.title)")
        }
        return make(title: detail.headline.title, body: detail.headline.body, summaryText: detail.summaryText, playerName: detail.playerName,
                    sessionTitle: detail.session.title, confirmationTitle: supplied)
    }
}
