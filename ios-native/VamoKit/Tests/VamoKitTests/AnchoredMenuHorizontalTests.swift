import Foundation
import Testing
@testable import VamoKit

struct AnchoredMenuHorizontalTests {
    private let menu = 220.0

    private func place(slotLeft: Double, left: Double = 0, right: Double = 320) -> MenuHorizontalPlacement {
        AnchoredMenu.placeHorizontally(slotLeft: slotLeft, menuWidth: menu, visibleLeft: left, visibleRight: right)
    }

    @Test func aSlotWellInsideTheViewportKeepsTheMenuAtTheSlotWithTheSameWidth() {
        let placed = place(slotLeft: 20)
        #expect(placed.x == 26)
        #expect(placed.width == 220)
    }

    @Test func aSlotNearTheRightEdgeAnchorsTheMenuInwardSoItsRightEdgeStaysInsideTheViewport() {
        let placed = place(slotLeft: 264, right: 320)
        #expect(placed.width == 220)
        #expect(placed.x + placed.width == 312)
        #expect(placed.x >= 8)
    }

    @Test func theRecordedCaseOfASliverOfTheLastColumnAtTheRightEdgeFitsBothEdges() {
        let viewportLeft = 0.0
        let viewportRight = 326.0
        let sliverColumnLeft = 132.0 * 2
        let placed = AnchoredMenu.placeHorizontally(slotLeft: sliverColumnLeft, menuWidth: menu, visibleLeft: viewportLeft, visibleRight: viewportRight)
        #expect(placed.x >= viewportLeft + 8)
        #expect(placed.x + placed.width <= viewportRight - 8)
        #expect(placed.width == 220)
    }

    @Test func aSlotScrolledPartlyPastTheLeftEdgeAnchorsTheMenuInwardFromTheLeft() {
        let placed = place(slotLeft: 100, left: 130, right: 450)
        #expect(placed.x == 138)
        #expect(placed.width == 220)
    }

    @Test func aScrolledViewportMeasuresFromItsOwnEdgesNotFromTheContentOrigin() {
        let placed = place(slotLeft: 800, left: 600, right: 920)
        #expect(placed.x + placed.width == 912)
        #expect(placed.x >= 608)
    }

    @Test func aViewportNarrowerThanTheMenuShrinksTheMenuToFitInsideItsInsets() {
        let placed = place(slotLeft: 90, right: 200)
        #expect(placed.width == 184)
        #expect(placed.x == 8)
        #expect(placed.x + placed.width <= 192)
    }

    @Test func aDegenerateOrNonFiniteViewportNeverTrapsOrEscapes() {
        let zero = AnchoredMenu.placeHorizontally(slotLeft: 40, menuWidth: menu, visibleLeft: 0, visibleRight: 0)
        let inverted = AnchoredMenu.placeHorizontally(slotLeft: 40, menuWidth: menu, visibleLeft: 100, visibleRight: 10)
        let nan = AnchoredMenu.placeHorizontally(slotLeft: Double.nan, menuWidth: menu, visibleLeft: Double.nan, visibleRight: Double.infinity)
        #expect(zero.width == 0)
        #expect(inverted.width == 0)
        #expect(nan.x.isFinite && nan.width.isFinite)
    }

    @Test func aWideViewportNeverGrowsTheMenuBeyondItsDesignedWidth() {
        let placed = place(slotLeft: 300, left: 0, right: 1000)
        #expect(placed.width == 220)
        #expect(placed.x == 306)
    }
}
