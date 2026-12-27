import SwiftUI
import VamoKit

enum EventText {
    static func kind(_ kind: String) -> String { Labels.shared.eventKind(kind) }
    static func status(_ status: String) -> String { Labels.shared.eventStatus(status) }
    static func dateRange(_ start: String?, _ end: String?) -> String? {
        guard let start, let end else { return nil }
        return VamoFormat.eventDateRange(start, end)
    }
    static func ages(_ min: Int?, _ max: Int?) -> String? { VamoFormat.ageRangeLabel(min: min, max: max) }

    static func methods(_ methods: [PayMethod]) -> String {
        methods.isEmpty ? "Free" : VamoFormat.payMethodOrder.filter(methods.contains).map(Labels.shared.payMethod).joined(separator: ", ")
    }

    static func division(_ d: DivisionView) -> String {
        [Labels.shared.divisionFormat(d.format), Labels.shared.divisionGender(d.gender), VamoFormat.ageRangeLabel(min: d.ageMin, max: d.ageMax), d.level?.label, Labels.shared.drawStatus(d.drawStatus)]
            .compactMap { $0 }.joined(separator: " · ")
    }

    static func seats(_ option: EventOptionView) -> String {
        VamoFormat.seatsLabel(taken: option.capacity - option.seatsLeft, capacity: option.capacity, waitlist: option.waitlistCount)
    }
}

struct EventRow: View {
    let event: EventCard
    var typeLine: String? = nil

    var body: some View {
        VStack(alignment: .leading, spacing: 3) {
            HStack {
                Text(event.title).font(.headline)
                Spacer()
                if event.status != "published" { StatusBadge(text: EventText.status(event.status), variant: event.status == "cancelled" ? "error" : "muted") }
            }
            if let typeLine {
                Text(typeLine).font(.caption.weight(.semibold)).foregroundStyle(SagePaint.secondaryText).accessibilityIdentifier("find.typeLine")
            }
            Text([FindTypeLine.eventKindLabelText(kind: event.kind, label: EventText.kind(event.kind), typeLine: typeLine), event.daysLabel ?? EventText.dateRange(event.startDate, event.endDate),
                  FindTypeLine.eventDayCountText(kind: event.kind, dayCount: event.dayCount, typeLine: typeLine), event.locationName]
                    .compactMap { $0 }.joined(separator: " · "))
                .font(.subheadline).foregroundStyle(SagePaint.secondaryText)
            let levels = event.levels.compactMap(\.label)
            let limits = ([EventText.ages(event.ageMin, event.ageMax)] + levels.map { Optional($0) }).compactMap { $0 }
            if !limits.isEmpty { Text(limits.joined(separator: " · ")).font(.caption) }
            Text(VamoFormat.priceFromLabel(cents: event.priceFromCents, methods: event.methods)
                 + (event.spotsText.map { " · \($0)" } ?? (event.full ? (event.waitlistOpen ? " · full, waitlist open" : " · full") : "")))
                .font(.caption).foregroundStyle(SagePaint.secondaryText)
        }
        .padding(.vertical, 2)
    }
}

struct EventScreen: View {
    let eventId: String
    var optionId: String? = nil
    var partnerCode: String? = nil
    @Environment(SessionStore.self) private var session
    @Environment(Navigator.self) private var navigator
    @State private var signingUp: SignUpRequest?
    @State private var addingLevel: Player?
    @State private var checkout: HostedPage?
    @State private var declineInvite: DeclineInviteRequest?
    @State private var afterCheckout: AppLink?
    @State private var registered: Registered?
    @Environment(\.visitorSignUp) private var visitorSignUp

    var body: some View {
        Loaded(load: { () async throws(APIError) in try await session.api.run(.getEvent, EventIdInput(eventId: eventId, partner: partnerCode)) }) { page, reload in
            let e = page.event
            List {
                Section {
                    VStack(alignment: .leading, spacing: 6) {
                        HStack(spacing: 6) {
                            Image(systemName: EventKindTheme.icon(e.kind))
                                .foregroundStyle(EventKindTheme.color(e.kind))
                                .accessibilityHidden(true)
                            Text(EventText.kind(e.kind)).foregroundStyle(EventKindTheme.color(e.kind))
                        }
                        .font(.subheadline.weight(.semibold))
                        .accessibilityIdentifier("event.typeLine")
                        Text(e.title).font(.title2.bold())
                        HStack(spacing: 6) {
                            ForEach(page.hosts, id: \.self) { host in
                                if let slug = host.slug {
                                    NavigationLink(value: AppLink.provider(slug: slug)) { Text(host.name) }.buttonStyle(.borderless)
                                        .accessibilityIdentifier("event.host")
                                } else {
                                    Text(host.name)
                                }
                            }
                        }
                        .font(.subheadline)
                        if e.status == "cancelled" { StatusBadge(text: "Cancelled" + (e.cancelReason.map { ": \($0)" } ?? ""), variant: "error") }
                    }
                    let limits = [EventText.ages(e.ageMin, e.ageMax), e.level?.label].compactMap { $0 }
                    if !limits.isEmpty { Label(limits.joined(separator: " · "), systemImage: "person.2").font(.subheadline) }
                    if let dates = e.daysLabel ?? EventText.dateRange(e.startDate, e.endDate) { Label(dates, systemImage: "calendar").font(.subheadline) }
                    Label(EventText.methods(e.methods), systemImage: "creditcard").font(.subheadline)
                    if MapsLink.visible(e.locationName) != nil || MapsLink.visible(e.locationAddress) != nil {
                        Label { PlaceLink(name: e.locationName, address: e.locationAddress) } icon: { Image(systemName: "mappin.and.ellipse") }.font(.subheadline)
                    }
                    if let note = e.locationNote { Text(note).font(.caption).foregroundStyle(SagePaint.secondaryText) }
                }
                if page.viewer.isHost {
                    Section { NavigationLink(value: AppLink.manageEvent(id: e.id)) { Text("Manage this \(Labels.shared.eventNoun(e.kind))").fontWeight(.medium) } }
                }
                if page.viewer.isHost {
                    Section(header: SageHeader("Manage")) {
                        NavigationLink(value: AppLink.manageEvent(id: e.id, tab: "signups")) {
                            VStack(alignment: .leading, spacing: 2) {
                                Text("Sign-ups & exports").fontWeight(.medium)
                                Text("Full sign-up list, CSV export, partner pairing and refunds").font(.caption).foregroundStyle(SagePaint.secondaryText)
                            }
                        }
                        .accessibilityIdentifier("event.signupsExports")
                    }
                }
                if let invite = page.partnerInvite {
                    Section {
                        Text(invite.valid ? "\(invite.partnerName) invited you to play \(invite.optionLabel) together. Sign up below with their code." : "This partner link no longer works. You can still sign up and look for a partner.")
                            .font(.subheadline)
                    }
                }
                Section(header: SageHeader(VamoFormat.upperFirst(Labels.shared.eventOptionNoun(e.kind)) + "s")) {
                    ForEach(page.options) { option in
                        VStack(alignment: .leading, spacing: 2) {
                            Text(option.label).fontWeight(.medium)
                            if let division = option.division {
                                Text(EventText.division(division)).font(.caption)
                            }
                            if let line = option.publicLine {
                                Text(EventSpots.unlimited(eventCapacity: e.capacity, groupCapacity: option.groupCapacity) ? EventSpots.withoutSeats(line) : line).font(.subheadline)
                            } else {
                                Text(option.priceText).font(.subheadline)
                                if !EventSpots.unlimited(eventCapacity: e.capacity, groupCapacity: option.groupCapacity) {
                                    Text(option.seatsText ?? EventText.seats(option)).font(.caption).foregroundStyle(SagePaint.secondaryText)
                                }
                            }
                            if Features.draws, let label = option.division?.drawLinkLabel {
                                NavigationLink(value: AppLink.draw(eventId: e.id, optionId: option.id)) { Text(label).font(.subheadline) }
                                    .accessibilityIdentifier("event.draw.\(option.label)")
                            }
                        }
                    }
                }
                Section {
                    if !page.myRegistrations.isEmpty {
                        ForEach(page.myRegistrations) { r in
                            HStack {
                                if r.status == "invited", page.viewer.eligible {
                                    Button { signingUp = SignUpRequest(page: page, playerIds: [r.playerId].compactMap { $0 }, optionId: r.optionId) } label: { registrationLine(r, page: page) }
                                        .buttonStyle(.borderless)
                                        .accessibilityIdentifier("event.invite.confirm")
                                } else if r.status == "invited" {
                                    registrationLine(r, page: page)
                                } else {
                                    NavigationLink(value: AppLink.registration(id: r.id, token: nil)) { registrationLine(r, page: page) }
                                }
                                if r.status == "invited" {
                                    Button("Decline") {
                                        let option = page.options.first { $0.id == r.optionId }
                                        let day = option.map { o in page.days.filter { $0.status == "scheduled" && o.dayIds.contains($0.id) }.sorted { $0.startsAt < $1.startsAt }.first } ?? nil
                                        declineInvite = DeclineInviteRequest(registrationId: r.id, token: nil,
                                            hostFirst: page.hosts.first.map { DeclineInviteCopy.first($0.name) } ?? "The coach",
                                            timeRange: day.map { DeclineInviteCopy.timeRange(start: $0.startsAt, end: $0.endsAt, timeZone: e.timezone) },
                                            priceText: option.map { $0.currentPriceCents > 0 ? VamoFormat.money($0.currentPriceCents) : nil } ?? nil,
                                            timeZone: e.timezone)
                                    }
                                    .buttonStyle(.bordered)
                                    .accessibilityIdentifier("event.invite.decline")
                                }
                            }
                        }
                    }
                    if session.account == nil, let visitorSignUp, page.open || page.waitlistOpen {
                        Button {
                            visitorSignUp.start(Resume(link: .event(id: eventId, partner: partnerCode), openSignUp: true))
                        } label: { Text(page.waitlistOpen && !page.open ? "Join the waitlist" : Labels.shared.eventCopy("register", fallback: "Register")).fontWeight(.semibold) }
                            .accessibilityIdentifier("event.signup")
                        if let note = page.signedOutNote { Text(note).font(.caption).foregroundStyle(SagePaint.secondaryText).accessibilityIdentifier("event.signedOutNote") }
                    } else if page.viewer.eligible {
                        Button { signingUp = SignUpRequest(page: page, playerIds: invitedIds(page), optionId: optionId) } label: { Text(page.waitlistOpen && !page.open && !inviteOpen(page) ? "Join the waitlist" : Labels.shared.eventCopy("register", fallback: "Register")).fontWeight(.semibold) }
                            .accessibilityIdentifier("event.signup")
                    } else if let message = page.viewer.message ?? page.closedReason {
                        Text(message).font(.subheadline).foregroundStyle(SagePaint.secondaryText).accessibilityIdentifier("event.closed")
                        if page.viewer.reason == "rating_or_tier_missing", let own = page.family.first(where: { $0.playerId == session.account?.playerId }) {
                            Button("Add it") { addingLevel = own.player }.buttonStyle(.bordered).accessibilityIdentifier("event.addLevel")
                        }
                    }
                }
                if let bring = e.bring, !bring.isEmpty {
                    Section(header: SageHeader("What to bring")) {
                        Text(bring).font(.subheadline)
                            .accessibilityIdentifier("event.bring")
                    }
                }
                Section(header: SageHeader("Days")) {
                    ForEach(page.days) { day in
                        NavigationLink(value: AppLink.eventDay(eventId: e.id, dayId: day.id)) {
                            VStack(alignment: .leading, spacing: 2) {
                                HStack {
                                    Text(VamoFormat.sessionRange(start: day.startsAt, end: day.endsAt, timeZone: e.timezone))
                                        .strikethrough(day.status == "cancelled")
                                    if day.status == "cancelled" { StatusBadge(text: "Cancelled", variant: "error") }
                                }
                                if let plan = day.plan, !plan.isEmpty {
                                    Text(plan).font(.caption).foregroundStyle(SagePaint.secondaryText)
                                        .accessibilityIdentifier("event.day.plan")
                                }
                            }
                        }
                        .font(.subheadline)
                    }
                }
                Section(header: SageHeader("Cancellations and refunds")) { Text(e.refundSummary).font(.subheadline) }
                if let description = e.description { Section(header: SageHeader("About")) { Text(description).font(.subheadline) } }
            }
            .refreshable { await reload() }
            .onAppear { resumeSignUp(page) }
            .onChange(of: page.family.map(\.playerId)) { _, _ in resumeSignUp(page) }
            .confirmCardCover(isPresented: Binding { declineInvite != nil } set: { if !$0 { declineInvite = nil } }) {
                if let request = declineInvite {
                    DeclineInviteSheet(request: request) { declineInvite = nil; Task { await reload() } }
                }
            }
            .sheet(item: $signingUp, onDismiss: {
                guard let result = registered else { return }
                registered = nil
                let link = AppLink.parse(result.manageUrl)
                if let url = result.checkoutUrl {
                    afterCheckout = link
                    checkout = HostedPage(url: url)
                } else {
                    navigator.open(link, isProvider: session.account?.isProvider ?? false)
                }
            }) { request in
                EventSignUpSheet(page: request.page, partnerCode: partnerCode, playerIds: request.playerIds, optionId: request.optionId) { result in
                    registered = result
                    signingUp = nil
                }
            }
            .sheet(item: $addingLevel) { player in
                NavigationStack {
                    Form { PlayerProfileForm(player: player) { addingLevel = nil; await reload() } }
                        .sagePush()
                        .navigationTitle(player.displayName)
                        .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Cancel") { addingLevel = nil } } }
                }
            }
            .checkoutSession($checkout) { _ in
                if let link = afterCheckout { navigator.open(link, isProvider: session.account?.isProvider ?? false) }
                afterCheckout = nil
                Task { await reload() }
            }
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    ShareLink(item: session.api.baseURL.appending(path: "e/\(e.id)")) { Image(systemName: "square.and.arrow.up").tapTarget(alignment: .center) }.accessibilityLabel("Share")
                }
            }
        }
        .navigationBarTitleDisplayMode(.inline)
    }

    private func inviteOpen(_ page: EventPublic) -> Bool { page.family.flatMap(\.options).contains { $0.inviteOpen } }
    private func invitedIds(_ page: EventPublic) -> [String] { page.myRegistrations.filter { $0.status == "invited" }.compactMap(\.playerId) }

    private func registrationLine(_ r: RegistrationView, page: EventPublic) -> some View {
        HStack(spacing: 8) {
            Avatar(name: r.playerName, photoUrl: r.photoUrl, size: 28).accessibilityHidden(true)
            Text("\(r.playerName) · \(r.daysText ?? CampWholeCancel.regDaysLabel(optionLabel: r.optionLabel, dayIds: page.options.first { $0.id == r.optionId }?.dayIds ?? [], days: page.days, timeZone: page.event.timezone)) · \(r.statusLabel ?? Labels.shared.bookingStatus(r.status))").font(.subheadline)
        }
    }

    private func resumeSignUp(_ page: EventPublic) {
        guard session.account != nil, signingUp == nil, page.viewer.eligible, let resume = navigator.resume, resume.openSignUp,
              !resume.backAfterAddingChild, case .event(let id, _, _, _) = resume.link, id == eventId else { return }
        let known = Set(page.family.map(\.playerId))
        guard resume.playerIds.allSatisfy(known.contains) else { return }
        navigator.resume = nil
        signingUp = SignUpRequest(page: page, playerIds: resume.playerIds)
    }
}

private func listAllHostedEvents(_ api: APIClient, scope: String, kind: String?) async throws(APIError) -> HostingList {
    var events: [EventCard] = []
    var invites: [EventCard] = []
    var first = true
    var cursor: String? = nil
    repeat {
        let page: HostingList = try await api.run(.listHostedEvents, HostingInput(scope: scope, kind: kind, cursor: cursor))
        events += page.items
        if first { invites = page.invites; first = false }
        cursor = page.nextCursor
    } while cursor != nil
    return HostingList(items: events, invites: invites)
}

struct HostingScreen: View {
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @Environment(Navigator.self) private var navigator
    @State private var scope = "upcoming"
    @AppStorage(CoachPrefs.eventsKind) private var kind = "camp"

    struct Data: Sendable {
        let list: HostingList
        let defaults: EventNewDefaults
    }

    var body: some View {
        Loaded(load: { () async throws(APIError) in
            Data(list: try await listAllHostedEvents(session.api, scope: scope, kind: kind), defaults: try await session.api.run(.getEventDefaults, NoInput()))
        }) { data, reload in
            List {
                Section {
                    Picker("Kind", selection: $kind) {
                        Text(Labels.shared.eventKind("camp") + "s").tag("camp")
                        Text(Labels.shared.eventKind("match") + "s").tag("match")
                    }
                    .pickerStyle(.segmented)
                    .accessibilityIdentifier("hosting.kind")
                }
                if Features.coHosts, !data.list.invites.isEmpty {
                    Section(header: SageHeader("Invitations to co-host")) {
                        ForEach(data.list.invites) { invite in
                            VStack(alignment: .leading, spacing: 8) {
                                if let by = invite.invitedBy, !by.isEmpty {
                                    Text("\(by) invites you to co-host").font(.subheadline.weight(.bold))
                                }
                                EventRow(event: invite)
                                if let powers = invite.powersText, !powers.isEmpty {
                                    Text(powers).font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                                }
                                HStack {
                                    Button("Accept") { Task { await respondInvite(invite.id, true, reload: reload) } }.buttonStyle(EPProminent())
                                    Button("Decline") { Task { await respondInvite(invite.id, false, reload: reload) } }.buttonStyle(.bordered)
                                }
                                .controlSize(.small)
                            }
                        }
                    }
                }
                Section {
                    Picker("Show", selection: $scope) {
                        Text("Upcoming").tag("upcoming")
                        Text("Drafts").tag("drafts")
                        Text("Past").tag("past")
                    }
                    .pickerStyle(.segmented)
                    if data.list.items.isEmpty { Text("Nothing here yet").font(.subheadline).foregroundStyle(SagePaint.secondaryText) }
                    ForEach(data.list.items) { event in
                        NavigationLink(value: AppLink.manageEvent(id: event.id)) { EventRow(event: event) }
                    }
                }
                if !data.defaults.canCreate, let message = data.defaults.message {
                    Section { Text(message).font(.footnote).foregroundStyle(SagePaint.secondaryText) }
                }
            }
            .safeAreaInset(edge: .top) {
                Text("Your camps and tournaments.").font(.footnote).foregroundStyle(SagePaint.secondaryText).padding(.horizontal).frame(maxWidth: .infinity, alignment: .leading)
            }
            .refreshable { await reload() }
            .toolbar {
                if data.defaults.canCreate {
                    ToolbarItem(placement: .topBarTrailing) {
                        NavigationLink(value: AppLink.newEvent(kind: kind)) {
                            Label(kind == "match" ? "New tournament" : "New camp", systemImage: "plus")
                        }
                        .accessibilityIdentifier("hosting.new")
                    }
                }
            }
        }
        .id("\(scope).\(kind)")
        .navigationTitle("Camps & tournaments")
    }

    private func respondInvite(_ eventId: String, _ accept: Bool, reload: @escaping @MainActor () async -> Void) async {
        if await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.answerHostInvite, RespondHostInput(eventId: eventId, accept: accept)) }) != nil {
            toasts.success(accept ? "You’re a co-host" : "Invitation declined")
            if accept {
                navigator.open(.manageEvent(id: eventId), isProvider: session.account?.isProvider ?? false)
            } else {
                await reload()
            }
        }
    }
}

struct EventManageScreen: View {
    let eventId: String
    @Environment(SessionStore.self) private var session

    var body: some View {
        Loaded(load: { () async throws(APIError) in
            guard let detail = try await hosted() else { return EventManageData(detail: nil, rows: []) }
            return EventManageData(detail: detail,
                            rows: detail.isInvitation ? [] : (try? await session.api.allPages(.listEventRegistrations, RegistrationsInput(eventId: eventId))) ?? [])
        }) { data, reload in
            if let detail = data.detail {
                EventManageContent(detail: detail, rows: data.rows, reload: reload)
                    .navigationTitle(detail.isInvitation ? CohostCardFormat.pageTitle : detail.event.title)
            } else {
                Text(CohostCardFormat.closed).font(.subheadline).epText(.primary)
                    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
                    .padding(16)
                    .accessibilityIdentifier("invite.closed")
                    .navigationTitle(CohostCardFormat.pageTitle)
            }
        }
        .navigationBarTitleDisplayMode(.inline)
    }

    private func hosted() async throws(APIError) -> EventDetail? {
        do throws(APIError) {
            return try await session.api.run(.getHostedEvent, EventIdInput(eventId: eventId))
        } catch {
            if error.code == "not_found" { return nil }
            throw error
        }
    }
}

private struct EventManageData: Sendable {
    let detail: EventDetail?
    let rows: [RegistrationRow]
}

private struct EventManageContent: View {
    let detail: EventDetail
    let rows: [RegistrationRow]
    let reload: @MainActor () async -> Void
    @Environment(SessionStore.self) private var session
    @Environment(CapabilitiesStore.self) private var capabilities
    @Environment(Toasts.self) private var toasts
    @Environment(Navigator.self) private var navigator
    @State private var inviteQuery = ""
    @State private var inviteResults: [FindPlayerResult] = []
    @State private var inviteTicket = 0
    @State private var waiver = ""
    @State private var editingWaiver = false
    @State private var cancellingDay: EventDayView?
    @State private var dayQuestion: CampCancelQuestion?
    @State private var dayNotice: String?
    @State private var daySummaryFallback: String?
    @State private var eventQuestion: CampCancelQuestion?
    @State private var eventNotice: String?
    @State private var eventSummaryFallback: String?
    @State private var confirmDelete = false
    @State private var busy = false
    @State private var selectedDayId: String? = nil
    @State private var reminding = false
    @State private var inviteGone: String? = nil

    private var e: EventView { detail.event }
    private var can: EventPermissions { detail.permissions }
    private var invitedOnly: Bool { Features.coHosts && (detail.myRole == "invited" || detail.myRole == "pending_host_approval") }
    private var inviterFirst: String? {
        let full = detail.invitedBy ?? detail.hosts.first(where: { $0.role == "creator" })?.name
        return full?.split(separator: " ").first.map(String.init)
    }
    private var inviteTimes: String? {
        guard let day = detail.days.filter({ $0.status != "cancelled" }).min(by: { $0.startsAt < $1.startsAt }) else { return nil }
        return "\(VamoFormat.hourTime(day.startsAt, timeZone: e.timezone))–\(VamoFormat.hourTime(day.endsAt, timeZone: e.timezone))"
    }
    private var inviteWhenWhere: String? {
        let bits = [e.daysLabel ?? EventText.dateRange(e.startDate, e.endDate), inviteTimes, e.locationName].compactMap { $0 }
        return bits.isEmpty ? nil : bits.joined(separator: " · ")
    }

    @ViewBuilder
    private var invitationSection: some View {
        Section {
            if let gone = inviteGone {
                Text(gone).font(.subheadline)
                    .accessibilityIdentifier("invite.gone")
            } else if e.status == "cancelled", let first = inviterFirst {
                Text("\(first) cancelled this \(Labels.shared.eventNoun(e.kind)).").font(.subheadline)
                    .accessibilityIdentifier("invite.cancelled")
                inviteReadableBlock
            } else if detail.myRole == "pending_host_approval", let first = inviterFirst {
                Text("You accepted. \(first) has to approve before you can help run it.").font(.subheadline)
                    .accessibilityIdentifier("invite.pending")
                inviteReadableBlock
            } else {
                if let by = detail.invitedBy, !by.isEmpty {
                    Text("\(by) invites you to co-host").font(.subheadline.weight(.bold))
                        .accessibilityIdentifier("invite.who")
                } else {
                    Text("You’re invited to co-host this \(Labels.shared.eventNoun(e.kind)).").font(.subheadline.weight(.bold))
                        .accessibilityIdentifier("invite.who")
                }
                HStack {
                    Image(systemName: e.kind == "camp" ? "tent" : "trophy").foregroundStyle(SagePaint.secondaryText)
                    Text(e.title).font(.headline)
                }
                .accessibilityIdentifier("invite.event")
                if let line = inviteWhenWhere {
                    Text(line).font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                        .accessibilityIdentifier("invite.whenWhere")
                }
                if let powers = detail.powersText, !powers.isEmpty {
                    Text(powers).font(.subheadline)
                        .accessibilityIdentifier("invite.powers")
                }
                HStack {
                    Button("Accept") { Task { await respond(true) } }.buttonStyle(EPButtonStyle(role: .primary))
                        .accessibilityIdentifier("invite.accept")
                    Button("Decline") { Task { await respond(false) } }.buttonStyle(EPButtonStyle(role: .secondary))
                        .accessibilityIdentifier("invite.decline")
                }
            }
        }
    }

    @ViewBuilder
    private var inviteReadableBlock: some View {
        HStack {
            Image(systemName: e.kind == "camp" ? "tent" : "trophy").foregroundStyle(SagePaint.secondaryText)
            Text(e.title).font(.headline)
        }
        .accessibilityIdentifier("invite.event")
        if let line = inviteWhenWhere {
            Text(line).font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                .accessibilityIdentifier("invite.whenWhere")
        }
        NavigationLink(value: AppLink.event(id: e.id)) { Text("Public page") }
            .buttonStyle(.borderless)
    }

    private var attendanceDay: EventDayView? {
        let live = detail.days.filter { $0.status != "cancelled" && Business.now() >= $0.startsAt }
        if let current = live.max(by: { $0.startsAt < $1.startsAt }) { return current }
        return detail.days.filter { $0.status != "cancelled" }.min(by: { $0.startsAt < $1.startsAt })
    }

    private var attendanceStarted: Bool {
        guard let day = attendanceDay else { return false }
        return Business.now() >= day.startsAt
    }

    private var attendanceReason: String {
        guard let day = attendanceDay else { return "No upcoming days." }
        return "Check-in opens \(VamoFormat.dayHeading(day.startsAt, timeZone: e.timezone))."
    }

    private var livePlayers: [RegistrationRow] {
        rows.filter { !$0.closed && $0.status != "cancelled" }
    }

    private func selectedDay() -> EventDayView? {
        if let id = selectedDayId, let day = detail.days.first(where: { $0.id == id }) { return day }
        let live = detail.days.filter { $0.status != "cancelled" && Business.now() >= $0.startsAt }
        if let current = live.max(by: { $0.startsAt < $1.startsAt }) { return current }
        return detail.days.filter { $0.status != "cancelled" }.min(by: { $0.startsAt < $1.startsAt }) ?? detail.days.first
    }

    private func dayChipLabel(_ day: EventDayView) -> String {
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_US_POSIX")
        f.dateFormat = "EEE d"
        f.timeZone = TimeZone(identifier: e.timezone)
        return f.string(from: day.startsAt)
    }

    @ViewBuilder private var dayChipsSection: some View {
        if detail.days.count > 1, let selected = selectedDay() {
            Section {
                ViewThatFits(in: .horizontal) {
                    chipsRow(selected: selected, edge: 4)
                    ScrollViewReader { reader in
                        ScrollView(.horizontal, showsIndicators: false) {
                            chipsRow(selected: selected, edge: 14)
                        }
                        .onAppear { reader.scrollTo(selected.id) }
                    }
                }
            }
        }
    }

    private func chipsRow(selected: EventDayView, edge: CGFloat) -> some View {
        HStack(spacing: 8) {
            ForEach(detail.days) { day in
                let on = day.id == selected.id
                Button { selectedDayId = day.id } label: {
                    Text(dayChipLabel(day)).font(.subheadline.weight(.semibold)).lineLimit(1)
                        .padding(.horizontal, edge)
                        .frame(maxWidth: .infinity, minHeight: 44)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .foregroundStyle(on ? Color.white : EP.green)
                .background(on ? EP.green : EP.white, in: RoundedRectangle(cornerRadius: 22, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: 22, style: .continuous).strokeBorder(on ? EP.green : EP.green, lineWidth: 1))
                .accessibilityIdentifier("event.daychip.\(day.id)")
                .id(day.id)
            }
        }
    }

    @ViewBuilder private var statTilesSection: some View {
        Section {
            HStack(spacing: 8) {
                NavigationLink(value: AppLink.manageEvent(id: e.id, tab: "signups")) {
                    VStack(spacing: 2) {
                        Text(e.capacity.map { "\(detail.counts.confirmed)/\($0)" } ?? "\(detail.counts.confirmed)").font(.system(size: 20, weight: .semibold))
                        Text("signed up").font(.caption).foregroundStyle(SagePaint.secondaryText)
                    }
                    .frame(maxWidth: .infinity, minHeight: 76)
                    .background(EP.white, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                    .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(EP.hairline, lineWidth: 1))
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("event.tile.signedup")
                VStack(spacing: 2) {
                    Text("\(VamoFormat.money(detail.counts.owedCents))").font(.system(size: 20, weight: .semibold)).lineLimit(1).minimumScaleFactor(0.75)
                    if detail.counts.owedCents > 0 {
                        HStack(spacing: 4) {
                            Text("unpaid").font(.caption).foregroundStyle(SagePaint.secondaryText)
                            Button { Task { await remindOwing() } } label: {
                                Text("Remind").font(.caption.weight(.semibold)).foregroundStyle(EP.green)
                                    .padding(.vertical, 8).contentShape(Rectangle())
                            }
                            .buttonStyle(.plain)
                            .disabled(reminding)
                            .accessibilityIdentifier("event.tile.remind")
                        }
                    } else {
                        Text("settled").font(.caption).foregroundStyle(SagePaint.secondaryText)
                    }
                }
                .frame(maxWidth: .infinity, minHeight: 76)
                .background(EP.white, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(EP.hairline, lineWidth: 1))
                .accessibilityIdentifier("event.tile.unpaid")
                VStack(spacing: 2) {
                    Text("\(detail.counts.waitlisted)").font(.system(size: 20, weight: .semibold))
                    Text("waitlist").font(.caption).foregroundStyle(SagePaint.secondaryText)
                }
                .frame(maxWidth: .infinity, minHeight: 76)
                .background(EP.white, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(EP.hairline, lineWidth: 1))
                .accessibilityIdentifier("event.tile.waitlist")
            }
            .buttonStyle(.plain)
        }
    }

    private func remindOwing() async {
        var sent = 0
        reminding = true
        defer { reminding = false }
        for row in livePlayers where row.owedCents > 0 && row.actions.remind {
            if await perform(session, toasts, { () async throws(APIError) in
                try await session.api.run(.remindToPay, RemindInput(registrationId: row.registrationId))
            }) != nil { sent += 1 }
        }
        if sent > 0 {
            toasts.success(sent == 1 ? "Reminder sent." : "Reminders sent.")
            await reload()
        }
    }

    private func planRows(_ plan: String) -> [(time: String, text: String)] {
        plan.components(separatedBy: "\n").map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }.map { line in
            let parts = line.split(separator: " ", maxSplits: 2, omittingEmptySubsequences: true).map(String.init)
            if parts.count == 3, parts[1] == "AM" || parts[1] == "PM" { return (parts[0] + " " + parts[1], parts[2]) }
            if parts.count == 2, parts[0].hasSuffix("AM") || parts[0].hasSuffix("PM") { return (parts[0], parts[1]) }
            return ("", line)
        }
    }

    @ViewBuilder private var dayPlanSection: some View {
        if let day = selectedDay(), let plan = day.plan, !plan.isEmpty {
            Section(header: SageHeader("Day plan")) {
                ForEach(Array(planRows(plan).enumerated()), id: \.offset) { _, row in
                    HStack(spacing: 12) {
                        Circle().strokeBorder(EP.green, lineWidth: 1.5).frame(width: 18, height: 18)
                        if !row.time.isEmpty {
                            Text(row.time).font(.subheadline.weight(.semibold)).frame(minWidth: 64, alignment: .leading).monospacedDigit()
                        }
                        Text(row.text).font(.subheadline)
                        Spacer(minLength: 0)
                    }
                    .frame(minHeight: 44, alignment: .leading)
                }
            }
        }
    }

    @ViewBuilder private var playersSection: some View {
        if !livePlayers.isEmpty {
            Section {
                HStack {
                    SageHeader("Players")
                    Spacer(minLength: 8)
                    HStack(spacing: 4) {
                        Circle().fill(EP.green).frame(width: 8, height: 8)
                        Text("Paid").font(.caption).foregroundStyle(SagePaint.secondaryText)
                        Circle().fill(Color(hex: 0xB7791F)).frame(width: 8, height: 8)
                            .padding(.leading, 6)
                        Text("Owes").font(.caption).foregroundStyle(SagePaint.secondaryText)
                        if livePlayers.contains(where: { $0.status != "confirmed" }) {
                            Circle().fill(SagePaint.neutralAction).frame(width: 8, height: 8)
                                .padding(.leading, 6)
                            Text("Not in yet").font(.caption).foregroundStyle(SagePaint.secondaryText)
                        }
                    }
                }
                AgendaFlow(spacing: 12) {
                    ForEach(livePlayers) { row in
                        VStack(spacing: 2) {
                            ZStack(alignment: .bottomTrailing) {
                                ZStack {
                                    Circle().fill(EP.tintMint).frame(width: 44, height: 44)
                                    Text(ChatList.initials(row.playerName)).font(.system(size: 16, weight: .semibold)).foregroundStyle(EP.ink)
                                }
                                Circle()
                                    .fill(row.status != "confirmed" ? SagePaint.neutralAction : row.owedCents == 0 ? EP.green : Color(hex: 0xB7791F))
                                    .frame(width: 12, height: 12)
                                    .overlay(Circle().strokeBorder(Color.white, lineWidth: 2))
                            }
                            Text(row.playerName.components(separatedBy: " ").first ?? row.playerName)
                                .font(.caption).lineLimit(1).frame(maxWidth: 56)
                        }
                        .accessibilityIdentifier("event.players.\(row.registrationId)")
                    }
                }
                .padding(.vertical, 4)
            }
        }
    }

    var body: some View {
        Form {
            if invitedOnly {
                invitationSection
            } else {
            Section {
                VStack(alignment: .leading, spacing: 4) {
                    Text(e.title).font(.title2.bold())
                    Text([EventText.kind(e.kind), e.daysLabel ?? EventText.dateRange(e.startDate, e.endDate)].compactMap { $0 }.joined(separator: " · ")).font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                    if let place = e.locationName, !place.isEmpty {
                        Text(place).font(.subheadline)
                            .accessibilityIdentifier("manage.place")
                    }
                    if let note = e.locationNote, !note.isEmpty {
                        Text(note).font(.caption).foregroundStyle(SagePaint.secondaryText)
                            .accessibilityIdentifier("manage.placeNote")
                    }
                    StatusBadge(text: EventText.status(e.status), variant: e.status == "published" ? "success" : e.status == "cancelled" ? "error" : "muted")
                }
                if Features.coHosts, detail.myRole == "invited" {
                    Text("You’re invited to co-host this \(Labels.shared.eventNoun(e.kind)).").font(.subheadline)
                    HStack {
                        Button("Accept") { Task { await respond(true) } }.buttonStyle(EPProminent())
                        Button("Decline") { Task { await respond(false) } }.buttonStyle(.bordered)
                    }
                } else {
                    Text(detail.counts.text ?? ("\(detail.counts.confirmed) signed up · \(detail.counts.held) holding · \(detail.counts.waitlisted) waiting"
                         + (detail.counts.owedCents > 0 ? " · \(VamoFormat.money(detail.counts.owedCents)) not paid yet" : "")))
                        .font(.subheadline)
                }
                HStack {
                    NavigationLink(value: AppLink.event(id: e.id)) { Text("Public page") }
                    Spacer()
                    ShareLink(item: detail.shareUrl) { Image(systemName: "square.and.arrow.up").tapTarget(alignment: .center) }.accessibilityLabel("Share")
                }
                .buttonStyle(.borderless)
                if can.canPublish {
                    Button("Publish") { Task { await publish() } }
                        .buttonStyle(EPProminent()).accessibilityIdentifier("event.publish")
                }
                if can.canEditEvent {
                    NavigationLink(value: AppLink.editEvent(id: e.id)) { Text("Edit camp or tournament") }
                }

            }
            }
            if !invitedOnly {
            dayChipsSection
            statTilesSection
            dayPlanSection
            playersSection
            Section(header: SageHeader("Attendance")) {
                if let day = attendanceDay, attendanceStarted {
                    NavigationLink(value: AppLink.eventAttendance(eventId: e.id, dayId: day.id)) {
                        Text("Check in · \(VamoFormat.sessionRange(start: day.startsAt, end: day.endsAt, timeZone: e.timezone))").frame(maxWidth: .infinity, minHeight: 44)
                    }
                    .accessibilityIdentifier("event.checkin")
                } else {
                    VStack(alignment: .leading, spacing: 4) {
                        Button {} label: { Text("Check in").frame(maxWidth: .infinity, minHeight: 44) }
                            .buttonStyle(EPButtonStyle(role: .secondary))
                            .disabled(true)
                            .accessibilityIdentifier("event.checkinLocked")
                        Text(attendanceReason).font(.subheadline).foregroundStyle(EP.readable)
                    }
                }
            }
            Section(header: SageHeader(VamoFormat.upperFirst(Labels.shared.eventOptionNoun(e.kind)) + "s")) {
                ForEach(detail.options) { option in
                    VStack(alignment: .leading, spacing: 2) {
                        Text(option.line.map { EventSpots.unlimited(eventCapacity: e.capacity, groupCapacity: option.groupCapacity) ? EventSpots.withoutSeats($0) : $0 } ?? option.label).fontWeight(.medium)
                        if let division = option.division {
                            Text(EventText.division(division) + " · \(division.entries) entries" + (division.unpaired > 0 ? ", \(division.unpaired) unpaired" : "")).font(.caption)
                        }
                        if option.line == nil {
                            if EventSpots.unlimited(eventCapacity: e.capacity, groupCapacity: option.groupCapacity) {
                                Text(option.summary.map(EventSpots.withoutSeats) ?? option.priceText).font(.caption).foregroundStyle(SagePaint.secondaryText)
                            } else {
                                Text(option.summary ?? "\(option.priceText) · \(EventText.seats(option))").font(.caption).foregroundStyle(SagePaint.secondaryText)
                            }
                        }
                        if Features.draws, let label = option.division?.drawLinkLabel {
                            NavigationLink(value: AppLink.draw(eventId: e.id, optionId: option.id)) { Text(label).font(.subheadline) }
                                .accessibilityIdentifier("manage.draw.\(option.label)")
                        }
                    }
                }
            }
            if let bring = e.bring, !bring.isEmpty {
                Section(header: SageHeader("What to bring")) {
                    Text(bring).font(.subheadline)
                        .accessibilityIdentifier("manage.bring")
                }
            }
            Section(header: SageHeader("Days")) {
                ForEach(detail.days) { day in
                    HStack {
                        if can.canAttendance && day.status != "cancelled" {
                            NavigationLink(value: capabilities.enabled(.eventDetails) ? AppLink.manageSession(id: day.id) : AppLink.eventAttendance(eventId: e.id, dayId: day.id)) {
                                Text(VamoFormat.sessionRange(start: day.startsAt, end: day.endsAt, timeZone: e.timezone)).font(.subheadline)
                            }
                        } else if day.status == "cancelled" {
                            NavigationLink(value: AppLink.manageSession(id: day.id)) {
                                Text(VamoFormat.sessionRange(start: day.startsAt, end: day.endsAt, timeZone: e.timezone)).font(.subheadline)
                            }
                        } else {
                            Text(VamoFormat.sessionRange(start: day.startsAt, end: day.endsAt, timeZone: e.timezone)).font(.subheadline)
                        }
                        Spacer()
                        if day.status == "cancelled" {
                            StatusBadge(text: "Cancelled", variant: "error")
                        } else {
                            Text("\(day.seatsTaken)").font(.caption).foregroundStyle(SagePaint.secondaryText)
                            if can.canCancel && e.status == "published" && day.canCancel {
                                Button("Cancel \(CampCancelModel.dayButtonLabel(startsAt: day.startsAt, timeZone: e.timezone))") { Task { await previewDay(day) } }.buttonStyle(.borderless).font(.caption)
                            }
                        }
                    }
                }
            }
            if Features.coHosts { hostsSection }
            waiverSection
            if can.canMessage, !navigator.cameFromChat {
                Section {
                    Button { Task { await messageEveryone() } } label: { Text("Message group").frame(maxWidth: .infinity, minHeight: 44) }
                        .buttonStyle(EPButtonStyle(role: .primary))
                        .accessibilityIdentifier("event.messageGroup")
                }
            }
            if can.canCancel && e.status == "published" {
                Section {
                    Button(role: .destructive) { Task { await previewEvent() } } label: { Text("Cancel the \(Labels.shared.eventNoun(e.kind))").foregroundStyle(SagePaint.destructive) }
                }
            }
            if can.canDelete {
                Section { Button(role: .destructive) { confirmDelete = true } label: { Text("Delete \(Labels.shared.eventNoun(e.kind))").foregroundStyle(SagePaint.destructive) } }
            }
            if detail.myRole == "cohost" {
                Section { Button(role: .destructive) { Task { await leave() } } label: { Text("Stop co-hosting").foregroundStyle(SagePaint.destructive) } }
            }
            }
        }
        .disabled(busy)
        .refreshable { await reload() }
        .sheet(item: $dayQuestion) { question in
            if let day = cancellingDay {
                CampCancelSheet(model: CampCancelModel.model(question: question, title: e.title, dayLabel: CampCancelModel.dayLabel(startsAt: question.sessions.first?.startsAt, timeZone: e.timezone)),
                                notice: dayNotice, busy: busy,
                                onConfirm: { reason, note in Task { await cancelDay(day, reason: reason, note: note, version: question.version) } },
                                onKeep: { cancellingDay = nil; dayQuestion = nil; dayNotice = nil })
            }
        }
        .sheet(item: $eventQuestion) { question in
            CampCancelSheet(model: CampCancelModel.model(question: question, title: e.title, dayLabel: ""),
                            notice: eventNotice, busy: busy,
                            onConfirm: { reason, note in Task { await cancelEvent(reason: reason, note: note, version: question.version) } },
                            onKeep: { eventQuestion = nil; eventNotice = nil })
        }
        .confirmationDialog(daySummaryFallback.map { "Cancel \(cancellingDay.map { CampCancelModel.dayButtonLabel(startsAt: $0.startsAt, timeZone: e.timezone) } ?? "day")? \($0)" } ?? "Cancel this day?",
                            isPresented: Binding { daySummaryFallback != nil } set: { if !$0 { daySummaryFallback = nil; cancellingDay = nil } }, titleVisibility: .visible) {
            Button("Cancel day", role: .destructive) { if let day = cancellingDay { daySummaryFallback = nil; Task { await cancelDay(day, reason: nil, note: "", version: nil) } } }
            Button("Back", role: .cancel) {}
        }
        .confirmationDialog(eventSummaryFallback.map { "Cancel the whole \(Labels.shared.eventNoun(e.kind))? \($0)" } ?? "Cancel this \(Labels.shared.eventNoun(e.kind))?",
                            isPresented: Binding { eventSummaryFallback != nil } set: { if !$0 { eventSummaryFallback = nil } }, titleVisibility: .visible) {
            Button("Cancel \(Labels.shared.eventNoun(e.kind))", role: .destructive) { eventSummaryFallback = nil; Task { await cancelEvent(reason: nil, note: "", version: nil) } }
            Button("Back", role: .cancel) {}
        }
        .alert("Delete this \(Labels.shared.eventNoun(e.kind))?", isPresented: $confirmDelete) {
            Button("Keep it", role: .cancel) {}
            Button("Delete", role: .destructive) { Task { await delete() } }
        }
    }

    @ViewBuilder
    private var hostsSection: some View {
        Section {
            ForEach(detail.hosts.filter { $0.status != "removed" && $0.status != "declined" }) { host in
                HStack {
                    VStack(alignment: .leading) {
                        Text(host.name)
                        Text(Labels.shared.hostRole(host.status == "accepted" ? host.role : host.status == "pending_host_approval" ? "pending" : "invited")).font(.caption).foregroundStyle(SagePaint.secondaryText)
                    }
                    Spacer()
                    if can.canManageHosts && host.role != "creator" {
                        if host.status == "pending_host_approval" {
                            Button("Allow") { Task { await allow(host) } }.buttonStyle(EPProminent()).controlSize(.small)
                                .accessibilityIdentifier("host.allow.\(host.hostId)")
                            Button("Deny") { Task { await deny(host) } }.buttonStyle(.bordered).controlSize(.small)
                                .accessibilityIdentifier("host.deny.\(host.hostId)")
                        } else {
                            Button("Remove") { Task { await removeHost(host) } }.buttonStyle(.borderless).font(.subheadline)
                        }
                    }
                }
            }
            if can.canManageHosts {
                EPSearchField(title: "Name, @username, or phone", text: $inviteQuery, identifier: "host.inviteSearch", onSubmit: { searchHosts() })
                    .onChange(of: inviteQuery) { _, _ in searchHosts() }
                ForEach(inviteResults) { candidate in
                    HStack {
                        Avatar(name: candidate.name, photoUrl: candidate.photoUrl, size: 32).accessibilityHidden(true)
                        VStack(alignment: .leading, spacing: 1) {
                            Text(candidate.name).font(.subheadline.weight(.medium))
                            Text(PlayersText.subtitle(candidate)).font(.caption).foregroundStyle(SagePaint.secondaryText)
                        }
                        Spacer()
                        Button("Invite") { Task { await inviteHost(userId: candidate.userId) } }.buttonStyle(.borderless).font(.subheadline)
                            .accessibilityIdentifier("host.invite.\(candidate.userId)")
                    }
                }
                if inviteResults.isEmpty && inviteQuery.filter({ $0.isNumber }).count >= 7 {
                    Button { Task { await invitePhone(inviteQuery) } } label: { Text("Invite \(inviteQuery.trimmingCharacters(in: .whitespaces)) by phone").frame(maxWidth: .infinity, minHeight: 44) }
                        .buttonStyle(EPButtonStyle(role: .secondary))
                        .accessibilityIdentifier("host.invitePhone")
                }
            }
        } header: { SageCopy {
            Text("Hosts")
        } } footer: { SageCopy {
            Text("Co-hosts help run sign-ups and the \(Labels.shared.eventNoun(e.kind)) days; money and changes stay with the organizer. Message families in the app; phone numbers and emails aren’t shown.")
        } }
    }

    @ViewBuilder
    private var waiverSection: some View {
        if detail.waiver != nil || can.canEditWaiver {
            Section {
                if editingWaiver {
                    MultilineField(label: "Waiver", placeholder: "Waiver", text: $waiver, lines: 5...20)
                    Button("Save as a new version") { endEditingThen { Task { await saveWaiver() } } }.disabled(waiver.trimmingCharacters(in: .whitespaces).isEmpty)
                } else if let w = detail.waiver {
                    Text(w.body).font(.subheadline).lineLimit(6)
                    if can.canEditWaiver { Button("Edit waiver") { waiver = w.body; editingWaiver = true } }
                } else if can.canEditWaiver {
                    Button("Add a waiver") { waiver = ""; editingWaiver = true }
                }
            } header: { SageCopy {
                Text("Waiver" + (detail.waiver.map { " (version \($0.version))" } ?? ""))
            } } footer: { SageCopy {
                Text("Editing makes a new version; people already signed up keep the one they agreed to.")
            } }
        }
    }

    private func publish() async {
        busy = true
        defer { busy = false }
        do throws(APIError) {
            _ = try await session.api.run(.publishEvent, EventIdInput(eventId: e.id))
            toasts.success("Published")
            await reload()
        } catch {
            if error.reason == "incomplete" {
                toasts.error(error)
                navigator.open(.editEvent(id: e.id), isProvider: session.account?.isProvider ?? false)
            } else {
                session.handle(error)
                toasts.error(error)
            }
        }
    }

    @discardableResult
    private func run(_ success: String?, _ action: @MainActor () async throws(APIError) -> Void) async -> Bool {
        busy = true
        defer { busy = false }
        guard await perform(session, toasts, action) != nil else { return false }
        if let success { toasts.success(success) }
        await reload()
        return true
    }

    private func respond(_ accept: Bool) async {
        guard !busy else { return }
        busy = true
        defer { busy = false }
        do {
            _ = try await session.api.run(.answerHostInvite, RespondHostInput(eventId: e.id, accept: accept))
            session.dataChanged()
            if accept {
                toasts.success("You’re a co-host")
                await reload()
            } else {
                toasts.success("Invitation declined")
                navigator.pop()
            }
        } catch {
            if error.code == "not_found" {
                session.dataChanged()
                inviteGone = "\(inviterFirst ?? "The organizer") took back this invitation."
            } else {
                session.handle(error)
                toasts.error(error)
            }
        }
    }

    private func searchHosts() {
        let q = inviteQuery.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !q.isEmpty else { inviteResults = []; return }
        inviteTicket += 1
        let ticket = inviteTicket
        Task {
            try? await Task.sleep(nanoseconds: 250_000_000)
            guard ticket == inviteTicket else { return }
            do throws(APIError) {
                let result: PlayersSearchResult = try await session.api.run(.searchPeople, PlayersSearchInput(query: String(q.prefix(80)), role: "coach"))
                guard ticket == inviteTicket else { return }
                inviteResults = result.results
            } catch {
                if ticket == inviteTicket { inviteResults = [] }
            }
        }
    }

    private func inviteHost(userId: String) async {
        await run("Invite sent") { () async throws(APIError) in _ = try await session.api.run(.inviteHost, InviteHostInput(eventId: e.id, userId: userId)) }
        inviteQuery = ""
        inviteResults = []
    }

    private func invitePhone(_ phone: String) async {
        await run("Invite sent") { () async throws(APIError) in _ = try await session.api.run(.inviteHost, InviteHostInput(eventId: e.id, phone: phone)) }
        inviteQuery = ""
        inviteResults = []
    }

    private func allow(_ host: EventHostView) async {
        await run("Approved") { () async throws(APIError) in _ = try await session.api.run(.allowHost, AllowHostInput(eventId: e.id, hostId: host.hostId)) }
    }

    private func deny(_ host: EventHostView) async {
        await run(nil) { () async throws(APIError) in _ = try await session.api.run(.denyHost, DenyHostInput(eventId: e.id, hostId: host.hostId)) }
    }

    private func removeHost(_ host: EventHostView) async {
        await run("Removed") { () async throws(APIError) in _ = try await session.api.run(.removeHost, RemoveHostInput(eventId: e.id, hostId: host.hostId)) }
    }

    private func saveWaiver() async {
        if await run("Waiver saved as a new version", { () async throws(APIError) in _ = try await session.api.run(.setWaiver, SetWaiverInput(eventId: e.id, body: waiver)) }) {
            editingWaiver = false
        }
    }

    private func previewDay(_ day: EventDayView) async {
        busy = true
        defer { busy = false }
        if let result = await perform(session, toasts, refresh: false, { () async throws(APIError) in try await session.api.run(.previewCancelEventDay, EventDayInput(eventId: e.id, dayId: day.id)) }) {
            cancellingDay = day
            dayNotice = nil
            if let question = result.question {
                dayQuestion = question
            } else {
                daySummaryFallback = result.summary
            }
        }
    }

    private func previewEvent() async {
        busy = true
        defer { busy = false }
        if let result = await perform(session, toasts, refresh: false, { () async throws(APIError) in try await session.api.run(.previewCancelEvent, EventIdInput(eventId: e.id)) }) {
            eventNotice = nil
            if let question = result.question {
                eventQuestion = question
            } else {
                eventSummaryFallback = result.summary
            }
        }
    }

    private func cancelDay(_ day: EventDayView, reason: CampCancelReason?, note: String, version: String?) async {
        busy = true
        defer { busy = false }
        let key = UUID().uuidString.lowercased()
        if let result = await perform(session, toasts, onError: { error in
            if error.reason == "version_changed", let fresh = Self.freshQuestion(error) {
                dayQuestion = fresh
                dayNotice = "Something changed. Check the list again."
            }
        }, refresh: false, { () async throws(APIError) in
            try await session.api.run(.cancelEventDay, EventDayInput(eventId: e.id, dayId: day.id, reason: note.isEmpty ? nil : note, reasonKey: reason?.key, note: note.isEmpty ? nil : note, version: version), idempotencyKey: key)
        }) {
            cancellingDay = nil
            dayQuestion = nil
            dayNotice = nil
            toasts.success(result.summary)
            await reload()
        }
    }

    private func cancelEvent(reason: CampCancelReason?, note: String, version: String?) async {
        busy = true
        defer { busy = false }
        let key = UUID().uuidString.lowercased()
        if let result = await perform(session, toasts, onError: { error in
            if error.reason == "version_changed", let fresh = Self.freshQuestion(error) {
                eventQuestion = fresh
                eventNotice = "Something changed. Check the list again."
            }
        }, refresh: false, { () async throws(APIError) in
            try await session.api.run(.cancelEvent, CancelEventInput(eventId: e.id, reason: note.isEmpty ? nil : note, reasonKey: reason?.key, note: note.isEmpty ? nil : note, version: version), idempotencyKey: key)
        }) {
            eventQuestion = nil
            eventNotice = nil
            toasts.success(result.summary)
            await reload()
        }
    }

    private static func freshQuestion(_ error: APIError) -> CampCancelQuestion? {
        guard case .object(let preview)? = error.details?["preview"],
              let data = try? JSONEncoder().encode(JSONValue.object(preview)),
              let decoded = try? VamoJSON.decoder().decode(CampCancelPreview.self, from: data) else { return nil }
        return decoded.question
    }

    private func delete() async {
        busy = true
        defer { busy = false }
        if await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.deleteEvent, EventIdInput(eventId: e.id)) }) != nil {
            toasts.success("Deleted")
            navigator.open(.hosting(), isProvider: session.account?.isProvider ?? false)
        }
    }

    private func leave() async {
        busy = true
        defer { busy = false }
        if await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.leaveEvent, EventIdInput(eventId: e.id)) }) != nil {
            toasts.success("You left this \(Labels.shared.eventNoun(e.kind))")
            navigator.open(.hosting(), isProvider: session.account?.isProvider ?? false)
        }
    }

    private func messageEveryone() async {
        if let started = await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.startThread, StartThreadInput(eventId: e.id)) }) {
            navigator.open(.conversation(id: started.threadId), isProvider: session.account?.isProvider ?? false)
        }
    }
}

private struct SignUpRequest: Identifiable {
    let page: EventPublic
    var playerIds: [String] = []
    var optionId: String? = nil
    var id: String { page.id }
}
