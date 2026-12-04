import Foundation

public struct MenuHorizontalPlacement: Sendable, Equatable {
    public let x: Double
    public let width: Double
}

extension AnchoredMenu {
    public static func placeHorizontally(slotLeft: Double, menuWidth: Double, visibleLeft: Double, visibleRight: Double, inset: Double = 8, leadingTuck: Double = 6) -> MenuHorizontalPlacement {
        let left = visibleLeft.isFinite ? visibleLeft : 0
        let right = visibleRight.isFinite ? max(left, visibleRight) : left
        let edge = max(0, inset)
        let available = max(0, right - left - 2 * edge)
        let width = max(0, min(menuWidth.isFinite ? menuWidth : 0, available))
        let wanted = (slotLeft.isFinite ? slotLeft : left) + leadingTuck
        let farthest = right - edge - width
        let x = max(left + edge, min(wanted, farthest))
        return MenuHorizontalPlacement(x: x, width: width)
    }
}
