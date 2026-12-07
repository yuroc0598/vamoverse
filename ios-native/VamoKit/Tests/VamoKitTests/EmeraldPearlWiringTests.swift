import Foundation
import Testing
@testable import VamoKit

struct EmeraldPearlWiringTests {
    private static let appSources: URL? = {
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { directory.deleteLastPathComponent() }
        let candidate = directory.appendingPathComponent("Vamoverse", isDirectory: true)
        return FileManager.default.fileExists(atPath: candidate.appendingPathComponent("MainTabs.swift").path) ? candidate : nil
    }()

    private static func source(_ name: String) -> String {
        guard let root = appSources else { return "" }
        return (try? String(contentsOf: root.appendingPathComponent(name), encoding: .utf8)) ?? ""
    }

    private static func section(of text: String, from start: String, to end: String) -> String {
        guard let from = text.range(of: start), let to = text.range(of: end, range: from.upperBound..<text.endIndex) else { return "" }
        return String(text[from.lowerBound..<to.lowerBound])
    }

    @Test(.enabled(if: EmeraldPearlWiringTests.appSources != nil)) func theShellIsOneHeroOverOneWhiteSheetWithTheApprovedGeometry() {
        let file = Self.source("EmeraldPearl.swift")
        let sheet = Self.section(of: file, from: "struct EPSheet<Content: View>: View {", to: "struct EPScreen<")
        #expect(sheet.contains("EP.sheetShape") && sheet.contains(".environment(\\.epSurface, .white)") && sheet.contains(".scrollContentBackground(.hidden)") && sheet.contains(".listStyle(.plain)") && sheet.contains(".tint(EP.green)"))
        #expect(file.contains("topLeadingRadius: EmeraldPearl.Geometry.sheetTopRadius") && file.contains("topTrailingRadius: EmeraldPearl.Geometry.sheetTopRadius") && file.contains("bottomLeadingRadius: 0, bottomTrailingRadius: 0"))
        let screen = Self.section(of: file, from: "struct EPScreen<", to: "private struct EPTitle: ViewModifier {")
        #expect(screen.contains(".environment(\\.epSurface, .green)") && screen.contains("EPSheet { content }") && screen.contains(".background(EP.hero.ignoresSafeArea())") && screen.contains(".modifier(EPNavigationBar())"))
        #expect(screen.contains(".padding(.horizontal, EmeraldPearl.Geometry.headerPadding)") && screen.contains("ToolbarItem(placement: .topBarTrailing)"))
        let bar = Self.section(of: file, from: "struct EPNavigationBar: ViewModifier {", to: "struct EPSheet<")
        #expect(bar.contains(".toolbarBackground(EP.hero, for: .navigationBar)") && bar.contains(".toolbarBackground(.visible, for: .navigationBar)") && bar.contains(".toolbarColorScheme(.dark, for: .navigationBar)"))
    }

    @Test(.enabled(if: EmeraldPearlWiringTests.appSources != nil)) func controlStylesResolveTheirColorsFromTheSurfaceThroughTheSpec() {
        let file = Self.source("EmeraldPearl.swift")
        #expect(file.contains("EmeraldPearl.button(role, on: surface ?? inherited, enabled: enabled)") && file.contains("EmeraldPearl.chip(selected: selected, on: surface ?? inherited)") && file.contains("EmeraldPearl.chip(selected: selected, on: surface)"))
        #expect(file.contains("EP.text(role, on: surface ?? inherited)") && file.contains("@Environment(\\.epSurface) private var inherited") && file.contains("@Environment(\\.isEnabled) private var enabled"))
        #expect(file.contains("EmeraldPearl.Geometry.checkSize") && file.contains("EmeraldPearl.Geometry.checkBorder") && file.contains("frame(width: 44, height: 44)"))
        for forbidden in ["NavigationLink", "NavigationStack", "navigationDestination", "AppLink", "Navigator"] { #expect(!file.contains(forbidden), "\(forbidden)") }
    }

    @Test(.enabled(if: EmeraldPearlWiringTests.appSources != nil)) func theTabBarIsDeepEmeraldWithWhiteItemsAndALimeIndicatorAndNoNavigationChange() {
        let file = Self.source("EmeraldPearl.swift")
        let tab = Self.section(of: file, from: "enum EPTabBarAppearance {", to: "\u{0}")
        let body = tab.isEmpty ? String(file[file.range(of: "enum EPTabBarAppearance {")!.lowerBound...]) : tab
        #expect(body.contains("appearance.backgroundColor = uiColor(EPColor(EmeraldPearl.tabBar.background))") && body.contains("appearance.selectionIndicatorImage = indicatorImage()") && body.contains("EmeraldPearl.tabBar.indicator"))
        #expect(body.contains("state.iconColor = white") && body.contains("state.titleTextAttributes = [.foregroundColor: white]") && body.contains("UITabBar.appearance().scrollEdgeAppearance = appearance"))
        let tabs = Self.source("MainTabs.swift")
        #expect(tabs.contains("_ = EPTabBarAppearance.installed") && tabs.components(separatedBy: ".navigationDestination(for: AppLink.self)").count - 1 == 2 && tabs.components(separatedBy: ".contentMargins(.bottom, 96, for: .scrollContent)").count - 1 == 2)
    }

    @Test(.enabled(if: EmeraldPearlWiringTests.appSources != nil)) func theAppearanceIsOwnedByTheFoundationAndKeypadFieldReadsItFromTheEnvironment() {
        let file = Self.source("EmeraldPearl.swift")
        #expect(file.components(separatedBy: ".environment(\\.colorScheme, .light)").count - 1 == 2 && file.components(separatedBy: ".environment(\\.colorScheme, .dark)").count - 1 == 2)
        #expect(!file.contains("preferredColorScheme") && file.components(separatedBy: ".environment(\\.epActive, true)").count - 1 == 5)
        #expect(file.contains("func applyEmeraldPearl(surface: EPSurface, placeholder: String?)") && file.contains("EmeraldPearl.text(.primary, on: surface)") && file.contains("EmeraldPearl.quiet : EPColor(EmeraldPearl.readable)"))
        let components = Self.source("Components.swift")
        #expect(components.contains("if context.environment.epActive { field.applyEmeraldPearl(surface: context.environment.epSurface, placeholder: placeholder) }"))
        #expect(components.components(separatedBy: "epActive").count - 1 == 1)
    }
}
