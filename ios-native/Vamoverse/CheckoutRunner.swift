import SwiftUI
import VamoKit

typealias CheckoutOutcome = CheckoutTracker.Result

@MainActor
func checkoutScope(_ session: SessionStore) -> String? {
    guard let account = session.account, session.confirmedGeneration == session.signInGeneration else { return nil }
    return SessionScope.key(userId: account.userId, generation: session.signInGeneration)
}

@MainActor
func checkoutReadScope(_ session: SessionStore) -> ReadScope {
    guard let account = session.account else { return .signedOut }
    guard session.confirmedGeneration == session.signInGeneration else { return .unconfirmed(generation: session.signInGeneration) }
    return .confirmed(viewer: SessionScope.key(userId: account.userId, generation: session.signInGeneration), generation: session.signInGeneration)
}

@MainActor
final class BookingReadBox {
    var order = BookingReadOrder()
}

@MainActor
final class CheckoutRunner {
    private struct Run {
        let viewer: @MainActor () -> String?
        let finish: @MainActor (CheckoutOutcome) -> Void
        var task: Task<Void, Never>?
    }

    private var tracker = CheckoutTracker()
    private var runs: [UUID: Run] = [:]
    private var opened: Set<UUID> = []
    private var plain: [UUID: Task<Void, Never>] = [:]

    func open(_ page: HostedPage, authenticate: @escaping @MainActor (URL) async -> URL?, finish: @escaping @MainActor (URL?) -> Void) {
        guard opened.insert(page.id).inserted else { return }
        let id = page.id
        let url = page.url
        plain[id] = Task { @MainActor [weak self] in
            let returned = await authenticate(url)
            self?.plain[id] = nil
            finish(returned)
        }
    }

    func hasFinished(_ id: UUID) -> Bool { tracker.hasFinished(id) }

    func begin(_ page: HostedPage, expected: ActiveCheckout, currentViewer: String?, viewer: @escaping @MainActor () -> String?,
               authenticate: @escaping @MainActor (URL) async -> CheckoutEnd, finish: @escaping @MainActor (CheckoutOutcome) -> Void) -> CheckoutTracker.Begin {
        let began = tracker.begin(page.id, expected: expected, currentViewer: currentViewer)
        guard began == .started else { return began }
        let id = page.id
        let url = page.url
        runs[id] = Run(viewer: viewer, finish: finish, task: nil)
        runs[id]?.task = Task { @MainActor [weak self] in
            let end = await authenticate(url)
            self?.complete(id, end: end)
        }
        return .started
    }

    func deliver(_ url: URL) -> Bool {
        guard let id = tracker.match(url) else { return false }
        runs[id]?.task?.cancel()
        complete(id, end: .url(url))
        return true
    }

    private func complete(_ id: UUID, end: CheckoutEnd) {
        guard let run = runs[id], let outcome = tracker.complete(id, end: end, viewer: run.viewer()) else { return }
        runs[id] = nil
        run.finish(outcome)
    }
}
