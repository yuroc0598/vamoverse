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

    @Test func foundPeopleStartWithExactlyOneIdAndStudentsAreJoined() throws {
        func found(_ object: String) throws -> FoundPerson {
            try VamoJSON.decoder().decode(FoundPerson.self, from: Data(object.utf8))
        }
        let list = try contacts([], students: [("Dave Kim", "dave", "ply_1")])
        let students = NewMessage.studentIds(list)
        #expect(students == ["ply_1"])
        let coach = try found(#"{"name":"Alex Rivera","username":"alex","playerId":null,"target":{"providerId":"pr_1","userId":"usr_1"}}"#)
        #expect(NewMessage.isStudent(coach, students: students) == false)
        #expect(NewMessage.startInput(coach, students: students)?.providerId == "pr_1")
        let student = try found(#"{"name":"Dave Kim","username":"dave","playerId":"ply_1","target":{"playerId":"ply_1","userId":"usr_2"}}"#)
        #expect(NewMessage.isStudent(student, students: students))
        #expect(NewMessage.startInput(student, students: students)?.playerId == "ply_1")
        let stranger = try found(#"{"name":"Priya Shah","username":"priya","playerId":"ply_9","target":{"playerId":"ply_9","userId":"usr_3"}}"#)
        #expect(NewMessage.isStudent(stranger, students: students) == false)
        let start = NewMessage.startInput(stranger, students: students)
        #expect(start?.userId == "usr_3" && start?.playerId == nil && start?.providerId == nil)
        let bare = try found(#"{"name":"No One","username":"noone","playerId":null,"target":{}}"#)
        #expect(NewMessage.startInput(bare, students: students) == nil)
    }

    @Test func startThreadInputEncodesTheNewTargetsAndOmitsTheRest() throws {
        func keys(_ input: StartThreadInput) throws -> Set<String> {
            Set((try JSONSerialization.jsonObject(with: VamoJSON.encoder().encode(input)) as? [String: Any] ?? [:]).keys)
        }
        #expect(try keys(StartThreadInput(userId: "usr_1")) == ["userId"])
        #expect(try keys(StartThreadInput(providerId: "pr_1")) == ["providerId"])
    }
}
