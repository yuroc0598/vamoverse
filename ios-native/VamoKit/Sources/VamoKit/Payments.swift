import Foundation

public typealias PayMethod = String

public struct PayHow: Decodable, Sendable, Equatable {
    public let venmoHandle: String?
    public let venmoQr: String?
    public let zelleQr: String?
    public let zelleContact: String?
    public let methodChoices: [MethodChoice]
}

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
    public var id: String { method }
}

public struct PayByCard: Decodable, Sendable, Equatable {
    public let amountCents: Int
    public let processingFeeCents: Int
    public let totalCents: Int
}

public struct HowToPay: Decodable, Sendable, Equatable {
    public struct Venmo: Decodable, Sendable, Equatable {
        public let handle: String
        public let appUrl: URL
        public let webUrl: URL
        public let qr: String?
    }
    public struct Zelle: Decodable, Sendable, Equatable {
        public let qr: String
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

public struct OwedActions: Decodable, Sendable, Equatable {
    public let notReceived: Bool
    public let markPaid: Bool
}

public struct SentClaim: Decodable, Sendable, Equatable, Hashable {
    public let method: PayMethod
    public let at: Date
    public let amountCents: Int
    public let backCents: Int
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
    public init(bookingId: String, token: String?, method: PayMethod) { self.bookingId = bookingId; self.token = token; self.method = method }
}

public struct EventMarkSentInput: Encodable, Sendable {
    public let registrationId: String
    public let token: String?
    public let method: PayMethod
    public init(registrationId: String, token: String?, method: PayMethod) { self.registrationId = registrationId; self.token = token; self.method = method }
}

extension Command where Input == PayHowUpdateInput, Output == PayHow {
    public static var payHowUpdate: Self { .init("payHow.update") }
}
extension Command where Input == UploadQrInput, Output == PayHow {
    public static var payHowUploadQr: Self { .init("payHow.uploadQr") }
}
extension Command where Input == QrKindInput, Output == PayHow {
    public static var payHowRemoveQr: Self { .init("payHow.removeQr") }
}
extension Command where Input == MarkSentInput, Output == BookingDetail {
    public static var bookingsMarkSent: Self { .init("bookings.markSent") }
}
extension Command where Input == EventMarkSentInput, Output == RegistrationDetail {
    public static var eventsMarkSent: Self { .init("events.markSent") }
}
extension Command where Input == BookingInput, Output == RefundSentResult {
    public static var bookingsRefundSent: Self { .init("bookings.refundSent") }
}
extension Command where Input == RegistrationIdInput, Output == RefundSentResult {
    public static var eventsRefundSent: Self { .init("events.refundSent") }
}
extension Command where Input == BookingInput, Output == Booking {
    public static var bookingsNotReceived: Self { .init("bookings.notReceived") }
}
extension Command where Input == RegistrationIdInput, Output == RegistrationView {
    public static var eventsNotReceived: Self { .init("events.notReceived") }
}
