import Testing
@testable import VamoKit

struct SingleActionChoiceTests {
    @Test func zeroHidesOneIsDirectAndTwoOrMoreIsAMenu() {
        #expect(SingleActionChoice.resolve(count: 0) == .hidden)
        #expect(SingleActionChoice.resolve(count: -1) == .hidden)
        #expect(SingleActionChoice.resolve(count: 1) == .direct)
        #expect(SingleActionChoice.resolve(count: 2) == .menu)
        #expect(SingleActionChoice.resolve(count: 4) == .menu)
    }
}
