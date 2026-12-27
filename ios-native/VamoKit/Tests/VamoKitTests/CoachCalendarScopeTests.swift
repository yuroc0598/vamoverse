import Foundation
import Testing
@testable import VamoKit

struct CoachCalendarScopeTests {
    static let appSources: URL? = {
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { directory.deleteLastPathComponent() }
        let candidate = directory.appendingPathComponent("Vamoverse", isDirectory: true)
        return FileManager.default.fileExists(atPath: candidate.appendingPathComponent("CoachCalendar.swift").path) ? candidate : nil
    }()

    private static func source(_ name: String) -> String {
        guard let root = appSources else { return "" }
        return (try? String(contentsOf: root.appendingPathComponent(name), encoding: .utf8)) ?? ""
    }

    private static func section(of text: String, from start: String, to end: String) -> String {
        guard let from = text.range(of: start), let to = text.range(of: end, range: from.upperBound..<text.endIndex) else { return "" }
        return String(text[from.lowerBound..<to.lowerBound])
    }

    private static func item(_ id: String, side: String?, state: String? = nil) -> CalendarItem {
        let extra = [side.map { #","side":"\#($0)""# }, state.map { #","state":"\#($0)""# }].compactMap { $0 }.joined()
        let json = #"{"id":"\#(id)","kind":"lesson","kindLabel":"Lesson","title":"Lesson","startsAt":"2026-12-06T22:00:00.000Z","endsAt":"2026-12-06T23:00:00.000Z","timeText":"5 – 6 PM","place":null,"who":null,"dayText":null,"notPaid":null,"alerts":[],"open":false,"cancelled":false,"statusLabel":null,"link":{"sessionId":null,"eventId":null,"dayId":null,"bookingId":null,"registrationId":null}\#(extra)}"#
        return try! VamoJSON.decoder().decode(CalendarItem.self, from: Data(json.utf8))
    }

    private static func days(_ scopes: String?) -> CalendarDays {
        let tail = scopes.map { #","scopes":\#($0)"# } ?? ""
        return try! VamoJSON.decoder().decode(CalendarDays.self, from: Data(#"{"timezone":"America/New_York","today":"2026-12-04","title":"t","days":[]\#(tail)}"#.utf8))
    }

    private static func listScope(viewer: String = "viewer-1") -> CalendarAgendaScope {
        let json = #"{"today":"2026-12-04","chips":[{"key":"all","label":"All","color":null},{"key":"me","label":"I play","color":1},{"key":"ply_a","label":"Mia","color":2}],"items":[],"empty":null,"nextDate":null}"#
        return CalendarAgendaScope(try! VamoJSON.decoder().decode(CalendarListResult.self, from: Data(json.utf8)), viewer: viewer)
    }

    private static let all = CalendarScopeOption(key: "all", label: "All")
    private static let teachOption = CalendarScopeOption(key: "teach", label: "I teach")
    private static let playOption = CalendarScopeOption(key: "play", label: "I play")
    private static let teach = item("session:s1", side: "teach", state: "confirmed")
    private static let own = item("booking:own", side: "play")
    private static let family = item("booking:kid", side: "family")
    private static let other = item("booking:other", side: "other")
    private static let error = APIError(code: "x", message: "m", status: 500)

    @Test func theSideStateAndScopesDecodeAreAdditiveAndAnOlderServerLeavesThemNil() {
        #expect(Self.item("x", side: nil).side == nil && Self.item("x", side: nil).state == nil)
        #expect(Self.teach.side == "teach" && Self.teach.state == "confirmed")
        #expect(Self.days(nil).scopes == nil && !Self.days(nil).carriesSides)
        #expect(Self.days("[]").scopes == [] && Self.days("[]").carriesSides)
        #expect(Self.days(#"[{"key":"all","label":"All"},{"key":"teach","label":"I teach"}]"#).scopes?.map(\.key) == ["all", "teach"])
    }

    @Test func theRoleChipsComeOnlyFromTheDaysScopesAndNeverIncludeAChild() {
        let both = CalendarAgendaScope(roles: [Self.all, CalendarScopeOption(key: "teach", label: "Paid hitting"), Self.playOption], viewer: "viewer-1")
        #expect(both.chips.map(\.key) == ["all", "teach", "me"] && both.chips.map(\.label) == ["All", "Paid hitting", "I play"])
        let teachOnly = CalendarAgendaScope(roles: [Self.all, Self.teachOption], viewer: "viewer-1")
        #expect(teachOnly.chips.map(\.key) == ["all", "teach"], "I play only when the server offers it")
        let playOnly = CalendarAgendaScope(roles: [Self.all, Self.playOption], viewer: "viewer-1")
        #expect(playOnly.chips.map(\.key) == ["all", "me"])
        #expect(CalendarAgendaScope(roles: [Self.all], viewer: "viewer-1").chips.isEmpty && CalendarAgendaScope(roles: [], viewer: "viewer-1").chips.isEmpty)
        let noisy = CalendarAgendaScope(roles: [Self.all, Self.teachOption, CalendarScopeOption(key: "family", label: "Family"), CalendarScopeOption(key: "me", label: "Me"), CalendarScopeOption(key: "kid0", label: "Mia"), CalendarScopeOption(key: "payer", label: "Payer"), Self.playOption], viewer: "viewer-1")
        #expect(noisy.chips.map(\.key) == ["all", "teach", "me"] && !noisy.chips.contains { $0.key.hasPrefix("kid") })
        #expect(noisy.items.isEmpty && noisy.empty == nil)
    }

    @Test func aChildOrListChoiceEnteringDayAndWeekShowsAllNeverAHiddenFilterAndAViewerChangeNeverReusesAChoice() {
        let roles = CalendarAgendaScope(roles: [Self.all, Self.teachOption, Self.playOption], viewer: "viewer-1")
        var fromList = CalendarChipChoice()
        fromList.pick("kid0", in: Self.listScope())
        #expect(fromList.selected(in: roles) == "all")
        var meInList = CalendarChipChoice()
        meInList.pick("me", in: Self.listScope())
        #expect(meInList.selected(in: roles) == "all", "Day and Week keep their own choice")
        var own = CalendarChipChoice()
        own.pick("me", in: roles)
        #expect(own.selected(in: roles) == "me")
        #expect(own.selected(in: CalendarAgendaScope(roles: [Self.all, Self.playOption], viewer: "viewer-1")) == "all", "a changed offered scope set is not the same choice")
        #expect(own.selected(in: CalendarAgendaScope(roles: [Self.all, Self.teachOption], viewer: "viewer-1")) == "all")
        #expect(own.selected(in: CalendarAgendaScope(roles: [Self.all, Self.teachOption, Self.playOption], viewer: "viewer-2")) == "all")
    }

    @Test func theChoiceResetsOnlyWhenAFreshSuccessfulReadChangesTheOfferedScopeSet() {
        let both = CoachSidesRead.scopes([Self.all, Self.teachOption, Self.playOption])
        let teachOnly = CoachSidesRead.scopes([Self.all, Self.teachOption])
        #expect(!CoachScopeBuilder.resetsChoice(from: both, to: both) && !CoachScopeBuilder.resetsChoice(from: .none, to: .none))
        #expect(CoachScopeBuilder.resetsChoice(from: both, to: teachOnly) && CoachScopeBuilder.resetsChoice(from: teachOnly, to: both))
        #expect(CoachScopeBuilder.resetsChoice(from: .none, to: both) && CoachScopeBuilder.resetsChoice(from: both, to: .none) && CoachScopeBuilder.resetsChoice(from: both, to: .scopes([])))
        #expect(!CoachScopeBuilder.resetsChoice(from: .loading, to: both) && !CoachScopeBuilder.resetsChoice(from: both, to: .loading) && !CoachScopeBuilder.resetsChoice(from: .loading, to: .loading), "loading is not a fresh scope change")
        #expect(CoachScopeBuilder.resetsChoice(from: .scopes([Self.all, CalendarScopeOption(key: "teach", label: "I teach")]), to: .scopes([Self.all, CalendarScopeOption(key: "teach", label: "Paid hitting")])))
    }

    @Test func aRefreshKeepsTheSelectionOnlyWhileTheSameViewerAndScopeSetAreOfferedAndLoadingOrAFailedReadNeverUnlocksIt() {
        let offered: [CalendarScopeOption] = [Self.all, Self.teachOption, Self.playOption]
        let roles = CalendarAgendaScope(roles: offered, viewer: "viewer-1")
        var choice = CalendarChipChoice()
        choice.pick("me", in: roles)
        let kept = CoachScopeBuilder.resolve(read: .scopes(offered), viewer: "viewer-1", choice: choice)
        #expect(kept.projection.selected == "me" && !kept.projection.editable && kept.scope?.chips.map(\.key) == ["all", "teach", "me"])
        let loading = CoachScopeBuilder.resolve(read: .loading, viewer: "viewer-1", choice: choice)
        #expect(loading.scope == nil && loading.projection.selected == "all" && !loading.projection.editable, "missing scopes are never treated as a fresh set")
        let retainedTeach = CoachScopeProjection(selected: "teach", locked: false).gated(by: .loading)
        #expect(retainedTeach.selected == "teach" && !retainedTeach.editable, "a retained selection stays read-only while loading")
        let failedLast: CalendarLayerState<CalendarDays> = .failed(Self.error, lastKnown: Self.days(#"[{"key":"all","label":"All"},{"key":"teach","label":"I teach"},{"key":"play","label":"I play"}]"#))
        #expect(failedLast.sidesRead == .scopes(offered) && CoachScopeBuilder.resolve(read: failedLast.sidesRead, viewer: "viewer-1", choice: choice).projection.selected == "me")
        let failedNone: CalendarLayerState<CalendarDays> = .failed(Self.error, lastKnown: nil)
        #expect(failedNone.sidesRead == .loading && !CoachScopeBuilder.resolve(read: failedNone.sidesRead, viewer: "viewer-1", choice: choice).projection.editable)
        let fresh = CoachScopeBuilder.resolve(read: .scopes([Self.all, Self.teachOption]), viewer: "viewer-1", choice: choice)
        #expect(fresh.projection.selected == "all" && fresh.projection.editable, "a successful fresh response with a changed set resets to All")
        let otherViewer = CoachScopeBuilder.resolve(read: .scopes(offered), viewer: "viewer-2", choice: choice)
        #expect(otherViewer.projection.selected == "all" && otherViewer.projection.editable, "a viewer change never reuses a choice")
        let none = CoachScopeBuilder.resolve(read: .none, viewer: "viewer-1", choice: choice)
        #expect(none.scope == nil && none.projection == .all && none.projection.editable, "a legacy server shows everything and keeps editing")
    }

    @Test(.enabled(if: CoachCalendarScopeTests.appSources != nil)) func aViewerChangeResetsTheChoiceAndTheSidesReadThroughTheScreenAndAFreshScopeSetResetsItOnTheSidesCallback() {
        let coach = Self.source("CoachCalendar.swift")
        let screen = Self.section(of: coach, from: "struct CoachCalendarScreen: View {", to: "struct CalendarWeekScreen: View {")
        #expect(screen.contains(".onChange(of: checkoutScope(session)) { _, _ in\n            sides = .loading\n            gridChoice.reset()\n        }"))
        #expect(screen.contains(".onChange(of: sides) { old, new in\n            if CoachScopeBuilder.resetsChoice(from: old, to: new) { gridChoice.reset() }\n        }"))
        #expect(screen.contains("onSides: { read in if read != .loading { sides = read } })") && screen.components(separatedBy: "gridChoice.reset()").count - 1 == 2)
        #expect(screen.components(separatedBy: "sides = .loading").count - 1 == 1 && screen.contains("@State private var sides = CoachSidesRead.loading"))
    }

    @Test func theSidesReadFollowsTheLayerStateAndOnlyASuccessfulReadWithoutScopesIsLegacy() {
        let none: CalendarLayerState<CalendarDays> = .known(Self.days(nil))
        let carried: CalendarLayerState<CalendarDays> = .known(Self.days(#"[{"key":"all","label":"All"},{"key":"teach","label":"I teach"}]"#))
        let empty: CalendarLayerState<CalendarDays> = .known(Self.days("[]"))
        #expect(none.sidesRead == .none && carried.sidesRead == .scopes([Self.all, Self.teachOption]) && empty.sidesRead == .scopes([]))
        for state in [CalendarLayerState<CalendarDays>.loading, .unknown, .failed(Self.error, lastKnown: nil)] { #expect(state.sidesRead == .loading) }
        #expect(CalendarLayerState<CalendarDays>.failed(Self.error, lastKnown: Self.days(nil)).sidesRead == .none)
        #expect(CalendarLayerState<CalendarDays>.failed(Self.error, lastKnown: Self.days("[]")).sidesRead == .scopes([]))
    }

    private static let realDays = #"""
    {"timezone":"America/New_York","today":"2026-12-04","title":"Dec 4 – Dec 10","scopes":[{"key":"all","label":"All"},{"key":"teach","label":"I teach"},{"key":"play","label":"I play"}],
     "days":[{"date":"2026-12-06","title":"Sun, Dec 6","isToday":false,"canAdd":true,"addStart":null,"emptyText":"Free","blocks":[],"items":[
       {"id":"session:s1","kind":"group_lesson","kindLabel":"Group lesson","title":"Adult Clinic","startsAt":"2026-12-06T22:00:00.000Z","endsAt":"2026-12-06T23:00:00.000Z","timeText":"5 – 6 PM","place":null,"who":null,"dayText":null,"notPaid":null,"alerts":[],"open":false,"cancelled":false,"statusLabel":null,"link":{"sessionId":"s1","eventId":null,"dayId":null,"bookingId":null,"registrationId":null},"side":"teach","state":"confirmed"},
       {"id":"booking:b1","kind":"booking","kindLabel":"Booking","title":"Paid hitting · Sam Okafor","startsAt":"2026-12-07T14:00:00.000Z","endsAt":"2026-12-07T15:00:00.000Z","timeText":"9 – 10 AM","place":null,"who":"Alex","dayText":null,"notPaid":null,"alerts":[],"open":false,"cancelled":false,"statusLabel":null,"link":{"sessionId":null,"eventId":null,"dayId":null,"bookingId":"b1","registrationId":null},"side":"play","state":"confirmed"},
       {"id":"booking:b2","kind":"booking","kindLabel":"Booking","title":"Mia lesson · Dave","startsAt":"2026-12-08T14:00:00.000Z","endsAt":"2026-12-08T15:00:00.000Z","timeText":"9 – 10 AM","place":null,"who":"Mia","dayText":null,"notPaid":null,"alerts":[],"open":false,"cancelled":false,"statusLabel":null,"link":{"sessionId":null,"eventId":null,"dayId":null,"bookingId":"b2","registrationId":null},"side":"family","state":"confirmed"}]}]}
    """#

    @Test func theRealServerResponseDecodesToTheExpectedChipsProjectionAndGreen() throws {
        let days = try VamoJSON.decoder().decode(CalendarDays.self, from: Data(Self.realDays.utf8))
        #expect(days.sidesRead == .scopes([Self.all, Self.teachOption, Self.playOption]))
        let items = days.days.flatMap(\.items)
        #expect(items.map(\.side) == ["teach", "play", "family"] && items.map(\.state) == ["confirmed", "confirmed", "confirmed"])
        let resolved = CoachScopeBuilder.resolve(read: days.sidesRead, viewer: "viewer-1", choice: CalendarChipChoice())
        #expect(resolved.scope?.chips.map(\.key) == ["all", "teach", "me"] && resolved.scope?.chips.map(\.label) == ["All", "I teach", "I play"])
        #expect(resolved.projection.editable && !resolved.projection.isFiltering)
        let teach = CoachScopeProjection(selected: "teach"), me = CoachScopeProjection(selected: "me")
        #expect(items.filter(teach.keepsItem).map(\.id) == ["session:s1"] && items.filter(me.keepsItem).map(\.id) == ["booking:b1"])
        #expect(items.map { CoachScopeProjection.isConfirmedTeaching(kind: .booked, item: $0) } == [true, false, false])
        let single = try VamoJSON.decoder().decode(CalendarDays.self, from: Data(Self.realDays.replacingOccurrences(of: #"[{"key":"all","label":"All"},{"key":"teach","label":"I teach"},{"key":"play","label":"I play"}]"#, with: "[]").utf8))
        let one = CoachScopeBuilder.resolve(read: single.sidesRead, viewer: "viewer-1", choice: CalendarChipChoice())
        #expect(single.sidesRead == .scopes([]) && one.scope == nil && one.projection.editable && !one.projection.isFiltering)
    }

    @Test func loadingUnknownAndAFailedReadWithoutAGoodReadNeverExposeEditsUnderAnySelection() {
        for selected in ["all", "teach", "me"] {
            let projection = CoachScopeProjection(selected: selected)
            for read in [CoachSidesRead.loading] {
                let gated = projection.gated(by: read)
                #expect(!gated.editable && gated.selected == selected, "\(selected)")
            }
        }
        #expect(CoachScopeProjection(selected: "me").gated(by: .loading).isFiltering)
        #expect(CoachScopeProjection(selected: "me").gated(by: .none).editable && !CoachScopeProjection(selected: "me").gated(by: .none).isFiltering)
        #expect(!CoachScopeProjection(selected: "me").gated(by: .scopes([Self.all, Self.playOption])).editable)
        #expect(CoachScopeProjection(selected: "teach").gated(by: .scopes([Self.all, Self.teachOption])).editable)
    }

    @Test func aFailedRefreshWithAnExistingGridKeepsTheSelectionReadOnlyAndALegacyLastReadStaysLegacy() {
        let me = CoachScopeProjection(selected: "me")
        let sides: CalendarLayerState<CalendarDays> = .failed(Self.error, lastKnown: Self.days(#"[{"key":"all","label":"All"},{"key":"play","label":"I play"}]"#))
        #expect(sides.sidesRead != .loading && !me.gated(by: sides.sidesRead).editable && me.gated(by: sides.sidesRead).isFiltering)
        let legacy: CalendarLayerState<CalendarDays> = .failed(Self.error, lastKnown: Self.days(nil))
        #expect(me.gated(by: legacy.sidesRead).editable)
    }

    @Test func theHostResolvesTheChipsAndTheProjectionFromTheSidesReadAlone() {
        var choice = CalendarChipChoice()
        let roles = CalendarAgendaScope(roles: [Self.all, Self.teachOption, Self.playOption], viewer: "viewer-1")
        choice.pick("me", in: roles)
        let carried = CoachScopeBuilder.resolve(read: .scopes([Self.all, Self.teachOption, Self.playOption]), viewer: "viewer-1", choice: choice)
        #expect(carried.scope?.chips.map(\.key) == ["all", "teach", "me"] && carried.projection.selected == "me" && !carried.projection.editable)
        let dropped = CoachScopeBuilder.resolve(read: .scopes([Self.all, Self.teachOption]), viewer: "viewer-1", choice: choice)
        #expect(dropped.projection.selected == "all" && dropped.projection.editable)
        let single = CoachScopeBuilder.resolve(read: .scopes([Self.all]), viewer: "viewer-1", choice: choice)
        #expect(single.scope == nil && single.projection.selected == "all" && single.projection.editable, "a single scope shows no chip bar and no hidden filter")
        let loading = CoachScopeBuilder.resolve(read: .loading, viewer: "viewer-1", choice: choice)
        #expect(loading.scope == nil && !loading.projection.editable && !loading.projection.isFiltering)
        let legacy = CoachScopeBuilder.resolve(read: .none, viewer: "viewer-1", choice: choice)
        #expect(legacy.scope == nil && legacy.projection.editable && !legacy.projection.isFiltering)
        let stranger = CoachScopeBuilder.resolve(read: .scopes([Self.all, Self.teachOption, Self.playOption]), viewer: "viewer-2", choice: choice)
        #expect(stranger.projection.selected == "all")
    }

    @Test func allShowsEverythingAndKeepsEditing() {
        let all = CoachScopeProjection.all
        #expect(!all.isFiltering && all.editable)
        for item in [Self.teach, Self.own, Self.family, Self.other] { #expect(all.keeps(kind: .booked, item: item)) }
        #expect(all.keeps(kind: .booked, item: nil) && all.keeps(kind: .available, item: nil) && all.keeps(kind: .busy, item: nil))
    }

    @Test func iTeachKeepsProviderEntriesPlusAvailabilityAndBusyAndStaysEditable() {
        let teach = CoachScopeProjection(selected: "teach")
        #expect(teach.isFiltering && teach.editable)
        #expect(teach.keeps(kind: .booked, item: Self.teach) && teach.keeps(kind: .occupied, item: Self.teach))
        for item in [Self.own, Self.family, Self.other, Self.item("x", side: nil)] { #expect(!teach.keeps(kind: .booked, item: item)) }
        #expect(!teach.keeps(kind: .booked, item: nil) && teach.keeps(kind: .available, item: nil) && teach.keeps(kind: .busy, item: nil))
    }

    @Test func iPlayIsTheViewersOwnParticipationOnlyAndNeverAFamilyOrOtherRowAndNeverEditable() {
        let me = CoachScopeProjection(selected: "me")
        #expect(me.isFiltering && !me.editable)
        #expect(me.keeps(kind: .booked, item: Self.own))
        for item in [Self.teach, Self.family, Self.other, Self.item("x", side: nil)] { #expect(!me.keeps(kind: .booked, item: item)) }
        #expect(!me.keeps(kind: .available, item: nil) && !me.keeps(kind: .busy, item: nil))
    }

    @Test func aChildSelectionIsNeverAProjectionAndAnUnknownSelectionHidesNothingAndOffersNothingOnlyUnderAll() {
        let odd = CoachScopeProjection(selected: "kid0")
        #expect(odd.isFiltering && !odd.editable && !odd.keeps(kind: .booked, item: Self.family) && !odd.keeps(kind: .booked, item: Self.own))
        #expect(CoachScopeBuilder.resolve(read: .scopes([Self.all, Self.teachOption]), viewer: "viewer-1", choice: { var c = CalendarChipChoice(); c.pick("kid0", in: Self.listScope()); return c }()).projection.selected == "all")
    }

    @Test func onlyAnExplicitlyConfirmedTeachingBookedEntryIsGreen() {
        #expect(CoachScopeProjection.isConfirmedTeaching(kind: .booked, item: Self.teach))
        for state in ["pending", "unbooked", "cancelled", "unknown", ""] {
            #expect(!CoachScopeProjection.isConfirmedTeaching(kind: .booked, item: Self.item("s", side: "teach", state: state)), "\(state)")
        }
        #expect(!CoachScopeProjection.isConfirmedTeaching(kind: .booked, item: Self.item("s", side: "teach")))
        for side in ["play", "family", "other", ""] { #expect(!CoachScopeProjection.isConfirmedTeaching(kind: .booked, item: Self.item("s", side: side, state: "confirmed")), "\(side)") }
        for kind in [GridEntryKind.available, .busy] { #expect(!CoachScopeProjection.isConfirmedTeaching(kind: kind, item: Self.teach), "\(kind)") }
        #expect(CoachScopeProjection.isConfirmedTeaching(kind: .occupied, item: Self.teach), "the availability read's occupied span carries the matched session on the real grid")
        #expect(!CoachScopeProjection.isConfirmedTeaching(kind: .occupied, item: nil), "an unmatched occupied span is a neutral Busy")
        for state in ["pending", "unbooked", "cancelled", "unknown", ""] { #expect(!CoachScopeProjection.isConfirmedTeaching(kind: .occupied, item: Self.item("s", side: "teach", state: state)), "\(state)") }
        for side in ["play", "family", "other", ""] { #expect(!CoachScopeProjection.isConfirmedTeaching(kind: .occupied, item: Self.item("s", side: side, state: "confirmed")), "\(side)") }
        #expect(!CoachScopeProjection.isConfirmedTeaching(kind: .booked, item: nil))
        #expect(CoachCalendarChrome.teachFill == EmeraldPearl.tintMint && CoachCalendarChrome.teachInk == EmeraldPearl.green)
    }

    @Test(.enabled(if: CoachCalendarScopeTests.appSources != nil)) func theScopeSitsDirectlyBelowTheTabsTakesEverythingFromTheDaysReadAndHasNoSecondRead() {
        let coach = Self.source("CoachCalendar.swift")
        let screen = Self.section(of: coach, from: "struct CoachCalendarScreen: View {", to: "struct CalendarWeekScreen: View {")
        #expect(screen.contains("EPSegmented(selection: selection, options: CalendarViewTab.allCases.map { (value: $0, label: $0.label) },") && screen.contains("            switch tab {"))
        #expect(screen.contains("CoachScopeHost(sides: sides, choice: $gridChoice) { projection in") && screen.contains(".environment(\\.coachScope, projection)") && screen.contains(".id(gridIdentity)"))
        #expect(screen.contains("@State private var sides = CoachSidesRead.loading") && screen.contains("@State private var gridChoice = CalendarChipChoice()") && screen.contains("onSides: { read in if read != .loading { sides = read } })"))
        #expect(screen.contains("if !chosen.honorsChips { choice.reset() }"))
        let host = Self.source("CoachScopeHost.swift")
        #expect(host.contains("CoachScopeBuilder.resolve(read: sides, viewer: checkoutScope(session) ?? \"\", choice: choice)") && host.contains("if let scope = resolved.scope, scope.chips.count > 1 {\n                EPGreenRegion(content: { AgendaChipBar(scope: scope, choice: $choice, minHeight: 34) }, bottomPadding: 6)") && host.contains("content(resolved.projection)"))
        for source in [host, coach, Self.source("CalendarDayGrid.swift")] {
            let withoutStyle = source.replacingOccurrences(of: ".calendarListStyle()", with: "")
            #expect(!withoutStyle.contains("calendarList") && !withoutStyle.contains("CalendarListResult") && !withoutStyle.contains("CalendarListInput") && !withoutStyle.contains("CalendarAgendaScope(base") && !withoutStyle.contains("CalendarAgendaScope(data"))
            #expect(!source.contains(".run(.calendarList"))
        }
        #expect(!host.contains("session.api") && !host.contains("api.run") && !host.contains("TimeZone"))
        let grid = Self.source("CalendarDayGrid.swift")
        #expect(grid.contains("@Environment(\\.coachScope) private var rawCoachScope"))
        #expect(grid.contains("private var coachScope: CoachScopeProjection { rawCoachScope.gated(by: sidesRead) }") && grid.contains("private var sidesRead: CoachSidesRead { model.calendar.sidesRead }"))
        #expect(!grid.contains("carriesSides") && !grid.contains("displayValue?.sidesRead") && grid.contains(".onChange(of: sidesRead, initial: true) { _, read in onSides(read) }"))
        #expect(grid.contains("if status.showsContent {\n            Group { if view == .week { weekContent } else { dayContent } }\n                .environment(\\.coachScope, coachScope)\n        } else {\n            Spacer(minLength: 0)\n        }"))
        #expect(grid.components(separatedBy: ".environment(\\.coachScope, coachScope)").count - 1 == 1)
        #expect(grid.contains("candidates: coachScope.editable ? candidates(layout) : [], tappableAvailable: coachScope.editable && changeEnabled(layout),"))
        #expect(grid.contains("let canChange = coachScope.editable && (column.day.controls.edit == .enabled || column.day.controls.remove == .enabled)"))
        #expect(grid.contains("let canCreate = coachScope.editable && (column.day.controls.create == .enabled || column.day.blockControl == .enabled)"))
        #expect(grid.contains("layout.entries.filter { coachScope.keeps(kind: $0.kind, item: item($0.sourceId)) && GridLiveness.isLive(") && grid.contains("column.entries.filter { coachScope.keeps(kind: $0.entry.kind, item: item($0.entry.sourceId)) && GridLiveness.isLive("))
        #expect(grid.components(separatedBy: "coachScope.keepsItem(").count - 1 == 2)
    }

    @Test(.enabled(if: CoachCalendarScopeTests.appSources != nil)) func theGreenIsDrawnOnlyThroughTheExplicitRuleAndEveryOtherKeepsItsStyling() {
        let grid = Self.source("CalendarDayGrid.swift")
        let card = Self.section(of: grid, from: "struct GridEntryCard: View {", to: "struct GridEntryView: View {")
        #expect(card.contains("private var isTeaching: Bool { !entry.cancelled && CoachScopeProjection.isConfirmedTeaching(kind: entry.kind, item: item) }"))
        #expect(card.contains("Color(hex: CoachCalendarChrome.teachInk)") && card.contains("Color(hex: CoachCalendarChrome.teachFill)"))
        #expect(card.contains("isAvailable ? availableFill : (isTeaching ? teachFill : tint.opacity(0.2))") && card.contains("fill(item.flatMap { KindStyle.typeColor($0.kind) } ?? (isTeaching ? teachInk : tint))"))
        #expect(!card.contains("confirmed != false") && !card.contains("coachScope"))
        #expect(card.contains("case .busy: .gray") && card.contains("case .occupied:") && card.contains("case .booked:") && card.contains("Color(hex: CalendarAvailableLook.fill)"))
        #expect(grid.contains("AgendaLook.dash") && grid.contains("CalendarAgenda.clock"))
        #expect(!grid.contains("AgendaRow") && !grid.contains("AgendaChip") && !grid.contains("AgendaMonthView") && !grid.contains("CalendarAgenda.agenda"))
    }
}
