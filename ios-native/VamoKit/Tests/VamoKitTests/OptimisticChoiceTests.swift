import Foundation
import Testing
@testable import VamoKit

struct OptimisticChoiceTests {
    @Test func aFailedSaveRetainsTheLastConfirmedValue() throws {
        var choice = OptimisticChoice(confirmed: FindVisibility.everyone)
        let token = try #require(choice.begin(.none))
        #expect(choice.shown == .none && choice.isSaving)
        #expect(choice.finish(token, success: false) == nil)
        #expect(choice.shown == .everyone && choice.confirmed == .everyone && !choice.isSaving)
    }

    @Test func aFailedSaveAfterAnEarlierConfirmedOneFallsBackToThatOne() throws {
        var choice = OptimisticChoice(confirmed: FindVisibility.everyone)
        let first = try #require(choice.begin(.connections))
        #expect(choice.finish(first, success: true) == .connections)
        let second = try #require(choice.begin(.none))
        #expect(choice.finish(second, success: false) == nil)
        #expect(choice.shown == .connections)
    }

    @Test func onlyAConfirmedSaveReportsAValue() throws {
        var choice = OptimisticChoice(confirmed: FindVisibility.everyone)
        #expect(choice.finish(0, success: true) == nil)
        let token = try #require(choice.begin(.none))
        #expect(choice.finish(token, success: true) == FindVisibility.none)
        #expect(choice.confirmed == .none)
    }

    @Test func aSecondPickWhileSavingOrTheSameValueIsRefused() throws {
        var choice = OptimisticChoice(confirmed: FindVisibility.everyone)
        #expect(choice.begin(.everyone) == nil)
        _ = try #require(choice.begin(.none))
        #expect(choice.begin(.connections) == nil)
        #expect(choice.shown == .none)
    }

    @Test func aRefreshedConfirmedValueIsAdoptedOnlyWhileNothingIsSaving() throws {
        var choice = OptimisticChoice(confirmed: FindVisibility.everyone)
        choice.sync(.connections)
        #expect(choice.shown == .connections)
        _ = try #require(choice.begin(.none))
        choice.sync(.everyone)
        #expect(choice.shown == .none && choice.confirmed == .connections)
    }

    @Test func aDiscardedCompletionClearsPendingOnlyForItsOwnSave() throws {
        var choice = OptimisticChoice(confirmed: FindVisibility.everyone)
        let first = try #require(choice.begin(.none))
        choice.discard(first)
        #expect(choice.isSaving == false && choice.shown == .everyone)
        let second = try #require(choice.begin(.connections))
        choice.discard(first)
        #expect(choice.isSaving && choice.shown == .connections)
        #expect(choice.finish(first, success: true) == nil)
        #expect(choice.finish(second, success: true) == .connections)
    }
}
