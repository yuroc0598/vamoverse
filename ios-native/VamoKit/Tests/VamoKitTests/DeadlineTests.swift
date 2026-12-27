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

    private static func opensByItself(_ hold: Hold, after seconds: Double) -> Task<Void, Never> {
        Task {
            try? await Task.sleep(for: .seconds(seconds))
            await hold.open()
        }
    }

    @Test(.timeLimit(.minutes(1))) func aWorkerThatIgnoresCancellationCannotHoldTheDeadlineOpen() async {
        let hold = Hold()
        let finished = Flag()
        let referee = Self.opensByItself(hold, after: 1)
        let result = await Deadline.race(seconds: 0.05) { () async -> Int in
            await hold.wait()
            finished.set()
            return 7
        }
        let stillHeld = !finished.isSet
        referee.cancel()
        await hold.open()
        #expect(result == nil, "the deadline has to win against a second timer that ends the work after one second")
        #expect(stillHeld, "the deadline answers while the work is still going on")
    }

    @Test(.timeLimit(.minutes(1))) func aLateFinishAfterTheDeadlineIsIgnoredAndTheNextRaceStillWorks() async {
        let hold = Hold()
        let referee = Self.opensByItself(hold, after: 1)
        let timedOut = await Deadline.race(seconds: 0.05) { () async -> Int in
            await hold.wait()
            return 7
        }
        referee.cancel()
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

    @Test(.timeLimit(.minutes(1))) func aDetachedRequestKeepsRunningAfterTheBadgeDeadlineHasExpiredAndIsNeverCancelledByIt() async {
        let hold = Hold()
        let finished = Flag()
        let cancelledByTheDeadline = Flag()
        let request = Task.detached { () async -> Bool in
            await hold.wait()
            if Task.isCancelled { cancelledByTheDeadline.set() }
            finished.set()
            return true
        }
        let referee = Self.opensByItself(hold, after: 1)
        let raced = await Deadline.race(seconds: 0.05) { await request.value }
        let stillRunning = !finished.isSet
        referee.cancel()
        await hold.open()
        let answer = await request.value
        #expect(raced == nil, "the deadline has to win against a second timer that ends the request after one second")
        #expect(stillRunning)
        #expect(answer && finished.isSet)
        #expect(!cancelledByTheDeadline.isSet)
    }

    @Test func aDetachedRequestThatFinishesInTimeLetsTheBadgeClearAtOnce() async {
        let request = Task.detached { () async -> Bool in true }
        let raced = await Deadline.race(seconds: 5) { await request.value }
        #expect(raced == true)
    }
}
