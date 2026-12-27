import AVFoundation
import SwiftUI
import VamoKit

struct ShareProfileScreen: View {
    let account: Account
    @Environment(SessionStore.self) private var session
    @Environment(Navigator.self) private var navigator
    @Environment(Toasts.self) private var toasts

    struct Data: Sendable {
        let details: AccountDetails
        let ownPlayer: Player?
        let settings: ProviderSettings?
        let visibility: ProfileVisibility?
        let qrUrl: String?
        let invites: [ShareTextInvite]
    }

    var body: some View {
        VStack(spacing: 0) {
            EditProfileBackHeader(title: "Share", back: { navigator.pop() })
            Loaded(load: { () async throws(APIError) in
                let family: [Player] = try await session.api.allPages(.listPlayers, NoInput())
                let details = try await session.api.run(.getAccount, NoInput())
                let isProvider = session.account?.isProvider ?? false
                let settings: ProviderSettings? = try await (isProvider ? session.api.run(.getCoachSettings, NoInput()) : nil)
                let visibility: ProfileVisibility? = try? await session.api.run(.getProfileVisibility, NoInput())
                let qr: AdultQRMine? = try? await session.api.run(.getMyQr, NoInput())
                let page: MePage? = try? await session.api.run(.getMePage, NoInput())
                let rowUrl = page?.groups.flatMap(\.rows).first { $0.key == "share" }?.share?.url
                let invites: [ShareTextInvite] = (try? await session.api.run(.listShareTextInvites, NoInput()))?.invites ?? []
                return Data(details: details, ownPlayer: family.first { $0.id == account.playerId }, settings: settings,
                            visibility: visibility, qrUrl: rowUrl ?? qr?.url(origin: session.api.baseURL)?.absoluteString, invites: invites)
            }, reloadsOnDataChange: false) { data, reload in
                ShareProfileContent(data: data, reload: reload)
            }
        }
        .toolbar(.hidden, for: .navigationBar)
    }
}

private struct ShareProfileContent: View {
    let data: ShareProfileScreen.Data
    let reload: @MainActor () async -> Void
    @Environment(SessionStore.self) private var session
    @Environment(Navigator.self) private var navigator
    @Environment(Toasts.self) private var toasts
    @State private var textSheet = false
    @State private var savePicture = false
    @State private var scanning = false
    @State private var resending: String?

    var body: some View {
        ScrollView {
            VStack(spacing: 16) {
                ShareProfileCard(data: data)
                    .accessibilityIdentifier("share.card")
                HStack(spacing: 0) {
                    ShareRoundButton(icon: "message", title: "Send by text", identifier: "share.text") { textSheet = true }
                    ShareRoundButton(icon: "link", title: "Copy link", identifier: "share.copy") { copyLink() }
                    ShareRoundButton(icon: "square.and.arrow.down", title: "Save picture", identifier: "share.save") { savePicture = true }
                    ShareRoundButton(icon: "qrcode.viewfinder", title: "Scan a code", identifier: "share.scan") { scanning = true }
                }
                if !data.invites.isEmpty {
                    VStack(alignment: .leading, spacing: 0) {
                        Text("Not joined yet (\(data.invites.count))")
                            .font(.subheadline.weight(.semibold)).foregroundStyle(EP.ink)
                            .padding(.horizontal, 16)
                            .padding(.bottom, 8)
                            .accessibilityIdentifier("share.pendingHeader")
                        EPGroupedCard {
                            ForEach(Array(data.invites.enumerated()), id: \.element.id) { index, invite in
                                if index > 0 { EPCardDivider() }
                                pendingRow(invite)
                            }
                        }
                    }
                }
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 16)
        }
        .background(Color(hex: 0xF5F6F6).ignoresSafeArea())
        .refreshable { await reload() }
        .sheet(isPresented: $textSheet) { TextInviteSheet(link: data.qrUrl) }
        .navigationDestination(isPresented: $savePicture) {
            ShareSavePictureScreen(data: data).sagePush()
        }
        .fullScreenCover(isPresented: $scanning) {
            QRScannerSheet(done: { scanning = false }, scanned: { code in
                scanning = false
                openScanned(code)
            })
        }
    }

    private func pendingRow(_ invite: ShareTextInvite) -> some View {
        let emailed = invite.phone == nil
        let destination = invite.phoneText ?? invite.phone ?? invite.email ?? ""
        return HStack(spacing: 8) {
            VStack(alignment: .leading, spacing: 2) {
                Text(invite.name ?? destination).font(.subheadline.weight(.medium)).foregroundStyle(EP.ink)
                if invite.needsSending {
                    Text(destination.isEmpty ? "Not sent yet" : "\(destination) · Not sent yet").font(.caption).foregroundStyle(SagePaint.secondaryText)
                } else {
                    Text(ShareProfileInvited.text(invite.sentAt)).font(.caption).foregroundStyle(SagePaint.secondaryText)
                }
            }
            Spacer(minLength: 8)
            if invite.needsSending {
                if !emailed {
                    Button { Task { await send(invite) } } label: {
                        Text("Send")
                            .font(.subheadline.weight(.semibold)).foregroundStyle(EP.green)
                            .frame(minWidth: 44, minHeight: 44)
                    }
                        .buttonStyle(.plain)
                        .disabled(resending == invite.id)
                        .accessibilityIdentifier("share.send.\(invite.id)")
                }
            } else {
                Button { Task { await resend(invite) } } label: {
                    Text("Resend")
                        .font(.subheadline.weight(.semibold)).foregroundStyle(EP.green)
                        .frame(minWidth: 44, minHeight: 44)
                }
                    .buttonStyle(.plain)
                    .disabled(resending == invite.id)
                    .accessibilityIdentifier("share.resend.\(invite.id)")
            }
            Button { Task { await remove(invite) } } label: {
                Text("Remove")
                    .font(.subheadline.weight(.semibold)).foregroundStyle(SagePaint.error)
                    .frame(minWidth: 44, minHeight: 44)
            }
                .buttonStyle(.plain)
                .accessibilityIdentifier("share.remove.\(invite.id)")
        }
        .padding(.vertical, 6)
        .accessibilityIdentifier("share.pending.\(invite.id)")
    }

    private func copyLink() {
        guard let url = data.qrUrl else { return }
        UIPasteboard.general.string = url
        toasts.success("Link copied.")
    }

    private func send(_ invite: ShareTextInvite) async {
        resending = invite.id
        defer { resending = nil }
        if await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.resendShareTextInvite, ShareTextInviteIdInput(inviteId: invite.id, requestId: UUID().uuidString.lowercased())) as ShareTextResent }) != nil {
            toasts.success("Invite sent.")
            await reload()
        }
    }

    private func resend(_ invite: ShareTextInvite) async {
        resending = invite.id
        defer { resending = nil }
        if await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.resendShareTextInvite, ShareTextInviteIdInput(inviteId: invite.id, requestId: UUID().uuidString.lowercased())) as ShareTextResent }) != nil {
            toasts.success("Invite sent again.")
            await reload()
        }
    }

    private func remove(_ invite: ShareTextInvite) async {
        if await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.removeShareTextInvite, ShareTextInviteIdInput(inviteId: invite.id)) as Ignored }) != nil {
            await reload()
        }
    }

    private func openScanned(_ code: String) {
        let link = AppLink.parse(code)
        switch link {
        case .qrConnect, .player, .provider:
            navigator.open(link, isProvider: session.account?.isProvider ?? false)
        default:
            toasts.warn("This isn’t a Vamoverse code.")
        }
    }
}

private enum ShareProfileInvited {
    static func text(_ sentAt: Date?) -> String {
        guard let sentAt else { return "Invited" }
        if Calendar.current.isDateInToday(sentAt) { return "Invited today" }
        return "Invited " + sentAt.formatted(.dateTime.month(.abbreviated).day())
    }
}

struct ShareProfileCard: View {
    let data: ShareProfileScreen.Data

    var body: some View {
        VStack(spacing: 0) {
            ZStack(alignment: .bottomLeading) {
                    UnevenRoundedRectangle(topLeadingRadius: 20, topTrailingRadius: 20)
                        .fill(LinearGradient(colors: [Color(hex: 0x24473B), Color(hex: 0x54786A)], startPoint: .top, endPoint: .bottom))
                        .frame(height: 104)
                        .accessibilityHidden(true)
                    Avatar(name: data.details.displayName, photoUrl: data.details.photoUrl, size: 72, fill: Color(hex: 0xF1F3F4))
                        .overlay(Circle().stroke(Color.white, lineWidth: 3))
                        .accessibilityHidden(true)
                        .offset(x: 16, y: 36)
                        .zIndex(1)
                }
                VStack(alignment: .leading, spacing: 6) {
                    Text(data.details.displayName)
                        .font(.system(size: 24, weight: .bold)).foregroundStyle(EP.ink)
                        .accessibilityIdentifier("share.name")
                    Text("@\(data.details.username)")
                        .font(.system(size: 15)).foregroundStyle(SagePaint.secondaryText)
                        .accessibilityIdentifier("share.username")
                    if !line.isEmpty {
                        Text(line)
                            .font(.system(size: 15)).foregroundStyle(SagePaint.secondaryText)
                            .accessibilityIdentifier("share.line")
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.top, 44)
                .padding(.horizontal, 16)
                Rectangle().fill(EP.hairline).frame(height: 1).padding(.vertical, 16).padding(.horizontal, 16).accessibilityHidden(true)
            HStack(spacing: 16) {
                if let url = data.qrUrl {
                    QRCodeView(text: url, label: "QR code for Share")
                        .frame(width: 140, height: 140)
                        .accessibilityIdentifier("share.qr")
                }
                VStack(alignment: .leading, spacing: 10) {
                    Text("Scan to follow me")
                        .font(.system(size: 17, weight: .semibold)).foregroundStyle(EP.ink)
                    VamoTileMark(size: 36)
                }
                Spacer(minLength: 0)
            }
            .padding(.horizontal, 16)
            .padding(.bottom, 20)
        }
        .frame(maxWidth: .infinity)
        .background(RoundedRectangle(cornerRadius: 20, style: .continuous).fill(Color.white))
    }

    private var line: String {
        var parts: [String] = []
        if let role = ShareProfileRole.label(settings: data.settings, ownPlayer: data.ownPlayer) { parts.append(role) }
        if shown(.rating), let player = data.ownPlayer, let rating = VamoFormat.levelShortSummary(ratings: player.ratings, tier: player.tier) { parts.append(rating) }
        if shown(.city), let city = data.details.city, !city.isEmpty { parts.append(city) }
        return parts.joined(separator: " · ")
    }

    private func shown(_ key: ProfileVisibilityKey) -> Bool {
        guard let visibility = data.visibility else { return key.defaultVisible }
        return visibility.isOn(key)
    }
}

private enum ShareProfileRole {
    static func label(settings: ProviderSettings?, ownPlayer: Player?) -> String? {
        if let settings {
            return settings.offersCoaching ? "Coach" : "Paid hitter"
        }
        return ownPlayer == nil ? nil : "Player"
    }
}

private struct ShareRoundButton: View {
    let icon: String
    let title: String
    let identifier: String
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            VStack(spacing: 6) {
                ZStack {
                    Circle().fill(Color.white).frame(width: 60, height: 60)
                    Image(systemName: icon).font(.system(size: 22)).foregroundStyle(EP.ink).accessibilityHidden(true)
                }
                Text(title).font(.system(size: 13)).foregroundStyle(EP.ink).lineLimit(2).multilineTextAlignment(.center)
            }
            .frame(maxWidth: .infinity, minHeight: 44)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier(identifier)
    }
}

private struct ShareSavePictureScreen: View {
    let data: ShareProfileScreen.Data
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @Environment(\.dismiss) private var dismiss
    @State private var saving = false

    var body: some View {
        VStack(spacing: 0) {
            EditProfileBackHeader(title: "Save picture", back: { dismiss() })
            ScrollView {
                VStack(spacing: 12) {
                    ShareProfileCard(data: data)
                    Text("Press and hold the picture to save it.")
                        .font(.footnote).foregroundStyle(SagePaint.secondaryText)
                        .accessibilityIdentifier("share.saveHint")
                    Button(saving ? "Saving…" : "Save") { Task { await save() } }
                        .buttonStyle(EPButtonStyle(role: .primary))
                        .disabled(saving)
                        .accessibilityIdentifier("share.saveNow")
                }
                .padding(16)
            }
        }
        .toolbar(.hidden, for: .navigationBar)
        .contextMenu {
            Button("Save to Photos") { Task { await save() } }
        }
    }

    @MainActor
    private func save() async {
        guard !saving else { return }
        saving = true
        defer { saving = false }
        let renderer = ImageRenderer(content: ShareProfileCard(data: data).frame(width: 360))
        renderer.scale = 3
        guard let image = renderer.uiImage else {
            toasts.warn("Couldn’t make the picture.")
            return
        }
        switch await PhotoSaver.save(image) {
        case .saved:
            toasts.success("Picture saved.")
        case .denied:
            toasts.warn("Photo saving is off. Allow it in Settings to keep the picture.")
        case .failed:
            toasts.warn("Couldn’t save the picture.")
        }
    }
}

struct QRScannerSheet: View {
    let done: () -> Void
    let scanned: (String) -> Void
    @State private var access: AVAuthorizationStatus = AVCaptureDevice.authorizationStatus(for: .video)

    var body: some View {
        NavigationStack {
            Group {
                switch access {
                case .authorized:
                    QRScannerView(scanned: scanned)
                        .ignoresSafeArea()
                case .notDetermined:
                    VStack(spacing: 12) {
                        ProgressView()
                        Button("Allow the camera") { request() }
                            .buttonStyle(EPProminent())
                            .frame(minHeight: 44)
                    }
                    .onAppear { request() }
                default:
                    VStack(spacing: 12) {
                        Text("Camera access is off.")
                            .font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                        Button("Use a sample code instead") { scanned("https://vamoverse.example/q/omar") }
                            .buttonStyle(.bordered)
                            .frame(minHeight: 44)
                            .accessibilityIdentifier("share.scan.sample")
                    }
                    .padding(24)
                }
            }
            .navigationTitle("Scan a code")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Close", action: done) }
            }
        }
    }

    private func request() {
        Task {
            _ = await AVCaptureDevice.requestAccess(for: .video)
            access = AVCaptureDevice.authorizationStatus(for: .video)
        }
    }
}

private struct QRScannerView: UIViewControllerRepresentable {
    let scanned: (String) -> Void

    func makeUIViewController(context: Context) -> QRScannerController {
        QRScannerController(scanned: scanned)
    }

    func updateUIViewController(_ controller: QRScannerController, context: Context) {}
}

private final class QRScannerController: UIViewController, @preconcurrency AVCaptureMetadataOutputObjectsDelegate {
    let scanned: (String) -> Void
    private var session: AVCaptureSession?
    private var done = false

    init(scanned: @escaping (String) -> Void) {
        self.scanned = scanned
        super.init(nibName: nil, bundle: nil)
    }

    required init?(coder: NSCoder) { nil }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .black
        let capture = AVCaptureSession()
        guard let device = AVCaptureDevice.default(for: .video),
              let input = try? AVCaptureDeviceInput(device: device),
              capture.canAddInput(input) else { return }
        capture.addInput(input)
        let output = AVCaptureMetadataOutput()
        guard capture.canAddOutput(output) else { return }
        capture.addOutput(output)
        output.setMetadataObjectsDelegate(self, queue: DispatchQueue.main)
        output.metadataObjectTypes = [.qr]
        let layer = AVCaptureVideoPreviewLayer(session: capture)
        layer.videoGravity = .resizeAspectFill
        layer.frame = view.bounds
        view.layer.addSublayer(layer)
        session = capture
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        (view.layer.sublayers?.first as? AVCaptureVideoPreviewLayer)?.frame = view.bounds
        Task.detached { [weak self] in await self?.start() }
    }

    override func viewWillDisappear(_ animated: Bool) {
        super.viewWillDisappear(animated)
        session?.stopRunning()
    }

    private func start() async {
        session?.startRunning()
    }

    func metadataOutput(_ output: AVCaptureMetadataOutput, didOutput metadataObjects: [AVMetadataObject], from connection: AVCaptureConnection) {
        guard !done, let code = metadataObjects.compactMap({ $0 as? AVMetadataMachineReadableCodeObject }).first?.stringValue else { return }
        done = true
        session?.stopRunning()
        scanned(code)
    }
}
