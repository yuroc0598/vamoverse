import Foundation
import Testing
@testable import VamoKit

struct NewChatTests {
    private func fixture<T: Decodable>(_ file: String, as type: T.Type) throws -> T {
        try FixtureTests.decode(try #require(FixtureTests.fixtures.first { $0.file == file }, "missing \(file)").data, as: type)
    }

    private func contacts(_ coaches: [(String, String)] = [], students: [(String, String, String)] = [], others: [(String, String)] = []) throws -> ChatContacts {
        func target(_ key: String, _ id: String) -> String { #"{"\#(key)":"\#(id)"}"# }
        let c = coaches.map { #"{"label":"\#($0.0)","username":"\#($0.1)","target":\#(target("providerId", "pr_" + $0.1))}"# }.joined(separator: ",")
        let s = students.map { #"{"label":"\#($0.0)","username":"\#($0.1)","target":\#(target("playerId", $0.2))}"# }.joined(separator: ",")
        let o = others.map { #"{"label":"\#($0.0)","username":"\#($0.1)","target":\#(target("userId", "usr_" + $0.1))}"# }.joined(separator: ",")
        return try VamoJSON.decoder().decode(ChatContacts.self, from: Data(#"{"coaches":[\#(c)],"students":[\#(s)],"others":[\#(o)]}"#.utf8))
    }

    @Test func contactFixturesDecodeForEveryRole() throws {
        let coach = try fixture("messages.contacts.coach.json", as: ChatContacts.self)
        #expect(coach.students.count == 6 && coach.coaches.isEmpty)
        #expect(coach.students.allSatisfy { $0.target.playerId != nil && !$0.username.isEmpty })
        for role in ["hitter", "player", "parent"] {
            let c = try fixture("messages.contacts.\(role).json", as: ChatContacts.self)
            #expect(c.coaches.count == 1 && c.students.isEmpty && c.coaches[0].start?.providerId != nil)
        }
    }

    @Test func newMessageListsCoachesStudentsAndConnectionsOnceEachAndStartsTheRightWay() throws {
        let list = try contacts([("Alex Rivera", "alex")], students: [("Dave Kim · Mia Kim", "dave", "ply_1")], others: [("Priya Shah", "priya"), ("Alex Rivera", "alex")])
        let entries = NewMessage.entries(list)
        #expect(entries.map(\.username) == ["alex", "dave", "priya"])
        #expect(entries[0].start?.providerId == "pr_alex" && entries[1].start?.playerId == "ply_1" && entries[2].start?.userId == "usr_priya")
        #expect(NewMessage.entries(try contacts()).isEmpty)
    }

    @Test func aContactWithoutAStartTargetIsNeverListed() throws {
        let body = #"{"coaches":[{"label":"X","username":"x","target":{}}],"students":[],"others":[]}"#
        let list = try VamoJSON.decoder().decode(ChatContacts.self, from: Data(body.utf8))
        #expect(NewMessage.entries(list).isEmpty)
    }

    @Test func startThreadInputEncodesTheNewTargetsAndOmitsTheRest() throws {
        func keys(_ input: StartThreadInput) throws -> Set<String> {
            Set((try JSONSerialization.jsonObject(with: VamoJSON.encoder().encode(input)) as? [String: Any] ?? [:]).keys)
        }
        #expect(try keys(StartThreadInput(userId: "usr_1")) == ["userId"])
        #expect(try keys(StartThreadInput(providerId: "pr_1")) == ["providerId"])
    }
}
