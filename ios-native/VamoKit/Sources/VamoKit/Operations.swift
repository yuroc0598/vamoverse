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

public struct PastMonth: Decodable, Sendable, Equatable, Hashable {
    public let year: Int
    public let month: Int
    public let count: Int
}

public struct Page<Item: Decodable & Sendable>: Decodable, Sendable {
    public let items: [Item]
    public let nextCursor: String?
    public let months: [PastMonth]?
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

final class WishBooks: @unchecked Sendable {
    private let lock = NSLock()
    private var bySignIn: [Int?: Wishes] = [:]
    private var byUser: [String: Wishes] = [:]

    func book(of signIn: Int?) -> Wishes {
        lock.withLock {
            if let book = bySignIn[signIn] { return book }
            let book = Wishes()
            bySignIn[signIn] = book
            return book
        }
    }

    func belong(to user: String, signIn: Int?) {
        lock.withLock {
            let book = byUser[user] ?? bySignIn[signIn] ?? Wishes()
            byUser[user] = book
            bySignIn[signIn] = book
        }
    }

    var count: Int { lock.withLock { Array(bySignIn.values) }.reduce(0) { $0 + $1.count } }
}

final class Wishes: @unchecked Sendable {
    private let lock = NSLock()
    private var keys: [String: String] = [:]
    private var unsure: [String: APIError] = [:]

    func key(_ wish: String, first: String? = nil) -> String {
        lock.withLock {
            if let key = keys[wish] { return key }
            let key = first ?? UUID().uuidString.lowercased()
            keys[wish] = key
            return key
        }
    }

    func renew(_ wish: String) -> String {
        lock.withLock {
            let key = UUID().uuidString.lowercased()
            keys[wish] = key
            unsure.removeValue(forKey: wish)
            return key
        }
    }

    func forget(_ wish: String, key: String) {
        lock.withLock {
            guard keys[wish] == key else { return }
            keys.removeValue(forKey: wish)
            unsure.removeValue(forKey: wish)
        }
    }

    func markUnsure(_ wish: String, key: String, error: APIError) {
        lock.withLock { if keys[wish] == key { unsure[wish] = error } }
    }

    func unsureError(_ wish: String) -> APIError? {
        lock.withLock { unsure[wish] }
    }

    static func fingerprint(_ payload: [String: Any]) -> String {
        fingerprint(data: (try? JSONSerialization.data(withJSONObject: payload, options: [.sortedKeys])) ?? Data())
    }

    static func fingerprint(data: Data) -> String {
        SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
    }

    var count: Int { lock.withLock { keys.count + unsure.count } }
}
