import Foundation
import Testing
@testable import VamoKit

struct StaleSignOutPinTests {
    private static let kitSources: URL? = {
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { directory.deleteLastPathComponent() }
        let candidate = directory.appendingPathComponent("VamoKit/Sources/VamoKit", isDirectory: true)
        return FileManager.default.fileExists(atPath: candidate.appendingPathComponent("APIClient.swift").path) ? candidate : nil
    }()

    private static let appSources: URL? = {
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { directory.deleteLastPathComponent() }
        let candidate = directory.appendingPathComponent("Vamoverse", isDirectory: true)
        return FileManager.default.fileExists(atPath: candidate.appendingPathComponent("MeScreen.swift").path) ? candidate : nil
    }()

    private static var roots: Bool { kitSources != nil && appSources != nil }

    @Test(.enabled(if: StaleSignOutPinTests.roots)) func onlyACurrentSession401SignsOut() throws {
        let error = try String(contentsOf: Self.kitSources!.appendingPathComponent("APIError.swift"), encoding: .utf8)
        for mark in ["public let person: Int?", "public func stamped(_ person: Int?) -> APIError"] {
            #expect(error.contains(mark), Comment(rawValue: mark))
        }
        let client = try String(contentsOf: Self.kitSources!.appendingPathComponent("APIClient.swift"), encoding: .utf8)
        for mark in ["result = .failure(failure.stamped(person))", ".stamped(error.person)"] {
            #expect(client.contains(mark), Comment(rawValue: mark))
        }
        let store = try String(contentsOf: Self.appSources!.appendingPathComponent("SessionStore.swift"), encoding: .utf8)
        #expect(store.contains("guard error.isUnauthorized, account != nil, error.person == signInGeneration else { return }"))
    }
}
