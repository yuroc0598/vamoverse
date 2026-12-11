import SwiftUI
import VamoKit

struct CancelDayScreen: View {
    let date: String
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @Environment(\.dismiss) private var dismiss
    @State private var busy = false

    var body: some View {
        Loaded(load: { () async throws(APIError) in try await session.api.run(.dayCancelPreview, DayInput(date: date)) }, reloadsOnDataChange: false) { preview, _ in
            let copy = SessionCancelCopy.make(SessionCancelCopy.dayInput(preview))
            Form {
                Section {
                    Text(copy.body).font(.subheadline).accessibilityIdentifier("cancelDay.text")
                } header: { SageCopy {
                    Text(copy.title).textCase(nil)
                } }
                Section {
                    Button(role: .destructive) { Task { await cancel() } } label: {
                        Text(copy.confirm).foregroundStyle(SagePaint.destructive).frame(maxWidth: .infinity, minHeight: 44)
                    }
                    .disabled(busy || preview.lessons + preview.campDays == 0)
                    .accessibilityIdentifier("cancelDay.confirm")
                    Button { dismiss() } label: { Text("Back").frame(maxWidth: .infinity, minHeight: 44) }
                        .accessibilityIdentifier("cancelDay.back")
                }
            }
            .navigationTitle(copy.title)
            .navigationBarTitleDisplayMode(.inline)
        }
    }

    private func cancel() async {
        busy = true
        defer { busy = false }
        guard let result = await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.dayCancel, CancelDayInput(date: date, reason: nil)) }) else { return }
        if let message = result.message { toasts.success(message) }
        dismiss()
    }
}
