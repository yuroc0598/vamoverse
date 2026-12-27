import Foundation

public enum MoneyHost: Hashable, Sendable {
    case money(month: String?)
    case payments

    public var link: AppLink {
        switch self {
        case .money(let month): .money(month: month)
        case .payments: .payments
        }
    }
}

public enum AppLink: Hashable, Sendable {
    case home
    case find
    case findStart(FindStart)
    case provider(slug: String, invite: String? = nil)
    case bookCoach(slug: String)
    case player(userId: String)
    case qrConnect(code: AdultQRCode?)
    case session(id: String, date: String? = nil)
    case sessionFromFind(id: String)
    case booking(id: String, token: String?)
    case messages
    case conversation(id: String, anchor: String? = nil)
    case notifications
    case settings
    case settingsHub
    case help
    case legal
    case contactUs
    case rating
    case account
    case accountSecurity
    case accountNotifications
    case accountPrivacy
    case accountDelete
    case myPage
    case myPageShare(url: String)
    case editProfile
    case shareProfile
    case coachPrices
    case coachCredentials
    case coachOpenClasses
    case myProgress
    case family(welcome: Bool, kid: String? = nil)
    case business(welcome: Bool, offering: String? = nil, step: String? = nil, edit: Bool = false)
    case payments
    case payouts(returned: Bool)
    case gettingPaid
    case howIGetPaid(from: MoneyHost)
    case howIGetPaidEditor(from: MoneyHost)
    case onboarding(step: String? = nil, direct: Bool = false)
    case schedule
    case coachCalendar(view: String? = nil, player: String? = nil)
    case calendarWeek(start: String)
    case calendarCourts
    case calendarGap
    case coachingCourts
    case coachingGap
    case renameCourt(id: String)
    case cancelDay(date: String)
    case todo
    case todoItem(id: String)
    case lessons(schedule: String? = nil)
    case hitting(schedule: String? = nil)
    case sessions
    case manageSession(id: String)
    case newOffering(kind: String? = nil, date: String? = nil, time: String? = nil, forPlayer: String? = nil, request: String? = nil)
    case newLesson(date: String? = nil, time: String? = nil, player: String? = nil, kind: String? = nil, request: String? = nil)
    case offering(id: String)
    case series(id: String)
    case crew
    case students
    case coaches
    case followList(tab: String)
    case invite
    case importContacts
    case inviteFamily(userId: String)
    case openTimes(slug: String, date: String? = nil, startsAt: String? = nil, playerId: String? = nil, role: String? = nil)
    case aiConnect
    case publicEdit
    case myPageEdit
    case prices
    case cancelRules
    case myPublicPage
    case student(id: String)
    case packEditor(id: String?, hittingOnly: Bool)
    case money(month: String? = nil)
    case moneyPayment(id: String, refund: Bool)
    case calendar
    case hosting(kind: String? = nil)
    case newEvent(kind: String? = nil, date: String? = nil)
    case editEvent(id: String)
    case manageEvent(id: String, tab: String? = nil)
    case eventAttendance(eventId: String, dayId: String)
    case eventDay(eventId: String, dayId: String)
    case eventRefunds(eventId: String)
    case event(id: String, option: String? = nil, partner: String? = nil, date: String? = nil)
    case draw(eventId: String, optionId: String)
    case registration(id: String, token: String?, day: String? = nil)
    case moveAnswers(changeId: String)
    case web(path: String)

    struct Route: Decodable {
        let pattern: String
        let screen: String
        let target: String
    }

    private struct File: Decodable { let routes: [Route] }

    static let routes: [Route] = {
        guard let url = Bundle.module.url(forResource: "routes", withExtension: "json"),
              let data = try? Data(contentsOf: url),
              let file = try? JSONDecoder().decode(File.self, from: data) else { fatalError("VamoKit's routes.json is missing; run npm run api:catalog") }
        return file.routes
    }()

    public static func parse(_ link: String) -> AppLink {
        guard let components = URLComponents(string: link) else { return .web(path: link) }
        if let qr = AdultQRLink.parse(components) { return qr }
        var segments = components.path.split(separator: "/").map(String.init)
        if components.scheme == "vamoverse", let host = components.host { segments.insert(host, at: 0) }
        let query = Dictionary(components.queryItems?.map { ($0.name, $0.value ?? "") } ?? [], uniquingKeysWith: { first, _ in first })
        let path = "/" + segments.joined(separator: "/")
        if path == "/students" { return .students }
        if path == "/me/coaches" { return .coaches }
        if path.hasPrefix("/me/follow/") {
            let tab = String(path.dropFirst("/me/follow/".count))
            return .followList(tab: ["following", "followers", "connected"].contains(tab) ? tab : "followers")
        }

        for route in routes {
            let pattern = route.pattern.split(separator: "/").map(String.init)
            guard pattern.count == segments.count else { continue }
            var params: [String: String] = [:]
            guard zip(pattern, segments).allSatisfy({ p, s in
                if p.hasPrefix(":") { params[String(p.dropFirst())] = s.removingPercentEncoding ?? s; return true }
                return p == s
            }) else { continue }
            if route.screen == "settingsFamily", let fragment = components.fragment, fragment.hasPrefix("ply_") || fragment == "add" {
                return .family(welcome: query["welcome"] != nil, kid: fragment)
            }
            if route.screen == "settingsAccount", let fragment = components.fragment {
                switch fragment {
                case "notifications": return .accountNotifications
                case "privacy": return .accountPrivacy
                case "account", "password": return .accountSecurity
                case "delete": return .accountDelete
                default: break
                }
            }
            if route.screen == "settingsBusiness", let fragment = components.fragment {
                if fragment == "rates" { return .prices }
                if fragment == "cancel-rules" { return .cancelRules }
            }
            if route.screen == "money", let fragment = components.fragment {
                if fragment == "card" { return .payouts(returned: false) }
                if ["how", "venmo", "zelle", "cash"].contains(fragment) { return .gettingPaid }
            }
            if route.screen == "provider", components.fragment == "book", let slug = params["slug"] {
                return .bookCoach(slug: slug)
            }
            return destination(screen: route.target == "native" ? route.screen : "safari", params: params, query: query) ?? .web(path: link.hasPrefix("/") ? link : path)
        }
        return .web(path: link.hasPrefix("/") ? link : path)
    }

    static func destination(screen: String, params: [String: String], query: [String: String]) -> AppLink? {
        switch screen {
        case "home", "today": return .home
        case "find": return FindStart(query: query).map(AppLink.findStart) ?? .find
        case "player": return params["userId"].flatMap { FindSafe.isID($0) ? .player(userId: $0) : nil }
        case "provider": return params["slug"].map { .provider(slug: $0, invite: query["invite"].flatMap { $0.isEmpty ? nil : $0 }) }
        case "session": return params["id"].map { .session(id: $0, date: query["date"].flatMap { $0.isEmpty ? nil : $0 }) }
        case "booking": return params["id"].map { .booking(id: $0, token: query["t"].flatMap { $0.isEmpty ? nil : $0 }) }
        case "messages": return .messages
        case "conversation": return params["id"].map { .conversation(id: $0) }
        case "notifications": return .notifications
        case "settings": return .settings
        case "settingsAccount": return .account
        case "settingsFamily": return .family(welcome: query["welcome"] != nil)
        case "settingsBusiness": return .business(welcome: query["welcome"] != nil, offering: query["for"].flatMap { $0.isEmpty ? nil : $0 }, step: query["step"].flatMap { $0.isEmpty ? nil : $0 }, edit: query["edit"] == "1")
        case "settingsPayments": return .payments
        case "settingsGettingPaid": return .gettingPaid
        case "settingsPayouts": return .payouts(returned: query["returned"] != nil || query["refresh"] != nil)
        case "onboarding": return .onboarding(step: query["step"].flatMap { $0.isEmpty ? nil : $0 }, direct: query["direct"] == "1")
        case "schedule": return .schedule
        case "calendar": return .coachCalendar(view: query["view"].flatMap { $0.isEmpty ? nil : $0 }, player: query["player"].flatMap { $0.isEmpty ? nil : $0 })
        case "coachingCourts": return .coachingCourts
        case "coachingGap": return .coachingGap
        case "renameCourt": return params["id"].map { .renameCourt(id: $0) }
        case "calendarWeek": return params["start"].map { .calendarWeek(start: $0) }
        case "lessons": return .lessons(schedule: query["schedule"].flatMap { $0.isEmpty ? nil : $0 })
        case "hitting": return .hitting(schedule: query["schedule"].flatMap { $0.isEmpty ? nil : $0 })
        case "sessions": return .sessions
        case "sessionManage": return params["id"].map { .manageSession(id: $0) }
        case "sessionDetail":
            if let bid = query["booking"], !bid.isEmpty { return .booking(id: bid, token: nil) }
            if let sid = query["session"], !sid.isEmpty { return .manageSession(id: sid) }
            return nil
        case "offeringNew": return .newOffering(kind: query["kind"].flatMap { $0.isEmpty ? nil : $0 }, date: query["date"].flatMap { $0.isEmpty ? nil : $0 },
                                                time: query["time"].flatMap { $0.isEmpty ? nil : $0 },
                                                forPlayer: query["for"].flatMap { $0.isEmpty ? nil : $0 }, request: query["request"].flatMap { $0.isEmpty ? nil : $0 })
        case "lessonNew": return .newLesson(date: query["date"].flatMap { $0.isEmpty ? nil : $0 },
                                            time: query["time"].flatMap { $0.isEmpty ? nil : $0 },
                                            player: query["for"].flatMap { $0.isEmpty ? nil : $0 },
                                            kind: query["kind"].flatMap { $0.isEmpty ? nil : $0 },
                                            request: query["request"].flatMap { $0.isEmpty ? nil : $0 })
        case "offering": return params["id"].map { .offering(id: $0) }
        case "series": return params["id"].map { .series(id: $0) }
        case "crew": return .crew
        case "publicPage": return .myPublicPage
        case "publicPageEdit": return .publicEdit
        case "myPageEdit": return .myPageEdit
        case "students": return .students
        case "invite": return .invite
        case "connectAgents": return .aiConnect
        case "prices": return .prices
        case "cancelRules": return .cancelRules
        case "student": return params["id"].map { .student(id: $0) }
        case "money":
            if let payment = query["payment"], !payment.isEmpty { return .moneyPayment(id: payment, refund: query["refund"] == "1") }
            return .money(month: query["month"].flatMap { $0.isEmpty ? nil : $0 })
        case "verifyPhone": return .account
        case "levelGate": return .account
        case "settingsCalendar": return .calendar
        case "hosting": return .hosting(kind: query["kind"].flatMap { $0.isEmpty ? nil : $0 })
        case "eventNew": return .newEvent(kind: query["kind"].flatMap { $0.isEmpty ? nil : $0 }, date: query["date"].flatMap { $0.isEmpty ? nil : $0 })
        case "eventEdit": return params["id"].map { .editEvent(id: $0) }
        case "eventManage": return params["id"].map { .manageEvent(id: $0, tab: query["tab"].flatMap { $0.isEmpty ? nil : $0 }) }
        case "eventSignups": return params["id"].map { .manageEvent(id: $0, tab: "signups") }
        case "eventRefunds": return params["id"].map { .eventRefunds(eventId: $0) }
        case "eventAttendance": return params["id"].flatMap { id in params["dayId"].map { .eventAttendance(eventId: id, dayId: $0) } }
        case "event": return params["id"].map { .event(id: $0, option: query["option"].flatMap { $0.isEmpty ? nil : $0 }, partner: query["partner"].flatMap { $0.isEmpty ? nil : $0 }, date: query["date"].flatMap { $0.isEmpty ? nil : $0 }) }
        case "eventDraw": return params["id"].flatMap { id in params["optionId"].map { .draw(eventId: id, optionId: $0) } }
        case "registration": return params["id"].map { .registration(id: $0, token: query["t"].flatMap { $0.isEmpty ? nil : $0 }, day: query["day"].flatMap { $0.isEmpty ? nil : $0 }) }
        case "moveAnswers": return params["changeId"].map { .moveAnswers(changeId: $0) }
        default: return nil
        }
    }

    public var isChat: Bool {
        switch self {
        case .messages, .conversation: true
        default: false
        }
    }

    public var path: String {
        switch self {
        case .home: "/today"
        case .find: "/find"
        case .findStart(let start): start.path
        case .provider(let slug, let invite): "/p/\(slug)" + (invite.map { "?invite=\($0)" } ?? "")
        case .bookCoach(let slug): "/p/\(slug)#book"
        case .player(let userId): "/players/\(userId)"
        case .qrConnect(let code): code?.path ?? "/q"
        case .session(let id, let date): "/s/\(id)" + (date.flatMap { $0.isEmpty ? nil : $0 }.map { "?date=\($0)" } ?? "")
        case .sessionFromFind(let id): "/s/\(id)"
        case .booking(let id, let token): "/b/\(id)" + (token.map { "?t=\($0)" } ?? "")
        case .messages: "/messages"
        case .conversation(let id, _): "/messages/\(id)"
        case .notifications: "/notifications"
        case .settings: "/settings"
        case .settingsHub: "/settings"
        case .help: "/help"
        case .legal: "/settings/legal"
        case .contactUs: "/help/contact"
        case .rating: "/settings/account"
        case .account: "/settings/account"
        case .accountSecurity: "/settings/account#account"
        case .accountNotifications: "/settings/account#notifications"
        case .accountPrivacy: "/settings/account#privacy"
        case .accountDelete: "/settings/account#delete"
        case .myPage: "/me/my-page"
        case .myPageShare: "/me/my-page/share"
        case .editProfile: "/me/edit-profile"
        case .shareProfile: "/me/share"
        case .coachPrices: "/me/edit-profile/prices"
        case .coachCredentials: "/me/edit-profile/credentials"
        case .coachOpenClasses: "/me/edit-profile/open-classes"
        case .myProgress: "/me/progress"
        case .family(_, let kid): "/settings/family" + (kid.map { "#\($0)" } ?? "")
        case .business(let welcome, let offering, let step, let edit):
            "/settings/business" + ([welcome ? "welcome=1" : nil, offering.map { "for=\($0)" }, step.map { "step=\($0)" }, edit ? "edit=1" : nil].compactMap { $0 }.joined(separator: "&").nonEmpty.map { "?\($0)" } ?? "")
        case .payments: "/settings/payments"
        case .payouts: "/settings/payouts"
        case .gettingPaid: "/settings/getting-paid"
        case .howIGetPaid(let host), .howIGetPaidEditor(let host): host.link.path
        case .onboarding(let step, let direct): "/onboarding" + (step.map { "?step=\($0)" } ?? "") + (direct ? (step == nil ? "?direct=1" : "&direct=1") : "")
        case .schedule: "/schedule"
        case .coachCalendar(let view, let player):
            "/calendar" + ([view.map { "view=\($0)" }, player.map { "player=\($0)" }].compactMap { $0 }.joined(separator: "&").nonEmpty.map { "?\($0)" } ?? "")
        case .calendarWeek(let start): "/calendar/week/\(start)"
        case .calendarCourts: "/calendar"
        case .calendarGap: "/calendar"
        case .coachingCourts: "/settings/coaching/courts"
        case .coachingGap: "/settings/coaching/gap"
        case .renameCourt(let id): "/settings/coaching/courts/\(id)/rename"
        case .cancelDay: "/calendar"
        case .todo, .todoItem: "/messages"
        case .lessons(let schedule): "/lessons" + (schedule.map { "?schedule=\($0)" } ?? "")
        case .hitting(let schedule): "/hitting" + (schedule.map { "?schedule=\($0)" } ?? "")
        case .sessions: "/sessions"
        case .manageSession(let id): "/sessions/\(id)"
        case .newOffering(let kind, let date, let time, let forPlayer, let request): "/offerings/new" + Self.query(["kind": kind, "date": date, "time": time, "for": forPlayer, "request": request])
        case .newLesson(let date, let time, let player, let kind, let request): "/lessons/new" + Self.query(["date": date, "time": time, "for": player, "kind": kind, "request": request])
        case .offering(let id): "/offerings/\(id)"
        case .series(let id): "/series/\(id)"
        case .crew: "/crew"
        case .students: "/students"
        case .coaches: "/me/coaches"
        case .followList(let tab): "/me/follow/\(tab)"
        case .invite: "/crew"
        case .importContacts: "/students/import"
        case .inviteFamily(let userId): "/players/\(userId)/invite"
        case .openTimes(let slug, _, _, _, _): "/p/\(slug)"
        case .aiConnect: "/connect"
        case .publicEdit: "/me/public-page"
        case .myPageEdit: "/me/my-page/edit"
        case .prices: "/me/prices"
        case .cancelRules: "/me/cancel-rules"
        case .myPublicPage: "/me/public"
        case .student(let id): "/crew/\(id)"
        case .packEditor(let id, _): "/packs/" + (id ?? "new")
        case .money(let month): "/money" + (month.map { "?month=\($0)" } ?? "")
        case .moneyPayment(let id, let refund): "/money?payment=\(id)" + (refund ? "&refund=1" : "")
        case .calendar: "/settings/calendar"
        case .hosting(let kind): "/events" + (kind.map { "?kind=\($0)" } ?? "")
        case .newEvent(let kind, let date): "/events/new" + Self.query(["kind": kind, "date": date])
        case .editEvent(let id): "/events/\(id)/edit"
        case .manageEvent(let id, let tab): "/events/\(id)" + (tab.map { "?tab=\($0)" } ?? "")
        case .eventAttendance(let eventId, let dayId): "/events/\(eventId)/days/\(dayId)"
        case .eventDay(let eventId, let dayId): "/events/\(eventId)/days/\(dayId)"
        case .eventRefunds(let eventId): "/events/\(eventId)/refunds"
        case .event(let id, let option, let partner, let date):
            "/e/\(id)" + ([option.map { "option=\($0)" }, partner.map { "partner=\($0)" }, date.flatMap { $0.isEmpty ? nil : $0 }.map { "date=\($0)" }].compactMap { $0 }.joined(separator: "&").nonEmpty.map { "?\($0)" } ?? "")
        case .draw(let eventId, let optionId): "/e/\(eventId)/draws/\(optionId)"
        case .registration(let id, let token, let day): "/r/\(id)" + Self.query(["t": token, "day": day])
        case .moveAnswers(let changeId): "/moves/\(changeId)/answers"
        case .web(let path): path
        }
    }
}

extension AppLink {
    static func query(_ items: KeyValuePairs<String, String?>) -> String {
        let parts = items.compactMap { key, value in value.map { "\(key)=\($0)" } }
        return parts.isEmpty ? "" : "?" + parts.joined(separator: "&")
    }
}

private extension String {
    var nonEmpty: String? { isEmpty ? nil : self }
}
