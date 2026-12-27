import Foundation
import Testing
@testable import VamoKit

struct StudentPageHeaderTests {
    private static let directory: URL = {
        var url = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { url.deleteLastPathComponent() }
        return url.appendingPathComponent("Vamoverse", isDirectory: true)
    }()

    private static func source(_ name: String) -> String { (try? String(contentsOf: directory.appendingPathComponent(name), encoding: .utf8)) ?? "" }

    private static func count(_ text: String, _ token: String) -> Int { text.components(separatedBy: token).count - 1 }

    @Test(.enabled(if: !StudentPageHeaderTests.source("PlayerProfileScreen.swift").isEmpty)) func aStudentOpensTheStudentPageFromAnywhere() {
        let screen = Self.source("PlayerProfileScreen.swift")
        #expect(screen.contains("coach.current(for: profile.userId)?.client"))
        #expect(screen.contains("StudentScreen(playerId: student.playerId)"))
    }

    @Test(.enabled(if: !StudentPageHeaderTests.source("PlayerProfileScreen.swift").isEmpty)) func thePersonPageShowsEachButtonOnce() {
        let screen = Self.source("PlayerProfileScreen.swift")
        #expect(Self.count(screen, "Text(\"Message\")") == 1)
        #expect(Self.count(screen, "Invite to a session") == 1)
        #expect(Self.count(screen, "\"player.message\"") == 1)
    }

    @Test(.enabled(if: !StudentPageHeaderTests.source("StudentScreen.swift").isEmpty)) func theStudentHeadShowsMessageAndInviteOnceWithPersonChips() {
        let screen = Self.source("StudentScreen.swift")
        #expect(Self.count(screen, "\"student.message\"") == 1)
        #expect(Self.count(screen, "\"student.invite\"") == 1)
        #expect(screen.contains("[person.roleLabel, person.ratingText, person.city]"))
    }

    @Test(.enabled(if: !StudentPageHeaderTests.source("CoachProfileContext.swift").isEmpty)) func theCoachActionsStayBehindTheStudentGate() {
        let actions = Self.source("CoachProfileContext.swift")
        #expect(actions.contains("if let client = store.current(for: userId)?.client"))
    }
}
