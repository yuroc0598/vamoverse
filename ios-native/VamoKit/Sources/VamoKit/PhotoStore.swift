import Foundation

public actor PhotoStore {
    private let origin: String
    private let session: URLSession
    private let token: (@Sendable () async -> String?)?
    private var entries: [URL: Data] = [:]
    private var generation = 0

    public init(origin: URL, configuration: URLSessionConfiguration = PhotoStore.makeConfiguration(), token: (@Sendable () async -> String?)? = nil) {
        self.origin = PhotoStore.originKey(origin) ?? ""
        self.token = token
        session = URLSession(configuration: configuration, delegate: NoRedirects(), delegateQueue: nil)
    }

    public static func makeConfiguration() -> URLSessionConfiguration {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.httpCookieStorage = nil
        configuration.httpShouldSetCookies = false
        configuration.httpCookieAcceptPolicy = .never
        configuration.urlCache = nil
        configuration.urlCredentialStorage = nil
        configuration.requestCachePolicy = .reloadIgnoringLocalCacheData
        configuration.timeoutIntervalForRequest = 20
        return configuration
    }

    public static func originKey(_ url: URL) -> String? {
        guard let scheme = url.scheme?.lowercased(), scheme == "http" || scheme == "https", let host = url.host()?.lowercased(),
              url.user == nil, url.password == nil else { return nil }
        let port = url.port ?? (scheme == "https" ? 443 : 80)
        return "\(scheme)://\(host):\(port)"
    }

    public func allows(_ url: URL) -> Bool { !origin.isEmpty && PhotoStore.originKey(url) == origin }

    public func cached(_ url: URL) -> Data? { entries[url] }

    public func evict(_ url: URL) { entries[url] = nil }

    public func clear() {
        entries = [:]
        generation += 1
    }

    public func data(for url: URL, cache: Bool = true) async -> Data? {
        guard allows(url) else { return nil }
        if cache, let data = entries[url] { return data }
        let started = generation
        for attempt in 0..<3 {
            if attempt > 0 { try? await Task.sleep(for: .milliseconds(400 * attempt)) }
            guard !Task.isCancelled, started == generation else { return nil }
            var request = URLRequest(url: url)
            request.cachePolicy = .reloadIgnoringLocalCacheData
            request.httpShouldHandleCookies = false
            if !cache { request.setValue("no-store", forHTTPHeaderField: "Cache-Control") }
            if let token, let bearer = await token(), !bearer.isEmpty { request.setValue("Bearer \(bearer)", forHTTPHeaderField: "Authorization") }
            guard started == generation else { return nil }
            if let (data, response) = try? await session.data(for: request), let status = (response as? HTTPURLResponse)?.statusCode {
                if status == 200, !data.isEmpty {
                    guard started == generation else { return nil }
                    if cache { entries[url] = data }
                    return data
                }
                if (400..<500).contains(status) || (300..<400).contains(status) { return nil }
            }
        }
        return nil
    }

    private final class NoRedirects: NSObject, URLSessionTaskDelegate, Sendable {
        func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                        newRequest request: URLRequest, completionHandler: @escaping @Sendable (URLRequest?) -> Void) {
            completionHandler(nil)
        }
    }
}
