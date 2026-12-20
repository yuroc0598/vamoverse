import Foundation

public enum FindBoundary {
    public static func key(_ scope: ReadScope) -> String? { scope.viewer }

    public static func resets(from previous: String?, to current: String?) -> Bool {
        previous != nil && previous != current
    }

    public static func mayDispatch(ticket: ReadScope, current: ReadScope, signedIn: Bool) -> Bool {
        mayRead(current, signedIn: signedIn) && ReadScope.accepts(ticket: ticket, current: current)
    }

    public static func mayRead(_ scope: ReadScope, signedIn: Bool) -> Bool {
        switch scope {
        case .confirmed: signedIn
        case .signedOut: !signedIn
        case .unconfirmed: false
        }
    }
}

extension FindFilters {
    public func reconciled(_ viewer: FindViewer) -> FindFilters {
        var next = self
        if viewer.isGuardian {
            next.audience = nil
            if let id = childId, !viewer.children.contains(where: { $0.id == id }) {
                next.childId = nil
                next.anyLevel = false
            }
        } else if childId != nil || forSelf {
            next.childId = nil
            next.forSelf = false
            next.anyLevel = false
        }
        return next
    }
}
