import Foundation

public typealias PayMethod = String

public struct PayHow: Decodable, Sendable, Equatable {
    public let venmoHandle: String?
    public let venmoQr: String?
    public let zelleQr: String?
    public let zelleContact: String?
    public let methodChoices: [MethodChoice]
}

public struct GetPaid: Decodable, Sendable, Equatable {
    public struct Method: Decodable, Sendable, Equatable, Identifiable {
        public let method: PayMethod
        public let on: Bool
        public let summary: String
        public let hasQr: Bool
        public let reason: String?
        public var id: String { method }
    }

    public let payHow: PayHow
    public let takesCash: Bool
    public let methods: [Method]
    public let ready: Bool

    private enum CodingKeys: String, CodingKey { case takesCash, methods, ready }

    public init(from decoder: any Decoder) throws {
        payHow = try PayHow(from: decoder)
        let c = try decoder.container(keyedBy: CodingKeys.self)
        takesCash = try c.decode(Bool.self, forKey: .takesCash)
        methods = try c.decode([Method].self, forKey: .methods)
        ready = try c.decode(Bool.self, forKey: .ready)
    }
}

public struct HowIGetPaidRow: Sendable, Equatable, Identifiable {
    public let id: String
    public let title: String
    public let summary: String
    public let on: Bool
    public let qr: String?
}

public enum HowIGetPaid {
    public static func title(for method: PayMethod) -> String {
        switch method {
        case "venmo": "Venmo"
        case "zelle": "Zelle"
        case "card": "Card"
        case "cash": "Cash at court"
        default: method.prefix(1).uppercased() + method.dropFirst()
        }
    }

    public static func rows(_ paid: GetPaid) -> [HowIGetPaidRow] {
        paid.methods.map { method in
            let qr: String? = switch method.method {
            case "venmo": method.hasQr ? paid.payHow.venmoQr.flatMap { $0.isEmpty ? nil : $0 } : nil
            case "zelle": method.hasQr ? paid.payHow.zelleQr.flatMap { $0.isEmpty ? nil : $0 } : nil
            default: nil
            }
            let summary = method.method == "cash" && method.on ? "Cash at court" : method.summary
            return HowIGetPaidRow(id: method.method, title: title(for: method.method), summary: summary, on: method.on, qr: qr)
        }
    }

    public static func subtitleTitle(for method: PayMethod) -> String {
        method == "cash" ? "Cash" : title(for: method)
    }

    public static func subtitle(_ paid: GetPaid?) -> String? {
        guard let paid else { return nil }
        let enabled = paid.methods.filter(\.on).map { subtitleTitle(for: $0.method) }
        return enabled.isEmpty ? "No methods" : enabled.joined(separator: " · ")
    }

    public enum Link: Sendable, Equatable {
        case none
        case payouts
    }

    public static func entryVisible(liveIsProvider: Bool?) -> Bool { liveIsProvider == true }

    public static func isDenied(_ error: APIError) -> Bool { error.status == 403 || error.code == "forbidden" }

    public static func shouldHandle(_ error: APIError) -> Bool { !isDenied(error) }

    public enum Presentation: Sendable, Equatable {
        case hidden
        case loading
        case loaded(GetPaid)
        case failed(APIError)
    }

    public static func presentation(liveIsProvider: Bool?, value: GetPaid?, failure: APIError?) -> Presentation {
        guard entryVisible(liveIsProvider: liveIsProvider) else { return .hidden }
        if let value { return .loaded(value) }
        if let failure { return .failed(failure) }
        return .loading
    }

    public static let editMethodsTitle = "Edit payment methods"
    public static let sharedEditMethods: Set<PayMethod> = ["venmo", "zelle"]

    public static func link(for method: PayMethod) -> Link { method == "card" ? .payouts : .none }

    public static func showsSharedEdit(_ rows: [HowIGetPaidRow]) -> Bool { rows.contains { sharedEditMethods.contains($0.id) } }
}

extension Call where Input == NoInput, Output == GetPaid { public static var getPayMethods: Self { .init(.getPayMethods) } }

public struct MethodChoice: Codable, Sendable, Equatable, Hashable, Identifiable {
    public let value: PayMethod
    public let allowed: Bool
    public let reason: String?
    public let message: String?
    public var id: String { value }
}

public struct PayOption: Codable, Sendable, Equatable, Hashable, Identifiable {
    public let method: PayMethod
    public let priceCents: Int
    public let processingFeeCents: Int
    public let totalCents: Int
    public let cardTiming: String?
    public let timingText: String?
    public var id: String { method }
}

public enum PayOptionDetail {
    public static func timing(showsTiming: Bool, timingText: String?, cardTiming: String?) -> String? {
        guard showsTiming else { return nil }
        return timingText ?? cardTiming.flatMap { $0 == "at_booking" ? nil : Labels.shared.cardTiming($0) }
    }

    public static func line(showsFee: Bool, timing: String?, feeText: String) -> String? {
        showsFee ? (timing.map { "\($0) · " } ?? "") + feeText : timing
    }
}

public struct ClaimState: Decodable, Sendable, Equatable {
    public let text: String
    public let messageLabel: String?
    public let providerId: String
}

public struct ChangeMethodChoice: Decodable, Sendable, Equatable {
    public let title: String
    public let options: [PayOption]
}

extension ChangeMethodChoice {
    public var usable: [PayOption] { options.filter { $0.method != "card" } }
}

public struct ChangeMethodInput: Encodable, Sendable {
    public let bookingId: String
    public let token: String?
    public let method: PayMethod
    public init(bookingId: String, token: String?, method: PayMethod) { self.bookingId = bookingId; self.token = token; self.method = method }
}

public struct MethodChanged: Decodable, Sendable, Equatable {
    public let message: String?
}

extension Call where Input == ChangeMethodInput, Output == MethodChanged { public static var changePayMethod: Self { .init(.changePayMethod) } }

public struct ToPay: Decodable, Sendable, Equatable {
    public struct Item: Decodable, Sendable, Equatable, Identifiable {
        public let bookingId: String?
        public let registrationId: String?
        public let orderId: String?
        public let playerName: String
        public let title: String
        public let whenText: String
        public let amountCents: Int
        public let amountText: String
        public let howText: String?
        public let dueText: String?
        public let note: String?
        public let waiting: Bool?
        public let coachName: String?
        public let cardFailed: Bool?
        public let feeKind: String?
        public let link: String
        public var id: String { bookingId ?? registrationId ?? link }
    }
    public let title: String
    public let totalCents: Int
    public let count: Int
    public let items: [Item]
}

extension Call where Input == NoInput, Output == ToPay? { public static var getToPay: Self { .init(.getToPay) } }

public struct PaidFix: Decodable, Sendable, Equatable {
    public struct Target: Decodable, Sendable, Equatable {
        public let bookingId: String?
        public let registrationId: String?
    }
    public let target: Target
    public let methods: [PayMethod]
    public let current: PayMethod?
    public let changeLabel: String
    public let notPaidLabel: String
    public let notPaidConfirm: String
}

public struct ChangePaidInput: Encodable, Sendable {
    public let bookingId: String?
    public let registrationId: String?
    public let method: PayMethod
    public init(bookingId: String? = nil, registrationId: String? = nil, method: PayMethod) { self.bookingId = bookingId; self.registrationId = registrationId; self.method = method }
}

public struct BookingChangePaidInput: Encodable, Sendable {
    public let bookingId: String
    public let method: PayMethod
    public init(bookingId: String, method: PayMethod) { self.bookingId = bookingId; self.method = method }
}

public struct NotPaidInput: Encodable, Sendable {
    public let bookingId: String?
    public let registrationId: String?
    public init(bookingId: String? = nil, registrationId: String? = nil) { self.bookingId = bookingId; self.registrationId = registrationId }
}

public struct BookingNotPaidInput: Encodable, Sendable {
    public let bookingId: String
    public init(bookingId: String) { self.bookingId = bookingId }
}

public struct ClaimAnswerInput: Encodable, Sendable {
    public let checkId: String
    public let got: Bool
    public init(checkId: String, got: Bool) { self.checkId = checkId; self.got = got }
}

public struct ClaimAnswered: Decodable, Sendable, Equatable {
    public let message: String
}

extension Call where Input == ClaimAnswerInput, Output == ClaimAnswered { public static var answerPaymentCheck: Self { .init(.answerPaymentCheck) } }

public struct PaidFixResult: Decodable, Sendable, Equatable {
    public let message: String?
}

extension Call where Input == ChangePaidInput, Output == PaidFixResult { public static var changeRegistrationPaid: Self { .init(.changeRegistrationPaid) } }
extension Call where Input == BookingChangePaidInput, Output == PaidFixResult { public static var changeBookingPaid: Self { .init(.changeBookingPaid) } }

extension Call where Input == NotPaidInput, Output == PaidFixResult { public static var markRegistrationNotPaid: Self { .init(.markRegistrationNotPaid) } }
extension Call where Input == BookingNotPaidInput, Output == PaidFixResult { public static var markBookingNotPaid: Self { .init(.markBookingNotPaid) } }

public struct PayByCard: Decodable, Sendable, Equatable {
    public let amountCents: Int
    public let processingFeeCents: Int
    public let totalCents: Int
}

public struct HowToPay: Decodable, Sendable, Equatable {
    public let sentLabel: String?
    public struct Venmo: Decodable, Sendable, Equatable {
        public let handle: String
        public let appUrl: URL
        public let webUrl: URL
        public let qr: String?
    }
    public struct Zelle: Decodable, Sendable, Equatable {
        public let qr: String?
        public let contact: String?
    }
    public struct Sent: Decodable, Sendable, Equatable {
        public let method: PayMethod
        public let at: Date
        public let amountCents: Int
        public let backCents: Int
    }

    public let method: PayMethod?
    public let payNow: Bool
    public let amountCents: Int
    public let amountText: String
    public let note: String
    public let payeeName: String
    public let venmo: Venmo?
    public let zelle: Zelle?
    public let cash: Bool
    public let sent: Sent?
    public let notReceivedAt: Date?
    public let canMarkSent: Bool

    public var showNotReceived: Bool { sent == nil && notReceivedAt != nil }
}

public enum ClassPayCopy {
    public static func coachFirst(_ payeeName: String) -> String {
        payeeName.split(separator: " ").first.map(String.init) ?? payeeName
    }

    public static func venmoExplainer(amountText: String, coachFirst: String) -> String {
        "Opens Venmo with \(amountText) to \(coachFirst) filled in. Come back and tap I’ve sent it."
    }

    public static func zelleExplainer(amountText: String, contact: String) -> String {
        "Send \(amountText) by Zelle in your bank app to \(contact). Then tap I’ve sent it."
    }
}

public struct OwedActions: Decodable, Sendable, Equatable {
    public let markPaid: Bool
}

public struct SentClaim: Decodable, Sendable, Equatable, Hashable {
    public let method: PayMethod
    public let at: Date
    public let amountCents: Int
    public let backCents: Int
    public let checkId: String?
}

public struct RefundOptions: Decodable, Sendable, Equatable, Hashable {
    public let full: String
    public let policy: String?
    public let none: String
}

public struct RefundDirect: Decodable, Sendable, Equatable, Hashable {
    public let amountCents: Int
    public let method: PayMethod
    public let payeeName: String
    public let confirm: String?
}

public struct RefundSent: Decodable, Sendable, Equatable, Hashable {
    public let amountCents: Int
    public let method: PayMethod
    public let payeeName: String
    public let at: Date
    public let text: String
}

public struct RefundSentResult: Decodable, Sendable, Equatable {
    public let sent: Bool
}

public struct PayHowUpdateInput: Encodable, Sendable {
    public let venmoHandle: String?
    public let zelleContact: String?
    public init(venmoHandle: String?, zelleContact: String?) { self.venmoHandle = venmoHandle; self.zelleContact = zelleContact }

    private enum CodingKeys: String, CodingKey { case venmoHandle, zelleContact }
    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(venmoHandle, forKey: .venmoHandle)
        try c.encode(zelleContact, forKey: .zelleContact)
    }
}

public struct UploadQrInput: Encodable, Sendable {
    public let kind: String
    public let contentType: String
    public let data: String
    public init(kind: String, contentType: String, data: String) { self.kind = kind; self.contentType = contentType; self.data = data }
}

public struct QrKindInput: Encodable, Sendable {
    public let kind: String
    public init(kind: String) { self.kind = kind }
}

public struct MarkSentInput: Encodable, Sendable {
    public let bookingId: String
    public let token: String?
    public let method: PayMethod
    public let seenAmountCents: Int?
    public init(bookingId: String, token: String?, method: PayMethod, seenAmountCents: Int? = nil) { self.bookingId = bookingId; self.token = token; self.method = method; self.seenAmountCents = seenAmountCents }
}

public struct EventMarkSentInput: Encodable, Sendable {
    public let registrationId: String
    public let token: String?
    public let method: PayMethod
    public let seenAmountCents: Int?
    public init(registrationId: String, token: String?, method: PayMethod, seenAmountCents: Int? = nil) { self.registrationId = registrationId; self.token = token; self.method = method; self.seenAmountCents = seenAmountCents }
}

extension Call where Input == PayHowUpdateInput, Output == PayHow { public static var updatePayMethods: Self { .init(.updatePayMethods) } }
extension Call where Input == UploadQrInput, Output == PayHow { public static var setPayQr: Self { .init(.setPayQr) } }
extension Call where Input == QrKindInput, Output == PayHow { public static var removePayQr: Self { .init(.removePayQr) } }
extension Call where Input == EventMarkSentInput, Output == RegistrationDetail { public static var markRegistrationSent: Self { .init(.markRegistrationSent) } }
public struct BookingRefundSentInput: Encodable, Sendable {
    public let bookingId: String
    public init(bookingId: String) { self.bookingId = bookingId }
}

extension Call where Input == BookingRefundSentInput, Output == RefundSentResult { public static var markBookingRefundSent: Self { .init(.markBookingRefundSent) } }
extension Call where Input == RegistrationIdInput, Output == RefundSentResult { public static var markRegistrationRefundSent: Self { .init(.markRegistrationRefundSent) } }
