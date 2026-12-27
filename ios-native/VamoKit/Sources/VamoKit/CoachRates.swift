import Foundation

public struct CoachRate: Sendable, Equatable, Identifiable {
    public let kind: String
    public let cents: Int?
    public let minutes: Int?
    public init(kind: String, cents: Int?, minutes: Int?) {
        self.kind = kind; self.cents = cents; self.minutes = minutes
    }
    public var id: String { kind }
}

public struct CoachRateSaved: Decodable, Sendable, Equatable {
    public let ratePrivateCents: Int?
    public let rateSemiPrivateCents: Int?
    public let rateGroupCents: Int?
    public let rateHittingCents: Int?
    public let privateMinutes: Int?
    public let hittingMinutes: Int?
}

public struct CoachRateInput: Encodable, Sendable {
    public let field: String
    public let cents: Int?
    public init(field: String, cents: Int?) {
        self.field = field; self.cents = cents
    }

    private struct Key: CodingKey {
        let stringValue: String
        init(_ value: String) { stringValue = value }
        init?(stringValue: String) { self.stringValue = stringValue }
        let intValue: Int? = nil
        init?(intValue: Int) { nil }
    }

    public func encode(to encoder: Encoder) throws {
        var container = encoder.container(keyedBy: Key.self)
        if let cents {
            try container.encode(cents, forKey: Key(field))
        } else {
            try container.encodeNil(forKey: Key(field))
        }
    }
}

public enum CoachRates {
    public static let maxDollars = 1000
    public static let maxCents = 100_000
    public static let needPrice = "Enter a price above $0."
    public static let tooHigh = "That price looks too high. The most is $1,000 per session."
    public static let saved = "Saved. New bookings use this price."
    public static let removed = "Removed."
    public static let removeBody = "It’s gone from your profile. New bookings can’t use this price. Bookings that already exist don’t change."
    public static let keeps = "The new price counts for new bookings. A lesson that is booked keeps its price and its rule."
    public static let addPrice = "Add a price"

    public static func rates(_ settings: ProviderSettings) -> [CoachRate] {
        var out: [CoachRate] = []
        if settings.offersCoaching {
            out.append(CoachRate(kind: "private", cents: settings.ratePrivateCents, minutes: settings.privateMinutes))
            out.append(CoachRate(kind: "semi_private", cents: settings.rateSemiPrivateCents, minutes: nil))
            out.append(CoachRate(kind: "group", cents: settings.rateGroupCents, minutes: nil))
        }
        if settings.offersHitting {
            out.append(CoachRate(kind: "hitting", cents: settings.rateHittingCents, minutes: settings.hittingMinutes))
        }
        return out
    }

    public static func field(_ kind: String) -> String {
        switch kind {
        case "private": "ratePrivateCents"
        case "semi_private": "rateSemiPrivateCents"
        case "group": "rateGroupCents"
        default: "rateHittingCents"
        }
    }

    public static func title(_ rate: CoachRate) -> String {
        switch rate.kind {
        case "semi_private": "Group · 2 players"
        case "group": "Group lesson"
        case "hitting": rate.minutes.map { "Paid hitting \($0) min" } ?? "Paid hitting"
        default: rate.minutes.map { "Private \($0) min" } ?? "Private lesson"
        }
    }

    public static func perPlayer(_ kind: String) -> Bool { kind == "semi_private" || kind == "group" }

    public static func value(_ rate: CoachRate) -> String {
        guard let cents = rate.cents else { return "" }
        return perPlayer(rate.kind) ? "\(VamoFormat.money(cents)) per player" : VamoFormat.money(cents)
    }

    public static func cancelNote(hours: Int) -> String {
        hours == 0
            ? "Free to cancel any time before start. Change this in Settings, under Cancellation rules."
            : "Free to cancel until \(hours) hours before. Change this in Settings, under Cancellation rules."
    }

    public static func problem(_ text: String) -> String? {
        if let total = parseCents(text) {
            if total <= 0 { return needPrice }
            return total > maxCents ? tooHigh : nil
        }
        return split(text) == nil ? needPrice : tooHigh
    }

    public static func cents(_ text: String) -> Int? {
        guard problem(text) == nil else { return nil }
        return parseCents(text)
    }

    public static func parseCents(_ text: String) -> Int? {
        guard let (dollarsText, centsText) = split(text), let dollars = Int(dollarsText) else { return nil }
        let (shifted, overflow) = dollars.multipliedReportingOverflow(by: 100)
        guard !overflow else { return nil }
        return shifted + (Int(centsText) ?? 0)
    }

    public static func fill(_ cents: Int) -> String {
        let rest = cents % 100
        guard rest != 0 else { return String(cents / 100) }
        var decimals = rest < 10 ? "0\(rest)" : "\(rest)"
        if decimals.hasSuffix("0") { decimals.removeLast() }
        return "\(cents / 100).\(decimals)"
    }

    private static func split(_ text: String) -> (String, String)? {
        let trimmed = text.trimmingCharacters(in: .whitespaces)
        let parts = trimmed.split(separator: ".", omittingEmptySubsequences: false).map(String.init)
        guard parts.count <= 2, parts.allSatisfy({ !$0.isEmpty && $0.allSatisfy(\.isNumber) }) else { return nil }
        guard parts.count == 1 || parts[1].count <= 2 else { return nil }
        let cents = parts.count == 2 ? parts[1].padding(toLength: 2, withPad: "0", startingAt: 0) : "00"
        return (parts[0], cents)
    }

    public static func json(_ input: CoachRateInput) -> String? {
        (try? VamoJSON.encoder().encode(input)).flatMap { String(data: $0, encoding: .utf8) }
    }
}

extension Call where Input == CoachRateInput, Output == CoachRateSaved {
    public static var updateCoachSettings: Self { .init(.updateCoachSettings) }
}
