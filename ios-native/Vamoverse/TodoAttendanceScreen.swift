import SwiftUI
import VamoKit

struct TodoAttendanceScreen: View {
    @Environment(\.dismiss) private var dismiss
    let sessionId: String
    let item: TodoThread.Item
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @State private var absent: Set<String> = []
    @State private var saving = false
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
        let view = try await session.api.run(Call<SessionIdInput, SessionView>.getCoachSession, SessionIdInput(sessionId: sessionId))
        let roster: [RosterEntry] = try await session.api.allPages(.getRoster, SessionIdInput(sessionId: sessionId))
        var notes: [String: String] = [:]
        var focus: LessonPast?
        for playerId in roster.compactMap(\.playerId) {
            if let past = try? await session.api.run(.getLesson, LessonPastInput(sessionId: sessionId, playerId: playerId)) {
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
        EPPageScreen(title: nil, header: {
            EPPageHeader(title: data.session.title, back: { dismiss() }, subtitle: TodoAttendanceCopy.subtitle(data.session), bandHeight: 61, backSize: 41, backLeading: 11, titleSize: 20, titleWeight: .semibold, gap: 12)
        }) {
            List {
                Section {
                    Text(item.title)
                        .font(.system(size: 17, weight: .semibold))
                        .foregroundStyle(EP.ink)
                        .frame(maxWidth: .infinity, minHeight: 20, alignment: .leading)
                        .listRowInsets(EdgeInsets(top: 8, leading: 18, bottom: 0, trailing: 16))
                        .listRowSeparator(.hidden)
                        .accessibilityAddTraits(.isHeader)
                        .accessibilityIdentifier("todo.attendance.heading")
                }
                .listRowSeparator(.hidden)
                Section {
                    ForEach(data.roster) { entry in
                        attendanceRow(entry)
                            .listRowSeparator(.hidden)
                            .listRowInsets(EdgeInsets(top: 0, leading: 17, bottom: 0, trailing: 17))
                    }
                } header: { SageCopy { VStack(alignment: .leading, spacing: 2) { Text(TodoAttendanceCopy.attendance).epText(.secondary); Text(TodoAttendanceCopy.selectAbsent).font(.subheadline).epText(.secondary) } } }
                Section {
                    HStack(spacing: 8) {
                        Button { Task { await save(data, reload: reload) } } label: {
                            Text(TodoAttendanceCopy.save).padding(.horizontal, 8).padding(.vertical, 2)
                                .frame(maxWidth: .infinity)
                        }
                            .buttonStyle(EPButtonStyle(role: .primary, minHeight: 48))
                            .frame(minHeight: 48)
                            .disabled(saving)
                            .accessibilityIdentifier("todo.attendance.save")
                        if let action = everyoneAction {
                            Button { Task { await runEveryone(action, reload: reload) } } label: {
                                Text(action.label).padding(.horizontal, 8).padding(.vertical, 2)
                                    .frame(maxWidth: .infinity)
                            }
                                .buttonStyle(EPButtonStyle(role: .secondary, minHeight: 48))
                            .frame(minHeight: 48)
                                .accessibilityIdentifier("todo.attendance.everyone")
                        }
                    }
                    .frame(minHeight: 48)
                }
                .listRowInsets(EdgeInsets(top: 0, leading: 17, bottom: 0, trailing: 17))
                .listRowSeparator(.hidden)
                if let place = data.session.locationName, !place.isEmpty {
                    Text(place).frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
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
                        .overlay(alignment: .bottomTrailing) {
                            Image(systemName: "arrow.down.right")
                                .font(.system(size: 10, weight: .semibold))
                                .foregroundStyle(SagePaint.secondaryText)
                                .padding(8)
                                .accessibilityHidden(true)
                        }
                    }
                    Text(TodoAttendanceCopy.noteHelper)
                        .font(.caption)
                        .foregroundStyle(SagePaint.secondaryText)
                        .fixedSize(horizontal: false, vertical: true)
                        .accessibilityIdentifier("todo.attendance.note.helper")
                } header: { SageCopy { Text(TodoAttendanceCopy.notes).epText(.secondary) } }
                .task(id: draft) { await autosaveNotes(data) }
                .onDisappear { let text = LessonDetail.clamp(draft); if LessonDetail.noteIsSavable(text, original: lastSaved) { Task { await saveNotesNow(data, text: text) } } }
                if !data.roster.isEmpty {
                    Section {
                        ForEach(data.roster) { entry in
                            HStack(spacing: 12) {
                                Avatar(name: entry.playerName, photoUrl: entry.photoUrl, size: 40)
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(entry.playerName).fontWeight(.semibold)
                                    if let line = parentLine(entry) ?? playerLine(entry) {
                                        Text(line).font(.caption).foregroundStyle(SagePaint.secondaryText)
                                    }
                                }
                                Spacer(minLength: 0)
                                EPChevron()
                            }
                            .padding(.leading, 17).padding(.trailing, 16)
                            .frame(maxWidth: .infinity, minHeight: 58, alignment: .leading)
                            .overlay(alignment: .bottom) {
                                Rectangle().fill(EP.line).frame(height: 1)
                            }
                            .accessibilityElement(children: .combine)
                            .accessibilityIdentifier("todo.attendance.player.\(entry.bookingId)")
                        }
                    } header: { SageCopy { Text(TodoAttendanceCopy.players).epText(.secondary) } }
                    .listRowInsets(EdgeInsets(top: 0, leading: 0, bottom: 0, trailing: 0))
                    .listRowSeparator(.hidden)
                }
            }
            .listStyle(.plain)
            .environment(\.defaultMinListRowHeight, 44)
        }
        .toolbar(.hidden, for: .navigationBar)
        .onAppear { seed(from: data) }
        .onChange(of: data.roster) { _, _ in seed(from: data) }
    }

    private func seed(from data: Data) {
        absent = Set(data.roster.filter { $0.status == "no_show" }.map(\.bookingId))
        notes = data.notes
        if draft.isEmpty {
            let texts = data.roster.filter { !absent.contains($0.bookingId) }.compactMap(\.playerId).compactMap { data.notes[$0] }.filter { !$0.isEmpty }
            if !texts.isEmpty, Set(texts).count == 1 {
                draft = texts[0]
                lastSaved = texts[0]
            }
        }
    }

    private func attendanceRow(_ entry: RosterEntry) -> some View {
        let checked = absent.contains(entry.bookingId)
        return Button { toggle(entry) } label: {
            HStack(spacing: 12) {
                Image(systemName: checked ? "checkmark.square.fill" : "square")
                    .font(.system(size: 17))
                    .foregroundStyle(checked ? Color.accentColor : Color.secondary)
                    .accessibilityHidden(true)
                if entry.photoUrl != nil {
                    Avatar(name: entry.playerName, photoUrl: entry.photoUrl, size: 22)
                } else {
                    ZStack {
                        Circle().fill(EP.tintMint)
                        Text(ChatList.initials(entry.playerName)).font(.system(size: 22 * 0.36, weight: .semibold)).foregroundStyle(EP.ink)
                    }
                    .frame(width: 22, height: 22)
                    .accessibilityHidden(true)
                }
                VStack(alignment: .leading, spacing: 2) {
                    Text(entry.playerName).lineLimit(1)
                    if checked, let text = ifAbsentText(entry), !text.isEmpty {
                        Text(text).font(.system(size: 14, weight: .semibold)).foregroundStyle(Color(hex: 0x1D2124))
                    }
                }
                Spacer(minLength: 0)
            }
            .frame(minHeight: 44).contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .disabled(!(entry.actions?.attendance ?? false) || saving)
        .accessibilityAddTraits(checked ? .isSelected : [])
        .accessibilityIdentifier("todo.attendance.\(entry.bookingId)")
    }

    private func ifAbsentText(_ entry: RosterEntry) -> String? {
        guard let playerId = entry.playerId else { return nil }
        return item.attendance?.players.first(where: { $0.playerId == playerId })?.ifAbsent?.text
    }

    private func toggle(_ entry: RosterEntry) {
        if absent.contains(entry.bookingId) { absent.remove(entry.bookingId) }
        else { absent.insert(entry.bookingId) }
    }

    private func presentIds(_ roster: [RosterEntry]) -> Set<String> {
        Set(roster.filter { $0.actions?.attendance ?? false }.map(\.bookingId)).subtracting(absent)
    }

    private func parentLine(_ entry: RosterEntry) -> String? {
        entry.contactName.map { "Parent " + $0 }
    }

    private func playerLine(_ entry: RosterEntry) -> String? {
        var bits: [String] = []
        if !entry.status.isEmpty { bits.append(entry.status.replacingOccurrences(of: "_", with: " ").capitalized) }
        if let payment = entry.paymentText, !payment.isEmpty { bits.append(payment) }
        return bits.isEmpty ? nil : bits.joined(separator: " · ")
    }

    private func save(_ data: Data, reload: @MainActor () async -> Void) async {
        let writes = SessionAttendancePlan.writes(roster: data.roster, present: presentIds(data.roster))
        guard !writes.isEmpty else { return }
        saving = true
        defer { saving = false }
        var failed = false
        for write in writes {
            let ok = await perform(session, toasts, { () async throws(APIError) in
                try await session.api.run(.setAttendance, AttendanceInput(bookingId: write.bookingId, outcome: write.outcome))
            }) != nil
            if !ok { failed = true; break }
        }
        if !failed { await reload() }
    }

    private func runEveryone(_ action: TodoList.Action, reload: @MainActor () async -> Void) async {
        guard case .run(let request) = TodoActionPlan.plan(action, confirmed: true) else { return }
        if await perform(session, toasts, { () async throws(APIError) in try await session.api.runAction(request.method, request.path, request.body, as: JSONValue.self) }) != nil {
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
            try await session.api.run(.setLessonSkills, LessonSetWorkedOnInput(sessionId: sessionId, playerId: focus.participant.playerId, skills: skills))
        }) != nil { await reload() }
    }

    private func autosaveNotes(_ data: Data) async {
        let text = LessonDetail.clamp(draft)
        guard LessonDetail.noteIsSavable(text, original: lastSaved) else { return }
        try? await Task.sleep(for: .milliseconds(LessonDetail.autosaveDelayMilliseconds))
        guard !Task.isCancelled else { return }
        var wrote = false
        for playerId in LessonNotePlan.recipients(roster: data.roster, present: presentIds(data.roster), notes: notes, text: text, lastSaved: lastSaved) {
            if await perform(session, toasts, refresh: false, { () async throws(APIError) in
                try await session.api.run(.setLessonNote, LessonSaveNoteInput(sessionId: sessionId, playerId: playerId, note: text))
            }) != nil { notes[playerId] = text; wrote = true }
        }
        if wrote { lastSaved = text }
    }

    private func saveNotesNow(_ data: Data, text: String) async {
        var wrote = false
        for playerId in LessonNotePlan.recipients(roster: data.roster, present: presentIds(data.roster), notes: notes, text: text, lastSaved: lastSaved) {
            do {
                _ = try await session.api.run(.setLessonNote, LessonSaveNoteInput(sessionId: sessionId, playerId: playerId, note: text))
                notes[playerId] = text; wrote = true
            } catch {
                guard !Task.isCancelled else { return }
                session.handle(error)
                toasts.error(error)
            }
        }
        if wrote { lastSaved = text }
    }
}

enum TodoAttendanceCopy {
    static let attendance = "ATTENDANCE"
    static let selectAbsent = "Select anyone who was absent."
    static let workedOn = "WORKED ON"
    static let notes = "NOTES"
    static let players = "PLAYERS"
    static let save = "Save attendance"
    static let missing = "Attendance isn’t recorded yet."

    static func saved(came: Int, total: Int) -> String {
        "Saved attendance · \(came) of \(total) came"
    }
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
