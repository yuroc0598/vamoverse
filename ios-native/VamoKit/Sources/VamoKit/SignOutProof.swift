import Foundation

public struct SignOutProofIssued: Decodable, Sendable, Equatable {
    public let proof: String
    public let expiresAt: Date
}

public struct SignOutProofReply: Decodable, Sendable, Equatable {
    public let signOutProof: SignOutProofIssued?
}

public struct DeviceRegistered: Decodable, Sendable, Equatable {
    public let signOutProof: SignOutProofIssued?
}

public struct AuthSignOutProofInput: Encodable, Sendable, Equatable {
    public let deviceToken: String?
    public init(deviceToken: String?) {
        self.deviceToken = deviceToken.flatMap { $0.isEmpty ? nil : $0 }
    }
}

public struct SignOutWithProofInput: Encodable, Sendable, Equatable {
    public let proof: String
    public init(proof: String) { self.proof = proof }
}

extension Command where Input == AuthSignOutProofInput, Output == SignOutProofReply { public static var authSignOutProof: Self { .init("auth.signOutProof") } }
extension Command where Input == SignOutWithProofInput, Output == Ignored { public static var authSignOutWithProof: Self { .init("auth.signOutWithProof") } }

public struct SignOutGrant: Codable, Sendable, Equatable {
    public let proof: String
    public let expiresAt: Date
    public let server: String

    public init(proof: String, expiresAt: Date, server: String) {
        self.proof = proof
        self.expiresAt = expiresAt
        self.server = server
    }
}

public struct SignOutLedger: Codable, Sendable, Equatable {
    public static let pendingLimit = 5

    public private(set) var current: SignOutGrant?
    public private(set) var pending: [SignOutGrant]

    public init(current: SignOutGrant? = nil, pending: [SignOutGrant] = []) {
        self.current = current
        self.pending = pending
    }

    public mutating func adopt(_ grant: SignOutGrant) {
        current = grant
    }

    @discardableResult
    public mutating func retire(now: Date) -> SignOutGrant? {
        let retired = current
        current = nil
        if let retired, retired.expiresAt > now, !pending.contains(retired) { pending.append(retired) }
        prune(now: now)
        return retired
    }

    public mutating func prune(now: Date) {
        pending.removeAll { $0.expiresAt <= now }
        if pending.count > Self.pendingLimit { pending.removeFirst(pending.count - Self.pendingLimit) }
    }

    public mutating func settle(_ proof: String) {
        pending.removeAll { $0.proof == proof }
        if current?.proof == proof { current = nil }
    }

    public func due(now: Date, server: String) -> [SignOutGrant] {
        pending.filter { $0.expiresAt > now && $0.server == server }
    }
}

public enum SignOutDisposition: Equatable, Sendable {
    case done
    case retry
    case drop
}

public enum SignOutDelivery {
    public static func run(proof: String?, sendProof: @Sendable (String) async -> APIError?, sendSessionOnly: @Sendable () async -> Void) async -> Bool {
        guard let proof else {
            await sendSessionOnly()
            return false
        }
        switch SignOutProofPolicy.disposition(await sendProof(proof)) {
        case .done: return true
        case .retry: return false
        case .drop:
            await sendSessionOnly()
            return true
        }
    }
}

public enum SignOutProofPolicy {
    public static func disposition(_ error: APIError?) -> SignOutDisposition {
        guard let error else { return .done }
        if (200..<300).contains(error.status) { return .done }
        if (400..<500).contains(error.status) && error.status != 408 && error.status != 429 { return .drop }
        return .retry
    }
}
