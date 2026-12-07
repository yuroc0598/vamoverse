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
        #expect(file.contains("EmeraldPearl.button(role, on: resolved, enabled: enabled)") && file.contains("EmeraldPearl.chip(selected: selected, on: resolved)") && file.contains("EmeraldPearl.chip(selected: selected, on: surface)") && file.contains("EmeraldPearl.pressed(base, on: resolved)") && file.contains(".frame(minHeight: EmeraldPearl.chipHeight(on: resolved))") && !file.contains(".opacity(configuration.isPressed"))
        #expect(file.contains("EP.text(role, on: surface ?? inherited)") && file.contains("@Environment(\\.epSurface) private var inherited") && file.contains("@Environment(\\.isEnabled) private var enabled"))
        #expect(file.contains("EmeraldPearl.Geometry.checkSize") && file.contains("EmeraldPearl.Geometry.checkBorder") && file.contains("frame(width: 44, height: 44)"))
        let box = Self.section(of: file, from: "struct EPFieldBox<Content: View>: View {", to: "struct EPField: View {")
        #expect(box.contains("EmeraldPearl.fieldBoundary(on: resolved)") && box.contains("resolved == .white ? EP.pearl : Color.clear") && !box.contains("EP.line") && file.contains("EPFieldBox(surface: resolved, size: size)"))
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
        #expect(file.components(separatedBy: ".environment(\\.colorScheme, .light)").count - 1 == 2 && file.components(separatedBy: ".environment(\\.colorScheme, .dark)").count - 1 == 3)
        #expect(!file.contains("preferredColorScheme") && file.components(separatedBy: ".environment(\\.epActive, true)").count - 1 == 6)
        #expect(file.contains("func applyEmeraldPearl(surface: EPSurface, placeholder: String?)") && file.contains("EmeraldPearl.text(.primary, on: surface)") && file.contains("EmeraldPearl.placeholder(on: surface)"))
        let components = Self.source("Components.swift")
        #expect(components.contains("if context.environment.epActive { field.applyEmeraldPearl(surface: context.environment.epSurface, placeholder: placeholder) }"))
        #expect(components.components(separatedBy: "epActive").count - 1 == 4)
        let action = Self.section(of: components, from: "struct AppActionStyle: ButtonStyle {", to: "struct KeypadField: UIViewRepresentable {")
        #expect(action.contains("if epActive {") && action.contains("EPButtonStyle(role: role == .primary ? .primary : .secondary, fillsWidth: false).makeBody(configuration: configuration)") && action.contains(".frame(minWidth: Self.minimumSize, minHeight: Self.minimumSize)") && action.contains("legacyBody(configuration)"))
        #expect(file.contains("var optionIdentifier: ((Value) -> String)? = nil") && file.contains(".accessibilityIdentifier(optionIdentifier?(option.value) ?? \"\")") && file.contains("var identifier: String? = nil") && file.contains("var label: String? = nil"))
        #expect(file.contains("let metrics = EmeraldPearl.fieldMetrics(size, on: resolved)") && file.contains("EPFieldBox(surface: resolved, size: size)"))
    }

    @Test(.enabled(if: EmeraldPearlWiringTests.appSources != nil)) func chipsSearchAndControlsExposeTheSeamsOwnersAskedFor() {
        let file = Self.source("EmeraldPearl.swift")
        #expect(file.contains(".frame(minHeight: EmeraldPearl.Geometry.sheetChipHeight)\n            .contentShape(Rectangle())") && file.contains("var wraps = false") && file.contains(".lineLimit(wraps ? nil : 1)") && file.contains("func epChipLook(selected: Bool, surface: EPSurface? = nil) -> some View"))
        #expect(file.contains("var identifier: String? = nil\n    var focus: FocusState<Bool>.Binding? = nil\n    var onSubmit: (@MainActor () -> Void)? = nil") && file.contains(".accessibilityIdentifier(identifier ?? \"\")") && file.contains("base.focused(focus)"))
        #expect(file.contains("ViewThatFits(in: .vertical)") && file.contains("ScrollView { stack }.scrollBounceBehavior(.basedOnSize)") && file.contains(".frame(maxHeight: controlsMaxHeight)") && file.contains("struct EPGreenRegion<Content: View>: View {"))
        let components = Self.source("Components.swift")
        #expect(components.contains("var isFocused: Binding<Bool>? = nil") && components.contains("field.addTarget(context.coordinator, action: #selector(Coordinator.began(_:)), for: .editingDidBegin)") && components.contains("focus?.wrappedValue = true") && components.contains("focus?.wrappedValue = false"))
    }

    @Test(.enabled(if: EmeraldPearlWiringTests.appSources != nil)) func chipAndCheckActionsAreAcceptedAsPlainClosuresSoStoredNonSendableActionsCompile() {
        let file = Self.source("EmeraldPearl.swift")
        #expect(file.contains("init(title: String, selected: Bool, wraps: Bool = false, action: @escaping () -> Void)") && file.contains("init(isDone: Bool, label: String, action: @escaping () -> Void)"))
        #expect(file.contains("Button { action() } label: {") && !file.contains("let action: @MainActor () -> Void"))
    }

    @Test(.enabled(if: EmeraldPearlWiringTests.appSources != nil)) func theSearchFieldOffersAnOptInClearButtonWithItsOwnIdentifierAndLabel() {
        let file = Self.source("EmeraldPearl.swift")
        let search = Self.section(of: file, from: "struct EPSearchField: View {", to: "struct EPCheck: View {")
        #expect(search.contains("var clearIdentifier: String? = nil") && search.contains("var clearLabel = \"Clear search\"") && search.contains("if let clearIdentifier, !text.isEmpty {") && search.contains("Button { text = \"\" } label: {"))
        #expect(search.contains(".frame(width: 44, height: 44)") && search.contains(".accessibilityLabel(clearLabel)") && search.contains(".accessibilityIdentifier(clearIdentifier)") && search.contains(".accessibilityIdentifier(identifier ?? \"\")"))
    }
}
