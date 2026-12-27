import Foundation
import Testing
@testable import VamoKit

struct ToggleStyleAuditTests {
    private static let appSources: URL? = {
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { directory.deleteLastPathComponent() }
        let candidate = directory.appendingPathComponent("Vamoverse", isDirectory: true)
        return FileManager.default.fileExists(atPath: candidate.appendingPathComponent("SignInView.swift").path) ? candidate : nil
    }()

    private static let bareTogglesPendingSharedStyleBase: [String: Int] = [:]

    @Test(.enabled(if: ToggleStyleAuditTests.appSources != nil)) func everyToggleCarriesAnExplicitStyle() throws {
        let root = try #require(ToggleStyleAuditTests.appSources)
        let files = try FileManager.default.contentsOfDirectory(at: root, includingPropertiesForKeys: nil).filter { $0.pathExtension == "swift" }
        #expect(!files.isEmpty)
        var unexpected: [String] = []
        var missing: [String] = []
        for file in files {
            let name = file.lastPathComponent
            let text = (try? String(contentsOf: file, encoding: .utf8)) ?? ""
            var bare = 0
            var rest = text[...]
            while let found = rest.range(of: "Toggle(") {
                let before = rest[..<found.lowerBound]
                let boundary = before.isEmpty || !"abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_.".contains(before.last!)
                let tail = String(rest[found.upperBound...].prefix(300))
                if boundary && tail.contains("isOn") {
                    let styled = String(rest[found.upperBound...].prefix(3000)).contains(".toggleStyle(")
                    if !styled { bare += 1 }
                }
                rest = rest[found.upperBound...]
            }
            let allowed = Self.bareTogglesPendingSharedStyleBase[name] ?? 0
            if bare > allowed { unexpected.append("\(name):\(bare)") }
            if bare < allowed { missing.append(name) }
        }
        #expect(unexpected.isEmpty, "bare Toggle( without .toggleStyle(: \(unexpected.joined(separator: ", "))")
        #expect(missing.isEmpty, "allowlist entry fixed, drop it: \(missing.joined(separator: ", "))")
    }
}

