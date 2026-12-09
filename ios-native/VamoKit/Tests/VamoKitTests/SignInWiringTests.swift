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

    @Test(.enabled(if: SignInWiringTests.appSources != nil)) func thePageUsesTheExistingPasswordCommandAndTheGatewayOnlyForTheReviewedCodeCommands() {
        let view = Self.source("SignInView.swift")
        let page = Self.section(of: view, from: "private struct SignInPage: View {", to: "struct SetPasswordScreen: View {")
        #expect(!page.isEmpty)
        #expect(page.components(separatedBy: ".authSignIn").count - 1 == 1 && page.contains("AuthSignInInput(phone: ticket.phone, password: password)"))
        for legacy in [".authStart", ".authSendCode", ".authVerifyCode", ".accountSetPassword", "authRequestCode", "authVerifyPhoneCode", ".authCompleteReset"] { #expect(!page.contains(legacy), "\(legacy)") }
        #expect(page.components(separatedBy: "session.api.run(").count - 1 == 1)
        #expect(page.contains("CodeFlowGateway.send(session.api, phone: ticket.phone, intent: ticket.intent)") && page.contains("CodeFlowGateway.verify(session.api, phone: ticket.phone, code: code, intent: ticket.intent)"))
        #expect(page.contains("CodeFlowGateway.complete(session.api, token: token,") && page.components(separatedBy: "CodeFlowGateway.").count - 1 == 3)
        #expect(!view.contains("enum CodeFlowGateway"))
    }

    @Test(.enabled(if: SignInWiringTests.appSources != nil)) func theLoginPageHasTheApprovedControlsAndTheCodeActionIsASeparateIntent() {
        let view = Self.source("SignInView.swift")
        let phone = Self.section(of: view, from: "    private var phoneStep: some View {", to: "    private func codeStep(")
        for token in ["PasswordField(label: SignInCopy.passwordLabel, identifier: \"signin.password\", contentType: .password", "Button(SignInCopy.forgot) { switchTo(.reset) }", "OutlineButton(title: SignInCopy.textCode, id: \"signin.textCode\") { switchTo(.code) }", "PrimaryButton(title: SignInCopy.signIn, id: \"signin.submit\", disabled: !flow.canLogin(passwordFilled: !password.isEmpty))", "PrimaryButton(title: SignInCopy.sendCode, id: \"signin.continue\", disabled: !flow.canSend)", "Text(SignInCopy.or)"] {
            #expect(phone.contains(token), "\(token)")
        }
        #expect(view.contains("contentType: flow.intent == .login ? .username : .telephoneNumber") && view.contains("EPFieldPrefix(text: \"+1\")") && view.contains("format: formatPhone"))
        #expect(!view.contains("darkPrimary") && !view.contains("0x111827"), "the auth colors come from the shared Emerald & Pearl foundation, not a local palette")
        let footer = Self.section(of: view, from: "    private var footer: some View {", to: "    private func switchTo(")
        #expect(footer.contains("SignInCopy.newHere") && footer.contains("switchTo(.signUp)") && footer.contains("SignInCopy.haveAccount") && footer.contains("switchTo(.login)"))
    }

    @Test(.enabled(if: SignInWiringTests.appSources != nil)) func theCodeStepNeverSubmitsOnItsOwnAndCarriesTheAutofillInput() {
        let view = Self.source("SignInView.swift")
        let page = Self.section(of: view, from: "private struct SignInPage: View {", to: "struct SetPasswordScreen: View {")
        let code = Self.section(of: page, from: "    private func codeStep(", to: "    private var detailsStep: some View {")
        #expect(code.contains("PrimaryButton(title: SignInCopy.verify, id: \"signin.verify\", disabled: !flow.canVerify) { await verify() }"))
        #expect(!page.contains("onChange(of: flow.code") && !page.contains(".onChange(of: code"), "no auto-submit on six digits")
        #expect(code.contains("Button { flow.editNumber() }") && code.contains("SignInCopy.resendIn(wait)"))
        #expect(!code.contains("signin.sentTo"), "the sent-to line is the hero subtitle, not part of the sheet")
        let hero = Self.section(of: page, from: "    private var subtitle: String? {", to: "    private var feedback: some View {")
        #expect(hero.contains("SignInCopy.sentTo(SignInCopy.destination(sent))") && hero.contains(".accessibilityIdentifier(\"signin.sentTo\")"))
        let boxes = Self.section(of: view, from: "private struct CodeBoxes: View {", to: "private struct SignInPage: View {")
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

    @Test(.enabled(if: SignInWiringTests.appSources != nil)) func theResetFinishesSignedInWithTheFreshSessionOnTheNormalPostSignInPath() {
        let view = Self.source("SignInView.swift")
        let screen = Self.section(of: view, from: "struct SetPasswordScreen: View {", to: "struct DifferentNumberButton: View {")
        #expect(screen.contains("resetting ? SignInCopy.newPasswordTitle") && screen.contains("resetting ? SignInCopy.setNewPassword") && screen.contains("guard password.count >= 8 else") && screen.contains("DifferentNumberButton()"))
        #expect(screen.components(separatedBy: "if !resetting {").count - 1 == 3, "the reset step hides the phone row, the Face ID copy and the different-number row")
        #expect(screen.contains("switch await CodeFlowGateway.finishReset(session.api, password: password) {"))
        #expect(screen.contains("case .fresh(let fresh):\n                guard generation == session.signInGeneration else { return }\n                password = \"\"\n                await session.signedIn(fresh)"))
        #expect(!screen.contains("signedIn(fresh, resetting"), "the fresh session is an ordinary session, not another reset")
        #expect(screen.contains("case .unconfirmed:\n                guard generation == session.signInGeneration else { return }\n                session.settleSignedOut(notice: SignInCopy.resetUnconfirmed, phone: lapsedPhone)"))
        #expect(!screen.contains("phase == .signedOut") && !screen.contains("|| session.phase"), "a late answer never overwrites a newer sign-in flow")
        #expect(screen.contains("_ = try await session.api.run(.accountSetPassword, SetPasswordInput(password: password))\n            await session.passwordSaved()"), "the legacy signed-in setPassword stays as it was")
        let store = Self.source("SessionStore.swift")
        let signedIn = Self.section(of: store, from: "    func signedIn(_ result: AuthSignedIn, resetting: Bool = false) async {", to: "    func devSignIn(")
        #expect(signedIn.contains("tokens.save(result.session)") && signedIn.contains("retainedPhone = nil") && signedIn.contains("await reload()"))
        #expect(signedIn.contains("if case .signedIn = phase { phase = .loading }"), "the restricted account is dropped before the fresh reload")
        #expect(signedIn.range(of: "phase = .loading")!.lowerBound < signedIn.range(of: "tokens.save(result.session)")!.lowerBound)
        #expect(signedIn.range(of: "tokens.save(result.session)")!.lowerBound < signedIn.range(of: "await reload()")!.lowerBound)
        let after = Self.section(of: store, from: "    private func afterSignIn() async {", to: "    func refreshUnread()")
        #expect(after.contains("await registerPendingDevice()"), "push is registered again after a fresh sign-in")
        let signOut = Self.section(of: store, from: "    func signOut() {", to: "        PhotoCache.shared.clear()")
        #expect(signOut.contains("retainedPhone = nil"))
        let app = Self.source("VamoverseApp.swift")
        #expect(app.contains("case .signedIn(let account) where account.next == \"setPassword\" || session.choosingPassword:\n                SetPasswordScreen(account: account)"))
    }

    @Test(.enabled(if: SignInWiringTests.appSources != nil)) func theSignedOutNoticeTermsAndTheDevServerLineAreKept() {
        let view = Self.source("SignInView.swift")
        let outer = Self.section(of: view, from: "struct SignInView: View {", to: "private func auth(")
        #expect(outer.contains("SignInPage(phone: session.retainedPhone.map(formatPhone) ?? \"\")") && outer.contains("appending(path: \"terms\")") && outer.contains("appending(path: \"privacy\")") && outer.contains("AppConfig.usesDevSignIn"))
        #expect(!outer.contains("PhoneSignInForm"))
        let page = Self.section(of: view, from: "private struct SignInPage: View {", to: "struct SetPasswordScreen: View {")
        #expect(page.contains("session.signedOutNotice") && page.contains("signin.notice\")") && page.contains("BrandMark()"), "the signed-out notice and the brand now live in the Emerald hero / white sheet")
        #expect(page.contains("onChange(of: session.retainedPhone.map(formatPhone) ?? \"\", initial: true)") && page.contains("if flow.phone.isEmpty, !phone.isEmpty { flow.setPhone(phone) }"), "a late retained-phone prefill seeds flow state (typed text wins)")
        #expect(page.contains("private func switchTo(_ intent: SignInFlow.Intent)") && page.contains("flow.go(intent)"), "every nav button lands its flow transition")
        #expect(outer.contains("ScrollViewReader") && outer.contains(".id(\"signin.bottom\")") && outer.contains("keyboardWillShowNotification") && outer.contains("reader.scrollTo(\"signin.bottom\", anchor: .bottom)"), "the keyboard scrolls the primary into view")
        #expect(!page.contains(".padding(.top, -16)") && page.contains("Button(SignInCopy.forgot) { switchTo(.reset) }"), "Forgot keeps its 44pt row on the natural stack gap so it can never overlap the eye")
    }

    @Test(.enabled(if: SignInWiringTests.appSources != nil)) func theAuthScreensUseTheSharedEmeraldPearlHeroAndSheetAndNeverSetTheirOwnPaletteOrScheme() {
        let view = Self.source("SignInView.swift")
        let page = Self.section(of: view, from: "private struct SignInPage: View {", to: "struct SetPasswordScreen: View {")
        #expect(page.contains("EPHero {") && page.contains("EPHeader(title: title, size: .auth)") && page.contains("EPSheet {") && page.contains(".epSheetPadding()"))
        let controls = Self.section(of: view, from: "private struct PrimaryButton: View {", to: "private struct PasswordField: View {")
        #expect(controls.contains(".buttonStyle(EPButtonStyle(role: .primary))") && controls.contains(".buttonStyle(EPButtonStyle(role: .outlined))") && !controls.contains("role: .secondary"))
        #expect(page.contains("EPHeader(title: title, size: .auth)"))
        let box = Self.section(of: view, from: "private struct AuthFieldBox<Content: View>: View {", to: "private struct PrimaryButton: View {")
        #expect(box.contains("EPFieldBox(size: .auth, focused: focused) {") && !box.contains("strokeBorder") && !box.contains("RoundedRectangle"), "the 52pt Pearl field with the solid Mint rim is the shared EPFieldBox")
        for forbidden in ["preferredColorScheme", "colorScheme", "Color(hex:", "Color.accentColor", ".foregroundStyle(.red)", ".quaternary"] { #expect(!view.contains(forbidden), "\(forbidden)") }
        #expect(view.contains(".epNavigationBar()") && view.contains("EPHairline()"))
        let page2 = Self.section(of: view, from: "private struct SignInPage: View {", to: "struct SetPasswordScreen: View {")
        let password = Self.section(of: view, from: "private struct PasswordField: View {", to: "private struct CodeBoxes: View {")
        #expect(password.contains("AuthFieldBox(label: label, focused: focused)") && password.contains("isFocused: $focused") && password.contains("Button { reveal.toggle(); toggles += 1; focused = false }") && password.contains(".id(toggles)") && password.contains("focusOnAppear: focus || toggles > 0"))
        #expect(page2.contains("AuthFieldBox(label: SignInCopy.phoneLabel, focused: phoneFocused)") && page2.contains("isFocused: $phoneFocused") && page2.contains(".id(flow.focusToken)"))
        #expect(page2.contains("AuthFieldBox(label: SignInCopy.nameLabel, focused: nameFocused)") && page2.contains("isFocused: $nameFocused") && page2.contains("phoneFocused = false\n            nameFocused = false"))
        let boxes = Self.section(of: view, from: "private struct CodeBoxes: View {", to: "private struct SignInPage: View {")
        #expect(!boxes.contains("isFocused") && !boxes.contains("EPFieldBox"), "the code cells and the operative code input are unchanged")
        let screen = Self.section(of: view, from: "struct SetPasswordScreen: View {", to: "struct DifferentNumberButton: View {")
        #expect(screen.contains("EPScreen(title: resetting ? SignInCopy.newPasswordTitle : auth(\"setPasswordTitle\", \"Choose a password\"))") && screen.contains("PrimaryButton(title: busy ? auth(\"working\", \"Please wait…\") : (resetting ? SignInCopy.setNewPassword : auth(\"savePassword\", \"Save password\")),"))
        #expect(screen.contains("AuthFieldBox(label: auth(\"phoneLabel\", \"Mobile number\"))") && screen.contains("PasswordField(label: auth(\"newPasswordLabel\", \"Password\"), identifier: \"password.new\", contentType: .newPassword, text: $password,"), "Set password uses the shared 52pt auth field and eye toggle, not grouped Form rows")
        #expect(!screen.contains("Form {") && screen.contains("ScrollView {") && screen.contains(".epSheetPadding()") && screen.contains("Text(error).font(.footnote).epText(.primary)"), "the approved r6 auth error is Ink on the white sheet")
        for id in ["password.new", "password.error", "password.save"] { #expect(screen.contains("\"\(id)\"")) }
        #expect(view.contains("signin.differentNumber"))
    }
}
