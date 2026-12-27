import Foundation
import Testing
@testable import VamoKit

/// Source wiring only: it shows what the Settings Sign out row is wired to do, not how SwiftUI presents the alert; the native UI tests test82 and test82a cover that on a Mac.
struct SettingsSignOutConfirmationTests {
    private static let appSources: URL? = {
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { directory.deleteLastPathComponent() }
        let candidate = directory.appendingPathComponent("Vamoverse", isDirectory: true)
        return FileManager.default.fileExists(atPath: candidate.appendingPathComponent("MeLook.swift").path) ? candidate : nil
    }()

    private static func source(_ name: String) -> String {
        guard let root = appSources else { return "" }
        return (try? String(contentsOf: root.appendingPathComponent(name), encoding: .utf8)) ?? ""
    }

    private static func count(of token: String, in text: String) -> Int { text.components(separatedBy: token).count - 1 }

    private static func signOutBranch() -> String {
        let me = source("MeScreen.swift")
        guard let row = me.range(of: "private struct MeRow"), let end = me.range(of: "extension FindVisibility") else { return "" }
        let body = String(me[row.lowerBound..<end.lowerBound])
        guard let start = body.range(of: "if row.action == \"signOut\" {"), let stop = body.range(of: "} else if row.action == \"share\"") else { return "" }
        return String(body[start.lowerBound..<stop.lowerBound])
    }

    @Test(.enabled(if: SettingsSignOutConfirmationTests.appSources != nil)) func theSignOutRowOnlyOpensTheConfirmationAndKeepsItsLabelAndIdentifier() {
        let branch = Self.signOutBranch()
        #expect(!branch.isEmpty)
        #expect(branch.contains("Button(role: .destructive) { confirmingSignOut = true } label: {"))
        #expect(branch.contains("Text(row.title).foregroundStyle(SagePaint.destructive).frame(maxWidth: .infinity, minHeight: 44, alignment: centered ? .center : .leading)"))
        #expect(branch.contains(".accessibilityIdentifier(\"settings.signOut\")"))
        #expect(Self.source("MeScreen.swift").contains("@State private var confirmingSignOut = false"))
    }

    @Test(.enabled(if: SettingsSignOutConfirmationTests.appSources != nil)) func theAlertHasTheExactCopyExposesCancelAndSignsOutOnlyFromTheDestructiveButtonOnce() {
        let branch = Self.signOutBranch()
        #expect(branch.contains(".alert(\"Sign out?\", isPresented: $confirmingSignOut) {"))
        #expect(branch.contains("Button(\"Cancel\", role: .cancel) {}"))
        #expect(branch.contains("Button(\"Sign out\", role: .destructive) { session.signOut() }"))
        #expect(branch.contains("} message: {\n                Text(\"End this session on this device.\")\n            }"))
        #expect(Self.count(of: "session.signOut()", in: branch) == 1)
        #expect(Self.count(of: ".alert(", in: branch) == 1 && Self.count(of: "Button(", in: branch) == 3)
        #expect(Self.count(of: "Button(\"Cancel\"", in: branch) == 1 && Self.count(of: "Button(\"Sign out\"", in: branch) == 1)
        #expect(Self.count(of: "confirmingSignOut", in: Self.source("MeScreen.swift")) == 3)
        #expect(Self.count(of: "Text(\"", in: branch) == 1)
    }

    @Test(.enabled(if: SettingsSignOutConfirmationTests.appSources != nil)) func theAnchoredDialogAndAnyCustomSheetOrDismissHandlerAreGoneFromTheSignOutBranch() {
        let branch = Self.signOutBranch()
        #expect(!branch.isEmpty)
        for token in ["confirmationDialog", "titleVisibility", "actionSheet", "ActionSheet", ".sheet(", ".popover(", "fullScreenCover", "interactiveDismissDisabled", "onDismiss", "onChange", ".task", "navigator.", "dismiss()", "NavigationLink", "openURL"] {
            #expect(!branch.contains(token), "\(token)")
        }
        #expect(!branch.contains("Button(\"Cancel\", role: .cancel) { session"))
        #expect(!branch.contains("role: .cancel) { confirmingSignOut"))
        #expect(!Self.source("MeScreen.swift").contains(".confirmationDialog(\"Sign out?\""))
    }

    @Test(.enabled(if: SettingsSignOutConfirmationTests.appSources != nil)) func theOnlyConfirmationDialogsLeftInMeScreenBelongToTheOtherRowsAndTheSignOutRowIsNoneOfThem() {
        let me = Self.source("MeScreen.swift")
        #expect(Self.count(of: ".confirmationDialog(", in: me) == 0)
        #expect(me.contains(".sheet(isPresented: $choosing) {"))
        #expect(me.contains(".alert(\"Sign out?\", isPresented: $askingSignOut)") && me.contains(".alert(\"Sign out?\", isPresented: $confirmingSignOut)"))
    }

    @Test(.enabled(if: SettingsSignOutConfirmationTests.appSources != nil)) func theSessionSignOutPathAndTheOtherEntriesAreUntouched() {
        let store = Self.source("SessionStore.swift")
        #expect(store.contains("    func signOut() {\n        signInGeneration += 1\n        let generation = signInGeneration"))
        #expect(!store.contains("func signOut() async") && !store.contains("confirmingSignOut"))
        #expect(Self.source("Components.swift").contains("Button(role: .destructive) { session.signOut() } label: { Text(\"Sign out\").foregroundStyle(SagePaint.destructive) }"))
        #expect(Self.source("SettingsScreens.swift").contains("            session.signOut()\n"))
        #expect(Self.source("VamoverseApp.swift").contains("{ session.signOut() }"))
        let me = Self.source("MeScreen.swift")
        #expect(me.contains("if let signOut = settings.signOut { rows.append(AnyView(SvgSignOutRow(row: signOut))) }") && me.contains("if let delete = settings.delete { rows.append(AnyView(MeRow(row: delete))) }"))
        #expect(me.contains("Button(role: .destructive) { navigator.open(AppLink.parse(path), isProvider: session.account?.isProvider ?? false) } label: {"))
    }
}
