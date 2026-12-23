import SwiftUI
import UIKit
import VamoKit

private let unavailableQR = "This link isn’t available."

private struct QRViewer: Equatable, Sendable {
    let userId: String
    let generation: Int
}

@MainActor
private func qrViewer(_ session: SessionStore) -> QRViewer? {
    guard let account = session.account, session.confirmedGeneration == session.signInGeneration,
          account.onboarded, (account.next ?? "done") == "done", !session.choosingPassword,
          !account.mustSetLevel, !account.mustVerifyPhone else { return nil }
    return QRViewer(userId: account.userId, generation: session.signInGeneration)
}

struct AdultQRShareScreen: View {
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @Environment(\.scenePhase) private var scenePhase
    @State private var shown: (viewer: QRViewer, url: URL?)?
    @State private var textInvite = false

    private var viewer: QRViewer? {
        guard scenePhase == .active, let account = session.account, account.adultConfirmed, !account.isProvider else { return nil }
        return qrViewer(session)
    }

    var body: some View {
        List {
            if let viewer, let shown, shown.viewer == viewer {
                if let url = shown.url {
                    Section {
                        VStack(spacing: 14) {
                            QRCodeView(text: url.absoluteString, label: "QR code to connect with me").frame(width: 200, height: 200)
                            Text(url.absoluteString).font(.footnote).foregroundStyle(SagePaint.secondaryText).multilineTextAlignment(.center)
                                .textSelection(.enabled).accessibilityLabel("Connect link")
                        }
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 8)
                    }
                    Section {
                        Button("Copy link") {
                            UIPasteboard.general.setItems([["public.utf8-plain-text": url.absoluteString]], options: [.localOnly: true])
                            toasts.success("Link copied.")
                        }
                        .frame(minHeight: 44)
                        Button("Text invite") { textInvite = true }
                            .frame(minHeight: 44)
                            .accessibilityIdentifier("share.textInvite")
                    }
                } else {
                    Text(unavailableQR)
                }
            } else {
                ProgressView()
            }
        }
        .sheet(isPresented: $textInvite) { TextInviteSheet() }
        .navigationTitle("Share my QR")
        .navigationBarTitleDisplayMode(.inline)
        .task(id: viewer) { await load() }
        .onChange(of: scenePhase) { _, phase in if phase != .active { shown = nil } }
        .onDisappear { shown = nil }
    }

    @MainActor
    private func load() async {
        shown = nil
        guard let viewer else { return }
        do {
            let result: AdultQRMine = try await session.api.runPrivate(.getMyQr, NoInput(), stillCurrent: { [session] in await qrViewer(session) == viewer })
            guard !Task.isCancelled, self.viewer == viewer else { return }
            shown = (viewer, result.url(origin: session.api.baseURL))
        } catch {
            guard !Task.isCancelled, self.viewer == viewer else { return }
            shown = (viewer, nil)
            session.handle(error)
        }
    }
}

struct AdultQRConnectScreen: View {
    let code: AdultQRCode?
    let signedIn: Bool
    @Environment(SessionStore.self) private var session
    @Environment(Navigator.self) private var navigator
    @Environment(\.visitorSignUp) private var visitorSignUp
    @Environment(\.scenePhase) private var scenePhase
    @State private var shown: (viewer: QRViewer, content: AdultQRResolve)?
    @State private var write: UUID?
    @State private var writeTask: Task<Void, Never>?
    @State private var presented = false

    private var viewer: QRViewer? { scenePhase == .active && signedIn ? qrViewer(session) : nil }
    private var adult: AdultQRPerson? {
        guard let viewer, let shown, shown.viewer == viewer, case .adult(let adult) = shown.content else { return nil }
        return adult
    }

    var body: some View {
        List {
            if let code, !signedIn {
                Button("Sign in") { visitorSignUp?.start(Resume(link: .qrConnect(code: code))) }
                    .buttonStyle(.borderedProminent)
                    .frame(minHeight: 44)
            } else if code == nil || unavailable {
                Text(unavailableQR)
            } else if let adult, let viewer {
                Section {
                    HStack(spacing: 12) {
                        AdultQRPortrait(adult: adult, viewer: viewer)
                        Text(adult.name).font(.headline)
                    }
                    .frame(minHeight: 48)
                    switch adult.state {
                    case .none:
                        Button("Connect") { connect() }.buttonStyle(.borderedProminent).frame(minHeight: 44).disabled(write != nil)
                    case .sent:
                        Text("Request sent.")
                    case .received:
                        Button("Requests") { navigator.openRequestsFromQR(isProvider: session.account?.isProvider ?? false) }
                            .frame(minHeight: 44)
                    case .connected:
                        Text("We’re already connected.")
                    }
                } header: { SageCopy {
                    Text("Connect with \(adult.name)").font(.title2.bold()).textCase(nil).foregroundStyle(.primary)
                        .accessibilityAddTraits(.isHeader)
                } }
            } else {
                ProgressView()
            }
        }
        .navigationTitle("Connect")
        .navigationBarTitleDisplayMode(.inline)
        .onAppear { presented = true }
        .task(id: viewer) { await resolve() }
        .onChange(of: scenePhase) { _, phase in if phase != .active { clear() } }
        .onDisappear { presented = false; clear() }
    }

    private var unavailable: Bool {
        guard let viewer, let shown, shown.viewer == viewer, case .unavailable = shown.content else { return false }
        return true
    }

    private func clear() {
        shown = nil
        writeTask?.cancel()
        writeTask = nil
        write = nil
    }

    @MainActor
    private func resolve() async {
        clear()
        guard let viewer, let code else { return }
        do {
            let result: AdultQRResolve = try await session.api.runPrivate(.resolveQr, code, stillCurrent: { [session] in await qrViewer(session) == viewer })
            guard !Task.isCancelled, presented, self.viewer == viewer else { return }
            shown = (viewer, result)
        } catch {
            guard !Task.isCancelled, presented, self.viewer == viewer else { return }
            fail(error, viewer: viewer, code: code)
        }
    }

    @MainActor
    private func connect() {
        guard presented, let code, let viewer, var adult, adult.state == .none, write == nil else { return }
        let ticket = UUID()
        write = ticket
        writeTask = Task {
            do throws(APIError) {
                let result: AdultQRConnect = try await session.api.runPrivate(.connectByQr, code, stillCurrent: { [session] in await qrViewer(session) == viewer })
                guard presented, self.viewer == viewer, write == ticket else { return }
                write = nil
                writeTask = nil
                guard let state = result.state else { shown = (viewer, .unavailable); return }
                adult.state = state
                shown = (viewer, .adult(adult))
            } catch {
                guard presented, self.viewer == viewer, write == ticket else { return }
                write = nil
                writeTask = nil
                fail(error, viewer: viewer, code: code)
            }
        }
    }

    @MainActor
    private func fail(_ error: APIError, viewer: QRViewer, code: AdultQRCode) {
        shown = (viewer, .unavailable)
        if error.isUnauthorized {
            navigator.resume = nil
            session.handle(error)
            navigator.pending = .qrConnect(code: code)
        }
    }
}

private struct AdultQRPortrait: View {
    let adult: AdultQRPerson
    let viewer: QRViewer
    @Environment(SessionStore.self) private var session
    @State private var image: UIImage?

    var body: some View {
        Group {
            if let image {
                Image(uiImage: image).resizable().scaledToFill()
            } else {
                let initials = adult.name.split(separator: " ").prefix(2).compactMap(\.first).map(String.init).joined().uppercased()
                Text(initials).font(.headline).foregroundStyle(Color.accentColor)
                    .frame(maxWidth: .infinity, maxHeight: .infinity).background(Color.accentColor.opacity(0.15))
            }
        }
        .frame(width: 48, height: 48)
        .clipShape(Circle())
        .accessibilityHidden(true)
        .task(id: adult.photoUrl) {
            image = nil
            guard let path = adult.photoUrl else { return }
            let data = await session.api.privateQRPhoto(path) { [session, viewer] in await qrViewer(session) == viewer }
            guard !Task.isCancelled, qrViewer(session) == viewer, let data else { return }
            image = UIImage(data: data)
        }
    }
}
