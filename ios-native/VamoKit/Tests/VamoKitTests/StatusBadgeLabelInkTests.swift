import Foundation
import Testing
@testable import VamoKit

struct StatusBadgeLabelInkTests {
    private static func source(_ name: String) -> String {
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { directory.deleteLastPathComponent() }
        let url = directory.appendingPathComponent("Vamoverse", isDirectory: true).appendingPathComponent(name)
        return (try? String(contentsOf: url, encoding: .utf8)) ?? ""
    }

    private static func section(of text: String, from start: String, to end: String) -> String {
        guard let from = text.range(of: start), let to = text.range(of: end, range: from.upperBound..<text.endIndex) else { return "" }
        return String(text[from.lowerBound..<to.lowerBound])
    }

    private static var badge: String { section(of: source("Components.swift"), from: "struct StatusBadge: View {", to: "struct SessionRow<Aside: View>: View {") }

    @Test(.enabled(if: !StatusBadgeLabelInkTests.source("ClassWaitlistSection.swift").isEmpty)) func theOldMenuTellsAndShowsTheNoteToThePayer() {
        let section = StatusBadgeLabelInkTests.source("ClassWaitlistSection.swift")
        #expect(section.contains(#""\(payerFirst) is told.""#), "waitlist remove tells the payer (Dave), not the junior")
        #expect(section.contains(#""\(payerFirst) is told the invite is off.""#), "cancel invite tells the payer")
        #expect(section.contains("coachFirst: payerFirst"), "remove note shows the payer in sees-this")
    }

    @Test(.enabled(if: !StatusBadgeLabelInkTests.source("EventSummaryViews.swift").isEmpty)) func theMeterShowsDotsAndNewsWithoutRepeatingTheHeadline() {
        #expect(!StatusBadgeLabelInkTests.source("EventSummaryViews.swift").contains("capacityMeter.count"), "no bold booked repeat below Players")
        #expect(StatusBadgeLabelInkTests.source("EventDetailsScreen.swift").contains("Text(spotsHeadline)"), "headline once beside Players")
    }

    @Test(.enabled(if: !StatusBadgeLabelInkTests.source("EventPlayerMenuSheet.swift").isEmpty)) func thePayAskUsesTheSharedConfirmCard() {
        let menu = StatusBadgeLabelInkTests.source("EventPlayerMenuSheet.swift")
        #expect(menu.contains("EPConfirmCard.choices("), "mark/change-paid ask is the shared card, like To-do")
        #expect(!menu.contains("event.menu.method."), "no bespoke method pills")
    }

    @Test(.enabled(if: !StatusBadgeLabelInkTests.source("Navigator.swift").isEmpty)) func theMoneyLinkOpensPaymentDetailsDirectly() {
        #expect(StatusBadgeLabelInkTests.source("Navigator.swift").contains("MoneyPaymentRouter(ref: id, refund: refund"), "chat money link opens one screen, Back returns to chat")
        #expect(StatusBadgeLabelInkTests.source("MoneyLedgerScreen.swift").contains("MoneyPaymentDetailScreen(row: row, reload: reload)"), "router shows details when the row resolves")
    }

    @Test(.enabled(if: !StatusBadgeLabelInkTests.source("EventPlayerMenuSheet.swift").isEmpty)) func thePlayerMenuPinsToTheSheetTop() {
        #expect(StatusBadgeLabelInkTests.source("EventPlayerMenuSheet.swift").contains(".frame(maxHeight: .infinity, alignment: .top)"), "green band at the sheet edge, no white gap")
    }

    @Test func theInkTokenAndTheMeasuredChipArithmeticClearFourPointFive() {
        #expect(EmeraldPearl.ink == 0x1D2124)
        let ink = EPColor(EmeraldPearl.ink)
        #expect(EmeraldPearl.contrast(ink, over: 0xE3F7E8) >= 14.4 && EmeraldPearl.contrast(ink, over: 0xEFEFEF) >= 14.0, "colour arithmetic over the measured light chips (about 14.46 and 14.10), not a mounted result")
    }

    @Test(.enabled(if: !StatusBadgeLabelInkTests.badge.isEmpty)) func theBadgeItselfDrawsInkForLightSuccessAndMutedWithNoCallSiteParameterAndKeepsTheFillFromTheOriginalForeground() {
        let badge = Self.badge
        #expect(badge.contains("@Environment(\\.colorScheme) private var scheme"))
        #expect(badge.contains("guard scheme == .light, variant == \"success\" || variant == \"muted\" else { return foreground }\n        return EP.ink"))
        #expect(!badge.contains("labelInk"))
        #expect(badge.contains(".foregroundStyle(labelColor)\n            .background(background, in: Capsule())"))
        #expect(badge.contains("private var background: Color { foreground.opacity(0.14) }"))
        #expect(badge.contains("case \"success\": Color.epRole(EP.green, dark: .green)\n        case \"warning\": Color.epRole(EP.red, dark: .orange)\n        case \"error\": Color.epRole(EP.red, dark: .red)\n        default: Color.epRole(EP.readable, dark: .secondary)"))
        #expect(!badge.contains("labelColor.opacity") && !badge.contains("EP.ink.opacity"))
    }

    @Test(.enabled(if: !StatusBadgeLabelInkTests.source("Components.swift").isEmpty)) func theFullSlotMutedBranchOfSessionRowIsReachedByConstructionWithTheOriginalSignature() {
        let components = Self.source("Components.swift")
        #expect(components.contains("init(session: SessionView, showPrice: Bool = true, typeLine: String? = nil, guardianBooked: String? = nil) {"))
        #expect(components.contains("variant: mine?.variant ?? (invitedOnly ? tag.variant : session.isFull ? \"muted\" : \"success\"))"))
        #expect(components.contains("return StatusBadge(text: guardianBooked ?? mine?.text ?? session.statusLabel ??"))
        #expect(!components.contains("labelInk"))
    }

    @Test(.enabled(if: !StatusBadgeLabelInkTests.source("LessonsScreen.swift").isEmpty)) func theLessonsHubRowMutedFinishedBadgeIsTheCommonBadgeWithNoOverride() {
        let lessons = Self.source("LessonsScreen.swift")
        #expect(lessons.contains("if let status = item.statusLabel { StatusBadge(text: status, variant: \"muted\") }"))
        #expect(!lessons.contains("labelInk"))
    }

    @Test(.enabled(if: !StatusBadgeLabelInkTests.source("EventScreens.swift").isEmpty)) func noCallSiteOverridesTheBadgeInkAnymoreAndExcludedVariantsKeepTheirPaint() {
        for name in ["EventScreens.swift", "OfferingScreens.swift", "LessonsScreen.swift", "CoachCalendar.swift", "ProviderScreen.swift", "ManageSessionScreen.swift", "SettingsScreens.swift", "EventSignup.swift", "SessionScreen.swift", "HomeScreen.swift", "DrawScreen.swift", "CertificationViews.swift"] {
            #expect(!Self.source(name).contains("labelInk"), "\(name)")
        }
        let events = Self.source("EventScreens.swift")
        #expect(events.contains("StatusBadge(text: EventText.status(e.status), variant: e.status == \"published\" ? \"success\" : e.status == \"cancelled\" ? \"error\" : \"muted\")"))
        #expect(Self.source("OfferingScreens.swift").contains("SessionRow(session: s)"))
        let badge = Self.badge
        #expect(badge.contains("return foreground"), "warning, error and dark appearance still use the unchanged foreground")
    }

    @Test(.enabled(if: !StatusBadgeLabelInkTests.source("Components.swift").isEmpty)) func theCopyGeometryAndTheNamedUnfixedPairingsKeepTheirCurrentShape() {
        let badge = Self.badge
        #expect(badge.contains(".font(.caption.weight(.medium))") && badge.contains(".padding(.horizontal, 8)") && badge.contains(".padding(.vertical, 3)") && badge.contains(".fixedSize(horizontal: false, vertical: true)"))
        let calendar = Self.source("CoachCalendar.swift")
        #expect(calendar.contains(".foregroundStyle(style.color)") && calendar.contains(".background(style.color.opacity(0.14), in: Capsule())"), "KindTag is a named unverified gap and is not changed here")
        #expect(Self.source("CalendarAgendaLook.swift").contains(".foregroundStyle(EP.ink)"), "the agenda pay tag already uses Ink on pearl in the EP branch")
    }

    @Test(.enabled(if: !StatusBadgeLabelInkTests.source("ManageSessionScreen.swift").isEmpty)) func theCoachSessionPageFollowsV1CardsButtonsAndPlayers() {
        let manage = Self.source("ManageSessionScreen.swift")
        #expect(manage.contains("Event details") && manage.contains(".accessibilityIdentifier(\"manage.title\")") && manage.contains(".accessibilityIdentifier(\"manage.edit\")"), "V1 re-aim: mint header replaces the compact gate and hero (PM: the page follows the coach note)")
        #expect(manage.contains("EventSummaryCard(kind: s.kind") && manage.contains("EventWhiteCard(playerName:"), "V1 re-aim: the two cards replace the fact rows")
        #expect(manage.contains(".accessibilityIdentifier(\"manage.message\")") && manage.contains(".accessibilityIdentifier(\"manage.move\")"), "V1 re-aim: one Message and Move pair replaces compact actions")
        #expect(manage.contains(".accessibilityIdentifier(\"manage.players.count\")") && manage.contains("ClassWaitlistSection(entries:"), "V1 re-aim: players bar plus the placed waitlist section")
        #expect(manage.contains("roster.menu.") && manage.contains("SessionPlayerMenuSheet(entry:"), "V1 re-aim: E1 three-dot menus replace the inline action bar")
        #expect(manage.contains("CancelSessionSection(session: s, roster:"), "V1 re-aim: cancel stays below until its step")
    }

    @Test(.enabled(if: !StatusBadgeLabelInkTests.source("ManageSessionScreen.swift").isEmpty)) func thePlayersSectionSeparatesAddStudentWithSpotsTakenCount() {
        let manage = StatusBadgeLabelInkTests.source("ManageSessionScreen.swift")
        #expect(manage.contains("Section(header: SageHeader(s.kind"), "add-student lives in its own section, not inside Players")
        #expect(manage.contains("s.kind == \"hitting\" ? \"Add a player\" : \"Add a student\""), "hitting says Add a player, the rest Add a student")
        #expect(manage.contains("revealRowsOnFocus: true"), "picker rows hide until the coach focuses search")
        #expect(manage.contains("of \\(s.capacity) booked") && !manage.contains("(\\(s.seatsTaken)/\\(s.capacity))"), "count reads N of C booked (V1 re-aim, PM: 8 of 8 booked)")
        #expect(manage.contains("s.bookedCount > s.capacity"))
        let details = StatusBadgeLabelInkTests.source("EventDetailsScreen.swift")
        #expect(details.contains("data.view.bookedCount") && details.contains("seatsHeadline(booked: meterTaken") && details.contains("CapacityMeter(taken: meterTaken"))
        #expect(!manage.contains(".padding(.top, 12)"), "header hairline to Date row is ~1pt per r7-141 (gap about 44 hairline to first row line), not 12")
    }

    @Test(.enabled(if: !StatusBadgeLabelInkTests.source("EventScreens.swift").isEmpty)) func theCampPageShowsDayChipsStatTilesDayPlanAndPaidDots() {
        let events = StatusBadgeLabelInkTests.source("EventScreens.swift")
        for token in ["AppLink.manageEvent(id: e.id, tab: \"signups\")", ".accessibilityIdentifier(\"event.daychip.\\(day.id)\")", ".accessibilityIdentifier(\"event.tile.remind\")", ".accessibilityIdentifier(\"event.players.\\(row.registrationId)\")", ".accessibilityIdentifier(\"event.messageGroup\")", "try await session.api.run(.remindToPay, RemindInput(registrationId: row.registrationId))"] {
            #expect(events.contains(token), "\(token)")
        }
    }

    @Test(.enabled(if: !StatusBadgeLabelInkTests.source("EventScreens.swift").isEmpty)) func theCampDayChipsShareARowOrScrollWithTheChosenDayInView() {
        let events = StatusBadgeLabelInkTests.source("EventScreens.swift")
        let chips = StatusBadgeLabelInkTests.section(of: events, from: "@ViewBuilder private var dayChipsSection", to: "@ViewBuilder private var statTilesSection")
        #expect(!chips.isEmpty)
        #expect(chips.contains("ViewThatFits(in: .horizontal)"))
        #expect(chips.contains("ScrollView(.horizontal"))
        #expect(chips.contains("ScrollViewReader") && chips.contains("scrollTo(selected.id)"))
        #expect(chips.contains(".lineLimit(1)"))
        #expect(chips.contains(".padding(.horizontal, edge)") && chips.contains("edge: 4") && chips.contains("edge: 14"))
        #expect(chips.contains("selectedDay()") && chips.contains(".accessibilityIdentifier(\"event.daychip.\\(day.id)\")") && chips.contains("minHeight: 44"))
    }

    @Test(.enabled(if: !StatusBadgeLabelInkTests.source("EventSummaryViews.swift").isEmpty)) func theTappableRowsTakeTapsAcrossTheirWholeWidth() {
        let views = StatusBadgeLabelInkTests.source("EventSummaryViews.swift")
        let price = StatusBadgeLabelInkTests.section(of: views, from: "private var priceRow: some View {", to: "private func personRow(")
        let person = StatusBadgeLabelInkTests.section(of: views, from: "private func personRow(", to: "private func pricePill(")
        for (name, row) in [("price", price), ("person", person)] {
            #expect(!row.isEmpty && row.contains(".padding(.vertical, 10)\n        .contentShape(Rectangle())"), "\(name)")
        }
    }
}
