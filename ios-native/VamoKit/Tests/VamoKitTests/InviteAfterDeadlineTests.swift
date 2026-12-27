import Foundation
import Testing
@testable import VamoKit

struct InviteAfterDeadlineTests {
    private static func decode(_ json: String) throws -> EventEligibility {
        try VamoJSON.decoder().decode(EventEligibility.self, from: Data(json.utf8))
    }

    @Test func theInviteWindowDecodesOffTheChoice() throws {
        let open = try Self.decode(#"{"optionId":"o1","eligible":true,"waitlist":true,"reason":null,"message":"Full: you’ll join the waitlist.","inviteOpen":true,"inviteUntil":"2026-12-20T07:00:00Z"}"#)
        #expect(open.inviteOpen && open.inviteUntil != nil)
        #expect(open.eligible && open.waitlist)
    }

    @Test func choicesWithoutTheWindowDefaultShut() throws {
        let shut = try Self.decode(#"{"optionId":"o1","eligible":false,"waitlist":false,"reason":null,"message":null}"#)
        #expect(!shut.inviteOpen && shut.inviteUntil == nil)
    }
}

struct InviteAfterDeadlineWiringTests {
    private static let appSources: URL? = {
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { directory.deleteLastPathComponent() }
        let candidate = directory.appendingPathComponent("Vamoverse", isDirectory: true)
        return FileManager.default.fileExists(atPath: candidate.appendingPathComponent("EventSignup.swift").path) ? candidate : nil
    }()

    private static func source(_ name: String) -> String {
        guard let root = appSources else { return "" }
        return (try? String(contentsOf: root.appendingPathComponent(name), encoding: .utf8)) ?? ""
    }

    @Test(.enabled(if: InviteAfterDeadlineWiringTests.appSources != nil)) func anInvitedChoiceSignsUpDirectlyAndNeverSeesTheWaitlist() {
        let signup = Self.source("EventSignup.swift")
        #expect(signup.contains("let open = e?.eligible == true || e?.waitlist == true || e?.inviteOpen == true"))
        #expect(signup.contains("($0.eligible || $0.waitlist || $0.inviteOpen)"))
        #expect(signup.contains(".map { $0.waitlist && !$0.inviteOpen } ?? false"))
        #expect(signup.contains(".map { !$0.inviteOpen && $0.waitlist != true } ?? true"))
        let screens = Self.source("EventScreens.swift")
        #expect(screens.contains("page.waitlistOpen && !page.open && !inviteOpen(page) ? \"Join the waitlist\""))
    }
}
