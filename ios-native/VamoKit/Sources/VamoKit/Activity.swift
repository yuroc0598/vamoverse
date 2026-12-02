import Foundation

public enum Activity {
    public static func configure(baseURL: URL, appVersion: String) { Task { await ActivityLog.shared.configure(baseURL: baseURL, appVersion: appVersion) } }
    public static func screen(_ link: AppLink?, tab: String) { Task { await ActivityLog.shared.screen(link?.activityScreen ?? (tab, [:])) } }
    public static func tap(_ name: String) { Task { await ActivityLog.shared.tap(name) } }
    public static func error(code: String, name: String = "toast.error") { Task { await ActivityLog.shared.record(kind: "error", name: name, code: code) } }
    public static func crash(_ name: String, props: [String: String] = [:]) { Task { await ActivityLog.shared.record(kind: "crash", name: name, props: props) } }
    public static func background() { Task { await ActivityLog.shared.background() } }
    public static func foreground() { Task { await ActivityLog.shared.foreground() } }
}

public actor ActivityLog {
    public static let shared = ActivityLog()

    struct Event: Encodable, Equatable {
        let kind: String
        let name: String
        let ts: Int
        var screen: String?
        var durationMs: Int?
        var code: String?
        var requestId: String?
        var props: [String: String]?
    }

    private struct Batch: Encodable {
        let source = "ios"
        let sessionId: String
        let appVersion: String?
        let events: [Event]
    }

    static let batchSize = 50
    static let flushSeconds: UInt64 = 10
    static let tapLinkSeconds: TimeInterval = 3
    static let newSessionAfter: TimeInterval = 30 * 60

    private(set) var queue: [Event] = []
    private(set) var sessionId = UUID().uuidString.lowercased()
    private(set) var off = false
    private var baseURL: URL?
    private var appVersion: String?
    private var token: (@Sendable () async -> String?)?
    private var lastTap: (id: String, at: Date)?
    private var current: (name: String, since: Date)?
    private var backgroundedAt: Date?
    private var flushTask: Task<Void, Never>?
    private let session: URLSession
    private let now: @Sendable () -> Date

    init(session: URLSession = APIClient.makeSession(), now: @escaping @Sendable () -> Date = Date.init) {
        self.session = session
        self.now = now
    }

    func configure(baseURL: URL, appVersion: String) {
        self.baseURL = baseURL
        self.appVersion = appVersion
    }

    func use(token: @escaping @Sendable () async -> String?) {
        self.token = token
    }

    public func headers(requestId: String) -> [String: String] {
        var headers = ["x-request-id": requestId, "x-vamo-session": sessionId]
        if let appVersion { headers["x-vamo-app"] = appVersion }
        if let lastTap, now().timeIntervalSince(lastTap.at) <= Self.tapLinkSeconds { headers["x-vamo-action"] = lastTap.id }
        return headers
    }

    func screen(_ screen: (name: String, props: [String: String])) {
        let at = now()
        guard current?.name != screen.name || !screen.props.isEmpty else { return }
        let before = current
        current = (screen.name, at)
        record(kind: "screen", name: "screen", screen: screen.name, durationMs: before.map { Int(at.timeIntervalSince($0.since) * 1000) }, props: screen.props)
    }

    func tap(_ name: String) {
        let id = UUID().uuidString.lowercased()
        lastTap = (id, now())
        record(kind: "tap", name: name, requestId: id)
    }

    func record(kind: String, name: String, screen: String? = nil, durationMs: Int? = nil, code: String? = nil, requestId: String? = nil, props: [String: String] = [:]) {
        guard !off else { return }
        queue.append(Event(kind: kind, name: name, ts: Int(now().timeIntervalSince1970 * 1000), screen: screen ?? current?.name, durationMs: durationMs, code: code, requestId: requestId, props: props.isEmpty ? nil : props))
        if queue.count >= Self.batchSize { Task { await flush() } }
        else if flushTask == nil {
            flushTask = Task { [weak self] in
                try? await Task.sleep(nanoseconds: Self.flushSeconds * 1_000_000_000)
                await self?.flush()
            }
        }
    }

    func background() async {
        backgroundedAt = now()
        await flush()
    }

    func foreground() {
        if let backgroundedAt, now().timeIntervalSince(backgroundedAt) > Self.newSessionAfter {
            sessionId = UUID().uuidString.lowercased()
            current = nil
        }
        backgroundedAt = nil
    }

    func flush() async {
        flushTask?.cancel()
        flushTask = nil
        guard !off, let baseURL, !queue.isEmpty else { return }
        let events = Array(queue.prefix(Self.batchSize))
        queue.removeFirst(events.count)
        var request = URLRequest(url: baseURL.appending(path: "api/log"))
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        if let bearer = await token?() { request.setValue("Bearer \(bearer)", forHTTPHeaderField: "Authorization") }
        guard let body = try? JSONEncoder().encode(Batch(sessionId: sessionId, appVersion: appVersion, events: events)) else { return }
        request.httpBody = body
        if let (_, response) = try? await session.data(for: request), (response as? HTTPURLResponse)?.statusCode == 404 {
            off = true
            queue = []
        }
        if !queue.isEmpty { await flush() }
    }
}

extension AppLink {
    private static let hiddenParams: Set<String> = ["slug", "token", "code", "t"]

    public var activityScreen: (name: String, props: [String: String]) {
        let pathOnly = String(path.split(separator: "?", maxSplits: 1).first ?? "")
        let segments = pathOnly.split(separator: "/").map(String.init)
        for route in Self.routes {
            let pattern = route.pattern.split(separator: "/").map(String.init)
            guard pattern.count == segments.count else { continue }
            var props: [String: String] = [:]
            guard zip(pattern, segments).allSatisfy({ p, s in
                if p.hasPrefix(":") {
                    let key = String(p.dropFirst())
                    if !Self.hiddenParams.contains(key), s.wholeMatch(of: /[a-z]{3}_[A-Za-z0-9]{1,40}/) != nil { props[key] = s }
                    return true
                }
                return p == s
            }) else { continue }
            return (route.screen, props)
        }
        let first = segments.first ?? "home"
        return (first.wholeMatch(of: /[A-Za-z][A-Za-z0-9]{0,40}/) != nil ? first : "other", [:])
    }
}
