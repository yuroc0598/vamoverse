import SwiftUI
import VamoKit

struct SessionScreen: View {
    let sessionId: String
    @Environment(SessionStore.self) private var session

    var body: some View {
        Loaded(load: { () async throws(APIError) in try await session.api.run(.sessionsView, SessionIdInput(sessionId: sessionId)) }) { page, reload in
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    Card {
                        HStack(alignment: .top) {
                            VStack(alignment: .leading, spacing: 4) {
                                NavigationLink(value: AppLink.provider(slug: page.session.providerSlug)) { Text(page.session.providerName).font(.subheadline) }
                                Text(page.session.title).font(.title2.bold())
                            }
                            Spacer()
                            ShareLink(item: session.api.baseURL.appending(path: "s/\(page.session.id)")) { Image(systemName: "square.and.arrow.up") }
                                .accessibilityLabel("Share")
                        }
                        if page.session.isCancelled {
                            StatusBadge(text: "Cancelled" + (page.session.cancelReason.map { ": \($0)" } ?? ""), variant: "error")
                        }
                        SessionDetails(session: page.session)
                    }
                    if page.isOwner {
                        NavigationLink(value: AppLink.manageSession(id: page.session.id)) { linkCard("Manage this \(Labels.shared.offeringNoun(page.session.kind))") }
                    } else if let active = page.activeBooking {
                        NavigationLink(value: AppLink.booking(id: active.id, token: nil)) {
                            linkCard("You have a booking here (\(active.status)). View or change it →")
                        }
                        .accessibilityIdentifier("session.existingBooking")
                    } else if page.bookable {
                        BookPanel(page: page, reload: reload)
                    } else if let busy = page.busyText {
                        Text(busy).font(.subheadline).foregroundStyle(.secondary).frame(maxWidth: .infinity).accessibilityIdentifier("session.busy")
                    } else {
                        Text("This \(Labels.shared.offeringNoun(page.session.kind)) is no longer open for booking.").font(.subheadline).foregroundStyle(.secondary).frame(maxWidth: .infinity)
                    }
                }
                .padding()
            }
            .background(Color(.systemGroupedBackground).ignoresSafeArea())
            .refreshable { await reload() }
        }
        .navigationBarTitleDisplayMode(.inline)
    }

    private func linkCard(_ text: String) -> some View {
        Card { Text(text).fontWeight(.medium).frame(maxWidth: .infinity) }
    }
}

private struct BookPanel: View {
    let page: SessionPage
    let reload: @MainActor () async -> Void
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @Environment(Navigator.self) private var navigator
    @Environment(\.visitorSignUp) private var visitorSignUp
    @State private var playerIds: [String] = []
    @State private var prepaid = true
    @State private var pending = false
    @State private var checkout: HostedPage?
    @State private var afterCheckout: AppLink?
    @State private var addingLevel: Player?
    @State private var method: PayMethod?
    @State private var quote: OrderQuote?
    @State private var requestId = UUID().uuidString
    @State private var started = false

    private var visitor: Bool { session.account == nil }
    private var full: Bool { page.session.isFull }
    private var payOptions: [PayOption] { page.session.payOptions ?? [] }
    private var prepaidAvailable: Bool {
        let eligibility = selected.first?.eligibility
        return PrepaidLesson.available(credits: page.credits, playerCount: playerIds.count, full: full,
                                       eligible: eligibility?.eligible == true && eligibility?.needsApproval != true)
    }
    private var creditPays: Bool { PrepaidLesson.pays(available: prepaidAvailable, chosen: prepaid) }
    private var chosen: PayOption? { payOptions.count == 1 ? payOptions[0] : payOptions.first { $0.method == method } }
    private var needsChoice: Bool { !creditPays && payOptions.count > 1 && chosen == nil }
    private var selected: [Player] { page.family.filter { playerIds.contains($0.id) } }
    private var quoteInput: OrderQuoteInput {
        OrderQuoteInput(sessionId: page.session.id, playerIds: visitor ? nil : playerIds, method: creditPays ? nil : chosen?.method)
    }

    private var label: String {
        if !visitor && playerIds.isEmpty { return Labels.shared.payCopy("pickWho", fallback: "Pick who’s playing") }
        if full { return "Join the waitlist" }
        if creditPays { return "Book" }
        if chosen?.method == "card" { return chosen?.cardTiming == "at_booking" ? "Book and pay" : "Book (pay after)" }
        return "Book"
    }

    var body: some View {
        Card {
            Text(full ? "This \(Labels.shared.offeringNoun(page.session.kind)) is full" : "Book your spot").font(.headline)
            if full {
                Text("Join the waitlist. If a spot opens we’ll text and email you right away; nothing is charged until then.")
                    .font(.subheadline).foregroundStyle(.secondary)
            }
            if page.family.count > 1 {
                Text("Who’s playing?").font(.subheadline.weight(.medium))
                ForEach(page.family) { player in playerRow(player) }
            }
            if !visitor && (page.family.count > 1 || page.session.audience != "adults") {
                HStack {
                    Text("Adding a child?").font(.subheadline).foregroundStyle(.secondary)
                    Button("Add them in Family") {
                        navigator.resume = Resume(link: .session(id: page.session.id), playerIds: playerIds, method: method, backAfterAddingChild: true)
                        navigator.open(.family(welcome: false), isProvider: session.account?.isProvider ?? false)
                    }
                    .font(.subheadline).buttonStyle(.borderless)
                    .accessibilityIdentifier("book.addChild")
                }
            }
            ForEach(selected) { player in
                if player.needsRatingOrTier == true {
                    Text(Labels.shared.levelGate("addForPlayer", ["name": player.displayName])).font(.subheadline)
                    Button("Add it") { addingLevel = player }.buttonStyle(.bordered).accessibilityIdentifier("book.addLevel")
                } else if let message = player.eligibility?.message {
                    Text(message).font(.subheadline).foregroundStyle(.secondary)
                }
            }
            if prepaidAvailable || (!creditPays && payOptions.count > 1) {
                Text("How I’ll pay").font(.subheadline.weight(.medium))
                if prepaidAvailable {
                    PrepaidOptionRow(left: page.credits, selected: creditPays) { prepaid = true }
                }
                if !payOptions.isEmpty && (payOptions.count > 1 || prepaidAvailable) {
                    PayOptionPicker(options: payOptions, selection: Binding { creditPays ? "" : (chosen?.method ?? "") } set: { picked in
                        method = picked
                        prepaid = false
                    }, showsFee: false)
                }
            }
            if !creditPays && !full { QuoteLines(quote: quote) }
            if visitor, let note = page.signedOutNote {
                Text(note).font(.caption).foregroundStyle(.secondary).accessibilityIdentifier("book.signedOutNote")
            }
            Button(action: book) {
                Text(pending ? "Booking…" : label).frame(maxWidth: .infinity)
            }
            .buttonStyle(.borderedProminent)
            .controlSize(.large)
            .disabled(pending || (!visitor && (needsChoice || playerIds.isEmpty || selected.contains { $0.eligibility?.eligible == false })))
            .accessibilityIdentifier("book.submit")
        }
        .onAppear { start(); resumeAfterAddingChild() }
        .onChange(of: page.family.map(\.id)) { _, _ in resumeAfterAddingChild() }
        .task(id: quoteInput) {
            guard !full, visitor || !playerIds.isEmpty else { quote = nil; return }
            quote = try? await session.api.run(.ordersQuote, quoteInput)
        }
        .sheet(item: $addingLevel) { player in
            NavigationStack {
                Form { PlayerProfileForm(player: player, showName: false) { addingLevel = nil; await reload() } }
                    .navigationTitle(player.displayName)
                    .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Cancel") { addingLevel = nil } } }
            }
        }
        .bookingCheckout($checkout) { outcome in
            let link = afterCheckout
            afterCheckout = nil
            guard !outcome.isIgnored else { return }
            if let link { navigator.open(link, isProvider: session.account?.isProvider ?? false) }
            Task { await reload() }
        }
    }

    private func playerRow(_ player: Player) -> some View {
        let on = playerIds.contains(player.id)
        return Button {
            if on { playerIds.removeAll { $0 == player.id } } else { playerIds.append(player.id) }
        } label: {
            HStack {
                Image(systemName: on ? "checkmark.circle.fill" : "circle").foregroundStyle(on ? Color.accentColor : Color.secondary)
                Text(player.isJunior ? player.displayName : "\(player.displayName) (me)").foregroundStyle(.primary)
                Spacer()
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(on ? .isSelected : [])
        .accessibilityIdentifier("book.player.\(player.displayName)")
    }

    private func resumeAfterAddingChild() {
        guard let resume = navigator.resume, !resume.backAfterAddingChild, case .session(let id) = resume.link, id == page.session.id else { return }
        let known = Set(page.family.map(\.id))
        guard !resume.playerIds.isEmpty, resume.playerIds.allSatisfy(known.contains) else { return }
        navigator.resume = nil
        playerIds = resume.playerIds
        if let chosen = resume.method { method = chosen }
    }

    private func start() {
        guard !started else { return }
        started = true
        let sessionId = page.session.id
        let resume = navigator.takeResume { if case .session(let id) = $0 { id == sessionId } else { false } }
        if let method = resume?.method { self.method = method }
        let ids = page.family.map(\.id)
        let wanted = (resume?.playerIds ?? []).filter(ids.contains)
        playerIds = !wanted.isEmpty ? wanted : page.family.count == 1 ? [page.family[0].id] : []
    }

    private func book() {
        if visitor {
            visitorSignUp?.start(Resume(link: .session(id: page.session.id), method: chosen?.method))
            return
        }
        pending = true
        let captured = checkoutScope(session)
        Task {
            defer { pending = false }
            let input = CreateBookingInput(sessionId: page.session.id, playerIds: playerIds, useCredit: creditPays,
                                           method: creditPays ? nil : chosen?.method, requestId: requestId)
            let result: BookingCreated
            do throws(APIError) {
                result = try await session.api.run(.bookingsCreate, input)
            } catch {
                session.handle(error)
                toasts.error(error)
                if error.reason == "rating_or_tier_missing", let player = page.family.first(where: { $0.id == error.detail("playerId") }) ?? selected.first(where: { $0.needsRatingOrTier == true }) {
                    addingLevel = player
                }
                return
            }
            requestId = UUID().uuidString
            guard captured != nil, checkoutScope(session) == captured else { return }
            let link = AppLink.parse(result.manageUrl)
            if let url = result.checkoutUrl {
                if case .booking(let bookingId, _) = link,
                   let page = HostedPage.booking(url: url, bookingId: bookingId, capturedViewer: captured, session: session) {
                    afterCheckout = link
                    checkout = page
                } else {
                    navigator.open(link, isProvider: session.account?.isProvider ?? false)
                    await reload()
                }
            } else {
                navigator.open(link, isProvider: session.account?.isProvider ?? false)
                await reload()
            }
        }
    }
}

private struct PrepaidOptionRow: View {
    let left: Int
    let selected: Bool
    let choose: () -> Void

    var body: some View {
        Button(action: choose) {
            HStack(alignment: .firstTextBaseline, spacing: 10) {
                Image(systemName: selected ? "largecircle.fill.circle" : "circle")
                    .foregroundStyle(selected ? Color.accentColor : Color.secondary)
                    .accessibilityHidden(true)
                Text(PrepaidLesson.optionLabel(left: left)).foregroundStyle(.primary)
                Spacer()
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(selected ? .isSelected : [])
        .accessibilityIdentifier("pay.option.prepaid")
    }
}
