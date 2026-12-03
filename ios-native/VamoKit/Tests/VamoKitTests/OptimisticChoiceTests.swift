import Foundation
import Testing
@testable import VamoKit

struct OptimisticChoiceTests {
    @Test func aFailedSaveRetainsTheLastConfirmedValue() {
        var choice = OptimisticChoice(confirmed: FindVisibility.everyone)
        #expect(choice.begin(.none))
        #expect(choice.shown == .none && choice.isSaving)
        #expect(choice.finish(success: false) == nil)
        #expect(choice.shown == .everyone && choice.confirmed == .everyone && !choice.isSaving)
    }

    @Test func aFailedSaveAfterAnEarlierConfirmedOneFallsBackToThatOne() {
        var choice = OptimisticChoice(confirmed: FindVisibility.everyone)
        #expect(choice.begin(.connections))
        #expect(choice.finish(success: true) == .connections)
        #expect(choice.begin(.none))
        #expect(choice.finish(success: false) == nil)
        #expect(choice.shown == .connections)
    }

    @Test func onlyAConfirmedSaveReportsAValue() {
        var choice = OptimisticChoice(confirmed: FindVisibility.everyone)
        #expect(choice.finish(success: true) == nil)
        #expect(choice.begin(.none))
        #expect(choice.finish(success: true) == FindVisibility.none)
        #expect(choice.confirmed == .none)
    }

    @Test func aSecondPickWhileSavingOrTheSameValueIsRefused() {
        var choice = OptimisticChoice(confirmed: FindVisibility.everyone)
        #expect(choice.begin(.everyone) == false)
        #expect(choice.begin(.none))
        #expect(choice.begin(.connections) == false)
        #expect(choice.shown == .none)
    }

    @Test func aRefreshedConfirmedValueIsAdoptedOnlyWhileNothingIsSaving() {
        var choice = OptimisticChoice(confirmed: FindVisibility.everyone)
        choice.sync(.connections)
        #expect(choice.shown == .connections)
        #expect(choice.begin(.none))
        choice.sync(.everyone)
        #expect(choice.shown == .none && choice.confirmed == .connections)
    }
}
