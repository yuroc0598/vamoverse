import Foundation
import Testing
@testable import VamoKit

struct ChatTrayInviteTests {
    private static let directory: URL = {
        var url = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { url.deleteLastPathComponent() }
        return url.appendingPathComponent("Vamoverse", isDirectory: true)
    }()

    private static func source(_ name: String) -> String { (try? String(contentsOf: directory.appendingPathComponent(name), encoding: .utf8)) ?? "" }

    @Test(.enabled(if: !ChatTrayInviteTests.source("ChatPlusTray.swift").isEmpty)) func onePersonSkipsTheInviteSheet() {
        let tray = Self.source("ChatPlusTray.swift")
        #expect(tray.contains("people.count == 1"))
        #expect(tray.contains("onInvitePlayers([only.playerId])"))
    }

    @Test(.enabled(if: !ChatTrayInviteTests.source("ChatPlusTray.swift").isEmpty)) func familyRolesComeFromTheChildren() {
        let tray = Self.source("ChatPlusTray.swift")
        #expect(tray.contains("children.contains(person.playerId)"))
        #expect(tray.contains("\"Child\""))
        #expect(tray.contains("\"Parent\""))
        #expect(!tray.contains("index == 0"))
    }

    @Test(.enabled(if: !ChatTrayInviteTests.source("CrewScreen.swift").isEmpty)) func theImportRowKeepsOnlyTheListsArrow() {
        let screen = Self.source("CrewScreen.swift")
        guard let start = screen.range(of: "AppLink.importContacts"),
              let end = screen.range(of: "students.import", range: start.upperBound..<screen.endIndex) else {
            Issue.record("the import row is gone")
            return
        }
        #expect(!screen[start.upperBound..<end.lowerBound].contains("chevron.right"))
    }
}
