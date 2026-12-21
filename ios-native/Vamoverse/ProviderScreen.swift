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
    private enum Branch { case none, visitor, mine }
    @State private var branchShown = Branch.none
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
    @State private var textInvite = false
    @State private var qrURL: String?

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
                    .onAppear { branchShown = .mine }
            } else {
                visitor(provider: provider, data: data, reload: reload)
                    .onAppear { branchShown = .visitor }
            }
        }
        .navigationBarTitleDisplayMode(.inline)
        .toolbar(.hidden)
        .overlay(alignment: .topLeading) {
            if branchShown == .none {
                loadingBackButton()
            }
        }
    }

    private func providerBackButton() -> some View {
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
        .accessibilityIdentifier("provider.back")
    }

    private func loadingBackButton() -> some View {
        Button { dismiss() } label: {
            Image(systemName: "chevron.left")
                .font(.system(size: 17, weight: .semibold))
                .foregroundStyle(EP.text(.primary, on: .white))
                .frame(width: 42, height: 42)
                .background(Circle().fill(Color(.systemGray5)))
                .accessibilityHidden(true)
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Back")
        .accessibilityIdentifier("provider.back")
    }

    private func visitor(provider: PublicSchedule.Provider, data: Data, reload: @escaping @MainActor () async -> Void) -> some View {
        let joined = data.joined
        let canBook = ProviderBookEntry.shows(isSelf: false, offersCoaching: provider.offersCoaching, offersHitting: provider.offersHitting)
        let canMessage = account != nil && joined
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
                        let buckets = offerBuckets(sessions: data.schedule.sessions, events: data.schedule.events)
                        if !buckets.isEmpty {
                            VStack(alignment: .leading, spacing: 8) {
                                visitorLabel("What I offer", icon: "sportscourt")
                                ForEach(buckets) { bucket in
                                    offerCard(bucket, pairBlocked: pairBlocked)
                                }
                            }
                        }
                        if !data.packages.isEmpty && provider.acceptsPayments {
                            VStack(alignment: .leading, spacing: 8) {
                                visitorLabel("Packages", icon: "ticket")
                                ForEach(data.packages) { pack in
                                    packRow(pack, pairBlocked: pairBlocked || (capabilities.enabled(.reportV3) && PairBlocked(pack.blocked).isBlocked), coach: provider.displayName)
                                }
                            }
                            .padding(.top, 6)
                        }
                        if let courts = data.schedule.courts, !courts.isEmpty {
                            VStack(alignment: .leading, spacing: 0) {
                                visitorLabel("Where \(first) teaches", icon: "mappin.and.ellipse")
                                ForEach(Array(courts.enumerated()), id: \.element.id) { index, court in
                                    if index > 0 { Divider() }
                                    Button { booking = true } label: {
                                        HStack {
                                            Image(systemName: "mappin.and.ellipse")
                                                .font(.subheadline)
                                                .foregroundStyle(EP.green)
                                                .accessibilityHidden(true)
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
                            VStack(alignment: .leading, spacing: 8) {
                                visitorLabel("Credentials", icon: "medal")
                                ForEach(Array(certifications.enumerated()), id: \.offset) { _, cert in
                                    HStack(spacing: 12) {
                                        ZStack {
                                            Circle().fill(EP.green).frame(width: 36, height: 36)
                                            Image(systemName: "checkmark").font(.system(size: 15, weight: .bold)).foregroundStyle(Color.white)
                                                .accessibilityHidden(true)
                                        }
                                        VStack(alignment: .leading, spacing: 1) {
                                            Text(cert.name).font(.subheadline.weight(.semibold))
                                            Text(cert.level ?? "Certified").font(.caption).foregroundStyle(SagePaint.secondaryText)
                                        }
                                        Spacer(minLength: 8)
                                    }
                                    .padding(12)
                                    .background(EP.tintMint, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                                    .accessibilityIdentifier("provider.certification")
                                }
                            }
                        }
                        let slots = nextSlots(data.schedule.sessions)
                        if !slots.isEmpty {
                            VStack(alignment: .leading, spacing: 8) {
                                HStack(alignment: .lastTextBaseline) {
                                    visitorLabel("Next open times", icon: "calendar")
                                    Spacer(minLength: 8)
                                    Button { booking = true } label: {
                                        Text("Full calendar ›").font(.subheadline.weight(.semibold)).foregroundStyle(EP.green)
                                            .frame(minHeight: 44, alignment: .trailing).contentShape(Rectangle())
                                    }
                                    .buttonStyle(.plain)
                                    .disabled(pairBlocked)
                                    .opacity(pairBlocked ? 0.4 : 1)
                                    .accessibilityIdentifier("provider.fullCalendar")
                                }
                                LazyVGrid(columns: [GridItem(.flexible(), spacing: 12), GridItem(.flexible(), spacing: 12)], spacing: 12) {
                                    ForEach(slots) { slot in
                                        slotCard(slot)
                                    }
                                }
                            }
                        }
                    }
                    .padding(17)
                }
                .refreshable { await reload() }
            }
            .checkoutSession($checkout) { _ in Task { await reload() } }
            .sheet(isPresented: $textInvite) { TextInviteSheet() }
            .navigationDestination(isPresented: Binding { qrURL != nil } set: { if !$0 { qrURL = nil } }) {
                if let qrURL { ShareQRScreen(url: qrURL, title: "Share my page").sagePush() }
            }
            .sheet(item: $payPack) { pack in
                PackPaySheet(pack: pack, coachFirst: providerFirstName(provider.displayName), paid: { await reload() }, checkout: { checkout = HostedPage(url: $0) })
            }
            .navigationDestination(isPresented: $booking) {
                AvailabilityBookScreen(slug: provider.slug, role: ProviderBookEntry.role(offersCoaching: provider.offersCoaching, offersHitting: provider.offersHitting))
                    .sagePush()
            }
        }

    private func visitorLabel(_ title: String, icon: String? = nil) -> some View {
        HStack(spacing: 5) {
            if let icon = icon {
                Image(systemName: icon)
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(CalendarMutedStyle())
                    .accessibilityHidden(true)
            }
            Text(title.uppercased())
                .font(.caption.weight(.semibold))
                .foregroundStyle(CalendarMutedStyle())
        }
        .padding(.top, 10)
        .accessibilityAddTraits(.isHeader)
    }

    private func band(provider: PublicSchedule.Provider, canBook: Bool, canMessage: Bool, isSelf: Bool, pairBlocked: Bool = false) -> some View {
        HStack(spacing: 8) {
            providerBackButton()
            if isSelf {
                Text("My page")
                    .font(.system(size: 22, weight: .bold))
                    .foregroundStyle(EP.text(.primary, on: .green))
                    .lineLimit(1)
                    .accessibilityIdentifier("epPageTitle")
            }
            Spacer(minLength: 8)
            if isSelf {
                Menu {
                    let shareUrl = session.api.baseURL.appending(path: "p/\(provider.slug)")
                    Button("Copy link") {
                        UIPasteboard.general.string = shareUrl.absoluteString
                        toasts.success("Link copied.")
                    }
                    .accessibilityIdentifier("mypage.share.copy")
                    Button("Text invite") { textInvite = true }
                        .accessibilityIdentifier("mypage.share.textInvite")
                    Button("QR code") { qrURL = shareUrl.absoluteString }
                        .accessibilityIdentifier("mypage.share.qr")
                } label: {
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
                    Text(provider.displayName).font(.system(size: 22, weight: .bold))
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

    private struct OfferBucket: Identifiable {
        let kind: String
        let title: String
        let subtitle: String
        let campId: String?
        var id: String { kind }
    }

    private func offerBuckets(sessions: [SessionView], events: [EventCard]?) -> [OfferBucket] {
        var out: [OfferBucket] = []
        let live = sessions.filter { !$0.isCancelled }
        for kind in ["private", "group", "hitting"] {
            let rows = live.filter { Labels.shared.presentedOfferingKind($0.kind) == kind }
            guard !rows.isEmpty else { continue }
            let minutes = Array(Set(rows.map { max(0, Int($0.endsAt.timeIntervalSince($0.startsAt) / 60)) })).sorted()
            let span = minutes.count > 1 ? "\(minutes.first ?? 0)–\(minutes.last ?? 0) min" : "\(minutes.first ?? 0) min"
            let price = rows.map(\.priceCents).min() ?? 0
            let title = kind == "private" ? "Private" : kind == "group" ? "Group" : "Hitting partners"
            let subtitle = kind == "group" ? "\(span) · from \(VamoFormat.money(price))" : "\(span) · \(VamoFormat.money(price))"
            out.append(OfferBucket(kind: kind, title: title, subtitle: subtitle, campId: nil))
        }
        if let camp = events?.first(where: { $0.kind == "camp" }) {
            let range = VamoFormat.eventDateRange(camp.startDate ?? "", camp.endDate ?? "")
            out.append(OfferBucket(kind: "camp", title: "Camp", subtitle: range.isEmpty ? "See dates" : "\(range) · See dates", campId: camp.id))
        }
        return out
    }

    private func offerStripe(_ kind: String) -> Color {
        KindStyle.typeColor(kind == "private" ? "lesson" : kind) ?? EP.green
    }

    private func offerCard(_ bucket: OfferBucket, pairBlocked: Bool) -> some View {
        let stripe = offerStripe(bucket.kind)
        return Button {
            if let campId = bucket.campId {
                navigator.open(.event(id: campId, option: nil, partner: nil), isProvider: false)
            } else {
                booking = true
            }
        } label: {
            HStack(spacing: 12) {
                Capsule().fill(stripe).frame(width: 5)
                ZStack {
                    Circle().fill(stripe).frame(width: 36, height: 36)
                    Text(String(bucket.title.prefix(1))).font(.system(size: 15, weight: .bold)).foregroundStyle(Color.white)
                        .accessibilityHidden(true)
                }
                VStack(alignment: .leading, spacing: 1) {
                    Text(bucket.title).font(.subheadline.weight(.semibold))
                    Text(bucket.subtitle).font(.caption).foregroundStyle(SagePaint.secondaryText)
                }
                Spacer(minLength: 8)
                Image(systemName: "chevron.right").font(.footnote.weight(.semibold)).foregroundStyle(SagePaint.secondaryText)
                    .accessibilityHidden(true)
            }
            .padding(12)
            .frame(maxWidth: .infinity, minHeight: 64, alignment: .leading)
            .background(stripe.opacity(0.12), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
        }
        .buttonStyle(.plain)
        .disabled(pairBlocked)
        .opacity(pairBlocked ? 0.4 : 1)
        .accessibilityIdentifier("provider.offer.\(bucket.kind)")
    }

    private func nextSlots(_ sessions: [SessionView]) -> [SessionView] {
        Array(sessions.filter { !$0.isCancelled && $0.startsAt >= Business.now() }.sorted { $0.startsAt < $1.startsAt }.prefix(4))
    }

    private func slotDay(_ date: Date, timeZone: String) -> String {
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_US_POSIX")
        f.dateFormat = "EEE · MMM d"
        f.timeZone = TimeZone(identifier: timeZone)
        return f.string(from: date).uppercased()
    }

    private func slotCard(_ slot: SessionView) -> some View {
        let minutes = max(0, Int(slot.endsAt.timeIntervalSince(slot.startsAt) / 60))
        return VStack(spacing: 4) {
            Text(slotDay(slot.startsAt, timeZone: slot.timezone))
                .font(.caption.weight(.semibold)).foregroundStyle(SagePaint.secondaryText)
                .frame(maxWidth: .infinity).padding(.vertical, 6)
                .background(EP.tintMint, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
            Text(VamoFormat.time(slot.startsAt, timeZone: slot.timezone)).font(.system(size: 20, weight: .semibold))
            Text("\(minutes) min").font(.caption).foregroundStyle(SagePaint.secondaryText)
        }
        .padding(10)
        .frame(maxWidth: .infinity)
        .background(EP.white, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(EP.hairline, lineWidth: 1))
        .accessibilityIdentifier("provider.slot.\(slot.id)")
    }

    private func packRow(_ pack: CreditPackage, pairBlocked: Bool = false, coach: String = "") -> some View {
        HStack(alignment: .center, spacing: 8) {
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
            .frame(width: 64, height: 64)
            .background(Circle().fill(Color.white))
            .overlay(Circle().stroke(EP.green, lineWidth: 1))
            .buttonStyle(.plain)
            .disabled(busy)
            .opacity(pairBlocked ? 0.4 : 1)
            .accessibilityIdentifier("packs.buy.\(pack.id)")
        }
        .font(.subheadline)
        .padding(12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(EP.white, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(EP.hairline, lineWidth: 1))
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
