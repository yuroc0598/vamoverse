import SwiftUI
import VamoKit

struct EventSignUpSheet: View {
    let page: EventPublic
    let optionId: String?
    let done: (_ registered: Registered) -> Void
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @Environment(Navigator.self) private var navigator
    @Environment(\.dismiss) private var dismiss
    @State private var playerIds: [String]
    @State private var options: [String: String] = [:]
    @State private var photoConsent: Bool?
    @State private var signupPay: EventSignupPay?
    @State private var agree = false
    @State private var signature = ""
    @State private var addingLevel: Player?
    @State private var saving = false
    @State private var family: [EventPublic.FamilyMember]
    @State private var partnerMode = "looking"
    @State private var partnerCode: String
    @State private var method: PayMethod?
    @State private var quote: OrderQuote?
    @State private var requestId = UUID().uuidString

    init(page: EventPublic, partnerCode: String? = nil, playerIds: [String] = [], optionId: String? = nil, done: @escaping (_ registered: Registered) -> Void) {
        self.page = page
        self.optionId = optionId
        self.done = done
        _family = State(initialValue: page.family)
        _partnerCode = State(initialValue: partnerCode ?? "")
        _partnerMode = State(initialValue: partnerCode == nil ? "looking" : "code")
        let pickable = page.family.filter { $0.attend == nil || $0.attend == "pick" }.map(\.playerId)
        let wanted = playerIds.filter(pickable.contains)
        _playerIds = State(initialValue: wanted.isEmpty && pickable.count == 1 ? pickable : wanted)
    }

    private var members: [EventPublic.FamilyMember] { playerIds.compactMap { id in family.first { $0.playerId == id } } }
    private var noEligibleChoices: Bool { !family.contains { $0.attend == nil || $0.attend == "pick" } }
    private var noChoiceReason: String {
        let signed = family.filter { $0.attend == "signed_up" }
        if signed.count == 1, let name = signed.first?.displayName {
            return "\(name) is already signed up, and no one else is eligible."
        }
        if !signed.isEmpty {
            return "\(signed.map(\.displayName).joined(separator: ", ")) are already signed up, and no one else is eligible."
        }
        return "No one is eligible to sign up."
    }
    private var entries: [OrderEntry] {
        members.compactMap { m in
            guard let optionId = options[m.playerId], !optionId.isEmpty else { return nil }
            guard isDoubles(optionId), members.count == 1 else { return OrderEntry(playerId: m.playerId, optionId: optionId) }
            let code = partnerCode.trimmingCharacters(in: .whitespaces)
            if partnerMode == "code" && !code.isEmpty { return OrderEntry(playerId: m.playerId, optionId: optionId, partnerCode: code) }
            return OrderEntry(playerId: m.playerId, optionId: optionId, lookingForPartner: partnerMode == "looking" ? true : nil)
        }
    }
    private var firstOptionId: String? { members.first.flatMap { options[$0.playerId] } }
    private func isDoubles(_ optionId: String) -> Bool { page.options.first { $0.id == optionId }?.division?.format == "doubles" }
    private var free: Bool { page.event.methods.isEmpty }
    private var payOptions: [PayOption] { firstOptionId.flatMap { id in page.options.first { $0.id == id }?.payOptions } ?? [] }
    private var payWith: PayOption? {
        payOptions.count == 1 ? payOptions[0] : payOptions.first { $0.method == method }
    }
    private var anyWaitlist: Bool { members.contains { m in m.options.first { $0.optionId == options[m.playerId] }?.waitlist == true } }
    private var singleOptionId: String? {
        let ids = Set(entries.map(\.optionId))
        return ids.count == 1 ? ids.first : nil
    }
    private var usesPaySheet: Bool {
        !free && !anyWaitlist && !members.isEmpty && entries.count == members.count && singleOptionId != nil
            && entries.allSatisfy { $0.partnerCode == nil && $0.lookingForPartner == nil }
    }
    private var quoteInput: OrderQuoteInput? {
        guard !free, !entries.isEmpty, entries.count == members.count else { return nil }
        return OrderQuoteInput(eventId: page.event.id, entries: entries.map { OrderEntry(playerId: $0.playerId, optionId: $0.optionId) }, method: payWith?.method)
    }

    var body: some View {
        NavigationStack {
            Form {
                Section(header: SageHeader("Who’s attending?")) {
                    ForEach(family.filter { $0.attend != "hidden" }) { m in memberRow(m) }
                    HStack {
                        Text("Adding a child?").font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                        Button("Add them in Family") {
                            navigator.resume = Resume(link: .event(id: page.event.id, partner: partnerCode.isEmpty ? nil : partnerCode), playerIds: playerIds, openSignUp: true, backAfterAddingChild: true)
                            dismiss()
                            navigator.open(.family(welcome: false), isProvider: session.account?.isProvider ?? false)
                        }
                        .accessibilityIdentifier("signup.addChild")
                            .font(.subheadline).buttonStyle(.borderless)
                    }
                }
                ForEach(members) { member in optionSection(member) }
                if !members.isEmpty {
                    if anyWaitlist {
                        Text("This \(Labels.shared.eventOptionNoun(page.event.kind)) is full: you’ll join the waitlist and we’ll tell you when a spot opens.").font(.subheadline).foregroundStyle(SagePaint.attention)
                    }
                    if members.count == 1, let optionId = firstOptionId, isDoubles(optionId) {
                        Section {
                            Picker("Partner", selection: $partnerMode) {
                                Text("Find me a partner").tag("looking")
                                Text("You’ll send your partner a link after signing up").tag("link")
                                if !partnerCode.isEmpty { Text("Play with the partner who invited you").tag("code") }
                            }
                            .pickerStyle(.inline).labelsHidden()
                            if partnerMode == "code" { FormField("Partner code", text: $partnerCode, capitalization: .none, autocorrect: false) }
                        } header: { SageCopy {
                            Text("Doubles partner")
                        } } footer: { SageCopy {
                            Text("Each player signs up and pays. After signing up you get a link to send your partner; the organizers pair anyone still looking before the draw.")
                        } }
                    }
                    if !free && !payOptions.isEmpty && !usesPaySheet {
                        Section(header: SageHeader("How you’ll pay")) {
                            if payOptions.count > 1 {
                                PayOptionPicker(options: payOptions, selection: Binding { method ?? "" } set: { method = $0 }, showsFee: false)
                            }
                            QuoteLines(quote: quote)
                        }
                    }
                    Section {
                        Picker("Photos", selection: $photoConsent) {
                            Text("Yes, photos are fine").tag(Optional(true))
                            Text("No photos").tag(Optional(false))
                        }
                        .pickerStyle(.inline)
                        .labelsHidden()
                        .accessibilityIdentifier("signup.photos")
                    } header: { SageCopy {
                        Text("Photo consent: may the organizers photograph \(members.count > 1 ? "these players" : "this player")?")
                    } } footer: { SageCopy {
                        Text("Organizers may take photos at the \(Labels.shared.eventNoun(page.event.kind)). If you say no, they’re told and \(whoText) won’t be photographed.")
                    } }
                    if let waiver = page.waiver {
                        Section(header: SageHeader("Waiver (version \(waiver.version))")) {
                            ScrollView { Text(waiver.body).font(.subheadline).frame(maxWidth: .infinity, alignment: .leading) }.frame(maxHeight: 220)
                            Toggle("You agree to the waiver", isOn: $agree).accessibilityIdentifier("signup.agree")
                            FormField("Type your full name to sign", text: $signature, contentType: .name, capitalization: .words)
                        }
                    }
                }
                Section {
                    Button(saving ? Labels.shared.eventCopy("registering", fallback: "Registering…") : buttonLabel, action: submit)
                        .frame(maxWidth: .infinity)
                        .disabled(!ready || saving)
                        .accessibilityIdentifier("signup.submit")
                }
            }
            .sagePush()
            .scrollDismissesKeyboard(.interactively)
            .dismissKeyboardOnTapOutside()
            .navigationTitle(page.event.title)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } } }
            .sheet(item: $addingLevel) { player in
                NavigationStack {
                    Form { PlayerProfileForm(player: player) { addingLevel = nil; await refresh() } }
                        .sagePush()
                        .navigationTitle(player.displayName)
                        .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Cancel") { addingLevel = nil } } }
                }
            }
            .sheet(item: $signupPay) { pay in
                PackPaySheet(source: .signup(pay), paid: {}, checkout: { _ in }) { result in
                    requestId = UUID().uuidString
                    done(result)
                }
            }
            .onAppear {
                if signature.isEmpty { signature = session.account?.displayName ?? "" }
                for m in members { pickDefault(m) }
            }
            .onChange(of: playerIds) { _, _ in
                for m in members { pickDefault(m) }
                if photoConsent == nil { photoConsent = members.first?.lastPhotoConsent }
            }
            .task(id: quoteInput) {
                guard let quoteInput else { quote = nil; return }
                quote = try? await session.api.run(.ordersQuote, quoteInput)
            }
        }
    }

    private var whoText: String {
        let kids = members.filter(\.junior).map(\.displayName)
        if members.count == 1, let only = members.first { return only.junior ? only.displayName : "you" }
        return kids.count == members.count ? ListFormatter.localizedString(byJoining: kids) : "they"
    }

    private func memberRow(_ m: EventPublic.FamilyMember) -> some View {
        let name = m.junior ? m.displayName : "\(m.displayName) (you)"
        let on = playerIds.contains(m.playerId)
        let taken = m.attend == "signed_up"
        let ineligible = m.attend == "not_eligible"
        return Button {
            if on { playerIds.removeAll { $0 == m.playerId } } else { playerIds.append(m.playerId) }
        } label: {
            HStack(spacing: 8) {
                Image(systemName: on ? "checkmark.circle.fill" : "circle").foregroundStyle(on ? Color.accentColor : Color.secondary)
                Avatar(name: m.displayName, photoUrl: m.player.photoUrl, size: 28).accessibilityHidden(true)
                Text(taken ? "\(name) · \(m.attendText ?? "Already signed up")" : ineligible ? "\(name) · \(m.attendText ?? "Not eligible")" : name).foregroundStyle(taken || ineligible ? .secondary : .primary)
                Spacer()
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .disabled(taken || ineligible)
        .accessibilityAddTraits(on ? .isSelected : [])
        .accessibilityIdentifier("signup.player.\(m.displayName)")
    }

    private func optionSection(_ member: EventPublic.FamilyMember) -> some View {
        Section {
            if member.needsRatingOrTier {
                Text(Labels.shared.levelGate("addForPlayer", ["name": member.displayName])).font(.subheadline)
                Button("Add it") { addingLevel = member.player }.buttonStyle(.bordered)
            }
            ForEach(page.options) { option in
                let e = member.options.first { $0.optionId == option.id }
                let open = e?.eligible == true || e?.waitlist == true
                let picked = options[member.playerId] == option.id
                Button { if open { options[member.playerId] = option.id } } label: {
                    HStack(alignment: .firstTextBaseline, spacing: 10) {
                        Image(systemName: picked ? "checkmark.circle.fill" : "circle")
                            .foregroundStyle(picked ? Color.accentColor : open ? Color.secondary : Color.secondary.opacity(0.4))
                        VStack(alignment: .leading, spacing: 2) {
                            Text(option.publicLine ?? option.line ?? option.label).foregroundStyle(.primary)
                            if option.publicLine == nil && option.line == nil { Text(option.priceText + " · " + EventText.seats(option)).font(.caption).foregroundStyle(SagePaint.secondaryText) }
                            if let e, !e.eligible, let message = e.message { Text(message).font(.caption).foregroundStyle(SagePaint.attention) }
                        }
                        Spacer()
                    }
                    .contentShape(Rectangle())
                }
                .disabled(!open)
                .accessibilityAddTraits(picked ? .isSelected : [])
                .accessibilityIdentifier(members.count > 1 ? "signup.option.\(member.displayName).\(option.label)" : "signup.option.\(option.label)")
            }
        } header: { SageCopy {
            Text(members.count > 1 ? "\(member.displayName): \(Labels.shared.eventOptionNoun(page.event.kind))" : VamoFormat.upperFirst(Labels.shared.eventOptionNoun(page.event.kind)))
        } }
    }

    private func pickDefault(_ member: EventPublic.FamilyMember) {
        guard options[member.playerId] == nil else { return }
        if let optionId, member.options.contains(where: { $0.optionId == optionId && ($0.eligible || $0.waitlist) }) {
            options[member.playerId] = optionId
            return
        }
        let open = page.options.filter { option in member.options.contains { $0.optionId == option.id && ($0.eligible || $0.waitlist) } }
        if page.options.count == 1 || open.count == 1 { options[member.playerId] = (page.options.count == 1 ? page.options[0] : open[0]).id }
    }

    private var buttonLabel: String {
        if members.isEmpty, noEligibleChoices { return noChoiceReason }
        if members.isEmpty { return Labels.shared.payCopy("pickWho", fallback: "Pick who’s playing") }
        let register = Labels.shared.eventCopy("register", fallback: "Register")
        guard entries.count == members.count else { return register }
        if anyWaitlist { return "Join the waitlist" }
        guard !usesPaySheet, !free, let pay = payWith, pay.method == "card", let quote else { return register }
        return "\(Labels.shared.eventCopy("registerAndPay", fallback: "Register and pay")) \(quote.totalText)"
    }

    private var ready: Bool {
        guard !members.isEmpty, entries.count == members.count, photoConsent != nil, !members.contains(where: \.needsRatingOrTier) else { return false }
        if !usesPaySheet, !free && payOptions.count > 1 && payWith == nil { return false }
        if page.waiver != nil { return agree && !signature.trimmingCharacters(in: .whitespaces).isEmpty }
        return true
    }

    private func refresh() async {
        if let fresh = try? await session.api.run(.eventsView, EventIdInput(eventId: page.event.id)) { family = fresh.family }
    }

    private func submit() {
        guard let photoConsent else { return }
        let waiver = page.waiver.map { RegisterInput.Waiver(waiverId: $0.id, signatureName: signature.trimmingCharacters(in: .whitespaces)) }
        let hostFirst = page.hosts.first?.name.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        let input = RegisterInput(eventId: page.event.id, requestId: requestId, method: free ? nil : payWith?.method, photoConsent: photoConsent, waiver: waiver, entries: entries)
        if usesPaySheet {
            let names = ListFormatter.localizedString(byJoining: members.map(\.displayName))
            let host = page.hosts.first?.name.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
            let first = host.split(separator: " ").first.map(String.init) ?? host
            signupPay = EventSignupPay(title: page.event.title, subtitle: names.isEmpty ? nil : names, payeeFirst: first, input: input)
            return
        }
        saving = true
        Task {
            defer { saving = false }
            do throws(APIError) {
                let result = try await session.api.run(.eventsRegister, input)
                requestId = UUID().uuidString
                done(result)
            } catch {
                session.handle(error)
                toasts.warn(PackPay.bookingRefusal(error, coach: hostFirst), seconds: 6)
                if error.reason == "waiver_outdated" { await refresh() }
                if error.reason == "rating_or_tier_missing", let player = members.first(where: { $0.playerId == error.detail("playerId") })?.player ?? members.first(where: \.needsRatingOrTier)?.player {
                    addingLevel = player
                }
            }
        }
    }
}

struct RegistrationScreen: View {
    let registrationId: String
    let token: String?
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @State private var checkout: HostedPage?
    @State private var paySheet: PaySheetSource?
    @State private var dayPreview: SignupDayCancel?
    @State private var previewingDay: String?
    @State private var confirmCancel = false
    @State private var busy = false
    @State private var another: EventPublic?
    @State private var anotherResult: Registered?
    @State private var anotherCheckout: HostedPage?
    @State private var anotherLink: AppLink?
    @Environment(Navigator.self) private var navigator

    var body: some View {
        Loaded(load: { () async throws(APIError) in try await session.api.run(.eventsRegistration, RegistrationInput(registrationId: registrationId, token: token)) },
               otherAccountTitle: "This sign-up is on another account") { d, reload in
            ScrollViewReader { proxy in
            List {
                if let notice = d.notice {
                    Text(notice).font(.subheadline).listRowBackground(SagePaint.successFill).accessibilityIdentifier("registration.notice").id("registration.notice")
                }
                if let claim = d.claimState {
                    Section {
                        Text(claim.text).font(.subheadline).accessibilityIdentifier("registration.claimState").id("registration.claimState")
                        if let label = claim.messageLabel {
                            Button(label) { Task { await messageCoach(claim.providerId) } }
                        }
                    }
                }
                Section {
                    Text(d.headline.title).font(.title3.bold()).accessibilityIdentifier("registration.headline").id("registration.headline")
                    if let moved = d.movedTo {
                        NavigationLink(value: AppLink.registration(id: moved.registrationId, token: nil)) {
                            Text(Labels.shared.event("movedTo", ["option": moved.optionLabel])).font(.subheadline.weight(.medium))
                        }
                        .accessibilityIdentifier("registration.movedTo")
                    }
                    HStack(spacing: 8) {
                        Avatar(name: d.registration.playerName, photoUrl: d.playerPhotoUrl, size: 24).accessibilityHidden(true)
                        Text("\(d.registration.playerName) · \(d.groupLine ?? d.registration.optionLabel)").font(.subheadline)
                    }
if let partner = d.partnerName {
                        HStack(spacing: 8) {
                            Avatar(name: partner, photoUrl: d.partnerPhotoUrl, size: 24).accessibilityHidden(true)
                            Text(partner).font(.subheadline)
                        }
                        .accessibilityIdentifier("registration.partner")
                    }
                    if d.registration.paymentStatus == "paid_external" {
                        Text(Labels.shared.paymentLabel(d.registration.paymentStatus, method: d.registration.payMethod)).font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                            .accessibilityIdentifier("registration.payment")
                    }
                    NavigationLink(value: AppLink.event(id: d.event.id)) {
                        VStack(alignment: .leading) {
                            Text(d.event.title).fontWeight(.medium)
                            Text([EventText.dateRange(d.event.startDate, d.event.endDate), d.event.locationName].compactMap { $0 }.joined(separator: " · ")).font(.caption).foregroundStyle(SagePaint.secondaryText)
                        }
                    }
                    if !d.photoConsent { StatusBadge(text: Labels.shared.photoNo, variant: "warning") }
                }
                Section {
                    if d.registration.paymentStatus == "charging" {
                        Text("Charging your card…").font(.subheadline).foregroundStyle(SagePaint.secondaryText).accessibilityIdentifier("registration.charging")
                    } else if d.access == "owner" && ["held", "offered"].contains(d.registration.status) {
                        Button { Task { await pay(.eventsCheckout, title: d.event.title, subtitle: balancePaySubtitle(d)) } } label: { Text(d.registration.status == "offered" ? "Take the spot and pay" : "Pay to confirm").frame(maxWidth: .infinity) }
                            .buttonStyle(.borderedProminent).accessibilityIdentifier("registration.pay")
                    }
                    if d.registration.paymentStatus == "charging" {
                    } else if let how = d.howToPay, d.access == "owner" {
                        if let order = d.order {
                            Text("\(order.playersText) · \(order.totalText)").font(.subheadline.weight(.medium)).accessibilityIdentifier("registration.order")
                        }
                        if how.payNow {
                            Button { Task { await pay(.eventsPayBalance, title: d.event.title, subtitle: balancePaySubtitle(d)) } } label: { Text("Pay \(VamoFormat.money(d.balanceDueCents > 0 ? d.balanceDueCents : how.amountCents))").frame(maxWidth: .infinity) }
                                .buttonStyle(.borderedProminent)
                                .accessibilityIdentifier("registration.payBalance")
                        } else {
                            HowToPayCard(how: how, othersBehindDisclosure: true, directPayEnabled: false) { await markSent($0, order: d.order, detail: d, reload) }
                                .listRowInsets(EdgeInsets())
                                .listRowBackground(Color.clear)
                        }
                    } else if d.balanceDueCents > 0 {
                        if let quote = d.payByCard {
                            PayByCardButton(quote: quote, id: "registration.payBalance") { Task { await pay(.eventsPayBalance, title: d.event.title, subtitle: balancePaySubtitle(d)) } }
                        } else {
                            Text("\(VamoFormat.money(d.balanceDueCents)) left to pay. Please pay by cash, Venmo or Zelle.").font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                        }
                    }
                    if let paid = VamoFormat.paidLine(paidCents: d.paidCents, refundedCents: d.refundedCents) {
                        Text(paid).font(.subheadline).foregroundStyle(SagePaint.secondaryText).accessibilityIdentifier("registration.paid")
                    }
                    RefundNotes(direct: d.refundDirect, sent: d.refundSent, id: "registration")
                    if let link = d.partnerLink.flatMap(URL.init(string:)) {
                        Text("Partner link").font(.subheadline.weight(.semibold))
                        ShareLink(item: link) { Label("Send your partner the link", systemImage: "square.and.arrow.up") }
                        Text(Labels.shared.draw("partnerLinkHint")).font(.caption).foregroundStyle(SagePaint.secondaryText)
                    }
                    if d.access == "owner" {
                        Button("Sign up another child") { Task { await signUpAnother(eventId: d.event.id) } }
                            .disabled(busy)
                            .accessibilityIdentifier("registration.another")
                    }
                }
                Section(header: SageHeader("Days")) {
                    ForEach(d.days) { day in
                        VStack(alignment: .leading, spacing: 6) {
                            HStack {
                                Text(VamoFormat.sessionRange(start: day.startsAt, end: day.endsAt, timeZone: d.event.timezone)).font(.subheadline)
                                    .strikethrough(day.status == "cancelled")
                                if day.status == "cancelled" { StatusBadge(text: "Cancelled", variant: "error") }
                                Spacer(minLength: 0)
                                if canCancelDay(d, day) {
                                    if previewingDay == day.id {
                                        ProgressView().controlSize(.small)
                                            .accessibilityIdentifier("registration.dayCancelling.\(day.id)")
                                    } else {
                                        Button("Cancel", role: .destructive) { Task { await previewDayCancel(day, d.event.title, reload) } }
                                            .buttonStyle(.bordered).controlSize(.small)
                                            .disabled(busy)
                                            .accessibilityIdentifier("registration.dayCancel.\(day.id)")
                                    }
                                }
                            }
                            if let preview = dayPreview, preview.dayId == day.id {
                                Card {
                                    Text(SessionCancelCopy.playerTitle(kind: "camp")).font(.headline)
                                        .accessibilityIdentifier("registration.dayCancelTitle")
                                    Text(SessionCancelCopy.campDayMessage(rule: preview.rule, refundLine: preview.refundLine))
                                        .font(.subheadline).fixedSize(horizontal: false, vertical: true)
                                        .accessibilityIdentifier("registration.dayCancelRule")
                                    HStack {
                                        Button(role: .destructive) { Task { await cancelDay(preview, hostName: d.hosts.first?.name ?? "", reload) } } label: { Text(SessionCancelCopy.playerConfirm(kind: "camp")).frame(maxWidth: .infinity) }
                                            .buttonStyle(.borderedProminent)
                                            .disabled(busy)
                                            .accessibilityIdentifier("registration.dayCancelConfirm")
                                        Button { dayPreview = nil } label: { Text("Back").frame(maxWidth: .infinity) }
                                            .buttonStyle(.bordered)
                                            .accessibilityIdentifier("registration.dayCancelBack")
                                    }
                                }
                            }
                        }
                    }
                }
                if let terms = d.cancelTerms, d.access == "owner" {
                    Section {
                        Text("Cancel: \(terms.summary)").font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                        Button(role: .destructive) { confirmCancel = true } label: { Text("Cancel this sign-up").foregroundStyle(SagePaint.destructive) }.accessibilityIdentifier("registration.cancel")
                    }
                    .alert("Cancel this sign-up?", isPresented: $confirmCancel) {
                        Button("Keep it", role: .cancel) {}
                        Button("Cancel sign-up", role: .destructive) { Task { await cancel(reload) } }
                    } message: { Text(terms.summary) }
                }
            }
            .disabled(busy)
            .refreshable { await reload() }
            .checkoutSession($checkout) { _ in Task { await reload() } }
            .sheet(item: $paySheet) { source in
                PackPaySheet(source: source, paid: { await reload() }) { url in
                    checkout = HostedPage(url: url)
                }
            }
            .sheet(item: $another, onDismiss: {
                guard let result = anotherResult else { return }
                anotherResult = nil
                let link = AppLink.parse(result.manageUrl)
                if let url = result.checkoutUrl {
                    anotherLink = link
                    anotherCheckout = HostedPage(url: url)
                } else {
                    navigator.replaceTop(with: link, isProvider: session.account?.isProvider ?? false)
                }
            }) { page in
                EventSignUpSheet(page: page) { result in
                    anotherResult = result
                    another = nil
                }
            }
            .checkoutSession($anotherCheckout) { _ in
                if let link = anotherLink { navigator.replaceTop(with: link, isProvider: session.account?.isProvider ?? false) }
                anotherLink = nil
            }
            .onChange(of: [d.notice ?? "", d.claimState?.text ?? "", d.headline.title, d.registration.status, d.registration.paymentStatus]) { _, _ in
                let top = d.notice != nil ? "registration.notice" : d.claimState != nil ? "registration.claimState" : "registration.headline"
                withAnimation { proxy.scrollTo(top, anchor: .top) }
            }
            }
        }
        .navigationBarTitleDisplayMode(.inline)
    }

    private func messageCoach(_ providerId: String) async {
        if let started = await perform(session, toasts, refresh: false, { () async throws(APIError) in try await session.api.run(.messagesStart, StartThreadInput(providerId: providerId)) }) {
            navigator.open(.conversation(id: started.threadId), isProvider: session.account?.isProvider ?? false)
        }
    }

    private func signUpAnother(eventId: String) async {
        busy = true
        defer { busy = false }
        another = await perform(session, toasts, refresh: false, { () async throws(APIError) in try await session.api.run(.eventsView, EventIdInput(eventId: eventId)) })
    }

    private func pay(_ command: Command<RegistrationInput, CheckoutLink>, title: String, subtitle: String) async {
        let kind: BalancePay.Kind = command.name == "events.checkout" ? .eventCheckout : .eventBalance
        paySheet = .balance(BalancePay(title: title, subtitle: subtitle, kind: kind, ref: registrationId, token: token))
    }

    private func balancePaySubtitle(_ d: RegistrationDetail) -> String {
        "\(d.registration.playerName) · \(d.groupLine ?? d.registration.optionLabel)"
    }

    private func canCancelDay(_ d: RegistrationDetail, _ day: EventDayView) -> Bool {
        d.access == "owner" && ["held", "confirmed", "offered"].contains(d.registration.status) && day.status == "scheduled" && day.canCancel
    }

    private func previewDayCancel(_ day: EventDayView, _ title: String, _ reload: @escaping @MainActor () async -> Void) async {
        previewingDay = day.id
        defer { previewingDay = nil }
        busy = true
        defer { busy = false }
        if let preview = await perform(session, toasts, { () async throws(APIError) in
            try await session.api.run(.eventsCancelSignupDayPreview, SignupDayCancelInput(registrationId: registrationId, dayId: day.id, token: token))
        }) {
            dayPreview = preview
        }
    }

    private func cancelDay(_ preview: SignupDayCancel, hostName: String, _ reload: @escaping @MainActor () async -> Void) async {
        busy = true
        defer { busy = false }
        if await perform(session, toasts, { () async throws(APIError) in
            try await session.api.run(.eventsCancelSignupDay, SignupDayCancelInput(registrationId: registrationId, dayId: preview.dayId, token: token))
        }) != nil {
            dayPreview = nil
            toasts.success(SessionCancelCopy.campDayCancelToast(hostName: hostName))
            await reload()
        }
    }

    private func markSent(_ method: PayMethod, order: OrderSummary?, detail: RegistrationDetail, _ reload: @escaping @MainActor () async -> Void) async {
        busy = true
        defer { busy = false }
        if let order {
            if let sent = await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.ordersMarkSent, OrderMarkSentInput(orderId: order.id, method: method)) }) {
                if let message = sent.message { toasts.success(message) }
                else {
                    let payee = detail.howToPay?.payeeName ?? detail.hosts.first?.name ?? ""
                    let first = payee.split(separator: " ").first.map(String.init) ?? payee
                    toasts.success(PackPay.doneMessage(method: method, coachFirst: first, amountCents: detail.howToPay?.amountCents ?? detail.balanceDueCents, serverMessage: nil))
                }
                await reload()
            }
            return
        }
        let input = EventMarkSentInput(registrationId: registrationId, token: token, method: method)
        if await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.eventsMarkSent, input) }) != nil {
            let payee = detail.howToPay?.payeeName ?? detail.hosts.first?.name ?? ""
            let first = payee.split(separator: " ").first.map(String.init) ?? payee
            toasts.success(PackPay.doneMessage(method: method, coachFirst: first, amountCents: detail.howToPay?.amountCents ?? detail.balanceDueCents, serverMessage: nil))
            await reload()
        }
    }

    private func cancel(_ reload: @escaping @MainActor () async -> Void) async {
        busy = true
        defer { busy = false }
        if let result = await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.eventsCancelRegistration, RegistrationInput(registrationId: registrationId, token: token)) }) {
            toasts.success(result.summary)
            await reload()
        }
    }
}

struct EventSignupsScreen: View {
    let eventId: String
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @Environment(Navigator.self) private var navigator
    @State private var csv: SharedFile?
    @State private var moving: RegistrationRow?
    @State private var removing: RegistrationRow?

    struct Data: Sendable {
        let detail: EventDetail
        let rows: [RegistrationRow]
    }

    var body: some View {
        Loaded(load: { () async throws(APIError) in
            Data(detail: try await session.api.run(.eventsGet, EventIdInput(eventId: eventId)), rows: try await session.api.run(.eventsRegistrations, RegistrationsInput(eventId: eventId)))
        }) { data, reload in
            let closed = data.rows.filter(\.closed)
            List {
                if data.rows.isEmpty { Text("No sign-ups yet.").font(.subheadline).foregroundStyle(SagePaint.secondaryText) }
                ForEach(data.rows.filter { !$0.closed }) { row in
                    SignupRow(row: row, timeZone: data.detail.event.timezone, reload: reload, move: { moving = row }, remove: { removing = row })
                    if row.actions.pair == true {
                        let others = data.rows.filter { $0.id != row.id && $0.optionId == row.optionId && $0.lookingForPartner == true && $0.partnerRegistrationId == nil }
                        if !others.isEmpty {
                            Menu("Pair \(row.playerName) with…") {
                                ForEach(others) { other in
                                    Button(other.playerName) { Task { await pair(row, other, reload) } }
                                }
                            }
                            .font(.subheadline)
                        }
                    }
                }
                if !closed.isEmpty {
                    Section(header: SageHeader("Cancelled")) {
                        ForEach(closed) { row in
                            SignupRow(row: row, timeZone: data.detail.event.timezone, reload: reload, move: { moving = row }, remove: { removing = row })
                        }
                    }
                }
            }
            .refreshable { await reload() }
            .navigationTitle("Sign-ups")
            .toolbar {
                if data.detail.permissions.canExport {
                    ToolbarItem(placement: .topBarTrailing) {
                        Button("Download CSV") { Task { await export() } }.accessibilityIdentifier("signups.export")
                    }
                }
            }
            .sheet(item: $moving) { row in MoveSheet(row: row) { moving = nil; Task { await reload() } } }
            .confirmationDialog(removing.map { "Remove \($0.playerName)?" + ($0.freedText.map { " " + $0 } ?? "") } ?? "", isPresented: Binding { removing != nil } set: { if !$0 { removing = nil } }, titleVisibility: .visible) {
                if let row = removing {
                    if let options = row.refundOptions {
                        Button(options.full, role: .destructive) { Task { await remove(row, "full", reload) } }
                        if let policy = options.policy { Button(policy, role: .destructive) { Task { await remove(row, "policy", reload) } } }
                        Button(options.none, role: .destructive) { Task { await remove(row, "none", reload) } }
                    } else {
                        Button("Remove", role: .destructive) { Task { await remove(row, "none", reload) } }
                    }
                }
            }
        }
        .sheet(item: $csv) { ActivitySheet(items: [$0.url]).ignoresSafeArea() }
        .navigationBarTitleDisplayMode(.inline)
    }

    private func pair(_ row: RegistrationRow, _ other: RegistrationRow, _ reload: @escaping @MainActor () async -> Void) async {
        if await perform(session, toasts, { () async throws(APIError) in _ = try await session.api.run(.eventsPair, PairInput(registrationId: row.registrationId, partnerRegistrationId: other.registrationId)) }) != nil {
            toasts.success("Paired \(row.playerName) and \(other.playerName)")
            await reload()
        }
    }

    private func export() async {
        guard let file = await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.eventsRegistrationsCsv, EventIdInput(eventId: eventId)) }) else { return }
        if let url = writeShareFile(file) { csv = SharedFile(url: url) }
    }

    private func remove(_ row: RegistrationRow, _ refund: String, _ reload: @escaping @MainActor () async -> Void) async {
        if let result = await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.eventsRemoveRegistration, RemoveRegistrationInput(registrationId: row.registrationId, refund: refund)) }) {
            toasts.success(result.message ?? ("Removed" + ((result.refundedCents ?? 0) > 0 ? " and refunded \(VamoFormat.money(result.refundedCents ?? 0))" : "")))
            await reload()
        }
    }
}

private struct SignupRow: View {
    let row: RegistrationRow
    let timeZone: String
    let reload: @MainActor () async -> Void
    let move: () -> Void
    let remove: () -> Void
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @Environment(Navigator.self) private var navigator

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 6) {
                Text(row.playerName).fontWeight(.medium)
                if row.noPhotos { StatusBadge(text: Labels.shared.photoNo, variant: "warning").accessibilityIdentifier("signup.noPhotos") }
            }
            Text([row.junior && !row.bookerName.isEmpty ? "parent \(row.bookerName)" : nil, row.age.map { "age \($0)" },
                  VamoFormat.levelSummary(ratings: row.ratings, tier: row.tier)].compactMap { $0 }.joined(separator: " · "))
                .font(.caption).foregroundStyle(SagePaint.secondaryText)
            if row.paymentStatus == "paid_external" {
                Text(Labels.shared.paymentLabel(row.paymentStatus, method: row.payMethod)).font(.caption).foregroundStyle(SagePaint.positive).accessibilityIdentifier("signup.payment")
            }
            Text("\(row.optionLabel) · \(row.statusLabel ?? row.status)" + (row.paymentText.map { " · \($0)" } ?? (row.owedCents > 0 ? " · \(VamoFormat.notPaid(row.owedCents))" : ""))
                 + (row.waiver != nil ? " · \(Labels.shared.event("waiverSigned"))" : "")
                 + (row.partnerName.map { " · with \($0)" } ?? (row.lookingForPartner == true ? " · looking for a partner" : "")))
                .font(.caption)
            SentClaimLine(claim: row.sentClaim, timeZone: timeZone, id: "signup.sentClaim")
            if let refund = row.refundDirect {
                Text(VamoFormat.refundDirect(refund)).font(.caption.weight(.medium)).foregroundStyle(SagePaint.attention).accessibilityIdentifier("signup.refundDirect")
            }
            RefundSentLine(sent: row.refundSent, id: "signup")
            RowActionBar(actions: rowActions)
        }
        .padding(.vertical, 4)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("signup.\(row.playerName)")
    }

    private var rowActions: [RowAction] {
        let id = row.registrationId
        let api = session.api
        var list: [RowAction] = []
        if row.actions.refundSent, let refund = row.refundDirect {
            list.append(RowAction(id: "refundSent", label: Labels.shared.pay("refundSentButton"),
                                  confirm: .init(title: refund.confirm ?? VamoFormat.refundDirect(refund), yes: Labels.shared.pay("refundSentYes"))) {
                await act(Labels.shared.pay("refundSentButton")) { () async throws(APIError) in _ = try await api.run(.eventsRefundSent, RegistrationIdInput(registrationId: id)) }
            })
        }
        if row.actions.markPaid {
            list.append(.markPaid(row.markPaidConfirm ?? "Mark \(row.playerName) paid?", label: row.markPaidLabel, methods: row.markPaidMethods, preferred: row.markPaidMethod) { method in
                if let result = await perform(session, toasts, { () async throws(APIError) in try await api.run(.eventsMarkPaid, MarkPaidInput(registrationId: id, method: method)) }) {
                    toasts.markedPaid(result, session: session) { () async throws(APIError) in try await api.run(.eventsUnmarkPaid, RegistrationIdInput(registrationId: id)) }
                }
                await reload()
            })
        }
        if row.actions.admit == true, let label = row.admitLabel {
            list.append(RowAction(id: "admit", label: label, confirm: row.admitConfirm.map { .init(title: $0, yes: label) }) {
                if let result = await perform(session, toasts, { () async throws(APIError) in try await api.run(.eventsAdmit, RegistrationIdInput(registrationId: id)) }) { toasts.success(result.message) }
                await reload()
            })
        }
        if row.owedCents > 0 && (row.actions.remind || row.remindedText != nil) {
            list.append(RowAction(id: "signup.remind", label: row.actions.remind ? Labels.shared.paymentReminderCopy("sendReminder") : row.remindedText ?? "",
                                  disabled: !row.actions.remind) {
                await act("Reminder sent") { () async throws(APIError) in _ = try await api.run(.moneyRemind, RemindInput(registrationId: id)) }
            })
        }
        if row.actions.message { list.append(RowAction(id: "Message family", label: "Message family") { await message() }) }
        if row.actions.move { list.append(RowAction(id: "Move…", label: "Move…") { move() }) }
        if row.actions.waive {
            list.append(RowAction(id: "Don’t charge", label: "Don’t charge") {
                await act("No charge") { () async throws(APIError) in _ = try await api.run(.eventsWaive, RegistrationIdInput(registrationId: id)) }
            })
        }
        if row.actions.unpair == true {
            list.append(RowAction(id: "Unpair", label: "Unpair") {
                await act("Unpaired") { () async throws(APIError) in _ = try await api.run(.eventsUnpair, RegistrationIdInput(registrationId: id)) }
            })
        }
        if row.actions.withdraw {
            list.append(RowAction(id: "Remove", label: "Remove", role: .destructive) {
                await act("Removed") { () async throws(APIError) in _ = try await api.run(.eventsWithdraw, RegistrationIdInput(registrationId: id)) }
            })
        }
        if row.actions.remove { list.append(RowAction(id: "Remove", label: "Remove", role: .destructive) { remove() }) }
        if let fix = row.paidFix { list += paidFixActions(fix, session: session, toasts: toasts, reload: reload) }
        return list
    }

    private func act(_ success: String, _ action: @MainActor () async throws(APIError) -> Void) async {
        if await perform(session, toasts, action) != nil {
            toasts.success(success)
            await reload()
        }
    }

    private func message() async {
        if let started = await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.messagesStart, StartThreadInput(registrationId: row.registrationId)) }) {
            navigator.open(.conversation(id: started.threadId), isProvider: session.account?.isProvider ?? false)
        }
    }
}

private struct MoveSheet: View {
    let row: RegistrationRow
    let done: () -> Void
    @State private var choosing: MoveTarget?
    @State private var moving = false
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts

    var body: some View {
        NavigationStack {
            Loaded(load: { () async throws(APIError) in try await session.api.run(.eventsMoveTargets, RegistrationIdInput(registrationId: row.registrationId)).targets }) { targets, _ in
                List(targets) { target in
                    Button { choosing = target } label: {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(target.label).foregroundStyle(target.allowed ? .primary : .secondary)
                            Text("\(VamoFormat.money(target.priceCents)) · \(target.seatsText ?? "")").font(.caption).foregroundStyle(SagePaint.secondaryText)
                            if let message = target.message { Text(message).font(.caption).foregroundStyle(SagePaint.attention) }
                        }
                    }
                    .disabled(!target.allowed || moving)
                    .accessibilityIdentifier("move.\(target.label)")
                }
                .overlay { if moving { ProgressView() } }
            }
            .confirmationDialog(choosing?.confirm ?? "", isPresented: Binding { choosing != nil } set: { if !$0 { choosing = nil } }, titleVisibility: .visible) {
                if let target = choosing {
                    if target.refundChoice, let options = target.refundOptions {
                        Button(options.full) { start(target, "full") }
                        if let policy = options.policy { Button(policy) { start(target, "policy") } }
                        Button(options.none) { start(target, "none") }
                    } else {
                        Button("Move") { start(target, nil) }
                    }
                }
            }
            .sagePush()
            .navigationTitle("Move \(row.playerName)")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Cancel", action: done).disabled(moving) } }
            .interactiveDismissDisabled(moving)
        }
    }

    private func start(_ target: MoveTarget, _ refund: String?) {
        guard !moving else { return }
        moving = true
        Task {
            defer { moving = false }
            if let result = await perform(session, toasts, { () async throws(APIError) in
                try await session.api.run(.eventsMoveRegistration, MoveRegistrationInput(registrationId: row.registrationId, toOptionId: target.optionId, refund: refund))
            }) {
                toasts.success(result.message ?? result.summary)
                done()
            }
        }
    }
}

struct EventAttendanceScreen: View {
    let eventId: String
    let dayId: String
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts

    var body: some View {
        Loaded(load: { () async throws(APIError) in try await session.api.run(.eventsAttendance, AttendanceDayInput(eventId: eventId, dayId: dayId)) }) { data, reload in
            List {
                Section(header: SageHeader(VamoFormat.dayHeading(data.day.startsAt, timeZone: data.timezone))) {
                    if data.rows.isEmpty { Text("No one is signed up for this day.").font(.subheadline).foregroundStyle(SagePaint.secondaryText) }
                    ForEach(data.rows) { row in
                        HStack {
                            Avatar(name: row.playerName, photoUrl: row.photoUrl, size: 28)
                            VStack(alignment: .leading, spacing: 2) {
                                Text(row.playerName)
                                if row.noPhotos { StatusBadge(text: Labels.shared.photoNo, variant: "warning") }
                            }
                            Spacer()
                            Picker(row.playerName, selection: Binding { row.status ?? "" } set: { value in if !value.isEmpty { Task { await mark(row, value, reload) } } }) {
                                if row.status == nil { Text("–").tag("") }
                                Text("Here").tag("present")
                                Text("Absent").tag("absent")
                            }
                            .pickerStyle(.segmented)
                            .frame(maxWidth: 200)
                            .accessibilityIdentifier("attendance.\(row.playerName)")
                        }
                    }
                }
            }
            .refreshable { await reload() }
        }
        .navigationTitle("Attendance")
    }

    private func mark(_ row: AttendanceRow, _ status: String?, _ reload: @escaping @MainActor () async -> Void) async {
        if await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.eventsMarkAttendance, MarkAttendanceInput(registrationId: row.registrationId, dayId: dayId, status: status)) }) != nil {
            await reload()
        }
    }
}
