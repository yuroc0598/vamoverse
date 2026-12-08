import Foundation
import Testing
@testable import VamoKit

struct AppTintWiringTests {
    private static let appSources: URL? = {
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { directory.deleteLastPathComponent() }
        let candidate = directory.appendingPathComponent("Vamoverse", isDirectory: true)
        return FileManager.default.fileExists(atPath: candidate.appendingPathComponent("VamoverseApp.swift").path) ? candidate : nil
    }()

    private static func source(_ name: String) -> String {
        guard let root = appSources else { return "" }
        return (try? String(contentsOf: root.appendingPathComponent(name), encoding: .utf8)) ?? ""
    }

    private static func channels(_ hex: Int) -> [Double] { [Double((hex >> 16) & 0xFF), Double((hex >> 8) & 0xFF), Double(hex & 0xFF)] }

    private static func luminance(_ hex: Int) -> Double {
        let lin = channels(hex).map { value -> Double in
            let c = value / 255
            return c <= 0.03928 ? c / 12.92 : pow((c + 0.055) / 1.055, 2.4)
        }
        return 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2]
    }

    private static func contrast(_ a: Int, _ b: Int) -> Double {
        let (x, y) = (luminance(a), luminance(b))
        return (max(x, y) + 0.05) / (min(x, y) + 0.05)
    }

    private static func hsl(_ h: Double, _ s: Double, _ l: Double) -> [Double] {
        let c = (1 - abs(2 * l - 1)) * s
        let x = c * (1 - abs((h / 60).truncatingRemainder(dividingBy: 2) - 1))
        let m = l - c / 2
        let (r, g, b): (Double, Double, Double) = h < 60 ? (c, x, 0) : h < 120 ? (x, c, 0) : (0, c, x)
        return [(r + m) * 255, (g + m) * 255, (b + m) * 255]
    }

    private static let repoRoot: URL? = {
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<5 { directory.deleteLastPathComponent() }
        return FileManager.default.fileExists(atPath: directory.appendingPathComponent("src/app/globals.css").path) ? directory : nil
    }()

    @Test func theSharedAccentIsDeepSageAndAppTintUsesTheSharedGreen() {
        #expect(CalendarPaletteSpec.accent == EmeraldPearl.green && EmeraldPearl.green == 0x4F7463)
    }

    @Test(.enabled(if: AppTintWiringTests.repoRoot != nil)) func theWebPrimaryStaysTheRustTokenSoNativeAndWebDivergeDeliberately() throws {
        let root = try #require(Self.repoRoot)
        let css = try String(contentsOf: root.appendingPathComponent("src/app/globals.css"), encoding: .utf8)
        #expect(css.contains("--primary: 15 79% 34%;") && css.contains("--ring: 15 79% 34%;"), "the Web primary is unchanged by the native palette")
        let web = Self.hsl(15, 0.79, 0.34)
        #expect(zip(web, Self.channels(CalendarPaletteSpec.accent)).contains { abs($0 - $1) > 20 }, "native Deep Sage is not the Web rust primary")
    }

    @Test func theAccentIsReadableOnWhiteTheGreyBandsAndTheTintWash() {
        #expect(Self.contrast(CalendarPaletteSpec.accent, 0xFFFFFF) >= 5.2)
        #expect(Self.contrast(CalendarPaletteSpec.accent, 0xF0F0F1) >= 4.5)
        #expect(Self.contrast(CalendarPaletteSpec.accent, CalendarPaletteSpec.quiet) >= 4.5)
        #expect(Self.contrast(CalendarPaletteSpec.accent, CalendarPaletteSpec.tint) >= 4.5)
    }

    @Test(.enabled(if: AppTintWiringTests.appSources != nil)) func theRootAppliesOneSharedTintLightOnlyAndDarkKeepsTheAssetAccent() {
        let app = Self.source("VamoverseApp.swift")
        #expect(app.contains(".modifier(AppTint())"))
        #expect(!app.contains(".tint(.accentColor)") && !app.contains(".accentColor("))
        #expect(app.components(separatedBy: ".modifier(AppTint())").count - 1 == 1)
        let tint = Self.source("AppTint.swift")
        #expect(tint.contains("struct AppTint: ViewModifier {"))
        #expect(tint.contains("@Environment(\\.colorScheme) private var scheme"))
        #expect(tint.contains("content.tint(scheme == .light ? EP.green : Color.accentColor)"))
        #expect(!tint.contains("Color.blue") && !tint.contains("hex: 0x"))
    }

    @Test(.enabled(if: AppTintWiringTests.appSources != nil)) func theTintIsSetOnceAtTheRootAndNoPerScreenCopyOfTheRootRuleExists() {
        let root = Self.source("VamoverseApp.swift")
        #expect(root.contains("RootView()"))
        for name in ["MainTabs.swift", "InboxScreens.swift", "ChatLook.swift", "ChatSearchBand.swift"] {
            #expect(!Self.source(name).contains("AppTint"), "\(name)")
        }
    }
}
