import SwiftUI
import VamoKit

struct EventSignUpSheet: View {
    let page: EventPublic
    let done: (_ registered: Registered) -> Void
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @Environment(Navigator.self) private var navigator
    @Environment(\.dismiss) private var dismiss
    @State private var playerId = ""
    @State private var optionId = ""
    @State private var photoConsent: Bool?
    @State private var agree = false
    @State private var signature = ""
    @State private var addingLevel: Player?
    @State private var saving = false
    @State private var family: [EventPublic.FamilyMember]
    @State private var partnerMode = "looking"
    @State private var partnerCode: String
    @State private var method: PayMethod?

    init(page: EventPublic, partnerCode: String? = nil, done: @escaping (_ registered: Registered) -> Void) {
        self.page = page
        self.done = done
        _family = State(initialValue: page.family)
        _partnerCode = State(initialValue: partnerCode ?? "")
        _partnerMode = State(initialValue: partnerCode == nil ? "looking" : "code")
    }

    private var isDoubles: Bool { page.options.first { $0.id == optionId }?.division?.format == "doubles" }

    private var member: EventPublic.FamilyMember? { family.first { $0.playerId == playerId } }
    private var eligibility: EventEligibility? { member?.options.first { $0.optionId == optionId } }
    private var free: Bool { page.event.methods.isEmpty }
    private var payOptions: [PayOption] { page.options.first { $0.id == optionId }?.payOptions ?? [] }
    private var payWith: PayOption? {
        payOptions.count == 1 ? payOptions[0] : payOptions.first { $0.method == method }
    }

    var body: some View {
        NavigationStack {
            Form {
                Section("Who’s attending?") {
                    Picker("Who’s attending?", selection: $playerId) {
                        Text("Choose…").tag("")
                        ForEach(family.filter { $0.attend != "hidden" }) { m in
                            let name = m.junior ? m.displayName : "\(m.displayName) (me)"
                            if m.attend == "signed_up" {
                                Text("\(name) · \(m.attendText ?? "Already signed up")").foregroundStyle(.secondary).tag(m.playerId).selectionDisabled(true)
                            } else {
                                Text(name).tag(m.playerId)
                            }
                        }
                    }
                    .accessibilityIdentifier("signup.player")
                    HStack {
                        Text("Adding a child?").font(.subheadline).foregroundStyle(.secondary)
                        Button("Add them in Family") { dismiss(); navigator.open(.family(welcome: false), isProvider: session.account?.isProvider ?? false) }
                            .font(.subheadline).buttonStyle(.borderless)
                    }
                    if let member, member.needsRatingOrTier {
                        Text(Labels.shared.levelGate("addForPlayer", ["name": member.displayName])).font(.subheadline)
                        Button("Add it") { addingLevel = member.player }.buttonStyle(.bordered)
                    }
                }
                if let member {
                    Section(VamoFormat.upperFirst(Labels.shared.eventOptionNoun(page.event.kind))) {
                        ForEach(page.options) { option in
                            let e = member.options.first { $0.optionId == option.id }
                            Button { if e?.eligible == true || e?.waitlist == true { optionId = option.id } } label: {
                                HStack {
                                    VStack(alignment: .leading, spacing: 2) {
                                        Text(option.publicLine ?? option.line ?? option.label).foregroundStyle(.primary)
                                        if option.publicLine == nil && option.line == nil { Text(option.priceText + " · " + EventText.seats(option)).font(.caption).foregroundStyle(.secondary) }
                                        if let e, !e.eligible, let message = e.message { Text(message).font(.caption).foregroundStyle(.orange) }
                                    }
                                    Spacer()
                                    if optionId == option.id { Image(systemName: "checkmark").foregroundStyle(Color.accentColor) }
                                }
                            }
                            .disabled(!(e?.eligible == true || e?.waitlist == true))
                            .accessibilityIdentifier("signup.option.\(option.label)")
                        }
                    }
                    if let e = eligibility, e.waitlist {
                        Text("This \(Labels.shared.eventOptionNoun(page.event.kind)) is full: you’ll join the waitlist and we’ll tell you when a spot opens.").font(.subheadline).foregroundStyle(.orange)
                    }
                    if isDoubles {
                        Section {
                            Picker("Partner", selection: $partnerMode) {
                                Text("Find me a partner").tag("looking")
                                Text("I’ll send my partner a link after signing up").tag("link")
                                if !partnerCode.isEmpty { Text("Play with the partner who invited me").tag("code") }
                            }
                            .pickerStyle(.inline).labelsHidden()
                            if partnerMode == "code" { FormField("Partner code", text: $partnerCode, capitalization: .none, autocorrect: false) }
                        } header: {
                            Text("Doubles partner")
                        } footer: {
                            Text("Each player signs up and pays. After signing up you get a link to send your partner; the organizers pair anyone still looking before the draw.")
                        }
                    }
                    if !free && !payOptions.isEmpty {
                        Section("How you’ll pay") {
                            if payOptions.count > 1 {
                                PayOptionPicker(options: payOptions, selection: Binding { method ?? "" } set: { method = $0 })
                            } else {
                                Text(PayText.fee(payOptions[0].processingFeeCents)).font(.subheadline).foregroundStyle(.secondary)
                            }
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
                    } header: {
                        Text("Photo consent: may the organizers photograph this player?")
                    } footer: {
                        Text("Organizers may take photos at the \(Labels.shared.eventNoun(page.event.kind)). If you say no, they’re told and \(member.junior ? member.displayName : "you") won’t be photographed.")
                    }
                    if let waiver = page.waiver {
                        Section("Waiver (version \(waiver.version))") {
                            ScrollView { Text(waiver.body).font(.subheadline).frame(maxWidth: .infinity, alignment: .leading) }.frame(maxHeight: 220)
                            Toggle("I agree to the waiver", isOn: $agree).accessibilityIdentifier("signup.agree")
                            FormField("Type your full name to sign", text: $signature, contentType: .name, capitalization: .words)
                        }
                    }
                }
                Section {
                    Button(saving ? "Signing up…" : buttonLabel, action: submit)
                        .frame(maxWidth: .infinity)
                        .disabled(!ready || saving)
                        .accessibilityIdentifier("signup.submit")
                }
            }
            .navigationTitle(page.event.title)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } } }
            .sheet(item: $addingLevel) { player in
                NavigationStack {
                    Form { PlayerProfileForm(player: player) { addingLevel = nil; await refresh() } }
                        .navigationTitle(player.displayName)
                        .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Cancel") { addingLevel = nil } } }
                }
            }
            .onAppear {
                let pickable = family.filter { $0.attend == nil || $0.attend == "pick" }
                if playerId.isEmpty, pickable.count == 1 { playerId = pickable[0].playerId }
                if signature.isEmpty { signature = session.account?.displayName ?? "" }
            }
            .onChange(of: playerId) { _, _ in
                optionId = page.options.count == 1 ? page.options[0].id : ""
                photoConsent = member?.lastPhotoConsent
            }
        }
    }

    private var buttonLabel: String {
        guard page.options.contains(where: { $0.id == optionId }) else { return "Sign up" }
        if eligibility?.waitlist == true { return "Join the waitlist" }
        guard !free, let pay = payWith, pay.method == "card" else { return "Sign up" }
        return "Sign up and pay \(VamoFormat.money(pay.totalCents))"
    }

    private var ready: Bool {
        guard member != nil, !optionId.isEmpty, photoConsent != nil, member?.needsRatingOrTier == false else { return false }
        if !free && payOptions.count > 1 && payWith == nil { return false }
        if page.waiver != nil { return agree && !signature.trimmingCharacters(in: .whitespaces).isEmpty }
        return true
    }

    private func refresh() async {
        if let fresh = try? await session.api.run(.eventsView, EventIdInput(eventId: page.event.id)) { family = fresh.family }
    }

    private func submit() {
        guard let photoConsent else { return }
        let waiver = page.waiver.map { RegisterInput.Waiver(waiverId: $0.id, signatureName: signature.trimmingCharacters(in: .whitespaces)) }
        let partner: RegisterInput.Partner? = !isDoubles ? nil
            : partnerMode == "code" && !partnerCode.trimmingCharacters(in: .whitespaces).isEmpty ? .code(partnerCode.trimmingCharacters(in: .whitespaces))
            : partnerMode == "looking" ? .looking : nil
        let input = RegisterInput(eventId: page.event.id, optionId: optionId, playerId: playerId, photoConsent: photoConsent, waiver: waiver, partner: partner,
                                  method: free ? nil : payWith?.method)
        saving = true
        Task {
            defer { saving = false }
            do throws(APIError) {
                let result = try await session.api.run(.eventsRegister, input)
                done(result)
            } catch {
                session.handle(error)
                toasts.error(error)
                if error.reason == "waiver_outdated" { await refresh() }
                if error.reason == "rating_or_tier_missing", let player = member?.player { addingLevel = player }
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
            List {
                if let notice = d.notice {
                    Text(notice).font(.subheadline).listRowBackground(Color.green.opacity(0.12)).accessibilityIdentifier("registration.notice")
                }
                if let claim = d.claimState {
                    Section {
                        Text(claim.text).font(.subheadline).accessibilityIdentifier("registration.claimState")
                        if let label = claim.messageLabel {
                            Button(label) { Task { await messageCoach(claim.providerId) } }
                        }
                    }
                }
                Section {
                    Text(d.headline.title).font(.title3.bold()).accessibilityIdentifier("registration.headline")
                    if let moved = d.movedTo {
                        NavigationLink(value: AppLink.registration(id: moved.registrationId, token: nil)) {
                            Text(Labels.shared.event("movedTo", ["option": moved.optionLabel])).font(.subheadline.weight(.medium))
                        }
                        .accessibilityIdentifier("registration.movedTo")
                    }
                    Text("\(d.registration.playerName) · \(d.groupLine ?? d.registration.optionLabel)").font(.subheadline)
                    if d.registration.paymentStatus == "paid_external" {
                        Text(Labels.shared.paymentLabel(d.registration.paymentStatus, method: d.registration.payMethod)).font(.subheadline).foregroundStyle(.secondary)
                            .accessibilityIdentifier("registration.payment")
                    }
                    NavigationLink(value: AppLink.event(id: d.event.id)) {
                        VStack(alignment: .leading) {
                            Text(d.event.title).fontWeight(.medium)
                            Text([EventText.dateRange(d.event.startDate, d.event.endDate), d.event.locationName].compactMap { $0 }.joined(separator: " · ")).font(.caption).foregroundStyle(.secondary)
                        }
                    }
                    if !d.photoConsent { StatusBadge(text: Labels.shared.photoNo, variant: "warning") }
                }
                Section {
                    if d.registration.paymentStatus == "charging" {
                        Text("Charging your card…").font(.subheadline).foregroundStyle(.secondary).accessibilityIdentifier("registration.charging")
                    } else if d.access == "owner" && ["held", "offered"].contains(d.registration.status) {
                        Button(d.registration.status == "offered" ? "Take the spot and pay" : "Pay to confirm") { Task { await pay(.eventsCheckout) } }
                            .buttonStyle(.borderedProminent).accessibilityIdentifier("registration.pay")
                    }
                    if d.registration.paymentStatus == "charging" {
                    } else if let how = d.howToPay, d.access == "owner" {
                        if how.method == nil, let quote = d.payByCard {
                            PayByCardButton(quote: quote, id: "registration.payBalance") { Task { await pay(.eventsPayBalance) } }
                        }
                        HowToPayCard(how: how, othersBehindDisclosure: true,
                                     anotherWay: how.method != nil ? d.payByCard.map { quote in AnyView(PayByCardButton(quote: quote, id: "registration.payBalance") { Task { await pay(.eventsPayBalance) } }) } : nil) { await markSent($0, reload) }
                            .listRowInsets(EdgeInsets())
                            .listRowBackground(Color.clear)
                    } else if d.balanceDueCents > 0 {
                        if let quote = d.payByCard {
                            PayByCardButton(quote: quote, id: "registration.payBalance") { Task { await pay(.eventsPayBalance) } }
                        } else {
                            Text("\(VamoFormat.money(d.balanceDueCents)) left to pay. Please pay by cash, Venmo or Zelle.").font(.subheadline).foregroundStyle(.secondary)
                        }
                    }
                    if let paid = VamoFormat.paidLine(paidCents: d.paidCents, refundedCents: d.refundedCents) {
                        Text(paid).font(.subheadline).foregroundStyle(.secondary).accessibilityIdentifier("registration.paid")
                    }
                    RefundNotes(direct: d.refundDirect, sent: d.refundSent, id: "registration")
                    if let link = d.partnerLink.flatMap(URL.init(string:)) {
                        Text("Partner link").font(.subheadline.weight(.semibold))
                        ShareLink(item: link) { Label("Send your partner the link", systemImage: "person.2") }
                        Text(Labels.shared.draw("partnerLinkHint")).font(.caption).foregroundStyle(.secondary)
                    }
                    if d.access == "owner" {
                        Button("Sign up another child") { Task { await signUpAnother(eventId: d.event.id) } }
                            .disabled(busy)
                            .accessibilityIdentifier("registration.another")
                    }
                }
                Section("Days") {
                    ForEach(d.days) { day in
                        HStack {
                            Text(VamoFormat.sessionRange(start: day.startsAt, end: day.endsAt, timeZone: d.event.timezone)).font(.subheadline)
                                .strikethrough(day.status == "cancelled")
                            if day.status == "cancelled" { StatusBadge(text: "Cancelled", variant: "error") }
                        }
                    }
                }
                if let terms = d.cancelTerms, d.access == "owner" {
                    Section {
                        Text("Cancel: \(terms.summary)").font(.subheadline).foregroundStyle(.secondary)
                        Button("Cancel this sign-up", role: .destructive) { confirmCancel = true }.accessibilityIdentifier("registration.cancel")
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

    private func pay(_ command: Command<RegistrationInput, CheckoutLink>) async {
        busy = true
        defer { busy = false }
        if let link = await perform(session, toasts, { () async throws(APIError) in try await session.api.run(command, RegistrationInput(registrationId: registrationId, token: token)) }) {
            checkout = HostedPage(url: link.checkoutUrl)
        }
    }

    private func markSent(_ method: PayMethod, _ reload: @escaping @MainActor () async -> Void) async {
        busy = true
        defer { busy = false }
        let input = EventMarkSentInput(registrationId: registrationId, token: token, method: method)
        if await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.eventsMarkSent, input) }) != nil {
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
                if data.rows.isEmpty { Text("No sign-ups yet.").font(.subheadline).foregroundStyle(.secondary) }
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
                    Section("Cancelled") {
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
            Text([row.whoText == nil && row.junior ? "parent \(row.bookerName)" : nil, row.age.map { "age \($0)" },
                  VamoFormat.levelSummary(ratings: row.ratings, tier: row.tier)].compactMap { $0 }.joined(separator: " · "))
                .font(.caption).foregroundStyle(.secondary)
            if row.paymentStatus == "paid_external" {
                Text(Labels.shared.paymentLabel(row.paymentStatus, method: row.payMethod)).font(.caption).foregroundStyle(.green).accessibilityIdentifier("signup.payment")
            }
            Text("\(row.optionLabel) · \(row.statusLabel ?? row.status)" + (row.paymentText.map { " · \($0)" } ?? (row.owedCents > 0 ? " · \(VamoFormat.notPaid(row.owedCents))" : ""))
                 + (row.waiver != nil ? " · \(Labels.shared.event("waiverSigned"))" : "")
                 + (row.partnerName.map { " · with \($0)" } ?? (row.lookingForPartner == true ? " · looking for a partner" : "")))
                .font(.caption)
            SentClaimLine(claim: row.sentClaim, timeZone: timeZone, id: "signup.sentClaim")
            if let refund = row.refundDirect {
                Text(VamoFormat.refundDirect(refund)).font(.caption.weight(.medium)).foregroundStyle(.orange).accessibilityIdentifier("signup.refundDirect")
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
        if row.actions.notReceived {
            list.append(RowAction(id: "notReceived", label: Labels.shared.pay("notReceivedButton"),
                                  confirm: .init(title: Labels.shared.pay("notReceivedConfirm", ["player": row.playerName]), yes: Labels.shared.pay("notReceivedButton"))) {
                await act(Labels.shared.pay("notReceivedDone", ["player": row.playerName])) { () async throws(APIError) in _ = try await api.run(.eventsNotReceived, RegistrationIdInput(registrationId: id)) }
            })
        }
        if row.actions.markPaid {
            list.append(.markPaid(row.markPaidConfirm ?? "Mark \(row.playerName) paid?", methods: row.markPaidMethods, preferred: row.markPaidMethod) { method in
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
        if row.owedCents > 0 && row.sentClaim == nil && (row.actions.remind || row.remindedText != nil) {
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
                            Text("\(VamoFormat.money(target.priceCents)) · \(target.seatsText ?? "")").font(.caption).foregroundStyle(.secondary)
                            if let message = target.message { Text(message).font(.caption).foregroundStyle(.orange) }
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
                Section(VamoFormat.dayHeading(data.day.startsAt, timeZone: data.timezone)) {
                    if data.rows.isEmpty { Text("No one is signed up for this day.").font(.subheadline).foregroundStyle(.secondary) }
                    ForEach(data.rows) { row in
                        HStack {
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
