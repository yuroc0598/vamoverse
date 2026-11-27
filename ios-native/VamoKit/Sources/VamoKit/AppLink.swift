import Foundation

public enum AppLink: Hashable, Sendable {
    case home
    case find
    case provider(slug: String)
    case session(id: String)
    case booking(id: String, token: String?)
    case messages
    case conversation(id: String)
    case notifications
    case settings
    case account
    case family(welcome: Bool)
    case business(welcome: Bool)
    case payments
    case payouts(returned: Bool)
    case gettingPaid
    case onboarding
    case schedule
    case manageSession(id: String)
    case newOffering
    case offering(id: String)
    case crew
    case money(month: String? = nil)
    case calendar
    case hosting
    case newEvent(kind: String? = nil)
    case editEvent(id: String)
    case manageEvent(id: String, tab: String? = nil)
    case eventAttendance(eventId: String, dayId: String)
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
        var segments = components.path.split(separator: "/").map(String.init)
        if components.scheme == "vamoverse", let host = components.host { segments.insert(host, at: 0) }
        let query = Dictionary(components.queryItems?.map { ($0.name, $0.value ?? "") } ?? [], uniquingKeysWith: { first, _ in first })
        let path = "/" + segments.joined(separator: "/")

        for route in routes {
            let pattern = route.pattern.split(separator: "/").map(String.init)
            guard pattern.count == segments.count else { continue }
            var params: [String: String] = [:]
            guard zip(pattern, segments).allSatisfy({ p, s in
                if p.hasPrefix(":") { params[String(p.dropFirst())] = s.removingPercentEncoding ?? s; return true }
                return p == s
            }) else { continue }
            return destination(screen: route.target == "native" ? route.screen : "safari", params: params, query: query) ?? .web(path: link.hasPrefix("/") ? link : path)
        }
        return .web(path: link.hasPrefix("/") ? link : path)
    }

    static func destination(screen: String, params: [String: String], query: [String: String]) -> AppLink? {
        switch screen {
        case "home", "today": return .home
        case "find": return .find
        case "provider": return params["slug"].map { .provider(slug: $0) }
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
        case "sessionManage": return params["id"].map { .manageSession(id: $0) }
        case "offeringNew": return .newOffering
        case "offering": return params["id"].map { .offering(id: $0) }
        case "crew": return .crew
        case "money": return .money(month: query["month"].flatMap { $0.isEmpty ? nil : $0 })
        case "verifyPhone", "levelGate": return .account
        case "settingsCalendar": return .calendar
        case "hosting": return .hosting
        case "eventNew": return .newEvent(kind: query["kind"].flatMap { $0.isEmpty ? nil : $0 })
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
        case .provider(let slug): "/p/\(slug)"
        case .session(let id): "/s/\(id)"
        case .booking(let id, let token): "/b/\(id)" + (token.map { "?t=\($0)" } ?? "")
        case .messages: "/messages"
        case .conversation(let id): "/messages/\(id)"
        case .notifications: "/notifications"
        case .settings: "/settings"
        case .account: "/settings/account"
        case .family: "/settings/family"
        case .business: "/settings/business"
        case .payments: "/settings/payments"
        case .payouts: "/settings/payouts"
        case .gettingPaid: "/settings/getting-paid"
        case .onboarding: "/onboarding"
        case .schedule: "/schedule"
        case .manageSession(let id): "/sessions/\(id)"
        case .newOffering: "/offerings/new"
        case .offering(let id): "/offerings/\(id)"
        case .crew: "/crew"
        case .money(let month): "/money" + (month.map { "?month=\($0)" } ?? "")
        case .calendar: "/settings/calendar"
        case .hosting: "/events"
        case .newEvent(let kind): "/events/new" + (kind.map { "?kind=\($0)" } ?? "")
        case .editEvent(let id): "/events/\(id)/edit"
        case .manageEvent(let id, let tab): "/events/\(id)" + (tab.map { "?tab=\($0)" } ?? "")
        case .eventAttendance(let eventId, let dayId): "/events/\(eventId)/days/\(dayId)"
        case .event(let id, let option, let partner):
            "/e/\(id)" + ([option.map { "option=\($0)" }, partner.map { "partner=\($0)" }].compactMap { $0 }.joined(separator: "&").nonEmpty.map { "?\($0)" } ?? "")
        case .draw(let eventId, let optionId): "/e/\(eventId)/draws/\(optionId)"
        case .registration(let id, let token): "/r/\(id)" + (token.map { "?t=\($0)" } ?? "")
        case .web(let path): path
        }
    }
}

private extension String {
    var nonEmpty: String? { isEmpty ? nil : self }
}
