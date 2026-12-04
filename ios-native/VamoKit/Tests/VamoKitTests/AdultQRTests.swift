import Foundation
import Testing
@testable import VamoKit

@Suite struct AdultQRTests {
    private let code = "abc_Synthetic-QR"
    private let base = URL(string: "https://vamoverse.app")!

    private func decode<T: Decodable>(_ type: T.Type, _ json: String) throws -> T {
        try JSONDecoder().decode(type, from: Data(json.utf8))
    }

    @Test func canonicalLinkRetainsOpaqueCodeWithoutActivityProps() throws {
        let parsed = AppLink.parse("https://vamoverse.app/q/\(code)")
        let opaque = try #require(AdultQRCode(code))
        #expect(parsed == .qrConnect(code: opaque))
        #expect(AppLink.parse("vamoverse://q/\(code)") == parsed)
        #expect(AppLink.parse(parsed.path) == parsed)
        #expect(parsed.activityScreen.name == "qrConnect" && parsed.activityScreen.props.isEmpty)
        #expect(!String(reflecting: opaque).contains(code))
        let body = try JSONEncoder().encode(opaque)
        #expect((try JSONSerialization.jsonObject(with: body) as? [String: String]) == ["code": code])
        for path in ["/q", "/q/", "/q/a/b", "/q/%61", "/q/\(String(repeating: "x", count: 257))"] {
            #expect(AppLink.parse(path) == .qrConnect(code: nil))
        }
        #expect(!AdultQRLink.accepts(URL(string: "https://other.example/q/\(code)")!, baseURL: base))
    }

    @Test func shareUsesOnlyServerEligibleSelfAndTheExactPath() throws {
        let valid = try decode(AdultQRMine.self, #"{"eligible":true,"code":"\#(code)","path":"/q/\#(code)"}"#)
        #expect(valid.url(origin: base)?.absoluteString == "https://vamoverse.app/q/\(code)")
        let ineligible = try decode(AdultQRMine.self, #"{"eligible":false,"code":"\#(code)","path":"/q/\#(code)"}"#)
        let swapped = try decode(AdultQRMine.self, #"{"eligible":true,"code":"\#(code)","path":"/q/other"}"#)
        #expect(ineligible.url(origin: base) == nil && swapped.url(origin: base) == nil)
    }

    @Test func resolveProjectsOnlyNamePhotoAndDirectionalState() throws {
        let data = try decode(AdultQRResolve.self, #"{"available":true,"name":"Synthetic Adult","photoUrl":"https://other.example/photo","state":"received","id":"usr_placeholder","handle":"secret"}"#)
        guard case .adult(let person) = data else { Issue.record("Expected available adult"); return }
        #expect(person.name == "Synthetic Adult" && person.photoUrl == nil && person.state == .received)
        let denied = try decode(AdultQRResolve.self, #"{"available":false,"name":"Hidden","state":"none"}"#)
        guard case .unavailable = denied else { Issue.record("Unavailability must discard the identity"); return }
        let outcomes = try ["sent", "received", "connected"].map { try decode(AdultQRConnect.self, #"{"state":"\#($0)"}"#) }
        #expect(outcomes.map(\.state) == [.sent, .received, .connected])
        let refused = try decode(AdultQRConnect.self, #"{"available":false,"state":"sent"}"#)
        let none = try decode(AdultQRConnect.self, #"{"state":"none"}"#)
        #expect(refused.state == nil && none.state == nil)
    }
}
