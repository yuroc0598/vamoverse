import Foundation

public struct CalendarScopeOption: Decodable, Sendable, Equatable, Hashable {
    public let key: String
    public let label: String
}

public enum CoachSidesRead: Sendable, Equatable {
    case loading
    case none
    case scopes([CalendarScopeOption])
}

extension CalendarDays {
    public var sidesRead: CoachSidesRead { carriesSides ? .scopes(scopes ?? []) : .none }
}

extension CalendarLayerState where Value == CalendarDays {
    public var sidesRead: CoachSidesRead {
        switch self {
        case .known(let days): days.sidesRead
        case .failed(_, let last): last?.sidesRead ?? .loading
        case .loading, .unknown: .loading
        }
    }
}

public struct CoachScopeProjection: Sendable, Equatable {
    public static let all = CoachScopeProjection(selected: CalendarAgendaScope.all, locked: false)

    public let selected: String
    private let locked: Bool

    public init(selected: String, locked: Bool = false) {
        self.selected = selected
        self.locked = locked
    }

    public var isFiltering: Bool { selected != CalendarAgendaScope.all }

    public var editable: Bool { !locked && (selected == CalendarAgendaScope.all || selected == "teach") }

    public func gated(by read: CoachSidesRead) -> CoachScopeProjection {
        switch read {
        case .none: .all
        case .scopes: self
        case .loading: CoachScopeProjection(selected: selected, locked: true)
        }
    }

    public func keepsItem(_ item: CalendarItem) -> Bool {
        switch selected {
        case "teach": item.side == "teach"
        case "me": item.side == "play"
        default: !isFiltering
        }
    }

    public func keeps(kind: GridEntryKind, item: CalendarItem?) -> Bool {
        guard isFiltering else { return true }
        switch kind {
        case .booked, .occupied: return item.map(keepsItem) ?? false
        case .available, .busy: return editable
        }
    }

    public static func isConfirmedTeaching(kind: GridEntryKind, item: CalendarItem?) -> Bool {
        guard kind == .booked || kind == .occupied, let item, !item.cancelled else { return false }
        return item.side == "teach" && item.state == "confirmed"
    }
}

extension CalendarAgendaScope {
    public init(roles: [CalendarScopeOption], viewer: String) {
        var chips = [CalendarChip(key: CalendarAgendaScope.all, label: roles.first { $0.key == CalendarAgendaScope.all }?.label ?? "All", color: nil)]
        for role in roles {
            switch role.key {
            case "teach": chips.append(CalendarChip(key: "teach", label: role.label, color: 0))
            case "play": chips.append(CalendarChip(key: "me", label: role.label, color: 1))
            default: continue
            }
        }
        self.today = ""
        self.chips = chips.count > 1 ? chips : []
        self.items = []
        self.empty = nil
        self.signature = "\(CalendarAgenda.fingerprint(viewer))|days|\(chips.map { "\($0.key):\($0.label)" }.joined(separator: "|"))"
    }
}

public enum CoachScopeBuilder {
    public static func resolve(read: CoachSidesRead, viewer: String, choice: CalendarChipChoice) -> (scope: CalendarAgendaScope?, projection: CoachScopeProjection) {
        guard case .scopes(let roles) = read else { return (nil, read == .loading ? CoachScopeProjection(selected: CalendarAgendaScope.all, locked: true) : .all) }
        let scope = CalendarAgendaScope(roles: roles, viewer: viewer)
        return (scope.chips.isEmpty ? nil : scope, CoachScopeProjection(selected: scope.chips.isEmpty ? CalendarAgendaScope.all : choice.selected(in: scope)))
    }
}
