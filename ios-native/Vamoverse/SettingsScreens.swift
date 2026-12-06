import SwiftUI
import VamoKit

enum SaveLine: Equatable {
    case idle
    case saving
    case saved
    case failed(String)
}

struct SaveLineText: View {
    let line: SaveLine
    var identifier: String

    var body: some View {
        switch line {
        case .idle:
            EmptyView()
        case .saving:
            Text("Saving…").font(.caption).foregroundStyle(.secondary).accessibilityIdentifier(identifier + ".saving")
        case .saved:
            Text("Saved").font(.caption).foregroundStyle(.secondary).accessibilityIdentifier(identifier + ".saved")
        case .failed(let message):
            Text(message).font(.caption).foregroundStyle(.red).accessibilityIdentifier(identifier + ".error")
        }
    }
}

struct ProfileScreen: View {
    let account: Account
    @Environment(SessionStore.self) private var session

    struct Data: Sendable {
        let details: AccountDetails
        let me: Player?
        let hasChildren: Bool
    }

    var body: some View {
        Loaded(load: { () async throws(APIError) in
            let family = try await session.api.run(.familyList)
            return Data(details: try await session.api.run(.accountGet), me: family.first { $0.id == account.playerId }, hasChildren: family.contains { $0.isJunior })
        }, reloadsOnDataChange: false) { data, reload in
            ProfileForm(account: account, data: data, reload: reload)
        }
        .navigationTitle("Profile")
    }
}

private struct ProfileForm: View {
    enum Field: Hashable {
        case name, username, email
    }

    let account: Account
    let data: ProfileScreen.Data
    let reload: @MainActor () async -> Void
    @Environment(SessionStore.self) private var session
    @State private var name = ""
    @State private var username = ""
    @State private var email = ""
    @State private var savedName = ""
    @State private var savedUsername = ""
    @State private var savedEmail: String?
    @State private var lines: [Field: SaveLine] = [:]
    @State private var writing: Set<Field> = []
    @State private var filled = false

    private var details: AccountDetails { data.details }

    private func line(_ field: Field) -> SaveLine { lines[field] ?? .idle }

    var body: some View {
        Form {
            Section {
                HStack {
                    Text("Photo")
                    Spacer()
                    PhotoButton(playerId: nil, name: details.displayName, photoUrl: details.photoUrl, size: 44, saved: reload)
                }
                VStack(alignment: .leading, spacing: 4) {
                    FormField("Name", text: $name, contentType: .name, capitalization: .words, identifier: "profile.name", onEnd: { commit(.name) })
                    SaveLineText(line: line(.name), identifier: "profile.name")
                }
                VStack(alignment: .leading, spacing: 4) {
                    HStack(spacing: 4) {
                        Text("@").foregroundStyle(.secondary)
                        KeypadField(label: "Username", placeholder: details.username, text: $username, alignment: .natural, keyboard: .asciiCapable,
                                    capitalization: .none, autocorrect: false, identifier: "profile.username", onEnd: { commit(.username) }, format: { $0.lowercased() })
                            .frame(minHeight: 44)
                    }
                    SaveLineText(line: line(.username), identifier: "profile.username")
                }
            } header: {
                Text("Profile details")
            } footer: {
                Text("3 to 20 letters, numbers, dots or underscores.")
            }
            Section {
                LabeledContent("Mobile", value: details.phoneText ?? details.phone ?? "")
                    .accessibilityIdentifier("account.phone")
                VStack(alignment: .leading, spacing: 4) {
                    FormField("Email (optional)", text: $email, keyboard: .emailAddress, contentType: .emailAddress, capitalization: .none, autocorrect: false,
                              identifier: "profile.email", onEnd: { commit(.email) })
                    SaveLineText(line: line(.email), identifier: "profile.email")
                }
            } header: {
                Text("Contact")
            }
            if account.adultConfirmed && !data.hasChildren {
                Section {
                    NavigationLink(value: AppLink.parse("/settings/family#add")) { HubLabel(title: "Add a child", symbol: "person.badge.plus") }
                        .accessibilityIdentifier("profile.addChild")
                }
            }
            if let me = data.me {
                Section {
                    PlayerProfileForm(player: me, saved: reload)
                } header: {
                    Text("Your player profile")
                } footer: {
                    Text("Helps coaches place you in the right group.")
                }
            }
        }
        .refreshable { await reload() }
        .onAppear {
            guard !filled else { return }
            filled = true
            adopt(details)
        }
        .onDisappear {
            commit(.name)
            commit(.username)
            commit(.email)
        }
    }

    private func adopt(_ details: AccountDetails) {
        name = details.displayName; savedName = details.displayName
        username = details.username; savedUsername = details.username
        email = details.email ?? ""; savedEmail = details.email
    }

    private func restore(_ field: Field) {
        switch field {
        case .name: name = savedName
        case .username: username = savedUsername
        case .email: email = savedEmail ?? ""
        }
    }

    private func commit(_ field: Field) {
        guard !writing.contains(field) else { return }
        let patch: AccountPatchInput
        switch field {
        case .name:
            switch AccountFields.name(name, saved: savedName) {
            case .unchanged: return
            case .invalid(let message): lines[.name] = .failed(message); return
            case .save(let value): patch = AccountPatchInput(displayName: value)
            }
        case .username:
            switch AccountFields.username(username, saved: savedUsername) {
            case .unchanged: return
            case .invalid(let message): lines[.username] = .failed(message); return
            case .save(let value): patch = AccountPatchInput(username: value)
            }
        case .email:
            switch AccountFields.email(email, saved: savedEmail) {
            case .unchanged: return
            case .invalid(let message): lines[.email] = .failed(message); return
            case .save(.clear): patch = AccountFields.emailClearPatch(notifyEmail: details.notifyEmail)
            case .save(let change): patch = AccountPatchInput(email: change)
            }
        }
        writing.insert(field)
        lines[field] = .saving
        Task {
            defer { writing.remove(field) }
            do throws(APIError) {
                _ = try await session.api.run(.accountPatch, patch)
                switch field {
                case .name: savedName = name.trimmingCharacters(in: .whitespacesAndNewlines); name = savedName
                case .username:
                    let trimmed = username.trimmingCharacters(in: .whitespacesAndNewlines)
                    savedUsername = (trimmed.hasPrefix("@") ? String(trimmed.dropFirst()) : trimmed).lowercased(); username = savedUsername
                case .email:
                    let clean = email.trimmingCharacters(in: .whitespacesAndNewlines)
                    savedEmail = clean.isEmpty ? nil : clean; email = clean
                }
                lines[field] = .saved
                session.dataChanged()
                await session.refreshAccount()
                await reload()
            } catch {
                session.handle(error)
                restore(field)
                lines[field] = .failed(error.plainMessage)
            }
        }
    }
}

struct PasswordSecurityScreen: View {
    @Environment(SessionStore.self) private var session

    private var verification: String { session.account?.phoneVerified == false ? "Not verified" : "Verified" }

    var body: some View {
        Form {
            Section {
                NavigationLink { ChangePasswordScreen() } label: { Text("Change password").frame(minHeight: 44, alignment: .leading) }
                    .accessibilityIdentifier("account.changePassword")
            } header: {
                Text("Password")
            }
            Section {
                LabeledContent("Mobile number", value: verification)
                    .accessibilityIdentifier("account.phoneVerification")
            } header: {
                Text("Verification")
            }
        }
        .navigationTitle("Password & security")
        .navigationBarTitleDisplayMode(.inline)
    }
}

struct NotificationsSettingsScreen: View {
    @Environment(SessionStore.self) private var session

    var body: some View {
        Loaded(load: { () async throws(APIError) in
            try await session.api.run(.accountGet)
        }, reloadsOnDataChange: false) { details, reload in
            NotificationSwitches(details: details, reload: reload)
        }
        .navigationTitle("Notifications")
        .navigationBarTitleDisplayMode(.inline)
    }
}

private struct NotificationSwitches: View {
    enum Channel: Hashable {
        case email, sms, push
    }

    let details: AccountDetails
    let reload: @MainActor () async -> Void
    @Environment(SessionStore.self) private var session
    @Environment(PushCenter.self) private var pushCenter
    @State private var email = false
    @State private var sms = false
    @State private var push = false
    @State private var lines: [Channel: SaveLine] = [:]
    @State private var writing: Set<Channel> = []
    @State private var filled = false

    private func line(_ channel: Channel) -> SaveLine { lines[channel] ?? .idle }

    var body: some View {
        Form {
            Section {
                VStack(alignment: .leading, spacing: 4) {
                    Toggle("Email", isOn: binding(.email))
                        .disabled(writing.contains(.email))
                        .accessibilityIdentifier("account.notifyEmail")
                    SaveLineText(line: line(.email), identifier: "account.notifyEmail")
                }
                VStack(alignment: .leading, spacing: 4) {
                    Toggle(isOn: binding(.sms)) {
                        VStack(alignment: .leading) {
                            Text("Text message")
                            if details.phone == nil { Text("Sign in with your phone number to get texts.").font(.caption).foregroundStyle(.secondary) }
                        }
                    }
                    .disabled(details.phone == nil || writing.contains(.sms))
                    .accessibilityIdentifier("account.notifySms")
                    SaveLineText(line: line(.sms), identifier: "account.notifySms")
                }
                VStack(alignment: .leading, spacing: 4) {
                    Toggle(isOn: binding(.push)) {
                        VStack(alignment: .leading) {
                            Text("Push notifications")
                            if push && pushCenter.status == .denied {
                                Text("Notifications are off for Vamoverse in iOS Settings.").font(.caption).foregroundStyle(.secondary)
                                Button("Open iOS Settings") {
                                    if let url = URL(string: UIApplication.openNotificationSettingsURLString) { UIApplication.shared.open(url) }
                                }
                                .font(.caption)
                            }
                        }
                    }
                    .disabled(writing.contains(.push))
                    .accessibilityIdentifier("account.notifyPush")
                    SaveLineText(line: line(.push), identifier: "account.notifyPush")
                }
            } header: {
                Text("How I’m notified")
            } footer: {
                Text("Reminders and updates: choose how you want to hear from Vamoverse.")
            }
        }
        .onAppear {
            guard !filled else { return }
            filled = true
            email = details.notifyEmail; sms = details.notifySms; push = details.notifyPush
        }
    }

    private func current(_ channel: Channel) -> Bool {
        switch channel {
        case .email: email
        case .sms: sms
        case .push: push
        }
    }

    private func set(_ channel: Channel, _ value: Bool) {
        switch channel {
        case .email: email = value
        case .sms: sms = value
        case .push: push = value
        }
    }

    private func binding(_ channel: Channel) -> Binding<Bool> {
        Binding(get: { current(channel) }, set: { change(channel, to: $0) })
    }

    private func change(_ channel: Channel, to value: Bool) {
        guard !writing.contains(channel), current(channel) != value else { return }
        if channel == .email && value && (details.email ?? "").isEmpty {
            lines[.email] = .failed(AccountFields.emailForNotifications)
            return
        }
        let previous = current(channel)
        set(channel, value)
        writing.insert(channel)
        lines[channel] = .saving
        Task {
            defer { writing.remove(channel) }
            let patch: AccountPatchInput
            switch channel {
            case .email: patch = AccountFields.notificationPatch(email: value)
            case .sms: patch = AccountFields.notificationPatch(sms: value)
            case .push: patch = AccountFields.notificationPatch(push: value)
            }
            do throws(APIError) {
                _ = try await session.api.run(.accountPatch, patch)
                lines[channel] = .saved
                session.dataChanged()
                await session.refreshAccount()
                await reload()
                if channel == .push && value && pushCenter.status == .notDetermined { await pushCenter.requestPermission() }
            } catch {
                session.handle(error)
                set(channel, previous)
                lines[channel] = .failed(error.plainMessage)
            }
        }
    }
}

struct DeleteAccountScreen: View {
    var body: some View {
        Form {
            DeleteAccountSection()
        }
        .navigationTitle("Delete account")
        .navigationBarTitleDisplayMode(.inline)
    }
}

private struct ChangePasswordScreen: View {
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @Environment(\.dismiss) private var dismiss
    @State private var current = ""
    @State private var new = ""
    @State private var error: FieldError?
    @State private var busy = false

    private var hasPassword: Bool { session.account?.hasPassword ?? true }

    var body: some View {
        Form {
            Section {
                if hasPassword {
                    KeypadField(label: "Current password", placeholder: "Current password", text: $current, alignment: .natural, keyboard: .default,
                                contentType: .password, focusOnAppear: true, capitalization: .none, autocorrect: false, identifier: "password.current", secure: true)
                    errorLine(for: "currentPassword")
                }
                KeypadField(label: Labels.shared.authCopy("newPasswordLabel", fallback: "New password"), placeholder: "New password", text: $new, alignment: .natural,
                            keyboard: .default, contentType: .newPassword, focusOnAppear: !hasPassword, capitalization: .none, autocorrect: false, identifier: "password.new", secure: true)
                errorLine(for: "password")
            } footer: {
                Text(Labels.shared.authCopy("passwordRule", fallback: "At least 8 characters."))
            }
            Section {
                Button(busy ? "Saving…" : "Change password") { Task { await save() } }
                    .disabled(busy || (hasPassword && current.isEmpty) || new.isEmpty)
                    .transaction { $0.animation = nil }
                    .accessibilityIdentifier("password.save")
            }
        }
        .navigationTitle("Change password")
        .navigationBarTitleDisplayMode(.inline)
        .onChange(of: current) { _, _ in if error?.field == "currentPassword" { error = nil } }
        .onChange(of: new) { _, _ in if error?.field == "password" { error = nil } }
    }

    @ViewBuilder
    private func errorLine(for field: String) -> some View {
        if let error, error.field == field {
            Text(error.message).font(.subheadline).foregroundStyle(.red).accessibilityIdentifier("password.error")
        }
    }

    private func save() async {
        guard new.count >= 8 else { error = FieldError(field: "password", message: Labels.shared.errorReason("weak_password") ?? "Use at least 8 characters."); return }
        busy = true
        error = nil
        defer { busy = false }
        do throws(APIError) {
            _ = try await session.api.run(.accountSetPassword, SetPasswordInput(password: new, currentPassword: hasPassword ? current : nil))
            toasts.success(Labels.shared.authCopy("passwordChanged", fallback: "Password changed"))
            dismiss()
            await session.reload()
        } catch {
            let field = FieldError(error)
            self.error = FieldError(field: field?.field == "currentPassword" && hasPassword ? "currentPassword" : "password", message: error.message)
        }
    }
}

private struct DeleteAccountSection: View {
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @State private var asking = false
    @State private var typed = ""

    var body: some View {
        Section {
            Button("Delete my account", role: .destructive) { typed = ""; asking = true }
                .accessibilityIdentifier("account.delete")
                .sheet(isPresented: $asking) {
                    ReasonSheet(title: "This permanently deletes your account and your juniors’ data. Type DELETE to confirm.", fieldLabel: "Type DELETE", placeholder: "DELETE",
                                confirmLabel: "Delete", keepLabel: "Cancel", capitalization: .allCharacters, canConfirm: { $0 == "DELETE" }, text: $typed) {
                        asking = false
                        Task { await delete() }
                    }
                }
        } header: {
            Text("Delete account")
        } footer: {
            Text("Cancel upcoming bookings first. Payment records are kept for accounting, without your details.")
        }
    }

    private func delete() async {
        guard typed == "DELETE" else { return }
        if await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.accountDelete, DeleteAccountInput(confirm: typed)) }) != nil {
            session.signOut()
        }
    }
}

struct PublicPageEditScreen: View {
    @Environment(SessionStore.self) private var session

    var body: some View {
        Loaded(load: { () async throws(APIError) in
            (try await session.api.run(.providerSettings), try await session.api.run(.courtsList), try await session.api.run(.certificationsList))
        }, reloadsOnDataChange: false) { data, reload in
            Form {
                BioSection(settings: data.0, reload: reload)
                CourtsSection(courts: data.1, reload: reload)
                if data.0.offersCoaching { CertificationsSection(certifications: data.2, reload: reload) }
            }
            .refreshable { await reload() }
        }
        .navigationTitle("Edit page")
        .navigationBarTitleDisplayMode(.inline)
    }
}

struct CalendarCourtsScreen: View {
    @Environment(SessionStore.self) private var session

    var body: some View {
        if session.account?.isProvider == true, let scope = checkoutScope(session) {
            Loaded(load: { () async throws(APIError) in
                try await session.api.run(.courtsList)
            }, reloadsOnDataChange: false) { courts, reload in
                Form {
                    CourtsSection(courts: courts, reload: reload)
                }
                .refreshable { await reload() }
            }
            .id(scope)
            .navigationTitle(CoachCalendarChrome.courtsTitle)
            .navigationBarTitleDisplayMode(.inline)
        } else {
            ContentUnavailableView(CoachCalendarChrome.courtsUnavailable, systemImage: "lock")
                .navigationTitle(CoachCalendarChrome.courtsTitle)
                .navigationBarTitleDisplayMode(.inline)
        }
    }
}

private struct BioSection: View {
    let settings: ProviderSettings
    let reload: @MainActor () async -> Void
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @State private var bio = ""
    @State private var filled = false
    @State private var saving = false

    var body: some View {
        Section {
            FormField("Bio", text: $bio, multiline: true, identifier: "public.bio")
            if bio.trimmingCharacters(in: .whitespacesAndNewlines) != (settings.bio ?? "") {
                Button(saving ? "Saving…" : "Save") { endEditingThen { save() } }
                    .frame(minHeight: 44)
                    .disabled(saving)
                    .transaction { $0.animation = nil }
                    .accessibilityIdentifier("public.saveBio")
            }
        } header: {
            Text("Bio")
        }
        .onAppear {
            guard !filled else { return }
            filled = true
            bio = settings.bio ?? ""
        }
    }

    private func save() {
        var input = ProviderUpdateInput(settings)
        input.bio = bio.trimmingCharacters(in: .whitespacesAndNewlines)
        saving = true
        Task {
            defer { saving = false }
            if await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.providerUpdate, input) }) != nil {
                toasts.success("Saved. Your page is updated.")
                await reload()
            }
        }
    }
}

struct BusinessScreen: View {
    let account: Account
    let welcome: Bool
    @Environment(SessionStore.self) private var session
    @Environment(Navigator.self) private var navigator

    var body: some View {
        Group {
            if account.isProvider {
                Loaded(load: { () async throws(APIError) in
                    (try await session.api.run(.providerSettings), ())
                }, reloadsOnDataChange: false) { data, reload in
                    Form {
                        if welcome {
                            Text(navigator.resume == nil ? "Welcome! Set your rates and cancellation policy once, then connect payouts to take payments."
                                 : "Welcome! Set your rates and cancellation policy, then save to go back to the page you were on.").foregroundStyle(.green)
                        }
                        Section {
                            let url = session.api.baseURL.appending(path: "p/\(data.0.slug)")
                            Link(url.absoluteString, destination: url).font(.subheadline)
                            ShareLink(item: url) { Label("Share", systemImage: "square.and.arrow.up") }
                        } header: {
                            Text("Your public page")
                        } footer: {
                            Text("Share this link anywhere: players can book and pay without downloading anything.")
                        }
                        BusinessForm(settings: data.0, reload: reload, onSaved: welcome ? { @MainActor in saved() } : nil)
                        SafetySection(status: data.0.safetyStatus, reload: reload)
                    }
                    .refreshable { await reload() }
                }
            } else {
                ProviderSetupForm()
            }
        }
        .navigationTitle("Coaching & paid hitting")
    }

    private func saved() {
        if let link = navigator.resume?.link { navigator.pending = link } else { navigator.open(.home, isProvider: true) }
    }
}

private struct ProviderSetupForm: View {
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @State private var coaching = true
    @State private var hitting = false
    @State private var saving = false

    var body: some View {
        Form {
            Section {
                Toggle("I coach tennis", isOn: $coaching)
                Toggle("I’m a paid hitting partner", isOn: $hitting)
                Button("Get started") {
                    saving = true
                    Task {
                        defer { saving = false }
                        if await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.providerSetup, ProviderSetupInput(offersCoaching: coaching, offersHitting: hitting)) }) != nil {
                            toasts.success("You’re set up")
                            await session.reload()
                        }
                    }
                }
                .disabled(saving || (!coaching && !hitting))
            } header: {
                Text("Coach or offer paid hitting")
            } footer: {
                Text("Run lessons and paid hitting sessions; get paid automatically.")
            }
        }
    }
}

enum BusinessPart: Hashable {
    case all, prices, cancelRules

    var title: String {
        switch self {
        case .all: "Coaching & paid hitting"
        case .prices: "Prices"
        case .cancelRules: "Cancel rules"
        }
    }
}

struct BusinessPartScreen: View {
    let part: BusinessPart
    @Environment(SessionStore.self) private var session

    var body: some View {
        Loaded(load: { () async throws(APIError) in try await session.api.run(.providerSettings) }, reloadsOnDataChange: false) { settings, reload in
            Form { BusinessForm(settings: settings, reload: reload, part: part) }
        }
        .navigationTitle(part.title)
        .navigationBarTitleDisplayMode(.inline)
    }
}

private struct BusinessForm: View {
    let settings: ProviderSettings
    let reload: @MainActor () async -> Void
    var onSaved: (@MainActor () -> Void)? = nil
    var part: BusinessPart = .all
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @State private var form: ProviderUpdateInput?
    @State private var saving = false
    @State private var fieldError: FieldError?
    @State private var rates: [String: String] = [:]

    private static let windows = [0, 12, 24, 48, 72]
    private static let percents = [0, 25, 50, 75, 100]

    var body: some View {
        if let binding = Binding($form) {
            if part == .all {
            Section {
                Toggle("I coach", isOn: binding.offersCoaching)
                Toggle("I offer paid hitting", isOn: binding.offersHitting)
                FormField("Headline", text: binding.headline, prompt: "USPTA pro · adult & junior development")
                FormField("Area", text: binding.homeArea, prompt: "Fremont & San Jose")
                FormField("Profile link", text: binding.slug, hint: "vamoverse.app/p/your-link", capitalization: .none, autocorrect: false)
                Picker("Time zone", selection: binding.timezone) {
                    ForEach(Labels.shared.timeZones, id: \.value) { Text($0.label).tag($0.value) }
                }
            } header: {
                Text("Business settings")
            } footer: {
                Text("Rates fill in automatically when you add lessons. Policies are shown to players before they book.")
            }
            }
            if part != .cancelRules {
            Section {
                if binding.wrappedValue.offersCoaching {
                    rate(Labels.shared.offeringRate("private"), "private")
                    rate(Labels.shared.offeringRate("semi_private"), "semi_private")
                    rate(Labels.shared.offeringRate("group"), "group")
                }
                if binding.wrappedValue.offersHitting { rate(Labels.shared.offeringRate("hitting"), "hitting") }
                if part == .prices { saveButton }
            } header: {
                Text("Rates (per player, per lesson)")
            } footer: {
                if part == .prices { Text("New bookings use these prices.") }
            }
            }
            if part != .prices {
            Section {
                Picker("Free cancellation until", selection: binding.cancelWindowHours) {
                    ForEach(Self.windows, id: \.self) { Text($0 == 0 ? "Any time before start" : "\($0) hours before").tag($0) }
                }
                Picker("Late cancellation", selection: binding.lateCancelFeePct) {
                    ForEach(Self.percents, id: \.self) { Text($0 == 0 ? "No fee" : "\($0)% of the price").tag($0) }
                }
                Picker("No-show", selection: binding.noShowFeePct) {
                    ForEach(Self.percents, id: \.self) { Text($0 == 0 ? "No fee" : "\($0)% of the price").tag($0) }
                }
                if part == .all { Toggle("Show me in Find (players searching for coaches and hitters)", isOn: binding.listed) }
                saveButton
            } header: {
                Text("Cancellation policy")
            } footer: {
                Text("Late cancels use one from their package, or charge the card on file. You can drop any fee with one tap.")
            }
            }
        } else {
            Section { ProgressView() }.onAppear(perform: fill)
        }
    }

    private var saveButton: some View {
        Button(saving ? "Saving…" : part == .all ? "Save settings" : "Save") { endEditingThen { save() } }
            .frame(minHeight: 44)
            .disabled(saving)
            .transaction { $0.animation = nil }
            .accessibilityIdentifier("business.save")
    }

    private func rate(_ label: String, _ kind: String) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            LabeledContent(label) {
                KeypadField(label: label, text: Binding { rates[kind] ?? "" } set: { rates[kind] = $0 })
            }
            FieldErrorText(error: fieldError, field: Self.rateField[kind] ?? kind)
        }
    }

    private static let rateField = ["private": "ratePrivateCents", "semi_private": "rateSemiPrivateCents", "group": "rateGroupCents", "hitting": "rateHittingCents"]

    private func fill() {
        form = ProviderUpdateInput(settings)
        for kind in ["private", "semi_private", "group", "hitting"] {
            rates[kind] = settings.rate(for: kind).map { $0 % 100 == 0 ? String($0 / 100) : String(format: "%.2f", Double($0) / 100) } ?? ""
        }
    }

    private func cents(_ kind: String) -> Int? {
        let text = (rates[kind] ?? "").replacingOccurrences(of: "$", with: "").trimmingCharacters(in: .whitespaces)
        return Double(text).map { Int(($0 * 100).rounded()) }
    }

    private func save() {
        guard var input = form else { return }
        input.ratePrivateCents = cents("private"); input.rateSemiPrivateCents = cents("semi_private")
        input.rateGroupCents = cents("group"); input.rateHittingCents = cents("hitting")
        saving = true
        fieldError = nil
        Task {
            defer { saving = false }
            if await perform(session, toasts, onError: { fieldError = FieldError($0) }, { () async throws(APIError) in try await session.api.run(.providerUpdate, input) }) != nil {
                toasts.success(part == .all ? "Saved" : "Saved. New bookings use this.")
                await reload()
                onSaved?()
            }
        }
    }
}

private struct CourtsSection: View {
    let courts: [Court]
    let reload: @MainActor () async -> Void
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @State private var name = ""
    @State private var address = ""
    @State private var notes = ""
    @State private var bookingUrl = ""
    @State private var bookingNote = ""
    @State private var saving = false

    var body: some View {
        Section {
            ForEach(courts) { court in
                HStack(alignment: .top) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(court.name).fontWeight(.medium)
                        if let address = court.address { Text(address).font(.subheadline).foregroundStyle(.secondary) }
                        if let note = court.bookingNote { Text("Booking opens: \(note)").font(.caption).foregroundStyle(.secondary) }
                    }
                    Spacer()
                    Button("Remove") { Task { await remove(court) } }.buttonStyle(.borderless).font(.subheadline)
                }
            }
            FormField("Court name", text: $name, prompt: "Mitchell Park, courts 1–4")
            FormField("Address", text: $address)
            FormField("Notes for players", text: $notes, prompt: "Park in the back lot")
            FormField("Court booking link (optional)", text: $bookingUrl, prompt: "https://", keyboard: .URL, capitalization: .none, autocorrect: false)
            FormField("When booking opens (optional)", text: $bookingNote, prompt: "7 days ahead at 8 AM")
            Button("Add court", action: add).disabled(saving || name.trimmingCharacters(in: .whitespaces).isEmpty)
        } header: {
            Text("Your courts")
        } footer: {
            Text("Save the courts you use so lessons, reminders, and directions are one tap.")
        }
    }

    private func add() {
        saving = true
        Task {
            defer { saving = false }
            let input = CourtInput(name: name, address: address, notes: notes, bookingUrl: bookingUrl, bookingNote: bookingNote)
            if await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.courtsSave, input) }) != nil {
                toasts.success("Court saved")
                name = ""; address = ""; notes = ""; bookingUrl = ""; bookingNote = ""
                await reload()
            }
        }
    }

    private func remove(_ court: Court) async {
        if await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.courtsDelete, CourtIdInput(courtId: court.id)) }) != nil {
            await reload()
        }
    }
}

private struct SafetySection: View {
    let status: String
    let reload: @MainActor () async -> Void
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @State private var method = "usta_safe_play"
    @State private var reference = ""
    @State private var saving = false

    var body: some View {
        Section {
            switch status {
            case "verified": Text("Approved. You can offer lessons for juniors.").foregroundStyle(.green)
            case "pending": Text("Submitted. We’ll notify you once it’s reviewed, usually within a business day.")
            default:
                if status == "rejected" { Text("We couldn’t verify the last submission. Check the details and try again.").foregroundStyle(.red) }
                Picker("Proof", selection: $method) {
                    Text("USTA Safe Play (current)").tag("usta_safe_play")
                    Text("Background check + SafeSport training").tag("background_check")
                }
                FormField(method == "usta_safe_play" ? "USTA member number" : "Screening provider and reference", text: $reference)
                Button("Submit for review", action: submit).disabled(saving || reference.isEmpty)
            }
        } header: {
            Text("Safety check for junior lessons")
        } footer: {
            Text("Required before you can offer lessons for players under 18. Parents see a verified badge on your page.")
        }
    }

    private func submit() {
        saving = true
        Task {
            defer { saving = false }
            if await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.safetySubmit, SafetyInput(method: method, reference: reference)) }) != nil {
                toasts.success("Submitted for review")
                await reload()
            }
        }
    }
}

struct YouPayList: View {
    @Environment(SessionStore.self) private var session

    var body: some View {
        Loaded(load: { () async throws(APIError) in try await session.api.run(.paymentsMine) }) { data, reload in
            List {
                Section {
                    Text(data.card.map { "\($0.brand ?? "Card") •••• \($0.last4)" } ?? "No card saved yet. You’ll add one the first time you book a lesson that’s paid after it happens.")
                        .font(.subheadline)
                } header: {
                    Text(Labels.shared.payCopy("cardOnFileTitle", fallback: "Card on file"))
                } footer: {
                    Text(Labels.shared.payCopy("cardOnFileHelp", fallback: "Used for lessons charged after they happen and for any fees, per each coach’s policy."))
                }
                Section("Receipts") {
                    if let receipts = data.receipts {
                        if receipts.isEmpty {
                            Text("No payments yet.").font(.subheadline).foregroundStyle(.secondary)
                        }
                        ForEach(receipts) { ReceiptRow(receipt: $0) }
                    } else {
                        PaymentRows(payments: data.payments, timeZone: defaultTimeZone, side: .player) { $0.providerName ?? "" }
                    }
                }
            }
            .refreshable { await reload() }
        }
    }
}

private struct ReceiptRow: View {
    let receipt: MyPayments.Receipt

    var body: some View {
        NavigationLink(value: AppLink.parse(receipt.link)) {
            HStack(alignment: .firstTextBaseline) {
                VStack(alignment: .leading, spacing: 2) {
                    Text(receipt.title).font(.subheadline)
                    Text([VamoFormat.date(receipt.paidAt, timeZone: defaultTimeZone), receipt.providerName, receipt.how].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " · "))
                        .font(.caption).foregroundStyle(.secondary)
                    if let refunded = receipt.refundedText { Text(refunded).font(.caption).foregroundStyle(.secondary) }
                }
                Spacer()
                Text(receipt.amountText).font(.subheadline.weight(.medium))
            }
        }
        .accessibilityIdentifier("receipt.\(receipt.id)")
    }
}

struct PayoutsScreen: View {
    let returned: Bool
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @State private var onboarding: HostedPage?
    @State private var connecting = false

    struct Data: Sendable {
        let settings: ProviderSettings
        let plan: PlanInfo
        let packages: [OwnPackage]
    }

    var body: some View {
        Loaded(load: load) { data, reload in
            Form {
                Section {
                    let s = data.settings
                    StatusBadge(text: s.chargesEnabled ? (s.payoutsEnabled ? "Card payments on: money goes to your bank" : "Finish card setup to get paid")
                                : s.stripeAccountId != nil ? "Setup not finished" : "Not connected",
                                variant: s.chargesEnabled ? "success" : "warning")
                    Button(s.chargesEnabled && s.payoutsEnabled ? "Update bank details" : "Set up card payments") { Task { await connect() } }
                        .disabled(connecting)
                } header: {
                    Text("Payouts")
                } footer: {
                    Text("Card payments go straight to your bank through Stripe. Players pay the card fee on top of your price.")
                }
                if Features.proPlan {
                Section {
                    ForEach([("free", data.plan.plans.free), ("pro", data.plan.plans.pro)], id: \.0) { id, plan in
                        VStack(alignment: .leading, spacing: 4) {
                            HStack {
                                Text(plan.label).fontWeight(.semibold)
                                if data.plan.current == id { StatusBadge(text: "Current", variant: "success") }
                            }
                            Text(plan.summary).font(.subheadline).foregroundStyle(.secondary)
                        }
                    }
                } header: {
                    Text("Plan")
                }
                }
                PackagesSection(packages: data.packages, canSell: data.settings.chargesEnabled, reload: reload)
            }
            .refreshable { await reload() }
            .checkoutSession($onboarding) { _ in Task { _ = try? await session.api.run(.payoutsRefresh); await reload() } }
        }
        .navigationTitle(Features.proPlan ? "Card payments & plan" : "Card payments")
    }

    private func load() async throws(APIError) -> Data {
        if returned { _ = try? await session.api.run(.payoutsRefresh) }
        return Data(settings: try await session.api.run(.providerSettings), plan: try await session.api.run(.planGet), packages: try await session.api.run(.packagesList))
    }

    private func connect() async {
        connecting = true
        defer { connecting = false }
        if let link = await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.payoutsConnect) }) {
            onboarding = HostedPage(url: link.url)
        }
    }
}

private struct PackagesSection: View {
    let packages: [OwnPackage]
    let canSell: Bool
    let reload: @MainActor () async -> Void
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @State private var name = ""
    @State private var credits = 10
    @State private var price = ""
    @State private var validDays: Int? = 180
    @State private var length = ""
    @State private var saving = false
    @State private var fieldError: FieldError?

    private var durationMinutes: Int? {
        guard let minutes = Int(length), (15...480).contains(minutes) else { return nil }
        return minutes
    }

    var body: some View {
        Section {
            ForEach(packages) { p in
                HStack {
                    Text("\(p.name) · \(p.credits) lessons · \(VamoFormat.money(p.priceCents))\(p.validDays.map { " · \($0) days" } ?? "")\(p.durationMinutes.map { " · \($0) min each" } ?? "")")
                        .font(.subheadline).strikethrough(!p.active).foregroundStyle(p.active ? .primary : .secondary)
                    Spacer()
                    if let minutes = p.durationMinutes, p.kinds == ["private"] {
                        Button(p.active ? "Stop selling" : "Sell again") { Task { await toggle(p, durationMinutes: minutes) } }.buttonStyle(.borderless).font(.subheadline)
                    } else {
                        Text("Not for sale").font(.subheadline).foregroundStyle(.secondary)
                    }
                }
            }
            if !canSell { Text("Set up card payments to sell packages.").font(.subheadline).foregroundStyle(.secondary) }
            FormField("Name", text: $name, prompt: "10 private lessons")
            Stepper("Lessons: \(credits)", value: $credits, in: 1...100)
            LabeledContent("Price") { KeypadField(label: "Price", text: $price) }
            FieldErrorText(error: fieldError, field: "priceCents")
            FormField("Lesson length (minutes)", text: $length, prompt: "60", keyboard: .numberPad)
            FieldErrorText(error: fieldError, field: "durationMinutes")
            Picker("Expires", selection: $validDays) {
                Text("After 3 months").tag(Optional(90))
                Text("After 6 months").tag(Optional(180))
                Text("After 1 year").tag(Optional(365))
                Text("Never").tag(Int?.none)
            }
            Button("Add package", action: add).disabled(!canSell || saving || durationMinutes == nil || name.isEmpty)
        } header: {
            Text("Packages")
        } footer: {
            Text("Sell prepaid packs for private lessons of one length.")
        }
    }

    private func toggle(_ p: OwnPackage, durationMinutes: Int) async {
        let input = PackageInput(id: p.id, name: p.name, credits: p.credits, priceCents: p.priceCents, validDays: p.validDays, durationMinutes: durationMinutes, kinds: ["private"], active: !p.active)
        if await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.packagesSave, input) }) != nil {
            toasts.success("Package saved")
            await reload()
        }
    }

    private func add() {
        guard let durationMinutes else { return }
        let cents = Double(price.replacingOccurrences(of: "$", with: "").trimmingCharacters(in: .whitespaces)).map { Int(($0 * 100).rounded()) } ?? 0
        let input = PackageInput(name: name, credits: credits, priceCents: cents, validDays: validDays, durationMinutes: durationMinutes, kinds: ["private"])
        saving = true
        fieldError = nil
        Task {
            defer { saving = false }
            if await perform(session, toasts, onError: { fieldError = FieldError($0) }, { () async throws(APIError) in try await session.api.run(.packagesSave, input) }) != nil {
                toasts.success("Package saved")
                name = ""; credits = 10; price = ""; validDays = 180; length = ""
                await reload()
            }
        }
    }
}
