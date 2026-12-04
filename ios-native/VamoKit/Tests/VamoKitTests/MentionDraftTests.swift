import Foundation
import Testing
@testable import VamoKit

struct MentionDraftTests {
    @Test func selectionIsExplicitEvenWithDuplicateLabelsAndPlainLookalikes() throws {
        var draft = MentionDraft(text: "@Sam.Lee hi @Sa")
        let query = try #require(draft.query(at: draft.text.utf16.count))
        let chosen = draft.select(ref: "opaque_b", label: "Sam Lee", query: query, caret: draft.text.utf16.count)
        let caret = try #require(chosen)
        #expect(draft.text == "@Sam.Lee hi @Sam.Lee ")
        #expect(draft.refs == ["opaque_b"])
        #expect(draft.query(at: caret.location) == nil)
        #expect(draft.body(replacingSelectionsWith: "@member") == "@Sam.Lee hi @member")
    }

    @Test func exactEditDistinguishesIdenticalOccurrencesAndPastedLookalikes() throws {
        var draft = MentionDraft(text: "@Al")
        var query = try #require(draft.query(at: 3))
        _ = draft.select(ref: "first", label: "Alex", query: query, caret: 3)
        draft.edit(range: NSRange(location: 6, length: 0), replacement: "@Al", result: "@Alex @Al")
        query = try #require(draft.query(at: 9))
        _ = draft.select(ref: "second", label: "Alex", query: query, caret: 9)
        #expect(draft.refs == ["first", "second"])
        draft.edit(range: NSRange(location: 0, length: 5), replacement: "@Alex", result: draft.text)
        #expect(draft.refs == ["second"])
        draft.edit(range: NSRange(location: 6, length: 6), replacement: "", result: "@Alex ")
        #expect(draft.refs.isEmpty)
    }

    @Test func shiftsByUTF16AndIgnoresUnprovenEdits() throws {
        var draft = MentionDraft(text: "🎾 @J")
        let query = try #require(draft.query(at: 5))
        _ = draft.select(ref: "member", label: "José", query: query, caret: 5)
        draft.edit(range: NSRange(location: 0, length: 0), replacement: "🙂 ", result: "🙂 🎾 @José ")
        #expect(draft.refs == ["member"])
        #expect(draft.body(replacingSelectionsWith: "@member") == "🙂 🎾 @member")
        draft.edit(range: NSRange(location: 0, length: 0), replacement: "?", result: "🙂 🎾 @José !")
        #expect(draft.refs.isEmpty)
        #expect(draft.unverified)
        draft.edit(range: NSRange(location: 0, length: draft.text.utf16.count), replacement: "Hi", result: "Hi")
        #expect(!draft.unverified)
    }

    @Test func pickerDecodesOpaqueRowsAndTheRequestKeepsMentionsOptional() throws {
        let data = Data(#"{"members":[{"label":"Sam Lee","mention":"opaque-a","photoUrl":null}]}"#.utf8)
        let picker = try JSONDecoder().decode(GroupMembership.self, from: data)
        #expect(picker.members.first?.mention == "opaque-a")
        #expect(picker.members.first?.label == "Sam Lee")
        #expect(picker.members.first?.photoUrl == nil)
        let plain = try JSONEncoder().encode(SendMessageInput(threadId: "thread", body: "@Sam.Lee"))
        let selected = try JSONEncoder().encode(SendMessageInput(threadId: "thread", body: "@member", mentions: ["opaque-a"]))
        let query = try JSONEncoder().encode(ThreadIdInput(threadId: "thread", mentionPicker: true))
        let p = try #require(JSONSerialization.jsonObject(with: plain) as? [String: Any])
        let s = try #require(JSONSerialization.jsonObject(with: selected) as? [String: Any])
        let q = try #require(JSONSerialization.jsonObject(with: query) as? [String: Any])
        #expect(p["mentions"] == nil)
        #expect(s["mentions"] as? [String] == ["opaque-a"])
        #expect(q["mentionPicker"] as? Bool == true)
    }

    @Test func twoOccurrencesKeepOneRefUntilBothAreGone() throws {
        var draft = MentionDraft(text: "@A")
        let first = try #require(draft.query(at: 2))
        _ = draft.select(ref: "same", label: "Alex", query: first, caret: 2)
        draft.edit(range: NSRange(location: 6, length: 0), replacement: "@A", result: "@Alex @A")
        let second = try #require(draft.query(at: 8))
        _ = draft.select(ref: "same", label: "Alex", query: second, caret: 8)
        #expect(draft.refs == ["same"])
        draft.edit(range: NSRange(location: 0, length: 6), replacement: "", result: "@Alex ")
        #expect(draft.refs == ["same"])
        draft.edit(range: NSRange(location: 0, length: 6), replacement: "", result: "")
        #expect(draft.refs.isEmpty)
    }
}
