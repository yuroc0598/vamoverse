import Foundation
import Testing
@testable import VamoKit

struct CoachGreenRealPathTests {
    private typealias P = AvailabilityPayloads
    private typealias D = CalendarTestData
    private let date = "2026-12-07"
    private let scope = CalendarScope(userId: "usr_alex", signInGeneration: 3, providerKey: "prov_1", date: "2026-12-07", view: .day)

    private func availability() throws -> AvailabilityRead {
        let f = P.frame(date)
        let days = [P.day(date, occurrences: [P.occurrence("r:1@\(date)", source: (P.at(date, 10), P.at(date, 12)), fragments: [P.fragment("frag_a", P.at(date, 10), P.at(date, 12))])],
                          busy: [P.busy("blk_1", P.at(date, 13), P.at(date, 14), day: f)],
                          occupied: [P.occupied(P.at(date, 15), P.at(date, 16), day: f), P.occupied(P.at(date, 17), P.at(date, 18), day: f), P.occupied(P.at(date, 18), P.at(date, 19), day: f)])]
        return try P.decode(P.read(days: days) { json in
            var caps = json["capabilities"] as! P.JSON
            for key in ["create", "edit", "remove"] { caps[key] = ["allowed": true, "blockedBy": [String]()] as P.JSON }
            json["capabilities"] = caps
            var d = (json["days"] as! [P.JSON]); d[0]["writable"] = true; json["days"] = d
        })
    }

    private func wireItem(_ id: String, _ start: Date, _ end: Date, side: String, state: String, title: String, cancelled: Bool? = nil) -> [String: Any] {
        ["id": id, "kind": "lesson", "kindLabel": "Lesson", "title": title, "startsAt": D.iso(start), "endsAt": D.iso(end), "timeText": "x", "alerts": [String](),
         "open": false, "cancelled": cancelled ?? (state == "cancelled"), "link": [String: String](), "side": side, "state": state]
    }

    private func calendar(_ items: [[String: Any]]) throws -> CalendarDays {
        let day: [String: Any] = ["date": date, "title": "Day", "isToday": false, "canAdd": false, "addStart": NSNull(), "emptyText": "Free", "items": items]
        let root: [String: Any] = ["timezone": P.zone, "today": date, "title": "Week", "days": [day], "scopes": [["key": "all", "label": "All"], ["key": "teach", "label": "I teach"], ["key": "play", "label": "I play"]]]
        return try VamoJSON.decoder().decode(CalendarDays.self, from: JSONSerialization.data(withJSONObject: root))
    }

    private func entries(_ items: [[String: Any]]) throws -> (model: CalendarModel, entries: [GridEntry]) {
        var model = CalendarModel()
        let began = model.begin(scope: scope, role: .private)
        let ticket = try #require(began)
        let appliedAvailability = model.applyAvailability(try availability(), ticket: ticket, current: scope, cancelled: false)
        #expect(appliedAvailability)
        let appliedCalendar = model.applyCalendar(try calendar(items), ticket: ticket, current: scope, cancelled: false)
        #expect(appliedCalendar)
        guard case .layout(let value) = model.renderDay(date) else { Issue.record("expected a layout"); throw Failed() }
        return (model, value.layout.entries)
    }

    private struct Failed: Error {}

    @Test func aConfirmedTeachingItemOnTheRealCoachGridIsDrawnGreenAndEveryOtherItemIsNot() throws {
        let items = [wireItem("s_teach", P.at(date, 15), P.at(date, 16), side: "teach", state: "confirmed", title: "Teach confirmed"),
                     wireItem("s_pending", P.at(date, 17), P.at(date, 18), side: "teach", state: "pending", title: "Teach pending"),
                     wireItem("s_play", P.at(date, 18), P.at(date, 19), side: "play", state: "confirmed", title: "I play")]
        let built = try entries(items)
        func green(_ id: String) throws -> Bool {
            let entry = try #require(built.entries.first { $0.sourceId == id })
            return !entry.cancelled && CoachScopeProjection.isConfirmedTeaching(kind: entry.kind, item: built.model.item(id: id))
        }
        let teachEntry = try #require(built.entries.first { $0.sourceId == "s_teach" })
        #expect(teachEntry.kind == .occupied, "\(teachEntry.kind)")
        let teachGreen = try green("s_teach")
        let pendingGreen = try green("s_pending")
        let playGreen = try green("s_play")
        #expect(teachGreen, "a confirmed teaching item on the real coach grid is green")
        #expect(!pendingGreen && !playGreen, "pending teaching and the viewer's own play are not green")
        let unmatched = try #require(built.entries.first { $0.kind == .busy })
        #expect(!CoachScopeProjection.isConfirmedTeaching(kind: unmatched.kind, item: nil))
        let teachScope = CoachScopeProjection(selected: "teach"), playScope = CoachScopeProjection(selected: "me")
        let kept = built.entries.filter { teachScope.keeps(kind: $0.kind, item: built.model.item(id: $0.sourceId)) }.map(\.sourceId)
        #expect(kept.contains("s_teach") && kept.contains("s_pending") && !kept.contains("s_play") && kept.contains("blk_1"), "\(kept)")
        let playKept = built.entries.filter { playScope.keeps(kind: $0.kind, item: built.model.item(id: $0.sourceId)) }.map(\.sourceId)
        #expect(playKept == ["s_play"], "\(playKept)")
        let available = try #require(built.entries.first { $0.kind == .available })
        #expect(!CoachScopeProjection.isConfirmedTeaching(kind: available.kind, item: built.model.item(id: "s_teach")))
    }

    @Test func twoItemsSharingOneOccupiedSpanStayANeutralBusyAndNeverGreen() throws {
        let items = [wireItem("s_a", P.at(date, 15), P.at(date, 16), side: "teach", state: "confirmed", title: "A"),
                     wireItem("s_b", P.at(date, 15), P.at(date, 16), side: "teach", state: "confirmed", title: "B"),
                     wireItem("s_c", P.at(date, 17), P.at(date, 18), side: "teach", state: "confirmed", title: "C"),
                     wireItem("s_d", P.at(date, 18), P.at(date, 19), side: "teach", state: "confirmed", title: "D")]
        let built = try entries(items)
        let neutral = try #require(built.entries.first { $0.kind == .occupied && $0.sourceId.isEmpty })
        #expect(neutral.visibleLabel == "Busy" && !CoachScopeProjection.isConfirmedTeaching(kind: neutral.kind, item: built.model.item(id: neutral.sourceId)))
        let greens = built.entries.filter { CoachScopeProjection.isConfirmedTeaching(kind: $0.kind, item: built.model.item(id: $0.sourceId)) }.map(\.sourceId).sorted()
        #expect(greens == ["s_c", "s_d"], "\(greens)")
    }

    @Test func aCancelledItemIsNeverGreenEvenIfItsStateStillSaysConfirmed() throws {
        let decoded = try calendar([wireItem("s_x", P.at(date, 15), P.at(date, 16), side: "teach", state: "confirmed", title: "X", cancelled: true)])
        let item = try #require(decoded.days.first?.items.first)
        #expect(item.cancelled && item.side == "teach" && item.state == "confirmed")
        for kind in [GridEntryKind.booked, .occupied, .available, .busy] { #expect(!CoachScopeProjection.isConfirmedTeaching(kind: kind, item: item), "\(kind)") }
        let live = try calendar([wireItem("s_y", P.at(date, 15), P.at(date, 16), side: "teach", state: "confirmed", title: "Y")])
        let liveItem = try #require(live.days.first?.items.first)
        #expect(CoachScopeProjection.isConfirmedTeaching(kind: .booked, item: liveItem) && CoachScopeProjection.isConfirmedTeaching(kind: .occupied, item: liveItem))
    }
}
