import SwiftUI
import VamoKit

struct ShareQRScreen: View {
    let url: String
    let title: String

    var body: some View {
        List {
            Section {
                VStack(spacing: 14) {
                    QRCodeView(text: url, label: "QR code for \(title)").frame(width: 200, height: 200)
                    Text(url).font(.footnote).foregroundStyle(SagePaint.secondaryText).multilineTextAlignment(.center).textSelection(.enabled)
                        .accessibilityLabel("Share link")
                }
                .frame(maxWidth: .infinity)
                .padding(.vertical, 8)
            }
        }
        .navigationTitle(title)
        .navigationBarTitleDisplayMode(.inline)
    }
}
