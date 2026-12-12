import SwiftUI
import VamoKit

struct CoachCancelDialog: View {
    let title: String
    let message: String
    let confirmLabel: String
    let confirm: () -> Void
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    Text(title).font(.headline).accessibilityIdentifier("cancel.title")
                    Text(message).font(.subheadline).foregroundStyle(SagePaint.secondaryText).accessibilityIdentifier("cancel.message")
                }
            }
            .safeAreaInset(edge: .bottom) {
                Button(role: .destructive) {
                    confirm()
                } label: { Text(confirmLabel).frame(maxWidth: .infinity) }
                    .buttonStyle(.borderedProminent)
                    .tint(SagePaint.destructive)
                    .controlSize(.large)
                    .accessibilityIdentifier("cancel.confirm")
                    .padding()
                    .background(.bar)
            }
            .sagePush()
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Back") { dismiss() } } }
            .navigationBarTitleDisplayMode(.inline)
        }
        .presentationDetents([.medium, .large])
    }
}
