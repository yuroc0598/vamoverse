import Foundation

public struct CampPrice: Equatable, Sendable {
    public var typedCents: Int?
    public var full: Bool
    public var days: Int
    public var savedCents: Int?
    public var edited: Bool

    public init(typedCents: Int?, full: Bool, days: Int, savedCents: Int? = nil, edited: Bool = false) {
        self.typedCents = typedCents
        self.full = full
        self.days = days
        self.savedCents = savedCents
        self.edited = edited
    }

    public var totalCents: Int {
        EventInput.Option.effectiveCampPrice(typedCents: typedCents ?? 0, priceFull: full, groupDays: days, savedCents: savedCents, edited: edited)
    }

    public static func shownCents(totalCents: Int, perDayCents: Int?, full: Bool, days: Int) -> Int {
        full ? totalCents : perDayCents ?? Int((Double(totalCents) / Double(max(1, days))).rounded())
    }
}

public enum CampPriceSent: Equatable, Sendable {
    case groups
    case untouched
    case whole(EventInput.Pricing)

    public var pricing: EventInput.Pricing? {
        if case .whole(let pricing) = self { pricing } else { nil }
    }

    public static func choose(savedMode: String?, groups: Int, plain: Bool, free: Bool, price: CampPrice, modeChanged: Bool) -> CampPriceSent {
        let typed = price.typedCents ?? 0
        let chosen = { (cents: Int) in EventInput.Pricing(mode: price.full ? "full" : "per_day", priceCents: cents) }
        switch savedMode {
        case nil:
            return groups == 1 && plain && !free && typed > 0 ? .whole(chosen(typed)) : .groups
        case "full", "per_day":
            if free { return price.savedCents == 0 ? .untouched : .whole(chosen(0)) }
            return price.edited || modeChanged ? .whole(chosen(typed)) : .untouched
        default:
            return .groups
        }
    }
}
