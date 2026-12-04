import Foundation
import Testing
@testable import VamoKit

struct MentionSpansTests {
    private func chosen(_ prefix: String, ref: String, label: String, typed: String = "@J") throws -> MentionDraft {
        var draft = MentionDraft(text: prefix + typed)
        let caret = draft.text.utf16.count
        let query = try #require(draft.query(at: caret))
        let selected = draft.select(ref: ref, label: label, query: query, caret: caret)
        #expect(selected != nil)
        return draft
    }

    private func slice(_ body: String, _ span: MentionSpanInput) -> String {
        (body as NSString).substring(with: NSRange(location: span.start, length: span.end - span.start))
    }

    private static func message(_ body: String, spans: Any?, kind: String? = "text") throws -> ChatMessage {
        var object: [String: Any] = ["id": "msg_1", "senderName": "Alex", "body": body, "createdAt": "2026-12-03T10:00:00.000Z", "mine": false]
        if let kind { object["kind"] = kind }
        if let spans { object["mentionSpans"] = spans }
        return try VamoJSON.decoder().decode(ChatMessage.self, from: JSONSerialization.data(withJSONObject: object))
    }

    private static func pin(_ text: String, kind: String = "message", spans: Any?) throws -> PinRecord {
        var object: [String: Any] = ["id": "gpn_1", "kind": kind, "label": "Pinned message", "text": text, "sentAt": "2026-12-03T10:00:00.000Z",
                                     "author": ["label": "Alex", "photoUrl": NSNull(), "coach": true, "shownAs": "real"] as [String: Any],
                                     "jump": ["messageId": "msg_1"]]
        if let spans { object["mentionSpans"] = spans }
        return try VamoJSON.decoder().decode(PinRecord.self, from: JSONSerialization.data(withJSONObject: object))
    }

    private static func span(_ start: Int, _ end: Int, _ label: String) -> [String: Any] { ["start": start, "end": end, "label": label] }

    @Test func aSingleSelectionSendsItsOpaqueRefAndTheZeroBasedHalfOpenRangeOfTheStoredToken() throws {
        let draft = try chosen("", ref: "opaque_a", label: "Sam Lee", typed: "@Sa")
        let out = draft.outgoing()
        #expect(out.body == "@member")
        #expect(out.refs == ["opaque_a"])
        #expect(out.spans == [MentionSpanInput(ref: "opaque_a", start: 0, end: 7)])
        #expect(out.body == draft.body(replacingSelectionsWith: "@member"))
    }

    @Test func offsetsCountUTF16UnitsAcrossSurrogatePairsAndShiftByTheTrimmedLeadingWhitespace() throws {
        let draft = try chosen("  \u{1F3BE} ", ref: "opaque_a", label: "José")
        let out = draft.outgoing()
        #expect(out.body == "\u{1F3BE} @member")
        let span = try #require(out.spans.first)
        #expect(span.start == 3 && span.end == 10)
        #expect(slice(out.body, span) == "@member")
        #expect(out.body == draft.body(replacingSelectionsWith: "@member"))
    }

    @Test func combiningAndJoinedEmojiBeforeTheMentionKeepExactUTF16Offsets() throws {
        let family = "\u{1F468}\u{200D}\u{1F469}\u{200D}\u{1F467}"
        let draft = try chosen("e\u{301} \(family) ", ref: "opaque_a", label: "Zoë")
        let out = draft.outgoing()
        let span = try #require(out.spans.first)
        #expect(span.start == (("e\u{301} \(family) ") as NSString).length)
        #expect(slice(out.body, span) == "@member")
    }

    @Test func duplicateMentionsOfOnePersonKeepOneRefAndOneSpanPerOccurrence() throws {
        var draft = try chosen("", ref: "first", label: "Alex", typed: "@Al")
        draft.edit(range: NSRange(location: 6, length: 0), replacement: "@Al", result: "@Alex @Al")
        let query = try #require(draft.query(at: 9))
        _ = draft.select(ref: "first", label: "Alex", query: query, caret: 9)
        let out = draft.outgoing()
        #expect(out.body == "@member @member")
        #expect(out.refs == ["first"])
        #expect(out.spans == [MentionSpanInput(ref: "first", start: 0, end: 7), MentionSpanInput(ref: "first", start: 8, end: 15)])
    }

    @Test func differentPeopleKeepOrderedSpansAndTextTypedAroundThemShiftsThem() throws {
        var draft = try chosen("", ref: "a", label: "Alex", typed: "@Al")
        draft.edit(range: NSRange(location: 6, length: 0), replacement: "\u{1F3BE} @Bo", result: "@Alex \u{1F3BE} @Bo")
        let query = try #require(draft.query(at: 12))
        _ = draft.select(ref: "b", label: "Bo", query: query, caret: 12)
        draft.edit(range: NSRange(location: 0, length: 0), replacement: "\u{1F642} ", result: "\u{1F642} " + draft.text)
        let out = draft.outgoing()
        #expect(out.refs == ["a", "b"])
        #expect(out.body == "\u{1F642} @member \u{1F3BE} @member")
        #expect(out.spans.map(\.ref) == ["a", "b"])
        #expect(out.spans.allSatisfy { slice(out.body, $0) == "@member" })
        #expect(out.spans.map(\.start) == [3, 14])
    }

    @Test func unboundTypingAndPastedLookalikesNeverProduceRefsOrSpans() throws {
        let typed = MentionDraft(text: "@Sam.Lee and @member hi")
        let out = typed.outgoing()
        #expect(out.body == "@Sam.Lee and @member hi")
        #expect(out.refs.isEmpty && out.spans.isEmpty)
        var draft = try chosen("", ref: "a", label: "Alex", typed: "@Al")
        draft.edit(range: NSRange(location: 6, length: 0), replacement: "@member", result: "@Alex @member")
        let after = draft.outgoing()
        #expect(after.body == "@member @member")
        #expect(after.spans == [MentionSpanInput(ref: "a", start: 0, end: 7)])
        let editedInside = { () -> MentionDraft in
            var inside = draft
            inside.edit(range: NSRange(location: 2, length: 0), replacement: "x", result: "@Axlex @member")
            return inside
        }()
        #expect(editedInside.outgoing().spans.isEmpty && editedInside.outgoing().refs.isEmpty)
    }

    @Test func unverifiedOrReplacedDraftsLoseEverySpan() throws {
        var draft = try chosen("", ref: "a", label: "Alex", typed: "@Al")
        draft.replaceUnverified(with: "@Alex hello")
        let out = draft.outgoing()
        #expect(out.spans.isEmpty && out.refs.isEmpty && draft.unverified)
    }

    @Test func aCombiningMarkTypedRightAfterATokenDropsOnlyThatSpanAndKeepsTheRef() throws {
        var draft = try chosen("", ref: "a", label: "Alex", typed: "@Al")
        draft.edit(range: NSRange(location: 5, length: 0), replacement: "\u{301}", result: "@Alex\u{301} ")
        let out = draft.outgoing()
        #expect(out.body == "@member\u{301}")
        #expect(out.refs == ["a"])
        #expect(out.spans.isEmpty)
    }

    @Test func leadingAndTrailingByteOrderMarksAreTrimmedLikeTheServerAndOffsetsFollowTheFinalBody() throws {
        var draft = try chosen("\u{FEFF} \u{FEFF}\u{A0} ", ref: "opaque_a", label: "José")
        let end = draft.text.utf16.count
        draft.edit(range: NSRange(location: end, length: 0), replacement: "\u{FEFF}\t\u{FEFF}\u{85}\n", result: draft.text + "\u{FEFF}\t\u{FEFF}\u{85}\n")
        let out = draft.outgoing()
        #expect(out.body == "@member")
        #expect(out.refs == ["opaque_a"])
        #expect(out.spans == [MentionSpanInput(ref: "opaque_a", start: 0, end: 7)])
        let units = Array(out.body.utf16)
        #expect(units.first != 0xFEFF && units.last != 0xFEFF)
    }

    @Test func aByteOrderMarkBeforeTextAndAnEmojiShiftsTheSpanByTheTrimmedUnitsOnly() throws {
        var draft = try chosen("\u{FEFF}\u{1F3BE} ", ref: "opaque_a", label: "José")
        let end = draft.text.utf16.count
        draft.edit(range: NSRange(location: end, length: 0), replacement: "hi\u{FEFF}", result: draft.text + "hi\u{FEFF}")
        let out = draft.outgoing()
        #expect(out.body == "\u{1F3BE} @member hi")
        let span = try #require(out.spans.first)
        #expect(span.start == 3 && span.end == 10)
        #expect(slice(out.body, span) == "@member")
        #expect(out.spans.count == 1 && out.refs == ["opaque_a"])
    }

    @Test func interiorByteOrderMarksArePreservedAndStillOmitSpansTogetherWhenARecipientCannotBeRepresented() throws {
        var draft = try chosen("\u{FEFF} ", ref: "a", label: "Alex", typed: "@Al")
        let inserted = NSRange(location: draft.text.utf16.count, length: 0)
        draft.edit(range: inserted, replacement: "\u{FEFF}x", result: draft.text + "\u{FEFF}x")
        let out = draft.outgoing()
        #expect(out.body == "@member \u{FEFF}x")
        #expect(out.spans == [MentionSpanInput(ref: "a", start: 0, end: 7)])
        var broken = draft
        broken.edit(range: NSRange(location: 7, length: 0), replacement: "\u{301}", result: "\u{FEFF} @Alex\u{301} \u{FEFF}x")
        let fallback = broken.outgoing()
        #expect(fallback.refs == ["a"] && fallback.spans.isEmpty)
        #expect(fallback.body == "@member\u{301} \u{FEFF}x")
    }

    @Test func anyUnrepresentableOccurrenceOmitsTheWholeSpanArrayAndKeepsEveryLegacyRef() throws {
        var second = try chosen("", ref: "a", label: "Alex", typed: "@Al")
        second.edit(range: NSRange(location: 6, length: 0), replacement: "@Bo", result: "@Alex @Bo")
        let secondQuery = try #require(second.query(at: 9))
        _ = second.select(ref: "b", label: "Bo", query: secondQuery, caret: 9)
        let intact = second.outgoing()
        #expect(intact.spans.count == 2 && intact.refs == ["a", "b"])
        var droppedLast = second
        droppedLast.edit(range: NSRange(location: 9, length: 0), replacement: "\u{301}", result: "@Alex @Bo\u{301} ")
        let last = droppedLast.outgoing()
        #expect(last.body == "@member @member\u{301}")
        #expect(last.refs == ["a", "b"])
        #expect(last.spans.isEmpty)
        var droppedFirst = second
        droppedFirst.edit(range: NSRange(location: 5, length: 0), replacement: "\u{301}", result: "@Alex\u{301} @Bo ")
        let first = droppedFirst.outgoing()
        #expect(first.body == "@member\u{301} @member")
        #expect(first.refs == ["a", "b"])
        #expect(first.spans.isEmpty)
    }

    @Test func aDuplicatePersonWithOnlyOneUnrepresentableOccurrenceAlsoOmitsEverySpan() throws {
        var draft = try chosen("", ref: "a", label: "Alex", typed: "@Al")
        draft.edit(range: NSRange(location: 6, length: 0), replacement: "@Al", result: "@Alex @Al")
        let query = try #require(draft.query(at: 9))
        _ = draft.select(ref: "a", label: "Alex", query: query, caret: 9)
        draft.edit(range: NSRange(location: 11, length: 0), replacement: "\u{301}", result: "@Alex @Alex\u{301} ")
        let out = draft.outgoing()
        #expect(out.refs == ["a"])
        #expect(out.spans.isEmpty)
        #expect(out.body == "@member @member\u{301}")
    }

    @Test func theRequestOmitsSpansUnlessThereAreSomeAndEncodesRefStartEnd() throws {
        let plain = try JSONSerialization.jsonObject(with: JSONEncoder().encode(SendMessageInput(threadId: "t", body: "Hi"))) as? [String: Any]
        #expect(plain?["mentionSpans"] == nil && plain?["mentions"] == nil)
        let input = SendMessageInput(threadId: "t", body: "@member", mentions: ["a"], mentionSpans: [MentionSpanInput(ref: "a", start: 0, end: 7)])
        let object = try #require(JSONSerialization.jsonObject(with: JSONEncoder().encode(input)) as? [String: Any])
        let spans = try #require(object["mentionSpans"] as? [[String: Any]])
        #expect(object["mentions"] as? [String] == ["a"])
        #expect(spans.count == 1 && spans[0]["ref"] as? String == "a" && spans[0]["start"] as? Int == 0 && spans[0]["end"] as? Int == 7)
        #expect(Set(spans[0].keys) == ["ref", "start", "end"])
    }

    @Test func serverLabelsReplaceTheStoredTokenAtUTF16RangesIncludingMe() throws {
        let body = "Hi @member \u{1F3BE} @member"
        let message = try Self.message(body, spans: [Self.span(3, 10, "Me"), Self.span(14, 21, "Dave Smith")])
        #expect(message.displayString == "Hi @Me \u{1F3BE} @Dave Smith")
        #expect(message.mentionSpans?.count == 2)
        #expect(message.body == body)
        let runs = MentionText.runs(body: body, spans: message.mentionSpans)
        #expect(runs.filter(\.isMention).map(\.text) == ["@Me", "@Dave Smith"])
        #expect(runs.map(\.text).joined() == message.displayString)
    }

    @Test func mentionRunsAreBoldAndLabelsAreNeverParsedAsMarkdown() throws {
        let message = try Self.message("a @member b", spans: [Self.span(2, 9, "**x**")])
        #expect(message.displayString == "a @**x** b")
        let text = message.displayText
        #if canImport(Darwin)
        let bold = text.runs.filter { $0.inlinePresentationIntent == .stronglyEmphasized }.map { String(text[$0.range].characters) }
        #expect(bold == ["@**x**"])
        #endif
        #expect(String(text.characters) == "a @**x** b")
    }

    @Test func missingNilEmptyAndUnknownShapesKeepTheNeutralBody() throws {
        let body = "Hi @member"
        for spans in [nil, [] as [Any], NSNull(), "nope", 7, ["x"], [["start": 3, "end": 10]], [["start": "3", "end": 10, "label": "Me"]], [["start": 3.5, "end": 10, "label": "Me"]], [["start": 3, "end": 10, "label": 5]]] as [Any?] {
            let message = try Self.message(body, spans: spans)
            #expect(message.mentionSpans == nil)
            #expect(message.displayString == body)
            #expect(String(message.displayText.characters) == body)
        }
    }

    @Test func anyInvalidSpanDropsTheWholeProjection() throws {
        let body = "@member x @member \u{1F3BE}@member"
        let good = [Self.span(0, 7, "Me"), Self.span(10, 17, "Bo")]
        #expect(try Self.message(body, spans: good).mentionSpans?.count == 2)
        let cases: [[[String: Any]]] = [
            [Self.span(0, 7, "Me"), Self.span(10, 17, "Bo"), Self.span(18, 99, "Cy")],
            [Self.span(10, 17, "Bo"), Self.span(0, 7, "Me")],
            [Self.span(0, 7, "Me"), Self.span(6, 13, "Bo")],
            [Self.span(0, 7, "Me"), Self.span(0, 7, "Bo")],
            [Self.span(-1, 6, "Me")],
            [Self.span(7, 7, "Me")],
            [Self.span(8, 7, "Me")],
            [Self.span(1, 8, "Me")],
            [Self.span(0, 6, "Me")],
            [Self.span(0, 7, "")],
            [Self.span(0, 7, "@Me")],
            [Self.span(0, 7, " Me")],
            [Self.span(0, 7, "Me ")],
            [Self.span(0, 7, "M\ne")],
            [Self.span(0, 7, "M\u{0}e")],
            [Self.span(19, 26, "Me")],
            [Self.span(20, 28, "Me")],
        ]
        for spans in cases {
            let message = try Self.message(body, spans: spans)
            #expect(message.mentionSpans == nil, "\(spans)")
            #expect(message.displayString == body, "\(spans)")
        }
    }

    @Test func spansThatSplitASurrogatePairOrAGraphemeClusterAreRejected() throws {
        let emoji = "\u{1F3BE}@member"
        #expect(try Self.message(emoji, spans: [Self.span(2, 9, "Me")]).displayString == "\u{1F3BE}@Me")
        #expect(try Self.message(emoji, spans: [Self.span(1, 8, "Me")]).mentionSpans == nil)
        let combining = "@member\u{301}"
        #expect(try Self.message(combining, spans: [Self.span(0, 7, "Me")]).mentionSpans == nil)
        let prefixed = "e\u{301}@member"
        #expect(try Self.message(prefixed, spans: [Self.span(2, 9, "Me")]).displayString == "e\u{301}@Me")
        let text = "\u{1F3BE}x" as NSString
        #expect(!MentionText.aligned(NSRange(location: 1, length: 1), in: text))
        #expect(MentionText.aligned(NSRange(location: 0, length: 2), in: text))
        #expect(!MentionText.aligned(NSRange(location: 0, length: 1), in: text))
    }

    @Test func nonTextMessagesAndUnknownFieldsStayCompatible() throws {
        let system = try Self.message("@member", spans: [Self.span(0, 7, "Me")], kind: "update")
        #expect(system.mentionSpans == nil && system.displayString == "@member")
        let unknown = try Self.message("@member", spans: [Self.span(0, 7, "Me")], kind: nil)
        #expect(unknown.displayString == "@Me")
        let data = Data(#"{"id":"m","senderName":"A","body":"@member","createdAt":"2026-12-03T10:00:00.000Z","mine":true,"kind":"text","futureField":{"a":1},"mentionSpans":[{"start":0,"end":7,"label":"Me","extra":true,"userId":"u"}]}"#.utf8)
        let decoded = try VamoJSON.decoder().decode(ChatMessage.self, from: data)
        #expect(decoded.displayString == "@Me")
    }

    @Test func historicalTextIsNeverBoundWithoutSpans() throws {
        let message = try Self.message("Thanks @Dave and @member", spans: nil)
        #expect(message.displayString == "Thanks @Dave and @member")
        let rawLookalike = try Self.message("Thanks @Dave and @member", spans: [Self.span(0, 7, "Me")])
        #expect(rawLookalike.mentionSpans == nil)
    }

    @Test func pinnedMessageRecordsProjectServerLabelsAndAnnouncementsStayNeutral() throws {
        let body = "See @member at \u{1F3BE} 5"
        let record = try Self.pin(body, spans: [Self.span(4, 11, "Me")])
        #expect(record.displayString == "See @Me at \u{1F3BE} 5")
        #expect(record.text == body)
        let bad = try Self.pin(body, spans: [Self.span(3, 10, "Me")])
        #expect(bad.mentionSpans == nil && bad.displayString == body)
        let malformed = try Self.pin(body, spans: "x")
        #expect(malformed.mentionSpans == nil && malformed.displayString == body)
        let none = try Self.pin(body, spans: nil)
        #expect(none.mentionSpans == nil && none.displayString == body)
        let announcement = try Self.pin(body, kind: "announcement", spans: [Self.span(4, 11, "Me")])
        #expect(announcement.mentionSpans == nil && announcement.displayString == body)
        let page = GroupRecordPage<PinRecord>(items: [record], next: nil)
        #expect(GroupRecords.pinBar(page)?.pin.displayString == "See @Me at \u{1F3BE} 5")
    }
}
