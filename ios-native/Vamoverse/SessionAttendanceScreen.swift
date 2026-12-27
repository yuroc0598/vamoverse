import SwiftUI
import VamoKit

struct SessionAttendanceScreen: View {
    let sessionId: String
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @Environment(\.dismiss) private var dismiss
    @State private var absent: Set<String> = []
    @State private var saving = false

    struct Data: Sendable {
        let view: SessionView
        let roster: [RosterEntry]
    }

    var body: some View {
        Loaded(load: { () async throws(APIError) in
            Data(view: try await session.api.run(Call<SessionIdInput, SessionView>.getCoachSession, SessionIdInput(sessionId: sessionId)),
                 roster: try await session.api.allPages(.getRoster, SessionIdInput(sessionId: sessionId)))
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
                    if SessionAttendancePlan.recorded(data.roster) {
                        Text(TodoAttendanceCopy.saved(came: SessionAttendancePlan.came(data.roster), total: SessionAttendancePlan.seated(data.roster).count))
                            .font(.subheadline.weight(.medium))
                            .accessibilityIdentifier("session.attendance.saved")
                    } else {
                        Text(TodoAttendanceCopy.missing)
                            .font(.subheadline)
                            .foregroundStyle(SagePaint.secondaryText)
                            .accessibilityIdentifier("session.attendance.missing")
                    }
                }
                .listRowInsets(EdgeInsets(top: 0, leading: 17, bottom: 0, trailing: 17))
                .listRowSeparator(.hidden)
                Section {
                    ForEach(SessionAttendancePlan.seated(data.roster)) { entry in
                        attendanceRow(entry)
                            .listRowSeparator(.hidden)
                            .listRowInsets(EdgeInsets(top: 0, leading: 17, bottom: 0, trailing: 17))
                    }
                } header: { SageCopy { VStack(alignment: .leading, spacing: 2) { Text(TodoAttendanceCopy.attendance).epText(.secondary); Text(TodoAttendanceCopy.selectAbsent).font(.subheadline).epText(.secondary) } } }
                Section {
                    HStack(spacing: 12) {
                        Button { Task { await save(data, reload: reload) } } label: {
                            Text(TodoAttendanceCopy.save).padding(.horizontal, 8).padding(.vertical, 2)
                                .frame(maxWidth: .infinity)
                        }
                        .buttonStyle(EPButtonStyle(role: .primary, minHeight: 48))
                        .frame(minHeight: 48)
                        .disabled(saving)
                        .accessibilityIdentifier("session.attendance.save")
                        Button { Task { absent.removeAll(); await save(data, reload: reload) } } label: {
                            Text("Everyone came").padding(.horizontal, 8).padding(.vertical, 2)
                                .frame(maxWidth: .infinity)
                        }
                        .buttonStyle(EPButtonStyle(role: .secondary, minHeight: 48))
                        .frame(minHeight: 48)
                        .disabled(saving)
                        .accessibilityIdentifier("session.attendance.everyoneCame")
                    }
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
    }

    private func seed(from data: Data) {
        absent = Set(data.roster.filter { $0.status == "no_show" }.map(\.bookingId))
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
                    if let line = playerLine(entry) {
                        Text(line).font(.caption).foregroundStyle(SagePaint.secondaryText)
                    }
                    if checked, let effect = entry.ifAbsent?.text {
                        Text(effect).font(.system(size: 14, weight: .semibold)).foregroundStyle(Color.primary)
                    }
                }
                Spacer(minLength: 0)
            }
            .frame(minHeight: 44).contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .disabled(saving)
        .accessibilityAddTraits(checked ? .isSelected : [])
        .accessibilityIdentifier("session.attendance.\(entry.bookingId)")
    }

    private func toggle(_ entry: RosterEntry) {
        if absent.contains(entry.bookingId) { absent.remove(entry.bookingId) }
        else { absent.insert(entry.bookingId) }
    }

    private func playerLine(_ entry: RosterEntry) -> String? {
        var bits: [String] = []
        if !entry.status.isEmpty { bits.append(entry.status.replacingOccurrences(of: "_", with: " ").capitalized) }
        if let payment = entry.paymentText, !payment.isEmpty { bits.append(payment) }
        return bits.isEmpty ? nil : bits.joined(separator: " · ")
    }

    private func save(_ data: Data, reload: @MainActor () async -> Void) async {
        let players = SessionAttendancePlan.seated(data.roster)
        let ids = Set(players.map(\.bookingId))
        let writes = SessionAttendancePlan.writesUngated(roster: players, present: ids.subtracting(absent))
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
        if !failed {
            let came = ids.count - absent.intersection(ids).count
            toasts.success(TodoAttendanceCopy.saved(came: came, total: ids.count))
            await reload()
        }
    }
}
