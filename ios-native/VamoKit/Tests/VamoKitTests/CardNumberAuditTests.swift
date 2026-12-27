import Foundation
import Testing
@testable import VamoKit

struct CardNumberAuditTests {
    private static let appSources: URL? = {
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { directory.deleteLastPathComponent() }
        let candidate = directory.appendingPathComponent("Vamoverse", isDirectory: true)
        return FileManager.default.fileExists(atPath: candidate.appendingPathComponent("SignInView.swift").path) ? candidate : nil
    }()

    private static let kitSources: URL? = {
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { directory.deleteLastPathComponent() }
        let candidate = directory.appendingPathComponent("VamoKit/Sources/VamoKit", isDirectory: true)
        return FileManager.default.fileExists(atPath: candidate.appendingPathComponent("APIClient.swift").path) ? candidate : nil
    }()

    private static func swiftFiles(under root: URL) -> [URL] {
        var files: [URL] = []
        if let walk = FileManager.default.enumerator(at: root, includingPropertiesForKeys: nil) {
            for case let url as URL in walk where url.pathExtension == "swift" { files.append(url) }
        }
        return files
    }

    private static func cardDigits(in text: String) -> [String] {
        var hits: [String] = []
        if text.contains("••••") { hits.append("masked digits") }
        if text.contains("4242") { hits.append("4242") }
        for line in text.components(separatedBy: "\n") where line.contains("last4") && !line.lowercased().contains("bank") {
            hits.append("last4")
            break
        }
        return hits
    }

    @Test(.enabled(if: CardNumberAuditTests.appSources != nil && CardNumberAuditTests.kitSources != nil)) func noSwiftFileShowsACardsLastFourDigits() throws {
        let roots = [try #require(CardNumberAuditTests.appSources), try #require(CardNumberAuditTests.kitSources)]
        var offenders: [String] = []
        for root in roots {
            for file in Self.swiftFiles(under: root) {
                let text = (try? String(contentsOf: file, encoding: .utf8)) ?? ""
                for hit in Self.cardDigits(in: text) { offenders.append("\(file.lastPathComponent): \(hit)") }
            }
        }
        #expect(offenders.isEmpty, "\(offenders.joined(separator: "; "))")
    }

    @Test func paymentsDecodeWithAndWithoutTheRetiredCard() throws {
        let without = #"{"nextCursor":"","payments":[],"receipts":[]}"#
        let page = try VamoJSON.decoder().decode(PaymentsPage.self, from: Data(without.utf8))
        #expect(page.payments.isEmpty)
        let with = #"{"card":{"brand":"visa","last4":"4242"},"nextCursor":"","payments":[],"receipts":[]}"#
        let tolerated = try VamoJSON.decoder().decode(PaymentsPage.self, from: Data(with.utf8))
        #expect(tolerated.payments.isEmpty)
    }
}
