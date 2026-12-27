import Foundation
import Testing
@testable import VamoKit

struct CalendarVisualWiringTests {
    private static let appSources: URL? = {
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { directory.deleteLastPathComponent() }
        let candidate = directory.appendingPathComponent("Vamoverse", isDirectory: true)
        return FileManager.default.fileExists(atPath: candidate.appendingPathComponent("CalendarPalette.swift").path) ? candidate : nil
    }()

    private static func source(_ name: String) -> String {
        guard let root = appSources else { return "" }
        return (try? String(contentsOf: root.appendingPathComponent(name), encoding: .utf8)) ?? ""
    }

    private static func allSources() -> [(name: String, text: String)] {
        guard let root = appSources, let names = try? FileManager.default.contentsOfDirectory(atPath: root.path) else { return [] }
        return names.filter { $0.hasSuffix(".swift") }.sorted().map { ($0, source($0)) }
    }

    @Test func theAppSourceAnchorIsPresentWhenTheVerificationRunRequiresIt() {
        let required = ProcessInfo.processInfo.environment["VAMO_REQUIRE_APP_SOURCES"] == "1"
        let present = Self.appSources != nil
        print("CALENDAR VISUAL gate: required=\(required) appSourcesPresent=\(present)")
        #expect(present || !required)
    }

    @Test(.enabled(if: CalendarVisualWiringTests.appSources != nil)) func theStylingAppliesInLightOnlyAndEveryDarkBranchResolvesToTheOriginalValue() {
        let palette = Self.source("CalendarPalette.swift")
        for token in ["EP.ink", "EP.readable", "EP.hairline", "EP.white", "EP.white", "EP.green", "EP.tintMint"] {
            #expect(palette.contains(token), "\(token)")
        }
        #expect(!palette.contains("UIColor") && !palette.contains("trait") && !palette.contains("AccentColor\"") && !palette.contains("systemGroupedBackground"))
        let list = Self.section(of: palette, from: "struct CalendarListStyle: ViewModifier {", to: "struct CalendarRowBackground")
        for token in ["let light = scheme == .light", ".scrollContentBackground(light ? .hidden : .automatic)", ".background(light ? CalendarPalette.quiet : Color.clear)", ".listSectionSpacing(light ? .compact : .default)", ".listRowSeparatorTint(light ? CalendarPalette.line : nil)", ".tint(light ? CalendarPalette.accent : nil)"] {
            #expect(list.contains(token), "\(token)")
        }
        let row = Self.section(of: palette, from: "struct CalendarRowBackground: ViewModifier {", to: "struct CalendarHeaderCase")
        #expect(row.contains("if scheme == .light { return isToday ? CalendarPalette.tint : CalendarPalette.surface }") && row.contains("return legacyTodayWash && isToday ? Color.accentColor.opacity(0.08) : nil") && row.contains("content.listRowBackground(background)"))
        let header = Self.section(of: palette, from: "struct CalendarHeaderCase: ViewModifier {", to: "struct CalendarInkStyle")
        #expect(header.contains("if scheme == .light {\n            content.textCase(nil)\n        } else {\n            content\n        }"))
        #expect(palette.contains("environment.colorScheme == .light ? AnyShapeStyle(CalendarPalette.ink) : AnyShapeStyle(HierarchicalShapeStyle.primary)"))
        #expect(palette.contains("environment.colorScheme == .light ? AnyShapeStyle(CalendarPalette.muted) : AnyShapeStyle(HierarchicalShapeStyle.secondary)"))
        #expect(palette.contains("if environment.colorScheme == .light { return AnyShapeStyle(isToday ? CalendarPalette.accent : CalendarPalette.muted) }") && palette.contains("return isToday ? AnyShapeStyle(Color.accentColor) : AnyShapeStyle(Color.secondary)"))
        for (name, text) in Self.allSources() {
            #expect(!text.contains("preferredColorScheme") && !text.contains("overrideUserInterfaceStyle") && !text.contains("UIUserInterfaceStyle"), "\(name)")
        }
        let uses = Self.allSources().filter { $0.name != "CalendarPalette.swift" && $0.text.contains("CalendarPalette.") }.map(\.name)
        #expect(uses.allSatisfy { ["ChatLook.swift", "FindLook.swift", "MeLook.swift", "MoneyLedgerScreen.swift", "CalendarAgendaLook.swift", "CalendarAgendaViews.swift", "CalendarReadOnlyViews.swift", "Components.swift"].contains($0) })
        let components = Self.source("Components.swift")
        let actions = Self.section(of: components, from: "struct AppActionStyle: ButtonStyle {", to: "struct KeypadField")
        #expect(components.components(separatedBy: "CalendarPalette.").count == 2)
        #expect(actions.contains("let accent: Color = light ? CalendarPalette.accent : Color.accentColor"))
    }

    private static func section(of text: String, from start: String, to end: String) -> String {
        guard let from = text.range(of: start), let to = text.range(of: end, range: from.upperBound..<text.endIndex) else { return "" }
        return String(text[from.lowerBound..<to.lowerBound])
    }

    @Test(.enabled(if: CalendarVisualWiringTests.appSources != nil)) func theStyleIsAppliedOnlyToTheLegacyCalendarListsAndNeverToTheMountedGridItsSheetOrTheSharedCalendarRoot() {
        let users = Self.allSources().filter { $0.text.contains("calendarListStyle()") && $0.name != "CalendarPalette.swift" }.map(\.name)
        #expect(users.isEmpty)
        let coach = Self.source("CoachCalendar.swift")
        #expect(coach.components(separatedBy: ".calendarListStyle()").count - 1 == 0)
        #expect(Self.source("HomeScreen.swift").components(separatedBy: ".calendarListStyle()").count - 1 == 0)
        for mounted in ["CalendarDayGrid.swift", "CalendarAvailabilitySheet.swift"] {
            let text = Self.source(mounted)
            for token in ["CalendarPalette", "calendarListStyle", "calendarRowBackground", "calendarHeaderCase", "CalendarInkStyle", "CalendarMutedStyle", "CalendarDayTitleStyle"] {
                #expect(!text.contains(token), "\(mounted) \(token)")
            }
        }
        let root = Self.section(of: coach, from: "struct CoachCalendarScreen: View {", to: "struct CalendarWeekScreen: View {")
        #expect(!root.contains(".tint(") && !root.contains("CalendarPalette") && !root.contains("calendarListStyle") && !root.contains("calendarRowBackground") && !root.contains("calendarHeaderCase"))
        #expect(coach.contains("CalendarDayGridScreen(date: tab == .week ? CalendarDates.startOfWeek(current) : (dayDate ?? today), view: tab == .week ? .week : .day,\n                                          onDate: { anchor = $0 }, onDay: { dayDate = $0; stored = CalendarViewTab.day.rawValue }, onSides: { read in if read != .loading { sides = read } })"))
    }

    @Test(.enabled(if: CalendarVisualWiringTests.appSources != nil)) func headersAreNormalCaseTodayUsesTheTintAndNoStringIdentifierOrActionChanged() {
        let coach = Self.source("CoachCalendar.swift")
        let todo = Self.source("TodoSection.swift")
        #expect(todo.contains("Text(TodoLayout.heading(cardCount: list.cards.count, coach: coachLayout)).calendarHeaderCase()"))
        #expect(todo.contains(".calendarRowBackground()"))
        let weekScreen = Self.section(of: coach, from: "struct CalendarWeekScreen: View {", to: "struct CancelDayLink: View {")
        #expect(weekScreen.contains("Text(day.title).fontWeight(day.isToday ? .bold : .regular).epText(day.isToday ? .accent : .secondary)"))
        #expect(weekScreen.contains("EPScreen(controls: {") && weekScreen.contains("ForEach(day.items) { item in CalendarItemRow(item: item).epRow() }") && weekScreen.contains(".epNavigationBar()"))
        #expect(!weekScreen.contains("calendarListStyle") && !weekScreen.contains("calendarRowBackground") && !weekScreen.contains("calendarHeaderCase") && !weekScreen.contains("CalendarDayTitleStyle") && !weekScreen.contains("CalendarMutedStyle") && !weekScreen.contains("safeAreaInset"))
        let framedPlus = Self.section(of: coach, from: "struct CoachAddMenu: View {", to: "struct CoachCalendarMoreMenu: View {")
        let moreMenu = Self.section(of: coach, from: "struct CoachCalendarMoreMenu: View {", to: "struct CoachCalendarScreen: View {")
        #expect(coach.components(separatedBy: "Color.accentColor").count - 1 == 2 && framedPlus.components(separatedBy: "Color.accentColor").count - 1 == 2 && moreMenu.components(separatedBy: "Color.accentColor").count - 1 == 0 && !coach.contains(".opacity(0.08)"))
        #expect(moreMenu.contains("EmptyView()") && !moreMenu.contains("ellipsis") && !moreMenu.contains("Menu {"), "More is retired: Courts and Time between lessons live in Settings → Coaching")
        #expect(!moreMenu.contains(".background(") && !moreMenu.contains("opacity("), "the retired menu adds no fill and no opacity")
        #expect(coach.components(separatedBy: "opacity(").count - 1 == 3 && framedPlus.components(separatedBy: "opacity(").count - 1 == 1 && framedPlus.contains("Color.accentColor.opacity(0.15)"), "the More menu adds no opacity; the file keeps its three existing uses, one of them the Add dark fill")
        #expect(framedPlus.contains(".foregroundStyle(light ? EP.green : Color.accentColor)") && framedPlus.contains(".background(light ? EP.white : Color.accentColor.opacity(0.15), in: RoundedRectangle(cornerRadius: CoachCalendarChrome.plusRadius))"))
        #expect(framedPlus.contains("} else if framed {") && framedPlus.contains("EPHeaderCircleFace(systemName: \"plus\")"))
        #expect(coach.components(separatedBy: ".textCase(nil)").count - 1 == 2)
        for identifier in ["calendar.cancelDay.", "week.previous", "week.next", "week.title"] {
            #expect(coach.contains("\"\(identifier)"), "\(identifier)")
        }
        for identifier in ["todo.\\(card.kind)", "todo.confirm", "todo.confirm.yes", "todo.confirm.back", "todo.\\(card.kind).\\(action.key)"] {
            #expect(todo.contains("\"\(identifier)\""), "\(identifier)")
        }
        for label in ["EPSegmented(selection: selection,", "Labels.shared.coachCalendar(\"free\")", ".navigationBarTitleDisplayMode(.inline)"] {
            #expect(coach.contains(label), "\(label)")
        }
        #expect(todo.contains("toasts.success(message)"))
        #expect(todo.contains("Button(confirm.confirmLabel) { Task { await run(action) } }") && todo.contains(".buttonStyle(AppActionStyle(role: .primary))"))
    }

    @Test(.enabled(if: CalendarVisualWiringTests.appSources != nil)) func theTodoRowsKeepTheirSemanticColorsAndTapTargetsAndOnlyTheNeutralTextUsesTheTokens() {
        let todo = Self.source("TodoSection.swift")
        let coach = Self.source("CoachCalendar.swift")
        #expect(todo.contains("Text(card.text).font(.subheadline).foregroundStyle(CalendarInkStyle())") && todo.contains("Text(detail).font(.caption).foregroundStyle(CalendarMutedStyle())"))
        #expect(coach.components(separatedBy: ".frame(width: 44, height: 44)").count - 1 == 3 && coach.contains(".frame(minHeight: 44)"))
        for banned in [".foregroundStyle(.red)", ".foregroundStyle(.green)", ".foregroundStyle(.orange)"] { #expect(!Self.source("CalendarPalette.swift").contains(banned)) }
    }

    @Test(.enabled(if: CalendarVisualWiringTests.appSources != nil)) func calendarListShowsNoReplySectionPendingRowsRetainChatIntact() {
        let views = Self.source("CalendarAgendaViews.swift")
        #expect(!views.contains("Needs your reply") && !views.contains("agenda.section.series"), "the reply section header is gone from the list")
        #expect(!views.contains("SeriesCard(group:") && !views.contains("SingleInviteCard(item:"), "no reply cards render in the list")
        #expect(views.contains("struct SeriesCard: View {") && views.contains("struct SeriesPendingRow: View {"))
        #expect(views.contains("Text(\"Invitation\")") && views.contains("Text(\"Pending\")"))
        #expect(views.contains("AcceptInviteInput(bookingId: series.firstBookingId, token: nil, allInSeries: true)"))
        #expect(views.contains("BookingInput(bookingId: series.firstBookingId, allInSeries: true)"))
        #expect(views.contains("SeriesAcceptSheet(bookingId: series.firstBookingId, token: nil,") && views.contains(".checkoutSession($checkoutPage)"))
        let seriesSheet = Self.source("SeriesAcceptSheet.swift")
        #expect(seriesSheet.components(separatedBy: ".disabled(pending || chosen == nil)").count - 1 == 2, "confirm all + confirm one stay off without a way to pay")
        #expect(seriesSheet.contains("if pending || chosen == nil { return }"), "no send without a way to pay")
        #expect(seriesSheet.contains("Text(\"Something went wrong\")") && seriesSheet.contains("Button(\"Retry\") { Task { await load() } }"), "a failed load says so with a retry")
        let paySheet = Self.source("AcceptPaySheet.swift")
        #expect(paySheet.contains(".disabled(pending || (!creditPays && chosen == nil))"), "confirm stays off without a way to pay unless credit pays")
        #expect(paySheet.contains("if pending || (!creditPays && chosen == nil) { return }"), "no send without a way to pay unless credit pays")
        #expect(paySheet.contains("Text(\"Something went wrong\")") && paySheet.contains("Button(\"Retry\") { Task { await load() } }"), "a failed load says so with a retry")
        #expect(views.contains(".disabled(answering)") && views.contains(".accessibilityIdentifier(\"calendar.series.accept.\\(series.offeringId)\")"))
        #expect(views.contains("onDone: { paySheet = false; session.dataChanged(); toasts.success(\"Done.\") }") && views.contains("onClose: { paySheet = false }"))
        #expect(views.contains(".accessibilityIdentifier(\"calendar.series.accept.\\(series.offeringId)\")") && views.contains(".accessibilityIdentifier(\"calendar.series.decline.\\(series.offeringId)\")"))
        #expect(views.contains(".accessibilityIdentifier(\"calendar.agenda.pending.\\(item.id)\")"))
        let card = views.components(separatedBy: "struct SeriesCard: View {").last?.components(separatedBy: "struct SeriesPendingRow").first ?? ""
        #expect(!card.contains("item.pay") && !card.contains("AgendaPayTag") && !card.contains("Not paid"), "the series card never renders the pay tag pre-accept")
        let pending = views.components(separatedBy: "struct SeriesPendingRow: View {").last ?? ""
        #expect(pending.contains("Text(item.title)") && pending.contains("Text(\"Pending\")"), "pending rows show title + Pending marker")
        #expect(pending.contains("dashed: true"), "pending rows keep the dashed invited style")
        #expect(views.contains("FilledUpSheet(info: info)") && !views.contains("struct FilledUpSheet: View {"), "the filled-up sheet is shared from chat")
        #expect(views.contains("error.reason == \"session_full\"") && views.contains("accepted.filledUp") && views.contains("error.detailNumber(\"waitlistPosition\")"))
        #expect(views.contains("detail?.booking.paymentStatus == \"refunded\""), "the refund line shows only on a server-confirmed refund")
        #expect(views.contains("struct SingleInviteCard: View {") && views.contains("CalendarAgenda.isSingleInvite(item)"))
        #expect(views.contains("AcceptPaySheet(bookingId: bookingId, token: nil, allInSeries:") && views.contains(".accessibilityIdentifier(\"calendar.single.accept.\\(item.id)\")"))
        #expect(views.contains(".accessibilityIdentifier(\"calendar.single.decline.\\(item.id)\")") && views.contains(".accessibilityIdentifier(\"calendar.single.price.\\(item.id)\")"))
        let inbox = Self.source("InboxScreens.swift")
        #expect(inbox.contains("error.reason == \"session_full\"") && inbox.contains("struct FilledUpSheet: View {"), "chat accept still catches session_full with the filled-up sheet")
        #expect(inbox.contains("Text(\"Join the waitlist\")") && inbox.contains("waitlistPosition"), "chat waitlist path intact")
        #expect(inbox.contains("paymentStatus == \"refunded\""), "chat refund line intact")
    }

    @Test(.enabled(if: CalendarVisualWiringTests.appSources != nil)) func rangeEdgeChevronsStayRealDisabledControlsWithLabels() {
        let views = Self.source("CalendarAgendaViews.swift")
        #expect(views.contains(".accessibilityLabel(\"Earlier, not available\")") && views.contains(".accessibilityLabel(\"Later, not available\")"))
        #expect(views.contains(".disabled(true)"))
        let readonly = Self.source("CalendarReadOnlyViews.swift")
        #expect(readonly.contains(".accessibilityLabel(\"\\(label), not available\")") && readonly.contains(".disabled(true)"))
        let grid = Self.source("CalendarDayGrid.swift")
        #expect(grid.contains(".accessibilityIdentifier(\"calendar.grid.previous\")") && grid.contains(".accessibilityIdentifier(\"calendar.grid.next\")"))
    }
}
