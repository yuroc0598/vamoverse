import SwiftUI
import VamoKit

struct EventTakeoffSheet: View {
    let entry: RosterEntry
    let days: [EventDayView]
    let timeZone: String
    let onDone: () -> Void
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @Environment(\.dismiss) private var dismiss
    @State private var picked: Set<String>
    @State private var preview: TakeoffDaysPreview?
    @State private var previewing = false
    @State private var reasonKey: String?
    @State private var note = ""
    @State private var missingReason = false
    @State private var busy = false
    @State private var requestId = UUID().uuidString.lowercased()

    init(entry: RosterEntry, days: [EventDayView], timeZone: String, onDone: @escaping () -> Void) {
        self.entry = entry
        self.days = days
        self.timeZone = timeZone
        self.onDone = onDone
        _picked = State(initialValue: Set(days.filter { $0.status != "cancelled" }.map(\.id)))
    }

    private var first: String { EventPlayerStatus.firstName(entry.playerName) }
    private var canSend: Bool { !picked.isEmpty && reasonKey != nil && preview != nil && !busy && !previewing }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 12) {
                    Text("Take \(first) off").font(.headline)
                        .accessibilityIdentifier("event.takeoff.title")
                    Text("Pick the days. One reason covers all of them.").font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                    ForEach(days) { day in
                        let on = picked.contains(day.id)
                        let gone = day.status == "cancelled"
                        Button {
                            if on { picked.remove(day.id) } else { picked.insert(day.id) }
                        } label: {
                            HStack {
                                Image(systemName: on ? "checkmark.square.fill" : "square")
                                    .foregroundStyle(on ? EP.green : SagePaint.secondaryText)
                                Text(VamoFormat.date(day.startsAt, timeZone: timeZone)).font(.subheadline)
                                    .strikethrough(gone)
                                Spacer(minLength: 0)
                                if gone {
                                    Text("cancelled").font(.caption).foregroundStyle(SagePaint.secondaryText)
                                }
                            }
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        .disabled(gone)
                        .accessibilityIdentifier("event.takeoff.day.\(day.id)")
                    }
                    if previewing {
                        ProgressView().controlSize(.small)
                            .accessibilityIdentifier("event.takeoff.previewing")
                    } else if let preview {
                        ForEach(preview.days) { day in
                            Text("\(day.dayLabel) · \(day.moneyText)").font(.subheadline)
                                .accessibilityIdentifier("event.takeoff.money.\(day.dayId)")
                        }
                    }
                    MoveReasonField(reasons: MoveReasonList.ordered, selection: $reasonKey, note: $note, coachFirst: EventPlayerStatus.reasonReader(entry: entry), missingReason: missingReason)
                    HStack {
                        Button("Back", role: .cancel) { dismiss() }
                            .buttonStyle(.bordered)
                            .frame(maxWidth: .infinity)
                            .accessibilityIdentifier("event.takeoff.back")
                        Button(busy ? "Taking off…" : "Take off") { Task { await send() } }
                            .buttonStyle(EPProminent())
                            .disabled(!canSend)
                            .frame(maxWidth: .infinity)
                            .accessibilityIdentifier("event.takeoff.go")
                    }
                }
                .padding()
            }
            .task(id: picked) { await loadPreview() }
        }
    }

    private func loadPreview() async {
        let want = picked
        guard let registrationId = regId, !picked.isEmpty else { preview = nil; return }
        previewing = true
        defer { previewing = false }
        let fresh = await perform(session, toasts, { () async throws(APIError) in
            try await session.api.run(.previewTakeoffDays, TakeoffDaysPreviewInput(registrationId: registrationId, dayIds: Array(want)))
        })
        guard !Task.isCancelled, want == picked else { return }
        preview = fresh
    }

    private var regId: String? { entry.registrationId }

    private func send() async {
        guard !busy else { return }
        guard let reasonKey else { missingReason = true; return }
        guard let registrationId = regId, !picked.isEmpty else { return }
        busy = true
        defer { busy = false }
        guard let result = await perform(session, toasts, { () async throws(APIError) in
            try await session.api.run(.takeoffRegistrationDays, TakeoffDaysInput(registrationId: registrationId, dayIds: Array(picked), version: preview?.version, reasonKey: reasonKey, note: note.isEmpty ? nil : note), idempotencyKey: requestId)
        }) else {
            await loadPreview()
            return
        }
        toasts.success(result.message)
        onDone()
        dismiss()
    }
}
