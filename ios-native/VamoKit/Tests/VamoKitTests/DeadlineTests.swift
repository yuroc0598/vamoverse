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

    @Test func aDetachedRequestKeepsRunningAfterTheBadgeDeadlineHasExpiredAndIsNeverCancelledByIt() async {
        let hold = Hold()
        let finished = Flag()
        let cancelledByTheDeadline = Flag()
        let request = Task.detached { () async -> Bool in
            await hold.wait()
            if Task.isCancelled { cancelledByTheDeadline.set() }
            finished.set()
            return true
        }
        let started = Date()
        let raced = await Deadline.race(seconds: 0.05) { await request.value }
        let elapsed = Date().timeIntervalSince(started)
        let stillRunning = !finished.isSet
        await hold.open()
        _ = await request.value
        let completed = finished.isSet
        let wasCancelled = cancelledByTheDeadline.isSet
        #expect(raced == nil)
        #expect(elapsed < 2)
        #expect(stillRunning)
        #expect(completed)
        #expect(!wasCancelled)
    }

    @Test func aDetachedRequestThatFinishesInTimeLetsTheBadgeClearAtOnce() async {
        let request = Task.detached { () async -> Bool in true }
        let raced = await Deadline.race(seconds: 5) { await request.value }
        #expect(raced == true)
    }
}
