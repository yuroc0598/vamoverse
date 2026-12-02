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

public struct ConnectionAccepted: Decodable, Sendable, Equatable { public let threadId: String }
public struct ConnectionDeclined: Decodable, Sendable, Equatable { public let declined: Bool }
public struct ConnectionBlocked: Decodable, Sendable, Equatable { public let blocked: Bool }
public struct ConnectionReported: Decodable, Sendable, Equatable {
    public let reported: Bool
    public let blocked: Bool
}

extension Command where Input == ConnectionRequestInput, Output == ConnectionAccepted { public static var connectionsAccept: Self { .init("connections.accept") } }
extension Command where Input == ConnectionRequestInput, Output == ConnectionDeclined { public static var connectionsDecline: Self { .init("connections.decline") } }
extension Command where Input == ConnectionRequestInput, Output == ConnectionBlocked { public static var connectionsBlock: Self { .init("connections.block") } }
extension Command where Input == ConnectionReportInput, Output == ConnectionReported { public static var connectionsReport: Self { .init("connections.report") } }

public enum RequestsList {
    public static func incomingCount(_ requests: ConnectionRequests?) -> Int { requests?.incoming.count ?? 0 }

    public static func removing(_ requestId: String, from requests: ConnectionRequests) -> ConnectionRequests {
        ConnectionRequests(incoming: requests.incoming.filter { $0.requestId != requestId }, outgoing: requests.outgoing)
    }

    public static func detail(_ person: ConnectionPerson) -> String {
        [person.roleLabel, person.city].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " · ")
    }
}
