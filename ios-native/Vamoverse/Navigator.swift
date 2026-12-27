import SwiftUI
import VamoKit

enum AppTab: String, Hashable, CaseIterable {
    case calendar, chat, find, me

    var label: String {
        switch self {
        case .calendar: "Calendar"
        case .chat: "Chat"
        case .find: "Find"
        case .me: "Me"
        }
    }

    var icon: String {
        switch self {
        case .calendar: "calendar"
        case .chat: "message"
        case .find: "magnifyingglass"
        case .me: "person.crop.circle"
        }
    }
}

/// 6.8 calendar view memory: LIST default on launch/sign-in; session state otherwise untouched.
enum CalendarViewMemory {
    static func resetToList(_ defaults: UserDefaults = .standard) {
        defaults.set("list", forKey: CoachPrefs.calendarView)
    }
}

enum CoachPrefs {
    static let calendarView = "coach.calendarView"
    static let calendarPlayer = "calendar.playerLink"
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
    var base: AppLink? = nil
    var packId: String? = nil
}

@MainActor @Observable
final class Navigator {
    var selected: AppTab = .chat
    @ObservationIgnored let meStore = MeSnapshotStore()
    var paths: [AppTab: [AppLink]] = [:]
    var visitorPath: [AppLink] = []
    var visitorActive = false
    var pending: AppLink?
    var requestsFromQR = false
    var findStart: FindStart?
    var setupNext: SetupNext?
    var resume: Resume?
    var justBooked: [String: JustBooked] = [:]

    func recordJustBooked(_ info: JustBooked, bookingId: String) {
        justBooked[bookingId] = info
    }

    func takeJustBooked(bookingId: String) -> JustBooked? {
        justBooked.removeValue(forKey: bookingId)
    }

    var currentLink: AppLink? {
        if let sheet { return sheetPath.last ?? sheet }
        return paths[selected]?.last
    }

    var placeToReturn: AppLink? { currentLink ?? (selected == .chat ? .messages : nil) }

    /// True when a chat thread sits below the top of the current navigation stack —
    /// this screen was reached from a conversation (details flows). Detail screens
    /// hide their "message the group" button then; it would loop back to the chat.
    var cameFromChat: Bool {
        let stack = sheet != nil ? sheetPath : (paths[selected] ?? [])
        return stack.dropLast().contains { if case .conversation = $0 { true } else { false } }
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
    @ObservationIgnored let checkouts = CheckoutRunner()
    @ObservationIgnored private var returnState = CheckoutReturnState()
    @ObservationIgnored var checkoutScopeProvider: (@MainActor () -> ReadScope)?

    private func synced() {
        if let provider = checkoutScopeProvider { returnState.transition(to: provider()) }
    }

    @discardableResult
    func noteCheckoutReturn(bookingId: String, viewer: String) -> Bool { synced(); return returnState.noteReturn(bookingId: bookingId, viewer: viewer) }
    func takeCheckoutReturn(bookingId: String, viewer: String?) -> Bool { synced(); return returnState.takePending(bookingId: bookingId, viewer: viewer) }
    func beginReturnRefresh(bookingId: String, viewer: String?) -> Int? { synced(); return returnState.beginRefresh(bookingId: bookingId, viewer: viewer) }
    func endReturnRefresh(_ token: Int?) { returnState.endRefresh(token) }
    func readsTokenless(bookingId: String, viewer: String?) -> Bool { synced(); return returnState.readsTokenless(bookingId: bookingId, viewer: viewer) }
    func returnEpoch(bookingId: String, viewer: String?) -> Int { synced(); return returnState.epoch(bookingId: bookingId, viewer: viewer) }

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

    /// Re-tap support (6.8 view memory): pop one tab to root, keeping all view state.
    func popToRootTab(_ tab: AppTab) {
        paths[tab] = []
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
        visitorPath = []
        visitorActive = false
        sheet = nil
        sheetPath = []
        assistantOpen = false
        requestsFromQR = false
        findStart = nil
        selected = .chat
    }

    func openRequestsFromQR(isProvider: Bool) {
        pop()
        open(.messages, isProvider: isProvider)
        requestsFromQR = true
    }

    func open(_ link: AppLink, isProvider: Bool) {
        remember(link)
        if visitorActive {
            visitorPath.append(link)
            return
        }
        if let tab = rootTab(for: link, isProvider: isProvider) {
            sheet = nil
            if case .findStart(let start) = link { findStart = start }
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
        case .coachCalendar(let view, let player):
            if let view { defaults.set(view == "week" ? "week" : "day", forKey: CoachPrefs.calendarView) }
            if let player { defaults.set(player, forKey: CoachPrefs.calendarPlayer) }
        case .lessons(let schedule?): defaults.set(schedule, forKey: CoachPrefs.lessonsSchedule)
        case .hitting(let schedule?): defaults.set(schedule, forKey: CoachPrefs.hittingSchedule)
        case .hosting(let kind?): defaults.set(kind, forKey: CoachPrefs.eventsKind)
        default: break
        }
    }

    private func rootTab(for link: AppLink, isProvider: Bool) -> AppTab? {
        switch link {
        case .home, .schedule, .notifications: .calendar
        case .coachCalendar: .calendar
        case .find, .findStart: .find
        case .messages: .chat
        case .settings: .me
        default: nil
        }
    }
}

struct LinkDestination: View {
    let link: AppLink
    let account: Account
    @Environment(Navigator.self) private var navigator
    @Environment(CapabilitiesStore.self) private var capabilities

    var body: some View { destination.sagePush() }

    @ViewBuilder private var destination: some View {
        switch link {
        case .home, .notifications: if account.isProvider { CoachCalendarScreen() } else { HomeScreen(account: account) }
        case .find: FindScreen()
        case .findStart(let start): FindScreen(start: start)
        case .provider(let slug, let invite): ProviderScreen(slug: slug, invite: invite, account: account)
        case .bookCoach(let slug): AvailabilityBookScreen(slug: slug)
        case .player(let userId): PlayerProfileScreen(userId: userId, account: account)
        case .qrConnect(let code): AdultQRConnectScreen(code: code, signedIn: true)
        case .session(let id, _): SessionScreen(sessionId: id)
        case .openTimes(let slug, let date, let startsAt, let playerId, let role): AvailabilityBookScreen(slug: slug, role: role, startDate: date, startTime: startsAt, startPlayer: playerId)
        case .sessionFromFind(let id): SessionScreen(sessionId: id, entry: .find)
        case .booking(let id, let token): BookingScreen(bookingId: id, token: token)
        case .messages: MessagesScreen()
        case .conversation(let id, let anchor): ConversationScreen(threadId: id, anchorMessageId: anchor)
        case .settings: MeScreen(account: account, back: { navigator.pop() })
        case .settingsHub: SettingsScreen(store: navigator.meStore)
        case .help: HelpScreen()
        case .legal: LegalScreen()
        case .contactUs: ContactUsScreen()
        case .account: ProfileScreen(account: account)
        case .accountSecurity: ChangePasswordScreen()
        case .accountNotifications: NotificationsSettingsScreen()
        case .accountPrivacy: PrivacyScreen(store: navigator.meStore)
        case .accountDelete: DeleteAccountScreen()
        case .rating: RatingRoute(account: account)
        case .myPage: MeScreen(account: account, back: { navigator.pop() })
        case .myPageShare: ShareProfileScreen(account: account)
        case .editProfile: EditProfileScreen(account: account)
        case .shareProfile: ShareProfileScreen(account: account)
        case .coachPrices: CoachPricesScreen(account: account)
        case .coachCredentials: CoachCredentialsScreen()
        case .coachOpenClasses: CoachOpenClassesScreen()
        case .myProgress: PlayerProgressScreen()
        case .family(let welcome, let kid): FamilyScreen(welcome: welcome, kid: kid)
        case .business(let welcome, let offering, let step, let edit):
            if let kind = offering.flatMap({ $0 == "coach" ? OfferingKind.coaching : ($0 == "hitter" ? OfferingKind.hitting : nil) }), step != nil {
                OfferingsDirectView(account: account, offering: kind, stepKey: step, edit: edit)
            } else {
                BusinessScreen(account: account, welcome: welcome)
            }
        case .payments: MoneyScreen(isProvider: account.isProvider, host: .payments)
        case .payouts(let returned): PayoutsScreen(returned: returned)
        case .gettingPaid: GettingPaidScreen()
        case .howIGetPaid(let host): HowIGetPaidScreen(host: host)
        case .howIGetPaidEditor: GettingPaidScreen()
        case .schedule, .coachCalendar: CoachCalendarScreen()
        case .calendarWeek(let start): CalendarWeekScreen(start: start)
        case .calendarGap: if account.isProvider { CalendarGapScreen() } else { ContentUnavailableView(CoachCalendarChrome.gapUnavailable, systemImage: "lock") }
        case .cancelDay(let date): CancelDayScreen(date: date)
        case .todo: TodoThreadScreen()
        case .todoItem(let id): TodoDetailScreen(itemId: id)
        case .calendarCourts: if account.isProvider { CalendarCourtsScreen() } else { ContentUnavailableView(CoachCalendarChrome.courtsUnavailable, systemImage: "lock") }
        case .coachingCourts: if account.isProvider { CoachingCourtsScreen() } else { ContentUnavailableView(CoachingChrome.courtsUnavailable, systemImage: "lock") }
        case .renameCourt(let id): if account.isProvider { RenameCourtScreen(courtId: id) } else { ContentUnavailableView(CoachingChrome.courtsUnavailable, systemImage: "lock") }
        case .coachingGap: if account.isProvider { CoachingGapScreen() } else { ContentUnavailableView(CoachingChrome.gapUnavailable, systemImage: "lock") }
        case .lessons: LessonsScreen(kind: "lessons")
        case .hitting: LessonsScreen(kind: "hitting")
        case .sessions: SessionsScreen()
        case .students: StudentsScreen(account: account)
        case .coaches: CoachesScreen()
        case .followList(let tab): FollowScreen(startTab: tab)
        case .invite: InviteScreen()
        case .importContacts: ImportContactsScreen()
        case .inviteFamily(let userId): ParentInviteSheet(userId: userId)
        case .aiConnect:
            if capabilities.enabled(.connector) {
                ConnectorPage()
            } else {
                ContentUnavailableView(ConnectorCopy.pageTitle, systemImage: "lock")
            }
        case .publicEdit: PublicPageEditScreen()
        case .myPageEdit: EditProfileScreen(account: account)
        case .prices: BusinessPartScreen(part: .prices)
        case .myPublicPage: MeScreen(account: account, back: { navigator.pop() })
        case .cancelRules: CoachingCancelScreen()
        case .manageSession(let id):
            if capabilities.enabled(.eventDetails) {
                EventDetailsScreen(sessionId: id)
            } else {
                ManageSessionScreen(sessionId: id)
            }
        case .newOffering(let kind, let date, let time, let forPlayer, let request): NewOfferingScreen(kind: kind, date: date, time: time, forPlayer: forPlayer, request: request)
        case .newLesson(let date, let time, let player, let kind, let request): SingleLessonScreen(initialDate: date, initialTime: time, initialPlayerId: player, initialKind: kind, lessonRequestId: request)
        case .offering(let id): OfferingScreen(offeringId: id)
        case .series(let id): SeriesScreen(offeringId: id)
        case .crew: StudentsScreen(account: account)
        case .student(let id): StudentScreen(playerId: id)
        case .packEditor(let id, let hittingOnly): PackEditorRoute(packId: id, hittingOnly: hittingOnly)
        case .money(let month): MoneyScreen(isProvider: account.isProvider, month: month, host: .money(month: month))
        case .moneyPayment(let id, let refund): MoneyPaymentRouter(ref: id, refund: refund, isProvider: account.isProvider)
        case .hosting: HostingScreen()
        case .newEvent(let kind, let date): EventFormScreen(eventId: nil, kind: kind, date: date)
        case .editEvent(let id): EventFormScreen(eventId: id)
        case .manageEvent(let id, let tab): if tab == "signups" { EventSignupsScreen(eventId: id) } else { EventManageScreen(eventId: id) }
        case .event(let id, let option, let partner, _): EventScreen(eventId: id, optionId: option, partnerCode: partner)
        case .registration(let id, let token, let day): RegistrationRouter(registrationId: id, token: token, day: day)
        case .moveAnswers(let changeId): MoveAnswersPage(changeId: changeId)
        case .eventAttendance(let eventId, let dayId): EventAttendanceScreen(eventId: eventId, dayId: dayId)
        case .eventDay(let eventId, let dayId): EventDayScreen(eventId: eventId, dayId: dayId)
        case .eventRefunds(let eventId): EventRefundsScreen(eventId: eventId)
        case .calendar: CalendarScreen()
        case .draw(let eventId, let optionId): DrawScreen(eventId: eventId, optionId: optionId)
        case .onboarding(let step, let direct):
            if step == "offerings" {
                if direct { OfferingsResumeView(account: account) }
                else { OfferingsSetupEntry(account: account) }
            }
            else { OnboardingScreen(account: account, startStep: step) }
        case .web:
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
            Button("Open on the web") { openURL(session.api.baseURL.appending(path: path)) }.buttonStyle(EPProminent())
        }
    }
}
