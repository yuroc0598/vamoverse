public struct Command<Input: Encodable & Sendable, Output: Decodable & Sendable>: Sendable {
    public let name: String

    public init(_ name: String) {
        self.name = name
    }
}

public struct NoInput: Encodable, Sendable, Equatable {
    public init() {}
}
