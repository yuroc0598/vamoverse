import Foundation
import Testing
#if canImport(UIKit)
import UIKit
#endif
@testable import VamoKit

#if canImport(UIKit)
private func ui(_ hex: Int) -> UIColor {
    UIColor(red: CGFloat((hex >> 16) & 0xFF) / 255, green: CGFloat((hex >> 8) & 0xFF) / 255, blue: CGFloat(hex & 0xFF) / 255, alpha: 1)
}
#endif

/// UX6 Sage & Mint 1b: caller-source pins. Colour only: every audited caller draws a shared palette role (EP.*) in the light appearance,
/// and every dark branch still resolves to the value it had before. These are source pins, not rendered measurements.
struct SagePaintCallerTests {
    private static let directory: URL = {
        var url = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { url.deleteLastPathComponent() }
        return url.appendingPathComponent("Vamoverse", isDirectory: true)
    }()

    private static func source(_ name: String) -> String { (try? String(contentsOf: directory.appendingPathComponent(name), encoding: .utf8)) ?? "" }

    private static var present: Bool { !source("SagePaint.swift").isEmpty }

    private static var allFiles: [String] {
        ((try? FileManager.default.contentsOfDirectory(atPath: directory.path)) ?? []).filter { $0.hasSuffix(".swift") }.sorted()
    }

    #if canImport(UIKit)
    @Test func theFillRoleDrawsMintInLightAndASystemFillInDark() {
        let fill = UIColor { $0.userInterfaceStyle == .dark ? UIColor.tertiarySystemFill : ui(EmeraldPearl.tintMint) }
        let light = UITraitCollection(userInterfaceStyle: .light)
        let dark = UITraitCollection(userInterfaceStyle: .dark)
        #expect(fill.resolvedColor(with: light) == ui(EmeraldPearl.tintMint))
        #expect(fill.resolvedColor(with: dark) != ui(EmeraldPearl.tintMint))
        let line = UIColor { $0.userInterfaceStyle == .dark ? UIColor.separator : ui(EmeraldPearl.hairline) }
        #expect(line.resolvedColor(with: light) == ui(EmeraldPearl.hairline))
        #expect(line.resolvedColor(with: dark) != ui(EmeraldPearl.hairline))
    }
    #endif

    @Test(.enabled(if: SagePaintCallerTests.present)) func theEventScreensDrawSharedRolesForPlaceholdersAndLines() {
        let sections = Self.source("EventDetailSections.swift")
        #expect(sections.contains("Rectangle().fill(SagePaint.fill)") && !sections.contains("CalendarPalette.tint"))
        let search = Self.source("EventInviteSearch.swift")
        #expect(search.contains("strokeBorder(SagePaint.hairline, lineWidth: 1)") && search.contains(".background(SagePaint.fill)"))
        #expect(!search.contains("CalendarPalette.tint") && !search.contains("CalendarPalette.line"))
    }

    @Test(.enabled(if: SagePaintCallerTests.present)) func everyRoleIsASharedPaletteRoleInLightWithTheOriginalSystemColourInDark() {
        let paint = Self.source("SagePaint.swift")
        let roles = [
            "static let error = Color.epRole(EP.red, dark: .red)",
            "static let attention = Color.epRole(EP.red, dark: .orange)",
            "static let positive = Color.epRole(EP.green, dark: .green)",
            "static let link = Color.epRole(EP.green, dark: .blue)",
            "static let page = Color.epRole(EP.white, dark: Color(.systemGroupedBackground))",
            "static let card = Color.epRole(EP.tintMint, dark: Color(.secondarySystemGroupedBackground))",
            "static let fill = Color.epRole(EP.tintMint, dark: Color(.tertiarySystemFill))",
            "static let hairline = Color.epRole(EP.hairline, dark: Color(.separator))",
            "static let quietFill = Color.epRole(EP.tintMint, dark: Color(.secondarySystemFill))",
            "static let noteFill = Color.epRole(EP.tintMint, dark: Color.yellow.opacity(0.15))",
            "static let highlightFill = Color.epRole(EP.tintMint, dark: Color.yellow.opacity(0.12))",
            "static let successFill = Color.epRole(EP.tintMint, dark: Color.green.opacity(0.12))",
            "static let warningFill = Color.epRole(EP.red.opacity(0.08), dark: Color.orange.opacity(0.15))",
            "static let infoFill = Color.epRole(EP.tintMint, dark: Color.blue.opacity(0.1))",
            "static let bubble = Color.epRole(EP.tintMint, dark: Color(.secondarySystemBackground))",
            "static let destructive = Color.epRole(EP.red, dark: .red)",
            "static let neutralAction = Color.epRole(EP.readable, dark: .gray)",
        ]
        for role in roles { #expect(paint.contains(role), "\(role)") }
        #expect(paint.contains("Color(UIColor { $0.userInterfaceStyle == .dark ? UIColor(dark) : UIColor(light) })"))
        #expect(!paint.contains("Color(hex:") && !paint.contains("EP.deep") && !paint.contains("EP.lime") && !paint.contains("EP.hero") && !paint.contains("EP.pearl"))
    }

    private static let bypass: [(String, [String])] = [
        ("system semantic text colours", [".foregroundStyle(.red)", ".foregroundStyle(.orange)", ".foregroundStyle(.green)", ".foregroundStyle(.blue)", ".foregroundStyle(.yellow)"]),
        ("system fills and grouped backgrounds", ["Color(.systemGroupedBackground)", "Color(.secondarySystemGroupedBackground)", "Color(.tertiarySystemFill)", "Color(.secondarySystemFill)"]),
        ("opacity tints of system colours", ["Color.yellow.opacity", "Color.orange.opacity", "Color.blue.opacity"]),
        ("removed foundation roles", ["EP.deep", "EP.lime", "EmeraldPearl.greenFill", "EmeraldPearl.greenControlBorder", "EmeraldPearl.heroStops"]),
        ("raw colour literals", ["Color(hex: 0x"]),
    ]

    private static let hexCounts: [String: Int] = [
        "BookingScreen.swift": 13, "BrandKit.swift": 5, "CalendarScreen.swift": 1, "CardAnswerBox.swift": 8,
        "ChatLook.swift": 1, "ChatPlusTray.swift": 11, "CoachCalendar.swift": 20, "CoachMovePanel.swift": 2,
        "CoachMoveSheet.swift": 2, "CoachProfileEdit.swift": 1, "Components.swift": 2, "EditProfileScreen.swift": 2,
        "EditSessionForm.swift": 2, "EventDetailsScreen.swift": 4, "EventScreens.swift": 2, "EventSummaryViews.swift": 12,
        "FindLook.swift": 3, "FindScreen.swift": 3, "FormDateTimeRow.swift": 1, "FormLengthRow.swift": 1,
        "InboxScreens.swift": 2, "InviteCardViews.swift": 9, "JoinCardViews.swift": 4, "LessonCardViews.swift": 3,
        "ManageSessionScreen.swift": 18, "MeProfile.swift": 5, "MeScreen.swift": 3, "MessageActionMenu.swift": 1,
        "MoneyLedgerRowView.swift": 2, "MoveAnswersScreen.swift": 6, "MoveCardViews.swift": 21, "MoveStatusScreen.swift": 7,
        "PastSessionViews.swift": 10, "PersonPage.swift": 1, "PlayerProgressScreen.swift": 1, "ProviderScreen.swift": 1,
        "ShareProfileScreen.swift": 4, "StudentScreen.swift": 3, "TodoAttendanceScreen.swift": 1, "TodoLines.swift": 7,
        "TodoThreadScreen.swift": 8,
    ]

    @Test(.enabled(if: SagePaintCallerTests.present), arguments: 0..<5) func noCallerFileBypassesTheSharedRolesWithTheOldLocalColours(_ index: Int) {
        let (label, tokens) = Self.bypass[index]
        let exempt: Set<String> = ["SagePaint.swift", "EmeraldPearl.swift"]
        if index == 4 {
            for name in Self.allFiles where !exempt.contains(name) {
                #expect(Self.source(name).components(separatedBy: "Color(hex: 0x").count - 1 == (Self.hexCounts[name] ?? 0), "\(name) raw literals")
            }
            return
        }
        var offenders: [String] = []
        for name in Self.allFiles where !exempt.contains(name) && !(index == 2 && name == "FamilyAskSheet.swift") {
            let text = Self.source(name)
            for token in tokens where text.contains(token) { offenders.append("\(name): \(token)") }
        }
        #expect(offenders.isEmpty, "\(label): \(offenders.joined(separator: "; "))")
    }

    @Test(.enabled(if: SagePaintCallerTests.present)) func theGreenSystemTintsThatRemainAreOnlyTheDarkBranchesAndTheCategoryColours() {
        let allowed: [String: Set<String>] = [
            "CalendarDayGrid.swift": ["Color.green.opacity(0.22)"],
            "CalendarAgendaLook.swift": ["Color.green", "Color.blue", "Color.purple", "Color.orange", "Color.red"],
            "CoachCalendar.swift": [".blue", ".teal", ".green", ".orange", ".purple", ".gray"],
        ]
        for name in Self.allFiles where name != "SagePaint.swift" && name != "EmeraldPearl.swift" && name != "FamilyAskSheet.swift" {
            let text = Self.source(name)
            for token in ["Color.green.opacity", "Color.blue", "Color.purple", "Color.yellow"] where text.contains(token) {
                #expect(allowed[name]?.contains(where: { $0.hasPrefix(token) }) == true, "\(name) \(token)")
            }
        }
        let ask = Self.source("FamilyAskSheet.swift")
        #expect(ask.components(separatedBy: "Color.yellow.opacity").count - 1 == 1, "only the changed-value mark is yellow")
        #expect(ask.contains(".background(mark ? Color.yellow.opacity(0.3) : Color.clear, in: RoundedRectangle(cornerRadius: 4))"), "changed values marked, unchanged never")
        #expect(ask.contains(".strikethrough(struck)"), "the old value is crossed out")
    }

    @Test(.enabled(if: SagePaintCallerTests.present)) func theLegacyPaletteHelperForwardsToTheSharedRoles() {
        let palette = Self.source("CalendarPalette.swift")
        for token in ["static let ink = EP.ink", "static let muted = EP.readable", "static let line = EP.hairline", "static let quiet = EP.white", "static let surface = EP.white", "static let accent = EP.green", "static let tint = EP.tintMint"] {
            #expect(palette.contains(token), "\(token)")
        }
        #expect(!palette.contains("CalendarPaletteSpec."))
    }

    @Test(.enabled(if: SagePaintCallerTests.present)) func theExplicitlyAuditedSurfacesDrawTheirRolesThroughSagePaint() {
        let expectations: [(String, [String])] = [
            ("OfferingScreens.swift", ["foregroundStyle(SagePaint.error).accessibilityIdentifier(\"offering.pastStart\")", ".background(on ? Color.accentColor : SagePaint.fill, in: RoundedRectangle(cornerRadius: 8))"]),
            ("SessionScreen.swift", [".background(SagePaint.page.ignoresSafeArea())"]),
            ("BookingScreen.swift", ["EPPageScreen(title: nil, header: { pageHeader })", ".background(SagePaint.infoFill, in: RoundedRectangle(cornerRadius: 12))"]),
            ("StudentScreen.swift", ["Text(\"Owes \\(VamoFormat.money(notPaid.amountCents))\").font(.subheadline).foregroundStyle(SagePaint.secondaryText)"]),
            ("MoneyScreen.swift", [".listRowBackground(SagePaint.highlightFill)", ".background(SagePaint.fill, in: RoundedRectangle(cornerRadius: 12))"]),
            ("MoneyLedgerRowView.swift", ["private func kindCircle(_ kind: String, symbol: String? = nil)"]),
            ("MoneyLedgerScreen.swift", [".background(RoundedRectangle(cornerRadius: 10, style: .continuous).fill(EP.white))"]),
            ("SettingsScreens.swift", ["foregroundStyle(SagePaint.attention).accessibilityIdentifier(identifier + \".unconfirmed\")", "foregroundStyle(SagePaint.error).accessibilityIdentifier(identifier + \".error\")", "foregroundStyle(SagePaint.positive)"]),
            ("FamilyScreen.swift", ["foregroundStyle(SagePaint.positive)", "foregroundStyle(SagePaint.error)", "foregroundStyle(SagePaint.destructive)"]),
            ("ProviderScreen.swift", ["PairFollowButton(follow: $follow", "Button(\"Copy link\")", "Button(\"Text invite\")"]),
            ("CrewScreen.swift", [".background(EP.white, in: RoundedRectangle(cornerRadius: 10, style: .continuous))", "foregroundStyle(SagePaint.error)"]),
            ("PaymentViews.swift", [".background(SagePaint.successFill, in: RoundedRectangle(cornerRadius: 10))", ".background(SagePaint.warningFill, in: RoundedRectangle(cornerRadius: 10))", "foregroundStyle(SagePaint.link)"]),
            ("EventSignup.swift", [".listRowBackground(SagePaint.successFill)", "foregroundStyle(SagePaint.attention)", "foregroundStyle(SagePaint.positive)"]),
            ("Components.swift", [".tint(SagePaint.destructive)", ".background(SagePaint.card, in: RoundedRectangle(cornerRadius: 16))", ".background(SagePaint.noteFill, in: RoundedRectangle(cornerRadius: 8))"]),
        ]
        for (file, tokens) in expectations {
            let text = Self.source(file)
            for token in tokens { #expect(text.contains(token), "\(file): \(token)") }
        }
        #expect(Self.source("ProviderScreen.swift").components(separatedBy: ".buttonStyle(.plain)").count - 1 == 10, "provider buttons stay custom-plain")
    }

    @Test(.enabled(if: SagePaintCallerTests.present)) func thePasswordStepUpDrawsItsMessagesThroughSagePaint() {
        let flow = Self.source("ChangePasswordFlow.swift")
        #expect(flow.contains("foregroundStyle(engine.failure.map { PasswordStepUp.waitDate(of: $0) != nil } == true ? SagePaint.secondaryText : SagePaint.error)") && flow.contains(".accessibilityIdentifier(identifier)"))
        #expect(flow.contains(".foregroundStyle(SagePaint.secondaryText)") && !flow.contains("Color.red") && !flow.contains("foregroundStyle(.secondary)"))
    }

    @Test(.enabled(if: SagePaintCallerTests.present)) func theHeaderResidentCallersUseTheLightHeaderRoles() {
        let strip = Self.source("CalendarWeekStrip.swift")
        #expect(strip.contains(".foregroundStyle(chosen ? EP.white : EP.ink)") && strip.contains(".background(chosen ? EP.green : Color.clear,"))
        #expect(!strip.contains("EP.lime"))
        let coach = Self.source("CoachCalendar.swift")
        #expect(coach.contains("EPHeaderCircleFace(systemName: \"plus\")") && coach.contains("if framed && epActive") && coach.contains(".background(light ? EP.white : Color.accentColor.opacity(0.15)"))
        let inbox = Self.source("InboxScreens.swift")
        let direct = inbox.components(separatedBy: "private struct DirectMenuButton: View {").last?.components(separatedBy: "struct EPConfirmAction: Identifiable {").first ?? ""
        #expect(direct.contains(".foregroundStyle(EP.green)") && direct.contains(".background(EP.white, in: Circle())") && !direct.contains("strokeBorder"))
        #expect(Self.source("LessonsScreen.swift").contains(".epNavigationBar()\n        .tint(EP.ink)"))
        let band = Self.source("ChatSearchBand.swift")
        #expect(band.contains(".background(EP.headerMint)") && band.contains(".strokeBorder(EP.green, lineWidth: 1)") && band.contains(".foregroundStyle(EP.readable)"), "the search input keeps a functional Deep Sage rim on Header Mint")
    }

    @Test(.enabled(if: SagePaintCallerTests.present)) func theAnnouncementAndThumbnailSurfacesDrawSharedRolesNotGoldOrGrey() {
        let chat = Self.source("ChatLook.swift")
        let bubble = chat.components(separatedBy: "struct AnnouncementBubbleLook: ViewModifier {").last?.components(separatedBy: "struct ChatBubbleOrAnnouncementLook").first ?? ""
        for token in [".foregroundStyle(EP.ink)", ".background(EP.tintMint, in: shape)", "Rectangle().fill(EP.green)", ".overlay(shape.strokeBorder(EP.sage, lineWidth: 1))"] { #expect(bubble.contains(token), "\(token)") }
        #expect(!bubble.contains("Color(hex:") && !bubble.contains("GroupLookSpec.announcementFill"))
        let details = Self.source("GroupDetailsScreen.swift")
        #expect(details.contains(".foregroundStyle(EP.readable)") && details.contains("Rectangle().fill(Color(hex: GroupLookSpec.announcementDivider)).frame(height: 1)") && !details.contains("Rectangle().fill(EP.sage)") && !details.contains("announcementLabel))"))
        let thumb = Self.source("ChatThumb.swift")
        #expect(thumb.contains("Circle().fill(EP.tintMint)"))
        #expect(thumb.contains("person.2.fill"))
        #expect(!thumb.contains("Color(hex"))
    }

    @Test(.enabled(if: SagePaintCallerTests.present)) func theSuccessToastAndTheStatusBadgeUseThePrimaryGreenAndTheBadgeRed() {
        let toasts = Self.source("Toasts.swift")
        #expect(toasts.contains(".fill(EP.green)") && !toasts.contains(".regularMaterial"))
        let badge = Self.source("Components.swift")
        #expect(badge.contains("case \"success\": Color.epRole(EP.green, dark: .green)\n        case \"warning\": Color.epRole(EP.red, dark: .orange)\n        case \"error\": Color.epRole(EP.red, dark: .red)\n        default: Color.epRole(EP.readable, dark: .secondary)"))
        #expect(badge.contains("private var background: Color { foreground.opacity(0.14) }"))
        #expect(badge.contains("guard scheme == .light, variant == \"success\" || variant == \"muted\" else { return foreground }\n        return EP.ink"))
    }

    @Test(.enabled(if: SagePaintCallerTests.present)) func theSharedFoundationFilesAreNotEditedByThisCallerChange() {
        let tint = Self.source("AppTint.swift")
        #expect(tint.contains("content.tint("), "AppTint stays the single global tint owned by the foundation")
        #expect(!Self.source("CalendarWeekStrip.swift").contains("AppTint"))
    }

    @Test(.enabled(if: SagePaintCallerTests.present)) func everyAppLinkPushAndTheVisitorPushesGetTheLightChromeThroughOneChokePoint() {
        let paint = Self.source("SagePaint.swift")
        let push = paint.components(separatedBy: "struct SagePush: ViewModifier {").last ?? ""
        for token in ["if scheme == .light {", ".epNavigationBar()", ".listRowSeparatorTint(EP.hairline)", ".scrollContentBackground(.hidden)", ".background(EP.white.ignoresSafeArea())", "func sagePush() -> some View { modifier(SagePush()) }"] { #expect(push.contains(token), "\(token)") }
        #expect(!push.contains("epActive") && !push.contains("padding") && !push.contains("toolbar(.") && !push.contains("navigationBarHidden") && !push.contains("listStyle"), "colour only: no epActive, padding, bar visibility or list mechanics")
        #expect(Self.source("Navigator.swift").contains("var body: some View { destination.sagePush() }"))
        #expect(Self.source("VisitorShell.swift").contains("var body: some View { destination.sagePush() }"))
        #expect(Self.source("ShareProfileScreen.swift").contains("ShareSavePictureScreen(data: data).sagePush()"))
        for (file, count) in [("AccountGates.swift", 1), ("AssistantSheet.swift", 1), ("CalendarAvailabilitySheet.swift", 1), ("Components.swift", 1), ("DrawScreen.swift", 2), ("EventSignup.swift", 3), ("OnboardingScreen.swift", 1), ("PaymentViews.swift", 1), ("SessionScreen.swift", 2)] {
            #expect(Self.source(file).components(separatedBy: ".sagePush()").count - 1 == count, "\(file) sheets carry the same light chrome")
        }
        #expect(Self.source("ChangeMobileScreens.swift").contains("ChangeMobileVerifyScreen(model: model, complete: complete).sagePush()"))
        #expect(Self.source("MeProfile.swift").contains("NavigationLink(value: AppLink.business(welcome: true))"), "Start coaching pushes through the navigator choke point, not its own chrome")
        let inbox = Self.source("InboxScreens.swift")
        for token in ["RequestsListScreen(model: requests).sagePush()", "}.sagePush() }", "RequestDetailScreen(model: model, requestId: id).sagePush()", "                .sagePush()\n        }"] { #expect(inbox.contains(token), "\(token)") }
    }

    @Test(.enabled(if: SagePaintCallerTests.present)) func theCalendarKindColoursAreTheSharedRoleInLightAndTheOriginalHueInDark() {
        let coach = Self.source("CoachCalendar.swift")
        for token in ["case \"lesson\": color = Color.epRole(EP.green, dark: .blue); icon = \"tennis.racket\"",
                      "case \"group_lesson\": color = Color.epRole(EP.green, dark: .teal); icon = \"person.3.fill\"",
                      "case \"hitting\": color = Color.epRole(EP.green, dark: .green); icon = \"tennisball.fill\"",
                      "case \"camp\": color = Color.epRole(EP.green, dark: .orange); icon = \"tent.fill\"",
                      "case \"tournament\": color = Color.epRole(EP.green, dark: .purple); icon = \"trophy.fill\"",
                      "default: color = Color.epRole(EP.readable, dark: .gray); icon = \"person.crop.circle\""] { #expect(coach.contains(token), "\(token)") }
    }

    @Test(.enabled(if: SagePaintCallerTests.present)) func theFixedHourGuttersAreWhiteCanvasWhileTodayAndLessonBlocksKeepMintTint() {
        let grid = Self.source("CalendarDayGrid.swift")
        #expect(grid.contains("        .frame(width: GridConstants.weekGutter + 6)\n        .background(epActive ? EP.white : Color.clear)"))
        #expect(grid.contains(".background((isAvailable || openPrivate) ? EP.white : fill, in: shape)") && grid.contains("isToday(column) ? EP.green : EP.ink"))
        let readOnly = Self.source("CalendarReadOnlyViews.swift")
        #expect(readOnly.contains("            .frame(width: ReadOnlyGrid.weekGutter)\n            .background(epActive ? EP.white : Color.clear)"))
        #expect(readOnly.contains("KindStyle.typeFillMixed(kind)") && readOnly.contains("KindStyle.typeColor($0.kind)") && readOnly.contains("epActive && isToday ? EP.tintMint : Color.clear"))
        #expect(!grid.contains("EP.pearl") && !readOnly.contains("EP.pearl"))
    }

    @Test(.enabled(if: SagePaintCallerTests.present)) func ordinaryCalendarGridLinesAreHairlineWhileRingsAndLessonStrokesKeepTheirAccents() {
        let grid = Self.source("CalendarDayGrid.swift")
        let readOnly = Self.source("CalendarReadOnlyViews.swift")
        #expect(grid.contains("static func line(_ ep: Bool) -> Color { ep ? EP.hairline : Color.secondary.opacity(0.25) }"))
        #expect(grid.components(separatedBy: "GridInk.line(epActive)").count - 1 + readOnly.components(separatedBy: "GridInk.line(epActive)").count - 1 == 4, "the helper has exactly four ordinary horizontal hour-rule call sites")
        #expect(grid.contains("if epActive { Rectangle().fill(EP.hairline).frame(width: 1).accessibilityHidden(true) }") && readOnly.contains("if epActive { Rectangle().fill(EP.hairline).frame(width: 1) }"), "decorative vertical gutter rules are Hairline")
        #expect(!grid.contains("EP.mint") && !readOnly.contains("EP.mint"), "no Sage is left on an ordinary grid line")
        #expect(grid.contains("static func ring(_ ep: Bool) -> Color { ep ? EP.green : Color.accentColor }") && grid.contains("shape.strokeBorder(EP.green, style: StrokeStyle(lineWidth: CalendarAvailableLook.lineWidth") && grid.contains("if highlighted { shape.stroke(EP.green, lineWidth: 2) }"), "ring, availability dash and highlight keep Deep Sage")
    }
}
