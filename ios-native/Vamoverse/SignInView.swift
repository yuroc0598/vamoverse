import SwiftUI
import VamoKit
import Combine

struct SignInView: View {
    var inSheet = false
    @Environment(SessionStore.self) private var session

    var body: some View {
        GeometryReader { proxy in
            ScrollViewReader { reader in
                ScrollView {
                    VStack(spacing: 0) {
                        SignInPage(phone: session.retainedPhone.map(formatPhone) ?? "", topInset: 17, minHeight: proxy.size.height + proxy.safeAreaInsets.bottom)
                        legal.id("signin.bottom")
                    }
                }
                .onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardWillHideNotification)) { _ in
                    withAnimation { reader.scrollTo("signin.top", anchor: .top) }
                }
                .dismissKeyboardOnTapOutside()
            }
        }
        .background(EP.white.ignoresSafeArea())
        .epNavigationBar()
        .toolbar(.hidden, for: .navigationBar)
        .scrollDismissesKeyboard(.interactively)
    }

    private var legal: some View {
        VStack(spacing: 4) {
            if AppConfig.usesDevSignIn {
                Text("Server: \(session.api.baseURL.absoluteString)").font(.caption2).epText(.secondary)
            }
        }
        .frame(maxWidth: .infinity)
        .background(EP.white)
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

private let authControlHeight = CGFloat(EmeraldPearl.Geometry.authFieldHeight)

private struct AuthHero: View {
    let title: String
    let subtitle: String?
    let topInset: CGFloat
    var tall = false

    var body: some View {
        VStack(alignment: .leading, spacing: 22) {
            BrandMark()
            VStack(alignment: .leading, spacing: 6) {
                EPHeader(title: title, size: .auth)
                if let subtitle {
                    Text(subtitle).font(.subheadline).epText(.secondary).fixedSize(horizontal: false, vertical: true)
                        .accessibilityIdentifier("signin.sentTo")
                }
            }
        }
        .padding(.top, topInset)
        .padding(.bottom, 16)
        .padding(.horizontal, EmeraldPearl.Geometry.headerPadding)
        .frame(maxWidth: .infinity, minHeight: tall ? 177 : 145, alignment: .topLeading)
        .background(EP.hero.ignoresSafeArea(edges: .top))
        .overlay(alignment: .bottom) { Rectangle().fill(EP.hairline).frame(height: 1).accessibilityHidden(true) }
    }
}

private struct BrandMark: View {
    var body: some View {
        HStack(spacing: 9) {
            ZStack {
                RoundedRectangle(cornerRadius: 8, style: .continuous).fill(EP.white)
                Path { path in
                    path.move(to: CGPoint(x: 7.9, y: 8.2))
                    path.addLine(to: CGPoint(x: 12.5, y: 16.7))
                    path.addLine(to: CGPoint(x: 17.1, y: 8.2))
                }
                .stroke(EP.green, style: StrokeStyle(lineWidth: 2, lineCap: .round, lineJoin: .round))
            }
            .frame(width: 25, height: 25)
            .accessibilityHidden(true)
            Text("Vamoverse")
                .font(.subheadline.weight(.bold))
                .foregroundStyle(EP.ink)
                .accessibilityIdentifier("signin.brandWord")
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Vamoverse")
    }
}

private struct AuthFieldBox<Content: View>: View {
    let label: String
    var focused = false
    var darkLabel = false
    var spacing: CGFloat = 8
    var tapFocus: Binding<Bool>? = nil
    @ViewBuilder let content: Content

    var body: some View {
        VStack(alignment: .leading, spacing: 7) {
            Text(label).font(.footnote.weight(.medium)).epText(darkLabel ? .primary : .secondary)
            EPFieldBox(size: .auth, focused: focused) {
                HStack(spacing: spacing) { content }
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .frame(height: CGFloat(EmeraldPearl.Geometry.authFieldHeight))
                    .contentShape(Rectangle())
                    .onTapGesture { tapFocus?.wrappedValue = true }
            }
            .modifier(TapToFocus(focus: tapFocus))
        }
    }
}

private struct AuthPrefix: View {
    var body: some View {
        HStack(spacing: 0) {
            Text("+1")
                .font(.system(size: 15, weight: .semibold))
                .foregroundStyle(EP.ink)
                .padding(.leading, 2)
            Rectangle()
                .fill(Color(ep: EmeraldPearl.fieldBoundary(on: .white)))
                .frame(width: EmeraldPearl.Geometry.hairline, height: 20)
                .offset(x: 13)
                .padding(.trailing, 10)
                .accessibilityHidden(true)
        }
        .fixedSize()
        .accessibilityHidden(true)
        .allowsHitTesting(false)
    }
}

private struct PrimaryButton: View {
    let title: String
    let id: String
    let disabled: Bool
    let action: @MainActor () async -> Void

    var body: some View {
        Button { Task { await action() } } label: { Text(title).frame(maxWidth: .infinity, minHeight: authControlHeight) }
            .buttonStyle(EPButtonStyle(role: .primary))
            .disabled(disabled)
            .padding(.top, 8)
            .accessibilityIdentifier(id)
    }
}

private struct OutlineButton: View {
    let title: String
    let id: String
    let action: @MainActor () -> Void

    var body: some View {
        Button { action() } label: { Text(title).frame(maxWidth: .infinity, minHeight: authControlHeight) }
            .buttonStyle(EPButtonStyle(role: .outlined))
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
    var focusOut: (@MainActor (Bool) -> Void)? = nil
    @State private var reveal = false
    @State private var toggles = 0
    @State private var focused = false

    var body: some View {
        AuthFieldBox(label: label, focused: focused) {
            KeypadField(label: label, placeholder: "", text: $text, alignment: .natural, keyboard: .default, contentType: contentType,
                        focusOnAppear: focus || toggles > 0, capitalization: .none, autocorrect: false, identifier: identifier, secure: !reveal, onSubmit: onSubmit,
                        isFocused: Binding(get: { focused }, set: { focused = $0; focusOut?($0) }))
                .id(toggles)
            Button { reveal.toggle(); toggles += 1; focused = false } label: {
                Image(systemName: reveal ? "eye.slash" : "eye").foregroundStyle(EP.ink).frame(width: 44, height: 44)
            }
            .accessibilityLabel(reveal ? SignInCopy.hidePassword : SignInCopy.showPassword)
            .accessibilityIdentifier("\(identifier).reveal")
        }
    }
}

private struct CodeBoxes: View {
    @Binding var text: String
    @State private var wantFocus = false

    var body: some View {
        ZStack {
            HStack(spacing: 8) {
                ForEach(0..<SignInFlow.codeLength, id: \.self) { index in
                    let digit = index < text.count ? String(Array(text)[index]) : ""
                    let active = index == min(text.count, SignInFlow.codeLength - 1)
                    let shape = RoundedRectangle(cornerRadius: 8, style: .continuous)
                    Text(digit).font(.title3.weight(.semibold)).monospacedDigit().frame(width: 53, height: 53)
                        .background(shape.fill(EP.white))
                        .overlay(shape.strokeBorder(active ? EP.green : EP.mint, lineWidth: active ? 2 : 1))
                }
            }
            .accessibilityHidden(true)
            .contentShape(Rectangle())
            .onTapGesture { wantFocus = true }
            KeypadField(label: SignInCopy.codeLabel, placeholder: "", text: $text, alignment: .natural, keyboard: .numberPad, contentType: .oneTimeCode,
                        focusOnAppear: true, identifier: "signin.code", format: SignInFlow.normalizeCode, isFocused: $wantFocus)
                .frame(maxWidth: .infinity, minHeight: 53, maxHeight: 53)
                .opacity(0.011)
        }
        .contentShape(Rectangle())
        .onTapGesture { wantFocus = true }
    }
}

private struct SignInPage: View {
    private enum Anchor: Hashable { case error, resend }

    @Environment(SessionStore.self) private var session
    let topInset: CGFloat
    let minHeight: CGFloat
    @State private var flow: SignInFlow
    @State private var password = ""
    @State private var name = ""
    @State private var newPassword = ""
    @State private var phoneFocused = false
    @State private var nameFocused = false
    @State private var focusedField: String?
    @AccessibilityFocusState private var anchored: Anchor?

    init(phone: String = "", topInset: CGFloat = 0, minHeight: CGFloat = 0) {
        _flow = State(initialValue: SignInFlow(phone: phone))
        self.topInset = topInset
        self.minHeight = minHeight
    }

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

    private var subtitle: String? {
        if case .code(let sent) = flow.step { return SignInCopy.sentTo(SignInCopy.destination(sent)) }
        return nil
    }

    private var isCodeStep: Bool {
        if case .code = flow.step { return true }
        return false
    }

    var body: some View {
        ScrollViewReader { stepReader in
            VStack(spacing: 0) {
                AuthHero(title: title, subtitle: subtitle, topInset: topInset, tall: isCodeStep)
                EPSheet {
                VStack(alignment: .leading, spacing: 16) {
                    if let notice = session.signedOutNotice {
                        Text(notice)
                            .font(.subheadline)
                            .padding(12)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .background(EP.tintMint, in: RoundedRectangle(cornerRadius: EmeraldPearl.Geometry.controlRadius, style: .continuous))
                            .accessibilityIdentifier("signin.notice")
                    }
                    switch flow.step {
                    case .phone: phoneStep
                    case .code(let sent): codeStep(sent)
                    case .details: detailsStep
                    }
                    Spacer(minLength: 16)
                    footer
                }
                .epSheetPadding()
                .padding(.top, 17)
                .padding(.bottom, 7)
                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
            }
        }
        .frame(minHeight: minHeight, alignment: .top)
        .id("signin.top")
        .onChange(of: flow.step) { _, _ in
            withAnimation { stepReader.scrollTo("signin.top", anchor: .top) }
        }
        .disabled(flow.isBusy)
        .onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardWillShowNotification)) { _ in
            if let id = focusedField { withAnimation { stepReader.scrollTo(id == "signin.passwordField" ? "signin.submit" : id, anchor: .bottom) } }
        }
        .onChange(of: session.retainedPhone.map(formatPhone) ?? "", initial: true) { _, phone in
            if flow.phone.isEmpty, !phone.isEmpty { flow.setPhone(phone) }
        }
        .onChange(of: phoneFocused) { _, focused in
            if focused { focusedField = "signin.phoneField" }
        }
        .onChange(of: flow.focusToken) { _, _ in
            phoneFocused = false
            nameFocused = false
            switch flow.focus {
            case .error?: anchored = .error
            case .resend?: anchored = .resend
            default: anchored = nil
            }
            if let note = flow.notice { AccessibilityNotification.Announcement(note).post() }
        }
        }
    }

    private var feedback: some View {
        Group {
            if let message = flow.message {
                Text(message).font(.footnote).epText(.destructive).fixedSize(horizontal: false, vertical: true)
                    .accessibilityFocused($anchored, equals: .error)
                    .accessibilityIdentifier("signin.error")
                    .padding(.top, 8)
            } else if let note = flow.notice {
                Text(note).font(.footnote).epText(.secondary).accessibilityIdentifier("signin.notice.inline")
                    .padding(.top, 8)
            }
        }
    }

    private var phoneField: some View {
        AuthFieldBox(label: SignInCopy.phoneLabel, focused: phoneFocused, spacing: 10, tapFocus: $phoneFocused) {
            AuthPrefix()
            KeypadField(label: SignInCopy.phoneLabel, placeholder: "(555) 010-0123", text: Binding(get: { flow.phone }, set: { flow.setPhone($0) }), alignment: .natural,
                        keyboard: .phonePad, contentType: flow.intent == .login ? .username : .telephoneNumber, focusOnAppear: flow.focusToken > 0 || flow.intent == .code || flow.intent == .signUp,
                        identifier: "signin.phone", format: formatPhone, isFocused: $phoneFocused)
                .id(flow.focusToken)
        }
        .id("signin.phoneField")
    }

    private var phoneStep: some View {
        VStack(alignment: .leading, spacing: 16) {
            phoneField
            if flow.intent == .login {
                VStack(alignment: .leading, spacing: 0) {
                PasswordField(label: SignInCopy.passwordLabel, identifier: "signin.password", contentType: .password, text: $password,
                              onSubmit: { Task { await login() } }, focusOut: { if $0 { focusedField = "signin.passwordField" } })
                    .id("signin.passwordField")
                HStack {
                    Spacer()
                    Button(SignInCopy.forgot) { switchTo(.reset) }.font(.footnote.weight(.semibold)).epText(.accent)
                        .accessibilityIdentifier("signin.forgot")
                }
                .padding(.top, 8.5)
                if flow.message != nil || flow.notice != nil {
                    feedback
                }
                PrimaryButton(title: SignInCopy.signIn, id: "signin.submit", disabled: !flow.canLogin(passwordFilled: !password.isEmpty)) { await login() }
                    .padding(.top, 18)
                HStack(spacing: 12) {
                    EPHairline()
                    Text(SignInCopy.or).font(.footnote).epText(.secondary)
                    EPHairline()
                }
                .padding(.top, 16)
                OutlineButton(title: SignInCopy.textCode, id: "signin.textCode") { switchTo(.code) }
                    .padding(.top, 19)
                }
            } else {
                if flow.message != nil || flow.notice != nil {
                    feedback
                }
                PrimaryButton(title: SignInCopy.sendCode, id: "signin.continue", disabled: !flow.canSend) { await send() }
            }
        }
    }

    private func codeStep(_ sent: PhoneCodeSent) -> some View {
        VStack(alignment: .leading, spacing: 16) {
            CodeBoxes(text: Binding(get: { flow.code }, set: { flow.setCode($0) })).id(flow.focusToken)
            if flow.message != nil || flow.notice != nil {
                feedback
            }
            PrimaryButton(title: SignInCopy.verify, id: "signin.verify", disabled: !flow.canVerify) { await verify() }
            TimelineView(.periodic(from: .now, by: 1)) { context in
                let wait = flow.resendWait(now: context.date)
                HStack {
                    Button { Task { await resend() } } label: {
                        Text(wait > 0 ? SignInCopy.resendIn(wait) : SignInCopy.resendCode).epText(flow.isBusy ? .secondary : .accent).frame(minHeight: 44, alignment: .top)
                    }
                    .disabled(flow.isBusy || wait > 0)
                    .accessibilityFocused($anchored, equals: .resend)
                    .accessibilityIdentifier("signin.resend")
                    Spacer()
                    Button { flow.editNumber() } label: { Text(SignInCopy.changeNumber).epText(.accent).frame(minHeight: 44, alignment: .top) }.accessibilityIdentifier("signin.changeNumber")
                }
                .font(.subheadline.weight(.bold))
            }
            .padding(.top, -1)
        }
    }

    private var detailsStep: some View {
        VStack(alignment: .leading, spacing: 16) {
            AuthFieldBox(label: SignInCopy.nameLabel, focused: nameFocused, darkLabel: true) {
                KeypadField(label: SignInCopy.nameLabel, placeholder: "", text: $name, alignment: .natural, keyboard: .default, contentType: .name,
                            focusOnAppear: false, capitalization: .words, identifier: "signin.name", isFocused: $nameFocused)
            }
            PasswordField(label: SignInCopy.passwordLabel, identifier: "signin.newPassword", contentType: .newPassword, text: $newPassword,
                          onSubmit: { Task { await complete() } })
            if flow.message != nil || flow.notice != nil {
                feedback
            }
            PrimaryButton(title: SignInCopy.createAccount, id: "signin.create",
                          disabled: !flow.canComplete(nameFilled: !name.trimmingCharacters(in: .whitespaces).isEmpty, passwordFilled: !newPassword.isEmpty)) { await complete() }
        }
    }

    private var footer: some View {
        HStack(spacing: 4) {
            Spacer()
            switch flow.intent {
            case .login:
                Text(SignInCopy.newHere).epText(.secondary)
                Button(SignInCopy.signUp) { switchTo(.signUp) }.fontWeight(.bold).epText(.accent).accessibilityIdentifier("signin.signUp")
            case .signUp:
                Text(SignInCopy.haveAccount).epText(.secondary)
                Button(SignInCopy.signIn) { switchTo(.login) }.fontWeight(.bold).epText(.accent).accessibilityIdentifier("signin.backToSignIn")
            case .code, .reset:
                Button(SignInCopy.backToSignIn) { switchTo(.login) }.fontWeight(.bold).epText(.accent).accessibilityIdentifier("signin.backToSignIn")
            }
            Spacer()
        }
        .font(.system(size: 14))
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
        watch(ticket)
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
        watch(ticket)
        let result: Result<PhoneCodeSent, APIError>
        do throws(APIError) { result = .success(try await CodeFlowGateway.send(session.api, phone: ticket.phone, intent: ticket.intent)) } catch { result = .failure(error) }
        flow.finishSend(ticket, result)
    }

    private func verify() async {
        guard let ticket = flow.beginVerify(), let code = ticket.code else { return }
        watch(ticket)
        let generation = session.signInGeneration
        let result: Result<SignInFlow.Verified, APIError>
        do throws(APIError) { result = .success(try await CodeFlowGateway.verify(session.api, phone: ticket.phone, code: code, intent: ticket.intent)) } catch { result = .failure(error) }
        guard case .session(let signedIn, let resetting)? = flow.finishVerify(ticket, result, now: Date()), applies(generation) else { return }
        await session.signedIn(signedIn, resetting: resetting)
    }

    private func complete() async {
        guard let ticket = flow.beginComplete(nameFilled: !name.trimmingCharacters(in: .whitespaces).isEmpty, passwordFilled: !newPassword.isEmpty, now: Date()), let token = ticket.token else { return }
        watch(ticket)
        let generation = session.signInGeneration
        let result: Result<AuthSignedIn, APIError>
        do throws(APIError) { result = .success(try await CodeFlowGateway.complete(session.api, token: token, name: name.trimmingCharacters(in: .whitespaces), password: newPassword)) } catch { result = .failure(error) }
        guard let signedIn = flow.finishComplete(ticket, result), applies(generation) else { return }
        newPassword = ""
        await session.signedIn(signedIn)
    }

    private func applies(_ generation: Int) -> Bool { generation == session.signInGeneration && session.phase == .signedOut }

    private func watch(_ ticket: SignInFlow.Ticket) {
        Task {
            try? await Task.sleep(for: .seconds(30))
            _ = flow.expireBusy()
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
        GeometryReader { proxy in
            ScrollView {
                VStack(spacing: 0) {
                    AuthHero(title: resetting ? SignInCopy.newPasswordTitle : auth("setPasswordTitle", "Choose a password"), subtitle: nil, topInset: 17)
                    EPSheet {
                        VStack(alignment: .leading, spacing: 16) {
                            if !resetting {
                                AuthFieldBox(label: auth("phoneLabel", "Mobile number")) {
                                    TextField(auth("phoneLabel", "Mobile number"), text: .constant(account.phoneText ?? account.phone ?? ""))
                                        .textContentType(.username)
                                        .epText(.secondary)
                                        .disabled(true)
                                }
                            }
                            PasswordField(label: SignInCopy.newPasswordLabel, identifier: "password.new", contentType: .newPassword, text: $password,
                                          focus: false, onSubmit: { Task { await save() } })
                            if let error {
                                Text(error).font(.footnote).epText(.primary).fixedSize(horizontal: false, vertical: true)
                                    .accessibilityIdentifier("password.error")
                            }
                            if !resetting {
                                Text(auth("passwordRule", "At least 8 characters. Your iPhone can save it, so next time you sign in with Face ID."))
                                    .font(.footnote).epText(.secondary).fixedSize(horizontal: false, vertical: true)
                            }
                            PrimaryButton(title: busy ? auth("working", "Please wait…") : (resetting ? SignInCopy.setNewPassword : auth("savePassword", "Save password")),
                                          id: "password.save", disabled: busy || password.isEmpty) { await save() }
                            if !resetting {
                                Spacer(minLength: 16)
                                DifferentNumberButton()
                            }
                            if resetting {
                                Spacer(minLength: 16)
                                HStack(spacing: 4) {
                                    Spacer()
                                    Button(SignInCopy.backToSignIn) { session.useDifferentNumber() }.fontWeight(.bold).epText(.accent).accessibilityIdentifier("signin.backToSignIn")
                                    Spacer()
                                }
                                .font(.system(size: 14))
                                .frame(minHeight: 44)
                            }
                        }
                        .epSheetPadding()
                        .padding(.top, 17)
                        .padding(.bottom, 7)
                        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
                    }
                }
                .frame(minHeight: proxy.size.height + proxy.safeAreaInsets.bottom, alignment: .top)
            }
            .scrollDismissesKeyboard(.interactively)
        }
        .background(EP.white.ignoresSafeArea())
        .epNavigationBar()
        .toolbar(.hidden, for: .navigationBar)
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
        if finishing {
            switch await CodeFlowGateway.finishReset(session.api, password: password) {
            case .fresh(let fresh):
                guard generation == session.signInGeneration else { return }
                password = ""
                await session.signedIn(fresh)
                toasts.success(auth("passwordChanged", "Password changed"))
            case .rejected(let message), .refused(let message), .unanswered(let message):
                guard generation == session.signInGeneration else { return }
                error = message
            case .unconfirmed:
                guard generation == session.signInGeneration else { return }
                session.settleSignedOut(notice: SignInCopy.resetUnconfirmed, phone: lapsedPhone)
            }
            return
        }
        do throws(APIError) {
            _ = try await session.api.run(.accountSetPassword, SetPasswordInput(password: password))
            await session.passwordSaved()
        } catch {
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
            .epText(.secondary)
            .frame(maxWidth: .infinity)
            .accessibilityIdentifier("signin.differentNumber")
    }
}
