import Foundation
import Testing
@testable import VamoKit

struct TodoAttendanceTests {
    static let faces22 = """
    {"version":"av_1",
     "players":[
       {"playerId":"ply_leo","name":"Leo Kim","photoUrl":null,"present":true,"ifAbsent":null},
       {"playerId":"ply_mia","name":"Mia Lopez","photoUrl":null,"present":true,"ifAbsent":{"text":"$15 goes back to Rosa’s card."}},
       {"playerId":"ply_ben","name":"Ben Ito","photoUrl":null,"present":true,"ifAbsent":null},
       {"playerId":"ply_chloe","name":"Chloe Wu","photoUrl":null,"present":true,"ifAbsent":null},
       {"playerId":"ply_max","name":"Max Cole","photoUrl":null,"present":true,"ifAbsent":null}]}
    """

    private func decode(_ text: String = faces22) throws -> TodoAttendanceData {
        try VamoJSON.decoder().decode(TodoAttendanceData.self, from: Data(text.utf8))
    }

    private func present(_ data: TodoAttendanceData, absent: String...) -> [String: Bool] {
        var map = Dictionary(uniqueKeysWithValues: data.players.map { ($0.playerId, $0.present) })
        for id in absent { map[id] = false }
        return map
    }

    @Test func attendanceDecodesVersionPlayersAndIfAbsent() throws {
        let data = try decode()
        #expect(data.version == "av_1" && data.players.count == 5)
        #expect(data.players.allSatisfy { $0.present })
        #expect(data.players[1].ifAbsent?.text == "$15 goes back to Rosa’s card.")
        #expect(data.players[0].ifAbsent == nil)
    }

    @Test func attendanceToleratesMissingFields() throws {
        let data = try decode("{\"players\":[{\"playerId\":\"p\"}]}")
        #expect(data.version == "" && data.players.count == 1)
        #expect(data.players[0].name == "" && data.players[0].present && data.players[0].ifAbsent == nil)
        let empty = try decode("{}")
        #expect(empty.version == "" && empty.players.isEmpty)
    }

    @Test func saveLabelNamesOneAbsenceAndCountsMore() throws {
        let data = try decode()
        #expect(TodoAttendanceLines.saveLabel(players: data.players, present: present(data)) == "Everyone came")
        #expect(TodoAttendanceLines.saveLabel(players: data.players, present: present(data, absent: "ply_mia")) == "Save · Mia absent")
        #expect(TodoAttendanceLines.saveLabel(players: data.players, present: present(data, absent: "ply_mia", "ply_ben")) == "Save · 3 of 5 came")
    }

    @Test func moneyLinesShowOnlyChangingAbsences() throws {
        let data = try decode()
        #expect(TodoAttendanceLines.moneyLines(players: data.players, present: present(data)).isEmpty)
        #expect(TodoAttendanceLines.moneyLines(players: data.players, present: present(data, absent: "ply_ben")).isEmpty)
        #expect(TodoAttendanceLines.moneyLines(players: data.players, present: present(data, absent: "ply_mia")) == ["$15 goes back to Rosa’s card."])
    }

    @Test func moneyLinesPrefixNamesFromTwoOn() throws {
        var text = Self.faces22
        text = text.replacingOccurrences(of: "{\"playerId\":\"ply_ben\",\"name\":\"Ben Ito\",\"photoUrl\":null,\"present\":true,\"ifAbsent\":null}", with: "{\"playerId\":\"ply_ben\",\"name\":\"Ben Ito\",\"photoUrl\":null,\"present\":true,\"ifAbsent\":{\"text\":\"You send $15 back by Venmo.\"}}")
        let data = try decode(text)
        #expect(TodoAttendanceLines.moneyLines(players: data.players, present: present(data, absent: "ply_mia", "ply_ben")) == ["Mia · $15 goes back to Rosa’s card.", "Ben · You send $15 back by Venmo."])
    }

    @Test func saveBodyCarriesVersionAndAbsentIds() throws {
        let body = TodoAttendanceLines.saveBody(version: "av_1", absentIds: ["ply_mia"])
        #expect(body == .object(["version": .string("av_1"), "absentPlayerIds": .array([.string("ply_mia")])]))
        #expect(TodoAttendanceLines.absentIds(players: (try decode()).players, present: ["ply_mia": false]) == ["ply_mia"])
    }

    @Test func conflictSwapsInTheCurrentAttendance() throws {
        let body = """
        {"error":{"code":"conflict","message":"Changed.","details":{"reason":"players_changed","attendance":\(Self.faces22)}}}
        """
        let failure: APIClient.ErrorBody = try VamoJSON.decoder().decode(APIClient.ErrorBody.self, from: Data(body.utf8))
        let error = APIError(code: failure.error.code, message: failure.error.message, status: 409, details: failure.error.details)
        let data = try #require(TodoAttendanceLines.conflictData(from: error))
        #expect(data.version == "av_1" && data.players.count == 5)
        let plain = APIError(code: "network", message: "x", status: 0)
        #expect(TodoAttendanceLines.conflictData(from: plain) == nil)
    }

    @Test func threadItemCarriesAttendanceBesideChange() throws {
        let wire = """
        {"id":"i1","kind":"attendance","title":"Little Aces","context":"9–10 AM","detail":"","at":"2026-12-01T20:00:00.000Z",
         "state":"open","manual":false,"path":"/todo/i1","actions":[],"attendance":\(Self.faces22)}
        """
        let item = try VamoJSON.decoder().decode(TodoThread.Item.self, from: Data(wire.utf8))
        #expect(item.attendance?.players.count == 5 && item.change == nil)
        let broken = """
        {"id":"i1","kind":"attendance","title":"t","context":"c","detail":"","at":"2026-12-01T20:00:00.000Z",
         "state":"open","manual":false,"path":"/p","actions":[],"attendance":{"version":1}}
        """
        let tolerant = try VamoJSON.decoder().decode(TodoThread.Item.self, from: Data(broken.utf8))
        #expect(tolerant.attendance?.version == "" && tolerant.id == "i1")
    }
}
