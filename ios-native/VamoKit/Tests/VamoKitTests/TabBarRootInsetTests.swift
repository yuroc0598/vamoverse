import Foundation
import Testing
@testable import VamoKit

struct TabBarRootInsetTests {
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

    private static let inset = ".safeAreaInset(edge: .bottom, spacing: 0)"

    @Test(.enabled(if: !TabBarRootInsetTests.source("MainTabs.swift").isEmpty)) func theOneBottomInsetSitsOnEachTabRootAndNotOnTheTabView() {
        let tabs = Self.source("MainTabs.swift")
        #expect(tabs.components(separatedBy: Self.inset).count - 1 == 1)
        let tabView = Self.section(of: tabs, from: "return TabView(selection: $navigator.selected) {", to: ".onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardWillShowNotification))")
        #expect(!tabView.isEmpty && !tabView.contains("safeAreaInset") && !tabView.contains("EPTabBar"))
        let tab = Self.section(of: tabs, from: "private func tab(_ tab: AppTab, @ViewBuilder content: () -> some View) -> some View {", to: "\n}\n")
        #expect(tab.contains("NavigationStack(path: navigator.path(for: tab)) {\n            content()\n                .safeAreaInset(edge: .bottom, spacing: 0) { bottomBar }\n                .toolbar { TopBar(account: account) }"))
        let destination = Self.section(of: tab, from: ".navigationDestination(for: AppLink.self) { link in", to: ".toolbar(.hidden, for: .tabBar)")
        #expect(!destination.isEmpty && !destination.contains("safeAreaInset") && !destination.contains("bottomBar"))
    }

    @Test(.enabled(if: !TabBarRootInsetTests.source("MainTabs.swift").isEmpty)) func theBarKeepsItsKeyboardGuardLabelsBadgesSelectionAndTheNativeBarStaysHidden() {
        let tabs = Self.source("MainTabs.swift")
        let bar = Self.section(of: tabs, from: "@ViewBuilder private var bottomBar: some View {", to: "    private func tab(")
        #expect(bar.contains("if !keyboardVisible {") && bar.contains("EPTabBar(items: AppTab.allCases.map { EPTabBar.Item(tab: $0, label: tabLabel($0), badge: badge($0)) }, selected: navigator.selected) { self.navigator.selected = $0 }"))
        #expect(!bar.contains("return "))
        #expect(tabs.components(separatedBy: ".toolbar(.hidden, for: .tabBar)").count - 1 == 1 && tabs.contains("TabView(selection: $navigator.selected)") && tabs.contains(".tag(tab)"))
        #expect(tabs.contains("UIResponder.keyboardWillShowNotification") && tabs.contains("UIResponder.keyboardWillHideNotification"))
    }

    @Test(.enabled(if: !TabBarRootInsetTests.source("MainTabs.swift").isEmpty)) func noOtherShellFileAddsABottomInsetOrACustomBarUnderPushedScreens() {
        let inbox = Self.source("InboxScreens.swift")
        let navigatorFile = Self.source("Navigator.swift")
        for text in [inbox, navigatorFile] { #expect(!text.contains("EPTabBar") && !text.contains("bottomBar")) }
        #expect(Self.source("MainTabs.swift").components(separatedBy: "EPTabBar(").count - 1 == 1)
    }
}
