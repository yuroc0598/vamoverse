import Foundation
import VamoKit

@MainActor @Observable
final class AppleCalendarStore {
    private static let identifierKey = "vamoverse.calendar.appleCalendarIdentifier"
    private static let titleKey = "vamoverse.calendar.appleCalendarTitle"

    var calendars: [CalendarDeviceCalendar] = []
    var accessGranted = false
    var accessRequested = false
    var service: (any DeviceCalendarService)?
    private var revision = 0
    private let chain = SyncChain()

    private static func identifierKey(userId: String?) -> String {
        userId == nil ? identifierKey : "\(identifierKey).\(userId!)"
    }

    private static func titleKey(userId: String?) -> String {
        userId == nil ? titleKey : "\(titleKey).\(userId!)"
    }

    func binding(userId: String? = nil) -> CalendarDeviceCalendar? {
        let _ = revision
        if userId != nil, UserDefaults.standard.string(forKey: Self.identifierKey(userId: userId)) == nil {
            adoptLegacy(userId: userId!)
        }
        let identifier = UserDefaults.standard.string(forKey: Self.identifierKey(userId: userId)) ?? ""
        let title = UserDefaults.standard.string(forKey: Self.titleKey(userId: userId)) ?? ""
        return identifier.isEmpty || title.isEmpty ? nil : CalendarDeviceCalendar(id: identifier, title: title)
    }

    private func adoptLegacy(userId: String) {
        guard let identifier = UserDefaults.standard.string(forKey: Self.identifierKey), !identifier.isEmpty,
              let title = UserDefaults.standard.string(forKey: Self.titleKey), !title.isEmpty else { return }
        UserDefaults.standard.set(identifier, forKey: Self.identifierKey(userId: userId))
        UserDefaults.standard.set(title, forKey: Self.titleKey(userId: userId))
        UserDefaults.standard.removeObject(forKey: Self.identifierKey)
        UserDefaults.standard.removeObject(forKey: Self.titleKey)
    }

    func isBound(userId: String? = nil) -> Bool { binding(userId: userId) != nil }

    func refresh() async {
        accessRequested = true
#if canImport(EventKit)
        await EventKitCalendars.refresh(into: self)
#else
        accessGranted = false
        calendars = []
#endif
    }

    func statusRefresh() {
#if canImport(EventKit)
        EventKitCalendars.status(into: self)
#else
        accessGranted = false
        calendars = []
#endif
    }

    func bind(_ calendar: CalendarDeviceCalendar, userId: String? = nil) {
        UserDefaults.standard.set(calendar.id, forKey: Self.identifierKey(userId: userId))
        UserDefaults.standard.set(calendar.title, forKey: Self.titleKey(userId: userId))
        revision += 1
    }

    func unbind(userId: String? = nil) {
        UserDefaults.standard.removeObject(forKey: Self.identifierKey(userId: userId))
        UserDefaults.standard.removeObject(forKey: Self.titleKey(userId: userId))
        revision += 1
    }

    func missingTitle(userId: String?) -> String? {
        guard accessGranted, let bound = binding(userId: userId), !calendars.contains(where: { $0.id == bound.id }) else { return nil }
        return bound.title
    }

    func syncIfBound(api: APIClient, userId: String) async {
        statusRefresh()
        guard let bound = binding(userId: userId), accessGranted, let use = resolvedService() else { return }
        await chain.run { await AppleCalendarStore.pass(api: api, calendarId: bound.id, service: use) }
    }

    private static func pass(api: APIClient, calendarId: String, service: any DeviceCalendarService) async {
        let zone = TimeZone.current.identifier
        guard let today = CalendarAgenda.today(zone: zone),
              let from = CivilDate.add(today, days: -7), let to = CivilDate.add(today, days: 90) else { return }
        guard let result = try? await api.run(.getCalendar, CalendarListInput(from: from, to: to, timezone: zone)) else { return }
        let desired = DeviceCalendarSync.desired(items: result.items)
        let now = Date()
        guard let start = Calendar.current.date(byAdding: .day, value: -7, to: now),
              let end = Calendar.current.date(byAdding: .day, value: 90, to: now),
              let wideStart = Calendar.current.date(byAdding: .day, value: -400, to: now),
              let wideEnd = Calendar.current.date(byAdding: .day, value: 400, to: now) else { return }
        guard let existing = try? await service.ours(calendarId: calendarId, from: wideStart, to: wideEnd) else { return }
        let windowed = existing.filter { $0.value.endsAt >= start && $0.value.startsAt <= end }
        let change = DeviceCalendarSync.plan(desired: desired, existing: windowed)
        try? await DeviceCalendarSync.apply(change, service: service, calendarId: calendarId)
        for eventId in DeviceCalendarSync.prune(existing: existing, olderThan: start) { try? await service.delete(eventId: eventId) }
    }

    func switchTo(_ calendar: CalendarDeviceCalendar, userId: String) async {
        guard let use = resolvedService() else { bind(calendar, userId: userId); return }
        if let bound = binding(userId: userId), bound.id != calendar.id {
            let now = Date()
            let start = Calendar.current.date(byAdding: .day, value: -400, to: now) ?? now
            let end = Calendar.current.date(byAdding: .day, value: 400, to: now) ?? now
            if let existing = try? await use.ours(calendarId: bound.id, from: start, to: end) {
                for record in existing.values { try? await use.move(eventId: record.eventId, toCalendarId: calendar.id) }
            }
        }
        bind(calendar, userId: userId)
    }

    func disconnect(userId: String) async {
        guard let use = resolvedService() else { unbind(userId: userId); return }
        await removeOurs(userId: userId, service: use)
        unbind(userId: userId)
    }

    func noteSignedOut(userId: String) async {
        if let use = resolvedService() { await removeOurs(userId: userId, service: use) }
        unbind(userId: userId)
    }

    private func removeOurs(userId: String, service: any DeviceCalendarService) async {
        guard let bound = binding(userId: userId) else { return }
        let now = Date()
        let start = Calendar.current.date(byAdding: .day, value: -400, to: now) ?? now
        let end = Calendar.current.date(byAdding: .day, value: 400, to: now) ?? now
        if let existing = try? await service.ours(calendarId: bound.id, from: start, to: end) {
            for record in existing.values { try? await service.delete(eventId: record.eventId) }
        }
    }

    private func resolvedService() -> (any DeviceCalendarService)? {
#if canImport(EventKit)
        return service ?? eventKit
#else
        return service
#endif
    }

#if canImport(EventKit)
    private let eventKit = EventKitDeviceCalendar()
#endif
}

#if canImport(EventKit)
import EventKit

@MainActor
enum EventKitCalendars {
    static func refresh(into store: AppleCalendarStore) async {
        let events = EKEventStore()
        let granted: Bool
        if #available(iOS 17, *) {
            granted = (try? await events.requestFullAccessToEvents()) ?? false
        } else {
            granted = (try? await events.requestAccess(to: .event)) ?? false
        }
        store.accessGranted = granted
        guard granted else {
            store.calendars = []
            return
        }
        store.calendars = events.calendars(for: .event)
            .filter { $0.allowsContentModifications }
            .map { CalendarDeviceCalendar(id: $0.calendarIdentifier, title: $0.title) }
            .sorted { $0.title.localizedCaseInsensitiveCompare($1.title) == .orderedAscending }
    }

    static func status(into store: AppleCalendarStore) {
        let events = EKEventStore()
        let status = EKEventStore.authorizationStatus(for: .event)
        guard status == .fullAccess else {
            store.accessGranted = false
            store.calendars = []
            return
        }
        store.accessGranted = true
        store.calendars = events.calendars(for: .event)
            .filter { $0.allowsContentModifications }
            .map { CalendarDeviceCalendar(id: $0.calendarIdentifier, title: $0.title) }
            .sorted { $0.title.localizedCaseInsensitiveCompare($1.title) == .orderedAscending }
    }
}
#endif
