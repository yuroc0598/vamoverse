import SwiftUI
import VamoKit

enum SessionEntry {
    case page
    case find
}

struct SessionScreen: View {
    let sessionId: String
    var entry: SessionEntry = .page
    var initialDate: String? = nil
    @Environment(SessionStore.self) private var session
    @Environment(\.dismiss) private var dismiss
    @Environment(\.visitorSignUp) private var visitorSignUp
    @State private var showOptions = false
    @State private var series: SeriesView?
    @State private var mine: [MyBooking] = []
    @State private var roster: [RosterEntry] = []
    @State private var eventTitle = false

    var body: some View {
        EPPageScreen(title: nil, header: {
            EPPageHeader(title: eventTitle ? "Event details" : "Session details", back: { dismiss() })
        }) {
        Loaded(load: { () async throws(APIError) in try await session.api.run(.getSession, SessionIdInput(sessionId: sessionId)) }) { page, reload in
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    if entry == .find {
                        Text(page.session.title).font(.footnote.weight(.bold)).foregroundStyle(SagePaint.secondaryText).textCase(.uppercase)
                            .accessibilityAddTraits(.isHeader)
                            .accessibilityIdentifier("session.titleHeading")
                    }
                    if page.isOwner {
                        ownerBlock(page, reload: reload)
                    } else if classVariant(page) {
                        variantBlock(page, reload: reload)
                    } else if let series, seriesMode(page: page, series: series) {
                        SeriesBookSection(series: series, page: page, initialDate: initialDate, reload: reload)
                    } else {
                        rowsBlock(page)
                        if !isClass(page) {
                            peopleCard(page)
                        }
                        bookButtonBlock(page)
                    }
                }
                .padding()
            }
            .background(SagePaint.page.ignoresSafeArea())
            .refreshable { await reload() }
            .navigationDestination(isPresented: $showOptions) { BookPanel(page: page, reload: reload) }
            .task(id: page.session.id) {
                series = nil
                mine = []
                roster = []
                eventTitle = false
                await loadSeries(page)
                await loadMine(page)
                await loadRoster(page)
                eventTitle = classVariant(page)
            }
            .onChange(of: mine) { _, _ in eventTitle = classVariant(page) }
            }
        }
    }

    private func seriesMode(page: SessionPage, series: SeriesView) -> Bool {
        !page.isOwner && Labels.shared.presentedOfferingKind(page.session.kind) == "group" && series.sessions.count > 1
    }

    private func isClass(_ page: SessionPage) -> Bool {
        Labels.shared.presentedOfferingKind(page.session.kind) == "group"
    }

    private func yourRows(_ page: SessionPage) -> [MyBooking] {
        mine.filter { $0.booking.offeringId == page.session.offeringId && $0.booking.isOpen && $0.session.endsAt >= Business.now() }
            .sorted { $0.session.startsAt < $1.session.startsAt }
    }

    private func pastRows(_ page: SessionPage) -> [MyBooking] {
        mine.filter { $0.booking.offeringId == page.session.offeringId && $0.session.endsAt < Business.now() }
            .sorted { $0.session.startsAt > $1.session.startsAt }
    }

    private func classVariant(_ page: SessionPage) -> Bool {
        !page.isOwner && isClass(page) && (!yourRows(page).isEmpty || !pastRows(page).isEmpty)
    }

    private func ownerBlock(_ page: SessionPage, reload: @escaping @MainActor () async -> Void) -> some View {
        Group {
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
                    summaryCard(page.session)
                    priceRows(page.session)
                }
            } else {
                if page.session.isCancelled {
                    StatusBadge(text: "Cancelled" + (page.session.cancelReason.map { ": \($0)" } ?? ""), variant: "error")
                }
                summaryCard(page.session)
                priceRows(page.session)
            }
            NavigationLink(value: AppLink.manageSession(id: page.session.id)) { linkCard("Manage this \(Labels.shared.offeringNoun(page.session.kind))") }
            ClassWaitlistSection(entries: roster, sessionTitle: page.session.title, dayLine: VamoFormat.date(page.session.startsAt, timeZone: page.session.timezone), booked: page.session.seatsTaken, capacity: page.session.capacity, timezone: page.session.timezone, onChanged: { Task { await reload() } })
        }
    }

    private func variantBlock(_ page: SessionPage, reload: @escaping @MainActor () async -> Void) -> some View {
        Group {
            if page.session.isCancelled {
                StatusBadge(text: "Cancelled" + (page.session.cancelReason.map { ": \($0)" } ?? ""), variant: "error")
            }
            summaryCard(page.session)
            if page.invited == true, let players = page.invitedPlayers, !players.isEmpty {
                InviteReviewCard(players: players, selfPlayerId: session.account?.playerId)
            }
            let yours = yourRows(page)
            if !yours.isEmpty {
                SageHeader("Your bookings")
                mineRows(yours)
            }
            let past = pastRows(page)
            if !past.isEmpty {
                SageHeader("Past Sessions")
                mineRows(past)
            }
            if let series, seriesMode(page: page, series: series) {
                SeriesBookSection(series: series, page: page, initialDate: initialDate, reload: reload)
            } else {
                bookButtonBlock(page)
            }
        }
    }

    private func rowsBlock(_ page: SessionPage) -> some View {
        Group {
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
                    detailRows(page.session)
                }
            } else {
                if page.session.isCancelled {
                    StatusBadge(text: "Cancelled" + (page.session.cancelReason.map { ": \($0)" } ?? ""), variant: "error")
                }
                detailRows(page.session)
            }
        }
    }

    private func detailRows(_ s: SessionView) -> some View {
        Group {
            findRow(label: "When", id: "when") {
                Text("\(VamoFormat.date(s.startsAt, timeZone: s.timezone)) · \(VamoFormat.hourRange(start: s.startsAt, end: s.endsAt, timeZone: s.timezone))")
            }
            NavigationLink(value: AppLink.provider(slug: s.providerSlug)) {
                HStack(spacing: 8) {
                    Text("With").font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                        .frame(width: 56, alignment: .leading)
                    Spacer(minLength: 8)
                    Avatar(name: s.providerName, photoUrl: nil, size: 24).accessibilityHidden(true)
                    Text(s.providerName).font(.subheadline.weight(.medium))
                    Image(systemName: "chevron.right").font(.caption).foregroundStyle(SagePaint.secondaryText).accessibilityHidden(true)
                }
                .frame(maxWidth: .infinity, minHeight: 36, alignment: .leading)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("session.row.with")
            if s.locationName != nil || s.locationAddress != nil {
                findRow(label: "Place", id: "place") { Text(s.locationName ?? s.locationAddress ?? "") }
            }
            if let note = s.note, !note.isEmpty {
                greyLine(note, id: "note")
            }
            if let level = SeriesBooking.levelName(system: s.levelSystem, min: s.levelMin, max: s.levelMax) {
                greyLine(level, id: "level")
            }
            if let address = s.locationAddress, address != s.locationName {
                greyLine(address, id: "address")
            }
            priceRows(s)
            if Labels.shared.presentedOfferingKind(s.kind) == "group" {
                HStack {
                    Text("Spots on \(VamoFormat.date(s.startsAt, timeZone: s.timezone))").font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                    Spacer(minLength: 8)
                    Text(SeriesBooking.spotsLine(capacity: s.capacity, taken: s.seatsTaken)).font(.subheadline.weight(.medium))
                }
                .frame(maxWidth: .infinity, minHeight: 36, alignment: .leading)
                .accessibilityElement(children: .combine)
                .accessibilityIdentifier("session.row.spots")
            }
        }
    }

    private func greyLine(_ text: String, id: String) -> some View {
        Text(text).font(.caption).foregroundStyle(SagePaint.secondaryText).frame(maxWidth: .infinity, alignment: .leading)
            .accessibilityIdentifier("session.row.\(id)")
    }

    private func bookButtonBlock(_ page: SessionPage) -> some View {
        Group {
            if session.account == nil, page.showsBookPanel {
                Button { visitorSignUp?.start(Resume(link: .session(id: page.session.id))) } label: { Text("Sign in to book").frame(maxWidth: .infinity, minHeight: 44) }
                    .buttonStyle(EPButtonStyle(role: .primary))
                    .accessibilityIdentifier("session.signin")
            } else if page.showsBookPanel {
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

    private func mineRows(_ rows: [MyBooking]) -> some View {
        ForEach(rows) { m in
            NavigationLink(value: AppLink.booking(id: m.booking.id, token: nil)) {
                HStack {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(VamoFormat.date(m.session.startsAt, timeZone: m.session.timezone)).font(.subheadline.weight(.medium))
                        if m.booking.status == "offered", let until = m.booking.offerExpiresAt {
                            Text(WaitPlaceLogic.openedLine(until: until, timeZone: m.session.timezone)).font(.caption).foregroundStyle(SagePaint.secondaryText)
                                .accessibilityIdentifier("session.opened.\(m.booking.id)")
                        }
                    }
                    Spacer(minLength: 8)
                    Text(childName(m)).font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                    Image(systemName: "chevron.right").font(.caption).foregroundStyle(SagePaint.secondaryText).accessibilityHidden(true)
                }
                .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("session.mine.\(m.booking.id)")
        }
    }

    private func childName(_ m: MyBooking) -> String {
        if m.booking.playerId == nil || m.booking.playerId == session.account?.playerId { return "You" }
        return SeriesWords.firstName(m.booking.playerName)
    }

    private func loadSeries(_ page: SessionPage) async {
        guard !page.isOwner, Labels.shared.presentedOfferingKind(page.session.kind) == "group", !page.session.offeringId.isEmpty else { return }
        series = try? await session.api.run(.getSeries, SeriesViewInput(offeringId: page.session.offeringId))
    }

    private func loadMine(_ page: SessionPage) async {
        guard !page.isOwner, session.account != nil, isClass(page) else { return }
        guard let up: [MyBooking] = try? await session.api.allPages(.listBookings, BookingsMineInput(scope: "upcoming")),
              let past: [MyBooking] = try? await session.api.allPages(.listBookings, BookingsMineInput(scope: "past")) else { return }
        mine = up + past
    }

    private func loadRoster(_ page: SessionPage) async {
        guard page.isOwner else { return }
        roster = (try? await session.api.run(.getRoster, SessionIdInput(sessionId: page.session.id))) ?? []
    }

    private func summaryCard(_ session: SessionView) -> some View {
        EventSummaryCard(
            kind: session.kind,
            dateLine: VamoFormat.date(session.startsAt, timeZone: session.timezone),
            title: session.title,
            timeLine: VamoFormat.sessionRange(start: session.startsAt, end: session.endsAt, timeZone: session.timezone),
            duration: EventDurationText.label(start: session.startsAt, end: session.endsAt),
            placeName: session.locationName,
            placeAddress: session.locationAddress
        )
    }

    private func peopleCard(_ page: SessionPage) -> some View {
        SessionPeopleCard(
            coachName: page.session.providerName,
            coachLink: AppLink.provider(slug: page.session.providerSlug),
            bookings: page.listedBookings.map { active in
                var text = "Your booking"
                if page.session.kind == "hitting",
                   let player = page.family.first(where: { $0.id == active.playerId }),
                   player.isJunior {
                    text = "\(player.displayName)'s booking"
                }
                return SessionPeopleCard.BookingLine(id: active.id, text: text, status: Labels.shared.bookingStatus(active.status))
            }
        )
    }

    private func priceRows(_ session: SessionView) -> some View {
        VStack(alignment: .leading, spacing: 0) {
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
    private var spotsLeft: Int { max(0, page.session.capacity - page.session.seatsTaken) }
    private var spotsNotice: String? {
        guard !visitor, !full else { return nil }
        return OverbookGuard.notice(ticked: playerIds.count, spotsLeft: spotsLeft)
    }
    private var payOptions: [PayOption] { page.session.payOptions ?? [] }
    private var prepaidAvailable: Bool {
        let eligibility = selected.first?.eligibility
        return PrepaidLesson.available(credits: page.credits, playerCount: playerIds.count, full: full,
                                       eligible: eligibility?.eligible == true && eligibility?.needsApproval != true)
    }
    private var creditPays: Bool { PrepaidLesson.pays(available: prepaidAvailable, chosen: prepaid) }
    private var prepaidCancelSentence: String {
        let window = page.session.cancelWindowHours
        if window > 0 && page.session.startsAt.timeIntervalSinceNow < Double(window * 3600) {
            return PrepaidLesson.lateSentence(windowHours: window)
        }
        return PrepaidLesson.cancelSentence(windowHours: window)
    }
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
        if chosen?.method == "card" { return OncePayNote.cardChargedNow(timing: chosen?.cardTiming ?? "at_booking", startsAt: page.session.startsAt, windowHours: page.session.cancelWindowHours) ? "Book and pay" : "Book (pay after)" }
        return "Book"
    }

    private var suggestedDefault: PayMethod? { page.suggestedMethod.flatMap { m in payOptions.contains { $0.method == m } ? m : nil } }

    private func applySuggested() { if method == nil { method = suggestedDefault } }

    private var askPlayer: Player? {
        guard !full, !visitor, selected.count == 1, let player = selected.first else { return nil }
        guard player.eligibility?.needsApproval == true else { return nil }
        return player
    }

    private var nextDisabled: Bool { pending || (!visitor && (playerIds.isEmpty || selected.contains { $0.eligibility?.eligible == false || isBooked($0) })) }

    private var oncePayNote: String? {
        guard let quote, let chosen, !creditPays else { return nil }
        let players = max(playerIds.isEmpty ? 1 : playerIds.count, 1)
        let base = players * page.session.priceCents
        let fee = chosen.method == "card" ? max(0, quote.totalCents - base) : 0
        return OncePayNote.note(windowHours: page.session.cancelWindowHours, startsAt: page.session.startsAt, baseCents: base,
                                lateFeePct: page.session.lateCancelFeePct, cardFeeCents: fee, totalCents: quote.totalCents,
                                timing: chosen.cardTiming ?? "at_booking", method: chosen.method,
                                coach: BookingReschedule.coachFirst(page.session.providerName), timeZone: page.session.timezone)
    }

    var body: some View {
        if page.invited == true, let players = page.invitedPlayers, !players.isEmpty {
            InviteReviewCard(players: players, selfPlayerId: session.account?.playerId)
        } else {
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
                if let asker = askPlayer {
                    AskJoinSection(sessionId: page.session.id, playerId: asker.id, playerName: asker.displayName, coachName: page.session.providerName, bookings: page.bookings, timezone: page.session.timezone, onSent: { Task { await reload() } })
                } else {
                    Button(action: next) {
                        Text(pending && full ? "Booking…" : full ? "Join the waitlist" : "Next").frame(maxWidth: .infinity)
                    }
                    .buttonStyle(EPProminent())
                    .controlSize(.large)
                    .disabled(nextDisabled)
                    .accessibilityIdentifier("book.next")
                }
            case .pay:
                paySection
                if creditPays {
                    Text("To pay · 1 prepaid lesson").font(.subheadline.weight(.semibold))
                        .accessibilityIdentifier("book.pay.prepaidTotal")
                    Text(prepaidCancelSentence)
                        .font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                        .accessibilityIdentifier("book.pay.prepaidCancel")
                } else if !full {
                    QuoteLines(quote: quote)
                    if let note = oncePayNote {
                        Text(note).font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                            .accessibilityIdentifier("book.payNote")
                    }
                }
                Button(action: { book() }) {
                    Text(pending ? "Booking…" : label).frame(maxWidth: .infinity)
                }
                .buttonStyle(EPProminent())
                .controlSize(.large)
                .disabled(pending || (!visitor && (needsChoice || playerIds.isEmpty || selected.contains { $0.eligibility?.eligible == false })))
                .accessibilityIdentifier("book.submit")
                if !visitor, !creditPays, !full, chosen?.method == "venmo" || chosen?.method == "zelle" {
                    Button(action: { book(sent: true) }) {
                        Text(pending ? "Booking…" : "I’ve sent it").frame(maxWidth: .infinity)
                    }
                    .buttonStyle(.bordered)
                    .controlSize(.large)
                    .disabled(pending || needsChoice || playerIds.isEmpty || selected.contains { $0.eligibility?.eligible == false })
                    .accessibilityIdentifier("book.sent")
                }
                Button { step = .who } label: { Text("Back").frame(maxWidth: .infinity) }
                    .buttonStyle(.bordered)
                    .accessibilityIdentifier("book.back")
            }
        }
        .onAppear { start(); resumeAfterAddingChild() }
        .onChange(of: family.map(\.id)) { _, _ in resumeAfterAddingChild() }
        .task(id: quoteInput) {
            guard !full, visitor || !playerIds.isEmpty else { quote = nil; return }
            let fresh: OrderQuote? = try? await session.api.run(.quoteOrder, quoteInput)
            quote = fresh
            if step == .pay, !visitor, let fresh, let covered = fresh.players?.count, covered < playerIds.count {
                await reload()
                step = .who
            }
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
            if let link, case .booking(let bookingId, _) = link {
                Task {
                    await refetchBookingUntilSettled(bookingId: bookingId, session: session, navigator: navigator) { await reload() }
                    navigator.open(link, isProvider: session.account?.isProvider ?? false)
                }
            } else if let link {
                navigator.open(link, isProvider: session.account?.isProvider ?? false)
            }
            Task { await reload() }
        }
        }
    }
    @ViewBuilder
    private var whoSection: some View {
        Group {
            if family.count > 1 {
                Text("Who’s playing?").font(.subheadline.weight(.medium))
                ForEach(family) { player in playerRow(player) }
            }
            if let spotsNotice {
                Text(spotsNotice).font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                    .accessibilityIdentifier("book.spotsNotice")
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
                    }, showsFee: false, showsTiming: oncePayNote == nil)
                }
                if !creditPays, let chosen, quote == nil || full {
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
                    if chosen.method == "venmo" || chosen.method == "zelle", let payHow = quote?.howToPay ?? page.howToPay {
                        PayDestinationBlocks(how: payHow, method: chosen.method, idPrefix: "book.pay")
                    }
                }
            }
        }
    }

    private func next() {
        if full { book(); return }
        guard spotsNotice == nil else { return }
        applySuggested()
        step = .pay
    }

    private func isBooked(_ player: Player) -> Bool {
        player.eligibility?.reason == "already_booked"
            || page.bookings.contains { $0.playerId == player.id && Booking.openStatuses.contains($0.status) }
    }

    private func playerRow(_ player: Player) -> some View {
        let on = playerIds.contains(player.id)
        let booked = isBooked(player)
        let ineligible = player.eligibility?.eligible == false && !booked
        return Button {
            if page.paysPerLesson { playerIds = [player.id] }
            else if on { playerIds.removeAll { $0 == player.id } }
            else { playerIds.append(player.id) }
        } label: {
            VStack(alignment: .leading, spacing: 2) {
                HStack {
                    Image(systemName: on ? "checkmark.circle.fill" : "circle").foregroundStyle(on ? Color.accentColor : Color.secondary)
                    Text(player.isJunior ? player.displayName : "\(player.displayName) (you)").foregroundStyle(.primary)
                    Spacer()
                }
                if booked {
                    Text("Already booked for this date.").font(.caption).foregroundStyle(SagePaint.secondaryText)
                } else if ineligible, let message = player.eligibility?.message {
                    Text(message).font(.caption).foregroundStyle(SagePaint.secondaryText)
                }
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .disabled(booked && !on)
        .accessibilityAddTraits(on ? .isSelected : [])
        .accessibilityIdentifier("book.player.\(player.displayName)")
    }

    private func resumeAfterAddingChild() {
        guard let resume = navigator.resume, !resume.backAfterAddingChild, case .session(let id, _) = resume.link, id == page.session.id else { return }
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
        let resume = navigator.takeResume { if case .session(let id, _) = $0 { id == sessionId } else { false } }
        if let method = resume?.method { self.method = method }
        let wanted = page.bookingPlayerSelection(resume?.playerIds ?? [])
        playerIds = !wanted.isEmpty ? wanted : family.count == 1 ? [family[0].id] : []
    }

    private func book(sent: Bool = false) {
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
                                           method: creditPays ? nil : chosen?.method, requestId: requestId,
                                           sent: sent ? true : nil, seenTotalCents: quote?.totalCents)
            let result: BookingCreated
            do throws(APIError) {
                result = try await session.api.run(.createBooking, input)
            } catch {
                if error.reason == "not_enough_spots" {
                    await reload()
                    step = .who
                    return
                }
                if AlreadyInvited.isRefusal(error) {
                    let pid = error.detail("playerId") ?? ""
                    let name = selected.first { $0.id == pid }?.displayName ?? selected.first?.displayName ?? ""
                    toasts.warn(AlreadyInvited.text(playerId: pid, displayName: name, selfPlayerId: session.account?.playerId))
                    if let bid = error.detail("bookingId") {
                        navigator.open(.booking(id: bid, token: nil), isProvider: session.account?.isProvider ?? false)
                    }
                    Task { await reload() }
                    return
                }
                if error.reason == "amount_changed" {
                    quote = try? await session.api.run(.quoteOrder, quoteInput)
                }
                session.handle(error)
                toasts.error(error)
                if error.reason == "rating_or_tier_missing", let player = page.family.first(where: { $0.id == error.detail("playerId") }) ?? selected.first(where: { $0.needsRatingOrTier == true }) {
                    addingLevel = player
                }
                return
            }
            requestId = UUID().uuidString
            guard captured != nil, checkoutScope(session) == captured else { return }
            if let reported = result.reported {
                toasts.success("You paid \(VamoFormat.money(reported.totalCents)) · waiting for \(BookingReschedule.coachFirst(page.session.providerName))")
            }
            let link = AppLink.parse(result.manageUrl)
            if case .booking(let bookingId, _) = link, !result.bookings.isEmpty {
                navigator.recordJustBooked(JustBooked(prepaidUsed: creditPays, reported: result.reported != nil), bookingId: bookingId)
            }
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

private struct SeriesBookSection: View {
    let series: SeriesView
    let page: SessionPage
    let initialDate: String?
    let reload: @MainActor () async -> Void
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @Environment(Navigator.self) private var navigator
    @Environment(\.visitorSignUp) private var visitorSignUp
    @State private var pickedId: String?
    @State private var weekly = false
    @State private var pickedPage: SessionPage?
    @State private var pickedError = false
    @State private var wPlayers: [String] = []
    @State private var wMethod: PayMethod?
    @State private var wQuote: OrderQuote?
    @State private var wAsking = false
    @State private var wAskSent = false
    @State private var wPending = false
    @State private var wRequestId = UUID().uuidString
    @State private var wCheckout: HostedPage?
    @State private var wAfterCheckout: AppLink?
    @State private var wAddingLevel: Player?
    @State private var wStarted = false

    private var sessions: [SessionView] { series.sessions }
    private var lead: SessionView { sessions[0] }
    private var until: String? { SeriesBooking.untilDate(sessions) }
    private var targets: [SessionView] {
        let day = VamoFormat.dayString(picked.startsAt, timeZone: picked.timezone)
        return sessions.filter { VamoFormat.dayString($0.startsAt, timeZone: $0.timezone) >= day }
    }
    private var visitor: Bool { session.account == nil }
    private var family: [Player] { page.bookableFamily }
    private var header: (kind: String, price: String, coach: String)? { SeriesBooking.headerLines(series: series.series, sessions: sessions) }
    private var uniformPrice: Bool { Set(targets.map(\.priceCents)).count == 1 }
    private var picked: SessionView {
        if let id = pickedId, let found = sessions.first(where: { $0.id == id }) { return found }
        if initialDate != nil {
            return sessions.first(where: { VamoFormat.dayString($0.startsAt, timeZone: $0.timezone) == initialDate }) ?? lead
        }
        return sessions.first(where: { $0.id == page.session.id }) ?? lead
    }
    private var pickedInfo: (plan: String?, level: String, price: String) {
        (picked.note ?? picked.description, SeriesBooking.levelLine(picked), "Price · \(VamoFormat.money(picked.priceCents)) per player")
    }
    private var wPayOptions: [PayOption] { SeriesBooking.weeklyPayOptions(pickedPage: pickedPage) }
    private var wChosen: PayOption? { wPayOptions.count == 1 ? wPayOptions[0] : wPayOptions.first { $0.method == wMethod } }
    private var wSelected: [Player] { family.filter { wPlayers.contains($0.id) } }
    private var wQuoteInput: OrderQuoteInput? {
        guard let until else { return nil }
        return OrderQuoteInput(sessionId: picked.id, playerIds: visitor ? nil : wPlayers, method: wChosen?.method, repeat: RepeatInput(untilDate: until))
    }
    private var wWho: String {
        if let quote = wQuote {
            if wPlayers.count == 1, wPlayers[0] == session.account?.playerId { return "Me" }
            return quote.playersText
        }
        return ""
    }
    private var wBookLabel: String {
        if let quote = wQuote, visitor || !wPlayers.isEmpty { return "Book · \(quote.totalText)" }
        return "Book"
    }
    private var wAskPlayer: Player? {
        guard !visitor, wSelected.count == 1, let player = wSelected.first else { return nil }
        if let kids = wQuote?.players, kids.contains(where: { ($0.dates ?? []).isEmpty == false }) {
            guard kids.first(where: { $0.playerId == player.id })?.status == "needsOk" else { return nil }
            return player
        }
        guard player.eligibility?.needsApproval == true else { return nil }
        return player
    }

    var body: some View {
        Card {
            if let header {
                Text(header.kind).font(.headline).accessibilityIdentifier("series.header.kind")
                Text(header.price).font(.subheadline).accessibilityIdentifier("series.header.price")
                Text(header.coach).font(.subheadline).foregroundStyle(SagePaint.secondaryText).accessibilityIdentifier("series.header.coach")
            }
            Picker("Repeat", selection: $weekly) {
                Text("Once").tag(false)
                Text("Weekly").tag(true)
            }
            .pickerStyle(.segmented)
            .accessibilityIdentifier("series.repeat")
            if weekly {
                weeklySection
            } else {
                onceSection
            }
        }
        .onAppear { startWeekly() }
        .onChange(of: family.map(\.id)) { _, _ in resumeWeekly() }
        .onChange(of: page.bookings) { _, _ in Task { await loadPicked() } }
        .task(id: picked.id) { await loadPicked() }
        .task(id: wQuoteInput) {
            guard let input = wQuoteInput, weekly, visitor || !wPlayers.isEmpty else { if !weekly { wQuote = nil }; return }
            wQuote = try? await session.api.run(.quoteOrder, input)
        }
        .sheet(item: $wAddingLevel) { player in
            NavigationStack {
                Form { PlayerProfileForm(player: player, showName: false) { wAddingLevel = nil; await reload() } }
                    .sagePush()
                    .navigationTitle(player.displayName)
                    .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Cancel") { wAddingLevel = nil } } }
            }
        }
        .bookingCheckout($wCheckout) { outcome in
            let link = wAfterCheckout
            wAfterCheckout = nil
            guard !outcome.isIgnored else { return }
            if let link { navigator.open(link, isProvider: session.account?.isProvider ?? false) }
            Task { await reload() }
        }
        .fullScreenCover(isPresented: $wAsking) {
            if let ask = wQuote?.ask {
                SentQuestionBox(title: ask.text, message: "", options: [(id: "ask", label: ask.label)], backTitle: "Back",
                                onPick: { _ in wAsking = false; bookWeekly(ask: ask, sent: wAskSent); wAskSent = false }, onBack: { wAsking = false })
                    .presentationBackground(.clear)
            }
        }
    }

    private func loadPicked() async {
        pickedError = false
        if picked.id == page.session.id { pickedPage = page; applyWeeklySuggested(); return }
        pickedPage = nil
        do throws(APIError) {
            pickedPage = try await session.api.run(.getSession, SessionIdInput(sessionId: picked.id))
            applyWeeklySuggested()
        } catch {
            if !Task.isCancelled { pickedError = true }
        }
    }

    private func applyWeeklySuggested() {
        if wMethod == nil { wMethod = SeriesBooking.weeklySuggestedMethod(pickedPage: pickedPage) }
    }

    @ViewBuilder
    private var onceSection: some View {
        Group {
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 8) {
                    ForEach(sessions) { date in
                        let dayCount = SeriesBooking.days(sessions).first { $0.contains(where: { $0.id == date.id }) }?.count ?? 1
                        let on = date.id == picked.id
                        Button { pickedId = date.id } label: {
                            dateChip(date, dayCount: dayCount, on: on)
                        }
                        .buttonStyle(.plain)
                        .accessibilityAddTraits(on ? .isSelected : [])
                        .accessibilityIdentifier("series.date.\(date.id)")
                    }
                }
            }
            Text(SeriesBooking.justLine(picked)).font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                .accessibilityIdentifier("series.just")
            if let plan = pickedInfo.plan, !plan.isEmpty {
                Text(plan).font(.subheadline).accessibilityIdentifier("series.plan")
            }
            Text(pickedInfo.level).font(.subheadline).accessibilityIdentifier("series.level")
            Text(pickedInfo.price).font(.subheadline).accessibilityIdentifier("series.price")
            if let pickedPage {
                if pickedPage.showsBookPanel {
                    BookPanel(page: pickedPage, reload: reload).id(picked.id)
                } else if !pickedPage.listedBookings.isEmpty {
                    let words = pickedWords(pickedPage)
                    if let words, let first = pickedPage.listedBookings.first {
                        HStack {
                            Text(words).font(.subheadline.weight(.medium))
                            Spacer()
                            NavigationLink(value: AppLink.booking(id: first.id, token: nil)) { Text("View booking") }
                                .buttonStyle(.bordered)
                        }
                        .accessibilityIdentifier("series.booked")
                    }
                    if pickedPage.hasBookableOthers {
                        BookPanel(page: pickedPage, reload: reload)
                            .accessibilityIdentifier("series.bookAnother")
                    }
                } else if let busy = pickedPage.busyText {
                    Text(busy).font(.subheadline).foregroundStyle(SagePaint.secondaryText).frame(maxWidth: .infinity).accessibilityIdentifier("series.busy")
                } else {
                    Text("This \(Labels.shared.offeringNoun(pickedPage.session.kind)) is no longer open for booking.").font(.subheadline).foregroundStyle(SagePaint.secondaryText).frame(maxWidth: .infinity)
                }
            } else if pickedError {
                Text("Couldn't load this date.").font(.subheadline).foregroundStyle(SagePaint.secondaryText).frame(maxWidth: .infinity)
                    .accessibilityIdentifier("series.loadError")
                Button("Try again") { Task { await loadPicked() } }.buttonStyle(.bordered)
                    .accessibilityIdentifier("series.retry")
            } else {
                ProgressView().frame(maxWidth: .infinity)
            }
        }
    }

    private var weeklyQuoteLines: [SeriesBooking.WeeklyLine]? {
        guard weekly, let quote = wQuote else { return nil }
        let spots = Dictionary(uniqueKeysWithValues: targets.map { ($0.id, max(0, $0.capacity - $0.seatsTaken)) })
        return SeriesBooking.weeklyLines(quote: quote, playerIds: wPlayers, spotsLeft: spots, timeZone: picked.timezone, selfPlayerId: session.account?.playerId)
    }

    @ViewBuilder
    private var weeklySection: some View {
        Group {
            if let lines = weeklyQuoteLines {
                ForEach(lines, id: \.text) { line in
                    Text(line.text).font(.subheadline.weight(.medium)).accessibilityIdentifier(line.id)
                }
            } else {
                Text(SeriesBooking.datesLine(targets)).font(.subheadline.weight(.medium)).accessibilityIdentifier("series.dates")
            }
            if family.count > 1 {
                Text("Who’s playing?").font(.subheadline.weight(.medium))
                ForEach(family) { player in
                    let on = wPlayers.contains(player.id)
                    Button {
                        if page.paysPerLesson { wPlayers = [player.id] }
                        else if on { wPlayers.removeAll { $0 == player.id } }
                        else { wPlayers.append(player.id) }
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
                    .accessibilityIdentifier("series.player.\(player.displayName)")
                }
            }
            if !visitor && (family.count > 1 || picked.audience != "adults") {
                HStack {
                    Text("Adding a child?").font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                    Button("Add them in Family") {
                        navigator.resume = Resume(link: .session(id: page.session.id), playerIds: wPlayers, method: wMethod, backAfterAddingChild: true)
                        navigator.open(.family(welcome: false), isProvider: session.account?.isProvider ?? false)
                    }
                    .font(.subheadline).buttonStyle(.borderless)
                    .accessibilityIdentifier("series.addChild")
                }
            }
            ForEach(wSelected) { player in
                if player.needsRatingOrTier == true {
                    Text(Labels.shared.levelGate("addForPlayer", ["name": player.displayName])).font(.subheadline)
                    Button("Add it") { wAddingLevel = player }.buttonStyle(.bordered).accessibilityIdentifier("series.addLevel")
                } else if let message = player.eligibility?.message {
                    Text(message).font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                }
            }
            if let quote = wQuote, visitor || !wPlayers.isEmpty {
                if uniformPrice, let lessons = quote.players?.first?.lessons, quote.players?.count == 1 {
                    Text(SeriesBooking.timesLine(unitCents: targets.first?.priceCents ?? picked.priceCents, count: lessons, kind: picked.kind)).font(.subheadline)
                        .accessibilityIdentifier("series.times")
                }
                ForEach((quote.notes ?? []).filter { weeklyQuoteLines == nil || !$0.contains("is already booked on") }, id: \.self) { note in
                    Text(note).font(.subheadline).foregroundStyle(SagePaint.secondaryText).accessibilityIdentifier("series.note")
                }
                Text("To pay · \(wWho) · \(quote.totalText)").font(.subheadline.weight(.semibold)).accessibilityIdentifier("series.total")
                if let fee = quote.feeText, !fee.isEmpty {
                    Text(fee).font(.caption).foregroundStyle(SagePaint.secondaryText).accessibilityIdentifier("series.fee")
                }
                if wChosen != nil {
                    weeklyPayTerms(quote: quote)
                }
            }
            if wPayOptions.count > 1 || (wPayOptions.count == 1 && wChosen == nil) {
                Text("How you’ll pay").font(.subheadline.weight(.medium))
            }
            if !wPayOptions.isEmpty {
                PayOptionPicker(options: wPayOptions, selection: Binding { wChosen?.method ?? "" } set: { wMethod = $0 }, showsFee: false, showsTiming: false)
            }
            if let wChosen, wChosen.method == "venmo" || wChosen.method == "zelle", let payHow = wQuote?.howToPay {
                PayDestinationBlocks(how: payHow, method: wChosen.method, idPrefix: "series.pay")
            }
            if let asker = wAskPlayer {
                AskJoinSection(sessionId: picked.id, playerId: asker.id, playerName: asker.displayName, coachName: picked.providerName, bookings: pickedPage?.bookings ?? [], timezone: picked.timezone, onSent: { Task { await reload() } })
            } else {
                Button(action: { if wQuote?.ask != nil { wAskSent = false; wAsking = true } else { bookWeekly(ask: nil) } }) {
                    Text(wPending ? "Booking…" : wBookLabel).frame(maxWidth: .infinity)
                }
                .buttonStyle(EPProminent())
                .controlSize(.large)
                .disabled(SeriesBooking.weeklyBookDisabled(pending: wPending, pageLoaded: pickedPage != nil, visitor: visitor, playersEmpty: wPlayers.isEmpty, needsChoice: wPayOptions.count > 1 && wChosen == nil, hasIneligible: wSelected.contains { $0.eligibility?.eligible == false }))
                .accessibilityIdentifier("series.book")
                if !visitor, wChosen?.method == "venmo" || wChosen?.method == "zelle" {
                    Button(action: { if wQuote?.ask != nil { wAskSent = true; wAsking = true } else { bookWeekly(ask: nil, sent: true) } }) {
                        Text(wPending ? "Booking…" : "I’ve sent it").frame(maxWidth: .infinity)
                    }
                    .buttonStyle(.bordered)
                    .controlSize(.large)
                    .disabled(SeriesBooking.weeklyBookDisabled(pending: wPending, pageLoaded: pickedPage != nil, visitor: visitor, playersEmpty: wPlayers.isEmpty, needsChoice: wPayOptions.count > 1 && wChosen == nil, hasIneligible: wSelected.contains { $0.eligibility?.eligible == false }))
                    .accessibilityIdentifier("series.sent")
                }
            }
        }
    }

    private func weeklyPayTerms(quote: OrderQuote) -> some View {
        Group {
            let zone = picked.timezone
            let kids = quote.players ?? []
            let familyFirst = Dictionary(uniqueKeysWithValues: wSelected.map { ($0.id, InviteOptions.firstName($0.displayName)) })
            let rows = WeeklyPayCopy.payRows(players: kids, pickedIds: wPlayers, familyFirst: familyFirst, card: wChosen?.method == "card", windowHours: picked.cancelWindowHours, timeZone: zone)
            ForEach(rows.indices, id: \.self) { index in
                Text("\(rows[index].left) · \(rows[index].right)")
                    .font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                    .accessibilityIdentifier("series.payDate")
            }
            if let copy = weeklyPayCopy(quote: quote, kids: kids) {
                Text(copy).font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                    .accessibilityIdentifier("series.payCopy")
            }
        }
    }

    private func weeklyPayCopy(quote: OrderQuote, kids: [OrderQuote.Kid]) -> String? {
        guard let method = wChosen?.method, method == "card" || method == "venmo" || method == "zelle" else { return nil }
        let choice = WeeklyPayCopy.copyChoice(kids: kids, pickedIds: wPlayers, unitPriceCents: picked.priceCents, lateFeePct: picked.lateCancelFeePct, timeZone: picked.timezone, quotePlayerCount: quote.players?.count ?? 1)
        let late = WeeklyPayCopy.lateCents(priceCents: choice.unitCents, lateFeePct: picked.lateCancelFeePct)
        let priced = WeeklyPayCopy.datePrices(players: kids, pickedIds: wPlayers)
        let firstTooLate = picked.cancelWindowHours > 0 && (priced.first?.startsAt ?? picked.startsAt).timeIntervalSince(Business.now()) < Double(picked.cancelWindowHours * 3600)
        let hasFee = kids.contains { kid in kid.playerId != nil && wPlayers.contains(kid.playerId ?? "") && (kid.dates ?? []).contains { $0.status == "book" && ($0.feeCents ?? 0) > 0 } }
        if method == "card" {
            return WeeklyPayCopy.cardCopy(windowHours: picked.cancelWindowHours, lateCents: late, unitCents: choice.unitCents,
                                          hasCardFee: hasFee, players: choice.players, firstTooLate: firstTooLate, perDateFees: choice.perDateFees)
        }
        return WeeklyPayCopy.venmoCopy(windowHours: picked.cancelWindowHours, lateCents: late, unitCents: choice.unitCents,
                                       coach: BookingReschedule.coachFirst(picked.providerName), players: choice.players, firstTooLate: firstTooLate, perDateFees: choice.perDateFees)
    }

    private func dateChip(_ date: SessionView, dayCount: Int, on: Bool) -> some View {
        Text(SeriesBooking.chipTitle(date, dayCount: dayCount))
            .font(.subheadline.weight(.medium))
            .padding(.horizontal, 14).padding(.vertical, 8)
            .background(on ? EP.green : Color.white)
            .foregroundStyle(on ? Color.white : Color.primary)
            .clipShape(Capsule())
            .overlay(Capsule().stroke(on ? Color.clear : EP.hairline, lineWidth: 1))
    }

    private func pickedWords(_ pickedPage: SessionPage) -> String? {
        SeriesWords.state(for: pickedPage.bookings.map { booking in
            SeriesWords.Mine(playerId: booking.playerId, playerName: pickedPage.family.first(where: { $0.id == booking.playerId })?.displayName ?? "", status: booking.status)
        }, myPlayerId: session.account?.playerId)
    }

    private func startWeekly() {
        guard !wStarted else { return }
        wStarted = true
        let wanted = page.bookingPlayerSelection(navigator.takeResume { if case .session(let id, _) = $0, id == lead.id || id == page.session.id { true } else { false } }?.playerIds ?? [])
        wPlayers = !wanted.isEmpty ? wanted : family.count == 1 ? [family[0].id] : []
    }

    private func resumeWeekly() {
        guard let resume = navigator.resume, !resume.backAfterAddingChild, case .session(let id, _) = resume.link, id == page.session.id else { return }
        guard !resume.playerIds.isEmpty else { return }
        let wanted = page.bookingPlayerSelection(resume.playerIds)
        guard page.paysPerLesson || wanted.count == resume.playerIds.count else { return }
        navigator.resume = nil
        wPlayers = wanted
        if let chosen = resume.method { wMethod = chosen }
    }

    private func weeklyDoneToast(result: BookingCreated) -> String? {
        let dates = (wQuote?.players ?? []).flatMap { $0.dates ?? [] }
        func at(_ id: String) -> OrderQuote.QuoteDate? { dates.first { $0.sessionId == id } }
        let booked = result.bookings.compactMap { at($0.sessionId) }
        let waitlisted = (result.waitlisted ?? []).compactMap { at($0.sessionId) }
        return SeriesBooking.doneToast(booked: booked, waitlisted: waitlisted, timeZone: picked.timezone)
    }

    private func bookWeekly(ask: OrderQuote.Ask?, sent: Bool = false) {
        if visitor {
            visitorSignUp?.start(Resume(link: .session(id: picked.id), method: wChosen?.method))
            return
        }
        guard let until, !page.paysPerLesson || (ask?.playerIds.count ?? wPlayers.count) == 1 else { return }
        wPending = true
        let captured = checkoutScope(session)
        Task {
            defer { wPending = false }
            let input = CreateBookingInput(sessionId: picked.id, playerIds: ask?.playerIds ?? wPlayers, useCredit: false,
                                           method: wChosen?.method, requestId: wRequestId,
                                           waitlistPlayerIds: ask?.waitlistPlayerIds ?? [], requestPlayerIds: ask?.requestPlayerIds ?? [],
                                           repeat: RepeatInput(untilDate: until), repeatVersion: wQuote?.repeatVersion,
                                           sent: sent ? true : nil, seenTotalCents: wQuote?.totalCents)
            let result: BookingCreated
            do throws(APIError) {
                result = try await session.api.run(.createBooking, input)
            } catch {
                if error.reason == "version_changed" { wAsking = false }
                if error.reason == "version_changed" || error.reason == "amount_changed", let input = wQuoteInput {
                    wQuote = try? await session.api.run(.quoteOrder, input)
                }
                session.handle(error)
                toasts.error(error)
                if error.reason == "rating_or_tier_missing", let player = page.family.first(where: { $0.id == error.detail("playerId") }) ?? wSelected.first(where: { $0.needsRatingOrTier == true }) {
                    wAddingLevel = player
                }
                return
            }
            wRequestId = UUID().uuidString
            guard captured != nil, checkoutScope(session) == captured else { return }
            if let reported = result.reported {
                toasts.success("You paid \(VamoFormat.money(reported.totalCents)) · waiting for \(BookingReschedule.coachFirst(picked.providerName))")
            }
            if let waitlisted = result.waitlisted, !waitlisted.isEmpty, let done = weeklyDoneToast(result: result) {
                toasts.success(done)
            } else if let message = result.message, !message.isEmpty { toasts.success(message) }
            let link = AppLink.parse(result.manageUrl)
            if case .booking(let bookingId, _) = link, !result.bookings.isEmpty {
                navigator.recordJustBooked(JustBooked(prepaidUsed: false, reported: result.reported != nil), bookingId: bookingId)
            }
            if let url = result.checkoutUrl {
                if case .booking(let bookingId, _) = link,
                   let page = HostedPage.booking(url: url, bookingId: bookingId, capturedViewer: captured, session: session) {
                    wAfterCheckout = link
                    wCheckout = page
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


private struct InviteReviewCard: View {
    let players: [InvitedPlayer]
    let selfPlayerId: String?
    @Environment(Navigator.self) private var navigator

    var body: some View {
        Card {
            Text("Invited").font(.headline)
            if let line = FindCardText.invitedHoldLine(players: players, selfPlayerId: selfPlayerId), !line.isEmpty {
                Text(line).font(.subheadline).foregroundStyle(SagePaint.secondaryText)
            }
            if let bookingId = players.first?.bookingId {
                Button("Review invite") { navigator.open(.booking(id: bookingId, token: nil), isProvider: false) }
                    .buttonStyle(EPProminent())
                    .controlSize(.large)
                    .accessibilityIdentifier("book.reviewInvite")
            }
        }
        .accessibilityIdentifier("book.invited")
    }
}
