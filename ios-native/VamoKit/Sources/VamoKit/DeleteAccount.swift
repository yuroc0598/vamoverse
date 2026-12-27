import Foundation

public struct DeleteBlockerRow: Decodable, Sendable, Equatable {
    public let id: String
    public let title: String
    public let detail: String
    public let path: String
}

public struct DeleteBlockers: Decodable, Sendable, Equatable {
    public let toCancel: [DeleteBlockerRow]
    public let toSettle: [DeleteBlockerRow]
    public let canDelete: Bool
    public let children: [String]
}

public func deleteRowHidesDetail(_ detail: String) -> Bool {
    if detail.isEmpty { return true }
    return detail.range(of: #"^\d+ players?$"#, options: .regularExpression) != nil
}

public func deleteStaleSentence(cancel: Int, settle: Int) -> String {
    var parts: [String] = []
    if cancel > 0 { parts.append(cancel == 1 ? "1 booking" : "\(cancel) bookings") }
    if settle > 0 { parts.append(settle == 1 ? "1 payment" : "\(settle) payments") }
    if parts.isEmpty { return "Nothing new is open anymore. Nothing was deleted." }
    return "Something new is open: \(parts.joined(separator: " and ")). Nothing was deleted."
}

extension Call where Input == NoInput, Output == DeleteBlockers { public static var listDeleteBlockers: Self { .init(.listDeleteBlockers) } }
extension Call where Input == NoInput, Output == PasswordCodeSent { public static var sendDeleteCode: Self { .init(.sendDeleteCode) } }
extension Call where Input == PasswordCodeVerifyInput, Output == PasswordProof { public static var verifyDeleteCode: Self { .init(.verifyDeleteCode) } }
