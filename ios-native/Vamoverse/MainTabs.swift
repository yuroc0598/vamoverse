import SwiftUI
import VamoKit

struct MainTabs: View {
    let account: Account
    @Environment(Navigator.self) private var navigator
    @Environment(SessionStore.self) private var session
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

    private static func icon(_ key: String) -> String {
        switch key {
        case "calendar": "calendar"
        case "lessons": "figure.tennis"
        case "hitting": "tennisball"
        case "events": "flag.2.crossed"
        default: "dollarsign"
        }
    }

    @ViewBuilder
    private func coachScreen(_ tab: AppTab) -> some View {
        switch tab {
        case .calendar: CoachCalendarScreen()
        case .lessons: OfferingsTabScreen(kind: "lessons")
        case .hitting: OfferingsTabScreen(kind: "hitting")
        case .events: HostingScreen()
        default: MoneyScreen()
        }
    }

    private var tabs: some View {
        @Bindable var navigator = navigator
        return TabView(selection: $navigator.selected) {
            if account.isProvider, let nav = navigator.coachNav {
                ForEach(nav.tabs, id: \.key) { item in
                    if let tab = AppTab(coachKey: item.key) {
                        self.tab(tab, item.label, icon: Self.icon(item.key)) { coachScreen(tab) }
                            .badge(item.badge ?? 0)
                    }
                }
            } else {
                tab(.home, "Home", icon: "house") { HomeScreen(account: account) }
                tab(.find, "Find", icon: "magnifyingglass") { FindScreen() }
                tab(.messages, "Messages", icon: "message") { MessagesScreen() }
                tab(.profile, "Profile", icon: "gearshape") { SettingsScreen(account: account) }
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
            }
        }
        .onChange(of: scenePhase) { _, phase in if phase == .active { Task { await loadNav() } } }
        .onChange(of: navigator.pending) { _, _ in openPendingLinks() }
        .sheet(isPresented: $navigator.assistantOpen) { AssistantSheet(isProvider: account.isProvider) }
        .sheet(isPresented: Binding { navigator.sheet != nil } set: { if !$0 { navigator.sheet = nil } }) {
            if let link = navigator.sheet {
                NavigationStack(path: $navigator.sheetPath) {
                    LinkDestination(link: link, account: account)
                        .toolbar { ToolbarItem(placement: .topBarTrailing) { Button("Done") { navigator.sheet = nil }.accessibilityIdentifier("sheet.done") } }
                        .navigationDestination(for: AppLink.self) { LinkDestination(link: $0, account: account) }
                }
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

    private func tab(_ tab: AppTab, _ label: String, icon: String, @ViewBuilder content: () -> some View) -> some View {
        NavigationStack(path: navigator.path(for: tab)) {
            content()
                .contentMargins(.bottom, 24, for: .scrollContent)
                .toolbar { TopBar(account: account) }
                .navigationDestination(for: AppLink.self) { link in
                    LinkDestination(link: link, account: account)
                        .contentMargins(.bottom, 24, for: .scrollContent)
                        .toolbar { TopBar(account: account) }
                }
        }
        .tabItem { Label(label, systemImage: icon) }
        .tag(tab)
    }
}

struct TopBar: ToolbarContent {
    let account: Account
    @Environment(SessionStore.self) private var session

    @Environment(Navigator.self) private var navigator

    private func link(_ key: String) -> AppLink? {
        switch key {
        case "students": .crew
        case "settings": .settings
        case "gettingPaid": .gettingPaid
        case "calendarSync": .calendar
        default: nil
        }
    }

    var body: some ToolbarContent {
        if account.isProvider, let menu = navigator.coachNav?.menu {
            ToolbarItem(placement: .topBarLeading) {
                Menu {
                    ForEach(menu, id: \.key) { item in
                        if let link = link(item.key) {
                            Button(item.label) { navigator.present(link) }
                        }
                    }
                } label: {
                    Image(systemName: "person.crop.circle")
                }
                .accessibilityLabel("Profile menu")
                .accessibilityIdentifier("topbar.profile")
            }
        }
        if session.assistantEnabled {
            ToolbarItem(placement: .topBarLeading) { AssistantButton() }
        }
        ToolbarItemGroup(placement: .topBarTrailing) {
            if account.isProvider {
                Button { navigator.present(.messages) } label: { Image(systemName: "message") }
                    .accessibilityLabel("Messages")
                    .accessibilityIdentifier("topbar.messages")
            }
            Button { if account.isProvider { navigator.present(.notifications) } else { navigator.open(.notifications, isProvider: false) } } label: {
                Image(systemName: "bell")
                    .overlay(alignment: .topTrailing) {
                        if session.unread > 0 {
                            Circle().fill(Color.accentColor).frame(width: 8, height: 8).offset(x: 2, y: -2)
                        }
                    }
            }
            .accessibilityLabel(session.unread > 0 ? "Notifications, \(session.unread) unread" : "Notifications")
            .accessibilityIdentifier("topbar.notifications")
        }
    }
}

struct SettingsScreen: View {
    let account: Account
    @Environment(SessionStore.self) private var session
    @Environment(Navigator.self) private var navigator

    var body: some View {
        List {
            Section {
                VStack(alignment: .leading, spacing: 2) {
                    Text(account.displayName).font(.headline)
                    if let contact = account.email ?? account.phoneText ?? account.phone { Text(contact).font(.subheadline).foregroundStyle(.secondary) }
                }
            }
            Section {
                row("Profile", icon: "person.crop.circle", link: .account)
                row("Family", icon: "figure.and.child.holdinghands", link: .family(welcome: false))
                row("Coaching & paid hitting", icon: "tennis.racket", link: .business(welcome: false))
                if account.isProvider {
                    row(Labels.shared.payHow("title"), icon: "banknote", link: .gettingPaid)
                } else {
                    row("Payments", icon: "creditcard", link: .payments)
                }
                if !(navigator.coachNav?.tabs.contains { $0.key == "events" } ?? false) { row("Camps & tournaments", icon: "flag.2.crossed", link: .hosting()) }
                if account.isProvider { row("Students", icon: "person.2", link: .crew) }
                row("Calendar sync", icon: "calendar", link: .calendar)
            }
            Section {
                Link("Terms", destination: session.api.baseURL.appending(path: "terms"))
                Link("Privacy", destination: session.api.baseURL.appending(path: "privacy"))
            }
            Section {
                Button("Sign out", role: .destructive) { session.signOut() }
                    .accessibilityIdentifier("settings.signOut")
            }
        }
        .navigationTitle("Settings")
    }

    private func row(_ title: String, icon: String, link: AppLink) -> some View {
        NavigationLink(value: link) { Label(title, systemImage: icon) }
    }
}
