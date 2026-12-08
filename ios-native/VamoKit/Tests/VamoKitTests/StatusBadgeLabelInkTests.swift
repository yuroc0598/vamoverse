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
        #expect(EmeraldPearl.ink == 0x183B30)
        let ink = EPColor(EmeraldPearl.ink)
        let success = EmeraldPearl.contrast(ink, over: 0xE3F7E8)
        let muted = EmeraldPearl.contrast(ink, over: 0xEFEFEF)
        #expect(success >= 10.9 && muted >= 10.6, "colour arithmetic over the measured light chips (about 10.98 and 10.70), not a mounted result")
    }

    @Test(.enabled(if: !StatusBadgeLabelInkTests.badge.isEmpty)) func theBadgeAppliesTheInkOnlyForSuccessAndMutedInLightAndKeepsTheFillFromTheOriginalForeground() {
        let badge = Self.badge
        #expect(badge.contains("var labelInk: Color? = nil") && badge.contains("@Environment(\\.colorScheme) private var scheme"))
        #expect(badge.contains("guard let labelInk, scheme == .light, variant == \"success\" || variant == \"muted\" else { return foreground }\n        return labelInk"))
        #expect(badge.contains(".foregroundStyle(labelColor)\n            .background(background, in: Capsule())"))
        #expect(badge.contains("private var background: Color { foreground.opacity(0.14) }"))
        #expect(badge.contains("case \"success\": .green\n        case \"warning\": .orange\n        case \"error\": .red\n        default: .secondary"))
        #expect(!badge.contains("labelInk.opacity") && !badge.contains("labelColor.opacity"))
    }

    @Test(.enabled(if: !StatusBadgeLabelInkTests.source("Components.swift").isEmpty)) func theSessionRowOnlyForwardsTheInkToSuccessBadgesAndDefaultsToNone() {
        let components = Self.source("Components.swift")
        #expect(components.contains("guardianBooked: String? = nil, labelInk: Color? = nil) {"))
        #expect(components.contains("let variant = mine?.variant ?? (invitedOnly ? tag.variant : session.isFull ? \"muted\" : \"success\")"))
        #expect(components.contains("variant: variant, labelInk: variant == \"success\" ? labelInk : nil)"))
    }

    @Test(.enabled(if: !StatusBadgeLabelInkTests.source("EventScreens.swift").isEmpty)) func theManagedEventBadgeOptsInOnlyForPublishedAndCompletedByStatusValue() {
        let events = Self.source("EventScreens.swift")
        #expect(events.contains("StatusBadge(text: EventText.status(e.status), variant: e.status == \"published\" ? \"success\" : e.status == \"cancelled\" ? \"error\" : \"muted\", labelInk: e.status == \"published\" || e.status == \"completed\" ? EP.ink : nil)"))
        #expect(events.components(separatedBy: "labelInk").count - 1 == 1)
        #expect(events.contains("StatusBadge(text: EventText.status(event.status), variant: event.status == \"cancelled\" ? \"error\" : \"muted\")"))
    }

    @Test(.enabled(if: !StatusBadgeLabelInkTests.source("OfferingScreens.swift").isEmpty)) func theOfferingDetailRowIsTheOnlySessionRowCallerThatOptsIn() {
        #expect(Self.source("OfferingScreens.swift").contains("SessionRow(session: s, showPrice: false, labelInk: EP.ink)"))
        var optIns = 0
        let names = ["Components.swift", "OfferingScreens.swift", "EventScreens.swift", "EventSignup.swift", "ProviderScreen.swift", "LessonsScreen.swift", "CoachCalendar.swift", "ManageSessionScreen.swift", "SettingsScreens.swift", "SessionScreen.swift", "HomeScreen.swift", "DrawScreen.swift", "CertificationViews.swift", "FindScreen.swift"]
        for name in names where name != "Components.swift" { optIns += Self.source(name).components(separatedBy: "labelInk").count - 1 }
        #expect(optIns == 2, "exactly the offering-detail SessionRow and the managed-event badge pass labelInk")
        for name in ["ProviderScreen.swift", "LessonsScreen.swift", "CoachCalendar.swift", "ManageSessionScreen.swift", "SettingsScreens.swift", "SessionScreen.swift", "HomeScreen.swift", "DrawScreen.swift", "CertificationViews.swift", "EventSignup.swift"] {
            #expect(!Self.source(name).contains("labelInk"), "\(name)")
        }
        #expect(Self.source("ProviderScreen.swift").contains("SessionRow(session: s"))
    }

    @Test(.enabled(if: !StatusBadgeLabelInkTests.source("Components.swift").isEmpty)) func theCopyGeometryAndOtherBadgeCallSitesKeepTheirCurrentShape() {
        let badge = Self.badge
        #expect(badge.contains(".font(.caption.weight(.medium))") && badge.contains(".padding(.horizontal, 8)") && badge.contains(".padding(.vertical, 3)") && badge.contains(".fixedSize(horizontal: false, vertical: true)"))
        #expect(Self.source("LessonsScreen.swift").contains("StatusBadge(text: status, variant: \"muted\")"))
        #expect(Self.source("CoachCalendar.swift").contains("StatusBadge(text: status, variant: item.cancelled ? \"error\" : \"muted\")"))
        #expect(Self.source("SettingsScreens.swift").contains("StatusBadge(text: \"Current\", variant: \"success\")"))
    }
}
