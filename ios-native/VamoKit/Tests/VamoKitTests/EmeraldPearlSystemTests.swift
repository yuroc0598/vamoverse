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
        #expect(byToken["emeraldGreen"] == EmeraldPearl.green && byToken["deepEmerald"] == EmeraldPearl.deep && byToken["jadeMint"] == EmeraldPearl.mint)
        #expect(byToken["freshLime"] == EmeraldPearl.lime && byToken["pureWhite"] == EmeraldPearl.white && byToken["pearlWhite"] == EmeraldPearl.pearl)
        #expect(byToken["textOnWhite"] == EmeraldPearl.ink && byToken["secondaryTextOnWhite"] == EmeraldPearl.muted && byToken["textOnGreen"] == EmeraldPearl.white)
    }

    @Test func theDerivedColorsAreTheFinalR6Blends() {
        #expect(EmeraldPearl.readable == 0x516A5F)
        #expect(EmeraldPearl.heroEnd == 0x1A6E57)
        #expect(EmeraldPearl.softWhiteOnGreen == 0xD8E6E2)
        #expect(EmeraldPearl.red == 0xA7202D)
        #expect(EmeraldPearl.line == EPColor(0x479B7A, alpha: 0.30))
        #expect(EmeraldPearl.heroStops.map(\.hex) == [0x124B3D, 0x176B55, 0x1A6E57] && EmeraldPearl.heroStops.map(\.location) == [0, 0.58, 1] && EmeraldPearl.heroAngleDegrees == 110)
        #expect(EmeraldPearl.red != EmeraldPearl.green && EmeraldPearl.tabBar.background == EmeraldPearl.deep && EmeraldPearl.tabBar.indicator == EmeraldPearl.lime && EmeraldPearl.tabBar.foreground == EmeraldPearl.white)
    }

    @Test func theSheetAndControlGeometryIsTheApprovedOne() {
        typealias G = EmeraldPearl.Geometry
        #expect(G.sheetTopRadius == 20 && G.sheetPadding == 16 && G.headerPadding == 16 && G.modalRadius == 20)
        #expect(G.chipRadius == 10 && G.buttonRadius == 10 && G.controlRadius == 12 && G.segmentRadius == 13 && G.segmentButtonRadius == 9 && G.segmentInset == 3)
        #expect(G.checkSize == 22 && G.checkBorder == 2 && G.hairline == 1 && G.tabIndicatorWidth == 18 && G.tabIndicatorHeight == 3)
        #expect(G.buttonHeight >= 44 && G.fieldHeight >= 44 && G.segmentButtonHeight >= 39 && G.chipHeight >= 34)
    }

    @Test func buttonsFollowTheirSurface() {
        let white = EPColor(EmeraldPearl.white), green = EPColor(EmeraldPearl.green), pearl = EPColor(EmeraldPearl.pearl)
        #expect(EmeraldPearl.button(.primary, on: .green) == EPControlSpec(fill: white, foreground: green, border: white))
        #expect(EmeraldPearl.button(.secondary, on: .green) == EPControlSpec(fill: nil, foreground: white, border: EmeraldPearl.greenOutline))
        #expect(EmeraldPearl.button(.primary, on: .white) == EPControlSpec(fill: green, foreground: white, border: nil))
        #expect(EmeraldPearl.button(.secondary, on: .white) == EPControlSpec(fill: pearl, foreground: EPColor(EmeraldPearl.ink), border: nil))
        #expect(EmeraldPearl.button(.destructive, on: .white) == EPControlSpec(fill: nil, foreground: EPColor(EmeraldPearl.red), border: nil))
        #expect(EmeraldPearl.button(.primary, on: .white, enabled: false) == EPControlSpec(fill: pearl, foreground: EPColor(EmeraldPearl.readable), border: nil))
        #expect(EmeraldPearl.button(.primary, on: .green, enabled: false).fill == EmeraldPearl.greenFill)
    }

    @Test func chipsFollowTheirSurfaceAndSelection() {
        let white = EPColor(EmeraldPearl.white), green = EPColor(EmeraldPearl.green)
        #expect(EmeraldPearl.chip(selected: true, on: .green) == EPControlSpec(fill: white, foreground: green, border: nil))
        #expect(EmeraldPearl.chip(selected: false, on: .green) == EPControlSpec(fill: EmeraldPearl.greenFill, foreground: white, border: nil))
        #expect(EmeraldPearl.chip(selected: true, on: .white) == EPControlSpec(fill: green, foreground: white, border: nil))
        #expect(EmeraldPearl.chip(selected: false, on: .white) == EPControlSpec(fill: EPColor(EmeraldPearl.pearl), foreground: EPColor(EmeraldPearl.ink), border: nil))
        #expect(EmeraldPearl.greenFill == EPColor(0xFFFFFF, alpha: 0.14))
    }

    @Test func textRolesFollowTheirSurface() {
        #expect(EmeraldPearl.text(.primary, on: .white) == EPColor(0x183B30) && EmeraldPearl.text(.accent, on: .white) == EPColor(0x176B55) && EmeraldPearl.text(.secondary, on: .white) == EPColor(0x516A5F))
        #expect(EmeraldPearl.text(.primary, on: .green) == EPColor(0xFFFFFF) && EmeraldPearl.text(.number, on: .green) == EPColor(0xB7D987) && EmeraldPearl.text(.destructive, on: .white) == EPColor(0xA7202D))
    }

    @Test func everyTextAndControlPairClearsItsContrastOnTheRenderedBackground() {
        let greenBackdrops = EmeraldPearl.heroStops.map(\.hex)
        for backdrop in greenBackdrops {
            for role in [EPTextRole.primary, .secondary, .accent] { #expect(EmeraldPearl.contrast(EmeraldPearl.text(role, on: .green), over: backdrop) >= 4.5, "\(role) over \(String(backdrop, radix: 16))") }
        }
        #expect(greenBackdrops.map { EmeraldPearl.contrast(EmeraldPearl.text(.number, on: .green), over: $0) }.min()! >= 3.0, "Lime numbers are large text")
        for role in [EPTextRole.primary, .secondary, .accent, .destructive, .number] { #expect(EmeraldPearl.contrast(EmeraldPearl.text(role, on: .white), over: EmeraldPearl.white) >= 4.5, "\(role) on white") }
        #expect(EmeraldPearl.contrast(EmeraldPearl.text(.secondary, on: .white), over: EmeraldPearl.pearl) >= 4.5)
        #expect(EmeraldPearl.contrast(EPColor(EmeraldPearl.muted), over: EmeraldPearl.white) < 4.5, "the raw muted token fails on white, which is why the blend exists")
        for surface in [EPSurface.green, .white] {
            for selected in [true, false] {
                let spec = EmeraldPearl.chip(selected: selected, on: surface)
                let backdrops = surface == .green ? greenBackdrops : [EmeraldPearl.white]
                for backdrop in backdrops {
                    let fill = spec.fill.map { $0.flattened(over: backdrop) } ?? backdrop
                    #expect(EmeraldPearl.contrast(spec.foreground, over: fill) >= 4.5, "chip \(surface) \(selected) over \(String(backdrop, radix: 16))")
                }
            }
            for role in [EPButtonRole.primary, .secondary, .destructive] {
                let spec = EmeraldPearl.button(role, on: surface)
                let backdrops = surface == .green ? greenBackdrops : [EmeraldPearl.white]
                for backdrop in backdrops {
                    let fill = spec.fill.map { $0.flattened(over: backdrop) } ?? backdrop
                    #expect(EmeraldPearl.contrast(spec.foreground, over: fill) >= 4.5, "button \(role) \(surface) over \(String(backdrop, radix: 16))")
                }
            }
        }
        #expect(EmeraldPearl.contrast(EPColor(EmeraldPearl.lime), over: EmeraldPearl.deep) >= 3.0, "the active tab indicator against the Deep Emerald bar")
        #expect(EmeraldPearl.contrast(EPColor(EmeraldPearl.white), over: EmeraldPearl.deep) >= 4.5, "tab bar labels")
    }

    @Test func flatteningAndMixingRound() {
        #expect(EPColor(0xFFFFFF, alpha: 0.5).flattened(over: 0x000000) == 0x808080)
        #expect(EPColor(0x123456).flattened(over: 0xFFFFFF) == 0x123456)
        #expect(EmeraldPearl.mix(0xFFFFFF, percent: 100, 0x000000) == 0xFFFFFF && EmeraldPearl.mix(0xFFFFFF, percent: 0, 0x000000) == 0x000000)
    }
}
