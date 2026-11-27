import Auth
import AuthenticationServices
import CryptoKit
import Foundation

final class SupabaseSignIn: Sendable {
    static let callback = URL(string: "vamoverse://login-callback")!

    private let client: AuthClient

    init?(bundle: Bundle = .main) {
        guard let urlText = bundle.object(forInfoDictionaryKey: "VamoSupabaseURL") as? String, !urlText.isEmpty,
              let url = URL(string: urlText)?.appending(path: "auth/v1"),
              let key = bundle.object(forInfoDictionaryKey: "VamoSupabaseAnonKey") as? String, !key.isEmpty else { return nil }
        client = AuthClient(
            url: url,
            headers: ["apikey": key, "Authorization": "Bearer \(key)"],
            flowType: .pkce,
            redirectToURL: Self.callback,
            localStorage: KeychainLocalStorage(service: "com.vamoverse.supabase"))
    }

    func accessToken() async -> String? {
        try? await client.session.accessToken
    }

    func refreshedToken() async -> String? {
        try? await client.refreshSession().accessToken
    }

    var hasSession: Bool { client.currentSession != nil }

    func sendEmailLink(to email: String) async throws {
        try await client.signInWithOTP(email: email, redirectTo: Self.callback)
    }

    func sendTextCode(to phone: String) async throws {
        try await client.signInWithOTP(phone: phone)
    }

    func verifyTextCode(phone: String, code: String) async throws {
        try await client.verifyOTP(phone: phone, token: code, type: .sms)
    }

    func signInWithGoogle() async throws {
        try await client.signInWithOAuth(provider: .google, redirectTo: Self.callback)
    }

    func signInWithApple(idToken: String, nonce: String) async throws {
        try await client.signInWithIdToken(credentials: OpenIDConnectCredentials(provider: .apple, idToken: idToken, nonce: nonce))
    }

    func handleCallback(_ url: URL) async throws {
        _ = try await client.session(from: url)
    }

    func signOut() async {
        try? await client.signOut(scope: .local)
    }

    static func makeNonce() -> (raw: String, hashed: String) {
        let raw = (0..<32).map { _ in String(format: "%02x", UInt8.random(in: 0...255)) }.joined()
        let hashed = SHA256.hash(data: Data(raw.utf8)).map { String(format: "%02x", $0) }.joined()
        return (raw, hashed)
    }

    static func message(_ error: Error) -> String {
        if let auth = error as? AuthError { return auth.message }
        return error.localizedDescription
    }
}
