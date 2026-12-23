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

    static let scope = PlayerProfileScope(userId: "u1", playerId: "p1", signInGeneration: 1)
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
        PlayerProfileAutosave(player: try player ?? Self.player(ntrp: 3.5), showsName: showsName, scope: Self.scope)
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
        #expect(Call<PlayerProfilePatch, Player>.updatePlayer.operation.name == "updatePlayer")
        #expect(Call<UpdatePlayerInput, Player>.updatePlayer.operation.name == "updatePlayer")
    }

    @Test func aWriteCarriesOnlyTheRequestedFieldAndNeverAnotherUnsavedDraftOrACachedSibling() throws {
        var model = try make()
        var draft = model.committed
        draft.ntrp = "4"
        draft.utrSingles = "9"
        draft.wtn = "12"
        draft.gender = "male"
        model.request(.ntrp, current: Self.scope)
        let h1 = model.begin(draft: draft, current: Self.scope)
        let write = try #require(h1)
        #expect(write.field == .ntrp && write.sent == "4")
        #expect(try Self.json(write.patch) == #"{"ntrp":"4","playerId":"p1"}"#)
    }

    @Test func aBlurWithNoChangeMakesNoWriteAndAFieldBeingTypedIsNeverWrittenUntilItIsRequested() throws {
        var model = try make()
        var draft = model.committed
        model.request(.ntrp, current: Self.scope)
        let h2 = model.begin(draft: draft, current: Self.scope)
        #expect(h2 == nil && model.status == .idle && model.isIdle)
        draft.utrSingles = "7"
        let h3 = model.begin(draft: draft, current: Self.scope)
        #expect(h3 == nil)
        draft.ntrp = "3.5"
        model.request(.ntrp, current: Self.scope)
        let h4 = model.begin(draft: draft, current: Self.scope)
        #expect(h4 == nil)
        model.request(.utrSingles, current: Self.scope)
        let h5 = model.begin(draft: draft, current: Self.scope)
        #expect(h5?.field == .utrSingles)
    }

    @Test func onlyOneWriteIsInFlightAndRequestsQueueOnceInOrder() throws {
        var model = try make()
        var draft = model.committed
        draft.wtn = "20"
        draft.utrSingles = "7"
        draft.utrDoubles = "6"
        model.request(.wtn, current: Self.scope)
        model.request(.utrSingles, current: Self.scope)
        model.request(.wtn, current: Self.scope)
        model.request(.utrDoubles, current: Self.scope)
        #expect(model.queue == [.wtn, .utrSingles, .utrDoubles])
        let h6 = model.begin(draft: draft, current: Self.scope)
        let first = try #require(h6)
        #expect(first.field == .wtn && model.status == .saving && model.inFlight == .wtn)
        let h8 = model.begin(draft: draft, current: Self.scope)
        let h7 = model.begin(draft: draft, current: Self.scope)
        #expect(h8 == nil && h7 == nil)
        let authoritative = { var values = model.committed; values.wtn = "20"; return values }()
        _ = model.succeeded(first, authoritative: authoritative, current: draft, scope: Self.scope)
        let h9 = model.begin(draft: draft, current: Self.scope)
        #expect(h9?.field == .utrSingles)
        #expect(model.queue == [.utrDoubles])
    }

    @Test func aSuccessAdoptsTheServersCanonicalValuesAndNormalizesOnlyTheUntouchedField() throws {
        var model = try make()
        var draft = model.committed
        draft.ntrp = "4.0"
        draft.utrSingles = "7"
        model.request(.ntrp, current: Self.scope)
        let h10 = model.begin(draft: draft, current: Self.scope)
        let write = try #require(h10)
        var server = model.committed
        server.ntrp = "4"
        let update = model.succeeded(write, authoritative: server, current: draft, scope: Self.scope)
        #expect(update == PlayerProfileAutosave.FieldUpdate(field: .ntrp, value: "4"))
        #expect(model.committed.ntrp == "4" && model.status == .saved && model.inFlight == nil)
        #expect(draft.utrSingles == "7" && model.committed.utrSingles == "")
    }

    @Test func aSuccessNeverOverwritesANewerDraftOfTheSameFieldAndThatDraftIsWrittenNext() throws {
        var model = try make()
        var draft = model.committed
        draft.ntrp = "4"
        model.request(.ntrp, current: Self.scope)
        let h11 = model.begin(draft: draft, current: Self.scope)
        let write = try #require(h11)
        draft.ntrp = "4.5"
        model.request(.ntrp, current: Self.scope)
        var server = model.committed
        server.ntrp = "4"
        let h12 = model.succeeded(write, authoritative: server, current: draft, scope: Self.scope)
        #expect(h12 == nil)
        #expect(model.committed.ntrp == "4")
        let h13 = model.begin(draft: draft, current: Self.scope)
        let next = try #require(h13)
        #expect(next.field == .ntrp && next.sent == "4.5")
        #expect(try Self.json(next.patch) == #"{"ntrp":"4.5","playerId":"p1"}"#)
    }

    @Test func anExplicitRejectionKeepsTheDraftEditableLeavesTheConfirmedValueAndNeverReplaysItself() throws {
        var model = try make()
        var draft = model.committed
        draft.ntrp = "3.7"
        model.request(.ntrp, current: Self.scope)
        let h14 = model.begin(draft: draft, current: Self.scope)
        let write = try #require(h14)
        let h15 = model.failed(write, error: Self.rejected, current: draft, scope: Self.scope)
        #expect(h15 == .kept)
        #expect(model.committed.ntrp == "3.5" && model.status == .failed("NTRP goes in steps of 0.5.") && model.inFlight == nil)
        let h16 = model.begin(draft: draft, current: Self.scope)
        #expect(h16 == nil && model.queue.isEmpty)
        model.edited()
        #expect(model.status == .idle)
        model.request(.ntrp, current: Self.scope)
        let h17 = model.begin(draft: draft, current: Self.scope)
        #expect(h17?.sent == "3.7")
    }

    @Test func removingTheLastRatingIsAnExplicitRejectionThatKeepsTheEmptyDraftAndTheConfirmedValue() throws {
        var model = try make()
        var draft = model.committed
        draft.ntrp = ""
        model.request(.ntrp, current: Self.scope)
        let h18 = model.begin(draft: draft, current: Self.scope)
        let write = try #require(h18)
        #expect(try Self.json(write.patch) == #"{"ntrp":null,"playerId":"p1"}"#)
        let refusal = APIError(code: "bad_request", message: "A player needs a rating or a level. Add another before removing this one.", status: 400)
        let h19 = model.failed(write, error: refusal, current: draft, scope: Self.scope)
        #expect(h19 == .kept)
        #expect(model.committed.ntrp == "3.5" && model.status == .failed(refusal.message) && draft.ntrp == "")
    }

    private static let definite = operational.filter { !$0.mayHaveCommitted }
    private static let uncertain = operational.filter { $0.mayHaveCommitted }

    @Test func everyFailureThatCannotHaveCommittedRevertsTheFieldShowsTheMessageAndNeverReplays() throws {
        #expect(Self.definite.map(\.code).sorted() == ["conflict", "forbidden", "not_found", "unauthorized"])
        for error in Self.definite {
            var model = try make()
            var draft = model.committed
            draft.ntrp = "4"
            model.request(.ntrp, current: Self.scope)
            let h20 = model.begin(draft: draft, current: Self.scope)
            let write = try #require(h20)
            let outcome = model.failed(write, error: error, current: draft, scope: Self.scope)
            #expect(outcome == .reverted(PlayerProfileAutosave.FieldUpdate(field: .ntrp, value: "3.5")), "\(error.code)")
            #expect(model.status == .failed(error.message) && model.committed.ntrp == "3.5" && model.inFlight == nil && model.reconciling == nil, "\(error.code)")
            let h21 = model.begin(draft: draft, current: Self.scope)
            #expect(h21 == nil && model.queue.isEmpty, "\(error.code)")
        }
    }

    @Test func everyFailureThatMayHaveCommittedAsksForOneReadAndNeverReplaysTheWrite() throws {
        #expect(Self.uncertain.map(\.code).sorted() == ["decoding", "internal", "network", "unavailable"])
        for error in Self.uncertain {
            var model = try make()
            var draft = model.committed
            draft.ntrp = "4"
            model.request(.ntrp, current: Self.scope)
            let h24 = model.begin(draft: draft, current: Self.scope)
            let write = try #require(h24)
            let outcome = model.failed(write, error: error, current: draft, scope: Self.scope)
            #expect(outcome == .reconcile, "\(error.code)")
            #expect(model.inFlight == .ntrp && model.reconciling == write && model.committed.ntrp == "3.5" && model.status == .saving, "\(error.code)")
            model.request(.ntrp, current: Self.scope)
            let h25 = model.begin(draft: draft, current: Self.scope)
            #expect(h25 == nil, "\(error.code)")
        }
    }

    @Test func aDefiniteFailureDoesNotRevertTextTheUserHasAlreadyEditedAgain() throws {
        var model = try make()
        var draft = model.committed
        draft.ntrp = "4"
        model.request(.ntrp, current: Self.scope)
        let h22 = model.begin(draft: draft, current: Self.scope)
        let write = try #require(h22)
        draft.ntrp = "4.5"
        let h23 = model.failed(write, error: Self.definite[0], current: draft, scope: Self.scope)
        #expect(h23 == .reverted(nil))
        #expect(model.status == .failed(Self.definite[0].message))
    }

    @Test func onlyAnInvalidInputIsAnExplicitRejection() {
        #expect(PlayerProfileAutosave.isRejection(Self.rejected))
        #expect(PlayerProfileAutosave.isRejection(APIError(code: "invalid_input", message: "x", status: 422)))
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
        model.request(.wtn, current: Self.scope)
        let h24 = model.begin(draft: draft, current: Self.scope)
        let write = try #require(h24)
        model.request(.utrDoubles, current: Self.scope)
        #expect(write.field == .wtn)
        let reloaded = try Self.player(gender: "female", ntrp: 4, utrSingles: 7, utrDoubles: 5.5, wtn: 22)
        let updates = model.adopt(reloaded, current: draft, scope: Self.scope)
        #expect(Set(updates.map(\.field)) == [.ntrp, .gender])
        #expect(updates.first { $0.field == .ntrp }?.value == "4" && updates.first { $0.field == .gender }?.value == "female")
        #expect(model.committed == PlayerProfileValues(player: reloaded))
        #expect(model.inFlight == .wtn && model.queue == [.utrDoubles])
    }

    @Test func editingClearsASavedOrFailedStatusButNotARunningSave() throws {
        var model = try make()
        var draft = model.committed
        draft.ntrp = "4"
        model.request(.ntrp, current: Self.scope)
        let h25 = model.begin(draft: draft, current: Self.scope)
        let write = try #require(h25)
        model.edited()
        #expect(model.status == .saving)
        var server = model.committed
        server.ntrp = "4"
        _ = model.succeeded(write, authoritative: server, current: draft, scope: Self.scope)
        #expect(model.status == .saved)
        model.edited()
        #expect(model.status == .idle)
    }

    @Test func theNameIsOnlyWrittenWhenShownAndTheBirthDateOnlyForAJunior() throws {
        var adult = try make(try Self.player(name: "Sam"), showsName: false)
        var draft = adult.committed
        draft.displayName = "Samuel"
        draft.birthDate = "2000-01-01"
        adult.request(.displayName, current: Self.scope)
        adult.request(.birthDate, current: Self.scope)
        let h26 = adult.begin(draft: draft, current: Self.scope)
        #expect(h26 == nil)
        var named = try make(try Self.player(name: "Sam"), showsName: true)
        named.request(.displayName, current: Self.scope)
        let h27 = named.begin(draft: draft, current: Self.scope)
        let write = try #require(h27)
        #expect(try Self.json(write.patch) == #"{"displayName":"Samuel","playerId":"p1"}"#)
        var junior = try make(try Self.player(guardian: "u1", birthDate: "2015-01-02"), showsName: true)
        var juniorDraft = junior.committed
        juniorDraft.birthDate = "2015-02-03"
        junior.request(.birthDate, current: Self.scope)
        let h28 = junior.begin(draft: juniorDraft, current: Self.scope)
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
            while let write = model.begin(draft: draft, current: Self.scope) {
                if let error = apply(write.patch) { _ = model.failed(write, error: error, current: draft, scope: Self.scope) }
                else { _ = model.succeeded(write, authoritative: PlayerProfileValues(player: server), current: draft, scope: Self.scope) }
            }
        }
        draft.ntrp = "3.7"; model.request(.ntrp, current: Self.scope); drain()
        #expect(model.status == .failed("NTRP goes in steps of 0.5.") && model.committed.ntrp == "3.5" && draft.ntrp == "3.7")
        draft.utrSingles = "7.5"; model.request(.utrSingles, current: Self.scope); drain()
        #expect(model.status == .saved && model.committed.utrSingles == "7.5" && model.committed.ntrp == "3.5")
        draft.ntrp = "4"; model.request(.ntrp, current: Self.scope); drain()
        #expect(model.committed.ntrp == "4" && model.committed.utrSingles == "7.5")
        drain()
        #expect(received == [#"{"ntrp":"3.7","playerId":"p1"}"#, #"{"playerId":"p1","utrSingles":"7.5"}"#, #"{"ntrp":"4","playerId":"p1"}"#])
    }
    @Test func aSecondOrStaleCompletionOfTheSameWriteIsIgnored() throws {
        var model = try make()
        var draft = model.committed
        draft.ntrp = "4"
        model.request(.ntrp, current: Self.scope)
        let began = model.begin(draft: draft, current: Self.scope)
        let write = try #require(began)
        var first = model.committed
        first.ntrp = "4"
        _ = model.succeeded(write, authoritative: first, current: draft, scope: Self.scope)
        var stale = model.committed
        stale.ntrp = "7"
        let again = model.succeeded(write, authoritative: stale, current: draft, scope: Self.scope)
        let failedAgain = model.failed(write, error: Self.uncertain[0], current: draft, scope: Self.scope)
        #expect(again == nil && failedAgain == .discarded)
        #expect(model.committed.ntrp == "4" && model.status == .saved && model.inFlight == nil)
    }

    @Test func aReloadNeverTouchesAQueuedOrInFlightFieldEvenWhenItsTextWasRevertedToTheConfirmedValue() throws {
        var model = try make()
        var draft = model.committed
        draft.wtn = "20"
        draft.utrDoubles = "6"
        model.request(.wtn, current: Self.scope)
        model.request(.utrDoubles, current: Self.scope)
        let began = model.begin(draft: draft, current: Self.scope)
        #expect(began?.field == .wtn)
        draft.wtn = ""
        draft.utrDoubles = ""
        let reloaded = try Self.player(ntrp: 3.5, utrDoubles: 9, wtn: 30)
        let updates = model.adopt(reloaded, current: draft, scope: Self.scope)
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
        let model = PlayerProfileAutosave(player: player, showsName: true, scope: Self.scope)
        #expect(model.isJunior && model.playerId == "p1" && model.showsName && model.committed == values && model.status == .idle && model.isIdle)
    }
    @Test func leavingThePageFlushesOnlyFieldsTheUserLeftUnsavedAndNeverReplaysARejectedValue() throws {
        var model = try make(try Self.player(ntrp: 3.5), showsName: true)
        var draft = model.committed
        #expect(model.unsaved(draft: draft, scope: Self.scope).isEmpty)
        draft.utrSingles = "7"
        draft.wtn = "21"
        draft.displayName = "Samuel"
        #expect(model.unsaved(draft: draft, scope: Self.scope) == [.displayName, .utrSingles, .wtn])
        model.request(.wtn, current: Self.scope)
        let began = model.begin(draft: draft, current: Self.scope)
        let write = try #require(began)
        _ = model.failed(write, error: Self.rejected, current: draft, scope: Self.scope)
        #expect(model.unsaved(draft: draft, scope: Self.scope) == [.displayName, .utrSingles])
        draft.wtn = "22"
        #expect(model.unsaved(draft: draft, scope: Self.scope) == [.displayName, .utrSingles, .wtn])
        draft.wtn = "21"
        model.request(.wtn, current: Self.scope)
        let retried = model.begin(draft: draft, current: Self.scope)
        #expect(retried?.sent == "21" && model.rejected[.wtn] == nil)
    }

    @Test func leavingThePageNeverFlushesAnAdultsBirthDateOrAHiddenName() throws {
        let model = try make(try Self.player(name: "Sam"), showsName: false)
        var draft = model.committed
        draft.displayName = "Samuel"
        draft.birthDate = "2000-01-01"
        draft.gender = "male"
        #expect(model.unsaved(draft: draft, scope: Self.scope) == [.gender])
        let junior = try make(try Self.player(guardian: "u1", birthDate: "2015-01-02"), showsName: false)
        var kid = junior.committed
        kid.birthDate = "2015-03-04"
        #expect(junior.unsaved(draft: kid, scope: Self.scope) == [.birthDate])
    }

    @Test func aSuccessClearsARememberedRejectionForThatField() throws {
        var model = try make()
        var draft = model.committed
        draft.ntrp = "3.7"
        model.request(.ntrp, current: Self.scope)
        let first = model.begin(draft: draft, current: Self.scope)
        let rejectedWrite = try #require(first)
        _ = model.failed(rejectedWrite, error: Self.rejected, current: draft, scope: Self.scope)
        #expect(model.rejected[.ntrp] == "3.7")
        draft.ntrp = "4"
        model.request(.ntrp, current: Self.scope)
        let second = model.begin(draft: draft, current: Self.scope)
        let write = try #require(second)
        var server = model.committed
        server.ntrp = "4"
        _ = model.succeeded(write, authoritative: server, current: draft, scope: Self.scope)
        #expect(model.rejected.isEmpty)
    }
    @Test func aScopeAcceptsOnlyTheSameConfirmedUserPlayerAndSignInGeneration() {
        let base = Self.scope
        #expect(base.accepts(base))
        #expect(!base.accepts(PlayerProfileScope(userId: "u2", playerId: "p1", signInGeneration: 1)))
        #expect(!base.accepts(PlayerProfileScope(userId: "u1", playerId: "p2", signInGeneration: 1)))
        #expect(!base.accepts(PlayerProfileScope(userId: "u1", playerId: "p1", signInGeneration: 2)))
        #expect(!base.accepts(PlayerProfileScope(userId: nil, playerId: "p1", signInGeneration: 1)))
        #expect(!base.accepts(base, cancelled: true))
        let signedOut = PlayerProfileScope(userId: nil, playerId: "p1", signInGeneration: 1)
        #expect(!signedOut.accepts(signedOut))
        #expect(PlayerProfileScope.live(userId: "u1", playerId: "p1", signInGeneration: 3, confirmedGeneration: 3) == PlayerProfileScope(userId: "u1", playerId: "p1", signInGeneration: 3))
        #expect(PlayerProfileScope.live(userId: "u1", playerId: "p1", signInGeneration: 3, confirmedGeneration: 2) == PlayerProfileScope(userId: nil, playerId: "p1", signInGeneration: 3))
        #expect(!PlayerProfileScope.live(userId: "u1", playerId: "p1", signInGeneration: 3, confirmedGeneration: 2).accepts(PlayerProfileScope.live(userId: "u1", playerId: "p1", signInGeneration: 3, confirmedGeneration: 2)))
    }

    private static let elsewhere: [PlayerProfileScope] = [
        PlayerProfileScope(userId: "u2", playerId: "p1", signInGeneration: 1), PlayerProfileScope(userId: "u1", playerId: "p1", signInGeneration: 2),
        PlayerProfileScope(userId: nil, playerId: "p1", signInGeneration: 1), PlayerProfileScope(userId: "u1", playerId: "p9", signInGeneration: 1),
    ]

    private func inFlightModel() throws -> (PlayerProfileAutosave, PlayerProfileValues, PlayerProfileAutosave.Write) {
        var model = try make()
        var draft = model.committed
        draft.ntrp = "4"
        draft.wtn = "21"
        model.request(.ntrp, current: Self.scope)
        model.request(.wtn, current: Self.scope)
        let began = model.begin(draft: draft, current: Self.scope)
        return (model, draft, try #require(began))
    }

    @Test func aChangedScopeDiscardsTheQueueAndEveryLaterRequestAndNeverComesBack() throws {
        for other in Self.elsewhere {
            var (model, draft, _) = try inFlightModel()
            #expect(model.queue == [.wtn])
            model.request(.utrSingles, current: other)
            #expect(model.isStale && model.queue.isEmpty && model.inFlight == nil && model.status == .idle)
            model.request(.utrSingles, current: Self.scope)
            let began = model.begin(draft: draft, current: Self.scope)
            #expect(began == nil && model.queue.isEmpty && model.isStale)
            draft.utrSingles = "7"
            #expect(model.unsaved(draft: draft, scope: Self.scope).isEmpty)
        }
    }

    @Test func aScopeChangeAtBeginOrBetweenWritesSendsNothing() throws {
        for other in Self.elsewhere {
            var model = try make()
            var draft = model.committed
            draft.ntrp = "4"
            model.request(.ntrp, current: Self.scope)
            let began = model.begin(draft: draft, current: other)
            #expect(began == nil && model.isStale && model.queue.isEmpty && model.inFlight == nil)
        }
    }

    @Test func aCompletionOrErrorThatArrivesInAnotherScopeIsDiscardedWithoutTouchingTheConfirmedValuesOrTheStatus() throws {
        for other in Self.elsewhere {
            var (model, draft, write) = try inFlightModel()
            var server = model.committed
            server.ntrp = "4"
            let update = model.succeeded(write, authoritative: server, current: draft, scope: other)
            #expect(update == nil && model.committed.ntrp == "3.5" && model.isStale && model.status == .idle && model.inFlight == nil)
        }
        for other in Self.elsewhere {
            var (model, draft, write) = try inFlightModel()
            let outcome = model.failed(write, error: Self.definite[0], current: draft, scope: other)
            #expect(outcome == .discarded && model.committed.ntrp == "3.5" && model.isStale && model.status == .idle && model.reconciling == nil)
        }
        for other in Self.elsewhere {
            var (model, draft, write) = try inFlightModel()
            let outcome = model.failed(write, error: Self.uncertain[0], current: draft, scope: other)
            #expect(outcome == .discarded && model.isStale && model.reconciling == nil)
        }
        for other in Self.elsewhere {
            var (model, draft, write) = try inFlightModel()
            model.notSent(write, scope: other)
            let again = model.begin(draft: draft, current: Self.scope)
            #expect(model.isStale && again == nil)
        }
    }

    @Test func aReconcileReadThatArrivesInAnotherScopeIsDiscarded() throws {
        for other in Self.elsewhere {
            var (model, draft, write) = try inFlightModel()
            let first = model.failed(write, error: Self.uncertain[0], current: draft, scope: Self.scope)
            #expect(first == .reconcile)
            var server = model.committed
            server.ntrp = "4"
            let outcome = model.reconciled(write, authoritative: server, current: draft, scope: other)
            #expect(outcome == PlayerProfileAutosave.Reconciliation(update: nil, landed: nil) && model.committed.ntrp == "3.5" && model.isStale && model.status == .idle)
        }
    }

    @Test func aReloadFromAnotherScopeNeverUpdatesTheFormAndTheModelStaysStale() throws {
        for other in Self.elsewhere {
            var model = try make()
            let reloaded = try Self.player(ntrp: 5, wtn: 30)
            let updates = model.adopt(reloaded, current: model.committed, scope: other)
            #expect(updates.isEmpty && model.committed.ntrp == "3.5" && model.isStale)
        }
    }

    @Test func scopeChangedToRetiresOnlyWhenTheScopeActuallyChanged() throws {
        var same = try make()
        same.scopeChanged(to: Self.scope)
        #expect(!same.isStale)
        for other in Self.elsewhere {
            var model = try make()
            model.scopeChanged(to: other)
            #expect(model.isStale)
        }
    }

    @Test func anUncertainWriteThatTheReadShowsLandedIsSavedAndNormalizedWithoutAReplay() throws {
        var (model, draft, write) = try inFlightModel()
        draft.ntrp = "4.0"
        let outcome = model.failed(write, error: Self.uncertain[0], current: draft, scope: Self.scope)
        #expect(outcome == .reconcile)
        var server = model.committed
        server.ntrp = "4"
        let result = model.reconciled(write, authoritative: server, current: draft, scope: Self.scope)
        #expect(result.landed == true && model.status == .saved && model.committed.ntrp == "4" && model.inFlight == nil && model.reconciling == nil)
        let began = model.begin(draft: draft, current: Self.scope)
        #expect(began?.field == .wtn)
    }

    @Test func anUncertainWriteThatTheReadShowsDidNotLandRevertsTheUneditedFieldAndSaysSo() throws {
        var (model, draft, write) = try inFlightModel()
        let outcome = model.failed(write, error: Self.uncertain[1], current: draft, scope: Self.scope)
        #expect(outcome == .reconcile)
        let server = model.committed
        let result = model.reconciled(write, authoritative: server, current: draft, scope: Self.scope)
        #expect(result == PlayerProfileAutosave.Reconciliation(update: PlayerProfileAutosave.FieldUpdate(field: .ntrp, value: "3.5"), landed: false))
        #expect(model.status == .failed(PlayerProfileAutosave.notAppliedMessage) && model.committed.ntrp == "3.5")
        var edited = draft
        edited.ntrp = "4.5"
        var other = try make()
        other.request(.ntrp, current: Self.scope)
        let began = other.begin(draft: edited, current: Self.scope)
        let sent = try #require(began)
        _ = other.failed(sent, error: Self.uncertain[2], current: edited, scope: Self.scope)
        edited.ntrp = "5"
        let kept = other.reconciled(sent, authoritative: other.committed, current: edited, scope: Self.scope)
        #expect(kept.update == nil && kept.landed == false)
    }

    @Test func anUncertainWriteWhoseReadFailsIsUnconfirmedAndHeldNeverReplayedAndNotFlushed() throws {
        var (model, draft, write) = try inFlightModel()
        let outcome = model.failed(write, error: Self.uncertain[0], current: draft, scope: Self.scope)
        #expect(outcome == .reconcile)
        let result = model.reconciled(write, authoritative: nil, current: draft, scope: Self.scope)
        #expect(result == PlayerProfileAutosave.Reconciliation(update: nil, landed: nil))
        #expect(model.status == .failed(PlayerProfileAutosave.unconfirmedMessage) && model.committed.ntrp == "3.5" && model.inFlight == nil && model.rejected[.ntrp] == "4")
        #expect(!model.unsaved(draft: draft, scope: Self.scope).contains(.ntrp) && model.unsaved(draft: draft, scope: Self.scope).contains(.wtn))
        draft.ntrp = "4.5"
        #expect(model.unsaved(draft: draft, scope: Self.scope).contains(.ntrp))
    }

    @Test func aReconciliationForAnotherWriteOrWithoutAFailureChangesNothing() throws {
        var (model, draft, write) = try inFlightModel()
        let early = model.reconciled(write, authoritative: model.committed, current: draft, scope: Self.scope)
        #expect(early == PlayerProfileAutosave.Reconciliation(update: nil, landed: nil) && model.inFlight == .ntrp && model.status == .saving)
        let outcome = model.failed(write, error: Self.uncertain[0], current: draft, scope: Self.scope)
        #expect(outcome == .reconcile)
        let other = PlayerProfileAutosave.Write(field: .wtn, sent: "21", patch: PlayerProfilePatch(playerId: "p1", field: .wtn, text: "21"))
        let wrong = model.reconciled(other, authoritative: model.committed, current: draft, scope: Self.scope)
        #expect(wrong == PlayerProfileAutosave.Reconciliation(update: nil, landed: nil) && model.inFlight == .ntrp && model.reconciling == write)
    }

    @Test func aWriteThatWasNeverSentLeavesTheFieldDirtyButIdleAndNotQueued() throws {
        var (model, draft, write) = try inFlightModel()
        model.notSent(write, scope: Self.scope)
        #expect(model.inFlight == nil && model.status == .idle && model.queue == [.wtn] && model.committed.ntrp == "3.5")
        #expect(model.unsaved(draft: draft, scope: Self.scope).contains(.ntrp))
        let next = model.begin(draft: draft, current: Self.scope)
        #expect(next?.field == .wtn)
    }

    @Test func aLandedCheckComparesNumbersSemanticallyAndTextExactlyAfterTrimming() throws {
        let cases: [(PlayerProfileField, String, String, Bool)] = [
            (.ntrp, "3,5", "3.5", true), (.ntrp, " 4.0 ", "4", true), (.ntrp, "4.5", "4", false), (.ntrp, "", "", true), (.ntrp, "", "3.5", false), (.ntrp, "x", "3.5", false),
            (.wtn, "20.50", "20.5", true), (.utrSingles, "7", "7.25", false),
            (.gender, "female", "female", true), (.gender, "", "", true), (.gender, "male", "female", false),
            (.tier, "", "", true), (.tier, "intermediate", "intermediate", true), (.tier, "intermediate", "", false),
            (.utrProfileId, " 123 ", "123", true), (.utrProfileId, "123", "124", false),
            (.displayName, "Sam ", "Sam", true), (.displayName, "Sam", "Samuel", false), (.birthDate, "2015-01-02", "2015-01-02", true),
        ]
        for (field, sent, server, landed) in cases {
            var model = try make(try Self.player(guardian: "u1", birthDate: "2015-01-01", ntrp: 3.5), showsName: true)
            var draft = model.committed
            draft[field] = sent.isEmpty && model.committed[field].isEmpty ? "changed" : sent
            let target = draft[field]
            model.request(field, current: Self.scope)
            let began = model.begin(draft: draft, current: Self.scope)
            let write = try #require(began)
            _ = model.failed(write, error: Self.uncertain[0], current: draft, scope: Self.scope)
            var values = model.committed
            values[field] = server
            let result = model.reconciled(write, authoritative: values, current: draft, scope: Self.scope)
            #expect(result.landed == (target == sent ? landed : false), "\(field) \(sent) \(server)")
        }
    }
}
