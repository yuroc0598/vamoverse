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
            let view = try await session.api.run(.getCoachSession, SessionIdInput(sessionId: sessionId))
            let rows = try await session.api.allPages(.getRoster, SessionIdInput(sessionId: sessionId)) as [RosterEntry]
            return Data(session: view,
                 roster: rows,
                 clients: try await session.api.allPages(.listClients, ClientsListInput()) as [Client],
                 changeCounts: view.changeCounts ?? ChangeCounts(),
                 rosterChanges: rows.map { RosterChangeRow(bookingId: $0.bookingId, change: $0.change) })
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
    @Environment(\.dismiss) private var dismiss
    @State private var alert: String?
    @State private var moving = false
    @State private var changeCard: MoveCard?
    @State private var editing = false
    @State private var confirmingInvite = false
    @State private var checkingIn = false
    @State private var showingAdd = false
    @State private var menuEntry: RosterEntry?
    @State private var confirmStop = false
    @State private var stopPreview: StopPreview?

    private var s: SessionView { data.session }
    private var stopCandidate: Bool { !s.offeringId.isEmpty && s.oneTime != true }
    private var scheduled: Bool { s.status == "scheduled" }
    private var sessionOn: Bool { (s.started ?? false) && !(s.ended ?? false) }
    private var sessionEnded: Bool { s.ended ?? false }
    private var isTournament: Bool { s.kind == "tournament" || s.kind == "match" }
    private var showEdit: Bool { !s.isCancelled && !sessionOn && !sessionEnded && !isTournament && (s.actions?.change ?? true) }
    private var showMove: Bool { scheduled && !sessionOn && !sessionEnded && !isTournament && s.moveRequest?.isOpen != true && (s.actions?.change ?? true) }
    private var tz: TimeZone { TimeZone(identifier: s.timezone) ?? .current }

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

    private var liveEntries: [RosterEntry] { data.roster.filter { !["cancelled", "late_cancelled", "declined"].contains($0.status) } }
    private var openTime: Bool { !s.isCancelled && liveEntries.isEmpty }
    private var single: RosterEntry? { liveEntries.count == 1 ? liveEntries[0] : nil }
    private var showPlayers: Bool { ["group", "semi_private", "camp", "tournament", "match"].contains(s.kind) }
    private var overbooked: Bool { s.bookedCount > s.capacity }
    private var canAddStudent: Bool { s.actions?.addStudent ?? !(s.oneTime == true && s.seatsTaken >= s.capacity) }
    private var showAddButton: Bool { openTime && scheduled && canAddStudent }

    private var messageLabel: String {
        if let one = single {
            let name = one.junior ? (one.contactName ?? one.playerName) : one.playerName
            return "Message \(EventPlayerStatus.firstName(name))"
        }
        return "Message group"
    }

    private var dateLine: String {
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_US_POSIX")
        f.dateFormat = "EEE, MMM d"
        f.timeZone = tz
        return f.string(from: s.startsAt)
    }

    private var timeLine: String {
        var cal = Calendar(identifier: .gregorian)
        cal.timeZone = tz
        func parts(_ d: Date) -> (String, String) {
            let h = cal.component(.hour, from: d), m = cal.component(.minute, from: d)
            let h12 = h % 12 == 0 ? 12 : h % 12
            return ("\(h12)\(m == 0 ? "" : String(format: ":%02d", m))", h < 12 ? "AM" : "PM")
        }
        let (a, am) = parts(s.startsAt)
        let (b, bm) = parts(s.endsAt)
        if am == bm { return "\(a)–\(b) \(bm)" }
        return "\(a) \(am)–\(b) \(bm)"
    }

    private var cardExtras: [String] {
        var lines: [String] = []
        if let note = s.locationNote, !note.isEmpty { lines.append(note) }
        if s.courtStatus == "booked" {
            lines.append("Court booked" + (s.courtConfirmation.map { " · #\($0)" } ?? ""))
        } else if s.courtStatus == "walk_up" {
            lines.append("First-come courts: arrive a few minutes early.")
        }
        return lines
    }

    private var priceText: String {
        if s.priceCents <= 0 { return "Free" }
        let money = VamoFormat.money(s.priceCents)
        return (s.kind == "group" || s.kind == "semi_private") ? "\(money) per player" : money
    }

    private var pill: (String, EventPillStyle)? {
        if openTime { return ("Not booked", .neutral) }
        guard let one = single, one.status != "invited" else { return nil }
        if let claim = one.sentClaim {
            let payer = one.junior ? (one.contactName ?? one.playerName) : one.playerName
            return ("\(EventPlayerStatus.firstName(payer)) says they paid \(VamoFormat.money(claim.amountCents))", .neutral)
        }
        switch one.paymentStatus {
        case "credit": return ("Prepaid", .paid)
        case "paid", "paid_external": return ("Paid", .paid)
        default: return ("Not paid", .unpaid)
        }
    }

    private var bookedRows: [RosterEntry] {
        liveEntries.filter { ClassWaitlistLogic.rowState($0) == "booked" }
    }

    private var legacyRows: [RosterEntry] {
        data.roster.filter { e in
            ["cancelled", "late_cancelled", "declined"].contains(e.status) && ClassWaitlistLogic.rowState(e) == "booked"
        }
    }

    var body: some View {
        EPPageScreen(title: nil, header: { pageHeader }) {
            List {
                EventSummaryCard(kind: s.kind, dateLine: dateLine, title: s.title, timeLine: timeLine,
                                 duration: EventDurationText.label(start: s.startsAt, end: s.endsAt),
                                 placeName: s.locationName, placeAddress: s.locationAddress, extras: cardExtras)
                    .listRowInsets(EdgeInsets(top: 14, leading: 16, bottom: 4, trailing: 16))
                    .listRowSeparator(.hidden)
                    .listRowBackground(Color.clear)
                if let card = s.moveRequest, card.isOpen {
                    CoachMovePanel(card: card, sessionKind: s.kind, sessionTitle: s.title, timeZone: s.timezone, reload: reload, onDone: { toasts.success($0) }, onChangeRequest: {
                        changeCard = card
                        moving = true
                    })
                    .listRowInsets(EdgeInsets(top: 4, leading: 16, bottom: 4, trailing: 16))
                    .listRowSeparator(.hidden)
                    .listRowBackground(Color.clear)
                }
                if openTime {
                    stateBox(text: "Saved. Anyone can book it.", systemImage: "checkmark.circle", tint: Color(hex: 0x295D47), fill: Color(hex: 0xE6F5EB), id: "manage.openTime")
                }
                if s.invitePending, let banner = s.invitees?.first?.banner {
                    stateBox(text: banner, systemImage: "exclamationmark.triangle", tint: Color(hex: 0x74500F), fill: Color(hex: 0xFFF6DF), id: "manage.inviteBanner")
                }
                EventWhiteCard(playerName: single.map(\.playerName), playerId: single?.playerId, priceText: priceText, pillText: pill?.0, pillStyle: pill?.1 ?? .neutral)
                    .listRowInsets(EdgeInsets(top: 4, leading: 16, bottom: 4, trailing: 16))
                    .listRowSeparator(.hidden)
                    .listRowBackground(Color.clear)
                actionButtons
                    .listRowInsets(EdgeInsets(top: 4, leading: 16, bottom: 4, trailing: 16))
                    .listRowSeparator(.hidden)
                    .listRowBackground(Color.clear)
                    .sheet(isPresented: $moving) {
                        CoachMoveSheet(sessionId: s.id, sessionKind: s.kind, sessionTitle: s.title, timeZone: s.timezone, startsAt: s.startsAt, endsAt: s.endsAt, place: s.locationName, repeats: s.oneTime != true, supersedes: changeCard?.changeId, initialDate: changeCard?.dates.first, reload: reload, onDone: { toast in
                            moving = false
                            changeCard = nil
                            toasts.success(toast)
                        }, onBack: {
                            moving = false
                            changeCard = nil
                        })
                    }
                if showingAdd && openTime {
                    AddStudent(sessionId: s.id, oneTime: !(s.actions?.addEveryWeek ?? (s.oneTime != true)), clients: addClients, reload: reload) { alert = $0 }
                        .listRowInsets(EdgeInsets(top: 4, leading: 16, bottom: 4, trailing: 16))
                        .listRowSeparator(.hidden)
                        .listRowBackground(Color.clear)
                }
                if showPlayers {
                    Section {
                        ForEach(bookedRows) { e in
                            playerRow(e)
                                .listRowInsets(EdgeInsets(top: 0, leading: 16, bottom: 0, trailing: 8))
                                .listRowSeparator(.hidden)
                                .listRowBackground(Color.clear)
                        }
                        ForEach(legacyRows) { e in
                            LegacyRosterRow(entry: e, timeZone: s.timezone, replies: changeReplies, reload: reload)
                                .listRowInsets(EdgeInsets(top: 0, leading: 16, bottom: 0, trailing: 16))
                                .listRowSeparator(.hidden)
                                .listRowBackground(Color.clear)
                        }
                        ClassWaitlistSection(entries: data.roster, sessionTitle: s.title, dayLine: dateLine, booked: s.bookedCount, capacity: s.capacity, timezone: s.timezone) {
                            Task { await reload() }
                        }
                    } header: {
                        playersHeader
                    }
                }
                Section(header: SageHeader("Details")) { SessionDetails(session: s, coach: true) }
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
                if scheduled && canAddStudent && !openTime {
                    Section(header: SageHeader(s.kind == "hitting" ? "Add a player" : "Add a student")) {
                        AddStudent(sessionId: s.id, oneTime: !(s.actions?.addEveryWeek ?? (s.oneTime != true)), clients: addClients, reload: reload) { alert = $0 }
                    }
                }
                if scheduled, !s.invitePending, !sessionEnded, s.actions.map({ $0.cancel || $0.rainOut }) ?? true {
                    ShareLink(item: store.api.baseURL.appending(path: "s/\(s.id)")) {
                        HStack {
                            Text("Share").font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                            Spacer()
                            Image(systemName: "square.and.arrow.up").foregroundStyle(SagePaint.secondaryText)
                        }
                        .frame(minHeight: 44)
                        .contentShape(Rectangle())
                    }
                    .accessibilityLabel("Share")
                    .accessibilityIdentifier("manage.share")
                }
                if scheduled {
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
                    } else if !sessionEnded, s.actions.map({ $0.cancel || $0.rainOut }) ?? true {
                        CancelSessionSection(session: s, roster: data.roster, reload: reload, stopSeries: stopCandidate ? { Task { await previewStop() } } : nil) { alert = $0 }
                    }
                }
            }
            .listStyle(.plain)
        }
        .alert(alert ?? "", isPresented: Binding { alert != nil } set: { if !$0 { alert = nil } }) { Button("OK") {} }
        .overlay {
            if confirmStop {
                if let preview = stopPreview {
                    StopSeriesCard(preview: preview, cardId: "manage.stop.card",
                                   onStop: { cancel in confirmStop = false; Task { await stop(cancelBooked: cancel) } },
                                   onBack: { confirmStop = false })
                }
            }
        }
        .sheet(isPresented: $editing) {
            EditSessionForm(session: s, roster: data.roster, reload: reload)
        }
    }

    private var addClients: [Client] {
        let booked = Set(data.roster.filter { ClassWaitlistLogic.bookingBlocksAdd($0.status) }.compactMap(\.playerId))
        return data.clients.filter { !booked.contains($0.playerId) }
    }

    private var pageHeader: some View {
        HStack(spacing: 11) {
            Button { dismiss() } label: {
                Image(systemName: "chevron.left")
                    .font(.system(size: 17, weight: .semibold))
                    .foregroundStyle(EP.text(.primary, on: .green))
                    .frame(width: 42, height: 42)
                    .background(Circle().fill(Color.white))
                    .accessibilityHidden(true)
            }
            .buttonStyle(.plain)
            .contentShape(Circle())
            .accessibilityLabel("Back")
            .accessibilityIdentifier("manage.back")
            Text("Event details")
                .font(.system(size: 22, weight: .bold))
                .foregroundStyle(EP.text(.primary, on: .green))
                .frame(maxWidth: .infinity, alignment: .leading)
                .accessibilityIdentifier("manage.title")
            if showEdit {
                Button("Edit") { editing = true }
                    .font(.system(size: 14, weight: .semibold))
                    .foregroundStyle(EP.ink)
                    .padding(.horizontal, 14)
                    .padding(.vertical, 8)
                    .background(Color.white, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                    .accessibilityIdentifier("manage.edit")
            }
        }
        .padding(.horizontal, 16)
        .padding(.bottom, 8)
    }

    private func stateBox(text: String, systemImage: String, tint: Color, fill: Color, id: String) -> some View {
        HStack(spacing: 8) {
            Image(systemName: systemImage).font(.subheadline.weight(.semibold)).foregroundStyle(tint).accessibilityHidden(true)
            Text(text).font(.subheadline).foregroundStyle(EP.ink)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(12)
        .background(fill, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
        .accessibilityIdentifier(id)
        .listRowInsets(EdgeInsets(top: 4, leading: 16, bottom: 4, trailing: 16))
        .listRowSeparator(.hidden)
        .listRowBackground(Color.clear)
    }

    private var actionButtons: some View {
        GeometryReader { proxy in
            let w = proxy.size.width
            let split = showMove && (showAddButton || !openTime)
            let left = split ? (w - 8) * 201 / 348 : w
            HStack(spacing: 8) {
                if showAddButton || !openTime {
                    Button {
                        if openTime { showingAdd.toggle() } else { Task { await messageTap() } }
                    } label: {
                        Label(openTime ? (s.kind == "hitting" ? "Add player" : "Add student") : messageLabel, systemImage: openTime ? "plus" : "message")
                            .font(.system(size: 14, weight: .semibold))
                            .frame(width: left, height: 46)
                    }
                    .buttonStyle(.plain)
                    .foregroundStyle(Color.white)
                    .background(Color(hex: 0x406B59), in: RoundedRectangle(cornerRadius: 13, style: .continuous))
                    .accessibilityIdentifier("manage.message")
                }
                if showMove {
                    Button { moving = true } label: {
                        Label("Move", systemImage: "calendar.badge.clock")
                            .font(.system(size: 14, weight: .semibold))
                            .frame(maxWidth: .infinity, minHeight: 46, maxHeight: 46)
                    }
                    .buttonStyle(.plain)
                    .foregroundStyle(Color(hex: 0x335C4A))
                    .background(Color(hex: 0xF1F6F3), in: RoundedRectangle(cornerRadius: 13, style: .continuous))
                    .accessibilityIdentifier("manage.move")
                }
            }
        }
        .frame(height: 46)
    }

    private var playersHeader: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(alignment: .firstTextBaseline) {
                Text("Players")
                    .font(.system(size: 17, weight: .bold))
                    .foregroundStyle(Color.primary)
                    .accessibilityAddTraits(.isHeader)
                Spacer()
                Text("\(s.bookedCount) of \(s.capacity) booked")
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(Color(hex: 0x436555))
                    .accessibilityIdentifier("manage.players.count")
            }
            HStack(spacing: 3) {
                ForEach(0..<max(s.capacity, 1), id: \.self) { index in
                    RoundedRectangle(cornerRadius: 3.5, style: .continuous)
                        .fill(index < min(s.bookedCount, s.capacity) ? Color(hex: 0x4F7463) : Color(hex: 0xE3EBE6))
                        .frame(height: 7)
                        .accessibilityHidden(true)
                }
            }
            .accessibilityElement(children: .ignore)
            .accessibilityLabel("\(s.bookedCount) of \(s.capacity) booked")
            HStack {
                Text(overbooked || s.bookedCount >= s.capacity ? "Full" : spotsLeftText)
                    .font(.system(size: 12))
                    .foregroundStyle(SagePaint.secondaryText)
                Spacer()
                if !waitlistText.isEmpty {
                    Text(waitlistText)
                        .font(.system(size: 12))
                        .foregroundStyle(SagePaint.secondaryText)
                        .accessibilityIdentifier("manage.players.waiting")
                }
            }
        }
        .padding(.bottom, 4)
    }

    private var spotsLeftText: String {
        let left = s.capacity - s.bookedCount
        return left == 1 ? "1 spot left" : "\(left) spots left"
    }

    private var waitlistText: String {
        var bits: [String] = []
        if s.waitlistCount > 0 { bits.append(s.waitlistCount == 1 ? "1 on waitlist" : "\(s.waitlistCount) on waitlist") }
        if (s.invitedCount ?? 0) > 0 { bits.append((s.invitedCount ?? 0) == 1 ? "1 invited" : "\(s.invitedCount ?? 0) invited") }
        return bits.joined(separator: " · ")
    }

    private func playerRow(_ e: RosterEntry) -> some View {
        HStack(spacing: 10) {
            Avatar(name: e.playerName, photoUrl: e.photoUrl, size: 34)
            VStack(alignment: .leading, spacing: 2) {
                Text(e.playerName)
                    .font(.system(size: 14, weight: .semibold))
                    .foregroundStyle(Color.primary)
                if e.junior, let parent = e.contactName, !parent.isEmpty {
                    Text("Parent \(parent)")
                        .font(.caption)
                        .foregroundStyle(SagePaint.secondaryText)
                }
                if let reply = changeReplies[e.bookingId] {
                    Text(reply).font(.caption).foregroundStyle(SagePaint.secondaryText).accessibilityIdentifier("roster.changeReply")
                }
            }
            .contentShape(Rectangle())
            .onTapGesture { if let id = e.playerId { navigator.open(.student(id: id), isProvider: true) } }
            Spacer(minLength: 8)
            playerState(e)
            Button {
                menuEntry = e
            } label: {
                Image(systemName: "ellipsis")
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(Color.primary)
                    .frame(minWidth: 44, minHeight: 44)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Actions for \(e.playerName)")
            .accessibilityIdentifier("roster.menu.\(e.bookingId)")
        }
        .frame(minHeight: 60)
        .accessibilityIdentifier("roster.\(e.playerName)")
        .sheet(item: $menuEntry) { entry in
            SessionPlayerMenuSheet(entry: entry, sessionTitle: s.title, sessionDay: dateLine, reload: reload)
        }
    }

    private func playerState(_ e: RosterEntry) -> some View {
        let st = e1state(e)
        return HStack(spacing: 4) {
            Circle().fill(st.dot).frame(width: 8, height: 8).accessibilityHidden(true)
            Text(st.word).font(.footnote).foregroundStyle(st.ink)
        }
        .accessibilityLabel(st.word)
        .accessibilityIdentifier("roster.state.\(e.bookingId)")
    }

    private func e1state(_ e: RosterEntry) -> (word: String, dot: Color, ink: Color) {
        if e.actions?.approve == true || e.actions?.decline == true {
            return ("Requested", Color(hex: 0x87938D), Color(hex: 0x446456))
        }
        if e.sentClaim != nil { return ("Reported paid", Color(hex: 0xC35545), Color(hex: 0x9E4136)) }
        switch e.paymentStatus {
        case "paid", "paid_external", "credit": return ("Paid", Color(hex: 0x446456), Color(hex: 0x446456))
        default: return ("Not paid", Color(hex: 0xC35545), Color(hex: 0x9E4136))
        }
    }

    private func messageTap() async {
        if let one = single, let playerId = one.playerId {
            if let started = await perform(store, toasts, { () async throws(APIError) in try await store.api.run(.startThread, StartThreadInput(playerId: playerId)) }) {
                navigator.open(.conversation(id: started.threadId), isProvider: true)
            }
            return
        }
        await messagePlayers()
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
        f.timeZone = tz
        return f.string(from: s.startsAt)
    }

    private func messagePlayers() async {
        let players = liveEntries.compactMap(\.playerId)
        let target = MessageStartTarget.input(kind: s.kind, offeringId: s.offeringId, bookedPlayerIds: players)
        if let started = await perform(store, toasts, { () async throws(APIError) in try await store.api.run(.startThread, target) }) {
            navigator.open(.conversation(id: started.threadId), isProvider: true)
        }
    }

    private var cancelInviteTitle: String {
        if let subject = s.invitees?.first?.subject { return "Cancel the invite to \(subject)?" }
        return "Cancel this invite?"
    }

    private var cancelInviteMessage: String {
        guard let subject = s.invitees?.first?.subject else { return "" }
        return "\(s.title), \(VamoFormat.date(s.startsAt, timeZone: s.timezone)) \(VamoFormat.time(s.startsAt, timeZone: s.timezone)). \(subject) hasn’t accepted, so nothing was paid. \(subject) is told."
    }

    private func cancelInvite() async {
        if let bookingId = s.invitees?.compactMap(\.bookingId).first {
            guard await perform(store, toasts, { () async throws(APIError) in try await store.api.run(.cancelBooking, CancelBookingInput(bookingId: bookingId)) }) != nil else { return }
        } else if let inviteId = s.invitees?.compactMap(\.inviteId).first {
            guard await perform(store, toasts, { () async throws(APIError) in try await store.api.run(.removeClientInvite, InviteIdInput(inviteId: inviteId)) }) != nil else { return }
        } else {
            return
        }
        toasts.success("Invite cancelled.")
        navigator.pop(showing: .calendar, matching: { if case .calendar = $0 { return true }; return false })
    }

    private func previewStop() async {
        let offeringId = s.offeringId
        do throws(APIError) {
            stopPreview = try await store.api.run(.previewStopOffering, OfferingIdInput(offeringId: offeringId))
            confirmStop = true
        } catch {
            store.handle(error)
            toasts.error(error)
        }
    }

    private func stop(cancelBooked: Bool) async {
        let offeringId = s.offeringId
        guard let result = await perform(store, toasts, { () async throws(APIError) in try await store.api.run(.stopOffering, ArchiveInput(offeringId: offeringId, cancelBooked: cancelBooked)) }) else { return }
        if let message = result.message {
            toasts.success(message)
        } else if result.keptWithBookings > 0 {
            toasts.success("\(result.keptWithBookings) booked time(s) stay on your calendar. Cancel each one to tell the players.")
        } else {
            toasts.success("Series stopped")
        }
        let goTo = result.goTo ?? (s.kind == "hitting" ? "hitting" : "lessons")
        navigator.replaceTop(with: goTo == "hitting" ? .hitting() : .lessons(), isProvider: true)
    }
}

private struct LegacyRosterRow: View {
    let entry: RosterEntry
    let timeZone: String
    var replies: [String: String] = [:]
    let reload: @MainActor () async -> Void
    @Environment(SessionStore.self) private var store
    @Environment(Toasts.self) private var toasts
    @Environment(Navigator.self) private var navigator
    @State private var removing: RosterEntry?

    var body: some View {
        let e = entry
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
        .confirmCardCover(isPresented: Binding { removing != nil } set: { if !$0 { removing = nil } }) {
            if removing != nil {
                EPConfirmCard(
                    title: removing.map { $0.removeConfirm ?? "Remove \($0.playerName)? They’ll be told and get all their money back." } ?? "",
                    message: nil,
                    actionLabel: "Remove",
                    cardId: "roster.remove.card",
                    goId: "roster.remove.go",
                    backId: "roster.remove.back",
                    onAction: {
                        if let e = removing {
                            removing = nil
                            Task { await act(.bookingsCancelByCoach(e.bookingId)) }
                        }
                    },
                    onBack: { removing = nil },
                    backLabel: "Keep player"
                )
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
        if can?.markPaid == true {
            list.append(.markPaid(e.markPaidConfirm ?? "Mark \(e.playerName) paid?", label: e.markPaidLabel, methods: e.markPaidMethods, preferred: e.markPaidMethod) { method in await markPaid(e.bookingId, method) })
        }
        if (e.owedCents ?? 0) > 0 && (can?.remind == true || e.remindedText != nil) {
            let remind = can?.remind == true
            list.append(RowAction(id: "roster.remind", label: remind ? Labels.shared.paymentReminderCopy("sendReminder") : e.remindedText ?? "",
                                  disabled: !remind) { await act(.remind(e.bookingId), success: "Reminder sent") })
        }
        if can?.waive == true { list.append(RowAction(id: "Don’t charge", label: "Don’t charge") { await act(.waive(e.bookingId), success: "No charge") }) }
        if can?.remove == true { list.append(RowAction(id: "Remove", label: "Remove", role: .destructive) { removing = e }) }
        if let fix = e.paidFix { list += paidFixActions(fix, session: store, toasts: toasts, reload: reload) }
        return RowActionBar(actions: list)
    }

    private func markPaid(_ bookingId: String, _ method: PayMethod) async {
        let api = store.api
        if let result = await perform(store, toasts, { () async throws(APIError) in try await api.run(.markBookingPaid, BookingMarkPaidInput(bookingId: bookingId, method: method)) }) {
            toasts.markedPaid(result, session: store) { () async throws(APIError) in try await api.run(.undoMarkBookingPaid, BookingInput(bookingId: bookingId)) }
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
            case .approve(let id): return try await api.run(.approveBooking, BookingInput(bookingId: id)).message
            case .decline(let id): return try await api.run(.declineBooking, BookingInput(bookingId: id)).message
            case .attendance(let id, let outcome): _ = try await api.run(.setAttendance, AttendanceInput(bookingId: id, outcome: outcome))
            case .markPaid(let id, let method): _ = try await api.run(.markBookingPaid, BookingMarkPaidInput(bookingId: id, method: method))
            case .refundSent(let id): _ = try await api.run(.markBookingRefundSent, BookingRefundSentInput(bookingId: id))
            case .waive(let id): _ = try await api.run(.waiveBookingFee, BookingInput(bookingId: id))
            case .remind(let id): _ = try await api.run(.remindToPay, RemindInput(bookingId: id)); return success
            case .bookingsCancelByCoach(let id):
                let result = try await api.run(.cancelBooking, CancelBookingInput(bookingId: id))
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
        if let started = await perform(store, toasts, { () async throws(APIError) in try await store.api.run(.startThread, StartThreadInput(playerId: playerId)) }) {
            navigator.open(.conversation(id: started.threadId), isProvider: true)
        }
    }
}

private struct SessionPlayerMenuSheet: View {
    let entry: RosterEntry
    let sessionTitle: String
    let sessionDay: String
    let reload: @MainActor () async -> Void
    @Environment(SessionStore.self) private var store
    @Environment(Toasts.self) private var toasts
    @Environment(\.dismiss) private var dismiss
    @State private var mode: Mode? = nil
    @State private var confirming: SheetConfirm?

    private enum Mode { case changePaid, markPaid, gotIt }
    private enum SheetConfirm: Identifiable {
        case remove, noshow(String), refundSent(String)
        var id: String {
            switch self {
            case .remove: return "remove"
            case .noshow: return "noshow"
            case .refundSent: return "refundSent"
            }
        }
    }

    private var first: String { EventPlayerStatus.firstName(entry.playerName) }
    private var payerFirst: String { EventPlayerStatus.firstName(EventPlayerStatus.payerName(entry: entry)) }
    private var isPaid: Bool { ["paid", "paid_external", "credit"].contains(entry.paymentStatus) }
    private var isReported: Bool { entry.sentClaim != nil }
    private var isRequested: Bool { entry.actions?.approve == true || entry.actions?.decline == true }
    private var changeOthers: [PayMethod] {
        guard let fix = entry.paidFix else { return [] }
        return fix.methods.filter { $0 != fix.current }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 10) {
                Avatar(name: entry.playerName, photoUrl: entry.photoUrl, size: 36)
                Text(entry.playerName).font(.headline)
                    .frame(maxWidth: .infinity, alignment: .leading)
                Button("Close", role: .cancel) { dismiss() }
                    .font(.subheadline)
                    .foregroundStyle(SagePaint.secondaryText)
                    .accessibilityIdentifier("roster.menu.close")
            }
            .padding(.vertical, 8)
            .padding(.horizontal, 16)
            .frame(maxWidth: .infinity)
            .background(EP.headerMint)
            ScrollView {
                VStack(alignment: .leading, spacing: 8) {
                    if mode == nil {
                        menuBody
                    } else if mode == .changePaid, let fix = entry.paidFix {
                        changePaidBody(fix)
                    } else if mode == .markPaid {
                        markPaidBody
                    } else if mode == .gotIt, let claim = entry.sentClaim {
                        gotItBody(claim)
                    }
                }
                .padding(16)
            }
        }
        .overlay {
            if confirming != nil {
                EPConfirmCard(
                    title: confirmTitle,
                    message: nil,
                    actionLabel: confirmYes,
                    cardId: "roster.menu.confirm.card",
                    goId: "roster.menu.confirm.go",
                    backId: "roster.menu.confirm.back",
                    onAction: { if let c = confirming { Task { await runConfirm(c) } } },
                    onBack: { confirming = nil },
                    backLabel: confirmBack
                )
            }
        }
    }

    private var confirmTitle: String {
        switch confirming {
        case .remove: return entry.removeConfirm ?? "Remove \(entry.playerName)? They’ll be told and get all their money back."
        case .noshow(let text): return text
        case .refundSent(let text): return text
        case nil: return ""
        }
    }

    private var confirmYes: String {
        switch confirming {
        case .remove: return "Remove"
        case .noshow: return "No-show"
        case .refundSent: return Labels.shared.pay("refundSentYes")
        case nil: return ""
        }
    }

    private var confirmBack: String {
        switch confirming {
        case .remove: return "Keep player"
        default: return "Back"
        }
    }

    private var menuBody: some View {
        Group {
            if let claim = entry.sentClaim {
                Text("\(payerFirst) says they paid \(VamoFormat.money(claim.amountCents)) by \(Labels.shared.payMethod(claim.method)).")
                    .font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                    .accessibilityIdentifier("roster.menu.info")
            }
            if isRequested {
                menuButton("Approve") { if await act(.approve(entry.bookingId)) { dismiss() } }
                menuButton("Decline") { if await act(.decline(entry.bookingId)) { dismiss() } }
            }
            if isReported {
                menuButton("Got it") { mode = .gotIt }
            }
            if isPaid, !changeOthers.isEmpty {
                menuButton("Change how they paid") { mode = .changePaid }
            }
            if !isPaid && !isRequested, entry.actions?.remind == true {
                menuButton("Send reminder") { if await act(.remind(entry.bookingId), success: "You reminded \(first).") { dismiss() } }
            }
            if !isPaid && !isReported && !isRequested, entry.actions?.markPaid == true {
                menuButton("Mark paid") { mode = .markPaid }
            }
            if entry.actions?.attendance == true {
                if entry.status != "attended" { menuButton("Attended") { if await act(.attendance(entry.bookingId, "attended")) { dismiss() } } }
                if entry.status != "no_show" {
                    menuButton("No-show") {
                        if let text = entry.noShowConfirm {
                            confirming = .noshow(text)
                        } else if await act(.attendance(entry.bookingId, "no_show")) { dismiss() }
                    }
                }
            }
            if entry.actions?.refundSent == true, entry.refundDirect != nil {
                menuButton(Labels.shared.pay("refundSentButton")) {
                    confirming = .refundSent(entry.refundDirect?.confirm ?? VamoFormat.refundDirect(entry.refundDirect!))
                }
            }
            if entry.actions?.waive == true {
                menuButton("Don’t charge") { if await act(.waive(entry.bookingId), success: "No charge") { dismiss() } }
            }
            if entry.actions?.remove == true {
                menuButton("Remove", destructive: true) { confirming = .remove }
            }
        }
    }

    private func menuButton(_ label: String, destructive: Bool = false, run: @escaping @MainActor () async -> Void) -> some View {
        Button(role: destructive ? .destructive : nil) { Task { await run() } } label: {
            Text(label).frame(maxWidth: .infinity)
        }
        .buttonStyle(.bordered)
        .accessibilityIdentifier("roster.menu.\(label)")
    }

    private func changePaidBody(_ fix: PaidFix) -> some View {
        Group {
            Text("How did \(first) pay?").font(.headline).accessibilityIdentifier("roster.menu.change.title")
            Text("This only corrects the record. Nothing new is charged.").font(.subheadline).foregroundStyle(SagePaint.secondaryText)
            ForEach(changeOthers, id: \.self) { method in
                menuButton(Labels.shared.payMethod(method)) { await changePaid(method, fix: fix) }
            }
        }
    }

    private var markPaidBody: some View {
        Group {
            Text("Mark \(first)’s \(VamoFormat.money(entry.gotItCents ?? entry.priceCents)) paid?").font(.headline).accessibilityIdentifier("roster.menu.markpaid.title")
            Text(sessionTitle).font(.subheadline).foregroundStyle(SagePaint.secondaryText)
            Text("How did \(first) pay?").font(.subheadline.weight(.semibold))
            ForEach(markMethods, id: \.self) { method in
                menuButton(Labels.shared.payMethod(method)) { await markPaid(method) }
            }
            menuButton("Back") { mode = nil }
        }
    }

    private var markMethods: [PayMethod] {
        if let methods = entry.markPaidMethods, !methods.isEmpty { return methods }
        return ["venmo", "zelle", "cash"]
    }

    private func gotItBody(_ claim: SentClaim) -> some View {
        SentQuestionBox(title: GotItCopy.question(amount: VamoFormat.money(claim.amountCents), payerFirst: payerFirst, item: sessionTitle, method: claim.method, day: sessionDay),
                        message: GotItCopy.message,
                        options: [(id: "yes", label: GotItCopy.yes)],
                        backTitle: GotItCopy.back,
                        onPick: { _ in Task { await gotIt(claim) } },
                        onBack: { mode = nil })
    }

    private func runConfirm(_ c: SheetConfirm) async {
        switch c {
        case .remove:
            guard let result = await perform(store, toasts, { () async throws(APIError) in
                try await store.api.run(.cancelBooking, CancelBookingInput(bookingId: entry.bookingId))
            }) else { return }
            toasts.success(result.message ?? result.summary)
            dismiss()
            await reload()
        case .noshow:
            if await act(.attendance(entry.bookingId, "no_show")) { dismiss() }
        case .refundSent:
            if await act(.refundSent(entry.bookingId), success: Labels.shared.pay("refundSentButton")) { dismiss() }
        }
    }

    private func markPaid(_ method: PayMethod) async {
        let api = store.api
        if let result = await perform(store, toasts, { () async throws(APIError) in try await api.run(.markBookingPaid, BookingMarkPaidInput(bookingId: entry.bookingId, method: method, seenCents: entry.seenCents, gotItCents: entry.gotItCents)) }) {
            toasts.markedPaid(result, session: store) { () async throws(APIError) in try await api.run(.undoMarkBookingPaid, BookingInput(bookingId: entry.bookingId)) }
        }
        dismiss()
        await reload()
    }

    private func gotIt(_ claim: SentClaim) async {
        let api = store.api
        if let result = await perform(store, toasts, { () async throws(APIError) in try await api.run(.markBookingPaid, BookingMarkPaidInput(bookingId: entry.bookingId, method: claim.method, seenCents: entry.seenCents, gotItCents: entry.gotItCents)) }) {
            toasts.markedPaid(result, session: store) { () async throws(APIError) in try await api.run(.undoMarkBookingPaid, BookingInput(bookingId: entry.bookingId)) }
        }
        dismiss()
        await reload()
    }

    private func changePaid(_ method: PayMethod, fix: PaidFix) async {
        guard let result = await perform(store, toasts, { () async throws(APIError) in
            try await store.api.run(.changeBookingPaid, BookingChangePaidInput(bookingId: entry.bookingId, method: method))
        }) else { return }
        if let old = fix.current {
            let undoLabel = Labels.shared.markPaidCopy("undo", fallback: "Undo")
            toasts.success(result.message ?? fix.changeLabel, actionLabel: undoLabel) {
                if await perform(store, toasts, { () async throws(APIError) in
                    try await store.api.run(.changeBookingPaid, BookingChangePaidInput(bookingId: entry.bookingId, method: old))
                }) != nil { await reload() }
            }
        } else if let message = result.message {
            toasts.success(message)
        }
        dismiss()
        await reload()
    }

    private enum Action {
        case approve(String), decline(String), attendance(String, String), refundSent(String), waive(String), remind(String)
    }

    @discardableResult
    private func act(_ action: Action, success: String? = nil) async -> Bool {
        let api = store.api
        let done = await perform(store, toasts) { () async throws(APIError) -> String? in
            switch action {
            case .approve(let id): return try await api.run(.approveBooking, BookingInput(bookingId: id)).message
            case .decline(let id): return try await api.run(.declineBooking, BookingInput(bookingId: id)).message
            case .attendance(let id, let outcome): _ = try await api.run(.setAttendance, AttendanceInput(bookingId: id, outcome: outcome))
            case .refundSent(let id): _ = try await api.run(.markBookingRefundSent, BookingRefundSentInput(bookingId: id))
            case .waive(let id): _ = try await api.run(.waiveBookingFee, BookingInput(bookingId: id))
            case .remind(let id): _ = try await api.run(.remindToPay, RemindInput(bookingId: id)); return success
            }
            return nil
        }
        guard let done else { return false }
        if let text = done ?? success { toasts.success(text) }
        await reload()
        return true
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
            if !oneTime { Toggle("Every week", isOn: $allFuture).toggleStyle(VamoToggleStyle()).accessibilityIdentifier("manage.addPlayer.weekly") }
        }
    }

    private func add(_ pick: PickedPlayer) {
        guard let pid = pick.playerId, clients.contains(where: { $0.playerId == pid }), addingId.isEmpty else { return }
        addingId = pid
        Task {
            defer { addingId = "" }
            let input = AddPlayerInput(sessionId: sessionId, playerId: pid, allFuture: !oneTime && allFuture)
            guard let result = await perform(store, toasts, resolveError: { PackPay.bookingRefusal($0) }, { () async throws(APIError) in try await store.api.run(.addPlayerToSession, input) }) else { return }
            let skipped = result.results.filter { $0.status == "skipped" }.count
            if input.allFuture {
                let text = result.message.flatMap { $0.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? nil : $0 }
                    ?? SessionAddStudent.addedDetail(name: pick.name, added: result.added, results: result.results)
                alert(text)
            } else if let message = result.message {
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
            FormDateTimeRow(label: "Date", selection: $start, timeZone: TimeZone(identifier: session.timezone) ?? .current)
            FormDateTimeRow(label: "Time", selection: $start, components: [.hourAndMinute], timeZone: TimeZone(identifier: session.timezone) ?? .current).accessibilityIdentifier("manage.time")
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
                    let preview = try await store.api.run(.previewSessionUpdate, input)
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
            result = try await store.api.run(move ? .moveSession : .updateSession, input)
            store.dataChanged()
        } catch {
            if error.reason == "move_needed" {
                do throws(APIError) {
                    let text = try await store.api.run(.previewMoveSession, input).text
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
    var stopSeries: (() -> Void)? = nil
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
            if let stopSeries {
                Button(role: .destructive) { stopSeries() } label: { Text("Stop series").foregroundStyle(SagePaint.destructive).frame(minHeight: 44) }.disabled(busy)
                    .accessibilityIdentifier("manage.stopSeries")
            }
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
        SessionCancelSheet(sessionId: session.id, title: session.title, dayLabel: VamoFormat.date(session.startsAt, timeZone: session.timezone), timeLabel: SessionCancelCopy.shortTime(session.startsAt, timeZone: session.timezone),
                           onDone: { message in confirming = false; Task { alert(message); await reload() } },
                           onKeep: { confirming = false })
    }
}
