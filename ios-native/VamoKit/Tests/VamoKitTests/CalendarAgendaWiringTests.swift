import Foundation
import Testing
@testable import VamoKit

struct CalendarAgendaWiringTests {
    private static let appSources: URL? = {
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { directory.deleteLastPathComponent() }
        let candidate = directory.appendingPathComponent("Vamoverse", isDirectory: true)
        return FileManager.default.fileExists(atPath: candidate.appendingPathComponent("CalendarAgendaLook.swift").path) ? candidate : nil
    }()

    private static func source(_ name: String) -> String {
        guard let root = appSources else { return "" }
        return (try? String(contentsOf: root.appendingPathComponent(name), encoding: .utf8)) ?? ""
    }

    private static func allSources() -> [(name: String, text: String)] {
        guard let root = appSources, let names = try? FileManager.default.contentsOfDirectory(atPath: root.path) else { return [] }
        return names.filter { $0.hasSuffix(".swift") }.sorted().map { ($0, source($0)) }
    }

    @Test(.enabled(if: CalendarAgendaWiringTests.appSources != nil)) func theZoneNoteGetsTwoLinesAndStaysOptional() {
        let agenda = Self.source("CalendarAgendaViews.swift")
        #expect(agenda.contains("if let zoneNote = item.zoneNote { Text(zoneNote).font(.footnote).foregroundStyle(EP.readable).lineLimit(2)"), "the 45-character zone note fits on two lines")
        #expect(!agenda.contains("if let zoneNote = item.zoneNote { Text(zoneNote).font(.footnote).foregroundStyle(EP.readable).lineLimit(1)"), "no single-line zone note left")
    }
    private static let kitSources: URL? = {
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<3 { directory.deleteLastPathComponent() }
        let candidate = directory.appendingPathComponent("Sources", isDirectory: true).appendingPathComponent("VamoKit", isDirectory: true)
        return FileManager.default.fileExists(atPath: candidate.appendingPathComponent("VamoTypeGlyph.swift").path) ? candidate : nil
    }()

    private static func kitSource(_ name: String) -> String {
        guard let root = kitSources else { return "" }
        return (try? String(contentsOf: root.appendingPathComponent(name), encoding: .utf8)) ?? ""
    }

    @Test(.enabled(if: CalendarAgendaWiringTests.kitSources != nil)) func theTypeGlyphDrawsCenteredAtAnySize() {
        let glyph = Self.kitSource("VamoTypeGlyph.swift")
        #expect(glyph.contains(".frame(width: 24, height: 24)"), "the 24-unit drawing gets its own box")
        #expect(glyph.contains(".scaleEffect(size / 24)"), "the drawing scales into the asked size")
    }

    @Test(.enabled(if: CalendarAgendaWiringTests.appSources != nil)) func theChosenChipShowsWhiteInitials() {
        let agenda = Self.source("CalendarAgendaViews.swift")
        #expect(agenda.contains("chipLabel(chip, selected: selected == chip.key)"), "the chip state reaches the label")
        #expect(agenda.contains("Avatar(name: chip.label, photoUrl: chip.photoUrl, size: 20, selected: selected)"), "the chosen chip inverts its avatar")
        let me = Self.source("MeScreen.swift")
        #expect(me.contains("selected ? Color.white"), "chosen initials read white, with or without a photo above them")
        #expect(me.contains("if let url, let image = shown(for: url)"), "a photo still shows instead of initials")
    }

    @Test(.enabled(if: CalendarAgendaWiringTests.appSources != nil)) func theStudentsScreenShowsWhoWaits() {
        let crew = Self.source("CrewScreen.swift")
        #expect(crew.contains("Waiting for a lesson"), "the waiting heading stands above the students")
        #expect(crew.contains("WaitingLessonRowView(row:"), "one row per waiting player")
        #expect(crew.contains("on your waitlist"), "each row names its place in line")
        #expect(crew.contains("students.waiting.pick."), "Pick a time per row")
        #expect(crew.contains("students.waiting.remove."), "Remove per row")
        #expect(crew.contains("(try? await waiting.get())?.items ?? []"), "students still appear when the waiting call fails")
    }

    @Test(.enabled(if: CalendarAgendaWiringTests.appSources != nil)) func pickATimeOpensTheFormPrefilled() {
        let cards = Self.source("LessonCardViews.swift")
        #expect(cards.contains("openNewLesson(card: current)"), "the card hands its request over")
        #expect(cards.contains(".newLesson(player:"), "player, kind and request travel with the link")
        let form = Self.source("SingleLessonScreen.swift")
        #expect(form.contains("initialPlayerId") && form.contains("initialKind") && form.contains("lessonRequestId"), "the form takes the prefill")
        #expect(form.contains("input.lessonRequestId = !isGroup ? lessonRequestId : nil"), "sending the invite consumes the request")
    }

    @Test func theAppSourceAnchorIsPresentWhenTheVerificationRunRequiresIt() {
        let required = ProcessInfo.processInfo.environment["VAMO_REQUIRE_APP_SOURCES"] == "1"
        let present = Self.appSources != nil
        print("CALENDAR AGENDA gate: required=\(required) appSourcesPresent=\(present)")
        #expect(present || !required)
    }

    @Test(.enabled(if: CalendarAgendaWiringTests.appSources != nil)) func theDayGridShowsThePrivateStudentInitials() {
        let grid = Self.source("CalendarDayGrid.swift")
        for token in ["if (item.kind == \"lesson\" || item.kind == \"booking\"), let who = item.who", "!GridEntryCard.isCount(who)", "Avatar(name: who, photoUrl: item.photoUrl, size: GridConstants.avatarSize)", "!who.isEmpty", "Text(entry.visibleLabel)", "KindStyle(item.kind).icon", ".accessibilityIdentifier(\"calendar.gridWho\")", "Rectangle().fill(EP.sage).frame(height: 2)"] {
            #expect(grid.contains(token), "\(token)")
        }
    }

    @Test(.enabled(if: CalendarAgendaWiringTests.appSources != nil)) func compactWeekTitlesStayOnOneLineWithAScaleDownAndDelegateTheTimeRule() {
        let grid = Self.source("CalendarDayGrid.swift")
        for token in [".lineLimit(1).minimumScaleFactor(compact ? 0.85 : 1)", "DayGridMetrics.hidesTime(heightMinutes: heightMinutes, hourHeight: Double(GridConstants.weekHourHeight))"] {
            #expect(grid.contains(token), "\(token)")
        }
    }

    @Test(.enabled(if: CalendarAgendaWiringTests.appSources != nil)) func availableBlocksShowTheWordWithTheRangeBelow() {
        let grid = Self.source("CalendarDayGrid.swift")
        for token in ["if isAvailable { return GridCopy.available }", "Text(GridTimeText.shortRange(of: entry, timeZoneId: timeZoneId)).font(.caption2)"] {
            #expect(grid.contains(token), "\(token)")
        }
    }

    @Test(.enabled(if: CalendarAgendaWiringTests.appSources != nil)) func theDayGridAndListRowsShowTheServerPayTag() {
        let grid = Self.source("CalendarDayGrid.swift")
        #expect(grid.contains("if let tag = item?.payTag { PayTagView(tag: tag) }"))
        let coach = Self.source("CoachCalendar.swift")
        #expect(coach.contains("struct PayTagView: View {") && coach.contains("if let tag = item.payTag { PayTagView(tag: tag) }"))
    }

    @Test func thePayTagAndHistoryPhotoDecodeWithAbsentDefaults() throws {
        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .iso8601
        let base = #"{"id":"e1","kind":"lesson","kindLabel":"Private","title":"Private lesson","startsAt":"2026-12-01T01:00:00Z","endsAt":"2026-12-01T02:00:00Z","timeText":"5–6 PM","alerts":[],"open":true,"cancelled":false,"link":{}}"#
        let tagged = try decoder.decode(CalendarItem.self, from: #"{"id":"e1","kind":"lesson","kindLabel":"Private","title":"Private lesson","startsAt":"2026-12-01T01:00:00Z","endsAt":"2026-12-01T02:00:00Z","timeText":"5–6 PM","payTag":{"kind":"prepaid","text":"Prepaid"},"alerts":[],"open":true,"cancelled":false,"link":{}}"#.data(using: .utf8)!)
        #expect(tagged.payTag?.kind == "prepaid" && tagged.payTag?.text == "Prepaid")
        let bare = try decoder.decode(CalendarItem.self, from: base.data(using: .utf8)!)
        #expect(bare.payTag == nil)
        let row = try JSONDecoder().decode(LessonHistoryRow.self, from: #"{"sessionId":"s","playerId":"p","title":"t","kind":"lesson","dateText":"d","timeText":"t","photoUrl":"https://x/y.jpg","hasRecap":false}"#.data(using: .utf8)!)
        #expect(row.photoUrl == "https://x/y.jpg")
        let norow = try JSONDecoder().decode(LessonHistoryRow.self, from: #"{"sessionId":"s","playerId":"p","title":"t","kind":"lesson","dateText":"d","timeText":"t","hasRecap":false}"#.data(using: .utf8)!)
        #expect(norow.photoUrl == nil)
    }

    @Test(.enabled(if: CalendarAgendaWiringTests.appSources != nil)) func theWeekStripMarksBookedDaysAndUsesTheLockedTile() {        let strip = Self.source("CalendarWeekStrip.swift")
        for token in [".foregroundStyle(chosen ? EP.white : EP.ink)", ".background(chosen ? EP.green : Color.clear", ".frame(maxWidth: .infinity, minHeight: AgendaLook.target)", "private let letters = [\"Sun\", \"Mon\", \"Tue\", \"Wed\", \"Thu\", \"Fri\", \"Sat\"]"] {
            #expect(strip.contains(token), "\(token)")
        }
        let grid = Self.source("CalendarDayGrid.swift")
        #expect(grid.contains("hasMarks: { layout(for: $0)?.layout.entries.contains { $0.kind != .available } == true }"), "strip dots read the day layouts")
    }

    @Test(.enabled(if: CalendarAgendaWiringTests.appSources != nil)) func theDayGridDrawsTheNowLineOnlyOnToday() {
        let grid = Self.source("CalendarDayGrid.swift")
        for token in ["nowLineTop", "let now = Business.now()", "guard now >= layout.dayStart && now < layout.dayEnd else { return nil }", ".accessibilityIdentifier(\"calendar.nowLine\")", ".onChange(of: layout.entries.isEmpty)", "if !empty { anchoredDay = nil; anchorOnce(reader) }"] {
            #expect(grid.contains(token), "\(token)")
        }
    }

    @Test func theFixtureNowLineGatePassesOnTheSeededToday() throws {
        let anchor = try #require(ISO8601DateFormatter().date(from: "2026-12-01T00:25:00Z"))
        let zone = try #require(TimeZone(identifier: "America/Los_Angeles"))
        let now = BusinessClock(anchor: anchor, launch: anchor, timeZone: zone).now(system: anchor)
        let layout = try #require(DayGridLayout.build(date: "2026-11-30", timeZoneId: "America/Los_Angeles", sources: [], busyKnown: true, itemCount: 0, blockCount: 0))
        #expect(now >= layout.dayStart && now < layout.dayEnd)
        let minutes = Int(now.timeIntervalSince(layout.dayStart) / 60) - layout.windowStartMinutes
        #expect(minutes == 565)
        let metrics = DayGridMetrics(layout: layout)
        let top = metrics.y(minutes: minutes)
        #expect(top > metrics.y(minutes: 540) && top < metrics.y(minutes: 600))
        #expect(top >= 0 && top <= metrics.contentHeight)
    }

    @Test(.enabled(if: CalendarAgendaWiringTests.appSources != nil)) func onlyTheCalendarSurfacesUseTheAgendaAndNoOtherOwnersScreenDoes() {
        let mounts = ["AgendaRow(", "AgendaChipBar(", "AgendaSections(", "AgendaMonthView(", "CoachAgendaHost(", "CalendarAgendaScope("]
        let users = Self.allSources().filter { source in mounts.contains { source.text.contains($0) } }.map(\.name)
        #expect(users == ["CalendarAgendaViews.swift", "CalendarReadOnlyHost.swift", "CalendarReadOnlyViews.swift", "CoachCalendar.swift", "CoachScopeHost.swift", "HomeScreen.swift"])
        for other in ["CalendarDayGrid.swift", "CalendarAvailabilitySheet.swift", "FindScreen.swift", "MoneyScreen.swift", "InboxScreens.swift", "TodoSection.swift", "CalendarTodoHost.swift"] {
            let text = Self.source(other)
            #expect(!text.isEmpty, "\(other)")
            for token in mounts + ["CalendarViewSwitch"] { #expect(!text.contains(token), "\(other) \(token)") }
        }
    }

    @Test(.enabled(if: CalendarAgendaWiringTests.appSources != nil)) func theChipChoiceIsKeyedOnALocalSessionScopeAndNeverOnATokenOrALoggableId() {
        let home = Self.source("HomeScreen.swift")
        let views = Self.source("CalendarAgendaViews.swift")
        #expect(home.contains("CalendarAgendaScope(data.agenda, viewer: checkoutScope(session) ?? \"\")"))
        #expect(views.contains("let viewer = checkoutScope(session)") && views.contains("content(snapshot, viewer: viewer ?? \"\")") && views.contains("CalendarAgendaScope(snapshot.result, viewer: viewer)"))
        for (name, text) in [("HomeScreen.swift", home), ("CalendarAgendaViews.swift", views), ("CalendarAgendaLook.swift", Self.source("CalendarAgendaLook.swift"))] {
            for token in ["accessToken", "refreshToken", "session.token", "bearer", "userId", "account?.userId", "print(", "NSLog", "os_log", "Logger("] { #expect(!text.contains(token), "\(name) \(token)") }
        }
        #expect(home.contains("@State private var choice = CalendarChipChoice()") && Self.source("CoachCalendar.swift").contains("@State private var choice = CalendarChipChoice()"))
        #expect(!views.contains("UserDefaults") && !views.contains("@AppStorage") && !home.contains("@AppStorage") && !Self.source("CoachCalendar.swift").contains("@AppStorage(\"calendar.chip"))
    }

    @Test(.enabled(if: CalendarAgendaWiringTests.appSources != nil)) func theProviderMonthAndListReadInTheProviderZoneProvedByTheServerWithNoPhoneZoneFallback() {
        let views = Self.source("CalendarAgendaViews.swift")
        for token in ["session.api.run(.getCoachDays, DateRangeInput(from: day, to: day))", "CalendarAgenda.agendaInput(today: proof.today, zone: proof.timezone, extraDays: key.extraDays)", "CalendarAgenda.monthInput(date: anchor, zone: proof.timezone)",
                      "zone: snapshot.zone", "guard let input else { throw APIError(code: \"client\""] { #expect(views.contains(token), "\(token)") }
        #expect(!views.contains("TimeZone.current") && !views.contains("TimeZone(identifier: \"America") && !views.contains("defaultTimeZone"))
        let home = Self.source("HomeScreen.swift")
        #expect(home.contains("let zone = TimeZone.current.identifier") && home.contains("CalendarAgenda.agendaInput(today: today, zone: zone, extraDays: extraDays)") && !home.contains("AgendaMonthView"))
    }

    @Test(.enabled(if: CalendarAgendaWiringTests.appSources != nil)) func playersAndParentsGetTheReadOnlyListDayWeekMonthSwitchBackedOnlyByTheAuthorizedListAndNeverTheProviderHostOrEditing() {
        let home = Self.source("HomeScreen.swift")
        for token in ["CoachAgendaHost", "AgendaMonthView", "dayDate", "calendarDays", "calendarWeeks", "CalendarDayGridScreen", "CalendarAvailabilitySheet", "availability", "Availability"] { #expect(!home.contains(token), "\(token)") }
        #expect(home.contains("@State private var tab = CalendarViewTab.list") && home.contains("EPSegmented(selection: $tab, options: CalendarViewTab.allCases.map { (value: $0, label: $0.label) }, label: \"View\", identifier: \"calendar.view\",") && home.contains("onDay: { anchor = $0; tab = .day }"))
        #expect(!home.contains("TodoSection") && home.contains("PlayerRangeHost(tab: tab, anchor: anchor ?? CalendarAgenda.today(zone: data.zone) ?? \"\", choice: $choice,"))
        let order = ["EPSegmented(selection: $tab", "PlayerRangeHost(tab: tab", "AgendaChipBar(scope: scope", "AgendaSections(scope: scope"].compactMap { home.range(of: $0)?.lowerBound }
        #expect(order.count == 4 && order == order.sorted())
    }

    @Test(.enabled(if: CalendarAgendaWiringTests.appSources != nil)) func theProviderSwitchSitsInTheGreenHeroAndOnlyListAndMonthShowAChipFilter() {
        let coach = Self.source("CoachCalendar.swift")
        let screen = coach.components(separatedBy: "struct CoachCalendarScreen: View {").last?.components(separatedBy: "struct CalendarWeekScreen: View {").first ?? ""
        let body = screen.components(separatedBy: "    var body: some View {\n        VStack(spacing: 0) {\n").last?.components(separatedBy: "\n        .background(EP.hero.ignoresSafeArea())").first ?? ""
        #expect(!body.isEmpty && !body.contains("CalendarTodoHost") && body.components(separatedBy: "EPSegmented(selection: selection,").count - 1 == 1 && !body.contains("CalendarViewSwitch"))
        let order = ["EPGreenRegion(", "coachHeader", "EPSegmented(selection: selection,", "switch tab {", "case .list:", "case .month:", "case .day, .week:"].compactMap { body.range(of: $0)?.lowerBound }
        #expect(order.count == 7 && order == order.sorted())
        #expect(screen.contains("if !chosen.honorsChips { choice.reset() }") && screen.contains("let target = CoachCalendarAnchor.target(from: tab, to: chosen, current: current, today: today)\n            dayDate = target\n            anchor = target"))
        #expect(screen.contains("onDay: { dayDate = $0; stored = CalendarViewTab.day.rawValue }"), "a day of the week opens as that day")
        #expect(screen.contains("CoachAgendaHost(mode: .month, choice: $choice, monthDate: $monthAnchor, monthDay: $monthDay,"), "a day of the month stays in Month and lists what is on it")
        #expect(screen.contains("CoachAgendaHost(mode: .list, choice: $choice") && screen.contains("CoachAgendaHost(mode: .month, choice: $choice"))
        #expect(!screen.contains("AgendaChipBar") && !Self.source("CalendarDayGrid.swift").contains("AgendaChipBar") && screen.contains("private var tab: CalendarViewTab { CalendarViewTab(stored: stored) }"))
        #expect(screen.contains("@AppStorage(CoachPrefs.calendarView) private var stored = \"list\"") && screen.contains("private var coachHeader: some View {") && screen.contains("CoachAddMenu(date:"))
    }

    @Test(.enabled(if: CalendarAgendaWiringTests.appSources != nil)) func rowsOpenOnlyTheItemsOwnRouteThroughTheNavigatorAndNeverAGuessedOrWebLink() {
        let views = Self.source("CalendarAgendaViews.swift")
        #expect(views.contains("if let route = effectiveRoute {") && views.contains("Button { navigator.open(route, isProvider: session.account?.isProvider ?? false) } label: { content }"))
        for token in ["NavigationLink", "AppLink.parse(item", "UIApplication", "openURL", "Link(destination"] { #expect(!views.contains(token), "\(token)") }
        let chosen = views.components(separatedBy: "private var effectiveRoute: AppLink? {").last?.components(separatedBy: "    var body: some View {").first ?? ""
        #expect(chosen.contains("return item.route") && chosen.contains("if let route = item.link.agendaDayRoute() {") && chosen.components(separatedBy: "return ").count - 1 == 2, "a coach's event day, otherwise the row's own route")
        #expect(views.components(separatedBy: "item.link.").count - 1 == 3, "whether it is an event, its day and its booking, nothing else is read from the link")
        #expect(views.contains("let link = AppLink.parse(empty.action.path)") && views.contains("if case .web = link {\n                EmptyView()"))
        #expect(views.components(separatedBy: "navigator.open(").count - 1 == 3, "a row, a row that waits for an answer, and the one shared empty-state action closure")
        #expect(views.contains("let open = { navigator.open(link, isProvider: session.account?.isProvider ?? false) }") && views.components(separatedBy: "Button(action: open)").count - 1 == 2, "both empty-state button styles call that one closure")
    }

    @Test(.enabled(if: CalendarAgendaWiringTests.appSources != nil)) func monthDatesOpenTheExactDayAndTheArrowsStayInsideTheServersWindow() {
        let views = Self.source("CalendarAgendaViews.swift")
        for token in ["Button { onDate(cell.date) } label:", "\"calendar.month.cell.\\(cell.date)\"", "CalendarAgenda.inRange(previous, today: today)", "CalendarAgenda.inRange(next, today: today)",
                      "onMove: { monthDate = $0 }", "onMove: { monthDay.wrappedValue = nil; monthDate = $0 }", "onDate: { tapped in monthDay.wrappedValue = tapped }", "CalendarAgenda.month(snapshot.month, today: scope.today, items: scope.visibleItems(selected), zone: snapshot.zone)"] {
            #expect(views.contains(token), "\(token)")
        }
        #expect(views.contains("cell.itemCount == 1 ? \"1 item\" : \"\\(cell.itemCount) items\"") && views.contains("parts.append(\"today\")"))
        #expect(!views.contains("cell.itemCount)\")\n") && views.components(separatedBy: "Text(\"\\(cell.day)\")").count - 1 == 1)
    }

    @Test(.enabled(if: CalendarAgendaWiringTests.appSources != nil)) func loadingErrorsAndEmptyStatesAreRealAndAStaleMonthOrAnotherViewersResultNeverShows() {
        let views = Self.source("CalendarAgendaViews.swift")
        for token in ["@State private var read = ScopedRead<Snapshot>()", "read.begin(for: key.viewer)", "read.finish(ticket, with: Snapshot(", "startedFor: key.viewer, current: checkoutScope(session)",
                      "if read.owns(ticket, startedFor: key.viewer, current: checkoutScope(session)) { loadError = error }", ".task(id: loadKey)", "if Task.isCancelled { return }",
                      "snapshot.mode == mode && (mode == .list || monthDate == nil || snapshot.month == monthDate)", "Button(\"Try again\") { Task { await load(loadKey) } }",
                      "\"calendar.agenda.loading\"", "\"calendar.agenda.error\"", "\"calendar.agenda.empty\"", "session.handle(error)", "version: session.dataVersion", ".refreshable { await load(loadKey) }"] {
            #expect(views.contains(token), "\(token)")
        }
        #expect(!views.contains("catch {}") && views.components(separatedBy: "?? []").count - 1 == 1 && views.contains("notes: notes[item.id] ?? []"))
        #expect(views.components(separatedBy: "try? await").count - 1 == 2 && views.components(separatedBy: "let detail: BookingDetail? = try? await session.api.run(.getBooking, BookingInput(bookingId: bookingId))").count - 1 == 2, "only the note after a full class may go without its answer")
    }

    @Test(.enabled(if: CalendarAgendaWiringTests.appSources != nil)) func theNextMatchAndInviteContextAndTheOldRowsOutsideTheAgendaStayReachable() {
        let home = Self.source("HomeScreen.swift")
        for token in ["invites[item.booking.id] = [group.text] + (group.actionLabel.map { [$0] } ?? [])", "CalendarAgenda.nextMatchLine(round: next.roundLabel, startsAt: next.startsAt, court: next.courtLabel, zone: item.event.timezone)",
                      "CalendarAgenda.notes(items: data.agenda.items, nextMatches: matches, invites: invites)", "let shown = CalendarAgenda.shownLinks(items: scope.items, today: scope.today)",
                      "$0.inviteGroup != nil && !shown.bookings.contains($0.booking.id)", "$0.nextMatch != nil && !shown.registrations.contains($0.registration.id)",
                      "StatusBadge(text: action, variant: \"warning\")", "\"home.inviteGroup\"", "\"home.signup\"", "\"home.booking\""] {
            #expect(home.contains(token), "\(token)")
        }
        #expect(home.components(separatedBy: "Section(header: SageHeader(\"Your bookings\"))").count - 1 == 1 && home.components(separatedBy: "Section(header: SageHeader(\"Camps and tournaments\"))").count - 1 == 1)
        #expect(home.contains("async let bookings: [MyBooking] = session.api.allPages(.listBookings, BookingsMineInput())") && home.contains("let signups: [MyRegistration] = (try? await session.api.allPages(.listRegistrations, MineInput())) ?? []"))
    }

    @Test(.enabled(if: CalendarAgendaWiringTests.appSources != nil)) func chipsViewSwitchAndRowsAreAccessibleSelectedAnnouncedAndFortyFourPointsAndStockInDark() {
        let views = Self.source("CalendarAgendaViews.swift")
        let look = Self.source("CalendarAgendaLook.swift")
        for token in [".accessibilityAddTraits(selected == chip.key ? .isSelected : [])", ".accessibilityIdentifier(\"calendar.chip.\\(chip.key)\")", ".accessibilityLabel(\"Show: \\(filter.label)\")", ".accessibilityAddTraits(selection == tab ? .isSelected : [])",
                      ".accessibilityIdentifier(\"calendar.view.\\(tab.rawValue)\")", ".accessibilityLabel(\"View\")", ".accessibilityIdentifier(\"calendar.view\")", ".accessibilityElement(children: .combine)",
                      ".accessibilityAddTraits(.isHeader)", "if scope.chips.count > 1 {"] { #expect(views.contains(token), "\(token)") }
        for token in ["static let target: CGFloat = 44", "static let underline: CGFloat = 2", "static let rowRadius: CGFloat = 12", "static let chipRadius: CGFloat = 8", "static let timeColumn: CGFloat = 62"] { #expect(look.contains(token), "\(token)") }
        #expect(look.contains("light ? Color(hex: CalendarPaletteSpec.agendaFills[slot]) : Color(.secondarySystemBackground)") && look.contains("return [Color.green, Color.blue, Color.purple, Color.orange][slot]"))
        #expect(look.contains("static func clash(_ light: Bool) -> Color { light ? Color(hex: CalendarPaletteSpec.agendaClash) : Color.red }") && !look.contains("Color(hex: 0x") && !look.contains("Color(red:"))
        #expect(look.contains("let base: Color = dashed ? (light ? CalendarPalette.surface : Color.clear) : AgendaLook.fill(slot, light: light)") && look.contains("StrokeStyle(lineWidth: 1.5, dash: AgendaLook.dash)") && look.contains(".opacity(cancelled ? 0.5 : 1)"))
        #expect(views.contains(".strikethrough(item.isCancelled)") && views.contains("CalendarAgenda.slot(item.whose.color), dashed: CalendarAgenda.isDashed(item), cancelled: item.isCancelled"))
    }

    @Test(.enabled(if: CalendarAgendaWiringTests.appSources != nil)) func theTodoRowsShowOnlyTheServersAuthorizedPersonThroughTheSharedAvatarAndKeepTheirActionsAndIdentifiers() {
        let todo = Self.source("TodoSection.swift")
        #expect(todo.contains("if let person = card.person { Avatar(name: person.name, photoUrl: person.photoUrl, size: 32) }"))
        for token in ["AsyncImage", "URLSession", "URL(string:", "UIImage(", "Data(contentsOf", "initials(", "firstName", "split(separator"] { #expect(!todo.contains(token), "\(token)") }
        #expect(todo.contains(".buttonStyle(AppActionStyle(role: action.style == \"primary\" ? .primary : .secondary))") && todo.contains(".buttonStyle(AppActionStyle(role: .secondary))") && !todo.contains("TodoActionStyle"))
        #expect(!todo.contains(".borderedProminent") && !todo.contains(".buttonStyle(.bordered)") && !todo.contains(".controlSize("))
        for identifier in ["todo.\\(card.kind)", "todo.\\(card.kind).\\(action.key)", "todo.confirm", "todo.confirm.yes", "todo.confirm.back"] { #expect(todo.contains("\"\(identifier)"), "\(identifier)") }
        #expect(todo.contains("if action.style == \"primary\"") == false && todo.contains("tap(action)") && todo.contains("if let path = action.path { open(path); return }") && todo.contains("if action.confirm != nil { confirming = action; return }"))
    }

    @Test(.enabled(if: CalendarAgendaWiringTests.appSources != nil)) func thePrimaryActionIsDarkFilledAndTheSecondaryIsAccentOutlinedWithAFortyFourPointTarget() {
        let look = Self.source("CalendarAgendaLook.swift")
        for token in ["struct TodoActionStyle: ButtonStyle {", "let fill: Color = light ? EP.green : Color.primary", "let label: Color = primary ? (light ? Color.white : Color(.systemBackground)) : accent",
                      ".frame(minHeight: AgendaLook.target)", ".background(primary ? fill : Color.clear, in: RoundedRectangle(cornerRadius: 10))", "if !primary { RoundedRectangle(cornerRadius: 10).strokeBorder(accent, lineWidth: 1.5) }",
                      "let accent: Color = light ? CalendarPalette.accent : Color.accentColor"] { #expect(look.contains(token), "\(token)") }
    }
}
