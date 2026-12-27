import Foundation
import Testing
@testable import VamoKit

struct CoachAddLinkTests {
    private static let root: URL = {
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { directory.deleteLastPathComponent() }
        return directory.appendingPathComponent("Vamoverse", isDirectory: true)
    }()

    private static func source(_ name: String) -> String {
        (try? String(contentsOf: root.appendingPathComponent(name), encoding: .utf8)) ?? ""
    }

    @Test func hittingOpensThePaidHittingForm() {
        #expect(CoachAddLink.route("hitting", date: "2026-12-05", time: "09:00") == .newOffering(kind: "hitting", date: "2026-12-05", time: "09:00"))
    }

    @Test func coachRoutesAreUnchanged() {
        #expect(CoachAddLink.route("lesson", date: "2026-12-05", time: "09:00") == .newLesson(date: "2026-12-05", time: "09:00"))
        #expect(CoachAddLink.route("camp", date: "2026-12-05", time: nil) == .newEvent(kind: "camp", date: "2026-12-05"))
        #expect(CoachAddLink.route("tournament", date: "2026-12-05", time: nil) == .newEvent(kind: "match", date: "2026-12-05"))
    }

    @Test func unknownKeysHaveNoRoute() {
        #expect(CoachAddLink.route("courts", date: nil, time: nil) == nil)
        #expect(CoachAddLink.route("", date: nil, time: nil) == nil)
    }

    @Test(.enabled(if: !CoachAddLinkTests.source("CoachCalendar.swift").isEmpty)) func hitterAddKeepsEveryServerItemAndOpensTheSoleActionDirectly() {
        let coach = Self.source("CoachCalendar.swift")
        #expect(coach.contains("(navigator.coachNav?.add ?? []).compactMap { item in Self.link(item.key, date: date, time: time).map { (item.key, item.label, $0) } }"))
        #expect(!coach.contains(".filter { [\"lesson\", \"camp\", \"tournament\"].contains($0.key) }"))
        #expect(coach.contains("case \"hitting\": return \"Paid hitting\""))
        #expect(coach.contains("case \"lesson\": return \"Private lessons\""))
        #expect(coach.contains("case \"group\": return \"Group lessons\""))
        #expect(coach.contains("case \"camp\": return \"Camps\""))
        #expect(coach.contains("case \"tournament\": return \"Tournaments\""))
        #expect(coach.contains("static func link(_ key: String, date: String?, time: String?) -> AppLink? {\n        CoachAddLink.route(key, date: date, time: time)\n    }"))
        #expect(coach.contains("case .direct:\n            Button { navigator.open(items[0].link, isProvider: true) } label: { plusFace }"))
    }
}
