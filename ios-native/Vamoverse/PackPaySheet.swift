import SwiftUI
import VamoKit

struct PackPaySheet: View {
    let pack: CreditPackage
    let coachFirst: String
    let paid: @MainActor () async -> Void
    let checkout: @MainActor (URL) -> Void
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @Environment(\.dismiss) private var dismiss
    @Environment(\.openURL) private var openURL
    @State private var quote: PackageQuote?
    @State private var method: PayMethod?
    @State private var busy = false
    @State private var failed = false
    @State private var showingVenmoQr = false

    private var chosen: PayOption? { quote?.payOptions.first { $0.method == method } }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 12) {
                    if let quote {
                        Text("\(pack.name) with \(coachFirst)").font(.headline)
                            .accessibilityIdentifier("packs.pay.title")
                        Text(PackText.publicSummary(pack)).font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                        Text(VamoFormat.money(pack.priceCents)).font(.title3.bold())
                            .accessibilityIdentifier("packs.pay.amount")
                        Text("How to pay").font(.subheadline.weight(.semibold))
                        PayOptionPicker(options: quote.payOptions, selection: Binding { method ?? "" } set: { method = $0 })
                        methodBlock(quote: quote)
                        totalCard
                        Button(PackPay.confirmLabel(method: method, totalCents: chosen?.totalCents ?? pack.priceCents)) { Task { await pay() } }
                            .buttonStyle(.borderedProminent)
                            .disabled(busy || method == nil)
                            .frame(maxWidth: .infinity)
                            .accessibilityIdentifier("packs.pay.confirm")
                    } else if failed {
                        Text("Something went wrong").font(.headline)
                        Button("Retry") { Task { await load() } }
                            .buttonStyle(.borderedProminent)
                            .accessibilityIdentifier("packs.pay.retry")
                    } else {
                        ProgressView()
                            .frame(maxWidth: .infinity, minHeight: 200)
                    }
                }
                .padding()
            }
            .task { await load() }
        }
    }

    @ViewBuilder private func methodBlock(quote: PackageQuote) -> some View {
        if let payHow = quote.payHow, let method {
            switch method {
            case "venmo":
                if let handle = payHow.venmoHandle { venmoBlock(handle: handle, qr: payHow.venmoQr, amountCents: chosen?.priceCents ?? pack.priceCents) }
            case "zelle":
                if payHow.zelleContact != nil || payHow.zelleQr != nil {
                    zelleBlock(contact: payHow.zelleContact, qr: payHow.zelleQr, amountCents: chosen?.priceCents ?? pack.priceCents)
                }
            case "cash":
                Text(Labels.shared.pay("cashLine", ["coach": coachFirst])).font(.subheadline)
                    .accessibilityIdentifier("packs.pay.cash")
            default:
                EmptyView()
            }
        }
    }

    private func venmoLinks(handle: String, amountCents: Int) -> (URL, URL)? {
        let amount = String(format: "%.2f", Double(amountCents) / 100)
        var query = URLComponents()
        query.queryItems = [URLQueryItem(name: "amount", value: amount), URLQueryItem(name: "note", value: "Vamo · \(pack.name) with \(coachFirst)")]
        guard let tail = query.percentEncodedQuery else { return nil }
        let target = handle.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? handle
        guard let app = URL(string: "venmo://paycharge?txn=pay&recipients=\(target)&\(tail)"),
              let web = URL(string: "https://venmo.com/\(target)?txn=pay&\(tail)") else { return nil }
        return (app, web)
    }

    private func venmoBlock(handle: String, qr: String?, amountCents: Int) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            if let links = venmoLinks(handle: handle, amountCents: amountCents) {
                Button {
                    openURL(links.0) { accepted in if !accepted { openURL(links.1) } }
                } label: { Label(Labels.shared.pay("payWithVenmo"), systemImage: "arrow.up.forward.app").frame(maxWidth: .infinity) }
                    .buttonStyle(.borderedProminent)
                    .controlSize(.large)
                    .accessibilityIdentifier("packs.pay.venmo")
            }
            Text("@\(handle)").font(.subheadline).foregroundStyle(SagePaint.secondaryText)
            if qr != nil {
                Button { showingVenmoQr = true } label: { Text(Labels.shared.pay("showQr")).tapTarget() }.accessibilityIdentifier("packs.pay.showQr")
            }
        }
        .sheet(isPresented: $showingVenmoQr) {
            if let qr { QRSheet(title: Labels.shared.pay("payWithVenmo"), qr: qr, label: VamoFormat.qrLabel(coach: coachFirst, method: "venmo")) }
        }
    }

    private func zelleBlock(contact: String?, qr: String?, amountCents: Int) -> some View {
        let amount = VamoFormat.money(amountCents)
        return VStack(alignment: .leading, spacing: 10) {
            Text(Labels.shared.pay("payWithZelle")).font(.subheadline.weight(.semibold))
            if let qr {
                QRCodeView(text: qr, label: VamoFormat.qrLabel(coach: coachFirst, method: "zelle"), fallback: "Use the Zelle details below.")
                    .frame(maxWidth: 260).frame(maxWidth: .infinity)
                    .accessibilityIdentifier("packs.pay.zelleQr")
                SaveQRButton(qr: qr).frame(maxWidth: .infinity)
            }
            if let contact { CopyRow(label: "Zelle", value: contact, id: "contact") }
            CopyRow(label: "Amount", value: amount, id: "amount")
            Text(Labels.shared.pay("zelleHelp")).font(.caption).foregroundStyle(SagePaint.secondaryText)
        }
    }

    @ViewBuilder private var totalCard: some View {
        if let chosen, method == "card", chosen.processingFeeCents > 0 {
            VStack(alignment: .leading, spacing: 2) {
                Text("Card fee \(VamoFormat.money(chosen.processingFeeCents))").font(.caption).foregroundStyle(SagePaint.secondaryText)
                Text("Total \(VamoFormat.money(chosen.totalCents))").font(.subheadline.weight(.semibold))
            }
            .accessibilityIdentifier("packs.pay.total")
        } else if let chosen {
            Text("Total \(VamoFormat.money(chosen.totalCents))").font(.subheadline.weight(.semibold))
                .accessibilityIdentifier("packs.pay.total")
        }
    }

    private func load() async {
        failed = false
        do throws(APIError) {
            let fresh = try await session.api.run(.packagesQuote, PackageQuoteInput(packageId: pack.id))
            method = fresh.suggestedMethod ?? fresh.payOptions.first?.method
            quote = fresh
        } catch {
            session.handle(error)
            if quote == nil { failed = true }
        }
    }

    private func pay() async {
        guard let method, !busy else { return }
        busy = true
        defer { busy = false }
        do throws(APIError) {
            let result = try await session.api.run(.packagesBuy, PackageBuyInput(packageId: pack.id, method: method))
            if let url = result.checkoutUrl {
                dismiss()
                checkout(url)
            } else {
                toasts.success(PackPay.doneMessage(method: method, coachFirst: coachFirst, amountCents: chosen?.priceCents ?? pack.priceCents, serverMessage: result.message))
                await paid()
                dismiss()
            }
        } catch {
            session.handle(error)
            toasts.error(error)
        }
    }
}
