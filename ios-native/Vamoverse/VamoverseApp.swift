import SwiftUI
import VamoKit

@main
struct VamoverseApp: App {
    @UIApplicationDelegateAdaptor(AppDelegate.self) private var appDelegate
    @State private var session = SessionStore()
    @State private var toasts = Toasts()
    @State private var navigator = Navigator()
    @State private var push = PushCenter()
    @State private var capabilities = CapabilitiesStore()

    init() { AppClock.start() }

    var body: some Scene {
        WindowGroup {
            RootView()
                .environment(session)
                .environment(toasts)
                .environment(navigator)
                .environment(push)
                .environment(capabilities)
                .toastOverlay(toasts)
                .onAppear {
                    Task { await capabilities.refresh(api: session.api) }
                }
                .onAppear {
                    ActivitySetup.start()
                    #if targetEnvironment(simulator) && VAMO_FIXTURE_CLOCK
                    if let warning = AppClock.launchWarning {
                        toasts.warn(warning)
                    }
                    #endif
                    appDelegate.session = session
                    appDelegate.navigator = navigator
                    if let late = appDelegate.pendingLink { navigator.pending = late; appDelegate.pendingLink = nil }
                    navigator.checkoutScopeProvider = { [session] in checkoutReadScope(session) }
                    if let link = AppConfig.openLinkOnLaunch { navigator.pending = AppLink.parse(link) }
                }
                .modifier(AppTint())
        }
    }
}

struct RootView: View {
    @Environment(SessionStore.self) private var session
    @Environment(Navigator.self) private var navigator
    @Environment(PushCenter.self) private var push
    @Environment(Toasts.self) private var toasts
    @Environment(CapabilitiesStore.self) private var capabilities
    @Environment(\.scenePhase) private var scenePhase
    @State private var appleSync = AppleCalendarStore()

    var body: some View {
        Group {
            switch session.phase {
            case .loading:
                VamoSplashView()
            case .signedOut:
                if let link = navigator.pending, link.isVisitorPage, !session.wantsPhoneStep {
                    VisitorShell(link: link).id(link)
                } else {
                    SignInView()
                }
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
                    Button("Try again") { Task { await session.start() } }.buttonStyle(EPProminent())
                    if session.hasCredentials {
                        Button(Labels.shared.authCopy("signInAgain", fallback: "Sign in again")) { session.signOut() }
                            .accessibilityIdentifier("unavailable.signIn")
                    }
                }
            case .signedIn(let account) where account.next == "setPassword" || session.choosingPassword:
                SetPasswordScreen(account: account)
            case .signedIn(let account) where !account.onboarded || account.next == "setup":
                OnboardingScreen(account: account)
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
            if phase == .active { Task { await session.flushSignOutProofs() } }
            if phase == .active { Task { await capabilities.refresh(api: session.api) } }
            if phase == .active, let id = session.account?.userId { Task { await appleSync.syncIfBound(api: session.api, userId: id) } }
            if phase == .active { Activity.foreground() } else if phase == .background { Activity.background() }
        }
        .onChange(of: activityScreen.key, initial: true) { _, _ in Activity.screen(activityScreen.link, tab: activityScreen.tab) }
        .onChange(of: session.dataVersion) { _, _ in if let id = session.account?.userId { Task { await appleSync.syncIfBound(api: session.api, userId: id) } } }
        .onOpenURL(perform: open)
        .onChange(of: session.signedOutNotice) { _, _ in keepPlaceOnExpiry(); renameSignOutNotice() }
        .onChange(of: navigator.pending) { _, _ in renameSignOutNotice() }
        .onChange(of: session.account?.userId) { _, id in
            if id != nil, let link = navigator.resume?.link { navigator.pending = link }
            if id != nil { Task { await capabilities.refresh(api: session.api) } }
        }
        .onChange(of: session.setupRequired) { _, _ in
            let here = navigator.currentLink
            Task {
                await session.reload()
                guard let account = session.account, account.next != "done" else { return }
                if navigator.resume == nil, let here { navigator.resume = Resume(link: here) }
                navigator.pending = navigator.resume?.link
            }
        }
    }

    private var activityScreen: (key: String, link: AppLink?, tab: String) {
        let place: (link: AppLink?, tab: String)
        switch session.phase {
        case .loading: place = (nil, "loading")
        case .unavailable: place = (nil, "unavailable")
        case .signedOut:
            if let link = navigator.pending, link.isVisitorPage, !session.wantsPhoneStep { place = (link, "visitor") } else { place = (nil, "signIn") }
        case .signedIn(let account) where account.next == "setPassword" || session.choosingPassword: place = (nil, "setPassword")
        case .signedIn(let account) where !account.onboarded || account.next == "setup": place = (nil, "onboarding")
        case .signedIn(let account) where account.mustSetLevel: place = (nil, "levelGate")
        case .signedIn: place = (navigator.currentLink, "\(navigator.selected)")
        }
        if case .qrConnect? = place.link { return ("qrConnect", nil, "qrConnect") }
        return ("\(place.tab)|\(place.link?.path ?? "")", place.link, place.tab)
    }

    private func keepPlaceOnExpiry() {
        guard session.signedOutExpired, navigator.pending == nil, let here = navigator.placeToReturn else { return }
        navigator.pending = here
    }

    private func renameSignOutNotice() {
        guard session.signedOutExpired,
              let pending = navigator.pending,
              !pending.isVisitorPage,
              let notice = session.signedOutNotice else { return }
        let wanted = pending.isChat ? SignInCopy.signInAgainChat : SignInCopy.signInAgainPage
        guard notice != wanted else { return }
        session.settleSignedOut(notice: wanted, phone: session.retainedPhone)
    }

    private func open(_ url: URL) {
        if navigator.checkouts.deliver(url) { return }
        let link = AppLink.parse(url.absoluteString)
        if case .qrConnect = link {
            guard AdultQRLink.accepts(url, baseURL: session.api.baseURL) else { return }
        }
        if case .qrConnect? = navigator.resume?.link { navigator.resume = nil }
        navigator.pending = link
    }
}
