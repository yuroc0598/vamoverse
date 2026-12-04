import Foundation
import Testing
@testable import VamoKit

struct DeadlineTests {
    actor Hold {
        private var waiter: CheckedContinuation<Void, Never>?
        private var opened = false

        func wait() async {
            if opened { return }
            await withCheckedContinuation { (continuation: CheckedContinuation<Void, Never>) in waiter = continuation }
        }

        func open() {
            opened = true
            waiter?.resume()
            waiter = nil
        }
    }

    final class Flag: @unchecked Sendable {
        private let lock = NSLock()
        private var value = false

        func set() {
            lock.lock()
            value = true
            lock.unlock()
        }

        var isSet: Bool {
            lock.lock()
            defer { lock.unlock() }
            return value
        }
    }

    @Test func workThatFinishesInTimeReturnsItsValue() async {
        let result = await Deadline.race(seconds: 5) { 42 }
        #expect(result == 42)
    }

    @Test func aWorkerThatIgnoresCancellationCannotHoldTheDeadlineOpen() async {
        let hold = Hold()
        let started = Date()
        let result = await Deadline.race(seconds: 0.05) { () async -> Int in
            await hold.wait()
            return 7
        }
        let elapsed = Date().timeIntervalSince(started)
        await hold.open()
        #expect(result == nil)
        #expect(elapsed < 2)
    }

    @Test func aLateFinishAfterTheDeadlineIsIgnoredAndTheNextRaceStillWorks() async {
        let hold = Hold()
        let timedOut = await Deadline.race(seconds: 0.05) { () async -> Int in
            await hold.wait()
            return 7
        }
        await hold.open()
        try? await Task.sleep(for: .milliseconds(100))
        let next = await Deadline.race(seconds: 5) { 1 }
        #expect(timedOut == nil)
        #expect(next == 1)
    }

    @Test func aWorkerThatHonoursCancellationIsCancelledAtTheDeadline() async {
        let flag = Flag()
        let result = await Deadline.race(seconds: 0.05) { () async -> Int in
            while !Task.isCancelled { try? await Task.sleep(for: .milliseconds(5)) }
            flag.set()
            return 0
        }
        try? await Task.sleep(for: .milliseconds(200))
        let cancelled = flag.isSet
        #expect(result == nil)
        #expect(cancelled)
    }
}

struct SignOutUnregisterTests {
    final class Calls: @unchecked Sendable {
        private let lock = NSLock()
        private var values: [String] = []

        func record(_ value: String) {
            lock.lock()
            values.append(value)
            lock.unlock()
        }

        var all: [String] {
            lock.lock()
            defer { lock.unlock() }
            return values
        }
    }

    @Test func aTimelyRefreshIsFollowedByTheUnregisterWithTheRefreshedCredential() async {
        let calls = Calls()
        let bearer = await SignOutUnregister.run(refresh: { "fresh" }, unregister: { calls.record($0) })
        #expect(bearer == "fresh")
        #expect(calls.all == ["fresh"])
    }

    @Test func aRefreshThatReturnsAfterTheDeadlineNeverStartsAnUnregister() async {
        let hold = DeadlineTests.Hold()
        let calls = Calls()
        let result = await Deadline.race(seconds: 0.05) { () async -> String in
            await SignOutUnregister.run(refresh: {
                await hold.wait()
                return "late"
            }, unregister: { calls.record($0) })
        }
        await hold.open()
        try? await Task.sleep(for: .milliseconds(150))
        let started = calls.all
        #expect(result == nil)
        #expect(started.isEmpty)
    }
}
