import Foundation

public struct MoneyMonth: Decodable, Sendable, Equatable {
    public let month: String
    public let timezone: String
    public let collectedCents: Int
    public let refundedCents: Int
    public let platformFeesCents: Int
    public let feeLabel: String?
    public let netCents: Int
    public let disputedCents: Int
    public let paidOutsideCents: Int
    public let processingFeesCents: Int
    public let sessionsCount: Int
    public let eventDaysCount: Int
    public let firstMonth: String
    public let rows: [MoneyRow]
    public let monthText: String?
    public let paidOutsideCount: Int?
}

public struct MoneyRow: Decodable, Sendable, Equatable, Identifiable {
    public let at: Date
    public let type: String
    public let paymentId: String?
    public let purpose: String
    public let description: String
    public let payerName: String
    public let amountCents: Int
    public let processingFeeCents: Int
    public let platformFeeCents: Int
    public let netCents: Int
    public let detail: String?
    public let whoText: String?
    public let fix: PaidFix?
    public let playerId: String?
    public let student: Bool?
    public var id: String { "\(type)-\(paymentId ?? "")-\(at.timeIntervalSince1970)-\(amountCents)" }
}

public struct MonthInput: Encodable, Sendable {
    public let month: String
    public init(month: String) { self.month = month }
}

public struct CSVExport: Decodable, Sendable, Equatable {
    public let filename: String
    public let csv: String
}

extension Command where Input == MonthInput, Output == MoneyMonth {
    public static var moneyMonth: Self { .init("money.month") }
}

extension Command where Input == MonthInput, Output == CSVExport {
    public static var moneyMonthCsv: Self { .init("money.monthCsv") }
}

extension VamoFormat {
    private static let monthNames = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"]

    public static func monthLabel(_ month: String) -> String {
        let parts = month.split(separator: "-").compactMap { Int($0) }
        guard parts.count == 2, (1...12).contains(parts[1]) else { return month }
        return "\(monthNames[parts[1] - 1]) \(parts[0])"
    }

    public static func currentMonth(timeZone: String, now: Date = .now) -> String {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: timeZone) ?? .current
        let c = calendar.dateComponents([.year, .month], from: now)
        return String(format: "%04d-%02d", c.year!, c.month!)
    }

    public static func months(from latest: String, backTo earliest: String?, limit: Int = 36) -> [String] {
        let parts = latest.split(separator: "-").compactMap { Int($0) }
        guard parts.count == 2 else { return [] }
        var (year, month) = (parts[0], parts[1])
        var result: [String] = []
        while result.count < limit {
            let value = String(format: "%04d-%02d", year, month)
            result.append(value)
            if let earliest, value <= earliest { break }
            month -= 1
            if month == 0 { month = 12; year -= 1 }
        }
        return result
    }
}
