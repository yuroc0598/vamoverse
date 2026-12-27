import Testing
@testable import VamoKit

struct EventSpotsTests {
    @Test func unlimitedOnlyWhenBothCapacitiesNil() {
        #expect(EventSpots.unlimited(eventCapacity: nil, groupCapacity: nil))
        #expect(!EventSpots.unlimited(eventCapacity: 20, groupCapacity: nil))
        #expect(!EventSpots.unlimited(eventCapacity: nil, groupCapacity: 8))
        #expect(!EventSpots.unlimited(eventCapacity: 20, groupCapacity: 8))
    }

    @Test func withoutSeatsDropsOnlyTheLastSegment() {
        #expect(EventSpots.withoutSeats("Whole camp · Dec 28–30 · Free · 9007199254740991 spots left") == "Whole camp · Dec 28–30 · Free")
        #expect(EventSpots.withoutSeats("Free · 8 spots left") == "Free")
        #expect(EventSpots.withoutSeats("Free") == "Free")
    }
}
