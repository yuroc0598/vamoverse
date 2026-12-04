import Foundation
import Security
import VamoKit

struct SignOutProofStore: Sendable {
    private static let lock = NSLock()
    private let service = "com.vamoverse.signout-proof"
    private let account: String

    init(server: URL) {
        account = server.absoluteString
    }

    private var query: [String: Any] {
        [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service, kSecAttrAccount as String: account]
    }

    func read() -> SignOutLedger {
        Self.lock.lock()
        defer { Self.lock.unlock() }
        return load()
    }

    @discardableResult
    func update<T>(_ change: (inout SignOutLedger) -> T) -> T {
        Self.lock.lock()
        defer { Self.lock.unlock() }
        var ledger = load()
        let result = change(&ledger)
        save(ledger)
        return result
    }

    private func load() -> SignOutLedger {
        var item: CFTypeRef?
        var search = query
        search[kSecReturnData as String] = true
        search[kSecMatchLimit as String] = kSecMatchLimitOne
        guard SecItemCopyMatching(search as CFDictionary, &item) == errSecSuccess, let data = item as? Data,
              let ledger = try? VamoJSON.decoder().decode(SignOutLedger.self, from: data) else { return SignOutLedger() }
        return ledger
    }

    private func save(_ ledger: SignOutLedger) {
        if ledger == SignOutLedger() {
            SecItemDelete(query as CFDictionary)
            return
        }
        guard let data = try? VamoJSON.encoder().encode(ledger) else { return }
        let updated = SecItemUpdate(query as CFDictionary, [kSecValueData as String: data] as CFDictionary)
        guard updated == errSecItemNotFound else { return }
        var item = query
        item[kSecValueData as String] = data
        item[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        SecItemAdd(item as CFDictionary, nil)
    }
}
