import Foundation
import Testing
@testable import VamoKit

struct SignInWiringTests {
    private static let appSources: URL? = {
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { directory.deleteLastPathComponent() }
        let candidate = directory.appendingPathComponent("Vamoverse", isDirectory: true)
        return FileManager.default.fileExists(atPath: candidate.appendingPathComponent("SignInView.swift").path) ? candidate : nil
    }()

    private static func source(_ name: String) -> String {
        guard let root = appSources else { return "" }
        return (try? String(contentsOf: root.appendingPathComponent(name), encoding: .utf8)) ?? ""
    }

    private static func section(of text: String, from start: String, to end: String) -> String {
        guard let from = text.range(of: start), let to = text.range(of: end, range: from.upperBound..<text.endIndex) else { return "" }
        return String(text[from.lowerBound..<to.lowerBound])
    }

    @Test(.enabled(if: SignInWiringTests.appSources != nil)) func thePageUsesOnlyTheExistingPasswordCommandAndTheOneGatewayForCodeFlows() {
        let view = Self.source("SignInView.swift")
        let page = Self.section(of: view, from: "private struct SignInPage: View {", to: "struct SetPasswordScreen: View {")
        #expect(!page.isEmpty)
        #expect(page.components(separatedBy: ".authSignIn").count - 1 == 1 && page.contains("AuthSignInInput(phone: ticket.phone, password: password)"))
        for legacy in [".authStart", ".authSendCode", ".authVerifyCode", ".accountSetPassword", "authRequestCode", "authVerifyPhoneCode"] { #expect(!page.contains(legacy), "\(legacy)") }
        #expect(page.components(separatedBy: "CodeFlowGateway.").count - 1 == 3)
        let gateway = Self.section(of: view, from: "enum CodeFlowGateway {", to: "private struct SignInPage: View {")
        #expect(!gateway.contains("session.api") && !gateway.contains(".run("), "the unreviewed code wires are not connected")
        #expect(gateway.components(separatedBy: "throw unwired").count - 1 == 3)
    }

    @Test(.enabled(if: SignInWiringTests.appSources != nil)) func theLoginPageHasTheApprovedControlsAndTheCodeActionIsASeparateIntent() {
        let view = Self.source("SignInView.swift")
        let phone = Self.section(of: view, from: "    private var phoneStep: some View {", to: "    private func codeStep(")
        for token in ["PasswordField(label: SignInCopy.passwordLabel, identifier: \"signin.password\", contentType: .password", "Button(SignInCopy.forgot) { switchTo(.reset) }", "OutlineButton(title: SignInCopy.textCode, id: \"signin.textCode\") { switchTo(.code) }", "PrimaryButton(title: SignInCopy.signIn, id: \"signin.submit\", disabled: !flow.canLogin(passwordFilled: !password.isEmpty))", "PrimaryButton(title: SignInCopy.sendCode, id: \"signin.continue\", disabled: !flow.canSend)", "Text(SignInCopy.or)"] {
            #expect(phone.contains(token), "\(token)")
        }
        #expect(view.contains("contentType: flow.intent == .login ? .username : .telephoneNumber") && view.contains("Text(\"+1\")") && view.contains("format: formatPhone"))
        #expect(view.contains("private let darkPrimary = Color(hex: 0x111827)"))
        let footer = Self.section(of: view, from: "    private var footer: some View {", to: "    private func switchTo(")
        #expect(footer.contains("SignInCopy.newHere") && footer.contains("switchTo(.signUp)") && footer.contains("SignInCopy.haveAccount") && footer.contains("switchTo(.login)"))
    }

    @Test(.enabled(if: SignInWiringTests.appSources != nil)) func theCodeStepNeverSubmitsOnItsOwnAndCarriesTheAutofillInput() {
        let view = Self.source("SignInView.swift")
        let page = Self.section(of: view, from: "private struct SignInPage: View {", to: "struct SetPasswordScreen: View {")
        let code = Self.section(of: page, from: "    private func codeStep(", to: "    private var detailsStep: some View {")
        #expect(code.contains("PrimaryButton(title: SignInCopy.verify, id: \"signin.verify\", disabled: !flow.canVerify) { await verify() }"))
        #expect(!page.contains("onChange(of: flow.code") && !page.contains(".onChange(of: code"), "no auto-submit on six digits")
        #expect(code.contains("SignInCopy.sentTo(SignInCopy.destination(sent))") && code.contains("Button { flow.editNumber() }") && code.contains("SignInCopy.resendIn(wait)"))
        let boxes = Self.section(of: view, from: "private struct CodeBoxes: View {", to: "enum CodeFlowGateway {")
        #expect(boxes.contains("keyboard: .numberPad, contentType: .oneTimeCode") && boxes.contains("format: SignInFlow.normalizeCode") && boxes.contains(".accessibilityHidden(true)"))
    }

    @Test(.enabled(if: SignInWiringTests.appSources != nil)) func everySessionEffectIsBoundToTheSignedOutGenerationAndNothingAutoRetries() {
        let view = Self.source("SignInView.swift")
        let page = Self.section(of: view, from: "private struct SignInPage: View {", to: "struct SetPasswordScreen: View {")
        #expect(page.components(separatedBy: "let generation = session.signInGeneration").count - 1 == 3)
        #expect(page.contains("private func applies(_ generation: Int) -> Bool { generation == session.signInGeneration && session.phase == .signedOut }"))
        #expect(page.components(separatedBy: "await session.signedIn(").count - 1 == 3 && page.components(separatedBy: ", applies(generation) else { return }").count - 1 == 3)
        #expect(page.contains("await session.signedIn(signedIn, resetting: resetting)"))
        #expect(!page.contains("Task.sleep") && !page.contains("while ") && !page.contains(".task {") && !page.contains(".onAppear"))
    }

    @Test(.enabled(if: SignInWiringTests.appSources != nil)) func theResetFinishesOnTheExistingNewPasswordScreenAndSetPasswordStaysTheOnlyWriter() {
        let view = Self.source("SignInView.swift")
        let screen = Self.section(of: view, from: "struct SetPasswordScreen: View {", to: "struct DifferentNumberButton: View {")
        #expect(screen.contains("resetting ? SignInCopy.newPasswordTitle") && screen.contains("resetting ? SignInCopy.setNewPassword"))
        #expect(screen.contains("try await session.api.run(.accountSetPassword, SetPasswordInput(password: password))") && screen.contains("await session.passwordSaved()"))
        #expect(screen.contains("guard password.count >= 8 else") && screen.contains("DifferentNumberButton()"))
        let app = Self.source("VamoverseApp.swift")
        #expect(app.contains("case .signedIn(let account) where account.next == \"setPassword\" || session.choosingPassword:\n                SetPasswordScreen(account: account)"))
    }

    @Test(.enabled(if: SignInWiringTests.appSources != nil)) func theSignedOutNoticeTermsAndTheDevServerLineAreKept() {
        let view = Self.source("SignInView.swift")
        let outer = Self.section(of: view, from: "struct SignInView: View {", to: "private func auth(")
        #expect(outer.contains("session.signedOutNotice") && outer.contains("signin.notice") && outer.contains("SignInPage()") && outer.contains("appending(path: \"terms\")") && outer.contains("appending(path: \"privacy\")") && outer.contains("AppConfig.usesDevSignIn"))
        #expect(outer.contains("BrandMark()") && !outer.contains("PhoneSignInForm"))
    }
}
