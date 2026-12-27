#if canImport(FoundationNetworking)
import FoundationNetworking
#endif
import Foundation
import Testing
@testable import VamoKit

final class DatedStubProtocol: URLProtocol, @unchecked Sendable {
    nonisolated(unsafe) static var handler: (@Sendable (URLRequest) -> (Int, Data, [String: String]))?
    private static let lock = NSLock()

    static func reset(_ handler: @escaping @Sendable (URLRequest) -> (Int, Data, [String: String])) {
        lock.withLock { self.handler = handler }
    }

    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func stopLoading() {}

    override func startLoading() {
        let handler = Self.lock.withLock { Self.handler }
        let (status, body, headers) = handler!(request)
        client?.urlProtocol(self, didReceive: HTTPURLResponse(url: request.url!, statusCode: status, httpVersion: nil, headerFields: headers)!, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: body)
        client?.urlProtocolDidFinishLoading(self)
    }
}

struct ServerClockTests {
    @Test func httpDateParsesARfc1123StampAndRejectsGarbage() {
        #expect(ServerClock.httpDate("Thu, 15 Jan 2027 08:00:00 GMT") == ChangeMobileTests.fixedDate("2027-01-15T08:00:00.000Z"))
        #expect(ServerClock.httpDate("not a date") == nil)
    }

    private static let kitSources: URL? = {
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { directory.deleteLastPathComponent() }
        let candidate = directory.appendingPathComponent("VamoKit/Sources/VamoKit", isDirectory: true)
        return FileManager.default.fileExists(atPath: candidate.appendingPathComponent("APIClient.swift").path) ? candidate : nil
    }()

    private static let appSources: URL? = {
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { directory.deleteLastPathComponent() }
        let candidate = directory.appendingPathComponent("Vamoverse", isDirectory: true)
        return FileManager.default.fileExists(atPath: candidate.appendingPathComponent("MeScreen.swift").path) ? candidate : nil
    }()

    private static var roots: Bool { kitSources != nil && appSources != nil }

    @Test(.enabled(if: ServerClockTests.roots)) func resendWaitsCountFromTheAnswerTime() throws {
        let stepUp = try String(contentsOf: Self.kitSources!.appendingPathComponent("PasswordStepUp.swift"), encoding: .utf8)
        #expect(stepUp.contains("let fallback: @Sendable () -> Date = { [api] in api.serverNow() }"))
        let mobile = try String(contentsOf: Self.kitSources!.appendingPathComponent("ChangeMobileEngine.swift"), encoding: .utf8)
        #expect(mobile.contains("let fallback: @Sendable () -> Date = { [api] in api.serverNow() }"))
        let signIn = try String(contentsOf: Self.appSources!.appendingPathComponent("SignInView.swift"), encoding: .utf8)
        for mark in ["flow.resendWait(now: session.api.serverNow())", "flow.beginResend(now: session.api.serverNow())"] {
            #expect(signIn.contains(mark), Comment(rawValue: mark))
        }
        let delete = try String(contentsOf: Self.appSources!.appendingPathComponent("DeleteAccountFlow.swift"), encoding: .utf8)
        for mark in ["waitSeconds(until: sent?.resendAt, now: session.api.serverNow())", "message: error.plainMessage, now: session.api.serverNow())"] {
            #expect(delete.contains(mark), Comment(rawValue: mark))
        }
    }
}

extension APIClientTests {
    private func datedClient(date: String?, token: String? = nil) -> APIClient {
        DatedStubProtocol.reset { request in
            let name = request.url?.lastPathComponent ?? ""
            let body: String
            if name == "codes" {
                body = #"{"phoneText":"(415) 555-0111","expiresAt":"2027-01-15T08:10:00.000Z","resendAt":"2027-01-15T08:00:30.000Z","attemptsLeft":5}"#
            } else {
                body = #"{"items":[],"unread":1}"#
            }
            return (200, Data(body.utf8), date.map { ["Date": $0] } ?? [:])
        }
        let configuration = URLSessionConfiguration.ephemeral
        configuration.protocolClasses = [DatedStubProtocol.self]
        return APIClient(baseURL: URL(string: "http://localhost:3100")!, session: APIClient.makeSession(configuration: configuration), token: { token })
    }

    @Test func aMissingDateHeaderLeavesTheWallClock() async throws {
        let api = datedClient(date: nil)
        _ = try await api.run(.listNotifications, NotificationsInput(limit: 1))
        #expect(abs(api.serverNow().timeIntervalSinceNow) < 5)
    }

    @Test func aDateHeaderMovesTheServerClockToTheAnswerTime() async throws {
        let api = datedClient(date: "Thu, 15 Jan 2027 08:00:00 GMT")
        _ = try await api.run(.listNotifications, NotificationsInput(limit: 1))
        #expect(abs(api.serverNow().timeIntervalSince(ChangeMobileTests.fixedDate("2027-01-15T08:00:00.000Z"))) < 5)
    }

    @Test @MainActor func aResendCountdownCountsToTheServerResendAtOnAWrongPhoneClock() async throws {
        let api = datedClient(date: "Thu, 15 Jan 2027 08:00:00 GMT", token: "tok_123")
        let engine = PasswordStepUpEngine(api: api, hasPassword: false)
        _ = await engine.sendCode()
        #expect(engine.failureLine == nil)
        #expect(engine.step == .code)
        #expect(abs(api.serverNow().timeIntervalSince(ChangeMobileTests.fixedDate("2027-01-15T08:00:00.000Z"))) < 5)
        #expect((29...30).contains(engine.resendWait) && !engine.canSendCode)
        #expect(engine.resendLabel.hasPrefix("Resend in 0:"))
    }
}
