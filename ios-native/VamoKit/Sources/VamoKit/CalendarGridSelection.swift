import Foundation

public enum CalendarGridView: String, Sendable, Equatable {
    case day, week
}

public struct CalendarScope: Sendable, Equatable {
    public let userId: String?
    public let signInGeneration: Int
    public let providerKey: String
    public let date: String
    public let view: CalendarGridView

    public init(userId: String?, signInGeneration: Int, providerKey: String, date: String, view: CalendarGridView) {
        self.userId = userId
        self.signInGeneration = signInGeneration
        self.providerKey = providerKey
        self.date = date
        self.view = view
    }

    public func accepts(_ current: CalendarScope) -> Bool { userId != nil && self == current }
}

public struct GridTarget: Sendable, Equatable, Hashable {
    public enum Kind: String, Sendable, Equatable, Hashable { case empty, booked, busy, available }

    public let kind: Kind
    public let id: String?
    public let start: Date
    public let end: Date

    public init(kind: Kind, id: String?, start: Date, end: Date) {
        self.kind = kind
        self.id = id
        self.start = start
        self.end = end
    }
}

public struct GridSelection: Sendable, Equatable {
    public enum Stage: Sendable, Equatable { case none, menu, sheet }

    public private(set) var scope: CalendarScope?
    public private(set) var target: GridTarget?
    public private(set) var stage: Stage = .none

    public init() {}

    public var highlighted: GridTarget? { stage == .none ? nil : target }

    private mutating func clear() {
        scope = nil
        target = nil
        stage = .none
    }

    private mutating func live(_ current: CalendarScope) -> Bool {
        guard let scope, scope.accepts(current) else { clear(); return false }
        return true
    }

    @discardableResult
    public mutating func openMenu(on target: GridTarget, scope started: CalendarScope, current: CalendarScope) -> Bool {
        guard started.userId != nil, started.accepts(current), stage != .sheet, target.kind == .empty else { return false }
        self.scope = started
        self.target = target
        stage = .menu
        return true
    }

    @discardableResult
    public mutating func openSheet(on target: GridTarget, scope started: CalendarScope, current: CalendarScope) -> Bool {
        guard started.userId != nil, started.accepts(current), stage == .none, target.kind == .available else { return false }
        self.scope = started
        self.target = target
        stage = .sheet
        return true
    }

    @discardableResult
    public mutating func menuAction(current: CalendarScope) -> Bool {
        guard live(current), stage == .menu else { return false }
        stage = .sheet
        return true
    }

    public mutating func dismissMenu(current: CalendarScope) {
        guard live(current), stage == .menu else { return }
        clear()
    }

    @discardableResult
    public mutating func sheetHandoff(current: CalendarScope) -> Bool {
        guard live(current), stage == .sheet else { return false }
        return true
    }

    @discardableResult
    public mutating func finalClose(current: CalendarScope) -> GridTarget? {
        guard live(current), stage == .sheet else { return nil }
        let closed = target
        clear()
        return closed
    }

    public mutating func scopeChanged(current: CalendarScope) {
        _ = live(current)
    }
}

public enum GridFocus {
    public static func restoreTarget(original: GridTarget, visible: [GridTarget]) -> GridTarget? {
        if let same = visible.first(where: { $0 == original }) { return same }
        let replacements = visible.filter { ($0.kind == .available || $0.kind == .empty) && $0.start <= original.start && original.start < $0.end }
        return replacements.sorted { ($0.start, $0.end) < ($1.start, $1.end) }.first(where: { $0.kind == .available }) ?? replacements.first
    }
}

public enum MenuSide: Sendable, Equatable { case below, above }

public struct MenuPlacement: Sendable, Equatable {
    public let side: MenuSide
    public let y: Double
}

public enum AnchoredMenu {
    public static func place(slotTop: Double, slotBottom: Double, menuHeight: Double, visibleTop: Double, visibleBottom: Double, gap: Double = 6, inset: Double = 8) -> MenuPlacement {
        let top = visibleTop + inset
        let bottom = visibleBottom - inset
        let clippedTop = max(top, min(bottom, slotTop))
        let clippedBottom = max(top, min(bottom, slotBottom))
        let below = bottom - clippedBottom - gap
        let above = clippedTop - top - gap
        let placeBelow = below >= menuHeight || below >= above
        let y = placeBelow ? clippedBottom + gap : clippedTop - gap - menuHeight
        return MenuPlacement(side: placeBelow ? .below : .above, y: max(top, min(bottom - menuHeight, y)))
    }
}
