import PhotosUI
import SwiftUI
import VamoKit

struct GettingPaidScreen: View {
    @Environment(Navigator.self) private var navigator

    var body: some View {
        EPPageScreen(title: nil, header: {
            EPPageHeader(title: Labels.shared.payHow("title"), back: { navigator.pop() })
        }) {
            GettingPaidList()
        }
    }
}

struct GettingPaidList: View {
    @Environment(SessionStore.self) private var session

    var body: some View {
        Loaded(load: { () async throws(APIError) in try await session.api.run(.getCoachSettings, NoInput()) }) { settings, reload in
            GettingPaidForm(payHow: settings.payHow, chargesEnabled: settings.chargesEnabled) {
                Section {
                    NavigationLink(value: AppLink.payouts(returned: false)) { Label(Features.proPlan ? "Card payments and plan" : "Card payments", systemImage: "creditcard") }
                }
            }
        }
    }
}

private struct GettingPaidForm<Extra: View>: View {
    let chargesEnabled: Bool
    let extra: () -> Extra
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @State private var payHow: PayHow
    @State private var venmoHandle: String
    @State private var zelleContact: String
    @State private var saving = false
    @State private var uploading: String?

    init(payHow: PayHow, chargesEnabled: Bool, @ViewBuilder extra: @escaping () -> Extra) {
        self.chargesEnabled = chargesEnabled
        self.extra = extra
        _payHow = State(initialValue: payHow)
        _venmoHandle = State(initialValue: payHow.venmoHandle.map { "@\($0)" } ?? "")
        _zelleContact = State(initialValue: payHow.zelleContact ?? "")
    }

    private var changed: Bool {
        handle(venmoHandle) != payHow.venmoHandle || trimmed(zelleContact) != payHow.zelleContact
    }

    var body: some View {
        Form {
            extra()
            Section {
                Text(Labels.shared.payHow("intro")).font(.subheadline).foregroundStyle(SagePaint.secondaryText)
            }
            Section(header: SageHeader(Labels.shared.payHow("venmoTitle"))) {
                FormField(Labels.shared.payHow("venmoHandleLabel"), text: $venmoHandle, prompt: Labels.shared.payHow("venmoHandlePlaceholder"),
                          capitalization: .none, autocorrect: false, identifier: "payHow.venmoHandle")
                QRRow(kind: "venmo", title: Labels.shared.payHow("venmoQrLabel"), help: Labels.shared.payHow("venmoQrHelp"), qr: payHow.venmoQr,
                      uploading: uploading == "venmo", upload: { await upload("venmo", $0) }, remove: { await remove("venmo") })
            }
            Section(header: SageHeader(Labels.shared.payHow("zelleTitle"))) {
                QRRow(kind: "zelle", title: Labels.shared.payHow("zelleQrLabel"), help: Labels.shared.payHow("zelleQrHelp"), qr: payHow.zelleQr,
                      uploading: uploading == "zelle", upload: { await upload("zelle", $0) }, remove: { await remove("zelle") })
                FormField(Labels.shared.payHow("zelleContactLabel"), text: $zelleContact, keyboard: .emailAddress,
                          capitalization: .none, autocorrect: false, identifier: "payHow.zelleContact")
            }
            Section {
                Button(saving ? "…" : Labels.shared.payHow("save")) { Task { await save() } }
                    .disabled(!changed || saving)
                    .accessibilityIdentifier("payHow.save")
            }
            Section(header: SageHeader(Labels.shared.payHow("cardTitle"))) {
                if chargesEnabled {
                    Text(Labels.shared.payHow("cardConnected")).font(.subheadline)
                } else {
                    NavigationLink(value: AppLink.payouts(returned: false)) { Text(Labels.shared.payHow("cardNotConnected")).font(.subheadline) }
                }
                Text(Labels.shared.payHow("cashNote")).font(.subheadline).foregroundStyle(SagePaint.secondaryText)
            }
        }
    }

    private func trimmed(_ text: String) -> String? {
        let t = text.trimmingCharacters(in: .whitespacesAndNewlines)
        return t.isEmpty ? nil : t
    }

    private func handle(_ text: String) -> String? {
        trimmed(text).map { $0.hasPrefix("@") ? String($0.dropFirst()) : $0 }.flatMap { $0.isEmpty ? nil : $0 }
    }

    private func save() async {
        saving = true
        defer { saving = false }
        let input = PayHowUpdateInput(venmoHandle: trimmed(venmoHandle), zelleContact: trimmed(zelleContact))
        if let updated = await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.updatePayMethods, input) }) {
            payHow = updated
            venmoHandle = updated.venmoHandle.map { "@\($0)" } ?? ""
            zelleContact = updated.zelleContact ?? ""
            toasts.success(Labels.shared.payHow("saved"))
        }
    }

    private func upload(_ kind: String, _ item: PhotosPickerItem) async {
        uploading = kind
        defer { uploading = nil }
        guard let data = try? await item.loadTransferable(type: Data.self), let base64 = QRUpload.jpegBase64(data) else {
            toasts.alert = "Couldn’t read that image. Try another one."
            return
        }
        let up = QRUpload.uploadBase64(data)
        let input = UploadQrInput(kind: kind, contentType: up?.1 ?? "image/jpeg", data: up?.0 ?? base64)
        if let updated = await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.setPayQr, input) }) {
            payHow = updated
            toasts.success(Labels.shared.payHow("qrSaved"))
        }
    }

    private func remove(_ kind: String) async {
        if let updated = await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.removePayQr, QrKindInput(kind: kind)) }) {
            payHow = updated
        }
    }
}

private struct QRRow: View {
    let kind: String
    let title: String
    let help: String
    let qr: String?
    let uploading: Bool
    let upload: (PhotosPickerItem) async -> Void
    let remove: () async -> Void
    @State private var picked: PhotosPickerItem?

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text(title).font(.subheadline.weight(.medium))
            Text(help).font(.caption).foregroundStyle(SagePaint.secondaryText)
            if let qr {
                QRCodeView(text: qr, label: title).frame(width: 140, height: 140).accessibilityIdentifier("payHow.\(kind).qr")
            }
            HStack {
                PhotosPicker(selection: $picked, matching: .images) {
                    Text(uploading ? "…" : Labels.shared.payHow(qr == nil ? "uploadQr" : "replaceQr")).frame(minHeight: 44)
                }
                .disabled(uploading)
                .accessibilityIdentifier("payHow.\(kind).pick")
                if qr != nil {
                    Spacer()
                    Button(role: .destructive) { Task { await remove() } } label: { Text(Labels.shared.payHow("removeQr")).foregroundStyle(SagePaint.destructive).frame(minHeight: 44) }
                        .accessibilityIdentifier("payHow.\(kind).remove")
                }
            }
            .buttonStyle(.borderless)
        }
        .onChange(of: picked) { _, item in
            guard let item else { return }
            picked = nil
            Task { await upload(item) }
        }
    }
}
