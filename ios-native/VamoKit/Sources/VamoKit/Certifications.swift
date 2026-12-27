import Foundation

public struct Certification: Codable, Sendable, Equatable, Identifiable, Hashable {
    public let id: String
    public let name: String
    public let level: String?
    public let yearEarned: Int?
    public let expiresOn: String?
    public let proofUrl: String?
    public let expired: Bool

    public var label: String { VamoFormat.certificationLabel(name: name, level: level, yearEarned: yearEarned, expiresOn: expiresOn) }
}

public struct PublicCertification: Codable, Sendable, Equatable, Hashable {
    public let name: String
    public let level: String?
    public let yearEarned: Int?
    public let expiresOn: String?
    public let proofUrl: String?

    public var label: String { VamoFormat.certificationLabel(name: name, level: level, yearEarned: yearEarned, expiresOn: expiresOn) }
}

public struct CertificationInput: Encodable, Sendable {
    public let id: String?
    public let name: String
    public let level: String?
    public let yearEarned: Int?
    public let expiresOn: String?
    public let proofUrl: String?

    public init(id: String?, name: String, level: String?, yearEarned: Int?, expiresOn: String?, proofUrl: String?) {
        self.id = id; self.name = name; self.level = level; self.yearEarned = yearEarned; self.expiresOn = expiresOn; self.proofUrl = proofUrl
    }
    enum CodingKeys: String, CodingKey {
        case id = "certificationId"
        case name, level, yearEarned, expiresOn, proofUrl
    }
    public func encode(to encoder: Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        let editing = id != nil
        func clearable<T: Encodable>(_ value: T?, _ key: CodingKeys) throws {
            if let value { try container.encode(value, forKey: key) } else if editing { try container.encodeNil(forKey: key) }
        }
        try container.encodeIfPresent(id, forKey: .id)
        try container.encode(name, forKey: .name)
        try clearable(level, .level)
        try clearable(yearEarned, .yearEarned)
        try clearable(expiresOn, .expiresOn)
        try clearable(proofUrl, .proofUrl)
    }
}

public struct CertificationIdInput: Encodable, Sendable {
    public let certificationId: String
    public init(certificationId: String) { self.certificationId = certificationId }
}

extension Call where Input == NoInput, Output == [Certification] { public static var listCertifications: Self { .init(.listCertifications) } }

extension Call where Input == CertificationInput, Output == Certification { public static var addCertification: Self { .init(.addCertification) } }
extension Call where Input == CertificationInput, Output == Certification { public static var changeCertification: Self { .init(.changeCertification) } }

extension Call where Input == CertificationIdInput, Output == Ignored { public static var removeCertification: Self { .init(.removeCertification) } }

extension VamoFormat {
    public static func certificationLabel(name: String, level: String?, yearEarned: Int?, expiresOn: String?) -> String {
        var parts = [name, level, yearEarned.map { String($0) }].compactMap { $0 }.filter { !$0.isEmpty }
        if let expiresOn {
            let pieces = expiresOn.split(separator: "-").compactMap { Int($0) }
            if pieces.count >= 2, (1...12).contains(pieces[1]) {
                parts.append("expires \(monthAbbreviations[pieces[1] - 1]) \(pieces[0])")
            }
        }
        return parts.joined(separator: " · ")
    }

    private static let monthAbbreviations = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
}

public enum CertNameMatch {
    public static func normalized(_ name: String) -> String {
        name.lowercased().filter { !$0.isWhitespace }
    }

    public static func isRename(from old: String, to new: String) -> Bool {
        let a = Array(normalized(old)), b = Array(normalized(new))
        if a == b { return false }
        if abs(a.count - b.count) > 1 { return false }
        var i = 0, j = 0, edits = 0
        while i < a.count && j < b.count {
            if a[i] == b[j] { i += 1; j += 1; continue }
            edits += 1
            if edits > 1 { return false }
            if a.count == b.count { i += 1; j += 1 }
            else if a.count > b.count { i += 1 }
            else { j += 1 }
        }
        edits += (a.count - i) + (b.count - j)
        return edits == 1
    }
}
