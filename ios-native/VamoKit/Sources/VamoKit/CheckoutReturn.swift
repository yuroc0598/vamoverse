import Foundation

public struct ActiveCheckout: Equatable, Sendable {
    public let bookingId: String
    public let viewerKey: String

    public init(bookingId: String, viewerKey: String) {
        self.bookingId = bookingId
        self.viewerKey = viewerKey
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
    }

    private var expected: [UUID: ActiveCheckout?] = [:]
    private var started: Set<UUID> = []
    private var finished: Set<UUID> = []

    public init() {}

    public func hasFinished(_ id: UUID) -> Bool { finished.contains(id) }

    public mutating func begin(_ id: UUID, expected active: ActiveCheckout?) -> Bool {
        guard started.insert(id).inserted else { return false }
        expected[id] = .some(active)
        return true
    }

    public func match(_ url: URL, viewer: String?) -> UUID? {
        for (id, entry) in expected {
            guard let active = entry, !finished.contains(id),
                  CheckoutReturn.evaluate(url, active: active, viewerKey: viewer ?? "", consumed: false) == .accepted else { continue }
            return id
        }
        return nil
    }

    public mutating func complete(_ id: UUID, url: URL?, viewer: String?) -> Result? {
        guard let entry = expected.removeValue(forKey: id), finished.insert(id).inserted else { return nil }
        guard let active = entry else { return url.map(Result.returned) ?? .closed }
        switch CheckoutReturn.evaluate(url, active: active, viewerKey: viewer ?? "", consumed: false) {
        case .accepted: return url.map(Result.returned) ?? .closed
        case .notAReturn, .otherBooking, .duplicate: return .closed
        case .otherViewer: return .refused
        }
    }
}
