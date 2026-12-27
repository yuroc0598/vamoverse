import SwiftUI
import VamoKit

struct EventCampActions: View {
    let campEventId: String?
    let dayDate: String
    let onCampDetails: (String) -> Void
    let onCancel: () -> Void
    @Environment(Navigator.self) private var navigator

    var body: some View {
        VStack(spacing: 12) {
            Button { if let id = campEventId { onCampDetails(id) } } label: { Text("Camp details").frame(maxWidth: .infinity, minHeight: 44) }
                .buttonStyle(EPButtonStyle(role: .secondary))
                .disabled(campEventId == nil)
                .accessibilityIdentifier("eventDetails.campDetails")
            HStack(spacing: 12) {
                Button { onCancel() } label: { Text("Cancel").frame(maxWidth: .infinity, minHeight: 44) }
                    .buttonStyle(EPButtonStyle(role: .secondary))
                    .accessibilityIdentifier("eventDetails.cancel")
                Button { navigator.open(.cancelDay(date: dayDate), isProvider: true) } label: { Text("Cancel day").frame(maxWidth: .infinity, minHeight: 44) }
                    .buttonStyle(EPButtonStyle(role: .secondary))
                    .accessibilityIdentifier("eventDetails.cancelDay")
            }
        }
    }
}

struct EventAnnounceSheet: View {
    let threadId: String
    let onPosted: () -> Void
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @Environment(\.dismiss) private var dismiss
    @State private var draft = ""
    @State private var busy = false

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    TextField("Announce something", text: $draft, axis: .vertical)
                        .accessibilityIdentifier("eventDetails.announceField")
                } header: {
                    SageHeader(GroupDetailsCopy.messageLabel)
                } footer: {
                    Text(GroupAnnounceCopy.scope).foregroundStyle(SagePaint.secondaryText)
                }
                Section {
                    Button("Announce") { Task { await send() } }
                        .frame(maxWidth: .infinity, minHeight: 44)
                        .buttonStyle(EPButtonStyle(role: .primary))
                        .disabled(busy)
                        .accessibilityIdentifier("eventDetails.announceSend")
                }
            }
            .navigationTitle("Announce")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Close") { dismiss() } } }
        }
        .toastLayer(toasts)
    }

    private func send() async {
        guard let body = GroupRecords.announceBody(draft) else {
            toasts.alert = GroupDetailsCopy.writeFirst
            return
        }
        guard !busy else { return }
        busy = true
        defer { busy = false }
        do throws(APIError) {
            _ = try await session.api.run(.announce, AnnounceInput(threadId: threadId, body: body))
            session.dataChanged()
            toasts.success(GroupAnnounceCopy.success)
            onPosted()
            dismiss()
        } catch {
            session.handle(error)
            toasts.error(error)
        }
    }
}

struct EventPlanChips: View {
    let focus: SessionFocus?
    var note: String? = nil
    let onToggle: ([String]) async -> Void

    private var selected: [String] { focus?.skills ?? [] }
    private var editable: Bool { focus?.canEdit == true }

    var body: some View {
        Section {
            AgendaFlow(spacing: 6) {
                ForEach(LessonDetail.skills, id: \.self) { skill in
                    if editable || selected.contains(skill) {
                        planChip(skill, on: selected.contains(skill))
                    }
                }
            }
            .accessibilityIdentifier("eventDetails.planChips")
            if let note, !note.isEmpty {
                Text(note).font(.subheadline)
                    .accessibilityIdentifier("eventDetails.planNote")
            }
        } header: { SageHeader("Plan") }
    }

    private func planChip(_ skill: String, on: Bool) -> some View {
        Button { Task { await onToggle(LessonDetail.toggled(skill, in: selected)) } } label: {
            Text(LessonDetail.skillLabel(skill)).font(.system(size: 14, weight: .bold))
                .foregroundStyle(on ? EP.white : EP.ink)
                .padding(.horizontal, 12)
                .frame(minHeight: 44)
                .background(on ? EP.green : EP.white, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous).strokeBorder(on ? EP.green : EP.hairline, lineWidth: 1))
        }
        .buttonStyle(.plain)
        .disabled(!editable)
        .accessibilityAddTraits(on ? .isSelected : [])
        .accessibilityIdentifier("eventDetails.planSkill.\(skill)")
    }
}
