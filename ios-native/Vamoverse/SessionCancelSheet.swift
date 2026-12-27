import SwiftUI
import VamoKit

struct SessionCancelSheet: View {
    let sessionId: String
    let title: String
    let dayLabel: String
    let timeLabel: String
    let onDone: (String) -> Void
    let onKeep: () -> Void
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @State private var preview: CoachCancelPreview?
    @State private var loading = true
    @State private var reasonKey: String?
    @State private var note = ""
    @State private var error: String?
    @State private var notice: String?
    @State private var busy = false
    @State private var familiesOpen = false

    private var model: CancelQuestionCopy.Model? {
        preview.map { CancelQuestionCopy.make(preview: $0, title: title, dayLabel: dayLabel, timeLabel: timeLabel) }
    }

    var body: some View {
        Group {
            if loading && preview == nil {
                ProgressView()
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                    .accessibilityIdentifier("sessionCancel.loading")
            } else if let model {
                List {
                    Section {
                        Text(model.title)
                            .font(.headline)
                            .accessibilityIdentifier("sessionCancel.title")
                        Text(model.what)
                            .font(.subheadline)
                        Text(model.told)
                            .font(.subheadline)
                        ForEach(model.extra, id: \.self) { line in
                            Text(line)
                                .font(.subheadline)
                        }
                        if let cardLine = model.cardLine {
                            Text(cardLine)
                                .font(.subheadline)
                        }
                        if let coachLine = model.coachLine {
                            Text(coachLine)
                                .font(.subheadline)
                        }
                    }
                    if !model.families.isEmpty {
                        Section {
                            DisclosureGroup(model.familiesTitle, isExpanded: $familiesOpen) {
                                ForEach(Array(model.families.enumerated()), id: \.offset) { _, family in
                                    VStack(alignment: .leading, spacing: 2) {
                                        Text(family.name)
                                            .font(.subheadline.weight(.medium))
                                        ForEach(Array(family.lines.enumerated()), id: \.offset) { _, line in
                                            Text(line)
                                                .font(.subheadline)
                                                .foregroundStyle(SagePaint.secondaryText)
                                        }
                                    }
                                    .padding(.vertical, 4)
                                }
                            }
                            .accessibilityIdentifier("sessionCancel.families")
                        }
                    }
                    if model.onlySession {
                        Section {
                            Text("Only this session is cancelled. Everything else stays as scheduled.")
                                .font(.subheadline)
                        }
                    }
                    if !model.empty {
                        Section {
                            MoveReasonField(reasons: MoveReasonList.ordered, selection: $reasonKey, note: $note, coachFirst: "", missingReason: false, showsSees: false)
                                .onChange(of: reasonKey) { _, fresh in if fresh != nil { error = nil } }
                            Text(model.reasonSees)
                                .font(.caption)
                                .foregroundStyle(SagePaint.secondaryText)
                                .accessibilityIdentifier("sessionCancel.sees")
                            if let error {
                                Text(error)
                                    .font(.subheadline.weight(.medium))
                                    .foregroundStyle(SagePaint.destructive)
                                    .accessibilityIdentifier("sessionCancel.reasonError")
                            }
                        }
                    }
                    if let notice {
                        Section {
                            Text(notice)
                                .font(.subheadline)
                                .foregroundStyle(SagePaint.attention)
                                .accessibilityIdentifier("sessionCancel.notice")
                        }
                    }
                    Section {
                        Button(model.redLabel, role: .destructive) { Task { await confirm() } }
                            .buttonStyle(.bordered)
                            .disabled(busy)
                            .accessibilityIdentifier("sessionCancel.go")
                        Button(model.keepLabel) { onKeep() }
                            .buttonStyle(.bordered)
                            .disabled(busy)
                            .accessibilityIdentifier("sessionCancel.keep")
                    }
                }
            } else {
                Text("Something went wrong.")
                    .font(.subheadline)
                    .foregroundStyle(SagePaint.secondaryText)
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                    .accessibilityIdentifier("sessionCancel.failed")
            }
        }
        .task { await load() }
        .onChange(of: preview) { _, fresh in
            if let fresh {
                familiesOpen = !fresh.empty && fresh.told.count <= 2
            }
        }
        .toastLayer(toasts)
    }

    private func load() async {
        loading = true
        defer { loading = false }
        do throws(APIError) {
            preview = try await session.api.run(.cancelSessionPreview, SessionIdInput(sessionId: sessionId))
        } catch {
            session.handle(error)
            toasts.error(error)
        }
    }

    private func confirm() async {
        guard let asked = preview, !busy else { return }
        let selection: (key: String, note: String)?
        if asked.empty {
            selection = nil
        } else {
            if let problem = CancelQuestionCopy.reasonError(key: reasonKey, note: note) {
                error = problem
                return
            }
            error = nil
            guard let key = reasonKey else { return }
            selection = (key, note.trimmingCharacters(in: .whitespacesAndNewlines))
        }
        busy = true
        defer { busy = false }
        do throws(APIError) {
            let input: CancelSessionInput
            if let selection {
                input = CancelSessionInput(sessionId: sessionId, reason: selection.note.isEmpty ? nil : selection.note, reasonKey: selection.key, note: selection.note.isEmpty ? nil : selection.note, version: asked.version)
            } else {
                input = CancelSessionInput(sessionId: sessionId, reason: nil, version: asked.version)
            }
            let result = try await session.api.run(.cancelSession, input, idempotencyKey: UUID().uuidString.lowercased())
            onDone(result.message ?? "Cancelled. \(result.notified) notified.")
        } catch {
            if error.code == "version_changed", let fresh: CoachCancelPreview = MoveConflict.value(from: error, key: "preview") {
                preview = fresh
                notice = CancelQuestionCopy.changedNotice
            } else {
                session.handle(error)
                toasts.error(error)
            }
        }
    }
}
