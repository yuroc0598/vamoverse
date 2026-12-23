import SwiftUI
import VamoKit

extension View {
    func savePlayerRating(session: SessionStore, toasts: Toasts, player: Player, text: String) async -> Bool {
    let shown = RatingScreen.display(player)
    if text == shown.text { return true }
    guard let (kind, value) = RatingScreen.parse(text, fallback: shown.kind) else {
        toasts.warn("Enter a rating like UTR 9.4.")
        return false
    }
    let digits = value.map(RatingScreen.number) ?? ""
    var ntrp = RatingScreen.numberOrEmpty(player.ntrp)
    var utrSingles = RatingScreen.numberOrEmpty(player.utrSingles)
    switch kind {
    case .utr: utrSingles = digits
    case .ntrp: ntrp = digits
    }
    let input = UpdatePlayerInput(playerId: player.id, displayName: player.displayName, birthDate: player.birthDate, gender: player.gender,
                                  ntrp: ntrp, utrSingles: utrSingles, utrDoubles: RatingScreen.numberOrEmpty(player.utrDoubles),
                                  wtn: RatingScreen.numberOrEmpty(player.wtn), utrProfileId: player.utrProfileId, tier: player.tier)
    let done: Player? = await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.updatePlayer, input) })
    return done != nil
    }
}

struct MyPageEditScreen: View {
    @Environment(SessionStore.self) private var session
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        VStack(spacing: 0) {
            EPPageHeader(title: MyPageEditCopy.title, back: { dismiss() })
            Group {
                if session.account?.isProvider == true {
                    CoachMyPageEdit()
                } else {
                    PlayerMyPageEdit()
                }
            }
        }
        .toolbar(.hidden)
    }
}

struct MyPageAboutSection: View {
    let about: String?
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        if let about, !about.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            VStack(alignment: .leading, spacing: 4) {
                Text(MyPageEditCopy.about).font(.caption.weight(.semibold)).foregroundStyle(CalendarMutedStyle())
                Text(about).font(.subheadline).foregroundStyle(CalendarInkStyle())
            }
            .padding(14)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(scheme == .light ? Color(.systemBackground) : Color(.secondarySystemBackground)))
            .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(EP.hairline, lineWidth: 1))
            .accessibilityIdentifier("mypage.about")
        }
    }
}

private struct MyPageTopBar: View {
    @Environment(Navigator.self) private var navigator
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        HStack {
            Text(MyPageEditCopy.autosaved).font(.subheadline).foregroundStyle(CalendarInkStyle())
            Spacer(minLength: 8)
            Button(MyPageEditCopy.seeMyPage) { navigator.pop() }
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(EP.green)
                .accessibilityIdentifier("mypageEdit.seeMyPage")
        }
        .padding(12)
        .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(scheme == .light ? Color(red: 0.91, green: 0.965, blue: 0.937) : Color.clear))
        .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(EP.hairline, lineWidth: 1))
    }
}

private struct MyPageSectionLabel: View {
    let title: String
    let isOn: Binding<Bool>?

    var body: some View {
        HStack {
            Text(title.uppercased()).font(.caption.weight(.semibold)).foregroundStyle(CalendarMutedStyle())
            Spacer(minLength: 8)
            if let isOn {
                Toggle(title, isOn: isOn).labelsHidden().tint(EP.green)
                    .accessibilityIdentifier("mypageEdit.toggle.\(title)")
            }
        }
        .padding(.horizontal, 2)
        .padding(.top, 10)
    }
}

private struct MyPageCard<Content: View>: View {
    @Environment(\.colorScheme) private var scheme
    @ViewBuilder let content: Content

    var body: some View {
        VStack(spacing: 0) {
            content
        }
        .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(scheme == .light ? Color(.systemBackground) : Color(.secondarySystemBackground)))
        .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(EP.hairline, lineWidth: 1))
    }
}

private struct MyPageEditRow: View {
    let title: String
    let sub: String?
    let onEdit: (() -> Void)?
    let onRemove: (() -> Void)?
    let removeLabel: String
    let editId: String
    let removeId: String
    var rowMinHeight: CGFloat? = nil
    var rowVPadding: CGFloat = 18
    var rowHPadding: CGFloat = 14
    var fillHeight: Bool = false

    var body: some View {
        HStack {
            VStack(alignment: .leading, spacing: 2) {
                Text(title).font(.subheadline.weight(.medium)).foregroundStyle(CalendarInkStyle())
                if let sub {
                    Text(sub).font(.footnote).foregroundStyle(CalendarMutedStyle())
                }
            }
            .frame(minHeight: rowMinHeight)
            Spacer(minLength: 8)
            if let onEdit {
                Button(MyPageEditCopy.edit, action: onEdit)
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(EP.green)
                    .accessibilityIdentifier(editId)
                    .frame(maxHeight: fillHeight ? .infinity : nil)
            }
            if let onRemove {
                Button(removeLabel, action: onRemove)
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(Color(red: 0.655, green: 0.125, blue: 0.176))
                    .accessibilityIdentifier(removeId)
                    .frame(maxHeight: fillHeight ? .infinity : nil)
            }
        }
        .padding(.horizontal, rowHPadding)
        .padding(.vertical, rowVPadding)
    }
}

private struct MyPageIdentityRow: View {
    let caption: String
    let value: String
    let photoName: String?
    let isProvider: Bool
    let identifier: String
    @Environment(Navigator.self) private var navigator

    var body: some View {
        Button { navigator.open(.account, isProvider: isProvider) } label: {
            HStack(spacing: 12) {
                if let photoName {
                    MePortrait(name: photoName, photoUrl: nil, circular: true)
                }
                VStack(alignment: .leading, spacing: 2) {
                    Text(caption).font(.caption).foregroundStyle(CalendarMutedStyle())
                    Text(value).font(.subheadline.weight(.medium)).foregroundStyle(CalendarInkStyle())
                }
                Spacer(minLength: 0)
                Text(MyPageEditCopy.edit).font(.subheadline.weight(.semibold)).foregroundStyle(EP.green)
            }
            .padding(.horizontal, 14)
            .padding(.vertical, 10)
        }
        .accessibilityIdentifier(identifier)
    }
}

private struct MyPagePrivateContact: View {
    let account: AccountDetails
    let isProvider: Bool

    var body: some View {
        MyPageSectionLabel(title: MyPageEditCopy.privateContact, isOn: nil)
        MyPageCard {
            MyPageIdentityRow(caption: MyPageEditCopy.mobile, value: account.phoneText ?? account.phone ?? MyPageEditCopy.notSet,
                              photoName: nil, isProvider: isProvider, identifier: "mypageEdit.mobile")
            Divider().padding(.leading, 14)
            MyPageIdentityRow(caption: MyPageEditCopy.email, value: account.email.flatMap { $0.isEmpty ? nil : $0 } ?? MyPageEditCopy.notSet,
                              photoName: nil, isProvider: isProvider, identifier: "mypageEdit.email")
        }
        Text(MyPageEditCopy.privateNote).font(.footnote).foregroundStyle(CalendarMutedStyle()).padding(.horizontal, 2)
            .accessibilityIdentifier("mypageEdit.privateNote")
    }
}

private struct MyPageBioEditor: View {
    let initial: String?
    let save: @MainActor (String?) async -> Bool
    @State private var draft: String
    @State private var saved: String?

    init(initial: String?, save: @escaping @MainActor (String?) async -> Bool) {
        self.initial = initial
        self.save = save
        _draft = State(initialValue: initial ?? "")
        _saved = State(initialValue: initial)
    }

    var body: some View {
        TextEditor(text: $draft)
            .frame(minHeight: 96)
            .scrollContentBackground(.hidden)
            .padding(8)
            .background(Color(.systemBackground), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(Color(red: 0.435, green: 0.6, blue: 0.525), lineWidth: 1))
            .accessibilityLabel(MyPageEditCopy.about)
            .accessibilityIdentifier("mypageEdit.bio")
            .onChange(of: draft) { _, text in
                let clamped = AboutMe.clamp(text)
                if clamped != text { draft = clamped }
            }
            .task(id: draft) {
                guard AboutMe.shouldSave(draft: draft, saved: saved) else { return }
                try? await Task.sleep(for: .milliseconds(AboutMe.autosaveDelayMilliseconds))
                guard !Task.isCancelled else { return }
                if await save(AboutMe.wire(draft)) { saved = AboutMe.wire(draft) }
            }
            .onDisappear {
                let pending = draft
                if AboutMe.shouldSave(draft: pending, saved: saved) { Task { if await save(AboutMe.wire(pending)) { saved = AboutMe.wire(pending) } } }
            }
    }
}

private struct CoachMyPageEdit: View {
    @Environment(SessionStore.self) private var session
    @Environment(Navigator.self) private var navigator
    @Environment(Toasts.self) private var toasts
    @State private var areaShown = false
    @State private var area = ""
    @State private var role = ""
    @State private var rating = ""
    @State private var renameCourt: Court?
    @State private var openCourtRow: String?
    @State private var findingCourt = false

    static func flagsDefault(_ settings: ProviderSettings) -> String {
        switch (settings.offersCoaching, settings.offersHitting) {
        case (true, true): return "Coach · Paid hitting"
        case (true, false): return "Coach"
        case (false, true): return "Paid hitting"
        case (false, false): return ""
        }
    }

    static func roleText(_ settings: ProviderSettings) -> String {
        let custom = (settings.roleLabel ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        return custom.isEmpty ? flagsDefault(settings) : custom
    }

    var body: some View {
        Loaded(load: { () async throws(APIError) in
            let page: MyPageState = try await session.api.run(.getCoachPage, NoInput())
            let settings = try await session.api.run(.getCoachSettings, NoInput())
            let courts: [Court] = try await session.api.allPages(.listCourts, NoInput())
            let certs: [Certification] = try await session.api.allPages(.listCertifications, NoInput())
            let offerings: [Offering] = try await session.api.allPages(.listWeeklySeries, NoInput())
            let packs: [OwnPackage] = try await session.api.allPages(.listPackages, NoInput())
            let pagePublic = try await session.api.run(.getCoachSchedule, SlugInput(slug: settings.slug))
            let family: [Player] = try await session.api.allPages(.listPlayers, NoInput())
            let account = try await session.api.run(.getAccount, NoInput())
            return (page, settings, courts, certs, offerings, packs, pagePublic.events ?? [], pagePublic.provider, family, account)
        }, reloadsOnDataChange: false) { data, reload in
            let page = data.0
            let settings = data.1
            ScrollView {
                VStack(alignment: .leading, spacing: 6) {
                    MyPageTopBar()
                    MyPageSectionLabel(title: MyPageEditCopy.header, isOn: nil)
                    MyPageCard {
                        MyPageIdentityRow(caption: MyPageEditCopy.photo, value: settings.displayName, photoName: settings.displayName, isProvider: true, identifier: "mypageEdit.photo")
                        Divider().padding(.leading, 14)
                        MyPageIdentityRow(caption: MyPageEditCopy.name, value: settings.displayName, photoName: nil, isProvider: true, identifier: "mypageEdit.name")
                        if let username = session.account?.username, !username.isEmpty {
                            Divider().padding(.leading, 14)
                            MyPageIdentityRow(caption: MyPageEditCopy.username, value: "@\(username)", photoName: nil, isProvider: true, identifier: "mypageEdit.username")
                        }
                        Divider().padding(.leading, 14)
                        Button {
                            area = settings.homeArea ?? ""
                            role = Self.roleText(settings)
                            rating = coachPlayer(data.8).map { RatingScreen.display($0).text } ?? ""
                            areaShown = true
                        } label: {
                            HStack {
                                Text(coachLine(settings, provider: data.7)).font(.subheadline.weight(.medium)).foregroundStyle(CalendarInkStyle())
                                Spacer(minLength: 0)
                                Text(MyPageEditCopy.edit).font(.subheadline.weight(.semibold)).foregroundStyle(EP.green)
                            }
                            .padding(.horizontal, 14)
                            .padding(.vertical, 10)
                        }
                        .accessibilityIdentifier("mypageEdit.roleArea")
                    }
                    MyPageSectionLabel(title: MyPageEditCopy.about, isOn: nil)
                    MyPageBioEditor(initial: AboutMe.shown(settings.bio) ?? data.7.aboutMe) { text in
                        var input = ProviderUpdateInput(settings)
                        input.bio = text ?? ""
                        guard await perform(session, toasts, refresh: false, { () async throws(APIError) in try await session.api.run(.updateCoachSettings, input) }) != nil else { return false }
                        await reload()
                        return true
                    }
                    MyPageSectionLabel(title: MyPageEditCopy.lessons, isOn: nil)
                    MyPageCard {
                        lessonRows(offerings: data.4, packs: data.5, settings: settings, hiddenOfferingIds: page.hiddenOfferingIds, reload: reload)
                    }
                    MyPageSectionLabel(title: MyPageEditCopy.whereTeach, isOn: nil)
                    MyPageCard {
                        courtRows(courts: data.2, reload: reload)
                    }
                    .scrollDismissesKeyboard(.interactively)
                    .dismissKeyboardOnTapOutside()
                    .sheet(item: $renameCourt) { court in
                        RenameCourtSheet(court: court) { await reload() }
                    }
                    MyPageSectionLabel(title: MyPageEditCopy.credentials, isOn: Binding(get: { page.showCredentials }, set: { _ in Task { await setVisibility(showCredentials: !page.showCredentials, reload: reload) } }))
                    if page.showCredentials {
                        CertificationsSection(certifications: data.3, reload: reload, collapsed: true)
                    } else {
                        Text(MyPageEditCopy.sectionOff).font(.footnote).foregroundStyle(CalendarMutedStyle()).padding(.horizontal, 2)
                            .accessibilityIdentifier("mypageEdit.credsOff")
                    }
                    MyPageSectionLabel(title: MyPageEditCopy.upcoming, isOn: Binding(get: { page.showUpcoming }, set: { _ in Task { await setVisibility(showUpcoming: !page.showUpcoming, reload: reload) } }))
                    if page.showUpcoming {
                        MyPageCard {
                            upcomingGroups(page: page, reload: reload)
                            upcomingEvents(events: data.6, hiddenIds: page.hiddenEventIds, reload: reload)
                        }
                    } else {
                        Text(MyPageEditCopy.sectionOff).font(.footnote).foregroundStyle(CalendarMutedStyle()).padding(.horizontal, 2)
                            .accessibilityIdentifier("mypageEdit.upcomingOff")
                    }
                    MyPagePrivateContact(account: data.9, isProvider: true)
                }
                .padding(16)
            }
            .navigationDestination(isPresented: $areaShown) {
                let player = coachPlayer(data.8)
                Form {
                    Text(MyPageEditCopy.roleRatingAreaTitle).font(.headline)
                    FormField(MyPageEditCopy.roleField, text: $role, identifier: "mypageEdit.role")
                        .onChange(of: role) { _, now in if now.count > 40 { role = String(now.prefix(40)) } }
                    if player != nil {
                        FormField(MyPageEditCopy.ratingField, text: $rating, identifier: "mypageEdit.rating")
                    }
                    FormField(MyPageEditCopy.areaField, text: $area, identifier: "mypageEdit.area")
                    Button(MyPageEditCopy.save) {
                        Task {
                            if let player {
                                guard await savePlayerRating(session: session, toasts: toasts, player: player, text: rating) else { return }
                            }
                            var input = ProviderUpdateInput(settings)
                            input.homeArea = area.trimmingCharacters(in: .whitespacesAndNewlines)
                            let roleTrimmed = role.trimmingCharacters(in: .whitespacesAndNewlines)
                            input.roleLabel = roleTrimmed.isEmpty ? nil : String(roleTrimmed.prefix(40))
                            if await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.updateCoachSettings, input) }) != nil {
                                toasts.success(MyPageEditCopy.saved)
                                areaShown = false
                                await reload()
                            }
                        }
                    }
                    .accessibilityIdentifier("mypageEdit.saveArea")
                }
            }
        }
    }

    private func coachPlayer(_ family: [Player]) -> Player? {
        guard let playerId = session.account?.playerId else { return nil }
        return family.first { $0.id == playerId }
    }

    private func coachLine(_ settings: ProviderSettings, provider: PublicSchedule.Provider?) -> String {
        let level = provider.flatMap { VamoFormat.levelShortSummary(ratings: $0.ratings, tier: $0.tier) }
        let role = provider?.roleLabel ?? Self.roleText(settings)
        return ([role, level, settings.homeArea].compactMap { $0 }.filter { !$0.isEmpty }).joined(separator: " · ")
    }

    @MainActor
    private func setVisibility(showCredentials: Bool? = nil, showUpcoming: Bool? = nil, reload: @MainActor () async -> Void) async {
        guard await perform(session, toasts, refresh: false, { () async throws(APIError) in
            try await session.api.run(.updateCoachPage, MyPageUpdateInput(showCredentials: showCredentials, showUpcoming: showUpcoming))
        }) != nil else { return }
        await reload()
    }

    @ViewBuilder
    private func lessonRows(offerings: [Offering], packs: [OwnPackage], settings: ProviderSettings, hiddenOfferingIds: [String], reload: @escaping @MainActor () async -> Void) -> some View {
        ForEach(Array(offerings.enumerated()), id: \.element.id) { index, offering in
            if index > 0 { Divider().padding(.leading, 14) }
            let hidden = hiddenOfferingIds.contains(offering.id)
            MyPageEditRow(title: editLessonTitle(offering), sub: nil,
                onEdit: { navigator.open(.lessons(), isProvider: true) },
                onRemove: { Task { await setOfferingHidden(offering, hidden: !hidden, reload: reload) } },
                removeLabel: hidden ? MyPageEditCopy.show : MyPageEditCopy.remove,
                editId: "mypageEdit.lessonEdit.\(offering.id)", removeId: "mypageEdit.lessonRemove.\(offering.id)")
        }
        ForEach(packs.filter { $0.active }) { pack in
            Divider().padding(.leading, 14)
            MyPageEditRow(title: "\(pack.name) · \(packSummary(pack))", sub: nil,
                onEdit: { navigator.open(.packEditor(id: pack.id, hittingOnly: settings.offersHitting && !settings.offersCoaching), isProvider: true) },
                onRemove: { Task { await removePack(pack, reload: reload) } },
                removeLabel: MyPageEditCopy.remove,
                editId: "mypageEdit.packEdit.\(pack.id)", removeId: "mypageEdit.packRemove.\(pack.id)")
        }
        Divider().padding(.leading, 14)
        Button { navigator.open(.lessons(), isProvider: true) } label: {
            Text(MyPageEditCopy.addLesson).font(.subheadline.weight(.semibold)).foregroundStyle(EP.green)
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.horizontal, 14)
                .padding(.vertical, 10)
        }
        .accessibilityIdentifier("mypageEdit.addLesson")
    }

    private func editLessonTitle(_ offering: Offering) -> String {
        guard offering.kind == "private" else { return "\(offering.title) · \(VamoFormat.money(offering.priceCents))" }
        return "Private \(offering.durationMinutes) min · \(VamoFormat.money(offering.priceCents))"
    }

    @MainActor
    private func setOfferingHidden(_ offering: Offering, hidden: Bool, reload: @MainActor () async -> Void) async {
        let input = hidden ? MyPageUpdateInput(hideOfferingId: offering.id) : MyPageUpdateInput(unhideOfferingId: offering.id)
        guard await perform(session, toasts, refresh: false, { () async throws(APIError) in
            try await session.api.run(.updateCoachPage, input)
        }) != nil else { return }
        toasts.success(hidden ? MyPageEditCopy.hiddenNote : MyPageEditCopy.shownNote)
        await reload()
    }

    private func packSummary(_ pack: OwnPackage) -> String {
        PackText.summary(pack)
    }


    @MainActor
    private func removePack(_ pack: OwnPackage, reload: @MainActor () async -> Void) async {
        guard await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.removePackage, PackageIdInput(packageId: pack.id)) }) != nil else { return }
        toasts.success(MyPageEditCopy.removed)
        await reload()
    }

    @ViewBuilder
    private func courtRows(courts: [Court], reload: @escaping @MainActor () async -> Void) -> some View {
        ForEach(Array(courts.enumerated()), id: \.element.id) { index, court in
            if index > 0 { Divider() }
            CourtNameRow(court: court, openId: $openCourtRow,
                onRename: { renameCourt = court },
                onRemoveConfirmed: { Task { await removeCourt(court, reload: reload) } })
        }
        Button { findingCourt = true } label: {
            Text(MyPageEditCopy.addCourt).font(.subheadline.weight(.semibold)).foregroundStyle(EP.green)
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.horizontal, 14)
                .padding(.vertical, 10)
        }
        .accessibilityIdentifier("mypageEdit.addCourt")
        .sheet(isPresented: $findingCourt) {
            FindCourtSheet(scope: "mypageEdit", useSaved: { _ in _ = Task { await reload() } }, usePlace: { _ in })
        }
    }

    @MainActor
    private func removeCourt(_ court: Court, reload: @MainActor () async -> Void) async {
        guard await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.removeCourt, CourtIdInput(courtId: court.id)) }) != nil else { return }
        toasts.success("Court removed.")
        await reload()
    }

private struct CourtNameRow: View {
    let court: Court
    @Binding var openId: String?
    let onRename: () -> Void
    let onRemoveConfirmed: () -> Void

    var body: some View {
        CourtSwipeRow(openId: $openId, courtId: court.id, onTap: onRename, onRemoveTap: onRemoveConfirmed, content: {
            Text(court.name).font(.system(size: 15)).lineLimit(1).truncationMode(.tail)
        }, confirmTitle: "Remove \(court.name)?")
        .accessibilityLabel("\(court.name), edit")
        .accessibilityIdentifier("mypageEdit.courtRow.\(court.id)")
    }
}

private struct RenameCourtSheet: View {
    let court: Court
    let reload: @MainActor () async -> Void
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @Environment(\.dismiss) private var dismiss
    @State private var name: String
    @State private var saving = false
    @State private var focusName = false

    init(court: Court, reload: @escaping @MainActor () async -> Void) {
        self.court = court
        self.reload = reload
        _name = State(initialValue: court.name)
    }

    var body: some View {
        NavigationStack {
            Form {
                FormField("Court", text: $name, prompt: "Court or park", identifier: "mypageEdit.courtName", tapFocus: $focusName)
                .onAppear { focusName = true }
                Section {
                    Button(saving ? "Saving…" : "Save", action: save)
                        .frame(maxWidth: .infinity, minHeight: 44)
                        .disabled(saving)
                        .transaction { $0.animation = nil }
                        .accessibilityIdentifier("mypageEdit.courtRename.save")
                }
            }
            .navigationTitle(CoachingChrome.renameTitle)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { dismiss() }
                }
            }
        }
    }

    private func save() {
        guard let input = CourtRename.renameInput(court: court, name: name) else { dismiss(); return }
        saving = true
        Task {
            defer { saving = false }
            if await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.changeCourt, input) }) != nil {
                await reload()
                dismiss()
            }
        }
    }
}

    @ViewBuilder
    private func upcomingGroups(page: MyPageState, reload: @escaping @MainActor () async -> Void) -> some View {
        let groups = MyPageSeries.groupedSessions(page.upcoming)
        if groups.isEmpty {
            Text(MyPageEditCopy.sectionOff).font(.footnote).foregroundStyle(CalendarMutedStyle())
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.horizontal, 14)
                .padding(.vertical, 10)
        }
        ForEach(Array(groups.enumerated()), id: \.element.key) { index, group in
            if index > 0 { Divider().padding(.leading, 14) }
            let hidden = group.sessionIds.allSatisfy { page.hiddenSessionIds.contains($0) }
            MyPageEditRow(title: group.title, sub: "\(group.pattern) · \(group.range) · \(group.spots)",
                onEdit: { navigator.open(.manageSession(id: group.manageId), isProvider: true) },
                onRemove: { Task { await setGroupHidden(group, hidden: !hidden, reload: reload) } },
                removeLabel: hidden ? MyPageEditCopy.show : MyPageEditCopy.hide,
                editId: "mypageEdit.sessionEdit.\(group.key)", removeId: "mypageEdit.sessionHide.\(group.key)")
        }
    }

    @ViewBuilder
    private func upcomingEvents(events: [EventCard], hiddenIds: [String], reload: @escaping @MainActor () async -> Void) -> some View {
        ForEach(Array(events.enumerated()), id: \.element.id) { index, event in
            Divider().padding(.leading, 14)
            let hidden = hiddenIds.contains(event.id)
            let range = MyPageSeries.dateRange(event.startDate, event.endDate)
            let spots = event.spotsText ?? event.spotsLeft.map { $0 == 1 ? "1 spot left" : "\($0) spots left" } ?? ""
            let sub = ([range, spots].compactMap { $0 }.filter { !$0.isEmpty }).joined(separator: " · ")
            MyPageEditRow(title: event.title, sub: sub.isEmpty ? nil : sub,
                onEdit: { navigator.open(.editEvent(id: event.id), isProvider: true) },
                onRemove: { Task { await setEventHidden(event, hidden: !hidden, reload: reload) } },
                removeLabel: hidden ? MyPageEditCopy.show : MyPageEditCopy.hide,
                editId: "mypageEdit.eventEdit.\(event.id)", removeId: "mypageEdit.eventHide.\(event.id)")
        }
    }

    @MainActor
    private func setGroupHidden(_ group: MyPageUpcomingGroup, hidden: Bool, reload: @MainActor () async -> Void) async {
        for id in group.sessionIds {
            let input = hidden ? MyPageUpdateInput(hideSessionId: id) : MyPageUpdateInput(unhideSessionId: id)
            guard await perform(session, toasts, refresh: false, { () async throws(APIError) in
                try await session.api.run(.updateCoachPage, input)
            }) != nil else { return }
        }
        toasts.success(hidden ? MyPageEditCopy.hiddenNote : MyPageEditCopy.shownNote)
        await reload()
    }

    @MainActor
    private func setEventHidden(_ event: EventCard, hidden: Bool, reload: @MainActor () async -> Void) async {
        let input = hidden ? MyPageUpdateInput(hideEventId: event.id) : MyPageUpdateInput(unhideEventId: event.id)
        guard await perform(session, toasts, refresh: false, { () async throws(APIError) in
            try await session.api.run(.updateCoachPage, input)
        }) != nil else { return }
        toasts.success(hidden ? MyPageEditCopy.hiddenNote : MyPageEditCopy.shownNote)
        await reload()
    }

    @MainActor
    private func hideSession(_ item: MyPageSession, reload: @MainActor () async -> Void) async {
        guard await perform(session, toasts, refresh: false, { () async throws(APIError) in
            try await session.api.run(.updateCoachPage, MyPageUpdateInput(hideSessionId: item.id))
        }) != nil else { return }
        toasts.success(MyPageEditCopy.hiddenNote)
        await reload()
    }
}

private func memberHandle(account: AccountDetails) -> String {
    "@\(account.username)"
}

private struct PlayerMyPageEdit: View {
    @Environment(SessionStore.self) private var session
    @Environment(Navigator.self) private var navigator
    @Environment(Toasts.self) private var toasts
    @State private var areaShown = false
    @State private var area = ""
    @State private var rating = ""

    var body: some View {
        Loaded(load: { () async throws(APIError) in
            (try await session.api.run(.getAccount, NoInput()), try await session.api.run(.listPlayers, NoInput()), try await session.api.run(.getMePage, NoInput()))
        }, reloadsOnDataChange: false) { data, reload in
            let account = data.0
            let selfPlayer = data.1.first { $0.userId == session.account?.userId }
            let isPlayer = selfPlayer != nil
            let level = selfPlayer.flatMap { VamoFormat.levelShortSummary(ratings: $0.ratings, tier: $0.tier) }
            let roleName = MyPage.role(data.2)?.rawValue
            let showHandle = roleName == MyPageRole.player.rawValue || roleName == MyPageRole.parent.rawValue
            let roleLine = ([roleName, level, account.city].compactMap { $0 }.filter { !$0.isEmpty }).joined(separator: " · ")
            ScrollView {
                VStack(alignment: .leading, spacing: 6) {
                    MyPageTopBar()
                    MyPageSectionLabel(title: MyPageEditCopy.header, isOn: nil)
                    MyPageCard {
                        MyPageIdentityRow(caption: MyPageEditCopy.photo, value: account.displayName, photoName: account.displayName, isProvider: false, identifier: "mypageEdit.photo")
                        Divider().padding(.leading, 14)
                        MyPageIdentityRow(caption: MyPageEditCopy.name, value: account.displayName, photoName: nil, isProvider: false, identifier: "mypageEdit.name")
                        if showHandle {
                            Divider().padding(.leading, 14)
                            MyPageIdentityRow(caption: MyPageEditCopy.username, value: memberHandle(account: account), photoName: nil, isProvider: false, identifier: "mypageEdit.username")
                        }
                        Divider().padding(.leading, 14)
                        Button {
                            area = account.city ?? ""
                            rating = selfPlayer.map { RatingScreen.display($0).text } ?? ""
                            areaShown = true
                        } label: {
                            HStack {
                                VStack(alignment: .leading, spacing: 2) {
                                    if isPlayer {
                                        Text(MyPageEditCopy.ratingAreaTitle).font(.caption).foregroundStyle(CalendarMutedStyle())
                                    }
                                    Text(roleLine).font(.subheadline.weight(.medium)).foregroundStyle(CalendarInkStyle())
                                }
                                Spacer(minLength: 0)
                                Text(MyPageEditCopy.edit).font(.subheadline.weight(.semibold)).foregroundStyle(EP.green)
                            }
                            .padding(.horizontal, 14)
                            .padding(.vertical, isPlayer ? 10 : 17)
                        }
                        .accessibilityIdentifier("mypageEdit.area")
                    }
                    MyPageSectionLabel(title: MyPageEditCopy.about, isOn: nil)
                    MyPageBioEditor(initial: account.aboutMe) { text in
                        guard await perform(session, toasts, refresh: false, { () async throws(APIError) in
                            try await session.api.run(.updateAccount, AboutMeInput(aboutMe: text))
                        }) != nil else { return false }
                        await reload()
                        return true
                    }
                    MyPagePrivateContact(account: account, isProvider: false)
                }
                .padding(16)
            }
            .navigationDestination(isPresented: $areaShown) {
                Form {
                    Text(MyPageEditCopy.ratingAreaTitle).font(.headline)
                    if selfPlayer != nil {
                        FormField(MyPageEditCopy.ratingField, text: $rating, identifier: "mypageEdit.rating")
                    }
                    FormField(MyPageEditCopy.areaField, text: $area, identifier: "mypageEdit.area")
                    Button(MyPageEditCopy.save) {
                        Task {
                            if let selfPlayer {
                                guard await savePlayerRating(session: session, toasts: toasts, player: selfPlayer, text: rating) else { return }
                            }
                            let trimmed = area.trimmingCharacters(in: .whitespacesAndNewlines)
                            let patch = AccountPatchInput(city: trimmed.isEmpty ? .clear : .set(trimmed))
                            if await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.updateAccount, patch) }) != nil {
                                toasts.success(MyPageEditCopy.saved)
                                areaShown = false
                                await reload()
                            }
                        }
                    }
                    .accessibilityIdentifier("mypageEdit.saveArea")
                }
            }
        }
    }
}
