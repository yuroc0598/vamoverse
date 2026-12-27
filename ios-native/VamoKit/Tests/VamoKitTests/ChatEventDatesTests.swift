import Foundation
import Testing
@testable import VamoKit

struct ChatEventDatesTests {
    private func text(_ a: String, _ b: String) -> String? { ChatEventDates.text(startDate: a, endDate: b) }
    private func spoken(_ a: String, _ b: String) -> String? { ChatEventDates.spoken(startDate: a, endDate: b) }

    @Test func theApprovedExamplesRenderExactly() {
        #expect(text("2026-12-12", "2026-12-12") == "Dec 12")
        #expect(text("2026-12-28", "2026-12-30") == "Dec 28–30")
        #expect(text("2026-06-15", "2026-08-14") == "Jun 15–Aug 14")
        #expect(text("2026-12-30", "2027-01-02") == "Dec 30, 2026–Jan 2, 2027")
    }

    @Test func theEdgesOfEachShape() {
        #expect(text("2026-01-01", "2026-01-31") == "Jan 1–31")
        #expect(text("2026-01-31", "2026-02-01") == "Jan 31–Feb 1")
        #expect(text("2026-12-31", "2027-12-31") == "Dec 31, 2026–Dec 31, 2027")
        #expect(text("2026-12-31", "2027-01-01") == "Dec 31, 2026–Jan 1, 2027")
        #expect(text("2028-02-29", "2028-02-29") == "Feb 29")
        #expect(text("2028-02-27", "2028-03-01") == "Feb 27–Mar 1")
        #expect(text("2026-05-09", "2026-05-09") == "May 9", "no leading zero on the day")
    }

    @Test func theTextIsPureCivilDatesWithNoTimeZoneOrDeviceClockInTheSource() throws {
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<2 { directory.deleteLastPathComponent() }
        let file = directory.deletingLastPathComponent().appendingPathComponent("Sources/VamoKit/ChatEventDates.swift")
        let source = try #require(try? String(contentsOf: file, encoding: .utf8))
        for banned in ["TimeZone.current", "TimeZone.default", "Date()", "DateFormatter", "Calendar.current", "Locale.current", ".autoupdatingCurrent"] { #expect(!source.contains(banned), "\(banned)") }
        #expect(source.contains("calendar.timeZone = TimeZone(identifier: \"UTC\")!"), "the only calendar work is a UTC month-length check")
    }

    @Test func aSpanIsOnlyShownWhenBothDatesAreRealAndOrdered() {
        for bad in ["", "2026-13-01", "2026-00-10", "2026-02-30", "2027-02-29", "2026-1-5", "26-01-05", "2026-01-5", "2026/01/05", "2026-01-05T00:00:00Z", "abc", "2026-01-05 "] {
            #expect(text(bad, "2026-12-30") == nil, "\(bad)")
            #expect(text("2026-12-01", bad) == nil, "\(bad)")
        }
        #expect(text("2026-12-30", "2026-12-28") == nil, "an end before the start is not guessed")
        #expect(text("2027-01-01", "2026-12-31") == nil)
    }

    @Test func theSpokenFormReadsTheWholeRangeInWords() {
        #expect(spoken("2026-12-12", "2026-12-12") == "December 12")
        #expect(spoken("2026-12-28", "2026-12-30") == "December 28 to 30")
        #expect(spoken("2026-06-15", "2026-08-14") == "June 15 to August 14")
        #expect(spoken("2026-12-30", "2027-01-02") == "December 30, 2026 to January 2, 2027")
        #expect(spoken("2026-12-30", "2026-12-28") == nil)
    }

    private func decode(_ json: String) throws -> MessageThread {
        try VamoJSON.decoder().decode(MessageThread.self, from: Data(json.utf8))
    }

    private func row(kind: String = "event", extra: String = "") -> String {
        "{\"id\":\"t1\",\"kind\":\"\(kind)\",\"title\":\"Camp\",\"subtitle\":\"Dec 28–30\",\"past\":false,\"muted\":false,\"lastMessageAt\":\"2026-12-01T18:00:00Z\",\"lastMessage\":\"Hi\",\"lastMessageMine\":false,\"photoTiles\":[],\"unread\":2,\"swipeLeft\":\"mute\"\(extra)}"
    }

    @Test func theServerShapeDecodesWithAndWithoutEventDates() throws {
        let with = try decode(row(extra: ",\"eventDates\":{\"startDate\":\"2026-12-28\",\"endDate\":\"2026-12-30\"}"))
        #expect(with.eventDates == ThreadEventDates(startDate: "2026-12-28", endDate: "2026-12-30"))
        #expect(with.eventDateText == "Dec 28–30" && with.eventDateSpoken == "December 28 to 30")
        #expect(with.lastMessageAt != nil && with.subtitle == "Dec 28–30" && with.unread == 2)
        let without = try decode(row())
        #expect(without.eventDates == nil && without.eventDateText == nil && without.lastMessageAt != nil)
    }

    @Test func missingOrBrokenMetadataNeverBreaksTheRowAndKeepsTheTimeFallback() throws {
        for extra in [",\"eventDates\":null", ",\"eventDates\":{}", ",\"eventDates\":{\"startDate\":\"2026-12-28\"}", ",\"eventDates\":{\"startDate\":5,\"endDate\":6}", ",\"eventDates\":\"x\"", ",\"eventDates\":[]"] {
            let thread = try decode(row(extra: extra))
            #expect(thread.eventDates == nil && thread.eventDateText == nil, "\(extra)")
            #expect(thread.id == "t1" && thread.lastMessageAt != nil)
        }
        let unreal = try decode(row(extra: ",\"eventDates\":{\"startDate\":\"2026-12-30\",\"endDate\":\"2026-12-28\"}"))
        #expect(unreal.eventDates != nil && unreal.eventDateText == nil && unreal.eventDateSpoken == nil, "an impossible span falls back to the time")
    }

    @Test func onlyEventRowsEverShowDates() throws {
        let dates = ",\"eventDates\":{\"startDate\":\"2026-12-28\",\"endDate\":\"2026-12-30\"}"
        for kind in ["direct", "pair", "group", "offering", "coach"] {
            #expect(try decode(row(kind: kind, extra: dates)).eventDateText == nil, "\(kind)")
        }
        #expect(try decode(row(kind: "event", extra: dates)).eventDateText == "Dec 28–30")
    }

    @Test func theLocalChangeCopiesKeepTheDatesAndEverythingElse() throws {
        let thread = MessageThread(id: "t1", kind: "event", title: "Camp", subtitle: "Dec 28–30", lastMessageAt: Date(timeIntervalSince1970: 1_800_000_000), lastMessage: "Hi", unread: 2, swipeLeft: "mute", eventDates: ThreadEventDates(startDate: "2026-12-28", endDate: "2026-12-30"))
        let read = thread.with(unread: 0)
        let muted = thread.with(muted: true, swipeLeft: "unmute")
        for copy in [read, muted] {
            #expect(copy.eventDates == thread.eventDates && copy.eventDateText == "Dec 28–30")
            #expect(copy.lastMessageAt == thread.lastMessageAt && copy.subtitle == thread.subtitle && copy.title == thread.title && copy.kind == thread.kind)
        }
        #expect(read.unread == 0 && muted.muted && muted.swipeLeft == "unmute")
        #expect(MessageThread(id: "x", kind: "direct", title: "Dave").eventDates == nil, "the new init argument defaults to nil for every existing caller")
    }
}

struct ChatEventDatesWiringTests {
    private static let appSources: URL? = {
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { directory.deleteLastPathComponent() }
        let candidate = directory.appendingPathComponent("Vamoverse", isDirectory: true)
        return FileManager.default.fileExists(atPath: candidate.appendingPathComponent("ChatLook.swift").path) ? candidate : nil
    }()

    private static func source(_ name: String) -> String {
        guard let root = appSources else { return "" }
        return (try? String(contentsOf: root.appendingPathComponent(name), encoding: .utf8)) ?? ""
    }

    @Test(.enabled(if: ChatEventDatesWiringTests.appSources != nil)) func theTrailingCellShowsTheTimeOnTopAndEventDatesBelowWhenTheyExistAndNothingElseMoved() {
        let inbox = Self.source("InboxScreens.swift")
        #expect(inbox.contains("if showsEventDates, let dates = thread.eventDateText {"))
        #expect(inbox.contains("if let at = thread.lastMessageAt { ChatRowTime(at: at) }"))
        #expect(inbox.contains("ChatRowEventDates(text: dates, spoken: thread.eventDateSpoken)"))
        #expect(inbox.contains("private func threadRow(_ thread: MessageThread, showsEventDates: Bool = true, pins: [String] = [], seriesChild: Bool = false) -> some View {"))
        let row = inbox.components(separatedBy: "private func threadLink(_ thread: MessageThread, showsEventDates: Bool, seriesChild: Bool = false) -> some View {").dropFirst().first?.components(separatedBy: "private func pinHandle(thread: MessageThread, pins: [String]) -> some View {").first ?? ""
        #expect(!row.isEmpty)
        #expect(row.components(separatedBy: "ChatRowEventDates(").count - 1 == 1 && row.components(separatedBy: "ChatRowTime(at: at)").count - 1 == 2)
        #expect(inbox.contains("if thread.muted { Image(systemName: \"bell.slash.fill\")") && inbox.contains("Text(ChatList.preview(thread)).chatRowPreviewFont()"))
        #expect(inbox.contains("Text(seriesChild ? ChatList.childRowTitle(title: thread.title, startsAt: thread.sessionStartsAt, endsAt: thread.sessionEndsAt, timeZone: thread.sessionTimezone) : thread.title).chatRowTitleFont().chatNameWeight(unread: thread.unread)"))
        let look = Self.source("ChatLook.swift")
        let view = look.components(separatedBy: "struct ChatRowEventDates: View {").dropFirst().first?.components(separatedBy: "struct ChatRowMetrics").first ?? ""
        #expect(view.contains(".multilineTextAlignment(.trailing)") && view.contains(".fixedSize(horizontal: false, vertical: true)") && view.contains(".layoutPriority(1)"))
        #expect(view.contains(".accessibilityLabel(spoken ?? text)") && !view.contains("lineLimit") && !view.contains("truncationMode") && !view.contains("minimumScaleFactor"), "wraps, never clips or shrinks")
    }

    @Test(.enabled(if: ChatEventDatesWiringTests.appSources != nil)) func searchResultsAndTheGroupAndEventHeadersDoNotUseTheNewDates() {
        for name in ["ChatSearchScreen.swift", "ChatSearchBand.swift", "GroupDetailsScreen.swift", "GroupDetailsEditScreen.swift", "MeScreen.swift", "SettingsScreens.swift"] {
            let text = Self.source(name)
            #expect(!text.contains("eventDates") && !text.contains("eventDateText") && !text.contains("ChatRowEventDates"), "\(name)")
        }
        let inbox = Self.source("InboxScreens.swift")
        #expect(inbox.components(separatedBy: "eventDateText").count - 1 == 1, "only the Chat-list row reads it")
        #expect(inbox.contains("if !result.threads.isEmpty { Section { ForEach(result.threads) { threadRow($0, showsEventDates: false) } } }"), "search results keep the message time")
        #expect(inbox.contains("ForEach(ChatList.chatThreadRows(sections.threads)) { row in") && inbox.contains("case .thread(let thread): threadRow(thread, pins: pins)"), "one ordinary list: ended chats stay in it until Delete or Leave")
        #expect(inbox.contains("case .series(let group):") && inbox.contains("seriesRow(group, expanded: true)"))
    }

    @Test(.enabled(if: ChatEventDatesWiringTests.appSources != nil)) func chatDetailsOpensTheSameCalendarScreenForTheNextOccurrence() {
        let inbox = Self.source("InboxScreens.swift")
        for token in ["fullDetailsLink(thread, session: session, coachSide: coachSide, eventDetails: capabilities.enabled(.eventDetails))", "return eventDetails ? .manageSession(id: dayId) : .eventAttendance(eventId: eventId, dayId: dayId)", "return .manageSession(id: sid)", ".registration(id: reg, token: nil)", ".booking(id: booking, token: nil)"] {
            #expect(inbox.contains(token), "\(token)")
        }
    }
}
