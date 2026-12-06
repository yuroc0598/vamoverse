import Foundation
import Testing
@testable import VamoKit

struct PlayerProfileAutosaveTests {
    private static func player(id: String = "p1", guardian: String? = nil, name: String = "Sam Lee", birthDate: String? = nil, gender: String? = nil,
                               ntrp: Double? = nil, utrSingles: Double? = nil, utrDoubles: Double? = nil, wtn: Double? = nil,
                               utrProfileId: String? = nil, tier: String? = nil) throws -> Player {
        var object: [String: Any] = ["id": id, "displayName": name]
        if let guardian { object["guardianUserId"] = guardian }
        if let birthDate { object["birthDate"] = birthDate }
        if let gender { object["gender"] = gender }
        if let ntrp { object["ntrp"] = ntrp }
        if let utrSingles { object["utrSingles"] = utrSingles }
        if let utrDoubles { object["utrDoubles"] = utrDoubles }
        if let wtn { object["wtn"] = wtn }
        if let utrProfileId { object["utrProfileId"] = utrProfileId }
        if let tier { object["tier"] = tier }
        return try JSONDecoder().decode(Player.self, from: JSONSerialization.data(withJSONObject: object))
    }

    private static func json(_ patch: PlayerProfilePatch) throws -> String {
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.sortedKeys]
        return String(decoding: try encoder.encode(patch), as: UTF8.self)
    }

    private static let rejected = APIError(code: "bad_request", message: "NTRP goes in steps of 0.5.", status: 400)
    private static let operational: [APIError] = [
        APIError(code: "network", message: "Can’t reach Vamoverse", status: 0),
        APIError(code: "unavailable", message: "Try again", status: 503),
        APIError(code: "internal", message: "Something went wrong", status: 500),
        APIError(code: "conflict", message: "Changed elsewhere", status: 409),
        APIError(code: "not_found", message: "Player not found.", status: 404),
        APIError(code: "forbidden", message: "No access", status: 403),
        APIError(code: "unauthorized", message: "Please sign in.", status: 401),
        APIError(code: "decoding", message: "Something went wrong", status: 0),
    ]

    private func make(_ player: Player? = nil, showsName: Bool = false) throws -> PlayerProfileAutosave {
        PlayerProfileAutosave(player: try player ?? Self.player(ntrp: 3.5), showsName: showsName)
    }

    @Test func theSparsePatchHasOnlyThePlayerIdAndTheEditedFieldWithAnExplicitNullForAClear() throws {
        let cases: [(PlayerProfileField, String, String)] = [
            (.ntrp, "3.5", #"{"ntrp":"3.5","playerId":"p1"}"#), (.ntrp, "  ", #"{"ntrp":null,"playerId":"p1"}"#), (.ntrp, " 4 ", #"{"ntrp":"4","playerId":"p1"}"#),
            (.ntrp, "3,5", #"{"ntrp":"3,5","playerId":"p1"}"#),
            (.utrSingles, "7.25", #"{"playerId":"p1","utrSingles":"7.25"}"#), (.utrSingles, "", #"{"playerId":"p1","utrSingles":null}"#),
            (.utrDoubles, "6", #"{"playerId":"p1","utrDoubles":"6"}"#), (.utrDoubles, "", #"{"playerId":"p1","utrDoubles":null}"#),
            (.wtn, "20.5", #"{"playerId":"p1","wtn":"20.5"}"#), (.wtn, "", #"{"playerId":"p1","wtn":null}"#),
            (.utrProfileId, " 12345 ", #"{"playerId":"p1","utrProfileId":"12345"}"#), (.utrProfileId, "   ", #"{"playerId":"p1","utrProfileId":null}"#),
            (.gender, "female", #"{"gender":"female","playerId":"p1"}"#), (.gender, "", #"{"gender":null,"playerId":"p1"}"#),
            (.tier, "intermediate", #"{"playerId":"p1","tier":"intermediate"}"#), (.tier, "", #"{"playerId":"p1","tier":null}"#),
            (.birthDate, "2015-01-02", #"{"birthDate":"2015-01-02","playerId":"p1"}"#),
            (.displayName, "  Sam Lee ", #"{"displayName":"  Sam Lee ","playerId":"p1"}"#), (.displayName, "", #"{"displayName":"","playerId":"p1"}"#),
        ]
        for (field, text, expected) in cases { #expect(try Self.json(PlayerProfilePatch(playerId: "p1", field: field, text: text)) == expected, "\(field) \(text)") }
        for field in PlayerProfileField.allCases {
            let object = try JSONSerialization.jsonObject(with: JSONEncoder().encode(PlayerProfilePatch(playerId: "p1", field: field, text: "x"))) as? [String: Any]
            #expect(object?.count == 2 && object?["playerId"] as? String == "p1", "\(field)")
        }
    }

    @Test func theCommandIsTheExistingPlayersUpdateAndTheOldFullInputIsNotUsedByTheModel() {
        #expect(Command<PlayerProfilePatch, Player>.playersPatch.name == "players.update")
        #expect(Command<UpdatePlayerInput, Player>.playersUpdate.name == "players.update")
    }

    @Test func aWriteCarriesOnlyTheRequestedFieldAndNeverAnotherUnsavedDraftOrACachedSibling() throws {
        var model = try make()
        var draft = model.committed
        draft.ntrp = "4"
        draft.utrSingles = "9"
        draft.wtn = "12"
        draft.gender = "male"
        model.request(.ntrp)
        let h1 = model.begin(draft: draft)
        let write = try #require(h1)
        #expect(write.field == .ntrp && write.sent == "4")
        #expect(try Self.json(write.patch) == #"{"ntrp":"4","playerId":"p1"}"#)
    }

    @Test func aBlurWithNoChangeMakesNoWriteAndAFieldBeingTypedIsNeverWrittenUntilItIsRequested() throws {
        var model = try make()
        var draft = model.committed
        model.request(.ntrp)
        let h2 = model.begin(draft: draft)
        #expect(h2 == nil && model.status == .idle && model.isIdle)
        draft.utrSingles = "7"
        let h3 = model.begin(draft: draft)
        #expect(h3 == nil)
        draft.ntrp = "3.5"
        model.request(.ntrp)
        let h4 = model.begin(draft: draft)
        #expect(h4 == nil)
        model.request(.utrSingles)
        let h5 = model.begin(draft: draft)
        #expect(h5?.field == .utrSingles)
    }

    @Test func onlyOneWriteIsInFlightAndRequestsQueueOnceInOrder() throws {
        var model = try make()
        var draft = model.committed
        draft.wtn = "20"
        draft.utrSingles = "7"
        draft.utrDoubles = "6"
        model.request(.wtn)
        model.request(.utrSingles)
        model.request(.wtn)
        model.request(.utrDoubles)
        #expect(model.queue == [.wtn, .utrSingles, .utrDoubles])
        let h6 = model.begin(draft: draft)
        let first = try #require(h6)
        #expect(first.field == .wtn && model.status == .saving && model.inFlight == .wtn)
        let h8 = model.begin(draft: draft)
        let h7 = model.begin(draft: draft)
        #expect(h8 == nil && h7 == nil)
        let authoritative = { var values = model.committed; values.wtn = "20"; return values }()
        _ = model.succeeded(first, authoritative: authoritative, current: draft)
        let h9 = model.begin(draft: draft)
        #expect(h9?.field == .utrSingles)
        #expect(model.queue == [.utrDoubles])
    }

    @Test func aSuccessAdoptsTheServersCanonicalValuesAndNormalizesOnlyTheUntouchedField() throws {
        var model = try make()
        var draft = model.committed
        draft.ntrp = "4.0"
        draft.utrSingles = "7"
        model.request(.ntrp)
        let h10 = model.begin(draft: draft)
        let write = try #require(h10)
        var server = model.committed
        server.ntrp = "4"
        let update = model.succeeded(write, authoritative: server, current: draft)
        #expect(update == PlayerProfileAutosave.FieldUpdate(field: .ntrp, value: "4"))
        #expect(model.committed.ntrp == "4" && model.status == .saved && model.inFlight == nil)
        #expect(draft.utrSingles == "7" && model.committed.utrSingles == "")
    }

    @Test func aSuccessNeverOverwritesANewerDraftOfTheSameFieldAndThatDraftIsWrittenNext() throws {
        var model = try make()
        var draft = model.committed
        draft.ntrp = "4"
        model.request(.ntrp)
        let h11 = model.begin(draft: draft)
        let write = try #require(h11)
        draft.ntrp = "4.5"
        model.request(.ntrp)
        var server = model.committed
        server.ntrp = "4"
        let h12 = model.succeeded(write, authoritative: server, current: draft)
        #expect(h12 == nil)
        #expect(model.committed.ntrp == "4")
        let h13 = model.begin(draft: draft)
        let next = try #require(h13)
        #expect(next.field == .ntrp && next.sent == "4.5")
        #expect(try Self.json(next.patch) == #"{"ntrp":"4.5","playerId":"p1"}"#)
    }

    @Test func anExplicitRejectionKeepsTheDraftEditableLeavesTheConfirmedValueAndNeverReplaysItself() throws {
        var model = try make()
        var draft = model.committed
        draft.ntrp = "3.7"
        model.request(.ntrp)
        let h14 = model.begin(draft: draft)
        let write = try #require(h14)
        let h15 = model.failed(write, error: Self.rejected, current: draft)
        #expect(h15 == nil)
        #expect(model.committed.ntrp == "3.5" && model.status == .failed("NTRP goes in steps of 0.5.") && model.inFlight == nil)
        let h16 = model.begin(draft: draft)
        #expect(h16 == nil && model.queue.isEmpty)
        model.edited()
        #expect(model.status == .idle)
        model.request(.ntrp)
        let h17 = model.begin(draft: draft)
        #expect(h17?.sent == "3.7")
    }

    @Test func removingTheLastRatingIsAnExplicitRejectionThatKeepsTheEmptyDraftAndTheConfirmedValue() throws {
        var model = try make()
        var draft = model.committed
        draft.ntrp = ""
        model.request(.ntrp)
        let h18 = model.begin(draft: draft)
        let write = try #require(h18)
        #expect(try Self.json(write.patch) == #"{"ntrp":null,"playerId":"p1"}"#)
        let refusal = APIError(code: "bad_request", message: "A player needs a rating or a level. Add another before removing this one.", status: 400)
        let h19 = model.failed(write, error: refusal, current: draft)
        #expect(h19 == nil)
        #expect(model.committed.ntrp == "3.5" && model.status == .failed(refusal.message) && draft.ntrp == "")
    }

    @Test func everyOperationalFailureRevertsTheFieldShowsTheMessageAndNeverReplaysAnAmbiguousWrite() throws {
        for error in Self.operational {
            var model = try make()
            var draft = model.committed
            draft.ntrp = "4"
            model.request(.ntrp)
            let h20 = model.begin(draft: draft)
            let write = try #require(h20)
            let update = model.failed(write, error: error, current: draft)
            #expect(update == PlayerProfileAutosave.FieldUpdate(field: .ntrp, value: "3.5"), "\(error.code)")
            #expect(model.status == .failed(error.message) && model.committed.ntrp == "3.5" && model.inFlight == nil, "\(error.code)")
            let h21 = model.begin(draft: draft)
            #expect(h21 == nil && model.queue.isEmpty, "\(error.code)")
        }
    }

    @Test func anOperationalFailureDoesNotRevertTextTheUserHasAlreadyEditedAgain() throws {
        var model = try make()
        var draft = model.committed
        draft.ntrp = "4"
        model.request(.ntrp)
        let h22 = model.begin(draft: draft)
        let write = try #require(h22)
        draft.ntrp = "4.5"
        let h23 = model.failed(write, error: Self.operational[0], current: draft)
        #expect(h23 == nil)
        #expect(model.status == .failed("Can’t reach Vamoverse"))
    }

    @Test func onlyABadRequestWith400IsAnExplicitRejection() {
        #expect(PlayerProfileAutosave.isRejection(Self.rejected))
        for error in Self.operational { #expect(!PlayerProfileAutosave.isRejection(error), "\(error.code)") }
        #expect(!PlayerProfileAutosave.isRejection(APIError(code: "bad_request", message: "x", status: 0)))
        #expect(!PlayerProfileAutosave.isRejection(APIError(code: "conflict", message: "x", status: 400)))
    }

    @Test func aReloadAdoptsServerValuesOnlyForCleanFieldsAndNeverResetsDirtyQueuedOrInFlightOnes() throws {
        var model = try make()
        var draft = model.committed
        draft.utrSingles = "8"
        draft.wtn = "21"
        draft.utrDoubles = "6"
        model.request(.wtn)
        let h24 = model.begin(draft: draft)
        let write = try #require(h24)
        model.request(.utrDoubles)
        #expect(write.field == .wtn)
        let reloaded = try Self.player(gender: "female", ntrp: 4, utrSingles: 7, utrDoubles: 5.5, wtn: 22)
        let updates = model.adopt(reloaded, current: draft)
        #expect(Set(updates.map(\.field)) == [.ntrp, .gender])
        #expect(updates.first { $0.field == .ntrp }?.value == "4" && updates.first { $0.field == .gender }?.value == "female")
        #expect(model.committed == PlayerProfileValues(player: reloaded))
        #expect(model.inFlight == .wtn && model.queue == [.utrDoubles])
    }

    @Test func editingClearsASavedOrFailedStatusButNotARunningSave() throws {
        var model = try make()
        var draft = model.committed
        draft.ntrp = "4"
        model.request(.ntrp)
        let h25 = model.begin(draft: draft)
        let write = try #require(h25)
        model.edited()
        #expect(model.status == .saving)
        var server = model.committed
        server.ntrp = "4"
        _ = model.succeeded(write, authoritative: server, current: draft)
        #expect(model.status == .saved)
        model.edited()
        #expect(model.status == .idle)
    }

    @Test func theNameIsOnlyWrittenWhenShownAndTheBirthDateOnlyForAJunior() throws {
        var adult = try make(try Self.player(name: "Sam"), showsName: false)
        var draft = adult.committed
        draft.displayName = "Samuel"
        draft.birthDate = "2000-01-01"
        adult.request(.displayName)
        adult.request(.birthDate)
        let h26 = adult.begin(draft: draft)
        #expect(h26 == nil)
        var named = try make(try Self.player(name: "Sam"), showsName: true)
        named.request(.displayName)
        let h27 = named.begin(draft: draft)
        let write = try #require(h27)
        #expect(try Self.json(write.patch) == #"{"displayName":"Samuel","playerId":"p1"}"#)
        var junior = try make(try Self.player(guardian: "u1", birthDate: "2015-01-02"), showsName: true)
        var juniorDraft = junior.committed
        juniorDraft.birthDate = "2015-02-03"
        junior.request(.birthDate)
        let h28 = junior.begin(draft: juniorDraft)
        #expect(try Self.json(try #require(h28).patch) == #"{"birthDate":"2015-02-03","playerId":"p1"}"#)
    }

    @Test func aFakeServerSerialSaveSequenceWritesEachFieldOnceKeepsSiblingsAndNeverReplaysARejectedWrite() throws {
        var server = try Self.player(ntrp: 3.5)
        var model = try make(server)
        var draft = model.committed
        var received: [String] = []
        func apply(_ patch: PlayerProfilePatch) -> APIError? {
            received.append(try! Self.json(patch))
            guard let value = patch.value else {
                if patch.field == .ntrp && server.utrSingles == nil { return APIError(code: "bad_request", message: "A player needs a rating or a level.", status: 400) }
                return nil
            }
            var object = (try? JSONSerialization.jsonObject(with: JSONEncoder().encode(server)) as? [String: Any]) ?? [:]
            switch patch.field {
            case .ntrp: if Double(value.replacingOccurrences(of: ",", with: ".")).map({ $0.truncatingRemainder(dividingBy: 0.5) != 0 }) ?? true { return Self.rejected }; object["ntrp"] = Double(value)
            case .utrSingles: object["utrSingles"] = Double(value)
            default: break
            }
            server = try! JSONDecoder().decode(Player.self, from: JSONSerialization.data(withJSONObject: object))
            return nil
        }
        func drain() {
            while let write = model.begin(draft: draft) {
                if let error = apply(write.patch) { _ = model.failed(write, error: error, current: draft) }
                else { _ = model.succeeded(write, authoritative: PlayerProfileValues(player: server), current: draft) }
            }
        }
        draft.ntrp = "3.7"; model.request(.ntrp); drain()
        #expect(model.status == .failed("NTRP goes in steps of 0.5.") && model.committed.ntrp == "3.5" && draft.ntrp == "3.7")
        draft.utrSingles = "7.5"; model.request(.utrSingles); drain()
        #expect(model.status == .saved && model.committed.utrSingles == "7.5" && model.committed.ntrp == "3.5")
        draft.ntrp = "4"; model.request(.ntrp); drain()
        #expect(model.committed.ntrp == "4" && model.committed.utrSingles == "7.5")
        drain()
        #expect(received == [#"{"ntrp":"3.7","playerId":"p1"}"#, #"{"playerId":"p1","utrSingles":"7.5"}"#, #"{"ntrp":"4","playerId":"p1"}"#])
    }
    @Test func aSecondOrStaleCompletionOfTheSameWriteIsIgnored() throws {
        var model = try make()
        var draft = model.committed
        draft.ntrp = "4"
        model.request(.ntrp)
        let began = model.begin(draft: draft)
        let write = try #require(began)
        var first = model.committed
        first.ntrp = "4"
        _ = model.succeeded(write, authoritative: first, current: draft)
        var stale = model.committed
        stale.ntrp = "7"
        let again = model.succeeded(write, authoritative: stale, current: draft)
        let failedAgain = model.failed(write, error: Self.operational[0], current: draft)
        #expect(again == nil && failedAgain == nil)
        #expect(model.committed.ntrp == "4" && model.status == .saved && model.inFlight == nil)
    }

    @Test func aReloadNeverTouchesAQueuedOrInFlightFieldEvenWhenItsTextWasRevertedToTheConfirmedValue() throws {
        var model = try make()
        var draft = model.committed
        draft.wtn = "20"
        draft.utrDoubles = "6"
        model.request(.wtn)
        model.request(.utrDoubles)
        let began = model.begin(draft: draft)
        #expect(began?.field == .wtn)
        draft.wtn = ""
        draft.utrDoubles = ""
        let reloaded = try Self.player(ntrp: 3.5, utrDoubles: 9, wtn: 30)
        let updates = model.adopt(reloaded, current: draft)
        #expect(model.inFlight == .wtn && model.queue == [.utrDoubles])
        #expect(!updates.contains { $0.field == .wtn } && !updates.contains { $0.field == .utrDoubles })
        #expect(model.committed == PlayerProfileValues(player: reloaded))
    }

    @Test func theValuesAreReadFromThePlayerFieldByFieldWithIntegerRatingsWrittenWithoutADecimal() throws {
        let player = try Self.player(guardian: "u9", name: "Kid Lee", birthDate: "2015-01-02", gender: "nonbinary", ntrp: 3, utrSingles: 7.25, utrDoubles: 6, wtn: 20.5,
                                     utrProfileId: "12345", tier: "intermediate")
        let values = PlayerProfileValues(player: player)
        #expect(values == PlayerProfileValues(displayName: "Kid Lee", birthDate: "2015-01-02", gender: "nonbinary", ntrp: "3", utrSingles: "7.25",
                                              utrDoubles: "6", wtn: "20.5", utrProfileId: "12345", tier: "intermediate"))
        #expect(PlayerProfileValues(player: try Self.player()) == PlayerProfileValues(displayName: "Sam Lee"))
        for field in PlayerProfileField.allCases { #expect(values[field] != "", "\(field)") }
        let model = PlayerProfileAutosave(player: player, showsName: true)
        #expect(model.isJunior && model.playerId == "p1" && model.showsName && model.committed == values && model.status == .idle && model.isIdle)
    }
    @Test func leavingThePageFlushesOnlyFieldsTheUserLeftUnsavedAndNeverReplaysARejectedValue() throws {
        var model = try make(try Self.player(ntrp: 3.5), showsName: true)
        var draft = model.committed
        #expect(model.unsaved(draft: draft).isEmpty)
        draft.utrSingles = "7"
        draft.wtn = "21"
        draft.displayName = "Samuel"
        #expect(model.unsaved(draft: draft) == [.displayName, .utrSingles, .wtn])
        model.request(.wtn)
        let began = model.begin(draft: draft)
        let write = try #require(began)
        _ = model.failed(write, error: Self.rejected, current: draft)
        #expect(model.unsaved(draft: draft) == [.displayName, .utrSingles])
        draft.wtn = "22"
        #expect(model.unsaved(draft: draft) == [.displayName, .utrSingles, .wtn])
        draft.wtn = "21"
        model.request(.wtn)
        let retried = model.begin(draft: draft)
        #expect(retried?.sent == "21" && model.rejected[.wtn] == nil)
    }

    @Test func leavingThePageNeverFlushesAnAdultsBirthDateOrAHiddenName() throws {
        let model = try make(try Self.player(name: "Sam"), showsName: false)
        var draft = model.committed
        draft.displayName = "Samuel"
        draft.birthDate = "2000-01-01"
        draft.gender = "male"
        #expect(model.unsaved(draft: draft) == [.gender])
        let junior = try make(try Self.player(guardian: "u1", birthDate: "2015-01-02"), showsName: false)
        var kid = junior.committed
        kid.birthDate = "2015-03-04"
        #expect(junior.unsaved(draft: kid) == [.birthDate])
    }

    @Test func aSuccessClearsARememberedRejectionForThatField() throws {
        var model = try make()
        var draft = model.committed
        draft.ntrp = "3.7"
        model.request(.ntrp)
        let first = model.begin(draft: draft)
        let rejectedWrite = try #require(first)
        _ = model.failed(rejectedWrite, error: Self.rejected, current: draft)
        #expect(model.rejected[.ntrp] == "3.7")
        draft.ntrp = "4"
        model.request(.ntrp)
        let second = model.begin(draft: draft)
        let write = try #require(second)
        var server = model.committed
        server.ntrp = "4"
        _ = model.succeeded(write, authoritative: server, current: draft)
        #expect(model.rejected.isEmpty)
    }
}
