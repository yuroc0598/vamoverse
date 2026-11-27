import SwiftUI
import VamoKit

enum AppTab: Hashable {
    case home, find, messages, profile
    case today, schedule, crew, money
}

@MainActor @Observable
final class Navigator {
    var selected: AppTab = .home
    var paths: [AppTab: [AppLink]] = [:]
    var pending: AppLink?
    var assistantOpen = false

    func path(for tab: AppTab) -> Binding<[AppLink]> {
        Binding { self.paths[tab] ?? [] } set: { self.paths[tab] = $0 }
    }

    func reset(isProvider: Bool) {
        paths = [:]
        assistantOpen = false
        selected = isProvider ? .today : .home
    }

    func open(_ link: AppLink, isProvider: Bool) {
        if let tab = rootTab(for: link, isProvider: isProvider) {
            selected = tab
            paths[tab] = []
            return
        }
        paths[selected, default: []].append(link)
    }

    private func rootTab(for link: AppLink, isProvider: Bool) -> AppTab? {
        switch link {
        case .home: isProvider ? .today : .home
        case .find: isProvider ? nil : .find
        case .messages: isProvider ? nil : .messages
        case .settings: isProvider ? nil : .profile
        case .schedule: isProvider ? .schedule : nil
        case .crew: isProvider ? .crew : nil
        case .money(let month): isProvider && month == nil ? .money : nil
        default: nil
        }
    }
}

struct LinkDestination: View {
    let link: AppLink
    let account: Account

    var body: some View {
        switch link {
        case .home: if account.isProvider { ProviderTodayScreen(account: account) } else { HomeScreen(account: account) }
        case .find: FindScreen()
        case .provider(let slug): ProviderScreen(slug: slug, account: account)
        case .session(let id): SessionScreen(sessionId: id)
        case .booking(let id, let token): BookingScreen(bookingId: id, token: token)
        case .messages: MessagesScreen()
        case .conversation(let id): ConversationScreen(threadId: id)
        case .notifications: NotificationsScreen()
        case .settings: SettingsScreen(account: account)
        case .account: AccountScreen(account: account)
        case .family(let welcome): FamilyScreen(welcome: welcome)
        case .business(let welcome): BusinessScreen(account: account, welcome: welcome)
        case .payments: PaymentsScreen()
        case .payouts(let returned): PayoutsScreen(returned: returned)
        case .gettingPaid: GettingPaidScreen()
        case .schedule: ScheduleScreen()
        case .manageSession(let id): ManageSessionScreen(sessionId: id)
        case .newOffering: NewOfferingScreen()
        case .offering(let id): OfferingScreen(offeringId: id)
        case .crew: CrewScreen()
        case .money(let month): MoneyScreen(month: month)
        case .hosting: HostingScreen()
        case .newEvent(let kind): EventFormScreen(eventId: nil, kind: kind)
        case .editEvent(let id): EventFormScreen(eventId: id)
        case .manageEvent(let id, let tab): if tab == "signups" { EventSignupsScreen(eventId: id) } else { EventManageScreen(eventId: id) }
        case .event(let id, _, let partner): EventScreen(eventId: id, partnerCode: partner)
        case .registration(let id, let token): RegistrationScreen(registrationId: id, token: token)
        case .eventAttendance(let eventId, let dayId): EventAttendanceScreen(eventId: eventId, dayId: dayId)
        case .calendar: CalendarScreen()
        case .draw(let eventId, let optionId): DrawScreen(eventId: eventId, optionId: optionId)
        case .onboarding, .web:
            WebOnlyScreen(path: link.path)
        }
    }
}

struct WebOnlyScreen: View {
    let path: String
    @Environment(SessionStore.self) private var session
    @Environment(\.openURL) private var openURL

    var body: some View {
        ContentUnavailableView {
            Label("Coming soon to the app", systemImage: "safari")
        } description: {
            Text("This screen is still on the web for now.")
        } actions: {
            Button("Open on the web") { openURL(session.api.baseURL.appending(path: path)) }.buttonStyle(.borderedProminent)
        }
    }
}
