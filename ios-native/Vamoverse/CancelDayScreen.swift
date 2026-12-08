import SwiftUI
import VamoKit

struct CancelDayScreen: View {
    let date: String
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @Environment(\.dismiss) private var dismiss
    @State private var reason = ""
    @State private var busy = false

    private static func copy(_ key: String, _ fallback: String) -> String { Labels.shared.coachLesson(key, fallback: fallback) }

    var body: some View {
        Loaded(load: { () async throws(APIError) in try await session.api.run(.dayCancelPreview, DayInput(date: date)) }, reloadsOnDataChange: false) { preview, _ in
            Form {
                Section {
                    ForEach(Array(preview.items.enumerated()), id: \.offset) { _, item in
                        VStack(alignment: .leading, spacing: 2) {
                            Text("\(item.title) \(item.timeText)").font(.subheadline.weight(.medium))
                            if !item.namesText.isEmpty { Text(item.namesText).font(.caption).foregroundStyle(SagePaint.secondaryText) }
                        }
                        .accessibilityElement(children: .combine)
                        .accessibilityIdentifier("cancelDay.item")
                    }
                    Text(preview.text).font(.subheadline).accessibilityIdentifier("cancelDay.text")
                    ForEach(Array(preview.directRefunds.enumerated()), id: \.offset) { _, refund in
                        Text("\(refund.name) · \(refund.amountText) · \(Labels.shared.payMethod(refund.method))").font(.caption).foregroundStyle(SagePaint.secondaryText)
                    }
                } header: { SageCopy {
                    Text(preview.dayText).textCase(nil)
                } }
                Section {
                    FormField(Self.copy("reason", "Reason (shared with everyone)"), text: $reason, prompt: Self.copy("reasonPlaceholder", "e.g. Rain"))
                }
                Section {
                    Button(role: .destructive) { Task { await cancel() } } label: {
                        Text(Self.copy("cancelDay", "Cancel day")).foregroundStyle(SagePaint.destructive).frame(maxWidth: .infinity, minHeight: 44)
                    }
                    .disabled(busy || preview.lessons + preview.campDays == 0)
                    .accessibilityIdentifier("cancelDay.confirm")
                    Button { dismiss() } label: { Text(Self.copy("back", "Back")).frame(maxWidth: .infinity, minHeight: 44) }
                        .accessibilityIdentifier("cancelDay.back")
                }
            }
        }
        .navigationTitle(Self.copy("cancelDay", "Cancel day"))
        .navigationBarTitleDisplayMode(.inline)
    }

    private func cancel() async {
        busy = true
        defer { busy = false }
        let text = reason.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let result = await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.dayCancel, CancelDayInput(date: date, reason: text.isEmpty ? nil : text)) }) else { return }
        if let message = result.message { toasts.success(message) }
        dismiss()
    }
}
