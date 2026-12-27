import Foundation
import Testing
@testable import VamoKit

struct GroupSystemEmitWireTests {
    private static let la = TimeZone(identifier: "America/Los_Angeles")!
    private static let utc = TimeZone(identifier: "UTC")!

    private static let frozen = #"""
{
  "maya_moved": [
    {
      "id": "msg_181ba702a4774bc3870f5e37843f2228",
      "mentionsMe": false,
      "kind": "system",
      "body": "Alex moved Mon\u2019s Junior Development from 6 to 7:30 PM.",
      "createdAt": "2026-12-05T08:31:43.585Z",
      "mine": false,
      "fromCoach": false,
      "senderName": "",
      "senderUsername": null,
      "senderPhotoUrl": null,
      "system": null,
      "update": {
        "kind": "lesson_moved",
        "title": "Lesson moved",
        "action": null
      },
      "senderShownAs": null,
      "senderProfile": null
    }
  ],
  "coach_moved": [
    {
      "id": "msg_d1e6bc7b83b347acb9a4979c5f5b643d",
      "mentionsMe": false,
      "kind": "system",
      "body": "I moved Mon\u2019s Junior Development from 6 to 7:30 PM.",
      "createdAt": "2026-12-05T08:31:43.585Z",
      "mine": false,
      "fromCoach": false,
      "senderName": "",
      "senderUsername": null,
      "senderPhotoUrl": null,
      "system": null,
      "update": {
        "kind": "lesson_moved",
        "title": "Lesson moved",
        "action": null
      },
      "senderShownAs": null,
      "senderProfile": null
    }
  ],
  "maya_cancelled": [
    {
      "id": "msg_5dfa4ca47d0f481e961c08fba5d87e6a",
      "mentionsMe": false,
      "kind": "system",
      "body": "Alex cancelled Monday\u2019s 3.5 Doubles Clinic.",
      "createdAt": "2026-12-05T08:31:43.620Z",
      "mine": false,
      "fromCoach": false,
      "senderName": "",
      "senderUsername": null,
      "senderPhotoUrl": null,
      "system": null,
      "update": {
        "kind": "lesson_cancelled",
        "title": "Lesson cancelled",
        "action": null
      },
      "senderShownAs": null,
      "senderProfile": null
    }
  ],
  "dave_camp": [
    {
      "id": "msg_4b04040fbb844e2b884fdab867d7e754",
      "mentionsMe": false,
      "kind": "system",
      "body": "Alex cancelled Wed, Dec 16\u2019s Winter Junior Camp.",
      "createdAt": "2026-12-05T08:31:43.834Z",
      "mine": false,
      "fromCoach": false,
      "senderName": "",
      "senderUsername": null,
      "senderPhotoUrl": null,
      "system": null,
      "update": {
        "kind": "camp_day_cancelled",
        "title": "Camp cancelled",
        "action": null
      },
      "senderShownAs": null,
      "senderProfile": null
    }
  ]
}
"""#

    static let appSources: URL? = {
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { directory.deleteLastPathComponent() }
        let candidate = directory.appendingPathComponent("Vamoverse", isDirectory: true)
        return FileManager.default.fileExists(atPath: candidate.appendingPathComponent("InboxScreens.swift").path) ? candidate : nil
    }()

    private struct Expected {
        let key: String
        let body: String
        let kind: String
        let title: String
        let instant: String
    }

    private static let expected: [Expected] = [
        Expected(key: "maya_moved", body: "Alex moved Mon\u{2019}s Junior Development from 6 to 7:30 PM.", kind: "lesson_moved", title: "Lesson moved", instant: "2026-12-05T08:31:43.585Z"),
        Expected(key: "coach_moved", body: "I moved Mon\u{2019}s Junior Development from 6 to 7:30 PM.", kind: "lesson_moved", title: "Lesson moved", instant: "2026-12-05T08:31:43.585Z"),
        Expected(key: "maya_cancelled", body: "Alex cancelled Monday\u{2019}s 3.5 Doubles Clinic.", kind: "lesson_cancelled", title: "Lesson cancelled", instant: "2026-12-05T08:31:43.620Z"),
        Expected(key: "dave_camp", body: "Alex cancelled Wed, Dec 16\u{2019}s Winter Junior Camp.", kind: "camp_day_cancelled", title: "Camp cancelled", instant: "2026-12-05T08:31:43.834Z"),
    ]

    private static func instant(_ text: String) -> Date {
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return formatter.date(from: text)!
    }

    private static func decoded() throws -> [String: [ChatMessage]] {
        try VamoJSON.decoder().decode([String: [ChatMessage]].self, from: Data(frozen.utf8))
    }

    private static func row(_ key: String) throws -> ChatMessage {
        let rows = try #require(try decoded()[key])
        return try #require(rows.first)
    }

    private static func decode(_ object: [String: Any]) throws -> ChatMessage {
        try VamoJSON.decoder().decode(ChatMessage.self, from: JSONSerialization.data(withJSONObject: object))
    }

    private static func firstRowObject() throws -> [String: Any] {
        let all = try #require(try JSONSerialization.jsonObject(with: Data(frozen.utf8)) as? [String: [[String: Any]]])
        return try #require(all["maya_moved"]?.first)
    }

    private static func section(of text: String, from start: String, to end: String) -> String {
        guard let from = text.range(of: start), let to = text.range(of: end, range: from.upperBound..<text.endIndex) else { return "" }
        return String(text[from.lowerBound..<to.lowerBound])
    }

    @Test func theFrozenExamplesAreExactlyTheFourEmittedKindsOneRowEachWithTheFrozenKeySet() throws {
        let all = try #require(try JSONSerialization.jsonObject(with: Data(Self.frozen.utf8)) as? [String: [[String: Any]]])
        #expect(Set(all.keys) == Set(Self.expected.map(\.key)))
        let rowKeys: Set<String> = ["id", "mentionsMe", "kind", "body", "createdAt", "mine", "fromCoach", "senderName", "senderUsername", "senderPhotoUrl", "system", "update", "senderShownAs", "senderProfile"]
        for item in Self.expected {
            let rows = try #require(all[item.key], "\(item.key)")
            #expect(rows.count == 1, "\(item.key)")
            let object = try #require(rows.first)
            #expect(Set(object.keys) == rowKeys, "\(item.key)")
            for nullKey in ["senderUsername", "senderPhotoUrl", "system", "senderShownAs", "senderProfile"] { #expect(object[nullKey] is NSNull, "\(item.key) \(nullKey)") }
            let update = try #require(object["update"] as? [String: Any], "\(item.key)")
            #expect(Set(update.keys) == ["kind", "title", "action"] && update["action"] is NSNull, "\(item.key)")
        }
        let decoded = try Self.decoded()
        let ids = decoded.values.flatMap { $0.map(\.id) }
        #expect(ids.count == 4 && Set(ids).count == 4)
    }

    @Test func everyFrozenRowDecodesWithTheExistingDecoderAsTheNeutralGroupLineWithNoIdentityOrAction() throws {
        for item in Self.expected {
            let message = try Self.row(item.key)
            #expect(message.kind == "system", "\(item.key)")
            #expect(GroupRowStyle.of(kind: message.kind) == .neutralLine, "\(item.key)")
            #expect(message.senderName.isEmpty && message.senderPhotoUrl == nil && message.senderShownAs == nil && message.senderProfile == nil, "\(item.key)")
            #expect(!message.mine && !message.isAnnouncement && message.mentionSpans == nil, "\(item.key)")
            #expect(message.updateKind == item.kind && message.updateTitle == item.title && message.updateAction == nil, "\(item.key)")
        }
    }

    @Test func theBodyIsTheServerGeneratedTextAndTheTimeIsTheStoredInstantInTheViewersZone() throws {
        let la = ChatMessageTime.calendar(Self.la)
        let utc = ChatMessageTime.calendar(Self.utc)
        let later = Self.instant("2026-12-07T20:00:00.000Z")
        let nextYear = Self.instant("2027-01-10T20:00:00.000Z")
        for item in Self.expected {
            let message = try Self.row(item.key)
            #expect(message.body == item.body && message.displayString == item.body && String(message.displayText.characters) == item.body, "\(item.key)")
            #expect(abs(message.createdAt.timeIntervalSince(Self.instant(item.instant))) < 0.001, "\(item.key)")
            #expect(ChatMessageTime.text(message.createdAt, now: message.createdAt, calendar: la) == "12:31 AM", "\(item.key)")
            #expect(ChatMessageTime.text(message.createdAt, now: message.createdAt, calendar: utc) == "8:31 AM", "\(item.key)")
            #expect(ChatMessageTime.text(message.createdAt, now: later, calendar: la) == "Dec 5, 12:31 AM", "\(item.key)")
            #expect(ChatMessageTime.text(message.createdAt, now: nextYear, calendar: la) == "Dec 5, 2026, 12:31 AM", "\(item.key)")
        }
    }

    @Test func theCoachAndMemberViewsOfOneMoveDifferOnlyInTheServerBodyAndShareTheKindTitleAndStoredTime() throws {
        let member = try Self.row("maya_moved")
        let coach = try Self.row("coach_moved")
        #expect(member.id != coach.id && member.body != coach.body)
        #expect(member.body.hasPrefix("Alex moved ") && coach.body.hasPrefix("I moved "))
        #expect(member.updateKind == coach.updateKind && member.updateTitle == coach.updateTitle && member.createdAt == coach.createdAt)
        #expect(GroupRowStyle.of(kind: member.kind) == GroupRowStyle.of(kind: coach.kind) && GroupRowStyle.of(kind: coach.kind) == .neutralLine)
        #expect(!coach.mine && coach.senderName.isEmpty && coach.senderProfile == nil && coach.senderPhotoUrl == nil)
    }

    @Test func anUnknownFutureKindWithANullActionAndRowsWithoutTheUpdateObjectStillDecodeAsTheNeutralLine() throws {
        var future = try Self.firstRowObject()
        future["update"] = ["kind": "future_group_event", "title": "Something new", "action": NSNull()] as [String: Any]
        let unknown = try Self.decode(future)
        #expect(unknown.kind == "system" && unknown.updateKind == "future_group_event" && unknown.updateTitle == "Something new" && unknown.updateAction == nil)
        #expect(GroupRowStyle.of(kind: unknown.kind) == .neutralLine && unknown.body == Self.expected[0].body)

        var shell = try Self.firstRowObject()
        shell["update"] = NSNull()
        shell["system"] = ["kind": "future_system_line"] as [String: Any]
        let intro = try Self.decode(shell)
        #expect(intro.kind == "system" && intro.updateKind == nil && intro.updateTitle == nil && intro.updateAction == nil)
        #expect(GroupRowStyle.of(kind: intro.kind) == .neutralLine && intro.senderName.isEmpty && intro.senderPhotoUrl == nil)

        var bare = try Self.firstRowObject()
        bare.removeValue(forKey: "update")
        bare.removeValue(forKey: "system")
        let plain = try Self.decode(bare)
        #expect(plain.kind == "system" && plain.updateKind == nil && GroupRowStyle.of(kind: plain.kind) == .neutralLine)
    }

    @Test func aTextRowOrAnAnnouncementWithTheSameEnvelopeIsNeverTheNeutralLine() throws {
        var text = try Self.firstRowObject()
        text["kind"] = "text"
        text["update"] = NSNull()
        text["senderName"] = "Maya Chen"
        text["mine"] = false
        let member = try Self.decode(text)
        #expect(member.kind == "text" && GroupRowStyle.of(kind: member.kind) == .bubble)
        text["isAnnouncement"] = true
        let announcement = try Self.decode(text)
        #expect(announcement.isAnnouncement && GroupRowStyle.of(kind: announcement.kind) == .bubble)
    }

    @Test(.enabled(if: GroupSystemEmitWireTests.appSources != nil)) func theGroupBranchStillDrawsOnlyTheRowsOwnBodyAndStoredTimeAndNoAppSourceNamesOrComposesTheEmittedKinds() throws {
        let root = try #require(Self.appSources)
        let inbox = try String(contentsOf: root.appendingPathComponent("InboxScreens.swift"), encoding: .utf8)
        let line = Self.section(of: inbox, from: "    private func groupNeutralLine(", to: "    @ViewBuilder\n    private func groupBubbleBody(")
        #expect(line.components(separatedBy: "Text(viewerLine(message, viewerId: viewerId))").count - 1 == 2 && line.components(separatedBy: "updateTimeNote(message)").count - 1 == 3)
        #expect(inbox.contains("private func viewerLine(_ message: ChatMessage, viewerId: String?) -> String {\n    ViewerName.text(message.body, spans: message.personSpans, viewerId: viewerId)\n}"), "the row's own body, only the reader's name becomes You")
        let time = Self.section(of: inbox, from: "private func updateTimeNote(_ message: ChatMessage) -> some View {", to: "\n}\n")
        #expect(time.contains("ChatMessageTime.text(message.createdAt, now: Date(), calendar: ChatMessageTime.calendar())"))
        #expect(line.components(separatedBy: "Button {").count - 1 == 2 && line.contains("Button { activateUpdate(message.id, expecting: link, rendered: rendered) } label: {") && line.contains("Button { activateUpdate(message.id, expecting: secondLink, rendered: rendered) } label: {"), "the only taps are the two links the server sent with the row")
        #expect(line.contains("let link = ChatRowCopy.actionLink(message, coachSide: coachSide)") && line.contains("message.secondAction.flatMap({ ChatRowCopy.recapLink($0, coachSide: coachSide, focus: ChatRowCopy.focusRef(message)) })"))
        for token in ["updateTitle", "senderName", "Avatar", "NavigationLink", "contextMenu"] { #expect(!line.contains(token), "\(token)") }
        let names = try FileManager.default.contentsOfDirectory(atPath: root.path).filter { $0.hasSuffix(".swift") }
        #expect(names.count > 20)
        for name in names {
            let text = try String(contentsOf: root.appendingPathComponent(name), encoding: .utf8)
            for token in ["lesson_moved", "lesson_cancelled", "camp_day_cancelled", "court_changed", "camp_day_plan", "Lesson moved", "Lesson cancelled", "Camp cancelled"] {
                #expect(!text.contains(token), "\(name) \(token)")
            }
        }
    }
}
