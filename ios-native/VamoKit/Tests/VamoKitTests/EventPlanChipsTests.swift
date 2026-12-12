import Testing
import Foundation
@testable import VamoKit

struct EventPlanChipsTests {
    @Test func skillToggleRoundTrip() {
        #expect(LessonDetail.toggled("forehand", in: []) == ["forehand"])
        #expect(LessonDetail.toggled("forehand", in: ["forehand", "serve"]) == ["serve"])
        #expect(LessonDetail.skillLabel("forehand") == "Forehand")
        #expect(LessonDetail.skills.count == 8)
    }
}
