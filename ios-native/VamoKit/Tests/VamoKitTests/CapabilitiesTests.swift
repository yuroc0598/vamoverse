import Testing
import Foundation
@testable import VamoKit

struct CapabilitiesTests {
    @Test func missingKeysFailClosed() throws {
        let decoded = try JSONDecoder().decode(AppCapabilities.self, from: Data("{}".utf8))
        #expect(decoded == AppCapabilities.off)
    }

    @Test func partialKeysDefaultFalse() throws {
        let decoded = try JSONDecoder().decode(AppCapabilities.self, from: Data(#"{"connector":true}"#.utf8))
        #expect(decoded.connector == true)
        #expect(decoded.eventDetails == false)
    }

    @Test func fullShapeDecodes() throws {
        let decoded = try JSONDecoder().decode(AppCapabilities.self, from: Data(#"{"connector":true,"eventDetails":true}"#.utf8))
        #expect(decoded.connector == true)
        #expect(decoded.eventDetails == true)
    }

    @Test func unknownShapeFailsClosed() throws {
        let decoded = try JSONDecoder().decode(AppCapabilities.self, from: Data(#"{"connector":"yes","eventDetails":1}"#.utf8))
        #expect(decoded == AppCapabilities.off)
    }
}
