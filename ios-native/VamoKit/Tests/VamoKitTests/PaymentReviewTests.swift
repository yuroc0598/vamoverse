import Foundation
import Testing
import VamoKit

struct PaymentReviewTests {
    private func decode<T: Decodable>(_ type: T.Type, _ text: String) throws -> T {
        try VamoJSON.decoder().decode(type, from: Data(text.utf8))
    }

    @Test func pendingResolvedAndNull() throws {
        let pending = try decode(PaymentReview.self, #"{"status":"pending","createdAt":"2026-12-18T10:00:00Z","resolvedAt":null,"transferred":true}"#)
        #expect(pending.isPending && pending.resolvedAt == nil && pending.transferred == true)
        let resolved = try decode(PaymentReview.self, #"{"status":"resolved","createdAt":"2026-12-18T10:00:00Z","resolvedAt":"2026-12-19T10:00:00Z","transferred":false}"#)
        #expect(!resolved.isPending && resolved.transferred == false)
        let legacy = try decode(PaymentReview.self, #"{"status":"pending"}"#)
        #expect(legacy.isPending && legacy.transferred == nil && legacy.createdAt == nil)
    }

    @Test func heldCopyNamesNoActorAndPromisesNoRefund() {
        #expect(PaymentReviewCopy.held == "Payment held for review.")
        #expect(!PaymentReviewCopy.held.contains("refund") && !PaymentReviewCopy.held.contains("you"))
    }

    @Test func transferredPendingNeverClaimsFundsHeld() {
        #expect(PaymentReviewCopy.heldCopy(transferred: true) == "Payment under review.")
        #expect(!PaymentReviewCopy.heldCopy(transferred: true).lowercased().contains("held"))
        #expect(PaymentReviewCopy.heldCopy(transferred: false) == PaymentReviewCopy.held)
        #expect(PaymentReviewCopy.heldCopy(transferred: nil) == PaymentReviewCopy.held)
    }
}
