import Foundation

public final class APIClient: Sendable {
    public let baseURL: URL
    let session: URLSession
    let token: @Sendable () async -> String?
    let refresh: (@Sendable () async throws(APIError) -> String?)?
    let refused: (@Sendable (APIError) async -> Void)?
    let askAgain: (@Sendable (String) async -> Bool)?
    let signIn: (@Sendable () async -> Int)?
    let wishes = WishBooks()
    private let serverClock = ServerClock()

    public init(baseURL: URL, session: URLSession = APIClient.makeSession(), token: @escaping @Sendable () async -> String?,
                refresh: (@Sendable () async throws(APIError) -> String?)? = nil, refused: (@Sendable (APIError) async -> Void)? = nil,
                askAgain: (@Sendable (String) async -> Bool)? = nil, signIn: (@Sendable () async -> Int)? = nil) {
        self.baseURL = baseURL
        self.session = session
        self.token = token
        self.refresh = refresh
        self.refused = refused
        self.askAgain = askAgain
        self.signIn = signIn
    }

    public func keepWishes(of user: String, signIn: Int) { wishes.belong(to: user, signIn: signIn) }

    public func serverNow() -> Date { serverClock.now() }

    public static func makeSession(configuration: URLSessionConfiguration = .ephemeral) -> URLSession {
        configuration.httpCookieStorage = nil
        configuration.httpShouldSetCookies = false
        configuration.httpCookieAcceptPolicy = .never
        configuration.urlCache = nil
        configuration.requestCachePolicy = .reloadIgnoringLocalCacheData
        configuration.timeoutIntervalForRequest = 30
        return URLSession(configuration: configuration)
    }

    public func run<Input, Output>(_ call: Call<Input, Output>, _ input: Input, idempotencyKey: String? = nil, headers: [String: String] = [:], stillCurrent: (@Sendable () async -> Bool)? = nil) async throws(APIError) -> Output {
        let person = await signIn?()
        if let stillCurrent {
            guard !Task.isCancelled, await stillCurrent(), !Task.isCancelled else { throw .superseded }
        }
        do throws(APIError) {
            return try await sendOperation(operation: call.operation, payload: try operationPayload(input, operation: call.operation), key: idempotencyKey, headers: headers, person: person, allowsRefresh: stillCurrent == nil, bound: stillCurrent)
        } catch {
            await refused?(error)
            throw error
        }
    }

    public func runOnce<Input, Output>(_ call: Call<Input, Output>, _ input: Input, idempotencyKey: String? = nil, headers: [String: String] = [:]) async throws(APIError) -> Output {
        let person = await signIn?()
        return try await sendOperation(operation: call.operation, payload: try operationPayload(input, operation: call.operation), key: idempotencyKey, headers: headers, person: person, allowsRefresh: false)
    }

    public func allPages<Item: Decodable & Sendable, Input: Encodable & Sendable>(_ operation: Operation, _ input: Input, headers: [String: String] = [:], stillCurrent: (@Sendable () async -> Bool)? = nil) async throws(APIError) -> [Item] {
        let person = await signIn?()
        if let stillCurrent {
            guard !Task.isCancelled, await stillCurrent(), !Task.isCancelled else { throw .superseded }
        }
        let base = try operationPayload(input, operation: operation)
        var items: [Item] = []
        var cursor: String?
        repeat {
            var payload = base
            if let cursor { payload["cursor"] = cursor }
            let page: Page<Item> = try await sendOperation(operation: operation, payload: payload, key: nil, headers: headers, person: person, allowsRefresh: stillCurrent == nil, bound: stillCurrent)
            items.append(contentsOf: page.items)
            cursor = page.nextCursor
        } while cursor != nil
        return items
    }

    public func allPagesWithMonths<Item: Decodable & Sendable, Input: Encodable & Sendable>(_ operation: Operation, _ input: Input, headers: [String: String] = [:], stillCurrent: (@Sendable () async -> Bool)? = nil) async throws(APIError) -> (items: [Item], months: [PastMonth]) {
        let person = await signIn?()
        if let stillCurrent {
            guard !Task.isCancelled, await stillCurrent(), !Task.isCancelled else { throw .superseded }
        }
        let base = try operationPayload(input, operation: operation)
        var items: [Item] = []
        var months: [PastMonth] = []
        var cursor: String?
        repeat {
            var payload = base
            if let cursor { payload["cursor"] = cursor }
            let page: Page<Item> = try await sendOperation(operation: operation, payload: payload, key: nil, headers: headers, person: person, allowsRefresh: stillCurrent == nil, bound: stillCurrent)
            items.append(contentsOf: page.items)
            if cursor == nil, let first = page.months { months = first }
            cursor = page.nextCursor
        } while cursor != nil
        return (items, months)
    }

    public func runAction<Response: Decodable & Sendable>(_ method: String, _ path: String, _ body: JSONValue?, as: Response.Type = Response.self, activity: Bool = true) async throws(APIError) -> Response {
        let person = await signIn?()
        let data: Data?
        if let body {
            do { data = try JSONEncoder().encode(body) } catch { throw .decoding(path, error, status: 0) }
        } else {
            data = nil
        }
        let upper = method.uppercased()
        let wish = "action\n\(upper) \(path)\n\(Wishes.fingerprint(data: data ?? Data()))"
        return try await answer(for: person) { () async throws(APIError) -> Response in
            guard upper != "GET" else {
                return try await sendAction(method: method, path: path, data: data, person: person, outgoing: [:], activity: activity)
            }
            return try await once(wish, first: nil, person: person, bound: nil) { sendKey in
                try await sendAction(method: method, path: path, data: data, person: person, outgoing: ["Idempotency-Key": sendKey], activity: activity)
            }
        }
    }

    public func runPrivate<Input, Output>(_ call: Call<Input, Output>, _ input: Input, stillCurrent: @escaping @Sendable () async -> Bool) async throws(APIError) -> Output {
        let person = await signIn?()
        guard !Task.isCancelled, await stillCurrent(), !Task.isCancelled else { throw .superseded }
        do throws(APIError) {
            return try await sendOperation(operation: call.operation, payload: try operationPayload(input, operation: call.operation), key: nil, headers: [:], person: person, allowsRefresh: false, activity: false, bound: stillCurrent)
        } catch {
            if error.isSuperseded { throw error }
            throw APIError(code: error.isUnauthorized ? "unauthorized" : "unavailable", message: APIError.fallbackMessage, status: error.status).stamped(error.person)
        }
    }

    public func privateQRPhoto(_ path: String, stillCurrent: @Sendable () async -> Bool) async -> Data? {
        guard path.wholeMatch(of: /\/api\/photos\/pho_[0-9a-f]{32}/) != nil else { return nil }
        let bearer = await token()
        guard let bearer, !Task.isCancelled, await stillCurrent(), !Task.isCancelled else { return nil }
        let store = PhotoStore(origin: baseURL, token: { bearer })
        return await store.data(for: baseURL.appending(path: path), cache: false)
    }

    public func devSignIn(email: String, verify: Bool? = nil, devKey: String? = nil, ttlSeconds: Int? = nil) async throws(APIError) -> AuthSession {
        struct Body: Encodable { let email: String; let verify: Bool?; let ttlSeconds: Int? }
        let body: Data
        do { body = try VamoJSON.encoder().encode(Body(email: email, verify: verify, ttlSeconds: ttlSeconds)) } catch { throw .decoding("auth.dev", error, status: 0) }
        let headers = devKey.map { ["x-vamo-dev-key": $0] } ?? [:]
        let reply: DevAuthReply = try await post(path: "api/auth/dev", body: body, label: "auth.dev", bearer: nil, headers: headers)
        return reply.data
    }

    public func devSignInPhone(phone: String, verify: Bool? = nil, devKey: String? = nil, ttlSeconds: Int? = nil) async throws(APIError) -> AuthSession {
        struct Body: Encodable { let phone: String; let verify: Bool?; let ttlSeconds: Int? }
        let body: Data
        do { body = try VamoJSON.encoder().encode(Body(phone: phone, verify: verify, ttlSeconds: ttlSeconds)) } catch { throw .decoding("auth.dev", error, status: 0) }
        let headers = devKey.map { ["x-vamo-dev-key": $0] } ?? [:]
        let reply: DevAuthReply = try await post(path: "api/auth/dev", body: body, label: "auth.dev", bearer: nil, headers: headers)
        return reply.data
    }

    func post<T: Decodable>(path: String, body: Data, label: String, bearer: String?, headers: [String: String] = [:], privateQR: Bool = false) async throws(APIError) -> T {
        try await request(method: "POST", path: path, query: [], body: body, label: label, bearer: bearer, headers: headers, activity: !privateQR)
    }

    func request<T: Decodable>(method: String, path: String, query: [URLQueryItem], body: Data?, label: String, bearer: String?, headers: [String: String] = [:], activity: Bool = true, retryLost: Bool = true) async throws(APIError) -> T {
        var address = baseURL.absoluteString
        while address.hasSuffix("/") { address.removeLast() }
        let joined = path.hasPrefix("/") ? address + path : address + "/" + path
        var components = URLComponents(string: joined)
        if !query.isEmpty {
            var items = components?.queryItems ?? []
            items.append(contentsOf: query)
            components?.queryItems = items
        }
        guard let url = components?.url else { throw .decoding(label, NSError(domain: "VamoKit", code: 0), status: 0) }
        var request = URLRequest(url: url)
        for (name, value) in headers { request.setValue(value, forHTTPHeaderField: name) }
        request.httpMethod = method
        request.httpBody = body
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        if let bearer { request.setValue("Bearer \(bearer)", forHTTPHeaderField: "Authorization") }
        if activity {
            for (name, value) in await ActivityLog.shared.headers(requestId: UUID().uuidString.lowercased()) { request.setValue(value, forHTTPHeaderField: name) }
        } else if method == "POST" {
            request.setValue("no-store", forHTTPHeaderField: "Cache-Control")
        }

        let data: Data
        let response: URLResponse
        do {
            (data, response) = try await session.data(for: request)
        } catch {
            guard retryLost, Self.retryReadOnce(method: method, path: path, error: error) else {
                if activity { await ActivityLog.shared.record(kind: "error", name: "command.network", code: "network", props: ["command": label]) }
                throw .network(error)
            }
            do {
                (data, response) = try await session.data(for: request)
            } catch {
                if activity { await ActivityLog.shared.record(kind: "error", name: "command.network", code: "network", props: ["command": label]) }
                throw .network(error)
            }
        }
        if let http = response as? HTTPURLResponse, let stamp = http.value(forHTTPHeaderField: "Date") {
            serverClock.note(header: stamp, receivedAt: Date())
        }
        return try Self.decode(data, status: (response as? HTTPURLResponse)?.statusCode ?? 0, label: label)
    }

    static func retryReadOnce(method: String, path: String, error: Error) -> Bool {
        guard (error as? URLError)?.code == .networkConnectionLost else { return false }
        if method.uppercased() == "GET" { return true }
        guard method.uppercased() == "POST" else { return false }
        let last = path.split(separator: "/").last.map(String.init) ?? ""
        if ["quote", "quotes", "preview", "search"].contains(last) { return true }
        if last.hasSuffix("-preview") { return true }
        return path.hasSuffix("/qr/resolve") || path.hasSuffix("/username-suggestions")
    }
}
extension APIClient {
    private func sendAction<Response: Decodable & Sendable>(method: String, path: String, data: Data?, person: Int?, outgoing: [String: String], activity: Bool) async throws(APIError) -> Response {
        let bearer = await token()
        if bearer != nil { await ActivityLog.shared.use(token: token) }
        return try await send(as: person, bearer: bearer, refreshing: true) { (token: String?) async throws(APIError) -> Response in
            try await request(method: method, path: path, query: [], body: data, label: path, bearer: token, headers: outgoing, activity: activity)
        }
    }

    private func answer<Output>(for person: Int?, _ work: () async throws(APIError) -> Output) async throws(APIError) -> Output {
        let result: Result<Output, APIError>
        do throws(APIError) { result = .success(try await work()) } catch let failure { result = .failure(failure.stamped(person)) }
        guard await signIn?() == person else { throw .superseded }
        return try result.get()
    }

    private func send<Output>(as person: Int?, bearer: String?, refreshing: Bool, _ attempt: (String?) async throws(APIError) -> Output) async throws(APIError) -> Output {
        guard await signIn?() == person else { throw .superseded }
        do throws(APIError) {
            return try await attempt(bearer)
        } catch where error.isUnauthorized {
            guard await signIn?() == person else { throw .superseded }
            if let latest = await token(), latest != bearer {
                return try await attempt(latest)
            }
            guard refreshing, bearer != nil, let refresh else { throw error }
            let renewed: Result<String?, APIError>
            do throws(APIError) { renewed = .success(try await refresh()) } catch let failure { renewed = .failure(failure) }
            guard await signIn?() == person else { throw .superseded }
            guard let fresh = try renewed.get(), fresh != bearer else { throw error }
            return try await attempt(fresh)
        }
    }

    func operationPayload<Input: Encodable>(_ input: Input, operation: Operation) throws(APIError) -> [String: Any] {
        let data: Data
        do { data = try VamoJSON.encoder().encode(input) } catch { throw .decoding(operation.name, error, status: 0) }
        do {
            guard let dict = try JSONSerialization.jsonObject(with: data) as? [String: Any] else { throw operationFault(operation, "input is not an object") }
            return dict
        } catch let error as APIError { throw error } catch { throw .decoding(operation.name, error, status: 0) }
    }

    func operationFault(_ operation: Operation, _ text: String) -> APIError {
        .decoding(operation.name, NSError(domain: "VamoKit", code: 0, userInfo: [NSLocalizedDescriptionKey: text]), status: 0)
    }

    private func sendOperation<Output: Decodable>(operation: Operation, payload: [String: Any], key: String?, headers: [String: String], person: Int?, allowsRefresh: Bool, activity: Bool = true, bound: (@Sendable () async -> Bool)? = nil) async throws(APIError) -> Output {
        try await answer(for: person) { () async throws(APIError) -> Output in
            guard operation.idempotent else {
                return try await requestAttempt(operation: operation, payload: payload, key: nil, headers: headers, person: person, allowsRefresh: allowsRefresh, activity: activity, bound: bound)
            }
            let given = key ?? (operation.headerFields.contains("requestId") ? payload["requestId"] as? String : nil)
            let wish = given.map { "given\n\($0)" } ?? "\(operation.name)\n\(Wishes.fingerprint(payload))"
            return try await once(wish, first: given, person: person, bound: bound) { sendKey in
                try await requestAttempt(operation: operation, payload: payload, key: sendKey, headers: headers, person: person, allowsRefresh: allowsRefresh, activity: activity, bound: bound)
            }
        }
    }

    private func requestAttempt<Output: Decodable>(operation: Operation, payload: [String: Any], key: String?, headers: [String: String], person: Int?, allowsRefresh: Bool, activity: Bool, bound: (@Sendable () async -> Bool)?) async throws(APIError) -> Output {
        var attempts = 0
        while true {
            do {
                if operation.paged {
                    return try await requestOperation(operation: operation, payload: payload, key: key, headers: headers, person: person, allowsRefresh: allowsRefresh && bound == nil, activity: activity, bound: bound)
                }
                let whole: Answer<Output> = try await requestOperation(operation: operation, payload: payload, key: key, headers: headers, person: person, allowsRefresh: allowsRefresh && bound == nil, activity: activity, bound: bound)
                return whole.value
            } catch {
                if Task.isCancelled { throw .superseded }
                if operation.idempotent, error.code == "conflict", error.reason == "still_running", attempts < 5 {
                    attempts += 1
                    let wait = error.detailNumber("retryAfterSeconds") ?? 1
                    try? await Task.sleep(nanoseconds: UInt64(max(wait, 0)) * 1_000_000_000)
                    guard await signIn?() == person else { throw .superseded }
                    continue
                }
                throw error
            }
        }
    }

    private func requestOperation<Output: Decodable>(operation: Operation, payload: [String: Any], key: String?, headers: [String: String], person: Int?, allowsRefresh: Bool, activity: Bool, bound: (@Sendable () async -> Bool)?) async throws(APIError) -> Output {
        var path = operation.path
        for field in operation.pathFields {
            guard let value = payload[field] else { throw operationFault(operation, "missing path field \(field)") }
            path = path.replacingOccurrences(of: "{\(field)}", with: escapePath(String(describing: value)))
        }
        var query: [URLQueryItem] = []
        for field in operation.queryFields {
            guard let value = payload[field], !(value is NSNull) else { continue }
            if let list = value as? [Any] {
                query.append(contentsOf: list.map { URLQueryItem(name: field, value: queryValue($0)) })
            } else {
                query.append(URLQueryItem(name: field, value: queryValue(value)))
            }
        }
        var outgoing = headers
        if operation.headerFields.contains("token"), let token = payload["token"] as? String {
            outgoing["X-Link-Token"] = token
        }
        if operation.idempotent, let key {
            outgoing["Idempotency-Key"] = key
        }
        let body: Data?
        if operation.hasBody {
            var dict = payload
            for field in operation.pathFields + operation.queryFields { dict.removeValue(forKey: field) }
            if operation.headerFields.contains("token") { dict.removeValue(forKey: "token") }
            if operation.idempotent { dict.removeValue(forKey: "requestId") }
            do { body = try JSONSerialization.data(withJSONObject: dict) } catch { throw .decoding(operation.name, error, status: 0) }
        } else {
            body = nil
        }
        let bearer = await token()
        if let bound {
            guard !Task.isCancelled, await bound(), !Task.isCancelled else { throw .superseded }
            guard bearer != nil else { throw APIError(code: "unauthorized", message: "Please sign in.", status: 401) }
        }
        if bearer != nil { await ActivityLog.shared.use(token: token) }
        return try await send(as: person, bearer: bearer, refreshing: allowsRefresh) { (token: String?) async throws(APIError) -> Output in
            try await request(method: operation.method.rawValue.uppercased(), path: path, query: query, body: body, label: operation.name, bearer: token, headers: outgoing, activity: activity, retryLost: bound == nil)
        }
    }

    private func once<Output>(_ wish: String, first: String?, person: Int?, bound: (@Sendable () async -> Bool)?, send: (String) async throws -> Output) async throws(APIError) -> Output {
        let mine = wishes.book(of: person)
        let key: String
        if let unsure = mine.unsureError(wish) {
            let again = await askAgain?(unsure.message) ?? false
            guard await signIn?() == person, await bound?() ?? true else { throw .superseded }
            guard again else { throw unsure }
            key = mine.renew(wish)
        } else {
            key = mine.key(wish, first: first)
        }
        do {
            let answer = try await send(key)
            mine.forget(wish, key: key)
            return answer
        } catch let error as APIError {
            if error.isUnsure { mine.markUnsure(wish, key: key, error: error) }
            throw Task.isCancelled ? .superseded : error
        } catch {
            throw .network(error)
        }
    }

    func queryValue(_ value: Any) -> String {
        guard let number = value as? NSNumber else { return String(describing: value) }
        let isBool = ["c", "B"].contains(String(cString: number.objCType))
        return isBool ? (number.boolValue ? "true" : "false") : number.stringValue
    }

    func escapePath(_ value: String) -> String {
        value.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed.subtracting(CharacterSet(charactersIn: "/"))) ?? value
    }

    private struct DevAuthReply: Decodable { let data: AuthSession }
    struct ErrorBody: Decodable {
        let error: Failure
        struct Failure: Decodable {
            let code: String
            let message: String
            let details: JSONValue?
        }
    }

    static func decode<T: Decodable>(_ data: Data, status: Int, label: String) throws(APIError) -> T {
        let decoder = VamoJSON.decoder()
        guard (200..<300).contains(status) else {
            if let failure = try? decoder.decode(ErrorBody.self, from: data) {
                throw APIError(code: failure.error.code, message: failure.error.message, status: status, details: failure.error.details)
            }
            throw APIError(code: "internal", message: APIError.fallbackMessage, status: status)
        }
        let body = data.isEmpty ? Data("null".utf8) : data
        do { return try decoder.decode(T.self, from: body) } catch { throw .decoding(label, error, status: status) }
    }
}

final class ServerClock: @unchecked Sendable {
    private let lock = NSLock()
    private var offset: TimeInterval = 0

    func note(header: String, receivedAt: Date) {
        guard let server = Self.httpDate(header) else { return }
        lock.withLock { offset = server.timeIntervalSince(receivedAt) }
    }

    func now() -> Date {
        Date().addingTimeInterval(lock.withLock { offset })
    }

    static func httpDate(_ header: String) -> Date? {
        let format = DateFormatter()
        format.locale = Locale(identifier: "en_US_POSIX")
        format.timeZone = TimeZone(identifier: "GMT")
        format.dateFormat = "EEE, dd MMM yyyy HH:mm:ss zzz"
        return format.date(from: header)
    }
}


