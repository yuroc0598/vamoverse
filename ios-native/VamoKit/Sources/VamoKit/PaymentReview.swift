import Foundation

/// Review-status contract (BE2): `paymentReview` rides `bookings.get` only.
/// Pending = payment held; resolved/null = normal. Pair only — the copy never
/// says who blocked whom, and surfaces make no auto-refund claims.
public struct PaymentReview: Decodable, Sendable, Equatable {
    public let status: String
    public let createdAt: Date?
    public let resolvedAt: Date?

    public var isPending: Bool { status == "pending" }

    public init(status: String, createdAt: Date? = nil, resolvedAt: Date? = nil) {
        self.status = status
        self.createdAt = createdAt
        self.resolvedAt = resolvedAt
    }
}

public enum PaymentReviewCopy {
    /// One held row per booking; no actor, no refund promise.
    public static let held = "Payment held for review."
    public static let reviewPendingReason = "review_pending"
}
