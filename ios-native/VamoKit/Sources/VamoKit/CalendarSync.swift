import Foundation
import Observation

public enum CalendarSyncCopy {
    public static let appleHeading = "Apple Calendar"
    public static let googleHeading = "Google Calendar"
    public static let outlookHeading = "Outlook"
    public static let outlookInstruction = "Copy the link. In Outlook on the web, go to Calendar → Add calendar → Subscribe from web, then paste it."
    public static let notConnected = "Not connected"
    public static let connected = "Connected"
    public static let subscribed = "Subscribed"
    public static let connect = "Connect"
    public static let `switch` = "Switch"
    public static let disconnect = "Disconnect"
    public static let chooseCalendar = "Choose a calendar"
    public static let copyLink = "Copy link"
}

public struct CalendarSyncLinks: Equatable, Sendable {
    public let apple: URL
    public let google: URL
    public let outlookCopy: URL

    public init(feed: CalendarFeed) {
        apple = feed.webcalUrl
        google = feed.googleUrl
        outlookCopy = feed.httpsUrl
    }
}

public enum CalendarSyncProvider: String, CaseIterable, Sendable, Identifiable {
    case apple, google, outlook

    public var id: String { rawValue }

    public var title: String {
        switch self {
        case .apple: CalendarSyncCopy.appleHeading
        case .google: CalendarSyncCopy.googleHeading
        case .outlook: CalendarSyncCopy.outlookHeading
        }
    }
}

extension CalendarSyncCopy {
    public static let done = "Done"
    public static let disconnectTitle = "Disconnect calendar?"
    public static let disconnectMessage = "Your bookings stay in Vamoverse."
    public static let back = "Back"
    public static let privateTitle = "Private calendar link"
    public static let privateBlurb = "Add your schedule to any other calendar app. Anyone with this link can see it."
    public static let resetTitle = "Make a new link?"
    public static let resetMessage = "The old one stops working in every calendar that uses it."
    public static let resetLink = "Reset link"
    public static let newLinkReady = "New link ready. The old one no longer works."
    public static let connectedToast = "Calendar connected."
    public static let disconnectedToast = "Calendar disconnected."
    public static let accessOff = "Calendar access is off. Turn it on in Settings to choose a calendar."
    public static let googleInstruction = "In Google Calendar, go to Other calendars → + → From URL, then paste it."
    public static let noCalendars = "No calendars available."
    public static let promiseLine = "Your lessons and bookings are added to the calendar you pick."

    public static func deletedCalendar(_ name: String) -> String { "The calendar \(name) isn’t on this iPhone any more. Choose another one." }

    public static func connectedLabel(_ name: String) -> String { "Connected · \(name)" }

    public static let tryAgain = "Try again"
    public static let denied = "Nothing was connected."
    public static let expired = "That took too long. Nothing was connected."
    public static let scope = "Both permissions are needed to add your lessons. Nothing was connected."
    public static let failed = "That didn’t work. Nothing was connected."
    public static let loadFailed = "Your calendars can’t be loaded right now."

    public static func signInAgain(_ name: String) -> String { "Sign in again · \(name)" }

    public static func goneNote(_ title: String, _ name: String) -> String { "The calendar \(name) isn’t in \(title) any more. Choose another one." }

    public static func notSetupNote(_ title: String) -> String { "\(title) isn’t set up yet. Nothing is connected." }

    public static func problemSentence(_ problem: String?) -> String {
        switch problem {
        case "denied": denied
        case "expired": expired
        case "scope": scope
        default: failed
        }
    }
}

public struct CalendarDeviceCalendar: Sendable, Equatable, Identifiable, Hashable {
    public let id: String
    public let title: String

    public init(id: String, title: String) {
        self.id = id
        self.title = title
    }
}

public enum ProviderFeedState: String, Decodable, Sendable, Equatable {
    case disconnected
    case linkReady = "link_ready"
    case subscribed
}

public struct ProviderFeedStatus: Decodable, Sendable, Equatable {
    public let feeds: [ProviderFeed]

    public struct ProviderFeed: Decodable, Sendable, Equatable {
        public let provider: String
        public let state: ProviderFeedState
    }

    public func state(of provider: CalendarSyncProvider) -> ProviderFeedState {
        feeds.first { $0.provider == provider.rawValue }?.state ?? .disconnected
    }
}

public struct ProviderFeedInput: Encodable, Sendable, Equatable {
    public let provider: String

    public init(provider: CalendarSyncProvider) {
        self.provider = provider.rawValue
    }
}

public struct ProviderFeedLink: Decodable, Sendable, Equatable {
    public let provider: String
    public let state: ProviderFeedState
    public let httpsUrl: URL
}

extension Call where Input == NoInput, Output == ProviderFeedStatus { public static var getCalendarFeeds: Self { .init(.getCalendarFeeds) } }

public struct DisconnectedFeed: Decodable, Sendable, Equatable {
    public let provider: String
    public let state: String
}
extension Call where Input == ProviderFeedInput, Output == DisconnectedFeed { public static var disconnectCalendarFeed: Self { .init(.disconnectCalendarFeed) } }
extension Call where Input == ProviderFeedInput, Output == ProviderFeedLink { public static var connectCalendarFeed: Self { .init(.connectCalendarFeed) } }

extension ProviderFeedLink: Identifiable {
    public var id: String { provider }
}

public enum SyncConnectionState: String, Decodable, Sendable, Equatable {
    case notConnected = "not_connected"
    case chooseCalendar = "choose_calendar"
    case connected
    case needsPermission = "needs_permission"
    case calendarGone = "calendar_gone"
}

public struct SyncConnection: Decodable, Sendable, Equatable {
    public let provider: String
    public let available: Bool
    public let state: SyncConnectionState
    public let calendarName: String?
    public let lastSyncedAt: String?
    public let note: String?
}

public struct SyncConnectionList: Decodable, Sendable, Equatable {
    public let providers: [SyncConnection]
}

public struct SyncCalendarOption: Decodable, Sendable, Equatable, Identifiable {
    public let ref: String
    public let name: String
    public let primary: Bool

    public var id: String { ref }
}

public struct SyncCalendarList: Decodable, Sendable, Equatable {
    public let calendars: [SyncCalendarOption]
}

public struct SyncAuthorization: Decodable, Sendable, Equatable {
    public let authorizeUrl: URL
    public let expiresAt: String
}

public struct SyncPathInput: Encodable, Sendable, Equatable {
    public let provider: String

    public init(_ provider: CalendarSyncProvider) {
        self.provider = provider.rawValue
    }
}

public struct SyncAuthorizeInput: Encodable, Sendable, Equatable {
    public let provider: String
    public let client: String

    public init(_ provider: CalendarSyncProvider) {
        self.provider = provider.rawValue
        self.client = "ios"
    }
}

public struct SyncGrantInput: Encodable, Sendable, Equatable {
    public let provider: String
    public let grant: String

    public init(_ provider: CalendarSyncProvider, grant: String) {
        self.provider = provider.rawValue
        self.grant = grant
    }
}

public struct SyncChooseInput: Encodable, Sendable, Equatable {
    public let provider: String
    public let calendar: String

    public init(_ provider: CalendarSyncProvider, calendar: String) {
        self.provider = provider.rawValue
        self.calendar = calendar
    }
}

public enum SyncConnectionCalls {
    public static let getConnections = Operation(name: "getSyncConnections", method: .get, path: "/v1/calendar/connections", pathFields: [], queryFields: [], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let authorize = Operation(name: "authorizeSyncConnection", method: .post, path: "/v1/calendar/connections/{provider}/authorization", pathFields: ["provider"], queryFields: [], headerFields: [], hasBody: true, idempotent: false, paged: false)
    public static let claim = Operation(name: "claimSyncGrant", method: .post, path: "/v1/calendar/connections/{provider}/grant", pathFields: ["provider"], queryFields: [], headerFields: [], hasBody: true, idempotent: false, paged: false)
    public static let listCalendars = Operation(name: "listSyncCalendars", method: .get, path: "/v1/calendar/connections/{provider}/calendars", pathFields: ["provider"], queryFields: [], headerFields: [], hasBody: false, idempotent: false, paged: false)
    public static let choose = Operation(name: "chooseSyncCalendar", method: .put, path: "/v1/calendar/connections/{provider}", pathFields: ["provider"], queryFields: [], headerFields: [], hasBody: true, idempotent: false, paged: false)
    public static let remove = Operation(name: "removeSyncConnection", method: .delete, path: "/v1/calendar/connections/{provider}", pathFields: ["provider"], queryFields: [], headerFields: [], hasBody: false, idempotent: false, paged: false)
}

extension Call where Input == NoInput, Output == SyncConnectionList { public static var getSyncConnections: Self { .init(SyncConnectionCalls.getConnections) } }
extension Call where Input == SyncAuthorizeInput, Output == SyncAuthorization { public static var authorizeSyncConnection: Self { .init(SyncConnectionCalls.authorize) } }
extension Call where Input == SyncGrantInput, Output == SyncConnection { public static var claimSyncGrant: Self { .init(SyncConnectionCalls.claim) } }
extension Call where Input == SyncPathInput, Output == SyncCalendarList { public static var listSyncCalendars: Self { .init(SyncConnectionCalls.listCalendars) } }
extension Call where Input == SyncChooseInput, Output == SyncConnection { public static var chooseSyncCalendar: Self { .init(SyncConnectionCalls.choose) } }
extension Call where Input == SyncPathInput, Output == SyncConnection { public static var removeSyncConnection: Self { .init(SyncConnectionCalls.remove) } }

public struct SyncAuthReturn: Sendable, Equatable {
    public let grant: String?
    public let problem: String?

    public init(grant: String?, problem: String?) {
        self.grant = grant
        self.problem = problem
    }
}

public func parseSyncAuthReturn(_ url: URL) -> SyncAuthReturn {
    let items = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems ?? []
    func value(_ name: String) -> String? { items.first { $0.name == name }?.value }
    return SyncAuthReturn(grant: value("grant"), problem: value("problem"))
}

public struct SyncChoice: Identifiable, Sendable, Hashable {
    public let provider: CalendarSyncProvider
    public let grant: String?
    public let problem: String?

    public init(provider: CalendarSyncProvider, grant: String? = nil, problem: String? = nil) {
        self.provider = provider
        self.grant = grant
        self.problem = problem
    }

    public var id: String { provider.rawValue }
}

public enum SyncChoiceMode: Sendable, Equatable {
    case loading
    case setup
    case problem(String)
    case permission
    case loadFailed
    case chooseFailed
    case list
}

@Observable
@MainActor
public final class SyncChoiceEngine {
    public private(set) var mode: SyncChoiceMode = .loading
    public private(set) var calendars: [SyncCalendarOption] = []
    public private(set) var active: String?
    public private(set) var choosingRef: String?
    public private(set) var busy = false

    public let provider: CalendarSyncProvider
    public let row: SyncConnection?
    private let api: APIClient
    private var grant: String?
    private var claimed: String?
    private let problem: String?
    private let onConnected: @MainActor () async -> Void

    public init(api: APIClient, provider: CalendarSyncProvider, row: SyncConnection?, grant: String?, problem: String?, onConnected: @escaping @MainActor () async -> Void) {
        self.api = api
        self.provider = provider
        self.row = row
        self.grant = grant
        self.problem = problem
        self.onConnected = onConnected
    }

    public func load() async {
        if let problem {
            mode = .problem(CalendarSyncCopy.problemSentence(problem))
            return
        }
        if row?.available == false {
            mode = .setup
            return
        }
        do {
            if let grant, grant != claimed {
                _ = try await api.run(.claimSyncGrant, SyncGrantInput(provider, grant: grant))
                claimed = grant
            }
            let list = try await api.run(.listSyncCalendars, SyncPathInput(provider))
            calendars = list.calendars
            active = row?.state == .connected ? row?.calendarName : nil
            mode = .list
        } catch {
            switch error.reason {
            case "grant_expired": mode = .problem(CalendarSyncCopy.expired)
            case "grant_other_account": mode = .problem(CalendarSyncCopy.denied)
            case "needs_permission": mode = .permission
            default: mode = .loadFailed
            }
        }
    }

    public func retry() {
        mode = .loading
        Task { await load() }
    }

    public var notice: String? {
        if let name = row?.calendarName, row?.state == .calendarGone {
            return CalendarSyncCopy.goneNote(provider.title, name)
        }
        return CalendarSyncCopy.promiseLine
    }

    public func pick(_ option: SyncCalendarOption) async {
        choosingRef = option.ref
        defer { choosingRef = nil }
        do {
            _ = try await api.run(.chooseSyncCalendar, SyncChooseInput(provider, calendar: option.ref))
            await onConnected()
        } catch {
            switch error.reason {
            case "needs_permission": mode = .permission
            case "calendar_gone": mode = .loading; await load()
            default: mode = .chooseFailed
            }
        }
    }

    public func reauthorize(authenticate: (URL) async throws -> URL) async {
        busy = true
        defer { busy = false }
        do {
            let auth = try await api.run(.authorizeSyncConnection, SyncAuthorizeInput(provider))
            let parsed = parseSyncAuthReturn(try await authenticate(auth.authorizeUrl))
            if let problem = parsed.problem {
                mode = .problem(CalendarSyncCopy.problemSentence(problem))
                return
            }
            grant = parsed.grant
            mode = .loading
            await load()
        } catch is CancellationError {
        } catch {
            mode = .problem(CalendarSyncCopy.failed)
        }
    }
}
