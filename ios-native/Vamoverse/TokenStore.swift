import Foundation
import Security
import VamoKit

struct TokenStore: SessionVault {
    private static let changing = NSLock()
    private let service = "com.vamoverse.session"
    private let account: String

    init(server: URL) {
        account = server.absoluteString
    }

    private var query: [String: Any] {
        [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service, kSecAttrAccount as String: account]
    }

    func read() -> String? {
        var item: CFTypeRef?
        var search = query
        search[kSecReturnData as String] = true
        search[kSecMatchLimit as String] = kSecMatchLimitOne
        guard SecItemCopyMatching(search as CFDictionary, &item) == errSecSuccess, let data = item as? Data else { return nil }
        return String(data: data, encoding: .utf8)
    }

    func save(_ token: String, refreshToken: String? = nil, expiresAt: Date? = nil) {
        Self.changing.withLock { put(token, refreshToken: refreshToken, expiresAt: expiresAt) }
    }

    func replace(refreshToken old: String, with session: AuthSession?) -> Bool {
        Self.changing.withLock {
            guard readRefreshToken() == old else { return false }
            if let session { put(session.token, refreshToken: session.refreshToken, expiresAt: session.expiresAt) } else { wipe() }
            return true
        }
    }

    func clear() { Self.changing.withLock { wipe() } }

    private func put(_ token: String, refreshToken: String?, expiresAt: Date?) {
        write(token, account: account)
        if let refreshToken { write(refreshToken, account: refreshAccount) } else { SecItemDelete(query(refreshAccount) as CFDictionary) }
        if let expiresAt { write(String(expiresAt.timeIntervalSince1970), account: expiresAccount) } else { SecItemDelete(query(expiresAccount) as CFDictionary) }
    }

    func save(_ session: AuthSession) {
        save(session.token, refreshToken: session.refreshToken, expiresAt: session.expiresAt)
    }

    func readRefreshToken() -> String? { readValue(refreshAccount) }

    func readExpiresAt() -> Date? { readValue(expiresAccount).flatMap(Double.init).map(Date.init(timeIntervalSince1970:)) }

    private func wipe() {
        SecItemDelete([kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service] as CFDictionary)
    }

    private var refreshAccount: String { account + "#refresh" }
    private var expiresAccount: String { account + "#expires" }

    private func readValue(_ name: String) -> String? {
        var item: CFTypeRef?
        var search = query(name)
        search[kSecReturnData as String] = true
        search[kSecMatchLimit as String] = kSecMatchLimitOne
        guard SecItemCopyMatching(search as CFDictionary, &item) == errSecSuccess, let data = item as? Data else { return nil }
        return String(data: data, encoding: .utf8)
    }

    private func query(_ name: String) -> [String: Any] {
        [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service, kSecAttrAccount as String: name]
    }

    private func write(_ value: String, account name: String) {
        let data = Data(value.utf8)
        let updated = SecItemUpdate(query(name) as CFDictionary, [kSecValueData as String: data] as CFDictionary)
        guard updated == errSecItemNotFound else { return }
        var item = query(name)
        item[kSecValueData as String] = data
        item[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        SecItemAdd(item as CFDictionary, nil)
    }
}
