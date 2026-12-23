import SwiftUI
import VamoKit

struct StudentScreen: View {
    let playerId: String
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @Environment(Navigator.self) private var navigator
    @Environment(CapabilitiesStore.self) private var capabilities

    @State private var inviting = false
    @State private var inviteBook: InviteTargets.Player?
    @State private var sentInvite: InviteSent?
    @State private var historyRow: LessonHistoryRow?
    @State private var historyAll = false
    @State private var comingAll = false
    @State private var levelsShown = false

    struct Data: Sendable {
        let student: ClientDetail
        let timeZone: String
        let settings: ProviderSettings
        var progress: PlayerProgress?
    }

    var body: some View {
        Loaded(load: { () async throws(APIError) in
            let api = session.api
            async let student = attempt { () async throws(APIError) in try await api.run(.getClient, PlayerIdInput(playerId: playerId)) }
            async let settings = attempt { () async throws(APIError) in try await api.run(.getCoachSettings, NoInput()) }
            async let progress = attempt { () async throws(APIError) in try await api.run(.getProgress, ProgressInput(playerId: playerId)) }
            let loaded = try await settings.get()
            return Data(student: try await student.get(), timeZone: loaded.timezone, settings: loaded, progress: try? await progress.get())
        }) { data, reload in
            let student = data.student
            EPPageScreen(title: nil, header: {
                EPPageHeader(title: student.playerName, back: { navigator.pop() }, avatar: AnyView(Avatar(name: student.playerName, photoUrl: student.photoUrl, size: 26)))
            }) {
            ScrollView {
                VStack(alignment: .leading, spacing: 0) {
                    VStack(alignment: .leading, spacing: 8) {
                    VStack(alignment: .leading, spacing: 4) {
                            Text(student.playerName).font(.title2.bold())
                            if !student.junior, let handle = student.contactUsername { Text("@\(handle)").font(.subheadline).foregroundStyle(SagePaint.secondaryText) }
                            if let profile = StudentFamilies.profileLine(age: student.age, rating: student.ratingText) { Text(student.junior ? "\(profile) · parent \(student.contactName)" : profile).font(.subheadline).foregroundStyle(SagePaint.secondaryText) } else if student.junior { Text("Junior · parent \(student.contactName)").font(.subheadline).foregroundStyle(SagePaint.secondaryText) }
                            if let notPaid = student.notPaid { Text(notPaid.text).font(.subheadline.weight(.medium)).foregroundStyle(SagePaint.attention) }
                    }
                    .accessibilityElement(children: .contain)
                    .accessibilityIdentifier("student.header")
                    let pairBlocked = capabilities.enabled(.reportV3) && PairBlocked(student.blocked).isBlocked
                    if pairBlocked {
                        Text(PairBlocked(student.blocked) == .byMe ? "You can’t book, invite or message \(student.playerName). To undo this, unblock them in chat Settings." : "You can’t book or message \(student.playerName).")
                            .font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .padding(12)
                            .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(Color(.systemGray6)))
                            .accessibilityIdentifier("student.blockedNote")
                    }
                    if let target = student.threadTarget {
                        HStack(spacing: 8) {
                            Button { Task { await message(target.playerId) } } label: { Text("Message").fontWeight(.semibold).frame(maxWidth: .infinity, minHeight: 48) }
                                .buttonStyle(EPButtonStyle(role: .secondary))
                                .disabled(pairBlocked)
                                .opacity(pairBlocked ? 0.4 : 1)
                                .accessibilityIdentifier("student.message")
                            Button { inviting = true } label: { Text("Invite").fontWeight(.semibold).frame(maxWidth: .infinity, minHeight: 48) }
                                .buttonStyle(EPButtonStyle(role: .primary))
                                .disabled(pairBlocked)
                                .opacity(pairBlocked ? 0.4 : 1)
                                .accessibilityIdentifier("student.invite")
                        }
                    } else {
                        Button { inviting = true } label: { Text("Invite").fontWeight(.semibold).frame(maxWidth: .infinity, minHeight: 48) }
                            .buttonStyle(EPButtonStyle(role: .primary))
                            .disabled(pairBlocked)
                            .opacity(pairBlocked ? 0.4 : 1)
                            .accessibilityIdentifier("student.invite")
                    }
                    }
                    .padding(.horizontal, 17)
                    .padding(.top, 12)
                if let prepaid = student.prepaid, !prepaid.rows.isEmpty {
                    VStack(alignment: .leading, spacing: 8) {
                        Text(prepaid.title.uppercased()).font(.system(size: 9)).foregroundStyle(SagePaint.secondaryText).accessibilityIdentifier("student.prepaidHeader")
                        PrepaidRowsView(prepaid: prepaid, showUseBy: false)
                    }
                    .padding(.horizontal, 17)
                    .padding(.top, 20)
                }
                if let progress = data.progress, ProgressRadar.showsProgress(axes: progress.axes, hasHistory: !(student.history?.isEmpty ?? true), hasComingUp: student.comingUp != nil) {
                    VStack(alignment: .leading, spacing: 8) {
                        HStack {
                            Text(ProgressRadar.sectionTitle.uppercased()).font(.system(size: 12.5)).foregroundStyle(SagePaint.secondaryText)
                            Spacer(minLength: 8)
                            if progress.canSetLevel {
                                Button { levelsShown = true } label: {
                                    Text("Edit").fontWeight(.semibold).frame(minWidth: 88, minHeight: 44)
                                }
                                .buttonStyle(EPButtonStyle(role: .outlined, fillsWidth: false))
                                .accessibilityIdentifier("student.setLevels")
                            }
                        }
                        ProgressRadarView(axes: progress.axes)
                    }
                    .padding(.horizontal, 17)
                    .padding(.top, 20)
                }
                if let history = student.history {
                    LessonHistorySection(rows: history, person: student.playerName, open: { historyRow = $0 }, seeAll: { historyAll = true })
                        .padding(.horizontal, 17)
                        .padding(.top, 20)
                }
                if let coming = student.comingUp {
                    VStack(alignment: .leading, spacing: 8) {
                        SageHeader("UPCOMING")
                        ForEach(Array(coming.rows.prefix(3))) { row in
                            StudentUpcomingRow(row: row)
                            if let confirm = row.markPaidConfirm, let bookingId = row.bookingId {
                                HStack {
                                    Text(VamoFormat.money(row.amountCents)).fontWeight(.medium)
                                    RowActionBar(actions: [.markPaid(confirm, label: row.markPaidLabel, methods: row.markPaidMethods, preferred: row.markPaidMethod) { method in await markPaid(bookingId: bookingId, method, reload) }])
                                }
                            }
                        }
                        if coming.rows.count > 3 {
                            Button { comingAll = true } label: {
                                HStack(spacing: 2) {
                                    Text("See all").font(.subheadline.weight(.semibold))
                                    Image(systemName: "chevron.right").font(.caption.weight(.semibold)).accessibilityHidden(true)
                                }
                            }
                            .buttonStyle(.plain)
                            .foregroundStyle(EP.green)
                            .accessibilityIdentifier("student.comingAll")
                        }
                        if !coming.rows.isEmpty {
                            HStack(spacing: 12) {
                                HStack(spacing: 4) {
                                    Circle().fill(StudentScreen.dotColor(kind: "group")).frame(width: 8, height: 8).accessibilityHidden(true)
                                    Text("Group").font(.caption).foregroundStyle(SagePaint.secondaryText)
                                }
                                HStack(spacing: 4) {
                                    Circle().fill(StudentScreen.dotColor(kind: "private")).frame(width: 8, height: 8).accessibilityHidden(true)
                                    Text("Clinic / Private").font(.caption).foregroundStyle(SagePaint.secondaryText)
                                }
                            }
                            .accessibilityIdentifier("student.comingLegend")
                        }
                    }
                    .padding(.horizontal, 17)
                    .padding(.top, 20)
                }
                if let notPaid = student.notPaid, notPaid.amountCents > 0 {
                    HStack {
                        Text("Owes \(VamoFormat.money(notPaid.amountCents))").font(.subheadline.weight(.semibold))
                        Spacer(minLength: 8)
                        if let action = oweMarkPaid(notPaid, reload, playerName: student.playerName) {
                            RowActionBar(actions: [action], inlineLimit: 1)
                        }
                    }
                    .padding(.horizontal, 12)
                    .padding(.vertical, 10)
                    .frame(minHeight: 64)
                    .background(RoundedRectangle(cornerRadius: 12).fill(Color(hex: 0xE8EFEB)))
                    .padding(.horizontal, 17)
                    .padding(.top, 20)
                    .accessibilityIdentifier("student.owes")
                }
                if student.comingUp == nil {
                VStack(alignment: .leading, spacing: 8) {
                    SageHeader("Lessons")
                    if student.lessons.isEmpty { Text(StudentFact.noUpcoming).foregroundStyle(SagePaint.secondaryText).accessibilityIdentifier("student.noUpcoming") }
                    ForEach(student.lessons) { lesson in
                        if let sessionId = lesson.sessionId {
                            NavigationLink(value: AppLink.manageSession(id: sessionId)) { LessonLine(lesson: lesson) }
                        } else {
                            LessonLine(lesson: lesson)
                        }
                    }
                    }
                    .padding(.horizontal, 17)
                    .padding(.top, 20)
                }
                if let last = student.lastSessionAt {
                        Text(StudentFact.last(last, timeZone: data.timeZone)).accessibilityIdentifier("student.lastLesson")
                            .padding(.horizontal, 17)
                            .padding(.top, 20)
                }
                if let paid = student.paid, !paid.rows.isEmpty {
                    VStack(alignment: .leading, spacing: 8) {
                        SageHeader(paid.title)
                        ForEach(paid.rows) { row in
                            VStack(alignment: .leading, spacing: 2) {
                                Text("\(row.title) · \(row.whenText)").font(.subheadline)
                                Text(row.text ?? VamoFormat.money(row.amountCents)).font(.caption).foregroundStyle(SagePaint.secondaryText)
                                if let fix = row.fix { RowActionBar(actions: paidFixActions(fix, session: session, toasts: toasts, reload: reload)) }
                            }
                        }
                    }
                    .padding(.horizontal, 17)
                    .padding(.top, 20)
                }
                if !student.camps.isEmpty {
                    VStack(alignment: .leading, spacing: 8) {
                        SageHeader(student.campsTitle ?? Labels.shared.find("events"))
                        ForEach(student.camps) { camp in
                            NavigationLink(value: AppLink.event(id: camp.eventId, option: nil, partner: nil)) {
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(camp.title).fontWeight(.medium)
                                    Text([camp.dateText, camp.statusLabel].compactMap { $0 }.joined(separator: " · ")).font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                                }
                            }
                        }
                    }
                    .padding(.horizontal, 17)
                    .padding(.top, 20)
                }
                if let groups = student.groups, !groups.isEmpty {
                    VStack(alignment: .leading, spacing: 8) {
                        SageHeader("Groups")
                        ForEach(groups) { group in
                            NavigationLink(value: AppLink.offering(id: group.id)) {
                                Text(group.title).fontWeight(.medium)
                            }
                        }
                        Button { inviting = true } label: { Text("+ Add to a group").fontWeight(.semibold).frame(maxWidth: .infinity, minHeight: 44) }
                            .accessibilityIdentifier("student.addToGroup")
                    }
                    .padding(.horizontal, 17)
                    .padding(.top, 20)
                }
                StudentNotesEditor(playerId: student.playerId, notes: student.notes, reload: reload)
                    .padding(.horizontal, 17)
                    .padding(.top, 20)
                }
            }
            .refreshable { await reload() }
            .navigationDestination(item: $historyRow) { row in LessonDetailScreen(sessionId: row.sessionId, playerId: row.playerId).sagePush() }
            .navigationDestination(isPresented: $historyAll) { LessonHistoryListScreen(rows: student.history ?? [], person: student.playerName, subtitle: student.playerName).sagePush() }
            .navigationDestination(isPresented: $comingAll) { StudentUpcomingListScreen(rows: student.comingUp?.rows ?? []).sagePush() }
            .navigationDestination(isPresented: $levelsShown) {
                if let progress = data.progress { SetLevelsScreen(playerId: student.playerId, name: student.playerName, progress: progress, changed: { _ in Task { await reload() } }).sagePush() }
            }
            .sheet(isPresented: $inviting) { InviteSheet(playerId: student.playerId, finished: { Task { await reload() } }, onPrivate: { inviteBook = $0 }) }
            .navigationDestination(item: $inviteBook) { book in
                AvailabilityBookScreen(slug: data.settings.slug, role: ProviderBookEntry.role(offersCoaching: data.settings.offersCoaching, offersHitting: data.settings.offersHitting), invite: InviteContext(player: book, coachName: data.settings.displayName, methods: data.settings.payHow.methodChoices.filter(\.allowed).map(\.value), done: { inviteBook = nil; Task { await reload() } }, pushSent: { sentInvite = $0 }))
                    .sagePush()
            }
            .navigationDestination(item: $sentInvite) { sent in
                InviteSentScreen(sent: sent, done: { sentInvite = nil; Task { await reload() } })
            }
            }
        }
        .navigationBarTitleDisplayMode(.inline)
    }

    private func markPaid(bookingId id: String, _ method: PayMethod, _ reload: @MainActor () async -> Void) async {
        let api = session.api
        if let result = await perform(session, toasts, { () async throws(APIError) in try await api.run(.markBookingPaid, BookingMarkPaidInput(bookingId: id, method: method)) }) {
            toasts.markedPaid(result, session: session) { () async throws(APIError) in try await api.run(.undoMarkBookingPaid, BookingInput(bookingId: id)) }
        }
        await reload()
    }

    /// Owes card action: the first actionable unpaid row pays down the total.
    private func oweMarkPaid(_ notPaid: ClientDetail.NotPaid, _ reload: @escaping @MainActor () async -> Void, playerName: String) -> RowAction? {
        guard let row = notPaid.rows?.first(where: { ($0.bookingId ?? $0.registrationId) != nil }) else { return nil }
        var action = RowAction.markPaid(row.markPaidConfirm ?? "Mark \(playerName) paid?", label: "Mark paid", methods: row.markPaidMethods, preferred: row.markPaidMethod) { method in await markPaid(row, method, reload) }
        action.emphasis = RowAction.Emphasis.primary
        return action
    }

    private func markPaid(_ row: ClientDetail.NotPaid.Row, _ method: PayMethod, _ reload: @MainActor () async -> Void) async {        let api = session.api
        if let id = row.bookingId {
            if let result = await perform(session, toasts, { () async throws(APIError) in try await api.run(.markBookingPaid, BookingMarkPaidInput(bookingId: id, method: method)) }) {
                toasts.markedPaid(result, session: session) { () async throws(APIError) in try await api.run(.undoMarkBookingPaid, BookingInput(bookingId: id)) }
            }
        } else if let id = row.registrationId {
            if let result: MarkPaidResult = await perform(session, toasts, { () async throws(APIError) in try await api.run(.markRegistrationPaid, MarkPaidInput(registrationId: id, method: method)) }) {
                toasts.markedPaid(result, session: session) { () async throws(APIError) in try await api.run(.undoMarkRegistrationPaid, RegistrationIdInput(registrationId: id)) }
            }
        }
        await reload()
    }

    private func message(_ playerId: String) async {
        if let started = await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.startThread, StartThreadInput(playerId: playerId)) }) {
            navigator.open(.conversation(id: started.threadId), isProvider: true)
        }
    }
}

extension StudentScreen {
    /// Fixed date-column width: every Coming-up row aligns at 0pt variance.
    static let upcomingDateWidth: CGFloat = 140

    /// Splits "Mon, Dec 28 · 11:30 AM – 12:30 PM" into date + time range.
    /// Camp ranges ("Dec 21–23") carry no time part and render date-only.
    static func splitWhen(_ whenText: String) -> (date: String, time: String?) {
        if let range = whenText.range(of: " · ") {
            return (String(whenText[..<range.lowerBound]), String(whenText[range.upperBound...]))
        }
        return (whenText, nil)
    }

    /// Compact single-line "Wed Dec 16 · 6 PM": comma dropped, start time only,
    /// whole hours shortened ("6:00 PM" to "6 PM", matching compactClock).
    static func upcomingWhen(_ whenText: String) -> String {
        let (date, time) = splitWhen(whenText)
        let flat = date.replacingOccurrences(of: ",", with: "")
        guard let time, !time.isEmpty else { return flat }
        let start = time.components(separatedBy: "–").first?.trimmingCharacters(in: .whitespaces) ?? time
        return "\(flat) · \(start.replacingOccurrences(of: ":00", with: ""))"
    }

    /// Type dot: group purple, everything else lesson blue (sheet legend).
    static func dotColor(kind: String?) -> Color {
        (kind == "group" || kind == "semi_private") ? Color(hex: 0x6B3FA0) : Color(hex: 0x1F5FA8)
    }
}

struct StudentUpcomingRow: View {
    let row: ClientDetail.ComingUp.Row

    var body: some View {
        NavigationLink(value: AppLink.manageSession(id: row.sessionId)) {
            HStack(spacing: 8) {
                Text(StudentScreen.upcomingWhen(row.whenText)).font(.subheadline).foregroundStyle(CalendarInkStyle())
                    .lineLimit(1).fixedSize(horizontal: true, vertical: false)
                    .frame(width: StudentScreen.upcomingDateWidth, alignment: .leading)
                Circle().fill(StudentScreen.dotColor(kind: row.kind)).frame(width: 10, height: 10).accessibilityHidden(true)
                Text(row.title).font(.subheadline).lineLimit(1).truncationMode(.tail)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .accessibilityIdentifier("student.comingUp")
                Image(systemName: "chevron.right").font(.caption.weight(.semibold)).foregroundStyle(SagePaint.secondaryText).accessibilityHidden(true)
            }
        }
        .buttonStyle(.plain)
    }
}

struct StudentUpcomingListScreen: View {
    let rows: [ClientDetail.ComingUp.Row]

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 8) {
                ForEach(rows) { row in StudentUpcomingRow(row: row) }
            }
            .padding(.horizontal, 17)
            .padding(.top, 20)
        }
        .navigationTitle("Upcoming")
        .navigationBarTitleDisplayMode(.inline)
    }
}

private struct LessonLine: View {    let lesson: ClientDetail.Lesson

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(lesson.title).fontWeight(.medium)
            Text([lesson.whenText, lesson.statusLabel].compactMap { $0 }.joined(separator: " · ")).font(.subheadline).foregroundStyle(SagePaint.secondaryText)
        }
    }
}

private struct StudentNotesEditor: View {
    let playerId: String
    let notes: String?
    let reload: @MainActor () async -> Void
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @State private var editing = false
    @State private var draft = ""

    var body: some View {
        if editing {
            HStack {
                KeypadField(label: "Private notes", placeholder: "Only you can see this", text: $draft, alignment: .natural, keyboard: .default)
                Button("Save") { Task { await save() } }.buttonStyle(.borderless)
            }
        } else {
            Button(notes.map { "Notes: \($0)" } ?? "+ Private notes") { draft = notes ?? ""; editing = true }
                .font(.subheadline).foregroundStyle(SagePaint.secondaryText).buttonStyle(.borderless)
                .accessibilityIdentifier("student.notes")
        }
    }

    private func save() async {
        if await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.updateClient, ClientNotesInput(playerId: playerId, note: draft.isEmpty ? nil : draft)) }) != nil {
            toasts.success("Notes saved")
            editing = false
            await reload()
        }
    }
}
