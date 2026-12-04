import Foundation

public enum TodoRowSlot: Sendable, Equatable, Identifiable {
    case card(id: String, index: Int)
    case held(id: String)

    public var id: String {
        switch self {
        case .card(let id, _): id
        case .held(let id): id
        }
    }
}

public enum TodoHeldRows {
    public static func order(cardIds: [String], held: [String: Int]) -> [TodoRowSlot] {
        var rows: [TodoRowSlot] = []
        for (index, id) in cardIds.enumerated() { rows.append(.card(id: id, index: index)) }
        let present = Set(cardIds)
        let pending = held.filter { !present.contains($0.key) }.sorted { ($0.value, $0.key) < ($1.value, $1.key) }
        var previous: Int?
        var offset = 0
        for item in pending {
            offset = previous == item.value ? offset + 1 : 0
            previous = item.value
            let at = max(0, min(item.value + offset, rows.count))
            rows.insert(.held(id: item.key), at: at)
        }
        return rows
    }
}
