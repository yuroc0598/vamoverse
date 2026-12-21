import SwiftUI
import VamoKit

/// Build 83 blocker #2: the system UISwitch Toggle does not actuate taps on
/// the lane builds (enabled, never flips), while the app's Button-driven
/// switches flip fine. Same mechanism as EPToggleStyle, without its
/// hardcoded identifier or label restyle, so row identifiers and AX Switch
/// roles stay exactly as they were.
private struct OnboardingSwitchStyle: ToggleStyle {
    func makeBody(configuration: Configuration) -> some View {
        Button { configuration.isOn.toggle() } label: {
            HStack(spacing: 0) {
                configuration.label
                Spacer(minLength: 8)
                ZStack(alignment: configuration.isOn ? .trailing : .leading) {
                    RoundedRectangle(cornerRadius: 15.5, style: .continuous)
                        .fill(configuration.isOn ? EP.green : EP.line)
                        .frame(width: 51, height: 31)
                    Circle()
                        .fill(Color.white)
                        .frame(width: 25, height: 25)
                        .padding(2)
                }
            }
        }
        .buttonStyle(.plain)
    }
}

private func copy(_ key: String, _ fallback: String) -> String {
    Labels.shared.onboardingCopy(key, fallback: fallback)
}

private func copy(_ key: String, _ values: [String: String], _ fallback: String) -> String {
    Labels.shared.onboardingCopy(key, values, fallback: fallback)
}

private let onboardingGoals = ["Compete in tournaments", "Join a team", "Get fit", "Meet people to play with"]
private let onboardingInterests = ["lessons", "groups", "hiring a paid hitter", "casual practice", "camps", "tournaments"]

private struct KidDraft: Identifiable, Equatable {
    let id = UUID()
    var name = ""
    var birthDate: Date? = nil
    var level = LevelDraft()
    var consent = false
    var interests: [String] = []

    static let defaultBirthDate = Calendar.current.date(byAdding: .year, value: -10, to: .now) ?? .now

    var input: SetupKidInput {
        SetupKidInput(displayName: name.trimmingCharacters(in: .whitespaces), birthDate: birthDate.map(Self.format) ?? "",
                      level: level.input.isEmpty ? nil : level.input, guardianConsent: consent, interests: interests)
    }

    static func format(_ date: Date) -> String {
        let parts = Calendar.current.dateComponents([.year, .month, .day], from: date)
        return String(format: "%04d-%02d-%02d", parts.year ?? 0, parts.month ?? 1, parts.day ?? 1)
    }
}

struct OnboardingScreen: View {
    let account: Account
    @Environment(SessionStore.self) private var session
    @Environment(Navigator.self) private var navigator
    @State private var name = ""
    @State private var city = ""
    @State private var username = ""
    @State private var usernameEdited = false
    @State private var adult = false
    @State private var plays = false
    @State private var level = LevelDraft()
    @State private var goals: [String] = []
    @State private var parent = false
    @State private var kids: [KidDraft] = []
    @State private var birthPickerKid: UUID? = nil
    @State private var coaching = false
    @State private var hitting = false
    @State private var tiers: [TierOptions.Option] = []
    @State private var juniorTiers: [TierOptions.Option] = []
    @State private var saving = false
    @State private var error: APIError?

    var body: some View {
        NavigationStack {
            ScrollViewReader { proxy in
            Form {
                Section {
                    KeypadField(label: copy("nameLabel", "Your name"), placeholder: copy("nameLabel", "Your name"), text: $name, alignment: .natural,
                                keyboard: .default, contentType: .name, capitalization: .words, identifier: "setup.name")
                    fieldError("displayName")
                } header: { SageCopy {
                    Text(copy("nameLabel", "Your name"))
                } }
                .id("displayName")
                Section {
                    KeypadField(label: copy("cityLabel", "City"), placeholder: copy("cityLabel", "City"), text: $city, alignment: .natural,
                                keyboard: .default, capitalization: .words, identifier: "setup.city")
                        .frame(minHeight: 44)
                } header: { SageCopy {
                    Text(copy("cityLabel", "City"))
                } } footer: { SageCopy {
                    Text(copy("cityHint", "Once, for finding nearby lessons and players."))
                } }
                Section {
                    HStack(spacing: 4) {
                        Text("@").foregroundStyle(SagePaint.secondaryText)
                        KeypadField(label: "Username", placeholder: "Username", text: Binding { username } set: { if $0 != username { username = $0; usernameEdited = true } },
                                    alignment: .natural, keyboard: .asciiCapable, capitalization: .none, autocorrect: false, identifier: "setup.username",
                                    format: { $0.lowercased() })
                            .frame(minHeight: 44)
                    }
                    fieldError("username")
                } header: { SageCopy {
                    Text("Username")
                } } footer: { SageCopy {
                    Text("People can find you by it. You can change it later in Me.")
                } }
                .id("username")
                Section {
                    box(copy("adult", "I’m 18 or older"), copy("adultHint", "Players under 18 are added by a parent or guardian."), $adult, id: "setup.adult")
                    fieldError("adult")
                }
                .id("adult")
                Section {
                    box(copy("plays", "I play"), copy("playsHint", "Add your rating, or pick a level if you don’t have one."), $plays, id: "setup.plays")
                    if plays { LevelFields(draft: $level, tiers: tiers) }
                    fieldError("level")
                    if plays {
                        SageCopy {
                            Text(copy("goalsTitle", "Goals"))
                        }
                        ForEach(onboardingGoals, id: \.self) { goal in
                            pick(goal, isOn: goals.contains(goal), id: "setup.goal.\(goal)") { goals = toggled(goals, goal) }
                        }
                        fieldError("goals")
                    }
                    box(copy("kids", "I book for my kids"), copy("kidsHint", "Add each child now. You can add more later."), $parent, id: "setup.kids")
                    box(copy("coach", "I coach"), copy("coachHint", "Run lessons, get paid, manage your students"), $coaching, id: "setup.coach")
                    box(copy("hitting", "I offer paid hitting"), copy("hittingHint", "Offer hitting sessions by the hour"), $hitting, id: "setup.hitting")
                } header: { SageCopy {
                    Text(copy("useTitle", "How you’ll use Vamoverse (pick at least one)"))
                        .id("use")
                } } footer: { SageCopy {
                    fieldError("picks")
                } }
                if parent {
                    ForEach($kids) { $kid in
                        let index = kids.firstIndex { $0.id == kid.id } ?? 0
                        kidSection($kid, index: index)
                    }
                    Section {
                        Button(copy("addKid", "Add another child")) { kids.append(KidDraft()) }.accessibilityIdentifier("setup.addKid")
                        fieldError("kids")
                    }
                    .id("kids")
                }
                if let error, error.detail("field") == nil {
                    Text(error.message).font(.subheadline).foregroundStyle(SagePaint.error).accessibilityIdentifier("setup.error")
                }
                Section {
                    Button(saving ? copy("saving", "Saving…") : copy("continue", "Continue"), action: submit)
                        .frame(maxWidth: .infinity)
                        .disabled(saving || name.trimmingCharacters(in: .whitespaces).isEmpty)
                        .accessibilityIdentifier("onboarding.continue")
                }
                Section { DifferentNumberButton() }.listRowBackground(Color.clear)
            }
            .onChange(of: error) { _, now in
                guard let field = now?.detail("field"), let anchor = scrollAnchor(for: field) else { return }
                withAnimation { proxy.scrollTo(anchor, anchor: .top) }
            }
            }
            .scrollDismissesKeyboard(.interactively)
            .dismissKeyboardOnTapOutside()
            .sagePush()
            .navigationTitle(copy("title", "Set up your account"))
        }
        .onAppear { if name.isEmpty { name = account.displayName } }
        .onChange(of: parent) { _, on in if on && kids.isEmpty { kids = [KidDraft()] } }
        .onChange(of: name) { _, _ in clearError(matching: "displayName") }
        .onChange(of: username) { _, _ in if error?.detail("field") == "username" { error = nil } }
        .task(id: name) {
            let trimmed = name.trimmingCharacters(in: .whitespaces)
            guard !usernameEdited, trimmed.count >= 2 else { return }
            try? await Task.sleep(for: .milliseconds(350))
            guard !Task.isCancelled, !usernameEdited,
                  let suggested = try? await session.api.run(.accountSuggestUsername, SuggestUsernameInput(name: trimmed)) else { return }
            if !usernameEdited { username = suggested.username }
        }
        .onChange(of: adult) { _, _ in clearError(matching: "adult") }
        .onChange(of: plays) { _, _ in clearError(matching: "plays", "level", "goals", "picks") }
        .onChange(of: level) { _, _ in clearError(matching: "level") }
        .onChange(of: goals) { _, _ in clearError(matching: "goals") }
        .onChange(of: parent) { _, _ in clearError(matching: "picks", "kids") }
        .onChange(of: kids) { _, _ in clearError(matching: "kids") }
        .onChange(of: coaching) { _, _ in clearError(matching: "picks") }
        .onChange(of: hitting) { _, _ in clearError(matching: "picks") }
        .task {
            tiers = (try? await session.api.run(.profileTierOptions, TierOptionsInput(playerId: account.playerId)).tiers) ?? []
            juniorTiers = (try? await session.api.run(.profileTierOptions, TierOptionsInput(junior: true)).tiers) ?? []
        }
    }

    private func kidSection(_ kid: Binding<KidDraft>, index: Int) -> some View {
        Section {
            KeypadField(label: copy("kidName", "Child’s name"), placeholder: copy("kidName", "Child’s name"), text: kid.name, alignment: .natural,
                        keyboard: .default, contentType: .givenName, capitalization: .words, identifier: "setup.kid.\(index).name")
            fieldError("kids.\(index).displayName")
            if let date = kid.wrappedValue.birthDate {
                FormDateTimeRow(label: copy("kidBirth", "Birth date"), selection: Binding { date } set: { kid.wrappedValue.birthDate = $0 }, upperBound: .now)
                    .accessibilityIdentifier("setup.kid.\(index).birth")
                Text(String(Calendar.current.component(.year, from: date)))
                    .font(.caption)
                    .foregroundStyle(SagePaint.secondaryText)
                    .accessibilityIdentifier("setup.kid.\(index).birthYear")
            } else if birthPickerKid == kid.wrappedValue.id {
                FormDateTimeRow(label: copy("kidBirth", "Birth date"), selection: Binding { kid.wrappedValue.birthDate ?? KidDraft.defaultBirthDate } set: { kid.wrappedValue.birthDate = $0 }, upperBound: .now)
                    .accessibilityIdentifier("setup.kid.\(index).birth")
            } else {
                Button(copy("addBirth", "Add birth date")) { birthPickerKid = kid.wrappedValue.id }
                    .accessibilityIdentifier("setup.kid.\(index).addBirth")
            }
            fieldError("kids.\(index).birthDate")
            LevelFields(draft: kid.level, tiers: juniorTiers.isEmpty ? tiers : juniorTiers, idPrefix: "setup.kid.\(index).")
            fieldError("kids.\(index).level")
            SageCopy {
                Text(copy("interestsTitle", "Interests"))
            }
            ForEach(onboardingInterests, id: \.self) { interest in
                pick(interest, isOn: kid.wrappedValue.interests.contains(interest), id: "setup.kid.\(index).interest.\(interest)") {
                    kid.wrappedValue.interests = toggled(kid.wrappedValue.interests, interest)
                }
            }
            let childName = kid.wrappedValue.name.trimmingCharacters(in: .whitespaces)
            Toggle(copy("kidConsent", ["name": childName.isEmpty ? copy("thisChild", "this child") : childName],
                        "I’m \(childName.isEmpty ? "this child" : childName)’s parent or legal guardian"), isOn: kid.consent)
                .toggleStyle(OnboardingSwitchStyle())
                .accessibilityIdentifier("setup.kid.\(index).consent")
            fieldError("kids.\(index).guardianConsent")
            if kids.count > 1 {
                Button(role: .destructive) { kids.removeAll { $0.id == kid.wrappedValue.id } } label: { Text(copy("removeKid", "Remove")).foregroundStyle(SagePaint.destructive) }
            }
        } header: { SageCopy {
            Text(childName(kid.wrappedValue, index: index))
        } }
        .id("kids.\(index)")
    }

    private func childName(_ kid: KidDraft, index: Int) -> String {
        let trimmed = kid.name.trimmingCharacters(in: .whitespaces)
        return trimmed.isEmpty ? copy("childNumber", ["number": "\(index + 1)"], "Child \(index + 1)") : trimmed
    }

    private func scrollAnchor(for field: String) -> String? {
        switch field {
        case "displayName", "username", "adult", "kids": return field
        case "level", "goals", "picks": return "use"
        default:
            let parts = field.split(separator: ".")
            guard parts.count >= 2, parts[0] == "kids", Int(parts[1]) != nil else { return nil }
            return "kids.\(parts[1])"
        }
    }

    private func clearError(matching prefixes: String...) {
        guard let field = error?.detail("field") else { return }
        if prefixes.contains(where: { field == $0 || field.hasPrefix($0 + ".") }) { error = nil }
    }

    @ViewBuilder
    private func fieldError(_ field: String) -> some View {
        if let error, error.detail("field") == field {
            Text(error.message).font(.caption).foregroundStyle(SagePaint.error).accessibilityIdentifier("setup.fieldError")
        }
    }

    private func toggled(_ list: [String], _ value: String) -> [String] {
        list.contains(value) ? list.filter { $0 != value } : list + [value]
    }

    private func pick(_ title: String, isOn: Bool, id: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: 0) {
                Text(title)
                Spacer(minLength: 8)
                Image(systemName: isOn ? "checkmark.circle.fill" : "circle")
                    .foregroundStyle(isOn ? EP.green : SagePaint.secondaryText)
                    .font(.title3)
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier(id)
    }

    private func box(_ title: String, _ hint: String, _ isOn: Binding<Bool>, id: String) -> some View {
        Toggle(isOn: isOn) {
            VStack(alignment: .leading, spacing: 2) {
                Text(title)
                Text(hint).font(.caption).foregroundStyle(SagePaint.secondaryText)
            }
        }
        .toggleStyle(OnboardingSwitchStyle())
        .accessibilityIdentifier(id)
    }

    private func submit() {
        saving = true
        error = nil
        let handle = username.trimmingCharacters(in: .whitespaces)
        let cityTrimmed = city.trimmingCharacters(in: .whitespaces)
        let input = OnboardingInput(displayName: name.trimmingCharacters(in: .whitespaces), username: handle.isEmpty ? nil : handle, adult: adult, playsTennis: plays, level: plays ? level.input : nil,
                                    goals: plays ? goals : [], city: cityTrimmed.isEmpty ? nil : cityTrimmed,
                                    booksForKids: parent, kids: parent ? kids.map(\.input) : [], offersCoaching: coaching, offersHitting: hitting)
        endEditingThen {
            Task {
                defer { saving = false }
                do throws(APIError) {
                    let done = try await session.api.run(.onboardingComplete, input)
                    if navigator.resume != nil, !done.kids.isEmpty { navigator.resume?.playerIds = done.kids.map(\.id) }
                    if done.next == "business" { navigator.pending = .business(welcome: true) }
                    else if plays || parent { navigator.pending = .find }
                    await session.reload()
                } catch {
                    self.error = error
                }
            }
        }
    }
}
