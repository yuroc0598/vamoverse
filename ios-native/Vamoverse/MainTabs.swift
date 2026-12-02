import SwiftUI
import VamoKit

struct MainTabs: View {
    let account: Account
    @Environment(Navigator.self) private var navigator
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @Environment(\.scenePhase) private var scenePhase
    @State private var navError: APIError?

    var body: some View {
        if account.isProvider && navigator.coachNav == nil {
            Group {
                if let navError {
                    ContentUnavailableView {
                        Label(navError.code == "network" ? "Can’t reach Vamoverse" : "Something went wrong", systemImage: "exclamationmark.triangle")
                    } description: {
                        Text(navError.message)
                    } actions: {
                        Button("Try again") { Task { await loadNav() } }.buttonStyle(.borderedProminent)
                    }
                } else {
                    ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
                }
            }
            .task { await loadNav() }
        } else {
            tabs
        }
    }

    @MainActor
    private func loadNav() async {
        guard account.isProvider else { return }
        do {
            let nav = try await session.api.run(.coachNav)
            if nav != navigator.coachNav { navigator.coachNav = nav }
            if navError != nil { navError = nil }
        } catch {
            session.handle(error)
            if navigator.coachNav == nil { navError = error }
        }
    }

    private func badge(_ tab: AppTab) -> Int {
        (session.account ?? account).tabs?.first { $0.key == tab.rawValue }?.badge ?? 0
    }

    @ViewBuilder
    private func root(_ tab: AppTab) -> some View {
        switch tab {
        case .calendar: if account.isProvider { CoachCalendarScreen() } else { HomeScreen(account: account) }
        case .chat: ChatScreen(account: account)
        case .find: FindScreen()
        case .me: MeScreen(account: account)
        }
    }

    private var tabs: some View {
        @Bindable var navigator = navigator
        return TabView(selection: $navigator.selected) {
            ForEach(AppTab.allCases, id: \.self) { tab in
                self.tab(tab) { root(tab) }
                    .badge(badge(tab))
            }
        }
        .onAppear {
            navigator.reset(isProvider: account.isProvider)
            openPendingLinks()
            if session.assistantEnabled && AppConfig.openAssistantOnLaunch { navigator.assistantOpen = true }
        }
        .onChange(of: account.userId) { _, _ in
            navigator.reset(isProvider: account.isProvider)
            navigator.coachNav = nil
        }
        .onChange(of: navigator.selected) { _, _ in Task { await loadNav() } }
        .onChange(of: session.dataVersion) { _, _ in
            Task {
                await loadNav()
                await session.refreshUnread()
                await session.refreshAccount()
            }
        }
        .onChange(of: scenePhase) { _, phase in if phase == .active { Task { await loadNav(); await session.refreshAccount() } } }
        .onChange(of: navigator.pending) { _, _ in openPendingLinks() }
        .sheet(isPresented: $navigator.assistantOpen) { AssistantSheet(isProvider: account.isProvider) }
        .sheet(isPresented: Binding { navigator.sheet != nil } set: { if !$0 { navigator.sheet = nil } }) {
            if let link = navigator.sheet {
                NavigationStack(path: $navigator.sheetPath) {
                    LinkDestination(link: link, account: account)
                        .toolbar { ToolbarItem(placement: .topBarTrailing) { Button("Done") { navigator.sheet = nil }.accessibilityIdentifier("sheet.done") } }
                        .navigationDestination(for: AppLink.self) { LinkDestination(link: $0, account: account) }
                }
                .toastLayer(toasts)
            }
        }
        .onChange(of: session.assistantEnabled) { _, enabled in
            if enabled && AppConfig.openAssistantOnLaunch { navigator.assistantOpen = true }
        }
    }

    private func openPendingLinks() {
        if let link = navigator.pending {
            navigator.pending = nil
            navigator.open(link, isProvider: account.isProvider)
        }
    }

    private func tab(_ tab: AppTab, @ViewBuilder content: () -> some View) -> some View {
        NavigationStack(path: navigator.path(for: tab)) {
            content()
                .contentMargins(.bottom, 96, for: .scrollContent)
                .toolbar { TopBar(account: account) }
                .navigationDestination(for: AppLink.self) { link in
                    LinkDestination(link: link, account: account)
                        .contentMargins(.bottom, 96, for: .scrollContent)
                        .toolbar { TopBar(account: account) }
                }
        }
        .tabItem { Label((session.account ?? account).tabs?.first { $0.key == tab.rawValue }?.label ?? tab.label, systemImage: tab.icon) }
        .tag(tab)
    }
}

struct TopBar: ToolbarContent {
    let account: Account
    @Environment(SessionStore.self) private var session

    @Environment(Navigator.self) private var navigator

    var body: some ToolbarContent {
        if session.assistantEnabled {
            ToolbarItem(placement: .topBarLeading) { AssistantButton() }
        }
        ToolbarItemGroup(placement: .topBarTrailing) {
            Button { if account.isProvider { navigator.present(.notifications) } else { navigator.open(.notifications, isProvider: false) } } label: {
                Image(systemName: "bell")
                    .overlay(alignment: .topTrailing) {
                        if session.unread > 0 {
                            Circle().fill(Color.accentColor).frame(width: 8, height: 8).offset(x: 2, y: -2)
                        }
                    }
                    .frame(width: 44, height: 44)
                    .contentShape(Rectangle())
            }
            .accessibilityLabel(session.unread > 0 ? "Notifications, \(session.unread) unread" : "Notifications")
            .accessibilityIdentifier("topbar.notifications")
        }
    }
}
