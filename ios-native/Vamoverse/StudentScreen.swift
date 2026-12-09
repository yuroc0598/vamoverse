import SwiftUI
import VamoKit

struct StudentScreen: View {
    let playerId: String
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @Environment(Navigator.self) private var navigator

    @State private var inviting = false
    @State private var historyRow: LessonHistoryRow?
    @State private var historyAll = false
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
            async let student = attempt { () async throws(APIError) in try await api.run(.clientsGet, PlayerIdInput(playerId: playerId)) }
            async let settings = attempt { () async throws(APIError) in try await api.run(.providerSettings) }
            async let progress = attempt { () async throws(APIError) in try await api.run(.progressGet, ProgressInput(playerId: playerId)) }
            let loaded = try await settings.get()
            return Data(student: try await student.get(), timeZone: loaded.timezone, settings: loaded, progress: try? await progress.get())
        }) { data, reload in
            let student = data.student
            List {
                Section {
                    HStack(alignment: .top, spacing: 12) {
                        Avatar(name: student.playerName, photoUrl: student.photoUrl, size: 56)
                        VStack(alignment: .leading, spacing: 4) {
                            Text(student.playerName).font(.title2.bold())
                            if let profile = StudentFamilies.profileLine(age: student.age, rating: student.ratingText) { Text(student.junior ? "\(profile) · parent \(student.contactName)" : profile).font(.subheadline).foregroundStyle(SagePaint.secondaryText) } else if student.junior { Text("Junior · parent \(student.contactName)").font(.subheadline).foregroundStyle(SagePaint.secondaryText) }
                            if let notPaid = student.notPaid { Text(notPaid.text).font(.subheadline.weight(.medium)).foregroundStyle(SagePaint.attention) }
                        }
                    }
                    .accessibilityElement(children: .contain)
                    .accessibilityIdentifier("student.header")
                    if let target = student.threadTarget {
                        Button { Task { await message(target.playerId) } } label: { Label("Message", systemImage: "message").frame(maxWidth: .infinity, minHeight: 44) }
                            .buttonStyle(EPButtonStyle(role: .secondary))
                            .accessibilityIdentifier("student.message")
                    }
                    Button { inviting = true } label: { Text("Invite").fontWeight(.semibold).frame(maxWidth: .infinity, minHeight: 44) }
                        .buttonStyle(EPButtonStyle(role: .primary))
                        .accessibilityIdentifier("student.invite")
                }
                if let prepaid = student.prepaid, !prepaid.rows.isEmpty {
                    Section(header: SageHeader(prepaid.title)) {
                        PrepaidRowsView(prepaid: prepaid)
                    }
                }
                if let progress = data.progress, ProgressRadar.hasAnyLevel(progress.axes) {
                    Section(header: SageHeader(ProgressRadar.sectionTitle)) {
                        ProgressRadarView(axes: progress.axes)
                        if progress.canSetLevel {
                            Button { levelsShown = true } label: {
                                HStack { Text(ProgressRadar.setLevelsTitle).fontWeight(.semibold); Spacer(minLength: 8); RowChevron() }.frame(minHeight: 44).contentShape(Rectangle())
                            }
                            .buttonStyle(.plain)
                            .accessibilityIdentifier("student.setLevels")
                        }
                    }
                }
                if let history = student.history { LessonHistorySection(rows: history, person: student.playerName, open: { historyRow = $0 }, seeAll: { historyAll = true }) }
                if let rows = student.notPaid?.rows, !rows.isEmpty {
                    Section(header: SageHeader(student.notPaid?.text ?? "")) {
                        ForEach(rows) { row in
                            VStack(alignment: .leading, spacing: 6) {
                                Text("\(row.title) · \(row.whenText)").font(.subheadline)
                                HStack {
                                    Text(VamoFormat.money(row.amountCents)).fontWeight(.medium)
                                    RowActionBar(actions: [.markPaid(row.markPaidConfirm ?? "Mark \(student.playerName) paid?", label: row.markPaidLabel, methods: row.markPaidMethods, preferred: row.markPaidMethod) { method in await markPaid(row, method, reload) }])
                                }
                            }
                        }
                    }
                }
                if let coming = student.comingUp {
                    Section(header: SageHeader(coming.title)) {
                        ForEach(coming.rows) { row in
                            VStack(alignment: .leading, spacing: 6) {
                                NavigationLink(value: AppLink.manageSession(id: row.sessionId)) {
                                    VStack(alignment: .leading, spacing: 2) {
                                        Text("\(row.title) · \(row.whenText)").font(.subheadline).accessibilityIdentifier("student.comingUp")
                                        let detail = [row.statusLabel, row.paymentText, row.methodText].compactMap { $0 }.joined(separator: " · ")
                                        if !detail.isEmpty { Text(detail).font(.caption).foregroundStyle(SagePaint.secondaryText) }
                                    }
                                }
                                if let confirm = row.markPaidConfirm, let bookingId = row.bookingId {
                                    HStack {
                                        Text(VamoFormat.money(row.amountCents)).fontWeight(.medium)
                                        RowActionBar(actions: [.markPaid(confirm, label: row.markPaidLabel, methods: row.markPaidMethods, preferred: row.markPaidMethod) { method in await markPaid(bookingId: bookingId, method, reload) }])
                                    }
                                }
                            }
                        }
                    }
                }
                if student.comingUp == nil {
                Section(header: SageHeader("Lessons")) {
                    if student.lessons.isEmpty { Text(StudentFact.noUpcoming).foregroundStyle(SagePaint.secondaryText).accessibilityIdentifier("student.noUpcoming") }
                    ForEach(student.lessons) { lesson in
                        if let sessionId = lesson.sessionId {
                            NavigationLink(value: AppLink.manageSession(id: sessionId)) { LessonLine(lesson: lesson) }
                        } else {
                            LessonLine(lesson: lesson)
                        }
                    }
                }
                }
                if let last = student.lastSessionAt {
                    Section {
                        Text(StudentFact.last(last, timeZone: data.timeZone)).accessibilityIdentifier("student.lastLesson")
                    }
                }
                if let paid = student.paid, !paid.rows.isEmpty {
                    Section(header: SageHeader(paid.title)) {
                        ForEach(paid.rows) { row in
                            VStack(alignment: .leading, spacing: 2) {
                                Text("\(row.title) · \(row.whenText)").font(.subheadline)
                                Text(row.text ?? VamoFormat.money(row.amountCents)).font(.caption).foregroundStyle(SagePaint.secondaryText)
                                if let fix = row.fix { RowActionBar(actions: paidFixActions(fix, session: session, toasts: toasts, reload: reload)) }
                            }
                        }
                    }
                }
                if !student.camps.isEmpty {
                    Section(header: SageHeader(student.campsTitle ?? Labels.shared.find("events"))) {
                        ForEach(student.camps) { camp in
                            NavigationLink(value: AppLink.manageEvent(id: camp.eventId, tab: "signups")) {
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(camp.title).fontWeight(.medium)
                                    Text([camp.dateText, camp.statusLabel].compactMap { $0 }.joined(separator: " · ")).font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                                }
                            }
                        }
                    }
                }
                if let groups = student.groups, !groups.isEmpty {
                    Section(header: SageHeader("Groups")) {
                        ForEach(groups) { group in
                            NavigationLink(value: AppLink.offering(id: group.id)) {
                                Text(group.title).fontWeight(.medium)
                            }
                        }
                        Button { inviting = true } label: { Text("+ Add to a group").fontWeight(.semibold).frame(maxWidth: .infinity, minHeight: 44) }
                            .accessibilityIdentifier("student.addToGroup")
                    }
                }
                Section { StudentNotesEditor(playerId: student.playerId, notes: student.notes, reload: reload) }
            }
            .refreshable { await reload() }
            .navigationDestination(item: $historyRow) { row in LessonDetailScreen(sessionId: row.sessionId, playerId: row.playerId).sagePush() }
            .navigationDestination(isPresented: $historyAll) { LessonHistoryListScreen(rows: student.history ?? [], person: student.playerName, subtitle: student.playerName).sagePush() }
            .navigationDestination(isPresented: $levelsShown) {
                if let progress = data.progress { SetLevelsScreen(playerId: student.playerId, progress: progress, changed: { _ in Task { await reload() } }).sagePush() }
            }
            .sheet(isPresented: $inviting) { InviteSheet(playerId: student.playerId, settings: data.settings, finished: { Task { await reload() } }) }
            .navigationTitle(student.playerName)
        }
        .navigationBarTitleDisplayMode(.inline)
    }

    private func markPaid(bookingId id: String, _ method: PayMethod, _ reload: @MainActor () async -> Void) async {
        let api = session.api
        if let result = await perform(session, toasts, { () async throws(APIError) in try await api.run(.bookingsMarkPaid, MarkPaidInput(bookingId: id, method: method)) }) {
            toasts.markedPaid(result, session: session) { () async throws(APIError) in try await api.run(.bookingsUnmarkPaid, BookingInput(bookingId: id)) }
        }
        await reload()
    }

    private func markPaid(_ row: ClientDetail.NotPaid.Row, _ method: PayMethod, _ reload: @MainActor () async -> Void) async {
        let api = session.api
        if let id = row.bookingId {
            if let result = await perform(session, toasts, { () async throws(APIError) in try await api.run(.bookingsMarkPaid, MarkPaidInput(bookingId: id, method: method)) }) {
                toasts.markedPaid(result, session: session) { () async throws(APIError) in try await api.run(.bookingsUnmarkPaid, BookingInput(bookingId: id)) }
            }
        } else if let id = row.registrationId {
            if let result = await perform(session, toasts, { () async throws(APIError) in try await api.run(.eventsMarkPaid, MarkPaidInput(registrationId: id, method: method)) }) {
                toasts.markedPaid(result, session: session) { () async throws(APIError) in try await api.run(.eventsUnmarkPaid, RegistrationIdInput(registrationId: id)) }
            }
        }
        await reload()
    }

    private func message(_ playerId: String) async {
        if let started = await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.messagesStart, StartThreadInput(playerId: playerId)) }) {
            navigator.open(.conversation(id: started.threadId), isProvider: true)
        }
    }
}

private struct LessonLine: View {
    let lesson: ClientDetail.Lesson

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
        if await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.clientsUpdate, ClientNotesInput(playerId: playerId, notes: draft.isEmpty ? nil : draft)) }) != nil {
            toasts.success("Notes saved")
            editing = false
            await reload()
        }
    }
}
