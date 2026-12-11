import Foundation

public struct AboutMeInput: Encodable, Sendable, Equatable {
    public let aboutMe: String?
    public init(aboutMe: String?) { self.aboutMe = aboutMe }

    private enum Keys: String, CodingKey { case aboutMe }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: Keys.self)
        if let aboutMe { try c.encode(aboutMe, forKey: .aboutMe) } else { try c.encodeNil(forKey: .aboutMe) }
    }
}

extension Command where Input == AboutMeInput, Output == Ignored {
    public static var accountAboutMe: Self { .init("account.update") }
}

public enum AboutMe {
    public static let title = "About you"
    public static let limit = 500
    public static let caption = "Changes save automatically."
    public static let visibilityNote = "Your intro appears on your profile wherever it is already visible. It is not shown on children’s profiles or in search."
    public static let emptySummary = "Add a short intro"
    public static let autosaveDelayMilliseconds = 800

    public static func count(_ text: String) -> Int { text.unicodeScalars.count }

    public static func clamp(_ text: String) -> String {
        count(text) <= limit ? text : String(String.UnicodeScalarView(text.unicodeScalars.prefix(limit)))
    }

    public static func counter(_ text: String) -> String { "\(count(text)) / \(limit)" }

    public static func normalized(_ text: String) -> String {
        text.replacingOccurrences(of: "\r\n", with: "\n").trimmingCharacters(in: .whitespacesAndNewlines)
    }

    public static func wire(_ text: String) -> String? {
        let value = normalized(text)
        return value.isEmpty ? nil : value
    }

    public static func shouldSave(draft: String, saved: String?) -> Bool { normalized(draft) != normalized(saved ?? "") }

    public static func summary(_ saved: String?) -> String {
        let value = normalized(saved ?? "")
        guard !value.isEmpty else { return emptySummary }
        return value.split(separator: "\n", omittingEmptySubsequences: true).first.map(String.init) ?? value
    }

    public static func shown(_ intro: String?) -> String? {
        let value = normalized(intro ?? "")
        return value.isEmpty ? nil : value
    }
}
