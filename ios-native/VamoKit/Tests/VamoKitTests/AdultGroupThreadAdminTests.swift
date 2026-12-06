import Foundation
import Testing
@testable import VamoKit

struct AdultGroupThreadAdminTests {
    private func decode(_ text: String) throws -> Conversation.Thread { try JSONDecoder().decode(Conversation.Thread.self, from: Data(text.utf8)) }

    @Test func theThreadViewDecodesTheAdminFlagOnlyWhenPresent() throws {
        let admin = try decode(#"{"id":"t","title":"G","kind":"adult_group","coach":false,"mode":"chat","admin":true}"#)
        let member = try decode(#"{"id":"t","title":"G","kind":"adult_group","coach":false,"mode":"chat"}"#)
        #expect(admin.admin == true && member.admin == nil, "admin appears only for the admin")
    }

    @Test func onlyTheAdultAdminOrAServerCoachMaySetThePostingMode() {
        let adultAdmin = Conversation.Thread(id: "t", title: "G", kind: "adult_group", coach: false, mode: "chat", admin: true)
        let adultMember = Conversation.Thread(id: "t", title: "G", kind: "adult_group", coach: false, mode: "chat")
        let adultNoMode = Conversation.Thread(id: "t", title: "G", kind: "adult_group", coach: false, admin: true)
        let legacyAdminFlag = Conversation.Thread(id: "t", title: "G", kind: "group", coach: false, mode: "chat", admin: true)
        let coach = Conversation.Thread(id: "t", title: "G", kind: "group", coach: true, mode: "chat")
        #expect(GroupChat.canSetMode(adultAdmin), "the admin controls posting")
        #expect(!GroupChat.canSetMode(adultMember), "a member does not")
        #expect(!GroupChat.canSetMode(adultNoMode), "no mode, no control")
        #expect(!GroupChat.canSetMode(legacyAdminFlag), "an admin flag means nothing on a legacy group")
        #expect(GroupChat.canSetMode(coach), "the coach path is unchanged")
        #expect(GroupChat.canDispatchMode(adultAdmin, value: "announcement", shown: "chat"), "the admin can dispatch Only me")
        #expect(!GroupChat.canDispatchMode(adultAdmin, value: "chat", shown: "chat"), "no no-op dispatch")
    }
}
