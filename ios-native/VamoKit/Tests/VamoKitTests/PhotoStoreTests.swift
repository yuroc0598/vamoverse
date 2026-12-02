import Foundation
import Testing
@testable import VamoKit

final class PhotoStub: URLProtocol, @unchecked Sendable {
    nonisolated(unsafe) static var requests: [URL] = []
    nonisolated(unsafe) static var redirects = false
    nonisolated(unsafe) static var delay: TimeInterval = 0
    nonisolated(unsafe) static var body = Data("photo-bytes".utf8)
    private static let lock = NSLock()

    static func reset() { lock.withLock { requests = []; redirects = false; delay = 0; body = Data("photo-bytes".utf8) } }

    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func stopLoading() {}

    override func startLoading() {
        let url = request.url!
        let (redirect, wait, body) = Self.lock.withLock { () -> (Bool, TimeInterval, Data) in
            Self.requests.append(url)
            return (Self.redirects, Self.delay, Self.body)
        }
        let client = self.client
        let finish = { [self] in
            if redirect {
                let target = URL(string: "http://elsewhere.example/photo.jpg")!
                let response = HTTPURLResponse(url: url, statusCode: 302, httpVersion: nil, headerFields: ["Location": target.absoluteString])!
                client?.urlProtocol(self, wasRedirectedTo: URLRequest(url: target), redirectResponse: response)
                client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
                client?.urlProtocolDidFinishLoading(self)
            } else {
                client?.urlProtocol(self, didReceive: HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil, headerFields: nil)!, cacheStoragePolicy: .notAllowed)
                client?.urlProtocol(self, didLoad: body)
                client?.urlProtocolDidFinishLoading(self)
            }
        }
        if wait > 0 { DispatchQueue.global().asyncAfter(deadline: .now() + wait) { finish() } } else { finish() }
    }
}

@Suite(.serialized)
struct PhotoStoreTests {
    private let origin = URL(string: "http://localhost:3000")!
    private let photo = URL(string: "http://localhost:3000/api/photos/ph_1.jpg")!

    private func store() -> PhotoStore {
        PhotoStoreTests.reset()
        let configuration = PhotoStore.makeConfiguration()
        configuration.protocolClasses = [PhotoStub.self]
        return PhotoStore(origin: origin, configuration: configuration)
    }

    private static func reset() { PhotoStub.reset() }

    @Test func configurationHasNoDiskCacheNoCookiesNoCredentials() {
        let configuration = PhotoStore.makeConfiguration()
        #expect(configuration.urlCache == nil)
        #expect(configuration.httpCookieStorage == nil)
        #expect(configuration.urlCredentialStorage == nil)
        #expect(configuration.httpShouldSetCookies == false)
        #expect(configuration.requestCachePolicy == .reloadIgnoringLocalCacheData)
    }

    @Test func onlyTheConfiguredOriginIsFetched() async {
        let store = store()
        #expect(await store.data(for: URL(string: "http://evil.example/p.jpg")!) == nil)
        #expect(await store.data(for: URL(string: "https://localhost:3000/api/photos/ph_1.jpg")!) == nil)
        #expect(await store.data(for: URL(string: "http://localhost:3001/api/photos/ph_1.jpg")!) == nil)
        #expect(await store.data(for: URL(string: "http://user@localhost:3000/api/photos/ph_1.jpg")!) == nil)
        #expect(PhotoStub.requests.isEmpty)
        #expect(await store.data(for: photo) != nil)
        #expect(PhotoStub.requests == [photo])
    }

    @Test func aRedirectIsNeverFollowed() async {
        let store = store()
        PhotoStub.redirects = true
        #expect(await store.data(for: photo) == nil)
        #expect(PhotoStub.requests.allSatisfy { $0.host() == "localhost" })
        #expect(await store.cached(photo) == nil)
    }

    @Test func clearAndEvictRemoveCachedPhotos() async {
        let store = store()
        _ = await store.data(for: photo)
        #expect(await store.cached(photo) != nil)
        await store.evict(photo)
        #expect(await store.cached(photo) == nil)
        _ = await store.data(for: photo)
        await store.clear()
        #expect(await store.cached(photo) == nil)
    }

    @Test func anInFlightLoadCannotRepopulateAClearedStore() async {
        let store = store()
        PhotoStub.delay = 0.3
        async let loading = store.data(for: photo)
        try? await Task.sleep(for: .milliseconds(100))
        await store.clear()
        let loaded = await loading
        #expect(loaded == nil)
        #expect(await store.cached(photo) == nil)
        PhotoStub.delay = 0
        #expect(await store.data(for: photo) != nil)
    }

    @Test func originKeyNormalisesDefaultPortsAndRejectsOtherSchemes() {
        #expect(PhotoStore.originKey(URL(string: "https://Example.com/x")!) == "https://example.com:443")
        #expect(PhotoStore.originKey(URL(string: "http://example.com:80/x")!) == "http://example.com:80")
        #expect(PhotoStore.originKey(URL(string: "ftp://example.com/x")!) == nil)
        #expect(PhotoStore.originKey(URL(string: "http://a:b@example.com/x")!) == nil)
    }

    private func vault() -> PhotoVault {
        PhotoStub.reset()
        let origin = self.origin
        return PhotoVault {
            let configuration = PhotoStore.makeConfiguration()
            configuration.protocolClasses = [PhotoStub.self]
            return PhotoStore(origin: origin, configuration: configuration)
        }
    }

    @Test func rotatingSwapsTheStoreAtOnceAndInvalidatesOldLeases() {
        let vault = vault()
        let before = vault.lease()
        vault.rotate()
        let after = vault.lease()
        #expect(before.store !== after.store)
        #expect(vault.isCurrent(before) == false)
        #expect(vault.isCurrent(after))
    }

    @Test func aLoadStartedBeforeRotationIsDiscardedAndOneStartedRightAfterWorks() async {
        let vault = vault()
        PhotoStub.delay = 0.3
        async let old = vault.data(for: photo)
        try? await Task.sleep(for: .milliseconds(100))
        vault.rotate()
        async let fresh = vault.data(for: photo)
        let oldResult = await old
        let freshResult = await fresh
        #expect(oldResult == nil)
        #expect(freshResult != nil)
    }

    @Test func nothingFromBeforeRotationIsServedAfterIt() async {
        let vault = vault()
        _ = await vault.data(for: photo)
        let first = vault.lease().store
        #expect(await first.cached(photo) != nil)
        vault.rotate()
        #expect(await vault.lease().store.cached(photo) == nil)
        try? await Task.sleep(for: .milliseconds(100))
        #expect(await first.cached(photo) == nil)
    }
}
