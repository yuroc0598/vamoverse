import Foundation
import Testing
@testable import VamoKit

struct CalendarLayerStateTests {
    private let network = APIError(code: "network", message: "offline", status: 0)

    @Test func theLayerStateNeverTreatsLoadingUnknownOrFailureAsKnownEmpty() {
        let states: [CalendarLayerState<[Int]>] = [.loading, .unknown, .failed(network, lastKnown: []), .failed(network, lastKnown: nil)]
        for state in states { #expect(!state.isKnownEmpty && state.knownValue == nil) }
        let empty: CalendarLayerState<[Int]> = .known([])
        #expect(empty.isKnownEmpty && empty.displayValue == [] && !empty.isStale)
        let stale: CalendarLayerState<[Int]> = .failed(network, lastKnown: [1])
        #expect(stale.isStale && stale.displayValue == [1])
    }
}
