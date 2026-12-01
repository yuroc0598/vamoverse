import SwiftUI
import VamoKit

enum AppTab: Hashable {
    case home, find, messages, profile
    case calendar, lessons, hitting, events, money

    init?(coachKey: String) {
        switch coachKey {
        case "calendar": self = .calendar
        case "lessons": self = .lessons
        case "hitting": self = .hitting
        case "events": self = .events
        case "money": self = .money
        default: return nil
        }
    }
}

enum CoachPrefs {
    static let calendarView = "coach.calendarView"
    static let lessonsSchedule = "coach.lessonsSchedule"
    static let hittingSchedule = "coach.hittingSchedule"
    static let eventsKind = "coach.eventsKind"
}

struct Resume: Equatable {
    var link: AppLink
    var playerIds: [String] = []
    var method: PayMethod?
    var openSignUp = false
    var backAfterAddingChild = false
}

@MainActor @Observable
final class Navigator {
    var selected: AppTab = .home
    var paths: [AppTab: [AppLink]] = [:]
    var pending: AppLink?
    var resume: Resume?

    var currentLink: AppLink? {
        if let sheet { return sheetPath.last ?? sheet }
        return paths[selected]?.last
    }

    func takeResume(where match: (AppLink) -> Bool) -> Resume? {
        guard let resume, match(resume.link) else { return nil }
        self.resume = nil
        return resume
    }
    var assistantOpen = false
    var coachNav: CoachNav?
    var sheet: AppLink?
    var sheetPath: [AppLink] = []

    func present(_ link: AppLink) {
        sheetPath = []
        sheet = link
    }

    func replaceTop(with link: AppLink, isProvider: Bool) {
        if sheet != nil {
            if !sheetPath.isEmpty { sheetPath.removeLast() }
            sheetPath.append(link)
        } else if rootTab(for: link, isProvider: isProvider) != nil {
            open(link, isProvider: isProvider)
        } else {
            if paths[selected]?.isEmpty == false { paths[selected]?.removeLast() }
            paths[selected, default: []].append(link)
        }
    }

    func pop() {
        if sheet != nil {
            if sheetPath.isEmpty { sheet = nil } else { sheetPath.removeLast() }
        } else if paths[selected]?.isEmpty == false {
            paths[selected]?.removeLast()
        }
    }

    func pop(showing link: AppLink, matching: (AppLink) -> Bool) {
        if let root = sheet {
            var stack = sheetPath
            if !stack.isEmpty { stack.removeLast() }
            if !matching(stack.last ?? root) { stack.append(link) }
            sheetPath = stack
        } else {
            var stack = paths[selected] ?? []
            if !stack.isEmpty { stack.removeLast() }
            if !(stack.last.map(matching) ?? false) { stack.append(link) }
            paths[selected] = stack
        }
    }

    func path(for tab: AppTab) -> Binding<[AppLink]> {
        Binding { self.paths[tab] ?? [] } set: { self.paths[tab] = $0 }
    }

    func reset(isProvider: Bool) {
        paths = [:]
        sheet = nil
        sheetPath = []
        assistantOpen = false
        selected = isProvider ? .calendar : .home
    }

    func open(_ link: AppLink, isProvider: Bool) {
        remember(link)
        if let tab = rootTab(for: link, isProvider: isProvider) {
            sheet = nil
            selected = tab
            paths[tab] = []
            return
        }
        if sheet != nil {
            sheetPath.append(link)
            return
        }
        paths[selected, default: []].append(link)
    }

    private func remember(_ link: AppLink) {
        let defaults = UserDefaults.standard
        switch link {
        case .coachCalendar(let view?): defaults.set(view == "week" ? "week" : "day", forKey: CoachPrefs.calendarView)
        case .lessons(let schedule?): defaults.set(schedule, forKey: CoachPrefs.lessonsSchedule)
        case .hitting(let schedule?): defaults.set(schedule, forKey: CoachPrefs.hittingSchedule)
        case .hosting(let kind?): defaults.set(kind, forKey: CoachPrefs.eventsKind)
        default: break
        }
    }

    private func coachTab(_ tab: AppTab) -> AppTab? {
        guard let nav = coachNav else { return tab }
        return nav.tabs.contains { $0.key == key(tab) } ? tab : nil
    }

    private func key(_ tab: AppTab) -> String {
        switch tab {
        case .calendar: "calendar"
        case .lessons: "lessons"
        case .hitting: "hitting"
        case .events: "events"
        case .money: "money"
        default: ""
        }
    }

    private func rootTab(for link: AppLink, isProvider: Bool) -> AppTab? {
        switch link {
        case .home: isProvider ? .calendar : .home
        case .coachCalendar: isProvider ? .calendar : nil
        case .lessons: isProvider ? coachTab(.lessons) : nil
        case .hitting: isProvider ? coachTab(.hitting) : nil
        case .hosting: isProvider ? coachTab(.events) : nil
        case .find: isProvider ? nil : .find
        case .messages: isProvider ? nil : .messages
        case .settings: isProvider ? nil : .profile
        case .schedule: isProvider ? .calendar : nil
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
        case .home: if account.isProvider { CoachCalendarScreen() } else { HomeScreen(account: account) }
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
        case .payments: if account.isProvider { MoneyScreen(part: .pay) } else { PaymentsScreen() }
        case .payouts(let returned): PayoutsScreen(returned: returned)
        case .gettingPaid: MoneyScreen(part: .how)
        case .schedule, .coachCalendar: CoachCalendarScreen()
        case .calendarWeek(let start): CalendarWeekScreen(start: start)
        case .lessons: OfferingsTabScreen(kind: "lessons")
        case .hitting: OfferingsTabScreen(kind: "hitting")
        case .manageSession(let id): ManageSessionScreen(sessionId: id)
        case .newOffering(let kind, let date, let time): NewOfferingScreen(kind: kind, date: date, time: time)
        case .offering(let id): OfferingScreen(offeringId: id)
        case .crew: CrewScreen()
        case .student(let id): StudentScreen(playerId: id)
        case .money(let month): MoneyScreen(isProvider: account.isProvider, month: month)
        case .hosting: HostingScreen()
        case .newEvent(let kind, let date): EventFormScreen(eventId: nil, kind: kind, date: date)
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
