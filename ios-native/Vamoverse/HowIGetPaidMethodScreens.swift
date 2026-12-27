import PhotosUI
import SwiftUI
import VamoKit

struct HowIGetPaidRows: View {
    let paid: GetPaid
    let store: PaidSummaryStore
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @State private var editing: PayHowMethodEdit.Kind?
    @State private var cashOverride: Bool?
    @State private var savingCash = false

    var body: some View {
        let rows = HowIGetPaid.rows(paid)
        ScrollView {
            VStack(spacing: 0) {
                ForEach(rows) { row in
                    methodRow(row)
                    EPHairline()
                }
            }
            .padding(.horizontal, EmeraldPearl.Geometry.sheetPadding)
        }
        .refreshable { await store.refresh(session) }
        .navigationDestination(item: $editing) { PayMethodEditScreen(kind: $0, store: store) }
    }

    private func methodRow(_ row: HowIGetPaidRow) -> some View {
        HStack(alignment: .top, spacing: 12) {
            VStack(alignment: .leading, spacing: 4) {
                Text(HowIGetPaid.subtitleTitle(for: row.id)).font(.subheadline.weight(.semibold)).epText(.primary)
                Text(row.summary).font(.caption).epText(.secondary)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            trailing(row)
        }
        .padding(.vertical, 10)
        .frame(minHeight: EmeraldPearl.Geometry.rowHeight, alignment: .top)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("getpaid.\(row.id)")
    }

    @ViewBuilder
    private func trailing(_ row: HowIGetPaidRow) -> some View {
        switch row.id {
        case "venmo", "zelle":
            let kind: PayHowMethodEdit.Kind = row.id == "venmo" ? .venmo : .zelle
            Button { editing = kind } label: {
                Text(PayHowMethodEdit.editButton)
                    .font(.system(size: 16, weight: .semibold))
                    .foregroundStyle(EP.green)
                    .padding(.horizontal, 16)
                    .frame(height: 44)
            }
                .buttonStyle(.plain)
                .frame(minHeight: 44)
                .background(RoundedRectangle(cornerRadius: EmeraldPearl.Geometry.buttonRadius, style: .continuous).fill(EP.white))
                .overlay(RoundedRectangle(cornerRadius: EmeraldPearl.Geometry.buttonRadius, style: .continuous).strokeBorder(EP.green, lineWidth: EmeraldPearl.Geometry.buttonBorder))
                .accessibilityLabel("Edit \(HowIGetPaid.subtitleTitle(for: row.id))")
                .accessibilityIdentifier("getpaid.\(row.id).edit")
        case "card":
            NavigationLink(value: AppLink.payouts(returned: false)) {
                Text(PayHowMethodEdit.editButton)
                    .font(.system(size: 16, weight: .semibold))
                    .foregroundStyle(EP.green)
                    .padding(.horizontal, 16)
                    .frame(height: 44)
            }
                .buttonStyle(.plain)
                .frame(minHeight: 44)
                .background(RoundedRectangle(cornerRadius: EmeraldPearl.Geometry.buttonRadius, style: .continuous).fill(EP.white))
                .overlay(RoundedRectangle(cornerRadius: EmeraldPearl.Geometry.buttonRadius, style: .continuous).strokeBorder(EP.green, lineWidth: EmeraldPearl.Geometry.buttonBorder))
                .accessibilityLabel("Edit Card")
                .accessibilityIdentifier("getpaid.card.edit")
        case "cash":
            Toggle("Cash", isOn: Binding(get: { cashOverride ?? row.on }, set: { setCash($0) }))
                .toggleStyle(VamoToggleStyle(showLabel: false))
                .labelsHidden()
                .tint(EP.green)
                .disabled(savingCash)
                .accessibilityIdentifier("getpaid.cash.toggle")
        default:
            EmptyView()
        }
    }

    private func setCash(_ on: Bool) {
        guard !savingCash else { return }
        savingCash = true
        cashOverride = on
        Task {
            _ = await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.updatePayMethods, PayHowMethodInput(.cash(on))) })
            await store.refresh(session)
            cashOverride = nil
            savingCash = false
        }
    }
}

struct PayMethodEditScreen: View {
    @Environment(\.dismiss) private var dismiss
    let kind: PayHowMethodEdit.Kind
    let store: PaidSummaryStore
    @Environment(SessionStore.self) private var session

    var body: some View {
        EPPageScreen(title: nil, header: {
            EPPageHeader(title: PayHowMethodEdit.title(kind), back: { dismiss() })
        }) {
            Loaded(load: { () async throws(APIError) in try await session.api.run(.getPayMethods, NoInput()) }) { paid, _ in
                PayMethodEditForm(kind: kind, payHow: paid.payHow, store: store)
            }
        }
    }
}

private struct PayMethodEditForm: View {
    let kind: PayHowMethodEdit.Kind
    let store: PaidSummaryStore
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @Environment(\.dismiss) private var dismiss
    @State private var payHow: PayHow
    @State private var text: String
    @FocusState private var handleFocused: Bool
    @State private var saving = false
    @State private var uploading = false
    @State private var picked: PhotosPickerItem?

    init(kind: PayHowMethodEdit.Kind, payHow: PayHow, store: PaidSummaryStore) {
        self.kind = kind
        self.store = store
        _payHow = State(initialValue: payHow)
        _text = State(initialValue: PayHowMethodEdit.initialText(kind, payHow: payHow))
    }

    private var qr: String? {
        let value = kind == .venmo ? payHow.venmoQr : payHow.zelleQr
        return value.flatMap { $0.isEmpty ? nil : $0 }
    }

    private var identifier: String { kind == .venmo ? "payHow.venmoHandle" : "payHow.zelleContact" }

    private var checkTarget: String? {
        switch kind {
        case .venmo:
            let handle = PayHowMethodEdit.normalizedHandle(text) ?? payHow.venmoHandle
            return handle.map { "@\($0)" }
        case .zelle:
            return PayHowMethodEdit.normalizedContact(text) ?? payHow.zelleContact
        }
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 12) {
                Text(PayHowMethodEdit.fieldLabel(kind)).font(.caption).epText(.primary)
                EPFieldBox(focused: handleFocused) {
                    TextField("", text: $text, prompt: Text(PayHowMethodEdit.fieldLabel(kind)))
                        .focused($handleFocused)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                        .keyboardType(kind == .zelle ? .emailAddress : .default)
                        .accessibilityLabel(PayHowMethodEdit.fieldLabel(kind))
                        .accessibilityIdentifier(identifier)
                }
                if let qr {
                    QRCodeView(text: qr, label: "\(kind.rawValue.capitalized) QR code").frame(width: 110, height: 110).accessibilityIdentifier("payHow.\(kind.rawValue).qr")
                }
                PhotosPicker(selection: $picked, matching: .images) {
                    Label(uploading ? "…" : (qr == nil ? PayHowMethodEdit.uploadQR : PayHowMethodEdit.replaceQR), systemImage: "qrcode")
                        .frame(maxWidth: .infinity)
                }
                .buttonStyle(EPButtonStyle(role: .outlined))
                .disabled(uploading)
                .accessibilityIdentifier("payHow.\(kind.rawValue).pick")
                if qr != nil {
                    Button(PayHowMethodEdit.removeQR) { Task { await remove() } }
                        .buttonStyle(EPButtonStyle(role: .outlined))
                        .accessibilityIdentifier("payHow.\(kind.rawValue).remove")
                }
                if qr != nil, let target = checkTarget {
                    Text("Check that this code opens \(target).").font(.caption).epText(.secondary)
                        .accessibilityIdentifier("payHow.\(kind.rawValue).check")
                }
                Button(PayHowMethodEdit.save) { Task { await save() } }
                    .buttonStyle(EPButtonStyle(role: .primary, minHeight: 44))
                    .disabled(!PayHowMethodEdit.changed(kind, text: text, payHow: payHow) || saving)
                    .accessibilityIdentifier("payHow.save")
            }
            .padding(.horizontal, EmeraldPearl.Geometry.sheetPadding)
            .padding(.vertical, 12)
        }
        .onChange(of: picked) { _, item in
            guard let item else { return }
            picked = nil
            Task { await upload(item) }
        }
    }

    private func save() async {
        saving = true
        defer { saving = false }
        let input = PayHowMethodInput(PayHowMethodEdit.change(kind, text: text))
        if let updated = await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.updatePayMethods, input) }) {
            payHow = updated
            await store.refresh(session)
            toasts.success(PayHowMethodEdit.saved)
            dismiss()
        }
    }

    private func upload(_ item: PhotosPickerItem) async {
        uploading = true
        defer { uploading = false }
        guard let data = try? await item.loadTransferable(type: Data.self), let base64 = QRUpload.jpegBase64(data) else {
            toasts.alert = "Couldn’t read that image. Try another one."
            return
        }
        let up = QRUpload.uploadBase64(data)
        let input = UploadQrInput(kind: kind.rawValue, contentType: up?.1 ?? "image/jpeg", data: up?.0 ?? base64)
        if let updated = await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.setPayQr, input) }) {
            payHow = updated
            await store.refresh(session)
            toasts.success(Labels.shared.payHow("qrSaved"))
        }
    }

    private func remove() async {
        let input = QrKindInput(kind: kind.rawValue)
        if let updated = await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.removePayQr, input) }) {
            payHow = updated
            await store.refresh(session)
        }
    }
}
