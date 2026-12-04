import Foundation

public struct AdultQRCode: Equatable, Hashable, Sendable, Encodable, CustomStringConvertible, CustomDebugStringConvertible {
    private let code: String

    public init?(_ value: String) {
        guard !value.isEmpty, value.utf8.count <= 256, value.utf8.allSatisfy({
            (65...90).contains($0) || (97...122).contains($0) || (48...57).contains($0) || $0 == 95 || $0 == 45
        }) else { return nil }
        code = value
    }

    public var path: String { "/q/\(code)" }
    public var description: String { "AdultQRCode" }
    public var debugDescription: String { description }
}

public enum AdultQRLink {
    public static func parse(_ parts: URLComponents) -> AppLink? {
        let path = parts.scheme == "vamoverse" && parts.host == "q" ? "/q" + parts.percentEncodedPath : parts.percentEncodedPath
        guard path == "/q" || path.hasPrefix("/q/") else { return nil }
        guard path.hasPrefix("/q/") else { return .qrConnect(code: nil) }
        return .qrConnect(code: AdultQRCode(String(path.dropFirst(3))))
    }

    public static func accepts(_ url: URL, baseURL: URL) -> Bool {
        if url.scheme == "vamoverse" { return url.host == "q" && url.user == nil && url.password == nil && url.port == nil }
        guard let origin = PhotoStore.originKey(url) else { return false }
        return origin == PhotoStore.originKey(baseURL) || origin == "https://vamoverse.app:443"
    }
}

public struct AdultQRMine: Decodable, Sendable {
    private let eligible: Bool
    private let code: String?
    private let path: String?

    public func url(origin: URL) -> URL? {
        guard eligible, let code = code.flatMap(AdultQRCode.init), path == code.path else { return nil }
        guard var components = URLComponents(url: origin, resolvingAgainstBaseURL: false), PhotoStore.originKey(origin) != nil else { return nil }
        components.path = code.path
        components.query = nil
        components.fragment = nil
        return components.url
    }
}

public enum AdultQRState: String, Decodable, Equatable, Sendable {
    case none, sent, received, connected
}

public struct AdultQRPerson: Equatable, Sendable {
    public let name: String
    public let photoUrl: String?
    public var state: AdultQRState

    fileprivate init(name: String, photoUrl: String?, state: AdultQRState) {
        self.name = name
        self.photoUrl = photoUrl.flatMap { $0.wholeMatch(of: /\/api\/photos\/pho_[0-9a-f]{32}/) == nil ? nil : $0 }
        self.state = state
    }
}

public enum AdultQRResolve: Decodable, Sendable {
    case unavailable
    case adult(AdultQRPerson)

    private enum Key: String, CodingKey { case available, name, photoUrl, state }

    public init(from decoder: Decoder) throws {
        let data = try decoder.container(keyedBy: Key.self)
        guard try data.decode(Bool.self, forKey: .available) else { self = .unavailable; return }
        let name = try data.decode(String.self, forKey: .name)
        guard !name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { self = .unavailable; return }
        self = .adult(AdultQRPerson(name: name, photoUrl: try data.decodeIfPresent(String.self, forKey: .photoUrl), state: try data.decode(AdultQRState.self, forKey: .state)))
    }
}

public struct AdultQRConnect: Decodable, Sendable {
    public let state: AdultQRState?

    private enum Key: String, CodingKey { case available, state }

    public init(from decoder: Decoder) throws {
        let data = try decoder.container(keyedBy: Key.self)
        let state = data.contains(.available) ? nil : try data.decode(AdultQRState.self, forKey: .state)
        self.state = state == AdultQRState.none ? nil : state
    }
}

public extension Command {
    static var adultQRMine: Command<NoInput, AdultQRMine> { Command<NoInput, AdultQRMine>("qr.mine") }
    static var adultQRResolve: Command<AdultQRCode, AdultQRResolve> { Command<AdultQRCode, AdultQRResolve>("qr.resolve") }
    static var adultQRConnect: Command<AdultQRCode, AdultQRConnect> { Command<AdultQRCode, AdultQRConnect>("qr.connect") }
}
