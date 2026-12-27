import SwiftUI
import VamoKit

struct InviteContext {
    let player: InviteTargets.Player
    let coachName: String
    let methods: [PayMethod]
    let done: @MainActor () -> Void
    var pushSent: (@MainActor (InviteSent) -> Void)? = nil
}

struct AvailabilityBookScreen: View {
    let slug: String
    var role: String? = nil
    var transport: (any AvailabilityBookTransport)? = nil
    var invite: InviteContext? = nil
    var startDate: String? = nil
    var startTime: String? = nil
    var startPlayer: String? = nil
    @Environment(\.dismiss) private var dismiss
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @Environment(Navigator.self) private var navigator
    @Environment(\.visitorSignUp) private var visitorSignUp
    @State private var open: OpenAvailability?
    @State private var lessonRead: LessonAvailability?
    @State private var family: [Player] = []
    @State private var failure: APIError?
    @State private var selected = ""
    @State private var confirming: OpenAvailability.Slot?
    @State private var playerId: String?
    @State private var pending = false
    @State private var requestId = UUID().uuidString
    @State private var checkout: HostedPage?
    @State private var afterCheckout: AppLink?
    @State private var pendingFollowUp: BookFollowUp?
    @State private var pendingCheckout: BookFollowUp?
    @State private var quoteNews: String?
    @State private var sent: InviteSent?
    @State private var notice: String?
    @State private var stripPicked = false
    @State private var preselected = false
    private enum Step { case who, pay }
    @State private var step = Step.who
    @State private var slotQuote: SlotQuote?
    @State private var slotQuoteLoading = false
    @State private var slotQuoteFailed = false
    @State private var pricedSlot: OpenAvailability.Slot?
    @State private var pricedLoading = false
    @State private var pricedFailed = false
    @State private var priceRound = 0
    @State private var method: PayMethod?
    @State private var prepaid = true
    @State private var addingLevel: Player?

    private var visitor: Bool { session.account == nil }
    private var live: any AvailabilityBookTransport { transport ?? LiveAvailabilityBookTransport(api: session.api) }
    private var payOptions: [PayOption] { slotQuote?.payOptions ?? [] }
    private var prepaidAvailable: Bool { !visitor && (slotQuote?.credits ?? 0) > 0 }
    private var creditPays: Bool { prepaidAvailable && prepaid }
    private var chosen: PayOption? { payOptions.count == 1 ? payOptions[0] : payOptions.first { $0.method == method } }
    private var needsChoice: Bool { !creditPays && payOptions.count > 1 && chosen == nil }
    private var suggestedDefault: PayMethod? { slotQuote?.suggestedMethod.flatMap { m in payOptions.contains { $0.method == m } ? m : nil } }
    private var slotTaken: Bool { slotQuote?.bookable == false }
    private var slotCancelSentence: String? {
        let method: String? = creditPays ? "prepaid" : chosen?.method
        let kid: String? = {
            guard let picked = family.first(where: { $0.id == playerId }), picked.isJunior, picked.id != session.account?.playerId else { return nil }
            return InviteOptions.firstName(picked.displayName)
        }()
        return SlotCancelCopy.sentence(sentences: slotQuote?.terms?.sentences, method: method, kidFirstName: kid)
    }

    private var pickedJunior: Player? {
        guard invite == nil, !visitor, role != "hitting", let id = playerId,
              let picked = family.first(where: { $0.id == id }),
              picked.isJunior, picked.id != session.account?.playerId else { return nil }
        return picked
    }

    private func price(for player: String, like slot: OpenAvailability.Slot) async {
        priceRound += 1
        let round = priceRound
        pricedSlot = nil
        pricedLoading = true
        pricedFailed = false
        do throws(APIError) {
            let answer = try await live.open(AvailabilityOpenInput(slug: slug, role: role, from: selected.isEmpty ? nil : selected, days: selected.isEmpty ? AvailabilityBook.stripDays : 1, forPlayerId: player))
            guard round == priceRound else { return }
            guard let hit = AvailabilityBook.sameSlot(as: slot, in: answer) else {
                pricedLoading = false
                notice = "That time was just taken. Pick another time."
                confirming = nil
                return
            }
            pricedSlot = hit
            pricedLoading = false
        } catch {
            guard round == priceRound else { return }
            pricedLoading = false
            pricedFailed = true
        }
    }

    private func clearPriced() {
        priceRound += 1
        pricedSlot = nil
        pricedLoading = false
        pricedFailed = false
    }

    private func applySuggested() { if method == nil { method = suggestedDefault } }

    private func next() {
        if let junior = pickedJunior, pricedSlot == nil {
            if let slot = confirming { Task { await price(for: junior.id, like: slot) } }
            return
        }
        applySuggested()
        step = .pay
    }

    private var headerAvatar: AnyView? {
        if let invite { AnyView(Avatar(name: invite.player.displayName, photoUrl: nil, size: 26)) }
        else if let open { AnyView(Avatar(name: open.provider.name, photoUrl: open.provider.photoUrl, size: 26)) }
        else { nil }
    }

    private var headerSubtitle: String? {
        if let invite { InviteOptions.availabilityTitle(invite.player, coach: invite.coachName) }
        else { open?.provider.name }
    }

    var body: some View {
        VStack(spacing: 0) {
            EPPageHeader(title: AvailabilityBook.screenTitle, back: { dismiss() }, avatar: headerAvatar, subtitle: headerSubtitle)
            Group {
                if let open {
                    content(open)
                } else if let failure {
                    ContentUnavailableView {
                        Label(failure.code == "network" ? "Can’t reach Vamoverse" : "Something went wrong", systemImage: "exclamationmark.triangle")
                    } description: {
                        Text(failure.message)
                    } actions: {
                        Button("Try again") { Task { await load(from: nil) } }.buttonStyle(EPProminent())
                    }
                } else {
                    ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
                }
            }
        }
        .toolbar(.hidden)
        .task { await load(from: nil) }
        .onChange(of: confirming) { old, new in
            if old != nil && new == nil {
                Task { await load(from: nil) }
                if let route = BookFollowUp.flush(confirming: new, pending: pendingFollowUp) {
                    pendingFollowUp = nil
                    follow(route)
                }
            }
        }
        .navigationDestination(item: $sent) { sent in
            InviteSentScreen(sent: sent, done: { invite?.done() })
        }
        .onChange(of: sent) { _, new in
            if let new, let push = invite?.pushSent {
                sent = nil
                push(new)
            }
        }
        .navigationDestination(item: $confirming) { slot in
            if let open {
                confirmation(slot, open)
                    .onDisappear {
                        if confirming == nil { startPendingCheckout() }
                    }
            }
        }
        .bookingCheckout($checkout) { outcome in
            let link = afterCheckout
            afterCheckout = nil
            guard !outcome.isIgnored else { return }
            guard let link else { return }
            if case .booking(let bookingId, _) = link {
                Task {
                    await refetchBookingUntilSettled(bookingId: bookingId, session: session, navigator: navigator) { await load(from: nil) }
                    navigator.open(link, isProvider: session.account?.isProvider ?? false)
                }
            } else {
                navigator.open(link, isProvider: session.account?.isProvider ?? false)
            }
        }
        .sheet(item: $addingLevel) { player in
            NavigationStack {
                Form { PlayerProfileForm(player: player, showName: false) { addingLevel = nil; await refreshPlayers() } }
                    .sagePush()
                    .navigationTitle(player.displayName)
                    .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Cancel") { addingLevel = nil } } }
            }
        }
    }

    private func content(_ open: OpenAvailability) -> some View {
        Group {
            if invite == nil, let ask = lessonRead, !ask.hasOpenTimes {
                ScrollView {
                    LessonAskSection(read: ask, kind: ask.kind ?? (role == "hitting" ? "hitting" : "private"), timezone: open.timezone) {
                        Task { await load(from: nil) }
                    }
                }
                .background(EP.white.ignoresSafeArea())
            } else {
                timesContent(open)
            }
        }
        .environment(\.colorScheme, .light)
    }

    private func timesContent(_ open: OpenAvailability) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            ScrollViewReader { reader in
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 8) {
                        ForEach(AvailabilityBook.strip(open)) { day in stripButton(day) }
                    }
                    .padding(.horizontal, 16)
                    .padding(.vertical, 12)
                }
                .onChange(of: selected) { _, date in
                    if stripPicked {
                        stripPicked = false
                    } else {
                        withAnimation { reader.scrollTo(date, anchor: .center) }
                    }
                }
            }
            ScrollView {
                VStack(alignment: .leading, spacing: 12) {
                    if let notice {
                        Text(notice).font(.subheadline).accessibilityIdentifier("book.takenNotice")
                    } else if preselectMissed(open) {
                        Text("That time was just taken. Pick another time.").font(.subheadline).accessibilityIdentifier("book.takenNotice")
                    }
                    Text(AvailabilityBook.heading(selected, today: open.today)).font(.footnote.weight(.bold))
                        .accessibilityAddTraits(.isHeader)
                        .accessibilityIdentifier("book.dayHeading")
                    let slots = AvailabilityBook.liveSlots(open, on: selected, now: Business.now())
                    if slots.isEmpty {
                        Text(AvailabilityBook.emptyDay).font(.subheadline).accessibilityIdentifier("book.empty")
                        if let next = AvailabilityBook.next(open, selected: selected, now: Business.now()) {
                            Button { selected = next.date } label: { Text(next.label).frame(maxWidth: .infinity, minHeight: 44) }
                                .buttonStyle(EPButtonStyle(role: .secondary))
                                .accessibilityIdentifier("book.nextAvailable")
                        }
                    } else {
                        ForEach(slots) { slot in
                            Button { choose(slot) } label: {
                                HStack {
                                    Text(AvailabilityBook.slotRow(slot, zone: open.timezone)).font(.subheadline.weight(.bold))
                                    Spacer()
                                    Image(systemName: "chevron.right").font(.footnote.weight(.semibold)).foregroundStyle(EP.ink).accessibilityHidden(true)
                                }
                                .frame(minHeight: 44)
                                .contentShape(Rectangle())
                            }
                            .buttonStyle(.plain)
                            .accessibilityIdentifier("book.slot")
                        }
                    }
                }
                .padding(.horizontal, 16)
                .padding(.bottom, 24)
            }
        }
        .background(EP.white.ignoresSafeArea())
        .onChange(of: selected) { _, _ in notice = nil }
    }

    private func stripButton(_ day: AvailabilityBook.StripDay) -> some View {
        let on = day.date == selected
        return Button {
            stripPicked = true
            selected = day.date
        } label: {
            VStack(spacing: 2) {
                Text(day.topLabel).font(.caption2.weight(.semibold))
                Text("\(day.dayNumber)").font(.footnote.weight(.bold))
            }
            .foregroundStyle(on ? EP.white : SagePaint.secondaryText)
            .frame(width: 46, height: 52)
            .background(on ? EP.green : EP.white, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous).strokeBorder(on ? EP.green : EP.hairline, lineWidth: 1))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .id(day.date)
        .accessibilityLabel("\(day.topLabel) \(day.dayNumber)")
        .accessibilityAddTraits(on ? .isSelected : [])
        .accessibilityIdentifier("book.strip.\(day.date)")
    }

    private func choose(_ slot: OpenAvailability.Slot) {
        clearPriced()
        if invite != nil {
            confirming = slot
            return
        }
        if visitor {
            visitorSignUp?.start(Resume(link: .openTimes(slug: slug, date: selected, startsAt: VamoJSON.iso8601(slot.startsAt), playerId: nil, role: role), base: .provider(slug: slug, invite: nil)))
            return
        }
        if playerId == nil { playerId = family.count == 1 ? family[0].id : nil }
        step = .who
        confirming = slot
    }

    private var kindTitle: String { role == "hitting" ? "Paid hitting" : "Private lesson" }

    private func sheetDay(_ date: Date, zone: String) -> String {
        let weekday = VamoFormat.weekdayTime(date, timeZone: zone).split(separator: " ").first.map(String.init) ?? ""
        return weekday.isEmpty ? VamoFormat.monthDay(date, timeZone: zone) : "\(weekday), \(VamoFormat.monthDay(date, timeZone: zone))"
    }

    private func sheetRange(_ start: Date, _ end: Date, zone: String) -> String {
        let trim = { (t: String) in t.replacingOccurrences(of: ":00", with: "") }
        let shortStart = trim(VamoFormat.time(start, timeZone: zone)), shortEnd = trim(VamoFormat.time(end, timeZone: zone))
        guard shortStart.hasSuffix(" AM") || shortStart.hasSuffix(" PM"), shortStart.suffix(2) == shortEnd.suffix(2) else {
            return "\(shortStart)–\(shortEnd)"
        }
        return "\(shortStart.dropLast(3))–\(shortEnd)"
    }

    private func confirmation(_ slot: OpenAvailability.Slot, _ open: OpenAvailability) -> some View {
        let priced = pickedJunior == nil ? slot : (pricedSlot ?? slot)
        return VStack(spacing: 0) {
                VStack(spacing: 0) {
                    EPModalTitleBand(title: invite != nil ? "Send invite" : kindTitle)
                    List {
                        if let news = quoteNews {
                            Section {
                                VStack(alignment: .leading, spacing: 4) {
                                    Text(JoinQuoteLogic.whatChanged).font(.subheadline.weight(.bold))
                                    Text(news).font(.subheadline)
                                }
                                .accessibilityIdentifier("book.quoteChanged")
                            }
                        }
                Section {
                    VStack(alignment: .leading, spacing: 4) {
                        if let invite {
                            Text("For \(InviteOptions.who(invite.player))").font(.subheadline)
                                .accessibilityIdentifier("book.for")
                            Text(open.provider.name).font(.headline)
                            Text("When \(VamoFormat.weekdayTime(slot.startsAt, timeZone: open.timezone))")
                                .font(.subheadline)
                            Text("Length \(Int((slot.endsAt.timeIntervalSince(slot.startsAt) / 60).rounded())) min")
                                .font(.subheadline)
                        } else {
                            let count = playerId != nil ? 1 : max(family.count, 1)
                            Text("\(kindTitle) · \(count) player\(count == 1 ? "" : "s")").font(.headline)
                                .accessibilityIdentifier("book.kind")
                            Text("\(open.provider.name) · \(sheetDay(slot.startsAt, zone: open.timezone)) · \(sheetRange(slot.startsAt, slot.endsAt, zone: open.timezone))")
                                .font(.subheadline)
                                .accessibilityIdentifier("book.when")
                        }
                        if let court = slot.courtName { Text(court).font(.subheadline).foregroundStyle(SagePaint.secondaryText) }
                        if invite != nil {
                            Text("Price \(slot.priceText)").font(.subheadline.weight(.bold))
                        }
                        if let invite {
                            Text("\(invite.player.guardianName ?? InviteOptions.firstName(invite.player.displayName)) can accept or decline the invitation.").font(.caption).foregroundStyle(SagePaint.secondaryText)
                                .accessibilityIdentifier("book.acceptNote")
                        }
                    }
                    .accessibilityIdentifier("book.summary")
                }
                if invite == nil && step == .who {
                    Section(header: SageHeader("Who’s playing?")) {
                        ForEach(family) { player in
                            Button {
                                playerId = player.id
                                if playerId == pickedJunior?.id {
                                    Task { await price(for: player.id, like: slot) }
                                } else {
                                    clearPriced()
                                }
                            } label: {
                                HStack {
                                    Image(systemName: playerId == player.id ? "checkmark.circle.fill" : "circle").foregroundStyle(playerId == player.id ? Color.accentColor : SagePaint.secondaryText)
                                    Text(player.isJunior ? player.displayName : "\(player.displayName) (you)").foregroundStyle(.primary)
                                    Spacer()
                                }
                                .frame(minHeight: 44)
                                .contentShape(Rectangle())
                            }
                            .buttonStyle(.plain)
                            .accessibilityAddTraits(playerId == player.id ? .isSelected : [])
                            .accessibilityIdentifier("book.player.\(player.displayName)")
                        }
                        if let picked = family.first(where: { $0.id == playerId }), picked.needsRatingOrTier == true {
                            Text(Labels.shared.levelGate("addForPlayer", ["name": picked.displayName])).font(.subheadline)
                            Button("Add it") { addingLevel = picked }.buttonStyle(.bordered).accessibilityIdentifier("book.addLevel")
                        }
                    }
                }
                if invite == nil && step == .pay {
                    Section(header: SageHeader("How you’ll pay")) {
                        if slotQuoteLoading && slotQuote == nil {
                            ProgressView().frame(maxWidth: .infinity)
                                .accessibilityIdentifier("book.pay.loading")
                        } else if slotQuoteFailed && slotQuote == nil {
                            Text("Couldn’t load the ways to pay.").font(.subheadline)
                                .accessibilityIdentifier("book.pay.failed")
                            Button("Try again") { Task { await loadQuote(slot) } }
                                .buttonStyle(EPProminent())
                                .accessibilityIdentifier("book.pay.retry")
                        } else {
                            if prepaidAvailable {
                                PrepaidOptionRow(left: slotQuote?.credits ?? 0, selected: creditPays) { prepaid = true }
                            }
                            if !payOptions.isEmpty && (payOptions.count > 1 || prepaidAvailable) {
                                PayOptionPicker(options: payOptions, selection: Binding { creditPays ? "" : (chosen?.method ?? "") } set: { picked in
                                    method = picked
                                    prepaid = false
                                }, showsFee: false, showsTiming: slotQuote?.terms?.sentences["card"] == nil)
                            }
                        }
                    }
                    .accessibilityIdentifier("book.pay")
                }
                if invite == nil && step == .pay, !creditPays, let how = slotQuote?.howToPay {
                    if chosen?.method == "venmo", let handle = how.venmo?.handle {
                        Section {
                            VenmoPayBlock(title: kindTitle, handle: handle, qr: how.venmo?.qr, amountCents: slotQuote?.priceCents ?? 0, idPrefix: "book.pay")
                        }
                    } else if chosen?.method == "zelle", how.zelle?.contact != nil || how.zelle?.qr != nil {
                        Section {
                            ZellePayBlock(payeeFirst: InviteOptions.firstName(open.provider.name), contact: how.zelle?.contact, qr: how.zelle?.qr, amountCents: slotQuote?.priceCents ?? 0, idPrefix: "book.pay")
                        }
                    }
                }
                if invite == nil && step == .pay, let sentence = slotCancelSentence {
                    Section {
                        Text(sentence)
                            .font(.subheadline)
                            .accessibilityIdentifier("book.cancelSentence")
                    }
                }
                if invite == nil && (step == .who || !creditPays) {
                    Section(header: SageHeader("Price")) {
                        EPGroupedCard {
                            if pricedLoading {
                                ProgressView().frame(maxWidth: .infinity)
                                    .accessibilityIdentifier("book.price.loading")
                            } else if pricedFailed && pricedSlot == nil {
                                Text("Couldn’t load the price.").font(.subheadline)
                                    .accessibilityIdentifier("book.price.failed")
                                Button("Try again") {
                                    if let junior = pickedJunior { Task { await price(for: junior.id, like: slot) } }
                                }
                                .buttonStyle(EPProminent())
                                .accessibilityIdentifier("book.price.retry")
                            } else {
                                HStack {
                                    Text("Price").font(.subheadline)
                                    Spacer(minLength: 8)
                                    Text(priced.priceText).font(.subheadline.weight(.bold))
                                }
                                .accessibilityElement(children: .combine)
                                .accessibilityIdentifier("book.price")
                                if !creditPays {
                                    EPCardDivider()
                                    HStack {
                                        Text("Total").font(.subheadline.weight(.semibold))
                                        Spacer(minLength: 8)
                                        if step == .pay, let total = chosen?.totalCents {
                                            Text(VamoFormat.money(total)).font(.subheadline.weight(.semibold))
                                        } else {
                                            Text(priced.priceText).font(.subheadline.weight(.semibold))
                                        }
                                    }
                                    .accessibilityElement(children: .combine)
                                    .accessibilityIdentifier("book.total")
                                }
                            }
                        }
                        .foregroundStyle(EP.ink)
                    }
                }
            }
            .onAppear {
                if let junior = pickedJunior, pricedSlot == nil {
                    Task { await price(for: junior.id, like: slot) }
                }
            }
            .sagePush()
            .safeAreaInset(edge: .bottom, spacing: 0) {
                    VStack(spacing: 8) {
                        if invite == nil && step == .pay {
                            Button { step = .who } label: { Text("Back").frame(maxWidth: .infinity) }
                                .buttonStyle(.bordered)
                                .accessibilityIdentifier("book.back")
                        }
                        Button { if invite != nil { sendInvite(slot, open) } else if step == .who { next() } else { book(priced) } } label: { Text(pending ? (invite != nil ? "Sending invite…" : "Booking…") : (invite != nil ? "Send invite" : step == .who ? "Next" : "Book")).frame(maxWidth: .infinity, minHeight: 44) }
                            .buttonStyle(EPButtonStyle(role: .primary, minHeight: 47))
                            .disabled(pending || (invite == nil && ((step == .who && (family.count > 1 && playerId == nil)) || (step == .pay && !visitor && needsChoice) || (step == .pay && slotQuote == nil) || (step == .pay && !creditPays && payOptions.isEmpty && (slotQuote?.priceCents ?? 1) > 0) || slotTaken || pricedLoading || (pickedJunior != nil && pricedSlot == nil))))
                            .accessibilityIdentifier(invite != nil ? "invite.submit" : (step == .who ? "book.next" : "book.submit"))
                    }
                    .padding(.horizontal, 16)
                    .padding(.vertical, 8)
                    .background(EP.white)
            }
            .task(id: priced.slotToken) {
                guard invite == nil else { return }
                await loadQuote(priced)
            }
            }
        }

    }

    private func loadQuote(_ slot: OpenAvailability.Slot) async {
        slotQuoteLoading = true
        slotQuoteFailed = false
        slotQuote = nil
        quoteNews = nil
        defer { slotQuoteLoading = false }
        do throws(APIError) {
            slotQuote = try await session.api.run(.quoteOpenTime, SlotQuoteInput(slotToken: slot.slotToken))
        } catch {
            slotQuoteFailed = true
        }
    }

    private func load(from: String?) async {
        let input = AvailabilityOpenInput(slug: slug, role: role, from: from, days: AvailabilityBook.stripDays, forPlayerId: nil)
        do throws(APIError) {
            let result = try await live.open(input)
            open = result
            failure = nil
            if selected.isEmpty || !AvailabilityBook.strip(result).contains(where: { $0.date == selected }) { selected = result.today }
            if !visitor, invite == nil, family.isEmpty { family = (try? await session.api.allPages(.listPlayers, NoInput())) ?? [] }
            if !visitor, invite == nil {
                lessonRead = try? await session.api.run(.getLessonAvailability, LessonAvailabilityInput(slug: slug))
            }
            if !preselected {
                preselected = true
                preselect(result)
            }
        } catch {
            if open == nil { failure = error }
        }
    }

    private func preselect(_ result: OpenAvailability) {
        if invite == nil, let start = startPlayer, !start.isEmpty, family.contains(where: { $0.id == start }) {
            playerId = start
        }
        if let day = startDate, !day.isEmpty, AvailabilityBook.strip(result).contains(where: { $0.date == day }) {
            selected = day
        }
        guard let iso = startTime, let at = VamoJSON.parseDate(iso) else { return }
        if let slot = AvailabilityBook.liveSlots(result, on: selected, now: Business.now()).first(where: { $0.startsAt == at }) {
            choose(slot)
        }
    }

    private func preselectMissed(_ open: OpenAvailability) -> Bool {
        guard preselected, let iso = startTime, let at = VamoJSON.parseDate(iso),
              let day = startDate, selected == day, at > Business.now() else { return false }
        return !AvailabilityBook.liveSlots(open, on: selected, now: Business.now()).contains(where: { $0.startsAt == at })
    }

    private func refreshPlayers() async {
        if invite == nil, !visitor { family = (try? await session.api.allPages(.listPlayers, NoInput())) ?? [] }
    }

    private func sendInvite(_ slot: OpenAvailability.Slot, _ open: OpenAvailability) {
        guard let invite, !pending else { return }
        pending = true
        let request = InviteOffering.input(slot: slot, open: open, player: invite.player, methods: invite.methods)
        Task {
            defer { pending = false }
            do throws(APIError) {
                let saved = try await session.api.run(.createOffering, request)
                session.dataChanged()
                confirming = nil
                sent = InviteSent.make(player: invite.player, kind: request.kind ?? "private", slot: slot, zone: open.timezone)
                _ = saved
            } catch {
                session.handle(error)
                toasts.error(error)
            }
        }
    }

    private func book(_ slot: OpenAvailability.Slot) {
        guard !pending else { return }
        pending = true
        let captured = checkoutScope(session)
        Task {
            defer { pending = false }
            let input = BookTimeInput(slotToken: slot.slotToken, playerId: playerId, useCredit: creditPays ? true : nil, method: creditPays ? nil : chosen?.method, requestId: requestId, termsVersion: slotQuote?.termsVersion)
            let result: BookingCreated
            do throws(APIError) {
                result = try await live.bookTime(input)
            } catch {
                if error.reason == "terms_changed", let conflict = error.termsChangedConflict() {
                    requestId = UUID().uuidString
                    await loadQuote(slot)
                    quoteNews = conflict.lines.joined(separator: " ")
                    return
                }
                if error.reason == "rating_or_tier_missing", let player = family.first(where: { $0.id == error.detail("playerId") }) ?? family.first(where: { $0.id == playerId }) {
                    addingLevel = player
                    return
                }
                if error.reason == "setup_required" {
                    navigator.resume = Resume(link: .openTimes(slug: slug, date: selected, startsAt: VamoJSON.iso8601(slot.startsAt), playerId: playerId, role: role), base: .provider(slug: slug, invite: nil))
                }
                if AvailabilityBook.conflictNextDate(error) != nil {
                    confirming = nil
                    notice = error.message
                } else {
                    session.handle(error)
                    let coach = invite?.coachName ?? open?.provider.name ?? ""
                    toasts.warn(PackPay.bookingRefusal(error, coach: coach), seconds: 6)
                }
                return
            }
            requestId = UUID().uuidString
            if let first = result.bookings.first {
                navigator.recordJustBooked(JustBooked(prepaidUsed: creditPays, reported: result.reported != nil), bookingId: first.id)
            }
            if captured != nil, checkoutScope(session) == captured {
                pendingFollowUp = BookFollowUp.decide(checkoutUrl: result.checkoutUrl, link: AppLink.parse(result.manageUrl), viewer: captured)
            }
            confirming = nil
        }
    }

    private func follow(_ route: BookFollowUp) {
        switch route {
        case .link(let link):
            navigator.open(link, isProvider: session.account?.isProvider ?? false)
        case .checkout:
            pendingCheckout = route
        }
    }

    private func startPendingCheckout() {
        guard confirming == nil, let route = pendingCheckout else { return }
        pendingCheckout = nil
        guard case .checkout(let url, let bookingId, let link, let viewer) = route else { follow(route); return }
        if let page = HostedPage.booking(url: url, bookingId: bookingId, capturedViewer: viewer, session: session) {
            afterCheckout = link
            checkout = page
        } else {
            navigator.open(link, isProvider: session.account?.isProvider ?? false)
        }
    }
}
