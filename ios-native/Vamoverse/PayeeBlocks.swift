import SwiftUI
import VamoKit

func payeeVenmoLinks(title: String, handle: String, amountCents: Int) -> (URL, URL)? {
    let amount = String(format: "%.2f", Double(amountCents) / 100)
    var query = URLComponents()
    query.queryItems = [URLQueryItem(name: "amount", value: amount), URLQueryItem(name: "note", value: "Vamo · \(title)")]
    guard let tail = query.percentEncodedQuery else { return nil }
    let target = handle.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? handle
    guard let app = URL(string: "venmo://paycharge?txn=pay&recipients=\(target)&\(tail)"),
          let web = URL(string: "https://venmo.com/\(target)?txn=pay&\(tail)") else { return nil }
    return (app, web)
}

struct VenmoPayBlock: View {
    let title: String
    let handle: String
    let qr: String?
    let amountCents: Int
    var idPrefix = "packs.pay"
    @Environment(\.openURL) private var openURL
    @State private var showingQr = false

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            if let links = payeeVenmoLinks(title: title, handle: handle, amountCents: amountCents) {
                Button {
                    openURL(links.0) { accepted in if !accepted { openURL(links.1) } }
                } label: { Label(Labels.shared.pay("payWithVenmo"), systemImage: "arrow.up.forward.app").frame(maxWidth: .infinity) }
                    .buttonStyle(EPProminent())
                    .controlSize(.large)
                    .accessibilityIdentifier("\(idPrefix).venmo")
            }
            Text("@\(handle)").font(.subheadline).foregroundStyle(SagePaint.secondaryText)
            if qr != nil {
                Button { showingQr = true } label: { Text(Labels.shared.pay("showQr")).tapTarget() }.buttonStyle(.plain).accessibilityIdentifier("\(idPrefix).showQr")
            }
        }
        .sheet(isPresented: $showingQr) {
            if let qr { QRSheet(title: Labels.shared.pay("payWithVenmo"), qr: qr, label: VamoFormat.qrLabel(coach: title, method: "venmo")) }
        }
    }
}

struct ZellePayBlock: View {
    let payeeFirst: String
    let contact: String?
    let qr: String?
    let amountCents: Int
    var idPrefix = "packs.pay"

    var body: some View {
        let amount = VamoFormat.money(amountCents)
        return VStack(alignment: .leading, spacing: 10) {
            Text(Labels.shared.pay("payWithZelle")).font(.subheadline.weight(.semibold))
            if let qr {
                QRCodeView(text: qr, label: VamoFormat.qrLabel(coach: payeeFirst, method: "zelle"), fallback: "Use the Zelle details below.")
                    .frame(maxWidth: 260).frame(maxWidth: .infinity)
                    .accessibilityIdentifier("\(idPrefix).zelleQr")
                SaveQRButton(qr: qr).frame(maxWidth: .infinity)
            }
            if let contact { CopyRow(label: "Zelle", value: contact, id: "contact") }
            CopyRow(label: "Amount", value: amount, id: "amount")
            Text(Labels.shared.pay("zelleHelp")).font(.caption).foregroundStyle(SagePaint.secondaryText)
        }
    }
}
