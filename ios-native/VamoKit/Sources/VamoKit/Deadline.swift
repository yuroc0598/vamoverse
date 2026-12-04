import Foundation

public enum Deadline {
    private final class Gate<T: Sendable>: @unchecked Sendable {
        private let lock = NSLock()
        private var continuation: CheckedContinuation<T?, Never>?

        init(_ continuation: CheckedContinuation<T?, Never>) { self.continuation = continuation }

        func finish(_ value: T?) {
            lock.lock()
            let pending = continuation
            continuation = nil
            lock.unlock()
            pending?.resume(returning: value)
        }
    }

    public static func race<T: Sendable>(seconds: Double, _ work: @escaping @Sendable () async -> T) async -> T? {
        await withCheckedContinuation { (continuation: CheckedContinuation<T?, Never>) in
            let gate = Gate<T>(continuation)
            let worker = Task { gate.finish(await work()) }
            Task {
                try? await Task.sleep(for: .seconds(seconds))
                gate.finish(nil)
                worker.cancel()
            }
        }
    }
}

public enum SignOutUnregister {
    public static func run(refresh: @Sendable () async -> String, unregister: @Sendable (String) async -> Void) async -> String {
        let bearer = await refresh()
        if Task.isCancelled { return bearer }
        await unregister(bearer)
        return bearer
    }
}
