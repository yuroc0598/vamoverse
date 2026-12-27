import Foundation

public struct DeviceCalendarEvent: Sendable, Equatable {
    public let key: String
    public let title: String
    public let startsAt: Date
    public let endsAt: Date
    public let place: String?

    public init(key: String, title: String, startsAt: Date, endsAt: Date, place: String?) {
        self.key = key
        self.title = title
        self.startsAt = startsAt
        self.endsAt = endsAt
        self.place = place
    }
}

public struct DeviceCalendarRecord: Sendable, Equatable {
    public let eventId: String
    public let title: String
    public let startsAt: Date
    public let endsAt: Date
    public let place: String?

    public init(eventId: String, title: String, startsAt: Date, endsAt: Date, place: String?) {
        self.eventId = eventId
        self.title = title
        self.startsAt = startsAt
        self.endsAt = endsAt
        self.place = place
    }
}

public protocol DeviceCalendarService: Sendable {
    func ours(calendarId: String, from: Date, to: Date) async throws -> [String: DeviceCalendarRecord]
    func create(_ event: DeviceCalendarEvent, calendarId: String) async throws
    func update(eventId: String, to event: DeviceCalendarEvent, calendarId: String) async throws
    func move(eventId: String, toCalendarId: String) async throws
    func delete(eventId: String) async throws
}

public actor SyncChain {
    private var running = false
    private var dirty = false

    public init() {}

    public func run(_ work: @Sendable () async -> Void) async {
        if running { dirty = true; return }
        running = true
        defer { running = false }
        repeat {
            dirty = false
            await work()
        } while dirty
    }
}

public enum DeviceCalendarSync {
    public static func marker(key: String) -> URL? {
        URL(string: "vamo://event/\(key)")
    }

    public static func key(url: URL?) -> String? {
        guard let url, url.scheme == "vamo", url.host == "event" else { return nil }
        let key = url.lastPathComponent
        return key.isEmpty || key == "/" ? nil : key
    }
    public struct Change: Sendable, Equatable {
        public let create: [DeviceCalendarEvent]
        public let update: [(String, DeviceCalendarEvent)]
        public let delete: [String]

        public var isEmpty: Bool { create.isEmpty && update.isEmpty && delete.isEmpty }

        public static func == (lhs: Change, rhs: Change) -> Bool {
            lhs.create == rhs.create && lhs.delete == rhs.delete && lhs.update.map(\.0) == rhs.update.map(\.0) && lhs.update.map(\.1) == rhs.update.map(\.1)
        }
    }

    public static func desired(items: [CalendarListItem]) -> [DeviceCalendarEvent] {
        items.filter { !$0.isCancelled }.map {
            DeviceCalendarEvent(key: $0.id, title: $0.title, startsAt: $0.startsAt, endsAt: $0.endsAt, place: $0.place)
        }
    }

    public static func plan(desired: [DeviceCalendarEvent], existing: [String: DeviceCalendarRecord]) -> Change {
        var create: [DeviceCalendarEvent] = []
        var update: [(String, DeviceCalendarEvent)] = []
        var seen: Set<String> = []
        for event in desired {
            seen.insert(event.key)
            if let record = existing[event.key] {
                if record.title != event.title || record.startsAt != event.startsAt || record.endsAt != event.endsAt || record.place != event.place {
                    update.append((record.eventId, event))
                }
            } else {
                create.append(event)
            }
        }
        let delete = existing.keys.filter { !seen.contains($0) }.compactMap { existing[$0]?.eventId }
        return Change(create: create, update: update, delete: delete)
    }

    public static func apply(_ change: Change, service: any DeviceCalendarService, calendarId: String) async throws {
        for event in change.create { try await service.create(event, calendarId: calendarId) }
        for (eventId, event) in change.update { try await service.update(eventId: eventId, to: event, calendarId: calendarId) }
        for eventId in change.delete { try await service.delete(eventId: eventId) }
    }

    public static func prune(existing: [String: DeviceCalendarRecord], olderThan date: Date) -> [String] {
        existing.values.filter { $0.endsAt < date }.map(\.eventId)
    }
}
