import Foundation
import Testing
@testable import VamoKit

struct ClassChatsTests {
    private func date(_ id: String, _ day: String, past: Bool = false, start: Date? = nil) -> MessageThread {
        MessageThread(id: id, kind: "offering", title: "3.5 Doubles Clinic · \(day)", past: past, sessionId: "ses_\(id)", offeringId: "off_1", sessionStartsAt: start)
    }

    private func series(_ id: String = "s") -> MessageThread {
        MessageThread(id: id, kind: "offering", title: "3.5 Doubles Clinic", lastMessage: "See all", unread: 1, offeringId: "off_1")
    }

    @Test func theSeriesChatIsTheOfferingRowWithoutASession() {
        #expect(ClassChats.isSeriesChat(series()))
        #expect(!ClassChats.isSeriesChat(date("a", "Thu Dec 17")))
        #expect(!ClassChats.isSeriesChat(MessageThread(id: "d", kind: "direct", title: "Dave Kim")))
    }

    @Test func theGeneralChatFoldsIntoItsSeriesOnTheList() {
        let rows = ChatList.chatThreadRows([date("a", "Wed Dec 16"), series(), date("b", "Thu Dec 17")])
        #expect(rows.count == 1)
        guard case .series(let group) = rows.first else { Issue.record("dates fold with the series chat"); return }
        #expect(group.series?.id == "s" && group.dates.count == 2 && group.unread == 1)
        #expect(group.title == "3.5 Doubles Clinic")
    }

    @Test func theSeriesChatAloneOpensItsDatesFromTheServer() {
        let rows = ChatList.chatThreadRows([series()])
        #expect(rows.count == 1)
        guard case .series(let group) = rows.first else { Issue.record("a lone series chat is a shell for its dates"); return }
        #expect(group.series?.id == "s" && group.dates.isEmpty && group.unread == 1)
        #expect(group.title == "3.5 Doubles Clinic")
    }

    @Test func theModeFallsBackToDatesWithoutAServerWord() {
        #expect(ClassChats.modeOf(chat: "one", dates: []) == .one)
        #expect(ClassChats.modeOf(chat: "dates", dates: []) == .dates)
        #expect(ClassChats.modeOf(chat: nil, dates: []) == .dates)
        let archived = ThreadDate(date: "2026-11-15", archived: true)
        #expect(ClassChats.modeOf(chat: nil, dates: [archived]) == .one)
        let open = ThreadDate(date: "2026-12-17", threadId: "t")
        #expect(ClassChats.modeOf(chat: nil, dates: [open]) == .dates)
        #expect(ClassChats.comingDateRows([archived, open]).map(\.date) == ["2026-12-17"])
        #expect(ClassChats.datesPill(1) == "1 date" && ClassChats.datesPill(3) == "3 dates")
    }

    @Test func comingDatesSortFirstAndPastOnesLast() {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "UTC")!
        func day(_ day: Int) -> Date { calendar.date(from: DateComponents(year: 2026, month: 12, day: day, hour: 17))! }
        let rows = ChatList.chatThreadRows([date("p1", "Thu Dec 10", past: true, start: day(10)), date("c2", "Thu Dec 24", start: day(24)), date("c1", "Thu Dec 17", start: day(17)), date("p2", "Thu Dec 3", past: true, start: day(3))])
        guard case .series(let group) = rows.first else { Issue.record("dates group into a series"); return }
        #expect(group.dates.map(\.id) == ["c1", "c2", "p1", "p2"])
        #expect(ClassChats.comingDates(group.dates).map(\.id) == ["c1", "c2"])
    }

    @Test func theApprovedChangeQuestionsAskFirstInBothDirections() {
        let toOne = ClassChats.changeQuestion(to: .one)
        #expect(toOne.title == "One chat for all dates?")
        let toDates = ClassChats.changeQuestion(to: .dates)
        #expect(toDates.title == "One chat per date?" && toDates.message == "This chat becomes General chat, and each date gets a chat of its own.")
    }

    @Test func theWeeksOptionsCoverRightAwayThroughNever() {
        #expect(ClassChats.weeksOptions.map(\.label) == ["Right after the date", "After 1 week", "After 2 weeks", "After 4 weeks", "After 8 weeks", "Never"])
        #expect(ClassChats.weeksLabel(4) == "After 4 weeks" && ClassChats.weeksLabel(nil) == "Never" && ClassChats.weeksLabel(3) == "After 2 weeks")
    }

    @Test func theParentSuffixStaysParentForOnePerson() {
        #expect(ClassChats.parentSuffix([]) == nil)
        #expect(ClassChats.parentSuffix([MessageParent(playerId: "p", name: "Max")]) == "Max\u{2019}s parent")
        #expect(ClassChats.parentSuffix([MessageParent(playerId: "p", name: "Max"), MessageParent(playerId: "q", name: "Leo")]) == "Max and Leo\u{2019}s parent")
        #expect(ClassChats.authorWithParents(name: "Dana Cole", parents: [MessageParent(playerId: "p", name: "Max"), MessageParent(playerId: "q", name: "Leo")]) == "Dana Cole · Max and Leo\u{2019}s parent")
        #expect(ClassChats.authorWithParents(name: "Dana Cole", parents: nil) == "Dana Cole")
    }

    @Test func theBoxesAndPlaceholdersUseTheApprovedWords() {
        #expect(ClassChats.generalName == "General chat" && ClassChats.archivedName == "Archived chats")
        #expect(ClassChats.dateBoxNote == "Only families booked on this date." && ClassChats.generalBoxNote == "Everyone in this class.")
        #expect(ClassChats.generalPlaceholder == "Message everyone in this class")
        #expect(ClassChats.datePlaceholder("Sun, Nov 22") == "Message Sun, Nov 22")
        #expect(ClassChats.archivedNotice == "This chat is archived.")
    }

    @Test func theChatTopAndSettingsNameTheClassDateAndPlayers() {
        var cal = Calendar(identifier: .gregorian)
        cal.timeZone = TimeZone(identifier: "America/Los_Angeles")!
        let start = cal.date(from: DateComponents(year: 2026, month: 12, day: 5, hour: 15))!
        let end = cal.date(from: DateComponents(year: 2026, month: 12, day: 5, hour: 16))!
        let viewed = ThreadDate(date: "2026-12-05", threadId: "c", startsAt: start, endsAt: end, timezone: "America/Los_Angeles")
        #expect(ClassChats.expanderLabel(count: 4, expanded: false) == "4 dates ▾")
        #expect(ClassChats.expanderLabel(count: 1, expanded: true) == "1 date ▴")
        #expect(ClassChats.playersLine(6) == "6 players" && ClassChats.playersLine(1) == "1 player" && ClassChats.playersLine(nil) == nil)
        #expect(ClassChats.dateChatSubtitle(viewed: viewed, players: 6) == "Sat, Dec 5 · 3 PM · 6 players")
        #expect(ClassChats.dateChatSubtitle(viewed: viewed, players: nil) == "Sat, Dec 5 · 3 PM")
        let thread = Conversation.Thread(id: "c", title: "Kim Group · Sat Dec 5", kind: "offering", dates: [viewed])
        let top = ClassChats.chatTop(thread: thread, players: 6)
        #expect(top.title == "Kim Group" && top.subtitle == "Sat, Dec 5 · 3 PM · 6 players")
        #expect(ClassChats.settingsTitle(thread: thread, chatMode: "dates") == "Kim Group · Sat, Dec 5 · 3–4 PM")
        let wed = cal.date(from: DateComponents(year: 2026, month: 12, day: 9, hour: 18))!
        let series = Conversation.Thread(id: "s", title: "Kim Group", kind: "offering", dates: [ThreadDate(date: "2026-12-09", startsAt: wed, timezone: "America/Los_Angeles")])
        let stop = ClassChats.chatTop(thread: series, players: 6)
        #expect(stop.title == "Kim Group" && stop.subtitle == "Wed 6 PM · 6 players")
        let moved = Conversation.Thread(id: "s", title: "Kim Group", kind: "offering", subtitle: "Wed 6 PM · 6 players", dates: [ThreadDate(date: "2026-12-02", startsAt: cal.date(from: DateComponents(year: 2026, month: 12, day: 2, hour: 19))!, timezone: "America/Los_Angeles")])
        let mtop = ClassChats.chatTop(thread: moved, players: 6)
        #expect(mtop.subtitle == "Wed 6 PM · 6 players")
        #expect(ClassChats.settingsTitle(thread: series, chatMode: "dates") == "Kim Group · General chat")
        #expect(ClassChats.settingsTitle(thread: series, chatMode: "one") == "Kim Group")
        let direct = Conversation.Thread(id: "d", title: "Dave Kim", kind: "direct", subtitle: "Noah 13 · Leo 9")
        let dtop = ClassChats.chatTop(thread: direct, players: 6)
        #expect(dtop.title == "Dave Kim" && dtop.subtitle == "Noah 13 · Leo 9")
        #expect(ClassChats.settingsTitle(thread: direct, chatMode: nil) == "Dave Kim")
    }
}
