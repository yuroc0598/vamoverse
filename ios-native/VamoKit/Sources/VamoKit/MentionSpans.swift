import Foundation

public struct MentionSpan: Decodable, Sendable, Equatable {
    public let start: Int
    public let end: Int
    public let label: String

    public init(start: Int, end: Int, label: String) {
        self.start = start
        self.end = end
        self.label = label
    }
}

public struct MentionSpanInput: Encodable, Sendable, Equatable {
    public let ref: String
    public let start: Int
    public let end: Int

    public init(ref: String, start: Int, end: Int) {
        self.ref = ref
        self.start = start
        self.end = end
    }
}

public enum MentionText {
    public static let storedToken = "@member"

    public struct Run: Sendable, Equatable {
        public let text: String
        public let isMention: Bool
    }

    public static func isTextKind(_ kind: String?) -> Bool { kind == nil || kind == "text" }

    public static func validated(_ spans: [MentionSpan]?, in body: String) -> [MentionSpan]? {
        guard let spans, !spans.isEmpty else { return nil }
        let text = body as NSString
        let units = text.length
        var cursor = 0
        for span in spans {
            guard span.start >= cursor, span.end > span.start, span.end <= units, labelAllowed(span.label),
                  aligned(NSRange(location: span.start, length: span.end - span.start), in: text),
                  text.substring(with: NSRange(location: span.start, length: span.end - span.start)) == storedToken else { return nil }
            cursor = span.end
        }
        return spans
    }

    public static func runs(body: String, spans: [MentionSpan]?) -> [Run] {
        guard let spans = validated(spans, in: body) else { return [Run(text: body, isMention: false)] }
        let text = body as NSString
        var result: [Run] = []
        var cursor = 0
        for span in spans {
            if span.start > cursor { result.append(Run(text: text.substring(with: NSRange(location: cursor, length: span.start - cursor)), isMention: false)) }
            result.append(Run(text: "@" + span.label, isMention: true))
            cursor = span.end
        }
        if cursor < text.length { result.append(Run(text: text.substring(from: cursor), isMention: false)) }
        return result
    }

    public static func plain(body: String, spans: [MentionSpan]?) -> String {
        runs(body: body, spans: spans).map(\.text).joined()
    }

    public static func attributed(body: String, spans: [MentionSpan]?) -> AttributedString {
        var result = AttributedString()
        for run in runs(body: body, spans: spans) {
            var piece = AttributedString(run.text)
            #if canImport(Darwin)
            if run.isMention { piece.inlinePresentationIntent = .stronglyEmphasized }
            #endif
            result += piece
        }
        return result
    }

    static func aligned(_ range: NSRange, in text: NSString) -> Bool {
        guard range.location >= 0, range.length > 0, NSMaxRange(range) <= text.length else { return false }
        func lowSurrogate(_ index: Int) -> Bool { index < text.length && (0xDC00...0xDFFF).contains(text.character(at: index)) }
        guard !lowSurrogate(range.location), !lowSurrogate(NSMaxRange(range)) else { return false }
        return NSEqualRanges(text.rangeOfComposedCharacterSequences(for: range), range)
    }

    private static func labelAllowed(_ label: String) -> Bool {
        guard !label.isEmpty, label.trimmingCharacters(in: .whitespacesAndNewlines) == label, !label.hasPrefix("@") else { return false }
        return !label.unicodeScalars.contains { CharacterSet.controlCharacters.contains($0) || CharacterSet.newlines.contains($0) }
    }
}
