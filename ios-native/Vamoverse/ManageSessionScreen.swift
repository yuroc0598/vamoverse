import SwiftUI
import VamoKit

struct ManageSessionScreen: View {
    let sessionId: String
    @Environment(SessionStore.self) private var session

    struct Data: Sendable {
        let session: SessionView
        let roster: [RosterEntry]
        let clients: [Client]
        let changeCounts: ChangeCounts
        let rosterChanges: [RosterChangeRow]
    }

    var body: some View {
        Loaded(load: { () async throws(APIError) in
            Data(session: try await session.api.run(.sessionsGet, SessionIdInput(sessionId: sessionId)),
                 roster: try await session.api.run(.sessionsRoster, SessionIdInput(sessionId: sessionId)),
                 clients: try await session.api.run(.clientsList, ClientsListInput()),
                 changeCounts: (try? await session.api.run(.sessionsGetChange, SessionIdInput(sessionId: sessionId)))?.changeCounts ?? ChangeCounts(),
                 rosterChanges: (try? await session.api.run(.sessionsRosterChanges, SessionIdInput(sessionId: sessionId))) ?? [])
        }) { data, reload in
            ManageSessionContent(data: data, reload: reload)
        }
        .navigationBarTitleDisplayMode(.inline)
    }
}

private struct ManageSessionContent: View {
    let data: ManageSessionScreen.Data
    let reload: @MainActor () async -> Void
    @Environment(SessionStore.self) private var store
    @Environment(Toasts.self) private var toasts
    @Environment(Navigator.self) private var navigator
    @State private var alert: String?
    @State private var moving = false
    @State private var confirmingInvite = false
    @State private var checkingIn = false

    private var s: SessionView { data.session }
    private var scheduled: Bool { s.status == "scheduled" }

    private var changeReplyRows: [(id: String, name: String, reply: String)] {
        let replies = BookingChangeLogic.replyMap(data.rosterChanges)
        return data.roster.compactMap { e in
            guard let state = replies[e.bookingId], let reply = BookingChangeCopy.replyLabel(state: state) else { return nil }
            return (id: e.bookingId, name: e.playerName, reply: reply)
        }
    }

    private var changeReplies: [String: String] {
        changeReplyRows.reduce(into: [:]) { $0[$1.id] = $1.reply }
    }
    private var isCompact: Bool {
        s.kind == "private" && s.status == "scheduled"
    }

    var body: some View {
        Group {
            if isCompact {
                CompactSessionContent(data: data, reload: reload)
            } else {
                Form {
            Section {
                VStack(alignment: .leading, spacing: 6) {
                    Text(s.title).font(.title2.bold())
                    if s.isCancelled { StatusBadge(text: "Cancelled", variant: "error").accessibilityIdentifier("manage.cancelled") }
                    if let who = s.whoText { Text(who).font(.subheadline) }
                    if let invite = s.inviteText { Text(invite).font(.subheadline).foregroundStyle(SagePaint.secondaryText) }
                    if s.invitePending, let banner = s.invitees?.first?.banner { Text(banner).font(.subheadline).accessibilityIdentifier("manage.inviteBanner") }
                    if s.actions?.editSeries != false && !s.isCancelled {
                        NavigationLink(value: AppLink.offering(id: s.offeringId)) { Text(s.oneTime == true ? "Edit details" : "All lessons in this series").font(.subheadline).tapTarget() }
                    }
                }
                HStack {
                    if !s.isCancelled {
                        Button { Task { await messagePlayers() } } label: { Label("Message players", systemImage: "message").frame(minHeight: 44) }
                    }
                    Spacer()
                    ShareLink(item: store.api.baseURL.appending(path: "s/\(s.id)")) { Image(systemName: "square.and.arrow.up").tapTarget(alignment: .center) }.accessibilityLabel("Share")
                }
                .buttonStyle(.borderless)
            }
            Section(header: SageHeader("Details")) { SessionDetails(session: s, coach: true) }
            if data.changeCounts.hasMove {
                Section(header: SageHeader(BookingChangeCopy.responses)) {
                    Text(BookingChangeCopy.coachSummary(counts: data.changeCounts))
                        .font(.subheadline.weight(.semibold))
                        .accessibilityIdentifier("manage.changeSummary")
                    ForEach(changeReplyRows, id: \.id) { row in
                        HStack {
                            Text(row.name).font(.subheadline)
                            Spacer(minLength: 0)
                            Text(row.reply).font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                        }
                        .frame(minHeight: 28)
                        .accessibilityIdentifier("manage.changeReply.\(row.id)")
                    }
                }
            }
            Section(header: SageHeader("Attendance")) {
                if s.isCancelled {
                    checkInLocked(reason: "This session was cancelled.")
                } else if Business.now() < s.startsAt {
                    checkInLocked(reason: "Check-in opens \(checkInDayLabel).")
                } else {
                    Button { checkingIn = true } label: { Text("Check in").frame(maxWidth: .infinity, minHeight: 44) }
                        .buttonStyle(EPButtonStyle(role: .secondary))
                        .accessibilityIdentifier("manage.checkin")
                }
            }
            .sheet(isPresented: $checkingIn) { SessionAttendanceScreen(sessionId: s.id) }
            Section {
                RosterList(entries: data.roster, timeZone: s.timezone, hidePayActions: s.invitePending, replies: changeReplies, reload: reload)
            } header: { SageCopy {
                if s.invitePending {
                    Text("Players")
                } else {
                    Text(s.bookedCount > s.capacity ? "Players (\(s.bookedCount) booked · limit \(s.capacity))" : "Players (\(s.bookedCount) of \(s.capacity) spots taken)")
                }
            } } footer: { SageCopy {
                if s.waitlistCount > 0 || (s.requestedCount ?? 0) > 0 { Text("\(s.waitlistCount) waiting · \(s.requestedCount ?? 0) asking to join") }
            } }
            if scheduled && (s.actions?.addStudent ?? !(s.oneTime == true && s.seatsTaken >= s.capacity)) {
                Section(header: SageHeader("Add a student")) {
                    let booked = Set(data.roster.filter { !["cancelled", "late_cancelled", "declined"].contains($0.status) }.compactMap(\.playerId))
                    AddStudent(sessionId: s.id, oneTime: !(s.actions?.addEveryWeek ?? (s.oneTime != true)), clients: data.clients.filter { !booked.contains($0.playerId) }, reload: reload) { alert = $0 }
                }
            }
            if scheduled {
                if s.actions?.change ?? true { EditSessionSection(session: s, reload: reload) { alert = $0 } }
                if s.actions?.change ?? true {
                    Section {
                        Button { moving = true } label: { Text("Move").frame(minHeight: 44) }
                            .accessibilityIdentifier("manage.move")
                    }
                    .sheet(isPresented: $moving) { CoachMoveSheet(session: s, kids: data.roster.contains { $0.junior }, toldNames: data.roster.filter { !["cancelled", "late_cancelled", "declined"].contains($0.status) }.map { $0.junior ? ($0.contactName ?? $0.playerName) : $0.playerName }, reload: reload) }
                }
                if s.invitePending {
                    Section {
                        Button(role: .destructive) { confirmingInvite = true } label: { Text("Cancel invite").frame(maxWidth: .infinity, minHeight: 47) }
                            .buttonStyle(CancelOutlineStyle())
                            .accessibilityIdentifier("manage.cancelInvite")
                    }
                    .alert(cancelInviteTitle, isPresented: $confirmingInvite) {
                        Button("Cancel invite", role: .destructive) { Task { await cancelInvite() } }
                            .accessibilityIdentifier("manage.cancelInvite.go")
                        Button("Back", role: .cancel) {}
                    } message: {
                        Text(cancelInviteMessage)
                    }
                } else if s.actions.map({ $0.cancel || $0.rainOut }) ?? true { CancelSessionSection(session: s, roster: data.roster, reload: reload) { alert = $0 } }
            }
        }
        .alert(alert ?? "", isPresented: Binding { alert != nil } set: { if !$0 { alert = nil } }) { Button("OK") {} }
            }
        }
    }

    @ViewBuilder private func checkInLocked(reason: String) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Button {} label: { Text("Check in").frame(maxWidth: .infinity, minHeight: 44) }
                .buttonStyle(EPButtonStyle(role: .secondary))
                .disabled(true)
                .accessibilityIdentifier("manage.checkinLocked")
            Text(reason).font(.subheadline).foregroundStyle(EP.readable)
        }
    }

    private var checkInDayLabel: String {
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_US_POSIX")
        f.dateFormat = "EEE, MMM d"
        f.timeZone = TimeZone(identifier: s.timezone)
        return f.string(from: s.startsAt)
    }

    private func messagePlayers() async {
        let players = data.roster.filter { !["cancelled", "late_cancelled", "declined"].contains($0.status) }.compactMap(\.playerId)
        let target = MessageStartTarget.input(kind: s.kind, offeringId: s.offeringId, bookedPlayerIds: players)
        if let started = await perform(store, toasts, { () async throws(APIError) in try await store.api.run(.messagesStart, target) }) {
            navigator.open(.conversation(id: started.threadId), isProvider: true)
        }
    }
    private var cancelInviteTitle: String {
        if let subject = s.invitees?.first?.subject { return "Cancel the invite to \(subject)?" }
        return "Cancel this invite?"
    }

    private var cancelInviteMessage: String {
        guard let subject = s.invitees?.first?.subject else { return "" }
        return "\(s.title), \(VamoFormat.date(s.startsAt, timeZone: s.timezone)) \(VamoFormat.time(s.startsAt, timeZone: s.timezone)). \(subject) hasn\u{2019}t accepted, so nothing was paid. \(subject) is told."
    }

    private func cancelInvite() async {
        if let bookingId = s.invitees?.compactMap(\.bookingId).first {
            guard await perform(store, toasts, { () async throws(APIError) in try await store.api.run(.bookingsCancel, CancelBookingInput(bookingId: bookingId)) }) != nil else { return }
        } else if let inviteId = s.invitees?.compactMap(\.inviteId).first {
            guard await perform(store, toasts, { () async throws(APIError) in try await store.api.run(.clientsRemoveInvite, InviteIdInput(inviteId: inviteId)) }) != nil else { return }
        } else {
            return
        }
        toasts.success("Invite cancelled.")
        navigator.pop(showing: .calendar, matching: { if case .calendar = $0 { return true }; return false })
    }
}

private struct RosterList: View {
    let entries: [RosterEntry]
    let timeZone: String
    var hidePayActions = false
    var replies: [String: String] = [:]
    let reload: @MainActor () async -> Void
    @Environment(SessionStore.self) private var store
    @Environment(Toasts.self) private var toasts
    @Environment(Navigator.self) private var navigator
    @State private var removing: RosterEntry?

    var body: some View {
        if entries.isEmpty {
            Text("No one yet. Share the link or add a student below.").font(.subheadline).foregroundStyle(SagePaint.secondaryText)
        }
        ForEach(entries) { e in
            VStack(alignment: .leading, spacing: 8) {
                HStack(spacing: 10) {
                    Avatar(name: e.playerName, photoUrl: e.photoUrl, size: 32)
                    Group {
                        if let who = e.whoText {
                            Text(who).fontWeight(.medium)
                        } else {
                            Text(e.playerName).fontWeight(.medium) + Text(e.junior ? " · parent \(e.contactName ?? "")" : "").foregroundStyle(SagePaint.secondaryText)
                        }
                    }
                    .foregroundStyle(e.playerId == nil ? Color.primary : Color.accentColor)
                }
                .contentShape(Rectangle())
                .onTapGesture { if let id = e.playerId { navigator.open(.student(id: id), isProvider: true) } }
                .accessibilityAddTraits(e.playerId == nil ? [] : .isLink)
                if let level = VamoFormat.levelSummary(ratings: e.ratings, tier: e.tier) {
                    Text(level).font(.caption).foregroundStyle(SagePaint.secondaryText)
                }
                HStack(spacing: 8) {
                    let status = Labels.shared.rosterStatus(e.status)
                    StatusBadge(text: status.label, variant: status.variant)
                    if let reply = replies[e.bookingId] {
                        Text(reply).font(.caption).foregroundStyle(SagePaint.secondaryText).accessibilityIdentifier("roster.changeReply")
                    }
                    if let text = e.paymentText {
                        Text(text).font(.caption).foregroundStyle(SagePaint.secondaryText).accessibilityIdentifier("roster.paymentText")
                    }
                }
                SentClaimLine(claim: e.sentClaim, timeZone: timeZone, id: "roster.sentClaim")
                if let refund = e.refundDirect {
                    Text(VamoFormat.refundDirect(refund)).font(.caption.weight(.medium)).foregroundStyle(SagePaint.attention).accessibilityIdentifier("roster.refundDirect")
                }
                RefundSentLine(sent: e.refundSent, id: "roster")
                HStack(spacing: 14) {
                    if let playerId = e.playerId { Button { Task { await message(playerId) } } label: { Text("Message").frame(minHeight: 44) } }
                }
                .font(.caption).buttonStyle(.borderless)
                actions(e)
            }
            .padding(.vertical, 4)
            .accessibilityElement(children: .contain)
            .accessibilityIdentifier("roster.\(e.playerName)")
        }
        .confirmationDialog(removing.map { $0.removeConfirm ?? "Remove \($0.playerName)? They’ll be told and get all their money back." } ?? "",
                            isPresented: Binding { removing != nil } set: { if !$0 { removing = nil } }, titleVisibility: .visible) {
            Button("Remove", role: .destructive) {
                if let e = removing {
                    Task { await act(.bookingsCancelByCoach(e.bookingId)) }
                }
            }
        }
    }

    private func actions(_ e: RosterEntry) -> some View {
        let can = e.actions
        var list: [RowAction] = []
        if can?.approve == true { list.append(RowAction(id: "Approve", label: "Approve") { await act(.approve(e.bookingId)) }) }
        if can?.decline == true { list.append(RowAction(id: "Decline", label: "Decline") { await act(.decline(e.bookingId)) }) }
        if can?.attendance == true {
            if e.status != "attended" { list.append(RowAction(id: "Attended", label: "Attended") { await act(.attendance(e.bookingId, "attended")) }) }
            if e.status != "no_show" {
                list.append(RowAction(id: "No-show", label: "No-show",
                                      confirm: .init(title: e.noShowConfirm ?? "Mark \(e.playerName.split(separator: " ").first.map(String.init) ?? e.playerName) as a no-show?",
                                                     yes: "No-show", role: .destructive, inline: true)) { await act(.attendance(e.bookingId, "no_show")) })
            }
        }
        if can?.refundSent == true, let refund = e.refundDirect {
            list.append(RowAction(id: "refundSent", label: Labels.shared.pay("refundSentButton"),
                                  confirm: .init(title: refund.confirm ?? VamoFormat.refundDirect(refund), yes: Labels.shared.pay("refundSentYes"))) {
                await act(.refundSent(e.bookingId), success: Labels.shared.pay("refundSentButton"))
            })
        }
        if can?.markPaid == true && !hidePayActions {
            list.append(.markPaid(e.markPaidConfirm ?? "Mark \(e.playerName) paid?", label: e.markPaidLabel, methods: e.markPaidMethods, preferred: e.markPaidMethod) { method in await markPaid(e.bookingId, method) })
        }
        if (e.owedCents ?? 0) > 0 && (can?.remind == true || e.remindedText != nil) {
            let remind = can?.remind == true
            list.append(RowAction(id: "roster.remind", label: remind ? Labels.shared.paymentReminderCopy("sendReminder") : e.remindedText ?? "",
                                  disabled: !remind) { await act(.remind(e.bookingId), success: "Reminder sent") })
        }
        if can?.admit == true, let label = e.admitLabel {
            list.append(RowAction(id: "admit", label: label, confirm: e.admitConfirm.map { .init(title: $0, yes: label) }) { await admit(e) })
        }
        if can?.waive == true { list.append(RowAction(id: "Don’t charge", label: "Don’t charge") { await act(.waive(e.bookingId), success: "No charge") }) }
        if can?.remove == true { list.append(RowAction(id: "Remove", label: "Remove", role: .destructive) { removing = e }) }
        if let fix = e.paidFix { list += paidFixActions(fix, session: store, toasts: toasts, reload: reload) }
        return RowActionBar(actions: list)
    }

    private func markPaid(_ bookingId: String, _ method: PayMethod) async {
        let api = store.api
        if let result = await perform(store, toasts, { () async throws(APIError) in try await api.run(.bookingsMarkPaid, MarkPaidInput(bookingId: bookingId, method: method)) }) {
            toasts.markedPaid(result, session: store) { () async throws(APIError) in try await api.run(.bookingsUnmarkPaid, BookingInput(bookingId: bookingId)) }
        }
        await reload()
    }

    private func admit(_ e: RosterEntry) async {
        if let result = await perform(store, toasts, resolveError: { PackPay.bookingRefusal($0) }, { () async throws(APIError) in try await store.api.run(.bookingsAdmit, BookingInput(bookingId: e.bookingId)) }) {
            toasts.success(result.message)
        }
        await reload()
    }

    private enum Action {
        case approve(String), decline(String), attendance(String, String), markPaid(String, PayMethod), refundSent(String), waive(String), remind(String), bookingsCancelByCoach(String)
    }

    @discardableResult
    private func act(_ action: Action, success: String? = nil) async -> Bool {
        let api = store.api
        let done = await perform(store, toasts) { () async throws(APIError) -> String? in
            switch action {
            case .approve(let id): return try await api.run(.bookingsApprove, BookingInput(bookingId: id)).message
            case .decline(let id): return try await api.run(.bookingsDecline, BookingInput(bookingId: id)).message
            case .attendance(let id, let outcome): _ = try await api.run(.bookingsAttendance, AttendanceInput(bookingId: id, outcome: outcome))
            case .markPaid(let id, let method): _ = try await api.run(.bookingsMarkPaid, MarkPaidInput(bookingId: id, method: method))
            case .refundSent(let id): _ = try await api.run(.bookingsRefundSent, BookingInput(bookingId: id))
            case .waive(let id): _ = try await api.run(.bookingsWaiveFee, BookingInput(bookingId: id))
            case .remind(let id): _ = try await api.run(.moneyRemind, RemindInput(bookingId: id)); return success
            case .bookingsCancelByCoach(let id):
                let result = try await api.run(.bookingsCancel, CancelBookingInput(bookingId: id))
                return result.message ?? result.summary
            }
            return nil
        }
        guard let done else { return false }
        if let text = done ?? success { toasts.success(text) }
        await reload()
        return true
    }

    private func message(_ playerId: String) async {
        if let started = await perform(store, toasts, { () async throws(APIError) in try await store.api.run(.messagesStart, StartThreadInput(playerId: playerId)) }) {
            navigator.open(.conversation(id: started.threadId), isProvider: true)
        }
    }
}

struct AddStudent: View {
    let sessionId: String
    let oneTime: Bool
    let clients: [Client]
    let reload: @MainActor () async -> Void
    let alert: (String) -> Void
    @Environment(SessionStore.self) private var store
    @Environment(Toasts.self) private var toasts
    @State private var allFuture = false
    @State private var addingId = ""

    var body: some View {
        if clients.isEmpty {
            Text("Add students in Students to book them here.").font(.subheadline).foregroundStyle(SagePaint.secondaryText)
        } else {
            PlayerPicker(students: clients.map(PickedPlayer.init(student:)), identifier: "manage.addPlayer", onPick: { pick in
                add(pick)
            }, revealRowsOnFocus: true)
            if !oneTime { Toggle("Every week", isOn: $allFuture).accessibilityIdentifier("manage.addPlayer.weekly") }
        }
    }

    private func add(_ pick: PickedPlayer) {
        guard let pid = pick.playerId, clients.contains(where: { $0.playerId == pid }), addingId.isEmpty else { return }
        addingId = pid
        Task {
            defer { addingId = "" }
            let input = AddPlayerInput(sessionId: sessionId, playerId: pid, allFuture: !oneTime && allFuture)
            guard let result = await perform(store, toasts, { () async throws(APIError) in try await store.api.run(.bookingsAddPlayer, input) }) else { return }
            let skipped = result.results.filter { $0.status == "skipped" }.count
            if let message = result.message {
                toasts.success(message)
            } else {
                alert(SessionAddStudent.addedSummary(added: result.added, skipped: skipped))
            }
            await reload()
        }
    }
}

private struct CancelOutlineStyle: ButtonStyle {
    @Environment(\.isEnabled) private var enabled
    func makeBody(configuration: Configuration) -> some View {
        let shape = RoundedRectangle(cornerRadius: EmeraldPearl.Geometry.buttonRadius, style: .continuous)
        configuration.label
            .font(.body.weight(.semibold))
            .foregroundStyle(EP.red)
            .frame(maxWidth: .infinity, minHeight: EmeraldPearl.Geometry.buttonHeight)
            .background(shape.fill(Color.clear))
            .overlay(shape.strokeBorder(EP.sage, lineWidth: EmeraldPearl.Geometry.buttonBorder))
            .contentShape(shape)
            .opacity(enabled ? 1 : 0.4)
    }
}

private struct CompactSessionContent: View {
    let data: ManageSessionScreen.Data
    let reload: @MainActor () async -> Void
    @Environment(SessionStore.self) private var store
    @Environment(Toasts.self) private var toasts
    @Environment(Navigator.self) private var navigator
    @State private var alert: String?
    @State private var editing = false
    @State private var moving = false

    private var s: SessionView { data.session }
    private var player: RosterEntry? { data.roster.first }
    private var firstName: String { String((player?.playerName ?? s.title).split(separator: " ").first ?? Substring("")) }
    private var dateText: String { VamoFormat.date(s.startsAt, timeZone: s.timezone) }
    private var timeText: String { GridTimeText.shortServer("\(VamoFormat.time(s.startsAt, timeZone: s.timezone)) – \(VamoFormat.time(s.endsAt, timeZone: s.timezone))") }

    var body: some View {
        VStack(spacing: 0) {
            EPHero {
                HStack(spacing: 12) {
                    Avatar(name: player?.playerName ?? s.title, photoUrl: player?.photoUrl, size: 44).accessibilityHidden(true)
                    VStack(alignment: .leading, spacing: 2) {
                        Text(s.title).font(.headline)
                            .accessibilityIdentifier("compact.title")
                        Text("\(player?.playerName ?? "") · \(dateText)").font(.subheadline)
                            .accessibilityIdentifier("compact.subtitle")
                    }
                    Spacer(minLength: 8)
                    if s.isCancelled { StatusBadge(text: "Cancelled", variant: "error").accessibilityIdentifier("compact.cancelled") }
                }
            }
            Divider().overlay(EP.hairline)
            Group {
            ScrollView {
                VStack(spacing: 0) {
                    factRow("Date", dateText, id: "compact.date", maxLines: 2, minHeight: 39)
                    Divider().overlay(EP.hairline)
                    factRow("Time", timeText, id: "compact.time", minHeight: 26)
                    Divider().overlay(EP.hairline)
                    factRow("Court", s.locationName ?? "—", id: "compact.court", minHeight: 26)
                    Divider().overlay(EP.hairline)
                    factRow("Payment", player?.paymentText ?? "—", id: "compact.payment", minHeight: 26)
                    Divider().overlay(EP.hairline)
                }
                .padding(.horizontal, 17)
                VStack(spacing: 9) {
                    if !s.isCancelled {
                        Button { Task { await messagePlayers() } } label: { Text("Message \(firstName)").fontWeight(.semibold).frame(maxWidth: .infinity, minHeight: 48) }
                            .buttonStyle(EPButtonStyle(role: .secondary, minHeight: 48))
                            .frame(maxWidth: .infinity, minHeight: 48)
                            .accessibilityIdentifier("compact.message")
                        HStack(spacing: 12) {
                            Button("Edit") { editing.toggle() }
                                .buttonStyle(EPButtonStyle(role: .secondary, minHeight: 47))
                                .frame(maxWidth: .infinity, minHeight: 47)
                                .accessibilityIdentifier("compact.edit")
                            Button("Move") { moving = true }
                                .buttonStyle(EPButtonStyle(role: .secondary, minHeight: 47))
                                .frame(maxWidth: .infinity, minHeight: 47)
                                .accessibilityIdentifier("compact.move")
                        }
                        .sheet(isPresented: $moving) { CoachMoveSheet(session: s, kids: data.roster.contains { $0.junior }, toldNames: data.roster.filter { !["cancelled", "late_cancelled", "declined"].contains($0.status) }.map { $0.junior ? ($0.contactName ?? $0.playerName) : $0.playerName }, reload: reload) }
                        if s.actions.map({ $0.cancel || $0.rainOut }) ?? true {
                            CancelSessionSection(session: s, roster: data.roster, reload: reload, alert: { alert = $0 }, compact: true)
                        }
                    }
                    if editing && (s.actions?.change ?? true) {
                        EditSessionSection(session: s, reload: reload) { alert = $0 }
                    }
                }
                .padding(.horizontal, EmeraldPearl.Geometry.sheetPadding)
                .padding(.vertical, 12)
            }
            }
        }
        .scrollDismissesKeyboard(.interactively)
        .dismissKeyboardOnTapOutside()
        .epNavigationBar()
        .alert(alert ?? "", isPresented: Binding { alert != nil } set: { if !$0 { alert = nil } }) { Button("OK") {} }
    }

    private func factRow(_ label: String, _ value: String, id: String, maxLines: Int = 1, minHeight: CGFloat = 28) -> some View {
        HStack(alignment: .firstTextBaseline) {
            Text(label).font(.subheadline)
            Spacer(minLength: 12)
            Text(value).font(.subheadline).multilineTextAlignment(.trailing).lineLimit(maxLines)
        }
        .frame(minHeight: minHeight)
        .padding(.vertical, 2)
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier(id)
    }

    private func messagePlayers() async {
        let players = data.roster.filter { !["cancelled", "late_cancelled", "declined"].contains($0.status) }.compactMap(\.playerId)
        let target = MessageStartTarget.input(kind: s.kind, offeringId: s.offeringId, bookedPlayerIds: players)
        if let started = await perform(store, toasts, { () async throws(APIError) in try await store.api.run(.messagesStart, target) }) {
            navigator.open(.conversation(id: started.threadId), isProvider: true)
        }
    }

}

private struct EditSessionSection: View {
    let session: SessionView
    let reload: @MainActor () async -> Void
    let alert: (String) -> Void
    @Environment(SessionStore.self) private var store
    @Environment(Toasts.self) private var toasts
    @State private var start = Date()
    @State private var duration = 60
    @State private var capacity = 1
    @State private var note = ""
    @State private var courtStatus = "unknown"
    @State private var confirmation = ""
    @State private var saving = false
    @State private var filled = false
    @State private var moveIn: String?
    @State private var clashMessage: String?
    @State private var clashInput: UpdateSessionInput?
    @State private var clashMove = false
    @State private var clashRetried = false
    @State private var movePrompt: String?
    @State private var pendingMove: UpdateSessionInput?

    var body: some View {
        Section {
            FormDateTimeRow(label: "Date", selection: $start)
            FormDateTimeRow(label: "Time", selection: $start, components: [.hourAndMinute]).accessibilityIdentifier("manage.time")
            Stepper("Minutes: \(duration)", value: $duration, in: 15...480, step: 15)
            Stepper("Spots: \(capacity)", value: $capacity, in: 1...40)
            Picker("Court booking", selection: $courtStatus) {
                Text("Not set").tag("unknown")
                Text("Needs booking").tag("needs_booking")
                Text("Booked").tag("booked")
                Text("First-come courts").tag("walk_up")
            }
            if courtStatus == "booked" { FormField("Confirmation #", text: $confirmation) }
            if let url = session.courtBookingUrl.flatMap(URL.init(string:)), courtStatus != "booked" {
                Link(destination: url) { Label("Book the court", systemImage: "arrow.up.right.square") }
            }
            FormField("Note for players", text: $note, prompt: "Bring water; we’re on court 4 today")
            Button(saving ? "Saving…" : "Save", action: save).disabled(saving).transaction { $0.animation = nil }.accessibilityIdentifier("manage.save")
        } header: { SageCopy {
            Text("Change this \(Labels.shared.offeringNoun(session.kind))")
        } } footer: { SageCopy {
            Text("Booked players are notified automatically if the time changes." + (session.courtBookingNote.map { " Booking opens: \($0)" } ?? ""))
        } }
        .environment(\.timeZone, TimeZone(identifier: session.timezone) ?? .current)
        .environment(\.calendar, Zoned.calendar(session.timezone))
        .onAppear(perform: fill)
        .alert(moveIn ?? "", isPresented: Binding { moveIn != nil } set: { if !$0 { moveIn = nil } }) {
            Button("Cancel", role: .cancel) {}
            Button("Save") { Task { await commit(input) } }
        }
        .alert(movePrompt ?? "", isPresented: Binding { movePrompt != nil } set: { if !$0 { movePrompt = nil } }) {
            Button("Cancel", role: .cancel) {
                start = session.startsAt
                duration = Int(session.endsAt.timeIntervalSince(session.startsAt) / 60)
            }
            Button("Move") { if let pendingMove { Task { await commit(pendingMove, move: true) } } }
                .accessibilityIdentifier("manage.move.confirm")
        }
        .alert(SessionMoveClash.title, isPresented: Binding { clashMessage != nil } set: { if !$0 { clashMessage = nil } }) {
            Button(SessionMoveClash.moveAnyway) {
                if var retry = clashInput {
                    retry.allowOverlap = true
                    clashRetried = true
                    let move = clashMove
                    clashMessage = nil
                    clashInput = nil
                    Task { await commit(retry, move: move) }
                }
            }
            .accessibilityIdentifier("manage.move.anyway")
            Button(SessionMoveClash.back, role: .cancel) {
                clashMessage = nil
                clashInput = nil
                clashRetried = false
            }
        } message: {
            Text(clashMessage ?? "")
        }
    }

    private func fill() {
        guard !filled else { return }
        filled = true
        start = session.startsAt
        duration = Int(session.endsAt.timeIntervalSince(session.startsAt) / 60)
        capacity = session.capacity
        note = session.note ?? ""
        courtStatus = session.courtStatus ?? "unknown"
        confirmation = session.courtConfirmation ?? ""
    }

    private var input: UpdateSessionInput {
        let local = Zoned.strings(start, timeZone: session.timezone)
        return UpdateSessionInput(sessionId: session.id, date: local.date, startTime: local.time, durationMinutes: duration, capacity: capacity,
                                  note: note.isEmpty ? nil : note, courtStatus: courtStatus, courtConfirmation: confirmation.isEmpty ? nil : confirmation)
    }

    private func save() {
        saving = true
        clashMessage = nil
        clashInput = nil
        clashRetried = false
        Task {
            let input = self.input
            if capacity > session.capacity {
                do throws(APIError) {
                    let preview = try await store.api.run(.sessionsUpdatePreview, input)
                    if let text = preview.text {
                        moveIn = text
                        saving = false
                        return
                    }
                } catch {
                    if SessionMoveClash.isClash(reason: error.reason) {
                        clashInput = input
                        clashMove = false
                        clashMessage = SessionMoveClash.message(for: error)
                    } else {
                        store.handle(error)
                        toasts.error(error)
                    }
                    saving = false
                    return
                }
            }
            await commit(input)
        }
    }

    private func commit(_ input: UpdateSessionInput, move: Bool = false) async {
        saving = true
        defer { saving = false }
        let result: Notified
        do throws(APIError) {
            result = try await store.api.run(move ? .sessionsMove : .sessionsUpdate, input)
            store.dataChanged()
        } catch {
            if error.reason == "move_needed" {
                do throws(APIError) {
                    let text = try await store.api.run(.sessionsMovePreview, input).text
                    pendingMove = input
                    movePrompt = text
                } catch {
                    if SessionMoveClash.isClash(reason: error.reason) {
                        clashInput = input
                        clashMove = true
                        clashMessage = SessionMoveClash.message(for: error)
                    } else {
                        store.handle(error)
                        toasts.error(error)
                    }
                }
            } else if SessionMoveClash.isClash(reason: error.reason) {
                if clashRetried {
                    store.handle(error)
                    toasts.error(error)
                } else {
                    clashInput = input
                    clashMove = move
                    clashMessage = SessionMoveClash.message(for: error)
                }
            } else {
                store.handle(error)
                toasts.error(error)
            }
            return
        }
        clashRetried = false
        do {
            if let message = result.message { toasts.success(message) } else if let notified = result.notified, notified > 0 { alert("\(notified) player\(notified == 1 ? "" : "s") notified of the new time.") }
            await reload()
        }
    }
}

private struct CancelSessionSection: View {
    let session: SessionView
    let roster: [RosterEntry]
    let reload: @MainActor () async -> Void
    let alert: (String) -> Void
    var compact = false
    @Environment(SessionStore.self) private var store
    @Environment(Toasts.self) private var toasts
    @Environment(Navigator.self) private var navigator
    @State private var confirming = false
    @State private var busy = false

    private var day: String { Zoned.strings(session.startsAt, timeZone: session.timezone).date }
    private var canCancel: Bool { session.actions?.cancel ?? true }
    private var canRainOut: Bool { session.actions?.rainOut ?? true }
    private var restOfDay: Bool { session.started == true }
    private var rainOutLabel: String { Labels.shared.session(restOfDay ? "cancelRestOfToday" : "rainOut") }

    private var copy: CancelCopy {
        let zone = session.timezone
        let booked = roster.filter { !["cancelled", "late_cancelled", "declined"].contains($0.status) }
        return SessionCancelCopy.make(SessionCancelCopy.rosterInput(
            lessons: [CancelCopyLesson(title: session.title, timeText: SessionCancelCopy.shortTime(session.startsAt, timeZone: zone))],
            dateShort: VamoFormat.date(session.startsAt, timeZone: zone),
            roster: booked.map { RosterCancelRow(name: $0.playerName, paymentStatus: $0.paymentStatus) },
            isDay: false))
    }

    var body: some View {
        if compact {
            HStack(spacing: 12) {
                if canCancel {
                    Button(role: .destructive) { confirming = true } label: { Text("Cancel").frame(maxWidth: .infinity, minHeight: 47) }
                        .buttonStyle(CancelOutlineStyle())
                        .accessibilityIdentifier("compact.cancel")
                }
                if canRainOut {
                    Button { navigator.open(.cancelDay(date: day), isProvider: true) } label: { Text("Cancel day").frame(maxWidth: .infinity, minHeight: 47) }
                        .buttonStyle(CancelOutlineStyle())
                        .disabled(busy)
                        .accessibilityIdentifier("compact.cancelDay")
                }
            }
            .listRowSeparator(.hidden)
            .sheet(isPresented: $confirming) { cancelSheet }
        } else {
        Section {
            if canCancel { Button(role: .destructive) { confirming = true } label: { Text("Cancel this \(Labels.shared.offeringNoun(session.kind))").foregroundStyle(SagePaint.destructive).frame(minHeight: 44) }.disabled(busy) }
            if canRainOut {
                if restOfDay {
                    Button { navigator.open(.cancelDay(date: day), isProvider: true) } label: { Text(rainOutLabel).frame(minHeight: 44) }.disabled(busy).accessibilityIdentifier("manage.cancelDay")
                } else {
                    NavigationLink(value: AppLink.cancelDay(date: Zoned.strings(session.startsAt, timeZone: session.timezone).date)) { Text(rainOutLabel).frame(minHeight: 44) }
                        .disabled(busy).accessibilityIdentifier("manage.cancelDay")
                }
            }
        } header: { SageCopy {
            Text("Cancel")
                .sheet(isPresented: $confirming) { cancelSheet }
        } }
        }
    }

    private var cancelSheet: some View {
        CoachCancelDialog(title: copy.title, message: copy.body, confirmLabel: copy.confirm) {
            confirming = false
            Task { await cancelOne() }
        }
    }

    private func cancelOne() async {
        busy = true
        defer { busy = false }
        guard let result = await perform(store, toasts, { () async throws(APIError) in try await store.api.run(.sessionsCancel, CancelSessionInput(sessionId: session.id, reason: nil)) }) else { return }
        alert(result.message ?? "Cancelled. \(result.notified) notified.")
        await reload()
    }
}

enum Zoned {
    static func calendar(_ timeZone: String) -> Calendar {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: timeZone) ?? .current
        calendar.locale = Locale.current
        return calendar
    }

    static func strings(_ date: Date, timeZone: String) -> (date: String, time: String) {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: timeZone) ?? .current
        let c = calendar.dateComponents([.year, .month, .day, .hour, .minute], from: date)
        return (String(format: "%04d-%02d-%02d", c.year!, c.month!, c.day!), String(format: "%02d:%02d", c.hour!, c.minute!))
    }

    static func date(_ day: String, _ time: String, timeZone: String) -> Date? {
        let d = day.split(separator: "-").compactMap { Int($0) }
        let t = time.split(separator: ":").compactMap { Int($0) }
        guard d.count == 3, t.count == 2 else { return nil }
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: timeZone) ?? .current
        return calendar.date(from: DateComponents(year: d[0], month: d[1], day: d[2], hour: t[0], minute: t[1]))
    }

    static func today(_ timeZone: String) -> String { strings(.now, timeZone: timeZone).date }
}
