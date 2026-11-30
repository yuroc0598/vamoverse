import SwiftUI
import VamoKit

struct PhoneVerifyForm: View {
    var initialPhone = ""
    let send: @MainActor (String) async throws(APIError) -> PhoneCodeSent
    let verify: @MainActor (_ phone: String, _ code: String) async throws(APIError) -> Void

    @State private var phone = ""
    @State private var sent: PhoneCodeSent?
    @State private var code = ""
    @State private var error: String?
    @State private var busy = false

    var body: some View {
        Group {
            if let sent {
                codeStep(sent)
            } else {
                numberStep
            }
            if let error {
                Text(error).font(.subheadline).foregroundStyle(.red).accessibilityIdentifier("phone.error")
            }
        }
        .onAppear { if phone.isEmpty { phone = initialPhone } }
    }

    private var numberStep: some View {
        Group {
            FormField(Labels.shared.phoneVerify("phoneLabel"), text: $phone, prompt: "(415) 555-0100", keyboard: .phonePad, contentType: .telephoneNumber, identifier: "phone.number")
            Button(busy ? "Sending…" : Labels.shared.phoneVerify("sendCode")) { Task { await sendCode() } }
                .buttonStyle(.borderedProminent)
                .disabled(busy || phone.trimmingCharacters(in: .whitespaces).isEmpty)
                .accessibilityIdentifier("phone.send")
        }
    }

    private func codeStep(_ sent: PhoneCodeSent) -> some View {
        Group {
            Text(Labels.shared.phoneVerify("codeSentTo", ["phone": sent.phoneText ?? sent.phone])).font(.subheadline)
            VStack(alignment: .leading, spacing: 4) {
                Text(Labels.shared.phoneVerify("codeLabel")).font(.subheadline).foregroundStyle(.secondary)
                KeypadField(label: Labels.shared.phoneVerify("codeLabel"), placeholder: "123456", text: $code, alignment: .natural,
                            keyboard: .numberPad, contentType: .oneTimeCode, focusOnAppear: true)
                    .accessibilityIdentifier("phone.code")
            }
                .onChange(of: code) { _, value in
                    if value.count == 6, value.allSatisfy(\.isNumber), !busy { Task { await confirm() } }
                }
            Button(busy ? "Checking…" : Labels.shared.phoneVerify("confirm")) { Task { await confirm() } }
                .buttonStyle(.borderedProminent)
                .disabled(busy || code.isEmpty)
                .accessibilityIdentifier("phone.verify")
            TimelineView(.periodic(from: .now, by: 1)) { context in
                let wait = Int(sent.resendAt.timeIntervalSince(context.date).rounded(.up))
                HStack {
                    Button(wait > 0 ? Labels.shared.phoneVerify("resendIn", ["seconds": "\(wait)"]) : Labels.shared.phoneVerify("resend")) { Task { await sendCode() } }
                        .disabled(busy || wait > 0)
                    Spacer()
                    Button(Labels.shared.phoneVerify("changeNumber")) { self.sent = nil; code = ""; error = nil }.disabled(busy)
                }
                .buttonStyle(.borderless)
                .font(.subheadline)
            }
        }
    }

    private func sendCode() async {
        busy = true
        error = nil
        defer { busy = false }
        do throws(APIError) {
            sent = try await send(sent?.phone ?? phone)
            code = ""
        } catch {
            self.error = error.message
        }
    }

    private func confirm() async {
        guard let sent else { return }
        busy = true
        error = nil
        defer { busy = false }
        do throws(APIError) {
            try await verify(sent.phone, code)
        } catch {
            self.error = error.message
            code = ""
            if ["code_expired", "too_many_attempts", "no_code"].contains(error.reason ?? "") { self.sent = nil }
        }
    }
}

struct LevelDraft: Equatable {
    var utrSingles = ""
    var utrDoubles = ""
    var ntrp = ""
    var wtn = ""
    var utrProfileId = ""
    var tier: String?

    init() {}

    init(_ level: LevelInput) {
        utrSingles = level.utrSingles.map(Self.format) ?? ""
        utrDoubles = level.utrDoubles.map(Self.format) ?? ""
        ntrp = level.ntrp.map(Self.format) ?? ""
        wtn = level.wtn.map(Self.format) ?? ""
        utrProfileId = level.utrProfileId ?? ""
        tier = level.tier
    }

    var hasRating: Bool { [utrSingles, utrDoubles, ntrp, wtn].contains { !$0.trimmingCharacters(in: .whitespaces).isEmpty } }

    var invalidFields: [String] {
        [("UTR singles", utrSingles), ("UTR doubles", utrDoubles), ("NTRP", ntrp), ("WTN", wtn)]
            .filter { !$0.1.trimmingCharacters(in: .whitespaces).isEmpty && Self.number($0.1) == nil }
            .map(\.0)
    }

    var input: LevelInput {
        let profile = utrProfileId.trimmingCharacters(in: .whitespaces)
        return LevelInput(utrSingles: Self.number(utrSingles), utrDoubles: Self.number(utrDoubles), ntrp: Self.number(ntrp), wtn: Self.number(wtn),
                          utrProfileId: profile.isEmpty ? nil : profile, tier: hasRating ? nil : tier)
    }

    static func number(_ text: String) -> Double? {
        let trimmed = text.trimmingCharacters(in: .whitespaces).replacingOccurrences(of: ",", with: ".")
        return trimmed.isEmpty ? nil : Double(trimmed)
    }

    static func format(_ value: Double) -> String { value == value.rounded() ? String(Int(value)) : String(value) }
}

struct LevelFields: View {
    @Binding var draft: LevelDraft
    let tiers: [TierOptions.Option]

    var body: some View {
        Group {
            row("UTR singles (optional)", prompt: "", $draft.utrSingles, id: "level.utrSingles")
            row("UTR doubles (optional)", prompt: "", $draft.utrDoubles, id: "level.utrDoubles")
            row("NTRP (optional)", prompt: "e.g. 3.5", $draft.ntrp, id: "level.ntrp")
            row("WTN (optional)", prompt: "", $draft.wtn, id: "level.wtn")
            FormField("UTR profile number (optional)", text: $draft.utrProfileId, keyboard: .numberPad,
                      hint: "The number at the end of the UTR profile link. Shown as “UTR profile linked”.")
            if !draft.hasRating {
                Picker("No rating? Pick a level", selection: $draft.tier) {
                    Text("Choose a level").tag(String?.none)
                    ForEach(tiers) { Text($0.label).tag(Optional($0.value)) }
                }
                .accessibilityIdentifier("level.tier")
            }
            if !draft.invalidFields.isEmpty {
                Text("Enter a number for \(draft.invalidFields.joined(separator: ", ")).").font(.caption).foregroundStyle(.red)
            }
        }
    }

    private func row(_ label: String, prompt: String, _ text: Binding<String>, id: String) -> some View {
        FormField(label, text: text, prompt: prompt, keyboard: .decimalPad, identifier: id)
    }
}

struct PhoneGateScreen: View {
    let account: Account
    @Environment(SessionStore.self) private var session

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    PhoneVerifyForm(initialPhone: account.phone ?? "") { phone throws(APIError) in
                        try await session.api.run(.accountSendPhoneCode, SendPhoneCodeInput(phone: phone))
                    } verify: { phone, code throws(APIError) in
                        _ = try await session.api.run(.accountVerifyPhone, VerifyPhoneInput(phone: phone, code: code))
                        await session.reload()
                    }
                } footer: {
                    Text(Labels.shared.phoneVerify("why"))
                }
                Section { Button("Sign out", role: .destructive) { session.signOut() } }
            }
            .navigationTitle(Labels.shared.phoneVerify("title"))
        }
    }
}

struct TextsQuestionScreen: View {
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @State private var saving = false

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    Text(Labels.shared.phoneVerify("textsQuestion")).font(.headline)
                    Text("\(Labels.shared.phoneVerify("textsWhy")) \(Labels.shared.phoneVerify("textsLater"))")
                        .font(.subheadline).foregroundStyle(.secondary)
                    Button(Labels.shared.phoneVerify("textsYes")) { Task { await answer(true) } }.buttonStyle(.borderedProminent).disabled(saving)
                        .accessibilityIdentifier("texts.yes")
                    Button(Labels.shared.phoneVerify("textsNo")) { Task { await answer(false) } }.disabled(saving)
                        .accessibilityIdentifier("texts.no")
                }
            }
            .navigationTitle(Labels.shared.phoneVerify("textsTitle"))
        }
    }

    private func answer(_ yes: Bool) async {
        saving = true
        defer { saving = false }
        if await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.accountSetTexts, SetTextsInput(notifySms: yes)) }) != nil {
            await session.reload()
        }
    }
}

struct LevelGateScreen: View {
    let account: Account
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @State private var draft = LevelDraft()
    @State private var saving = false

    var body: some View {
        NavigationStack {
            Loaded(load: { () async throws(APIError) in
                try await session.api.run(.profileTierOptions, TierOptionsInput(playerId: account.playerId)).tiers
            }) { tiers, _ in
                Form {
                    Section {
                        LevelFields(draft: $draft, tiers: tiers)
                    } header: {
                        Text(Labels.shared.levelGate("title"))
                    } footer: {
                        Text(Labels.shared.levelGate("why"))
                    }
                    Section {
                        Button(saving ? "Saving…" : Labels.shared.levelGate("save")) { Task { await save(playsTennis: true) } }
                            .disabled(saving || draft.input.isEmpty || !draft.invalidFields.isEmpty)
                            .accessibilityIdentifier("level.save")
                        if account.canSkipLevel == true {
                            Button(Labels.shared.levelGate("dontPlay")) { Task { await save(playsTennis: false) } }.disabled(saving)
                                .accessibilityIdentifier("level.skip")
                        }
                    } footer: {
                        if account.canSkipLevel == true {
                            Text("You can still book for your juniors and coach. Add your level before booking for yourself.")
                        }
                    }
                    Section { Button("Sign out", role: .destructive) { session.signOut() } }
                }
            }
            .navigationTitle(Labels.shared.levelGate("title"))
        }
    }

    private func save(playsTennis: Bool) async {
        saving = true
        defer { saving = false }
        let input = SetLevelInput(playsTennis: playsTennis, level: playsTennis ? draft.input : nil)
        if await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.accountSetLevel, input) }) != nil {
            await session.reload()
        }
    }
}
