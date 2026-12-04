import Foundation
import Testing
@testable import VamoKit

struct FindTypeLineTests {
    @Test func privateAndHittingAreOnePlayer() {
        let privateLine = FindTypeLine.session(kind: "private", capacity: 1)
        let hittingLine = FindTypeLine.session(kind: "hitting", capacity: 1)
        #expect(privateLine == "Private lesson · 1 player")
        #expect(hittingLine == "Paid hitting · 1 player")
    }

    @Test func privateAndHittingIgnoreTheCapacityField() {
        let privateLine = FindTypeLine.session(kind: "private", capacity: 8)
        let hittingLine = FindTypeLine.session(kind: "hitting", capacity: 0)
        #expect(privateLine == "Private lesson · 1 player")
        #expect(hittingLine == "Paid hitting · 1 player")
    }

    @Test func groupLessonsStateTheirCapacity() {
        let six = FindTypeLine.session(kind: "group", capacity: 6)
        let ten = FindTypeLine.session(kind: "group", capacity: 10)
        let two = FindTypeLine.session(kind: "group", capacity: 2)
        #expect(six == "Group lesson · up to 6 players")
        #expect(ten == "Group lesson · up to 10 players")
        #expect(two == "Group lesson · 2 players")
    }

    @Test func aGroupLessonWithoutAUsableCapacityStatesNoNumber() {
        let one = FindTypeLine.session(kind: "group", capacity: 1)
        let zero = FindTypeLine.session(kind: "group", capacity: 0)
        #expect(one == "Group lesson")
        #expect(zero == "Group lesson")
    }

    @Test func noWeeklyRecurrenceIsEverInferred() {
        for capacity in [1, 2, 6, 12] {
            let line = FindTypeLine.session(kind: "group", capacity: capacity)
            #expect(line?.contains("weekly") == false)
        }
    }

    @Test func kindsWithoutFrozenWordingGetNoTypeLine() {
        let semi = FindTypeLine.session(kind: "semi_private", capacity: 2)
        let unknown = FindTypeLine.session(kind: "clinic", capacity: 8)
        let eventOther = FindTypeLine.event(kind: "social", dayCount: 1)
        #expect(semi == nil)
        #expect(unknown == nil)
        #expect(eventOther == nil)
    }

    @Test func campsStateTheirDays() {
        let three = FindTypeLine.event(kind: "camp", dayCount: 3)
        let one = FindTypeLine.event(kind: "camp", dayCount: 1)
        let none = FindTypeLine.event(kind: "camp", dayCount: 0)
        #expect(three == "Camp · 3 days")
        #expect(one == "Camp · 1 day")
        #expect(none == "Camp")
    }

    @Test func tournamentsAreJustTournament() {
        let line = FindTypeLine.event(kind: "match", dayCount: 2)
        #expect(line == "Tournament")
    }

    @Test func aMultiDayTournamentKeepsItsDayCountBecauseItsTypeLineDoesNotCarryIt() {
        let line = FindTypeLine.event(kind: "match", dayCount: 3)
        let days = FindTypeLine.eventDayCountText(kind: "match", dayCount: 3, typeLine: line)
        #expect(line == "Tournament")
        #expect(days == "3 days")
    }

    @Test func aCampDropsTheOldDayCountOnlyBecauseItsTypeLineStatesIt() {
        let line = FindTypeLine.event(kind: "camp", dayCount: 3)
        let days = FindTypeLine.eventDayCountText(kind: "camp", dayCount: 3, typeLine: line)
        #expect(line == "Camp · 3 days")
        #expect(days == nil)
    }

    @Test func withoutATypeLineTheDayCountIsAlwaysKept() {
        let camp = FindTypeLine.eventDayCountText(kind: "camp", dayCount: 3, typeLine: nil)
        let match = FindTypeLine.eventDayCountText(kind: "match", dayCount: 2, typeLine: nil)
        let other = FindTypeLine.eventDayCountText(kind: "social", dayCount: 4, typeLine: nil)
        #expect(camp == "3 days" && match == "2 days" && other == "4 days")
    }

    @Test func singleDayEventsNeverShowADayCount() {
        let match = FindTypeLine.eventDayCountText(kind: "match", dayCount: 1, typeLine: "Tournament")
        let camp = FindTypeLine.eventDayCountText(kind: "camp", dayCount: 1, typeLine: "Camp · 1 day")
        #expect(match == nil && camp == nil)
    }

    @Test func theKindLabelIsDroppedOnlyWhenATypeLineStatesTheKind() {
        let with = FindTypeLine.eventKindLabelText(kind: "match", label: "Tournament", typeLine: "Tournament")
        let without = FindTypeLine.eventKindLabelText(kind: "social", label: "Social", typeLine: nil)
        #expect(with == nil)
        #expect(without == "Social")
    }

    @Test func aTwoDayTournamentRetainsItsDetailCount() {
        let line = FindTypeLine.event(kind: "match", dayCount: 2)
        let days = FindTypeLine.eventDayCountText(kind: "match", dayCount: 2, typeLine: line)
        #expect(line == "Tournament")
        #expect(days == "2 days")
    }

    @Test func aThreeDayCampShowsTheCountExactlyOnce() {
        let line = FindTypeLine.event(kind: "camp", dayCount: 3)
        let days = FindTypeLine.eventDayCountText(kind: "camp", dayCount: 3, typeLine: line)
        let kindLabel = FindTypeLine.eventKindLabelText(kind: "camp", label: "Camp", typeLine: line)
        let shown = [line, days, kindLabel].compactMap { $0 }
        let mentions = shown.filter { $0.contains("3 days") }
        #expect(mentions.count == 1)
        #expect(days == nil && kindLabel == nil)
    }

    @Test func aOneDayCampKeepsItsLineAndShowsNoSeparateCount() {
        let line = FindTypeLine.event(kind: "camp", dayCount: 1)
        let days = FindTypeLine.eventDayCountText(kind: "camp", dayCount: 1, typeLine: line)
        #expect(line == "Camp · 1 day")
        #expect(days == nil)
    }

    @Test func semiPrivateKeepsItsExistingWordingBecauseItGetsNoTypeLine() {
        let line = FindTypeLine.session(kind: "semi_private", capacity: 2)
        #expect(line == nil)
    }
}
