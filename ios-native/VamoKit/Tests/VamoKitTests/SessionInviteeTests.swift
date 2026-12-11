import Testing
import Foundation
@testable import VamoKit

struct SessionInviteeTests {
    @Test func bannerAndSubjectShapes() {
        let adult = SessionInvitee(bookingId: "b1", name: "Maya", kid: nil, phone: nil)
        #expect(adult.banner == "Invite sent to Maya. Waiting for an answer.")
        #expect(adult.subject == "Maya")
        let kid = SessionInvitee(bookingId: "b2", name: "Dave", kid: "Leo", phone: nil)
        #expect(kid.banner == "Invite sent to Dave for Leo. Waiting for an answer.")
        #expect(kid.subject == "Leo")
        let phone = SessionInvitee(bookingId: nil, name: nil, kid: nil, phone: "(415) 555-0177")
        #expect(phone.banner == "Invite texted to (415) 555-0177. Waiting for them to join.")
        #expect(phone.subject == nil)
    }
}
