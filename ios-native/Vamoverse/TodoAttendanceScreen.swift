import SwiftUI
import VamoKit

struct TodoAttendanceScreen: View {
    let sessionId: String
    let item: TodoThread.Item
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @State private var present: Set<String> = []
    @State private var saving = false
    @State private var confirmingNoShow = false
    @State private var busySkill = false
    @State private var draft = ""
    @State private var lastSaved = ""
    @State private var notes: [String: String] = [:]
    @FocusState private var notesFocused: Bool

    private struct Data: Sendable {
        let session: SessionView
        let roster: [RosterEntry]
        let focus: LessonPast?
        let notes: [String: String]
    }

    var body: some View {
        Loaded(load: load) { data, reload in
            attendanceBody(data, reload: reload)
        }
    }

    private func load() async throws(APIError) -> Data {
        let view = try await session.api.run(.sessionsGet, SessionIdInput(sessionId: sessionId))
        let roster = try await session.api.run(.sessionsRoster, SessionIdInput(sessionId: sessionId))
        var notes: [String: String] = [:]
        var focus: LessonPast?
        for playerId in roster.compactMap(\.playerId) {
            if let past = try? await session.api.run(.lessonsPast, LessonPastInput(sessionId: sessionId, playerId: playerId)) {
                if focus == nil { focus = past }
                notes[playerId] = past.note ?? ""
            }
        }
        return Data(session: view, roster: roster, focus: focus, notes: notes)
    }

    private var everyoneAction: TodoList.Action? {
        item.actions.first { $0.command == "attendance.everyoneCame" }
    }

    @ViewBuilder
    private func attendanceBody(_ data: Data, reload: @MainActor @escaping () async -> Void) -> some View {
        EPScreen(title: data.session.title) {
            List {
                Section {
                    ForEach(data.roster) { entry in
                        attendanceRow(entry)
                    }
                } header: { SageCopy { Text(TodoAttendanceCopy.attendance).epText(.secondary) } }
                Section {
                    Button(TodoAttendanceCopy.save) { Task { await save(data, reload: reload) } }
                        .buttonStyle(EPButtonStyle(role: .primary))
                        .disabled(saving)
                        .accessibilityIdentifier("todo.attendance.save")
                    if let action = everyoneAction {
                        Button(action.label) { Task { await runEveryone(action, reload: reload) } }
                            .buttonStyle(EPButtonStyle(role: .secondary))
                            .accessibilityIdentifier("todo.attendance.everyone")
                    }
                }
                .listRowSeparator(.hidden)
                if let place = data.session.locationName, !place.isEmpty {
                    Text(place).fontWeight(.semibold).frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                        .epRow()
                        .accessibilityIdentifier("todo.attendance.place")
                }
                if let focus = data.focus, let worked = focus.workedOn {
                    Section {
                        AgendaFlow(spacing: 8) {
                            ForEach(LessonDetail.skills, id: \.self) { skill in
                                skillChip(skill, on: worked.skills.contains(skill), focus: focus, reload: reload)
                            }
                        }
                        .padding(.vertical, 4)
                    } header: { SageCopy { Text(TodoAttendanceCopy.workedOn).epText(.secondary) } }
                }
                Section {
                    EPFieldBox(focused: notesFocused) {
                        ZStack(alignment: .topLeading) {
                            TextEditor(text: $draft)
                                .frame(minHeight: 96)
                                .focused($notesFocused)
                                .accessibilityLabel(TodoAttendanceCopy.notePlaceholder)
                                .accessibilityIdentifier("todo.attendance.note")
                            if draft.isEmpty {
                                Text(TodoAttendanceCopy.notePlaceholder)
                                    .font(.subheadline)
                                    .foregroundStyle(SagePaint.secondaryText)
                                    .padding(.top, 8)
                                    .padding(.leading, 5)
                                    .accessibilityHidden(true)
                            }
                        }
                    }
                    Text(TodoAttendanceCopy.noteHelper)
                        .font(.caption)
                        .foregroundStyle(SagePaint.secondaryText)
                        .fixedSize(horizontal: false, vertical: true)
                        .accessibilityIdentifier("todo.attendance.note.helper")
                } header: { SageCopy { Text(TodoAttendanceCopy.notes).epText(.secondary) } }
                .task(id: draft) { await autosaveNotes(data) }
                if !data.roster.isEmpty {
                    Section {
                        ForEach(data.roster) { entry in
                            HStack(spacing: 12) {
                                Avatar(name: entry.playerName, photoUrl: entry.photoUrl, size: 40)
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(entry.playerName).fontWeight(.semibold)
                                    if let line = playerLine(entry) {
                                        Text(line).font(.caption).foregroundStyle(SagePaint.secondaryText)
                                    }
                                }
                                Spacer(minLength: 0)
                            }
                            .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                            .accessibilityElement(children: .combine)
                            .accessibilityIdentifier("todo.attendance.player.\(entry.bookingId)")
                        }
                    } header: { SageCopy { Text(TodoAttendanceCopy.players).epText(.secondary) } }
                }
            }
        }
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .principal) {
                VStack(spacing: 1) {
                    Text(data.session.title).font(.headline).lineLimit(1)
                    Text(TodoAttendanceCopy.subtitle(data.session)).font(.caption).foregroundStyle(SagePaint.secondaryText).lineLimit(1)
                }
                .accessibilityElement(children: .combine)
                .accessibilityAddTraits(.isHeader)
            }
        }
        .onAppear { seed(from: data) }
        .onChange(of: data.roster) { _, _ in seed(from: data) }
        .confirmationDialog(TodoAttendanceCopy.noShowTitle, isPresented: $confirmingNoShow, titleVisibility: .visible) {
            Button(TodoAttendanceCopy.noShowConfirm, role: .destructive) { Task { await save(data, reload: reload) } }
        }
    }

    private func seed(from data: Data) {
        present = Set(data.roster.filter { $0.status == "attended" }.map(\.bookingId))
        notes = data.notes
        if draft.isEmpty {
            let texts = data.roster.filter { present.contains($0.bookingId) }.compactMap(\.playerId).compactMap { data.notes[$0] }.filter { !$0.isEmpty }
            if !texts.isEmpty, Set(texts).count == 1 {
                draft = texts[0]
                lastSaved = texts[0]
            }
        }
    }

    private func attendanceRow(_ entry: RosterEntry) -> some View {
        let checked = present.contains(entry.bookingId)
        return Button { toggle(entry) } label: {
            HStack(spacing: 12) {
                Avatar(name: entry.playerName, photoUrl: entry.photoUrl, size: 40)
                VStack(alignment: .leading, spacing: 2) {
                    Text(entry.playerName).fontWeight(.medium)
                    if let who = entry.whoText, !who.isEmpty {
                        Text(who).font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                    }
                }
                Spacer(minLength: 0)
                Image(systemName: checked ? "checkmark.square.fill" : "square")
                    .font(.title3)
                    .foregroundStyle(checked ? Color.accentColor : Color.secondary)
                    .accessibilityHidden(true)
            }
            .frame(minHeight: 44).contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .disabled(!(entry.actions?.attendance ?? false) || saving)
        .accessibilityAddTraits(checked ? .isSelected : [])
        .accessibilityIdentifier("todo.attendance.\(entry.bookingId)")
    }

    private func toggle(_ entry: RosterEntry) {
        if present.contains(entry.bookingId) { present.remove(entry.bookingId) }
        else { present.insert(entry.bookingId) }
    }

    private func playerLine(_ entry: RosterEntry) -> String? {
        var bits: [String] = []
        if !entry.status.isEmpty { bits.append(entry.status.replacingOccurrences(of: "_", with: " ").capitalized) }
        if let payment = entry.paymentText, !payment.isEmpty { bits.append(payment) }
        return bits.isEmpty ? nil : bits.joined(separator: " · ")
    }

    private func save(_ data: Data, reload: @MainActor () async -> Void) async {
        var writes: [(bookingId: String, outcome: String)] = []
        for entry in data.roster where entry.actions?.attendance ?? false {
            let wanted = present.contains(entry.bookingId) ? "attended" : "no_show"
            if entry.status != wanted { writes.append((entry.bookingId, wanted)) }
        }
        guard !writes.isEmpty else { return }
        if !confirmingNoShow, writes.contains(where: { $0.outcome == "no_show" }) {
            confirmingNoShow = true
            return
        }
        confirmingNoShow = false
        saving = true
        defer { saving = false }
        var failed = false
        for write in writes {
            let ok = await perform(session, toasts, { () async throws(APIError) in
                try await session.api.run(.bookingsAttendance, AttendanceInput(bookingId: write.bookingId, outcome: write.outcome))
            }) != nil
            if !ok { failed = true; break }
        }
        if !failed { await reload() }
    }

    private func runEveryone(_ action: TodoList.Action, reload: @MainActor () async -> Void) async {
        guard case .run(let name, let input) = TodoActionPlan.plan(action, confirmed: true) else { return }
        if await perform(session, toasts, { () async throws(APIError) in try await session.api.run(Command<JSONValue, JSONValue>(name), input) }) != nil {
            await reload()
        }
    }

    private func skillChip(_ skill: String, on: Bool, focus: LessonPast, reload: @MainActor @escaping () async -> Void) -> some View {
        Button { Task { await setWorkedOn(LessonDetail.toggled(skill, in: focus.workedOn?.skills ?? []), focus: focus, reload: reload) } } label: {
            Text(LessonDetail.skillLabel(skill)).font(.subheadline.weight(.semibold))
                .foregroundStyle(on ? EP.white : EP.ink)
                .padding(.horizontal, 14)
                .frame(minHeight: 44)
                .background(on ? EP.green : EP.white, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous).strokeBorder(on ? EP.green : EP.hairline, lineWidth: 1))
        }
        .buttonStyle(.plain)
        .disabled(!focus.mayEdit || busySkill)
        .accessibilityAddTraits(on ? .isSelected : [])
        .accessibilityIdentifier("todo.attendance.skill.\(skill)")
    }

    private func setWorkedOn(_ skills: [String], focus: LessonPast, reload: @MainActor () async -> Void) async {        busySkill = true
        defer { busySkill = false }
        if await perform(session, toasts, refresh: true, { () async throws(APIError) in
            try await session.api.run(.lessonsSetWorkedOn, LessonSetWorkedOnInput(sessionId: sessionId, playerId: focus.participant.playerId, skills: skills))
        }) != nil { await reload() }
    }

    private func autosaveNotes(_ data: Data) async {
        let text = LessonDetail.clamp(draft)
        guard LessonDetail.noteIsSavable(text, original: lastSaved) else { return }
        try? await Task.sleep(for: .milliseconds(LessonDetail.autosaveDelayMilliseconds))
        guard !Task.isCancelled else { return }
        var wrote = false
        for entry in data.roster {
            guard let playerId = entry.playerId, present.contains(entry.bookingId) else { continue }
            guard let current = notes[playerId], current.isEmpty || current == lastSaved, current != text else { continue }
            if await perform(session, toasts, refresh: false, { () async throws(APIError) in
                try await session.api.run(.lessonsSaveNote, LessonSaveNoteInput(sessionId: sessionId, playerId: playerId, note: text))
            }) != nil { notes[playerId] = text; wrote = true }
        }
        if wrote { lastSaved = text }
    }
}

enum TodoAttendanceCopy {
    static let attendance = "ATTENDANCE"
    static let workedOn = "WORKED ON"
    static let notes = "NOTES"
    static let players = "PLAYERS"
    static let save = "Save attendance"
    static let notePlaceholder = "Add a note about this lesson"
    static let noteHelper = "Shared with everyone who came and their parents or guardians."
    static let noShowTitle = "Mark the unchecked players as no-shows?"
    static let noShowConfirm = "Mark no-shows"

    static func subtitle(_ session: SessionView) -> String {
        "\(VamoFormat.dayHeading(session.startsAt, timeZone: session.timezone)) · \(VamoFormat.time(session.startsAt, timeZone: session.timezone))–\(VamoFormat.time(session.endsAt, timeZone: session.timezone))"
    }

    static func sessionId(for item: TodoThread.Item) -> String? {
        if case .manageSession(let id) = AppLink.parse(item.path) { return id }
        if item.id.hasPrefix("attendance:") { return String(item.id.dropFirst("attendance:".count)) }
        return nil
    }
}
