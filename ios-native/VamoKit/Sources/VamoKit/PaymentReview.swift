import Foundation

/// Review-status contract (BE2): `paymentReview` rides `bookings.get` only.
/// Pending = payment held; resolved/null = normal. Pair only — the copy never
/// says who blocked whom, and surfaces make no auto-refund claims.
public struct PaymentReview: Decodable, Sendable, Equatable {
    public let status: String
    public let createdAt: Date?
    public let resolvedAt: Date?
    /// True = captured pre-block. Decoded for forward-compat; no UX reads it.
    public let transferred: Bool?

    public var isPending: Bool { status == "pending" }

    public init(status: String, createdAt: Date? = nil, resolvedAt: Date? = nil, transferred: Bool? = nil) {
        self.status = status
        self.createdAt = createdAt
        self.resolvedAt = resolvedAt
        self.transferred = transferred
    }
}

public enum PaymentReviewCopy {
    /// One held row per booking; no actor, no refund promise.
    public static let held = "Payment held for review."
    /// Transferred (captured pre-block / paid externally): under review, but
    /// never claims funds are held.
    public static let heldTransferred = "Payment under review."

    public static func heldCopy(transferred: Bool?) -> String {
        transferred == true ? heldTransferred : held
    }
}
