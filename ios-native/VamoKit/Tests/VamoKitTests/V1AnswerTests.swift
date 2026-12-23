import Foundation
import Testing
@testable import VamoKit

struct V1AnswerTests {
    struct Recorded: Sendable {
        let operation: String
        let answer: Data
    }

    static let recorded: [Recorded] = {
        let folder = ProcessInfo.processInfo.environment["VAMO_FIXTURES_DIR"].map { URL(fileURLWithPath: $0).appending(path: "V1") }
            ?? Bundle.module.url(forResource: "V1", withExtension: nil)!
        let text = try! String(contentsOf: folder.appending(path: "v1-answers.txt"), encoding: .utf8)
        return text.split(separator: "\n").map { line in
            let parts = line.split(separator: " ", maxSplits: 1)
            return Recorded(operation: String(parts[0]), answer: Data(parts[1].utf8))
        }
    }()

    @Test func theAppReadsWhatTheServerReallyAnswers() {
        #expect(Self.recorded.count > 400)
        for one in Self.recorded {
            guard let probe = V1DriftTests.probes[one.operation] else { continue }
            do {
                try probe.decode(one.answer)
            } catch {
                Issue.record("\(one.operation) at '\(V1DriftTests.decodingPath(of: error))': \(error)")
            }
        }
    }
}
