import Foundation

public struct ConnectorGrant: Decodable, Sendable, Hashable, Equatable {
    public let clientId: String
    public let clientName: String
    public let scopes: [String]
    public let connectedAt: Date?
    public let lastUsedAt: Date?
    public let state: String

    public init(clientId: String, clientName: String, scopes: [String] = [], connectedAt: Date? = nil, lastUsedAt: Date? = nil, state: String = "connected") {
        self.clientId = clientId; self.clientName = clientName; self.scopes = scopes
        self.connectedAt = connectedAt; self.lastUsedAt = lastUsedAt; self.state = state
    }

    public var isPreApproved: Bool { state == "preapproved" }

    private enum Keys: String, CodingKey { case clientId, clientName, scopes, connectedAt, lastUsedAt, state }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        clientId = (try? c.decodeIfPresent(String.self, forKey: .clientId)) ?? ""
        clientName = (try? c.decodeIfPresent(String.self, forKey: .clientName)) ?? clientId
        scopes = (try? c.decodeIfPresent([String].self, forKey: .scopes)) ?? []
        connectedAt = (try? c.decodeIfPresent(Date.self, forKey: .connectedAt)) ?? nil
        lastUsedAt = (try? c.decodeIfPresent(Date.self, forKey: .lastUsedAt)) ?? nil
        state = (try? c.decodeIfPresent(String.self, forKey: .state)) ?? "connected"
    }

    public var access: ConnectorAccess { ConnectorAccess.of(scopes: scopes) }
}

public struct ConnectorGrantList: Decodable, Sendable {
    public let grants: [ConnectorGrant]
    public init(grants: [ConnectorGrant] = []) { self.grants = grants }

    private enum Keys: String, CodingKey { case grants }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        grants = (try? c.decodeIfPresent([ConnectorGrant].self, forKey: .grants)) ?? []
    }
}

public struct ConnectorClientEntry: Decodable, Sendable, Equatable {
    public let key: String
    public let name: String?
    public let mcpUrl: String?
    public let clientId: String?
    public let connectUrl: String?

    public init(key: String, name: String? = nil, mcpUrl: String? = nil, clientId: String? = nil, connectUrl: String? = nil) {
        self.key = key; self.name = name; self.mcpUrl = mcpUrl; self.clientId = clientId; self.connectUrl = connectUrl
    }

    private enum Keys: String, CodingKey { case key, name, mcpUrl, clientId, connectUrl }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        key = (try? c.decodeIfPresent(String.self, forKey: .key)) ?? ""
        name = (try? c.decodeIfPresent(String.self, forKey: .name)) ?? nil
        mcpUrl = (try? c.decodeIfPresent(String.self, forKey: .mcpUrl)) ?? nil
        clientId = (try? c.decodeIfPresent(String.self, forKey: .clientId)) ?? nil
        connectUrl = (try? c.decodeIfPresent(String.self, forKey: .connectUrl)) ?? nil
    }

    public var agent: ConnectorAgent? { ConnectorAgent(rawValue: key) }
}

public struct ConnectorClientList: Decodable, Sendable {
    public let clients: [ConnectorClientEntry]
    public init(clients: [ConnectorClientEntry] = []) { self.clients = clients }

    private enum Keys: String, CodingKey { case clients }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        clients = (try? c.decodeIfPresent([ConnectorClientEntry].self, forKey: .clients)) ?? []
    }
}

public struct ConnectorScopesInput: Encodable, Sendable {
    public let clientId: String
    public let scopes: [String]
    public init(clientId: String, scopes: [String]) { self.clientId = clientId; self.scopes = scopes }
}

public struct ConnectorRevokeInput: Encodable, Sendable {
    public let clientId: String
    public init(clientId: String) { self.clientId = clientId }
}

public struct ConnectAllowInput: Encodable, Sendable {
    public let clientKey: String
    public let scopes: [String]
    public init(clientKey: String, scopes: [String]) { self.clientKey = clientKey; self.scopes = scopes }
}

public struct ConnectAllowResult: Decodable, Sendable {
    public let preApproved: Bool
    public let clientId: String
    public let clientName: String
    public let scopes: [String]
    public let expiresAt: Date?

    private enum Keys: String, CodingKey { case preApproved, clientId, clientName, scopes, expiresAt }

    public init(from decoder: Decoder) throws {
        let c = try? decoder.container(keyedBy: Keys.self)
        preApproved = (try? c?.decodeIfPresent(Bool.self, forKey: .preApproved)) ?? false
        clientId = (try? c?.decodeIfPresent(String.self, forKey: .clientId)) ?? ""
        clientName = (try? c?.decodeIfPresent(String.self, forKey: .clientName)) ?? clientId
        scopes = (try? c?.decodeIfPresent([String].self, forKey: .scopes)) ?? []
        expiresAt = (try? c?.decodeIfPresent(Date.self, forKey: .expiresAt)) ?? nil
    }
}

public struct ConnectorNotice: Decodable, Sendable, Equatable {
    public let title: String
    public let body: String
    public init(title: String, body: String) { self.title = title; self.body = body }
}

public struct ConnectorRevoked: Decodable, Sendable {
    public let revoked: Bool
    public let notice: ConnectorNotice?
    public init(revoked: Bool = false, notice: ConnectorNotice? = nil) { self.revoked = revoked; self.notice = notice }

    private enum Keys: String, CodingKey { case revoked, notice }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        revoked = (try? c.decodeIfPresent(Bool.self, forKey: .revoked)) ?? false
        notice = try? c.decodeIfPresent(ConnectorNotice.self, forKey: .notice)
    }
}

/// Last-known live grants, so a grant cut outside this screen (password or
/// phone change revokes server-side) still names itself in the notice.
public enum ConnectorKnownGrants {
    private static let key = "connect.knownGrants"

    public static func load() -> [String: String] {
        (UserDefaults.standard.dictionary(forKey: key) as? [String: String]) ?? [:]
    }

    public static func save(_ grants: [ConnectorGrant]) {
        UserDefaults.standard.set(Dictionary(uniqueKeysWithValues: grants.map { ($0.clientId, $0.clientName) }), forKey: key)
    }

    public static func forget(_ clientId: String) {
        var known = load()
        known.removeValue(forKey: clientId)
        UserDefaults.standard.set(known, forKey: key)
    }
}

extension Command where Input == NoInput, Output == ConnectorGrantList { public static var connectList: Self { .init("connect.list") } }
extension Command where Input == NoInput, Output == ConnectorClientList { public static var connectClients: Self { .init("connect.clients") } }
extension Command where Input == ConnectorScopesInput, Output == Ignored { public static var connectUpdateScopes: Self { .init("connect.updateScopes") } }
extension Command where Input == ConnectAllowInput, Output == ConnectAllowResult { public static var connectAllow: Self { .init("connect.allow") } }
extension Command where Input == ConnectorRevokeInput, Output == ConnectorRevoked { public static var connectRevoke: Self { .init("connect.revoke") } }
