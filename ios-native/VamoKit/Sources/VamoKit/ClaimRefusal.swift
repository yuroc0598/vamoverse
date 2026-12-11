import Foundation

public enum ClaimNoticeAnchor {
    public static let primary = "howToPay.sent"
    public static let optionPrefix = "howToPay.sent."
    public static let disclosure = "howToPay.disclosure"

    public static func resolve(sentFrom: String, expanded: Bool) -> String {
        guard sentFrom.hasPrefix(optionPrefix), !expanded else { return sentFrom }
        return disclosure
    }
}

public enum ClaimRefusal: Equatable, Sendable {
    case cardCheckoutPending
    case other

    public static let cardCheckoutPendingReason = "card_checkout_pending"
    public static let cardCheckoutPendingLine = "Your card payment is still processing."

    public static func classify(_ error: APIError) -> ClaimRefusal {
        error.status == 409 && error.code == "conflict" && error.reason == cardCheckoutPendingReason ? .cardCheckoutPending : .other
    }
}

public struct ClaimRenderKey: Equatable, Sendable {
    public let reloadGeneration: Int
    public let banner: String
    public let controlsPresent: Bool
    public let bookingId: String
    public let orderId: String?
    public let viewer: String?

    public init(reloadGeneration: Int, banner: String, controlsPresent: Bool, bookingId: String, orderId: String?, viewer: String?) {
        self.reloadGeneration = reloadGeneration
        self.banner = banner
        self.controlsPresent = controlsPresent
        self.bookingId = bookingId
        self.orderId = orderId
        self.viewer = viewer
    }
}

public struct ClaimNotice: Equatable, Sendable {
    public let key: ClaimRenderKey

    public init(key: ClaimRenderKey) {
        self.key = key
    }

    public static func accepts(capturedViewer: String?, currentViewer: String?) -> Bool {
        capturedViewer != nil && capturedViewer == currentViewer
    }

    public static func make(key: ClaimRenderKey, currentViewer: String?) -> ClaimNotice? {
        accepts(capturedViewer: key.viewer, currentViewer: currentViewer) ? ClaimNotice(key: key) : nil
    }

    public func isVisible(for current: ClaimRenderKey) -> Bool {
        key == current
    }
}

public struct ClaimAttemptGate: Equatable, Sendable {
    public private(set) var generation = 0

    public init() {}

    public mutating func begin() -> Int {
        generation += 1
        return generation
    }

    public mutating func invalidate() {
        generation += 1
    }

    public func accepts(_ attempt: Int, viewActive: Bool, controlsPresent: Bool) -> Bool {
        attempt == generation && viewActive && controlsPresent
    }
}

public enum ClaimControls {
    public static func cardShowsIPaid(canMarkSent: Bool, hasVenmo: Bool, hasZelle: Bool) -> Bool {
        canMarkSent && (hasVenmo || hasZelle)
    }

    public static func present(access: String, paymentStatus: String, canMarkSent: Bool, hasVenmo: Bool, hasZelle: Bool) -> Bool {
        access != "provider" && paymentStatus != "charging" && cardShowsIPaid(canMarkSent: canMarkSent, hasVenmo: hasVenmo, hasZelle: hasZelle)
    }
}
