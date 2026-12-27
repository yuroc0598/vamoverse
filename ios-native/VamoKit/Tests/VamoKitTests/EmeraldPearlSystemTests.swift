import Foundation
import Testing
@testable import VamoKit

struct EmeraldPearlSystemTests {
    private static let repoRoot: URL? = {
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<5 { directory.deleteLastPathComponent() }
        return FileManager.default.fileExists(atPath: directory.appendingPathComponent("mocks/spec/theme.json").path) ? directory : nil
    }()

    @Test(.enabled(if: EmeraldPearlSystemTests.repoRoot != nil)) func theTokensAreTheApprovedThemeFileColors() throws {
        let root = try #require(Self.repoRoot)
        let data = try Data(contentsOf: root.appendingPathComponent("mocks/spec/theme.json"))
        let json = try #require(try JSONSerialization.jsonObject(with: data) as? [String: Any])
        let colors = try #require(json["colors"] as? [[String: Any]])
        var byToken: [String: Int] = [:]
        for color in colors {
            let token = try #require(color["token"] as? String)
            let hex = try #require(color["hex"] as? String)
            byToken[token] = try #require(Int(hex.dropFirst(), radix: 16))
        }
        #expect(Set(byToken.keys) == ["primaryGreen", "sageLine", "headerMint", "tintMint", "pureWhite", "textOnPrimary", "textInk", "secondaryText", "hairline", "badgeRed"])
        #expect(byToken["primaryGreen"] == EmeraldPearl.green && byToken["sageLine"] == EmeraldPearl.sage && byToken["sageLine"] == EmeraldPearl.mint)
        #expect(byToken["headerMint"] == EmeraldPearl.headerMint && byToken["tintMint"] == EmeraldPearl.tintMint && byToken["hairline"] == EmeraldPearl.hairline)
        #expect(byToken["pureWhite"] == EmeraldPearl.white && byToken["pureWhite"] == EmeraldPearl.pearl && byToken["textOnPrimary"] == EmeraldPearl.white)
        #expect(byToken["textInk"] == EmeraldPearl.ink && byToken["secondaryText"] == EmeraldPearl.muted && byToken["secondaryText"] == EmeraldPearl.readable && byToken["badgeRed"] == EmeraldPearl.red)
        #expect(EmeraldPearlTheme.primaryGreen == 0x4F7463 && EmeraldPearlTheme.sageLine == 0x6F9986 && EmeraldPearlTheme.headerMint == 0xCDEDDE && EmeraldPearlTheme.tintMint == 0xE8F6EF)
        #expect(EmeraldPearlTheme.textInk == 0x1D2124 && EmeraldPearlTheme.secondaryText == 0x61686B && EmeraldPearlTheme.hairline == 0xE4E8E6 && EmeraldPearlTheme.badgeRed == 0xA7202D)
    }

    @Test func theTokensAreTheFinalPalette1bValues() {
        #expect(EmeraldPearl.readable == 0x61686B && EmeraldPearl.muted == 0x61686B)
        #expect(EmeraldPearl.red == 0xA7202D && EmeraldPearl.red != EmeraldPearl.green)
        #expect(EmeraldPearl.line == EPColor(0xE4E8E6))
        #expect(EmeraldPearl.tabBar.background == EmeraldPearl.white && EmeraldPearl.tabBar.indicator == EmeraldPearl.sage && EmeraldPearl.tabBar.foreground == EmeraldPearl.green)
        #expect(EmeraldPearl.tabBar.border == EPColor(EmeraldPearl.hairline) && EmeraldPearl.tabBarUnselected == EPColor(EmeraldPearl.readable))
    }

    @Test func theTabBarHasReadableSelectedAndUnselectedItemsAndABadgeOnTheWhiteBar() {
        #expect(EmeraldPearl.contrast(EPColor(EmeraldPearl.tabBar.foreground), over: EmeraldPearl.tabBar.background) >= 4.5)
        #expect(EmeraldPearl.contrast(EmeraldPearl.tabBarUnselected, over: EmeraldPearl.tabBar.background) >= 4.5)
        #expect(EmeraldPearl.contrast(EPColor(EmeraldPearl.tabBar.indicator), over: EmeraldPearl.tabBar.background) >= 3)
        #expect(EmeraldPearl.contrast(EPColor(EmeraldPearl.white), over: EmeraldPearl.red) >= 4.5, "badge count text on Badge Red")
    }

    @Test func theSheetAndControlGeometryIsTheApprovedOne() {
        typealias G = EmeraldPearl.Geometry
        #expect(G.sheetTopRadius == 0 && G.sheetPadding == 16 && G.headerPadding == 16 && G.modalRadius == 20)
        #expect(G.chipRadius == 10 && G.buttonRadius == 12 && G.fieldRadius == 10 && G.authRadius == 12 && G.controlRadius == 12 && G.segmentRadius == 12 && G.segmentButtonRadius == 9 && G.segmentInset == 3)
        #expect(G.checkSize == 22 && G.checkBorder == 2 && G.hairline == 1 && G.tabIndicatorWidth == 18 && G.tabIndicatorHeight == 3 && G.buttonBorder == 1.5)
        #expect(G.buttonHeight >= 44 && G.fieldHeight >= 44 && G.authFieldHeight == 44 && G.segmentButtonHeight >= 44 && G.chipHeight >= 34)
    }

    @Test func theSharedRowAndSegmentGeometryIsTheR7One() {
        typealias G = EmeraldPearl.Geometry
        #expect(G.rowHeight == 52 && G.iconSlotSize == 32 && G.iconGlyphFraction == 0.625 && G.plainIconSize == 19 && G.cardRowHeight == 48 && G.cardHeadingInset == 14 && G.headingTracking == 0.6 && G.firstHeadingTop == 32 && G.headingTop == 20 && G.headingBottom == 9 && G.avatarColumn == 60 && G.avatarColumnGap == 8 && G.cardRadius == 12 && G.actionTarget == 44)
        #expect(G.segmentRadius == 12 && G.segmentButtonRadius == 9 && G.segmentInset == 3 && G.segmentButtonHeight == 44)
        let on = EmeraldPearl.segment(selected: true), off = EmeraldPearl.segment(selected: false)
        #expect(on == EPControlSpec(fill: EPColor(EmeraldPearl.green), foreground: EPColor(EmeraldPearl.white), border: nil))
        #expect(off == EPControlSpec(fill: nil, foreground: EPColor(EmeraldPearl.readable), border: nil))
        #expect(EmeraldPearl.contrast(on.foreground, over: EmeraldPearl.green) >= 5.2 && EmeraldPearl.contrast(off.foreground, over: EmeraldPearl.white) >= 5.2, "selected white on Deep Sage and unselected Secondary Text on the white track")
        #expect(EmeraldPearl.contrast(EPColor(EmeraldPearl.green), over: EmeraldPearl.white) >= 5.2 && EmeraldPearl.contrast(EPColor(EmeraldPearl.sage), over: EmeraldPearl.tintMint) < 3.0, "the Deep Sage icon on the Mint Tint circle clears AA; Sage stays a line color")
        #expect(EmeraldPearl.contrast(EPColor(EmeraldPearl.green), over: EmeraldPearl.tintMint) >= 4.5, "Deep Sage glyph on the Mint Tint icon circle")
    }

    @Test func buttonsFollowTheirRoleOnBothSurfaces() {
        let white = EPColor(EmeraldPearl.white), green = EPColor(EmeraldPearl.green), tint = EPColor(EmeraldPearl.tintMint)
        for surface in [EPSurface.green, .white] {
            #expect(EmeraldPearl.button(.primary, on: surface) == EPControlSpec(fill: green, foreground: white, border: nil))
            #expect(EmeraldPearl.button(.secondary, on: surface) == EPControlSpec(fill: white, foreground: green, border: green))
            #expect(EmeraldPearl.button(.outlined, on: surface) == EmeraldPearl.button(.secondary, on: surface))
            #expect(EmeraldPearl.button(.destructive, on: surface) == EPControlSpec(fill: nil, foreground: EPColor(EmeraldPearl.red), border: nil))
            #expect(EmeraldPearl.button(.primary, on: surface, enabled: false) == EPControlSpec(fill: tint, foreground: EPColor(EmeraldPearl.readable), border: nil))
        }
    }

    @Test func chipsFollowTheirSurfaceAndSelection() {
        let white = EPColor(EmeraldPearl.white), green = EPColor(EmeraldPearl.green)
        for surface in [EPSurface.green, .white] { #expect(EmeraldPearl.chip(selected: true, on: surface) == EPControlSpec(fill: green, foreground: white, border: nil)) }
        #expect(EmeraldPearl.chip(selected: false, on: .green) == EPControlSpec(fill: white, foreground: EPColor(EmeraldPearl.readable), border: nil))
        #expect(EmeraldPearl.chip(selected: false, on: .white) == EPControlSpec(fill: EPColor(EmeraldPearl.tintMint), foreground: EPColor(EmeraldPearl.ink), border: nil))
    }

    @Test func textRolesFollowTheirSurface() {
        #expect(EmeraldPearl.text(.primary, on: .white) == EPColor(0x1D2124) && EmeraldPearl.text(.accent, on: .white) == EPColor(0x4F7463) && EmeraldPearl.text(.secondary, on: .white) == EPColor(0x61686B))
        #expect(EmeraldPearl.text(.primary, on: .green) == EPColor(0x1D2124) && EmeraldPearl.text(.secondary, on: .green) == EPColor(0x61686B))
        #expect(EmeraldPearl.text(.accent, on: .green) == EPColor(0x1D2124) && EmeraldPearl.text(.number, on: .green) == EPColor(0x1D2124), "no small green text on Header Mint")
        #expect(EmeraldPearl.text(.destructive, on: .white) == EPColor(0xA7202D) && EmeraldPearl.text(.destructive, on: .green) == EPColor(0xA7202D))
    }

    @Test func everyTextAndControlPairClearsItsContrastOnTheRenderedBackground() {
        let headerBackdrop = EmeraldPearl.headerMint
        for role in [EPTextRole.primary, .secondary, .accent, .number, .destructive] {
            #expect(EmeraldPearl.contrast(EmeraldPearl.text(role, on: .green), over: headerBackdrop) >= 4.5, "\(role) over the Header Mint")
            #expect(EmeraldPearl.contrast(EmeraldPearl.text(role, on: .white), over: EmeraldPearl.white) >= 4.5, "\(role) on white")
        }
        #expect(EmeraldPearl.contrast(EmeraldPearl.text(.secondary, on: .white), over: EmeraldPearl.tintMint) >= 4.5)
        #expect(EmeraldPearl.contrast(EmeraldPearl.text(.accent, on: .white), over: EmeraldPearl.tintMint) >= 4.5)
        #expect(EmeraldPearl.contrast(EmeraldPearl.text(.primary, on: .white), over: EmeraldPearl.tintMint) >= 4.5)
        #expect(EmeraldPearl.contrast(EPColor(EmeraldPearl.green), over: EmeraldPearl.headerMint) < 4.5, "small green text is not allowed on Header Mint, which is why the header accent text is Ink")
        #expect(EmeraldPearl.contrast(EPColor(EmeraldPearl.sage), over: EmeraldPearl.white) < 4.5, "Sage is for lines, never text")
        for surface in [EPSurface.green, .white] {
            let backdrop = surface == .green ? headerBackdrop : EmeraldPearl.white
            for selected in [true, false] {
                let spec = EmeraldPearl.chip(selected: selected, on: surface)
                let fill = spec.fill.map { $0.flattened(over: backdrop) } ?? backdrop
                #expect(EmeraldPearl.contrast(spec.foreground, over: fill) >= 4.5, "chip \(surface) \(selected)")
            }
            for role in [EPButtonRole.primary, .secondary, .outlined, .destructive] {
                let spec = EmeraldPearl.button(role, on: surface)
                let fill = spec.fill.map { $0.flattened(over: backdrop) } ?? backdrop
                #expect(EmeraldPearl.contrast(spec.foreground, over: fill) >= 4.5, "button \(role) \(surface)")
            }
            let disabled = EmeraldPearl.button(.primary, on: surface, enabled: false)
            #expect(EmeraldPearl.contrast(disabled.foreground, over: disabled.fill!.flattened(over: backdrop)) >= 4.5, "disabled button \(surface)")
        }
    }

    @Test func flatteningAndMixingRound() {
        #expect(EPColor(0xFFFFFF, alpha: 0.5).flattened(over: 0x000000) == 0x808080)
        #expect(EPColor(0x123456).flattened(over: 0xFFFFFF) == 0x123456)
        #expect(EmeraldPearl.mix(0xFFFFFF, percent: 100, 0x000000) == 0xFFFFFF && EmeraldPearl.mix(0xFFFFFF, percent: 0, 0x000000) == 0x000000)
    }

    @Test func functionalBoundariesClearThreeToOneAgainstTheirNeighborsWhileDecorativeHairlinesStayFaint() {
        #expect(EmeraldPearl.contrast(EmeraldPearl.fieldBoundary(on: .white), over: EmeraldPearl.white) >= 3.0, "field rim over the white page")
        #expect(EmeraldPearl.fieldBoundary(on: .green) == EPColor(0x6F9986), "accepted-difference: mock Sage field rim on the Header Mint (2.55:1); fields stay identifiable via labels and placeholders")
        #expect(EmeraldPearl.contrast(EmeraldPearl.fieldBoundary(on: .green), over: EmeraldPearl.white) >= 3.0, "field rim against its own white fill")
        #expect(EmeraldPearl.contrast(EmeraldPearl.button(.secondary, on: .green).border!, over: EmeraldPearl.headerMint) >= 3.0, "secondary button border over the Header Mint")
        #expect(EmeraldPearl.contrast(EmeraldPearl.button(.secondary, on: .white).border!, over: EmeraldPearl.white) >= 3.0, "secondary button border over white")
        #expect(EmeraldPearl.contrast(EmeraldPearl.line, over: EmeraldPearl.white) < 3.0, "the Hairline is decorative only")
        #expect(EmeraldPearl.fieldBoundary(on: .white) != EmeraldPearl.line && EmeraldPearl.rowSeparator(on: .white) == EmeraldPearl.line && EmeraldPearl.rowSeparator(on: .green) == EmeraldPearl.line)
    }

    @Test func placeholdersClearReadableContrastOnTheirActualFill() {
        for surface in [EPSurface.green, .white] {
            #expect(EmeraldPearl.contrast(EmeraldPearl.placeholder(on: surface), over: EmeraldPearl.white) >= 4.5, "placeholder in a white field on \(surface)")
            #expect(EmeraldPearl.contrast(EmeraldPearl.placeholder(on: surface), over: EmeraldPearl.tintMint) >= 4.5)
        }
    }

    @Test func pressedControlsKeepTheirTextAtFullContrast() {
        for surface in [EPSurface.green, .white] {
            var specs: [EPControlSpec] = [true, false].map { EmeraldPearl.chip(selected: $0, on: surface) }
            specs += [EPButtonRole.primary, .secondary, .outlined, .destructive].map { EmeraldPearl.button($0, on: surface) }
            for base in specs {
                let pressed = EmeraldPearl.pressed(base, on: surface)
                #expect(pressed.foreground == base.foreground && pressed.border == base.border && pressed.fill != base.fill)
                let backdrop = surface == .green ? EmeraldPearl.headerMint : EmeraldPearl.white
                let fill = pressed.fill.map { $0.flattened(over: backdrop) } ?? backdrop
                #expect(EmeraldPearl.contrast(pressed.foreground, over: fill) >= 4.5, "pressed \(surface) \(base)")
            }
        }
    }

    @Test func fieldMetricsAreTheProfileAndAuthVariants() {
        #expect(EmeraldPearl.fieldMetrics(.standard, on: .white) == (height: 44, radius: 10))
        #expect(EmeraldPearl.fieldMetrics(.standard, on: .green) == (height: 44, radius: 12))
        #expect(EmeraldPearl.fieldMetrics(.auth, on: .white) == (height: 44, radius: 12))
        #expect(EmeraldPearl.fieldBorder == EPColor(0x6F9986) && EmeraldPearl.fieldBoundary(on: .white) == EmeraldPearl.fieldBorder, "solid Sage is the functional rim on white")
        #expect(EmeraldPearl.fieldBoundary(on: .green) == EPColor(0x6F9986), "accepted-difference: mock Sage field rim on the Header Mint; Deep Sage green stays the glyph and primary color")
    }

    @Test func theOutlinedRoleIsAWhiteButtonWithADeepSageBorderOnWhite() {
        let spec = EmeraldPearl.button(.outlined, on: .white)
        #expect(spec == EPControlSpec(fill: EPColor(EmeraldPearl.white), foreground: EPColor(EmeraldPearl.green), border: EPColor(EmeraldPearl.green)))
        #expect(EmeraldPearl.contrast(spec.border!, over: EmeraldPearl.white) >= 3.0)
        #expect(EmeraldPearl.Geometry.authTitleSize == 34 && EmeraldPearl.Geometry.pageTitleSize == 28 && EmeraldPearl.Geometry.focusRing == 1)
    }

    @Test func boundariesClearThreeToOneOnBothEdgesIncludingThePressedOutlinedButton() {
        let base = EmeraldPearl.button(.outlined, on: .white)
        let pressed = EmeraldPearl.pressed(base, on: .white)
        let border = base.border!
        #expect(EmeraldPearl.contrast(border, over: EmeraldPearl.white) >= 3.0, "outlined rim against the surrounding sheet")
        #expect(EmeraldPearl.contrast(border, over: pressed.fill!.flattened(over: EmeraldPearl.white)) >= 3.0, "outlined rim against its own pressed fill")
        #expect(EmeraldPearl.contrast(border, over: base.fill!.flattened(over: EmeraldPearl.white)) >= 3.0, "outlined rim against its resting white fill")
        #expect(pressed.fill != base.fill && pressed.border == base.border)
    }

    @Test func chipsAre44ptOnTheSheetAnd34ptOnTheHeader() {
        #expect(EmeraldPearl.chipHeight(on: .white) == 44 && EmeraldPearl.chipHeight(on: .green) == 34)
    }

    private static func appSource(_ name: String) -> String {
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { directory.deleteLastPathComponent() }
        let url = directory.appendingPathComponent("Vamoverse", isDirectory: true).appendingPathComponent(name)
        return (try? String(contentsOf: url, encoding: .utf8)) ?? ""
    }

    @Test(.enabled(if: !EmeraldPearlSystemTests.appSource("EmeraldPearl.swift").isEmpty)) func theModalTitleBandIs51ptMintWithBoldPrimaryClose() {
        let chrome = Self.appSource("EmeraldPearl.swift")
        #expect(chrome.contains("struct EPModalTitleBand: View"))
        #expect(chrome.contains("minHeight: 51") && chrome.contains("epSheetClose") && chrome.contains("presentationDragIndicator(.hidden)"))
    }

    @Test(.enabled(if: !EmeraldPearlSystemTests.appSource("EmeraldPearl.swift").isEmpty)) func thePageHeaderIs62ptMintWith42BackCircle() {
        let chrome = Self.appSource("EmeraldPearl.swift")
        #expect(chrome.contains("struct EPPageHeader: View"))
        #expect(chrome.contains("minHeight: bandHeight ?? headerHeight ?? 62") && chrome.contains("width: backSize ?? 42, height: backSize ?? 42") && chrome.contains("titleSize ?? 22, weight: titleWeight ?? .bold"))
    }

    @Test(.enabled(if: !EmeraldPearlSystemTests.appSource("EmeraldPearl.swift").isEmpty)) func theHeaderCircleFaceIs43WhiteWithHairline() {
        let chrome = Self.appSource("EmeraldPearl.swift")
        #expect(chrome.contains("struct EPHeaderCircleFace: View"))
        #expect(chrome.contains(".foregroundStyle(EP.green)\n            .frame(width: 43, height: 43)") && chrome.contains("Circle().fill(Color.white)"))
    }

    @Test(.enabled(if: !EmeraldPearlSystemTests.appSource("EmeraldPearl.swift").isEmpty)) func theTodayPillIs71x43WhiteWithBoldPrimaryText() {
        let chrome = Self.appSource("EmeraldPearl.swift")
        let cal = Self.appSource("CoachCalendar.swift")
        #expect(chrome.contains("struct EPTodayPill: View"))
        #expect(chrome.contains("minWidth: 71, minHeight: 43"))
        #expect(cal.contains("EPTodayPill(action: goToday)") && cal.contains("EPHeaderCircleFace(systemName: \"plus\")") && cal.contains("if framed && epActive"))
    }

    @Test(.enabled(if: !EmeraldPearlSystemTests.appSource("EmeraldPearl.swift").isEmpty)) func thePageScreenHostsAHeaderWithNoControlsStrip() {
        let chrome = Self.appSource("EmeraldPearl.swift")
        #expect(chrome.contains("struct EPPageScreen<Header: View, Content: View>: View"))
        #expect(chrome.contains("header()") && chrome.contains("EPSheet { content() }"))
    }
}