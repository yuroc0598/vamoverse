import Foundation
import Testing
@testable import VamoKit

struct UpdateRunsTests {
    private var utc: Calendar {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "UTC")!
        return calendar
    }

    private func day(_ offset: Int, hour: Int) -> Date {
        let cal = utc
        return cal.date(byAdding: .day, value: offset, to: cal.startOfDay(for: Date()))!.addingTimeInterval(TimeInterval(hour * 3600))
    }

    private func sys(_ id: String, offset: Int, hour: Int) -> ChatMessage {
        ChatMessage(id: id, senderName: "s", body: "b", createdAt: day(offset, hour: hour), mine: false, kind: "system", updateKind: "note", updateTitle: "t")
    }

    private func invite(_ id: String, offset: Int, hour: Int) -> ChatMessage {
        ChatMessage(id: id, senderName: "s", body: "join?", createdAt: day(offset, hour: hour), mine: false, kind: "text")
    }

    @Test func splitRunsShareOneHeadingPerDay() {
        let cal = utc
        let noCut = UpdateRuns.Cut(older: false, newer: false)
        let rows = UpdateRuns.group([invite("z", -2, 9), sys("a", -1, 10), sys("b", -1, 11), invite("i", -1, 12), sys("c", -1, 13), sys("d", -1, 14), sys("e", 0, 10)], calendar: cal, cut: noCut)
        #expect(rows.count == 5)
        guard case .message(let lone) = rows[0], case .run(let r1) = rows[1], case .message(let inv) = rows[2],
              case .run(let r2) = rows[3], case .message(let last) = rows[4] else {
            Issue.record("unexpected row shapes")
            return
        }
        #expect(lone.id == "z")
        #expect(r1.messages.map(\.id) == ["a", "b"])
        #expect(inv.id == "i")
        #expect(r2.messages.map(\.id) == ["c", "d"])
        #expect(last.id == "e")
        #expect(UpdateRuns.firstOfDay(rows) == Set(["a", "z", "e"]))
        #expect(UpdateRuns.label(count: 2) == "2 updates")
        #expect(UpdateRuns.label(count: 1) == "1 update")
        let today = ChatMessageTime.civilDay(Date(), calendar: cal)
        #expect(UpdateRuns.chipLabel(day: today, calendar: cal, today: today) == "Today")
        let yesterday = ChatMessageTime.civilDay(cal.date(byAdding: .day, value: -1, to: Date())!, calendar: cal)
        #expect(UpdateRuns.chipLabel(day: yesterday, calendar: cal, today: today) == "Yesterday")
    }
}
