import SwiftUI
import VamoKit

@main
struct VamoverseApp: App {
    @UIApplicationDelegateAdaptor(AppDelegate.self) private var appDelegate
    @State private var session = SessionStore()
    @State private var toasts = Toasts()
    @State private var navigator = Navigator()
    @State private var push = PushCenter()

    var body: some Scene {
        WindowGroup {
            RootView()
                .environment(session)
                .environment(toasts)
                .environment(navigator)
                .environment(push)
                .toastOverlay(toasts)
                .onAppear {
                    appDelegate.session = session
                    appDelegate.navigator = navigator
                    if let link = AppConfig.openLinkOnLaunch { navigator.pending = AppLink.parse(link) }
                }
                .tint(.accentColor)
        }
    }
}

struct RootView: View {
    @Environment(SessionStore.self) private var session
    @Environment(Navigator.self) private var navigator
    @Environment(PushCenter.self) private var push
    @Environment(Toasts.self) private var toasts
    @Environment(\.scenePhase) private var scenePhase

    var body: some View {
        Group {
            switch session.phase {
            case .loading:
                ProgressView().controlSize(.large)
            case .signedOut:
                SignInView()
            case .unavailable(let error):
                ContentUnavailableView {
                    if error.code == "network" {
                        Label("Can’t reach Vamoverse", systemImage: "wifi.exclamationmark")
                    } else {
                        Label("Something went wrong", systemImage: "exclamationmark.triangle")
                    }
                } description: {
                    Text(error.message)
                } actions: {
                    Button("Try again") { Task { await session.start() } }.buttonStyle(.borderedProminent)
                }
            case .signedIn(let account) where account.mustVerifyPhone:
                PhoneGateScreen(account: account)
            case .signedIn(let account) where !account.onboarded:
                OnboardingScreen(account: account)
            case .signedIn(let account) where account.askTexts == true:
                TextsQuestionScreen()
            case .signedIn(let account) where account.mustSetLevel:
                LevelGateScreen(account: account)
            case .signedIn(let account):
                MainTabs(account: account)
            }
        }
        .task {
            await session.start()
            await push.refresh()
            if let url = AppConfig.openURLOnLaunch { open(url) }
        }
        .onChange(of: scenePhase) { _, phase in
            if phase == .active, session.account != nil { Task { await session.reload() } }
        }
        .onOpenURL(perform: open)
    }

    private func open(_ url: URL) {
        if url.scheme == "vamoverse", url.host == "login-callback" {
            guard case .supabase(let supabase) = session.mode else { return }
            Task {
                do { try await supabase.handleCallback(url); await session.reload() }
                catch { toasts.error(APIError(code: "unauthorized", message: SupabaseSignIn.message(error), status: 401)) }
            }
            return
        }
        let link = AppLink.parse(url.absoluteString)
        navigator.pending = link
    }
}
