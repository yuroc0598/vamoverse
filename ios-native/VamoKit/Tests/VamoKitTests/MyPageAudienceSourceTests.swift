import Foundation
import Testing
@testable import VamoKit

struct MyPageAudienceSourceTests {
    private static let root: URL = {
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { directory.deleteLastPathComponent() }
        return directory
    }()

    private static func source(_ path: String) -> String {
        (try? String(contentsOf: root.appendingPathComponent(path), encoding: .utf8)) ?? ""
    }

    @Test(.enabled(if: !MyPageAudienceSourceTests.source("VamoKit/Sources/VamoKit/MyPage.swift").isEmpty)) func theGateNoLongerReadsTheRoleOrChildrenAndKeepsTheKeyAndTheFreshRead() {
        let gate = Self.source("VamoKit/Sources/VamoKit/MyPage.swift")
        #expect(gate.contains("!isProvider && adultConfirmed && page != nil"))
        #expect(gate.contains("return MyPageVerdict(key: started, role: MyPage.role(page), startCoaching: true)"))
        #expect(gate.contains("guard let started, started == current, let page else { return nil }"))
        #expect(gate.contains("guard let userId, confirmedGeneration == generation, onboarded, (next ?? \"done\") == \"done\", !choosingPassword,\n              adultConfirmed, !isProvider else { return nil }"))
        #expect(!gate.contains("role(page) == .player") && !gate.contains("role == .player") && !gate.contains("hasNoManagedChildren(page) &&"))
    }

    @Test(.enabled(if: !MyPageAudienceSourceTests.source("Vamoverse/MeProfile.swift").isEmpty)) func theScreenKeepsItsGateAndDestinationChecksAndDecidesNothingFromTheRole() {
        let screen = Self.source("Vamoverse/MeProfile.swift")
        #expect(screen.contains("if extras?.startCoaching == true"))
        #expect(screen.contains("StartCoachingGate.verdict(started: key, current: key, page: data.page)"))
        #expect(screen.contains("NavigationLink(value: AppLink.business(welcome: true))"))
        #expect(screen.contains("startCoaching: verdict?.startCoaching == true"))
        #expect(screen.components(separatedBy: "MyPage.role").count == 1 && screen.components(separatedBy: "== .player").count == 1 && screen.components(separatedBy: ".parent").count == 1)
    }
}
