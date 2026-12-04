import Foundation

public final class PhotoVault: @unchecked Sendable {
    public struct Lease: Sendable {
        public let store: PhotoStore
        public let generation: Int
    }

    private let lock = NSLock()
    private let make: @Sendable () -> PhotoStore
    private var store: PhotoStore
    private var generation = 0

    public init(make: @escaping @Sendable () -> PhotoStore) {
        self.make = make
        store = make()
    }

    public func lease() -> Lease { lock.withLock { Lease(store: store, generation: generation) } }

    public func isCurrent(_ lease: Lease) -> Bool { lock.withLock { lease.generation == generation } }

    public func rotate() {
        let old = lock.withLock { () -> PhotoStore in
            let old = store
            store = make()
            generation += 1
            return old
        }
        Task { await old.clear() }
    }

    public func data(for url: URL) async -> Data? {
        let lease = lease()
        guard let data = await lease.store.data(for: url), isCurrent(lease) else { return nil }
        return data
    }
}

public final class PhotoTokenSource: @unchecked Sendable {
    private let lock = NSLock()
    private var provider: (@Sendable () async -> String?)?

    public init() {}

    public func set(_ provider: @escaping @Sendable () async -> String?) { lock.withLock { self.provider = provider } }

    public func current() async -> String? {
        let provider = lock.withLock { self.provider }
        return await provider?()
    }
}

public struct EpochTagged<Value: Sendable>: Sendable {
    public let value: Value
    public let epoch: Int

    public init(_ value: Value, epoch: Int) {
        self.value = value
        self.epoch = epoch
    }

    public func visible(at current: Int) -> Value? { epoch == current ? value : nil }
}
