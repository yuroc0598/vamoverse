import Foundation

public struct MoneyPaymentDetail: Equatable, Sendable {
    public struct Fact: Equatable, Sendable {
        public let label: String
        public let value: String
    }

    public static let title = "Payment details"
    public static let missingMethod = "Not selected"
    public static let statusLabel = "Status"
    public static let gone = "This payment is no longer in Money."

    public let subtitle: String
    public let facts: [Fact]
    public let status: String
    public let viewLabel: String?
    public let viewPath: String?

    public init(row: MoneyLedgerRow, methodLabel: (String) -> String) {
        if row.kind == "registration" && !row.title.isEmpty {
            subtitle = row.title
        } else {
            let what = row.what.map { $0.trimmingCharacters(in: .whitespaces) } ?? ""
            subtitle = what.isEmpty ? row.title : what
        }
        let method = row.method.flatMap { $0.isEmpty ? nil : methodLabel($0) } ?? Self.missingMethod
        let date = row.dateText.flatMap { $0.isEmpty ? nil : $0 } ?? row.whenText
        facts = [Fact(label: "Amount", value: row.amountText), Fact(label: "Method", value: method), Fact(label: "Date", value: date)]
        status = row.label
        if let destination = row.destination, destination.path.hasPrefix("/"), !destination.path.hasPrefix("//"), !destination.path.contains("\\") {
            viewLabel = destination.kind == "event" ? "View camp" : "View lesson"
            viewPath = destination.path
        } else {
            viewLabel = nil
            viewPath = nil
        }
    }
}
