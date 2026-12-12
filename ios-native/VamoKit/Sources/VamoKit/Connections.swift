import Foundation

public struct ConnectionRequestInput: Encodable, Sendable {
    public let requestId: String
    public init(requestId: String) { self.requestId = requestId }
}

public struct ConnectionReportInput: Encodable, Sendable {
    public let requestId: String
    public let reason: String?
    public init(requestId: String, reason: String? = nil) {
        self.requestId = requestId
        let trimmed = reason?.trimmingCharacters(in: .whitespacesAndNewlines)
        self.reason = trimmed.flatMap { $0.isEmpty ? nil : String($0.prefix(500)) }
    }
}

public struct ConnectionSendInput: Encodable, Sendable {
    public let userId: String
    public let note: String?
    public init(userId: String, note: String? = nil) { self.userId = userId; self.note = note }
}

public struct ConnectionSent: Decodable, Sendable, Equatable { public let requestId: String }

public struct ConnectionAccepted: Decodable, Sendable, Equatable { public let threadId: String }
public struct ConnectionDeclined: Decodable, Sendable, Equatable { public let declined: Bool }
public struct ConnectionHidden: Decodable, Sendable, Equatable { public let hidden: Bool }
public struct ConnectionBlocked: Decodable, Sendable, Equatable { public let blocked: Bool }
public struct ConnectionReported: Decodable, Sendable, Equatable {
    public let reported: Bool
    public let blocked: Bool
}

extension Command where Input == ConnectionRequestInput, Output == ConnectionAccepted { public static var connectionsAccept: Self { .init("connections.accept") } }
extension Command where Input == ConnectionSendInput, Output == ConnectionSent { public static var connectionsRequest: Self { .init("connections.request") } }
extension Command where Input == ConnectionRequestInput, Output == ConnectionDeclined { public static var connectionsDecline: Self { .init("connections.decline") } }
extension Command where Input == ConnectionRequestInput, Output == ConnectionBlocked { public static var connectionsBlock: Self { .init("connections.block") } }
extension Command where Input == ConnectionReportInput, Output == ConnectionReported { public static var connectionsReport: Self { .init("connections.report") } }
extension Command where Input == ConnectionRequestInput, Output == ConnectionHidden { public static var connectionsHideInvitation: Self { .init("connections.hideInvitation") } }

public enum RequestsList {
    public static func incomingCount(_ requests: ConnectionRequests?) -> Int { requests?.incoming.count ?? 0 }

    public static func removing(_ requestId: String, from requests: ConnectionRequests) -> ConnectionRequests {
        ConnectionRequests(incoming: requests.incoming.filter { $0.requestId != requestId }, outgoing: requests.outgoing, past: requests.past)
    }

    public static func removingInvitation(_ requestId: String, from requests: ConnectionRequests) -> ConnectionRequests {
        ConnectionRequests(incoming: requests.incoming.filter { $0.requestId != requestId }, outgoing: requests.outgoing, past: requests.past.filter { $0.requestId != requestId })
    }

    public static func detail(_ person: ConnectionPerson) -> String {
        [person.roleLabel, person.city].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " · ")
    }
}

public enum RequestDecision: Sendable, Equatable {
    case accept
    case decline
}

public enum RequestsCopy {
    public static let accept = "Accept"
    public static let decline = "Decline"
    public static let gone = "This request is gone."
    public static let empty = "No requests."

    public static func connected(_ name: String) -> String {
        "Connected with \(name.split(separator: " ").first.map(String.init) ?? name)."
    }
}

public enum InvitationsCopy {
    public static let title = "Invitations"
    public static let pending = "Pending"
    public static let past = "Past"
    public static let empty = "No invitations"
    public static let emptyHint = "Invitations to connect or join will show here."
    public static let noPending = "No pending invitations."
    public static let deleted = "Deleted."
    public static let pendingDot = "Unanswered invitations"
    public static let unavailable = "Sign in to view invitations."
}

public struct RequestsBoard: Sendable, Equatable {
    public enum Failure: Sendable, Equatable {
        case gone
        case kept(String)
    }

    public private(set) var requests: ConnectionRequests?
    public private(set) var inFlight: Set<String> = []
    public private(set) var generation = 0
    public private(set) var answeredHere: [String: ConnectionRequests.Incoming] = [:]

    public init(requests: ConnectionRequests? = nil) { self.requests = requests }

    public var incoming: [ConnectionRequests.Incoming] { requests?.incoming ?? [] }
    public var past: [ConnectionRequests.Past] { requests?.past ?? [] }
    public var count: Int { incoming.count }

    public func isBusy(_ id: String) -> Bool { inFlight.contains(id) }
    public func canAct(_ id: String) -> Bool { incoming.contains { $0.requestId == id } && !inFlight.contains(id) }
    public func request(_ id: String) -> ConnectionRequests.Incoming? { incoming.first { $0.requestId == id } }

    @discardableResult
    public mutating func begin(_ id: String) -> Bool {
        guard canAct(id) else { return false }
        inFlight.insert(id)
        return true
    }

    public mutating func answered(_ id: String) {
        inFlight.remove(id)
        if let request = request(id) { answeredHere[id] = request }
        remove(id)
    }

    public func displayRequest(_ id: String) -> ConnectionRequests.Incoming? { request(id) ?? answeredHere[id] }
    public func wasAnsweredHere(_ id: String) -> Bool { answeredHere[id] != nil }

    public mutating func failed(_ id: String, _ error: APIError) -> Failure {
        inFlight.remove(id)
        if error.status == 404 || error.code == "not_found" {
            remove(id)
            return .gone
        }
        return .kept(error.plainMessage)
    }

    public mutating func beginLoad() -> Int {
        generation += 1
        return generation
    }

    @discardableResult
    public mutating func applyLoad(_ token: Int, _ fresh: ConnectionRequests) -> Bool {
        guard token == generation else { return false }
        requests = fresh
        inFlight = inFlight.filter { id in fresh.incoming.contains { $0.requestId == id } }
        return true
    }

    private mutating func remove(_ id: String) {
        guard let requests else { return }
        self.requests = RequestsList.removing(id, from: requests)
        generation += 1
    }

    public mutating func removeInvitation(_ id: String) {
        guard let requests else { return }
        self.requests = RequestsList.removingInvitation(id, from: requests)
        generation += 1
    }
}

public struct SessionNow: Sendable, Equatable {
    public let userId: String?
    public let signInGeneration: Int

    public init(userId: String?, signInGeneration: Int) {
        self.userId = userId
        self.signInGeneration = signInGeneration
    }
}

public struct RequestsFlow: Sendable, Equatable {
    public struct Ticket: Sendable, Equatable {
        public let generation: Int
        public let userId: String
        public let signInGeneration: Int

        fileprivate init(generation: Int, userId: String, signInGeneration: Int) {
            self.generation = generation
            self.userId = userId
            self.signInGeneration = signInGeneration
        }
    }

    public private(set) var generation = 0
    public private(set) var isOpen = false
    public private(set) var sessionLive = false
    public private(set) var userId: String?

    public init() {}

    public mutating func open(userId: String, signInGeneration: Int) -> Ticket {
        generation += 1
        isOpen = true
        sessionLive = true
        self.userId = userId
        return Ticket(generation: generation, userId: userId, signInGeneration: signInGeneration)
    }

    public mutating func closeFlow() {
        generation += 1
        isOpen = false
    }

    public mutating func endSession() {
        closeFlow()
        sessionLive = false
    }

    public func isSessionCurrent(_ ticket: Ticket, now: SessionNow) -> Bool {
        sessionLive && ticket.userId == userId && ticket.userId == now.userId && ticket.signInGeneration == now.signInGeneration
    }

    public func isFlowLive(_ ticket: Ticket, now: SessionNow) -> Bool {
        isOpen && ticket.generation == generation && isSessionCurrent(ticket, now: now)
    }
}

public enum RequestsPresence: Sendable, Equatable {
    case live
    case popped
    case leftChat
    case signedOut

    public static func evaluate(ticketUserId: String, ticketSignInGeneration: Int, now: SessionNow, chatTabSelected: Bool, requestsShown: Bool) -> RequestsPresence {
        guard now.userId == ticketUserId, now.signInGeneration == ticketSignInGeneration else { return .signedOut }
        guard chatTabSelected else { return .leftChat }
        return requestsShown ? .live : .popped
    }
}

public struct RequestsHandoff: Sendable, Equatable {
    public struct Pending: Sendable, Equatable {
        public let threadId: String
        public let userId: String
        public let requestId: String
        public let generation: Int
        public let signInGeneration: Int
        public var popRequested = false
        public var popped = false
    }

    public private(set) var pending: Pending?

    public init() {}

    public mutating func arm(threadId: String, userId: String, requestId: String, generation: Int, signInGeneration: Int) {
        pending = Pending(threadId: threadId, userId: userId, requestId: requestId, generation: generation, signInGeneration: signInGeneration)
    }

    public mutating func adopt(_ other: Pending) { pending = other }

    public mutating func requestPop(generation: Int) {
        guard var current = pending, current.generation == generation else { return }
        current.popRequested = true
        pending = current
    }

    public mutating func markPopped(generation: Int) {
        guard var current = pending, current.generation == generation, current.popRequested else { return }
        current.popped = true
        pending = current
    }

    public mutating func take(now: SessionNow, chatTabSelected: Bool) -> String? {
        guard let current = pending, current.popped else { return nil }
        defer { pending = nil }
        guard chatTabSelected, current.userId == now.userId, current.signInGeneration == now.signInGeneration else { return nil }
        return current.threadId
    }

    public mutating func cancel() { pending = nil }
}

public struct RequestsEffects: Sendable, Equatable {
    public enum Toast: Sendable, Equatable {
        case success(String)
        case gone
        case failure(APIError)
    }

    public var toast: Toast?
    public var handle: APIError?
    public var dataChanged = false
    public var refreshBoard = false
    public var leave = false

    public static let none = RequestsEffects()
}

public struct RequestsCoordinator: Sendable, Equatable {
    public private(set) var board = RequestsBoard()
    public private(set) var flow = RequestsFlow()
    public private(set) var handoff = RequestsHandoff()
    public private(set) var loaded = false
    public private(set) var loadFailure: String?

    public init(board: RequestsBoard = RequestsBoard()) { self.board = board }

    public var generation: Int { flow.generation }

    public mutating func open(userId: String, signInGeneration: Int) -> RequestsFlow.Ticket { flow.open(userId: userId, signInGeneration: signInGeneration) }

    public mutating func reconcile(_ presence: RequestsPresence) {
        switch presence {
        case .live: break
        case .popped:
            flow.closeFlow()
        case .leftChat:
            flow.closeFlow()
            handoff.cancel()
        case .signedOut:
            flow.endSession()
            handoff.cancel()
        }
    }

    public mutating func hideInvitation(_ id: String) { board.removeInvitation(id) }
    public mutating func beginAnswer(_ id: String, _ ticket: RequestsFlow.Ticket, now: SessionNow) -> Bool {
        guard flow.isFlowLive(ticket, now: now) else { return false }
        return board.begin(id)
    }

    public mutating func answerSucceeded(_ decision: RequestDecision, id: String, threadId: String?, _ ticket: RequestsFlow.Ticket, now: SessionNow) -> RequestsEffects {
        guard flow.isSessionCurrent(ticket, now: now) else { return .none }
        var effects = RequestsEffects()
        effects.dataChanged = true
        guard flow.isFlowLive(ticket, now: now) else { return effects }
        let name = board.request(id)?.person.name ?? ""
        board.answered(id)
        effects.refreshBoard = true
        switch decision {
        case .accept:
            effects.toast = .success(RequestsCopy.connected(name))
            if let threadId {
                handoff.arm(threadId: threadId, userId: ticket.userId, requestId: id, generation: ticket.generation, signInGeneration: ticket.signInGeneration)
                effects.leave = true
            }
        case .decline:
            break
        }
        return effects
    }

    public mutating func answerFailed(id: String, error: APIError, _ ticket: RequestsFlow.Ticket, now: SessionNow) -> RequestsEffects {
        guard flow.isSessionCurrent(ticket, now: now) else { return .none }
        var effects = RequestsEffects()
        effects.handle = error
        effects.dataChanged = true
        guard flow.isFlowLive(ticket, now: now) else { return effects }
        switch board.failed(id, error) {
        case .gone: effects.toast = .gone
        case .kept: effects.toast = .failure(error)
        }
        effects.refreshBoard = true
        return effects
    }

    public mutating func beginLoad(_ ticket: RequestsFlow.Ticket, now: SessionNow) -> Int? {
        guard flow.isFlowLive(ticket, now: now) else { return nil }
        return board.beginLoad()
    }

    public mutating func loadSucceeded(_ token: Int, _ fresh: ConnectionRequests, _ ticket: RequestsFlow.Ticket, now: SessionNow) {
        guard flow.isFlowLive(ticket, now: now) else { return }
        if board.applyLoad(token, fresh) {
            loaded = true
            loadFailure = nil
        }
    }

    public mutating func loadFailed(_ error: APIError, quiet: Bool, _ ticket: RequestsFlow.Ticket, now: SessionNow) -> RequestsEffects {
        guard flow.isSessionCurrent(ticket, now: now) else { return .none }
        var effects = RequestsEffects()
        effects.handle = error
        if flow.isFlowLive(ticket, now: now), !quiet, !loaded { loadFailure = error.plainMessage }
        return effects
    }

    public mutating func claimHandoff(generation: Int) -> RequestsHandoff.Pending? {
        guard let pending = handoff.pending, pending.generation == generation else { return nil }
        handoff.cancel()
        return pending
    }
}
