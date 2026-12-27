import Foundation

public enum DayCancelChange: Sendable {
    public static let title = "What changed"
    public static let listChanged = "The list of lessons changed."
    public static let refundsChanged = "The refunds changed."

    public static func toldLine(_ told: Int) -> String {
        "\(told) \(told == 1 ? "player" : "players") will now be told."
    }

    public static func lines(old: DayCancelPreview, new: DayCancelPreview) -> [String] {
        var out: [String] = []
        let oldItems = old.dayLessons?.map { "\($0.title)|\($0.timeText)" } ?? old.items.map { "\($0.title)|\($0.timeText)" }
        let newItems = new.dayLessons?.map { "\($0.title)|\($0.timeText)" } ?? new.items.map { "\($0.title)|\($0.timeText)" }
        if oldItems != newItems { out.append(listChanged) }
        let oldTold = old.told ?? old.names?.count ?? 0
        let newTold = new.told ?? new.names?.count ?? 0
        if oldTold != newTold { out.append(toldLine(newTold)) }
        let oldCard = old.cardCount ?? old.cardRefunds?.count ?? 0
        let newCard = new.cardCount ?? new.cardRefunds?.count ?? 0
        let oldDirect = old.directCount ?? old.directRefunds.count
        let newDirect = new.directCount ?? new.directRefunds.count
        if oldCard != newCard || oldDirect != newDirect { out.append(refundsChanged) }
        return out
    }

    public static func freshPreview(from error: APIError) -> DayCancelPreview? {
        guard error.reason == "version_changed" else { return nil }
        return MoveConflict.value(from: error, key: "preview")
    }
}

public struct DayCancelKeys: Sendable {
    private var keys: [String: String] = [:]

    public init() {}

    public mutating func key(for version: String?, make: () -> String = { UUID().uuidString.lowercased() }) -> String {
        let slot = version ?? ""
        if let key = keys[slot] { return key }
        let key = make()
        keys[slot] = key
        return key
    }
}
