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
        #expect(Self.source("OfferingScreens.swift").contains("SessionRow(session: s, showPrice: false)"))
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

    @Test(.enabled(if: !StatusBadgeLabelInkTests.source("ManageSessionScreen.swift").isEmpty)) func theUpcomingPrivateLessonGetsTheCompactSummaryPlusActions() {
        let manage = Self.source("ManageSessionScreen.swift")
        #expect(manage.contains("s.kind == \"private\" && s.status == \"scheduled\""), "frame 08/141 compact gate (one-time bookings open the compact page; series lessons open the series page)")
        #expect(manage.contains("factRow(\"Date\", dateText, id: \"compact.date\")") && manage.contains("factRow(\"Time\", timeText, id: \"compact.time\", minHeight: 26)") && manage.contains("factRow(\"Court\", s.locationName") && manage.contains("factRow(\"Payment\", player?.paymentText"), "frame 08/141 key-value rows")
        #expect(manage.contains(".accessibilityIdentifier(\"compact.message\")") && manage.contains(".accessibilityIdentifier(\"compact.edit\")") && manage.contains(".accessibilityIdentifier(\"compact.move\")"), "frame 08/141 Message/Edit/Move")
        #expect(manage.contains("Avatar(name: player?.playerName ?? s.title, photoUrl: player?.photoUrl, size: 44)"), "frame 08/141 header avatar")
        #expect(manage.contains("EPHero {") && manage.contains(".epNavigationBar()") && manage.contains("CancelSessionSection(session: s, reload: reload, alert: { alert = $0 }, compact: true)") && manage.contains("CancelOutlineStyle") && manage.contains(".accessibilityIdentifier(\"compact.cancelDay\")"), "R4-1 green header band plus outlined red Cancel buttons")
        #expect(manage.components(separatedBy: "Divider().overlay(EP.hairline)").count - 1 == 5, "header bottom hairline plus four row hairlines")
    }

    @Test(.enabled(if: !StatusBadgeLabelInkTests.source("ManageSessionScreen.swift").isEmpty)) func thePlayersSectionSeparatesAddStudentWithSpotsTakenCount() {
        let manage = StatusBadgeLabelInkTests.source("ManageSessionScreen.swift")
        #expect(manage.contains("Section(header: SageHeader(\"Add a student\"))"), "add-student lives in its own section, not inside Players")
        #expect(manage.contains("revealRowsOnFocus: true"), "picker rows hide until the coach focuses search")
        #expect(manage.contains("of \\(s.capacity) spots taken") && !manage.contains("(\\(s.seatsTaken)/\\(s.capacity))"), "count reads N of C spots taken")
        #expect(manage.contains("s.bookedCount > s.capacity"))
        let details = StatusBadgeLabelInkTests.source("EventDetailsScreen.swift")
        #expect(details.contains("data.view.bookedCount") && details.contains("\\(meterTaken) of") && details.contains("CapacityMeter(taken: meterTaken"))
        #expect(!manage.contains(".padding(.top, 12)"), "header hairline to Date row is ~1pt per r7-141 (gap about 44 hairline to first row line), not 12")
    }

    @Test(.enabled(if: !StatusBadgeLabelInkTests.source("EventScreens.swift").isEmpty)) func theCampPageShowsDayChipsStatTilesDayPlanAndPaidDots() {
        let events = StatusBadgeLabelInkTests.source("EventScreens.swift")
        for token in ["AppLink.manageEvent(id: e.id, tab: \"signups\")", ".accessibilityIdentifier(\"event.daychip.\\(day.id)\")", ".accessibilityIdentifier(\"event.tile.remind\")", ".accessibilityIdentifier(\"event.players.\\(row.registrationId)\")", ".accessibilityIdentifier(\"event.messageGroup\")", "try await session.api.run(.moneyRemind, RemindInput(registrationId: row.registrationId))"] {
            #expect(events.contains(token), "\(token)")
        }
    }
}
