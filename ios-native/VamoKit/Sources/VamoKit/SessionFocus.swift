import Foundation

public struct SessionFocus: Codable, Sendable, Equatable, Hashable {
    public let skills: [String]?
    public let text: String?
    public let canEdit: Bool?

    public init(skills: [String]? = nil, text: String? = nil, canEdit: Bool? = nil) {
        self.skills = skills
        self.text = text
        self.canEdit = canEdit
    }
}

public struct FocusView: Decodable, Sendable, Equatable {
    public let skills: [String]
    public let text: String?
}

public struct SetFocusInput: Encodable, Sendable {
    public let sessionId: String
    public let skills: [String]
    public init(sessionId: String, skills: [String]) { self.sessionId = sessionId; self.skills = skills }
}
