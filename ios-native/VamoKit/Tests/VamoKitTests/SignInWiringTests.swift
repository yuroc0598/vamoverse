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
        #expect(page.components(separatedBy: ".signIn").count - 1 == 1 && page.contains("AuthSignInInput(phone: ticket.phone, password: password)"))
        for legacy in [".authStart", ".authSendCode", ".authVerifyCode", ".accountSetPassword", "authRequestCode", "authVerifyPhoneCode", ".completePasswordReset"] { #expect(!page.contains(legacy), "\(legacy)") }
        #expect(page.components(separatedBy: "session.api.run(").count - 1 == 1)
        #expect(page.components(separatedBy: ".signIn").count - 1 == 1 && page.contains("AuthSignInInput(phone: ticket.phone, password: password)"))
        for legacy in [".authStart", ".authSendCode", ".authVerifyCode", ".accountSetPassword", "authRequestCode", "authVerifyPhoneCode", ".completePasswordReset"] { #expect(!page.contains(legacy), "\(legacy)") }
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
        #expect(view.contains("contentType: flow.intent == .login ? .username : .telephoneNumber") && view.contains("AuthPrefix()") && !view.contains("EPFieldPrefix") && view.contains("format: formatPhone"), "the +1 prefix is the auth-local 15pt ink unit with a 20pt sage divider")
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
        #expect(hero.contains("SignInCopy.sentTo(SignInCopy.destination(sent))"))
        let authHero = Self.section(of: view, from: "private struct AuthHero: View {", to: "private struct BrandMark: View {")
        #expect(authHero.contains(".accessibilityIdentifier(\"signin.sentTo\")"))
        let boxes = Self.section(of: view, from: "private struct CodeBoxes: View {", to: "private struct SignInPage: View {")
        #expect(boxes.contains("keyboard: .numberPad, contentType: .oneTimeCode") && boxes.contains("format: SignInFlow.normalizeCode") && boxes.contains(".accessibilityHidden(true)") && boxes.contains(".frame(maxWidth: .infinity, maxHeight: .infinity)"), "taps anywhere on the 93 boxes reach the hidden field")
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
        #expect(screen.contains("_ = try await session.api.run(.setPassword, SetPasswordInput(password: password))\n            await session.passwordSaved()"), "the legacy signed-in setPassword stays as it was")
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
        #expect(outer.contains("SignInPage(phone: session.retainedPhone.map(formatPhone) ?? \"\", topInset: 17, minHeight: proxy.size.height + proxy.safeAreaInsets.bottom)") && !outer.contains("appending(path: \"terms\")") && !outer.contains("appending(path: \"privacy\")") && outer.contains("AppConfig.usesDevSignIn"), "no Terms/Privacy row; the lane server line stays")
        #expect(!outer.contains("PhoneSignInForm"))
        let page = Self.section(of: view, from: "private struct SignInPage: View {", to: "struct SetPasswordScreen: View {")
        #expect(page.contains("session.signedOutNotice") && page.contains("signin.notice\")") && page.contains("AuthHero(title: title, subtitle: subtitle, topInset: topInset, tall: isCodeStep)"), "the signed-out notice and the shared auth hero live on the page")
        #expect(page.contains("onChange(of: session.retainedPhone.map(formatPhone) ?? \"\", initial: true)") && page.contains("if flow.phone.isEmpty, !phone.isEmpty { flow.setPhone(phone) }"), "a late retained-phone prefill seeds flow state (typed text wins)")
        #expect(page.contains("private func switchTo(_ intent: SignInFlow.Intent)") && page.contains("flow.go(intent)"), "every nav button lands its flow transition")
        #expect(outer.contains("ScrollViewReader") && outer.contains(".id(\"signin.bottom\")") && outer.contains("keyboardWillShowNotification") && outer.contains("reader.scrollTo(\"signin.bottom\", anchor: .bottom)"), "the keyboard scrolls the primary into view")
        #expect(!page.contains(".padding(.top, -16)") && page.contains("Button(SignInCopy.forgot) { switchTo(.reset) }") && !page.contains(".frame(minHeight: 44)\n                        .accessibilityIdentifier(\"signin.forgot\")"), "Forgot is a natural-height row 10pt under the field")
    }

    @Test(.enabled(if: SignInWiringTests.appSources != nil)) func theAuthScreensUseTheSharedEmeraldPearlHeroAndSheetAndNeverSetTheirOwnPaletteOrScheme() {
        let view = Self.source("SignInView.swift")
        let page = Self.section(of: view, from: "private struct SignInPage: View {", to: "struct SetPasswordScreen: View {")
        #expect(page.contains("AuthHero(title: title, subtitle: subtitle, topInset: topInset, tall: isCodeStep)") && page.contains("EPSheet {") && page.contains(".epSheetPadding()"))
        let authHero = Self.section(of: view, from: "private struct AuthHero: View {", to: "private struct BrandMark: View {")
        #expect(authHero.contains("EPHeader(title: title, size: .auth)"))
        let controls = Self.section(of: view, from: "private struct PrimaryButton: View {", to: "private struct PasswordField: View {")
        #expect(controls.contains(".buttonStyle(EPButtonStyle(role: .primary))") && controls.contains(".buttonStyle(EPButtonStyle(role: .outlined))") && !controls.contains("role: .secondary"))
        #expect(authHero.contains("EPHeader(title: title, size: .auth)"))
        let box = Self.section(of: view, from: "private struct AuthFieldBox<Content: View>: View {", to: "private struct PrimaryButton: View {")
        #expect(box.contains("EPFieldBox(size: .auth, focused: focused) {") && !box.contains("strokeBorder") && !box.contains("RoundedRectangle"), "the 44pt auth field is the shared EPFieldBox")
        for forbidden in ["preferredColorScheme", "colorScheme", "Color(hex:", "Color.accentColor", ".foregroundStyle(.red)", ".quaternary"] { #expect(!view.contains(forbidden), "\(forbidden)") }
        #expect(view.contains(".epNavigationBar()") && view.contains("EPHairline()"))
        let page2 = Self.section(of: view, from: "private struct SignInPage: View {", to: "struct SetPasswordScreen: View {")
        let password = Self.section(of: view, from: "private struct PasswordField: View {", to: "private struct CodeBoxes: View {")
        #expect(password.contains("AuthFieldBox(label: label, focused: focused)") && password.contains("isFocused: $focused") && password.contains("Button { reveal.toggle(); toggles += 1; focused = false }") && password.contains(".id(toggles)") && password.contains("focusOnAppear: focus || toggles > 0"))
        #expect(page2.contains("AuthFieldBox(label: SignInCopy.phoneLabel, focused: phoneFocused, spacing: 10)") && page2.contains("isFocused: $phoneFocused") && page2.contains(".id(flow.focusToken)"))
        #expect(page2.contains("AuthFieldBox(label: SignInCopy.nameLabel, focused: nameFocused)") && page2.contains("isFocused: $nameFocused") && page2.contains("phoneFocused = false\n            nameFocused = false"))
        let boxes = Self.section(of: view, from: "private struct CodeBoxes: View {", to: "private struct SignInPage: View {")
        #expect(!boxes.contains("isFocused") && !boxes.contains("EPFieldBox"), "the code cells and the operative code input are unchanged")
        let screen = Self.section(of: view, from: "struct SetPasswordScreen: View {", to: "struct DifferentNumberButton: View {")
        #expect(screen.contains("AuthHero(title: resetting ? SignInCopy.newPasswordTitle : auth(\"setPasswordTitle\", \"Choose a password\"), subtitle: nil, topInset: 17)") && !screen.contains("EPScreen(title:") && screen.contains("PrimaryButton(title: busy ? auth(\"working\", \"Please wait…\") : (resetting ? SignInCopy.setNewPassword : auth(\"savePassword\", \"Save password\")),"), "97 carries the mint hero, not a nav title")
        #expect(screen.contains("AuthFieldBox(label: auth(\"phoneLabel\", \"Mobile number\"))") && screen.contains("PasswordField(label: SignInCopy.newPasswordLabel, identifier: \"password.new\", contentType: .newPassword, text: $password,"), "the 97 label reads New password")
        #expect(!screen.contains("Form {") && screen.contains("ScrollView {") && screen.contains(".epSheetPadding()") && screen.contains("Text(error).font(.footnote).epText(.primary)"), "the approved r6 auth error is Ink on the white sheet")
        for id in ["password.new", "password.error", "password.save"] { #expect(screen.contains("\"\(id)\"")) }
        #expect(view.contains("signin.differentNumber"))
    }

    @Test(.enabled(if: SignInWiringTests.appSources != nil)) func the9197GeometryAndFocusMatchTheMock() {
        let view = Self.source("SignInView.swift")
        let screen = Self.section(of: view, from: "struct SetPasswordScreen: View {", to: "struct DifferentNumberButton: View {")
        let outer = Self.section(of: view, from: "struct SignInView: View {", to: "private func auth(")
        let page = Self.section(of: view, from: "private struct SignInPage: View {", to: "struct SetPasswordScreen: View {")
        let authHero = Self.section(of: view, from: "private struct AuthHero: View {", to: "private struct BrandMark: View {")
        #expect(view.contains("HStack(spacing: spacing) { content }") && view.contains(".fixedSize(horizontal: false, vertical: true)") && view.contains(".frame(height: CGFloat(EmeraldPearl.Geometry.authFieldHeight))"), "auth field rows are pinned to the 44pt box")
        #expect(authHero.contains(".padding(.top, topInset)") && authHero.contains(".padding(.bottom, 16)") && authHero.contains("minHeight: tall ? 177 : 145"), "one shared hero starts at the safe-area bottom with hairlines at 145, 177 on code")
        #expect(page.contains(".padding(.top, 17)") && page.contains(".padding(.bottom, 7)"), "sheet top 17, footer rides the min-height content")
        #expect(authHero.contains("VStack(alignment: .leading, spacing: 22)") && outer.contains("topInset: 17") && screen.contains("topInset: 17"), "brand 17-41, heading 73-101")
        #expect(outer.contains("keyboardWillHideNotification") && page.contains("signin.top"), "stale scroll offsets reset when the keyboard hides")
        #expect(page.contains("onChange(of: flow.step)"), "stale scroll offsets reset on step change")
        #expect(page.contains(".frame(minHeight: minHeight, alignment: .top)"), "the sheet stretches so the footer pins to the screen bottom")
        #expect(outer.contains(".toolbar(.hidden, for: .navigationBar)"), "no nav bar steals layout height on the auth root")
        #expect(screen.contains(".toolbar(.hidden, for: .navigationBar)"), "no nav bar steals layout height on 97")
        #expect(page.contains("focusOnAppear: flow.focusToken > 0 || flow.intent == .code || flow.intent == .signUp"), "autofocus only on 92/94")
        #expect(page.contains("focusOnAppear: false, capitalization: .words"), "95 opens with no focus")
        #expect(view.contains("focus: false, onSubmit: { Task { await save() } }"), "96/97 open with no focus")
        #expect(page.contains(".padding(.top, 10)") && page.contains(".padding(.top, 27)") && page.contains(".padding(.top, 16)") && page.contains(".padding(.top, 19)"), "91 rhythm 10/27/16/19")
        #expect(page.contains(".font(.subheadline.weight(.bold))") && page.contains(".padding(.top, 6)"), "93 resend is bold with a 22pt Verify gap")
        #expect(page.contains(".epText(flow.isBusy ? .secondary : .accent)"), "93 countdown reads primary green")
        #expect(view.contains(".frame(width: 53, height: 53)") && view.contains("RoundedRectangle(cornerRadius: 8, style: .continuous)"), "93 code boxes are 53 squares")
        #expect(view.contains(".frame(width: 44, height: 44)") && view.contains(".foregroundStyle(EP.ink)"), "the eye is 44pt ink")
        #expect(page.contains(".font(.system(size: 14))") && page.contains(".fontWeight(.bold).epText(.accent)"), "the pinned footer is 14pt with a bold link")
        #expect(authHero.contains(".overlay(alignment: .bottom) { Rectangle().fill(EP.hairline).frame(height: 1).accessibilityHidden(true) }"), "the hero ends in a hairline")
        #expect(view.contains("private struct AuthHero: View {") && view.contains("minHeight: tall ? 177 : 145") && view.contains(".accessibilityIdentifier(\"signin.brandWord\")") && view.contains(".foregroundStyle(EP.ink)"), "one shared hero carries the ink brand, title and hairline")
    }
}
