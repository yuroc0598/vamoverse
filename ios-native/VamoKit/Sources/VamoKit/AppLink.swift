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
    case provider(slug: String, invite: String? = nil)
    case player(userId: String)
    case qrConnect(code: AdultQRCode?)
    case session(id: String)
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
    case myProgress
    case family(welcome: Bool, kid: String? = nil)
    case business(welcome: Bool)
    case payments
    case payouts(returned: Bool)
    case gettingPaid
    case howIGetPaid(from: MoneyHost)
    case howIGetPaidEditor(from: MoneyHost)
    case onboarding
    case schedule
    case coachCalendar(view: String? = nil)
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
    case newOffering(kind: String? = nil, date: String? = nil, time: String? = nil)
    case newLesson(date: String? = nil, time: String? = nil)
    case offering(id: String)
    case series(id: String)
    case crew
    case students
    case invite
    case aiConnect
    case publicEdit
    case myPageEdit
    case prices
    case cancelRules
    case myPublicPage
    case student(id: String)
    case packEditor(id: String?, hittingOnly: Bool)
    case money(month: String? = nil)
    case moneyPayment(id: String)
    case calendar
    case hosting(kind: String? = nil)
    case newEvent(kind: String? = nil, date: String? = nil)
    case editEvent(id: String)
    case manageEvent(id: String, tab: String? = nil)
    case eventAttendance(eventId: String, dayId: String)
    case eventDay(eventId: String, dayId: String)
    case event(id: String, option: String? = nil, partner: String? = nil)
    case draw(eventId: String, optionId: String)
    case registration(id: String, token: String?)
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
            return destination(screen: route.target == "native" ? route.screen : "safari", params: params, query: query) ?? .web(path: link.hasPrefix("/") ? link : path)
        }
        return .web(path: link.hasPrefix("/") ? link : path)
    }

    static func destination(screen: String, params: [String: String], query: [String: String]) -> AppLink? {
        switch screen {
        case "home", "today": return .home
        case "find": return .find
        case "player": return params["userId"].flatMap { FindSafe.isID($0) ? .player(userId: $0) : nil }
        case "provider": return params["slug"].map { .provider(slug: $0, invite: query["invite"].flatMap { $0.isEmpty ? nil : $0 }) }
        case "session": return params["id"].map { .session(id: $0) }
        case "booking": return params["id"].map { .booking(id: $0, token: query["t"].flatMap { $0.isEmpty ? nil : $0 }) }
        case "messages": return .messages
        case "conversation": return params["id"].map { .conversation(id: $0) }
        case "notifications": return .notifications
        case "settings": return .settings
        case "settingsAccount": return .account
        case "settingsFamily": return .family(welcome: query["welcome"] != nil)
        case "settingsBusiness": return .business(welcome: query["welcome"] != nil)
        case "settingsPayments": return .payments
        case "settingsGettingPaid": return .gettingPaid
        case "settingsPayouts": return .payouts(returned: query["returned"] != nil || query["refresh"] != nil)
        case "onboarding": return .onboarding
        case "schedule": return .schedule
        case "calendar": return .coachCalendar(view: query["view"].flatMap { $0.isEmpty ? nil : $0 })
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
                                                time: query["time"].flatMap { $0.isEmpty ? nil : $0 })
        case "lessonNew": return .newLesson(date: query["date"].flatMap { $0.isEmpty ? nil : $0 },
                                            time: query["time"].flatMap { $0.isEmpty ? nil : $0 })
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
            if let payment = query["payment"], !payment.isEmpty { return .moneyPayment(id: payment) }
            return .money(month: query["month"].flatMap { $0.isEmpty ? nil : $0 })
        case "verifyPhone": return .account
        case "levelGate": return .account
        case "settingsCalendar": return .calendar
        case "hosting": return .hosting(kind: query["kind"].flatMap { $0.isEmpty ? nil : $0 })
        case "eventNew": return .newEvent(kind: query["kind"].flatMap { $0.isEmpty ? nil : $0 }, date: query["date"].flatMap { $0.isEmpty ? nil : $0 })
        case "eventEdit": return params["id"].map { .editEvent(id: $0) }
        case "eventManage": return params["id"].map { .manageEvent(id: $0, tab: query["tab"].flatMap { $0.isEmpty ? nil : $0 }) }
        case "eventAttendance": return params["id"].flatMap { id in params["dayId"].map { .eventAttendance(eventId: id, dayId: $0) } }
        case "event": return params["id"].map { .event(id: $0, option: query["option"].flatMap { $0.isEmpty ? nil : $0 }, partner: query["partner"].flatMap { $0.isEmpty ? nil : $0 }) }
        case "eventDraw": return params["id"].flatMap { id in params["optionId"].map { .draw(eventId: id, optionId: $0) } }
        case "registration": return params["id"].map { .registration(id: $0, token: query["t"].flatMap { $0.isEmpty ? nil : $0 }) }
        default: return nil
        }
    }

    public var path: String {
        switch self {
        case .home: "/today"
        case .find: "/find"
        case .provider(let slug, let invite): "/p/\(slug)" + (invite.map { "?invite=\($0)" } ?? "")
        case .player(let userId): "/players/\(userId)"
        case .qrConnect(let code): code?.path ?? "/q"
        case .session(let id): "/s/\(id)"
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
        case .myProgress: "/me/progress"
        case .family(_, let kid): "/settings/family" + (kid.map { "#\($0)" } ?? "")
        case .business: "/settings/business"
        case .payments: "/settings/payments"
        case .payouts: "/settings/payouts"
        case .gettingPaid: "/settings/getting-paid"
        case .howIGetPaid(let host), .howIGetPaidEditor(let host): host.link.path
        case .onboarding: "/onboarding"
        case .schedule: "/schedule"
        case .coachCalendar(let view): "/calendar" + (view.map { "?view=\($0)" } ?? "")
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
        case .newOffering(let kind, let date, let time): "/offerings/new" + Self.query(["kind": kind, "date": date, "time": time])
        case .newLesson(let date, let time): "/lessons/new" + Self.query(["date": date, "time": time])
        case .offering(let id): "/offerings/\(id)"
        case .series(let id): "/series/\(id)"
        case .crew: "/crew"
        case .students: "/students"
        case .invite: "/crew"
        case .aiConnect: "/connect"
        case .publicEdit: "/me/public-page"
        case .myPageEdit: "/me/my-page/edit"
        case .prices: "/me/prices"
        case .cancelRules: "/me/cancel-rules"
        case .myPublicPage: "/me/public"
        case .student(let id): "/crew/\(id)"
        case .packEditor(let id, _): "/packs/" + (id ?? "new")
        case .money(let month): "/money" + (month.map { "?month=\($0)" } ?? "")
        case .moneyPayment(let id): "/money?payment=\(id)"
        case .calendar: "/settings/calendar"
        case .hosting(let kind): "/events" + (kind.map { "?kind=\($0)" } ?? "")
        case .newEvent(let kind, let date): "/events/new" + Self.query(["kind": kind, "date": date])
        case .editEvent(let id): "/events/\(id)/edit"
        case .manageEvent(let id, let tab): "/events/\(id)" + (tab.map { "?tab=\($0)" } ?? "")
        case .eventAttendance(let eventId, let dayId): "/events/\(eventId)/days/\(dayId)"
        case .eventDay(let eventId, let dayId): "/events/\(eventId)/days/\(dayId)"
        case .event(let id, let option, let partner):
            "/e/\(id)" + ([option.map { "option=\($0)" }, partner.map { "partner=\($0)" }].compactMap { $0 }.joined(separator: "&").nonEmpty.map { "?\($0)" } ?? "")
        case .draw(let eventId, let optionId): "/e/\(eventId)/draws/\(optionId)"
        case .registration(let id, let token): "/r/\(id)" + (token.map { "?t=\($0)" } ?? "")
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
