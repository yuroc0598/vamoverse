import Foundation

public struct ClassMenuAction: Sendable, Equatable {
    public let id: String
    public let label: String
    public let destructive: Bool
    public init(id: String, label: String, destructive: Bool = false) {
        self.id = id; self.label = label; self.destructive = destructive
    }
}

public enum ClassWaitlistLogic {
    public static func rowState(_ entry: RosterEntry) -> String {
        if let state = entry.state { return state }
        switch entry.status {
        case "waitlisted": return "waiting"
        case "offered": return "offered"
        case "invited": return "invited"
        case "requested": return "asking"
        default: return "booked"
        }
    }

    public static func isPaid(_ entry: RosterEntry) -> Bool {
        if let paid = entry.paid { return paid == "paid" || paid == "reported" }
        return ["paid", "paid_external", "credit"].contains(entry.paymentStatus)
    }

    public static func isReported(_ entry: RosterEntry) -> Bool {
        entry.paid == "reported"
    }

    public static func badge(_ entry: RosterEntry) -> String? {
        switch rowState(entry) {
        case "waiting": "Waitlist"
        case "offered": "Spot offered"
        case "invited": "Invited"
        default: nil
        }
    }

    public static func positionLine(position: Int) -> String {
        "#\(position) on the waitlist"
    }

    public static func offeredRowLine(heldUntil: Date?, timeZone: String) -> String {
        if let held = heldUntil { return "Offered · until \(WaitPlaceLogic.heldUntil(held, timeZone: timeZone))" }
        return "Offered"
    }

    public static func removeRefundLine(_ refund: RemovePreviewRefund) -> String {
        switch refund.way {
        case "card":
            if refund.totalCents <= 0 { return "Nothing goes back." }
            return "\(VamoFormat.money(refund.totalCents)) goes back to the card."
        case "direct":
            if refund.totalCents <= 0 { return "Nothing goes back." }
            if let method = refund.method { return "You send \(VamoFormat.money(refund.totalCents)) back by \(payMethodName(method))." }
            return "You send \(VamoFormat.money(refund.totalCents)) back."
        default:
            return "Nothing goes back."
        }
    }

    public static func offeredSpotLine(name: String) -> String {
        "\(name) gets the spot offered."
    }

    public static func paidByLine(method: PayMethod?) -> String? {
        guard let method, !method.isEmpty else { return nil }
        if method == "card" { return BookingPayLine.paidByCard + "." }
        return "Paid by \(payMethodName(method))."
    }

    public static func bookingBlocksAdd(_ status: String) -> Bool {
        ["held", "invited", "requested", "confirmed", "waitlisted", "offered"].contains(status)
    }

    public static func payMethodName(_ method: PayMethod) -> String {
        switch method {
        case "cash": return "Cash"
        case "card": return "Card"
        case "venmo": return "Venmo"
        case "zelle": return "Zelle"
        default: return method
        }
    }

    public static func subline(_ entry: RosterEntry, timeZone: String) -> String? {
        let state = rowState(entry)
        if state == "waiting" {
            if let position = entry.position { return "On the waitlist · #\(position)" }
            return "On the waitlist"
        }
        if state == "offered" {
            if let held = entry.heldUntil { return "Spot offered · held until \(WaitPlaceLogic.heldUntil(held, timeZone: timeZone))" }
            return "Spot offered"
        }
        if state == "invited" {
            if let held = entry.heldUntil { return "Invited · held until \(WaitPlaceLogic.heldUntil(held, timeZone: timeZone))" }
            return "Invited"
        }
        return nil
    }

    public static func methodName(_ method: PayMethod) -> String {
        switch method {
        case "cash": return "Cash"
        case "card": return "Card"
        case "venmo": return "Venmo"
        case "zelle": return "Zelle"
        default: return method
        }
    }

    public static func claimLine(first: String, amountCents: Int, method: PayMethod) -> String {
        "\(first) says they paid \(VamoFormat.money(amountCents)) by \(methodName(method))."
    }

    public static func payerFirstName(entry: RosterEntry) -> String {
        firstName(entry.contactName ?? entry.playerName)
    }

    public static func gotItItem(entry: RosterEntry, title: String) -> String {
        if entry.junior, let contact = entry.contactName, contact != entry.playerName {
            return "\(firstName(entry.playerName))’s \(title)"
        }
        return title
    }

    public static func menu(_ entry: RosterEntry) -> [ClassMenuAction] {
        if let allowed = entry.allowed { return menuForAllowed(entry, allowed: allowed) }
        let can = entry.actions
        switch rowState(entry) {
        case "offered":
            if can?.remove == true { return [ClassMenuAction(id: "removeWaitlist", label: "Remove from waitlist", destructive: true)] }
            return []
        case "invited":
            var actions: [ClassMenuAction] = []
            if can?.remind == true { actions.append(ClassMenuAction(id: "remind", label: "Send reminder")) }
            actions.append(ClassMenuAction(id: "cancelInvite", label: "Cancel invite", destructive: true))
            return actions
        case "waiting":
            var actions: [ClassMenuAction] = []
            if can?.admit == true { actions.append(ClassMenuAction(id: "admit", label: entry.admitLabel ?? "Admit \(firstName(entry.playerName))")) }
            if can?.remove == true { actions.append(ClassMenuAction(id: "removeWaitlist", label: "Remove from waitlist", destructive: true)) }
            return actions
        case "asking":
            var actions: [ClassMenuAction] = []
            if can?.approve == true { actions.append(ClassMenuAction(id: "approve", label: "Approve")) }
            if can?.decline == true { actions.append(ClassMenuAction(id: "decline", label: "Decline")) }
            return actions
        default:
            if isPaid(entry) && !isReported(entry) {
                var actions: [ClassMenuAction] = []
                if let fix = entry.paidFix, fix.methods.contains(where: { $0 != fix.current }) { actions.append(ClassMenuAction(id: "changePaid", label: "Change how they paid")) }
                if can?.remove == true { actions.append(ClassMenuAction(id: "remove", label: "Remove", destructive: true)) }
                return actions
            }
            var actions: [ClassMenuAction] = []
            if entry.sentClaim != nil { actions.append(ClassMenuAction(id: "gotIt", label: "Got it")) }
            if can?.remind == true { actions.append(ClassMenuAction(id: "remind", label: "Send reminder")) }
            if can?.markPaid == true, entry.sentClaim?.checkId == nil { actions.append(ClassMenuAction(id: "markPaid", label: entry.markPaidLabel ?? "Mark paid")) }
            if can?.remove == true { actions.append(ClassMenuAction(id: "remove", label: "Remove", destructive: true)) }
            return actions
        }
    }

    public static func menuForAllowed(_ entry: RosterEntry, allowed: [String]) -> [ClassMenuAction] {
        let state = rowState(entry)
        var out = allowed.compactMap { action -> ClassMenuAction? in
            switch action {
            case "admit": return ClassMenuAction(id: "admit", label: entry.admitLabel ?? "Admit \(firstName(entry.playerName))")
            case "remove":
                let rostered = state == "waiting" || state == "offered"
                return ClassMenuAction(id: rostered ? "removeWaitlist" : "remove", label: rostered ? "Remove from waitlist" : "Remove", destructive: true)
            case "remind": return ClassMenuAction(id: "remind", label: "Send reminder")
            case "mark_paid": return ClassMenuAction(id: "markPaid", label: entry.markPaidLabel ?? "Mark paid")
            default: return nil
            }
        }
        if entry.actions?.approve == true { out.append(ClassMenuAction(id: "approve", label: "Approve")) }
        if entry.actions?.decline == true { out.append(ClassMenuAction(id: "decline", label: "Decline")) }
        if entry.sentClaim?.checkId != nil {
            out.removeAll { $0.id == "markPaid" }
        }
        if entry.sentClaim != nil {
            out.insert(ClassMenuAction(id: "gotIt", label: "Got it"), at: 0)
        }
        return out
    }

    public static func admitOverLimit(taken: Int, capacity: Int) -> Bool? {
        capacity > 0 && taken >= capacity ? true : nil
    }

    public static func noShowFallback(first: String) -> String {
        "Mark \(first) as a no-show?"
    }

    public static func admitQuestion(first: String, title: String, booked: Int, capacity: Int, wouldMake: Int, priceCents: Int, offeredNames: [String] = []) -> (title: String, body: String) {
        let pay = "and \(first) will be asked to pay \(VamoFormat.money(priceCents))."
        if booked >= capacity {
            return ("Admit \(first)?", "\(title) is full (\(booked) of \(capacity)). That makes \(wouldMake) players, \(pay)")
        }
        if !offeredNames.isEmpty {
            return ("Admit \(first)?", "\(booked) of \(capacity) are booked, and \(offersClause(names: offeredNames)). That makes \(wouldMake) players, \(pay)")
        }
        return ("Admit \(first)?", "That makes \(wouldMake) players, \(pay)")
    }

    public static func offersClause(names: [String]) -> String {
        if names.count == 1 { return "\(names[0])’s offer stays open" }
        return "offers to \(names.joined(separator: " and ")) stay open"
    }

    public static func offeredFirstNames(_ entries: [RosterEntry]) -> [String] {
        entries.filter { rowState($0) == "offered" }.map { firstName($0.playerName) }
    }

    public static func tooLowLine(booked: Int, held: Int, lowest: Int) -> String {
        if held > 0 { return "\(booked) booked and \(held) offered or invited, so the limit can’t go below \(lowest)." }
        return "\(booked) booked, so the limit can’t go below \(lowest)."
    }

    public static func seatsHeadline(booked: Int, capacity: Int) -> String {
        booked >= capacity ? "Full" : "\(booked) of \(capacity) booked"
    }

    public static func waitHeadline(waiting: Int) -> String? {
        waiting > 0 ? "\(waiting) on waitlist" : nil
    }

    public static func offersHeadline(offered: Int) -> String? {
        switch offered {
        case 0: nil
        case 1: "1 spot offered to the waitlist"
        default: "\(offered) spots offered to the waitlist"
        }
    }

    public static func firstName(_ name: String) -> String {
        EventPlayerStatus.firstName(name)
    }
}

public protocol ClassWaitlistTransport: Sendable {
    func admit(_ input: AdmitWaitlistInput) async throws(APIError) -> AdmitResult
    func removeFromWaitlist(_ input: RemoveFromWaitlistInput) async throws(APIError) -> WaitPlace
    func remove(_ input: CancelBookingInput) async throws(APIError) -> BookingCancelled
    func remind(_ input: RemindInput) async throws(APIError) -> Reminded
    func markPaid(_ input: BookingMarkPaidInput) async throws(APIError) -> MarkPaidResult
    func cancelInvite(_ input: CancelBookingInput) async throws(APIError) -> BookingCancelled
    func gotIt(_ input: ClaimAnswerInput) async throws(APIError) -> ClaimAnswered
    func changePaid(_ input: BookingChangePaidInput) async throws(APIError) -> PaidFixResult
    func approve(_ input: BookingInput) async throws(APIError) -> Answered
    func decline(_ input: BookingInput) async throws(APIError) -> Answered
    func removePreview(_ input: BookingCardInput) async throws(APIError) -> RemovePreview
}

public struct LiveClassWaitlistTransport: ClassWaitlistTransport {
    public let api: APIClient
    public init(api: APIClient) { self.api = api }
    public func admit(_ input: AdmitWaitlistInput) async throws(APIError) -> AdmitResult { try await api.run(.admitWaitlisted, input) }
    public func removeFromWaitlist(_ input: RemoveFromWaitlistInput) async throws(APIError) -> WaitPlace { try await api.run(.removeFromWaitlist, input) }
    public func remove(_ input: CancelBookingInput) async throws(APIError) -> BookingCancelled { try await api.run(.cancelBooking, input) }
    public func remind(_ input: RemindInput) async throws(APIError) -> Reminded { try await api.run(.remindToPay, input) }
    public func markPaid(_ input: BookingMarkPaidInput) async throws(APIError) -> MarkPaidResult { try await api.run(.markBookingPaid, input) }
    public func cancelInvite(_ input: CancelBookingInput) async throws(APIError) -> BookingCancelled { try await api.run(.cancelBooking, input) }
    public func gotIt(_ input: ClaimAnswerInput) async throws(APIError) -> ClaimAnswered { try await api.run(.answerPaymentCheck, input) }
    public func changePaid(_ input: BookingChangePaidInput) async throws(APIError) -> PaidFixResult { try await api.run(.changeBookingPaid, input) }
    public func approve(_ input: BookingInput) async throws(APIError) -> Answered { try await api.run(.approveBooking, input) }
    public func decline(_ input: BookingInput) async throws(APIError) -> Answered { try await api.run(.declineBooking, input) }
    public func removePreview(_ input: BookingCardInput) async throws(APIError) -> RemovePreview { try await api.run(.removeBookingPreview, input) }
}
