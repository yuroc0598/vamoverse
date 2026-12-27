import SwiftUI
import VamoKit

private func copy(_ key: String, _ fallback: String) -> String {
    Labels.shared.onboardingCopy(key, fallback: fallback)
}

private func copy(_ key: String, _ values: [String: String], _ fallback: String) -> String {
    Labels.shared.onboardingCopy(key, values, fallback: fallback)
}

private let onboardingGoals = ["Compete in tournaments", "Join a team", "Get fit", "Meet people to play with"]
private let onboardingInterests = ["lessons", "groups", "hiring a paid hitter", "casual practice", "camps", "tournaments"]

private enum SetupStep: String, Hashable {
    case roles, about, children, goals, next

    static func fromServer(_ step: String?) -> SetupStep {
        switch step {
        case "about": return .about
        case "kids": return .children
        case "goals": return .goals
        default: return .roles
        }
    }
}

enum SetupLevelKind: String, Codable, Sendable {
    case beginner, utr, ntrp
}

struct SetupKid: Identifiable, Equatable, Codable, Sendable {
    var id = UUID()
    var name = ""
    var birthYear: Int? = nil
    var consent = false
    var kind = SetupLevelKind.beginner
    var rating = ""
    var interests: [String] = []
    var more = false

    var levelInput: LevelInput? {
        SetupLevel.input(kind: kind, rating: rating)
    }
}

private enum SetupLevel {
    static func input(kind: SetupLevelKind, rating: String) -> LevelInput? {
        let trimmed = rating.trimmingCharacters(in: .whitespaces)
        if trimmed.isEmpty { return nil }
        guard let value = Double(trimmed) else { return nil }
        switch kind {
        case .beginner: return nil
        case .utr: return LevelInput(utrSingles: value)
        case .ntrp: return LevelInput(ntrp: value)
        }
    }

    static func ratingError(kind: SetupLevelKind, rating: String) -> String? {
        let trimmed = rating.trimmingCharacters(in: .whitespaces)
        if trimmed.isEmpty || Double(trimmed) != nil { return nil }
        switch kind {
        case .beginner: return nil
        case .utr: return "Enter a number for UTR singles."
        case .ntrp: return "Enter a number for NTRP."
        }
    }
}

struct SetupDraftStore {
    struct Drafts: Codable {
        var name = ""
        var city = ""
        var adult = false
        var parent = false
        var plays = false
        var coaching = false
        var hitting = false
        var levelKind = SetupLevelKind.beginner
        var levelRating = ""
        var goals: [String] = []
        var kids: [SetupKid] = []
        var savedKidIds: [UUID] = []
        var kidName = ""
        var kidYear: Int? = nil
        var path: [String] = []
    }

    static func load(userId: String) -> Drafts? {
        guard let data = UserDefaults.standard.data(forKey: "setup.drafts.\(userId)") else { return nil }
        return try? JSONDecoder().decode(Drafts.self, from: data)
    }

    static func save(_ drafts: Drafts, userId: String) {
        guard let data = try? JSONEncoder().encode(drafts) else { return }
        UserDefaults.standard.set(data, forKey: "setup.drafts.\(userId)")
    }

    static func clear(userId: String) {
        UserDefaults.standard.removeObject(forKey: "setup.drafts.\(userId)")
    }
}

struct OnboardingScreen: View {
    let account: Account
    let startStep: String?
    @Environment(SessionStore.self) private var session
    @Environment(Navigator.self) private var navigator
    @Environment(Toasts.self) private var toasts
    @Environment(\.dismiss) private var dismiss
    @State private var path: [SetupStep] = []
    @State private var name = ""
    @State private var city = ""
    @State private var adult = false
    @State private var parent = false
    @State private var plays = false
    @State private var coaching = false
    @State private var hitting = false
    @State private var levelKind = SetupLevelKind.beginner
    @State private var levelRating = ""
    @State private var goals: [String] = []
    @State private var kids: [SetupKid] = []
    @State private var savedKidIds: [UUID] = []
    @State private var family: [String] = []
    @State private var kidName = ""
    @State private var kidYear: Int? = nil
    @State private var kidYearShown = false
    @State private var kidNameError: String? = nil
    @State private var kidYearError: String? = nil
    @State private var adultError = false
    @State private var ratingError: String? = nil
    @State private var saving = false
    @State private var error: APIError?

    private let rootStep: SetupStep
    private let resume: Bool

    init(account: Account, startStep: String? = nil) {
        self.account = account
        self.startStep = startStep
        let drafts = SetupDraftStore.load(userId: account.userId)
        rootStep = SetupStep.fromServer(startStep)
        resume = startStep != nil
        _name = State(initialValue: drafts?.name ?? "")
        _city = State(initialValue: drafts?.city ?? "")
        _adult = State(initialValue: drafts?.adult ?? account.adultConfirmed)
        _parent = State(initialValue: drafts?.parent ?? false)
        _plays = State(initialValue: drafts?.plays ?? false)
        _coaching = State(initialValue: drafts?.coaching ?? false)
        _hitting = State(initialValue: drafts?.hitting ?? false)
        _levelKind = State(initialValue: drafts?.levelKind ?? .beginner)
        _levelRating = State(initialValue: drafts?.levelRating ?? "")
        _goals = State(initialValue: drafts?.goals ?? [])
        _kids = State(initialValue: drafts?.kids ?? [])
        _savedKidIds = State(initialValue: drafts?.savedKidIds ?? [])
        _kidName = State(initialValue: drafts?.kidName ?? "")
        _kidYear = State(initialValue: drafts?.kidYear ?? nil)
        _path = State(initialValue: resume ? [] : drafts?.path.compactMap(SetupStep.init(rawValue:)) ?? [])
    }

    var body: some View {
        Group {
            if resume {
                stepView(path.last ?? rootStep)
                    .id(path.last ?? rootStep)
            } else {
                NavigationStack(path: $path) {
                    stepView(rootStep)
                        .navigationDestination(for: SetupStep.self) { stepView($0) }
                }
            }
        }
        .onAppear { if name.isEmpty { name = account.displayName } }
        .onChange(of: name) { _, _ in saveDrafts(); clearError(matching: "displayName") }
        .onChange(of: city) { _, _ in saveDrafts(); clearError(matching: "city") }
        .onChange(of: adult) { _, _ in saveDrafts(); adultError = false; clearError(matching: "adult") }
        .onChange(of: parent) { _, _ in saveDrafts(); clearError(matching: "picks", "kids") }
        .onChange(of: plays) { _, _ in saveDrafts(); clearError(matching: "plays", "level", "goals", "picks") }
        .onChange(of: coaching) { _, _ in saveDrafts(); clearError(matching: "picks") }
        .onChange(of: hitting) { _, _ in saveDrafts(); clearError(matching: "picks") }
        .onChange(of: levelKind) { _, _ in saveDrafts(); ratingError = nil; clearError(matching: "level") }
        .onChange(of: levelRating) { _, _ in saveDrafts(); ratingError = nil; clearError(matching: "level") }
        .onChange(of: goals) { _, _ in saveDrafts(); clearError(matching: "goals") }
        .onChange(of: kids) { _, _ in saveDrafts(); clearError(matching: "kids") }
        .onChange(of: kidName) { _, typed in
            saveDrafts()
            if FamilyAskCopy.nameTaken(typed, by: childNames) == nil { kidNameError = nil }
        }
        .onChange(of: kidYear) { _, _ in saveDrafts() }
        .onChange(of: path) { _, _ in saveDrafts() }
        .sagePush()
    }

    private var hasRole: Bool { parent || plays || coaching || hitting }

    private func orderedSteps() -> [SetupStep] {
        [.roles, .about] + (parent ? [.children] : []) + (plays ? [.goals] : [])
    }

    private func stepAfter(_ step: SetupStep) -> SetupStep? {
        let order = orderedSteps()
        guard let index = order.firstIndex(of: step), index + 1 < order.count else { return nil }
        return order[index + 1]
    }

    private func goBack() {
        if !path.isEmpty { path.removeLast() }
        else if resume { dismiss() }
    }

    private func stepView(_ step: SetupStep) -> some View {
        Group {
            switch step {
            case .roles: rolesStep
            case .about: aboutStep
            case .children: childrenStep
            case .goals: goalsStep
            case .next: nextStep
            }
        }
        .navigationBarBackButtonHidden(true)
        .toolbar(.hidden, for: .navigationBar)
    }

    private var rolesStep: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 0) {
                EPPageHeader(title: copy("startTitle", "Get started"), back: goBack, showsBack: resume || !path.isEmpty)
                VStack(alignment: .leading, spacing: 16) {
                    VStack(alignment: .leading, spacing: 4) {
                        Text(copy("startQuestion", "What brings you to Vamoverse?")).font(.system(size: 20, weight: .bold))
                        Text(copy("startHint", "Choose all that apply. You can change this later.")).font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                    }
                    VStack(spacing: 0) {
                        roleRow(copy("roleParent", "Parent / guardian"), $parent, id: "setup.kids")
                        roleRow(copy("rolePlayer", "Player"), $plays, id: "setup.plays")
                        roleRow(copy("roleCoach", "Coach"), $coaching, id: "setup.coach")
                        roleRow(copy("roleHitter", "Paid hitter"), $hitting, id: "setup.hitting")
                    }
                    Button {
                        adult.toggle()
                    } label: {
                        HStack(spacing: 12) {
                            Image(systemName: adult ? "checkmark.square.fill" : "square")
                                .foregroundStyle(adult ? EP.green : SagePaint.secondaryText)
                                .font(.title2)
                            VStack(alignment: .leading, spacing: 2) {
                                Text(copy("adult", "I’m 18 or older"))
                                Text(copy("adultHint", "Players under 18 are added by a parent or guardian.")).font(.caption).foregroundStyle(SagePaint.secondaryText)
                            }
                            Spacer(minLength: 0)
                        }
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityIdentifier("setup.adult")
                    if adultError {
                        Text(copy("adultError", "You must be 18 or older. A parent or guardian can add players under 18."))
                            .font(.caption).foregroundStyle(SagePaint.error).accessibilityIdentifier("setup.fieldError")
                    }
                    fieldError("adult")
                    fieldError("picks")
                    Text(copy("textUpdates", "Text updates are on. You can turn them off in Settings, under Notifications."))
                        .font(.caption).foregroundStyle(SagePaint.secondaryText)
                        .accessibilityIdentifier("setup.textUpdates")
                    if hasRole {
                        Button(saving ? copy("saving", "Saving…") : copy("continue", "Continue")) { continueFrom(.roles) }
                            .buttonStyle(EPButtonStyle(role: .primary))
                            .disabled(saving)
                            .accessibilityIdentifier("onboarding.continue")
                    }
                    Button(copy("skip", "Skip for now")) { skipFrom(.roles) }
                        .buttonStyle(EPButtonStyle(role: .secondary))
                        .disabled(saving)
                        .accessibilityIdentifier("onboarding.skip")
                    DifferentNumberButton()
                    banner(for: .roles)
                }
                .padding(.horizontal, 16)
                .padding(.vertical, 16)
            }
        }
        .scrollDismissesKeyboard(.interactively)
        .dismissKeyboardOnTapOutside()
    }

    private func roleRow(_ title: String, _ isOn: Binding<Bool>, id: String) -> some View {
        Button { isOn.wrappedValue.toggle() } label: {
            HStack(spacing: 12) {
                Image(systemName: isOn.wrappedValue ? "checkmark.square.fill" : "square")
                    .foregroundStyle(isOn.wrappedValue ? EP.green : SagePaint.secondaryText)
                    .font(.title2)
                Text(title)
                Spacer(minLength: 0)
            }
            .padding(.vertical, 10)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier(id)
    }

    private var aboutStep: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 0) {
                EPPageHeader(title: copy("aboutTitle", "About you"), back: goBack, showsBack: resume || !path.isEmpty)
                VStack(alignment: .leading, spacing: 16) {
                    initialsAvatar
                    FormField(copy("nameLabel", "Your name"), text: $name, contentType: .name, capitalization: .words, identifier: "setup.name", boxed: true)
                    fieldError("displayName")
                    FormField(copy("cityLabel", "City"), text: $city, capitalization: .words, identifier: "setup.city", boxed: true)
                    fieldError("city")
                    if plays {
                        VStack(alignment: .leading, spacing: 8) {
                            Text(copy("ownLevel", "Your level")).font(.system(size: 17, weight: .semibold))
                            levelPills(kind: $levelKind, idPrefix: "setup.level")
                            if levelKind != .beginner {
                                FormField(copy("ratingLabel", "Rating"), text: $levelRating, keyboard: .decimalPad, identifier: "setup.level.rating", boxed: true)
                            }
                            if let ratingError {
                                Text(ratingError).font(.caption).foregroundStyle(SagePaint.error).accessibilityIdentifier("setup.fieldError")
                            }
                            fieldError("level")
                        }
                    }
                    if !name.trimmingCharacters(in: .whitespaces).isEmpty {
                        Button(saving ? copy("saving", "Saving…") : copy("continue", "Continue")) { continueFrom(.about) }
                            .buttonStyle(EPButtonStyle(role: .primary))
                            .disabled(saving)
                            .accessibilityIdentifier("onboarding.continue")
                    }
                    Button(copy("skip", "Skip for now")) { skipFrom(.about) }
                        .buttonStyle(EPButtonStyle(role: .secondary))
                        .disabled(saving)
                        .accessibilityIdentifier("onboarding.skip")
                    banner(for: .about)
                }
                .padding(.horizontal, 16)
                .padding(.vertical, 16)
            }
        }
        .scrollDismissesKeyboard(.interactively)
        .dismissKeyboardOnTapOutside()
    }

    private var initialsAvatar: some View {
        let parts = name.trimmingCharacters(in: .whitespaces).split(separator: " ")
        let initials = (parts.first?.first.map(String.init) ?? "") + (parts.dropFirst().first?.first.map(String.init) ?? "")
        return ZStack {
            Circle().fill(EP.tintMint).frame(width: 72, height: 72)
            Text(initials.isEmpty ? "?" : initials).font(.system(size: 24, weight: .semibold)).foregroundStyle(EP.green)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private var childrenStep: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 0) {
                EPPageHeader(title: copy("kidsTitle", "Children"), back: goBack, showsBack: resume || !path.isEmpty)
                VStack(alignment: .leading, spacing: 16) {
                    VStack(alignment: .leading, spacing: 4) {
                        Text(copy("kidsTitle", "Children")).font(.system(size: 20, weight: .bold))
                        Text(copy("kidsIntro", "Children have no login. You book, pay and chat for them.")).font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                    }
                    if kids.isEmpty {
                        Text(copy("noKids", "No children yet.")).foregroundStyle(SagePaint.secondaryText)
                    }
                    ForEach(kids.indices, id: \.self) { index in
                        addedKid($kids[index], index: index)
                    }
                    fieldError("kids")
                    VStack(alignment: .leading, spacing: 8) {
                        Text(copy(kids.isEmpty ? "addChild" : "addAnotherChild", kids.isEmpty ? "ADD A CHILD" : "ADD ANOTHER CHILD")).font(.system(size: 15, weight: .bold))
                        FormField(copy("kidName", "First name"), text: $kidName, contentType: .givenName, capitalization: .words, identifier: "setup.kid.name", boxed: true)
                        if let kidNameError {
                            Text(kidNameError).font(.caption).foregroundStyle(SagePaint.error).accessibilityIdentifier("setup.fieldError")
                        }
                        Button { kidYearShown = true } label: {
                            HStack {
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(copy("kidYear", "Birth year")).font(.caption).foregroundStyle(SagePaint.secondaryText)
                                    if let kidYear {
                                        Text(verbatim: "\(kidYear)").foregroundStyle(Color.primary)
                                    } else {
                                        Text(copy("choose", "Choose")).foregroundStyle(SagePaint.secondaryText)
                                    }
                                }
                                Spacer(minLength: 0)
                            }
                            .padding(.horizontal, 12)
                            .padding(.vertical, 10)
                            .background(RoundedRectangle(cornerRadius: 10).fill(Color.white).stroke(EP.hairline))
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        .accessibilityIdentifier("setup.kid.year")
                        if let kidYearError {
                            Text(kidYearError).font(.caption).foregroundStyle(SagePaint.error).accessibilityIdentifier("setup.fieldError")
                        }
                        Button(copy("add", "Add")) { endEditingThen { addKid() } }
                            .buttonStyle(EPButtonStyle(role: .primary))
                            .accessibilityIdentifier("setup.kid.add")
                    }
                    if !kids.isEmpty {
                        if !kids.allSatisfy(\.consent) {
                            Text(copy("consentNeeded", "Turn on “I can manage” for each child to continue.")).font(.caption).foregroundStyle(SagePaint.secondaryText)
                        }
                        Button(saving ? copy("saving", "Saving…") : copy("continue", "Continue")) { continueFrom(.children) }
                            .buttonStyle(EPButtonStyle(role: .primary))
                            .disabled(saving || !kids.allSatisfy(\.consent))
                            .accessibilityIdentifier("onboarding.continue")
                    }
                    Button(copy("skip", "Skip for now")) { skipFrom(.children) }
                        .buttonStyle(EPButtonStyle(role: .secondary))
                        .disabled(saving)
                        .accessibilityIdentifier("onboarding.skip")
                    banner(for: .children)
                }
                .padding(.horizontal, 16)
                .padding(.vertical, 16)
            }
        }
        .sheet(isPresented: $kidYearShown) { BirthYearSheet(years: kidYears, selected: kidYear) { kidYear = $0 } }
        .scrollDismissesKeyboard(.interactively)
        .dismissKeyboardOnTapOutside()
        .task { await loadFamily() }
    }

    private var childNames: [String] { family + kids.map(\.name) }

    private func loadFamily() async {
        guard resume, let players: [Player] = try? await session.api.allPages(.listPlayers, NoInput()) else { return }
        family = players.filter { $0.guardianUserId == account.userId }.map(\.displayName)
    }

    private var kidYears: [Int] {
        let current = Calendar.current.component(.year, from: .now)
        return Array((current - 17 ... current - 1).reversed())
    }

    private func addedKid(_ kid: Binding<SetupKid>, index: Int) -> some View {
        let prefix = "setup.kid.added.\(index)"
        let trimmed = kid.wrappedValue.name.trimmingCharacters(in: .whitespaces)
        let age = kid.wrappedValue.birthYear.map { max(0, Calendar.current.component(.year, from: .now) - $0) }
        return VStack(alignment: .leading, spacing: 8) {
            if let age {
                Text(verbatim: "\(trimmed.uppercased()), \(age)").font(.system(size: 17, weight: .bold))
            } else {
                Text(trimmed.uppercased()).font(.system(size: 17, weight: .bold))
            }
            Toggle(copy("kidConsentSetup", ["name": trimmed], "I can manage \(trimmed): book and pay for lessons, camps and events, and chat with coaches."), isOn: kid.consent)
                .toggleStyle(VamoToggleStyle())
                .accessibilityIdentifier("\(prefix).consent")
            levelPills(kind: kid.kind, idPrefix: "\(prefix).level")
            if kid.wrappedValue.kind != .beginner {
                FormField(copy("ratingLabel", "Rating"), text: kid.rating, keyboard: .decimalPad, identifier: "\(prefix).rating", boxed: true)
            }
            if let message = SetupLevel.ratingError(kind: kid.wrappedValue.kind, rating: kid.wrappedValue.rating) {
                Text(message).font(.caption).foregroundStyle(SagePaint.error).accessibilityIdentifier("setup.fieldError")
            }
            interestsRow(interests: kid.interests, more: kid.more, idPrefix: prefix)
            fieldError("kids.\(index).displayName")
            fieldError("kids.\(index).birthDate")
            fieldError("kids.\(index).level")
            fieldError("kids.\(index).guardianConsent")
        }
        .padding(.vertical, 4)
    }

    private func interestsRow(interests: Binding<[String]>, more: Binding<Bool>, idPrefix: String) -> some View {
        Group {
            if more.wrappedValue {
                VStack(alignment: .leading, spacing: 8) {
                    ForEach(onboardingInterests, id: \.self) { interest in
                        interestButton(interest, interests: interests, idPrefix: idPrefix)
                    }
                    Button(copy("less", "Less ▴")) { more.wrappedValue.toggle() }
                        .font(.system(size: 15)).foregroundStyle(SagePaint.secondaryText)
                        .accessibilityIdentifier("\(idPrefix).more")
                }
            } else {
                HStack(spacing: 16) {
                    ForEach(Array(onboardingInterests.prefix(2)), id: \.self) { interest in
                        interestButton(interest, interests: interests, idPrefix: idPrefix)
                    }
                    Button(copy("more", "More ▾")) { more.wrappedValue.toggle() }
                        .font(.system(size: 15)).foregroundStyle(SagePaint.secondaryText)
                        .accessibilityIdentifier("\(idPrefix).more")
                }
            }
        }
    }

    private func interestButton(_ interest: String, interests: Binding<[String]>, idPrefix: String) -> some View {
        let on = interests.wrappedValue.contains(interest)
        return Button(interest) { interests.wrappedValue = toggled(interests.wrappedValue, interest) }
            .font(.system(size: 15, weight: on ? .semibold : .regular))
            .foregroundStyle(on ? EP.green : Color.primary)
            .accessibilityIdentifier("\(idPrefix).interest.\(interest)")
    }

    private func addKid() {
        kidNameError = nil
        kidYearError = nil
        let trimmed = kidName.trimmingCharacters(in: .whitespaces)
        guard !trimmed.isEmpty else {
            kidNameError = copy("kidNameNeeded", "Enter the child’s name.")
            return
        }
        if let taken = FamilyAskCopy.nameTaken(trimmed, by: childNames) {
            kidNameError = taken
            return
        }
        guard let kidYear else {
            kidYearError = copy("kidYearNeeded", "Choose the birth year.")
            return
        }
        var kid = SetupKid()
        kid.name = trimmed
        kid.birthYear = kidYear
        kids.append(kid)
        kidName = ""
        self.kidYear = nil
    }

    private var goalsStep: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 0) {
                EPPageHeader(title: copy("goalsTitle", "Goals"), back: goBack, showsBack: resume || !path.isEmpty)
                VStack(alignment: .leading, spacing: 16) {
                    VStack(alignment: .leading, spacing: 4) {
                        Text(copy("goalsHeading", "Playing goals")).font(.system(size: 20, weight: .bold))
                        Text(copy("goalsHint", "What fits comes first in Find.")).font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                    }
                    VStack(spacing: 0) {
                        ForEach(onboardingGoals, id: \.self) { goal in
                            pick(goal, isOn: goals.contains(goal), id: "setup.goal.\(goal)") { goals = toggled(goals, goal) }
                        }
                    }
                    fieldError("goals")
                    if !goals.isEmpty {
                        Button(saving ? copy("saving", "Saving…") : copy("continue", "Continue")) { continueFrom(.goals) }
                            .buttonStyle(EPButtonStyle(role: .primary))
                            .disabled(saving)
                            .accessibilityIdentifier("onboarding.continue")
                    }
                    Button(copy("skip", "Skip for now")) { skipFrom(.goals) }
                        .buttonStyle(EPButtonStyle(role: .secondary))
                        .disabled(saving)
                        .accessibilityIdentifier("onboarding.skip")
                    banner(for: .goals)
                }
                .padding(.horizontal, 16)
                .padding(.vertical, 16)
            }
        }
        .scrollDismissesKeyboard(.interactively)
        .dismissKeyboardOnTapOutside()
    }

    private var nextStep: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 0) {
                EPPageHeader(title: copy("nextTitle", "Next steps"), back: goBack, showsBack: resume || !path.isEmpty)
                VStack(alignment: .leading, spacing: 16) {
                    SetupNextRows(next: chosen) { finish(link: $0) }
                    Button(copy("nextChat", "Open Chat")) { finish(link: .messages) }
                        .buttonStyle(EPButtonStyle(role: .primary))
                        .accessibilityIdentifier("setup.next.chat")
                }
                .padding(.horizontal, 16)
                .padding(.vertical, 16)
            }
        }
    }

    private var chosen: SetupNext { SetupNext(userId: account.userId, parent: parent, plays: plays, goals: goals, kids: kids.map(\.name)) }

    private func levelPills(kind: Binding<SetupLevelKind>, idPrefix: String) -> some View {
        HStack(spacing: 8) {
            ForEach([(SetupLevelKind.beginner, copy("levelBeginner", "Beginner")), (.utr, copy("levelUtr", "UTR rated")), (.ntrp, copy("levelNtrp", "NTRP rated"))], id: \.0) { value, title in
                let on = kind.wrappedValue == value
                Button(title) { kind.wrappedValue = value }
                    .font(.system(size: 15, weight: on ? .semibold : .regular))
                    .foregroundStyle(on ? Color.white : Color.primary)
                    .padding(.horizontal, 14)
                    .padding(.vertical, 8)
                    .background(Capsule().fill(on ? EP.green : Color.white))
                    .overlay(Capsule().stroke(on ? Color.clear : EP.hairline))
                    .accessibilityIdentifier("\(idPrefix).\(value.rawValue)")
            }
        }
    }

    private func continueFrom(_ step: SetupStep) {
        switch step {
        case .roles:
            guard adult else { adultError = true; return }
            guard hasRole else { return }
        case .about:
            guard !name.trimmingCharacters(in: .whitespaces).isEmpty else { return }
            if plays, let message = SetupLevel.ratingError(kind: levelKind, rating: levelRating) {
                ratingError = message
                return
            }
        case .children:
            guard !kids.isEmpty, kids.allSatisfy(\.consent) else { return }
            for kid in kids {
                if SetupLevel.ratingError(kind: kid.kind, rating: kid.rating) != nil { return }
            }
        case .goals, .next:
            break
        }
        if resume { submitStep(from: step) }
        else if let next = stepAfter(step) { path.append(next) }
        else { submitFinal() }
    }

    private func skipFrom(_ step: SetupStep) {
        guard adult else { adultError = true; return }
        if resume {
            saveDrafts()
            dismiss()
            return
        }
        deferSetup()
    }

    private func deferSetup() {
        saving = true
        error = nil
        let trimmedName = name.trimmingCharacters(in: .whitespaces)
        let cityTrimmed = city.trimmingCharacters(in: .whitespaces)
        var roles: [String] = []
        if parent { roles.append("parent") }
        if plays { roles.append("player") }
        if coaching { roles.append("coach") }
        if hitting { roles.append("hitter") }
        let sent = kids.filter { $0.consent && !savedKidIds.contains($0.id) }
        let input = SetupLaterInput(adult: adult, displayName: trimmedName.isEmpty ? nil : trimmedName, city: cityTrimmed.isEmpty ? nil : cityTrimmed,
                                    roles: roles, level: plays ? SetupLevel.input(kind: levelKind, rating: levelRating) : nil, goals: [],
                                    kids: kidInputs(sent))
        endEditingThen {
            Task {
                defer { saving = false }
                do throws(APIError) {
                    let done: OnboardingDone = try await session.api.run(.setupLater, input)
                    guard done.kids.count == sent.count else {
                        self.error = APIError(code: "kids_mismatch", message: "Some children weren’t saved. Try again.", status: 200, details: .object(["field": .string("kids")]))
                        return
                    }
                    for kid in sent where !savedKidIds.contains(kid.id) { savedKidIds.append(kid.id) }
                    saveDrafts()
                    toasts.success(copy("skipToast", "You can finish setup in Me any time."))
                    navigator.pending = navigator.resume?.link ?? .coachCalendar(view: nil, player: nil)
                    await session.reload()
                } catch {
                    self.error = error
                }
            }
        }
    }

    private func kidInputs(_ list: [SetupKid]) -> [SetupKidInput] {
        list.map {
            SetupKidInput(displayName: $0.name.trimmingCharacters(in: .whitespaces), birthDate: nil, level: $0.levelInput,
                          guardianConsent: $0.consent, interests: $0.interests, birthYear: $0.birthYear)
        }
    }

    private func unsentKids() -> [SetupKid] {
        kids.filter { !savedKidIds.contains($0.id) }
    }

    private func newKids() -> [SetupKidInput] {
        kidInputs(unsentKids())
    }

    private var ownLevel: LevelInput? {
        guard plays else { return nil }
        if levelKind == .beginner, account.needsRatingOrTier == true { return LevelInput(tier: "beginner") }
        return SetupLevel.input(kind: levelKind, rating: levelRating)
    }

    private func submitInput() -> OnboardingInput {
        let cityTrimmed = city.trimmingCharacters(in: .whitespaces)
        return OnboardingInput(displayName: name.trimmingCharacters(in: .whitespaces), username: nil, adult: adult, playsTennis: plays,
                               level: ownLevel,
                               goals: plays ? goals : [], city: cityTrimmed.isEmpty ? nil : cityTrimmed,
                               booksForKids: parent, kids: parent ? newKids() : [], offersCoaching: coaching, offersHitting: hitting)
    }

    private func submitFinal() {
        saving = true
        error = nil
        let input = submitInput()
        endEditingThen {
            Task {
                defer { saving = false }
                do throws(APIError) {
                    let done = try await session.api.run(.completeOnboarding, input)
                    if navigator.resume != nil, !done.kids.isEmpty { navigator.resume?.playerIds = done.kids.map(\.id) }
                    navigator.setupNext = chosen
                    SetupDraftStore.clear(userId: account.userId)
                    if let link = navigator.resume?.link {
                        navigator.pending = link
                        await session.reload()
                    } else if done.next == "business" {
                        navigator.pending = .onboarding(step: "offerings")
                        await session.reload()
                    } else {
                        path.append(.next)
                    }
                } catch {
                    self.error = error
                }
            }
        }
    }

    private func submitStep(from step: SetupStep) {
        saving = true
        error = nil
        let sent = parent ? unsentKids() : []
        let input = submitInput()
        endEditingThen {
            Task {
                defer { saving = false }
                do throws(APIError) {
                    let done = try await session.api.run(.completeOnboarding, input)
                    guard done.kids.count == sent.count else {
                        self.error = APIError(code: "kids_mismatch", message: "Some children weren’t saved. Try again.", status: 200, details: .object(["field": .string("kids")]))
                        return
                    }
                    for kid in sent where !savedKidIds.contains(kid.id) { savedKidIds.append(kid.id) }
                    saveDrafts()
                    if done.next == "business" {
                        navigator.setupNext = chosen
                        navigator.pending = .onboarding(step: "offerings")
                        await session.reload()
                        return
                    }
                    let page: MePage? = try? await session.api.run(.getMePage, NoInput())
                    if let open = page?.setup?.step {
                        let target = SetupStep.fromServer(open)
                        if target == rootStep { path = [] }
                        else if path.last != target { path.append(target) }
                    } else {
                        SetupDraftStore.clear(userId: account.userId)
                        navigator.pending = navigator.resume?.link ?? .coachCalendar(view: nil, player: nil)
                        await session.reload()
                    }
                } catch {
                    self.error = error
                }
            }
        }
    }

    private func finish(link: AppLink) {
        navigator.pending = link
        Task { await session.reload() }
    }

    private func saveDrafts() {
        var drafts = SetupDraftStore.Drafts()
        drafts.name = name
        drafts.city = city
        drafts.adult = adult
        drafts.parent = parent
        drafts.plays = plays
        drafts.coaching = coaching
        drafts.hitting = hitting
        drafts.levelKind = levelKind
        drafts.levelRating = levelRating
        drafts.goals = goals
        drafts.kids = kids
        drafts.savedKidIds = savedKidIds
        drafts.kidName = kidName
        drafts.kidYear = kidYear
        drafts.path = path.map(\.rawValue)
        SetupDraftStore.save(drafts, userId: account.userId)
    }

    private func errorStep(_ field: String) -> SetupStep? {
        switch field {
        case "displayName", "username", "city", "level": return .about
        case "adult", "picks": return .roles
        case "goals": return .goals
        case "kids": return .children
        default:
            let parts = field.split(separator: ".")
            guard parts.count >= 2, parts[0] == "kids" else { return nil }
            return .children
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

    @ViewBuilder
    private func banner(for step: SetupStep) -> some View {
        if let error, let field = error.detail("field"), errorStep(field) != step {
            Text(error.message).font(.subheadline).foregroundStyle(SagePaint.error).accessibilityIdentifier("setup.error")
        } else if let error, error.detail("field") == nil {
            Text(error.message).font(.subheadline).foregroundStyle(SagePaint.error).accessibilityIdentifier("setup.error")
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
}
