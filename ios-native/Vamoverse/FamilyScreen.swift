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

private struct FamilyHeader: View {
    let title: String
    let back: () -> Void

    var body: some View {
        HStack(spacing: 0) {
            Button(action: back) {
                Image(systemName: "chevron.left")
                    .font(.system(size: 17, weight: .semibold))
                    .foregroundStyle(Color.primary)
                    .frame(width: 44, height: 44)
                    .accessibilityHidden(true)
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Back")
            .accessibilityIdentifier("family.back")
            Spacer(minLength: 0)
            Text(title)
                .font(.system(size: 17, weight: .bold))
                .foregroundStyle(Color.primary)
                .accessibilityIdentifier("epPageTitle")
            Spacer(minLength: 0)
            Color.clear.frame(width: 44, height: 44).accessibilityHidden(true)
        }
        .frame(maxWidth: .infinity, minHeight: 52)
    }
}

private struct FamilyField<Content: View>: View {
    let error: String?
    let content: () -> Content

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            content()
                .frame(maxWidth: .infinity, minHeight: 64, alignment: .leading)
            Rectangle().fill(EP.hairline).frame(height: EmeraldPearl.Geometry.hairline)
            if let error { Text(error).font(.caption).foregroundStyle(SagePaint.error).padding(.top, 4) }
        }
    }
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
        case .index: return "Parental controls"
        case .add: return "Add a child"
        case .child(let id):
            if let name = juniors.first(where: { $0.id == id }).map({ firstWord($0.displayName) }), !name.isEmpty { return name }
            return "Parental controls"
        }
    }

    var body: some View {
        VStack(spacing: 0) {
            FamilyHeader(title: title, back: { goBack() })
            content
        }
        .tint(EP.ink)
        .environment(\.colorScheme, .light)
        .background(EP.syslineCard.ignoresSafeArea())
        .toolbar(.hidden, for: .navigationBar)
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
            ScrollView {
                VStack(alignment: .leading, spacing: 0) {
                    if welcome { welcomeNote.padding(.horizontal, 16).padding(.top, 8) }
                    if !juniors.isEmpty {
                        WhiteCard(rows: juniors.map { junior in
                            AnyView(Button { pane = .child(junior.id) } label: { kidRow(junior) }
                                .buttonStyle(.plain)
                                .accessibilityIdentifier("family.kid"))
                        }, dividerLeading: 68).padding(.top, welcome ? 20 : 8)
                    }
                    WhiteCard(rows: [AnyView(Button { pane = .add } label: {
                        HStack(spacing: 12) {
                            AddChildIcon()
                            Text("Add a child").font(.body).foregroundStyle(EP.text(.primary, on: .white))
                                .frame(maxWidth: .infinity, alignment: .leading)
                            SvgChevron()
                        }
                        .frame(minHeight: 56, alignment: .leading)
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityIdentifier("family.add"))]).padding(.top, 20)
                    if juniors.isEmpty {
                        Text("Children have no login of their own. You book, pay and chat for them.")
                            .font(.footnote)
                            .foregroundStyle(SagePaint.secondaryText)
                            .padding(.horizontal, 16)
                            .padding(.top, 16)
                    }
                }
                .padding(.bottom, 24)
            }
            .refreshable { await reload() }
        case .add:
            VStack(alignment: .leading, spacing: 0) {
                if welcome { welcomeNote.padding(.horizontal, 16).padding(.top, 8) }
                AddJuniorSection(reload: reload, added: { addOpener = false; pane = .index }, siblings: juniors)
            }
        case .child(let id):
            if let junior = juniors.first(where: { $0.id == id }) {
                ScrollView {
                    JuniorSection(junior: junior, reload: reload, siblings: juniors, removed: { pane = .index })
                }
                .refreshable { await reload() }
            }
        }
    }

    private func goBack() {
        if shown == .index {
            dismiss()
        } else if shown == .add && addOpener {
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
            Avatar(name: junior.displayName, photoUrl: junior.photoUrl, size: 40)
            VStack(alignment: .leading, spacing: 2) {
                Text(junior.displayName).font(.body).foregroundStyle(EP.text(.primary, on: .white))
                if let line = kidSubtitle(junior) { Text(line).font(.subheadline).foregroundStyle(EP.text(.secondary, on: .white)) }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            SvgChevron()
        }
        .frame(minHeight: 56, alignment: .leading)
        .contentShape(Rectangle())
    }

    private func kidSubtitle(_ junior: Player) -> String? {
        var parts: [String] = []
        if let age = displayAge(junior) { parts.append("\(age)") }
        if let level = VamoFormat.levelShortSummary(ratings: junior.ratings, tier: junior.tier) { parts.append(level) }
        return parts.isEmpty ? nil : parts.joined(separator: " · ")
    }

    private func displayAge(_ junior: Player) -> Int? {
        if let birthDate = junior.birthDate, let birth = dateFromCalendarString(birthDate) {
            return Calendar.current.dateComponents([.year], from: birth, to: Date.now).year
        }
        if let birthYear = junior.birthYear { return Calendar.current.component(.year, from: Date.now) - birthYear }
        return nil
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

private func firstWord(_ name: String) -> String {
    name.split(whereSeparator: \.isWhitespace).first.map(String.init) ?? ""
}

private struct JuniorSection: View {
    let junior: Player
    let reload: @MainActor () async -> Void
    let siblings: [Player]
    var removed: () -> Void = {}
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @Environment(Navigator.self) private var navigator
    @State private var name = ""
    @State private var year: Int? = nil
    @State private var gender = ""
    @State private var loaded = false
    @State private var saving = false
    @State private var yearShown = false
    @State private var genderShown = false
    @State private var ratingShown = false
    @State private var nameError: String? = nil
    @State private var confirmRemove = false
    @State private var removing = false
    @State private var refused: String? = nil
    @State private var refusedTitle: String? = nil

    private var first: String { firstWord(junior.displayName).isEmpty ? junior.displayName : firstWord(junior.displayName) }
    private var originalYear: Int? {
        if let birthYear = junior.birthYear { return birthYear }
        if let birthDate = junior.birthDate { return Int(birthDate.prefix(4)) }
        return nil
    }
    private var years: [Int] {
        let current = Calendar.current.component(.year, from: Date.now)
        return Array((current - 17 ... current - 1).reversed())
    }
    private var genderLabel: String? {
        switch gender {
        case "female": "Female"
        case "male": "Male"
        case "nonbinary": "Non-binary"
        default: gender.isEmpty ? nil : gender
        }
    }
    private var levelText: String? { VamoFormat.levelShortSummary(ratings: junior.ratings, tier: junior.tier) }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            PhotoButton(playerId: junior.id, name: junior.displayName, photoUrl: junior.photoUrl, size: 96, saved: reload)
                .frame(maxWidth: .infinity, alignment: .center)
                .padding(.top, 8)
            WhiteCard(rows: [nameRow, yearRow, levelRow, genderRow], dividerLeading: 16, footer: AnyView(saveButton), topPadding: 16)
                .padding(.top, 16)
            WhiteCard(rows: [AnyView(removeRow)])
                .padding(.top, 20)
        }
        .padding(.bottom, 24)
        .onAppear(perform: fill)
        .sheet(isPresented: $yearShown) { BirthYearSheet(years: years, selected: year) { year = $0 } }
        .sheet(isPresented: $genderShown) { GenderSheet(selection: gender) { gender = $0 } }
        .sheet(isPresented: $ratingShown) { RatingScreen(player: junior, reload: reload, close: { ratingShown = false }) }
        .alert("Remove \(first)?", isPresented: $confirmRemove) {
            Button("Back", role: .cancel) {}
            Button("Remove", role: .destructive) { Task { await remove() } }
        } message: {
            Text(removeMessage)
        }
        .alert(refusedTitle ?? Labels.shared.kidCopy("cantRemoveTitle", ["name": first], fallback: "Can’t remove \(first) yet"), isPresented: Binding { refused != nil } set: { if !$0 { refused = nil } }) {
            Button("View \(first)’s bookings") { navigator.open(AppLink.parse("/calendar?player=\(junior.id)"), isProvider: session.account?.isProvider ?? false) }
            Button("OK", role: .cancel) {}
        } message: {
            Text(refused ?? "")
        }
    }

    private var nameRow: AnyView {
        AnyView(FamilyField(error: nameError) {
            FormField("Name", text: $name, contentType: .name, capitalization: .words, identifier: "family.editName")
        })
    }

    private var yearRow: AnyView {
        AnyView(FamilyField(error: nil) {
            Button { yearShown = true } label: {
                VStack(alignment: .leading, spacing: 4) {
                    Text("Birth year").font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                    if let year { Text(verbatim: "\(year)").foregroundStyle(EP.text(.primary, on: .white)) }
                    else { Text("Choose").foregroundStyle(EP.text(.secondary, on: .white)) }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("family.birthYear")
        })
    }

    private var levelRow: AnyView {
        AnyView(FamilyField(error: nil) {
            Button { ratingShown = true } label: {
                VStack(alignment: .leading, spacing: 4) {
                    Text("Level (optional)").font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                    if let levelText { Text(levelText).foregroundStyle(EP.text(.primary, on: .white)) }
                    else { Text("Add").foregroundStyle(EP.text(.secondary, on: .white)) }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("family.level")
        })
    }

    private var genderRow: AnyView {
        AnyView(FamilyField(error: nil) {
            Button { genderShown = true } label: {
                VStack(alignment: .leading, spacing: 4) {
                    Text("Gender").font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                    if let genderLabel { Text(genderLabel).foregroundStyle(EP.text(.primary, on: .white)) }
                    else { Text("Add").foregroundStyle(EP.text(.secondary, on: .white)) }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("family.gender")
        })
    }

    private var saveButton: AnyView {
        AnyView(Button(action: save) {
            Text(saving ? "Saving…" : "Save")
        }
        .buttonStyle(EPButtonStyle(role: .primary))
        .disabled(saving)
        .accessibilityIdentifier("family.save"))
    }

    private var removeRow: AnyView {
        AnyView(Button { checkRemove() } label: {
            Text("Remove \(first)").foregroundStyle(SagePaint.destructive).frame(maxWidth: .infinity, minHeight: 44, alignment: .center)
        }
        .buttonStyle(.plain)
        .disabled(removing)
        .accessibilityIdentifier("family.remove"))
    }

    private var removeMessage: String {
        FamilyAskCopy.removeMessage(first: first, openRequests: junior.openRequests)
    }

    private func fill() {
        guard !loaded else { return }
        loaded = true
        name = junior.displayName
        year = originalYear
        gender = junior.gender ?? ""
    }

    private func save() {
        nameError = nil
        let childName = name.trimmingCharacters(in: .whitespaces)
        let typedFirst = firstWord(childName)
        if childName.isEmpty {
            nameError = "Enter the child’s name."
            return
        }
        if siblings.contains(where: { $0.id != junior.id && firstWord($0.displayName).lowercased() == typedFirst.lowercased() }) {
            nameError = "You already have a child called \(typedFirst). Use a nickname."
            return
        }
        let newName = childName != junior.displayName ? childName : nil
        var newBirthDate: String? = nil
        var newBirthYear: Int? = nil
        if year != originalYear, let year {
            if let birthDate = junior.birthDate, birthDate.count >= 7 {
                newBirthDate = "\(year)" + birthDate.dropFirst(4)
            } else {
                newBirthYear = year
            }
        }
        let newGender = gender.isEmpty ? nil : gender
        if newName == nil && newBirthDate == nil && newBirthYear == nil && newGender == junior.gender {
            toasts.success("Saved.")
            removed()
            return
        }
        saving = true
        Task {
            defer { saving = false }
            do throws(APIError) {
                let input = UpdatePlayerInput(playerId: junior.id, displayName: newName, birthDate: newBirthDate, gender: newGender, ntrp: RatingScreen.numberOrEmpty(junior.ntrp), utrSingles: RatingScreen.numberOrEmpty(junior.utrSingles), utrDoubles: RatingScreen.numberOrEmpty(junior.utrDoubles), wtn: RatingScreen.numberOrEmpty(junior.wtn), utrProfileId: junior.utrProfileId, tier: junior.tier, birthYear: newBirthYear)
                let _: Player = try await session.api.run(.updatePlayer, input)
                toasts.success("Saved.")
                await reload()
                removed()
            } catch {
                session.handle(error)
                if error.reason == "junior_duplicate_name" {
                    nameError = "You already have a child called \(typedFirst). Use a nickname."
                } else {
                    toasts.error(error)
                }
            }
        }
    }

    private func checkRemove() {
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
            if error.reason == "kid_has_upcoming" { refusedTitle = error.detail("title"); refused = error.message }
            else if error.reason == "kid_payments_settling" { refusedTitle = error.detail("title"); refused = error.message }
            else { toasts.error(error) }
        }
    }
}

struct BirthYearSheet: View {
    let years: [Int]
    let selected: Int?
    let pick: (Int) -> Void
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack {
                Text("Birth year").font(.system(size: 17, weight: .bold))
                Spacer()
                Button("Close") { dismiss() }
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 12)
            List(years, id: \.self) { year in
                Button {
                    pick(year)
                    dismiss()
                } label: {
                    HStack {
                        Text(verbatim: "\(year)").foregroundStyle(Color.primary)
                        Spacer()
                        if year == selected { Image(systemName: "checkmark").foregroundStyle(EP.green) }
                    }
                }
                .accessibilityIdentifier("family.birthYear.\(year)")
            }
            .listStyle(.plain)
        }
        .presentationDetents([.medium])
    }
}

private struct GenderSheet: View {
    let selection: String
    let pick: (String) -> Void
    @Environment(\.dismiss) private var dismiss

    private var options: [(value: String, label: String)] {
        [("", "Prefer not to say"), ("female", "Female"), ("male", "Male"), ("nonbinary", "Non-binary")]
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack {
                Text("Gender").font(.system(size: 17, weight: .bold))
                Spacer()
                Button("Close") { dismiss() }
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 12)
            List(options, id: \.value) { option in
                Button {
                    pick(option.value)
                    dismiss()
                } label: {
                    HStack {
                        Text(option.label).foregroundStyle(Color.primary)
                        Spacer()
                        if option.value == selection { Image(systemName: "checkmark").foregroundStyle(EP.green) }
                    }
                }
                .accessibilityIdentifier("family.gender.\(option.value.isEmpty ? "unspecified" : option.value)")
            }
            .listStyle(.plain)
        }
        .presentationDetents([.medium])
    }
}

private struct AddJuniorSection: View {
    let reload: @MainActor () async -> Void
    var added: () -> Void = {}
    let siblings: [Player]
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @Environment(Navigator.self) private var navigator
    @State private var name = ""
    @State private var year: Int? = nil
    @State private var consent = false
    @State private var adding = false
    @State private var yearShown = false
    @State private var nameError: String? = nil
    @State private var yearError: String? = nil
    @State private var consentError: String? = nil

    private var years: [Int] {
        let current = Calendar.current.component(.year, from: Date.now)
        return Array((current - 17 ... current - 1).reversed())
    }

    var body: some View {
        ScrollViewReader { reader in
            ScrollView {
                WhiteCard(rows: [nameRow, yearRow, consentRow], dividerLeading: 16, footer: AnyView(continueButton(reader)), topPadding: 16)
                    .padding(.top, 8)
                    .padding(.bottom, 24)
            }
            .refreshable { await reload() }
        }
        .sheet(isPresented: $yearShown) { BirthYearSheet(years: years, selected: year) { year = $0 } }
    }

    private var nameRow: AnyView {
        AnyView(FamilyField(error: nameError) {
            FormField("Name", text: $name, contentType: .name, capitalization: .words, identifier: "family.name")
        }
        .id("family.nameRow"))
    }

    private var yearRow: AnyView {
        AnyView(FamilyField(error: yearError) {
            Button { yearShown = true } label: {
                VStack(alignment: .leading, spacing: 4) {
                    Text("Birth year").font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                    if let year { Text(verbatim: "\(year)").foregroundStyle(EP.text(.primary, on: .white)) }
                    else { Text("Choose").foregroundStyle(EP.text(.secondary, on: .white)) }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("family.birthYear")
        }
        .id("family.yearRow"))
    }

    private var consentRow: AnyView {
        AnyView(VStack(alignment: .leading, spacing: 4) {
            Toggle("I can manage this child’s tennis", isOn: $consent)
                .tint(EP.green)
                .toggleStyle(EPToggleStyle())
                .accessibilityIdentifier("family.consent")
                .padding(12)
                .overlay {
                    if consentError != nil {
                        RoundedRectangle(cornerRadius: 8, style: .continuous).strokeBorder(SagePaint.error, lineWidth: 1)
                    }
                }
            if let consentError { Text(consentError).font(.caption).foregroundStyle(SagePaint.error) }
        }
        .id("family.consentRow"))
    }

    private func continueButton(_ reader: ScrollViewProxy) -> some View {
        Button { submit(with: reader) } label: {
            Text(adding ? "Adding…" : "Continue")
        }
        .buttonStyle(EPButtonStyle(role: .primary))
        .disabled(adding)
        .accessibilityIdentifier("family.addJunior")
    }

    private func submit(with reader: ScrollViewProxy) {
        nameError = nil
        yearError = nil
        consentError = nil
        let childName = name.trimmingCharacters(in: .whitespaces)
        let typedFirst = firstWord(childName)
        if childName.isEmpty {
            nameError = "Enter the child’s name."
        } else if siblings.contains(where: { firstWord($0.displayName).lowercased() == typedFirst.lowercased() }) {
            nameError = "You already have a child called \(typedFirst). Use a nickname."
        }
        if year == nil { yearError = "Choose the birth year." }
        if !consent { consentError = "Turn this on to add the child." }
        if nameError != nil { reader.scrollTo("family.nameRow", anchor: .center); return }
        if yearError != nil { reader.scrollTo("family.yearRow", anchor: .center); return }
        if consentError != nil { reader.scrollTo("family.consentRow", anchor: .center); return }
        guard let birthYear = year else { return }
        adding = true
        Task {
            defer { adding = false }
            do throws(APIError) {
                let newJunior: Player = try await session.api.run(.addJunior, AddJuniorInput(name: childName, birthYear: birthYear, guardianConsent: consent))
                let addedFirst = firstWord(newJunior.displayName)
                toasts.success("\(addedFirst.isEmpty ? childName : addedFirst) added.")
                name = ""
                year = nil
                consent = false
                if navigator.resume?.backAfterAddingChild == true {
                    navigator.resume?.playerIds.append(newJunior.id)
                    navigator.resume?.backAfterAddingChild = false
                    navigator.pop()
                    return
                }
                await reload()
                added()
            } catch {
                session.handle(error)
                if error.reason == "junior_duplicate_name" {
                    nameError = "You already have a child called \(typedFirst). Use a nickname."
                    reader.scrollTo("family.nameRow", anchor: .center)
                } else {
                    toasts.error(error)
                }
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
