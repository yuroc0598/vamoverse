import SwiftUI
import VamoKit

@MainActor
private func startCoachingKey(_ session: SessionStore, visit: Int) -> StartCoachingKey? {
    guard let account = session.account else { return nil }
    return StartCoachingGate.key(userId: account.userId, generation: session.signInGeneration, confirmedGeneration: session.confirmedGeneration,
                                 onboarded: account.onboarded, next: account.next, choosingPassword: session.choosingPassword,
                                 adultConfirmed: account.adultConfirmed, isProvider: account.isProvider, visit: visit, dataVersion: session.dataVersion)
}

private struct MyPageSectionLabel: View {
    let title: String

    var body: some View {
        Text(title).font(.footnote.weight(.bold)).tracking(0.5).textCase(.uppercase).foregroundStyle(SagePaint.secondaryText)
            .accessibilityAddTraits(.isHeader)
    }
}

private struct MyPageIdentity: View {
    let name: String
    let photoUrl: String?
    let handle: String?
    let detail: String

    var body: some View {
        HStack(spacing: 14) {
            MePortrait(name: name, photoUrl: photoUrl, circular: true, size: 59)
            VStack(alignment: .leading, spacing: 2) {
                Text(name).meNameFont().foregroundStyle(CalendarInkStyle())
                if let handle {
                    Text("@\(handle)").font(.subheadline).foregroundStyle(CalendarMutedStyle())
                        .accessibilityIdentifier("mypage.handle")
                }
                Text(detail).font(.subheadline).foregroundStyle(CalendarMutedStyle())
            }
            Spacer(minLength: 0)
        }
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("mypage.header")
    }
}

private struct MyPageAbout: View {
    let about: String?

    var body: some View {
        if let about, !about.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            VStack(alignment: .leading, spacing: 6) {
                MyPageSectionLabel(title: MyPageEditCopy.about)
                Text(about).font(.subheadline).foregroundStyle(CalendarInkStyle())
                    .accessibilityIdentifier("mypage.about")
            }
        }
    }
}

private struct MyPageRow: View {
    let title: String
    let sub: String?
    let right: String?
    let rightSub: String?
    let chevron: Bool

    init(title: String, sub: String? = nil, right: String? = nil, rightSub: String? = nil, chevron: Bool) {
        self.title = title
        self.sub = sub
        self.right = right
        self.rightSub = rightSub
        self.chevron = chevron
    }

    var body: some View {
        HStack(alignment: .top, spacing: 8) {
            VStack(alignment: .leading, spacing: 2) {
                Text(title).fontWeight(.medium).foregroundStyle(CalendarInkStyle()).lineLimit(1)
                if let sub {
                    Text(sub).font(.caption).foregroundStyle(CalendarMutedStyle())
                }
            }
            Spacer(minLength: 8)
            if let right {
                VStack(alignment: .trailing, spacing: 1) {
                    Text(right).foregroundStyle(CalendarInkStyle()).lineLimit(1)
                    if let rightSub {
                        Text(rightSub).font(.caption).foregroundStyle(CalendarMutedStyle())
                    }
                }
            }
            if chevron {
                Image(systemName: "chevron.right").font(.caption).foregroundStyle(SagePaint.secondaryText).accessibilityHidden(true)
            }
        }
        .font(.subheadline)
        .padding(.vertical, 10)
        .frame(minHeight: 49)
        .contentShape(Rectangle())
    }
}

struct MyPageScreen: View {
    let store: MeSnapshotStore
    @Environment(SessionStore.self) private var session
    @Environment(Navigator.self) private var navigator
    @Environment(\.dismiss) private var dismiss
    @Environment(\.colorScheme) private var scheme
    @State private var verdict: MyPageVerdict?
    @State private var visits = 0
    @State private var openingSetup: StartCoachingKey?
    @State private var hasLearner = false
    @State private var providerSlug: String?

    private var currentKey: StartCoachingKey? { startCoachingKey(session, visit: visits) }

    var body: some View {
        let key = currentKey
        return VStack(spacing: 0) {
            band(shareUrl: headerShareUrl)
            Group {
            if session.account?.isProvider == true {
                providerView
            } else if let data = store.visible(for: meScope(session)) {
                memberView(data.page)
            } else {
                Color.clear
            }
            }
        }
        .toolbar(.hidden)
        .onAppear {
            verdict = nil
            visits += 1
        }
        .task(id: key) { await confirm(key) }
        .task { hasLearner = await myPageLearnerContent(session) }
        .navigationDestination(item: $openingSetup) { intended in
            if intended == currentKey, verdict?.key == intended, verdict?.startCoaching == true, let account = session.account {
                BusinessScreen(account: account, welcome: true).sagePush()
            } else {
                Color.clear.onAppear { if openingSetup == intended { openingSetup = nil } }
            }
        }
    }

    private var headerShareUrl: URL? {
        if session.account?.isProvider == true {
            return providerSlug.map { session.api.baseURL.appending(path: "p/\($0)") }
        }
        return memberShare()
    }

    private func band(shareUrl: URL?) -> some View {
        ZStack(alignment: .trailing) {
            EPPageHeader(title: "My page", back: { dismiss() })
            HStack(spacing: 8) {
                if let shareUrl {
                    NavigationLink(value: AppLink.myPageShare(url: shareUrl.absoluteString)) { pillLabel("Share") }
                        .buttonStyle(.plain)
                        .accessibilityIdentifier("mypage.share")
                }
                NavigationLink(value: AppLink.myPageEdit) { pillLabel("Edit") }
                    .buttonStyle(.plain)
                    .accessibilityIdentifier("mypage.edit")
            }
            .padding(.trailing, 16)
        }
    }

    private func pillLabel(_ text: String) -> some View {
        Text(text)
            .font(.subheadline.weight(.semibold))
            .foregroundStyle(EP.ink)
            .padding(.horizontal, 14)
            .padding(.vertical, 7)
            .frame(minHeight: 42)
            .background(Capsule().fill(Color.white))
    }

    private var providerView: some View {
        Loaded(load: { () async throws(APIError) in
            let account = try await session.api.run(.getAccount, NoInput())
            let settings = try await session.api.run(.getCoachSettings, NoInput())
            let page = try await session.api.run(.getCoachPage, NoInput())
            let pagePublic = try await session.api.run(.getCoachSchedule, SlugInput(slug: settings.slug))
            let courts: [Court] = try await session.api.allPages(.listCourts, NoInput())
            let certs: [Certification] = try await session.api.allPages(.listCertifications, NoInput())
            let offerings: [Offering] = try await session.api.allPages(.listWeeklySeries, NoInput())
            let packs: [OwnPackage] = try await session.api.allPages(.listPackages, NoInput())
            return (account, settings, page, pagePublic.provider, pagePublic.events, courts, certs, offerings, packs)
        }, reloadsOnDataChange: false) { data, _ in
            providerContent(account: data.0, settings: data.1, page: data.2, publicProvider: data.3, events: data.4 ?? [],
                            courts: data.5, certs: data.6, offerings: data.7, packs: data.8)
        }
    }

    private func memberView(_ page: MePage) -> some View {
        Loaded(load: { () async throws(APIError) in
            (try await session.api.run(.getAccount, NoInput()), try await session.api.allPages(.listPlayers, NoInput()) as [Player])
        }, reloadsOnDataChange: false) { data, _ in
            memberContent(account: data.0, family: data.1)
        }
    }

    private func memberContent(account: AccountDetails, family: [Player]) -> some View {
        let current = currentKey
        let roleName = verdict.flatMap { $0.key == current ? $0 : nil }?.role?.rawValue
        let level = family.first { $0.userId == session.account?.userId }.flatMap { VamoFormat.levelShortSummary(ratings: $0.ratings, tier: $0.tier) }
        let detail = ([roleName, account.city, level].compactMap { $0 }.filter { !$0.isEmpty }).joined(separator: " · ")
        let showHandle = roleName == MyPageRole.player.rawValue || roleName == MyPageRole.parent.rawValue
        let missingCity = (account.city ?? "").trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        let missingIntro = (account.aboutMe ?? "").trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        return VStack(spacing: 0) {
            ScrollView {
                VStack(alignment: .leading, spacing: 14) {
                    MyPageIdentity(name: account.displayName, photoUrl: account.photoUrl,
                                   handle: showHandle ? account.username : nil, detail: detail)
                    MyPageAbout(about: account.aboutMe)
                    if missingCity {
                        NavigationLink(value: AppLink.myPageEdit) {
                            MyPageRow(title: "Add your city", sub: nil, right: nil, chevron: true)
                        }
                        .buttonStyle(.plain)
                        .accessibilityIdentifier("mypage.addCity")
                    }
                    if missingIntro {
                        NavigationLink(value: AppLink.myPageEdit) {
                            MyPageRow(title: "Add a short intro", sub: nil, right: nil, chevron: true)
                        }
                        .buttonStyle(.plain)
                        .accessibilityIdentifier("mypage.addIntro")
                    }
                }
                .padding(16)
            }
            .background(scheme == .light ? CalendarPalette.quiet : Color.clear)
        }
    }

    private func memberShare() -> URL? {
        guard let userId = session.account?.userId else { return nil }
        return session.api.baseURL.appending(path: "players/\(userId)")
    }

    @ViewBuilder
    private func providerContent(account: AccountDetails, settings: ProviderSettings, page: MyPageState,
                                publicProvider: PublicSchedule.Provider, events: [EventCard], courts: [Court],
                                certs: [Certification], offerings: [Offering], packs: [OwnPackage]) -> some View {
        let level = VamoFormat.levelShortSummary(ratings: publicProvider.ratings, tier: publicProvider.tier)
        let roleName = publicProvider.roleLabel ?? (settings.offersCoaching ? "Coach" : "Paid hitter")
        let detail = ([roleName] + [level].compactMap { $0 } + [settings.homeArea].compactMap { $0 }).joined(separator: " · ")
        VStack(spacing: 0) {
            ScrollView {
                VStack(alignment: .leading, spacing: 14) {
                    MyPageIdentity(name: settings.displayName, photoUrl: account.photoUrl, handle: nil, detail: detail)
                    MyPageAbout(about: AboutMe.shown(settings.bio) ?? AboutMe.shown(account.aboutMe))
                    learnerButtons()
                    if !offerings.isEmpty || packs.contains(where: { $0.active }) {
                        VStack(alignment: .leading, spacing: 2) {
                            MyPageSectionLabel(title: MyPageEditCopy.lessons)
                            ForEach(Array(Self.visibleLessonOfferings(offerings: offerings, hiddenIds: page.hiddenOfferingIds).enumerated()), id: \.element.id) { index, offering in
                                if index > 0 { Divider() }
                                lessonRow(offering)
                            }
                            ForEach(packs.filter { $0.active }) { pack in
                                Divider()
                                packRow(pack)
                            }
                        }
                    }
                    if !courts.isEmpty {
                        VStack(alignment: .leading, spacing: 2) {
                            MyPageSectionLabel(title: MyPageEditCopy.whereTeach)
                            ForEach(Array(courts.enumerated()), id: \.element.id) { index, court in
                                if index > 0 { Divider() }
                                NavigationLink(value: AppLink.calendarCourts) {
                                    MyPageRow(title: court.name, sub: nil, right: nil, chevron: true)
                                }
                                .buttonStyle(.plain)
                                .accessibilityIdentifier("mypage.court.\(court.id)")
                            }
                        }
                    }
                    if page.showCredentials, !certs.isEmpty {
                        VStack(alignment: .leading, spacing: 2) {
                            MyPageSectionLabel(title: MyPageEditCopy.credentials)
                            ForEach(certs, id: \.self) { cert in
                                MyPageRow(title: [cert.name, cert.level].compactMap { $0 }.joined(separator: " "), sub: cert.expired ? Labels.shared.certificationCopy("expired") : nil, right: nil, chevron: false)
                            }
                        }
                    }
                    let rows = upcomingRows(page: page, events: events)
                    if page.showUpcoming, !rows.isEmpty {
                        VStack(alignment: .leading, spacing: 2) {
                            MyPageSectionLabel(title: MyPageEditCopy.upcoming)
                            ForEach(Array(rows.enumerated()), id: \.element.id) { index, row in
                                if index > 0 { Divider() }
                                row.destination
                            }
                        }
                    }
                }
                .padding(16)
            }
            .background(scheme == .light ? CalendarPalette.quiet : Color.clear)
        }
        .onAppear { providerSlug = settings.slug }
    }

    @ViewBuilder
    private func learnerButtons() -> some View {
        let current = currentKey
        let fresh = verdict.flatMap { $0.key == current ? $0 : nil }
        if hasLearner {
            Button { navigator.open(.myProgress, isProvider: session.account?.isProvider ?? false) } label: {
                Text("Progress")
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(Color.accentColor)
                    .padding(.horizontal, 14)
                    .frame(maxWidth: .infinity, minHeight: 44)
                    .background(Color(.systemBackground), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                    .overlay { RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(Color.accentColor, lineWidth: 1) }
            }
            .accessibilityIdentifier("mypage.progress")
        }
        if let key = current, fresh?.key == key, fresh?.startCoaching == true {
            if let role = fresh?.role { Text(role.rawValue).font(.caption).foregroundStyle(CalendarMutedStyle()) }
            Button { openSetup(key) } label: { Text("Start coaching").frame(maxWidth: .infinity) }
                .buttonStyle(AppActionStyle(role: .secondary))
                .accessibilityIdentifier("mypage.startCoaching")
        }
    }

    private static func visibleLessonOfferings(offerings: [Offering], hiddenIds: [String]) -> [Offering] {
        var seen = Set<String>()
        return offerings.filter { offering in
            guard !hiddenIds.contains(offering.id) else { return false }
            guard offering.kind == "private" else { return true }
            let key = "\(offering.kind)/\(offering.durationMinutes)/\(offering.priceCents)"
            guard !seen.contains(key) else { return false }
            seen.insert(key)
            return true
        }
    }

    private func lessonRow(_ offering: Offering) -> some View {
        let single = offering.kind == "private" || offering.kind == "hitting"
        let kindWord: String
        switch Labels.shared.presentedOfferingKind(offering.kind) {
        case "private": kindWord = "Private"
        case "hitting": kindWord = "Paid hitting"
        default: kindWord = "Group"
        }
        let title = single ? "\(kindWord) \(offering.durationMinutes) min" : "\(kindWord) · \(offering.capacity) players"
        let price = VamoFormat.money(offering.priceCents)
        return MyPageRow(title: title, sub: nil, right: price, rightSub: single ? nil : "per player", chevron: false)
            .accessibilityIdentifier("mypage.lesson.\(offering.id)")
    }

    private func packRow(_ pack: OwnPackage) -> some View {
        MyPageRow(title: pack.name, sub: "\(PackText.summary(pack)) · \(PackText.terms(pack))", right: nil, chevron: false)
            .accessibilityIdentifier("mypage.pack.\(pack.id)")
    }

    private struct UpcomingRow: Identifiable {
        let id: String
        let destination: AnyView
    }

    private func upcomingRows(page: MyPageState, events: [EventCard]) -> [UpcomingRow] {
        var rows: [UpcomingRow] = []
        let open = page.visibleUpcoming.filter { !($0.capacity > 0 && $0.seatsTaken >= $0.capacity) }
        for group in MyPageSeries.groupedSessions(open) {
            let sub = "\(group.pattern) · \(group.range) · \(group.spots) · \(VamoFormat.money(group.priceCents)) per player"
            let link = NavigationLink(value: AppLink.manageSession(id: group.manageId)) {
                MyPageRow(title: group.title, sub: sub, right: nil, chevron: true)
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("mypage.upcoming.\(group.key)")
            rows.append(UpcomingRow(id: "s:\(group.key)", destination: AnyView(link)))
        }
        for event in events {
            let range = MyPageSeries.dateRange(event.startDate, event.endDate)
            let spots = event.spotsText ?? event.spotsLeft.map { $0 == 1 ? "1 spot left" : "\($0) spots left" } ?? ""
            let sub = ([range].compactMap { $0 } + [spots, "\(VamoFormat.money(event.priceFromCents)) per player"].filter { !$0.isEmpty }).joined(separator: " · ")
            let link = NavigationLink(value: AppLink.event(id: event.id)) {
                MyPageRow(title: event.title, sub: sub, right: nil, chevron: true)
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("mypage.upcoming.event.\(event.id)")
            rows.append(UpcomingRow(id: "e:\(event.id)", destination: AnyView(link)))
        }
        return rows
    }

    @MainActor
    private func openSetup(_ key: StartCoachingKey) {
        guard key == currentKey, verdict?.key == key, verdict?.startCoaching == true else {
            verdict = nil
            return
        }
        openingSetup = key
    }

    @MainActor
    private func confirm(_ key: StartCoachingKey?) async {
        guard !Task.isCancelled, key == currentKey else { return }
        verdict = nil
        guard let key else { return }
        let data = try? await store.load(session)
        guard !Task.isCancelled, let accepted = StartCoachingGate.verdict(started: key, current: currentKey, page: data?.page) else { return }
        verdict = accepted
    }
}
