import SwiftUI
import VamoKit

struct SignInView: View {
    var inSheet = false
    @Environment(SessionStore.self) private var session

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                if !inSheet {
                    Text("Vamoverse")
                        .font(.title.bold())
                        .foregroundStyle(Color.accentColor)
                        .padding(.top, 40)
                }
                if let notice = session.signedOutNotice {
                    Text(notice)
                        .font(.subheadline)
                        .padding(12)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .background(Color.orange.opacity(0.15), in: RoundedRectangle(cornerRadius: 10))
                        .accessibilityIdentifier("signin.notice")
                }
                PhoneSignInForm()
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

private func field(_ label: String, @ViewBuilder content: () -> some View) -> some View {
    VStack(alignment: .leading, spacing: 6) {
        Text(label).font(.subheadline.weight(.medium))
        content()
            .frame(height: 22)
            .padding(12)
            .background(RoundedRectangle(cornerRadius: 12).strokeBorder(.quaternary))
    }
}

private func primary(_ title: String, id: String, disabled: Bool, action: @escaping @MainActor () async -> Void) -> some View {
    Button { Task { await action() } } label: { Text(title).frame(maxWidth: .infinity) }
        .buttonStyle(.borderedProminent)
        .controlSize(.large)
        .disabled(disabled)
        .accessibilityIdentifier(id)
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

private struct PhoneSignInForm: View {
    enum Step: Equatable {
        case phone
        case password(phone: String, phoneText: String)
        case code(PhoneCodeSent, purpose: String)
    }

    @Environment(SessionStore.self) private var session
    @State private var step: Step = .phone
    @State private var phone = ""
    @State private var password = ""
    @State private var code = ""
    @State private var error: String?
    @State private var info: String?
    @State private var busy = false

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            if let error, !isPasswordStep {
                Text(error).font(.subheadline).foregroundStyle(.red).fixedSize(horizontal: false, vertical: true).accessibilityIdentifier("signin.error")
            } else if let info {
                Text(info).font(.subheadline).foregroundStyle(.green).accessibilityIdentifier("signin.codeSent")
            }
            switch step {
            case .phone: phoneStep
            case .password(let phone, let phoneText): passwordStep(phone: phone, phoneText: phoneText)
            case .code(let sent, let purpose): codeStep(sent, purpose: purpose)
            }
        }
        .disabled(busy)
        .onChange(of: password) { _, _ in if isPasswordStep { error = nil } }
    }

    private var phoneStep: some View {
        VStack(alignment: .leading, spacing: 16) {
            VStack(alignment: .leading, spacing: 6) {
                Text(auth("title", "Sign in or sign up")).font(.title2.bold())
                Text(auth("subtitle", "Enter your mobile number. New here? We’ll text you a code.")).foregroundStyle(.secondary)
            }
            field(auth("phoneLabel", "Mobile number")) {
                KeypadField(label: auth("phoneLabel", "Mobile number"), placeholder: "(415) 555-0100", text: $phone, alignment: .natural,
                            keyboard: .phonePad, contentType: .username, identifier: "signin.phone", format: formatPhone)
            }
            primary(busy ? auth("working", "Please wait…") : auth("continue", "Continue"), id: "signin.continue",
                    disabled: phone.trimmingCharacters(in: .whitespaces).isEmpty) { await start() }
        }
    }

    private var isPasswordStep: Bool { if case .password = step { true } else { false } }

    private func passwordStep(phone: String, phoneText: String) -> some View {
        VStack(alignment: .leading, spacing: 16) {
            Text(auth("passwordTitle", "Welcome back")).font(.title2.bold())
            HStack {
                Text(phoneText).font(.subheadline)
                Spacer()
                Button { reset() } label: { Text(auth("changeNumber", "Change number")).frame(minHeight: 44) }.font(.subheadline).accessibilityIdentifier("signin.changeNumber")
            }
            field(auth("passwordLabel", "Password")) {
                KeypadField(label: auth("passwordLabel", "Password"), placeholder: "", text: $password, alignment: .natural, keyboard: .default,
                            contentType: .password, focusOnAppear: true, capitalization: .none, autocorrect: false, identifier: "signin.password",
                            secure: true, onSubmit: { Task { await signIn(phone: phone) } })
            }
            if let error {
                Text(error).font(.subheadline).foregroundStyle(.red).fixedSize(horizontal: false, vertical: true).accessibilityIdentifier("signin.error")
            }
            primary(busy ? auth("working", "Please wait…") : auth("signIn", "Sign in"), id: "signin.submit", disabled: password.isEmpty) { await signIn(phone: phone) }
            HStack {
                Button { Task { await sendCode(phone: phone, purpose: "signIn") } } label: { Text(auth("textCode", "Text me a code instead")).frame(minHeight: 44) }
                    .accessibilityIdentifier("signin.textCode")
                Spacer()
                Button { Task { await sendCode(phone: phone, purpose: "resetPassword") } } label: { Text(auth("forgot", "Forgot password?")).frame(minHeight: 44) }
                    .accessibilityIdentifier("signin.forgot")
            }
            .font(.subheadline)
        }
    }

    private func codeStep(_ sent: PhoneCodeSent, purpose: String) -> some View {
        VStack(alignment: .leading, spacing: 16) {
            Text(auth("codeTitle", "Enter the code")).font(.title2.bold())
            Text(auth("codeSentTo", ["phone": sent.phoneText ?? sent.phone], "We texted a 6-digit code to \(sent.phoneText ?? sent.phone).")).font(.subheadline)
            field(auth("codeLabel", "6-digit code")) {
                KeypadField(label: auth("codeLabel", "6-digit code"), placeholder: "123456", text: $code, alignment: .natural,
                            keyboard: .numberPad, contentType: .oneTimeCode, focusOnAppear: true, identifier: "signin.code")
            }
            .onChange(of: code) { _, value in
                if value.count == 6, value.allSatisfy(\.isNumber), !busy { Task { await verify(sent.phone, purpose: purpose) } }
            }
            primary(busy ? auth("checking", "Checking…") : auth("verify", "Continue"), id: "signin.verify", disabled: code.isEmpty) { await verify(sent.phone, purpose: purpose) }
            TimelineView(.periodic(from: .now, by: 1)) { context in
                let wait = Int(sent.resendAt.timeIntervalSince(context.date).rounded(.up))
                HStack {
                    Button { Task { await resend(sent.phone, purpose: purpose) } } label: {
                        Text(wait > 0 ? auth("resendIn", ["seconds": "\(wait)"], "Send again in \(wait)s") : auth("resend", "Send again")).frame(minHeight: 44)
                    }
                    .disabled(wait > 0)
                    .accessibilityIdentifier("signin.resend")
                    Spacer()
                    Button { reset() } label: { Text(auth("changeNumber", "Change number")).frame(minHeight: 44) }.accessibilityIdentifier("signin.changeNumber")
                }
                .font(.subheadline)
            }
        }
    }

    private func reset() {
        step = .phone
        password = ""
        code = ""
        error = nil
        info = nil
    }

    private func attempt(_ work: @MainActor () async throws(APIError) -> Void) async {
        busy = true
        error = nil
        info = nil
        defer { busy = false }
        do throws(APIError) { try await work() } catch { self.error = error.message; failed(error) }
    }

    private func failed(_ error: APIError) {
        guard case .code(let sent, let purpose) = step else { return }
        if error.reason == "resend_too_soon", let resendAt = error.detail("resendAt").flatMap(VamoJSON.parseDate) {
            step = .code(PhoneCodeSent(phone: sent.phone, phoneText: sent.phoneText, expiresAt: sent.expiresAt, resendAt: resendAt,
                                       attemptsLeft: sent.attemptsLeft), purpose: purpose)
            return
        }
        code = ""
        if ["code_expired", "too_many_attempts", "no_code"].contains(error.reason ?? "") { step = .phone }
    }

    private func start() async {
        await attempt { () async throws(APIError) in
            let started = try await session.api.run(.authStart, AuthPhoneInput(phone: phone))
            if started.step == "password" {
                password = ""
                step = .password(phone: started.phone, phoneText: started.phoneText ?? started.phone)
            } else if let sent = started.code {
                code = ""
                step = .code(sent, purpose: "signUp")
            }
        }
    }

    private func signIn(phone: String) async {
        guard !busy, !password.isEmpty else { return }
        await attempt { () async throws(APIError) in
            let result = try await session.api.run(.authSignIn, AuthSignInInput(phone: phone, password: password))
            await session.signedIn(result)
        }
    }

    private func sendCode(phone: String, purpose: String) async {
        await attempt { () async throws(APIError) in
            let sent = try await session.api.run(.authSendCode, AuthSendCodeInput(phone: phone, purpose: purpose))
            code = ""
            step = .code(sent, purpose: purpose)
        }
    }

    private func resend(_ phone: String, purpose: String) async {
        if purpose == "signUp" {
            await attempt { () async throws(APIError) in
                let started = try await session.api.run(.authStart, AuthPhoneInput(phone: phone))
                if let sent = started.code { code = ""; step = .code(sent, purpose: purpose) }
            }
        } else {
            await sendCode(phone: phone, purpose: purpose)
        }
        if error == nil { info = auth("codeSent", "Code sent") }
    }

    private func verify(_ phone: String, purpose: String) async {
        guard !busy, !code.isEmpty else { return }
        await attempt { () async throws(APIError) in
            let result = try await session.api.run(.authVerifyCode, AuthVerifyCodeInput(phone: phone, code: code))
            await session.signedIn(result, resetting: purpose == "resetPassword")
        }
    }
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
                    Button(busy ? auth("working", "Please wait…") : auth("savePassword", "Save password")) { Task { await save() } }
                        .disabled(busy || password.isEmpty)
                        .accessibilityIdentifier("password.save")
                }
                Section { DifferentNumberButton() }.listRowBackground(Color.clear)
            }
            .navigationTitle(resetting ? auth("newPasswordTitle", "Set a new password") : auth("setPasswordTitle", "Choose a password"))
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
        do throws(APIError) {
            _ = try await session.api.run(.accountSetPassword, SetPasswordInput(password: password))
            let changed = resetting
            await session.passwordSaved()
            if changed { toasts.success(auth("passwordChanged", "Password changed")) }
        } catch {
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
