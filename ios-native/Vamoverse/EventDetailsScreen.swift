import SwiftUI
import VamoKit

struct EventDetailsScreen: View {
    let sessionId: String
    @Environment(SessionStore.self) private var session

    struct Data: Sendable {
        let view: SessionView
        let rosterSessionId: String
        let priceCents: Int
        let eventDetail: EventDetail?
        let roster: [RosterEntry]
        let clients: [Client]
        let plan: String?
        let announcements: [AnnouncementRecord]
        let threadId: String?
        let regByPlayer: [String: String]
        let summary: EventRosterSummary?
        let earnCents: Int?
    }

    var body: some View {
        Loaded(load: load) { data, reload in
            EventDetailsContent(data: data, reload: reload)
                .navigationTitle(data.view.eventId != nil ? GroupDetailsCopy.eventDetails : GroupDetailsCopy.lessonDetails)
        }
        .navigationBarTitleDisplayMode(.inline)
    }

    private func load() async throws(APIError) -> Data {
        let view: SessionView = try await session.api.run(.getCoachSession, SessionIdInput(sessionId: sessionId))
        let rosterSessionId = view.id.isEmpty ? sessionId : view.id
        let sessionRows: [RosterEntry] = (try? await session.api.allPages(.getRoster, SessionIdInput(sessionId: rosterSessionId))) ?? []
        var regRows: [RegistrationRow] = []
        async let clients: [Client] = (try? await session.api.allPages(.listClients, ClientsListInput())) ?? []
        var plan: String? = nil
        var announcements: [AnnouncementRecord] = []
        var threadId: String? = nil
        let threadInput = view.eventId.map { StartThreadInput(eventId: $0) } ?? StartThreadInput(sessionId: rosterSessionId)
        if let started = try? await session.api.run(.startThread, threadInput),
           let details = try? await session.api.run(.getThreadDetails, ThreadIdInput(threadId: started.threadId)) {
            plan = details.plan
            announcements = details.announcements.items
            threadId = started.threadId
        }
                var regByPlayer: [String: String] = [:]
        if let eventId = view.eventId,
           let rows: [RegistrationRow] = try? await session.api.allPages(.listEventRegistrations, RegistrationsInput(eventId: eventId, optionId: view.optionId)) {
            regRows = rows
            for row in rows {
                if let pid = row.playerId { regByPlayer[pid] = row.registrationId }
            }
        }
        var summary: EventRosterSummary? = nil
        if let eventId = view.eventId {
            summary = try? await session.api.run(.getRosterSummary, EventRosterSummaryInput(eventId: eventId, optionId: view.optionId))
        }
        var price = view.priceFromCents ?? view.priceCents
        if price == 0, let eventId = view.eventId,
           let detail = try? await session.api.run(.getHostedEvent, EventIdInput(eventId: eventId)) {
            price = detail.priceFromCents ?? detail.event.priceFromCents ?? detail.options.map(\.currentPriceCents).min() ?? 0
        }
        var eventDetail: EventDetail? = nil
        if let eventId = view.eventId {
            eventDetail = try? await session.api.run(.getHostedEvent, EventIdInput(eventId: eventId))
        }
        let roster = sessionRows.isEmpty && view.eventId != nil ? regRows.map(RosterEntry.init(eventRegistration:)) : sessionRows
        return Data(view: view, rosterSessionId: rosterSessionId, priceCents: price, eventDetail: eventDetail, roster: roster, clients: await clients, plan: plan, announcements: announcements, threadId: threadId, regByPlayer: regByPlayer, summary: summary, earnCents: await offeredEarn(matching: [rosterSessionId, sessionId]))
    }

    private func offeredEarn(matching ids: [String]) async -> Int? {
        for scope in ["upcoming", "past"] {
            if let rows: [OfferedSession] = try? await session.api.allPages(.listOfferedSessions, SessionsOfferedInput(scope: scope)),
               let row = rows.first(where: { ids.contains($0.id) }) {
                return row.isOneToOne ? (row.bookingAmountCents ?? row.totalCents) : row.totalCents
            }
        }
        return nil
    }
}

private struct EventDetailsContent: View {
    let data: EventDetailsScreen.Data
    let reload: @MainActor () async -> Void
    @Environment(SessionStore.self) private var session
    @Environment(Navigator.self) private var navigator
    @Environment(Toasts.self) private var toasts
    @State private var menuEntry: RosterEntry?
    @State private var query = ""
    @State private var announcing = false
    @State private var confirmingCancel = false
    @State private var confirmingDay = false
    @State private var checkingIn = false
    @State private var focusTold = false
    @State private var moving = false

    private var taken: Int { data.roster.filter { $0.status != "invited" && $0.status != "waitlisted" && $0.status != "withdrawn" && $0.status != "cancelled" && $0.status != "late_cancelled" }.count }
    private var isCancelled: Bool { data.view.status == "cancelled" }
    private var visibleRoster: [RosterEntry] { data.roster.filter { $0.status != "cancelled" && $0.status != "late_cancelled" } }
    private var invited: Int { data.roster.filter { $0.status == "invited" }.count }
    private var spotsText: String {
        if let summary = data.summary {
            return "\(summary.taken) of \(summary.capacity ?? data.view.capacity) spots taken"
        }
        return "\(meterTaken) of \(data.view.capacity) spots taken"
    }
    private var excludedIds: Set<String> { Set(visibleRoster.compactMap(\.playerId)) }

    private var meterCapacity: Int { data.summary?.capacity ?? data.view.capacity }
    private var meterTaken: Int {
        if let summary = data.summary { return summary.taken }
        return data.view.eventId == nil ? data.view.bookedCount : taken
    }
    private var showsCapacity: Bool {
        guard meterCapacity > 0, data.view.status != "cancelled" else { return false }
        if data.view.eventId != nil { return true }
        return data.view.kind == "group" || data.view.kind == "semi_private"
    }
    private var showsMove: Bool {
        data.view.eventId == nil
            && data.view.oneTime != true
            && (data.view.kind == "group" || data.view.kind == "semi_private")
            && data.view.status != "cancelled"
            && data.view.ended != true
            && data.view.actions?.change == true
    }
    private var moveToldNames: [String] {
        visibleRoster.filter { !["cancelled", "late_cancelled", "declined"].contains($0.status) }
            .map { $0.junior ? ($0.contactName ?? $0.playerName) : $0.playerName }
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                header
                if isCancelled {
                    StatusBadge(text: "Cancelled", variant: "error")
                        .accessibilityIdentifier("eventDetails.cancelled")
                }
                dayLinksSection
                detailsSection
                attendanceRow
                planSection
                announcementsSection
                playersSection
                photosSection
                actionsSection
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 12)
        }
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                if !isCancelled {
                    Button("Edit") {
                    if let eventId = data.view.eventId {
                        navigator.open(.editEvent(id: eventId), isProvider: true)
                    } else {
                        navigator.open(.offering(id: data.view.offeringId), isProvider: true)
                    }
                    }
                .accessibilityIdentifier("eventDetails.edit")
                }
            }
        }
        // Integration (v66): camp-option invites call the event commands; lesson
        // invites are a new one-time offering (offerings.create) and stay parked.
        .sheet(item: $menuEntry) { entry in
            EventPlayerMenuSheet(entry: entry, eventTitle: data.view.title, eventFree: data.priceCents == 0,
                                 onRemind: { await remind(entry) },
                                 onMarkPaid: { await markPaid(entry) },
                                 onRemove: { await remove(entry) },
                                 onCancelInvite: { await cancelInvite(entry) },
                                 onChanged: { Task { await reload() } })
            .epSheetPresentation(height: 340)
        }
        .sheet(isPresented: $moving) {
            CoachMoveSheet(session: data.view, kids: visibleRoster.contains { $0.junior }, toldNames: moveToldNames, reload: reload)
        }
    }

    private func campScope() async -> (eventId: String, optionId: String)? {
        guard let eventId = data.view.eventId else { return nil }
        if let optionId = data.view.optionId { return (eventId, optionId) }
        guard let optionId = await optionIdForSessionDay(eventId: eventId) else { return nil }
        return (eventId, optionId)
    }

    private func optionIdForSessionDay(eventId: String) async -> String? {
        guard let detail = try? await session.api.run(.getHostedEvent, EventIdInput(eventId: eventId)) else { return nil }
        var tzCal = Calendar(identifier: .gregorian)
        tzCal.timeZone = TimeZone(identifier: data.view.timezone) ?? .current
        let comps = tzCal.dateComponents([.year, .month, .day], from: data.view.startsAt)
        let key = String(format: "%04d-%02d-%02d", comps.year ?? 0, comps.month ?? 0, comps.day ?? 0)
        if detail.options.count == 1, let only = detail.options.first { return only.id }
        guard let day = detail.days.first(where: { $0.date == key }) else { return nil }
        return detail.options.first(where: { $0.dayIds.contains(day.id) })?.id
    }

    private func invite(_ client: Client) async {
        if data.view.eventId != nil {
            guard let scope = await campScope() else { return }
            let result: EventInviteToOptionResult? = await perform(session, toasts, { () async throws(APIError) in
                try await session.api.run(.inviteToEvent,
                    EventInviteToOptionInput(eventId: scope.eventId, optionId: scope.optionId, playerId: client.playerId))
            })
            if result != nil {
                let payer = client.junior ? client.contactName : client.playerName
                toasts.success("Invite sent to \(EventPlayerStatus.firstName(payer)).")
                query = ""
                await reload()
            }
            return
        }
        let result: SessionInviteResult? = await perform(session, toasts, { () async throws(APIError) in
            try await session.api.run(.inviteToSession,
                SessionInviteInput(sessionId: data.view.id, playerId: client.playerId))
        })
        if result != nil {
            toasts.success(result?.message ?? "Invite sent.")
            query = ""
            await reload()
        }
    }

    private func invitePhone(_ phone: String) async {
        if data.view.eventId != nil {
            guard let scope = await campScope() else { return }
            let result: EventInviteByPhoneResult? = await perform(session, toasts, { () async throws(APIError) in
                try await session.api.run(.invitePhoneToEvent,
                    EventInviteByPhoneInput(eventId: scope.eventId, optionId: scope.optionId, phone: phone))
            })
            if result != nil {
                toasts.success("Invite texted.")
                query = ""
                await reload()
            }
            return
        }
        guard data.view.oneTime == true else { return }
        let result: SessionInvitePhoneResult? = await perform(session, toasts, { () async throws(APIError) in
            try await session.api.run(.invitePhoneToSession,
                SessionInvitePhoneInput(sessionId: data.view.id, phone: phone))
        })
        if result != nil {
            toasts.success(result?.message ?? "Invite texted.")
            query = ""
            await reload()
        }
    }

    // B-lite: phone control only on one-time sessions; camps always offer it.
    private var phoneInviteEnabled: Bool {
        data.view.eventId != nil || data.view.oneTime == true
    }

    private func regId(_ entry: RosterEntry) -> String? {
        entry.registrationId ?? (entry.playerId.flatMap { data.regByPlayer[$0] })
    }

    private func remind(_ entry: RosterEntry) async -> Bool {
        if entry.status == "invited" {
            guard let registrationId = regId(entry) else {
                toasts.warn(GroupChatCopy.notApplied)
                return false
            }
            guard await perform(session, toasts, { () async throws(APIError) in
                try await session.api.run(.remindEventInvite, RegistrationIdInput(registrationId: registrationId))
            }) != nil else { return false }
            await reload()
            return true
        }
        if let registrationId = regId(entry) {
            let result: EventRemindResult? = await perform(session, toasts, { () async throws(APIError) in
                try await session.api.run(.remindRegistration, RegistrationIdInput(registrationId: registrationId))
            })
            guard result != nil else { return false }
            if let msg = result?.message, !msg.isEmpty { toasts.success(msg) }
            await reload()
            return true
        }
        guard await perform(session, toasts, { () async throws(APIError) in
            try await session.api.run(.remindToPay, RemindInput(bookingId: entry.bookingId))
        }) != nil else { return false }
        await reload()
        return true
    }

    private func markPaid(_ entry: RosterEntry) async -> Bool {
        if let registrationId = regId(entry) {
            let result: MarkPaidResult? = await perform(session, toasts, { () async throws(APIError) in
                try await session.api.run(.markRegistrationPaid, MarkPaidInput(registrationId: registrationId, method: entry.markPaidMethod))
            })
            guard result != nil else { return false }
            toasts.success(result?.message ?? "Marked as paid.")
            await reload()
            return true
        } else {
            guard await perform(session, toasts, { () async throws(APIError) in
                try await session.api.run(.markBookingPaid, BookingMarkPaidInput(bookingId: entry.bookingId, method: entry.markPaidMethod))
            }) != nil else { return false }
            await reload()
            return true
        }
    }

    private func remove(_ entry: RosterEntry) async -> Bool {
        if let registrationId = regId(entry) {
            let result: EventRemoveRegistrationResult? = await perform(session, toasts, { () async throws(APIError) in
                try await session.api.run(.removeRegistration, EventRemoveRegistrationInput(registrationId: registrationId, refund: "policy"))
            })
            guard result != nil else { return false }
            toasts.success(result?.message ?? "Removed.")
            await reload()
            return true
        } else {
            guard await perform(session, toasts, { () async throws(APIError) in
                try await session.api.run(.cancelBooking, CancelBookingInput(bookingId: entry.bookingId))
            }) != nil else { return false }
            await reload()
            return true
        }
    }

    private func cancelInvite(_ entry: RosterEntry) async -> Bool {
        if let registrationId = entry.registrationId {
            let result: EventCancelInviteResult? = await perform(session, toasts, { () async throws(APIError) in
                try await session.api.run(.cancelRegistrationInvite, RegistrationIdInput(registrationId: registrationId))
            })
            guard result != nil else { return false }
            await reload()
            return true
        } else {
            guard await perform(session, toasts, { () async throws(APIError) in
                try await session.api.run(.cancelBooking, CancelBookingInput(bookingId: entry.bookingId))
            }) != nil else { return false }
            await reload()
            return true
        }
    }

    private var header: some View {
        EventSummaryCard(
            kind: data.view.kind,
            dateLine: VamoFormat.date(data.view.startsAt, timeZone: data.view.timezone),
            title: data.view.title,
            timeLine: VamoFormat.time(data.view.startsAt, timeZone: data.view.timezone) + "–" + VamoFormat.time(data.view.endsAt, timeZone: data.view.timezone),
            duration: EventDurationText.label(start: data.view.startsAt, end: data.view.endsAt),
            placeName: data.view.locationName,
            placeAddress: data.view.locationAddress,
            titleId: "eventDetails.title",
            timeId: "eventDetails.subtitle"
        )
    }

    private var dayLinksSection: some View {
        Group {
            if let days = data.eventDetail?.days, days.count > 1 {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 8) {
                        ForEach(days) { day in
                            let on = day.id == data.view.id
                            if on {
                                Text(dayChipLabel(day))
                                    .font(.subheadline.weight(.semibold))
                                    .foregroundStyle(Color.white)
                                    .frame(minWidth: 64, minHeight: 44)
                                    .padding(.horizontal, 12)
                                    .background(EP.green, in: RoundedRectangle(cornerRadius: 22, style: .continuous))
                                    .accessibilityAddTraits(.isSelected)
                                    .accessibilityIdentifier("eventDetails.dayChip.\(day.id)")
                            } else {
                                NavigationLink(value: AppLink.manageSession(id: day.id)) {
                                    Text(dayChipLabel(day))
                                        .font(.subheadline.weight(.semibold))
                                        .foregroundStyle(EP.green)
                                        .frame(minWidth: 64, minHeight: 44)
                                        .padding(.horizontal, 12)
                                        .background(EP.white, in: RoundedRectangle(cornerRadius: 22, style: .continuous))
                                        .overlay(RoundedRectangle(cornerRadius: 22, style: .continuous).strokeBorder(EP.green, lineWidth: 1))
                                }
                                .buttonStyle(.plain)
                                .accessibilityIdentifier("eventDetails.dayChip.\(day.id)")
                            }
                        }
                    }
                }
                .accessibilityIdentifier("eventDetails.dayChips")
            }
        }
    }

    private func dayChipLabel(_ day: EventDayView) -> String {
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_US_POSIX")
        f.dateFormat = "EEE d"
        f.timeZone = TimeZone(identifier: data.view.timezone)
        return f.string(from: day.startsAt)
    }

    private var detailsSection: some View {
        Section {
            factRow("Time", VamoFormat.time(data.view.startsAt, timeZone: data.view.timezone) + "–" + VamoFormat.time(data.view.endsAt, timeZone: data.view.timezone))
            factRow("Place", data.view.locationName ?? "—")
            if data.priceCents > 0 {
                factRow("Price", VamoFormat.money(data.priceCents) + (data.view.kind == "private" ? "" : " per player"))
            }
            if let earn = data.earnCents, earn > 0, !isCancelled {
                factRow("You earn", VamoFormat.money(earn))
            }
            if data.view.kind != "private" {
                factRow("Spots", spotsText)
            }
            if let desc = data.view.description, !desc.isEmpty {
                factRow("Description", desc)
            } else {
                factRow("Description", "No description")
            }
        } header: {
            SageHeader("Details")
        }
    }

    private var planSection: some View {
        if let detail = data.eventDetail, !detail.days.isEmpty {
            return AnyView(eventPlanSection(detail))
        }
        return AnyView(sessionPlanSection)
    }

    // E3: one row per camp day (mock line 2455), each with that day's skill chips.
    private func eventPlanSection(_ detail: EventDetail) -> some View {
        Section {
            ForEach(detail.days) { day in
                let skills = day.planSkills ?? []
                if detail.permissions.canEditEvent || !skills.isEmpty || (day.planNote?.isEmpty == false) {
                    VStack(alignment: .leading, spacing: 6) {
                        Text(VamoFormat.date(day.startsAt, timeZone: data.view.timezone)).font(.subheadline.weight(.semibold))
                            .accessibilityIdentifier("eventDetails.planDay.\(day.id)")
                        EventPlanChips(focus: SessionFocus(skills: skills, canEdit: detail.permissions.canEditEvent), note: day.planNote) { next in
                            await postDayPlan(eventId: detail.event.id, day: day, skills: next)
                        }
                    }
                    .padding(.vertical, 4)
                }
            }
        } header: { SageHeader("Plan") }
    }

    private func postDayPlan(eventId: String, day: EventDayView, skills: [String]) async {
        let result: Notified? = await perform(session, toasts, { () async throws(APIError) in
            try await session.api.run(.postDayPlan, PostDayPlanInput(eventId: eventId, dayId: day.id, skills: skills, note: day.planNote))
        })
        if result != nil {
            if !focusTold { focusTold = true; toasts.success("Saved. Families see it on this day.") }
            await reload()
        }
    }

    // Coach always sees the editable section (c7 behavior); families see read-only
    // chips iff content exists, hidden iff empty.
    private var sessionPlanSection: some View {
        let skills = data.view.focus?.skills ?? []
        let note = data.plan ?? data.view.focus?.text
        let editable = data.view.focus?.canEdit ?? session.account?.isProvider ?? false
        if !editable && skills.isEmpty && (note?.isEmpty ?? true) {
            return AnyView(EmptyView().accessibilityHidden(true))
        }
        return AnyView(EventPlanChips(focus: SessionFocus(skills: data.view.focus?.skills, text: data.view.focus?.text, canEdit: editable), note: note) { skills in
            let result = await perform(session, toasts, { () async throws(APIError) in
                try await session.api.run(.setSessionSkills, SetFocusInput(sessionId: data.view.id, skills: skills))
            })
            if result != nil {
                if !focusTold { focusTold = true; toasts.success("Saved. Families see it on this day.") }
                await reload()
            }
        })
    }
    private var announcementsSection: some View {
        Section {
            if data.announcements.isEmpty {
                Text("No announcements yet.").font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                    .accessibilityIdentifier("eventDetails.announcementsEmpty")
            } else {
                ForEach(data.announcements) { item in
                    announcementRow(item)
                }
            }
        } header: {
            HStack {
                SageHeader("Announcements")
                Spacer(minLength: 8)
                if data.threadId != nil {
                    Button { announcing = true } label: { Text("Announce") }
                        .buttonStyle(EPButtonStyle(role: .primary, fillsWidth: false))
                        .accessibilityIdentifier("eventDetails.announce")
                }
            }
        }
    }

    private func announcementRow(_ item: AnnouncementRecord) -> some View {
        HStack(alignment: .top, spacing: 10) {
            Avatar(name: item.author.label, photoUrl: item.author.photoUrl, size: 32).accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 2) {
                Text(item.text).font(.subheadline.weight(.semibold))
                Text(VamoFormat.dateTime(item.sentAt, timeZone: data.view.timezone) + (item.pinned ? " · Pinned" : ""))
                    .font(.caption).foregroundStyle(SagePaint.secondaryText)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            Spacer(minLength: 4)
            Image(systemName: "chevron.right").font(.system(size: 13, weight: .semibold)).foregroundStyle(SagePaint.secondaryText).accessibilityHidden(true)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityIdentifier("eventDetails.announcement")
    }
    private var playersSection: some View {
        Section {
            if showsCapacity {
                CapacityMeter(taken: meterTaken, capacity: meterCapacity, waitlisted: data.view.waitlistCount, tint: EventKindTheme.color(data.view.kind))
                    .padding(.bottom, 4)
            }
            if !isCancelled {
                playerSearch
            }
            ForEach(visibleRoster) { entry in
                EventPlayerRow(entry: entry, onMenu: { menuEntry = $0 }, onOpenStudent: { entry in if let pid = entry.playerId { navigator.open(.student(id: pid), isProvider: session.account?.isProvider ?? false) } })
            }
        } header: {
            HStack {
                SageHeader("Players")
                Spacer(minLength: 8)
                if data.view.kind != "private" {
                    Text(spotsText).font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                        .accessibilityIdentifier("eventDetails.spots")
                }
            }
        }
    }

    private var playerSearch: some View {
        EventInviteSearch(eventTitle: data.view.title, clients: data.clients, excludedIds: excludedIds, query: $query, phoneEnabled: phoneInviteEnabled, audience: data.view.audience,
                          onInvite: { await invite($0) },
                          onInvitePhone: { await invitePhone($0) })
    }

    private var photosSection: some View {
        Section {
            Text("No shared photos.").font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                .accessibilityIdentifier("eventDetails.photosEmpty")
        } header: { SageHeader("Photos") }
    }

    private var actionsSection: some View {
        VStack(spacing: 12) {
            if data.view.eventId != nil {
                HStack(spacing: 12) {
                    if !navigator.cameFromChat {
                        Button { Task { await messageGroup() } } label: { Text("Message group").frame(maxWidth: .infinity, minHeight: 44) }
                            .buttonStyle(EPButtonStyle(role: .primary))
                            .accessibilityIdentifier("eventDetails.message")
                    }
                    Button { if let id = data.view.eventId { navigator.open(.event(id: id), isProvider: true) } } label: { Text("Camp details").frame(maxWidth: .infinity, minHeight: 44) }
                        .buttonStyle(EPButtonStyle(role: .secondary))
                        .disabled(data.view.eventId == nil)
                        .accessibilityIdentifier("eventDetails.campDetails")
                }
                if !isCancelled {
                HStack(spacing: 12) {
                    Button { confirmingCancel = true } label: { Text("Cancel").frame(maxWidth: .infinity, minHeight: 44) }
                        .buttonStyle(EPButtonStyle(role: .destructive))
                        .accessibilityIdentifier("eventDetails.cancel")
                    Button { confirmingDay = true } label: { Text("Cancel day").frame(maxWidth: .infinity, minHeight: 44) }
                        .buttonStyle(EPButtonStyle(role: .destructive))
                        .accessibilityIdentifier("eventDetails.cancelDay")
                }
                }
            } else {
                if !navigator.cameFromChat {
                    Button { Task { await messageGroup() } } label: { Text(seriesSession ? "Group chat" : "Message group").frame(maxWidth: .infinity, minHeight: 44) }
                        .buttonStyle(EPButtonStyle(role: .primary))
                        .accessibilityIdentifier("eventDetails.message")
                }
                if showsMove {
                    Button { moving = true } label: { Text("Move").frame(maxWidth: .infinity, minHeight: 44) }
                        .buttonStyle(EPButtonStyle(role: .secondary))
                        .accessibilityIdentifier("eventDetails.move")
                }
                if seriesSession {
                    Button { navigator.open(.series(id: data.view.offeringId), isProvider: true) } label: { Text("Series details ›").frame(maxWidth: .infinity, minHeight: 44) }
                        .buttonStyle(EPButtonStyle(role: .secondary))
                        .accessibilityIdentifier("eventDetails.seriesDetails")
                }
                if !isCancelled {
                Button { confirmingCancel = true } label: { Text("Cancel").frame(maxWidth: .infinity, minHeight: 44) }
                    .buttonStyle(EPButtonStyle(role: .destructive))
                    .accessibilityIdentifier("eventDetails.cancel")
                }
            }
        }
        .confirmationDialog("Cancel this session?", isPresented: $confirmingCancel, titleVisibility: .visible) {
            Button("Cancel session", role: .destructive) { Task { await cancelSession() } }
            Button("Back", role: .cancel) {}
        } message: {
            Text(cancelScopeLine)
        }
        .overlay {
            if confirmingDay {
                EPConfirmCard(
                    title: EventCancelCopy.dayTitle(day: cancelDayLabel),
                    message: EventCancelCopy.body(event: cancelEventName, dayOrdinal: cancelDayOrdinal, time: cancelTimeLabel, breakdown: cancelBreakdown),
                    actionLabel: "Cancel day",
                    cardId: "eventDetails.cancelDay.card",
                    goId: "eventDetails.cancelDay.go",
                    backId: "eventDetails.cancelDay.back",
                    onAction: { Task { await cancelEventDay() } },
                    onBack: { confirmingDay = false }
                )
            }
        }
        .overlay {
            if confirmingCancel, data.view.eventId != nil {
                EPConfirmCard(
                    title: EventCancelCopy.sessionTitle(event: cancelEventName, day: cancelDayLabel),
                    message: EventCancelCopy.body(event: cancelEventName, dayOrdinal: cancelDayOrdinal, time: cancelTimeLabel, breakdown: cancelBreakdown),
                    actionLabel: "Cancel",
                    cardId: "eventDetails.cancel.card",
                    goId: "eventDetails.cancel.go",
                    backId: "eventDetails.cancel.back",
                    onAction: { Task { await cancelSession() } },
                    onBack: { confirmingCancel = false }
                )
            }
        }
        .sheet(isPresented: $announcing) {
            if let tid = data.threadId {
                EventAnnounceSheet(threadId: tid, onPosted: { Task { await reload() } })
            }
        }
    }

    private var dayString: String {
        let f = DateFormatter()
        f.dateFormat = "yyyy-MM-dd"
        f.timeZone = TimeZone(identifier: data.view.timezone)
        return f.string(from: data.view.startsAt)
    }

    private func factRow(_ label: String, _ value: String) -> some View {
        HStack(alignment: .firstTextBaseline) {
            factIcon(label)
            Text(label).font(.subheadline)
            Spacer(minLength: 12)
            Text(value).font(.subheadline).multilineTextAlignment(.trailing)
        }
        .accessibilityElement(children: .combine)
    }

    private func factIcon(_ label: String) -> some View {
        let symbol: String
        switch label {
        case "Time": symbol = "clock"
        case "Place": symbol = "mappin.and.ellipse"
        case "Price": symbol = "creditcard"
        case "You earn": symbol = "dollarsign.circle"
        case "Spots": symbol = "person.2"
        case "Description": symbol = "text.alignleft"
        default: symbol = "circle"
        }
        return Image(systemName: symbol).font(.subheadline).foregroundStyle(EP.green).accessibilityHidden(true)
    }

    private func messageGroup() async {
        let input = data.view.eventId.map { StartThreadInput(eventId: $0) } ?? StartThreadInput(sessionId: data.rosterSessionId)
        if let started = await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.startThread, input) }) {
            navigator.open(.conversation(id: started.threadId), isProvider: true)
        }
    }

    private var cancelEventName: String { data.view.eventTitle ?? data.view.title }
    private var seriesSession: Bool { data.view.eventId == nil && data.view.oneTime != true }
    private var dayStarted: Bool { Business.now() >= data.view.startsAt }

    @ViewBuilder private var attendanceRow: some View {
        Group {
            if data.view.status != "cancelled" {
                if dayStarted {
                    if let eventId = data.view.eventId {
                        NavigationLink(value: AppLink.eventAttendance(eventId: eventId, dayId: data.view.id)) {
                            Text("Attendance").frame(maxWidth: .infinity, minHeight: 44)
                        }
                        .buttonStyle(EPButtonStyle(role: .secondary))
                        .accessibilityIdentifier("eventDetails.attendance")
                    } else {
                        Button { checkingIn = true } label: { Text("Attendance").frame(maxWidth: .infinity, minHeight: 44) }
                            .buttonStyle(EPButtonStyle(role: .secondary))
                            .accessibilityIdentifier("eventDetails.attendance")
                    }
                } else {
                    VStack(alignment: .leading, spacing: 4) {
                        Button {} label: { Text("Attendance").frame(maxWidth: .infinity, minHeight: 44) }
                            .buttonStyle(EPButtonStyle(role: .secondary))
                            .disabled(true)
                            .accessibilityIdentifier("eventDetails.attendanceLocked")
                        Text("Attendance opens \(cancelDayLabel)")
                            .font(.subheadline)
                            .foregroundStyle(EP.readable)
                            .accessibilityIdentifier("eventDetails.attendanceOpens")
                    }
                }
            }
        }
        .sheet(isPresented: $checkingIn) { SessionAttendanceScreen(sessionId: data.view.id) }
    }

    private var cancelDayLabel: String {
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_US_POSIX")
        f.dateFormat = "EEE, MMM d"
        f.timeZone = TimeZone(identifier: data.view.timezone)
        return f.string(from: data.view.startsAt)
    }
    private var cancelScopeLine: String {
        let who = taken == 1 ? "1 player booked" : "\(taken) players booked"
        let scope = seriesSession ? "Only this session is cancelled — the rest of the series is unchanged." : "Only this session is cancelled."
        return "\(cancelDayLabel) at \(cancelTimeLabel) · \(who). \(scope)"
    }
    private var cancelTimeLabel: String {
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_US_POSIX")
        f.dateFormat = "h a"
        f.timeZone = TimeZone(identifier: data.view.timezone)
        return f.string(from: data.view.startsAt)
    }
    private var cancelDayOrdinal: Int {
        guard let days = data.eventDetail?.days, !days.isEmpty else { return 1 }
        if let i = days.firstIndex(where: { $0.id == data.view.id }) { return i + 1 }
        if let i = days.firstIndex(where: { $0.date == dayString }) { return i + 1 }
        return 1
    }
    private var cancelBreakdown: EventCancelCopy.Breakdown {
        let booked = data.roster.filter { !["cancelled", "late_cancelled", "expired", "withdrawn"].contains($0.status) }
        let paid = booked.filter { $0.paymentStatus.hasPrefix("paid") }
        return EventCancelCopy.Breakdown(
            toldNames: booked.map { EventCancelCopy.firstName($0.contactName ?? $0.playerName) },
            toldCount: booked.count,
            cardPaid: paid.filter { $0.payMethod == "card" }.count,
            manualPaid: paid.filter { $0.payMethod == "venmo" || $0.payMethod == "zelle" || $0.payMethod == "cash" }.count,
            unpaidNames: booked.filter { !$0.paymentStatus.hasPrefix("paid") }.map { EventCancelCopy.firstName($0.contactName ?? $0.playerName) }
        )
    }

    private func cancelSession() async {
        guard await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.cancelSession, CancelSessionInput(sessionId: data.view.id, reason: nil)) }) != nil else { return }
        toasts.success("Session cancelled.")
        confirmingCancel = false
            await reload()
    }

    private func cancelEventDay() async {
        guard let eventId = data.view.eventId else { return }
        if await perform(session, toasts, { () async throws(APIError) in
            try await session.api.run(.cancelEventDay, EventDayInput(eventId: eventId, dayId: data.view.id))
        }) != nil {
            confirmingDay = false
            toasts.success(EventCancelCopy.cancelledToast)
            navigator.open(.coachCalendar(view: "day"), isProvider: true)
        }
    }
}

struct EventPlayerRow: View {
    let entry: RosterEntry
    var onMenu: ((RosterEntry) -> Void)? = nil
    var onOpenStudent: ((RosterEntry) -> Void)? = nil

    private var statusText: String {
        // BE1 status map (temp 9c33b47b's shared EventPlayerStatus replaces this at integration).
        switch entry.status {
        case "invited": return "Invited"
        case "waitlisted", "waitlist": return "Waitlist"
        default:
            if entry.paymentStatus.hasPrefix("paid") { return "Paid" }
            if entry.priceCents == 0 { return "Booked" }
            return "Not paid"
        }
    }

    private var statusColor: Color {
        switch statusText {
        case "Paid", "Booked": return EP.green
        default: return SagePaint.secondaryText
        }
    }

    var body: some View {
        HStack(spacing: 12) {
            Avatar(name: entry.playerName, photoUrl: entry.photoUrl, size: 40).accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 2) {
                Button { onOpenStudent?(entry) } label: {
                    Text(entry.playerName).font(.subheadline.weight(.semibold))
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("eventPlayer.name")
                if entry.junior, let contact = entry.contactName, !contact.isEmpty {
                    Text("Parent \(contact)").font(.caption).foregroundStyle(SagePaint.secondaryText)
                }
            }
            Spacer(minLength: 8)
            Text(statusText).font(.subheadline).foregroundStyle(statusColor)
                .accessibilityIdentifier("eventPlayer.status")
            Button { onMenu?(entry) } label: {
                Image(systemName: "ellipsis").font(.subheadline.weight(.semibold))
                    .frame(width: 32, height: 32)
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("eventPlayer.menu")
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityIdentifier("eventPlayer.row")
    }
}

