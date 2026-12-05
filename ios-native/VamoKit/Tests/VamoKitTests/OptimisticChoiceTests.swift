import Foundation
import Testing
@testable import VamoKit

struct OptimisticChoiceTests {
    @Test func aFailedSaveRetainsTheLastConfirmedValue() throws {
        var choice = OptimisticChoice(confirmed: FindVisibility.everyone)
        let m1 = choice.begin(.none)
        let token = try #require(m1)
        #expect(choice.shown == .none && choice.isSaving)
        let m2 = choice.finish(token, success: false)
        #expect(m2 == nil)
        #expect(choice.shown == .everyone && choice.confirmed == .everyone && !choice.isSaving)
    }

    @Test func aFailedSaveAfterAnEarlierConfirmedOneFallsBackToThatOne() throws {
        var choice = OptimisticChoice(confirmed: FindVisibility.everyone)
        let m3 = choice.begin(.connections)
        let first = try #require(m3)
        let m4 = choice.finish(first, success: true)
        #expect(m4 == .connections)
        let m5 = choice.begin(.none)
        let second = try #require(m5)
        let m6 = choice.finish(second, success: false)
        #expect(m6 == nil)
        #expect(choice.shown == .connections)
    }

    @Test func onlyAConfirmedSaveReportsAValue() throws {
        var choice = OptimisticChoice(confirmed: FindVisibility.everyone)
        let m7 = choice.finish(0, success: true)
        #expect(m7 == nil)
        let m8 = choice.begin(.none)
        let token = try #require(m8)
        let m9 = choice.finish(token, success: true)
        #expect(m9 == FindVisibility.none)
        #expect(choice.confirmed == .none)
    }

    @Test func aSecondPickWhileSavingOrTheSameValueIsRefused() throws {
        var choice = OptimisticChoice(confirmed: FindVisibility.everyone)
        let m10 = choice.begin(.everyone)
        #expect(m10 == nil)
        let began101 = choice.begin(.none)
        _ = try #require(began101)
        let m11 = choice.begin(.connections)
        #expect(m11 == nil)
        #expect(choice.shown == .none)
    }

    @Test func aRefreshedConfirmedValueIsAdoptedOnlyWhileNothingIsSaving() throws {
        var choice = OptimisticChoice(confirmed: FindVisibility.everyone)
        choice.sync(.connections)
        #expect(choice.shown == .connections)
        let began102 = choice.begin(.none)
        _ = try #require(began102)
        choice.sync(.everyone)
        #expect(choice.shown == .none && choice.confirmed == .connections)
    }

    @Test func aDiscardedCompletionClearsPendingOnlyForItsOwnSave() throws {
        var choice = OptimisticChoice(confirmed: FindVisibility.everyone)
        let m12 = choice.begin(.none)
        let first = try #require(m12)
        choice.discard(first)
        #expect(choice.isSaving == false && choice.shown == .everyone)
        let m13 = choice.begin(.connections)
        let second = try #require(m13)
        choice.discard(first)
        #expect(choice.isSaving && choice.shown == .connections)
        let m14 = choice.finish(first, success: true)
        #expect(m14 == nil)
        let m15 = choice.finish(second, success: true)
        #expect(m15 == .connections)
    }

    @Test func settlingAdoptsTheAuthoritativeValueNotTheRequestedOneAndEndsTheSave() throws {
        var choice = OptimisticChoice(confirmed: false)
        let began = choice.begin(true)
        let token = try #require(began)
        #expect(choice.shown == true && choice.isSaving)
        choice.settle(token, with: false)
        #expect(choice.shown == false && choice.confirmed == false && !choice.isSaving)
        let again = choice.begin(true)
        let second = try #require(again)
        choice.settle(second, with: true)
        #expect(choice.shown == true && choice.confirmed == true && !choice.isSaving)
    }

    @Test func settlingKeepsSingleFlightUntilItHappensAndIgnoresAStaleOrRepeatedToken() throws {
        var choice = OptimisticChoice(confirmed: false)
        let began = choice.begin(true)
        let token = try #require(began)
        let blocked = choice.begin(false)
        #expect(blocked == nil && choice.isSaving)
        choice.settle(token + 1, with: false)
        #expect(choice.shown == true && choice.isSaving && choice.confirmed == false, "a token that is not the active save does nothing")
        choice.settle(token, with: true)
        choice.settle(token, with: false)
        #expect(choice.confirmed == true && choice.shown == true && !choice.isSaving, "a repeated settle cannot overwrite the confirmed value")
        choice.settle(0, with: false)
        #expect(choice.confirmed == true, "settling with no save in flight does nothing")
    }

    @Test func aDiscardedSaveRevertsAndALaterSyncAdoptsTheLatestAuthoritativeValue() throws {
        var choice = OptimisticChoice(confirmed: false)
        let began = choice.begin(true)
        let token = try #require(began)
        choice.sync(true)
        #expect(choice.confirmed == false, "a snapshot that arrives mid-save is not adopted")
        choice.discard(token)
        #expect(choice.shown == false && !choice.isSaving)
        choice.sync(true)
        #expect(choice.shown == true && choice.confirmed == true)
        choice.settle(token, with: false)
        #expect(choice.confirmed == true, "a discarded token cannot settle later")
    }
}
