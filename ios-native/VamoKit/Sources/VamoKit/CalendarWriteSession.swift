import Foundation

public enum CalendarWriteOutcome: Sendable {
    case applied(unchanged: Bool)
    case refused(CalendarRefusal)
    case failed(APIError)
    case dropped
}

public struct CalendarWriteSession: Sendable, Equatable {
    public struct Ticket: Sendable, Equatable {
        public let sequence: Int
        public let scope: CalendarScope
        public let kind: CalendarForm.Kind
    }

    public private(set) var inFlight: Ticket?
    private var counter = 0

    public init() {}

    public mutating func begin(form: inout CalendarForm, model: CalendarModel, scope: CalendarScope) -> (ticket: Ticket, request: CalendarWriteRequest)? {
        guard inFlight == nil, form.phase == .editing, form.targeting.scope.accepts(scope), scope.accepts(form.targeting.scope),
              let revision = model.revision, revision == form.targeting.revision, !model.isStale,
              case .layout(let layout) = model.renderDay(form.date), let request = form.beginSubmit(layout: layout) else { return nil }
        counter += 1
        let ticket = Ticket(sequence: counter, scope: scope, kind: form.kind)
        inFlight = ticket
        return (ticket, request)
    }

    public mutating func finish(_ ticket: Ticket, result: Result<AvailabilityWriteResult, APIError>, current: CalendarScope, cancelled: Bool, form: inout CalendarForm, model: inout CalendarModel) -> CalendarWriteOutcome {
        guard ticket == inFlight else { return .dropped }
        inFlight = nil
        guard !cancelled, ticket.scope.accepts(current) else {
            var committed = false
            switch result {
            case .success: committed = true
            case .failure(let error): committed = CalendarRefusal(error: error) == nil && error.mayHaveCommitted
            }
            if committed, ticket.scope.accepts(current) {
                form.applyUnknownOutcome(nil)
                model.markUnknownOutcome()
            } else {
                form.abandonSubmit()
            }
            return .dropped
        }
        let timezone = model.providerTimezone
        switch result {
        case .success(let written):
            if let timezone { model.mergeWrite(revision: written.revision, days: written.days(timezone: timezone)) }
            form.succeeded()
            return .applied(unchanged: written.unchanged)
        case .failure(let error):
            guard let refusal = CalendarRefusal(error: error) else {
                if error.mayHaveCommitted {
                    form.applyUnknownOutcome(error)
                    model.markUnknownOutcome()
                } else {
                    form.applyFailure(error)
                }
                return .failed(error)
            }
            if let timezone, let days = refusal.refreshedDays(timezone: timezone) { model.mergeWrite(revision: refusal.revision, days: days) }
            form.apply(refusal: refusal)
            return .refused(refusal)
        }
    }
}

extension APIError {
    var mayHaveCommitted: Bool { code == "network" || code == "decoding" || status >= 500 }
}
