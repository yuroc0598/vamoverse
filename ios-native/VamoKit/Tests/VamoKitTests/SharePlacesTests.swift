import Foundation
import Testing
@testable import VamoKit

struct SharePlacesTests {
    private func location(title: String, lat: Double = 37.5, lng: Double = -121.9, address: String? = nil, session: String? = nil) -> ThreadLocation {
        ThreadLocation(id: "l", title: title, startsAt: Date(), endsAt: Date(), timezone: "UTC", lat: lat, lng: lng, address: address, session: session)
    }

    private func court(name: String, lat: Double? = 37.5, lng: Double? = -121.9, address: String? = nil) -> Court {
        Court(id: "c", name: name, address: address, notes: nil, bookingUrl: nil, bookingNote: nil, active: true, latitude: lat, longitude: lng, placeId: nil, sortOrder: nil)
    }

    @Test func theSubShowsAddressAndSessionWithATimeFallback() {
        #expect(SharePlaces.locationSub(address: "1110 Stevenson Blvd, Fremont", session: "Private lesson, Mon, Nov 30, 5 PM", fallback: "Upcoming · Mon, 5 PM") == "1110 Stevenson Blvd, Fremont · Private lesson, Mon, Nov 30, 5 PM")
        #expect(SharePlaces.locationSub(address: nil, session: nil, fallback: "Upcoming · Mon, 5 PM") == "Upcoming · Mon, 5 PM")
        #expect(SharePlaces.locationSub(address: "  ", session: "Private lesson", fallback: "x") == "Private lesson")
    }

    @Test func theCourtSubPutsTheAddressFirst() {
        #expect(SharePlaces.courtSub(address: "Central Park, Fremont") == "Central Park, Fremont · Home court")
        #expect(SharePlaces.courtSub(address: nil) == "Home court")
    }

    @Test func aCourtThatIsASharedPlaceIsNotListedTwice() {
        let at = location(title: "Fremont Tennis Center")
        #expect(SharePlaces.freshCourts([court(name: "Central Park Courts", lat: 37.0, lng: -122.0)], locations: [at]).count == 1)
        #expect(SharePlaces.freshCourts([court(name: "Fremont Tennis Center", lat: 37.0, lng: -122.0)], locations: [at]).isEmpty)
        #expect(SharePlaces.freshCourts([court(name: "Other Name")], locations: [at]).isEmpty)
    }

    @Test func theSendButtonNamesThePeer() {
        #expect(SharePlaces.sendTitle(peerFirst: "Alex") == "Send to Alex")
        #expect(SharePlaces.sendTitle(peerFirst: "") == "Send")
        #expect(SharePlaces.sendTitle(peerFirst: "  ") == "Send")
    }
}
