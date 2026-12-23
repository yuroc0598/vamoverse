import Foundation
import Testing
@testable import VamoKit

struct SettingsPrivacyWireTests {
    private static func account(_ extra: String = "") -> String {
        """
        {"displayName":"Dave Kim","email":"dave@example.test","phone":"+14155550105","phoneText":"(415) 555-0105","notifyEmail":true,"notifySms":false,"notifyPush":true,"username":"davekim","findVisibility":"connections","city":null,"photoUrl":null\(extra)}
        """
    }

    private static func decode(_ json: String) throws -> AccountDetails {
        try VamoJSON.decoder().decode(AccountDetails.self, from: Data(json.utf8))
    }

    @Test func aConfirmedFalseDecodesAsFalseAndTrueAsTrueNeverAsAbsent() throws {
        #expect(try Self.decode(Self.account(",\"showNameInNewGroups\":false")).showNameInNewGroups == false)
        #expect(try Self.decode(Self.account(",\"showNameInNewGroups\":true")).showNameInNewGroups == true)
    }

    @Test func aMissingKeyFromAnOlderServerDecodesAsUnknownSoTheControlStaysHidden() throws {
        let details = try Self.decode(Self.account())
        #expect(details.showNameInNewGroups == nil)
        #expect(details.displayName == "Dave Kim" && details.findVisibility == .connections)
    }

    @Test func aNullValueIsTreatedAsUnknownAndNeverAsOff() throws {
        #expect(try Self.decode(Self.account(",\"showNameInNewGroups\":null")).showNameInNewGroups == nil)
    }

    @Test func replacingTheFindValueKeepsTheNewFieldAndEveryAccountFieldAndNeverInventsOne() throws {
        let base = try Self.decode(Self.account(",\"showNameInNewGroups\":false"))
        let find = base.replacing(findVisibility: FindVisibility.none)
        #expect(find.findVisibility == FindVisibility.none && find.showNameInNewGroups == false)
        #expect(find.displayName == base.displayName && find.email == base.email && find.phone == base.phone && find.phoneText == base.phoneText)
        #expect(find.notifyEmail == base.notifyEmail && find.notifySms == base.notifySms && find.notifyPush == base.notifyPush && find.username == base.username)
        #expect(find.city == base.city && find.photoUrl == base.photoUrl)
        let on = try Self.decode(Self.account(",\"showNameInNewGroups\":true")).replacing(findVisibility: .everyone)
        #expect(on.showNameInNewGroups == true)
        let unknown = try Self.decode(Self.account()).replacing(findVisibility: .everyone)
        #expect(unknown.showNameInNewGroups == nil, "changing the find row never invents a value for the new field")
    }

    private static func encoded(_ input: AccountPatchInput) throws -> [String: Any] {
        try #require(try JSONSerialization.jsonObject(with: JSONEncoder().encode(input)) as? [String: Any])
    }

    @Test func theNewKeyIsSentAloneAndOnlyWhenSet() throws {
        #expect(try Self.encoded(AccountPatchInput(showNameInNewGroups: true)) as NSDictionary == ["showNameInNewGroups": true] as NSDictionary)
        #expect(try Self.encoded(AccountPatchInput(showNameInNewGroups: false)) as NSDictionary == ["showNameInNewGroups": false] as NSDictionary)
        #expect(try Self.encoded(AccountPatchInput(findVisibility: FindVisibility.none)) as NSDictionary == ["findVisibility": "none"] as NSDictionary, "the find write is byte-for-byte what it was")
        #expect(try Self.encoded(AccountPatchInput(displayName: "Dave", username: "dave")) as NSDictionary == ["displayName": "Dave", "username": "dave"] as NSDictionary)
        #expect(try Self.encoded(AccountPatchInput()).isEmpty)
    }

    @Test func theCommandIsTheExistingAccountUpdate() {
        #expect(Call<AccountPatchInput, Ignored>.updateAccount.operation.name == "updateAccount")
    }
}
