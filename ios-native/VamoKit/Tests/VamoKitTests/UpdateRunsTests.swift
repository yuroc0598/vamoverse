import Foundation
import Testing
@testable import VamoKit

struct UpdateRunsTests {
    private let calendar = ChatMessageTime.calendar()
    private let reference = Date(timeIntervalSince1970: 1_800_000_000)

    private func day(_ offset: Int, hour: Int) -> Date {
        let date = calendar.date(byAdding: .day, value: offset, to: reference)!
        return calendar.date(bySettingHour: hour, minute: 0, second: 0, of: date)!
    }

    private func sys(_ id: String, offset: Int, hour: Int) -> ChatMessage {
        ChatMessage(id: id, senderName: "s", body: "b", createdAt: day(offset, hour: hour), mine: false, kind: "system", updateKind: "note", updateTitle: "t")
    }

    private func invite(_ id: String, offset: Int, hour: Int) -> ChatMessage {
        ChatMessage(id: id, senderName: "s", body: "join?", createdAt: day(offset, hour: hour), mine: false, kind: "system", updateKind: ChatRowCopy.inviteKind, updateTitle: "Invitation")
    }

    @Test func splitRunsShareOneHeadingPerDay() throws {
        let cal = calendar
        let noCut = UpdateRuns.Cut(older: false, newer: false)
        let rows = UpdateRuns.group([
            invite("z", offset: -2, hour: 9),
            sys("a", offset: -1, hour: 10),
            sys("b", offset: -1, hour: 11),
            invite("i", offset: -1, hour: 12),
            sys("c", offset: -1, hour: 13),
            sys("d", offset: -1, hour: 14),
            sys("e", offset: 0, hour: 10)
        ], calendar: cal, cut: noCut)
        try #require(rows.count == 5)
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
        let today = ChatMessageTime.civilDay(reference, calendar: cal)
        #expect(UpdateRuns.chipLabel(day: today, calendar: cal, today: today) == "Today")
        let yesterday = ChatMessageTime.civilDay(cal.date(byAdding: .day, value: -1, to: reference)!, calendar: cal)
        #expect(UpdateRuns.chipLabel(day: yesterday, calendar: cal, today: today) == "Yesterday")
    }
}
