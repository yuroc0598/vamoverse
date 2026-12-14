import SwiftUI
import VamoKit

private func providerFirstName(_ displayName: String) -> String {
    String(displayName.split(separator: " ").first ?? Substring(displayName))
}

private func providerMessageLabel(_ displayName: String) -> String {
    let first = providerFirstName(displayName)
    return first.isEmpty ? "Message" : "Message \(first)"
}

struct ProviderScreen: View {
    let slug: String
    var invite: String? = nil
    let account: Account?
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @Environment(Navigator.self) private var navigator
    @Environment(CapabilitiesStore.self) private var capabilities
    @Environment(\.dismiss) private var dismiss
    @Environment(\.visitorSignUp) private var visitorSignUp
    @State private var checkout: HostedPage?
    @State private var busy = false
    @State private var booking = false
    @State private var payPack: CreditPackage?
    @State private var showingPhoto = false

    struct Data: Sendable {
        let schedule: PublicSchedule
        let packages: [CreditPackage]
        let joined: Bool
    }

    var body: some View {
        Loaded(load: load) { data, reload in
            let provider = data.schedule.provider
            let isSelf = account?.providerId == provider.id
            if isSelf {
                MyPageScreen(store: navigator.meStore)
            } else {
                visitor(provider: provider, data: data, reload: reload)
            }
        }
        .navigationBarTitleDisplayMode(.inline)
    }

    private func visitor(provider: PublicSchedule.Provider, data: Data, reload: @escaping @MainActor () async -> Void) -> some View {
        let joined = data.joined
        let canBook = ProviderBookEntry.shows(isSelf: false, offersCoaching: provider.offersCoaching, offersHitting: provider.offersHitting)
        let canMessage = account != nil && joined
        let lessons = lessonGroups(data.schedule.sessions)
        let first = providerFirstName(provider.displayName)
        let pairBlocked = capabilities.enabled(.reportV3) && PairBlocked(data.schedule.blocked ?? provider.blocked).isBlocked
        return VStack(spacing: 0) {
                band(provider: provider, canBook: canBook, canMessage: canMessage, isSelf: false, pairBlocked: pairBlocked)
                    // A back-navigation can show a pre-report snapshot (Loaded runs
                    // once): re-read while unblocked so a fresh byMe/byThem gates.
                    .onAppear { if !pairBlocked { Task { await reload() } } }
                ScrollView {
                    VStack(alignment: .leading, spacing: 14) {
                        if pairBlocked {
                            Text(PairBlocked(data.schedule.blocked ?? provider.blocked) == .byMe ? "You can’t book, invite or message \(provider.displayName). To undo this, unblock them in chat Settings." : "You can’t book or message \(provider.displayName).")
                                .font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                                .frame(maxWidth: .infinity, alignment: .leading)
                                .padding(12)
                                .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(Color(.systemGray6)))
                                .accessibilityIdentifier("provider.blockedNote")
                            if PairBlocked(data.schedule.blocked ?? provider.blocked) == .byMe {
                                Button { Task {
                                    if let tid = await threadIdFor(provider) { await unblockProvider(provider, threadId: tid, reload: reload) }
                                } } label: {
                                    Text("Unblock \(providerFirstName(provider.displayName))").font(.subheadline.weight(.semibold))
                                        .frame(maxWidth: .infinity, minHeight: 44)
                                }
                                .buttonStyle(.bordered)
                                .disabled(busy)
                                .accessibilityIdentifier("provider.unblock")
                            }
#if VAMO_DIAG
                            Text(verbatim: "pairdiag blocked:" + (data.schedule.blocked ?? "nil") + " caps:" + String(capabilities.enabled(.reportV3)))
                                .font(.system(size: 8)).foregroundStyle(SagePaint.secondaryText)
                                .accessibilityIdentifier("provider.pairdiag")
#endif
                        }
                        header(provider, joined: joined, isSelf: false, reload: reload)
                        if !lessons.isEmpty || (!data.packages.isEmpty && provider.acceptsPayments) {
                            VStack(alignment: .leading, spacing: 0) {
                                visitorLabel("Lessons and prices")
                                ForEach(Array(lessons.enumerated()), id: \.element.id) { index, lesson in
                                    if index > 0 { Divider() }
                                    lessonRow(lesson)
                                }
                                if !data.packages.isEmpty && provider.acceptsPayments {
                                    ForEach(Array(data.packages.enumerated()), id: \.element.id) { pindex, pack in
                                        if !lessons.isEmpty || pindex > 0 { Divider() }
                                        packRow(pack, pairBlocked: pairBlocked || (capabilities.enabled(.reportV3) && PairBlocked(pack.blocked).isBlocked), coach: provider.displayName)
                                    }
                                }
                            }
                        }
                        if let courts = data.schedule.courts, !courts.isEmpty {
                            VStack(alignment: .leading, spacing: 0) {
                                visitorLabel("Where \(first) teaches")
                                ForEach(Array(courts.enumerated()), id: \.element.id) { index, court in
                                    if index > 0 { Divider() }
                                    Button { booking = true } label: {
                                        HStack {
                                            Text(court.name).font(.subheadline).frame(minHeight: 50, alignment: .leading)
                                            Spacer(minLength: 8)
                                            Image(systemName: "chevron.right").font(.footnote.weight(.semibold)).foregroundStyle(SagePaint.secondaryText).accessibilityHidden(true)
                                        }
                                    }
                                    .buttonStyle(.plain)
                                    .disabled(pairBlocked)
                                    .opacity(pairBlocked ? 0.4 : 1)
                                    .accessibilityIdentifier("provider.court.\(court.id)")
                                }
                            }
                        }
                        if let certifications = provider.certifications, !certifications.isEmpty {
                            VStack(alignment: .leading, spacing: 0) {
                                visitorLabel("Credentials")
                                ForEach(Array(certifications.enumerated()), id: \.offset) { index, cert in
                                    if index > 0 { Divider() }
                                    Text([cert.name, cert.level].compactMap { $0 }.joined(separator: " ")).font(.subheadline)
                                        .frame(minHeight: 50, alignment: .leading)
                                        .accessibilityIdentifier("provider.certification")
                                }
                            }
                        }
                    }
                    .padding(17)
                }
                .refreshable { await reload() }
            }
            .toolbar(.hidden)
            .checkoutSession($checkout) { _ in Task { await reload() } }
            .sheet(item: $payPack) { pack in
                PackPaySheet(pack: pack, coachFirst: providerFirstName(provider.displayName), paid: { await reload() }, checkout: { checkout = HostedPage(url: $0) })
            }
            .navigationDestination(isPresented: $booking) {
                AvailabilityBookScreen(slug: provider.slug, role: ProviderBookEntry.role(offersCoaching: provider.offersCoaching, offersHitting: provider.offersHitting))
                    .sagePush()
            }
        }

    private func visitorLabel(_ title: String) -> some View {
        Text(title.uppercased())
            .font(.caption.weight(.semibold))
            .foregroundStyle(CalendarMutedStyle())
            .padding(.top, 10)
            .accessibilityAddTraits(.isHeader)
    }

    private func band(provider: PublicSchedule.Provider, canBook: Bool, canMessage: Bool, isSelf: Bool, pairBlocked: Bool = false) -> some View {
        HStack(spacing: 8) {
            Button { dismiss() } label: {
                Image(systemName: "chevron.left")
                    .font(.system(size: 17, weight: .semibold))
                    .foregroundStyle(EP.text(.primary, on: .green))
                    .frame(width: 42, height: 42)
                    .background(Circle().fill(Color.white))
                    .accessibilityHidden(true)
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Back")
            if isSelf {
                Text("My page")
                    .font(.system(size: 22, weight: .bold))
                    .foregroundStyle(EP.text(.primary, on: .green))
                    .lineLimit(1)
                    .accessibilityIdentifier("epPageTitle")
            }
            Spacer(minLength: 8)
            if isSelf {
                ShareLink(item: session.api.baseURL.appending(path: "p/\(provider.slug)")) {
                    Text("Share")
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(EP.ink)
                        .padding(.horizontal, 14)
                        .padding(.vertical, 7)
                        .frame(minHeight: 42)
                        .background(Capsule().fill(Color.white))
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("mypage.share")
            }
            if canBook {
                Button { booking = true } label: {
                    Text(ProviderBookEntry.label)
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(EP.ink)
                        .padding(.horizontal, 14)
                        .padding(.vertical, 7)
                        .frame(minHeight: 42)
                        .background(Capsule().fill(Color.white))
                }
                .buttonStyle(.plain)
                .disabled(pairBlocked)
                .opacity(pairBlocked ? 0.4 : 1)
                .accessibilityIdentifier("provider.book")
            }
            if canMessage {
                Button { Task { await message(provider.id) } } label: {
                    Text(providerMessageLabel(provider.displayName))
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(EP.ink)
                        .padding(.horizontal, 14)
                        .padding(.vertical, 7)
                        .frame(minHeight: 42)
                        .background(Capsule().fill(Color.white))
                }
                .buttonStyle(.plain)
                .disabled(busy || pairBlocked)
                .opacity(pairBlocked ? 0.4 : 1)
                .accessibilityIdentifier("provider.message")
            }
        }
        .padding(.leading, 11)
        .padding(.trailing, 16)
        .frame(maxWidth: .infinity, minHeight: 62, alignment: .leading)
        .background(EP.hero)
        .overlay(alignment: .bottom) {
            Rectangle()
                .fill(EP.hairline)
                .frame(height: 1)
                .accessibilityHidden(true)
        }
    }

    @ViewBuilder
    private func header(_ provider: PublicSchedule.Provider, joined: Bool, isSelf: Bool, reload: @escaping @MainActor () async -> Void) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 14) {
                Button { showingPhoto = true } label: {
                    Avatar(name: provider.displayName, photoUrl: provider.avatarUrl, size: 56)
                }
                .accessibilityIdentifier("provider.photo")
                .accessibilityLabel("\(providerFirstName(provider.displayName))’s photo")
                .sheet(isPresented: $showingPhoto) {
                    VStack(spacing: 12) {
                        Text("\(providerFirstName(provider.displayName))’s photo")
                            .font(.headline)
                            .accessibilityAddTraits(.isHeader)
                        Avatar(name: provider.displayName, photoUrl: provider.avatarUrl, size: 96)
                        Button("Cancel", role: .cancel) { showingPhoto = false }
                            .frame(maxWidth: .infinity, minHeight: 48)
                            .contentShape(Rectangle())
                            .buttonStyle(.plain)
                            .accessibilityIdentifier("provider.photo.cancel")
                    }
                    .padding(.horizontal, 16)
                    .padding(.vertical, 24)
                    .presentationDetents([.medium])
                }
                VStack(alignment: .leading, spacing: 2) {
                    Text(provider.displayName).font(.system(size: 18, weight: .bold))
                    Text(([provider.offersCoaching ? "Coach" : nil, provider.offersHitting ? "Hitting partner" : nil].compactMap { $0 }
                        + [VamoFormat.levelSummary(ratings: provider.ratings, tier: provider.tier)].compactMap { $0 }
                        + [provider.homeArea].compactMap { $0 }).joined(separator: " · "))
                        .font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                }
            }
            if let about = AboutMe.shown(provider.aboutMe) ?? AboutMe.shown(provider.bio) {
                visitorLabel("About")
                    .accessibilityIdentifier("provider.aboutMeLabel")
                Text(about).font(.subheadline).accessibilityIdentifier("provider.aboutMe")
            }
            if !isSelf {
                if account == nil, invite != nil, let visitorSignUp {
                    Button(joinLabel(provider)) { visitorSignUp.start(Resume(link: .provider(slug: slug, invite: invite))) }
                        .buttonStyle(.borderedProminent)
                        .accessibilityIdentifier("provider.join")
                } else if account != nil {
                    if !joined, invite != nil {
                        Button(joinLabel(provider)) { Task { await join(provider.displayName, reload: reload) } }
                            .buttonStyle(.borderedProminent).disabled(busy)
                            .accessibilityIdentifier("provider.join")
                    }
                }
            }
        }
        .padding(.vertical, 4)
    }

    private func joinLabel(_ provider: PublicSchedule.Provider) -> String {
        let first = String(provider.displayName.split(separator: " ").first ?? Substring(provider.displayName))
        return Labels.shared.myCoaches("join", ["coach": first], fallback: "Join \(first)")
    }

    private struct LessonGroup: Identifiable {
        let id: String
        let kind: String
        let minutes: Int
        let capacity: Int
        let priceCents: Int
    }

    private func lessonGroups(_ sessions: [SessionView]) -> [LessonGroup] {
        var seen: [String: SessionView] = [:]
        var order: [String] = []
        for s in sessions {
            if seen[s.offeringId] == nil { order.append(s.offeringId) }
            if (seen[s.offeringId]?.startsAt ?? s.startsAt) >= s.startsAt { seen[s.offeringId] = s }
        }
        return order.compactMap { id in
            guard let s = seen[id] else { return nil }
            let minutes = max(0, Int(s.endsAt.timeIntervalSince(s.startsAt) / 60))
            return LessonGroup(id: id, kind: s.kind, minutes: minutes, capacity: s.capacity, priceCents: s.priceCents)
        }
    }

    private func lessonRow(_ group: LessonGroup) -> some View {
        let single = group.kind == "private" || group.kind == "hitting"
        let kindWord: String
        switch Labels.shared.presentedOfferingKind(group.kind) {
        case "private": kindWord = "Private"
        case "hitting": kindWord = "Paid hitting"
        default: kindWord = "Group"
        }
        let title = single ? "\(kindWord) \(group.minutes) min" : "\(kindWord) · \(group.capacity) players"
        let price = single ? VamoFormat.money(group.priceCents) : "\(VamoFormat.money(group.priceCents)) per player"
        return HStack {
            Text(title).fontWeight(.medium)
            Spacer(minLength: 8)
            Text(price)
        }
        .font(.subheadline)
        .frame(minHeight: 50, alignment: .leading)
        .accessibilityIdentifier("provider.lesson.\(group.id)")
    }

    private func packRow(_ pack: CreditPackage, pairBlocked: Bool = false, coach: String = "") -> some View {
        HStack(alignment: .top, spacing: 8) {
            VStack(alignment: .leading, spacing: 2) {
                Text(pack.name).fontWeight(.medium)
                Text("\(PackText.publicSummary(pack)) · \(PackText.publicTerms(pack))")
                    .font(.caption).foregroundStyle(SagePaint.secondaryText)
            }
            Spacer(minLength: 8)
            Button("Buy") {
                if pairBlocked { toasts.warn(PackPay.bookingRefusal(APIError(code: "forbidden", message: "", status: 403), coach: coach), seconds: 6); return }
                if account == nil, let visitorSignUp { visitorSignUp.start(Resume(link: .provider(slug: slug, invite: invite))); return }
                payPack = pack
            }
            .font(.subheadline.weight(.semibold))
            .foregroundStyle(EP.green)
            .padding(.horizontal, 12)
            .padding(.vertical, 7)
            .frame(minWidth: 51, minHeight: 44)
            .background(Capsule().fill(Color.white))
            .overlay(Capsule().stroke(EP.green, lineWidth: 1))
            .buttonStyle(.plain)
            .disabled(busy)
            .opacity(pairBlocked ? 0.4 : 1)
            .accessibilityIdentifier("packs.buy.\(pack.id)")
        }
        .font(.subheadline)
        .frame(minHeight: 50, alignment: .top)
        .accessibilityIdentifier("packs.public.\(pack.id)")
    }

    private func join(_ name: String, reload: @escaping @MainActor () async -> Void) async {
        let first = String(name.split(separator: " ").first ?? Substring(name))
        busy = true
        defer { busy = false }
        if await perform(session, toasts, resolveError: { PackPay.bookingRefusal($0) }, { () async throws(APIError) in try await session.api.run(.clientsJoin, JoinInput(code: invite ?? "")) }) != nil {
            toasts.success(Labels.shared.myCoaches("joined", ["coach": first], fallback: "Joined"))
            await reload()
        }
    }

    // The report came from an existing thread, and a family/player cannot
    // messages.start with a coach (403) -- so resolve that thread instead of
    // starting one. No thread => tap does nothing (row hides when unresolvable).
    private func threadIdFor(_ provider: PublicSchedule.Provider) async -> String? {
        guard let threads = await perform(session, toasts, refresh: false, { () async throws(APIError) in try await session.api.run(.messagesThreads) }) else { return nil }
        return threads.first(where: { $0.providerId == provider.id })?.id
    }

    private func unblockProvider(_ provider: PublicSchedule.Provider, threadId: String, reload: @escaping @MainActor () async -> Void) async {
        busy = true
        defer { busy = false }
        guard await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.messagesUnblock, ThreadActionInput(threadId: threadId)) }) != nil else { return }
        toasts.success("Unblocked.")
        await reload()
    }

    private func message(_ providerId: String) async {
        busy = true
        defer { busy = false }
        if let started = await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.messagesStart, StartThreadInput(providerId: providerId)) }) {
            navigator.open(.conversation(id: started.threadId), isProvider: account?.isProvider ?? false)
        }
    }

    private func load() async throws(APIError) -> Data {
        let schedule = try await session.api.run(.schedulePublic, SlugInput(slug: slug))
        let packages = try await session.api.run(.packagesPublic, SlugInput(slug: slug))
        let coaches = account == nil ? [] : try await session.api.run(.coachesMine)
        return Data(schedule: schedule, packages: packages, joined: coaches.contains { $0.providerId == schedule.provider.id })
    }
}
