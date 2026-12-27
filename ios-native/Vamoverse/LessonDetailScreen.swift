import SwiftUI
import VamoKit

struct LessonDetailScreen: View {
    let sessionId: String
    let playerId: String
    @Environment(SessionStore.self) private var session

    var body: some View {
        Loaded(load: { () async throws(APIError) in try await session.api.run(.getLesson, LessonPastInput(sessionId: sessionId, playerId: playerId)) }, reloadsOnDataChange: false) { past, reload in
            LessonDetailBody(initial: past, reload: reload)
        }
        .navigationBarTitleDisplayMode(.inline)
    }
}

private struct LessonDetailBody: View {
    let initial: LessonPast
    let reload: @MainActor () async -> Void
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @Environment(Navigator.self) private var navigator
    @Environment(\.dismiss) private var dismiss
    @State private var past: LessonPast
    @State private var draft: String
    @State private var busy = false
    @State private var pushed: LessonFooterPush?
    @State private var selectedPlayer: String?

    init(initial: LessonPast, reload: @escaping @MainActor () async -> Void) {
        self.initial = initial
        self.reload = reload
        _past = State(initialValue: initial)
        _draft = State(initialValue: initial.note ?? "")
    }

    private var coach: Bool { past.role == "coach" }

    private var lessonRecorded: Bool {
        let marks = ["attended", "no_show"]
        if let roster = past.roster { return roster.contains { marks.contains($0.attendance) } }
        return marks.contains(past.participant.attendance)
    }

    var body: some View {
        EPPageScreen(title: nil, header: {
            EPPageHeader(title: LessonDetail.title(past), back: { dismiss() }, avatar: AnyView(Avatar(name: past.participant.name, photoUrl: past.participant.photoUrl, size: 24)), subtitle: LessonDetail.subtitle(past))
        }) {
            List {
            Section {
                ForEach(Array(LessonDetail.facts(past).enumerated()), id: \.offset) { _, fact in
                    HStack(alignment: .firstTextBaseline) {
                        Text(fact.label).font(.subheadline)
                        Spacer(minLength: 12)
                        Text(fact.value).font(.subheadline).multilineTextAlignment(.trailing)
                    }
                    .frame(minHeight: 32)
                    .listRowInsets(EdgeInsets(top: 0, leading: 16, bottom: 0, trailing: 16))
                    .accessibilityElement(children: .combine)
                    .accessibilityIdentifier("lesson.fact.\(fact.label.lowercased())")
                }
                if coach {
                    if !lessonRecorded {
                        Text("Attendance isn't recorded yet.").font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                            .listRowInsets(EdgeInsets(top: 0, leading: 16, bottom: 0, trailing: 16))
                            .accessibilityIdentifier("lesson.attendanceMissing")
                    }
                    Button { pushed = .manage } label: {
                        Text("Attendance").frame(maxWidth: .infinity, minHeight: 44)
                    }
                    .buttonStyle(EPButtonStyle(role: .outlined))
                    .accessibilityIdentifier("lesson.attendance")
                    .padding(.horizontal, 19)
                    .padding(.top, 12)
                    .listRowInsets(EdgeInsets(top: 0, leading: 0, bottom: 0, trailing: 0))
                    .listRowSeparator(.hidden)
                }
            }
            if coach {
                Section(header: SageHeader("RECEIPTS")) {
                    let players = past.roster ?? []
                    if !players.contains(where: { $0.playerId == past.participant.playerId }) {
                        lessonReceiptRow(name: past.participant.name, photoUrl: past.participant.photoUrl, payment: past.participant.payment, bookingId: past.participant.bookingId)
                    }
                    ForEach(players) { row in
                        lessonReceiptRow(name: row.name, photoUrl: row.photoUrl, payment: row.payment, bookingId: row.bookingId)
                    }
                }
            }
            if LessonDetail.showsRoster(past) {
                Section(header: SageHeader("PLAYERS")) {
                    ForEach(past.roster ?? []) { row in
                        Button { selectedPlayer = row.playerId } label: {
                            HStack(spacing: 12) {
                                Avatar(name: row.name, photoUrl: row.photoUrl, size: 32).accessibilityHidden(true)
                                VStack(alignment: .leading, spacing: 0) {
                                    Text(row.name).font(.subheadline.weight(.bold))
                                    if let parent = LessonDetail.parentLine(row.guardianName) {
                                        Text(parent).font(.caption).foregroundStyle(SagePaint.secondaryText)
                                    }
                                }
                                Spacer(minLength: 12)
                                VStack(alignment: .trailing, spacing: 0) {
                                    Text(row.attendance.replacingOccurrences(of: "_", with: " ").capitalized)
                                    Text(row.payment.text)
                                }
                                .font(.caption).foregroundStyle(SagePaint.secondaryText)
                                RowChevron(color: Color(red: 0x84 / 255, green: 0x89 / 255, blue: 0x8c / 255))
                            }
                            .padding(.horizontal, 16)
                            .frame(minHeight: 44)
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        .listRowInsets(EdgeInsets(top: 7, leading: 0, bottom: 8, trailing: 0))
                        .listRowSeparatorTint(EP.hairline)
                        .accessibilityIdentifier("lesson.player")
                    }
                }
            }
            if LessonDetail.showsRoster(past) {
                Section {
                    HStack(spacing: 12) {
                        if past.session.offeringId != nil, !navigator.cameFromChat {
                            Button { Task { await messageGroup() } } label: { outlineButtonLabel("Message group") }
                                .buttonStyle(.plain)
                                .accessibilityIdentifier("lesson.messageGroup")
                        }
                        Button { pushed = .addStudent } label: { outlineButtonLabel("Add student") }
                            .buttonStyle(.plain)
                            .accessibilityIdentifier("lesson.addStudent")
                    }
                    Button { pushed = .manage } label: { outlineButtonLabel("Edit") }
                        .buttonStyle(.plain)
                        .accessibilityIdentifier("lesson.edit")
                }
            }
            if past.mayEdit {
                Section(header: SageHeader("WORKED ON").font(.system(size: 8))) {
                    AgendaFlow(spacing: 6) {
                        ForEach(LessonDetail.skills, id: \.self) { skill in skillChip(skill, on: past.workedOn?.skills.contains(skill) ?? false) }
                    }
                }
            } else if let worked = past.workedOn, past.progressAvailable {
                Section(header: SageHeader("WORKED ON").font(.system(size: 8))) {
                    if worked.skills.isEmpty {
                        Text("Nothing recorded.").font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                    } else {
                        Text(worked.skills.map(LessonDetail.skillLabel).joined(separator: " · ")).font(.subheadline).accessibilityIdentifier("lesson.workedOn")
                    }
                }
            }
            if LessonDetail.showsLevels(past), let levels = past.levels {
                let rows = LessonDetail.levelRows(past)
                if !rows.isEmpty {
                    Section(header: SageHeader("LEVEL")) {
                        ForEach(rows) { axis in levelRow(axis, tiers: levels.tiers, editable: levels.canSetLevel) }
                    }
                }
            } else if let radar = past.radar?.filter({ $0.tier != nil }), !radar.isEmpty {
                Section(header: SageHeader("LEVEL")) {
                    ForEach(radar) { axis in
                        HStack { Text(axis.label).font(.subheadline); Spacer(); Text(axis.tierLabel).font(.subheadline).foregroundStyle(SagePaint.secondaryText) }
                            .accessibilityElement(children: .combine)
                            .accessibilityIdentifier("lesson.radar.\(axis.skill)")
                    }
                }
            }
            if past.mayEdit {
                Section(header: SageHeader("NOTES")) {
                    ZStack(alignment: .topLeading) {
                        TextEditor(text: $draft)
                            .frame(minHeight: 96)
                            .accessibilityLabel("Lesson notes")
                            .accessibilityIdentifier("lesson.note")
                        if draft.isEmpty {
                            Text("Add a note about this lesson").font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                                .padding(.horizontal, 5).padding(.vertical, 8)
                                .accessibilityHidden(true)
                        }
                    }
                    .padding(8)
                    .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous).strokeBorder(EP.hairline, lineWidth: 1))
                    Text(LessonDetail.notesCaption).font(.caption).foregroundStyle(SagePaint.secondaryText)
                    Text(LessonDetail.sharedNoteCaption).font(.caption).foregroundStyle(SagePaint.secondaryText).accessibilityIdentifier("lesson.note.shared")
                }
            } else if let note = past.note, !note.isEmpty {
                Section(header: SageHeader("NOTES")) {
                    Text(note).font(.subheadline).accessibilityIdentifier("lesson.note.readonly")
                    Text(LessonDetail.learnerNoteCaption).font(.caption).foregroundStyle(SagePaint.secondaryText).accessibilityIdentifier("lesson.note.from")
                }
            }
            if coach {
                Section {
                    VStack(spacing: 9) {
                        Button { Task { await message() } } label: { Text("Message \(firstName)").fontWeight(.semibold).frame(maxWidth: .infinity, minHeight: 48) }
                            .buttonStyle(EPButtonStyle(role: .secondary))
                            .accessibilityIdentifier("lesson.message")
                        if !LessonDetail.showsRoster(past) {
                            Button { pushed = .manage } label: { outlineButtonLabel("Edit", minHeight: 47) }
                                .buttonStyle(.plain)
                                .accessibilityIdentifier("lesson.editBottom")
                        }
                    }
                    .listRowSeparator(.hidden)
                }
            }
        }
        .environment(\.defaultMinListRowHeight, 0)
        }
        .navigationDestination(item: $pushed) { pushed in
            switch pushed {
            case .addStudent: LessonAddStudentScreen(sessionId: past.session.id, reloadLesson: reload).sagePush()
            case .manage: ManageSessionScreen(sessionId: past.session.id).sagePush()
            }
        }
        .navigationDestination(item: $selectedPlayer) { playerId in StudentScreen(playerId: playerId).sagePush() }
        .onChange(of: initial) { _, fresh in past = fresh }
        .task(id: draft) { await autosave() }
        .onDisappear { if LessonDetail.noteIsSavable(draft, original: past.note) { Task { await saveNow(LessonDetail.clamp(draft)) } } }
    }

    @ViewBuilder private func outlineButtonLabel(_ title: String, minHeight: CGFloat = 44) -> some View {
        Text(title).fontWeight(.semibold).frame(maxWidth: .infinity, minHeight: minHeight)
            .foregroundStyle(EP.green)
            .background(EP.white, in: RoundedRectangle(cornerRadius: EmeraldPearl.Geometry.controlRadius, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: EmeraldPearl.Geometry.controlRadius, style: .continuous).strokeBorder(EP.green, lineWidth: 1))
    }

    private var firstName: String { String(past.participant.name.split(separator: " ").first ?? Substring(past.participant.name)) }

    private func lessonReceiptRow(name: String, photoUrl: String?, payment: LessonPast.Payment, bookingId: String?) -> some View {
        HStack(spacing: 12) {
            Avatar(name: name, photoUrl: photoUrl, size: 40).accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 0) {
                Text(name).font(.subheadline.weight(.semibold))
                Text(payment.isOpen ? payment.openText : payment.text).font(.caption).foregroundStyle(SagePaint.secondaryText)
            }
            Spacer(minLength: 8)
            if let bookingId, payment.isOpen {
                Button("Got it") { Task { await lessonMarkPaid(bookingId: bookingId, payment) } }
                    .buttonStyle(EPButtonStyle(role: .primary, fillsWidth: false, minHeight: 36, hPadding: 12))
                    .accessibilityIdentifier("lesson.receipt.gotIt.\(bookingId)")
                Button("Remind") { Task { await lessonRemind(bookingId: bookingId, name: name) } }
                    .buttonStyle(EPButtonStyle(role: .secondary, fillsWidth: false, minHeight: 36, hPadding: 12))
                    .accessibilityIdentifier("lesson.receipt.remind.\(bookingId)")
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityIdentifier("lesson.receipt.\(name)")
    }

    private func lessonMarkPaid(bookingId: String, _ payment: LessonPast.Payment) async {
        let result: MarkPaidResult? = await perform(session, toasts, onError: { error in
            if error.reason == "amount_changed" || error.reason == "report_open" { Task { await reload() } }
        }, { () async throws(APIError) in
            try await session.api.run(.markBookingPaid, BookingMarkPaidInput(bookingId: bookingId, method: nil, seenCents: payment.seenCents, gotItCents: payment.gotItCents))
        })
        guard result != nil else { return }
        toasts.success(result?.message ?? "Marked as received.")
        await reload()
    }

    private func lessonRemind(bookingId: String, name: String) async {
        guard await perform(session, toasts, { () async throws(APIError) in
            try await session.api.run(.remindToPay, RemindInput(bookingId: bookingId))
        }) != nil else { return }
        toasts.success("You reminded \(String(name.split(separator: " ").first ?? Substring(name))).")
        await reload()
    }

    private func skillChip(_ skill: String, on: Bool) -> some View {
        Button { Task { await setWorkedOn(LessonDetail.toggled(skill, in: past.workedOn?.skills ?? [])) } } label: {
            Text(LessonDetail.skillLabel(skill)).font(.system(size: 14, weight: .bold))
                .foregroundStyle(on ? EP.white : EP.ink)
                .padding(.horizontal, 12)
                .frame(minHeight: 44)
                .background(on ? EP.green : EP.white, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous).strokeBorder(on ? EP.green : EP.hairline, lineWidth: 1))
        }
        .buttonStyle(.plain)
        .disabled(busy)
        .accessibilityAddTraits(on ? .isSelected : [])
        .accessibilityIdentifier("lesson.skill.\(skill)")
    }

    private func levelRow(_ axis: LessonPast.Axis, tiers: [LessonPast.Tier], editable: Bool) -> some View {
        HStack {
            VStack(alignment: .leading, spacing: 0) {
                Text(axis.label).font(.subheadline)
                Text(axis.tierLabel).font(.caption).foregroundStyle(SagePaint.secondaryText)
            }
            Spacer(minLength: 8)
            HStack(spacing: 6) {
                ForEach(tiers) { tier in
                    let on = axis.tier == tier.tier
                    Button { Task { await setLevel(axis.skill, tier.tier) } } label: {
                        Text("\(tier.tier)").font(.footnote.weight(.bold))
                            .foregroundStyle(on ? EP.white : EP.ink)
                            .frame(width: 44, height: 44)
                            .background(on ? EP.green : EP.white, in: Circle())
                            .overlay(Circle().strokeBorder(EP.green, lineWidth: 1))
                    }
                    .buttonStyle(.plain)
                    .disabled(!editable || busy)
                    .accessibilityLabel("\(axis.label) \(tier.label)")
                    .accessibilityAddTraits(on ? .isSelected : [])
                    .accessibilityIdentifier("lesson.level.\(axis.skill).\(tier.tier)")
                }
            }
        }
    }

    private func setWorkedOn(_ skills: [String]) async {
        busy = true
        defer { busy = false }
        if let next = await perform(session, toasts, refresh: true, { () async throws(APIError) in
            try await session.api.run(.setLessonSkills, LessonSetWorkedOnInput(sessionId: past.session.id, playerId: past.participant.playerId, skills: skills))
        }) { past = next }
    }

    private func setLevel(_ skill: String, _ tier: Int) async {
        busy = true
        defer { busy = false }
        if let next = await perform(session, toasts, refresh: true, { () async throws(APIError) in
            try await session.api.run(.setLessonLevel, LessonSetLevelInput(sessionId: past.session.id, playerId: past.participant.playerId, skill: skill, tier: tier))
        }) { past = next }
    }

    private func autosave() async {
        guard past.mayEdit, LessonDetail.noteIsSavable(draft, original: past.note) else { return }
        try? await Task.sleep(for: .milliseconds(LessonDetail.autosaveDelayMilliseconds))
        guard !Task.isCancelled else { return }
        let text = LessonDetail.clamp(draft)
        if let next = await perform(session, toasts, refresh: false, { () async throws(APIError) in
            try await session.api.run(.setLessonNote, LessonSaveNoteInput(sessionId: past.session.id, playerId: past.participant.playerId, note: text))
        }) {
            let current = draft
            past = next
            if current == text { draft = next.note ?? "" }
        }
    }

    private func saveNow(_ text: String) async {
        guard past.mayEdit else { return }
        do {
            let next = try await session.api.run(.setLessonNote, LessonSaveNoteInput(sessionId: past.session.id, playerId: past.participant.playerId, note: text))
            let current = draft
            past = next
            if current == text { draft = next.note ?? "" }
        } catch {
            guard !Task.isCancelled else { return }
            session.handle(error)
            toasts.error(error)
        }
    }

    private func message() async {
        if let started = await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.startThread, StartThreadInput(playerId: past.participant.playerId)) }) {
            navigator.open(.conversation(id: started.threadId), isProvider: true)
        }
    }

    private func messageGroup() async {
        guard let offeringId = past.session.offeringId else { return }
        if let started = await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.startThread, StartThreadInput(offeringId: offeringId)) }) {
            navigator.open(.conversation(id: started.threadId), isProvider: true)
        }
    }

    private func reload() async {
        if let next = await perform(session, toasts, refresh: true, { () async throws(APIError) in
            try await session.api.run(.getLesson, LessonPastInput(sessionId: past.session.id, playerId: past.participant.playerId))
        }) { past = next }
    }
}

private enum LessonFooterPush: Hashable {
    case addStudent
    case manage
}

private struct LessonAddStudentScreen: View {
    let sessionId: String
    let reloadLesson: @MainActor () async -> Void
    @Environment(SessionStore.self) private var session
    @State private var clients: [Client]?
    @State private var alert: String?

    var body: some View {
        Group {
            if let clients {
                AddStudent(sessionId: sessionId, oneTime: true, clients: clients, reload: reloadLesson) { alert = $0 }
            } else {
                ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
            }
        }
        .navigationTitle("Add student")
        .navigationBarTitleDisplayMode(.inline)
        .alert(alert ?? "", isPresented: Binding { alert != nil } set: { if !$0 { alert = nil } }) { Button("OK") {} }
        .task {
            clients = (try? await session.api.allPages(.listClients, ClientsListInput())) ?? []
        }
    }
}

struct RowChevron: View {
    var color: Color = SagePaint.secondaryText

    var body: some View {
        Image(systemName: "chevron.right").font(.footnote.weight(.semibold)).foregroundStyle(color).accessibilityHidden(true)
    }
}

struct LessonHistorySection: View {
    let rows: [LessonHistoryRow]
    let person: String
    var limit = 5
    let open: (LessonHistoryRow) -> Void
    let seeAll: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            SageHeader("HISTORY").font(.system(size: 11)).frame(maxWidth: .infinity, alignment: .leading)
            if rows.isEmpty {
                Text("No past lessons yet.").font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                    .accessibilityIdentifier("student.history.empty")
            }
            ForEach(rows.prefix(limit)) { row in
                Button { open(row) } label: {
                    HStack { LessonHistoryRowView(row: row, person: person); Spacer(minLength: 8); RowChevron() }.contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .padding(.vertical, 6)
                .accessibilityIdentifier("student.history.row")
            }
            if rows.count > limit {
                Button { seeAll() } label: {
                    HStack { Text("See all").fontWeight(.bold); Spacer(minLength: 8); RowChevron() }.frame(minHeight: 44).contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("student.history.seeAll")
            }
        }
    }
}

struct MyPageHistorySection: View {
    @Environment(SessionStore.self) private var session
    var body: some View {
        if let playerId = session.account?.playerId {
            LearnerHistorySection(playerId: playerId, person: session.account?.displayName ?? "")
        }
    }
}

struct MyPageProgressSection: View {
    @Environment(SessionStore.self) private var session
    var body: some View {
        if let playerId = session.account?.playerId {
            PlayerProgressSection(playerId: playerId)
        }
    }
}

struct PlayerProgressSection: View {
    let playerId: String
    var tick = 0
    @Environment(SessionStore.self) private var session
    @State private var progress: PlayerProgress?
    @State private var failed = false
    @State private var retry = 0
    var body: some View {
        Group {
            if let progress, ProgressRadar.hasAnyLevel(progress.axes) {
                ProgressRadarView(axes: progress.axes)
            } else if failed {
                Button("Couldn't load progress. Retry.") { retry += 1 }
                    .accessibilityIdentifier("progress.retry")
            } else {
                ProgressView().frame(minHeight: 44)
                    .accessibilityIdentifier("progress.loading")
            }
        }
        .task(id: "\(playerId)#\(tick + retry)") {
            failed = false
            let result = await attempt { () async throws(APIError) in try await session.api.run(.getProgress, ProgressInput(playerId: playerId)) }
            if let value = try? result.get() { progress = value } else { failed = true }
        }
    }
}

struct LearnerHistorySection: View {
    let playerId: String
    var person = ""
    var limit = 5
    var tick = 0
    @Environment(SessionStore.self) private var session
    @State private var rows: [LessonHistoryRow]?
    @State private var failed = false
    @State private var retry = 0
    @State private var selected: LessonHistoryRow?
    @State private var showAll = false

    var body: some View {
        Section(header: SageHeader("HISTORY").font(.system(size: 8)).frame(maxWidth: .infinity, alignment: .leading)) {
            if failed, rows == nil {
                Button("Couldn't load history. Retry.") { retry += 1 }
                    .accessibilityIdentifier("history.retry")
            } else if let rows {
                if rows.isEmpty {
                    Text("No past lessons yet.").font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                        .accessibilityIdentifier("history.empty")
                }
                ForEach(rows.prefix(limit)) { row in
                    Button { selected = row } label: {
                        HStack { LessonHistoryRowView(row: row, person: person); Spacer(minLength: 8); RowChevron() }.contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .listRowInsets(EdgeInsets(top: 6, leading: 16, bottom: 6, trailing: 16))
                    .listRowSeparatorTint(EP.hairline)
                    .accessibilityIdentifier("history.row")
                }
                if rows.count > limit {
                    Button { showAll = true } label: {
                        HStack { Text("See all").fontWeight(.bold); Spacer(minLength: 8); RowChevron() }.frame(minHeight: 44).contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityIdentifier("history.seeAll")
                }
            } else {
                ProgressView().frame(minHeight: 44)
                    .accessibilityIdentifier("history.loading")
            }
        }
        .navigationDestination(item: $selected) { row in LessonDetailScreen(sessionId: row.sessionId, playerId: row.playerId).sagePush() }
        .navigationDestination(isPresented: $showAll) { LessonHistoryListScreen(rows: rows ?? [], person: person).sagePush() }
        .task(id: "\(playerId)#\(tick + retry)") {
            rows = nil
            failed = false
            let api = session.api
            let result: Result<[LessonHistoryRow], APIError> = await attempt { () async throws(APIError) in try await api.allPages(.listLessons, LessonsHistoryInput(playerId: playerId)) }
            if let value = try? result.get() { rows = value } else { failed = true }
        }
    }
}

struct LessonHistoryRowView: View {
    let row: LessonHistoryRow
    let person: String

    var body: some View {
        HStack(spacing: 8) {
            KindBadge(kind: row.kind)
            if row.kind == "hitting" {
                VStack(alignment: .leading, spacing: 0) {
                    Text(row.title).font(.footnote.weight(.bold)).lineLimit(1)
                    Text([row.dateText, row.timeText].joined(separator: " · ")).font(.footnote).foregroundStyle(SagePaint.secondaryText).lineLimit(1)
                }
            } else {
                VStack(alignment: .leading, spacing: 0) {
                    Text("\(row.dateText) · \(row.title)").font(.footnote.weight(.bold)).lineLimit(1)
                    ForEach(LessonHistoryFilter.detailLines(row).prefix(1), id: \.self) { line in
                        Text(line).font(.footnote).foregroundStyle(SagePaint.secondaryText).lineLimit(1)
                    }
                }
            }
        }
        .frame(minHeight: 44)
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("calendar.gridWho.history")
    }
}

struct LessonHistoryListScreen: View {
    let rows: [LessonHistoryRow]
    let person: String
    var subtitle: String? = nil
    @State private var filter: LessonHistoryFilter = .all
    @State private var selected: LessonHistoryRow?
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        EPPageScreen(title: nil, header: {
            EPPageHeader(title: "Lesson history", back: { dismiss() }, avatar: AnyView(Avatar(name: person, photoUrl: rows.first?.photoUrl, size: 26)), subtitle: subtitle ?? person)
        }) {
        ScrollView {
            VStack(spacing: 0) {
                HStack(spacing: 8) {
                    ForEach(LessonHistoryFilter.allCases) { option in
                        Button { filter = option } label: {
                            Text(option.label).font(.subheadline.weight(.semibold))
                                .foregroundStyle(filter == option ? EP.white : SagePaint.secondaryText)
                                .padding(.horizontal, 16)
                                .frame(minHeight: 36)
                                .background(filter == option ? EP.green : EP.white, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                                .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous).strokeBorder(filter == option ? EP.green : EP.hairline, lineWidth: 1))
                        }
                        .buttonStyle(.plain)
                        .accessibilityAddTraits(filter == option ? .isSelected : [])
                        .accessibilityIdentifier("history.filter.\(option.rawValue)")
                    }
                }
                .padding(.horizontal, 16)
                .padding(.vertical, 8)
                SageHeader(filter.sectionTitle).font(.system(size: 9)).frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.leading, 18)
                    .padding(.top, 8)
                if filter.rows(rows).isEmpty {
                    Text("No past lessons match this filter.").font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                        .accessibilityIdentifier("history.filter.empty")
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(.leading, 18)
                }
                ForEach(Array(filter.rows(rows).enumerated()), id: \.element.id) { index, row in
                    if index > 0 { Divider().overlay(EP.hairline) }
                    Button { selected = row } label: {
                        HStack { LessonHistoryRowView(row: row, person: person); Spacer(minLength: 8); RowChevron() }.contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .padding(.horizontal, 18)
                    .padding(.vertical, 6)
                }
            }
            }
        }
        .navigationDestination(item: $selected) { row in LessonDetailScreen(sessionId: row.sessionId, playerId: row.playerId).sagePush() }
    }
}
