import SwiftUI
import VamoKit

struct HowIGetPaidScreen: View {
    @Environment(SessionStore.self) private var session

    var body: some View {
        Loaded(load: { () async throws(APIError) in try await session.api.run(.payHowGet) }) { paid, _ in
            List {
                Section { ForEach(HowIGetPaid.rows(paid)) { HowIGetPaidRowView(row: $0) } }
            }
        }
        .navigationTitle("How I get paid")
        .navigationBarTitleDisplayMode(.inline)
    }
}

private struct HowIGetPaidRowView: View {
    let row: HowIGetPaidRow

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(row.title).fontWeight(.medium)
            Text(row.summary).font(.subheadline).foregroundStyle(.secondary)
            if let qr = row.qr {
                QRCodeView(text: qr, label: "\(row.title) QR code").frame(width: 108, height: 108)
            }
        }
        .frame(minHeight: 44, alignment: .leading)
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("getpaid.\(row.id)")
    }
}
