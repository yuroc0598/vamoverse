import Foundation

public final class APIClient: Sendable {
    public let baseURL: URL
    private let session: URLSession
    private let token: @Sendable () async -> String?
    private let refresh: (@Sendable () async throws(APIError) -> String?)?
    private let refused: (@Sendable (APIError) async -> Void)?

    public init(baseURL: URL, session: URLSession = APIClient.makeSession(), token: @escaping @Sendable () async -> String?,
                refresh: (@Sendable () async throws(APIError) -> String?)? = nil, refused: (@Sendable (APIError) async -> Void)? = nil) {
        self.baseURL = baseURL
        self.session = session
        self.token = token
        self.refresh = refresh
        self.refused = refused
    }

    public static func makeSession(configuration: URLSessionConfiguration = .ephemeral) -> URLSession {
        configuration.httpCookieStorage = nil
        configuration.httpShouldSetCookies = false
        configuration.httpCookieAcceptPolicy = .never
        configuration.urlCache = nil
        configuration.requestCachePolicy = .reloadIgnoringLocalCacheData
        configuration.timeoutIntervalForRequest = 30
        return URLSession(configuration: configuration)
    }

    public func run<Input, Output>(_ command: Command<Input, Output>, _ input: Input) async throws(APIError) -> Output {
        do throws(APIError) {
            return try await send(command, input)
        } catch {
            await refused?(error)
            throw error
        }
    }

    public func runOnce<Input, Output>(_ command: Command<Input, Output>, _ input: Input) async throws(APIError) -> Output {
        let body: Data
        do { body = try VamoJSON.encoder().encode(input) } catch { throw .decoding(command.name, error, status: 0) }
        let bearer = await token()
        if bearer != nil { await ActivityLog.shared.use(token: token) }
        return try await post(path: "api/commands/\(command.name)", body: body, label: command.name, bearer: bearer)
    }

    private func send<Input, Output>(_ command: Command<Input, Output>, _ input: Input) async throws(APIError) -> Output {
        let body: Data
        do { body = try VamoJSON.encoder().encode(input) } catch { throw .decoding(command.name, error, status: 0) }
        let bearer = await token()
        if bearer != nil { await ActivityLog.shared.use(token: token) }
        do {
            return try await post(path: "api/commands/\(command.name)", body: body, label: command.name, bearer: bearer)
        } catch where error.isUnauthorized && bearer != nil {
            guard let refresh, let fresh = try await refresh(), fresh != bearer else { throw error }
            return try await post(path: "api/commands/\(command.name)", body: body, label: command.name, bearer: fresh)
        }
    }

    public func run<Output>(_ command: Command<NoInput, Output>) async throws(APIError) -> Output {
        try await run(command, NoInput())
    }

    public func runBound<Input, Output>(_ command: Command<Input, Output>, _ input: Input, stillCurrent: @Sendable () async -> Bool) async throws(APIError) -> Output {
        let body: Data
        do { body = try VamoJSON.encoder().encode(input) } catch { throw .decoding(command.name, error, status: 0) }
        guard !Task.isCancelled, await stillCurrent(), !Task.isCancelled else { throw .superseded }
        let bearer = await token()
        guard !Task.isCancelled, await stillCurrent(), !Task.isCancelled else { throw .superseded }
        guard let bearer else { throw APIError(code: "unauthorized", message: "Please sign in.", status: 401) }
        return try await post(path: "api/commands/\(command.name)", body: body, label: command.name, bearer: bearer)
    }

    public func runPrivateQR<Input, Output>(_ command: Command<Input, Output>, _ input: Input, stillCurrent: @Sendable () async -> Bool) async throws(APIError) -> Output {
        let body: Data
        do { body = try VamoJSON.encoder().encode(input) } catch {
            throw APIError(code: "decoding", message: APIError.fallbackMessage, status: 0)
        }
        let bearer = await token()
        guard !Task.isCancelled, await stillCurrent(), !Task.isCancelled else { throw .superseded }
        guard let bearer else { throw APIError(code: "unauthorized", message: "Please sign in.", status: 401) }
        do throws(APIError) {
            return try await post(path: "api/commands/\(command.name)", body: body, label: command.name, bearer: bearer, privateQR: true)
        } catch {
            throw APIError(code: error.isUnauthorized ? "unauthorized" : "unavailable", message: APIError.fallbackMessage, status: error.status)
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
        return try await post(path: "api/auth/dev", body: body, label: "auth.dev", bearer: nil, headers: headers)
    }

    public func devSignInPhone(phone: String, verify: Bool? = nil, devKey: String? = nil, ttlSeconds: Int? = nil) async throws(APIError) -> AuthSession {
        struct Body: Encodable { let phone: String; let verify: Bool?; let ttlSeconds: Int? }
        let body: Data
        do { body = try VamoJSON.encoder().encode(Body(phone: phone, verify: verify, ttlSeconds: ttlSeconds)) } catch { throw .decoding("auth.dev", error, status: 0) }
        let headers = devKey.map { ["x-vamo-dev-key": $0] } ?? [:]
        return try await post(path: "api/auth/dev", body: body, label: "auth.dev", bearer: nil, headers: headers)
    }

    private struct Envelope<T: Decodable>: Decodable {
        let data: T
    }

    private struct ErrorEnvelope: Decodable {
        struct Body: Decodable {
            let code: String
            let message: String
            let details: JSONValue?
        }
        let error: Body
    }

    private func post<T: Decodable>(path: String, body: Data, label: String, bearer: String?, headers: [String: String] = [:], privateQR: Bool = false) async throws(APIError) -> T {
        var request = URLRequest(url: baseURL.appending(path: path))
        for (name, value) in headers { request.setValue(value, forHTTPHeaderField: name) }
        request.httpMethod = "POST"
        request.httpBody = body
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        if let bearer { request.setValue("Bearer \(bearer)", forHTTPHeaderField: "Authorization") }
        if privateQR {
            request.setValue("no-store", forHTTPHeaderField: "Cache-Control")
        } else {
            for (name, value) in await ActivityLog.shared.headers(requestId: UUID().uuidString.lowercased()) { request.setValue(value, forHTTPHeaderField: name) }
        }

        let data: Data
        let response: URLResponse
        do { (data, response) = try await session.data(for: request) } catch {
            if !privateQR { await ActivityLog.shared.record(kind: "error", name: "command.network", code: "network", props: ["command": label]) }
            throw .network(error)
        }
        return try Self.decode(data, status: (response as? HTTPURLResponse)?.statusCode ?? 0, label: label)
    }

    static func decode<T: Decodable>(_ data: Data, status: Int, label: String) throws(APIError) -> T {
        let decoder = VamoJSON.decoder()
        guard (200..<300).contains(status) else {
            if let failure = try? decoder.decode(ErrorEnvelope.self, from: data) {
                throw APIError(code: failure.error.code, message: failure.error.message, status: status, details: failure.error.details)
            }
            throw APIError(code: "internal", message: APIError.fallbackMessage, status: status)
        }
        do { return try decoder.decode(Envelope<T>.self, from: data).data } catch { throw .decoding(label, error, status: status) }
    }
}
