import Foundation

public enum ChatRowSpec {
    public static let stripFill = EmeraldPearl.hairline
    public static let stripInk = EmeraldPearl.readable
    public static let stripStrong = EmeraldPearl.ink
    public static let stripRadius = 10.0
    public static let stripPaddingHorizontal = 12.0
    public static let stripPaddingVertical = 8.0
    public static let stripFraction = 0.92
    public static let rowFraction = 0.94
    public static let authorIncoming = EmeraldPearl.readable
    public static let authorMine = EmeraldPearl.white
}

public enum ChatRowGeometry {
    public enum Edge: Sendable, Equatable {
        case leading
        case center
        case trailing
    }

    public static func childWidth(container: Double, fraction: Double) -> Double {
        guard container.isFinite, container > 0, fraction.isFinite, fraction > 0 else { return 0 }
        return container * min(fraction, 1)
    }

    public static func originX(container: Double, width: Double, edge: Edge) -> Double {
        guard container.isFinite, width.isFinite else { return 0 }
        let free = max(0, container - width)
        switch edge {
        case .leading: return 0
        case .center: return free / 2
        case .trailing: return free
        }
    }

    public static func placedWidth(natural: Double, allowed: Double, exact: Bool) -> Double {
        guard natural.isFinite, allowed.isFinite, allowed >= 0 else { return 0 }
        return exact ? allowed : max(0, min(natural, allowed))
    }
}
