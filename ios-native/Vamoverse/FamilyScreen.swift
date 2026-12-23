import SwiftUI
import VamoKit

struct FamilyScreen: View {
    let welcome: Bool
    var kid: String? = nil
    @Environment(SessionStore.self) private var session
    @Environment(Navigator.self) private var navigator

    var body: some View {
        Loaded(load: { () async throws(APIError) in
            let players: [Player] = try await session.api.allPages(.listPlayers, NoInput())
            return players.filter(\.isJunior)
        }) { juniors, reload in
            FamilyHub(welcome: welcome, kid: kid, startsOnAdd: welcome || navigator.resume?.backAfterAddingChild == true, juniors: juniors, reload: reload)
        }
        .id(meScope(session) ?? "")
        .onDisappear { if navigator.resume?.backAfterAddingChild == true { navigator.resume = nil } }
    }
}

private enum FamilyAnchor {
    static let add = "add"
}

private struct FamilyHub: View {
    let welcome: Bool
    let kid: String?
    let startsOnAdd: Bool
    let juniors: [Player]
    let reload: @MainActor () async -> Void
    @State private var pane = Pane.index
    @State private var landed = false
    @State private var addOpener = false
    @State private var sectionTick = 0
    @Environment(\.dismiss) private var dismiss

    private enum Pane: Equatable {
        case index
        case add
        case child(String)
    }

    private var shown: Pane {
        if case .child(let id) = pane, !juniors.contains(where: { $0.id == id }) { return .index }
        return pane
    }

    private var title: String {
        switch shown {
        case .index: "Family"
        case .add: "Add your child"
        case .child(let id): juniors.first { $0.id == id }?.displayName ?? "Family"
        }
    }

    var body: some View {
        content
            .navigationTitle(title)
            .navigationBarBackButtonHidden(shown != .index)
            .toolbar {
                if shown != .index {
                    ToolbarItem(placement: .topBarLeading) {
                        Button { goBack() } label: { Label("Family", systemImage: "chevron.left") }
                            .accessibilityIdentifier("family.back")
                    }
                }
            }
            .task {
                guard !landed else { return }
                landed = true
                if kid == FamilyAnchor.add { pane = .add; addOpener = true } else if let kid, juniors.contains(where: { $0.id == kid }) { pane = .child(kid) } else if startsOnAdd { pane = .add }
            }
    }

    @ViewBuilder
    private var content: some View {
        switch shown {
        case .index:
            List {
                if welcome { welcomeNote }
                if !juniors.isEmpty {
                    Section {
                        ForEach(juniors) { junior in
                            Button { pane = .child(junior.id) } label: { kidRow(junior) }
                                .accessibilityIdentifier("family.kid")
                        }
                    }
                }
                Section {
                    Button { pane = .add } label: {
                        HStack(spacing: 12) {
                            AddChildIcon()
                            Text("Add your child")
                        }
                        .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading).contentShape(Rectangle())
                    }
                        .buttonStyle(.plain)
                        .accessibilityIdentifier("family.add")
                }
            }
            .refreshable { await reload() }
        case .add:
            EPPageScreen(title: nil, header: {
                EPPageHeader(title: "Add your child", back: { goBack() })
            }) {
                ScrollView {
                    VStack(alignment: .leading, spacing: 16) {
                        if welcome { welcomeNote }
                        AddJuniorSection(reload: reload, added: { addOpener = false; pane = .index })
                    }
                    .padding(.horizontal, EmeraldPearl.Geometry.sheetPadding)
                    .padding(.vertical, 12)
                }
                .refreshable { await reload() }
            }
        case .child(let id):
            if let junior = juniors.first(where: { $0.id == id }) {
                EPPageScreen(title: nil, header: {
                    EPPageHeader(title: junior.displayName, back: { pane = .index }, avatar: AnyView(Avatar(name: junior.displayName, photoUrl: junior.photoUrl, size: 26)))
                }) {
                    Form {
                        JuniorSection(junior: junior, tick: sectionTick, reload: reload, removed: { pane = .index })
                    }
                    .refreshable { sectionTick += 1; await reload() }
                }
            }
        }
    }

    private func goBack() {
        if shown == .add && addOpener {
            addOpener = false
            dismiss()
        } else {
            pane = .index
        }
    }

    private var welcomeNote: some View {
        Text("You’re in. Add your juniors so you can book for them.").foregroundStyle(SagePaint.positive)
    }

    private func kidRow(_ junior: Player) -> some View {
        HStack(spacing: 12) {
            Avatar(name: junior.displayName, photoUrl: junior.photoUrl, size: 36)
            VStack(alignment: .leading, spacing: 2) {
                Text(junior.displayName).foregroundStyle(.primary)
                if let line = levelLine(junior) { Text(line).font(.caption).foregroundStyle(SagePaint.secondaryText) }
            }
            Spacer()
            Image(systemName: "chevron.right").font(.caption).foregroundStyle(SagePaint.secondaryText)
        }
        .frame(minHeight: 44)
        .contentShape(Rectangle())
    }
}

func levelLine(_ junior: Player) -> String? {
    var parts: [String] = []
    if let utr = junior.utrSingles { parts.append("UTR \(utr.formatted(.number.precision(.fractionLength(0...2))))") }
    if let ntrp = junior.ntrp { parts.append("NTRP \(ntrp.formatted(.number.precision(.fractionLength(0...1))))") }
    if let wtn = junior.wtn { parts.append("WTN \(wtn.formatted(.number.precision(.fractionLength(0...1))))") }
    if !parts.isEmpty { return parts.joined(separator: " · ") }
    guard let tier = junior.tier else { return nil }
    let words = tier.replacingOccurrences(of: "_", with: " ")
    return words.prefix(1).uppercased() + words.dropFirst()
}

private struct JuniorSection: View {
    let junior: Player
    var tick = 0
    let reload: @MainActor () async -> Void
    var removed: () -> Void = {}
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @State private var confirmRemove = false
    @State private var removing = false
    @State private var refused: String?
    @State private var refusedTitle: String?
    @State private var progress: PlayerProgress?
    @State private var editing = false

    private var first: String { String(junior.displayName.split(separator: " ").first ?? Substring(junior.displayName)) }

    var body: some View {
        Section {
            HStack(spacing: 12) {
                PhotoButton(playerId: junior.id, name: junior.displayName, photoUrl: junior.photoUrl, size: 56, saved: reload)
                Text("Only \(first)’s coaches see this photo.").font(.caption).foregroundStyle(SagePaint.secondaryText)
            }
        }
        if let axes = progress?.axes, ProgressRadar.hasAnyLevel(axes) {
            Section {
                ProgressRadarView(axes: axes)
            }
        }
        LearnerHistorySection(playerId: junior.id, person: junior.displayName, tick: tick)
        Section {
            Button { editing = true } label: { Text("Edit").frame(maxWidth: .infinity, minHeight: 44) }
                .buttonStyle(EPButtonStyle(role: .outlined))
                .accessibilityIdentifier("family.edit")
            Button {
                    let n = junior.upcomingCount ?? 0
                    if n > 0 {
                        refusedTitle = nil
                        refused = n == 1
                            ? Labels.shared.kidCopy("hasUpcomingOne", ["name": first], fallback: "\(first) has 1 booking coming up. Cancel it first.")
                            : Labels.shared.kidCopy("hasUpcomingMany", ["name": first, "n": "\(n)"], fallback: "\(first) has \(n) bookings coming up. Cancel them first.")
                    } else if junior.settling == true {
                        refusedTitle = nil
                        refused = Labels.shared.kidCopy("settling", ["name": first], fallback: "Payments for lessons that just ended go through within a few hours.")
                    } else {
                        confirmRemove = true
                    }
                } label: { Text("Remove").frame(maxWidth: .infinity, minHeight: 48) }
                    .buttonStyle(EPButtonStyle(role: .destructive))
                    .overlay(RoundedRectangle(cornerRadius: EmeraldPearl.Geometry.buttonRadius, style: .continuous).strokeBorder(EP.green, lineWidth: EmeraldPearl.Geometry.buttonBorder))
                    .disabled(removing)
                    .accessibilityIdentifier("family.remove")
        }
        .alert("Remove \(first)?", isPresented: $confirmRemove) {
            Button("Back", role: .cancel) {}
            Button("Remove", role: .destructive) { Task { await remove() } }
        } message: {
            Text("Past lessons stay with \(first)’s coaches.")
        }
        .alert(refusedTitle ?? Labels.shared.kidCopy("cantRemoveTitle", ["name": first], fallback: "Can’t remove \(first) yet"), isPresented: Binding { refused != nil } set: { if !$0 { refused = nil } }) {
            Button("OK", role: .cancel) {}
        } message: {
            Text(refused ?? "")
        }
        .task { await loadKid() }
        .navigationDestination(isPresented: $editing) { JuniorEditScreen(junior: junior, saved: reload) }
    }

    @MainActor
    private func loadKid() async {
        let progressResult = await attempt { () async throws(APIError) -> PlayerProgress in try await session.api.run(.getProgress, ProgressInput(playerId: junior.id)) }
        guard !Task.isCancelled else { return }
        if case .success(let fetched) = progressResult { progress = fetched }
    }

    private func remove() async {
        removing = true
        defer { removing = false }
        do throws(APIError) {
            let _: Ignored = try await session.api.run(.removeJunior, PlayerIdInput(playerId: junior.id))
            PhotoCache.shared.clear()
            session.dataChanged()
            toasts.success("\(first) removed.")
            await reload()
            removed()
        } catch {
            session.handle(error)
            if error.reason == "kid_has_upcoming" { refusedTitle = error.detail("title"); refused = error.message } else { toasts.error(error) }
        }
    }
}

private struct AddJuniorSection: View {
    let reload: @MainActor () async -> Void
    var added: () -> Void = {}
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @Environment(Navigator.self) private var navigator
    @State private var name = ""
    @State private var year = ""
    @State private var consent = false
    @State private var adding = false

    private var birthYear: Int? {
        guard year.count == 4, let value = Int(year) else { return nil }
        let current = Calendar.current.component(.year, from: Date.now)
        return (current - 17 ... current).contains(value) ? value : nil
    }

    private var valid: Bool {
        !name.trimmingCharacters(in: .whitespaces).isEmpty && birthYear != nil && consent
    }

    var body: some View {
        let childName = name.trimmingCharacters(in: .whitespaces)
        VStack(alignment: .leading, spacing: 12) {
            Text("Add a junior")
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(EP.text(.secondary, on: .white))
                .accessibilityAddTraits(.isHeader)
            VStack(alignment: .leading, spacing: 12) {
                FormField("Junior’s name", text: $name, contentType: .name, capitalization: .words, boxed: true)
                FormField("Birth year", text: $year, keyboard: .numberPad, boxed: true)
                    .onChange(of: year) { _, now in year = String(now.filter(\.isNumber).prefix(4)) }
                Toggle(Labels.shared.onboardingCopy("kidConsent", ["name": childName.isEmpty ? Labels.shared.onboardingCopy("thisChild", fallback: "this child") : childName],
                                                    fallback: "I'm \(childName.isEmpty ? "this child" : childName)’s parent or legal guardian"), isOn: $consent)
                    .tint(EP.green)
                    .toggleStyle(EPToggleStyle())
                    .accessibilityIdentifier("family.consent")
            }
            EPPrimaryButton(title: adding ? "Adding…" : "Continue", identifier: "family.addJunior", enabled: !adding && valid, action: add)
            SageCopy {
                Text("Juniors don’t get their own login. You book, pay, and receive every message for them.")
            }
        }
    }

    private func add() {
        guard let birthYear else { return }
        adding = true
        Task {
            defer { adding = false }
            let input = AddJuniorInput(name: name.trimmingCharacters(in: .whitespaces), birthYear: birthYear, guardianConsent: consent)
            if let newJunior: Player = await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.addJunior, input) }) {
                toasts.success("Junior added")
                name = ""; year = ""; consent = false
                if navigator.resume?.backAfterAddingChild == true {
                    navigator.resume?.playerIds.append(newJunior.id)
                    navigator.resume?.backAfterAddingChild = false
                    navigator.pop()
                    return
                }
                await reload()
                added()
            }
        }
    }
}

struct PlayerProfileForm: View {
    let player: Player
    var showName = false
    var hidesRatingPromptWhenLevelSet = false
    var autosave = false
    let saved: @MainActor () async -> Void
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @State private var name = ""
    @State private var birthDate = Date.now
    @State private var gender = ""
    @State private var ntrp = ""
    @State private var utrSingles = ""
    @State private var utrDoubles = ""
    @State private var wtn = ""
    @State private var utrProfileId = ""
    @State private var tier: String?
    @State private var tiers: [TierOptions.Option] = []
    @State private var saving = false
    @State private var loaded = false
    @State private var autosaveState: PlayerProfileAutosave?
    @State private var suppressEdit = false

    var body: some View {
        Group {
            if showName { FormField("Name", text: $name, onEnd: committing(.displayName)) }
            if let level = VamoFormat.levelSummary(ratings: player.ratings, tier: player.tier) {
                Text(level).font(.subheadline).foregroundStyle(SagePaint.secondaryText).accessibilityIdentifier("profile.level")
            }
            if player.isJunior {
                FormDateTimeRow(label: "Birth date", selection: $birthDate, upperBound: .now).frame(minHeight: 44)
                    .onChange(of: birthDate) { _, _ in request(.birthDate) }
            }
            GenderPicker(selection: $gender)
                .onChange(of: gender) { _, _ in request(.gender) }
            if !hidesRatingPromptWhenLevelSet || needsLevel {
                Text(Labels.shared.onboardingCopy("ratingIntro", fallback: "Add at least one rating. No rating yet? Pick a level.")).font(.subheadline)
                    .foregroundStyle(SagePaint.secondaryText).fixedSize(horizontal: false, vertical: true).accessibilityIdentifier("profile.ratingIntro")
            }
            field("NTRP", prompt: "e.g. 3.5", $ntrp, keyboard: .decimalPad, saves: .ntrp)
            field("UTR singles", $utrSingles, keyboard: .decimalPad, saves: .utrSingles)
            field("UTR doubles", $utrDoubles, keyboard: .decimalPad, saves: .utrDoubles)
            field("WTN", $wtn, keyboard: .decimalPad, saves: .wtn)
            field("UTR profile number (optional)", $utrProfileId, keyboard: .numberPad, saves: .utrProfileId,
                  hint: "The number at the end of the UTR profile link. Shown as “UTR profile linked”.")
            if !hasRating && !tiers.isEmpty {
                Picker("No rating? Pick a level", selection: $tier) {
                    Text("Choose a level").tag(String?.none)
                    ForEach(tiers) { Text($0.label).tag(Optional($0.value)) }
                }
                .frame(minHeight: 44)
                .accessibilityIdentifier("profile.tier")
                .onChange(of: tier) { _, _ in request(.tier) }
            }
            Text("Ratings are self-reported. Players need a rating, or a level if they have none. Coaches can always approve players outside a lesson’s level range.").font(.caption).foregroundStyle(SagePaint.secondaryText)
            if autosave {
                autosaveStatus
            } else {
                Button(saving ? "Saving…" : "Save", action: save).disabled(saving).transaction { $0.animation = nil }
            }
        }
        .onAppear(perform: fill)
        .onChange(of: currentValues()) { _, _ in
            if suppressEdit { suppressEdit = false } else { autosaveState?.edited() }
        }
        .onChange(of: player) { _, fresh in adopt(fresh) }
        .onDisappear(perform: flush)
        .task { tiers = (try? await session.api.allPages(.listLevels, TierOptionsInput(playerId: player.id)) as [TierOptions.Option]) ?? [] }
    }

    private var needsLevel: Bool {
        LevelPrompt.needsLevel(needsRatingOrTier: player.needsRatingOrTier, ratings: player.ratings, tier: player.tier, draftHasRating: hasRating)
    }

    private var hasRating: Bool { [ntrp, utrSingles, utrDoubles, wtn].contains { !$0.trimmingCharacters(in: .whitespaces).isEmpty } }

    private func field(_ label: String, prompt: String = "", _ text: Binding<String>, keyboard: UIKeyboardType, saves: PlayerProfileField, hint: String? = nil) -> some View {
        FormField(label, text: text, prompt: prompt, keyboard: keyboard, hint: hint, onEnd: committing(saves))
    }

    private func fill() {
        guard !loaded else { return }
        loaded = true
        name = player.displayName
        if let date = player.birthDate.flatMap(dateFromCalendarString) { birthDate = date }
        gender = player.gender ?? ""
        ntrp = player.ntrp.map(format) ?? ""
        utrSingles = player.utrSingles.map(format) ?? ""
        utrDoubles = player.utrDoubles.map(format) ?? ""
        wtn = player.wtn.map(format) ?? ""
        utrProfileId = player.utrProfileId ?? ""
        tier = player.tier
        if autosave { autosaveState = PlayerProfileAutosave(player: player, showsName: showName, scope: liveScope()) }
    }

    private func format(_ value: Double) -> String { value == value.rounded() ? String(Int(value)) : String(value) }

    private func save() {
        saving = true
        Task {
            defer { saving = false }
            let input = UpdatePlayerInput(
                playerId: player.id, displayName: showName ? name : nil, birthDate: player.isJunior ? calendarDate(birthDate) : nil,
                gender: gender.isEmpty ? nil : gender, ntrp: ntrp, utrSingles: utrSingles, utrDoubles: utrDoubles, wtn: wtn,
                utrProfileId: utrProfileId.trimmingCharacters(in: .whitespaces).isEmpty ? nil : utrProfileId.trimmingCharacters(in: .whitespaces), tier: tier)
            let update: Call<UpdatePlayerInput, Player> = .updatePlayer
            if await perform(session, toasts, { () async throws(APIError) in try await session.api.run(update, input) }) != nil {
                toasts.success("Profile saved")
                await saved()
            }
        }
    }

    private func committing(_ field: PlayerProfileField) -> (@MainActor () -> Void)? {
        guard autosave else { return nil }
        let commit: @MainActor () -> Void = { request(field) }
        return commit
    }

    private func currentValues() -> PlayerProfileValues {
        PlayerProfileValues(displayName: name, birthDate: player.isJunior ? calendarDate(birthDate) : "", gender: gender, ntrp: ntrp, utrSingles: utrSingles,
                            utrDoubles: utrDoubles, wtn: wtn, utrProfileId: utrProfileId, tier: tier ?? "")
    }

    private func request(_ field: PlayerProfileField) {
        guard autosave, autosaveState != nil else { return }
        autosaveState?.request(field, current: liveScope())
        Task { await drain() }
    }

    private func flush() {
        guard autosave, let pending = autosaveState?.unsaved(draft: currentValues(), scope: liveScope()), !pending.isEmpty else { return }
        for field in pending { autosaveState?.request(field, current: liveScope()) }
        Task { await drain() }
    }

    private func apply(_ update: PlayerProfileAutosave.FieldUpdate) {
        guard currentValues()[update.field] != update.value else { return }
        suppressEdit = true
        switch update.field {
        case .displayName: name = update.value
        case .birthDate: if let date = dateFromCalendarString(update.value) { birthDate = date }
        case .gender: gender = update.value
        case .ntrp: ntrp = update.value
        case .utrSingles: utrSingles = update.value
        case .utrDoubles: utrDoubles = update.value
        case .wtn: wtn = update.value
        case .utrProfileId: utrProfileId = update.value
        case .tier: tier = update.value.isEmpty ? nil : update.value
        }
    }

    private func adopt(_ fresh: Player) {
        guard autosave else { return }
        for update in autosaveState?.adopt(fresh, current: currentValues(), scope: liveScope()) ?? [] { apply(update) }
    }

    private func liveScope() -> PlayerProfileScope {
        PlayerProfileScope.live(userId: session.account?.userId, playerId: player.id, signInGeneration: session.signInGeneration, confirmedGeneration: session.confirmedGeneration)
    }

    private func drain() async {
        let session = session
        let playerId = player.id
        let live: @MainActor () -> PlayerProfileScope = {
            PlayerProfileScope.live(userId: session.account?.userId, playerId: playerId, signInGeneration: session.signInGeneration, confirmedGeneration: session.confirmedGeneration)
        }
        guard let started = autosaveState?.scope else { return }
        let stillCurrent: @Sendable () async -> Bool = { await MainActor.run { started.accepts(live()) } }
        let api = session.api
        var changed = false
        while let write = autosaveState?.begin(draft: currentValues(), current: live()) {
            do throws(APIError) {
                let result: Player = try await api.run(.patchPlayer, write.patch, stillCurrent: stillCurrent)
                if let update = autosaveState?.succeeded(write, authoritative: PlayerProfileValues(player: result), current: currentValues(), scope: live()) { apply(update) }
                changed = true
            } catch {
                if error.isSuperseded {
                    autosaveState?.notSent(write, scope: live())
                    continue
                }
                guard started.accepts(live()) else { break }
                session.handle(error)
                switch autosaveState?.failed(write, error: error, current: currentValues(), scope: live()) {
                case .reverted(let update)?:
                    if let update { apply(update) }
                    changed = true
                case .reconcile?:
                    let fresh: [Player]? = try? await api.allPages(.listPlayers, NoInput(), stillCurrent: stillCurrent)
                    let authoritative = fresh?.first { $0.id == playerId }.map { PlayerProfileValues(player: $0) }
                    let outcome = autosaveState?.reconciled(write, authoritative: authoritative, current: currentValues(), scope: live())
                    if let update = outcome?.update { apply(update) }
                    if outcome?.landed != nil { changed = true }
                case .kept?, .discarded?, nil:
                    break
                }
            }
        }
        if changed, autosaveState?.isStale == false, autosaveState?.scope.accepts(live()) == true {
            session.dataChanged()
            await saved()
        }
    }

    @ViewBuilder private var autosaveStatus: some View {
        switch autosaveState?.status ?? .idle {
        case .idle:
            EmptyView()
        case .saving:
            Text("Saving…").font(.caption).foregroundStyle(SagePaint.secondaryText).accessibilityIdentifier("profile.autosave.saving")
        case .saved:
            Text("Saved").font(.caption).foregroundStyle(SagePaint.secondaryText).accessibilityIdentifier("profile.autosave.saved")
        case .failed(let message):
            Text(message).font(.caption).foregroundStyle(SagePaint.error).fixedSize(horizontal: false, vertical: true).accessibilityIdentifier("profile.autosave.error")
        }
    }
}

struct GenderPicker: View {
    @Binding var selection: String

    var body: some View {
        Picker(selection: $selection) {
            Text("Prefer not to say").tag("")
            Text("Female").tag("female")
            Text("Male").tag("male")
            Text("Non-binary").tag("nonbinary")
        } label: {
            VStack(alignment: .leading) {
                Text("Gender")
                Text("Only used for men’s, women’s, and mixed lessons.").font(.caption).foregroundStyle(SagePaint.secondaryText)
            }
        }
    }
}

func dateFromCalendarString(_ text: String) -> Date? {
    let parts = text.split(separator: "-").compactMap { Int($0) }
    guard parts.count == 3 else { return nil }
    return Calendar.current.date(from: DateComponents(year: parts[0], month: parts[1], day: parts[2], hour: 12))
}

func calendarDate(_ date: Date) -> String {
    let c = Calendar.current.dateComponents([.year, .month, .day], from: date)
    return String(format: "%04d-%02d-%02d", c.year!, c.month!, c.day!)
}
