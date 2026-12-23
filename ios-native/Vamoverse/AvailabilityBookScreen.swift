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
    @Environment(\.dismiss) private var dismiss
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @Environment(Navigator.self) private var navigator
    @Environment(\.visitorSignUp) private var visitorSignUp
    @State private var open: OpenAvailability?
    @State private var family: [Player] = []
    @State private var failure: APIError?
    @State private var selected = ""
    @State private var confirming: OpenAvailability.Slot?
    @State private var playerId: String?
    @State private var pending = false
    @State private var requestId = UUID().uuidString
    @State private var checkout: HostedPage?
    @State private var afterCheckout: AppLink?
    @State private var sent: InviteSent?
    @State private var notice: String?
    @State private var stripPicked = false
    private enum Step { case who, pay }
    @State private var step = Step.who
    @State private var slotQuote: SlotQuote?
    @State private var method: PayMethod?
    @State private var prepaid = true

    private var visitor: Bool { session.account == nil }
    private var live: any AvailabilityBookTransport { transport ?? LiveAvailabilityBookTransport(api: session.api) }
    private var payOptions: [PayOption] { slotQuote?.payOptions ?? [] }
    private var prepaidAvailable: Bool { !visitor && (slotQuote?.credits ?? 0) > 0 }
    private var creditPays: Bool { prepaidAvailable && prepaid }
    private var chosen: PayOption? { payOptions.count == 1 ? payOptions[0] : payOptions.first { $0.method == method } }
    private var needsChoice: Bool { !creditPays && payOptions.count > 1 && chosen == nil }
    private var suggestedDefault: PayMethod? { slotQuote?.suggestedMethod.flatMap { m in payOptions.contains { $0.method == m } ? m : nil } }
    private var slotTaken: Bool { slotQuote?.bookable == false }

    private func applySuggested() { if method == nil { method = suggestedDefault } }

    private func next() {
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
                        Button("Try again") { Task { await load(from: nil) } }.buttonStyle(.borderedProminent)
                    }
                } else {
                    ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
                }
            }
        }
        .toolbar(.hidden)
        .task { await load(from: nil) }
        .onChange(of: confirming) { old, new in if old != nil && new == nil { Task { await load(from: nil) } } }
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
            if let open { confirmation(slot, open) }
        }
        .checkoutSession($checkout) { _ in
            if let link = afterCheckout { navigator.open(link, isProvider: session.account?.isProvider ?? false) }
            afterCheckout = nil
        }
    }

    private func content(_ open: OpenAvailability) -> some View {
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
        if invite != nil {
            confirming = slot
            return
        }
        if visitor {
            visitorSignUp?.start(Resume(link: .provider(slug: slug, invite: nil)))
            return
        }
        if playerId == nil { playerId = family.count == 1 ? family[0].id : nil }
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
        VStack(spacing: 0) {
                VStack(spacing: 0) {
                    EPModalTitleBand(title: invite != nil ? "Confirm" : kindTitle)
                    List {
                Section {
                    VStack(alignment: .leading, spacing: 4) {
                        if let invite {
                            Text("For \(InviteOptions.who(invite.player))").font(.subheadline)
                                .accessibilityIdentifier("book.for")
                            Text(open.provider.name).font(.headline)
                            Text("\(VamoFormat.weekdayTime(slot.startsAt, timeZone: open.timezone)) · \(Int((slot.endsAt.timeIntervalSince(slot.startsAt) / 60).rounded())) min")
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
                            Text(slot.priceText).font(.subheadline.weight(.bold))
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
                            Button { playerId = player.id } label: {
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
                    }
                }
                if invite == nil && step == .pay {
                    Section(header: SageHeader("How you’ll pay")) {
                        if prepaidAvailable {
                            PrepaidOptionRow(left: slotQuote?.credits ?? 0, selected: creditPays) { prepaid = true }
                        }
                        if !payOptions.isEmpty && (payOptions.count > 1 || prepaidAvailable) {
                            PayOptionPicker(options: payOptions, selection: Binding { creditPays ? "" : (chosen?.method ?? "") } set: { picked in
                                method = picked
                                prepaid = false
                            }, showsFee: false)
                        }
                    }
                    .accessibilityIdentifier("book.pay")
                }
                if invite == nil && step == .who {
                    Section(header: SageHeader("Price")) {
                        EPGroupedCard {
                            HStack {
                                Text("Price").font(.subheadline)
                                Spacer(minLength: 8)
                                Text(slot.priceText).font(.subheadline.weight(.bold))
                            }
                            .accessibilityElement(children: .combine)
                            .accessibilityIdentifier("book.price")
                            EPCardDivider()
                            HStack {
                                Text("Total").font(.subheadline.weight(.semibold))
                                Spacer(minLength: 8)
                                if step == .pay, let total = chosen?.totalCents {
                                    Text(VamoFormat.money(total)).font(.subheadline.weight(.semibold))
                                } else {
                                    Text(slot.priceText).font(.subheadline.weight(.semibold))
                                }
                            }
                            .accessibilityElement(children: .combine)
                            .accessibilityIdentifier("book.total")
                        }
                    }
                }
                VStack(spacing: 8) {
                    if invite == nil && step == .pay {
                        Button { step = .who } label: { Text("Back").frame(maxWidth: .infinity) }
                            .buttonStyle(.bordered)
                            .accessibilityIdentifier("book.back")
                    }
                    Button { if invite != nil { sendInvite(slot, open) } else if step == .who { next() } else { book(slot) } } label: { Text(pending ? (invite != nil ? "Inviting…" : "Booking…") : (invite != nil ? "Invite" : step == .who ? "Next" : "Book")).frame(maxWidth: .infinity, minHeight: 44) }
                        .buttonStyle(EPButtonStyle(role: .primary, minHeight: 47))
                        .disabled(pending || (invite == nil && ((step == .who && (family.count > 1 && playerId == nil)) || (step == .pay && !visitor && needsChoice) || slotTaken)))
                        .accessibilityIdentifier(invite != nil ? "invite.submit" : (step == .who ? "book.next" : "book.submit"))
                }
                .padding(.horizontal, 16)
                .padding(.vertical, 8)
                .background(EP.white)
            }
            .sagePush()
            .task(id: slot.slotToken) {
                guard invite == nil else { return }
                slotQuote = try? await session.api.run(.quoteOpenTime, SlotQuoteInput(slotToken: slot.slotToken))
            }
            }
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
        } catch {
            if open == nil { failure = error }
        }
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
            let input = BookTimeInput(slotToken: slot.slotToken, playerId: playerId, useCredit: creditPays ? true : nil, method: creditPays ? nil : chosen?.method, requestId: requestId)
            let result: BookingCreated
            do throws(APIError) {
                result = try await live.bookTime(input)
            } catch {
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
            confirming = nil
            guard captured != nil, checkoutScope(session) == captured else { return }
            let link = AppLink.parse(result.manageUrl)
            if let url = result.checkoutUrl, case .booking(let bookingId, _) = link,
               let page = HostedPage.booking(url: url, bookingId: bookingId, capturedViewer: captured, session: session) {
                afterCheckout = link
                checkout = page
            } else {
                navigator.open(link, isProvider: session.account?.isProvider ?? false)
            }
        }
    }
}
