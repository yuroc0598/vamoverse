import Foundation
import Testing
@testable import VamoKit

struct PasswordPageWiringTests {
    private static let appSources: URL? = {
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { directory.deleteLastPathComponent() }
        let candidate = directory.appendingPathComponent("Vamoverse", isDirectory: true)
        return FileManager.default.fileExists(atPath: candidate.appendingPathComponent("SettingsScreens.swift").path) ? candidate : nil
    }()

    private static func source(_ name: String) -> String {
        guard let root = appSources else { return "" }
        return (try? String(contentsOf: root.appendingPathComponent(name), encoding: .utf8)) ?? ""
    }

    private static func section(of text: String, from start: String, to end: String) -> String {
        guard let from = text.range(of: start), let to = text.range(of: end, range: from.upperBound..<text.endIndex) else { return "" }
        return String(text[from.lowerBound..<to.lowerBound])
    }

    @Test(.enabled(if: PasswordPageWiringTests.appSources != nil)) func theDedicatedPageHasCurrentWhereApplicableNewConfirmAndAnExplicitSubmit() {
        let screen = Self.section(of: Self.source("SettingsScreens.swift"), from: "struct ChangePasswordScreen: View {", to: "private struct DeleteAccountSection: View {")
        #expect(!screen.isEmpty)
        #expect(screen.contains("if hasPassword {\n                    KeypadField(label: \"Current password\"") && screen.contains("identifier: \"password.current\""))
        #expect(screen.contains("identifier: \"password.new\"") && screen.contains("KeypadField(label: \"Confirm new password\"") && screen.contains("identifier: \"password.confirm\""))
        #expect(screen.contains("Button(busy ? \"Saving…\" : \"Change password\") { Task { await save() } }") && screen.contains("PasswordChange.canSubmit(current: current, new: new, confirm: confirm, hasPassword: hasPassword, busy: busy)"))
        #expect(screen.contains(".navigationTitle(\"Password\")") && screen.contains("Text(\"Change password\")"))
        #expect(!screen.contains("onSubmit") && !screen.contains("onEnd"), "the password is never saved by a keyboard action or on blur")
    }

    @Test(.enabled(if: PasswordPageWiringTests.appSources != nil)) func aFailedValidationSendsNothingAndTheExistingWriteIsTheOnlyRequest() {
        let screen = Self.section(of: Self.source("SettingsScreens.swift"), from: "struct ChangePasswordScreen: View {", to: "private struct DeleteAccountSection: View {")
        let save = Self.section(of: screen, from: "    private func save() async {", to: "\u{7F}")
        let validation = Self.section(of: screen, from: "        if let failure = PasswordChange.failure(", to: "        busy = true")
        #expect(validation.contains("return\n        }") && !validation.contains("session.api"), "validation returns before busy and before any request")
        #expect(screen.components(separatedBy: "session.api.run(").count - 1 == 1)
        #expect(screen.contains("_ = try await session.api.run(.accountSetPassword, PasswordChange.input(current: current, new: new, hasPassword: hasPassword))"))
        #expect(screen.contains("toasts.success(Labels.shared.authCopy(\"passwordChanged\", fallback: \"Password changed\"))\n            dismiss()\n            await session.reload()"), "session behavior is as it was")
        #expect(screen.contains("case .mismatch: error = FieldError(field: \"confirm\", message: PasswordChange.mismatchMessage)"))
        _ = save
    }

    @Test(.enabled(if: PasswordPageWiringTests.appSources != nil)) func theSettingsAccountSectionOpensItThroughTheExistingRouteBeforePrivacy() {
        let me = Self.source("MeScreen.swift")
        let account = Self.section(of: me, from: "            Section(header: SettingsHeading(title: \"Account\")) {", to: "            Section(header: SettingsHeading(title: \"General\")) {")
        #expect(account.contains("ForEach(settings.account) { entry in SettingsLink(entry: entry) }\n                if let addChild = settings.addChild, session.account?.adultConfirmed == true { SettingsLink(entry: addChild) }\n                NavigationLink(value: AppLink.accountSecurity) { EPRowLabel(title: \"Password\", symbol: HubSymbol.password) }\n                    .accessibilityIdentifier(\"me.password\")\n                    .epRow()\n                NavigationLink(value: AppLink.accountPrivacy) { EPRowLabel(title: \"Privacy\", symbol: HubSymbol.privacy) }\n                    .accessibilityIdentifier(\"me.privacy\")"))
        let navigator = Self.source("Navigator.swift")
        #expect(navigator.contains("case .accountSecurity: ChangePasswordScreen()"))
    }

    @Test(.enabled(if: PasswordPageWiringTests.appSources != nil)) func theProfilePageNoLongerOffersTheInterimChangePasswordRow() {
        let settings = Self.source("SettingsScreens.swift")
        let profile = Self.section(of: settings, from: "struct ProfileScreen: View {", to: "struct ChangePasswordScreen: View {")
        #expect(!profile.isEmpty && !profile.contains("ChangePasswordScreen()") && !profile.contains("account.changePassword") && !profile.contains("Change password"))
        #expect(settings.components(separatedBy: "ChangePasswordScreen()").count - 1 == 0)
    }

    @Test(.enabled(if: PasswordPageWiringTests.appSources != nil)) func theSignedOutAndResetFlowsDoNotUseThePasswordChangeHelper() {
        for name in ["SignInView.swift", "SessionStore.swift", "VamoverseApp.swift"] { #expect(!Self.source(name).contains("PasswordChange"), "\(name)") }
        let setPassword = Self.section(of: Self.source("SignInView.swift"), from: "struct SetPasswordScreen: View {", to: "struct DifferentNumberButton: View {")
        #expect(setPassword.contains("CodeFlowGateway.finishReset(session.api, password: password)"))
    }
}
