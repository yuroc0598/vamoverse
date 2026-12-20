import Foundation
import Testing
import VamoKit

struct PaymentReviewTests {
    private func decode<T: Decodable>(_ type: T.Type, _ text: String) throws -> T {
        try VamoJSON.decoder().decode(type, from: Data(text.utf8))
    }

    @Test func pendingResolvedAndNull() throws {
        let pending = try decode(PaymentReview.self, #"{"status":"pending","createdAt":"2026-12-18T10:00:00Z","resolvedAt":null}"#)
        #expect(pending.isPending && pending.resolvedAt == nil)
        let resolved = try decode(PaymentReview.self, #"{"status":"resolved","createdAt":"2026-12-18T10:00:00Z","resolvedAt":"2026-12-19T10:00:00Z"}"#)
        #expect(!resolved.isPending)
    }

    @Test func heldCopyNamesNoActorAndPromisesNoRefund() {
        #expect(PaymentReviewCopy.held == "Payment held for review.")
        #expect(!PaymentReviewCopy.held.contains("refund") && !PaymentReviewCopy.held.contains("you"))
    }

    @Test func reviewPendingRefusalsReadHeld() throws {
        let err = APIError(code: "conflict", message: "", status: 409, details: .object(["reason": .string("review_pending")]))
        #expect(PackPay.bookingRefusal(err) == PaymentReviewCopy.held)
    }
}
