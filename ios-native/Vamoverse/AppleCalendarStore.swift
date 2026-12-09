import Foundation
import VamoKit

/// The on-device Apple Calendar binding (frames 77–81): the chosen device calendar for Apple Calendar.
/// Google and Outlook never touch EventKit; their state comes from the server feed reads.
/// The binding (identifier + title) lives in UserDefaults; nothing leaves the device.
@MainActor @Observable
final class AppleCalendarStore {
    private static let identifierKey = "vamoverse.calendar.appleCalendarIdentifier"
    private static let titleKey = "vamoverse.calendar.appleCalendarTitle"

    var calendars: [CalendarDeviceCalendar] = []
    var accessGranted = false
    var accessRequested = false
    private var revision = 0

    var binding: CalendarDeviceCalendar? {
        let _ = revision
        let identifier = UserDefaults.standard.string(forKey: Self.identifierKey) ?? ""
        let title = UserDefaults.standard.string(forKey: Self.titleKey) ?? ""
        return identifier.isEmpty || title.isEmpty ? nil : CalendarDeviceCalendar(id: identifier, title: title)
    }

    /// Requests calendar access and loads the writable device calendars. Never throws: denial
    /// simply leaves an empty list, and the screen shows its empty state.
    func refresh() async {
        accessRequested = true
#if canImport(EventKit)
        await EventKitCalendars.refresh(into: self)
#else
        accessGranted = false
        calendars = []
#endif
    }

    func bind(_ calendar: CalendarDeviceCalendar) {
        UserDefaults.standard.set(calendar.id, forKey: Self.identifierKey)
        UserDefaults.standard.set(calendar.title, forKey: Self.titleKey)
        revision += 1
    }

    func unbind() {
        UserDefaults.standard.removeObject(forKey: Self.identifierKey)
        UserDefaults.standard.removeObject(forKey: Self.titleKey)
        revision += 1
    }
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
}
#endif
