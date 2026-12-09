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
    @Environment(\.visitorSignUp) private var visitorSignUp
    @State private var checkout: HostedPage?
    @State private var busy = false
    @State private var booking = false

    struct Data: Sendable {
        let schedule: PublicSchedule
        let packages: [CreditPackage]
        let joined: Bool
    }

    var body: some View {
        Loaded(load: load) { data, reload in
            let provider = data.schedule.provider
            let isSelf = account?.providerId == provider.id
            let packs = data.packages.filter { $0.durationMinutes != nil && $0.kinds == ["private"] }
            List {
                Section { header(provider, joined: data.joined || isSelf, isSelf: isSelf, reload: reload) }
                if !packs.isEmpty && provider.acceptsPayments {
                    Section(header: SageHeader("Packages")) {
                        ForEach(packs) { pack in
                            if let minutes = pack.durationMinutes { packageRow(pack, durationMinutes: minutes) }
                        }
                    }
                }
                if let events = data.schedule.events, !events.isEmpty {
                    Section(header: SageHeader("Camps and tournaments")) {
                        ForEach(events) { event in NavigationLink(value: AppLink.event(id: event.id)) { EventRow(event: event) } }
                    }
                }
                let inline = ProviderBookEntry.inlineSessions(data.schedule.sessions)
                if inline.isEmpty && !ProviderBookEntry.shows(isSelf: isSelf, offersCoaching: provider.offersCoaching, offersHitting: provider.offersHitting) {
                    Section(header: SageHeader("Book a lesson")) {
                        ContentUnavailableView("No open lessons right now", systemImage: "calendar", description: Text("Check back soon, or message the coach after signing in."))
                    }
                }
                ForEach(VamoFormat.groupByDay(inline), id: \.day) { group in
                    Section(header: SageHeader(group.day)) {
                        ForEach(group.sessions) { s in NavigationLink(value: AppLink.session(id: s.id)) { SessionRow(session: s, guardianBooked: s.guardianPillText) }.accessibilityIdentifier("session.row.\(s.id)") }
                    }
                }
            }
            .refreshable { await reload() }
            .checkoutSession($checkout) { _ in Task { await reload() } }
            .navigationDestination(isPresented: $booking) {
                AvailabilityBookScreen(slug: provider.slug, role: ProviderBookEntry.role(offersCoaching: provider.offersCoaching, offersHitting: provider.offersHitting))
                    .sagePush()
            }
            .navigationTitle(provider.displayName)
            .toolbar {
                if isSelf {
                    ToolbarItem(placement: .topBarTrailing) {
                        NavigationLink(value: AppLink.publicEdit) { Text("Edit").frame(minWidth: 44, minHeight: 44) }
                            .accessibilityIdentifier("public.edit")
                    }
                }
            }
        }
        .navigationBarTitleDisplayMode(.inline)
    }

    @ViewBuilder
    private func header(_ provider: PublicSchedule.Provider, joined: Bool, isSelf: Bool, reload: @escaping @MainActor () async -> Void) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 14) {
                Avatar(name: provider.displayName, photoUrl: provider.avatarUrl, size: 64)
                    .accessibilityIdentifier("provider.photo")
                Text(provider.displayName).font(.title2.bold())
            }
            Text(([provider.offersCoaching ? "Tennis coach" : nil, provider.offersHitting ? "Hitting partner" : nil].compactMap { $0 }.joined(separator: " · "))
                 + (provider.homeArea.map { " · \($0)" } ?? ""))
                .font(.subheadline).foregroundStyle(SagePaint.secondaryText)
            if ProviderBookEntry.shows(isSelf: isSelf, offersCoaching: provider.offersCoaching, offersHitting: provider.offersHitting) {
                Button { booking = true } label: { Text(ProviderBookEntry.label).frame(maxWidth: .infinity, minHeight: 44) }
                    .buttonStyle(EPButtonStyle(role: .primary))
                    .accessibilityIdentifier("provider.book")
            }
            if !isSelf && account != nil && joined {
                Button { Task { await message(provider.id) } } label: { Text(providerMessageLabel(provider.displayName)).frame(maxWidth: .infinity, minHeight: 44) }
                    .buttonStyle(EPButtonStyle(role: .secondary))
                    .disabled(busy)
                    .accessibilityIdentifier("provider.message")
            }
            if let headline = provider.headline { Text(headline) }
            if provider.offersHitting, let level = VamoFormat.levelSummary(ratings: provider.ratings, tier: provider.tier) {
                Text("Plays \(level)").font(.subheadline).foregroundStyle(SagePaint.secondaryText)
            }
            if provider.safetyVerified {
                Label("Safety check completed", systemImage: "checkmark.shield").font(.subheadline).foregroundStyle(SagePaint.positive)
            }
            if let about = AboutMe.shown(provider.aboutMe) { Text(about).font(.subheadline).accessibilityIdentifier("provider.aboutMe") }
            if let bio = provider.bio { Text(bio).font(.subheadline) }
            if let certifications = provider.certifications, !certifications.isEmpty {
                PublicCertificationsList(certifications: certifications)
            }
            HStack {
                if let rate = provider.ratePrivateCents { chip("Private \(VamoFormat.money(rate))") }
                if let rate = provider.rateHittingCents { chip("Hitting \(VamoFormat.money(rate))") }
            }
            Text(VamoFormat.policyLabel(windowHours: provider.cancelWindowHours, lateFeePct: provider.lateCancelFeePct, noShowPct: provider.noShowFeePct))
                .font(.caption).foregroundStyle(SagePaint.secondaryText)
            HStack(spacing: 10) {
                ShareLink(item: session.api.baseURL.appending(path: "p/\(provider.slug)")) { Image(systemName: "square.and.arrow.up").tapTarget(alignment: .center) }
                    .accessibilityLabel("Share")
                if !isSelf && account == nil, invite != nil, let visitorSignUp {
                    Button(joinLabel(provider)) { visitorSignUp.start(Resume(link: .provider(slug: slug, invite: invite))) }
                        .buttonStyle(.borderedProminent)
                        .accessibilityIdentifier("provider.join")
                } else if !isSelf && account != nil {
                    if !joined, invite != nil {
                        Button(joinLabel(provider)) { Task { await join(provider.displayName, reload: reload) } }
                            .buttonStyle(.borderedProminent).disabled(busy)
                            .accessibilityIdentifier("provider.join")
                    }
                }
            }
            .buttonStyle(.bordered)
            .controlSize(.small)
        }
        .padding(.vertical, 4)
    }

    private func joinLabel(_ provider: PublicSchedule.Provider) -> String {
        let first = String(provider.displayName.split(separator: " ").first ?? Substring(provider.displayName))
        return Labels.shared.myCoaches("join", ["coach": first], fallback: "Join \(first)")
    }

    private func chip(_ text: String) -> some View {
        Text(text).font(.subheadline).padding(.horizontal, 10).padding(.vertical, 4).background(SagePaint.fill, in: RoundedRectangle(cornerRadius: 8))
    }

    private func packageRow(_ package: CreditPackage, durationMinutes: Int) -> some View {
        HStack {
            VStack(alignment: .leading, spacing: 2) {
                Text(package.name).fontWeight(.medium)
                Text("\(package.credits) lessons · \(durationMinutes) min each"
                     + (package.validDays.map { " · use within \($0) days" } ?? ""))
                    .font(.caption).foregroundStyle(SagePaint.secondaryText)
                Text("\(VamoFormat.money(package.priceCents)) \(Labels.shared.feeLine(package.processingFeeCents))")
                    .font(.caption).foregroundStyle(SagePaint.secondaryText)
            }
            Spacer()
            Button("Buy \(VamoFormat.money(package.priceCents))") {
                if account == nil, let visitorSignUp { visitorSignUp.start(Resume(link: .provider(slug: slug, invite: invite))); return }
                Task {
                    busy = true
                    defer { busy = false }
                    if let link = await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.packagesBuy, PackageIdInput(packageId: package.id)) }) {
                        checkout = HostedPage(url: link.checkoutUrl)
                    }
                }
            }
            .buttonStyle(.borderedProminent).controlSize(.small).disabled(busy)
        }
    }

    private func join(_ name: String, reload: @escaping @MainActor () async -> Void) async {
        let first = String(name.split(separator: " ").first ?? Substring(name))
        busy = true
        defer { busy = false }
        if await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.clientsJoin, JoinInput(code: invite ?? "")) }) != nil {
            toasts.success(Labels.shared.myCoaches("joined", ["coach": first], fallback: "Joined"))
            await reload()
        }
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
