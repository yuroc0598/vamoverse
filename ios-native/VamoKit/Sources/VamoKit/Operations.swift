import CryptoKit
import Foundation

public struct Call<Input: Encodable & Sendable, Output: Decodable & Sendable>: Sendable {
    public let operation: Operation

    public init(_ operation: Operation) {
        self.operation = operation
    }
}

public struct NoInput: Encodable, Sendable, Equatable {
    public init() {}
}

public struct Page<Item: Decodable & Sendable>: Decodable, Sendable {
    public let items: [Item]
    public let nextCursor: String?
}

struct Answer<Output: Decodable>: Decodable {
    private enum Keys: String, CodingKey { case items }

    let value: Output

    init(from decoder: Decoder) throws {
        do {
            value = try Output(from: decoder)
        } catch {
            guard let list = try? decoder.container(keyedBy: Keys.self).decode(Output.self, forKey: .items) else { throw error }
            value = list
        }
    }
}

final class Wishes: @unchecked Sendable {
    private let lock = NSLock()
    private var keys: [String: String] = [:]
    private var unsure: [String: APIError] = [:]
    private var owner: String?

    func belong(to person: String) {
        lock.withLock {
            if let owner, owner != person { keys = [:]; unsure = [:] }
            owner = person
        }
    }

    func key(fingerprint: String, first: String?) -> String {
        lock.withLock {
            if let key = keys[fingerprint] { return key }
            let key = first ?? UUID().uuidString.lowercased()
            keys[fingerprint] = key
            return key
        }
    }

    func renew(fingerprint: String) {
        lock.withLock { keys[fingerprint] = UUID().uuidString.lowercased(); unsure.removeValue(forKey: fingerprint) }
    }

    func forget(fingerprint: String) {
        lock.withLock { keys.removeValue(forKey: fingerprint); unsure.removeValue(forKey: fingerprint) }
    }

    func markUnsure(fingerprint: String, error: APIError) {
        lock.withLock { unsure[fingerprint] = error }
    }

    func unsureError(fingerprint: String) -> APIError? {
        lock.withLock { unsure[fingerprint] }
    }

    static func fingerprint(_ payload: [String: Any]) -> String {
        fingerprint(data: (try? JSONSerialization.data(withJSONObject: payload, options: [.sortedKeys])) ?? Data())
    }

    static func fingerprint(data: Data) -> String {
        SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
    }

    var count: Int { lock.withLock { keys.count + unsure.count } }
}
