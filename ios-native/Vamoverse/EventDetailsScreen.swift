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
        let receivedCents: Int?
    }

    var body: some View {
        Loaded(load: load) { data, reload in
            EventDetailsContent(data: data, reload: reload)
                .navigationTitle(GroupDetailsCopy.eventDetails)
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
        let money = await offeredMoney(matching: [rosterSessionId, sessionId])
        return Data(view: view, rosterSessionId: rosterSessionId, priceCents: price, eventDetail: eventDetail, roster: roster, clients: await clients, plan: plan, announcements: announcements, threadId: threadId, regByPlayer: regByPlayer, summary: summary, earnCents: money.earn, receivedCents: money.received)
    }

    private func offeredMoney(matching ids: [String]) async -> (earn: Int?, received: Int?) {
        for scope in ["upcoming", "past"] {
            if let rows: [OfferedSession] = try? await session.api.allPages(.listOfferedSessions, SessionsOfferedInput(scope: scope)),
               let row = rows.first(where: { ids.contains($0.id) }) {
                return (row.isOneToOne ? (row.bookingAmountCents ?? row.totalCents) : row.totalCents, row.receivedCents)
            }
        }
        return (nil, nil)
    }
}

private struct EventDetailsContent: View {
    let data: EventDetailsScreen.Data
    let reload: @MainActor () async -> Void
    @Environment(SessionStore.self) private var session
    @Environment(Navigator.self) private var navigator
    @Environment(Toasts.self) private var toasts
    @Environment(\.colorScheme) private var colorScheme
    @State private var menuEntry: RosterEntry?
    @State private var query = ""
    @State private var announcing = false
    @State private var confirmingCancel = false
    @State private var dayQuestion: CampCancelQuestion?
    @State private var dayNotice: String?
    @State private var dayBusy = false
    @State private var daySummaryFallback: String?
    @State private var checkingIn = false
    @State private var focusTold = false
    @State private var moving = false
    @State private var busyReminding = false
    @State private var changeCard: MoveCard?
    @State private var alert: String?
    @State private var editLink: AppLink?
    @State private var editing = false

    private var taken: Int { data.roster.filter { $0.status != "invited" && $0.status != "waitlisted" && $0.status != "withdrawn" && $0.status != "cancelled" && $0.status != "late_cancelled" }.count }
    private var isCancelled: Bool { data.view.status == "cancelled" }
    private var showEdit: Bool { !isCancelled && (data.view.eventId != nil || !dayStarted) }
    private var visibleRoster: [RosterEntry] { data.roster.filter { $0.status != "cancelled" && $0.status != "late_cancelled" } }
    private var invited: Int { data.roster.filter { $0.status == "invited" }.count }
    private var spotsHeadline: String {
        if let summary = data.summary {
            return "\(summary.taken) of \(summary.capacity ?? data.view.capacity) spots taken"
        }
        return ClassWaitlistLogic.seatsHeadline(booked: meterTaken, capacity: meterCapacity)
    }
    private var spotsText: String {
        guard data.summary == nil else { return "" }
        return [ClassWaitlistLogic.offersHeadline(offered: data.view.offeredCount ?? 0), ClassWaitlistLogic.waitHeadline(waiting: data.view.waitlistCount)].compactMap { $0 }.joined(separator: " · ")
    }
    private var excludedIds: Set<String> { Set(visibleRoster.compactMap(\.playerId)) }

    private var canAddStudent: Bool { data.view.actions?.addStudent ?? !(data.view.oneTime == true && data.view.seatsTaken >= data.view.capacity) }
    private var addClients: [Client] {
        let booked = Set(data.roster.filter { ClassWaitlistLogic.bookingBlocksAdd($0.status) }.compactMap(\.playerId))
        return data.clients.filter { !booked.contains($0.playerId) }
    }

    @ViewBuilder
    private var addStudentSection: some View {
        if data.view.eventId == nil && !isCancelled && data.view.ended != true && canAddStudent {
            Section {
                AddStudent(sessionId: data.rosterSessionId, oneTime: !(data.view.actions?.addEveryWeek ?? (data.view.oneTime != true)), clients: addClients, reload: reload) { alert = $0 }
            } header: {
                SageHeader(data.view.kind == "hitting" ? "Add a player" : "Add a student")
            }
        }
    }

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
    private var moveKind: String {
        guard data.view.eventId != nil else { return data.view.kind }
        return data.eventDetail?.event.kind == "match" ? "tournament" : "camp"
    }
    private var showsMove: Bool {
        data.view.kind != "tournament"
            && (data.view.kind == "group" || data.view.kind == "semi_private" || data.view.kind == "private" || data.view.kind == "hitting")
            && data.view.eventId == nil
            && data.view.status != "cancelled"
            && data.view.ended != true
            && data.view.actions?.change == true
    }

    private var openMoveRequest: MoveCard? {
        guard let card = data.view.moveRequest, card.isOpen else { return nil }
        return card
    }

    private var dayMoveCard: MoveCard? {
        guard data.view.eventId != nil, let card = data.view.moveRequest, card.state != "replaced" else { return nil }
        return card
    }

    private var showsDayMove: Bool {
        data.view.dayMoveShown(now: Business.now(), canEditEvent: data.eventDetail?.permissions.canEditEvent)
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                header
                if showEdit {
                    Button("Edit") {
                        if let eventId = data.view.eventId {
                            editLink = .editEvent(id: eventId)
                        } else {
                            editing = true
                        }
                    }
                    .accessibilityIdentifier("eventDetails.edit")
                }
                if isCancelled {
                    StatusBadge(text: "Cancelled", variant: "error")
                        .accessibilityIdentifier("eventDetails.cancelled")
                    if let reason = data.view.cancelReason {
                        Text(reason)
                            .font(.subheadline)
                            .foregroundStyle(SagePaint.destructive)

                            .accessibilityIdentifier("eventDetails.cancelReason")
                    }
                }
                dayLinksSection
                detailsSection
                if (pastView || isCancelled), !visibleRoster.isEmpty {
                    receiptsSection
                }
                if !isCancelled {
                    attendanceRow
                }
                coachNumbersSection
                if !isCancelled {
                    planSection
                }
                announcementsSection
                playersSection
                addStudentSection
                photosSection
                actionsSection
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 12)
        }
        .alert(alert ?? "", isPresented: Binding { alert != nil } set: { if !$0 { alert = nil } }) { Button("OK") {} }
        .onChange(of: editLink) { _, link in
            if let link {
                editLink = nil
                navigator.open(link, isProvider: true)
            }
        }
        // Integration (v66): camp-option invites call the event commands; lesson
        // invites are a new one-time offering (offerings.create) and stay parked.
        .sheet(isPresented: $editing) {
            NavigationStack {
                EditSessionForm(session: data.view, roster: data.roster, reload: reload)
            }
        }
        .sheet(item: $menuEntry) { entry in
            EventPlayerMenuSheet(entry: entry, eventTitle: data.view.title, eventFree: data.priceCents == 0,
                                 timeZone: data.view.timezone,
                                 onRemind: { await remind(entry) },
                                 onMarkPaid: { await markPaid(entry, method: $0) },
                                 onRemove: { await remove(entry, version: $0, reasonKey: $1, note: $2) },
                                 onRemovePreview: { await removePreview(entry) },
                                 onCancelInvite: { await cancelInvite(entry) },
                                 onAdmit: { await admit(entry, over: $0) },
                                 onAttended: { await attendance(entry, outcome: "attended") },
                                 onNoShow: { await attendance(entry, outcome: "no_show") },
                                 onRemoveWaitlist: { await removeWaitlist(entry) },
                                 onGotIt: { await gotIt(entry) },
                                 onChangePaid: { await changePaid(entry, method: $0) },
                                 onApprove: { await approve(entry) },
                                 onDecline: { await decline(entry) },
                                 onChanged: { Task { await reload() } },
                                 takeoffDays: data.eventDetail?.days,
                                 dayLabel: VamoFormat.date(data.view.startsAt, timeZone: data.view.timezone))
            .epSheetPresentation(height: 560)
        }
        .sheet(isPresented: $moving) {
            CoachMoveSheet(sessionId: data.view.eventId == nil ? data.view.id : nil, dayId: data.view.eventId == nil ? nil : data.view.id, eventId: data.view.eventId, sessionKind: moveKind, sessionTitle: data.view.title, timeZone: data.view.timezone, startsAt: data.view.startsAt, endsAt: data.view.endsAt, place: data.view.locationName, repeats: data.view.oneTime != true, supersedes: changeCard?.changeId, initialDate: changeCard?.dates.first, reload: reload, onDone: { toast in
                moving = false
                changeCard = nil
                toasts.success(toast)
            }, onBack: {
                moving = false
                changeCard = nil
            })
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
        guard phoneInviteEnabled else { return }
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

    private var phoneInviteEnabled: Bool {
        data.view.eventId != nil || data.view.oneTime == true || data.view.kind == "group" || data.view.kind == "semi_private"
    }

    private var inviteSpotsLeft: Int? {
        guard data.view.eventId == nil else { return nil }
        guard meterCapacity > 0 else { return nil }
        return meterCapacity - meterTaken - (data.view.offeredCount ?? 0)
    }

    private var inviteWaitlistCount: Int { data.roster.filter { $0.status == "waitlisted" }.count }

    private func regId(_ entry: RosterEntry) -> String? {
        entry.registrationId ?? (entry.playerId.flatMap { data.regByPlayer[$0] })
    }

    private func remind(_ entry: RosterEntry) async -> Bool {
        if entry.status == "invited", let registrationId = regId(entry) {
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
        toasts.success("You reminded \(EventPlayerStatus.firstName(EventPlayerStatus.payerName(entry: entry))).")
        await reload()
        return true
    }

    private func markPaid(_ entry: RosterEntry, method: PayMethod?) async -> Bool {
        if let registrationId = regId(entry) {
            let result: MarkPaidResult? = await perform(session, toasts, onError: { error in
                if error.reason == "amount_changed" || error.reason == "report_open" { Task { await reload() } }
            }, { () async throws(APIError) in
                try await session.api.run(.markRegistrationPaid, MarkPaidInput(registrationId: registrationId, method: method ?? entry.markPaidMethod, seenCents: entry.gotItCents))
            })
            guard result != nil else { return false }
            toasts.success(result?.message ?? "Marked as paid.")
            await reload()
            return true
        } else {
            let result: MarkPaidResult? = await perform(session, toasts, onError: { error in
                if error.reason == "amount_changed" || error.reason == "report_open" { Task { await reload() } }
            }, { () async throws(APIError) in
                try await session.api.run(.markBookingPaid, BookingMarkPaidInput(bookingId: entry.bookingId, method: method ?? entry.markPaidMethod, seenCents: entry.seenCents, gotItCents: entry.gotItCents))
            })
            guard result != nil else { return false }
            toasts.success(result?.message ?? "Marked as received.")
            await reload()
            return true
        }
    }

    private func attendance(_ entry: RosterEntry, outcome: String) async -> Bool {
        guard entry.registrationId == nil else { return false }
        guard await perform(session, toasts, resolveError: { PackPay.bookingRefusal($0) }, { () async throws(APIError) in
            try await session.api.run(.setAttendance, AttendanceInput(bookingId: entry.bookingId, outcome: outcome))
        }) != nil else { return false }
        await reload()
        return true
    }

    private func admit(_ entry: RosterEntry, over: Bool) async -> AdmitAskResult {
        guard regId(entry) == nil else { return .done(ok: false) }
        let overLimit = over || ClassWaitlistLogic.admitOverLimit(taken: meterTaken, capacity: meterCapacity) == true
        do throws(APIError) {
            let result: AdmitResult = try await session.api.run(.admitWaitlisted, AdmitWaitlistInput(bookingId: entry.bookingId, version: entry.version, allowOverLimit: overLimit ? true : nil, requestId: UUID().uuidString))
            session.dataChanged()
            toasts.success(result.message)
            await reload()
            return .done(ok: true)
        } catch {
            if error.reason == "class_full", !overLimit, let info = error.classFullConflict() {
                let first = EventPlayerStatus.firstName(entry.playerName)
                let question = ClassWaitlistLogic.admitQuestion(first: first, title: data.view.title, booked: meterTaken, capacity: meterCapacity, wouldMake: info.wouldMake ?? meterTaken + 1, priceCents: info.priceCents ?? entry.priceCents)
                return .reask(title: question.title, body: question.body)
            }
            session.handle(error)
            if !error.isSuperseded { toasts.warn(PackPay.bookingRefusal(error), seconds: 30) } else { toasts.error(error) }
            return .done(ok: false)
        }
    }

    private func removeWaitlist(_ entry: RosterEntry) async -> Bool {
        guard regId(entry) == nil else { return false }
        let result: WaitPlace? = await perform(session, toasts, resolveError: { PackPay.bookingRefusal($0) }, { () async throws(APIError) in
            try await session.api.run(.removeFromWaitlist, RemoveFromWaitlistInput(bookingId: entry.bookingId, version: entry.version, requestId: UUID().uuidString))
        })
        guard result != nil else { return false }
        await reload()
        return true
    }

    private func gotIt(_ entry: RosterEntry) async -> Bool {
        guard regId(entry) == nil, let claim = entry.sentClaim else { return false }
        if claim.checkId == nil {
            return await markPaid(entry, method: claim.method)
        }
        guard let checkId = claim.checkId else { return false }
        let result: ClaimAnswered? = await perform(session, toasts, resolveError: { PackPay.bookingRefusal($0) }, { () async throws(APIError) in
            try await session.api.run(.answerPaymentCheck, ClaimAnswerInput(checkId: checkId, got: true))
        })
        guard let result else { return false }
        toasts.success(result.message)
        await reload()
        return true
    }

    private func changePaid(_ entry: RosterEntry, method: PayMethod) async -> Bool {
        if let registrationId = regId(entry) {
            let result: PaidFixResult? = await perform(session, toasts, resolveError: { PackPay.bookingRefusal($0) }, { () async throws(APIError) in
                try await session.api.run(.changeRegistrationPaid, ChangePaidInput(registrationId: registrationId, method: method))
            })
            guard let result else { return false }
            toasts.success(result.message ?? "Payment method updated.")
            await reload()
            return true
        }
        let result: PaidFixResult? = await perform(session, toasts, resolveError: { PackPay.bookingRefusal($0) }, { () async throws(APIError) in
            try await session.api.run(.changeBookingPaid, BookingChangePaidInput(bookingId: entry.bookingId, method: method))
        })
        guard let result else { return false }
        toasts.success(result.message ?? "Payment method updated.")
        await reload()
        return true
    }

    private func approve(_ entry: RosterEntry) async -> Bool {
        guard regId(entry) == nil else { return false }
        let result: Answered? = await perform(session, toasts, resolveError: { PackPay.bookingRefusal($0) }, { () async throws(APIError) in
            try await session.api.run(.approveBooking, BookingInput(bookingId: entry.bookingId))
        })
        guard let result else { return false }
        toasts.success(result.message ?? "Approved.")
        await reload()
        return true
    }

    private func decline(_ entry: RosterEntry) async -> Bool {
        guard regId(entry) == nil else { return false }
        let result: Answered? = await perform(session, toasts, resolveError: { PackPay.bookingRefusal($0) }, { () async throws(APIError) in
            try await session.api.run(.declineBooking, BookingInput(bookingId: entry.bookingId))
        })
        guard let result else { return false }
        toasts.success(result.message ?? "Declined.")
        await reload()
        return true
    }

    private func removePreview(_ entry: RosterEntry) async -> RemovePreview? {
        guard regId(entry) == nil else { return nil }
        return await perform(session, toasts, resolveError: { PackPay.bookingRefusal($0) }, { () async throws(APIError) in
            try await session.api.run(.removeBookingPreview, BookingCardInput(bookingId: entry.bookingId))
        })
    }

    private func remove(_ entry: RosterEntry, version: String? = nil, reasonKey: String? = nil, note: String? = nil) async -> Bool {
        if let registrationId = regId(entry) {
            let result: EventRemoveRegistrationResult? = await perform(session, toasts, { () async throws(APIError) in
                try await session.api.run(.removeRegistration, EventRemoveRegistrationInput(registrationId: registrationId, refund: "policy"))
            })
            guard result != nil else { return false }
            toasts.success(result?.message ?? "Removed.")
            await reload()
            return true
        } else {
            guard await perform(session, toasts, resolveError: { PackPay.bookingRefusal($0) }, { () async throws(APIError) in
                try await session.api.run(.cancelBooking, CancelBookingInput(bookingId: entry.bookingId, version: version, reasonKey: reasonKey, note: note))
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
            kind: data.eventDetail?.event.kind ?? data.view.kind,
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
                if let ages = agesLine {
                    Text(ages).font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                        .accessibilityIdentifier("eventDetails.ages")
                }
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 8) {
                        ForEach(days) { day in
                            dayChip(day)
                        }
                    }
                }
                .accessibilityIdentifier("eventDetails.dayChips")
            }
        }
    }

    private var agesLine: String? {
        guard let detail = data.eventDetail, detail.days.count > 1 else { return nil }
        var parts: [String] = []
        if let min = detail.event.ageMin, let max = detail.event.ageMax {
            parts.append("Ages \(min)–\(max)")
        }
        if let on = ChatEventDates.days(detail.days.filter { $0.status != "cancelled" }.map(\.date)) { parts.append(on) }
        return parts.isEmpty ? nil : parts.joined(separator: " · ")
    }

    private func dayChip(_ day: EventDayView) -> some View {
        let on = day.id == data.view.id
        let cancelled = day.status == "cancelled"
        let label = Text(dayChipLabel(day)).font(.system(size: 14, weight: .semibold))
        let chip = label
            .foregroundStyle(on ? Color.white : cancelled ? EP.text(.secondary, on: .white) : Color(hex: 0x285556))
            .frame(width: 114, height: 50)
            .background(on ? Color(hex: 0x0B6E73) : cancelled ? EP.line : Color(hex: 0xEDF5F4), in: RoundedRectangle(cornerRadius: 13, style: .continuous))
        let cell = VStack(spacing: 2) {
            chip.strikethrough(cancelled)
            if cancelled {
                Text("cancelled").font(.caption).foregroundStyle(SagePaint.secondaryText)
            }
        }
        .accessibilityIdentifier("eventDetails.dayChip.\(day.id)")
        if on {
            return AnyView(cell.accessibilityAddTraits(.isSelected))
        }
        return AnyView(NavigationLink(value: AppLink.manageSession(id: day.id)) { cell }.buttonStyle(.plain))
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
            if let clash = data.view.clash {
                Text(clash).font(.subheadline).foregroundStyle(AgendaLook.clash(colorScheme == .light))
                    .accessibilityIdentifier("eventDetails.clash")
            }
            if data.priceCents > 0, data.view.kind == "private" {
                factRow("Price", VamoFormat.money(data.priceCents))
            }
            if let earn = data.earnCents, earn > 0, !isCancelled {
                factRow("You earn", VamoFormat.money(earn))
            }
            if data.view.kind != "private" {
                factRow("Spots", spotsText.isEmpty ? spotsHeadline : spotsHeadline + "\n" + spotsText)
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

    private var receiptsSection: some View {
        Section {
            ForEach(visibleRoster) { entry in
                receiptRow(entry)
            }
            VStack(spacing: 8) {
                if data.view.kind != "private", let received = data.receivedCents {
                    HStack {
                        Text("Received").font(.subheadline).foregroundStyle(EP.text(.secondary, on: .white))
                        Spacer(minLength: 12)
                        Text(VamoFormat.money(received)).font(.subheadline.weight(.semibold)).foregroundStyle(EP.text(.primary, on: .white))
                    }
                }
                HStack {
                    Text(data.view.kind == "private" ? "Price" : "Per player").font(.subheadline).foregroundStyle(EP.text(.secondary, on: .white))
                    Spacer(minLength: 12)
                    Text(VamoFormat.money(data.priceCents)).font(.subheadline.weight(.semibold)).foregroundStyle(EP.text(.primary, on: .white))
                }
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 8)
            .background(EP.tintMint, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
            .accessibilityElement(children: .combine)
            .accessibilityIdentifier("eventDetails.receipts.total")
        } header: {
            SageHeader("Receipts")
        }
    }

    private func receiptPaid(_ entry: RosterEntry) -> Bool { ["paid", "paid_external", "credit"].contains(entry.paymentStatus) }

    private func receiptLine(_ entry: RosterEntry) -> String {
        if isCancelled {
            if let sent = entry.refundSent { return sent.text }
            if let direct = entry.refundDirect { return VamoFormat.refundDirect(direct) }
            if entry.priceCents == 0 { return "Booked" }
            return receiptPaid(entry) ? receiptPaidText(entry) : "Not paid"
        }
        if receiptPaid(entry) { return receiptPaidText(entry) }
        if entry.priceCents == 0 { return "Booked" }
        return entry.pastOpenText
    }

    private func receiptPaidText(_ entry: RosterEntry) -> String { entry.paymentStatus == "credit" ? PrepaidLesson.tag : "Paid · receipt in Money" }

    private func receiptRow(_ entry: RosterEntry) -> some View {
        HStack(spacing: 12) {
            Avatar(name: entry.playerName, photoUrl: entry.photoUrl, size: 40).accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 0) {
                Text(entry.playerName).font(.subheadline.weight(.semibold))
                Text(receiptLine(entry)).font(.caption).foregroundStyle(SagePaint.secondaryText)
            }
            Spacer(minLength: 8)
            if !receiptPaid(entry), entry.priceCents > 0, !isCancelled {
                if entry.actions?.markPaid == true {
                    Button("Got it") { Task { await markPaid(entry, method: nil) } }
                        .buttonStyle(EPButtonStyle(role: .primary, fillsWidth: false, minHeight: 36, hPadding: 12))
                        .accessibilityIdentifier("eventDetails.receipt.gotIt.\(entry.bookingId)")
                }
                if entry.actions?.remind == true && entry.canRemind != false {
                    Button("Remind") { Task { await remind(entry) } }
                        .buttonStyle(EPButtonStyle(role: .secondary, fillsWidth: false, minHeight: 36, hPadding: 12))
                        .accessibilityIdentifier("eventDetails.receipt.remind.\(entry.bookingId)")
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityIdentifier("eventDetails.receipt.\(entry.bookingId)")
    }

    private var coachNumbersSection: some View {
        Group {
            if let detail = data.eventDetail, detail.event.kind == "camp", let host = detail.hosts.first {
                Button {
                    if let slug = host.slug { navigator.open(.provider(slug: slug), isProvider: true) }
                } label: {
                    HStack(spacing: 4) {
                        Text("Coach · \(host.name)").font(.subheadline.weight(.semibold))
                        if host.slug != nil {
                            Image(systemName: "chevron.right").font(.system(size: 13, weight: .semibold))
                        }
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                }
                .buttonStyle(.plain)
                .disabled(host.slug == nil)
                .accessibilityIdentifier("eventDetails.coach")
                HStack(spacing: 0) {
                    numbersCell(value: signedUpText, label: "signed up", id: "signed")
                    Divider().frame(height: 36)
                    if !isCancelled {
                        if detail.counts.owedCents > 0 {
                            VStack(spacing: 2) {
                                Text(VamoFormat.money(detail.counts.owedCents)).font(.subheadline.weight(.bold)).foregroundStyle(EP.text(.primary, on: .white))
                                Text("unpaid").font(.caption).foregroundStyle(EP.text(.secondary, on: .white))
                                Button("Remind") { Task { await remindAll() } }
                                    .buttonStyle(.bordered).controlSize(.small)
                                    .disabled(busyReminding)
                                    .accessibilityIdentifier("eventDetails.remindAll")
                            }
                            .frame(maxWidth: .infinity)
                        } else {
                            numbersCell(value: "All paid", label: "", id: "paid")
                        }
                        Divider().frame(height: 36)
                    }
                    numbersCell(value: "\(detail.counts.waitlisted)", label: "waitlist", id: "waitlist")
                }
                .padding(.vertical, 10)
                .background(EP.white, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(EP.hairline, lineWidth: 1))
                .accessibilityIdentifier("eventDetails.numbers")
            }
        }
    }

    private func numbersCell(value: String, label: String, id: String) -> some View {
        VStack(spacing: 2) {
            Text(value).font(.subheadline.weight(.bold)).foregroundStyle(EP.text(.primary, on: .white))
            if !label.isEmpty {
                Text(label).font(.caption).foregroundStyle(EP.text(.secondary, on: .white))
            }
        }
        .frame(maxWidth: .infinity)
        .accessibilityIdentifier("eventDetails.numbers.\(id)")
    }

    private var signedUpText: String {
        let taken = data.eventDetail?.counts.confirmed ?? meterTaken
        if meterCapacity > 0 { return "\(taken)/\(meterCapacity)" }
        return "\(taken)"
    }

    private func remindAll() async {
        let due = visibleRoster.filter { ($0.owedCents ?? 0) > 0 && $0.canRemind != false && regId($0) != nil }
        guard !due.isEmpty else { return }
        busyReminding = true
        defer { busyReminding = false }
        var names: [String] = []
        for entry in due {
            guard let registrationId = regId(entry) else { continue }
            let result: EventRemindResult? = await perform(session, toasts, { () async throws(APIError) in
                try await session.api.run(.remindRegistration, RegistrationIdInput(registrationId: registrationId))
            })
            if result != nil {
                names.append(EventPlayerStatus.firstName(EventPlayerStatus.payerName(entry: entry)))
            }
        }
        if !names.isEmpty {
            toasts.success("You reminded \(MoveCancelCopy.andList(names)).")
        }
        await reload()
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
                if data.threadId != nil, !isCancelled {
                    Button { announcing = true } label: { Text("Announce") }
                        .buttonStyle(EPButtonStyle(role: .primary, fillsWidth: false))
                        .accessibilityIdentifier("eventDetails.announce")
                }
            }
        }
    }

    @ViewBuilder
    private func announcementRow(_ item: AnnouncementRecord) -> some View {
        let line = HStack(alignment: .top, spacing: 10) {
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
        if let target = GroupRecords.jumpTarget(item.jump), let threadId = data.threadId {
            Button { navigator.open(.conversation(id: threadId, anchor: target), isProvider: session.account?.isProvider ?? false) } label: { line.contentShape(Rectangle()) }
                .buttonStyle(.plain)
                .accessibilityIdentifier("eventDetails.announcement")
        } else {
            line
                .accessibilityIdentifier("eventDetails.announcement")
        }
    }
    private var playersSection: some View {
        Section {
            if showsCapacity {
                CapacityMeter(taken: meterTaken, capacity: meterCapacity, waitlisted: data.view.waitlistCount, offered: data.view.offeredCount ?? 0, tint: EventKindTheme.color(data.view.kind))
                    .padding(.bottom, 4)
            }
            if !isCancelled, !dayStarted {
                playerSearch
            }
            ForEach(visibleRoster) { entry in
                EventPlayerRow(entry: entry, timeZone: data.view.timezone, onMenu: isCancelled ? nil : { menuEntry = $0 }, onOpenStudent: { entry in if let pid = entry.playerId { navigator.open(.student(id: pid), isProvider: session.account?.isProvider ?? false) } })

            }
        } header: {
            HStack {
                SageHeader("Players")
                Spacer(minLength: 8)
                if data.view.kind != "private" {
                    VStack(alignment: .trailing, spacing: 0) {
                        Text(spotsHeadline).font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                        if !spotsText.isEmpty {
                            Text(spotsText).font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                        }
                    }
                    .accessibilityIdentifier("eventDetails.spots")
                }
            }
        }
    }

    private var playerSearch: some View {
        EventInviteSearch(eventTitle: data.view.title, clients: data.clients, excludedIds: excludedIds, query: $query, phoneEnabled: phoneInviteEnabled, audience: data.view.audience, spotsLeft: inviteSpotsLeft, waitlistCount: inviteWaitlistCount,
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
                if let card = dayMoveCard {
                    CoachMovePanel(card: card, sessionKind: moveKind, sessionTitle: data.view.title, timeZone: data.view.timezone, reload: reload, onDone: { toast in
                        if !toast.isEmpty { toasts.success(toast) }
                    }, onChangeRequest: {
                        changeCard = card
                        moving = true
                    })
                }
                HStack(spacing: 12) {
                    if !navigator.cameFromChat, !isCancelled {
                        Button { Task { await messageGroup() } } label: { Text("Message group").frame(maxWidth: .infinity, minHeight: 44) }
                            .buttonStyle(EPButtonStyle(role: .primary))
                            .accessibilityIdentifier("eventDetails.message")
                    }
                    if showsDayMove {
                        Button { moving = true } label: { Text("Move").frame(maxWidth: .infinity, minHeight: 44) }
                            .buttonStyle(EPButtonStyle(role: .secondary))
                            .accessibilityIdentifier("eventDetails.move")
                    }
                }
                Button { if let id = data.view.eventId { navigator.open(.event(id: id), isProvider: true) } } label: { Text("Camp details").frame(maxWidth: .infinity, minHeight: 44) }
                    .buttonStyle(EPButtonStyle(role: .secondary))
                    .disabled(data.view.eventId == nil)
                    .accessibilityIdentifier("eventDetails.campDetails")
                if !isCancelled, !pastView {
                HStack(spacing: 12) {
                    Button { Task { await previewDay() } } label: { Text("Cancel").frame(maxWidth: .infinity, minHeight: 44) }
                        .buttonStyle(EPButtonStyle(role: .destructive))
                        .accessibilityIdentifier("eventDetails.cancel")
                    if !dayStarted {
                        Button { Task { await previewDay() } } label: { Text("Cancel day").frame(maxWidth: .infinity, minHeight: 44) }
                            .buttonStyle(EPButtonStyle(role: .destructive))
                            .accessibilityIdentifier("eventDetails.cancelDay")
                    }
                }
                }
            } else {
                if !navigator.cameFromChat, !isCancelled {
                    Button { Task { await messageGroup() } } label: { Text(seriesSession ? "Group chat" : "Message group").frame(maxWidth: .infinity, minHeight: 44) }
                        .buttonStyle(EPButtonStyle(role: .primary))
                        .accessibilityIdentifier("eventDetails.message")
                }
                if let card = openMoveRequest, !pastView {
                    CoachMovePanel(card: card, sessionKind: moveKind, sessionTitle: data.view.title, timeZone: data.view.timezone, reload: reload, onDone: { toast in
                        if !toast.isEmpty { toasts.success(toast) }
                    }, onChangeRequest: {
                        changeCard = card
                        moving = true
                    })
                } else if showsMove, !dayStarted, !isCancelled {
                        Button { moving = true } label: { Text("Move").frame(maxWidth: .infinity, minHeight: 44) }
                            .buttonStyle(EPButtonStyle(role: .secondary))
                            .accessibilityIdentifier("eventDetails.move")
                }
                if seriesSession {
                    Button { navigator.open(.series(id: data.view.offeringId), isProvider: true) } label: { Text("Series details ›").frame(maxWidth: .infinity, minHeight: 44) }
                        .buttonStyle(EPButtonStyle(role: .secondary))
                        .accessibilityIdentifier("eventDetails.seriesDetails")
                }
                if !isCancelled, !pastView {
                HStack(spacing: 12) {
                    Button { confirmingCancel = true } label: { Text("Cancel").frame(maxWidth: .infinity, minHeight: 44) }
                        .buttonStyle(EPButtonStyle(role: .destructive))
                        .accessibilityIdentifier("eventDetails.cancel")
                    if !dayStarted {
                        Button { navigator.open(.cancelDay(date: dayString), isProvider: true) } label: { Text("Cancel day").frame(maxWidth: .infinity, minHeight: 44) }
                            .buttonStyle(EPButtonStyle(role: .destructive))
                            .accessibilityIdentifier("eventDetails.cancelDay")
                    }
                }
                }
            }
        }
        .sheet(isPresented: Binding { confirmingCancel } set: { if !$0 { confirmingCancel = false } }) {
            SessionCancelSheet(sessionId: data.view.id, title: data.view.title, dayLabel: cancelDayLabel, timeLabel: SessionCancelCopy.shortTime(data.view.startsAt, timeZone: data.view.timezone),
                               onDone: { message in confirmingCancel = false; Task { await reload(); toasts.success(message) } },
                               onKeep: { confirmingCancel = false })
        }
        .sheet(item: $dayQuestion) { question in
            if let eventId = data.view.eventId {
                CampCancelSheet(model: CampCancelModel.model(question: question, title: data.view.title, dayLabel: CampCancelModel.dayLabel(startsAt: question.sessions.first?.startsAt, timeZone: data.view.timezone)),
                                notice: dayNotice, busy: dayBusy,
                                onConfirm: { reason, note in Task { await cancelDay(eventId: eventId, reason: reason, note: note, version: question.version) } },
                                onKeep: { dayQuestion = nil; dayNotice = nil })
            }
        }
        .confirmationDialog(daySummaryFallback.map { "Cancel \(CampCancelModel.dayButtonLabel(startsAt: data.view.startsAt, timeZone: data.view.timezone))? \($0)" } ?? "Cancel this day?",
                            isPresented: Binding { daySummaryFallback != nil } set: { if !$0 { daySummaryFallback = nil } }, titleVisibility: .visible) {
            Button("Cancel day", role: .destructive) { if let eventId = data.view.eventId { daySummaryFallback = nil; Task { await cancelDay(eventId: eventId, reason: nil, note: "", version: nil) } } }
            Button("Back", role: .cancel) {}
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

    private var seriesSession: Bool { data.view.eventId == nil && data.view.oneTime != true }
    private var dayStarted: Bool { Business.now() >= data.view.startsAt }
    private var pastView: Bool { data.view.ended == true || Business.now() >= data.view.endsAt }
    private var attendanceRecorded: Bool { visibleRoster.contains { $0.status == "attended" || $0.status == "no_show" } }

    @ViewBuilder private var attendanceRow: some View {
        Group {
            if data.view.status != "cancelled" {
                if dayStarted {
                    if pastView, !attendanceRecorded {
                        Text("Attendance isn't recorded yet.")
                            .font(.subheadline)
                            .foregroundStyle(SagePaint.secondaryText)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .accessibilityIdentifier("eventDetails.attendanceMissing")
                    }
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

    private func previewDay() async {
        guard let eventId = data.view.eventId else { return }
        dayBusy = true
        defer { dayBusy = false }
        if let result = await perform(session, toasts, refresh: false, { () async throws(APIError) in try await session.api.run(.previewCancelEventDay, EventDayInput(eventId: eventId, dayId: data.view.id)) }) {
            dayNotice = nil
            if let question = result.question {
                dayQuestion = question
            } else {
                daySummaryFallback = result.summary
            }
        }
    }

    private func cancelDay(eventId: String, reason: CampCancelReason?, note: String, version: String?) async {
        dayBusy = true
        defer { dayBusy = false }
        let key = UUID().uuidString.lowercased()
        if await perform(session, toasts, onError: { error in
            if error.reason == "version_changed", let fresh = Self.freshQuestion(error) {
                dayQuestion = fresh
                dayNotice = "Something changed. Check the list again."
            }
        }, refresh: false, { () async throws(APIError) in
            try await session.api.run(.cancelEventDay, EventDayInput(eventId: eventId, dayId: data.view.id, reason: note.isEmpty ? nil : note, reasonKey: reason?.key, note: note.isEmpty ? nil : note, version: version), idempotencyKey: key)
        }) != nil {
            dayQuestion = nil
            dayNotice = nil
            toasts.success(EventCancelCopy.cancelledToast)
            navigator.open(.coachCalendar(view: "day"), isProvider: true)
        }
    }

    private static func freshQuestion(_ error: APIError) -> CampCancelQuestion? {
        guard case .object(let preview)? = error.details?["preview"],
              let data = try? JSONEncoder().encode(JSONValue.object(preview)),
              let decoded = try? VamoJSON.decoder().decode(CampCancelPreview.self, from: data) else { return nil }
        return decoded.question
    }
}

struct EventPlayerRow: View {
    let entry: RosterEntry
    var timeZone: String = "UTC"
    var onMenu: ((RosterEntry) -> Void)? = nil
    var onOpenStudent: ((RosterEntry) -> Void)? = nil

    private var statusText: String {
        // BE1 status map (temp 9c33b47b's shared EventPlayerStatus replaces this at integration).
        switch entry.status {
        case "invited": return entry.spotOffered == true ? ClassWaitlistLogic.offeredRowLine(heldUntil: nil, timeZone: timeZone) : "Invited"
        case "waitlisted", "waitlist": return "Waitlist"
        case "offered": return ClassWaitlistLogic.offeredRowLine(heldUntil: entry.heldUntil, timeZone: timeZone)
        default:
            if entry.sentClaim != nil { return "Reported paid" }
            if entry.paymentStatus.hasPrefix("paid") { return entry.paymentText ?? "Paid" }
            if entry.paymentStatus == "credit" { return PrepaidLesson.tag }
            if entry.priceCents == 0 { return "Booked" }
            return "Not paid"
        }
    }

    private var statusColor: Color {
        switch statusText {
        case "Paid", "Booked", PrepaidLesson.tag: return EP.green
        case "Reported paid": return Color(hex: 0x9E4136)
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
                if let claim = entry.sentClaim {
                    Text(ClassWaitlistLogic.claimLine(first: EventPlayerStatus.firstName(EventPlayerStatus.payerName(entry: entry)), amountCents: claim.amountCents, method: claim.method))
                        .font(.caption).foregroundStyle(SagePaint.secondaryText)
                        .accessibilityIdentifier("eventPlayer.claim")
                }
            }
            Spacer(minLength: 8)
            Text(statusText).font(.subheadline).foregroundStyle(statusColor)
                .accessibilityIdentifier("eventPlayer.status")
            if onMenu != nil {
                Button { onMenu?(entry) } label: {
                    Image(systemName: "ellipsis").font(.subheadline.weight(.semibold))
                        .frame(width: 32, height: 32)
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("eventPlayer.menu")
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityIdentifier("eventPlayer.row")
    }
}

