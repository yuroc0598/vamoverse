import SwiftUI
import VamoKit

struct SessionAttendanceScreen: View {
    let sessionId: String
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @Environment(\.dismiss) private var dismiss
    @State private var present: Set<String> = []
    @State private var saving = false
    @State private var confirmingNoShow = false

    struct Data: Sendable {
        let view: SessionView
        let roster: [RosterEntry]
    }

    var body: some View {
        Loaded(load: { () async throws(APIError) in
            Data(view: try await session.api.run(.sessionsGet, SessionIdInput(sessionId: sessionId)),
                 roster: try await session.api.run(.sessionsRoster, SessionIdInput(sessionId: sessionId)))
        }) { data, reload in
            attendanceBody(data, reload: reload)
        }
    }

    @ViewBuilder
    private func attendanceBody(_ data: Data, reload: @MainActor @escaping () async -> Void) -> some View {
        EPPageScreen(title: nil, header: {
            EPPageHeader(title: "Check in", back: { dismiss() }, subtitle: TodoAttendanceCopy.subtitle(data.view), bandHeight: 61, backSize: 41, backLeading: 11, titleSize: 20, titleWeight: .semibold, gap: 12)
        }) {
            List {
                Section {
                    ForEach(data.roster) { entry in
                        attendanceRow(entry)
                            .listRowSeparator(.hidden)
                            .listRowInsets(EdgeInsets(top: 0, leading: 17, bottom: 0, trailing: 17))
                    }
                } header: { SageCopy { VStack(alignment: .leading, spacing: 2) { Text(TodoAttendanceCopy.attendance).epText(.secondary); Text(TodoAttendanceCopy.selectAbsent).font(.subheadline).epText(.secondary) } } }
                Section {
                    Button { Task { await save(data, reload: reload) } } label: {
                        Text(TodoAttendanceCopy.save).padding(.horizontal, 8).padding(.vertical, 2)
                            .frame(maxWidth: .infinity)
                    }
                    .buttonStyle(EPButtonStyle(role: .primary, minHeight: 48))
                    .frame(minHeight: 48)
                    .disabled(saving)
                    .accessibilityIdentifier("session.attendance.save")
                }
                .listRowInsets(EdgeInsets(top: 0, leading: 17, bottom: 0, trailing: 17))
                .listRowSeparator(.hidden)
            }
            .listStyle(.plain)
            .environment(\.defaultMinListRowHeight, 44)
        }
        .toolbar(.hidden, for: .navigationBar)
        .onAppear { seed(from: data) }
        .onChange(of: data.roster) { _, _ in seed(from: data) }
        .confirmationDialog(TodoAttendanceCopy.noShowTitle, isPresented: $confirmingNoShow, titleVisibility: .visible) {
            Button(TodoAttendanceCopy.noShowConfirm, role: .destructive) { Task { await save(data, reload: reload) } }
        }
    }

    private func seed(from data: Data) {
        present = Set(data.roster.filter { $0.status == "attended" }.map(\.bookingId))
    }

    private func attendanceRow(_ entry: RosterEntry) -> some View {
        let checked = present.contains(entry.bookingId)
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
                    if let line = playerLine(entry) {
                        Text(line).font(.caption).foregroundStyle(SagePaint.secondaryText)
                    }
                }
                Spacer(minLength: 0)
            }
            .frame(minHeight: 44).contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .disabled(!(entry.actions?.attendance ?? false) || saving)
        .accessibilityAddTraits(checked ? .isSelected : [])
        .accessibilityIdentifier("session.attendance.\(entry.bookingId)")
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
}
