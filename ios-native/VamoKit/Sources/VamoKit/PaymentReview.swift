import Foundation

public struct PaymentReview: Decodable, Sendable, Equatable {
    public let status: String
    public let createdAt: Date?
    public let resolvedAt: Date?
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
    public static let held = "Payment held for review."
    public static let heldTransferred = "Payment under review."

    public static func heldCopy(transferred: Bool?) -> String {
        transferred == true ? heldTransferred : held
    }
}
