import Foundation
import Testing
@testable import VamoKit

struct StudentsFixtureTests {
    private static let coachFiles = ["clients.list.coach.json", "clients.list.coach.booked.json"]

    private static let fixtures: [String: Data] = {
        let dir: URL
        if let override = ProcessInfo.processInfo.environment["VAMO_FIXTURES_DIR"] {
            dir = URL(fileURLWithPath: override)
        } else {
            dir = Bundle.module.url(forResource: "Fixtures", withExtension: nil)!
        }
        return Dictionary(uniqueKeysWithValues: coachFiles.map { ($0, try! Data(contentsOf: dir.appending(path: $0))) })
    }()

    private func data(_ file: String) throws -> Data {
        guard let value = Self.fixtures[file] else { throw CocoaError(.fileNoSuchFile) }
        return value
    }

    private struct Envelope: Decodable { let data: [Client] }

    private func decode(_ data: Data) throws -> [Client] { try VamoJSON.decoder().decode(Envelope.self, from: data).data }

    private static let businessNow = VamoJSON.parseDate("2026-12-01T00:00:00.000Z")!

    private func clients(_ file: String) throws -> [Client] { try decode(try data(file)) }

    private func date(_ client: Client) -> Date? {
        if case .at(let value) = client.nextSession { return value }
        return nil
    }

    @Test func recordedCoachListsSendNextSessionAtOnEveryRowAsADateOrAnExplicitNull() throws {
        for file in Self.coachFiles {
            let rows = try clients(file)
            #expect(rows.allSatisfy { $0.nextSession != .notSent })
            #expect(rows.contains { date($0) != nil })
            #expect(rows.contains { $0.nextSession == .noUpcoming })
        }
    }

    @Test func recordedDatedStudentsSortFirstAndInDateOrder() throws {
        for file in Self.coachFiles {
            let rows = try clients(file)
            let upcoming = rows.filter { StudentOrder.hasNextLesson($0, now: Self.businessNow) }
            #expect(!upcoming.isEmpty && upcoming.allSatisfy { date($0) != nil })
            let sorted = StudentOrder.sorted(rows, now: Self.businessNow)
            let head = Array(sorted.prefix(upcoming.count))
            #expect(Set(head.map(\.id)) == Set(upcoming.map(\.id)))
            let dates = head.compactMap(date)
            #expect(dates.count == head.count && dates == dates.sorted())
            let names = head.map(\.playerName)
            #expect(names != names.sorted())
        }
    }

    @Test func recordedExplicitNullStudentsWithAnUpcomingCountSortWithThePast() throws {
        for file in Self.coachFiles {
            let rows = try clients(file)
            let nullWithCount = rows.filter { $0.nextSession == .noUpcoming && $0.upcoming > 0 }
            #expect(!nullWithCount.isEmpty)
            let sorted = StudentOrder.sorted(rows, now: Self.businessNow)
            let firstPast = try #require(sorted.firstIndex { !StudentOrder.hasNextLesson($0, now: Self.businessNow) })
            for student in nullWithCount {
                #expect(!StudentOrder.hasNextLesson(student, now: Self.businessNow))
                #expect(try #require(sorted.firstIndex { $0.id == student.id }) >= firstPast)
            }
        }
    }

    @Test func pastStudentsFollowTheirMostRecentLessonNewestFirst() throws {
        for file in Self.coachFiles {
            let rows = try clients(file)
            let sorted = StudentOrder.sorted(rows, now: Self.businessNow).filter { !StudentOrder.hasNextLesson($0, now: Self.businessNow) }
            let played = sorted.compactMap(\.lastSessionAt)
            #expect(played == played.sorted(by: >))
            #expect(sorted.prefix(played.count).allSatisfy { $0.lastSessionAt != nil })
        }
    }

    @Test func theSameRecordedRowsWithoutTheKeyStillDecodeAsAnOlderServerWould() throws {
        for file in Self.coachFiles {
            let object = try #require(try JSONSerialization.jsonObject(with: try data(file)) as? [String: Any])
            let rows = try #require(object["data"] as? [[String: Any]])
            let stripped = rows.map { row -> [String: Any] in
                var copy = row
                copy.removeValue(forKey: "nextSessionAt")
                return copy
            }
            let older = try JSONSerialization.data(withJSONObject: ["data": stripped])
            let decoded = try decode(older)
            #expect(decoded.count == rows.count && decoded.allSatisfy { $0.nextSession == .notSent })
            let sorted = StudentOrder.sorted(decoded, now: Self.businessNow)
            let upcoming = decoded.filter { $0.upcoming > 0 && $0.status != "archived" }
            #expect(Set(sorted.prefix(upcoming.count).map(\.id)) == Set(upcoming.map(\.id)))
        }
    }
}
