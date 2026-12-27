import SwiftUI
import VamoKit

@MainActor @Observable
final class PasswordStepUpModel {
    let engine: PasswordStepUpEngine
    private(set) var tick = 0

    init(api: APIClient, hasPassword: Bool, sameViewer: @escaping @MainActor @Sendable () -> Bool) {
        engine = PasswordStepUpEngine(api: api, hasPassword: hasPassword, sameViewer: sameViewer)
        engine.didChange = { [weak self] in self?.tick += 1 }
    }
}

struct ChangePasswordScreen: View {
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @State private var model: PasswordStepUpModel?

    var body: some View {
        Group {
            if let model {
                PasswordVerifyPage(model: model, finish: finish)
            } else {
                Color.clear
            }
        }
        .task {
            guard model == nil, let viewer = meScope(session) else { return }
            let store = session
            model = PasswordStepUpModel(api: session.api, hasPassword: session.account?.hasPassword ?? true,
                                        sameViewer: { [weak store] in store.flatMap { meScope($0) } == viewer })
        }
    }

    private func finish() async {
        toasts.success(PasswordStepUp.changed)
        await session.reload()
    }
}

private struct PasswordStepUpLines: View {
    let engine: PasswordStepUpEngine
    let line: String?
    let identifier: String

    var body: some View {
        if let line {
            Text(line)
                .font(.subheadline)
                .foregroundStyle(engine.failure.map { PasswordStepUp.waitDate(of: $0) != nil } == true ? SagePaint.secondaryText : SagePaint.error)
                .accessibilityIdentifier(identifier)
        }
    }
}

private func announceFailure(_ line: String?) {
    guard let line else { return }
    AccessibilityNotification.Announcement(line).post()
}

private struct PasswordVerifyPage: View {
    let model: PasswordStepUpModel
    let finish: () async -> Void
    @Environment(SessionStore.self) private var session
    @Environment(Navigator.self) private var navigator

    private var engine: PasswordStepUpEngine { model.engine }

    private var maskedPhone: String? {
        PasswordStepUp.maskedPhone(session.account?.phoneText ?? session.account?.phone)
    }

    private var shown: Binding<Bool> {
        Binding { engine.step != .verify } set: { if !$0 { engine.back() } }
    }

    var body: some View {
        let _ = model.tick
        VStack(spacing: 0) {
            AccountPageHeader(title: PasswordStepUp.verifyTitle, back: { navigator.pop() }, backId: "password.back")
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    Text(maskedPhone.map { "We’ll text a code to \($0)." } ?? "We’ll text a code to the number on your account.")
                        .font(.subheadline)
                        .foregroundStyle(SagePaint.secondaryText)
                    PasswordStepUpLines(engine: engine, line: engine.failureLine, identifier: "password.error")
                    TimelineView(.periodic(from: .now, by: 1)) { _ in
                        Button { Task { await run { await engine.sendCode() } } } label: {
                            Text(engine.resendWait > 0 ? engine.resendLabel : PasswordStepUp.textMeACode).padding(.vertical, 3)
                        }
                            .buttonStyle(EPButtonStyle(role: .primary))
                            .disabled(!engine.canSendCode)
                            .accessibilityIdentifier("password.sendCode")
                    }
                }
                .padding()
            }
            .background(EP.syslineCard.ignoresSafeArea())
        }
        .background(EP.syslineCard.ignoresSafeArea())
        .tint(EP.ink)
        .environment(\.colorScheme, .light)
        .scrollDismissesKeyboard(.interactively)
        .dismissKeyboardOnTapOutside()
        .toolbar(.hidden, for: .navigationBar)
        .navigationDestination(isPresented: shown) { PasswordNextPage(model: model, finish: finish) }
        .onChange(of: engine.failureLine) { _, line in announceFailure(line) }
        .onDisappear { if engine.step == .verify { engine.depart() } }
    }

    private func run(_ work: () async -> PasswordStepUpEvent?) async {
        if case .unauthorized(let error)? = await work() { session.handle(error) }
    }
}

private struct PasswordNextPage: View {
    let model: PasswordStepUpModel
    let finish: () async -> Void

    private var engine: PasswordStepUpEngine { model.engine }

    var body: some View {
        let _ = model.tick
        switch engine.step {
        case .code: PasswordCodePage(model: model)
        case .newPassword: PasswordNewPage(model: model, finish: finish)
        case .verify: Color.clear
        }
    }
}

private struct PasswordCodePage: View {
    let model: PasswordStepUpModel
    @Environment(SessionStore.self) private var session
    @Environment(Navigator.self) private var navigator
    @State private var justSent = false

    private var engine: PasswordStepUpEngine { model.engine }

    var body: some View {
        let _ = model.tick
        VStack(spacing: 0) {
            AccountPageHeader(title: PasswordStepUp.codeTitle, back: { navigator.pop() }, backId: "password.back")
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    VStack(alignment: .leading, spacing: 8) {
                    if let phone = PasswordStepUp.maskedPhone(engine.phoneText) {
                        Text("Enter the code for \(phone).").font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                    } else {
                        Text("Enter the code we texted you").font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                    }
                    PasswordCodeBoxes(text: Binding(get: { engine.code }, set: { engine.code = String($0.filter(\.isNumber).prefix(PasswordStepUp.codeLength)) }))
                    PasswordStepUpLines(engine: engine, line: engine.failureLine, identifier: "password.code.error")
                }
                Button { Task { await run { await engine.verifyCode() } } } label: {
                    Text("Continue").padding(.vertical, 3)
                }
                    .buttonStyle(EPButtonStyle(role: .primary))
                    .disabled(!engine.canVerifyCode)
                    .accessibilityIdentifier("password.codeContinue")
                TimelineView(.periodic(from: .now, by: 1)) { _ in
                    let waiting = engine.resendWait > 0
                    Button(engine.resendLabel) { Task { await run { await engine.sendCode() }; if engine.resendWait > 0 && engine.failureLine == nil { justSent = true } } }
                        .buttonStyle(PasswordResendStyle())
                        .foregroundStyle(waiting ? SagePaint.secondaryText : EP.green)
                        .disabled(!engine.canSendCode)
                        .accessibilityIdentifier("password.resend")
                }
                    if justSent {
                        Text("Code sent.")
                            .font(.footnote)
                            .foregroundStyle(SagePaint.secondaryText)
                            .accessibilityIdentifier("password.code.sent")
                    }
                }
                .padding()
            }
            .background(EP.syslineCard.ignoresSafeArea())
        }
        .background(EP.syslineCard.ignoresSafeArea())
        .tint(EP.ink)
        .environment(\.colorScheme, .light)
        .toolbar(.hidden, for: .navigationBar)
        .onChange(of: engine.failureLine) { _, line in announceFailure(line) }
    }

    private func run(_ work: () async -> PasswordStepUpEvent?) async {
        if case .unauthorized(let error)? = await work() { session.handle(error) }
    }
}

private struct PasswordNewPage: View {
    let model: PasswordStepUpModel
    let finish: () async -> Void
    @Environment(SessionStore.self) private var session
    @Environment(Navigator.self) private var navigator
    @State private var revealed = false
    @State private var revealedConfirm = false

    private var engine: PasswordStepUpEngine { model.engine }

    var body: some View {
        let _ = model.tick
        VStack(spacing: 0) {
            AccountPageHeader(title: PasswordStepUp.newPasswordTitle, back: { navigator.pop() }, backId: "password.back")
            ScrollView {
                VStack(alignment: .leading, spacing: 0) {
                    Text("New password").font(.footnote).foregroundStyle(SagePaint.secondaryText)
                    PasswordFieldRow(current: engine.newPassword, field: KeypadField(label: "New password", placeholder: "", text: Binding(get: { engine.newPassword }, set: { engine.newPassword = $0 }),
                            alignment: .natural, keyboard: .default, contentType: .newPassword, focusOnAppear: false, capitalization: .none, autocorrect: false,
                            identifier: "password.new", secure: !revealed))
                        .overlay(alignment: .trailing) { RevealButton(revealed: $revealed, identifier: "password.new.reveal") }
                        .padding(.horizontal, 12)
                        .frame(minHeight: 53)
                        .background(RoundedRectangle(cornerRadius: 10, style: .continuous).fill(EP.white))
                        .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous).strokeBorder(EP.hairline, lineWidth: 1))
                    Text(PasswordStepUp.passwordHint).font(.footnote).foregroundStyle(SagePaint.secondaryText)
                        .padding(.top, 12)
                    Text("Confirm").font(.footnote).foregroundStyle(SagePaint.secondaryText)
                        .padding(.top, 19)
                    PasswordFieldRow(current: engine.confirmPassword, field: KeypadField(label: "Confirm", placeholder: "", text: Binding(get: { engine.confirmPassword }, set: { engine.confirmPassword = $0 }),
                            alignment: .natural, keyboard: .default, contentType: .newPassword, focusOnAppear: false, capitalization: .none, autocorrect: false,
                            identifier: "password.confirm", secure: !revealedConfirm))
                        .overlay(alignment: .trailing) { RevealButton(revealed: $revealedConfirm, identifier: "password.confirm.reveal") }
                        .padding(.horizontal, 12)
                        .frame(minHeight: 51)
                        .background(RoundedRectangle(cornerRadius: 10, style: .continuous).fill(EP.white))
                        .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous).strokeBorder(EP.hairline, lineWidth: 1))
                        .padding(.top, 2)
                    PasswordStepUpLines(engine: engine, line: engine.failureLine, identifier: "password.new.error")
                    PasswordSaveRow(enabled: engine.canSave) { await save() }
                        .padding(.top, 25)
                    SageCopy {
                        Text(PasswordStepUp.staySignedIn)
                    }
                    .padding(.top, 7)
                }
                .padding(.horizontal, 17)
                .padding(.top, 17)
                .padding(.bottom, 20)
            }
            .background(EP.syslineCard.ignoresSafeArea())
        }
        .background(EP.syslineCard.ignoresSafeArea())
        .tint(EP.ink)
        .environment(\.colorScheme, .light)
        .toolbar(.hidden, for: .navigationBar)
        .onChange(of: engine.failureLine) { _, line in announceFailure(line) }
    }

    private func save() async {
        switch await engine.save() {
        case .completed?:
            await finish()
            navigator.pop()
        case .unauthorized(let error)?:
            session.handle(error)
        case nil:
            break
        }
    }
}

private struct PasswordFieldRow: View {
    let current: String
    let field: KeypadField

    var body: some View { field }
}

private struct PasswordResendStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.subheadline.weight(.semibold))
            .padding(.horizontal, 16)
            .frame(maxWidth: .infinity, minHeight: 47)
            .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(EP.tintMint))
            .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(EP.green, lineWidth: 1))
            .opacity(configuration.isPressed ? 0.7 : 1)
            .contentShape(Rectangle())
    }
}

private struct PasswordSaveRow: View {
    let enabled: Bool
    let save: () async -> Void

    var body: some View {
        Button("Save") { Task { await save() } }
            .buttonStyle(EPButtonStyle(role: .primary, minHeight: 50))
            .disabled(!enabled)
            .listRowBackground(Color.clear)
            .accessibilityIdentifier("password.save")
    }
}

private struct PasswordCodeBoxes: View {
    @Binding var text: String
    @State private var focused = false

    var body: some View {
        let height: CGFloat = 52
        ZStack {
            HStack(spacing: 9) {
                ForEach(0..<PasswordStepUp.codeLength, id: \.self) { index in
                    let digit = index < text.count ? String(Array(text)[index]) : ""
                    let active = focused && index == min(text.count, PasswordStepUp.codeLength - 1)
                    let shape = RoundedRectangle(cornerRadius: 10, style: .continuous)
                    Text(digit).font(.title3.weight(.semibold)).monospacedDigit().frame(width: 52, height: 52)
                        .background(shape.fill(EP.white))
                        .overlay(shape.strokeBorder(active ? EP.green : EP.mint, lineWidth: active ? 2 : 1))
                }
            }
            .accessibilityHidden(true)
            KeypadField(label: "Verification code", placeholder: "", text: $text, alignment: .natural, keyboard: .numberPad, contentType: .oneTimeCode,
                        focusOnAppear: true, identifier: "password.code", isFocused: $focused)
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .opacity(0.011)
        }
        .frame(height: height)
        .contentShape(Rectangle())
    }
}

private struct RevealButton: View {
    @Binding var revealed: Bool
    let identifier: String

    var body: some View {
        Button { revealed.toggle() } label: {
            Image(systemName: revealed ? "eye.slash" : "eye")
                .foregroundStyle(EP.text(.secondary, on: .white))
                .frame(width: 44, height: 44)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(revealed ? "Hide password" : "Show password")
        .accessibilityIdentifier(identifier)
    }
}
