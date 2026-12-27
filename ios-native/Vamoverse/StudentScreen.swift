import SwiftUI
import VamoKit

struct StudentScreen: View {
    let playerId: String
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @Environment(Navigator.self) private var navigator
    @Environment(CapabilitiesStore.self) private var capabilities
    @Environment(\.dismiss) private var dismiss

    @State private var inviting = false
    @State private var inviteBook: InviteTargets.Player?
    @State private var sentInvite: InviteSent?
    @State private var historyRow: LessonHistoryRow?
    @State private var historyAll = false
    @State private var comingAll = false
    @State private var levelsShown = false
    @State private var groupAdd = false

    struct Data: Sendable {
        let student: ClientDetail
        let timeZone: String
        let settings: ProviderSettings
        var progress: PlayerProgress?
        var person: PlayerProfile?
    }

    var body: some View {
        Loaded(load: { () async throws(APIError) in
            let api = session.api
            async let student = attempt { () async throws(APIError) in try await api.run(.getClient, PlayerIdInput(playerId: playerId)) }
            async let settings = attempt { () async throws(APIError) in try await api.run(.getCoachSettings, NoInput()) }
            async let progress = attempt { () async throws(APIError) in try await api.run(.getProgress, ProgressInput(playerId: playerId)) }
            let loaded = try await settings.get()
            let detail = try await student.get()
            var person: PlayerProfile? = nil
            if !detail.junior, let contact = detail.contactUserId {
                person = try? await api.run(.getPerson, PlayerProfileInput(userId: contact))
            }
            return Data(student: detail, timeZone: loaded.timezone, settings: loaded, progress: try? await progress.get(), person: person)
        }) { data, reload in
            let student = data.student
            let hitterOnly = !data.settings.offersCoaching
            ScrollView {
                VStack(alignment: .leading, spacing: 0) {
                    let pairBlocked = capabilities.enabled(.reportV3) && PairBlocked(student.blocked).isBlocked
                    studentHero(student, person: data.person, hitter: hitterOnly)
                    if pairBlocked {
                        Text(PairBlocked(student.blocked) == .byMe ? "You can’t book, invite or message \(student.playerName). To undo this, unblock them in chat Settings." : "You can’t book or message \(student.playerName).")
                            .font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .padding(12)
                            .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(Color(.systemGray6)))
                            .padding(.horizontal, 17)
                            .padding(.top, 12)
                            .accessibilityIdentifier("student.blockedNote")
                    }
                if let prepaid = student.prepaid, !prepaid.rows.isEmpty {
                    StudentCard(title: prepaid.title) {
                        PrepaidRowsView(prepaid: prepaid, showUseBy: false)
                    }
                    .padding(.horizontal, 17)
                    .padding(.top, 20)
                }
                if let progress = data.progress, ProgressRadar.showsProgress(axes: progress.axes, hasHistory: !(student.history?.isEmpty ?? true), hasComingUp: student.comingUp != nil) {
                    VStack(alignment: .leading, spacing: 8) {
                        HStack {
                            Text("Progress").font(.headline)
                            Spacer(minLength: 8)
                            if progress.canSetLevel {
                                Button { levelsShown = true } label: {
                                    Text("Edit").fontWeight(.semibold).frame(minWidth: 88, minHeight: 44)
                                }
                                .buttonStyle(EPButtonStyle(role: .outlined, fillsWidth: false))
                                .accessibilityIdentifier("student.setLevels")
                            }
                        }
                        if let summary = ProgressRadar.summary(axes: progress.axes) {
                            Text("Strongest: \(summary.strong.label) \(summary.strong.tier ?? 0) · Needs work: \(summary.weak.label) \(summary.weak.tier ?? 0)")
                                .font(.subheadline)
                                .frame(maxWidth: .infinity, alignment: .center)
                                .accessibilityIdentifier("student.progressSummary")
                        }
                        ProgressRadarView(axes: progress.axes, hitting: hitterOnly)
                    }
                    .modifier(StudentCardStyle())
                    .padding(.horizontal, 17)
                    .padding(.top, 20)
                }
                if let coming = student.comingUp {
                    VStack(alignment: .leading, spacing: 8) {
                        Text("Upcoming").font(.headline).frame(maxWidth: .infinity, alignment: .leading)
                        ForEach(Array(coming.rows.prefix(3))) { row in
                            StudentUpcomingRow(row: row)
                            if let confirm = row.markPaidConfirm, let bookingId = row.bookingId {
                                HStack {
                                    Text(VamoFormat.money(row.amountCents)).fontWeight(.medium)
                                    RowActionBar(actions: [.markPaid(confirm, label: row.markPaidLabel, methods: row.markPaidMethods, preferred: row.markPaidMethod) { method in await markPaid(bookingId: bookingId, method, reload, seenCents: row.amountCents) }])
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
                    }
                    .modifier(StudentCardStyle())
                    .padding(.horizontal, 17)
                    .padding(.top, 20)
                }
                if student.comingUp == nil {
                VStack(alignment: .leading, spacing: 8) {
                    Text(hitterOnly ? "Sessions" : "Lessons").font(.headline).frame(maxWidth: .infinity, alignment: .leading)
                    if student.lessons.isEmpty {
                        if hitterOnly {
                            Text(StudentFact.noSessionsYet).foregroundStyle(SagePaint.secondaryText).accessibilityIdentifier("student.noUpcoming")
                        } else {
                            Text(StudentFact.noUpcoming).foregroundStyle(SagePaint.secondaryText).accessibilityIdentifier("student.noUpcoming")
                        }
                    }
                    ForEach(student.lessons) { lesson in
                        if let sessionId = lesson.sessionId {
                            NavigationLink(value: AppLink.manageSession(id: sessionId)) { LessonLine(lesson: lesson) }
                        } else {
                            LessonLine(lesson: lesson)
                        }
                    }
                    }
                    .modifier(StudentCardStyle())
                    .padding(.horizontal, 17)
                    .padding(.top, 20)
                }
                if student.comingUp == nil {
                    if let last = student.lastSessionAt {
                        if hitterOnly {
                            Text(StudentFact.last(last, timeZone: data.timeZone, hitting: true)).accessibilityIdentifier("student.lastLesson")
                                .font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                                .frame(maxWidth: .infinity, alignment: .leading)
                                .padding(.horizontal, 17)
                                .padding(.top, 20)
                        } else {
                            Text(StudentFact.last(last, timeZone: data.timeZone)).accessibilityIdentifier("student.lastLesson")
                                .font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                                .frame(maxWidth: .infinity, alignment: .leading)
                                .padding(.horizontal, 17)
                                .padding(.top, 20)
                        }
                    }
                }
                if let history = student.history {
                    LessonHistorySection(rows: history, person: student.playerName, open: { historyRow = $0 }, seeAll: { historyAll = true })
                        .modifier(StudentCardStyle())
                        .padding(.horizontal, 17)
                        .padding(.top, 20)
                }
                VStack(alignment: .leading, spacing: 8) {
                    Text("Payments").font(.headline).frame(maxWidth: .infinity, alignment: .leading)
                    if let rows = student.notPaid?.rows, !rows.isEmpty {
                        ForEach(rows) { row in
                            paymentRow(row, reload: reload, playerName: student.playerName)
                        }
                    } else if let notPaid = student.notPaid, notPaid.amountCents > 0 {
                        Text("Owes \(VamoFormat.money(notPaid.amountCents))").font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                    } else {
                        Text("All paid.").font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                            .accessibilityIdentifier("student.payments.empty")
                    }
                }
                .modifier(StudentCardStyle())
                .padding(.horizontal, 17)
                .padding(.top, 20)
                .accessibilityIdentifier("student.payments")
                if let paid = student.paid, !paid.rows.isEmpty {
                    VStack(alignment: .leading, spacing: 8) {
                    Text(paid.title).font(.headline).frame(maxWidth: .infinity, alignment: .leading)
                        ForEach(paid.rows) { row in
                            VStack(alignment: .leading, spacing: 2) {
                                Text("\(row.title) · \(row.whenText)").font(.subheadline)
                                Text(row.text ?? VamoFormat.money(row.amountCents)).font(.caption).foregroundStyle(SagePaint.secondaryText)
                                if let fix = row.fix { RowActionBar(actions: paidFixActions(fix, session: session, toasts: toasts, reload: reload)) }
                            }
                        }
                    }
                    .modifier(StudentCardStyle())
                    .padding(.horizontal, 17)
                    .padding(.top, 20)
                }
                if !student.camps.isEmpty {
                    VStack(alignment: .leading, spacing: 8) {
                        Text(student.campsTitle ?? Labels.shared.find("events")).font(.headline).frame(maxWidth: .infinity, alignment: .leading)
                        ForEach(student.camps) { camp in
                            NavigationLink(value: AppLink.event(id: camp.eventId, option: nil, partner: nil)) {
                                HStack(spacing: 12) {
                                    KindBadge(kind: camp.kind ?? "camp")
                                    VStack(alignment: .leading, spacing: 2) {
                                        Text(camp.title).fontWeight(.medium)
                                        Text([camp.dateText, camp.statusLabel].compactMap { $0 }.joined(separator: " · ")).font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                                    }
                                    Spacer(minLength: 8)
                                    RowChevron()
                                }
                                .frame(minHeight: 44)
                                .contentShape(Rectangle())
                            }
                            .buttonStyle(.plain)
                        }
                    }
                    .modifier(StudentCardStyle())
                    .padding(.horizontal, 17)
                    .padding(.top, 20)
                }
                StudentCard(title: "Groups") {
                    ForEach(student.groups ?? []) { group in
                        NavigationLink(value: AppLink.offering(id: group.id)) {
                            HStack(spacing: 12) {
                                KindBadge(kind: group.kind ?? "group")
                                Text(group.title).fontWeight(.medium)
                                Spacer(minLength: 8)
                                RowChevron()
                            }
                            .frame(minHeight: 44)
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                    }
                    ForEach(student.groupChats ?? []) { chat in
                        NavigationLink(value: AppLink.conversation(id: chat.threadId)) {
                            HStack(spacing: 12) {
                                KindBadge(kind: "group")
                                Text(chat.title).fontWeight(.medium)
                                Spacer(minLength: 8)
                                RowChevron()
                            }
                            .frame(minHeight: 44)
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                    }
                    if !PairBlocked(student.blocked).isBlocked {
                        Button { groupAdd = true } label: {
                            HStack(spacing: 12) {
                                Text("+ Add to a group").fontWeight(.semibold)
                                Spacer(minLength: 8)
                                RowChevron()
                            }
                            .frame(maxWidth: .infinity, minHeight: 44)
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        .accessibilityIdentifier("student.addToGroup")
                    }
                }
                .padding(.horizontal, 17)
                .padding(.top, 20)
                StudentNotesEditor(playerId: student.playerId, notes: student.notes, reload: reload)
                    .modifier(StudentCardStyle())
                    .padding(.horizontal, 17)
                    .padding(.top, 20)
                }
            }
            .background(Color(hex: 0xF4F7F6).ignoresSafeArea())
            .toolbar(.hidden, for: .navigationBar)
            .safeAreaInset(edge: .top, spacing: 0) { studentTopBar(data.person) }
            .epSwipeBack()
            .refreshable { await reload() }
            .navigationDestination(item: $historyRow) { row in LessonDetailScreen(sessionId: row.sessionId, playerId: row.playerId).sagePush() }
            .navigationDestination(isPresented: $historyAll) { LessonHistoryListScreen(rows: student.history ?? [], person: student.playerName, subtitle: student.playerName).sagePush() }
            .navigationDestination(isPresented: $comingAll) { StudentUpcomingListScreen(rows: student.comingUp?.rows ?? []).sagePush() }
            .navigationDestination(isPresented: $levelsShown) {
                if let progress = data.progress { SetLevelsScreen(playerId: student.playerId, name: student.playerName, progress: progress, changed: { _ in Task { await reload() } }).sagePush() }
            }
            .sheet(isPresented: $inviting) { InviteSheet(playerId: student.playerId, isHitter: hitterOnly, finished: { Task { await reload() } }, onPrivate: { inviteBook = $0 }, onSent: { sentInvite = $0 }) }
            .sheet(isPresented: $groupAdd) { AddToGroupSheet(playerId: student.playerId, chats: student.addableGroupChats ?? [], added: { Task { await reload() } }) }
            .navigationDestination(item: $inviteBook) { book in
                AvailabilityBookScreen(slug: data.settings.slug, role: ProviderBookEntry.role(offersCoaching: data.settings.offersCoaching, offersHitting: data.settings.offersHitting), invite: InviteContext(player: book, coachName: data.settings.displayName, methods: data.settings.payHow.methodChoices.filter(\.allowed).map(\.value), done: { inviteBook = nil; Task { await reload() } }, pushSent: { sentInvite = $0 }))
                    .sagePush()
            }
            .navigationDestination(item: $sentInvite) { sent in
                InviteSentScreen(sent: sent, done: { sentInvite = nil; Task { await reload() } })
            }
        }
    }

    private func studentTopBar(_ person: PlayerProfile?) -> some View {
        let solid = person?.follow?.connected == true
        return PersonBar(dismiss: dismiss, backId: "student.back") {
            if solid {
                Text("Connected")
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(Color.white)
                    .padding(.horizontal, 16)
                    .frame(minHeight: 44)
                    .background(Color.white.opacity(0.15), in: Capsule())
            }
        }
    }

    private func studentHero(_ student: ClientDetail, person: PlayerProfile?, hitter: Bool) -> some View {
        let pairBlocked = capabilities.enabled(.reportV3) && PairBlocked(student.blocked).isBlocked
        let solid = person?.follow?.connected == true
        return VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 14) {
                Avatar(name: student.playerName, photoUrl: student.photoUrl, size: 84, light: true)
                VStack(alignment: .leading, spacing: 2) {
                    Text(student.playerName).font(.system(size: 24, weight: .semibold)).foregroundStyle(Color.white)
                    if !student.junior, let handle = student.contactUsername, !handle.isEmpty {
                        Text("@\(handle)").font(.subheadline).foregroundStyle(Color.white.opacity(0.85))
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            .accessibilityElement(children: .contain)
            .accessibilityIdentifier("student.header")
            FollowCountsLine(counts: person?.followCounts)
            PersonChips(chips: headerLabels(student, hitter: hitter, person: person))
            HStack(spacing: 12) {
                if let target = student.threadTarget {
                    Button { Task { await message(target.playerId) } } label: {
                        Text("Message")
                            .font(.subheadline.weight(.semibold))
                            .foregroundStyle(solid ? EP.ink : Color.white)
                            .frame(maxWidth: .infinity, minHeight: 44)
                            .background(solid ? Color.white : Color.white.opacity(0.15), in: Capsule())
                    }
                    .buttonStyle(.plain)
                    .disabled(pairBlocked)
                    .accessibilityIdentifier("student.message")
                }
                Button { inviting = true } label: {
                    Text("Invite to a session")
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(solid ? EP.ink : Color.white)
                        .frame(maxWidth: .infinity, minHeight: 44)
                        .background(solid ? Color.white : Color.white.opacity(0.15), in: Capsule())
                }
                .buttonStyle(.plain)
                .disabled(pairBlocked)
                .accessibilityIdentifier("student.invite")
            }
        }
        .padding(.horizontal, 16)
        .padding(.top, 8)
        .padding(.bottom, 20)
        .background(LinearGradient(colors: [MeProfileLook.topGreen, MeProfileLook.bottomGreen], startPoint: .top, endPoint: .bottom))
    }

    private func headerLabels(_ student: ClientDetail, hitter: Bool, person: PlayerProfile?) -> [String] {
        if student.junior {
            var out: [String] = []
            if hitter { out.append("Player") }
            if let age = student.age { out.append("Age \(age)") }
            if let rating = student.ratingText { out.append(rating) }
            out.append("Parent: \(student.contactName)")
            return out
        }
        if let person {
            return [person.roleLabel, person.ratingText, person.city].compactMap { $0 }.filter { !$0.isEmpty }
        }
        var out = ["Player"]
        if let rating = student.ratingText { out.append(rating) }
        return out
    }

    private func markPaid(bookingId id: String, _ method: PayMethod, _ reload: @MainActor () async -> Void, seenCents: Int? = nil) async {
        let api = session.api
        if let result = await perform(session, toasts, { () async throws(APIError) in try await api.run(.markBookingPaid, BookingMarkPaidInput(bookingId: id, method: method, seenCents: seenCents)) }) {
            toasts.markedPaid(result, session: session) { () async throws(APIError) in try await api.run(.undoMarkBookingPaid, BookingInput(bookingId: id)) }
        }
        await reload()
    }

    /// Owes card action: the first actionable unpaid row pays down the total.
    private func rowMarkPaid(_ row: ClientDetail.NotPaid.Row, _ reload: @escaping @MainActor () async -> Void, playerName: String) -> RowAction? {
        guard (row.bookingId ?? row.registrationId) != nil else { return nil }
        if let methods = row.markPaidMethods, methods.isEmpty { return nil }
        var action = RowAction.markPaid(row.markPaidConfirm ?? "Mark \(playerName) paid?", label: "Mark paid", methods: row.markPaidMethods, preferred: row.markPaidMethod) { method in await markPaid(row, method, reload) }
        action.emphasis = RowAction.Emphasis.primary
        return action
    }

    private func markPaid(_ row: ClientDetail.NotPaid.Row, _ method: PayMethod, _ reload: @MainActor () async -> Void) async {        let api = session.api
        if let id = row.bookingId {
            if let result = await perform(session, toasts, { () async throws(APIError) in try await api.run(.markBookingPaid, BookingMarkPaidInput(bookingId: id, method: method, seenCents: row.reportedText == nil ? row.amountCents : nil)) }) {
                toasts.markedPaid(result, session: session) { () async throws(APIError) in try await api.run(.undoMarkBookingPaid, BookingInput(bookingId: id)) }
            }
        } else if let id = row.registrationId {
            if let result: MarkPaidResult = await perform(session, toasts, { () async throws(APIError) in try await api.run(.markRegistrationPaid, MarkPaidInput(registrationId: id, method: method, seenCents: row.reportedText == nil ? row.amountCents : nil)) }) {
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

    private func paymentRow(_ row: ClientDetail.NotPaid.Row, reload: @escaping @MainActor () async -> Void, playerName: String) -> some View {
        let ref = row.bookingId ?? row.registrationId
        return VStack(alignment: .leading, spacing: 4) {
            HStack(alignment: .top, spacing: 12) {
                Image(systemName: row.registrationId != nil ? "tent.fill" : "tennis.racket")
                    .font(.subheadline)
                    .foregroundStyle(SagePaint.secondaryText)
                    .frame(width: 24)
                    .accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 2) {
                    Text(row.title).font(.subheadline)
                    Text("\(row.whenText) · \(row.reportedText ?? "Not paid")").font(.caption).foregroundStyle(SagePaint.secondaryText)
                }
                Spacer(minLength: 8)
                Text(VamoFormat.money(row.amountCents)).font(.subheadline.weight(.medium))
                if ref != nil { RowChevron() }
            }
            .frame(minHeight: 44)
            .contentShape(Rectangle())
            .modifier(PaymentLink(ref: ref))
            if let action = rowMarkPaid(row, reload, playerName: playerName) {
                RowActionBar(actions: [action], inlineLimit: 1)
            }
        }
        .accessibilityIdentifier("student.payment.\(ref ?? row.title)")
    }
}

private struct StudentCard<Content: View>: View {
    let title: String
    @ViewBuilder var content: () -> Content

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(title).font(.headline).frame(maxWidth: .infinity, alignment: .leading)
            content()
        }
        .modifier(StudentCardStyle())
    }
}

private struct StudentCardStyle: ViewModifier {
    func body(content: Content) -> some View {
        content
            .padding(12)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(RoundedRectangle(cornerRadius: 16, style: .continuous).fill(.white))
    }
}

private struct PaymentLink: ViewModifier {
    let ref: String?

    func body(content: Content) -> some View {
        if let ref {
            NavigationLink(value: AppLink.moneyPayment(id: ref, refund: false)) { content }
                .buttonStyle(.plain)
        } else {
            content
        }
    }
}

extension StudentScreen {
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
}

struct KindBadge: View {
    let kind: String?
    var size: CGFloat = 32

    var body: some View {
        let key = SessionKindPaint.key(kind: kind) ?? "lesson"
        let pair = KindStyle.typeFillInk(key) ?? (fill: Color(hex: 0xE7F0FB), ink: Color(hex: 0x1F5FA8))
        Image(systemName: AddMenuCopy.icon(for: key, fallback: "person.3"))
            .font(.system(size: size * 0.47, weight: .semibold))
            .foregroundStyle(pair.ink)
            .frame(width: size, height: size)
            .background(Circle().fill(pair.fill))
            .accessibilityHidden(true)
    }
}

struct StudentUpcomingRow: View {
    let row: ClientDetail.ComingUp.Row

    var body: some View {
        NavigationLink(value: AppLink.manageSession(id: row.sessionId)) {
            HStack(spacing: 12) {
                KindBadge(kind: row.kind)
                VStack(alignment: .leading, spacing: 2) {
                    Text(row.title).font(.subheadline.weight(.semibold)).lineLimit(1)
                    Text(StudentScreen.upcomingWhen(row.whenText)).font(.footnote).foregroundStyle(SagePaint.secondaryText).lineLimit(1)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .accessibilityIdentifier("student.comingUp")
                Image(systemName: "chevron.right").font(.caption.weight(.semibold)).foregroundStyle(SagePaint.secondaryText).accessibilityHidden(true)
            }
            .frame(minHeight: 44)
            .contentShape(Rectangle())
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
        HStack(spacing: 12) {
            KindBadge(kind: lesson.kind)
            VStack(alignment: .leading, spacing: 2) {
                Text(lesson.title).fontWeight(.medium)
                Text([lesson.whenText, lesson.statusLabel].compactMap { $0 }.joined(separator: " · ")).font(.subheadline).foregroundStyle(SagePaint.secondaryText)
            }
        }
    }
}

private struct StudentNotesEditor: View {
    let playerId: String
    let notes: String?
    let reload: @MainActor () async -> Void
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @State private var draft = ""
    @State private var loaded = false

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text("Private notes").font(.headline).frame(maxWidth: .infinity, alignment: .leading)
            Text("Only you can see these").font(.subheadline).foregroundStyle(SagePaint.secondaryText)
            MultilineField(label: "Private notes", placeholder: "Only you can see these", text: $draft, lines: 3...6, identifier: "student.notes")
                .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous).strokeBorder(EP.hairline, lineWidth: 1))
        }
        .onAppear {
            if !loaded { loaded = true; draft = notes ?? "" }
        }
        .task(id: draft) {
            guard loaded, draft != (notes ?? "") else { return }
            try? await Task.sleep(for: .milliseconds(800))
            guard !Task.isCancelled else { return }
            await save()
        }
    }

    private func save() async {
        if await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.updateClient, ClientNotesInput(playerId: playerId, note: draft.isEmpty ? nil : draft)) }) != nil {
            await reload()
        }
    }
}
