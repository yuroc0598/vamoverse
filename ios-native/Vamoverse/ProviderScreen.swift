import SwiftUI
import VamoKit

private func providerFirstName(_ displayName: String) -> String {
    String(displayName.split(separator: " ").first ?? Substring(displayName))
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
        let person: PlayerProfile?
        let coachUserId: String?
        let credits: [PackagePurchase]
        let prices: [PagePrice]
    }

    var body: some View {
        Loaded(load: load) { data, reload in
            let provider = data.schedule.provider
            let isSelf = account?.providerId == provider.id
            if isSelf, let account {
                MeScreen(account: account, back: { navigator.pop() })
                    .onAppear { branchShown = .mine }
            } else {
                ProviderContent(provider: provider, data: data, slug: slug, invite: invite, account: account, reload: reload,
                                booking: $booking, payPack: $payPack, showingPhoto: $showingPhoto, textInvite: $textInvite, qrURL: $qrURL, busy: $busy, checkout: $checkout, outerDismiss: dismiss)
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

    private func load() async throws(APIError) -> Data {
        let schedule = try await session.api.run(.getCoachSchedule, SlugInput(slug: slug))
        let packages: [CreditPackage] = try await session.api.allPages(.listCoachPackages, SlugInput(slug: slug))
        let coaches: [MyCoach] = account == nil ? [] : try await session.api.allPages(.listMyCoaches, NoInput())
        var person: PlayerProfile?
        var coachUserId: String?
        var credits: [PackagePurchase] = []
        let head: CoachPageHead? = try? await session.api.run(.getCoach, SlugInput(slug: slug))
        if account != nil {
            let resolved = head?.userId ?? schedule.provider.userId
            if let resolved = resolved, !resolved.isEmpty {
                coachUserId = resolved
                person = try? await session.api.run(.getPerson, PlayerProfileInput(userId: resolved))
            }
            credits = (try? await session.api.allPages(.listCredits, NoInput())) ?? []
        }
        return Data(schedule: schedule, packages: packages, joined: coaches.contains { $0.providerId == schedule.provider.id }, person: person, coachUserId: coachUserId, credits: credits, prices: head?.prices ?? [])
    }
}

private struct ProviderContent: View {
    let provider: PublicSchedule.Provider
    let data: ProviderScreen.Data
    let slug: String
    let invite: String?
    let account: Account?
    let reload: @MainActor () async -> Void
    @Binding var booking: Bool
    @Binding var payPack: CreditPackage?
    @Binding var showingPhoto: Bool
    @Binding var textInvite: Bool
    @Binding var qrURL: String?
    @Binding var busy: Bool
    @Binding var checkout: HostedPage?
    let outerDismiss: DismissAction
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @Environment(Navigator.self) private var navigator
    @Environment(CapabilitiesStore.self) private var capabilities
    @Environment(\.dismiss) private var dismiss
    @Environment(\.visitorSignUp) private var visitorSignUp
    @State private var follow: DirectFollowState?

    init(provider: PublicSchedule.Provider, data: ProviderScreen.Data, slug: String, invite: String?, account: Account?, reload: @escaping @MainActor () async -> Void, booking: Binding<Bool>, payPack: Binding<CreditPackage?>, showingPhoto: Binding<Bool>, textInvite: Binding<Bool>, qrURL: Binding<String?>, busy: Binding<Bool>, checkout: Binding<HostedPage?>, outerDismiss: DismissAction) {
        self.provider = provider
        self.data = data
        self.slug = slug
        self.invite = invite
        self.account = account
        self.reload = reload
        _booking = booking
        _payPack = payPack
        _showingPhoto = showingPhoto
        _textInvite = textInvite
        _qrURL = qrURL
        _busy = busy
        _checkout = checkout
        self.outerDismiss = outerDismiss
        _follow = State(initialValue: data.person?.follow)
    }

    private var first: String { providerFirstName(provider.displayName) }
    private var pairBlocked: Bool { capabilities.enabled(.reportV3) && PairBlocked(data.schedule.blocked ?? provider.blocked).isBlocked }
    private var canBook: Bool { ProviderBookEntry.shows(isSelf: false, offersCoaching: provider.offersCoaching, offersHitting: provider.offersHitting) }
    private var pair: FollowPair { FollowPair(follow) }
    private var stateOnTop: Bool { pair == .following || pair == .connected }
    private var showsFollow: Bool { account != nil && data.coachUserId != nil }

    private var counts: PersonFollowCounts? {
        guard let base = data.person?.followCounts else { return nil }
        let was = data.person?.follow?.following == true ? 1 : 0
        let now = follow?.following == true ? 1 : 0
        return PersonFollowCounts(following: max(0, base.following + now - was), followers: max(0, base.followers + now - was))
    }

    private var chips: [String] {
        var out: [String] = []
        if let role = provider.roleLabel, !role.isEmpty { out.append(role) }
        else if provider.offersCoaching { out.append("Coach") }
        else if provider.offersHitting { out.append("Paid hitter") }
        if let level = VamoFormat.levelShortFirst(ratings: provider.ratings, tier: provider.tier) { out.append(level) }
        if let area = provider.homeArea, !area.isEmpty { out.append(area) }
        return out
    }

    private var prepaidLeft: Int {
        data.credits.filter { $0.isUsable && $0.providerName == provider.displayName }.reduce(0) { $0 + $1.creditsLeft }
    }

    private var openClasses: [(offeringId: String, title: String, session: SessionView)] {
        var seen: [String] = []
        var out: [(offeringId: String, title: String, session: SessionView)] = []
        for s in data.schedule.sessions.filter({ !$0.isCancelled && Labels.shared.presentedOfferingKind($0.kind) == "group" }).sorted(by: { $0.startsAt < $1.startsAt }) {
            guard !seen.contains(s.offeringId) else { continue }
            seen.append(s.offeringId)
            out.append((s.offeringId, s.title.isEmpty ? "Group class" : s.title, s))
        }
        return out
    }

    var body: some View {
        ScrollView {
            VStack(spacing: 0) {
                hero
                    // A back-navigation can show a pre-report snapshot (Loaded runs
                    // once): re-read while unblocked so a fresh byMe/byThem gates.
                    .onAppear { if !pairBlocked { Task { await reload() } } }
                VStack(alignment: .leading, spacing: 20) {
                    if pairBlocked { blockedCard }
                    courtsCard
                    offersCard
                    packsCard
                    credentialsCard
                    classesCard
                    Button { booking = true } label: {
                        HStack(spacing: 12) {
                            Text("Full calendar").font(.subheadline).foregroundStyle(EP.ink)
                                .frame(minHeight: 56, alignment: .leading)
                            Spacer(minLength: 8)
                            Image(systemName: "chevron.right").font(.footnote.weight(.semibold)).foregroundStyle(SagePaint.secondaryText).accessibilityHidden(true)
                        }
                        .padding(.horizontal, 16)
                    }
                    .buttonStyle(.plain)
                    .disabled(pairBlocked)
                    .opacity(pairBlocked ? 0.4 : 1)
                    .background(RoundedRectangle(cornerRadius: 16, style: .continuous).fill(Color.white))
                    .accessibilityIdentifier("provider.fullCalendar")
                }
                .padding(.horizontal, 16)
                .padding(.top, 20)
                .padding(.bottom, 32)
                .background(
                    UnevenRoundedRectangle(topLeadingRadius: 22, topTrailingRadius: 22)
                        .fill(MeProfileLook.sheetGray)
                        .ignoresSafeArea(edges: .bottom)
                )
            }
        }
        .background(LinearGradient(colors: [MeProfileLook.topGreen, MeProfileLook.bottomGreen], startPoint: .top, endPoint: .bottom).ignoresSafeArea())
        .toolbar(.hidden, for: .navigationBar)
        .safeAreaInset(edge: .top, spacing: 0) { topBar }
        .epSwipeBack()
        .refreshable { await reload() }
        .onAppear { restorePack() }
        .checkoutSession($checkout) { _ in Task { await reload() } }
        .sheet(isPresented: $textInvite) { TextInviteSheet() }
        .navigationDestination(isPresented: Binding { qrURL != nil } set: { if !$0 { qrURL = nil } }) {
            if let qrURL { ShareQRScreen(url: qrURL, title: "Share").sagePush() }
        }
        .sheet(item: $payPack) { pack in
            PackPaySheet(pack: pack, coachFirst: first, zone: data.schedule.sessions.filter { !$0.isCancelled }.sorted(by: { $0.startsAt < $1.startsAt }).first?.timezone, paid: { await reload() }, checkout: { checkout = HostedPage(url: $0) })
        }
        .navigationDestination(isPresented: $booking) {
            AvailabilityBookScreen(slug: provider.slug, role: ProviderBookEntry.role(offersCoaching: provider.offersCoaching, offersHitting: provider.offersHitting))
                .sagePush()
        }
    }

    private func restorePack() {
        guard account != nil else { return }
        guard let resume = navigator.takeResume(where: { if case .provider(let id, _) = $0 { id == slug } else { false } }) else { return }
        guard let id = resume.packId, let pack = data.packages.first(where: { $0.id == id }) else {
            navigator.resume = resume
            return
        }
        payPack = pack
    }

    private var topBar: some View {
        PersonBar(dismiss: outerDismiss, backId: "provider.back") {
            if stateOnTop, let userId = data.coachUserId {
                PairFollowButton(follow: $follow, userId: userId, name: provider.displayName, blocked: PairBlocked(provider.blocked).isBlocked, onGreen: true, compact: true, identifier: "provider.followState")
            }
            shareMenu
        }
    }

    private var hero: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 14) {
                Button { showingPhoto = true } label: {
                    Avatar(name: provider.displayName, photoUrl: provider.avatarUrl, size: 84, light: true)
                }
                .accessibilityIdentifier("provider.photo")
                .accessibilityLabel("\(first)’s photo")
                .sheet(isPresented: $showingPhoto) {
                    VStack(spacing: 12) {
                        Avatar(name: provider.displayName, photoUrl: provider.avatarUrl, size: 220, fill: Color(hex: 0xF1F3F4))
                        Text("Only \(first) can change this photo.").font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                        Button { showingPhoto = false } label: {
                            Text("Close")
                                .font(.subheadline.weight(.semibold))
                                .foregroundStyle(EP.ink)
                                .frame(maxWidth: .infinity, minHeight: 48)
                        }
                            .buttonStyle(.plain)
                            .accessibilityIdentifier("provider.photo.close")
                    }
                    .padding(.horizontal, 16)
                    .padding(.vertical, 24)
                    .presentationDetents([.medium])
                }
                VStack(alignment: .leading, spacing: 2) {
                    Text(provider.displayName).font(.system(size: 24, weight: .semibold)).foregroundStyle(Color.white)
                        .accessibilityIdentifier("provider.name")
                    if let username = provider.username, !username.isEmpty {
                        Text("@\(username)").font(.subheadline).foregroundStyle(Color.white.opacity(0.85))
                            .accessibilityIdentifier("provider.handle")
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            .accessibilityElement(children: .combine)
            .accessibilityIdentifier("provider.profile")
            if let counts { FollowCountsLine(counts: counts) }
            if let about = AboutMe.shown(provider.aboutMe) ?? AboutMe.shown(provider.bio) {
                Text(about).font(.subheadline).foregroundStyle(Color.white.opacity(0.9))
                    .accessibilityIdentifier("provider.aboutMe")
            }
            PersonChips(chips: chips)
            buttonRow
            joinRow
        }
        .padding(.horizontal, 16)
        .padding(.top, 8)
        .padding(.bottom, 20)
    }

    private var shareMenu: some View {
        Menu {
            let shareUrl = session.api.baseURL.appending(path: "p/\(provider.slug)")
            Button("Copy link") {
                UIPasteboard.general.string = shareUrl.absoluteString
                toasts.success("Link copied.")
            }
            .accessibilityIdentifier("provider.share.copy")
            Button("Text invite") { textInvite = true }
                .accessibilityIdentifier("provider.share.textInvite")
            Button("QR code") { qrURL = shareUrl.absoluteString }
                .accessibilityIdentifier("provider.share.qr")
        } label: {
            Image(systemName: "ellipsis")
                .font(.system(size: 17, weight: .semibold))
                .foregroundStyle(Color.white)
                .frame(width: 42, height: 42)
                .accessibilityHidden(true)
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Share")
        .accessibilityIdentifier("provider.share")
    }

    private var buttonRow: some View {
        HStack(spacing: 12) {
            if canBook {
                Button { booking = true } label: {
                    Text(ProviderBookEntry.label)
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(EP.ink)
                        .frame(maxWidth: .infinity, minHeight: 44)
                        .background(Color.white, in: Capsule())
                }
                .buttonStyle(.plain)
                .disabled(pairBlocked)
                .opacity(pairBlocked ? 0.4 : 1)
                .accessibilityIdentifier("provider.book")
            }
            if showsFollow, let userId = data.coachUserId, !stateOnTop {
                PairFollowButton(follow: $follow, userId: userId, name: provider.displayName, blocked: PairBlocked(provider.blocked).isBlocked, onGreen: true, identifier: "provider.follow")
            }
            if account != nil {
                Button { Task { await message(provider.id) } } label: {
                    Text("Message")
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(Color.white)
                        .frame(maxWidth: .infinity, minHeight: 44)
                        .background(Color.white.opacity(0.15), in: Capsule())
                }
                .buttonStyle(.plain)
                .disabled(busy || pairBlocked)
                .opacity(pairBlocked ? 0.4 : 1)
                .accessibilityIdentifier("provider.message")
            }
        }
    }

    private var joinRow: some View {
        Group {
            if account == nil, invite != nil, let visitorSignUp {
                Button(joinLabel(provider)) { visitorSignUp.start(Resume(link: .provider(slug: slug, invite: invite))) }
                    .buttonStyle(EPProminent())
                    .accessibilityIdentifier("provider.join")
            } else if account != nil, !data.joined, invite != nil {
                Button(joinLabel(provider)) { Task { await join(provider.displayName, reload: reload) } }
                    .buttonStyle(EPProminent()).disabled(busy)
                    .accessibilityIdentifier("provider.join")
            }
        }
    }

    private var blockedCard: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(PairBlocked(data.schedule.blocked ?? provider.blocked) == .byMe ? "You can’t book, invite or message \(provider.displayName). To undo this, unblock them in chat Settings." : "You can’t book or message \(provider.displayName).")
                .font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                .frame(maxWidth: .infinity, alignment: .leading)
                .accessibilityIdentifier("provider.blockedNote")
            if PairBlocked(data.schedule.blocked ?? provider.blocked) == .byMe {
                Button { Task {
                    if let tid = await threadIdFor(provider) { await unblockProvider(provider, threadId: tid, reload: reload) }
                } } label: {
                    Text("Unblock \(first)").font(.subheadline.weight(.semibold))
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
        .padding(12)
        .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(Color.white))
    }

    private func cardTitle(_ title: String) -> some View {
        Text(title)
            .font(.system(size: 17, weight: .semibold))
            .foregroundStyle(EP.ink)
            .accessibilityAddTraits(.isHeader)
    }

    @ViewBuilder
    private var courtsCard: some View {
        if let courts = data.schedule.courts, !courts.isEmpty {
            VStack(alignment: .leading, spacing: 8) {
                cardTitle("Where \(first) teaches")
                VStack(spacing: 0) {
                    ForEach(Array(courts.enumerated()), id: \.element.id) { index, court in
                        if index > 0 { EPCardDivider().padding(.horizontal, 16) }
                        Button { booking = true } label: {
                            HStack(spacing: 12) {
                                ZStack {
                                    Circle().fill(Color(.systemGray5)).frame(width: 36, height: 36)
                                    Image(systemName: "mappin").font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                                        .accessibilityHidden(true)
                                }
                                Text(court.name).font(.subheadline).foregroundStyle(EP.ink)
                                    .frame(minHeight: 56, alignment: .leading)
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
                .padding(.horizontal, 14)
                .background(RoundedRectangle(cornerRadius: 16, style: .continuous).fill(Color.white))
            }
        }
    }

    @ViewBuilder
    private var offersCard: some View {
        if !data.prices.isEmpty {
            VStack(alignment: .leading, spacing: 8) {
                cardTitle("What \(first) offers")
                VStack(spacing: 0) {
                    ForEach(Array(data.prices.enumerated()), id: \.element.label) { index, price in
                        let kind = OfferRates.kind(label: price.label)
                        if index > 0 { EPCardDivider().padding(.horizontal, 16) }
                        Button { booking = true } label: {
                            HStack(spacing: 12) {
                                ZStack {
                                    Circle().fill(offerColor(kind).opacity(0.15)).frame(width: 36, height: 36)
                                    Image(systemName: offerIcon(kind)).font(.system(size: kind == "group" ? 18 : 15)).foregroundStyle(offerColor(kind))
                                        .accessibilityHidden(true)
                                }
                                Text(OfferRates.title(label: price.label, minutes: price.durationMinutes)).font(.subheadline).foregroundStyle(EP.ink)
                                    .frame(minHeight: 56, alignment: .leading)
                                Spacer(minLength: 8)
                                Text(OfferRates.price(price)).font(.subheadline).foregroundStyle(EP.readable)
                                Image(systemName: "chevron.right").font(.footnote.weight(.semibold)).foregroundStyle(SagePaint.secondaryText).accessibilityHidden(true)
                            }
                        }
                        .buttonStyle(.plain)
                        .disabled(pairBlocked)
                        .opacity(pairBlocked ? 0.4 : 1)
                        .accessibilityIdentifier("provider.offer.\(price.label)")
                    }
                }
                .padding(.horizontal, 14)
                .background(RoundedRectangle(cornerRadius: 16, style: .continuous).fill(Color.white))
                Text(cancelLine(provider)).font(.caption).foregroundStyle(SagePaint.secondaryText)
                    .accessibilityIdentifier("provider.cancelRule")
            }
        }
    }

    @ViewBuilder
    private var packsCard: some View {
        if !data.packages.isEmpty {
            VStack(alignment: .leading, spacing: 8) {
                cardTitle("Lesson packs")
                if prepaidLeft > 0 {
                    Text("\(prepaidLeft) prepaid lessons left with \(first).")
                        .font(.subheadline).foregroundStyle(EP.ink)
                        .accessibilityIdentifier("provider.prepaidLeft")
                }
                VStack(spacing: 0) {
                    ForEach(Array(data.packages.enumerated()), id: \.element.id) { index, pack in
                        if index > 0 { EPCardDivider().padding(.horizontal, 16) }
                        packRow(pack, pairBlocked: pairBlocked || (capabilities.enabled(.reportV3) && PairBlocked(pack.blocked).isBlocked), coach: provider.displayName)
                    }
                }
                .padding(.horizontal, 14)
                .background(RoundedRectangle(cornerRadius: 16, style: .continuous).fill(Color.white))
            }
        }
    }

    @ViewBuilder
    private var credentialsCard: some View {
        if let certifications = provider.certifications, !certifications.isEmpty {
            VStack(alignment: .leading, spacing: 8) {
                cardTitle("Credentials")
                VStack(spacing: 0) {
                    ForEach(Array(certifications.enumerated()), id: \.offset) { index, cert in
                        if index > 0 { EPCardDivider().padding(.horizontal, 16) }
                        HStack(spacing: 12) {
                            ZStack {
                                Circle().fill(EP.green.opacity(0.15)).frame(width: 36, height: 36)
                                Image(systemName: "checkmark.seal.fill").font(.subheadline).foregroundStyle(EP.green)
                                    .accessibilityHidden(true)
                            }
                            Text(cert.label).font(.subheadline).foregroundStyle(EP.ink)
                                .frame(minHeight: 56, alignment: .leading)
                            Spacer(minLength: 8)
                            if let proof = cert.proofUrl, let url = URL(string: proof) {
                                Link("Proof", destination: url).font(.subheadline.weight(.medium)).foregroundStyle(EP.green)
                                    .frame(minHeight: 44)
                                    .accessibilityIdentifier("provider.proof")
                            }
                        }
                        .accessibilityIdentifier("provider.certification")
                    }
                }
                .padding(.horizontal, 14)
                .background(RoundedRectangle(cornerRadius: 16, style: .continuous).fill(Color.white))
                if provider.safetyVerified {
                    Text("Safety check completed").font(.caption).foregroundStyle(SagePaint.secondaryText)
                        .accessibilityIdentifier("provider.safetyCheck")
                }
            }
        }
    }

    @ViewBuilder
    private var classesCard: some View {
        if !openClasses.isEmpty {
            VStack(alignment: .leading, spacing: 8) {
                cardTitle("Open classes")
                VStack(spacing: 0) {
                    ForEach(Array(openClasses.enumerated()), id: \.element.offeringId) { index, row in
                        if index > 0 { EPCardDivider().padding(.horizontal, 16) }
                        Button { navigator.open(.session(id: row.session.id), isProvider: session.account?.isProvider ?? false) } label: {
                            HStack(spacing: 12) {
                                ZStack {
                                    Circle().fill(offerColor("group").opacity(0.15)).frame(width: 36, height: 36)
                                    Image(systemName: "person.2").font(.system(size: 18)).foregroundStyle(offerColor("group"))
                                        .accessibilityHidden(true)
                                }
                                VStack(alignment: .leading, spacing: 1) {
                                    Text(row.title).font(.subheadline).foregroundStyle(EP.ink)
                                    Text("\(classSchedule(row.session)) · \(classStatus(row.session))").font(.caption).foregroundStyle(SagePaint.secondaryText)
                                }
                                .frame(minHeight: 56, alignment: .leading)
                                Spacer(minLength: 8)
                                Text("\(VamoFormat.money(row.session.priceCents)) per player").font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                                Image(systemName: "chevron.right").font(.footnote.weight(.semibold)).foregroundStyle(SagePaint.secondaryText).accessibilityHidden(true)
                            }
                        }
                        .buttonStyle(.plain)
                        .disabled(pairBlocked)
                        .opacity(pairBlocked ? 0.4 : 1)
                        .accessibilityIdentifier("provider.openClass.\(row.offeringId)")
                    }
                }
                .padding(.horizontal, 14)
                .background(RoundedRectangle(cornerRadius: 16, style: .continuous).fill(Color.white))
            }
        }
    }

    private func offerColor(_ kind: String) -> Color {
        KindStyle.typeColor(kind) ?? EP.green
    }

    private func offerIcon(_ kind: String) -> String {
        switch kind {
        case "lesson": return "person"
        case "group": return "person.2"
        default: return "figure.tennis"
        }
    }

    private func cancelLine(_ provider: PublicSchedule.Provider) -> String {
        provider.cancelWindowHours == 0 ? "Free cancellation any time before start" : "Free cancellation up to \(provider.cancelWindowHours) hours before"
    }

    private func classStatus(_ session: SessionView) -> String {
        if session.mine == "offered", let opened = SeriesWords.legacy(mine: session.mine, child: session.mineChild?.child?.firstName) { return opened }
        if session.mine == "booked" {
            if let name = session.mineChild?.child?.firstName.trimmingCharacters(in: .whitespacesAndNewlines), !name.isEmpty {
                return "\(name) is in"
            }
            return "You’re booked"
        }
        if session.mine == "waitlisted" { return "On the waitlist" }
        let left = max(0, session.capacity - session.seatsTaken)
        if left == 0 { return "Full" }
        return left == 1 ? "1 spot left" : "\(left) spots left"
    }

    private func classSchedule(_ session: SessionView) -> String {
        let zone = TimeZone(identifier: session.timezone)
        let weekday = DateFormatter()
        weekday.locale = Locale(identifier: "en_US_POSIX")
        weekday.dateFormat = "EEEE"
        weekday.timeZone = zone
        let clock = DateFormatter()
        clock.locale = Locale(identifier: "en_US_POSIX")
        clock.dateFormat = "h:mm"
        clock.timeZone = zone
        let meridiem = DateFormatter()
        meridiem.locale = Locale(identifier: "en_US_POSIX")
        meridiem.dateFormat = "a"
        meridiem.timeZone = zone
        meridiem.amSymbol = "AM"
        meridiem.pmSymbol = "PM"
        let day = weekday.string(from: session.startsAt) + "s"
        let start = clock.string(from: session.startsAt).replacingOccurrences(of: ":00", with: "")
        let end = clock.string(from: session.endsAt).replacingOccurrences(of: ":00", with: "") + " " + meridiem.string(from: session.endsAt)
        return "\(day) \(start)–\(end)"
    }

    private func packRow(_ pack: CreditPackage, pairBlocked: Bool = false, coach: String = "") -> some View {
        HStack(alignment: .center, spacing: 8) {
            VStack(alignment: .leading, spacing: 2) {
                Text(pack.name).fontWeight(.medium)
                Text("\(PackText.publicSummary(pack)) · \(PackText.publicTerms(pack))")
                    .font(.caption).foregroundStyle(SagePaint.secondaryText)
                Text(VamoFormat.money(pack.priceCents)).font(.subheadline).foregroundStyle(EP.ink)
            }
            Spacer(minLength: 8)
            Button {
                if pairBlocked { toasts.warn(PackPay.bookingRefusal(APIError(code: "forbidden", message: "", status: 403), coach: coach), seconds: 6); return }
                if account == nil, let visitorSignUp { visitorSignUp.start(Resume(link: .provider(slug: slug, invite: invite), packId: pack.id)); return }
                payPack = pack
            } label: {
                Text("Buy")
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(EP.green)
                    .frame(minWidth: 64, minHeight: 44)
                    .padding(.horizontal, 12)
                    .background(Capsule().stroke(EP.green, lineWidth: 1))
            }
            .buttonStyle(.plain)
            .disabled(busy)
            .opacity(pairBlocked ? 0.4 : 1)
            .accessibilityIdentifier("packs.buy.\(pack.id)")
        }
        .font(.subheadline)
        .padding(.vertical, 12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityIdentifier("packs.public.\(pack.id)")
    }

    private func joinLabel(_ provider: PublicSchedule.Provider) -> String {
        let first = String(provider.displayName.split(separator: " ").first ?? Substring(provider.displayName))
        return Labels.shared.myCoaches("join", ["coach": first], fallback: "Join \(first)")
    }

    private func join(_ name: String, reload: @escaping @MainActor () async -> Void) async {
        let first = String(name.split(separator: " ").first ?? Substring(name))
        busy = true
        defer { busy = false }
        if await perform(session, toasts, resolveError: { PackPay.bookingRefusal($0) }, { () async throws(APIError) in try await session.api.run(.joinCoach, JoinInput(code: invite ?? "")) }) != nil {
            toasts.success(Labels.shared.myCoaches("joined", ["coach": first], fallback: "Joined"))
            await reload()
        }
    }

    private func threadIdFor(_ provider: PublicSchedule.Provider) async -> String? {
        guard let threads: [MessageThread] = await perform(session, toasts, refresh: false, { () async throws(APIError) in try await session.api.allPages(Operation.listThreads, NoInput()) }) else { return nil }
        return threads.first(where: { $0.providerId == provider.id })?.id
    }

    private func unblockProvider(_ provider: PublicSchedule.Provider, threadId: String, reload: @escaping @MainActor () async -> Void) async {
        busy = true
        defer { busy = false }
        guard await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.unblockThread, ThreadIdInput(threadId: threadId)) }) != nil else { return }
        toasts.success("Unblocked.")
        await reload()
    }

    private func message(_ providerId: String) async {
        busy = true
        defer { busy = false }
        if let started = await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.startThread, StartThreadInput(providerId: providerId)) }) {
            navigator.open(.conversation(id: started.threadId), isProvider: account?.isProvider ?? false)
        }
    }
}
