import Foundation
import Testing
@testable import VamoKit

struct CalendarGridSelectionTests {
    private typealias D = CalendarTestData
    private let scope = CalendarScope(userId: "usr_alex", signInGeneration: 3, providerKey: "prov_1", date: "2026-12-07", view: .day)

    private func slot(_ hour: Int, _ end: Int? = nil) -> GridTarget {
        GridTarget(kind: .empty, id: nil, start: D.at("2026-12-07", hour), end: D.at("2026-12-07", end ?? hour + 1))
    }

    private func fragment(_ id: String, _ hour: Int, _ end: Int) -> GridTarget {
        GridTarget(kind: .available, id: id, start: D.at("2026-12-07", hour), end: D.at("2026-12-07", end))
    }

    private func menuOpen() -> GridSelection {
        var selection = GridSelection()
        let opened = selection.openMenu(on: slot(10), scope: scope, current: scope)
        #expect(opened)
        return selection
    }

    @Test func emptySlotTapOpensTheMenuWithTheSlotHighlightedAndNothingElseSelected() {
        var selection = GridSelection()
        #expect(selection.highlighted == nil && selection.stage == .none)
        let opened = selection.openMenu(on: slot(10), scope: scope, current: scope)
        #expect(opened && selection.stage == .menu && selection.highlighted == slot(10) && selection.scope == scope)
    }

    @Test func theHighlightSurvivesTheMenuActionTheSheetHandoffsAndValidationAndOnlyAFinalCloseClearsIt() {
        var selection = menuOpen()
        let toSheet = selection.menuAction(current: scope)
        #expect(toSheet && selection.stage == .sheet && selection.highlighted == slot(10))
        for _ in 0..<3 {
            let nested = selection.sheetHandoff(current: scope)
            #expect(nested && selection.stage == .sheet && selection.highlighted == slot(10) && selection.scope == scope)
        }
        let closed = selection.finalClose(current: scope)
        #expect(closed == slot(10) && selection.highlighted == nil && selection.stage == .none && selection.scope == nil && selection.target == nil)
        let again = selection.finalClose(current: scope)
        #expect(again == nil)
    }

    @Test func escapeOrOutsideTapClosesTheMenuAndClearsTheHighlightButNeverAnOpenSheet() {
        var selection = menuOpen()
        selection.dismissMenu(current: scope)
        #expect(selection.highlighted == nil && selection.stage == .none)
        var sheet = menuOpen()
        let toSheet = sheet.menuAction(current: scope)
        #expect(toSheet)
        sheet.dismissMenu(current: scope)
        #expect(sheet.stage == .sheet && sheet.highlighted == slot(10))
    }

    @Test func anAvailableBlockOpensItsSheetDirectlyAndOnlyAnAvailableBlockDoes() {
        var selection = GridSelection()
        let booked = GridTarget(kind: .booked, id: "item_1", start: D.at("2026-12-07", 9), end: D.at("2026-12-07", 10))
        let busy = GridTarget(kind: .busy, id: "blk_1", start: D.at("2026-12-07", 12), end: D.at("2026-12-07", 13))
        for refused in [booked, busy, slot(10)] {
            let opened = selection.openSheet(on: refused, scope: scope, current: scope)
            #expect(!opened && selection.stage == .none)
        }
        let opened = selection.openSheet(on: fragment("frag_1", 15, 17), scope: scope, current: scope)
        #expect(opened && selection.stage == .sheet && selection.highlighted == fragment("frag_1", 15, 17))
        let menuWhileSheet = selection.openMenu(on: slot(10), scope: scope, current: scope)
        let sheetWhileSheet = selection.openSheet(on: fragment("frag_2", 8, 9), scope: scope, current: scope)
        #expect(!menuWhileSheet && !sheetWhileSheet && selection.highlighted == fragment("frag_1", 15, 17))
        for refused in [booked, busy] {
            var other = GridSelection()
            let menu = other.openMenu(on: refused, scope: scope, current: scope)
            #expect(!menu && other.stage == .none)
        }
    }

    @Test func tappingAnotherEmptySlotWhileTheMenuIsOpenMovesTheSelection() {
        var selection = menuOpen()
        let moved = selection.openMenu(on: slot(14), scope: scope, current: scope)
        #expect(moved && selection.stage == .menu && selection.highlighted == slot(14))
    }

    @Test func aViewerlessOrUnconfirmedScopeCanNeverSelectAnything() {
        let signedOut = CalendarScope(userId: nil, signInGeneration: 3, providerKey: "prov_1", date: "2026-12-07", view: .day)
        var selection = GridSelection()
        let menu = selection.openMenu(on: slot(10), scope: signedOut, current: signedOut)
        let sheet = selection.openSheet(on: fragment("frag_1", 15, 17), scope: signedOut, current: signedOut)
        #expect(!menu && !sheet && selection.highlighted == nil && selection.scope == nil)
        #expect(!signedOut.accepts(signedOut))
    }

    @Test func aStartedScopeThatIsNoLongerCurrentIsRefusedAndNeverSelects() {
        var selection = GridSelection()
        let later = CalendarScope(userId: "usr_alex", signInGeneration: 4, providerKey: "prov_1", date: "2026-12-07", view: .day)
        let opened = selection.openMenu(on: slot(10), scope: scope, current: later)
        #expect(!opened && selection.highlighted == nil)
    }

    @Test func anyChangeOfViewerGenerationProviderDateOrViewClearsTheSelectionAndMakesLateActionsInert() {
        let changes: [(String, CalendarScope)] = [
            ("viewer", CalendarScope(userId: "usr_other", signInGeneration: 3, providerKey: "prov_1", date: "2026-12-07", view: .day)),
            ("generation", CalendarScope(userId: "usr_alex", signInGeneration: 4, providerKey: "prov_1", date: "2026-12-07", view: .day)),
            ("provider", CalendarScope(userId: "usr_alex", signInGeneration: 3, providerKey: "prov_2", date: "2026-12-07", view: .day)),
            ("date", CalendarScope(userId: "usr_alex", signInGeneration: 3, providerKey: "prov_1", date: "2026-12-08", view: .day)),
            ("view", CalendarScope(userId: "usr_alex", signInGeneration: 3, providerKey: "prov_1", date: "2026-12-07", view: .week)),
            ("signed out", CalendarScope(userId: nil, signInGeneration: 3, providerKey: "prov_1", date: "2026-12-07", view: .day)),
        ]
        for (label, changed) in changes {
            var menu = menuOpen()
            menu.scopeChanged(current: changed)
            #expect(menu.highlighted == nil && menu.scope == nil && menu.stage == .none, "\(label)")

            var late = menuOpen()
            let action = late.menuAction(current: changed)
            #expect(!action && late.highlighted == nil, "\(label)")

            var sheet = menuOpen()
            let toSheet = sheet.menuAction(current: scope)
            #expect(toSheet)
            let handoff = sheet.sheetHandoff(current: changed)
            #expect(!handoff && sheet.highlighted == nil, "\(label)")

            var closing = menuOpen()
            let toSheet2 = closing.menuAction(current: scope)
            #expect(toSheet2)
            let restored = closing.finalClose(current: changed)
            #expect(restored == nil && closing.highlighted == nil, "\(label)")

            var dismissing = menuOpen()
            dismissing.dismissMenu(current: changed)
            #expect(dismissing.stage == .none, "\(label)")
        }
        var unchanged = menuOpen()
        unchanged.scopeChanged(current: scope)
        #expect(unchanged.highlighted == slot(10))
    }

    @Test func focusReturnsToTheSameSlotOrItsLogicalAvailableReplacementAndNeverJumpsToABookingOrBusyBlock() {
        let original = slot(10)
        #expect(GridFocus.restoreTarget(original: original, visible: [slot(9), original, slot(11)]) == original)
        let made = fragment("frag_1", 10, 12)
        #expect(GridFocus.restoreTarget(original: original, visible: [slot(9), made]) == made)
        let both = GridFocus.restoreTarget(original: original, visible: [slot(10, 12), made])
        #expect(both == made)
        let removed = fragment("frag_2", 10, 11)
        let emptyAgain = slot(10, 11)
        #expect(GridFocus.restoreTarget(original: removed, visible: [emptyAgain, slot(11)]) == emptyAgain)
        let booked = GridTarget(kind: .booked, id: "item_1", start: D.at("2026-12-07", 9), end: D.at("2026-12-07", 12))
        let busy = GridTarget(kind: .busy, id: "blk_1", start: D.at("2026-12-07", 9), end: D.at("2026-12-07", 12))
        #expect(GridFocus.restoreTarget(original: original, visible: [booked, busy]) == nil)
        #expect(GridFocus.restoreTarget(original: original, visible: []) == nil)
        #expect(GridFocus.restoreTarget(original: original, visible: [slot(11), slot(12)]) == nil)
        let edge = GridTarget(kind: .available, id: "frag_3", start: D.at("2026-12-07", 8), end: D.at("2026-12-07", 10))
        #expect(GridFocus.restoreTarget(original: original, visible: [edge]) == nil)
    }

    @Test func theAnchoredMenuOpensBelowTheSlotWhenItFitsOtherwiseAboveAndStaysInsideTheVisibleArea() {
        let below = AnchoredMenu.place(slotTop: 100, slotBottom: 160, menuHeight: 120, visibleTop: 0, visibleBottom: 800)
        #expect(below == MenuPlacement(side: .below, y: 166))
        let above = AnchoredMenu.place(slotTop: 700, slotBottom: 760, menuHeight: 120, visibleTop: 0, visibleBottom: 800)
        #expect(above == MenuPlacement(side: .above, y: 574))
        let scrolledOut = AnchoredMenu.place(slotTop: -50, slotBottom: 10, menuHeight: 120, visibleTop: 0, visibleBottom: 800)
        #expect(scrolledOut == MenuPlacement(side: .below, y: 16))
        let tight = AnchoredMenu.place(slotTop: 90, slotBottom: 110, menuHeight: 150, visibleTop: 0, visibleBottom: 200)
        #expect(tight == MenuPlacement(side: .below, y: 42))
        let moreRoomAbove = AnchoredMenu.place(slotTop: 500, slotBottom: 560, menuHeight: 300, visibleTop: 0, visibleBottom: 640)
        #expect(moreRoomAbove == MenuPlacement(side: .above, y: 194))
        let insetGap = AnchoredMenu.place(slotTop: 100, slotBottom: 160, menuHeight: 50, visibleTop: 0, visibleBottom: 800, gap: 10, inset: 20)
        #expect(insetGap == MenuPlacement(side: .below, y: 170))
    }

    private func fallBack() -> (first: GridTarget, second: GridTarget) {
        let firstStart = D.utc("2026-11-01T08:00:00.000Z")
        let secondStart = D.utc("2026-11-01T09:00:00.000Z")
        let first = GridTarget(kind: .empty, id: nil, start: firstStart, end: secondStart)
        let second = GridTarget(kind: .empty, id: nil, start: secondStart, end: D.utc("2026-11-01T10:00:00.000Z"))
        return (first, second)
    }

    @Test func bothOccurrencesOfTheRepeatedFallBackHourAreDistinctInstantTargetsThatShareOneWallTime() {
        let (first, second) = fallBack()
        let wall = { (instant: Date) in D.calendar.dateComponents([.hour, .minute], from: instant) }
        #expect(wall(first.start) == wall(second.start) && wall(first.start).hour == 1)
        #expect(first != second)
        #expect(Set([first, second]).count == 2 && second.start.timeIntervalSince(first.start) == 3600)
        let offsets = [D.calendar.timeZone.secondsFromGMT(for: first.start), D.calendar.timeZone.secondsFromGMT(for: second.start)]
        #expect(offsets == [-7 * 3600, -8 * 3600])
    }

    @Test func focusAndSelectionStayOnTheExactFallBackOccurrenceAndNeverJumpToTheOther() {
        let (first, second) = fallBack()
        let day = CalendarScope(userId: "usr_alex", signInGeneration: 3, providerKey: "prov_1", date: "2026-11-01", view: .day)
        #expect(GridFocus.restoreTarget(original: first, visible: [first, second]) == first)
        #expect(GridFocus.restoreTarget(original: second, visible: [first, second]) == second)
        #expect(GridFocus.restoreTarget(original: second, visible: [first]) == nil)
        #expect(GridFocus.restoreTarget(original: first, visible: [second]) == nil)
        let madeFirst = GridTarget(kind: .available, id: "frag_first", start: first.start, end: first.end)
        let madeSecond = GridTarget(kind: .available, id: "frag_second", start: second.start, end: second.end)
        #expect(GridFocus.restoreTarget(original: first, visible: [madeFirst, second]) == madeFirst)
        #expect(GridFocus.restoreTarget(original: second, visible: [first, madeFirst]) == nil)
        #expect(GridFocus.restoreTarget(original: second, visible: [madeFirst, madeSecond]) == madeSecond)
        let straddling = GridTarget(kind: .available, id: "frag_wide", start: first.start.addingTimeInterval(1800), end: second.start.addingTimeInterval(1800))
        #expect(GridFocus.restoreTarget(original: second, visible: [first, straddling]) == straddling)
        #expect(GridFocus.restoreTarget(original: first, visible: [straddling]) == nil)

        var selection = GridSelection()
        let opened = selection.openMenu(on: second, scope: day, current: day)
        #expect(opened && selection.highlighted == second && selection.highlighted != first)
        let toSheet = selection.menuAction(current: day)
        #expect(toSheet && selection.highlighted == second)
        let closed = selection.finalClose(current: day)
        #expect(closed == second && closed != first && selection.highlighted == nil)
        var firstSelection = GridSelection()
        let firstOpened = firstSelection.openMenu(on: first, scope: day, current: day)
        #expect(firstOpened && firstSelection.highlighted == first)
        firstSelection.dismissMenu(current: day)
        #expect(firstSelection.highlighted == nil)
    }
}
