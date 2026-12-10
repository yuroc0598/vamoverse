import Foundation
import Testing
@testable import VamoKit

struct CourtGeoTests {
    private static func decode(_ text: String) throws -> Court {
        try JSONDecoder().decode(Court.self, from: Data(text.utf8))
    }

    @Test func aCourtWithoutGeoDecodesNullSafe() throws {
        let court = try Self.decode(#"{"id":"crt_1","name":"Fremont Tennis Center","address":null,"notes":null,"bookingUrl":null,"bookingNote":null,"active":true}"#)
        #expect(court.latitude == nil, "a missing latitude is nil")
        #expect(court.longitude == nil, "a missing longitude is nil")
        #expect(court.placeId == nil, "a missing place id is nil")
    }

    @Test func aCourtWithGeoDecodes() throws {
        let court = try Self.decode(#"{"id":"crt_2","name":"Central Park Courts","address":"Central Park","notes":null,"bookingUrl":null,"bookingNote":null,"active":true,"latitude":37.5519,"longitude":-121.9817,"placeId":"mapkit:ftc-1"}"#)
        #expect(court.latitude == 37.5519, "latitude round-trips")
        #expect(court.longitude == -121.9817, "longitude round-trips")
        #expect(court.placeId == "mapkit:ftc-1", "place id round-trips")
    }

    @Test func courtInputEncodesGeo() throws {
        let input = CourtInput(name: "Mission Hills", address: "Mission Blvd", notes: nil, bookingUrl: nil, bookingNote: nil, latitude: 37.5, longitude: -122.0, placeId: "mapkit:mh-1")
        let json = String(data: try JSONEncoder().encode(input), encoding: .utf8) ?? ""
        #expect(json.contains(#""latitude":37.5"#), "latitude encodes")
        #expect(json.contains(#""longitude":-122"#), "longitude encodes")
        #expect(json.contains(#""placeId":"mapkit:mh-1""#), "place id encodes")
    }
}
