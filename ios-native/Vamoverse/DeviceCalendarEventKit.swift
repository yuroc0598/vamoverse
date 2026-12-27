import Foundation
import VamoKit

#if canImport(EventKit)
import EventKit

final class EventKitDeviceCalendar: DeviceCalendarService, @unchecked Sendable {
    private let store = EKEventStore()

    private static func verified(_ event: EKEvent?) -> EKEvent? {
        guard let event, DeviceCalendarSync.key(url: event.url) != nil else { return nil }
        return event
    }

    func ours(calendarId: String, from: Date, to: Date) async throws -> [String: DeviceCalendarRecord] {
        guard let calendar = store.calendar(withIdentifier: calendarId) else { return [:] }
        var out: [String: DeviceCalendarRecord] = [:]
        for event in store.events(matching: store.predicateForEvents(withStart: from, end: to, calendars: [calendar])) {
            if let key = DeviceCalendarSync.key(url: event.url), let eventId = event.eventIdentifier {
                out[key] = DeviceCalendarRecord(eventId: eventId, title: event.title ?? "", startsAt: event.startDate, endsAt: event.endDate, place: event.location)
            }
        }
        return out
    }

    func create(_ event: DeviceCalendarEvent, calendarId: String) async throws {
        guard let calendar = store.calendar(withIdentifier: calendarId) else { return }
        let record = EKEvent(eventStore: store)
        record.calendar = calendar
        record.url = DeviceCalendarSync.marker(key: event.key)
        record.title = event.title
        record.startDate = event.startsAt
        record.endDate = event.endsAt
        record.location = event.place
        try store.save(record, span: .thisEvent)
    }

    func update(eventId: String, to event: DeviceCalendarEvent, calendarId: String) async throws {
        guard let record = Self.verified(store.event(withIdentifier: eventId)) else { return }
        if let calendar = store.calendar(withIdentifier: calendarId) { record.calendar = calendar }
        record.url = DeviceCalendarSync.marker(key: event.key)
        record.title = event.title
        record.startDate = event.startsAt
        record.endDate = event.endsAt
        record.location = event.place
        try store.save(record, span: .thisEvent)
    }

    func move(eventId: String, toCalendarId: String) async throws {
        guard let record = Self.verified(store.event(withIdentifier: eventId)), let calendar = store.calendar(withIdentifier: toCalendarId) else { return }
        record.calendar = calendar
        try store.save(record, span: .thisEvent)
    }

    func delete(eventId: String) async throws {
        guard let record = Self.verified(store.event(withIdentifier: eventId)) else { return }
        try store.remove(record, span: .thisEvent)
    }
}
#endif
