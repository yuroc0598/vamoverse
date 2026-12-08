import SwiftUI
import VamoKit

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
    var idPrefix = ""

    var body: some View {
        Group {
            Text(Labels.shared.onboardingCopy("ratingIntro", fallback: "Add at least one rating. No rating yet? Pick a level.")).font(.subheadline)
                .foregroundStyle(SagePaint.secondaryText).fixedSize(horizontal: false, vertical: true).accessibilityIdentifier(idPrefix + "level.intro")
            row("NTRP", prompt: "e.g. 3.5", $draft.ntrp, id: idPrefix + "level.ntrp")
            row("UTR singles", prompt: "", $draft.utrSingles, id: idPrefix + "level.utrSingles")
            row("UTR doubles", prompt: "", $draft.utrDoubles, id: idPrefix + "level.utrDoubles")
            row("WTN", prompt: "", $draft.wtn, id: idPrefix + "level.wtn")
            FormField("UTR profile number (optional)", text: $draft.utrProfileId, keyboard: .numberPad,
                      hint: "The number at the end of the UTR profile link. Shown as “UTR profile linked”.")
            if !draft.hasRating {
                Picker("No rating? Pick a level", selection: $draft.tier) {
                    Text("Choose a level").tag(String?.none)
                    ForEach(tiers) { Text($0.label).tag(Optional($0.value)) }
                }
                .accessibilityIdentifier(idPrefix + "level.tier")
            }
            if !draft.invalidFields.isEmpty {
                Text("Enter a number for \(draft.invalidFields.joined(separator: ", ")).").font(.caption).foregroundStyle(SagePaint.error)
            }
        }
    }

    private func row(_ label: String, prompt: String, _ text: Binding<String>, id: String) -> some View {
        FormField(label, text: text, prompt: prompt, keyboard: .decimalPad, identifier: id)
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
                    } header: { SageCopy {
                        Text(Labels.shared.levelGate("title"))
                    } } footer: { SageCopy {
                        Text(Labels.shared.levelGate("why"))
                    } }
                    Section {
                        Button(saving ? "Saving…" : Labels.shared.levelGate("save")) { Task { await save(playsTennis: true) } }.transaction { $0.animation = nil }
                            .disabled(saving || draft.input.isEmpty || !draft.invalidFields.isEmpty)
                            .accessibilityIdentifier("level.save")
                        if account.canSkipLevel == true {
                            Button(Labels.shared.levelGate("dontPlay")) { Task { await save(playsTennis: false) } }.disabled(saving)
                                .accessibilityIdentifier("level.skip")
                        }
                    } footer: { SageCopy {
                        if account.canSkipLevel == true {
                            Text("You can still book for your juniors and coach. Add your level before booking for yourself.")
                        }
                    } }
                    Section { DifferentNumberButton() }.listRowBackground(Color.clear)
                }
            }
            .sagePush()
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
