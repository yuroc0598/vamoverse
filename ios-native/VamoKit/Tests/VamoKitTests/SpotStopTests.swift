import Testing
@testable import VamoKit

struct SpotStopTests {
    private static func err(_ details: JSONValue?) -> APIError {
        APIError(code: "conflict", message: "m", status: 409, details: details)
    }

    @Test func eventFullYieldsItsRegistrationIds() {
        let error = Self.err(.object(["reason": .string("event_full"), "registrationIds": .array([.string("r1"), .string("r2")]), "canJoin": .bool(true)]))
        #expect(SpotStop.ids(error: error) == ["r1", "r2"])
    }

    @Test func eventFullFallsBackToTheOpenScreen() {
        let error = Self.err(.object(["reason": .string("event_full")]))
        #expect(SpotStop.ids(error: error, fallback: ["r9"]) == ["r9"])
        #expect(SpotStop.ids(error: error) == nil)
    }

    @Test func payableRefusalJoinsOnlyWhenTheServerAllows() {
        let joinable = Self.err(.object(["reason": .string("not_payable"), "registrationId": .string("r3"), "canJoin": .bool(true)]))
        #expect(SpotStop.ids(error: joinable) == ["r3"])
        let stuck = Self.err(.object(["reason": .string("not_payable"), "registrationId": .string("r3"), "canJoin": .bool(false)]))
        #expect(SpotStop.ids(error: stuck) == nil)
    }

    @Test func otherErrorsStayOnTheirScreen() {
        let error = Self.err(.object(["reason": .string("not_enough_spots")]))
        #expect(SpotStop.ids(error: error, fallback: ["r9"]) == nil)
    }

    @Test func detailBoolReadsFlags() {
        let error = Self.err(.object(["canJoin": .bool(true)]))
        #expect(error.detailBool("canJoin") == true)
        #expect(error.detailBool("missing") == nil)
    }
}
