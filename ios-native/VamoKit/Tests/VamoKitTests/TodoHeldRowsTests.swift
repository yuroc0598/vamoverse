import Foundation
import Testing
@testable import VamoKit

struct TodoHeldRowsTests {
    private func ids(_ slots: [TodoRowSlot]) -> [String] { slots.map { $0.id } }

    private func heldIds(_ slots: [TodoRowSlot]) -> [String] {
        var out: [String] = []
        for slot in slots {
            if case .held(let id) = slot { out.append(id) }
        }
        return out
    }

    @Test func withNothingHeldTheRowsAreTheCardsInOrderWithTheirIndexes() {
        let slots = TodoHeldRows.order(cardIds: ["a", "b", "c"], held: [:])
        #expect(ids(slots) == ["a", "b", "c"])
        #expect(slots[1] == .card(id: "b", index: 1))
        #expect(heldIds(slots).isEmpty)
    }

    @Test func aHeldRowWhoseCardIsGoneComesBackAtItsRecordedPosition() {
        let slots = TodoHeldRows.order(cardIds: ["a", "b", "c"], held: ["x": 1])
        #expect(ids(slots) == ["a", "x", "b", "c"])
        #expect(heldIds(slots) == ["x"])
    }

    @Test func aRecordedPositionOutsideTheListIsClampedToTheEnds() {
        let late = TodoHeldRows.order(cardIds: ["a", "b"], held: ["x": 99])
        let early = TodoHeldRows.order(cardIds: ["a", "b"], held: ["y": -4])
        let empty = TodoHeldRows.order(cardIds: [], held: ["z": 3])
        #expect(ids(late) == ["a", "b", "x"])
        #expect(ids(early) == ["y", "a", "b"])
        #expect(ids(empty) == ["z"])
    }

    @Test func aLiveCardWithTheSameKeyIsNeverDuplicatedByAHeldRow() {
        let slots = TodoHeldRows.order(cardIds: ["a", "b", "c"], held: ["b": 0])
        #expect(ids(slots) == ["a", "b", "c"])
        #expect(heldIds(slots).isEmpty)
    }

    @Test func severalHeldRowsKeepAscendingPositionsAndAscendingKeysOnTies() {
        let slots = TodoHeldRows.order(cardIds: ["a", "b", "c"], held: ["y": 1, "x": 1, "z": 0])
        #expect(ids(slots) == ["z", "x", "y", "a", "b", "c"])
        #expect(heldIds(slots) == ["z", "x", "y"])
    }

    @Test func aRowKeepsTheSameIdentityWhetherItIsTheCardOrTheHeldLine() {
        let card = TodoRowSlot.card(id: "req:1", index: 0)
        let held = TodoRowSlot.held(id: "req:1")
        #expect(card.id == held.id)
    }
}
