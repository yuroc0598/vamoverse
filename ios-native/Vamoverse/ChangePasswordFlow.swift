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
    @Environment(Navigator.self) private var navigator
    @State private var model: PasswordStepUpModel?
    @State private var didFinish = false

    var body: some View {
        Group {
            if let model {
                PasswordVerifyPage(model: model, finish: finish)
            } else {
                Color.clear
            }
        }
        .onChange(of: model?.tick) { _, _ in
            if model?.engine.finished == true, !didFinish { didFinish = true; navigator.pop() }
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
    /// The resolved line as a value so the row re-renders when it flips nil to text (X3 mirror): the engine
    /// instance never changes identity, so a row keyed only on it can keep its first-rendered content in a List.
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
    @State private var revealed = false

    private var engine: PasswordStepUpEngine { model.engine }

    private var shown: Binding<Bool> {
        Binding { engine.step != .verify } set: { if !$0 { engine.back() } }
    }

    var body: some View {
        let _ = model.tick
        Form {
            if engine.hasPassword {
                Section {
                    VStack(alignment: .leading, spacing: 4) {
                        Text("Current password").font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                        KeypadField(label: "Current password", placeholder: "Current password", text: Binding(get: { engine.currentPassword }, set: { engine.currentPassword = $0 }),
                                alignment: .natural, keyboard: .default, contentType: .password, focusOnAppear: true, capitalization: .none, autocorrect: false,
                                identifier: "password.current", secure: !revealed)
                            .overlay(alignment: .trailing) { RevealButton(revealed: $revealed, identifier: "password.current.reveal") }
                    }
                    PasswordStepUpLines(engine: engine, line: engine.failureLine, identifier: "password.error")
                }
                Section {
                    Button("Continue") { Task { await run { await engine.verifyPassword() } } }
                        .buttonStyle(EPButtonStyle(role: .primary))
                        .disabled(!engine.canVerifyPassword)
                        .listRowBackground(Color.clear)
                        .accessibilityIdentifier("password.verify")
                    TimelineView(.periodic(from: .now, by: 1)) { _ in
                        let waiting = engine.resendWait > 0
                        Button { Task { await run { await engine.sendCode() } } } label: {
                            if waiting {
                                Text(engine.resendLabel)
                            } else {
                                Text(PasswordStepUp.fallbackLink).underline()
                            }
                        }
                            .font(.subheadline.weight(.semibold))
                            .foregroundStyle(waiting || engine.isBusy ? SagePaint.secondaryText : EP.green)
                            .disabled(!engine.canSendCode)
                            .frame(minHeight: 44)
                            .accessibilityIdentifier("password.fallback")
                    }
                    .listRowBackground(Color.clear)
                }
            } else {
                Section {
                    Text("We’ll text a code to the number on your account.")
                        .font(.subheadline)
                        .foregroundStyle(SagePaint.secondaryText)
                    PasswordStepUpLines(engine: engine, line: engine.failureLine, identifier: "password.error")
                }
                Section {
                    TimelineView(.periodic(from: .now, by: 1)) { _ in
                        Button(engine.resendWait > 0 ? engine.resendLabel : PasswordStepUp.textMeACode) { Task { await run { await engine.sendCode() } } }
                            .buttonStyle(EPButtonStyle(role: .primary))
                            .disabled(!engine.canSendCode)
                            .accessibilityIdentifier("password.sendCode")
                    }
                    .listRowBackground(Color.clear)
                }
            }
        }
        .navigationTitle(PasswordStepUp.verifyTitle)
        .navigationBarTitleDisplayMode(.inline)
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
    @State private var justSent = false

    private var engine: PasswordStepUpEngine { model.engine }

    var body: some View {
        let _ = model.tick
        Form {
            Section {
                if let phone = engine.phoneText {
                    Text("Enter the code for \(phone)").font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                } else {
                    Text("Enter the code we texted you").font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                }
                PasswordCodeBoxes(text: Binding(get: { engine.code }, set: { engine.code = String($0.filter(\.isNumber).prefix(PasswordStepUp.codeLength)) }))
                PasswordStepUpLines(engine: engine, line: engine.failureLine, identifier: "password.code.error")
            }
            Section {
                Button("Continue") { Task { await run { await engine.verifyCode() } } }
                    .buttonStyle(EPButtonStyle(role: .primary))
                    .disabled(!engine.canVerifyCode)
                    .listRowBackground(Color.clear)
                    .accessibilityIdentifier("password.codeContinue")
                TimelineView(.periodic(from: .now, by: 1)) { _ in
                    Button(engine.resendLabel) { Task { await run { await engine.sendCode() }; if engine.resendWait > 0 && engine.failureLine == nil { justSent = true } } }
                        .buttonStyle(EPButtonStyle(role: .secondary))
                        .disabled(!engine.canSendCode)
                        .accessibilityIdentifier("password.resend")
                }
                .listRowBackground(Color.clear)
                if justSent {
                    Text("Code sent.")
                        .font(.footnote)
                        .foregroundStyle(SagePaint.secondaryText)
                        .accessibilityIdentifier("password.code.sent")
                }
            }
        }
        .navigationTitle(PasswordStepUp.codeTitle)
        .navigationBarTitleDisplayMode(.inline)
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
    @State private var revealed = false
    @State private var revealedConfirm = false

    private var engine: PasswordStepUpEngine { model.engine }

    var body: some View {
        let _ = model.tick
        Form {
            Section {
                VStack(alignment: .leading, spacing: 4) {
                    Text("New password").font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                    PasswordFieldRow(current: engine.newPassword, field: KeypadField(label: "New password", placeholder: "New password", text: Binding(get: { engine.newPassword }, set: { engine.newPassword = $0 }),
                            alignment: .natural, keyboard: .default, contentType: .newPassword, focusOnAppear: true, capitalization: .none, autocorrect: false,
                            identifier: "password.new", secure: !revealed))
                        .overlay(alignment: .trailing) { RevealButton(revealed: $revealed, identifier: "password.new.reveal") }
                }
                Text(PasswordStepUp.passwordHint).font(.footnote).foregroundStyle(SagePaint.secondaryText)
                VStack(alignment: .leading, spacing: 4) {
                    Text("Confirm").font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                    PasswordFieldRow(current: engine.confirmPassword, field: KeypadField(label: "Confirm", placeholder: "Confirm", text: Binding(get: { engine.confirmPassword }, set: { engine.confirmPassword = $0 }),
                            alignment: .natural, keyboard: .default, contentType: .newPassword, capitalization: .none, autocorrect: false,
                            identifier: "password.confirm", secure: !revealedConfirm))
                        .overlay(alignment: .trailing) { RevealButton(revealed: $revealedConfirm, identifier: "password.confirm.reveal") }
                }
                PasswordStepUpLines(engine: engine, line: engine.failureLine, identifier: "password.new.error")
            }
            Section {
                PasswordSaveRow(enabled: engine.canSave) { await save() }
            } footer: { SageCopy {
                Text(PasswordStepUp.staySignedIn)
            } }
        }
        .navigationTitle(PasswordStepUp.newPasswordTitle)
        .navigationBarTitleDisplayMode(.inline)
        .onChange(of: engine.failureLine) { _, line in announceFailure(line) }
    }

    private func save() async {
        switch await engine.save() {
        case .completed?:
            await finish()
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

private struct PasswordSaveRow: View {
    let enabled: Bool
    let save: () async -> Void

    var body: some View {
        Button("Save") { Task { await save() } }
            .buttonStyle(EPButtonStyle(role: .primary))
            .disabled(!enabled)
            .listRowBackground(Color.clear)
            .accessibilityIdentifier("password.save")
    }
}

private struct PasswordCodeBoxes: View {
    @Binding var text: String

    var body: some View {
        let height = CGFloat(EmeraldPearl.Geometry.authFieldHeight)
        ZStack {
            HStack(spacing: 8) {
                ForEach(0..<PasswordStepUp.codeLength, id: \.self) { index in
                    let digit = index < text.count ? String(Array(text)[index]) : ""
                    let active = index == min(text.count, PasswordStepUp.codeLength - 1)
                    let shape = RoundedRectangle(cornerRadius: 10, style: .continuous)
                    Text(digit).font(.title3.weight(.semibold)).monospacedDigit().frame(maxWidth: .infinity, minHeight: height)
                        .background(shape.fill(EP.white))
                        .overlay(shape.strokeBorder(active ? EP.green : EP.mint, lineWidth: active ? 2 : 1))
                }
            }
            .accessibilityHidden(true)
            KeypadField(label: "Code", placeholder: "", text: $text, alignment: .natural, keyboard: .numberPad, contentType: .oneTimeCode,
                        focusOnAppear: true, identifier: "password.code")
                .opacity(0.011)
        }
        .frame(height: height)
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
