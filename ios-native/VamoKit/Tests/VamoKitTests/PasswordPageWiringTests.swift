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

    @Test(.enabled(if: PasswordPageWiringTests.appSources != nil)) func theStepUpStartsWithVerifyItsYouAndOnlyAVerifiedProofOpensNewPassword() {
        let flow = Self.source("ChangePasswordFlow.swift")
        #expect(!flow.isEmpty && !Self.source("SettingsScreens.swift").contains("struct ChangePasswordScreen"))
        let verify = Self.section(of: flow, from: "private struct PasswordVerifyPage: View {", to: "private struct PasswordNextPage: View {")
        #expect(!verify.contains("password.current") && !verify.contains("verifyPassword()") && !verify.contains("canVerifyPassword") && !verify.contains("password.verify"), "code-first only: no current-password path")
        #expect(verify.contains("PasswordStepUp.maskedPhone(session.account?.phoneText ?? session.account?.phone)") && verify.contains("PasswordStepUp.textMeACode") && verify.contains(".disabled(!engine.canSendCode)") && verify.contains(".accessibilityIdentifier(\"password.sendCode\")"))
        #expect(!verify.contains("fallbackLink") && !verify.contains("password.fallback") && verify.contains("AccountPageHeader(title: PasswordStepUp.verifyTitle, back: { navigator.pop() }, backId: \"password.back\")"), "75 wears the frame header")
        #expect(verify.contains("Binding { engine.step != .verify } set: { if !$0 { engine.back() } }") && verify.contains(".onDisappear { if engine.step == .verify { engine.depart() } }"))
        let next = Self.section(of: flow, from: "private struct PasswordNextPage: View {", to: "private struct PasswordCodePage: View {")
        #expect(next.contains("case .code: PasswordCodePage(model: model)") && next.contains("case .newPassword: PasswordNewPage(model: model, finish: finish)") && next.contains("case .verify: Color.clear"))
        let page = Self.section(of: flow, from: "private struct PasswordNewPage: View {", to: "private struct RevealButton: View {")
        #expect(page.contains("identifier: \"password.new\"") && page.contains("identifier: \"password.confirm\"") && page.contains("PasswordSaveRow(enabled: engine.canSave) { await save() }"))
        #expect(page.contains("KeypadField(label: \"New password\"") && !page.contains("placeholder: \"New password\"") && !page.contains("placeholder: \"Confirm\""), "133 labels sit above, never inside")
        #expect(flow.contains("private struct PasswordSaveRow: View {") && flow.contains("Button(\"Save\") { Task { await save() } }") && flow.contains(".buttonStyle(EPButtonStyle(role: .primary, minHeight: 50))") && flow.contains(".disabled(!enabled)") && flow.contains(".accessibilityIdentifier(\"password.save\")"), "frame 134 save row takes value inputs at 50 tall")
        #expect(page.contains("PasswordStepUp.passwordHint") && page.contains("PasswordStepUp.staySignedIn") && page.contains("AccountPageHeader(title: PasswordStepUp.newPasswordTitle, back: { navigator.pop() }, backId: \"password.back\")"), "133 wears the frame header")
        #expect(!flow.contains("onSubmit") && !flow.contains("onEnd"), "no password or code is submitted by a keyboard action or on blur")
        let boxes = Self.section(of: flow, from: "private struct PasswordCodeBoxes: View {", to: "private struct RevealButton: View {")
        #expect(boxes.contains("ForEach(0..<PasswordStepUp.codeLength, id: \\.self)") && boxes.contains("identifier: \"password.code\"") && boxes.contains("contentType: .oneTimeCode") && boxes.contains(".accessibilityHidden(true)"), "six boxes over one accessible numeric field, as in the signed-out code step")
        #expect(page.contains("RevealButton(revealed: $revealed, identifier: \"password.new.reveal\")") && page.contains("RevealButton(revealed: $revealedConfirm, identifier: \"password.confirm.reveal\")"), "each password field has its own reveal control")
        let code = Self.section(of: flow, from: "private struct PasswordCodePage: View {", to: "private struct PasswordNewPage: View {")
        #expect(code.contains("PasswordCodeBoxes(text: Binding(get: { engine.code }, set: { engine.code = String($0.filter(\\.isNumber).prefix(PasswordStepUp.codeLength)) }))") && code.contains(".disabled(!engine.canVerifyCode)") && code.contains("Button(engine.resendLabel) { Task { await run { await engine.sendCode() }; if engine.resendWait > 0 && engine.failureLine == nil { justSent = true } } }") && code.contains(".buttonStyle(PasswordResendStyle())") && code.contains(".disabled(!engine.canSendCode)") && code.contains("TimelineView(.periodic(from: .now, by: 1))") && code.contains(".accessibilityIdentifier(\"password.resend\")"))
    }

    @Test(.enabled(if: PasswordPageWiringTests.appSources != nil)) func thePasswordFieldsCarryTheirLockedCaptionsAboveTheFields() {
        let flow = Self.source("ChangePasswordFlow.swift")
        let verify = Self.section(of: flow, from: "private struct PasswordVerifyPage: View {", to: "private struct PasswordNextPage: View {")
        #expect(verify.contains("We’ll text a code to") && verify.contains(".foregroundStyle(SagePaint.secondaryText)"), "frame 131 masked-phone line")
        #expect(verify.contains(".buttonStyle(EPButtonStyle(role: .primary))"), "75 sends the code from a primary button")
        #expect(verify.contains("engine.resendWait > 0 ? engine.resendLabel : PasswordStepUp.textMeACode") && verify.contains("TimelineView(.periodic(from: .now, by: 1))"), "75 counts the resend wait on the button")
        let page = Self.section(of: flow, from: "private struct PasswordNewPage: View {", to: "private struct RevealButton: View {")
        #expect(page.contains("Text(\"New password\").font(.footnote).foregroundStyle(SagePaint.secondaryText)"), "frame 133 caption")
        #expect(page.contains("Text(\"Confirm\").font(.footnote).foregroundStyle(SagePaint.secondaryText)"), "frame 133 caption")
        #expect(page.contains("PasswordFieldRow(current: engine.newPassword") && page.contains("PasswordFieldRow(current: engine.confirmPassword"), "rows re-render on typed values (R2-16/X3)")
        #expect(page.contains("PasswordSaveRow(enabled: engine.canSave)"), "save gate passed as a value (R2-16/X3)")
        let code = Self.section(of: flow, from: "private struct PasswordCodePage: View {", to: "private struct PasswordNewPage: View {")
        #expect(code.contains("@State private var justSent = false") && code.contains("if justSent {") && code.contains("Text(\"Code sent.\")") && code.contains(".accessibilityIdentifier(\"password.code.sent\")"), "frame 132 notice")
    }

    @Test(.enabled(if: PasswordPageWiringTests.appSources != nil)) func everyRequestGoesThroughTheEngineAndTheOnlyWriteSendsAProofNotACurrentPassword() throws {
        let flow = Self.source("ChangePasswordFlow.swift")
        #expect(!flow.contains("session.api.run(") && !flow.contains("runBound(") && !flow.contains(".accountSetPassword") && !flow.contains(".accountChangePassword"), "the views never call the API themselves")
        #expect(flow.contains("PasswordStepUpEngine(api: api, hasPassword: hasPassword, sameViewer: sameViewer)") && flow.contains("sameViewer: { [weak store] in store.flatMap { meScope($0) } == viewer }"))
        #expect(flow.contains("toasts.success(PasswordStepUp.changed)\n        await session.reload()"), "success toasts then reloads; dismissal rides the finished observer, not the nested page")
        #expect(flow.contains("case .completed?:\n            await finish()\n            navigator.pop()"), "finish runs then pops in the same Task: toast, reload, and one Navigator pop, no observation")
        #expect(!flow.contains("didFinish") && !flow.contains(".onChange(of: model?.tick)"), "no dead finished-observer: the root never re-renders, so it could never fire")
        let kit = try String(contentsOf: URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().appendingPathComponent("Sources/VamoKit/PasswordStepUp.swift"), encoding: .utf8)
        #expect(kit.components(separatedBy: ".changePassword,").count - 1 == 1 && kit.contains("PasswordChangeInput(proof: held.proof, password: password)"))
        #expect(!kit.contains("currentPassword: currentPassword") || kit.contains("PasswordProofInput(currentPassword: currentPassword)"))
        #expect(!kit.contains("SetPasswordInput") && !kit.contains(".accountSetPassword"), "the legacy single-step command is not used by the new flow")
    }

    @Test(.enabled(if: PasswordPageWiringTests.appSources != nil)) func theErrorLinesTakeTheResolvedLineAsAValueOnEveryPasswordPage() {
        let flow = Self.source("ChangePasswordFlow.swift")
        #expect(flow.contains("let line: String?") && flow.contains("if let line {"), "the note row re-renders when the line flips nil to text")
        for id in ["password.error", "password.code.error", "password.new.error"] {
            #expect(flow.contains("line: engine.failureLine, identifier: \"" + id + "\""), "\(id)")
        }
    }

    @Test(.enabled(if: PasswordPageWiringTests.appSources != nil)) func theSettingsAccountSectionOpensItThroughTheExistingRouteBeforePrivacy() {
        let me = Self.source("MeScreen.swift")
        let account = Self.section(of: me, from: "    private var accountRows: [AnyView] {", to: "    private var generalRows: [AnyView] {")
        #expect(account.contains("var rows = [\n            AnyView(SvgSettingsRow(link: .accountSecurity, title: \"Password\", strokes: SettingsIconArt.keyRound, fills: SettingsIconArt.keyRoundFill, identifier: \"me.password\")),\n            AnyView(SvgSettingsRow(link: .accountPrivacy, title: \"Privacy\", strokes: SettingsIconArt.shield, identifier: \"me.privacy\")),\n        ]\n        if let parentalControls = settings.parentalControls, session.account?.adultConfirmed == true {\n            rows.append(AnyView(SvgSettingsRow(link: AppLink.parse(parentalControls.path), title: parentalControls.title, strokes: SettingsIconArt.userRoundCog, identifier: parentalControls.id, value: parentalControls.detail)))\n        }"))
        let navigator = Self.source("Navigator.swift")
        #expect(navigator.contains("case .accountSecurity: ChangePasswordScreen()"))
    }

    @Test(.enabled(if: PasswordPageWiringTests.appSources != nil)) func theProfilePageNoLongerOffersTheInterimChangePasswordRow() {
        let settings = Self.source("SettingsScreens.swift")
        let profile = Self.section(of: settings, from: "struct ProfileScreen: View {", to: "struct RatingRoute: View {")
        #expect(!profile.isEmpty && !profile.contains("ChangePasswordScreen()") && !profile.contains("account.changePassword") && !profile.contains("Change password"))
        #expect(settings.components(separatedBy: "ChangePasswordScreen()").count - 1 == 0)
    }

    @Test(.enabled(if: PasswordPageWiringTests.appSources != nil)) func theSignedOutAndResetFlowsDoNotUseThePasswordChangeHelper() {
        for name in ["SignInView.swift", "SessionStore.swift", "VamoverseApp.swift"] { #expect(!Self.source(name).contains("PasswordChange"), "\(name)") }
        let setPassword = Self.section(of: Self.source("SignInView.swift"), from: "struct SetPasswordScreen: View {", to: "struct DifferentNumberButton: View {")
        #expect(setPassword.contains("CodeFlowGateway.finishReset(session.api, password: password)"))
    }

    @Test func theResendCountdownUsesTheSharedWordingAndSignInKeepsItsDisabledCountdown() {
        #expect(SignInCopy.resendIn(30) == "Resend in 0:30" && SignInCopy.resendIn(9) == "Resend in 0:09" && SignInCopy.resendIn(75) == "Resend in 1:15" && SignInCopy.resendCode == "Resend code")
    }

    @Test(.enabled(if: PasswordPageWiringTests.appSources != nil)) func theVerifyAndCodePagesMatchTheMockChrome() {
        let flow = Self.source("ChangePasswordFlow.swift")
        let verify = Self.section(of: flow, from: "private struct PasswordVerifyPage: View {", to: "private struct PasswordNextPage: View {")
        #expect(!verify.contains("KeypadField"), "75 has no field to focus")
        #expect(!verify.contains(".frame(minHeight: 52)"), "75 carries no bordered box")
        let code = Self.section(of: flow, from: "private struct PasswordCodePage: View {", to: "private struct PasswordNewPage: View {")
        #expect(code.contains("ScrollView {") && code.contains(".background(EP.syslineCard.ignoresSafeArea())") && !code.contains("Form {"), "76 is a plain page")
        #expect(code.contains("AccountPageHeader(title: PasswordStepUp.codeTitle, back: { navigator.pop() }, backId: \"password.back\")") && code.contains(".toolbar(.hidden, for: .navigationBar)"), "76 wears the frame header")
        let page = Self.section(of: flow, from: "private struct PasswordNewPage: View {", to: "private struct PasswordCodeBoxes: View {")
        #expect(page.contains(".frame(minHeight: 53)") && page.contains(".frame(minHeight: 51)") && page.components(separatedBy: ".strokeBorder(EP.hairline, lineWidth: 1)").count - 1 == 2, "133 carries two bordered boxes, 53 and 51")
        #expect(!page.contains("Form {") && !page.contains("focusOnAppear: true"), "133 is a white page with no focus")
        #expect(flow.contains("focusOnAppear: true, identifier: \"password.code\""), "76 focuses its code field on appear per the CTO ruling")
        let boxes = Self.section(of: flow, from: "private struct PasswordCodeBoxes: View {", to: "private struct RevealButton: View {")
        #expect(boxes.contains("HStack(spacing: 9)") && boxes.contains(".frame(width: 52, height: 52)") && boxes.contains("focusOnAppear: true"), "76 boxes are 52 by 52 at pitch 61 and focus on appear")
        #expect(boxes.contains("isFocused: $focused") && boxes.contains("let active = focused && index =="), "the active box greens only while the field holds focus")
        #expect(flow.contains("Text(\"Continue\").padding(.vertical, 3)") && flow.contains(".frame(maxWidth: .infinity, minHeight: 47)") && flow.contains(".fill(EP.tintMint)"), "Continues render 50 tall and Resend is a 47 tint box")
        #expect(boxes.contains(".frame(maxWidth: .infinity, maxHeight: .infinity)") && boxes.contains(".contentShape(Rectangle())"), "taps anywhere on the box row reach the hidden field")
    }

    @Test(.enabled(if: PasswordPageWiringTests.appSources != nil)) func signInShowsTheDisabledResendCountdownThenEnablesResendCode() {
        let view = Self.source("SignInView.swift")
        #expect(view.contains("Text(wait > 0 ? SignInCopy.resendIn(wait) : SignInCopy.resendCode)") && view.contains(".disabled(flow.isBusy || wait > 0)") && view.contains("TimelineView(.periodic(from: .now, by: 1))") && view.contains(".accessibilityIdentifier(\"signin.resend\")"))
    }
}
