import Foundation

public struct MentionDraft: Equatable, Sendable {
    public struct Query: Equatable, Sendable {
        public let range: NSRange
        public let text: String
    }

    private struct Selection: Equatable, Sendable {
        var range: NSRange
        let ref: String
    }

    public private(set) var text: String
    public private(set) var unverified = false
    private var selections: [Selection] = []

    public init(text: String = "") { self.text = text }

    public static let maxRecipients = 20

    public static func token(for label: String) -> String {
        "@" + label.split(whereSeparator: \.isWhitespace).joined(separator: ".")
    }

    public static func matches(label: String, query: String) -> Bool {
        func words(_ text: String) -> [Substring] { text.lowercased().split { $0.isWhitespace || $0 == "." } }
        let have = words(label)
        return words(query).allSatisfy { prefix in have.contains { $0.hasPrefix(prefix) } }
    }

    public var refs: [String] {
        var seen = Set<String>()
        return selections.compactMap { seen.insert($0.ref).inserted ? $0.ref : nil }
    }

    public func query(at caret: Int) -> Query? {
        let original = text as NSString
        guard !unverified, caret >= 0, caret <= original.length, Range(NSRange(location: caret, length: 0), in: text) != nil,
              !selections.contains(where: { $0.range.location < caret && caret <= NSMaxRange($0.range) }) else { return nil }
        let prefix = original.substring(to: caret)
        guard let match = prefix.range(of: #"(?:^|\s)@[^\s@]*$"#, options: .regularExpression),
              let at = prefix[match].firstIndex(of: "@") else { return nil }
        let tail = original.substring(from: caret) as NSString
        let suffixLength = tail.range(of: #"^[^\s@]*"#, options: .regularExpression).length
        let range = NSRange(location: NSRange(at..<prefix.endIndex, in: prefix).location,
                            length: NSRange(at..<prefix.endIndex, in: prefix).length + suffixLength)
        guard !selections.contains(where: { NSIntersectionRange($0.range, range).length != 0 }) else { return nil }
        return Query(range: range, text: String(prefix[prefix.index(after: at)...]))
    }

    public mutating func edit(range: NSRange, replacement: String, result: String) {
        let original = text as NSString
        guard Range(range, in: text) != nil,
              original.replacingCharacters(in: range, with: replacement).utf16.elementsEqual(result.utf16) else {
            replaceUnverified(with: result)
            return
        }
        if range.location == 0 && range.length == original.length { unverified = false }
        let delta = replacement.utf16.count - range.length
        selections = selections.compactMap { selection in
            if NSMaxRange(selection.range) <= range.location { return selection }
            if selection.range.location >= NSMaxRange(range) {
                var moved = selection
                moved.range.location += delta
                return moved
            }
            return nil
        }
        text = result
    }

    public mutating func replaceUnverified(with result: String) {
        unverified = !result.isEmpty && (unverified || !selections.isEmpty)
        selections.removeAll()
        text = result
    }

    public mutating func select(ref: String, label: String, query: Query, caret: Int) -> NSRange? {
        guard !ref.isEmpty, self.query(at: caret) == query else { return nil }
        let token = Self.token(for: label)
        guard token.utf16.count > 1 else { return nil }
        let after = (text as NSString).substring(from: NSMaxRange(query.range))
        let inserted = token + (after.first?.isWhitespace == true ? "" : " ")
        let result = (text as NSString).replacingCharacters(in: query.range, with: inserted)
        edit(range: query.range, replacement: inserted, result: result)
        let range = NSRange(location: query.range.location, length: token.utf16.count)
        selections.append(Selection(range: range, ref: ref))
        selections.sort { $0.range.location < $1.range.location }
        return NSRange(location: NSMaxRange(range) + 1, length: 0)
    }

    public struct Outgoing: Equatable, Sendable {
        public let body: String
        public let refs: [String]
        public let spans: [MentionSpanInput]
    }

    private static let outgoingTrim = CharacterSet.whitespacesAndNewlines.union(CharacterSet(charactersIn: "\u{FEFF}"))

    public func outgoing() -> Outgoing {
        let units = Array(text.utf16)
        let token = Array(MentionText.storedToken.utf16)
        var composed: [UInt16] = []
        var placed: [(ref: String, start: Int)] = []
        var cursor = 0
        for selection in selections {
            guard selection.range.location >= cursor, NSMaxRange(selection.range) <= units.count else { continue }
            composed += units[cursor..<selection.range.location]
            placed.append((selection.ref, composed.count))
            composed += token
            cursor = NSMaxRange(selection.range)
        }
        composed += units[cursor...]
        let full = String(decoding: composed, as: UTF16.self)
        let allowed = Self.outgoingTrim
        let trimmed = full.trimmingCharacters(in: allowed)
        let leading = full.unicodeScalars.prefix { allowed.contains($0) }.reduce(0) { $0 + String($1).utf16.count }
        let body = trimmed as NSString
        let trimmedUnits = Array(trimmed.utf16)
        let consistent = full.utf16.count == composed.count && leading + trimmedUnits.count <= composed.count
            && Array(composed[leading..<(leading + trimmedUnits.count)]) == trimmedUnits
        let mapped: [MentionSpanInput?] = placed.map { item in
            let range = NSRange(location: item.start - leading, length: token.count)
            guard !item.ref.isEmpty, range.location >= 0, NSMaxRange(range) <= body.length, MentionText.aligned(range, in: body),
                  body.substring(with: range) == MentionText.storedToken else { return nil }
            return MentionSpanInput(ref: item.ref, start: range.location, end: NSMaxRange(range))
        }
        let complete = consistent && placed.count == selections.count && !mapped.contains(where: { $0 == nil })
        let spans = complete ? mapped.compactMap { $0 } : []
        return Outgoing(body: trimmed, refs: refs, spans: spans)
    }

    public func body(replacingSelectionsWith token: String) -> String {
        var result = text
        for selection in selections.reversed() {
            result = (result as NSString).replacingCharacters(in: selection.range, with: token)
        }
        return result.trimmingCharacters(in: .whitespacesAndNewlines)
    }
}
