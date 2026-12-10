import Foundation

public enum AgeRange {
    public static let min = 5
    public static let max = 18

    public static func clamp(_ value: Int) -> Int {
        Swift.max(min, Swift.min(max, value))
    }

    public static func clamp(lo: Int, hi: Int) -> (lo: Int, hi: Int) {
        let clampedLo = clamp(lo)
        let clampedHi = clamp(hi)
        return clampedLo <= clampedHi ? (clampedLo, clampedHi) : (clampedHi, clampedLo)
    }

    public static func moved(lo: Int, hi: Int, which: Bound, to value: Int) -> (lo: Int, hi: Int) {
        let v = clamp(value)
        switch which {
        case .lo: return (Swift.min(v, hi), hi)
        case .hi: return (lo, Swift.max(v, lo))
        }
    }

    public static func label(lo: Int?, hi: Int?) -> String {
        let low = lo ?? min
        let high = hi ?? max
        if low == min && high == max { return "All ages" }
        if low == high { return low == max ? "18+" : String(low) }
        if high == max { return "\(low)–18+" }
        return "\(low)–\(high)"
    }

    public static func audience(lo: Int?, hi: Int?, fallback: String) -> String {
        if lo == nil && hi == nil { return fallback }
        if let lo, lo >= max { return "adults" }
        if let hi, hi < max { return "juniors" }
        return "all"
    }

    public static func fraction(_ value: Int) -> Double {
        Double(clamp(value) - min) / Double(max - min)
    }

    public enum Bound: Sendable {
        case lo, hi
    }
}
