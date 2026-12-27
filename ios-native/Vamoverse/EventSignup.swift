import SwiftUI
import VamoKit

struct EventSignUpSheet: View {
    let page: EventPublic
    let optionId: String?
    let linkCode: String?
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
        self.linkCode = partnerCode
        self.done = done
        _family = State(initialValue: page.family)
        _partnerCode = State(initialValue: partnerCode ?? "")
        _partnerMode = State(initialValue: partnerCode == nil ? "looking" : "code")
        let pickable = page.family.filter { $0.attend == nil || $0.attend == "pick" }.map(\.playerId)
        let wanted = playerIds.filter(pickable.contains)
        _playerIds = State(initialValue: wanted)
    }

    private var members: [EventPublic.FamilyMember] { playerIds.compactMap { id in family.first { $0.playerId == id } } }

    private var codePartnerLabel: String {
        if let invite = page.partnerInvite, invite.valid, let link = linkCode, !link.isEmpty, partnerCode == link {
            return "Play with \(invite.partnerName)"
        }
        return "Play with the partner who invited you"
    }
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

    private var spotsNotice: String? {
        if let signed = members.first(where: { $0.attend == "signed_up" }) {
            let first = signed.displayName.split(separator: " ").first.map(String.init) ?? signed.displayName
            return OverbookGuard.alreadySignedUp(name: first)
        }
        let booking = members.filter { m in m.options.first { $0.optionId == options[m.playerId] }.map { !$0.inviteOpen && $0.waitlist != true } ?? true }
        let pickedOptions = Set(booking.compactMap { options[$0.playerId] })
        let free = pickedOptions.compactMap { id in page.options.first { $0.id == id }?.seatsLeft }.min()
        guard let free else { return nil }
        return OverbookGuard.notice(ticked: booking.count, spotsLeft: free)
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
    private var anyWaitlist: Bool { members.contains { m in m.options.first { $0.optionId == options[m.playerId] }.map { $0.waitlist && !$0.inviteOpen } ?? false } }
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
                    if let spotsNotice {
                        Text(spotsNotice).font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                            .accessibilityIdentifier("signup.spotsNotice")
                    }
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
                        Text("This option is full. You’re joining the waitlist. Nothing is charged.").font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                    }
                    if members.count == 1, let optionId = firstOptionId, isDoubles(optionId) {
                        Section {
                            Picker("Partner", selection: $partnerMode) {
                                Text("Find me a partner").tag("looking")
                                Text("You’ll send your partner a link after signing up").tag("link")
                                if !partnerCode.isEmpty { Text(codePartnerLabel).tag("code") }
                            }
                            .pickerStyle(.inline).labelsHidden()
                            if partnerMode == "code" { FormField("Partner code", text: $partnerCode, capitalization: .none, autocorrect: false) }
                        } header: { SageCopy {
                            Text("Doubles partner")
                        } } footer: { SageCopy {
                            Text("Each player signs up and pays. After signing up you get a link to send your partner; the organizers pair anyone still looking before the draw.")
                        } }
                    }
                    if !free && !payOptions.isEmpty && !usesPaySheet && !anyWaitlist {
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
                            Toggle("You agree to the waiver", isOn: $agree)
                                .toggleStyle(VamoToggleStyle())
                                .accessibilityIdentifier("signup.agree")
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
                quote = try? await session.api.run(.quoteOrder, quoteInput)
            }
        }
        .toastLayer(toasts)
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
        .disabled((taken || ineligible) && !on)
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
                let open = e?.eligible == true || e?.waitlist == true || e?.inviteOpen == true
                let picked = options[member.playerId] == option.id
                let bare = e?.inviteOpen == true || EventSpots.unlimited(eventCapacity: page.event.capacity, groupCapacity: option.groupCapacity)
                Button { if open { options[member.playerId] = option.id } } label: {
                    HStack(alignment: .firstTextBaseline, spacing: 10) {
                        Image(systemName: picked ? "checkmark.circle.fill" : "circle")
                            .foregroundStyle(picked ? Color.accentColor : open ? Color.secondary : Color.secondary.opacity(0.4))
                        VStack(alignment: .leading, spacing: 2) {
                            Text((option.publicLine ?? option.line).map { bare ? EventSpots.withoutSeats($0) : $0 } ?? option.label).foregroundStyle(.primary)
                            if option.publicLine == nil && option.line == nil { Text(bare ? option.priceText : option.priceText + " · " + EventText.seats(option)).font(.caption).foregroundStyle(SagePaint.secondaryText) }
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
        if let optionId, member.options.contains(where: { $0.optionId == optionId && ($0.eligible || $0.waitlist || $0.inviteOpen) }) {
            options[member.playerId] = optionId
            return
        }
        let open = page.options.filter { option in member.options.contains { $0.optionId == option.id && ($0.eligible || $0.waitlist || $0.inviteOpen) } }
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
        guard !members.isEmpty, entries.count == members.count, photoConsent != nil, !members.contains(where: \.needsRatingOrTier), spotsNotice == nil else { return false }
        if !usesPaySheet, !anyWaitlist, !free && payOptions.count > 1 && payWith == nil { return false }
        if page.waiver != nil { return agree && !signature.trimmingCharacters(in: .whitespaces).isEmpty }
        return true
    }

    private func refresh() async {
        if let fresh = try? await session.api.run(.getEvent, EventIdInput(eventId: page.event.id)) { family = fresh.family }
    }

    private func signupTerms(hostFirst: String) -> CampSignupTermsData? {
        guard page.event.kind == "camp", !members.isEmpty else { return nil }
        var children: [CampSignupTermsChild] = []
        for m in members {
            guard let optionId = options[m.playerId], let option = page.options.first(where: { $0.id == optionId }) else { return nil }
            let starts = option.dayIds.compactMap { id in page.days.first { $0.id == id }?.startsAt }
            guard let first = starts.min() else { return nil }
            children.append(CampSignupTermsChild(name: m.displayName, priceCents: option.currentPriceCents, firstStart: first))
        }
        return CampSignupTermsData(fullRefundDaysBefore: page.event.refund.fullRefundDaysBefore, lateRefundPct: page.event.refund.lateRefundPct, timeZone: page.event.timezone, coachFirst: hostFirst, children: children)
    }

    private func submit() {
        guard spotsNotice == nil else { return }
        guard let photoConsent else { return }
        let waiver = page.waiver.map { RegisterInput.Waiver(waiverId: $0.id, signatureName: signature.trimmingCharacters(in: .whitespaces)) }
        let hostFirst = page.hosts.first?.name.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        let input = RegisterInput(eventId: page.event.id, requestId: requestId, method: free || anyWaitlist ? nil : payWith?.method, photoConsent: photoConsent, waiver: waiver, entries: entries)
        if usesPaySheet {
            let names = ListFormatter.localizedString(byJoining: members.map(\.displayName))
            let host = page.hosts.first?.name.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
            let first = host.split(separator: " ").first.map(String.init) ?? host
            signupPay = EventSignupPay(title: page.event.title, subtitle: names.isEmpty ? nil : names, payeeFirst: first, input: input, signupTerms: page.event.kind == "camp" ? signupTerms(hostFirst: first) : nil)
            return
        }
        saving = true
        Task {
            defer { saving = false }
            do throws(APIError) {
                let result = try await session.api.run(.registerForEvent, input)
                requestId = UUID().uuidString
                done(result)
            } catch {
                if error.reason == "not_enough_spots" || error.reason == "already_booked" {
                    await refresh()
                    return
                }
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

private struct DayQuotePreview: Equatable {
    let dayId: String
    let quote: CancelQuote
}

struct ChosenDaySection: View {
    let chosen: ChosenDay

    var body: some View {
        Section {
            LabeledContent("Day", value: chosen.day).accessibilityIdentifier("campday.day")
            LabeledContent("Status", value: chosen.status).accessibilityIdentifier("campday.status")
        }
        .font(.subheadline)
    }
}

struct RegistrationRouter: View {
    let registrationId: String
    let token: String?
    var day: String? = nil
    @Environment(SessionStore.self) private var session

    var body: some View {
        Loaded(load: { () async throws(APIError) in try await session.api.run(.getRegistration, RegistrationInput(registrationId: registrationId, token: token)) },
               otherAccountTitle: "This sign-up is on another account") { d, _ in
            if d.registration.status == "invited" {
                EventScreen(eventId: d.registration.eventId, optionId: d.registration.optionId.isEmpty ? nil : d.registration.optionId, partnerCode: nil)
            } else {
                RegistrationScreen(registrationId: registrationId, token: token, day: day, preloaded: d)
            }
        }
    }
}

struct RegistrationScreen: View {
    let registrationId: String
    let token: String?
    let day: String?
    @State private var preloaded: RegistrationDetail?
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @State private var checkout: HostedPage?
    @State private var paySheet: PaySheetSource?
    @State private var dayQuote: DayQuotePreview?
    @State private var previewingDay: String?
    @State private var showDayQuestion = false
    @State private var wholeQuote: CancelQuote?
    @State private var showWholeQuestion = false
    @State private var confirmCancel = false
    @State private var busy = false
    @State private var another: EventPublic?
    @State private var anotherResult: Registered?
    @State private var anotherCheckout: HostedPage?
    @State private var anotherLink: AppLink?
    @State private var anotherPlayerIds: [String] = []
    @State private var familyPage: EventPublic?
    @State private var joining = false
    @State private var joined = false
    @Environment(Navigator.self) private var navigator

    init(registrationId: String, token: String?, day: String? = nil, preloaded: RegistrationDetail? = nil) {
        self.registrationId = registrationId
        self.token = token
        self.day = day
        _preloaded = State(initialValue: preloaded)
    }

    var body: some View {
        Loaded(load: { () async throws(APIError) in
            if let ready = preloaded { preloaded = nil; return ready }
            return try await session.api.run(.getRegistration, RegistrationInput(registrationId: registrationId, token: token))
        },
               otherAccountTitle: "This sign-up is on another account") { d, reload in
            ScrollViewReader { proxy in
            List {
                if let chosen = ChosenDay(id: day, in: d.days, timeZone: d.event.timezone) { ChosenDaySection(chosen: chosen) }
                if joined {
                    Section {
                        Text(joinConfirmLine(d)).font(.subheadline).accessibilityIdentifier("registration.joined")
                    }
                }
                if d.refundedCents > 0 && d.paymentStopped?.reason == "spot_taken" && ["expired", "waitlisted"].contains(d.registration.status) {
                    Section {
                        Text("The last spot was just taken. We refunded your payment in full.").font(.subheadline).accessibilityIdentifier("registration.refunded")
                    }
                }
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
                        Text(d.ownLine ?? "\(d.registration.playerName) · \(d.groupLine ?? d.registration.optionLabel)").font(.subheadline)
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
                            if let place = d.event.locationName {
                                Text(place).font(.caption).foregroundStyle(SagePaint.secondaryText)
                            }
                        }
                    }
                    if !d.photoConsent { StatusBadge(text: Labels.shared.photoNo, variant: "warning") }
                }
                if d.registration.status == "expired" && (d.paymentStopped?.lines?.isEmpty == false || (d.refundedCents > 0 && d.paymentStopped?.reason == "spot_taken")) {
                    Section {
                        if !(d.refundedCents > 0 && d.paymentStopped?.reason == "spot_taken"), let lines = d.paymentStopped?.lines {
                            ForEach(lines, id: \.self) { line in
                                Text(line).font(.subheadline)
                            }
                            .accessibilityIdentifier("registration.stopped")
                        }
                        if d.canJoinWaitlist != false {
                            Button { Task { await joinWaitlist(d, reload) } } label: { Text(joining ? "Joining…" : "Join the waitlist").frame(maxWidth: .infinity) }
                                .buttonStyle(EPProminent())
                                .disabled(joining)
                                .accessibilityIdentifier("registration.joinWaitlist")
                        }
                    }
                }
                Section {
                    if d.registration.paymentStatus == "charging" {
                        Text("Charging your card…").font(.subheadline).foregroundStyle(SagePaint.secondaryText).accessibilityIdentifier("registration.charging")
                    } else if d.access == "owner" && ["held", "offered"].contains(d.registration.status) {
                        Button { Task { await pay(.eventCheckout, title: d.event.title, subtitle: balancePaySubtitle(d)) } } label: { Text(d.registration.status == "offered" ? "Take the spot and pay" : "Pay to confirm").frame(maxWidth: .infinity) }
                            .buttonStyle(EPProminent()).accessibilityIdentifier("registration.pay")
                    }
                    if d.registration.paymentStatus == "charging" {
                    } else if let how = d.howToPay, d.access == "owner" {
                        if let line = PayWords.line(d.order, payFor: d.payFor, how: how, balanceCents: d.balanceDueCents) {
                            Text(line).font(.subheadline.weight(.medium)).accessibilityIdentifier("registration.order")
                        }
                        if how.payNow {
                            Button { Task { await pay(.eventBalance, title: d.event.title, subtitle: balancePaySubtitle(d)) } } label: { Text("Pay \(VamoFormat.money(d.balanceDueCents > 0 ? d.balanceDueCents : how.amountCents))").frame(maxWidth: .infinity) }
                                .buttonStyle(EPProminent())
                                .accessibilityIdentifier("registration.payBalance")
                        } else {
                            HowToPayCard(how: how, othersBehindDisclosure: true, directPayEnabled: false, item: "\(d.event.title) · \(d.payFor?.playersText ?? d.registration.playerName)") { await markSent($0, order: d.order, detail: d, reload) }
                                .listRowInsets(EdgeInsets())
                                .listRowBackground(Color.clear)
                        }
                    } else if d.balanceDueCents > 0 {
                        if let quote = d.payByCard {
                            PayByCardButton(quote: quote, id: "registration.payBalance") { Task { await pay(.eventBalance, title: d.event.title, subtitle: balancePaySubtitle(d)) } }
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
                    if d.access == "owner" && d.notice == nil {
                        if let page = familyPage {
                            let signed = Set(page.myRegistrations.filter { ["held", "confirmed", "waitlisted", "offered"].contains($0.status) }.compactMap(\.playerId))
                            let candidates = SignUpAnotherCopy.candidates(family: page.family, signedUp: signed, optionId: d.registration.optionId)
                            let rejoin = candidates.count == 1 && SignUpAnotherCopy.droppedOut(registrations: page.myRegistrations, playerId: candidates[0].playerId)
                            if let title = SignUpAnotherCopy.label(candidates: candidates, rejoin: rejoin) {
                                Button(title) {
                                    anotherPlayerIds = rejoin ? [candidates[0].playerId] : []
                                    Task { await signUpAnother(eventId: d.event.id) }
                                }
                                .disabled(busy)
                                .accessibilityIdentifier("registration.another")
                            }
                        } else {
                            Button("Sign up another child") { Task { await signUpAnother(eventId: d.event.id) } }
                                .disabled(busy)
                                .accessibilityIdentifier("registration.another")
                        }

                    }
                }
                Section(header: SageHeader("Days")) {
                    ForEach(d.days.sorted { $0.startsAt < $1.startsAt }) { day in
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
                        }
                    }
                }
                if let terms = d.cancelTerms, d.access == "owner" {
                    Section {
                        Text("Cancel: \(terms.summary)").font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                        Button(role: .destructive) {
                            if d.registration.status == "waitlisted" { confirmCancel = true } else { Task { await previewWholeCancel(d, reload) } }
                        } label: { Text(d.event.kind == "match" ? "Cancel spot" : "Cancel sign-up").foregroundStyle(SagePaint.destructive) }.accessibilityIdentifier("registration.cancel")
                    }
                    .alert("Cancel this sign-up?", isPresented: $confirmCancel) {
                        Button("Keep it", role: .cancel) {}
                        Button("Cancel sign-up", role: .destructive) { Task { await cancel(reload) } }
                    } message: { Text(terms.summary) }
                }
            }
            .disabled(busy)
            .refreshable { await reload() }
            .onAppear { Task { await resumeAnother(eventId: d.event.id) } }
            .task(id: d.event.id) {
                if d.access == "owner", familyPage == nil {
                    familyPage = try? await session.api.run(.getEvent, EventIdInput(eventId: d.event.id))
                }
            }
            .overlay { cancelOverlays(detail: d, reload: reload) }
            .checkoutSession($checkout) { _ in Task { await reload() } }
            .sheet(item: $paySheet) { source in
                PackPaySheet(source: source, paid: { await reload() }) { url in
                    checkout = HostedPage(url: url)
                }
            }
            .sheet(item: $another, onDismiss: {
                anotherPlayerIds = []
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
                EventSignUpSheet(page: page, playerIds: anotherPlayerIds) { result in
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
        if let started = await perform(session, toasts, refresh: false, { () async throws(APIError) in try await session.api.run(.startThread, StartThreadInput(providerId: providerId)) }) {
            navigator.open(.conversation(id: started.threadId), isProvider: session.account?.isProvider ?? false)
        }
    }

    private func signUpAnother(eventId: String) async {
        busy = true
        defer { busy = false }
        another = await perform(session, toasts, refresh: false, { () async throws(APIError) in try await session.api.run(.getEvent, EventIdInput(eventId: eventId)) })
    }

    private func resumeAnother(eventId: String) async {
        guard session.account != nil, another == nil, let resume = navigator.resume, resume.openSignUp,
              !resume.backAfterAddingChild, case .event(let id, _, _, _) = resume.link, id == eventId else { return }
        guard let page: EventPublic = await perform(session, toasts, refresh: false, { () async throws(APIError) in try await session.api.run(.getEvent, EventIdInput(eventId: eventId)) }),
              page.viewer.eligible else { return }
        let known = Set(page.family.map(\.playerId))
        guard resume.playerIds.allSatisfy(known.contains) else { return }
        navigator.resume = nil
        anotherPlayerIds = resume.playerIds
        another = page
    }

    private func pay(_ kind: BalancePay.Kind, title: String, subtitle: String) async {
        paySheet = .balance(BalancePay(title: title, subtitle: subtitle, kind: kind, ref: registrationId, token: token))
    }

    private func joinWaitlist(_ d: RegistrationDetail, _ reload: @escaping @MainActor () async -> Void) async {
        guard !joining else { return }
        joining = true
        defer { joining = false }
        guard await perform(session, toasts, refresh: false, { () async throws(APIError) in
            try await session.api.run(.joinRegistrationWaitlist, RegistrationInput(registrationId: d.registration.id), idempotencyKey: UUID().uuidString)
        }) != nil else {
            await reload()
            return
        }
        joined = true
        await reload()
    }

    private func joinConfirmLine(_ d: RegistrationDetail) -> String {
        let self_ = d.registration.playerId != nil && d.registration.playerId == session.account?.playerId
        let name = d.registration.playerName.split(separator: " ").first.map(String.init) ?? d.registration.playerName
        if let position = d.waitlistPosition {
            return self_ ? "You’re #\(position) on the waitlist." : "\(name) is #\(position) on the waitlist."
        }
        return self_ ? "You’re on the waitlist." : "\(name) is on the waitlist."
    }

    private func balancePaySubtitle(_ d: RegistrationDetail) -> String {
        let players = d.balanceDueCents > 0 ? d.payFor?.playersText : d.order?.playersText
        return "\(players ?? d.registration.playerName) · \(d.groupLine ?? d.registration.optionLabel)"
    }

    private func canCancelDay(_ d: RegistrationDetail, _ day: EventDayView) -> Bool {
        d.access == "owner" && ["held", "confirmed", "offered"].contains(d.registration.status) && day.status == "scheduled" && day.canCancel
    }

    private func cancelOverlays(detail: RegistrationDetail, reload: @escaping @MainActor () async -> Void) -> some View {
        Group {
            if showDayQuestion, let preview = dayQuote, let day = detail.days.first(where: { $0.id == preview.dayId }) {
                MoveOverlay {
                    MoveCancelQuestionView(quote: preview.quote, sessionKind: detail.event.kind == "match" ? "tournament" : detail.event.kind, sessionTitle: detail.event.title, timeZone: detail.event.timezone, startsAt: day.startsAt, endsAt: day.endsAt, coachFirst: BookingReschedule.coachFirst(detail.hosts.first?.name ?? ""), accountPlayerId: session.account?.playerId, payMethod: detail.registration.payMethod, ask: { (ids: [String]) async throws(APIError) -> CancelQuote in try await session.api.run(.previewCancelRegistrationDays, DayCancelBulkInput(dayId: day.id, token: token, playerIds: ids)) }, send: { (req: MoveCancelSendRequest) async throws(APIError) -> BookingCancelled in try await daySend(req, dayId: day.id) }, reload: reload, onDone: { toast in
                        showDayQuestion = false
                        dayQuote = nil
                        toasts.success(toast)
                    }, onBack: {
                        showDayQuestion = false
                        dayQuote = nil
                    })
                }
            } else if showWholeQuestion, let quote = wholeQuote {
                let left = CampWholeCancel.remaining(detail.days)
                if !left.isEmpty {
                    MoveOverlay {
                        CampWholeCancelView(quote: quote, event: detail.event, pageDays: detail.days, coachFirst: BookingReschedule.coachFirst(detail.hosts.first?.name ?? ""), accountPlayerId: session.account?.playerId, ask: { (ids: [String]) async throws(APIError) -> CancelQuote in try await session.api.run(.previewCancelRegistrations, SignupCancelBulkInput(eventId: detail.registration.eventId, token: token, playerIds: ids)) }, send: { (req: MoveCancelSendRequest) async throws(APIError) -> BookingCancelled in try await wholeSend(req, eventId: detail.registration.eventId) }, reload: reload, onDone: { toast in
                            showWholeQuestion = false
                            wholeQuote = nil
                            toasts.success(toast)
                        }, onBack: {
                            showWholeQuestion = false
                            wholeQuote = nil
                        })
                    }
                }
            }
        }
    }

    private func previewDayCancel(_ day: EventDayView, _ title: String, _ reload: @escaping @MainActor () async -> Void) async {
        previewingDay = day.id
        defer { previewingDay = nil }
        busy = true
        defer { busy = false }
        if let quote = await perform(session, toasts, { () async throws(APIError) in
            try await session.api.run(.previewCancelRegistrationDays, DayCancelBulkInput(dayId: day.id, token: token))
        }) {
            dayQuote = DayQuotePreview(dayId: day.id, quote: quote)
            showDayQuestion = true
        }
    }

    private func markSent(_ method: PayMethod, order: OrderSummary?, detail: RegistrationDetail, _ reload: @escaping @MainActor () async -> Void) async {
        busy = true
        defer { busy = false }
        let payee = detail.howToPay?.payeeName ?? detail.hosts.first?.name ?? ""
        let first = payee.split(separator: " ").first.map(String.init) ?? payee
        let cents = detail.howToPay?.amountCents ?? detail.balanceDueCents
        if let ack = PackPay.cashAckMessage(method: method, scope: order != nil ? .order : .registration, coachFirst: first, amountCents: cents) {
            toasts.success(ack)
            await reload()
            return
        }
        if let order {
            if let sent = await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.markOrderSent, OrderMarkSentInput(orderId: order.id, method: method)) }) {
                if let message = sent.message { toasts.success(message) }
                else {
                    toasts.success(PackPay.doneMessage(method: method, coachFirst: first, amountCents: cents, serverMessage: nil))
                }
                await reload()
            }
            return
        }
        let input = EventMarkSentInput(registrationId: registrationId, token: token, method: method, seenAmountCents: cents)
        if await perform(session, toasts, onError: { error in
            if error.reason == "amount_changed" || error.reason == "nothing_owed" { Task { await reload() } }
        }, resolveError: { error in
            if error.reason == "amount_changed", let changed = error.detailNumber("amountCents") {
                return SentConfirmCopy.changedAmount(VamoFormat.money(changed))
            }
            if error.reason == "nothing_owed" { return SentConfirmCopy.nothingOwed }
            return error.message
        }, { () async throws(APIError) in try await session.api.run(.markRegistrationSent, input) }) != nil {
            toasts.success(PackPay.doneMessage(method: method, coachFirst: first, amountCents: cents, serverMessage: nil))
            await reload()
        }
    }

    private func daySend(_ req: MoveCancelSendRequest, dayId: String) async throws(APIError) -> BookingCancelled {
        let result: BulkDayCancelResult = try await session.api.run(.cancelRegistrationDays, DayCancelBulkInput(dayId: dayId, token: token, playerIds: req.playerIds, version: req.version, reasonKey: req.reasonKey, note: req.note), idempotencyKey: UUID().uuidString.lowercased())
        return BookingCancelled(summary: "", message: result.message)
    }

    private func wholeSend(_ req: MoveCancelSendRequest, eventId: String) async throws(APIError) -> BookingCancelled {
        let result: BulkSignupCancelResult = try await session.api.run(.cancelRegistrations, SignupCancelBulkInput(eventId: eventId, token: token, playerIds: req.playerIds, version: req.version, reasonKey: req.reasonKey, note: req.note), idempotencyKey: UUID().uuidString.lowercased())
        return BookingCancelled(summary: "", message: result.message)
    }

    private func previewWholeCancel(_ detail: RegistrationDetail, _ reload: @escaping @MainActor () async -> Void) async {
        busy = true
        defer { busy = false }
        if let quote = await perform(session, toasts, { () async throws(APIError) in
            try await session.api.run(.previewCancelRegistrations, SignupCancelBulkInput(eventId: detail.registration.eventId, token: token))
        }) {
            wholeQuote = quote
            showWholeQuestion = true
        }
    }

    private func cancel(_ reload: @escaping @MainActor () async -> Void) async {
        busy = true
        defer { busy = false }
        if let result = await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.cancelRegistration, RegistrationInput(registrationId: registrationId, token: token)) }) {
            toasts.success(result.summary)
            await reload()
        }
    }
}

private struct CampWholeCancelView: View {
    let quote: CancelQuote
    let event: EventView
    let pageDays: [EventDayView]
    let coachFirst: String
    let accountPlayerId: String?
    let ask: ([String]) async throws(APIError) -> CancelQuote
    let send: (MoveCancelSendRequest) async throws(APIError) -> BookingCancelled
    let reload: @MainActor () async -> Void
    let onDone: (String) -> Void
    let onBack: () -> Void
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @State private var live: CancelQuote
    @State private var one: CancelQuote?
    @State private var picked: String?
    @State private var pickedAll = false
    @State private var reasonKey: String?
    @State private var note = ""
    @State private var missingReason = false
    @State private var whatChanged: String?
    @State private var busy = false
    @State private var asking = false

    init(quote: CancelQuote, event: EventView, pageDays: [EventDayView], coachFirst: String, accountPlayerId: String? = nil, ask: @escaping ([String]) async throws(APIError) -> CancelQuote, send: @escaping (MoveCancelSendRequest) async throws(APIError) -> BookingCancelled, reload: @escaping @MainActor () async -> Void, onDone: @escaping (String) -> Void, onBack: @escaping () -> Void) {
        self.quote = quote
        self.event = event
        self.pageDays = pageDays
        self.coachFirst = coachFirst
        self.accountPlayerId = accountPlayerId
        self.ask = ask
        self.send = send
        self.reload = reload
        self.onDone = onDone
        self.onBack = onBack
        _live = State(initialValue: quote)
    }

    private var tournament: Bool { event.kind == "match" }
    private var player: CancelQuotePlayer? {
        if pickedAll { return nil }
        if let picked { return (one ?? live).players.first { $0.playerId == picked } }
        return live.players.count == 1 ? live.players.first : nil
    }
    private var first: String { player.map { MoveCopy.firstName($0.name) } ?? "" }
    private var others: [String] { live.players.filter { $0.playerId != player?.playerId }.map { MoveCopy.firstName($0.name) } }
    private var leaving: [CancelQuotePlayer] { pickedAll || picked == nil ? live.players : [player].compactMap { $0 } }
    private var theirDays: [EventDayView] { CampWholeCancel.days(of: leaving, onPage: pageDays) }
    private var days: [EventDayView] { CampWholeCancel.remaining(theirDays) }
    private var totalDays: Int { CampWholeCancel.countable(theirDays).count }
    private var childDays: [String]? { tournament ? nil : CampWholeCancel.childDays(players: leaving, timeZone: event.timezone) }
    private var forLabel: String { CampWholeCancel.forLabel(days: days, timeZone: event.timezone) }
    private var table: MoveCancelQuestion? {
        if pickedAll, let together = live.together {
            return CampWholeCancel.question(money: together, coachFirst: coachFirst, timeZone: event.timezone, tournament: tournament, forLabel: forLabel, takesCards: event.methods.contains("card"))
        }
        return player.map {
            CampWholeCancel.question(money: $0.money, coachFirst: coachFirst, timeZone: event.timezone, tournament: tournament,
                                     paidFor: days.first.map { VamoFormat.date($0.startsAt, timeZone: event.timezone) },
                                     forLabel: forLabel, takesCards: event.methods.contains("card"))
        }
    }
    private var title: String {
        if tournament {
            return CampWholeCancel.titleTournament(firstName: first, isSelf: player?.playerId == accountPlayerId, eventTitle: event.title)
        }
        if pickedAll {
            return CampWholeCancel.titleBoth(names: live.players.map { MoveCopy.firstName($0.name) })
        }
        return CampWholeCancel.title(playerCount: live.players.count, firstName: first)
    }
    private var childLines: [String]? {
        guard pickedAll, !tournament else { return nil }
        return CampWholeCancel.childFeeLines(players: live.players, timeZone: event.timezone)
    }
    private var what: String {
        CampWholeCancel.whatLine(eventTitle: event.title, days: days, timeZone: event.timezone, tournament: tournament)
    }

    var body: some View {
        if !pickedAll && picked == nil && live.players.count > 1 {
            MoveCancelWhoBox(sessionTitle: event.title, whatWhen: childDays.map { ([event.title] + $0).joined(separator: "\n") } ?? what,
                             rows: live.players.map { ($0.playerId, MoveCancelTable.childLine(name: MoveCopy.firstName($0.name), money: $0.money, timeZone: event.timezone, kind: tournament ? "tournament" : "camp", now: Date()), MoveCopy.firstName($0.name)) },
                             canPickAll: !tournament,
                             onPick: {
                                 if $0.count > 1 { pickedAll = true } else { choose($0) }
                             },
                             onBack: onBack)
        } else {
            questionBox
        }
    }

    private var questionBox: some View {
        if tournament, player?.money.started == true {
            return AnyView(MoveQuestionBox(title: "", titleId: "campWhole.startedTitle") {
                Text(CampWholeCancel.startedRule(coachFirst: coachFirst))
                    .font(.subheadline)
                    .accessibilityIdentifier("campWhole.started")
                MoveBoxButton(title: MoveCancelCopy.back, style: .green) {
                    goBack()
                }
                .accessibilityIdentifier("campWhole.back")
            })
        }
        return AnyView(MoveQuestionBox(title: title, titleId: "campWhole.title") {
            if let childDays {
                Text(event.title)
                    .font(.subheadline)
                    .accessibilityIdentifier("campWhole.what")
                ForEach(childDays, id: \.self) { line in
                    Text(line)
                        .font(.subheadline)
                        .accessibilityIdentifier("campWhole.childDays")
                }
            } else {
                Text(what)
                    .font(.subheadline)
                    .accessibilityIdentifier("campWhole.what")
            }
            if !tournament, childDays == nil {
                Text(CampWholeCancel.scopeLine(total: totalDays, left: days.count))
                    .font(.subheadline)
                    .accessibilityIdentifier("campWhole.scope")
            }
            if let changed = whatChanged {
                MoveWhatChangedBox(text: changed)
            }
            if let lines = childLines {
                ForEach(lines, id: \.self) { line in
                    Text(line)
                        .font(.subheadline)
                        .accessibilityIdentifier("campWhole.childLine")
                }
            } else if let rule = table?.rule, !rule.isEmpty {
                Text(rule)
                    .font(.subheadline)
                    .accessibilityIdentifier("campWhole.rule")
            }
            if let sentence = table?.sentence {
                Text(sentence)
                    .font(.subheadline)
                    .accessibilityIdentifier("campWhole.terms")
            }
            if let lines = table?.lines, !lines.isEmpty {
                MoveCancelLines(lines: lines)
            }
            MoveReasonField(reasons: MoveReasonList.ordered, selection: $reasonKey, note: $note, coachFirst: coachFirst, missingReason: missingReason)
            MoveBoxButton(title: busy && !asking ? "Sending…" : (table?.button ?? ""), style: .red, disabled: busy) { Task { await cancel() } }
                .accessibilityIdentifier("campWhole.confirm")
            MoveBoxButton(title: MoveCancelCopy.back, style: .green, disabled: busy) {
                goBack()
            }
            .accessibilityIdentifier("campWhole.back")
        })
    }

    private func goBack() {
        if live.players.count > 1 { picked = nil; pickedAll = false; one = nil; whatChanged = nil } else { onBack() }
    }

    private func choose(_ ids: [String]) {
        picked = ids.first
        one = nil
        guard ids.count < live.players.count else { return }
        busy = true
        asking = true
        Task {
            let fresh = await perform(session, toasts, refresh: false, { () async throws(APIError) in try await ask(ids) })
            busy = false
            asking = false
            guard picked == ids.first else { return }
            if let fresh { one = fresh } else { picked = nil }
        }
    }

    private func cancel() async {
        guard let reasonKey else {
            missingReason = true
            return
        }
        let ids = pickedAll ? live.players.map(\.playerId) : player.map { [$0.playerId] } ?? []
        guard !ids.isEmpty else { return }
        busy = true
        defer { busy = false }
        let request = MoveCancelSendRequest(playerIds: ids, version: (one ?? live).version, reasonKey: reasonKey, note: note.isEmpty ? nil : note)
        do throws(APIError) {
            let result = try await send(request)
            session.dataChanged()
            let remaining = pickedAll ? live.together?.remainingBillCents : player?.money.remainingBillCents
            let toast = result.message ?? CampWholeCancel.doneToast(name: pickedAll ? nil : (live.players.count > 1 ? first : nil), others: others, coachFirst: coachFirst, tournament: tournament, leftToPayCents: remaining)
            await reload()
            onDone(toast)
        } catch {
            if MoveConflict.isConflict(error), let fresh: CancelQuote = MoveConflict.value(from: error, key: "cancelQuote") {
                let oldMoney = pickedAll ? live.together : player?.money
                let freshMoney = pickedAll ? fresh.together : fresh.players.first { player?.playerId == $0.playerId }?.money
                if picked != nil {
                    if fresh.players.contains(where: { ids.contains($0.playerId) }) { one = fresh } else { live = fresh; one = nil; picked = nil }
                } else {
                    live = fresh
                    if pickedAll, fresh.players.count != ids.count { pickedAll = false }
                }
                if let oldMoney, let freshMoney {
                    whatChanged = MoveWhatChanged.line(old: oldMoney, fresh: freshMoney, kind: tournament ? "tournament" : "camp", timeZone: event.timezone)
                } else {
                    whatChanged = MoveWhatChanged.generic
                }
            } else if MoveConflict.isConflict(error) {
                await reload()
                if error.reason == "booking_cancelled" {
                    onDone(MoveCancelCopy.alreadyCancelled(noun: "sign-up"))
                } else if error.reason == "session_started" {
                    onDone(MoveCancelCopy.startedMeanwhile(coachFirst: coachFirst))
                } else {
                    onDone(MoveWhatChanged.generic)
                }
            } else {
                session.handle(error)
                toasts.error(error)
            }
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
    @State private var removePending = false

    struct Data: Sendable {
        let detail: EventDetail
        let rows: [RegistrationRow]
        let refunds: EventRefunds?
    }

    var body: some View {
        Loaded(load: { () async throws(APIError) in
            Data(detail: try await session.api.run(.getHostedEvent, EventIdInput(eventId: eventId)), rows: try await session.api.allPages(.listEventRegistrations, RegistrationsInput(eventId: eventId)), refunds: try? await session.api.run(.getEventRefunds, EventRefundsInput(eventId: eventId)))
        }) { data, reload in
            let closed = data.rows.filter(\.closed)
            List {
                if let refunds = data.refunds {
                    let empty = refunds.days.isEmpty && refunds.rows.isEmpty
                    NavigationLink(value: AppLink.eventRefunds(eventId: eventId)) {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(EventRefundCopy.title).fontWeight(.medium)
                            Text(empty ? EventRefundCopy.empty : (refunds.refundsLine ?? "")).font(.caption).foregroundStyle(SagePaint.secondaryText)
                        }
                    }
                    .disabled(empty)
                    .accessibilityIdentifier("event.refunds")
                }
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
            .overlay {
                if let row = removing {
                    let acts: [EPConfirmAction] = refundActions(row.refundOptions, tone: .destructive) { kind in Task { await remove(row, kind, reload) } }
                    EPConfirmCard.choices(
                        title: "Remove \(row.playerName)?" + (row.freedText.map { " " + $0 } ?? ""),
                        message: refundDetails(row.refundOptions),
                        actions: acts,
                        cardId: "signups.remove.confirm",
                        backId: "signups.remove.confirm.back",
                        backLabel: "Keep player",
                        onBack: { removing = nil }
                    )
                }
            }
        }
        .sheet(item: $csv) { ActivitySheet(items: [$0.url]).ignoresSafeArea() }
        .navigationBarTitleDisplayMode(.inline)
    }

    private func pair(_ row: RegistrationRow, _ other: RegistrationRow, _ reload: @escaping @MainActor () async -> Void) async {
        if await perform(session, toasts, { () async throws(APIError) in _ = try await session.api.run(.pairRegistration, PairInput(registrationId: row.registrationId, partnerRegistrationId: other.registrationId)) }) != nil {
            toasts.success("Paired \(row.playerName) and \(other.playerName)")
            await reload()
        }
    }

    private func export() async {
        guard let file = await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.exportEventRegistrations, EventIdInput(eventId: eventId)) }) else { return }
        if let url = writeShareFile(file) { csv = SharedFile(url: url) }
    }

    private func remove(_ row: RegistrationRow, _ refund: String, _ reload: @escaping @MainActor () async -> Void) async {
        guard !removePending else { return }
        removePending = true
        defer { removePending = false }
        if let result = await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.removeRegistration, RemoveRegistrationInput(registrationId: row.registrationId, refund: refund)) }) {
            removing = nil
            toasts.success(result.message ?? ("Removed" + ((result.refundedCents ?? 0) > 0 ? " and refunded \(VamoFormat.money(result.refundedCents ?? 0))" : "")))
            await reload()
        }
    }
}

private func refundChoiceParts(_ text: String) -> (label: String, detail: String?) {
    let parts = text.split(separator: ":", maxSplits: 1).map { $0.trimmingCharacters(in: .whitespaces) }
    guard parts.count == 2 else { return (text, nil) }
    return (parts[0], parts[1])
}

private func refundDetails(_ options: RefundOptions?) -> String? {
    guard let options else { return nil }
    let texts = [options.full, options.policy, options.none].compactMap { $0 }.compactMap { refundChoiceParts($0).detail }
    return texts.isEmpty ? nil : texts.joined(separator: "\n")
}

private func refundActions(_ options: RefundOptions?, tone: EPConfirmTone, run: @escaping (String) -> Void) -> [EPConfirmAction] {
    guard let options else { return [EPConfirmAction(id: "none", title: "Remove", tone: tone) { run("none") }] }
    var out = [EPConfirmAction(id: "full", title: refundChoiceParts(options.full).label, tone: tone) { run("full") }]
    if let policy = options.policy { out.append(EPConfirmAction(id: "policy", title: refundChoiceParts(policy).label, tone: tone) { run("policy") }) }
    out.append(EPConfirmAction(id: "none", title: refundChoiceParts(options.none).label, tone: tone) { run("none") })
    return out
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
                await act(Labels.shared.pay("refundSentButton")) { () async throws(APIError) in _ = try await api.run(.markRegistrationRefundSent, RegistrationIdInput(registrationId: id)) }
            })
        }
        if row.actions.markPaid {
            list.append(.markPaid(row.markPaidConfirm ?? "Mark \(row.playerName) paid?", label: row.markPaidLabel, methods: row.markPaidMethods, preferred: row.markPaidMethod) { method in
                if let result = await perform(session, toasts, { () async throws(APIError) in try await api.run(.markRegistrationPaid, MarkPaidInput(registrationId: id, method: method, seenCents: row.gotItCents)) }) {
                    toasts.markedPaid(result, session: session) { () async throws(APIError) in try await api.run(.undoMarkRegistrationPaid, RegistrationIdInput(registrationId: id)) }
                }
                await reload()
            })
        }
        if row.actions.admit == true, let label = row.admitLabel {
            list.append(RowAction(id: "admit", label: label, confirm: row.admitConfirm.map { .init(title: $0, yes: label) }) {
                if let result = await perform(session, toasts, { () async throws(APIError) in try await api.run(.admitRegistration, RegistrationIdInput(registrationId: id)) }) { toasts.success(result.message) }
                await reload()
            })
        }
        if row.owedCents > 0 && (row.actions.remind || row.remindedText != nil) {
            list.append(RowAction(id: "signup.remind", label: row.actions.remind ? Labels.shared.paymentReminderCopy("sendReminder") : row.remindedText ?? "",
                                  disabled: !row.actions.remind) {
                await act("Reminder sent") { () async throws(APIError) in _ = try await api.run(.remindToPay, RemindInput(registrationId: id)) }
            })
        }
        if row.actions.message { list.append(RowAction(id: "Message family", label: "Message family") { await message() }) }
        if row.actions.move { list.append(RowAction(id: "Move…", label: "Move…") { move() }) }
        if row.actions.waive {
            list.append(RowAction(id: "Don’t charge", label: "Don’t charge") {
                await act("No charge") { () async throws(APIError) in _ = try await api.run(.waiveRegistrationFee, RegistrationIdInput(registrationId: id)) }
            })
        }
        if row.actions.unpair == true {
            list.append(RowAction(id: "Unpair", label: "Unpair") {
                await act("Unpaired") { () async throws(APIError) in _ = try await api.run(.unpairRegistration, RegistrationIdInput(registrationId: id)) }
            })
        }
        if row.actions.withdraw {
            list.append(RowAction(id: "Remove", label: "Remove", role: .destructive) {
                await act("Removed") { () async throws(APIError) in _ = try await api.run(.withdrawRegistration, RegistrationIdInput(registrationId: id)) }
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
        if let started = await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.startThread, StartThreadInput(registrationId: row.registrationId)) }) {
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
            Loaded(load: { () async throws(APIError) in try await session.api.run(.listRegistrationMoveTargets, RegistrationIdInput(registrationId: row.registrationId)).targets }) { targets, _ in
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
            .overlay {
                if let target = choosing {
                    if target.refundChoice, let options = target.refundOptions {
                        EPConfirmCard.choices(
                            title: target.confirm,
                            message: refundDetails(options),
                            actions: refundActions(options, tone: .confirm) { start(target, $0) },
                            cardId: "move.refund.confirm",
                            backId: "move.refund.confirm.back",
                            onBack: { choosing = nil }
                        )
                    } else {
                        EPConfirmCard(
                            title: target.confirm,
                            message: nil,
                            actionLabel: "Move",
                            cardId: "move.confirm.card",
                            goId: "move.confirm.go",
                            backId: "move.confirm.back",
                            onAction: { start(target, nil) },
                            onBack: { choosing = nil },
                            actionTone: .confirm
                        )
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
                try await session.api.run(.moveRegistration, MoveRegistrationInput(registrationId: row.registrationId, toOptionId: target.optionId, refund: refund))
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
        Loaded(load: { () async throws(APIError) in try await session.api.run(.getEventAttendance, AttendanceDayInput(eventId: eventId, dayId: dayId)) }) { data, reload in
            List {
                if data.day.status == "cancelled" { ChosenDaySection(chosen: ChosenDay(data.day, timeZone: data.timezone)) }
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
        if await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.setEventAttendance, MarkAttendanceInput(registrationId: row.registrationId, dayId: dayId, status: status)) }) != nil {
            await reload()
        }
    }
}
