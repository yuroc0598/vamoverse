import SwiftUI
import VamoKit

struct CancelDayScreen: View {
    let date: String
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @Environment(\.dismiss) private var dismiss
    @State private var busy = false
    @State private var reasonKey: String? = nil
    @State private var note = ""
    @State private var error: String? = nil
    @State private var confirming = false
    @State private var familiesOpen = false
    @State private var fresh: DayCancelPreview? = nil
    @State private var changed: [String] = []
    @State private var keys = DayCancelKeys()

    var body: some View {
        Loaded(load: { () async throws(APIError) in try await session.api.run(.previewCancelDay, DayInput(date: date)) }, reloadsOnDataChange: false) { preview, _ in
            let preview = fresh ?? preview
            let copy = SessionCancelCopy.make(SessionCancelCopy.dayInput(preview))
            let empty = preview.lessons + preview.campDays == 0
            let dayModel: CancelQuestionCopy.Model? = preview.question.map {
                CancelQuestionCopy.makeDay(preview: $0, dayLabel: preview.dayText, lessons: CancelQuestionCopy.dayWhat(sessionsText: preview.sessionsText, items: preview.items.map { ($0.title, $0.timeText) }))
            }
            Form {
                if !changed.isEmpty {
                    Section {
                        Text(DayCancelChange.title).font(.subheadline.weight(.semibold))
                        ForEach(changed, id: \.self) { line in Text(line).font(.subheadline) }
                    }
                    .accessibilityIdentifier("cancelDay.whatChanged")
                }
                if let model = dayModel {
                    Section {
                        Text(model.title).font(.headline).accessibilityIdentifier("cancelDay.title")
                        Text(model.what).font(.subheadline)
                        Text(model.told).font(.subheadline).accessibilityIdentifier("cancelDay.told")
                        ForEach(model.extra, id: \.self) { line in Text(line).font(.subheadline) }
                        if let cardLine = model.cardLine { Text(cardLine).font(.subheadline) }
                        if let coachLine = model.coachLine { Text(coachLine).font(.subheadline) }
                    }
                    if !model.families.isEmpty {
                        Section {
                            DisclosureGroup(model.familiesTitle, isExpanded: $familiesOpen) {
                                ForEach(Array(model.families.enumerated()), id: \.offset) { _, family in
                                    VStack(alignment: .leading, spacing: 2) {
                                        Text(family.name).font(.subheadline.weight(.medium))
                                        ForEach(Array(family.lines.enumerated()), id: \.offset) { _, line in
                                            Text(line).font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                                        }
                                    }
                                    .padding(.vertical, 4)
                                }
                            }
                            .accessibilityIdentifier("cancelDay.families")
                        }
                    }
                    if !model.empty {
                        Section {
                            MoveReasonField(reasons: MoveReasonList.ordered, selection: $reasonKey, note: $note, coachFirst: "", missingReason: false, showsSees: false)
                                .onChange(of: reasonKey) { _, fresh in if fresh != nil { error = nil } }
                            Text(model.reasonSees).font(.caption).foregroundStyle(SagePaint.secondaryText).accessibilityIdentifier("cancelDay.sees")
                            if let error {
                                Text(error).font(.subheadline).foregroundStyle(SagePaint.destructive).accessibilityIdentifier("cancelDay.reasonError")
                            }
                        }
                    }
                    Section {
                        Button(role: .destructive) {
                            if let problem = askProblem(empty: empty) { error = problem; return }
                            error = nil
                            Task { await cancel(shown: preview) }
                        } label: {
                            Text(model.redLabel).foregroundStyle(SagePaint.destructive).frame(maxWidth: .infinity, minHeight: 44)
                        }
                        .disabled(busy || empty)
                        .accessibilityIdentifier("cancelDay.confirm")
                        Button { dismiss() } label: { Text(model.keepLabel).frame(maxWidth: .infinity, minHeight: 44) }
                            .accessibilityIdentifier("cancelDay.back")
                    }
                } else {
                Section {
                    Text(copy.body).font(.subheadline).accessibilityIdentifier("cancelDay.text")
                } header: { SageCopy {
                    Text(copy.title).textCase(nil)
                } }
                if !empty {
                    Section {
                        MoveReasonField(reasons: MoveReasonList.ordered, selection: $reasonKey, note: $note, coachFirst: "", missingReason: false, showsSees: false)
                            .onChange(of: reasonKey) { _, fresh in if fresh != nil { error = nil } }
                        Text(seesLine(preview)).font(.caption).foregroundStyle(SagePaint.secondaryText).accessibilityIdentifier("cancelDay.sees")
                        if let error {
                            Text(error).font(.subheadline).foregroundStyle(SagePaint.destructive).accessibilityIdentifier("cancelDay.reasonError")
                        }
                    }
                }
                Section {
                    Button(role: .destructive) {
                        if let problem = askProblem(empty: empty) { error = problem; return }
                        error = nil
                        confirming = true
                    } label: {
                        Text(copy.confirm).foregroundStyle(SagePaint.destructive).frame(maxWidth: .infinity, minHeight: 44)
                    }
                    .disabled(busy || empty)
                    .accessibilityIdentifier("cancelDay.confirm")
                    Button { dismiss() } label: { Text("Back").frame(maxWidth: .infinity, minHeight: 44) }
                        .accessibilityIdentifier("cancelDay.back")
                }
                }
            }
            .navigationTitle(dayModel?.title ?? copy.title)
            .navigationBarTitleDisplayMode(.inline)
            .overlay {
                if confirming, dayModel == nil {
                    EPConfirmCard(
                        title: copy.title,
                        message: confirmMessage(preview),
                        actionLabel: "Cancel all events",
                        cardId: "cancelDay.card",
                        goId: "cancelDay.go",
                        backId: "cancelDay.cardBack",
                        onAction: { Task { await cancel(shown: preview) } },
                        onBack: { confirming = false }
                    )
                }
            }
        }
    }

    private func seesLine(_ preview: DayCancelPreview) -> String {
        let told = preview.told ?? preview.names?.count ?? 0
        if told == 1, let first = (preview.toldNames ?? preview.names)?.first {
            let short = first.split(separator: " ").first.map(String.init) ?? first
            return "\(short) sees this."
        }
        return "Everyone who is told sees this."
    }

    private func askProblem(empty: Bool) -> String? {
        if empty { return nil }
        return CancelQuestionCopy.reasonError(key: reasonKey, note: note)
    }

    private func confirmMessage(_ preview: DayCancelPreview) -> String {
        let told = preview.told ?? preview.names?.count ?? 0
        let label = MoveReasonList.label(key: reasonKey) ?? ""
        let clean = note.trimmingCharacters(in: .whitespacesAndNewlines)
        let what = clean.isEmpty ? label : "\(label) — \(clean)"
        return "\(what). \(told) \(told == 1 ? "player" : "players") will be told."
    }

    private func cancel(shown: DayCancelPreview) async {
        guard !busy else { return }
        busy = true
        defer { busy = false }
        let clean = note.trimmingCharacters(in: .whitespacesAndNewlines)
        let label = MoveReasonList.label(key: reasonKey) ?? ""
        let reason = clean.isEmpty ? label : "\(label) — \(clean)"
        let input = CancelDayInput(date: date, reason: reason, reasonKey: reasonKey, note: clean.isEmpty ? nil : clean, version: shown.version)
        let key = keys.key(for: shown.version)
        do throws(APIError) {
            let result = try await session.api.run(.cancelDay, input, idempotencyKey: key) as DayCancelDone
            session.dataChanged()
            if let message = result.message { toasts.success(message) }
            dismiss()
        } catch {
            if let next = DayCancelChange.freshPreview(from: error) {
                confirming = false
                changed = DayCancelChange.lines(old: shown, new: next)
                fresh = next
            } else {
                session.handle(error)
                toasts.error(error)
            }
        }
    }
}
