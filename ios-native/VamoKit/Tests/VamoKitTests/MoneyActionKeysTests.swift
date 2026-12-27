import Foundation
import Testing
@testable import VamoKit

struct MoneyActionKeysTests {
    private static let sheet: URL? = {
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { directory.deleteLastPathComponent() }
        let candidate = directory.appendingPathComponent("Vamoverse/MoneyRowActions.swift")
        return FileManager.default.fileExists(atPath: candidate.path) ? candidate : nil
    }()

    private static let serverTypes: URL? = {
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<5 { directory.deleteLastPathComponent() }
        let candidate = directory.appendingPathComponent("backend/app/domains/payments/types.py")
        return FileManager.default.fileExists(atPath: candidate.path) ? candidate : nil
    }()

    private static var ready: Bool { sheet != nil && serverTypes != nil }

    private static func serverKeys() throws -> [String] {
        let text = try String(contentsOf: try #require(serverTypes), encoding: .utf8)
        let start = try #require(text.range(of: "type ActionKey = Literal["))
        let end = try #require(text[start.upperBound...].range(of: "]"))
        let list = String(text[start.upperBound..<end.lowerBound])
        return list.split(separator: "\"").enumerated().compactMap { $0.offset % 2 == 1 ? String($0.element) : nil }
    }

    @Test(.enabled(if: MoneyActionKeysTests.ready)) func everyServerKeyHasALabelByName() throws {
        let keys = try Self.serverKeys()
        #expect(keys.count == 12)
        let omitted: Set<String> = []
        let sheet = try String(contentsOf: try #require(Self.sheet), encoding: .utf8)
        for key in keys {
            #expect(omitted.contains(key) || sheet.contains("\"\(key)\""), Comment(rawValue: key))
        }
    }

    @Test(.enabled(if: MoneyActionKeysTests.ready)) func tryAgainReadsAndRidesLikePay() throws {
        let sheet = try String(contentsOf: try #require(Self.sheet), encoding: .utf8)
        #expect(sheet.contains("case \"tryAgain\": return \"Try again\""))
        #expect(sheet.contains("[\"gotIt\", \"pay\", \"checkout\", \"tryAgain\", \"iRefunded\"]"))
        #expect(sheet.contains("if action.key == \"pay\" || action.key == \"checkout\" || action.key == \"tryAgain\""))
        #expect(sheet.contains("if (action.key == \"pay\" || action.key == \"checkout\" || action.key == \"tryAgain\"),"))
        #expect(sheet.contains("kind = action.key == \"checkout\" ? .bookingCheckout : .bookingBalance"))
        #expect(sheet.contains("kind = action.key == \"checkout\" ? .eventCheckout : .eventBalance"))
        #expect(sheet.contains("if row.kind == \"order\""))
        #expect(sheet.contains("if row.kind == \"booking\""))
        #expect(sheet.contains("} else if row.kind == \"registration\" {"))
        #expect(sheet.contains("path.hasPrefix(\"/r/\")"))
        #expect(sheet.contains("path.hasPrefix(\"/b/\")"))
    }
}
