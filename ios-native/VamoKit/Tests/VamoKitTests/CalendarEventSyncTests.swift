import Foundation
import Testing
@testable import VamoKit

struct CalendarEventSyncTests {
    private actor MemoryCalendar: DeviceCalendarService {
        struct Stored: Sendable { var key: String; var event: DeviceCalendarEvent }
        private var stores: [String: [String: Stored]] = [:]
        private var counter = 0
        private(set) var creates = 0

        func seed(calendarId: String, key: String, title: String, start: String, end: String, place: String?) throws {
            counter += 1
            stores[calendarId, default: [:]][key] = Stored(key: key, event: DeviceCalendarEvent(key: key, title: title, startsAt: try date(start), endsAt: try date(end), place: place))
        }

        func ours(calendarId: String, from: Date, to: Date) -> [String: DeviceCalendarRecord] {
            var out: [String: DeviceCalendarRecord] = [:]
            for (key, stored) in stores[calendarId] ?? [:] {
                out[key] = DeviceCalendarRecord(eventId: "\(calendarId):\(key)", title: stored.event.title, startsAt: stored.event.startsAt, endsAt: stored.event.endsAt, place: stored.event.place)
            }
            return out
        }

        func create(_ event: DeviceCalendarEvent, calendarId: String) {
            creates += 1
            stores[calendarId, default: [:]][event.key] = Stored(key: event.key, event: event)
        }

        func update(eventId: String, to event: DeviceCalendarEvent, calendarId: String) {
            stores[calendarId, default: [:]][event.key] = Stored(key: event.key, event: event)
        }

        func move(eventId: String, toCalendarId: String) {
            for (calendarId, store) in stores {
                for (key, stored) in store where "\(calendarId):\(key)" == eventId {
                    stores[calendarId]?[key] = nil
                    stores[toCalendarId, default: [:]][key] = stored
                }
            }
        }

        func delete(eventId: String) {
            for (calendarId, store) in stores {
                for (key, _) in store where "\(calendarId):\(key)" == eventId {
                    stores[calendarId]?[key] = nil
                }
            }
        }

        func titles(calendarId: String) -> [String: String] {
            (stores[calendarId] ?? [:]).mapValues { $0.event.title }
        }
    }

    private static func date(_ iso: String) throws -> Date {
        try #require(VamoJSON.parseDate(iso))
    }

    private static func item(id: String, title: String, start: String, end: String, place: String? = "Fremont Tennis Center", status: String? = nil) throws -> CalendarListItem {
        try VamoJSON.decoder().decode(CalendarListItem.self, from: Data("""
        {"id":"\(id)","kind":"group","startsAt":"\(start)","endsAt":"\(end)","timezone":"America/Los_Angeles",
         "zoneNote":null,"date":"2026-12-10","title":"\(title)","place":\(place == nil ? "null" : "\"\(place!)\""),
         "who":null,"whose":{"key":"book","label":"Noah","color":1},"pay":null,"kindDetail":"group",
         "priceCents":4000,"status":\(status == nil ? "null" : "{\"key\":\"\(status!)\",\"label\":\"x\"}"),
         "clash":null,"link":{},"invitees":null,"series":null,"pendingMove":null}
        """.utf8))
    }

    @Test func creatingMissingEventsLeavesTheRestAlone() async throws {
        let service = MemoryCalendar()
        try await service.seed(calendarId: "c1", key: "a", title: "Kept", start: "2026-12-10T18:00:00.000Z", end: "2026-12-10T19:00:00.000Z", place: "Fremont Tennis Center")
        let desired = DeviceCalendarSync.desired(items: [
            try Self.item(id: "a", title: "Kept", start: "2026-12-10T18:00:00.000Z", end: "2026-12-10T19:00:00.000Z"),
            try Self.item(id: "b", title: "New", start: "2026-12-11T18:00:00.000Z", end: "2026-12-11T19:00:00.000Z"),
        ])
        let change = DeviceCalendarSync.plan(desired: desired, existing: await service.ours(calendarId: "c1", from: .distantPast, to: .distantFuture))
        #expect(change.create.map(\.key) == ["b"] && change.update.isEmpty && change.delete.isEmpty)
        try await DeviceCalendarSync.apply(change, service: service, calendarId: "c1")
        #expect(await service.titles(calendarId: "c1") == ["a": "Kept", "b": "New"])
    }

    @Test func aNewTimePlaceOrTitleUpdatesTheEvent() async throws {
        let service = MemoryCalendar()
        try await service.seed(calendarId: "c1", key: "a", title: "Old", start: "2026-12-10T18:00:00.000Z", end: "2026-12-10T19:00:00.000Z", place: "Old Courts")
        let desired = DeviceCalendarSync.desired(items: [
            try Self.item(id: "a", title: "New", start: "2026-12-10T19:00:00.000Z", end: "2026-12-10T20:00:00.000Z", place: "New Courts"),
        ])
        let change = DeviceCalendarSync.plan(desired: desired, existing: await service.ours(calendarId: "c1", from: .distantPast, to: .distantFuture))
        #expect(change.create.isEmpty && change.update.map(\.1.key) == ["a"] && change.delete.isEmpty)
        try await DeviceCalendarSync.apply(change, service: service, calendarId: "c1")
        #expect(await service.titles(calendarId: "c1") == ["a": "New"])
    }

    @Test func aGoneOrCancelledItemDeletesItsEvent() async throws {
        let service = MemoryCalendar()
        try await service.seed(calendarId: "c1", key: "gone", title: "Gone", start: "2026-12-10T18:00:00.000Z", end: "2026-12-10T19:00:00.000Z", place: nil)
        try await service.seed(calendarId: "c1", key: "axed", title: "Axed", start: "2026-12-10T18:00:00.000Z", end: "2026-12-10T19:00:00.000Z", place: nil)
        let desired = DeviceCalendarSync.desired(items: [
            try Self.item(id: "axed", title: "Axed", start: "2026-12-10T18:00:00.000Z", end: "2026-12-10T19:00:00.000Z", place: nil, status: "cancelled"),
        ])
        #expect(desired.isEmpty)
        let change = DeviceCalendarSync.plan(desired: desired, existing: await service.ours(calendarId: "c1", from: .distantPast, to: .distantFuture))
        #expect(change.delete.count == 2)
        try await DeviceCalendarSync.apply(change, service: service, calendarId: "c1")
        #expect(await service.titles(calendarId: "c1").isEmpty)
    }

    @Test func theSameListTwiceWritesNothing() async throws {
        let service = MemoryCalendar()
        try await service.seed(calendarId: "c1", key: "a", title: "Kept", start: "2026-12-10T18:00:00.000Z", end: "2026-12-10T19:00:00.000Z", place: "Fremont Tennis Center")
        let desired = DeviceCalendarSync.desired(items: [
            try Self.item(id: "a", title: "Kept", start: "2026-12-10T18:00:00.000Z", end: "2026-12-10T19:00:00.000Z"),
        ])
        let change = DeviceCalendarSync.plan(desired: desired, existing: await service.ours(calendarId: "c1", from: .distantPast, to: .distantFuture))
        #expect(change.isEmpty)
    }

    @Test func switchingMovesOursAndLeavesForeignEvents() async throws {
        let service = MemoryCalendar()
        try await service.seed(calendarId: "old", key: "a", title: "Mine", start: "2026-12-10T18:00:00.000Z", end: "2026-12-10T19:00:00.000Z", place: nil)
        let existing = await service.ours(calendarId: "old", from: .distantPast, to: .distantFuture)
        for record in existing.values { await service.move(eventId: record.eventId, toCalendarId: "new") }
        #expect(await service.titles(calendarId: "old").isEmpty)
        #expect(await service.titles(calendarId: "new") == ["a": "Mine"])
    }

    @Test func onlyOurMarkerParsesBackToAKey() {
        #expect(DeviceCalendarSync.key(url: DeviceCalendarSync.marker(key: "abc")) == "abc")
        #expect(DeviceCalendarSync.key(url: nil) == nil)
        #expect(DeviceCalendarSync.key(url: URL(string: "https://example.com/x")) == nil)
        #expect(DeviceCalendarSync.key(url: URL(string: "vamo://other/x")) == nil)
        #expect(DeviceCalendarSync.key(url: URL(string: "vamo://event/")) == nil)
    }

    @Test func deletesNeverLeaveTheKnownSet() async throws {
        let service = MemoryCalendar()
        try await service.seed(calendarId: "c1", key: "a", title: "Mine", start: "2026-12-10T18:00:00.000Z", end: "2026-12-10T19:00:00.000Z", place: nil)
        let existing = await service.ours(calendarId: "c1", from: .distantPast, to: .distantFuture)
        let change = DeviceCalendarSync.plan(desired: [], existing: existing)
        #expect(Set(change.delete) == Set(existing.values.map(\.eventId)))
    }

    @Test func twoPassesAtOnceWriteEachLessonOnce() async throws {
        let service = MemoryCalendar()
        let chain = SyncChain()
        let desired = DeviceCalendarSync.desired(items: [
            try Self.item(id: "a", title: "Kept", start: "2026-12-10T18:00:00.000Z", end: "2026-12-10T19:00:00.000Z"),
        ])
        await withTaskGroup(of: Void.self) { group in
            for _ in 0..<2 {
                group.addTask {
                    await chain.run {
                        let existing = try? await service.ours(calendarId: "c1", from: .distantPast, to: .distantFuture)
                        try? await Task.sleep(nanoseconds: 20_000_000)
                        let change = DeviceCalendarSync.plan(desired: desired, existing: existing ?? [:])
                        try? await DeviceCalendarSync.apply(change, service: service, calendarId: "c1")
                    }
                }
            }
        }
        #expect(await service.creates == 1)
        #expect(await service.titles(calendarId: "c1") == ["a": "Kept"])
    }

    @Test func agedOutPastEventsArePruned() throws {
        let old = DeviceCalendarRecord(eventId: "e1", title: "Old", startsAt: try Self.date("2026-01-10T18:00:00.000Z"), endsAt: try Self.date("2026-01-10T19:00:00.000Z"), place: nil)
        let fresh = DeviceCalendarRecord(eventId: "e2", title: "Fresh", startsAt: try Self.date("2026-12-10T18:00:00.000Z"), endsAt: try Self.date("2026-12-10T19:00:00.000Z"), place: nil)
        #expect(DeviceCalendarSync.prune(existing: ["o": old, "f": fresh], olderThan: try Self.date("2026-12-01T00:00:00.000Z")) == ["e1"])
    }

    @Test func reopeningFixesAMovedLessonAndDropsACancelledOne() async throws {
        let service = MemoryCalendar()
        try await service.seed(calendarId: "c1", key: "moved", title: "Saturday Match Play", start: "2026-12-12T18:00:00.000Z", end: "2026-12-12T19:00:00.000Z", place: nil)
        try await service.seed(calendarId: "c1", key: "axed", title: "Sunday Clinic", start: "2026-12-13T18:00:00.000Z", end: "2026-12-13T19:00:00.000Z", place: nil)
        let desired = DeviceCalendarSync.desired(items: [
            try Self.item(id: "moved", title: "Saturday Match Play", start: "2026-12-12T20:00:00.000Z", end: "2026-12-12T21:00:00.000Z", place: nil),
            try Self.item(id: "axed", title: "Sunday Clinic", start: "2026-12-13T18:00:00.000Z", end: "2026-12-13T19:00:00.000Z", place: nil, status: "cancelled"),
        ])
        #expect(desired.map(\.key) == ["moved"])
        let change = DeviceCalendarSync.plan(desired: desired, existing: await service.ours(calendarId: "c1", from: .distantPast, to: .distantFuture))
        #expect(change.update.map(\.1.key) == ["moved"] && change.delete.count == 1)
        try await DeviceCalendarSync.apply(change, service: service, calendarId: "c1")
        #expect(await service.titles(calendarId: "c1") == ["moved": "Saturday Match Play"])
    }
}
