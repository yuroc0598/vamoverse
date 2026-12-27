import Foundation
import Testing
@testable import VamoKit

struct PlayerPickerTests {
    private func student(_ name: String, contact: String, playerId: String? = nil, userId: String? = nil) -> PickedPlayer {
        PickedPlayer(key: "player:" + (playerId ?? name), playerId: playerId ?? name, userId: userId, name: name, subtitle: contact, isStudent: true)
    }

    private func stranger(_ name: String, userId: String) -> PickedPlayer {
        PickedPlayer(key: "user:" + userId, playerId: nil, userId: userId, name: name, subtitle: "Player · @\(userId)", isStudent: false)
    }

    @Test func preTypingFollowsRecentChatOrderThenName() {
        let students = [student("Anna A", contact: "Ann"), student("Ben B", contact: "Beth"), student("Cara C", contact: "Cat")]
        #expect(PlayerPickerModel.orderedBeforeTyping(students: students, recentTitles: ["Cara C", "Anna A"]).map(\.name) == ["Cara C", "Anna A", "Ben B"])
        #expect(PlayerPickerModel.orderedBeforeTyping(students: students, recentTitles: []).map(\.name) == ["Anna A", "Ben B", "Cara C"])
    }

    @Test func typingMatchesNameContactAndDigits() {
        let row = student("Anna Ace", contact: "Ann Parent")
        #expect(PlayerPickerModel.matches(row, query: "anna"))
        #expect(PlayerPickerModel.matches(row, query: "PARENT"))
        #expect(PlayerPickerModel.matches(row, query: "  "))
        #expect(!PlayerPickerModel.matches(row, query: "Ben"))
        #expect(!PlayerPickerModel.matches(row, query: "415"))
    }

    @Test func typedResultsSortStudentsFirstThenDedupe() {
        let local = [student("Zed Z", contact: "Zed", playerId: "p1", userId: "u1")]
        let server = [stranger("Amy A", userId: "u2"), student("Zed Z", contact: "Zed", playerId: "p1", userId: "u1")]
        let merged = PlayerPickerModel.mergedTyping(students: local, server: server, query: "z")
        #expect(merged.map(\.name) == ["Zed Z", "Amy A"])
        let dupUser = PlayerPickerModel.mergedTyping(students: local, server: [stranger("Zed Clone", userId: "u1")], query: "z")
        #expect(dupUser.map(\.name) == ["Zed Z"])
    }

    private func client(_ name: String, playerId: String) throws -> Client {
        try JSONDecoder().decode(Client.self, from: Data(#"{"playerId":"\#(playerId)","playerName":"\#(name)","junior":false,"contactName":"\#(name)","status":"active","upcoming":0,"owedCents":0}"#.utf8))
    }

    @Test func thePersonTheLessonIsForKeepsTheirNameWithoutBeingAStudent() throws {
        let students = [try client("Maya Chen", playerId: "p1")]
        let lena = PickedPlayer(key: "player:p9", playerId: "p9", userId: "u9", name: "Lena Linked", subtitle: nil, isStudent: false)
        #expect(PlayerPickerModel.chosen(playerId: "p1", students: students, picked: lena)?.name == "Maya Chen")
        #expect(PlayerPickerModel.chosen(playerId: "p9", students: students, picked: lena)?.name == "Lena Linked")
        #expect(PlayerPickerModel.chosen(playerId: "p8", students: students, picked: lena) == nil)
        #expect(PlayerPickerModel.chosen(playerId: "", students: students, picked: lena) == nil)
    }

    @Test func aRequestNamesTheChildItIsFor() throws {
        let text = LessonCardTests.maya291
            .replacingOccurrences(of: #""askedBy":{"userId":"usr_maya","name":"Maya Chen"}"#, with: #""askedBy":{"userId":"usr_dave","name":"Dave Kim"}"#)
            .replacingOccurrences(of: #""playerId":"ply_maya","name":"Maya Chen""#, with: #""playerId":"ply_noah","name":"Noah Kim""#)
        let asked = PickedPlayer(request: try VamoJSON.decoder().decode(LessonCard.self, from: Data(text.utf8)))
        #expect((asked.playerId, asked.name, asked.userId) == ("ply_noah", "Noah Kim", "usr_dave"))
        #expect(PlayerPickerModel.chosen(playerId: "ply_noah", students: [], picked: asked)?.name == "Noah Kim")
    }

    @Test func nobodyIsOfferedTheirOwnRow() {
        let rows = [stranger("Alex Rivera", userId: "u1"), stranger("Lena Linked", userId: "u2")]
        #expect(PlayerPickerModel.withoutOwn(rows, userId: "u1").map(\.name) == ["Lena Linked"])
        #expect(PlayerPickerModel.withoutOwn(rows, userId: nil).count == 2)
    }

    @Test func inviteRowNeedsTenDigitsAndNoRows() {
        #expect(PlayerPickerModel.inviteRow(query: "(510) 555-0199", rows: [])?.isPhoneInvite == true)
        #expect(PlayerPickerModel.inviteRow(query: "(510) 555-0199", rows: [])?.name == "(510) 555-0199")
        #expect(PlayerPickerModel.inviteRow(query: "(510) 555-0199", rows: [stranger("Amy", userId: "u2")]) == nil)
        #expect(PlayerPickerModel.inviteRow(query: "510555019", rows: []) == nil)
        #expect(PlayerPickerModel.inviteRow(query: "Anna", rows: []) == nil)
    }

    @Test func phoneHelpersGateOnShapeAndLength() {
        #expect(PlayerPickerModel.digits("(510) 555-0199") == "5105550199")
        #expect(PlayerPickerModel.isPhoneShaped("510 555-0199"))
        #expect(!PlayerPickerModel.isPhoneShaped("Anna"))
        #expect(!PlayerPickerModel.isPhoneShaped(""))
        #expect(PlayerPickerModel.phonePrefix("415") == "415")
        #expect(PlayerPickerModel.phonePrefix("41") == nil)
        #expect(PlayerPickerModel.inviteDigits("5105550199") == "5105550199")
        #expect(PlayerPickerModel.inviteDigits("510555019") == nil)
        #expect(PickedPlayer.formatInvitePhone("15105550199") == "(510) 555-0199")
    }

    @Test func emptyHintsDistinguishPhonePrefixFromName() {
        #expect(PlayerPickerModel.emptyHint(query: "") == PlayerPickerModel.emptyHint)
        #expect(PlayerPickerModel.emptyHint(query: "415") == PlayerPickerModel.keepTypingPhoneHint)
        #expect(PlayerPickerModel.emptyHint(query: "Anna") == PlayerPickerModel.noMatchNameHint)
    }

    @Test func searchResultInitCarriesStudentFlagAndPlayerKey() {
        let tagged = FindPlayerResult(userId: "u1", name: "Sam S", username: "sam", photoUrl: nil, role: "player", roleLabel: "Player", city: nil, ratingText: nil, target: nil, playerId: "p1", isStudent: true)
        let picked = PickedPlayer(result: tagged)
        #expect(picked.isStudent && picked.key == "player:p1" && picked.playerId == "p1")
        let plain = FindPlayerResult(userId: "u2", name: "Rae R", username: "rae", photoUrl: nil, role: "player", roleLabel: "Player", city: nil, ratingText: nil, target: nil)
        let other = PickedPlayer(result: plain)
        #expect(!other.isStudent && other.key == "user:u2" && other.playerId == nil)
    }

    @Test func searchResultDecodesPayloadsWithoutTheNewKeys() throws {
        let old = #"{"userId":"u9","name":"Kim K","username":"kim","role":"player","roleLabel":"Player"}"#
        let decoded = try VamoJSON.decoder().decode(FindPlayerResult.self, from: Data(old.utf8))
        #expect(decoded.playerId == nil && decoded.isStudent == nil)
        let tagged = #"{"userId":"u1","name":"Sam S","username":"sam","role":"player","roleLabel":"Player","playerId":"p1","isStudent":true}"#
        #expect(try VamoJSON.decoder().decode(FindPlayerResult.self, from: Data(tagged.utf8)).isStudent == true)
    }

    @Test func studentInitTagsAndDetailsContact() throws {
        let json = #"{"playerId":"p7","playerName":"Leo L","photoUrl":null,"junior":true,"age":12,"upcomingText":null,"contactName":"Dave D","contactUsername":"dave","contactUserId":"u7","ratingText":"NTRP 3.0","area":"Fremont","ntrp":3.5,"roleLabel":"Student","whoText":null,"status":"active","notes":null,"upcoming":0,"lastSessionAt":null,"nextSessionAt":null,"owedCents":0,"groups":[]}"#
        let client = try VamoJSON.decoder().decode(Client.self, from: Data(json.utf8))
        let picked = PickedPlayer(student: client)
        #expect(picked.isStudent && picked.key == "player:p7" && picked.playerId == "p7" && picked.userId == "u7")
        #expect(picked.subtitle == "Fremont · NTRP 3.5 · Student")
        let legacy = #"{"playerId":"p7","playerName":"Leo L","photoUrl":null,"junior":true,"age":12,"upcomingText":null,"contactName":"Dave D","contactUsername":"dave","contactUserId":"u7","ratingText":"NTRP 3.0","whoText":null,"status":"active","notes":null,"upcoming":0,"lastSessionAt":null,"nextSessionAt":null,"owedCents":0,"groups":[]}"#
        let oldClient = try VamoJSON.decoder().decode(Client.self, from: Data(legacy.utf8))
        #expect(PickedPlayer(student: oldClient).subtitle == nil)
    }

    @Test func subtitleJoinsAreaNtrpRoleSkippingBlanks() {
        #expect(PlayerPickerModel.personSubtitle(area: "Fremont", ntrp: 3.5, roleLabel: "Student") == "Fremont · NTRP 3.5 · Student")
        #expect(PlayerPickerModel.personSubtitle(area: nil, ntrp: 4.0, roleLabel: "Coach") == "NTRP 4 · Coach")
        #expect(PlayerPickerModel.personSubtitle(area: "", ntrp: nil, roleLabel: "  ") == nil)
        #expect(PlayerPickerModel.personSubtitle(area: nil, ntrp: nil, roleLabel: nil) == nil)
        #expect(PlayerPickerModel.personSubtitle(area: "Fremont", ntrp: nil, utr: 10.5, roleLabel: nil) == "Fremont · UTR 10.5")
        #expect(PlayerPickerModel.personSubtitle(area: nil, ntrp: nil, utr: 8.0, roleLabel: "Player") == "UTR 8 · Player")
    }

    @Test func searchResultInitUsesAreaNtrpRoleSubtitle() {
        let withData = FindPlayerResult(userId: "u3", name: "Al A", username: "al", photoUrl: nil, role: "player", roleLabel: "Player", city: nil, ratingText: nil, target: nil, area: "Fremont", ntrp: 3.5)
        #expect(PickedPlayer(result: withData).subtitle == "Fremont · NTRP 3.5 · Player")
    }

    @Test func newKeysDecodeOnPersonAndContactModels() throws {
        let person = try VamoJSON.decoder().decode(AdultGroupPerson.self, from: Data(#"{"userId":"u9","name":"Sam O","area":"Fremont","ntrp":"3.5","roleLabel":"Player"}"#.utf8))
        #expect(person.area == "Fremont" && person.ntrp == 3.5 && person.roleLabel == "Player")
        #expect(PickedPlayer(person: person).subtitle == "Fremont · NTRP 3.5 · Player")
        let contact = try VamoJSON.decoder().decode(ChatContact.self, from: Data(#"{"label":"Sam O","username":"sam","area":"Fremont","ntrp":4.0,"roleLabel":"Coach","target":{"kind":"adult","userId":"u9"}}"#.utf8))
        #expect(contact.area == "Fremont" && contact.ntrp == 4.0 && contact.roleLabel == "Coach")
        #expect(PlayerPickerModel.personSubtitle(area: contact.area, ntrp: contact.ntrp, roleLabel: contact.roleLabel) == "Fremont · NTRP 4 · Coach")
        let utrPerson = try VamoJSON.decoder().decode(AdultGroupPerson.self, from: Data(#"{"userId":"u10","name":"Sam O","area":"Fremont","utr":10.5}"#.utf8))
        #expect(utrPerson.utr == 10.5)
        #expect(PickedPlayer(person: utrPerson).subtitle == "Fremont · UTR 10.5")
        let student = try VamoJSON.decoder().decode(AdultGroupPerson.self, from: Data(#"{"userId":"u11","name":"Maya L","area":"Palo Alto","ntrp":3.5,"roleLabel":"Player","isStudent":true}"#.utf8))
        #expect(student.isStudent == true)
        #expect(PickedPlayer(person: student).isStudent == true)
        #expect(PickedPlayer(person: student).subtitle == "Palo Alto · NTRP 3.5 · Player")
        let found = try VamoJSON.decoder().decode(FoundPerson.self, from: Data(#"{"name":"Sam O","username":"sam","roleLabel":"Player","target":{"kind":"adult","userId":"u9"}}"#.utf8))
        #expect(found.area == nil && found.ntrp == nil && found.roleLabel == "Player")
    }
}

extension PlayerPickerTests {
    @Test func fieldChipsShowTwoPlusOverflow() {
        let solo = student("Solo S", contact: "Fremont")
        let chips = [student("Maya C", contact: "x"), student("Ken I", contact: "y"), student("Noah D", contact: "z")]
        #expect(PlayerPickerModel.fieldChips([]).show.isEmpty && PlayerPickerModel.fieldChips([]).overflow == 0)
        #expect(PlayerPickerModel.fieldChips([solo]).show.count == 1 && PlayerPickerModel.fieldChips([solo]).overflow == 0)
        let got = PlayerPickerModel.fieldChips(chips)
        #expect(got.show.count == 2 && got.overflow == 1)
        #expect(PlayerPickerModel.firstName("Maya Chen") == "Maya" && PlayerPickerModel.firstName("Ken") == "Ken")
    }

    @Test func sheetHeightGrowsWithRowsChipsAndAdd() {
        let single4 = PlayerPickerModel.sheetHeight(rowUnits: 4, chipsVisible: false, showAdd: false)
        let typed3 = PlayerPickerModel.sheetHeight(rowUnits: 3, chipsVisible: false, showAdd: false)
        let invite1 = PlayerPickerModel.sheetHeight(rowUnits: 1, chipsVisible: false, showAdd: false)
        let group4 = PlayerPickerModel.sheetHeight(rowUnits: 4, chipsVisible: true, showAdd: true)
        #expect(single4 > typed3 && typed3 > invite1 && group4 > single4)
        #expect(group4 <= 640 && PlayerPickerModel.sheetHeight(rowUnits: 40, chipsVisible: true, showAdd: true) <= 640)
    }
}

extension PlayerPickerTests {
    @Test func personInitKeysByUserIdWithoutStudentData() {
        let person = AdultGroupPerson(userId: "u9", name: "Sam O", username: "sam", photoUrl: nil)
        let picked = PickedPlayer(person: person)
        #expect(picked.key == "user:u9" && picked.userId == "u9" && picked.playerId == nil)
        #expect(picked.subtitle == nil && !picked.isStudent)
    }

    @Test func selectedRowMatchesAcrossDuplicateIdentitiesButNotDuplicateNames() {
        let localSam = PickedPlayer(key: "player:p1", playerId: "p1", userId: "u9", name: "Sam O", subtitle: nil, photoUrl: nil, isStudent: true)
        let serverSam = PickedPlayer(key: "user:u9", playerId: nil, userId: "u9", name: "Sam O", subtitle: nil, photoUrl: nil, isStudent: false)
        #expect(PlayerPickerModel.isSelectedRow(selectedRows: [localSam], row: localSam))
        #expect(PlayerPickerModel.isSelectedRow(selectedRows: [localSam], row: serverSam))
        #expect(PlayerPickerModel.isSelectedRow(selectedRows: [serverSam], row: localSam))
        #expect(!PlayerPickerModel.isSelectedRow(selectedRows: [], row: serverSam))
        let otherSam = PickedPlayer(key: "user:u10", playerId: nil, userId: "u10", name: "Sam O", subtitle: nil, photoUrl: nil, isStudent: false)
        #expect(!PlayerPickerModel.isSelectedRow(selectedRows: [localSam], row: otherSam))
        #expect(PlayerPickerModel.isSelectedRow(selectedRows: [otherSam], row: otherSam))
    }
}
