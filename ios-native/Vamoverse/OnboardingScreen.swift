import SwiftUI
import VamoKit

struct OnboardingScreen: View {
    let account: Account
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @Environment(Navigator.self) private var navigator
    @State private var name = ""
    @State private var coaching = false
    @State private var hitting = false
    @State private var parent = false
    @State private var adult = false
    @State private var texts: Bool?
    @State private var plays = true
    @State private var level = LevelDraft()
    @State private var tiers: [TierOptions.Option] = []
    @State private var saving = false

    var body: some View {
        NavigationStack {
            Form {
                Section { KeypadField(label: "Your name", placeholder: "Your name", text: $name, alignment: .natural, keyboard: .default, contentType: .name, capitalization: .words) } header: { Text("Your name") } footer: { Text("Two quick questions and you’re in.") }
                Section {
                    toggle("I coach tennis", "Run lessons, get paid, manage your students", $coaching)
                    toggle("I’m a paid hitting partner", "Offer hitting sessions by the hour", $hitting)
                    toggle("I book for my kids", "Add juniors to your account after this step", $parent)
                } header: {
                    Text("What will you use Vamoverse for? (choose any)")
                } footer: {
                    Text("Everyone can book lessons and hitting sessions.")
                }
                Section {
                    toggle("I’m 18 or older", "Players under 18 are added by a parent or guardian.", $adult)
                }
                Section {
                    Toggle(Labels.shared.levelGate("playsTennis"), isOn: $plays).accessibilityIdentifier("onboarding.plays")
                    if plays { LevelFields(draft: $level, tiers: tiers) }
                } header: {
                    Text(Labels.shared.levelGate("title"))
                } footer: {
                    Text(plays ? "Then add your rating, or pick a level if you don’t have one." : Labels.shared.levelGate("dontPlay"))
                }
                Section {
                    Picker(Labels.shared.phoneVerify("textsQuestion"), selection: $texts) {
                        Text(Labels.shared.phoneVerify("textsYes")).tag(Optional(true))
                        Text(Labels.shared.phoneVerify("textsNo")).tag(Optional(false))
                    }
                    .pickerStyle(.inline)
                    .accessibilityIdentifier("onboarding.texts")
                } footer: {
                    Text("\(Labels.shared.phoneVerify("textsWhy")) \(Labels.shared.phoneVerify("textsLater"))")
                }
                Section {
                    Button(saving ? "Saving…" : "Continue", action: submit)
                        .frame(maxWidth: .infinity)
                        .disabled(saving || name.trimmingCharacters(in: .whitespaces).isEmpty || texts == nil
                                  || (plays && (level.input.isEmpty || !level.invalidFields.isEmpty)))
                        .accessibilityIdentifier("onboarding.continue")
                }
                Section { Button("Sign out", role: .destructive) { session.signOut() } }
            }
            .navigationTitle("Welcome to Vamoverse")
        }
        .onAppear { if name.isEmpty { name = account.displayName } }
        .task { tiers = (try? await session.api.run(.profileTierOptions, TierOptionsInput(playerId: account.playerId)).tiers) ?? [] }
    }

    private func toggle(_ title: String, _ hint: String, _ isOn: Binding<Bool>) -> some View {
        Toggle(isOn: isOn) {
            VStack(alignment: .leading, spacing: 2) {
                Text(title)
                Text(hint).font(.caption).foregroundStyle(.secondary)
            }
        }
    }

    private func submit() {
        saving = true
        Task {
            defer { saving = false }
            let input = OnboardingInput(displayName: name, adult: adult, offersCoaching: coaching, offersHitting: hitting, notifySms: texts ?? false,
                                         playsTennis: plays, level: plays ? level.input : nil)
            guard await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.onboardingComplete, input) }) != nil else { return }
            if coaching || hitting { navigator.pending = .business(welcome: true) }
            else if parent { navigator.pending = .family(welcome: true) }
            await session.reload()
        }
    }
}
