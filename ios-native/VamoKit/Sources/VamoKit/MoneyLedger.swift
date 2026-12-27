import Foundation

public struct MoneyLedgerInput: Encodable, Sendable {
    public let timezone: String
    public let before: String?
    public let messageRefs: Bool?

    public init(timezone: String, before: String? = nil, messageRefs: Bool? = nil) {
        self.timezone = timezone
        self.before = before
        self.messageRefs = messageRefs
    }
}

public struct MoneyMessageRowInput: Encodable, Sendable, Equatable {
    public let messageRef: String

    public init(messageRef: String) {
        self.messageRef = messageRef
    }
}

extension Call where Input == MoneyMessageRowInput, Output == ThreadStarted { public static var messageAboutMoney: Self { .init(.messageAboutMoney) } }

public struct MoneyLedgerAction: Decodable, Sendable {
    public let key: String
    public let command: String?
    public let input: JSONValue?
    public let methods: [String]?
    public let defaultMethod: String?
    public let confirm: String?
    public let request: TodoList.ActionRequest?
}

public struct MoneyLedgerDestination: Decodable, Sendable {
    public let kind: String
    public let path: String
}

public struct MoneyLedgerRow: Decodable, Identifiable, Sendable {
    public static func forLine(forText: String?, dateText: String?, whenText: String) -> String? {
        if let forText, !forText.isEmpty { return forText }
        guard let dateText, !dateText.isEmpty, !whenText.isEmpty, whenText != dateText else { return nil }
        return "For \(whenText)"
    }

    public let id: String
    public let kind: String
    public let ref: String
    public let side: String
    public let amountCents: Int
    public let amountText: String
    public let person: String
    public let personFull: String?
    public let what: String?
    public let sessionKind: String?
    public let dateText: String?
    public let photoUrl: String?
    public let title: String
    public let whenText: String
    public let at: Date
    public let state: String
    public let label: String
    public let method: String?
    public let actions: [MoneyLedgerAction]
    public let destination: MoneyLedgerDestination?
    public let group: Bool?
    public let messageRef: String?
    public let remindedText: String?
    public let chargeAt: Date?
    public let forText: String?
    public let refund: Bool?
    public let covers: [String]?
    public let childrenText: String?
}

public struct MoneyLedger: Decodable, Sendable {
    public struct Month: Decodable, Identifiable, Sendable {
        public let month: String
        public let monthText: String
        public let rows: [MoneyLedgerRow]
        public var id: String { month }
    }

    public let timezone: String
    public let pending: [MoneyLedgerRow]
    public let pendingCount: Int
    public let pendingIncomplete: Bool
    public fileprivate(set) var completed: [Month]
    public fileprivate(set) var nextBefore: String?

    fileprivate var isValid: Bool {
        pendingCount == pending.count && completed.allSatisfy { !$0.rows.isEmpty }
            && (nextBefore.map { $0.range(of: #"^[0-9]{4}-[0-9]{2}$"#, options: .regularExpression) != nil } ?? true)
    }

    public static func isRefundRow(_ row: MoneyLedgerRow) -> Bool {
        if let refund = row.refund { return refund }
        return row.title.hasPrefix("Refund")
    }

    public static func shownRow(_ ledger: MoneyLedger, id: String, ref: String, refund: Bool) -> MoneyLedgerRow? {
        let rows = ledger.pending + ledger.completed.flatMap(\.rows)
        return rows.first { $0.id == id } ?? detailRow(ledger, ref: ref, refund: refund)
    }

    public static func detailRow(_ ledger: MoneyLedger, ref: String, refund: Bool) -> MoneyLedgerRow? {
        let rows = ledger.pending + ledger.completed.flatMap(\.rows)
        if refund {
            return rows.first { $0.ref == ref && isRefundRow($0) }
                ?? rows.first { isRefundRow($0) && $0.covers?.contains(ref) == true }
        }
        return rows.first { $0.ref == ref && !isRefundRow($0) }
            ?? rows.first { !isRefundRow($0) && $0.covers?.contains(ref) == true }
            ?? rows.first { $0.ref == ref && isRefundRow($0) }
            ?? rows.first { isRefundRow($0) && $0.covers?.contains(ref) == true }
    }
}

extension Call where Input == MoneyLedgerInput, Output == MoneyLedger { public static var listLedger: Self { .init(.listLedger) } }

public enum MoneyLedgerSegment: String, CaseIterable, Hashable, Sendable {
    case pending, completed

    public var title: String { self == .pending ? "Pending" : "Completed" }
    public var empty: String { self == .pending ? "Nothing pending." : "No completed payments." }
    public var totalLabels: (receive: String, pay: String) { self == .pending ? ("To receive", "To pay") : ("Received", "Paid") }
}

public struct MoneyTotals: Equatable, Sendable {
    public let receiveCents: Int
    public let payCents: Int
    public let refundedCents: Int
    public let scheduledCents: Int

    public init(receiveCents: Int, payCents: Int, refundedCents: Int = 0, scheduledCents: Int = 0) {
        self.receiveCents = receiveCents
        self.payCents = payCents
        self.refundedCents = refundedCents
        self.scheduledCents = scheduledCents
    }

    init(_ rows: [MoneyLedgerRow], pending: Bool = false) {
        var receive = 0
        var pay = 0
        var refunded = 0
        var scheduled = 0
        for row in rows {
            if pending && row.side == "pay" && (row.state == "sent" || row.chargeAt != nil) {
                if row.state != "sent" && row.amountCents < 0 { scheduled -= row.amountCents }
                continue
            }
            if row.amountCents > 0 { receive += row.amountCents }
            else { pay -= row.amountCents }
            if row.state == "refunded" && row.amountCents < 0 { refunded -= row.amountCents }
        }
        self.init(receiveCents: receive, payCents: pay, refundedCents: refunded, scheduledCents: scheduled)
    }
}

public struct MoneyLedgerRead: Sendable {
    public enum Status: Equatable, Sendable {
        case loading, failed, incomplete, empty, loaded
    }

    private enum PageStatus: Equatable, Sendable { case loading, failed, ready }
    public private(set) var snapshot: MoneyLedger?
    private var first: PageStatus = .loading
    private var older: PageStatus = .ready
    private var request = 0

    public init() {}

    public var canLoadOlder: Bool { first == .ready && older == .ready && snapshot?.nextBefore != nil }

    public mutating func begin(before: String? = nil) -> Int? {
        if let before {
            guard first == .ready, older != .loading, snapshot?.nextBefore == before else { return nil }
            older = .loading
        } else {
            first = .loading
            older = .ready
        }
        request += 1
        return request
    }

    @discardableResult
    public mutating func finish(_ reply: Int, before: String? = nil, page: MoneyLedger?) -> Bool {
        guard reply == request else { return false }
        if let before {
            guard older == .loading, var current = snapshot, current.nextBefore == before else { return false }
            guard let page, page.isValid, page.timezone == current.timezone, page.nextBefore.map({ $0 < before }) ?? true else {
                older = .failed
                return true
            }
            var seen = Set(current.completed.map(\.month))
            current.completed += page.completed.filter { $0.month < before && seen.insert($0.month).inserted }
            current.nextBefore = page.nextBefore
            snapshot = current
            older = .ready
        } else {
            guard first == .loading else { return false }
            if let page, page.isValid {
                snapshot = page
                first = .ready
            } else {
                first = .failed
            }
        }
        return true
    }

    public func status(_ segment: MoneyLedgerSegment) -> Status {
        if first == .loading { return .loading }
        if first == .failed { return .failed }
        guard let snapshot else { return .loading }
        switch segment {
        case .pending:
            if snapshot.pendingIncomplete { return .incomplete }
            return snapshot.pending.isEmpty ? .empty : .loaded
        case .completed:
            if older == .failed { return .incomplete }
            if older == .loading || (snapshot.completed.isEmpty && snapshot.nextBefore != nil) { return .loading }
            return snapshot.completed.isEmpty ? .empty : .loaded
        }
    }

    public func retryBefore(_ segment: MoneyLedgerSegment) -> String? {
        first == .ready && older == .failed && segment == .completed ? snapshot?.nextBefore : nil
    }

    /// Hero totals come only from the currently accepted ledger read; nil when they cannot be stated.
    public func totals(_ segment: MoneyLedgerSegment) -> MoneyTotals? {
        guard first == .ready, let snapshot else { return nil }
        switch segment {
        case .pending:
            return snapshot.pendingIncomplete ? nil : MoneyTotals(snapshot.pending, pending: true)
        case .completed:
            guard older == .ready, snapshot.nextBefore == nil else { return nil }
            return MoneyTotals(snapshot.completed.flatMap(\.rows))
        }
    }
}
