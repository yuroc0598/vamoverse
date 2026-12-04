import Foundation
import Testing
@testable import VamoKit

final class ActivityStub: URLProtocol, @unchecked Sendable {
    nonisolated(unsafe) static var status = 200
    nonisolated(unsafe) static var bodies: [Data] = []
    nonisolated(unsafe) static var headers: [[String: String]] = []
    private static let lock = NSLock()

    static func reset(status: Int) { lock.withLock { self.status = status; bodies = []; headers = [] } }

    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func stopLoading() {}

    override func startLoading() {
        var data = request.httpBody ?? Data()
        if let stream = request.httpBodyStream {
            stream.open()
            var buffer = [UInt8](repeating: 0, count: 4096)
            while stream.hasBytesAvailable {
                let count = stream.read(&buffer, maxLength: buffer.count)
                if count <= 0 { break }
                data.append(buffer, count: count)
            }
            stream.close()
        }
        let status = Self.lock.withLock {
            Self.bodies.append(data)
            Self.headers.append(request.allHTTPHeaderFields ?? [:])
            return Self.status
        }
        client?.urlProtocol(self, didReceive: HTTPURLResponse(url: request.url!, statusCode: status, httpVersion: nil, headerFields: nil)!, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: Data(#"{"data":{}}"#.utf8))
        client?.urlProtocolDidFinishLoading(self)
    }
}

final class TestClock: @unchecked Sendable {
    private let lock = NSLock()
    private var current = Date(timeIntervalSince1970: 1_796_000_000)
    var now: Date { lock.withLock { current } }
    func advance(_ seconds: TimeInterval) { lock.withLock { current += seconds } }
}

@Suite(.serialized)
struct ActivityTests {
    let clock = TestClock()

    func session() -> URLSession {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.protocolClasses = [ActivityStub.self]
        return APIClient.makeSession(configuration: configuration)
    }

    func log() -> ActivityLog {
        let clock = clock
        return ActivityLog(session: session(), now: { clock.now })
    }

    @Test func headersCarryTheSessionAndATapFromTheLastThreeSeconds() async {
        let log = log()
        await log.configure(baseURL: URL(string: "http://localhost:3151")!, appVersion: "ios/1.0 (iOS 26.1)")
        let quiet = await log.headers(requestId: "r1")
        #expect(quiet["x-request-id"] == "r1")
        #expect(quiet["x-vamo-session"] == (await log.sessionId))
        #expect(quiet["x-vamo-app"] == "ios/1.0 (iOS 26.1)")
        #expect(quiet["x-vamo-action"] == nil)
        await log.tap("booking.payCard")
        let tapId = await log.queue.last?.requestId
        #expect((await log.headers(requestId: "r2"))["x-vamo-action"] == tapId)
        clock.advance(4)
        #expect((await log.headers(requestId: "r3"))["x-vamo-action"] == nil)
    }

    @Test func screenNamesKeepIdsButNeverTokensOrSlugs() {
        #expect(AppLink.booking(id: "bkg_0123abcd", token: "secret-token").activityScreen.name == "booking")
        #expect(AppLink.booking(id: "bkg_0123abcd", token: "secret-token").activityScreen.props == ["id": "bkg_0123abcd"])
        #expect(AppLink.provider(slug: "maria-lopez").activityScreen.props.isEmpty)
        #expect(AppLink.conversation(id: "cnv_99aa").activityScreen.name == "conversation")
        #expect(AppLink.find.activityScreen.name == "find")
        #expect(AppLink.web(path: "/join/ABC123").activityScreen.name == "other")
        #expect(AppLink.web(path: "/join/ABC123").activityScreen.props.isEmpty)
        #expect(AppLink.web(path: "/Maria123").activityScreen.name == "other")
        #expect(AppLink.web(path: "/synthetic-secret-123/abc?token=zzz").activityScreen.name == "other")
        #expect(AppLink.web(path: "/synthetic-secret-123/abc?token=zzz").activityScreen.props.isEmpty)
        #expect(AppLink.web(path: "/").activityScreen.name == "home")
        #expect(AppLink.web(path: "/find").activityScreen.name == "find")
    }

    @Test func sendsABatchAndRecordsHowLongTheLastScreenWasOpen() async throws {
        ActivityStub.reset(status: 200)
        let log = log()
        await log.configure(baseURL: URL(string: "http://localhost:3151")!, appVersion: "ios/1.0")
        await log.screen(("find", [:]))
        clock.advance(2.5)
        await log.screen(("booking", ["id": "bkg_1"]))
        await log.tap("booking.payCard")
        await log.flush()
        let body = try #require(ActivityStub.bodies.first)
        let json = try #require(try JSONSerialization.jsonObject(with: body) as? [String: Any])
        #expect(json["source"] as? String == "ios")
        #expect(json["sessionId"] as? String == (await log.sessionId))
        let events = try #require(json["events"] as? [[String: Any]])
        #expect(events.map { $0["kind"] as? String } == ["screen", "screen", "tap"])
        #expect(events[1]["durationMs"] as? Int == 2500)
        #expect(events[2]["screen"] as? String == "booking")
        #expect(await log.queue.isEmpty)
    }

    @Test func stopsForGoodWhenTheServerSaysLoggingIsOff() async {
        ActivityStub.reset(status: 404)
        let log = log()
        await log.configure(baseURL: URL(string: "http://localhost:3151")!, appVersion: "ios/1.0")
        await log.tap("me.editName")
        await log.flush()
        #expect(await log.off)
        await log.tap("me.saveName")
        #expect(await log.queue.isEmpty)
    }

    @Test func startsANewSessionAfterHalfAnHourInTheBackground() async {
        ActivityStub.reset(status: 200)
        let log = log()
        let first = await log.sessionId
        await log.background()
        clock.advance(10 * 60)
        await log.foreground()
        #expect(await log.sessionId == first)
        await log.background()
        clock.advance(31 * 60)
        await log.foreground()
        #expect(await log.sessionId != first)
    }

    @Test func everyCommandSendsARequestIdAndTheSession() async throws {
        ActivityStub.reset(status: 200)
        let client = APIClient(baseURL: URL(string: "http://localhost:3151")!, session: session(), token: { nil })
        _ = try? await client.run(.notificationsList, NotificationsInput(limit: 1))
        let headers = try #require(ActivityStub.headers.first)
        #expect(UUID(uuidString: headers["x-request-id"] ?? "") != nil)
        #expect(headers["x-vamo-session"] == (await ActivityLog.shared.sessionId))
    }
}
