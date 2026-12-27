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

    private static func source(_ name: String) throws -> String {
        let root = try #require(appSources)
        return try String(contentsOf: root.appendingPathComponent(name), encoding: .utf8)
    }

    private static func section(of text: String, from start: String, to end: String) -> String {
        guard let from = text.range(of: start), let to = text.range(of: end, range: from.upperBound..<text.endIndex) else { return "" }
        return String(text[from.lowerBound..<to.lowerBound])
    }

    @Test(.enabled(if: EmeraldPearlWiringTests.appSources != nil)) func theShellIsOneHeroOverOneWhiteSheetWithTheApprovedGeometry() throws {
        let file = try Self.source("EmeraldPearl.swift")
        let sheet = Self.section(of: file, from: "struct EPSheet<Content: View>: View {", to: "struct EPScreen<")
        #expect(sheet.contains("EP.sheetShape") && sheet.contains(".environment(\\.epSurface, .white)") && sheet.contains(".scrollContentBackground(.hidden)") && sheet.contains(".listStyle(.plain)") && sheet.contains(".tint(EP.green)"))
        #expect(file.contains("topLeadingRadius: EmeraldPearl.Geometry.sheetTopRadius") && file.contains("topTrailingRadius: EmeraldPearl.Geometry.sheetTopRadius") && file.contains("bottomLeadingRadius: 0, bottomTrailingRadius: 0"))
        let screen = Self.section(of: file, from: "struct EPScreen<", to: "private struct EPTitle: ViewModifier {")
        #expect(screen.contains(".environment(\\.epSurface, .green)") && screen.contains("EPSheet { content }") && screen.contains(".background(EP.hero.ignoresSafeArea())") && screen.contains(".modifier(EPNavigationBar())"))
        #expect(screen.contains(".padding(.horizontal, EmeraldPearl.Geometry.headerPadding)") && screen.contains("ToolbarItem(placement: .topBarTrailing)"))
        let bar = Self.section(of: file, from: "struct EPNavigationBar: ViewModifier {", to: "struct EPSheet<")
        #expect(bar.contains(".toolbarBackground(EP.hero, for: .navigationBar)") && bar.contains(".toolbarBackground(.visible, for: .navigationBar)") && bar.contains(".toolbarColorScheme(.light, for: .navigationBar)"))
    }

    @Test(.enabled(if: EmeraldPearlWiringTests.appSources != nil)) func theToggleStyleRendersItsLabelBesideTheFiftyOneByThirtyOneSwitch() throws {
        let file = try Self.source("EmeraldPearl.swift")
        let style = Self.section(of: file, from: "struct EPToggleStyle: ToggleStyle {", to: "struct EPCheck: View {")
        #expect(style.contains("configuration.label") && style.contains(".font(.system(size: 17))") && style.contains(".frame(width: 51, height: 31)"))
        #expect(style.contains(".frame(maxWidth: .infinity, alignment: .leading)\n            .contentShape(Rectangle())"), "the whole row takes the tap, not only the switch")
        #expect(style.contains(".frame(width: 51, height: 31)") && !style.contains("minHeight: 44"), "the label-less switch keeps its size; the shape changes hits, not layout")
    }

    @Test(.enabled(if: EmeraldPearlWiringTests.appSources != nil)) func pushedPagesHideTheSystemBarAndRestoreTheSwipeBack() throws {
        let file = try Self.source("EmeraldPearl.swift")
        let page = Self.section(of: file, from: "struct EPPageScreen<Header: View, Content: View>: View {", to: "struct EPHero<Content: View>: View {")
        #expect(page.contains(".toolbar(.hidden, for: .navigationBar)") && file.contains("EPSwipeBackGate: NSObject, UIGestureRecognizerDelegate") && file.contains("recognizer.delegate = coordinator.originalDelegate"))
    }

    @Test(.enabled(if: EmeraldPearlWiringTests.appSources != nil)) func theToastHugsItsMessageUnderTheScreenMinusThirtyTwoCap() throws {
        let file = try Self.source("Toasts.swift")
        #expect(file.contains(".frame(maxWidth: EmeraldPearl.Geometry.toastMaxWidth)") && file.contains(".lineLimit(4)"))
    }

    @Test(.enabled(if: EmeraldPearlWiringTests.appSources != nil)) func thePageBackStaysTappableUnderTheSwipeBackHost() throws {
        let file = try Self.source("EmeraldPearl.swift")
        let head = Self.section(of: file, from: "struct EPPageHeader: View {", to: "struct EPPageScreen<")
        #expect(head.contains(".contentShape(Circle())") && head.contains(".accessibilityIdentifier(\"epPageBack\")") && file.contains("EPSwipeBackHost().allowsHitTesting(false)"))
        #expect(file.contains("view.isUserInteractionEnabled = false") && file.contains("gestureRecognizerShouldBegin") && file.contains("viewControllers.count ?? 0) > 1") && file.contains("recognizer.delegate = coordinator.originalDelegate"))
    }

    @Test(.enabled(if: EmeraldPearlWiringTests.appSources != nil)) func wrappedToggleRowsHideTheStyleLabelWhileBareTogglesKeepIt() throws {
        let packs = try Self.source("PacksScreens.swift")
        #expect(packs.contains(".toggleStyle(EPToggleStyle(showLabel: false))"))
        let coaching = try Self.source("CoachingSettings.swift")
        #expect(coaching.contains("\"Quiet hours\", isOn:") && coaching.contains(".toggleStyle(EPToggleStyle(showLabel: false))"))
        let notes = try Self.source("NotificationPreferenceScreens.swift")
        #expect(notes.contains("NotificationPreferenceToggleRow") && notes.contains(".toggleStyle(EPToggleStyle(showLabel: false))") && !notes.contains(".frame(maxWidth: .infinity, alignment: .trailing)") && notes.contains(".frame(width: 51)"))
        let form = try Self.source("EventForm.swift")
        #expect(form.contains("Toggle(\"Free\"") && !form.contains("showLabel: false"))
    }

    @Test(.enabled(if: EmeraldPearlWiringTests.appSources != nil)) func tabRootScreensHideTheSystemNavigationBar() throws {
        let file = try Self.source("EmeraldPearl.swift")
        let root = Self.section(of: file, from: "struct EPTabRootScreen<Trailing: View, Controls: View, Content: View>: View {", to: "struct EPPageScreen<Header: View, Content: View>: View {")
        #expect(root.contains(".toolbar(.hidden, for: .navigationBar)"))
        let me = try Self.source("MeScreen.swift")
        let meRoot = Self.section(of: me, from: "struct MeScreen: View {", to: "@MainActor")
        #expect(!meRoot.contains(".navigationBarTitleDisplayMode("))
    }

    @Test(.enabled(if: EmeraldPearlWiringTests.appSources != nil)) func controlStylesResolveTheirColorsFromTheSurfaceThroughTheSpec() throws {
        let file = try Self.source("EmeraldPearl.swift")
        #expect(file.contains("EmeraldPearl.button(role, on: resolved, enabled: enabled)") && file.contains("EmeraldPearl.chip(selected: selected, on: resolved)") && file.contains("EmeraldPearl.segment(selected: selected)") && file.contains("EmeraldPearl.pressed(base, on: resolved)") && file.contains(".frame(minHeight: EmeraldPearl.chipHeight(on: resolved))") && !file.contains(".opacity(configuration.isPressed"))
        #expect(file.contains("EP.text(role, on: surface ?? inherited)") && file.contains("@Environment(\\.epSurface) private var inherited") && file.contains("@Environment(\\.isEnabled) private var enabled"))
        #expect(file.contains("EmeraldPearl.Geometry.checkSize") && file.contains("EmeraldPearl.Geometry.checkBorder") && file.contains("frame(width: 44, height: 44)"))
        let box = Self.section(of: file, from: "struct EPFieldBox<Content: View>: View {", to: "struct EPField: View {")
        #expect(box.contains("EmeraldPearl.fieldBoundary(on: resolved)") && box.contains("shape.fill(EP.white)") && !box.contains("EP.line") && file.contains("EPFieldBox(surface: resolved, size: size)"))
        for forbidden in ["NavigationLink", "NavigationStack", "navigationDestination", "AppLink", "Navigator"] { #expect(!file.contains(forbidden), "\(forbidden)") }
    }

    @Test(.enabled(if: EmeraldPearlWiringTests.appSources != nil)) func theTabBarIsACustomWhiteBarWithDeepSageSelectionASageUnderlineAndNoNavigationChange() throws {
        let file = try Self.source("EmeraldPearl.swift")
        let section = Self.section(of: file, from: "struct EPTabBar: View {", to: "\u{0}")
        let body = section.isEmpty ? String(file[file.range(of: "struct EPTabBar: View {")!.lowerBound...]) : section
        #expect(body.contains(".background(EP.white.ignoresSafeArea(edges: .bottom))") && body.contains("EmeraldPearl.tabBar.border") && body.contains("EmeraldPearl.tabBar.indicator") && body.contains("EmeraldPearl.tabBar.foreground") && body.contains("EmeraldPearl.tabBarUnselected"))
        #expect(body.contains("EmeraldPearl.Geometry.tabIndicatorWidth") && body.contains("EmeraldPearl.Geometry.tabIndicatorHeight") && body.contains("minHeight: 49") && body.contains(".contentShape(Rectangle())"))
        #expect(body.contains(".accessibilityIdentifier(\"tab.bar\")") && body.contains(".accessibilityIdentifier(\"tab.\\(item.tab.rawValue)\")") && body.contains(".accessibilityLabel(item.label)") && body.contains(".accessibilityValue(unread)") && body.contains("AccessibilityTraits.isSelected") && body.contains("\\(item.badge) unread") && body.contains("more than 99 unread"))
        #expect(!file.contains("EPTabBarAppearance") && !file.contains("UITabBarAppearance") && !file.contains("UITabBar.appearance"))
        let tabs = try Self.source("MainTabs.swift")
        #expect(!tabs.contains("EPTabBarAppearance") && tabs.components(separatedBy: ".toolbar(.hidden, for: .tabBar)").count - 1 == 1 && tabs.components(separatedBy: ".safeAreaInset(edge: .bottom, spacing: 0)").count - 1 == 1)
        #expect(!tabs.contains(".contentMargins(.bottom, 96, for: .scrollContent)") && !tabs.contains(".toolbarBackground(") && !tabs.contains(".badge(badge(tab))"))
        #expect(tabs.components(separatedBy: ".navigationDestination(for: AppLink.self)").count - 1 == 2 && tabs.contains(".tag(tab)") && tabs.contains("TabView(selection: $navigator.selected)") && tabs.contains("{ self.tapTab($0) }") && tabs.contains("private func tapTab(_ tab: AppTab)") && tabs.contains("navigator.selected = tab"))
        #expect(tabs.contains("if !keyboardVisible {") && tabs.contains("UIResponder.keyboardWillShowNotification") && tabs.contains("UIResponder.keyboardWillHideNotification") && tabs.contains("label: tabLabel($0), badge: badge($0)"))
    }

    @Test(.enabled(if: EmeraldPearlWiringTests.appSources != nil)) func keypadFieldAppliesSecureOnUpdateAndSyncsSilentFills() throws {
        let components = try Self.source("Components.swift")
        let field = Self.section(of: components, from: "struct KeypadField: UIViewRepresentable {", to: "struct MultilineField: UIViewRepresentable {")
        #expect(!field.isEmpty)
        #expect(field.contains("if field.isSecureTextEntry != secure {"), "reveal applies after make")
        #expect(field.contains("field.delegate = context.coordinator"), "delegate backstop is wired")
        #expect(field.contains("func textFieldDidChangeSelection(_ textField: UITextField)"), "autofill and silent fills sync")
    }

    @Test(.enabled(if: EmeraldPearlWiringTests.appSources != nil)) func theAppearanceIsOwnedByTheFoundationAndKeypadFieldReadsItFromTheEnvironment() throws {
        let file = try Self.source("EmeraldPearl.swift")
        #expect(file.components(separatedBy: ".environment(\\.colorScheme, .light)").count - 1 == 6 && !file.contains(".environment(\\.colorScheme, .dark)"))
        #expect(!file.contains("preferredColorScheme") && file.components(separatedBy: ".environment(\\.epActive, true)").count - 1 == 7)
        #expect(file.contains("func applyEmeraldPearl(surface: EPSurface, placeholder: String?)") && file.contains("EmeraldPearl.text(.primary, on: surface)") && file.contains("EmeraldPearl.placeholder(on: surface)"))
        let components = try Self.source("Components.swift")
        #expect(components.contains("if context.environment.epActive { field.applyEmeraldPearl(surface: context.environment.epSurface, placeholder: placeholder) }"))
        #expect(components.components(separatedBy: "epActive").count - 1 == 4)
        let action = Self.section(of: components, from: "struct AppActionStyle: ButtonStyle {", to: "struct KeypadField: UIViewRepresentable {")
        #expect(action.contains("if epActive {") && action.contains("EPButtonStyle(role: role == .primary ? .primary : .secondary, fillsWidth: false).makeBody(configuration: configuration)") && action.contains(".frame(minWidth: Self.minimumSize, minHeight: Self.minimumSize)") && action.contains("legacyBody(configuration)"))
        #expect(file.contains("var identifier: String? = nil") && file.contains("var label: String? = nil"))
        #expect(file.contains("let metrics = EmeraldPearl.fieldMetrics(size, on: resolved)"))
    }

    @Test(.enabled(if: EmeraldPearlWiringTests.appSources != nil)) func chipsSearchAndControlsExposeTheSeamsOwnersAskedFor() throws {
        let file = try Self.source("EmeraldPearl.swift")
        #expect(file.contains(".frame(minHeight: EmeraldPearl.Geometry.sheetChipHeight)\n            .contentShape(Rectangle())") && file.contains(".lineLimit(wraps ? nil : 1)") && file.contains("func epChipLook(selected: Bool, surface: EPSurface? = nil) -> some View"))
        #expect(file.contains("var identifier: String? = nil\n    var focus: FocusState<Bool>.Binding? = nil\n    var onSubmit: (@MainActor () -> Void)? = nil") && file.contains("base.focused(focus)"))
        #expect(file.contains("ViewThatFits(in: .vertical)") && file.contains("ScrollView { stack }.scrollBounceBehavior(.basedOnSize)") && file.contains(".frame(maxHeight: controlsMaxHeight)") && file.contains("struct EPGreenRegion<Content: View>: View {"))
        let components = try Self.source("Components.swift")
        #expect(components.contains("var isFocused: Binding<Bool>? = nil") && components.contains("field.addTarget(context.coordinator, action: #selector(Coordinator.began(_:)), for: .editingDidBegin)") && components.contains("focus?.wrappedValue = true") && components.contains("focus?.wrappedValue = false"))
    }

    @Test(.enabled(if: EmeraldPearlWiringTests.appSources != nil)) func chipAndCheckActionsAreAcceptedAsPlainClosuresSoStoredNonSendableActionsCompile() throws {
        let file = try Self.source("EmeraldPearl.swift")
        #expect(file.contains("init(title: String, selected: Bool, wraps: Bool = false, action: @escaping () -> Void)") && file.contains("init(isDone: Bool, label: String, action: @escaping () -> Void)"))
        #expect(file.contains("Button { action() } label: {") && !file.contains("let action: @MainActor () -> Void"))
    }

    @Test(.enabled(if: EmeraldPearlWiringTests.appSources != nil)) func theSearchFieldOffersAnOptInClearButtonWithItsOwnIdentifierAndLabel() throws {
        let file = try Self.source("EmeraldPearl.swift")
        let search = Self.section(of: file, from: "struct EPSearchField: View {", to: "struct EPCheck: View {")
        #expect(search.contains("var clearIdentifier: String? = nil") && search.contains("var clearLabel = \"Clear search\"") && search.contains("if let clearIdentifier, !text.isEmpty {") && search.contains("Button { text = \"\" } label: {"))
        #expect(search.contains(".frame(width: 44, height: 44)") && search.contains(".accessibilityLabel(clearLabel)") && search.contains(".accessibilityIdentifier(clearIdentifier)") && search.contains(".accessibilityIdentifier(identifier ?? \"\")"))
    }

    @Test(.enabled(if: EmeraldPearlWiringTests.appSources != nil)) func theHeaderIsAFlatHeaderMintWithInkTextAWhiteTrackAndNoGradientOrWhiteTint() throws {
        let file = try Self.source("EmeraldPearl.swift")
        #expect(file.contains("static let hero = headerMint") && file.contains("static let headerMint = Color(hex: EmeraldPearl.headerMint)") && file.contains("static let tintMint = Color(hex: EmeraldPearl.tintMint)") && file.contains("static let hairline = Color(hex: EmeraldPearl.hairline)") && file.contains("static let sage = Color(hex: EmeraldPearl.sage)"))
        for forbidden in ["LinearGradient", "heroStops", "heroAngleDegrees", "EP.deep", "EP.lime", "EP.pearl", ".tint(.white)", "searchFill", "softWhiteOnGreen"] { #expect(!file.contains(forbidden), "\(forbidden)") }
        let screen = Self.section(of: file, from: "struct EPScreen<", to: "private struct EPTitle: ViewModifier {")
        #expect(screen.contains(".tint(EP.ink)") && screen.contains(".background(EP.hero)") && screen.contains(".overlay(alignment: .bottom) { Rectangle().fill(EP.hairline)"))
        let segmented = Self.section(of: file, from: "struct EPSegmented<Value: Hashable>: View {", to: "struct EPSegmentStyle: ButtonStyle {")
        #expect(segmented.contains("RoundedRectangle(cornerRadius: EmeraldPearl.Geometry.segmentRadius, style: .continuous).fill(EP.white)"))
        let search = Self.section(of: file, from: "struct EPSearchField: View {", to: "struct EPCheck: View {")
        #expect(search.contains(".background(shape.fill(EP.white))") && search.contains(".overlay(shape.strokeBorder(border ?? EP.sage, lineWidth: EmeraldPearl.Geometry.hairline))"))
        let prefix = Self.section(of: file, from: "struct EPFieldPrefix: View {", to: "struct EPField: View {")
        #expect(prefix.contains("Rectangle().fill(EP.hairline).frame(width: EmeraldPearl.Geometry.hairline)") && !prefix.contains("fieldBoundary"), "the prefix divider is decorative, so it is a Hairline and not a functional boundary")
        let pinned = Self.section(of: file, from: "private struct EPPinnedBar: ViewModifier {", to: "private struct EPComposerBar: ViewModifier {")
        #expect(pinned.contains("EP.tintMint"))
        let tabs = String(file[file.range(of: "struct EPTabBar: View {")!.lowerBound...])
        #expect(tabs.contains("EP.red") && tabs.contains("EP.white") && !tabs.contains("EP.deep"))
    }

    @Test func theSingleActionPrimitiveHidesForZeroGoesDirectForOneAndMenusForTwoOrMore() {
        #expect(EPActionMode.of(count: 0) == .hidden && EPActionMode.of(count: -1) == .hidden)
        #expect(EPActionMode.of(count: 1) == .direct)
        #expect(EPActionMode.of(count: 2) == .menu && EPActionMode.of(count: 5) == .menu)
    }

    @Test(.enabled(if: EmeraldPearlWiringTests.appSources != nil)) func theSharedRowIconSlotSingleActionAndCardPrimitivesAreWiredToTheGeometryAndRoles() throws {
        let file = try Self.source("EPControls.swift")
        #expect(!file.isEmpty)
        let slot = Self.section(of: file, from: "struct EPIconSlot: View {", to: "struct EPRowLabel<Trailing: View>: View {")
        #expect(slot.contains("var tint: Color = EP.green") && slot.contains(".foregroundStyle(tint)") && slot.contains(".background(Circle().fill(EP.tintMint))") && slot.contains("EmeraldPearl.Geometry.iconGlyphFraction") && slot.contains("EmeraldPearl.Geometry.plainIconSize") && slot.contains(".accessibilityHidden(true)"))
        let row = Self.section(of: file, from: "struct EPRowLabel<Trailing: View>: View {", to: "struct EPNavRow: View {")
        #expect(row.contains(".frame(minHeight: minHeight, alignment: .leading)") && row.contains("var minHeight = EmeraldPearl.Geometry.rowHeight") && row.contains("var emphasis = false") && row.contains(".font(emphasis ? .subheadline.weight(.semibold) : .body)") && row.contains("EmeraldPearl.Geometry.avatarColumnGap") && row.contains("EP.text(role, on: .white)") && row.contains("@ViewBuilder var trailing: Trailing"))
        let card = Self.section(of: file, from: "struct EPGroupedCard<Content: View>: View {", to: "struct EPActionItem: Identifiable {")
        #expect(card.contains("EmeraldPearl.Geometry.cardRadius") && card.contains(".fill(EP.white)") && card.contains(".strokeBorder(EP.hairline, lineWidth: EmeraldPearl.Geometry.hairline)"))
        let single = String(file[file.range(of: "struct EPSingleAction: View {")!.lowerBound...])
        #expect(single.contains("switch EPActionMode.of(count: items.count) {") && single.contains("case .hidden:\n            EmptyView()") && single.contains(".accessibilityIdentifier(directIdentifier ?? identifier)") && single.contains(".accessibilityIdentifier(identifier)") && single.contains(".accessibilityLabel(label)"))
        #expect(single.contains("EmeraldPearl.Geometry.actionTarget") && single.contains("Circle().fill(EP.white)") && single.contains(".foregroundStyle(framed ? EP.green : EP.text(.primary, on: .green))"))
        for forbidden in ["Color.accentColor", ".tint(.white)", "EP.pearl", "EP.deep", "EP.lime"] { #expect(!file.contains(forbidden), "\(forbidden)") }
    }

    @Test(.enabled(if: EmeraldPearlWiringTests.appSources != nil)) func prominentButtonsAreWhiteOnGreenExceptDestructive() throws {
        let file = try Self.source("EmeraldPearl.swift")
        #expect(file.contains("struct EPProminent: ButtonStyle {"))
        let shadow = Self.section(of: file, from: "struct EPProminent: ButtonStyle {", to: "struct EPChipLook: ViewModifier {")
        #expect(shadow.contains("configuration.role == .destructive ? .destructive : .primary"))
        #expect(shadow.contains("fillsWidth: false"))
        var offenders: [String] = []
        let root = try #require(Self.appSources)
        for name in (try? FileManager.default.contentsOfDirectory(atPath: root.path)) ?? [] where name.hasSuffix(".swift") {
            let lines = try Self.source(name).components(separatedBy: "\n")
            for (index, line) in lines.enumerated() where line.contains(".buttonStyle(.borderedProminent)") {
                let span = lines[max(0, index - 14)..<index]
                if !span.contains(where: { $0.contains("Button(role: .destructive)") }) { offenders.append("\(name):\(index + 1)") }
            }
        }
        #expect(offenders.isEmpty, "green prominent outside EP: \(offenders.joined(separator: ", "))")
    }
}
