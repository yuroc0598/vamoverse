import SwiftUI
import VamoKit

enum SessionEntry {
    case page
    case find
}

struct SessionScreen: View {
    let sessionId: String
    var entry: SessionEntry = .page
    @Environment(SessionStore.self) private var session
    @Environment(\.dismiss) private var dismiss
    @State private var showOptions = false

    var body: some View {
        EPPageScreen(title: nil, header: {
            EPPageHeader(title: "Session details", back: { dismiss() })
        }) {
        Loaded(load: { () async throws(APIError) in try await session.api.run(.sessionsView, SessionIdInput(sessionId: sessionId)) }) { page, reload in
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    if entry == .find {
                        Text(page.session.title).font(.footnote.weight(.bold)).foregroundStyle(SagePaint.secondaryText).textCase(.uppercase)
                            .accessibilityAddTraits(.isHeader)
                            .accessibilityIdentifier("session.titleHeading")
                    }
                    if entry == .find {
                        Card {
                            HStack(alignment: .top) {
                                Spacer()
                                ShareLink(item: session.api.baseURL.appending(path: "s/\(page.session.id)")) { Image(systemName: "square.and.arrow.up") }
                                    .accessibilityLabel("Share")
                            }
                            if page.session.isCancelled {
                                StatusBadge(text: "Cancelled" + (page.session.cancelReason.map { ": \($0)" } ?? ""), variant: "error")
                            }
                            findRows(page.session)
                        }
                    } else {
                        if page.session.isCancelled {
                            StatusBadge(text: "Cancelled" + (page.session.cancelReason.map { ": \($0)" } ?? ""), variant: "error")
                        }
                        findRows(page.session)
                    }
                    if page.isOwner {
                        NavigationLink(value: AppLink.manageSession(id: page.session.id)) { linkCard("Manage this \(Labels.shared.offeringNoun(page.session.kind))") }
                    } else {
                        ForEach(page.listedBookings, id: \.id) { active in
                            let player = page.session.kind == "hitting" ? page.family.first { $0.id == active.playerId } : nil
                            NavigationLink(value: AppLink.booking(id: active.id, token: nil)) {
                                if let player, player.isJunior {
                                    linkCard("\(player.displayName) has a booking here (\(active.status)). View or change it →")
                                } else {
                                    linkCard("You have a booking here (\(active.status)). View or change it →")
                                }
                            }
                            .accessibilityIdentifier(active.id == page.listedBookings.first?.id ? "session.existingBooking" : "session.existingBooking.\(active.id)")
                        }
                        if page.showsBookPanel {
                            Button { showOptions = true } label: { Text("See booking options").frame(maxWidth: .infinity, minHeight: 44) }
                                .buttonStyle(EPButtonStyle(role: .primary))
                                .accessibilityIdentifier("session.bookingOptions")
                        } else if page.listedBookings.isEmpty {
                            if let busy = page.busyText {
                                Text(busy).font(.subheadline).foregroundStyle(SagePaint.secondaryText).frame(maxWidth: .infinity).accessibilityIdentifier("session.busy")
                            } else {
                                Text("This \(Labels.shared.offeringNoun(page.session.kind)) is no longer open for booking.").font(.subheadline).foregroundStyle(SagePaint.secondaryText).frame(maxWidth: .infinity)
                            }
                        }
                    }
                }
                .padding()
            }
            .background(SagePaint.page.ignoresSafeArea())
            .refreshable { await reload() }
            .navigationDestination(isPresented: $showOptions) { BookPanel(page: page, reload: reload) }
            }
        }
    }

    private func findRows(_ session: SessionView) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            if entry == .page {
                findRow(label: "What", id: "what") { Text(session.title) }
            }
            findRow(label: "When", id: "when") { Text(VamoFormat.sessionRange(start: session.startsAt, end: session.endsAt, timeZone: session.timezone)) }
            NavigationLink(value: AppLink.provider(slug: session.providerSlug)) {
                HStack(alignment: .firstTextBaseline, spacing: 12) {
                    Text("With").font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                        .frame(width: 56, alignment: .leading)
                    Spacer(minLength: 8)
                    HStack(spacing: 8) {
                        Avatar(name: session.providerName, photoUrl: nil, size: 32).accessibilityHidden(true)
                        Text(session.providerName).font(.subheadline.weight(.medium))
                    }
                }
                .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("session.row.with")
            if session.locationName != nil {
                findRow(label: "Place", id: "place") { PlaceLink(name: session.locationName, address: session.locationAddress) }
            }
            findRow(label: "Price", id: "price") { Text(VamoFormat.priceLabel(cents: session.priceCents, methods: session.methods)) }
            if session.priceCents > 0 {
                Text(VamoFormat.policyLabel(windowHours: session.cancelWindowHours, lateFeePct: session.lateCancelFeePct, noShowPct: session.noShowFeePct))
                    .font(.caption).foregroundStyle(SagePaint.secondaryText)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.top, 6)
                    .accessibilityIdentifier("session.row.policy")
            }
        }
    }

    private func findRow<Content: View>(label: String, id: String, @ViewBuilder value: () -> Content) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 12) {
            Text(label).font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                .frame(width: 56, alignment: .leading)
            Spacer(minLength: 8)
            value().font(.subheadline.weight(.medium))
                .frame(maxWidth: .infinity, alignment: .trailing)
                .multilineTextAlignment(.trailing)
        }
        .frame(maxWidth: .infinity, minHeight: 36, alignment: .leading)
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("session.row.\(id)")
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
    private enum Step { case who, pay }
    @State private var step = Step.who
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
    private var family: [Player] { page.bookableFamily }
    private var selected: [Player] { family.filter { playerIds.contains($0.id) } }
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

    private var suggestedDefault: PayMethod? { page.suggestedMethod.flatMap { m in payOptions.contains { $0.method == m } ? m : nil } }

    private func applySuggested() { if method == nil { method = suggestedDefault } }

    private var nextDisabled: Bool { pending || (!visitor && (playerIds.isEmpty || selected.contains { $0.eligibility?.eligible == false })) }

    var body: some View {
        Card {
            Text(full ? "This \(Labels.shared.offeringNoun(page.session.kind)) is full" : "Book your spot").font(.headline)
            if full {
                Text("Join the waitlist. If a spot opens we’ll text and email you right away; nothing is charged until then.")
                    .font(.subheadline).foregroundStyle(SagePaint.secondaryText)
            }
            switch step {
            case .who:
                whoSection
                if visitor, let note = page.signedOutNote {
                    Text(note).font(.caption).foregroundStyle(SagePaint.secondaryText).accessibilityIdentifier("book.signedOutNote")
                }
                Button(action: next) {
                    Text(pending && full ? "Booking…" : full ? "Join the waitlist" : "Next").frame(maxWidth: .infinity)
                }
                .buttonStyle(.borderedProminent)
                .controlSize(.large)
                .disabled(nextDisabled)
                .accessibilityIdentifier("book.next")
            case .pay:
                paySection
                if !creditPays && !full { QuoteLines(quote: quote) }
                Button(action: book) {
                    Text(pending ? "Booking…" : label).frame(maxWidth: .infinity)
                }
                .buttonStyle(.borderedProminent)
                .controlSize(.large)
                .disabled(pending || (!visitor && (needsChoice || playerIds.isEmpty || selected.contains { $0.eligibility?.eligible == false })))
                .accessibilityIdentifier("book.submit")
                Button { step = .who } label: { Text("Back").frame(maxWidth: .infinity) }
                    .buttonStyle(.bordered)
                    .accessibilityIdentifier("book.back")
            }
        }
        .onAppear { start(); resumeAfterAddingChild() }
        .onChange(of: family.map(\.id)) { _, _ in resumeAfterAddingChild() }
        .task(id: quoteInput) {
            guard !full, visitor || !playerIds.isEmpty else { quote = nil; return }
            quote = try? await session.api.run(.ordersQuote, quoteInput)
        }
        .sheet(item: $addingLevel) { player in
            NavigationStack {
                Form { PlayerProfileForm(player: player, showName: false) { addingLevel = nil; await reload() } }
                    .sagePush()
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
    @ViewBuilder
    private var whoSection: some View {
        Group {
            if family.count > 1 {
                Text("Who’s playing?").font(.subheadline.weight(.medium))
                ForEach(family) { player in playerRow(player) }
            }
            if !visitor && (family.count > 1 || page.session.audience != "adults") {
                HStack {
                    Text("Adding a child?").font(.subheadline).foregroundStyle(SagePaint.secondaryText)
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
                    Text(message).font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                }
            }
        }
    }

    @ViewBuilder
    private var paySection: some View {
        Group {
            if prepaidAvailable || (!creditPays && payOptions.count > 1) {
                Text("How you’ll pay").font(.subheadline.weight(.medium))
                if prepaidAvailable {
                    PrepaidOptionRow(left: page.credits, selected: creditPays) { prepaid = true }
                }
                if !payOptions.isEmpty && (payOptions.count > 1 || prepaidAvailable) {
                    PayOptionPicker(options: payOptions, selection: Binding { creditPays ? "" : (chosen?.method ?? "") } set: { picked in
                        method = picked
                        prepaid = false
                    }, showsFee: false)
                }
                if !creditPays, let chosen {
                    if chosen.method == "card", chosen.processingFeeCents > 0 {
                        VStack(alignment: .leading, spacing: 2) {
                            Text("Card fee \(VamoFormat.money(chosen.processingFeeCents))").font(.caption).foregroundStyle(SagePaint.secondaryText)
                            Text("Total \(VamoFormat.money(chosen.totalCents))").font(.subheadline.weight(.semibold))
                        }
                        .accessibilityIdentifier("book.pay.total")
                    } else {
                        Text("Total \(VamoFormat.money(chosen.totalCents))").font(.subheadline.weight(.semibold))
                            .accessibilityIdentifier("book.pay.total")
                    }
                }
            }
        }
    }

    private func next() {
        if full { book(); return }
        applySuggested()
        step = .pay
    }

    private func playerRow(_ player: Player) -> some View {
        let on = playerIds.contains(player.id)
        return Button {
            if page.paysPerLesson { playerIds = [player.id] }
            else if on { playerIds.removeAll { $0 == player.id } }
            else { playerIds.append(player.id) }
        } label: {
            HStack {
                Image(systemName: on ? "checkmark.circle.fill" : "circle").foregroundStyle(on ? Color.accentColor : Color.secondary)
                Text(player.isJunior ? player.displayName : "\(player.displayName) (you)").foregroundStyle(.primary)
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
        guard !resume.playerIds.isEmpty else { return }
        let wanted = page.bookingPlayerSelection(resume.playerIds)
        guard page.paysPerLesson || wanted.count == resume.playerIds.count else { return }
        navigator.resume = nil
        playerIds = wanted
        if let chosen = resume.method { method = chosen }
    }

    private func start() {
        guard !started else { return }
        started = true
        let sessionId = page.session.id
        let resume = navigator.takeResume { if case .session(let id) = $0 { id == sessionId } else { false } }
        if let method = resume?.method { self.method = method }
        let wanted = page.bookingPlayerSelection(resume?.playerIds ?? [])
        playerIds = !wanted.isEmpty ? wanted : family.count == 1 ? [family[0].id] : []
    }

    private func book() {
        if visitor {
            visitorSignUp?.start(Resume(link: .session(id: page.session.id), method: chosen?.method))
            return
        }
        guard !page.paysPerLesson || playerIds.count == 1 else { return }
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

