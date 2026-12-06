import SwiftUI
import VamoKit

struct SignInView: View {
    var inSheet = false
    @Environment(SessionStore.self) private var session

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                if !inSheet { BrandMark().padding(.top, 40) }
                if let notice = session.signedOutNotice {
                    Text(notice)
                        .font(.subheadline)
                        .padding(12)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .background(Color.orange.opacity(0.15), in: RoundedRectangle(cornerRadius: 10))
                        .accessibilityIdentifier("signin.notice")
                }
                SignInPage(phone: session.retainedPhone.map(formatPhone) ?? "")
            }
            .padding(24)
            HStack(spacing: 16) {
                Link(destination: session.api.baseURL.appending(path: "terms")) { Text("Terms").tapTarget(alignment: .center) }
                Link(destination: session.api.baseURL.appending(path: "privacy")) { Text("Privacy").tapTarget(alignment: .center) }
            }
            .font(.footnote)
            if AppConfig.usesDevSignIn {
                Text("Server: \(session.api.baseURL.absoluteString)").font(.caption2).foregroundStyle(.tertiary).padding(.top, 8)
            }
        }
        .scrollDismissesKeyboard(.interactively)
    }
}

private func auth(_ key: String, _ fallback: String) -> String {
    Labels.shared.authCopy(key, fallback: fallback)
}

private func auth(_ key: String, _ values: [String: String], _ fallback: String) -> String {
    Labels.shared.authCopy(key, values, fallback: fallback)
}

func formatPhone(_ raw: String) -> String {
    if raw.hasPrefix("+") && !raw.hasPrefix("+1") { return raw }
    var digits = raw.filter(\.isNumber)
    if raw.hasPrefix("+1") || (digits.count == 11 && digits.hasPrefix("1")) { digits.removeFirst() }
    guard !digits.isEmpty, digits.count <= 10 else { return digits.isEmpty ? "" : digits }
    let area = digits.prefix(3), middle = digits.dropFirst(3).prefix(3), last = digits.dropFirst(6)
    if middle.isEmpty { return "(\(area)" }
    if last.isEmpty { return "(\(area)) \(middle)" }
    return "(\(area)) \(middle)-\(last)"
}

private let darkPrimary = Color(hex: 0x111827)

private struct BrandMark: View {
    var body: some View {
        HStack(spacing: 10) {
            ZStack {
                RoundedRectangle(cornerRadius: 9).fill(darkPrimary)
                Path { path in
                    path.move(to: CGPoint(x: 8, y: 9))
                    path.addLine(to: CGPoint(x: 14, y: 20))
                    path.addLine(to: CGPoint(x: 20, y: 9))
                }
                .stroke(.white, style: StrokeStyle(lineWidth: 3, lineCap: .round, lineJoin: .round))
            }
            .frame(width: 28, height: 28)
            .accessibilityHidden(true)
            Text("Vamoverse").font(.title3.weight(.semibold))
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Vamoverse")
    }
}

private struct AuthFieldBox<Content: View>: View {
    let label: String
    @ViewBuilder let content: Content

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(label).font(.subheadline.weight(.medium))
            HStack(spacing: 8) { content }
                .padding(.horizontal, 14)
                .frame(height: 52)
                .background(RoundedRectangle(cornerRadius: 12).strokeBorder(.quaternary))
        }
    }
}

private struct PrimaryButton: View {
    let title: String
    let id: String
    let disabled: Bool
    let action: @MainActor () async -> Void

    var body: some View {
        Button { Task { await action() } } label: { Text(title).font(.body.weight(.semibold)).foregroundStyle(.white).frame(maxWidth: .infinity, minHeight: 52) }
            .background(darkPrimary.opacity(disabled ? 0.35 : 1), in: RoundedRectangle(cornerRadius: 12))
            .disabled(disabled)
            .accessibilityIdentifier(id)
    }
}

private struct OutlineButton: View {
    let title: String
    let id: String
    let action: @MainActor () -> Void

    var body: some View {
        Button { action() } label: { Text(title).font(.body.weight(.medium)).foregroundStyle(.primary).frame(maxWidth: .infinity, minHeight: 52) }
            .overlay(RoundedRectangle(cornerRadius: 12).strokeBorder(.quaternary))
            .accessibilityIdentifier(id)
    }
}

private struct PasswordField: View {
    let label: String
    let identifier: String
    let contentType: UITextContentType
    @Binding var text: String
    var focus: Bool = false
    var onSubmit: (@MainActor () -> Void)? = nil
    @State private var reveal = false
    @State private var toggles = 0

    var body: some View {
        AuthFieldBox(label: label) {
            KeypadField(label: label, placeholder: "", text: $text, alignment: .natural, keyboard: .default, contentType: contentType,
                        focusOnAppear: focus || toggles > 0, capitalization: .none, autocorrect: false, identifier: identifier, secure: !reveal, onSubmit: onSubmit)
                .id(toggles)
            Button { reveal.toggle(); toggles += 1 } label: {
                Image(systemName: reveal ? "eye.slash" : "eye").foregroundStyle(.secondary).frame(width: 44, height: 44)
            }
            .accessibilityLabel(reveal ? SignInCopy.hidePassword : SignInCopy.showPassword)
            .accessibilityIdentifier("\(identifier).reveal")
        }
    }
}

private struct CodeBoxes: View {
    @Binding var text: String

    var body: some View {
        ZStack {
            HStack(spacing: 8) {
                ForEach(0..<SignInFlow.codeLength, id: \.self) { index in
                    let digit = index < text.count ? String(Array(text)[index]) : ""
                    Text(digit).font(.title3.weight(.semibold)).frame(maxWidth: .infinity, minHeight: 52)
                        .background(RoundedRectangle(cornerRadius: 10).strokeBorder(index == min(text.count, SignInFlow.codeLength - 1) ? Color.accentColor : Color.secondary.opacity(0.35), lineWidth: 1.5))
                }
            }
            .accessibilityHidden(true)
            KeypadField(label: SignInCopy.codeLabel, placeholder: "", text: $text, alignment: .natural, keyboard: .numberPad, contentType: .oneTimeCode,
                        focusOnAppear: true, identifier: "signin.code", format: SignInFlow.normalizeCode)
                .opacity(0.011)
        }
        .frame(height: 52)
    }
}

@MainActor
enum CodeFlowGateway {
    static func send(_ session: SessionStore, phone: String, intent: SignInFlow.Intent) async throws(APIError) -> PhoneCodeSent {
        guard let wire = intent.wire else { throw APIError(code: "bad_request", message: "", status: 400) }
        return try await session.api.run(.authSendIntentCode, AuthIntentSendInput(phone: phone, intent: wire))
    }

    static func verify(_ session: SessionStore, phone: String, code: String, intent: SignInFlow.Intent) async throws(APIError) -> SignInFlow.Verified {
        guard let wire = intent.wire else { throw APIError(code: "bad_request", message: "", status: 400) }
        let answer = try await session.api.run(.authVerifyIntentCode, AuthIntentVerifyInput(phone: phone, code: code, intent: wire))
        guard let outcome = answer.outcome(for: intent) else { throw APIError(code: "bad_response", message: "", status: 502) }
        return outcome
    }

    static func complete(_ session: SessionStore, token: SignUpToken, name: String, password: String) async throws(APIError) -> AuthSignedIn {
        try await session.api.run(.authCompleteSignUp, AuthCompleteSignUpInput(completionToken: token.completionToken, displayName: name, password: password))
    }
}

private struct SignInPage: View {
    private enum Anchor: Hashable { case error, resend }

    @Environment(SessionStore.self) private var session
    @State private var flow: SignInFlow
    @State private var password = ""
    @State private var name = ""
    @State private var newPassword = ""
    @AccessibilityFocusState private var anchored: Anchor?

    init(phone: String = "") { _flow = State(initialValue: SignInFlow(phone: phone)) }

    private var title: String {
        if case .code = flow.step { return SignInCopy.codeTitle }
        if case .details = flow.step { return SignInCopy.signUpTitle }
        switch flow.intent {
        case .login: return SignInCopy.loginTitle
        case .code: return SignInCopy.codeSignInTitle
        case .signUp: return SignInCopy.signUpTitle
        case .reset: return SignInCopy.resetTitle
        }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 20) {
            Text(title).font(.title.bold()).accessibilityAddTraits(.isHeader)
            switch flow.step {
            case .phone: phoneStep
            case .code(let sent): codeStep(sent)
            case .details: detailsStep
            }
            footer
        }
        .disabled(flow.isBusy)
        .onChange(of: flow.focusToken) { _, _ in
            switch flow.focus {
            case .error?: anchored = .error
            case .resend?: anchored = .resend
            default: anchored = nil
            }
            if let note = flow.notice { AccessibilityNotification.Announcement(note).post() }
        }
    }

    private var feedback: some View {
        Group {
            if let message = flow.message {
                Text(message).font(.subheadline).foregroundStyle(.red).fixedSize(horizontal: false, vertical: true)
                    .accessibilityFocused($anchored, equals: .error)
                    .accessibilityIdentifier("signin.error")
            } else if let note = flow.notice {
                Text(note).font(.subheadline).foregroundStyle(.secondary).accessibilityIdentifier("signin.notice.inline")
            }
        }
    }

    private var phoneField: some View {
        AuthFieldBox(label: SignInCopy.phoneLabel) {
            Text("+1").foregroundStyle(.secondary).accessibilityHidden(true)
            KeypadField(label: SignInCopy.phoneLabel, placeholder: "(415) 555-0101", text: Binding(get: { flow.phone }, set: { flow.setPhone($0) }), alignment: .natural,
                        keyboard: .phonePad, contentType: flow.intent == .login ? .username : .telephoneNumber, focusOnAppear: flow.focusToken > 0,
                        identifier: "signin.phone", format: formatPhone)
                .id(flow.focusToken)
        }
    }

    private var phoneStep: some View {
        VStack(alignment: .leading, spacing: 16) {
            phoneField
            if flow.intent == .login {
                PasswordField(label: SignInCopy.passwordLabel, identifier: "signin.password", contentType: .password, text: $password,
                              onSubmit: { Task { await login() } })
                HStack {
                    Spacer()
                    Button(SignInCopy.forgot) { switchTo(.reset) }.font(.subheadline).foregroundStyle(Color.accentColor).frame(minHeight: 44)
                        .accessibilityIdentifier("signin.forgot")
                }
                .padding(.top, -12)
                feedback
                PrimaryButton(title: SignInCopy.signIn, id: "signin.submit", disabled: !flow.canLogin(passwordFilled: !password.isEmpty)) { await login() }
                HStack(spacing: 12) {
                    Rectangle().fill(.quaternary).frame(height: 1)
                    Text(SignInCopy.or).font(.footnote).foregroundStyle(.secondary)
                    Rectangle().fill(.quaternary).frame(height: 1)
                }
                OutlineButton(title: SignInCopy.textCode, id: "signin.textCode") { switchTo(.code) }
            } else {
                feedback
                PrimaryButton(title: SignInCopy.sendCode, id: "signin.continue", disabled: !flow.canSend) { await send() }
            }
        }
    }

    private func codeStep(_ sent: PhoneCodeSent) -> some View {
        VStack(alignment: .leading, spacing: 16) {
            Text(SignInCopy.sentTo(SignInCopy.destination(sent))).foregroundStyle(.secondary).accessibilityIdentifier("signin.sentTo")
            CodeBoxes(text: Binding(get: { flow.code }, set: { flow.setCode($0) })).id(flow.focusToken)
            feedback
            PrimaryButton(title: SignInCopy.verify, id: "signin.verify", disabled: !flow.canVerify) { await verify() }
            TimelineView(.periodic(from: .now, by: 1)) { context in
                let wait = flow.resendWait(now: context.date)
                HStack {
                    Button { Task { await resend() } } label: {
                        Text(wait > 0 ? SignInCopy.resendIn(wait) : SignInCopy.resendCode).frame(minHeight: 44)
                    }
                    .disabled(flow.isBusy || wait > 0)
                    .accessibilityFocused($anchored, equals: .resend)
                    .accessibilityIdentifier("signin.resend")
                    Spacer()
                    Button { flow.editNumber() } label: { Text(SignInCopy.changeNumber).frame(minHeight: 44) }.accessibilityIdentifier("signin.changeNumber")
                }
                .font(.subheadline)
            }
        }
    }

    private var detailsStep: some View {
        VStack(alignment: .leading, spacing: 16) {
            AuthFieldBox(label: SignInCopy.nameLabel) {
                KeypadField(label: SignInCopy.nameLabel, placeholder: "", text: $name, alignment: .natural, keyboard: .default, contentType: .name,
                            focusOnAppear: true, capitalization: .words, identifier: "signin.name")
            }
            PasswordField(label: SignInCopy.passwordLabel, identifier: "signin.newPassword", contentType: .newPassword, text: $newPassword,
                          onSubmit: { Task { await complete() } })
            feedback
            PrimaryButton(title: SignInCopy.createAccount, id: "signin.create",
                          disabled: !flow.canComplete(nameFilled: !name.trimmingCharacters(in: .whitespaces).isEmpty, passwordFilled: !newPassword.isEmpty)) { await complete() }
        }
    }

    private var footer: some View {
        HStack(spacing: 4) {
            Spacer()
            switch flow.intent {
            case .login:
                Text(SignInCopy.newHere).foregroundStyle(.secondary)
                Button(SignInCopy.signUp) { switchTo(.signUp) }.foregroundStyle(Color.accentColor).accessibilityIdentifier("signin.signUp")
            case .signUp:
                Text(SignInCopy.haveAccount).foregroundStyle(.secondary)
                Button(SignInCopy.signIn) { switchTo(.login) }.foregroundStyle(Color.accentColor).accessibilityIdentifier("signin.backToSignIn")
            case .code, .reset:
                Button(SignInCopy.backToSignIn) { switchTo(.login) }.foregroundStyle(Color.accentColor).accessibilityIdentifier("signin.backToSignIn")
            }
            Spacer()
        }
        .font(.subheadline)
        .frame(minHeight: 44)
    }

    private func switchTo(_ intent: SignInFlow.Intent) {
        password = ""
        name = ""
        newPassword = ""
        flow.go(intent)
    }

    private func login() async {
        guard let ticket = flow.beginLogin(passwordFilled: !password.isEmpty) else { return }
        let generation = session.signInGeneration
        let result: Result<AuthSignedIn, APIError>
        do throws(APIError) { result = .success(try await session.api.run(.authSignIn, AuthSignInInput(phone: ticket.phone, password: password))) } catch { result = .failure(error) }
        guard let signedIn = flow.finishLogin(ticket, result), applies(generation) else { return }
        password = ""
        await session.signedIn(signedIn)
    }

    private func send() async {
        guard let ticket = flow.beginSend() else { return }
        await deliver(ticket)
    }

    private func resend() async {
        guard let ticket = flow.beginResend(now: Date()) else { return }
        await deliver(ticket)
    }

    private func deliver(_ ticket: SignInFlow.Ticket) async {
        let result: Result<PhoneCodeSent, APIError>
        do throws(APIError) { result = .success(try await CodeFlowGateway.send(session, phone: ticket.phone, intent: ticket.intent)) } catch { result = .failure(error) }
        flow.finishSend(ticket, result)
    }

    private func verify() async {
        guard let ticket = flow.beginVerify(), let code = ticket.code else { return }
        let generation = session.signInGeneration
        let result: Result<SignInFlow.Verified, APIError>
        do throws(APIError) { result = .success(try await CodeFlowGateway.verify(session, phone: ticket.phone, code: code, intent: ticket.intent)) } catch { result = .failure(error) }
        guard case .session(let signedIn, let resetting)? = flow.finishVerify(ticket, result, now: Date()), applies(generation) else { return }
        await session.signedIn(signedIn, resetting: resetting)
    }

    private func complete() async {
        guard let ticket = flow.beginComplete(nameFilled: !name.trimmingCharacters(in: .whitespaces).isEmpty, passwordFilled: !newPassword.isEmpty, now: Date()), let token = ticket.token else { return }
        let generation = session.signInGeneration
        let result: Result<AuthSignedIn, APIError>
        do throws(APIError) { result = .success(try await CodeFlowGateway.complete(session, token: token, name: name.trimmingCharacters(in: .whitespaces), password: newPassword)) } catch { result = .failure(error) }
        guard let signedIn = flow.finishComplete(ticket, result), applies(generation) else { return }
        newPassword = ""
        await session.signedIn(signedIn)
    }

    private func applies(_ generation: Int) -> Bool { generation == session.signInGeneration && session.phase == .signedOut }
}

struct SetPasswordScreen: View {
    let account: Account
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @State private var password = ""
    @State private var error: String?
    @State private var busy = false

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    TextField(auth("phoneLabel", "Mobile number"), text: .constant(account.phoneText ?? account.phone ?? ""))
                        .textContentType(.username)
                        .foregroundStyle(.secondary)
                        .disabled(true)
                    KeypadField(label: auth("newPasswordLabel", "Password"), placeholder: auth("newPasswordLabel", "Password"), text: $password, alignment: .natural,
                                keyboard: .default, contentType: .newPassword, focusOnAppear: true, capitalization: .none, autocorrect: false,
                                identifier: "password.new", secure: true, onSubmit: { Task { await save() } })
                } header: {
                    if let error {
                        Text(error).font(.subheadline).foregroundStyle(.red).textCase(nil).fixedSize(horizontal: false, vertical: true)
                            .accessibilityIdentifier("password.error")
                    }
                } footer: {
                    Text(auth("passwordRule", "At least 8 characters. Your iPhone can save it, so next time you sign in with Face ID."))
                }
                Section {
                    Button(busy ? auth("working", "Please wait…") : (resetting ? SignInCopy.setNewPassword : auth("savePassword", "Save password"))) { Task { await save() } }
                        .disabled(busy || password.isEmpty)
                        .accessibilityIdentifier("password.save")
                }
                Section { DifferentNumberButton() }.listRowBackground(Color.clear)
            }
            .navigationTitle(resetting ? SignInCopy.newPasswordTitle : auth("setPasswordTitle", "Choose a password"))
        }
    }

    private var resetting: Bool { session.resettingPassword || account.resettingPassword == true }

    private func save() async {
        guard !busy, !password.isEmpty else { return }
        guard password.count >= 8 else {
            error = Labels.shared.errorReason("weak_password") ?? "Use at least 8 characters."
            return
        }
        busy = true
        error = nil
        defer { busy = false }
        let finishing = resetting
        let lapsedPhone = account.phone
        let generation = session.signInGeneration
        do throws(APIError) {
            if finishing {
                let fresh = try await session.api.run(.authCompleteReset, AuthCompleteResetInput(password: password))
                guard generation == session.signInGeneration else { return }
                password = ""
                await session.signedIn(fresh)
                toasts.success(auth("passwordChanged", "Password changed"))
            } else {
                _ = try await session.api.run(.accountSetPassword, SetPasswordInput(password: password))
                await session.passwordSaved()
            }
        } catch {
            if finishing, error.isUnauthorized || error.reason == "reset_required" {
                if generation == session.signInGeneration || session.phase == .signedOut { session.settleSignedOut(notice: SignInCopy.resetLapsed, phone: lapsedPhone) }
                return
            }
            guard generation == session.signInGeneration else { return }
            self.error = error.message
        }
    }
}

struct DifferentNumberButton: View {
    @Environment(SessionStore.self) private var session

    var body: some View {
        Button { session.useDifferentNumber() } label: { Text(auth("differentNumber", "Not you? Use a different number")).frame(minHeight: 44) }
            .font(.footnote)
            .foregroundStyle(.secondary)
            .frame(maxWidth: .infinity)
            .accessibilityIdentifier("signin.differentNumber")
    }
}
