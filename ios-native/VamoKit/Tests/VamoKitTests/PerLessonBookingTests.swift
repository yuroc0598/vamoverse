import Foundation
import Testing
@testable import VamoKit

struct PerLessonBookingTests {
    private func page(kind: String, seats: Int = 0, bookings: [[String: String]] = []) throws -> SessionPage {
        let fixture = try #require(FixtureTests.fixtures.first { $0.file == "sessions.view.parent.json" })
        var envelope = try #require(JSONSerialization.jsonObject(with: fixture.data) as? [String: Any])
        var data = try #require(envelope["data"] as? [String: Any])
        var session = try #require(data["session"] as? [String: Any])
        session["kind"] = kind
        session["capacity"] = kind == "private" ? 1 : 3
        session["seatsTaken"] = seats
        data["session"] = session
        data["bookings"] = bookings
        data["bookable"] = true
        data["family"] = [
            ["id": "parent", "displayName": "Parent", "eligibility": ["eligible": false]],
            ["id": "noah", "displayName": "Noah", "guardianUserId": "parent", "eligibility": ["eligible": true]],
            ["id": "leo", "displayName": "Leo", "guardianUserId": "parent", "eligibility": ["eligible": true]],
        ]
        envelope["data"] = data
        return try FixtureTests.decode(JSONSerialization.data(withJSONObject: envelope), as: SessionPage.self)
    }

    @Test func privateAndHittingRequireOneExplicitPlayerButGroupsKeepBoth() throws {
        for kind in ["private", "hitting"] {
            let lesson = try page(kind: kind)
            #expect(lesson.paysPerLesson)
            #expect(lesson.bookingPlayerSelection(["noah", "leo"]).isEmpty)
            #expect(lesson.bookingPlayerSelection(["noah"]) == ["noah"])
        }
        let group = try page(kind: "group")
        #expect(!group.paysPerLesson)
        #expect(group.bookingPlayerSelection(["noah", "leo"]) == ["noah", "leo"])
    }

    @Test func hittingListsEachOpenBookingAndKeepsOnlyUnbookedFamilyInThePicker() throws {
        let first = ["id": "one", "playerId": "noah", "status": "held"]
        let second = ["id": "two", "playerId": "leo", "status": "confirmed"]
        let partial = try page(kind: "hitting", seats: 1, bookings: [first])
        #expect(partial.listedBookings.map(\.id) == ["one"])
        #expect(partial.bookableFamily.map(\.id) == ["parent", "leo"])
        #expect(partial.bookingPlayerSelection(["noah"]).isEmpty)
        #expect(partial.showsBookPanel)
        let complete = try page(kind: "hitting", seats: 2, bookings: [first, second])
        #expect(complete.listedBookings.map(\.id) == ["one", "two"])
        #expect(!complete.showsBookPanel)
        let full = try page(kind: "hitting", seats: 3, bookings: [first])
        #expect(!full.showsBookPanel)
    }
}
