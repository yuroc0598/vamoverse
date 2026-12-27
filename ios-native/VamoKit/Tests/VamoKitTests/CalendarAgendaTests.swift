import Foundation
import Testing
@testable import VamoKit

struct CalendarAgendaTests {
    private static func parse<T: Decodable>(_ type: T.Type, _ json: String) -> T {
        try! VamoJSON.decoder().decode(type, from: Data(json.utf8))
    }

    private static let la = "America/Los_Angeles"
    private static let ny = "America/New_York"

    private static func instant(_ text: String) -> Date { VamoJSON.parseDate(text)! }

    private static func item(_ id: String, date: String, start: String = "18:00", whose: String = "me", color: Int = 1, status: String? = nil, title: String = "Private lesson",
                             booking: String? = "bk_1", registration: String? = nil, session: String? = "ses_1", event: String? = nil, day: String? = nil, zone: String = la) -> CalendarListItem {
        let starts = instant("\(date)T\(start):00.000Z")
        return CalendarListItem(id: id, kind: "lesson", startsAt: starts, endsAt: starts.addingTimeInterval(3600), timezone: zone, date: date, title: title,
                                whose: CalendarWhose(key: whose, label: whose, color: color), status: status.map { CalendarTag(key: $0, label: $0) },
                                link: Self.parse(CalendarListLink.self, """
                                {"sessionId":\(Self.json(session)),"eventId":\(Self.json(event)),"dayId":\(Self.json(day)),"bookingId":\(Self.json(booking)),"registrationId":\(Self.json(registration))}
                                """))
    }

    private static func json(_ value: String?) -> String { value.map { "\"\($0)\"" } ?? "null" }

    private static func list(chips: String, items: [CalendarListItem], today: String = "2026-12-04") -> CalendarListResult {
        let data = try! VamoJSON.encoder().encode(items.map(Raw.init))
        let text = String(data: data, encoding: .utf8)!
        return parse(CalendarListResult.self, #"{"today":"\#(today)","chips":\#(chips),"items":\#(text),"empty":null,"nextDate":null}"#)
    }

    private struct Raw: Encodable {
        let id: String, kind: String, startsAt: Date, endsAt: Date, timezone: String, zoneNote: String?, date: String, title: String, place: String?, who: String?
        let whose: W, pay: T?, status: T?, clash: String?, link: L, series: S?
        struct W: Encodable { let key: String, label: String, color: Int }
        struct T: Encodable { let key: String, label: String }
        struct L: Encodable { let sessionId: String?, eventId: String?, dayId: String?, bookingId: String?, registrationId: String? }
        struct S: Encodable { let count: Int, startDate: String, endDate: String, label: String, totalPriceCents: Int, priceText: String, firstBookingId: String, offeringId: String }
        init(_ i: CalendarListItem) {
            id = i.id; kind = i.kind; startsAt = i.startsAt; endsAt = i.endsAt; timezone = i.timezone; zoneNote = i.zoneNote; date = i.date; title = i.title; place = i.place; who = i.who
            whose = W(key: i.whose.key, label: i.whose.label, color: i.whose.color); pay = i.pay.map { T(key: $0.key, label: $0.label) }; status = i.status.map { T(key: $0.key, label: $0.label) }
            clash = i.clash; link = L(sessionId: i.link.sessionId, eventId: i.link.eventId, dayId: i.link.dayId, bookingId: i.link.bookingId, registrationId: i.link.registrationId)
            series = i.series.map { S(count: $0.count, startDate: $0.startDate, endDate: $0.endDate, label: $0.label, totalPriceCents: $0.totalPriceCents, priceText: $0.priceText, firstBookingId: $0.firstBookingId, offeringId: $0.offeringId) }
        }
    }

    private static let daveChips = #"[{"key":"all","label":"All","color":null},{"key":"ply_noah","label":"Noah","color":2},{"key":"ply_leo","label":"Leo","color":3}]"#

    @Test func aRealisticServerPayloadDecodesAndIgnoresFieldsTheAgendaDoesNotUse() {
        let result = Self.parse(CalendarListResult.self, """
        {"today":"2026-12-04","nextDate":"2027-03-10","empty":null,
         "chips":[{"key":"all","label":"All","color":null},{"key":"teach","label":"I teach","color":0},{"key":"me","label":"I play","color":1}],
         "items":[{"id":"booking:bk_9","kind":"lesson","startsAt":"2026-12-05T01:00:00.000Z","endsAt":"2026-12-05T02:00:00.000Z","timezone":"America/Los_Angeles","zoneNote":null,
                   "date":"2026-12-04","timeText":"5–6 PM","title":"Private lesson","place":"Fremont Tennis Center","who":"Alex Rivera","whose":{"key":"me","label":"I play","color":1},
                   "pay":{"key":"not_paid","label":"Not paid"},"notPaid":null,"status":null,"alerts":["x"],"clash":"Clashes with your group at 5 PM","path":"/b/bk_9",
                   "link":{"sessionId":"ses_9","eventId":null,"dayId":null,"bookingId":"bk_9","registrationId":null}}]}
        """)
        #expect(result.today == "2026-12-04" && result.chips.map(\.label) == ["All", "I teach", "I play"] && result.chips[0].color == nil)
        #expect(result.items.count == 1 && result.items[0].pay == CalendarTag(key: "not_paid", label: "Not paid") && result.items[0].clash == "Clashes with your group at 5 PM")
        #expect(result.items[0].place == "Fremont Tennis Center" && result.items[0].who == "Alex Rivera" && result.items[0].zoneNote == nil)
    }

    @Test func aMalformedRequiredFieldFailsTheWholeReadInsteadOfShowingAHalfCard() {
        let bad = #"{"today":"2026-12-04","chips":[],"items":[{"id":"x","kind":"lesson","title":"t"}],"empty":null}"#
        #expect(throws: DecodingError.self) { try VamoJSON.decoder().decode(CalendarListResult.self, from: Data(bad.utf8)) }
    }

    @Test func theListRowFallsBackToPayTagWhenTheLegacyPayKeyIsAbsent() {
        let result = Self.parse(CalendarListResult.self, """
        {"today":"2026-11-30","nextDate":null,"empty":null,"chips":[],
         "items":[{"id":"lesson:1","kind":"lesson","startsAt":"2026-12-01T01:00:00.000Z","endsAt":"2026-12-01T02:00:00.000Z","timezone":"America/Los_Angeles","zoneNote":null,
                   "date":"2026-11-30","timeText":"5–6 PM","title":"Private lesson","place":null,"who":"Maya Chen","whose":{"key":"teach","label":"I teach","color":0},
                   "pay":null,"payTag":{"kind":"prepaid","text":"Prepaid"},"status":null,"clash":null,
                   "link":{"sessionId":"ses_1","eventId":null,"dayId":null,"bookingId":null,"registrationId":null}}]}
        """)
        #expect(result.items.count == 1 && result.items[0].pay == CalendarTag(key: "prepaid", label: "Prepaid"))
    }

    @Test func rawChildKeysBecomeOpaqueLocalKeysFromTheUnionOfChipsAndItemsAndRolesKeepTheirNames() {
        let items = [Self.item("a", date: "2026-12-04", whose: "ply_noah", color: 2), Self.item("b", date: "2026-12-04", whose: "ply_leo", color: 3), Self.item("c", date: "2026-12-04", whose: "ply_stranger", color: 4)]
        let scope = CalendarAgendaScope(Self.list(chips: Self.daveChips, items: items), viewer: "usr_dave:1")
        #expect(scope.chips.map(\.key) == ["all", "kid0", "kid1"] && scope.chips.map(\.label) == ["All", "Noah", "Leo"])
        #expect(scope.items.map(\.whose.key) == ["kid0", "kid1", "kid2"])
        let roles = CalendarAgendaScope(Self.list(chips: #"[{"key":"all","label":"All","color":null},{"key":"teach","label":"I teach","color":0},{"key":"me","label":"I play","color":1}]"#,
                                                  items: [Self.item("t", date: "2026-12-04", whose: "teach", color: 0), Self.item("m", date: "2026-12-04")]), viewer: "u")
        #expect(roles.chips.map(\.key) == ["all", "teach", "me"] && roles.items.map(\.whose.key) == ["teach", "me"])
    }

    @Test func aSoleChildGetsNoChipsButStillAnOpaqueKeyAndNoRawIdAnywhereInTheScope() {
        let scope = CalendarAgendaScope(Self.list(chips: "[]", items: [Self.item("a", date: "2026-12-04", whose: "ply_only", color: 2)]), viewer: "usr_dave:1")
        #expect(scope.chips.isEmpty && scope.items[0].whose.key == "kid0")
        let withChips = CalendarAgendaScope(Self.list(chips: Self.daveChips, items: []), viewer: "usr_dave:1")
        #expect(!withChips.signature.contains("ply_noah") && !withChips.signature.contains("ply_leo"))
        #expect(!withChips.signature.contains("usr_dave") && withChips.signature.hasPrefix(CalendarAgenda.fingerprint("usr_dave:1") + "|"))
        let sameViewer = CalendarAgendaScope(Self.list(chips: Self.daveChips, items: []), viewer: "usr_dave:1")
        let otherSession = CalendarAgendaScope(Self.list(chips: Self.daveChips, items: []), viewer: "usr_dave:2")
        #expect(withChips.signature == sameViewer.signature && withChips.signature != otherSession.signature)
    }

    @Test func noRawNonRoleKeyEverSurvivesInTheChipsTheItemsOrTheSignatureEvenForKeysOnlySeenOnItems() {
        let raws = ["ply_aaa", "ply_bbb", "ply_ccc", "all"]
        let items = raws.enumerated().map { index, raw in Self.item("i\(index)", date: "2026-12-04", whose: raw, color: index + 2) }
        let scope = CalendarAgendaScope(Self.list(chips: Self.daveChips, items: items), viewer: "usr_dave:1")
        let exposed = scope.chips.map(\.key) + scope.items.map(\.whose.key) + [scope.signature]
        for raw in ["ply_aaa", "ply_bbb", "ply_ccc", "ply_noah", "ply_leo"] { #expect(!exposed.contains { $0.contains(raw) }, "\(raw)") }
        #expect(scope.items.map(\.whose.key) == ["kid2", "kid3", "kid4", "all"])
        #expect(Set(scope.chips.map(\.key)).isSubset(of: ["all", "teach", "me", "kid0", "kid1"]))
    }

    @Test func chipsStayWhenTheSelectedDayHasNoRowsAndTheFilterOnlyNarrowsTheItems() {
        let items = [Self.item("a", date: "2026-12-04", whose: "ply_noah", color: 2), Self.item("b", date: "2026-12-04", whose: "ply_leo", color: 3)]
        let scope = CalendarAgendaScope(Self.list(chips: Self.daveChips, items: items), viewer: "u")
        #expect(scope.visibleItems("all").count == 2 && scope.visibleItems("kid0").map(\.id) == ["a"] && scope.visibleItems("kid1").map(\.id) == ["b"])
        let empty = CalendarAgendaScope(Self.list(chips: Self.daveChips, items: []), viewer: "u")
        #expect(empty.chips.count == 3 && empty.visibleItems("kid0").isEmpty)
    }

    @Test func aChoiceThatIsNotACurrentChipFallsBackToAll() {
        let scope = CalendarAgendaScope(Self.list(chips: Self.daveChips, items: []), viewer: "u")
        #expect(scope.selected(nil) == "all" && scope.selected("all") == "all" && scope.selected("kid1") == "kid1")
        #expect(scope.selected("kid9") == "all" && scope.selected("ply_leo") == "all")
    }

    @Test func theChoiceResetsWhenTheViewerOrTheManagedIdentityChangesNotJustTheKeySet() {
        let base = CalendarAgendaScope(Self.list(chips: Self.daveChips, items: []), viewer: "usr_dave:1")
        var choice = CalendarChipChoice()
        choice.pick("kid1", in: base)
        #expect(choice.selected(in: base) == "kid1")
        let again = CalendarAgendaScope(Self.list(chips: Self.daveChips, items: [Self.item("a", date: "2026-12-04", whose: "ply_noah", color: 2)]), viewer: "usr_dave:1")
        #expect(choice.selected(in: again) == "kid1")
        let signedBackIn = CalendarAgendaScope(Self.list(chips: Self.daveChips, items: []), viewer: "usr_dave:2")
        #expect(choice.selected(in: signedBackIn) == "all")
        let otherViewer = CalendarAgendaScope(Self.list(chips: Self.daveChips, items: []), viewer: "usr_maya:1")
        #expect(choice.selected(in: otherViewer) == "all")
        let swapped = #"[{"key":"all","label":"All","color":null},{"key":"ply_leo","label":"Noah","color":2},{"key":"ply_noah","label":"Leo","color":3}]"#
        let replacedSameLabels = #"[{"key":"all","label":"All","color":null},{"key":"ply_other1","label":"Noah","color":2},{"key":"ply_other2","label":"Leo","color":3}]"#
        #expect(choice.selected(in: CalendarAgendaScope(Self.list(chips: swapped, items: []), viewer: "usr_dave:1")) == "all")
        #expect(choice.selected(in: CalendarAgendaScope(Self.list(chips: replacedSameLabels, items: []), viewer: "usr_dave:1")) == "all")
        choice.reset()
        #expect(choice.selected(in: base) == "all")
    }

    @Test func theAgendaAlwaysShowsTodayThenOnlyDaysWithItemsInTheNext21ThenFourLaterOnes() {
        let items = [Self.item("t", date: "2026-12-04"), Self.item("n", date: "2026-12-05"), Self.item("far", date: "2026-12-15")]
        let days = CalendarAgenda.agenda(items, today: "2026-12-04")
        #expect(days.map(\.date) == ["2026-12-04", "2026-12-05", "2026-12-15"])
        #expect(days.map(\.title) == ["Today · Fri, Dec 4", "Tomorrow · Sat, Dec 5", "Tue, Dec 15"])
        let quiet = CalendarAgenda.agenda([Self.item("x", date: "2026-12-10")], today: "2026-12-04")
        #expect(quiet.map(\.date) == ["2026-12-04", "2026-12-10"] && quiet[0].emptyToday && quiet[0].items.isEmpty && !quiet[1].emptyToday)
        #expect(CalendarAgenda.nothingToday == "Nothing today.")
    }

    @Test func laterItemsAreCappedAtFourDropCancelledOnesAndMergeTheSameDay() {
        let items = [Self.item("c1", date: "2027-01-10", status: "cancelled"), Self.item("l1", date: "2027-01-11"), Self.item("l2", date: "2027-01-11", start: "20:00"), Self.item("l3", date: "2027-01-12"),
                     Self.item("l4", date: "2027-01-13"), Self.item("l5", date: "2027-01-14")]
        let days = CalendarAgenda.agenda(items, today: "2026-12-04")
        #expect(days.map(\.date) == ["2026-12-04", "2027-01-11", "2027-01-12", "2027-01-13"])
        #expect(days[1].items.map(\.id) == ["l1", "l2"] && !days.flatMap(\.items).contains { $0.id == "c1" || $0.id == "l5" })
    }

    @Test func aCancelledItemInsideTheTwentyOneDaysStaysSoItCanBeShownStruckThrough() {
        let days = CalendarAgenda.agenda([Self.item("c", date: "2026-12-06", status: "cancelled")], today: "2026-12-04")
        #expect(days.map(\.date) == ["2026-12-04", "2026-12-06"] && days[1].items.map(\.id) == ["c"] && days[1].items[0].isCancelled)
    }

    @Test func theTwentyFirstDayIsTheLastOneInsideTheWindowSoACancelledItemThereStaysAndOneADayLaterGoes() {
        let inside = Self.item("in", date: "2026-12-24", status: "cancelled")
        let outside = Self.item("out", date: "2026-12-25", status: "cancelled")
        let days = CalendarAgenda.agenda([inside, outside], today: "2026-12-04")
        #expect(days.map(\.date) == ["2026-12-04", "2026-12-24"] && days[1].items.map(\.id) == ["in"])
    }

    @Test func throughRendersEverythingServedEvenWithZeroExtraDays() {
        let items = [Self.item("a", date: "2026-11-30"), Self.item("b", date: "2026-12-23"), Self.item("c", date: "2026-12-27"), Self.item("d", date: "2026-12-30")]
        let days = CalendarAgenda.agenda(items, today: "2026-11-30", through: "2027-01-10")
        #expect(days.map(\.date) == ["2026-11-30", "2026-12-23", "2026-12-27", "2026-12-30"])
    }

    @Test func nilThroughKeepsTheTwentyOneDayWindow() {
        let days = CalendarAgenda.agenda([Self.item("f", date: "2026-12-30")], today: "2026-11-30")
        #expect(days.map(\.date) == ["2026-11-30", "2026-12-30"])
    }

    @Test func showLaterGatesOnThroughNotTapCount() {
        #expect(CalendarAgenda.canShowLater(through: "2026-12-20", today: "2026-11-30"))
        #expect(!CalendarAgenda.canShowLater(through: "2027-11-30", today: "2026-11-30"))
    }

    @Test func earlierDaysAddsOnlyDaysWithItemsAboveTodayAndKeepsTodayFirst() {
        let items = [Self.item("e1", date: "2026-11-28"), Self.item("e2", date: "2026-11-30"), Self.item("t", date: "2026-12-04")]
        let days = CalendarAgenda.agenda(items, today: "2026-12-04", earlierDays: 7)
        #expect(days.map(\.date) == ["2026-11-28", "2026-11-30", "2026-12-04"])
        #expect(days.map(\.title) == ["Sat, Nov 28", "Mon, Nov 30", "Today · Fri, Dec 4"])
        #expect(!days[0].emptyToday && !days[2].emptyToday)
        let quiet = CalendarAgenda.agenda([], today: "2026-12-04", earlierDays: 7)
        #expect(quiet.map(\.date) == ["2026-12-04"] && quiet[0].emptyToday)
    }

    @Test func widenEarlierMovesOnlyTheStartOfTheRequest() {
        let base = CalendarAgenda.agendaInput(today: "2026-12-04", zone: Self.la, extraDays: 0)!
        #expect(base.from == "2026-12-04")
        let wide = CalendarAgenda.widenEarlier(base, today: "2026-12-04", earlierDays: 7)
        #expect(wide.from == "2026-11-27" && wide.to == base.to && wide.timezone == base.timezone)
        #expect(CalendarAgenda.widenEarlier(base, today: "2026-12-04", earlierDays: 0) == base)
        #expect(CalendarAgenda.earlierStart(today: "2026-12-04", earlierDays: 0) == "2026-12-04")
    }

    @Test func showEarlierGatesOnTheTwelveMonthWindow() {
        #expect(CalendarAgenda.canShowEarlier(from: "2026-12-04", today: "2026-12-04"))
        #expect(CalendarAgenda.canShowEarlier(from: "2026-06-01", today: "2026-12-04"))
        #expect(!CalendarAgenda.canShowEarlier(from: "2025-12-04", today: "2026-12-04"))
    }

    @Test func aSingleChipIsNeverShownBecauseOneChoiceIsNotAFilter() {
        let one = CalendarAgendaScope(Self.list(chips: #"[{"key":"all","label":"All","color":null}]"#, items: []), viewer: "u")
        #expect(one.chips.isEmpty)
        let role = CalendarAgendaScope(Self.list(chips: #"[{"key":"teach","label":"I teach","color":0}]"#, items: []), viewer: "u")
        #expect(role.chips.isEmpty)
        let two = CalendarAgendaScope(Self.list(chips: #"[{"key":"all","label":"All","color":null},{"key":"teach","label":"I teach","color":0}]"#, items: []), viewer: "u")
        #expect(two.chips.map(\.key) == ["all", "teach"])
    }

    @Test func titlesAndWeekdaysComeFromTheCalendarDateNotTheDeviceZone() {
        #expect(CalendarAgenda.weekday("2026-12-04") == 5 && CalendarAgenda.weekday("2026-12-01") == 2 && CalendarAgenda.weekday("2024-02-29") == 4 && CalendarAgenda.weekday("1970-01-01") == 4)
        #expect(CalendarAgenda.label("2026-12-04") == "Fri, Dec 4" && CalendarAgenda.label("2027-01-09") == "Sat, Jan 9" && CalendarAgenda.label("nope") == "nope")
        #expect(CalendarAgenda.title("2026-12-31", today: "2026-12-30") == "Tomorrow · Thu, Dec 31" && CalendarAgenda.title("2027-01-01", today: "2026-12-31") == "Tomorrow · Fri, Jan 1")
    }

    @Test func unconfirmedStatusesAreDashedAndConfirmedAndCancelledOnesAreNot() {
        for key in ["invited", "requested", "waitlisted", "offered", "held"] { #expect(CalendarAgenda.isDashed(Self.item("d", date: "2026-12-04", status: key)), "\(key)") }
        for key in ["cancelled", "late_cancelled"] { #expect(!CalendarAgenda.isDashed(Self.item("d", date: "2026-12-04", status: key)), "\(key)") }
        #expect(!CalendarAgenda.isDashed(Self.item("d", date: "2026-12-04")))
    }

    @Test func eachWhoseColorMapsToOneOfFourSlotsWithChildrenCycling() {
        #expect([0, 1, 2, 3, 4, 5, 6, 7].map(CalendarAgenda.slot) == [0, 1, 2, 3, 2, 3, 2, 3] && CalendarAgenda.slot(-3) == 0)
    }

    @Test func theTimeColumnDropsZeroMinutesAndFollowsTheGivenZone() {
        let five = Self.instant("2026-12-05T01:00:00.000Z")
        #expect(CalendarAgenda.clock(five, zone: Self.la) == "5 PM" && CalendarAgenda.clock(five, zone: Self.ny) == "8 PM")
        #expect(CalendarAgenda.clock(Self.instant("2026-12-05T00:30:00.000Z"), zone: Self.la) == "4:30 PM")
    }

    @Test func aMidnightItemLandsOnTheProviderLocalDateNotTheViewersWhenTheZonesDiffer() {
        let lateEvening = Self.item("late", date: "2026-12-05", start: "07:30")
        #expect(CalendarAgenda.civilDate(lateEvening.startsAt, zone: Self.la) == "2026-12-04" && CalendarAgenda.civilDate(lateEvening.startsAt, zone: Self.ny) == "2026-12-05")
        let provider = CalendarAgenda.month("2026-12-15", today: "2026-12-04", items: [lateEvening], zone: Self.la)
        let viewer = CalendarAgenda.month("2026-12-15", today: "2026-12-04", items: [lateEvening], zone: Self.ny)
        func marks(_ model: CalendarMonthModel, _ date: String) -> Int { model.weeks.flatMap { $0 }.compactMap { $0 }.first { $0.date == date }?.itemCount ?? -1 }
        #expect(marks(provider, "2026-12-04") == 1 && marks(provider, "2026-12-05") == 0)
        #expect(marks(viewer, "2026-12-04") == 0 && marks(viewer, "2026-12-05") == 1)
        let boundary = Self.item("edge", date: "2026-12-01", start: "07:30")
        #expect(CalendarAgenda.month("2026-12-15", today: "2026-12-04", items: [boundary], zone: Self.la).weeks.flatMap { $0 }.compactMap { $0 }.allSatisfy { $0.itemCount == 0 })
        #expect(marks(CalendarAgenda.month("2026-12-15", today: "2026-12-04", items: [boundary], zone: Self.ny), "2026-12-01") == 1)
        let wrongServerDate = Self.item("lie", date: "2026-12-20", start: "07:30")
        #expect(marks(CalendarAgenda.month("2026-12-15", today: "2026-12-04", items: [wrongServerDate], zone: Self.la), "2026-12-20") == 0)
    }

    @Test func aMonthShowsUpToThreeItemDotsInTimeOrderColoredByWhoseWithoutMergingSameColorAndSkipsCancelled() {
        let items = [Self.item("a", date: "2026-12-10", start: "20:00", whose: "me", color: 1), Self.item("b", date: "2026-12-10", start: "17:00", whose: "teach", color: 0),
                     Self.item("c", date: "2026-12-10", start: "18:00", whose: "me", color: 1), Self.item("d", date: "2026-12-10", start: "21:00", whose: "me", color: 1),
                     Self.item("x", date: "2026-12-11", start: "17:00", status: "cancelled"), Self.item("k", date: "2026-12-12", start: "17:00", whose: "kid0", color: 4)]
        let model = CalendarAgenda.month("2026-12-01", today: "2026-12-04", items: items, zone: Self.la)
        func cell(_ date: String) -> CalendarMonthCell { model.weeks.flatMap { $0 }.compactMap { $0 }.first { $0.date == date }! }
        #expect(cell("2026-12-10").marks == [0, 1, 1] && cell("2026-12-10").itemCount == 4)
        #expect(cell("2026-12-11").marks.isEmpty && cell("2026-12-11").itemCount == 0 && cell("2026-12-12").marks == [2])
        #expect(cell("2026-12-04").isToday && !cell("2026-12-05").isToday)
    }

    @Test func aMonthGridStartsOnTheRightWeekdayPadsToFullWeeksAndCoversEveryDay() {
        let december = CalendarAgenda.month("2026-12-18", today: "2026-12-04", items: [], zone: Self.la)
        #expect(december.title == "December 2026" && december.first == "2026-12-01" && december.last == "2026-12-31")
        #expect(december.weeks.allSatisfy { $0.count == 7 } && december.weeks[0].prefix(2).allSatisfy { $0 == nil } && december.weeks[0][2]?.date == "2026-12-01")
        #expect(december.weeks.flatMap { $0 }.compactMap { $0 }.map(\.day) == Array(1...31))
        let february = CalendarAgenda.month("2028-02-10", today: "2028-02-01", items: [], zone: Self.la)
        #expect(february.last == "2028-02-29" && february.weeks.flatMap { $0 }.compactMap { $0 }.count == 29)
    }

    @Test func monthNavigationCrossesYearsAndStaysInsideTheServersTwelveMonthWindow() {
        #expect(CalendarAgenda.previousMonth("2027-01-15") == "2026-12-01" && CalendarAgenda.nextMonth("2026-12-15") == "2027-01-01" && CalendarAgenda.nextMonth("2026-02-10") == "2026-03-01")
        #expect(CalendarAgenda.monthStart("2026-12-18") == "2026-12-01" && CalendarAgenda.monthEnd("2026-02-18") == "2026-02-28" && CalendarAgenda.monthEnd("2028-02-18") == "2028-02-29")
        #expect(CalendarAgenda.inRange("2027-12-05", today: "2026-12-04") && !CalendarAgenda.inRange("2027-12-06", today: "2026-12-04"))
        #expect(CalendarAgenda.inRange("2025-12-03", today: "2026-12-04") && !CalendarAgenda.inRange("2025-12-02", today: "2026-12-04"))
    }

    @Test func requestsAskForTheExactRangeInTheGivenZoneAndTodayIsComputedInThatZone() throws {
        let agenda = try #require(CalendarAgenda.agendaInput(today: "2026-12-04", zone: Self.la))
        #expect(agenda == CalendarListInput(from: "2026-12-04", to: "2027-03-05", timezone: Self.la))
        #expect(CalendarAgenda.monthInput(date: "2026-12-18", zone: Self.ny) == CalendarListInput(from: "2026-12-01", to: "2026-12-31", timezone: Self.ny))
        let body = try JSONSerialization.jsonObject(with: JSONEncoder().encode(agenda)) as? [String: Any]
        #expect(body?["from"] as? String == "2026-12-04" && body?["to"] as? String == "2027-03-05" && body?["timezone"] as? String == Self.la && body?.count == 3)
        let none = try JSONSerialization.jsonObject(with: JSONEncoder().encode(CalendarListInput(from: "a", to: "b", timezone: nil))) as? [String: Any]
        #expect(none?["timezone"] == nil)
        let now = Self.instant("2026-12-05T07:30:00.000Z")
        #expect(CalendarAgenda.today(zone: Self.la, now: now) == "2026-12-04" && CalendarAgenda.today(zone: Self.ny, now: now) == "2026-12-05" && CalendarAgenda.today(zone: "Nope/Zone", now: now) == nil)
    }

    @Test func rowsRouteByWhoOwnsThemAndNeverGuessAFallback() {
        #expect(Self.item("p", date: "2026-12-04").route == .booking(id: "bk_1", token: nil))
        #expect(Self.item("r", date: "2026-12-04", booking: nil, registration: "reg_1").route == .registration(id: "reg_1", token: nil))
        #expect(Self.item("t", date: "2026-12-04", whose: "teach", color: 0).route == .manageSession(id: "ses_1"))
        #expect(Self.item("c", date: "2026-12-04", whose: "teach", color: 0, booking: nil, session: nil, event: "evt_1", day: "day_1").route == .eventAttendance(eventId: "evt_1", dayId: "day_1"))
        #expect(Self.item("n", date: "2026-12-04", booking: nil, session: nil).route == nil)
        #expect(Self.item("o", date: "2026-12-04", whose: "teach", color: 0, booking: "bk_1", session: nil, event: nil).route == nil)
    }

    @Test func nextMatchAndInviteContextRideOnTheRowsTheyBelongToAndTheNextMatchOnlyOnTheEarliestDay() {
        let day1 = Self.item("d1", date: "2026-12-12", start: "17:00", booking: nil, registration: "reg_1", session: nil)
        let day2 = Self.item("d2", date: "2026-12-13", start: "17:00", booking: nil, registration: "reg_1", session: nil)
        let invited = Self.item("inv", date: "2026-12-08", status: "invited", booking: "bk_inv")
        let teach = Self.item("tch", date: "2026-12-09", whose: "teach", color: 0, booking: "bk_inv")
        let notes = CalendarAgenda.notes(items: [day2, day1, invited, teach], nextMatches: ["reg_1": "Next match: Round of 16"], invites: ["bk_inv": ["Alex invited you to 8 Tuesday lessons", "Accept all"]])
        #expect(notes["d1"] == ["Next match: Round of 16"] && notes["d2"] == nil)
        #expect(notes["inv"] == ["Alex invited you to 8 Tuesday lessons", "Accept all"] && notes["tch"] == nil)
        #expect(CalendarAgenda.notes(items: [], nextMatches: [:], invites: [:]).isEmpty)
    }

    @Test func onlyRowsActuallyInTheAgendaCountAsShownSoContextOutsideItKeepsItsOldRow() {
        let inside = Self.item("in", date: "2026-12-08", booking: "bk_in")
        let later = (1...6).map { Self.item("l\($0)", date: "2027-02-0\($0)", booking: "bk_late\($0)") }
        let signup = Self.item("reg", date: "2026-12-09", booking: nil, registration: "reg_1", session: nil)
        let teach = Self.item("tch", date: "2026-12-10", whose: "teach", color: 0, booking: "bk_teach")
        let shown = CalendarAgenda.shownLinks(items: [inside, signup, teach] + later, today: "2026-12-04")
        #expect(shown.bookings == ["bk_in", "bk_late1", "bk_late2", "bk_late3", "bk_late4"])
        #expect(shown.registrations == ["reg_1"] && !shown.bookings.contains("bk_late5") && !shown.bookings.contains("bk_teach"))
        #expect(CalendarAgenda.shownLinks(items: [], today: "2026-12-04") == CalendarAgenda.ShownLinks(bookings: [], registrations: []))
    }

    @Test func theNextMatchLineKeepsTheOldHomeFormatWithEachPartOptional() {
        let at = Self.instant("2026-12-12T17:30:00.000Z")
        #expect(CalendarAgenda.nextMatchLine(round: "Round of 16", startsAt: at, court: "Court 3", zone: Self.la) == "Next match: Round of 16 · Sat, Dec 12, 9:30 AM · Court 3")
        #expect(CalendarAgenda.nextMatchLine(round: "Final", startsAt: nil, court: nil, zone: Self.la) == "Next match: Final")
        #expect(CalendarAgenda.nextMatchLine(round: "Semi", startsAt: at, court: nil, zone: Self.ny) == "Next match: Semi · Sat, Dec 12, 12:30 PM")
    }

    @Test func theViewTabsRunListDayWeekMonthAndOnlyListAndMonthHonorTheChips() {
        #expect(CalendarViewTab.allCases.map(\.label) == ["List", "Day", "Week", "Month"] && CalendarViewTab.allCases.map(\.rawValue) == ["list", "day", "week", "month"])
        #expect(CalendarViewTab(stored: "week") == .week && CalendarViewTab(stored: "month") == .month && CalendarViewTab(stored: "") == .day && CalendarViewTab(stored: "nonsense") == .day)
        #expect(CalendarViewTab.allCases.map(\.honorsChips) == [true, false, false, true])
    }

    private static func seriesItem(_ id: String, date: String, offering: String, booking: String) -> CalendarListItem {
        Self.parse(CalendarListItem.self, """
        {"id":"\(id)","kind":"lesson","startsAt":"\(date)T17:00:00.000Z","endsAt":"\(date)T18:00:00.000Z","timezone":"\(Self.la)","date":"\(date)","title":"Private lesson","whose":{"key":"me","label":"me","color":1},"link":{"sessionId":null,"eventId":null,"dayId":null,"bookingId":"\(booking)","registrationId":null},"series":{"count":5,"startDate":"2026-12-20","endDate":"2027-01-17","label":"Sundays 5–6 PM · 5 lessons · Dec 20 – Jan 17","totalPriceCents":45000,"priceText":"$450 total","firstBookingId":"bk_1","offeringId":"\(offering)"}}
        """)
    }

    @Test func aSingleInviteWithoutASeriesCountsAsASingleInvite() {
        let single = Self.parse(CalendarListItem.self, """
        {"id":"bk_9","kind":"lesson","startsAt":"2026-12-25T16:00:00.000Z","endsAt":"2026-12-25T17:00:00.000Z","timezone":"\(Self.la)","date":"2026-12-25","title":"Maya's private lesson","place":"Fremont Tennis Center","whose":{"key":"me","label":"me","color":1},"priceCents":9000,"status":{"key":"invited","label":"Invited"},"link":{"sessionId":null,"eventId":null,"dayId":null,"bookingId":"bk_9","registrationId":null},"series":null}
        """)
        #expect(single.series == nil && single.status?.key == "invited")
        #expect(CalendarAgenda.isSingleInvite(single))
        #expect(!CalendarAgenda.isSingleInvite(Self.item("solo", date: "2026-12-20")))
        let series = Self.seriesItem("bk_1", date: "2026-12-20", offering: "off_9", booking: "bk_1")
        #expect(!CalendarAgenda.isSingleInvite(series))
    }

    @Test func aSeriesRidesTheItemThroughDecodeAndScope() {        let item = Self.seriesItem("bk_1", date: "2026-12-20", offering: "off_9", booking: "bk_1")
        #expect(item.series?.offeringId == "off_9" && item.series?.firstBookingId == "bk_1" && item.series?.priced == true)
        #expect(item.series?.priceText == "$450 total" && item.series?.count == 5)
        let plain = Self.item("solo", date: "2026-12-20")
        #expect(plain.series == nil)
        let scope = CalendarAgendaScope(Self.list(chips: Self.daveChips, items: [item, plain]), viewer: "v")
        #expect(scope.items.first(where: { $0.id == "bk_1" })?.series?.offeringId == "off_9")
    }

    @Test func theAcceptResultCarriesAnOptionalFilledUpCount() {
        let partial = Self.parse(InviteAccepted.self, #"{"confirmed":3,"checkoutUrl":null,"filledUp":2}"#)
        #expect(partial.confirmed == 3 && partial.filledUp == 2)
        let clean = Self.parse(InviteAccepted.self, #"{"confirmed":1,"checkoutUrl":null}"#)
        #expect(clean.confirmed == 1 && clean.filledUp == nil, "old payloads without the additive field still decode")
    }

    @Test func anInvitedSeriesRowDecodesWithTitlePlaceStatusAndSeries() {        let item = Self.parse(CalendarListItem.self, """
        {"id":"booking:bkg_dab9b4b48fd84677a89137cd45706c0d","kind":"lesson","kindDetail":"private","priceCents":9000,"startsAt":"2026-12-23T04:16:00.000Z","endsAt":"2026-12-23T05:16:00.000Z","timezone":"America/Los_Angeles","zoneNote":null,"date":"2026-12-22","timeText":"8:16 – 9:16 PM","title":"Private lesson","place":null,"who":"Leo · Alex Rivera","whose":{"key":"ply_9403ef5b7b0042bda140711a211905a5","label":"Leo","color":2},"pay":{"key":"not_paid","label":"Not paid"},"payTag":null,"photoUrl":null,"notPaid":null,"status":{"key":"invited","label":"Invited"},"alerts":[],"clash":null,"path":"/b/bkg_dab9b4b48fd84677a89137cd45706c0d","link":{"sessionId":"ses_b18f97966c3c48bd8d9c4e91a17338ec","eventId":null,"dayId":null,"bookingId":"bkg_dab9b4b48fd84677a89137cd45706c0d","registrationId":null},"invitees":[],"isInvite":true,"series":{"count":4,"startDate":"2026-12-22","endDate":"2027-01-12","label":"Tuesdays 8:16–9:16 PM · 4 lessons · Dec 22 – Jan 12","totalPriceCents":36000,"priceText":"$360","firstBookingId":"bkg_dab9b4b48fd84677a89137cd45706c0d","offeringId":"off_527ff4c3472e474791d2f00714ac4a7f"},"whoPhotos":[],"whoTotal":0}
        """)
        #expect(item.title == "Private lesson" && item.status?.key == "invited")
        #expect(item.series?.count == 4 && item.series?.priceText == "$360" && item.series?.priced == true)
        #expect(item.series?.offeringId == "off_527ff4c3472e474791d2f00714ac4a7f")
    }

    @Test func seriesMembersGroupOncePerOfferingInFirstSeenOrder() {
        let a = Self.seriesItem("bk_1", date: "2026-12-20", offering: "off_9", booking: "bk_1")
        let b = Self.seriesItem("bk_2", date: "2026-12-27", offering: "off_9", booking: "bk_2")
        let c = Self.seriesItem("bk_3", date: "2026-12-21", offering: "off_7", booking: "bk_3")
        let solo = Self.item("solo", date: "2026-12-20")
        let groups = seriesGroups([solo, a, b, c])
        #expect(groups.map(\.id) == ["off_9", "off_7"])
        #expect(groups[0].items.map(\.id) == ["bk_1", "bk_2"] && groups[0].rep.id == "bk_1")
        #expect(seriesGroups([solo]).isEmpty && seriesGroups([]).isEmpty)
    }
}
