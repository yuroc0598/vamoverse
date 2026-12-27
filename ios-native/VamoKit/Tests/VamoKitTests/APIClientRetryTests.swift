import Foundation
import Testing
@testable import VamoKit

struct APIClientRetryTests {
    private static let lost = URLError(.networkConnectionLost)
    private static let timedOut = URLError(.timedOut)

    @Test func readsRetryOnceWhenTheConnectionWasLost() {
        #expect(APIClient.retryReadOnce(method: "GET", path: "/v1/open-times", error: Self.lost))
        #expect(APIClient.retryReadOnce(method: "POST", path: "/v1/open-times/quote", error: Self.lost))
        #expect(APIClient.retryReadOnce(method: "POST", path: "/v1/events/e1/options/o1/quote", error: Self.lost))
        #expect(APIClient.retryReadOnce(method: "POST", path: "/v1/registrations/r1/decline-preview", error: Self.lost))
        #expect(APIClient.retryReadOnce(method: "POST", path: "/v1/threads/search", error: Self.lost))
        #expect(APIClient.retryReadOnce(method: "POST", path: "/v1/qr/resolve", error: Self.lost))
        #expect(APIClient.retryReadOnce(method: "POST", path: "/v1/me/username-suggestions", error: Self.lost))
    }

    @Test func writesAreNeverSentTwice() {
        #expect(!APIClient.retryReadOnce(method: "POST", path: "/v1/open-times/book", error: Self.lost))
        #expect(!APIClient.retryReadOnce(method: "POST", path: "/v1/registrations/r1/mark-sent", error: Self.lost))
        #expect(!APIClient.retryReadOnce(method: "POST", path: "/v1/orders/o1/pay", error: Self.lost))
        #expect(!APIClient.retryReadOnce(method: "DELETE", path: "/v1/me/coaches/p1", error: Self.lost))
    }

    @Test func otherFailuresAreNeverRetried() {
        #expect(!APIClient.retryReadOnce(method: "GET", path: "/v1/open-times", error: Self.timedOut))
        #expect(!APIClient.retryReadOnce(method: "POST", path: "/v1/open-times/quote", error: Self.timedOut))
    }
}
