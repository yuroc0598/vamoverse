import CoreImage.CIFilterBuiltins
import Photos
import PhotosUI
import SwiftUI
import VamoKit

enum QRCode {
    static func image(_ text: String, pixels: CGFloat = 1024) -> UIImage? {
        let filter = CIFilter.qrCodeGenerator()
        filter.message = Data(text.utf8)
        var output: CIImage?
        for level in ["M", "L"] where output == nil {
            filter.correctionLevel = level
            output = filter.outputImage
        }
        guard let code = output else { return nil }
        let modules = code.extent.width + 8
        let scale = max(1, (pixels / modules).rounded(.down))
        let scaled = code.transformed(by: CGAffineTransform(scaleX: scale, y: scale))
        guard let cg = CIContext().createCGImage(scaled, from: scaled.extent) else { return nil }
        let side = modules * scale
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        format.opaque = true
        return UIGraphicsImageRenderer(size: CGSize(width: side, height: side), format: format).image { context in
            UIColor.white.setFill()
            context.fill(CGRect(x: 0, y: 0, width: side, height: side))
            context.cgContext.interpolationQuality = .none
            UIImage(cgImage: cg).draw(in: CGRect(x: 4 * scale, y: 4 * scale, width: scaled.extent.width, height: scaled.extent.height))
        }
    }
}

struct QRCodeView: View {
    let text: String
    var label = "QR code"
    var fallback = "This QR code can’t be shown."

    var body: some View {
        if let image = QRCode.image(text) {
            Image(uiImage: image).interpolation(.none).resizable().scaledToFit()
                .accessibilityLabel(label)
        } else {
            Text(fallback).font(.subheadline).foregroundStyle(SagePaint.secondaryText).multilineTextAlignment(.center)
        }
    }
}

enum PhotoSaver {
    enum Outcome { case saved, denied, failed }

    static func save(_ image: UIImage) async -> Outcome {
        let status = await PHPhotoLibrary.requestAuthorization(for: .addOnly)
        guard status == .authorized || status == .limited else { return .denied }
        do {
            try await PHPhotoLibrary.shared().performChanges { PHAssetChangeRequest.creationRequestForAsset(from: image) }
            return .saved
        } catch {
            return .failed
        }
    }
}

enum QRUpload {
    static func jpegBase64(_ data: Data, maxSide: CGFloat = 1200) -> String? {
        prepared(data, maxSide: maxSide).flatMap { $0.jpegData(compressionQuality: 0.8)?.base64EncodedString() }
    }

    static func pngBase64(_ data: Data, maxSide: CGFloat = 1200) -> (String, String)? {
        guard let image = prepared(data, maxSide: maxSide) else { return nil }
        if let png = image.pngData(), png.count * 4 / 3 < 3_500_000 { return (png.base64EncodedString(), "image/png") }
        guard let jpeg = image.jpegData(compressionQuality: 0.8) else { return nil }
        return (jpeg.base64EncodedString(), "image/jpeg")
    }

    static func uploadBase64(_ data: Data) -> (String, String)? {
        if let type = QrPayload.directType(of: data) { return (data.base64EncodedString(), type) }
        return pngBase64(data)
    }

    private static func prepared(_ data: Data, maxSide: CGFloat) -> UIImage? {
        guard let image = UIImage(data: data), image.size.width > 0, image.size.height > 0 else { return nil }
        let pixels = CGSize(width: image.size.width * image.scale, height: image.size.height * image.scale)
        let ratio = min(1, maxSide / max(pixels.width, pixels.height))
        let target = CGSize(width: (pixels.width * ratio).rounded(), height: (pixels.height * ratio).rounded())
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        format.opaque = true
        return UIGraphicsImageRenderer(size: target, format: format).image { _ in image.draw(in: CGRect(origin: .zero, size: target)) }
    }
}

struct PayOptionPicker: View {
    let options: [PayOption]
    @Binding var selection: String
    var showsFee = true
    var showsTiming = true

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            ForEach(options) { option in
                let on = option.method == selection
                Button { selection = option.method } label: {
                    HStack(alignment: .firstTextBaseline, spacing: 10) {
                        Image(systemName: on ? "checkmark.circle.fill" : "circle")
                            .foregroundStyle(on ? Color.accentColor : Color.secondary)
                            .accessibilityHidden(true)
                        VStack(alignment: .leading, spacing: 2) {
                            Text(PayWayCopy.label(option.method)).foregroundStyle(.primary)
                            let timing = PayOptionDetail.timing(showsTiming: showsTiming, timingText: option.timingText, cardTiming: option.cardTiming)
                            let detail = PayOptionDetail.line(showsFee: showsFee, timing: timing, feeText: PayText.fee(option.processingFeeCents))
                            if let detail, !detail.isEmpty { Text(detail).font(.caption).foregroundStyle(SagePaint.secondaryText) }
                        }
                        Spacer()
                    }
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityElement(children: .combine)
                .accessibilityAddTraits(on ? .isSelected : [])
                .accessibilityIdentifier("pay.option.\(option.method)")
            }
        }
    }
}

struct PayMethodsFields: View {
    let choices: [MethodChoice]
    @Binding var methods: [PayMethod]
    var cardTiming: Binding<String>?
    var atBookingLabel: String? = nil
    var afterSessionLabel: String? = nil

    var body: some View {
        Text("How players can pay").font(.subheadline.weight(.medium))
        ForEach(choices) { choice in
            let on = methods.contains(choice.value)
            VStack(alignment: .leading, spacing: 2) {
                Toggle(Labels.shared.payMethod(choice.value), isOn: Binding {
                    on
                } set: { value in
                    methods = VamoFormat.payMethodOrder.filter { $0 == choice.value ? value : methods.contains($0) }
                })
                .toggleStyle(VamoToggleStyle())
                .disabled(!choice.allowed && !on)
                .accessibilityIdentifier("methods.\(choice.value)")
                if !choice.allowed, let message = choice.message {
                    Text(message).font(.caption).foregroundStyle(SagePaint.secondaryText)
                }
            }
        }
        if methods.contains("card"), let cardTiming {
            Picker("Card is charged", selection: cardTiming) {
                ForEach(["at_booking", "after_session"], id: \.self) { Text($0 == "at_booking" ? atBookingLabel ?? Labels.shared.cardTiming($0) : afterSessionLabel ?? Labels.shared.cardTiming($0)).tag($0) }
            }
        }
    }
}

enum PayText {
    static func fee(_ cents: Int) -> String {
        cents > 0 ? Labels.shared.feeLine(cents) : Labels.shared.fee("noFee")
    }
}

struct PayByCardButton: View {
    let quote: PayByCard
    var id = "booking.payBalance"
    let pay: () -> Void

    var body: some View {
        VStack(spacing: 4) {
            Button(action: pay) { Text("Pay \(VamoFormat.money(quote.totalCents)) now").frame(maxWidth: .infinity) }
                .buttonStyle(EPProminent())
                .accessibilityIdentifier(id)
            if quote.processingFeeCents > 0 {
                Text("\(VamoFormat.money(quote.amountCents)) \(Labels.shared.feeLine(quote.processingFeeCents))")
                    .font(.caption).foregroundStyle(SagePaint.secondaryText)
                    .accessibilityIdentifier("\(id).fee")
            }
        }
    }
}

struct HowToPayCard: View {
    let how: HowToPay
    var othersBehindDisclosure = false
    var sentShownAbove = false
    var anotherWay: AnyView? = nil
    var inlineNotice: String? = nil
    var directPayEnabled = true
    var item: String? = nil
    let markSent: (PayMethod) async -> Void
    @Environment(\.openURL) private var openURL
    @Environment(Toasts.self) private var toasts
    @State private var showingVenmoQr = false
    @State private var choosingSentMethod = false
    @State private var pendingSentMethod: PayMethod?
    @State private var busy = false
    @State private var sentFrom = ClaimNoticeAnchor.primary
    @State private var othersExpanded = false

    private var amount: String { VamoFormat.money(how.amountCents) }
    private var coachFirst: String { how.payeeName.split(separator: " ").first.map(String.init) ?? how.payeeName }
    private var sentTitle: String {
        guard let method = pendingSentMethod else { return SentConfirmCopy.title }
        return SentConfirmCopy.question(amount: amount, coachFirst: coachFirst, methodLabel: moneyMethodLabel(method), item: item)
    }
    private var order: [PayMethod] {
        let all = [how.venmo != nil ? "venmo" : nil, how.zelle != nil ? "zelle" : nil, how.cash ? "cash" : nil].compactMap { $0 }
        guard let first = how.method, all.contains(first) else { return all }
        return [first] + all.filter { $0 != first }
    }
    private var sendable: [PayMethod] { order.filter { $0 != "cash" } }

    @ViewBuilder
    private func noticeLine(below id: String) -> some View {
        if let inlineNotice, ClaimNoticeAnchor.resolve(sentFrom: sentFrom, expanded: othersExpanded) == id {
            Text(inlineNotice)
                .font(.subheadline).foregroundStyle(SagePaint.secondaryText).frame(maxWidth: .infinity, alignment: .leading)
                .accessibilityIdentifier("howToPay.cardPending")
        }
    }

    private func sentButton(_ method: PayMethod, id: String) -> some View {
        Button { send(method, from: id) } label: { Text((method == how.method ? how.sentLabel : nil) ?? Labels.shared.pay("sentButton")).frame(maxWidth: .infinity) }
            .buttonStyle(.bordered)
            .controlSize(.large)
            .disabled(busy)
            .accessibilityIdentifier(id)
    }

    @ViewBuilder
    private func methodBlock(_ method: PayMethod) -> some View {
        switch method {
        case "venmo": if let venmo = how.venmo { venmoBlock(venmo) }
        case "zelle": if let zelle = how.zelle { zelleBlock(zelle) }
        default:
            Text(Labels.shared.pay("cashLine", ["coach": how.payeeName])).font(.subheadline).accessibilityIdentifier("howToPay.cash")
        }
    }

    private var showsIPaid: Bool { ClaimControls.cardShowsIPaid(canMarkSent: how.canMarkSent, hasVenmo: how.venmo != nil, hasZelle: how.zelle != nil) }

    private var nothingLeft: Bool { sentShownAbove && how.sent != nil && !how.payNow && !showsIPaid && anotherWay == nil }

    var body: some View {
        if !nothingLeft { card }
    }

    private var card: some View {
        Card {
            if how.payNow || how.sent == nil {
                Text(Labels.shared.pay("howToPay")).font(.headline)
            }
            if how.payNow {
                Text("\(amount) to \(how.payeeName)").font(.title3.bold()).accessibilityIdentifier("howToPay.amount")
            }
            if let sent = how.sent, !sentShownAbove {
                Text(VamoFormat.sentNote(sent, coach: how.payeeName))
                    .font(.subheadline).padding(10).frame(maxWidth: .infinity, alignment: .leading)
                    .background(SagePaint.successFill, in: RoundedRectangle(cornerRadius: 10))
                    .accessibilityIdentifier("howToPay.sentNote")
            } else if how.showNotReceived {
                Text(Labels.shared.pay("notReceived", ["coach": how.payeeName]))
                    .font(.subheadline).padding(10).frame(maxWidth: .infinity, alignment: .leading)
                    .background(SagePaint.warningFill, in: RoundedRectangle(cornerRadius: 10))
                    .accessibilityIdentifier("howToPay.notReceived")
            }
            let collapse = othersBehindDisclosure && how.method != nil && order.first == how.method && order.count > 1
            ForEach(how.payNow ? (collapse ? Array(order.prefix(1)) : order) : [], id: \.self) { method in
                Divider()
                methodBlock(method)
            }
            if how.payNow && collapse, directPayEnabled, let chosen = order.first {
                if how.canMarkSent && chosen != "cash" {
                    sentButton(chosen, id: ClaimNoticeAnchor.primary)
                    noticeLine(below: ClaimNoticeAnchor.primary)
                }
                Divider()
                DisclosureGroup(isExpanded: $othersExpanded) {
                    ForEach(order.dropFirst(), id: \.self) { method in
                        methodBlock(method).padding(.top, 8)
                        if how.canMarkSent && method != "cash" {
                            sentButton(method, id: "\(ClaimNoticeAnchor.optionPrefix)\(method)")
                            noticeLine(below: "\(ClaimNoticeAnchor.optionPrefix)\(method)")
                        }
                    }
                    if let anotherWay { anotherWay.padding(.top, 8) }
                } label: {
                    Text(Labels.shared.inviteCopy("payAnotherWay", fallback: "Pay another way")).frame(minHeight: 44)
                }
                noticeLine(below: ClaimNoticeAnchor.disclosure)
            } else if let anotherWay {
                anotherWay
            }
            if directPayEnabled, !(how.payNow && collapse) && showsIPaid {
                Divider()
                Button {
                    if sendable.count == 1 { send(sendable[0], from: ClaimNoticeAnchor.primary) } else { choosingSentMethod = true }
                } label: { Text((sendable.count == 1 ? how.sentLabel : nil) ?? Labels.shared.pay("sentButton")).frame(maxWidth: .infinity) }
                    .buttonStyle(.bordered)
                    .controlSize(.large)
                    .disabled(busy)
                    .accessibilityIdentifier("howToPay.sent")
                noticeLine(below: ClaimNoticeAnchor.primary)
            }
        }
        .sheet(isPresented: $showingVenmoQr) {
            if let qr = how.venmo?.qr { QRSheet(title: Labels.shared.pay("payWithVenmo"), qr: qr, label: VamoFormat.qrLabel(coach: how.payeeName, method: "venmo")) }
        }
        .overlay {
            if choosingSentMethod {
                EPConfirmCard.choices(
                    title: Labels.shared.pay("sentButton"),
                    message: nil,
                    actions: sendable.map { method in
                        EPConfirmAction(id: method, title: Labels.shared.payMethod(method), tone: .confirm) { send(method, from: ClaimNoticeAnchor.primary) }
                    },
                    cardId: "howToPay.sentMethod",
                    backId: "howToPay.sentMethod.back",
                    onBack: { choosingSentMethod = false }
                )
            }
        }
        .fullScreenCover(isPresented: Binding { pendingSentMethod != nil } set: { if !$0 { pendingSentMethod = nil } }) {
            if pendingSentMethod != nil {
                SentQuestionBox(title: sentTitle, message: SentConfirmCopy.message(amount: amount, coachName: how.payeeName),
                                options: [(id: "yes", label: SentConfirmCopy.confirm)], backTitle: SentConfirmCopy.back,
                                onPick: { _ in confirmSent() }, onBack: { pendingSentMethod = nil })
                .presentationBackground(.clear)
            }
        }
    }

    private func venmoBlock(_ venmo: HowToPay.Venmo) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Button {
                openURL(venmo.appUrl) { accepted in if !accepted { openURL(venmo.webUrl) } }
            } label: { Label(Labels.shared.pay("payWithVenmo"), systemImage: "arrow.up.forward.app").frame(maxWidth: .infinity) }
                .buttonStyle(EPProminent())
                .controlSize(.large)
                .accessibilityIdentifier("howToPay.venmo")
            Text("@\(venmo.handle)").font(.subheadline).foregroundStyle(SagePaint.secondaryText)
            if venmo.qr != nil {
                Button { showingVenmoQr = true } label: { Text(Labels.shared.pay("showQr")).tapTarget() }.buttonStyle(.plain).accessibilityIdentifier("howToPay.showQr")
            }
        }
    }

    private func zelleBlock(_ zelle: HowToPay.Zelle) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            Text(Labels.shared.pay("payWithZelle")).font(.subheadline.weight(.semibold))
            if let qr = zelle.qr {
                QRCodeView(text: qr, label: VamoFormat.qrLabel(coach: how.payeeName, method: "zelle"), fallback: "Use the Zelle details below.")
                    .frame(maxWidth: 260).frame(maxWidth: .infinity)
                    .accessibilityIdentifier("howToPay.zelleQr")
                SaveQRButton(qr: qr).frame(maxWidth: .infinity)
            }
            if let contact = zelle.contact { CopyRow(label: "Zelle", value: contact, id: "contact") }
            CopyRow(label: "Amount", value: how.amountText, display: amount, id: "amount")
            CopyRow(label: "Note", value: how.note, id: "note")
            Text(Labels.shared.pay("zelleHelp")).font(.caption).foregroundStyle(SagePaint.secondaryText)
        }
    }

    private func send(_ method: PayMethod, from id: String) {
        sentFrom = id
        choosingSentMethod = false
        pendingSentMethod = method
    }

    private func confirmSent() {
        guard let method = pendingSentMethod else { return }
        pendingSentMethod = nil
        busy = true
        Task {
            await markSent(method)
            busy = false
        }
    }
}

struct PayDestinationBlocks: View {
    let how: HowToPay
    let method: PayMethod
    let idPrefix: String
    @Environment(\.openURL) private var openURL
    @State private var showingVenmoQr = false

    var body: some View {
        if method == "venmo", let venmo = how.venmo {
            VStack(alignment: .leading, spacing: 8) {
                Text(ClassPayCopy.venmoExplainer(amountText: how.amountText, coachFirst: ClassPayCopy.coachFirst(how.payeeName))).font(.subheadline)
                Button {
                    openURL(venmo.appUrl) { accepted in if !accepted { openURL(venmo.webUrl) } }
                } label: { Label(Labels.shared.pay("payWithVenmo"), systemImage: "arrow.up.forward.app").frame(maxWidth: .infinity) }
                    .buttonStyle(EPProminent())
                    .controlSize(.large)
                    .accessibilityIdentifier("\(idPrefix).venmo")
                CopyRow(label: "Venmo", value: "@\(venmo.handle)", id: "venmo")
                CopyRow(label: "Amount", value: how.amountText, id: "amount")
                if !how.note.isEmpty {
                    CopyRow(label: "Note", value: how.note, id: "note")
                }
                if venmo.qr != nil {
                    Button { showingVenmoQr = true } label: { Text(Labels.shared.pay("showQr")).tapTarget() }.buttonStyle(.plain).accessibilityIdentifier("\(idPrefix).showQr")
                }
            }
            .sheet(isPresented: $showingVenmoQr) {
                if let qr = venmo.qr { QRSheet(title: Labels.shared.pay("payWithVenmo"), qr: qr, label: VamoFormat.qrLabel(coach: how.payeeName, method: "venmo")) }
            }
        } else if method == "zelle", let zelle = how.zelle {
            VStack(alignment: .leading, spacing: 10) {
                if let contact = zelle.contact {
                    Text(ClassPayCopy.zelleExplainer(amountText: how.amountText, contact: contact)).font(.subheadline)
                }
                Text(Labels.shared.pay("payWithZelle")).font(.subheadline.weight(.semibold))
                if let qr = zelle.qr {
                    QRCodeView(text: qr, label: VamoFormat.qrLabel(coach: how.payeeName, method: "zelle"), fallback: "Use the Zelle details below.")
                        .frame(maxWidth: 260).frame(maxWidth: .infinity)
                        .accessibilityIdentifier("\(idPrefix).zelleQr")
                    SaveQRButton(qr: qr).frame(maxWidth: .infinity)
                }
                if let contact = zelle.contact { CopyRow(label: "Zelle", value: contact, id: "contact") }
                CopyRow(label: "Amount", value: how.amountText, id: "amount")
                Text(Labels.shared.pay("zelleHelp")).font(.caption).foregroundStyle(SagePaint.secondaryText)
            }
        }
    }
}

struct RefundSentLine: View {
    let sent: RefundSent?
    let id: String

    var body: some View {
        if let sent {
            Text(sent.text).font(.caption).foregroundStyle(SagePaint.positive).accessibilityIdentifier("\(id).refundSent")
        }
    }
}

struct RefundNotes: View {
    let direct: RefundDirect?
    let sent: RefundSent?
    let id: String

    var body: some View {
        if let direct {
            Text(VamoFormat.askBack(direct)).font(.subheadline.weight(.medium)).foregroundStyle(SagePaint.attention).accessibilityIdentifier("\(id).askBack")
        }
        if let sent {
            Text(sent.text).font(.subheadline).foregroundStyle(SagePaint.positive).accessibilityIdentifier("\(id).refundSent")
        }
    }
}

struct SentClaimLine: View {
    let claim: SentClaim?
    let timeZone: String
    var id = "sentClaim"

    var body: some View {
        if let claim {
            Text(VamoFormat.sentClaim(claim, timeZone: timeZone))
                .font(.caption.weight(.medium)).foregroundStyle(SagePaint.link)
                .accessibilityIdentifier(id)
        }
    }
}

struct CopyRow: View {
    let label: String
    let value: String
    var display: String?
    let id: String
    @Environment(Toasts.self) private var toasts

    var body: some View {
        HStack(alignment: .firstTextBaseline) {
            VStack(alignment: .leading, spacing: 2) {
                Text(label).font(.caption).foregroundStyle(SagePaint.secondaryText)
                Text(display ?? value).font(.subheadline).textSelection(.enabled)
            }
            Spacer()
            Button(Labels.shared.pay("copy")) {
                UIPasteboard.general.string = value
                toasts.success(Labels.shared.pay("copied"))
            }
            .buttonStyle(.bordered)
            .accessibilityLabel("\(Labels.shared.pay("copy")) \(label.lowercased())")
            .accessibilityIdentifier("howToPay.copy.\(id)")
        }
    }
}

struct SaveQRButton: View {
    let qr: String
    @Environment(Toasts.self) private var toasts

    var body: some View {
        Button {
            guard let image = QRCode.image(qr) else {
                toasts.alert = "Couldn’t make the QR code. Use the Zelle details below."
                return
            }
            Task {
                switch await PhotoSaver.save(image) {
                case .saved: toasts.success("Saved to Photos")
                case .denied: toasts.alert = "To save the code, allow Vamoverse to add photos in Settings → Privacy & Security → Photos."
                case .failed: toasts.alert = "Couldn’t save the code. Try again."
                }
            }
        } label: { Label(Labels.shared.pay("saveQr"), systemImage: "square.and.arrow.down") }
            .buttonStyle(.bordered)
            .accessibilityIdentifier("howToPay.saveQr")
    }
}

struct QRSheet: View {
    let title: String
    let qr: String
    var label = "QR code"
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            VStack(spacing: 20) {
                QRCodeView(text: qr, label: label).frame(maxWidth: 320).padding()
                SaveQRButton(qr: qr)
                Spacer()
            }
            .padding()
            .sagePush()
            .navigationTitle(title)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } } }
        }
        .accessibilityIdentifier("howToPay.qrSheet")
    }
}

struct QuoteLines: View {
    let quote: OrderQuote?

    var body: some View {
        if let quote {
            VStack(alignment: .leading, spacing: 4) {
                ForEach(quote.lines, id: \.self) { line in
                    HStack {
                        Text(line.label)
                        Spacer()
                        Text(line.amountText)
                    }
                    .font(.subheadline)
                }
                if let fee = quote.feeText {
                    Text(fee).font(.caption).foregroundStyle(SagePaint.secondaryText).accessibilityIdentifier("quote.fee")
                }
                HStack {
                    Text(Labels.shared.payCopy("total", fallback: "Total"))
                    Spacer()
                    Text(quote.totalText).fontWeight(.semibold).accessibilityIdentifier("quote.total")
                }
                .font(.subheadline)
            }
            .accessibilityElement(children: .contain)
            .accessibilityIdentifier("quote")
        }
    }
}

struct PrepaidOptionRow: View {
    let left: Int
    let selected: Bool
    let choose: () -> Void

    var body: some View {
        Button(action: choose) {
            HStack(alignment: .firstTextBaseline, spacing: 10) {
                Image(systemName: selected ? "checkmark.circle.fill" : "circle")
                    .foregroundStyle(selected ? Color.accentColor : Color.secondary)
                    .accessibilityHidden(true)
                Text(PrepaidLesson.optionLabel(left: left)).foregroundStyle(.primary)
                Spacer()
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(selected ? .isSelected : [])
        .accessibilityIdentifier("pay.option.prepaid")
    }
}
