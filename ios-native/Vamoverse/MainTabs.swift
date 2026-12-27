import SwiftUI
import UIKit
import VamoKit

struct MainTabs: View {
    let account: Account
    @Environment(Navigator.self) private var navigator
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @Environment(\.scenePhase) private var scenePhase
    @State private var navError: APIError?
    @State private var keyboardVisible = false

    var body: some View {
        if account.isProvider && navigator.coachNav == nil {
            Group {
                if let navError {
                    ContentUnavailableView {
                        Label(navError.code == "network" ? "Can’t reach Vamoverse" : "Something went wrong", systemImage: "exclamationmark.triangle")
                    } description: {
                        Text(navError.message)
                    } actions: {
                        Button("Try again") { Task { await loadNav() } }.buttonStyle(EPProminent())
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
            let nav = try await session.api.run(.getCoachNav, NoInput())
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

    private func tabLabel(_ tab: AppTab) -> String {
        (session.account ?? account).tabs?.first { $0.key == tab.rawValue }?.label ?? tab.label
    }

    @ViewBuilder
    private func root(_ tab: AppTab) -> some View {
        switch tab {
        case .calendar: if account.isProvider { CoachCalendarScreen(tabRoot: true) } else { HomeScreen(account: account) }
        case .chat: MessagesScreen()
        case .find: FindScreen(tabRoot: true)
        case .me: MeScreen(account: account)
        }
    }

    private var tabs: some View {
        @Bindable var navigator = navigator
        return TabView(selection: $navigator.selected) {
            ForEach(AppTab.allCases, id: \.self) { tab in
                self.tab(tab) { root(tab) }
            }
        }
        .onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardWillShowNotification)) { _ in
            withAnimation(.easeOut(duration: 0.2)) { keyboardVisible = true }
        }
        .onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardWillHideNotification)) { _ in
            withAnimation(.easeOut(duration: 0.2)) { keyboardVisible = false }
        }
        .onAppear {
            navigator.reset(isProvider: account.isProvider)
            CalendarViewMemory.resetToList()
            openPendingLinks()
            if session.assistantEnabled && AppConfig.openAssistantOnLaunch { navigator.assistantOpen = true }
        }
        .onChange(of: account.userId) { _, _ in
            navigator.reset(isProvider: account.isProvider)
            CalendarViewMemory.resetToList()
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
        if let link = navigator.pending, session.account != nil {
            navigator.pending = nil
            if case .qrConnect = link { navigator.resume = nil }
            if let base = navigator.resume?.base, navigator.resume?.link == link {
                navigator.open(base, isProvider: account.isProvider)
            }
            if case .onboarding("offerings"?, _) = link { navigator.open(.coachCalendar(view: nil, player: nil), isProvider: account.isProvider) }
            navigator.open(link, isProvider: account.isProvider)
        }
    }

    private func tapTab(_ tab: AppTab) {
        if tab == navigator.selected, tab == .calendar {
            navigator.popToRootTab(tab)
        } else {
            navigator.selected = tab
        }
    }

    @ViewBuilder private var bottomBar: some View {
        if !keyboardVisible {
            EPTabBar(items: AppTab.allCases.map { EPTabBar.Item(tab: $0, label: tabLabel($0), badge: badge($0)) }, selected: navigator.selected) { self.tapTab($0) }
        }
    }

    private func tab(_ tab: AppTab, @ViewBuilder content: () -> some View) -> some View {
        NavigationStack(path: navigator.path(for: tab)) {
            content()
                .safeAreaInset(edge: .bottom, spacing: 0) { bottomBar }
                .toolbar { TopBar(account: account) }
                .navigationDestination(for: AppLink.self) { link in
                    LinkDestination(link: link, account: account)
                        .toolbar { TopBar(account: account) }
                }
        }
        .toolbar(.hidden, for: .tabBar)
        .tabItem { Label(tabLabel(tab), systemImage: tab.icon) }
        .tag(tab)
    }
}

struct TopBar: ToolbarContent {
    let account: Account
    @Environment(SessionStore.self) private var session

    var body: some ToolbarContent {
        if session.assistantEnabled {
            ToolbarItem(placement: .topBarLeading) { AssistantButton() }
        }
    }
}
