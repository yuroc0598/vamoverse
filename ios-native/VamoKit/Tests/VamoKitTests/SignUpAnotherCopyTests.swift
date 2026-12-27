import Foundation
import Testing
@testable import VamoKit

struct SignUpAnotherCopyTests {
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

    private func member(id: String, name: String, junior: Bool, eligible: Bool) -> EventPublic.FamilyMember {
        let json = """
        {"id": "\(id)", "displayName": "\(name)"\(junior ? ", \"guardianUserId\": \"u1\"" : ""), "options": [{"optionId": "o1", "eligible": \(eligible ? "true" : "false"), "waitlist": false, "reason": null, "message": null}], "attend": null, "attendText": null}
        """
        return try! VamoJSON.decoder().decode(EventPublic.FamilyMember.self, from: Data(json.utf8))
    }

    @Test func singleUnsignedChild() {
        let family = [member(id: "leo", name: "Leo Kim", junior: true, eligible: true), member(id: "noah", name: "Noah Kim", junior: true, eligible: true)]
        let one = SignUpAnotherCopy.candidates(family: family, signedUp: ["noah"], optionId: "o1")
        #expect(one.map(\.playerId) == ["leo"])
        #expect(SignUpAnotherCopy.label(candidates: one, rejoin: false) == "Sign up another child")
        #expect(SignUpAnotherCopy.label(candidates: one, rejoin: true) == "Sign up Leo")
        let two = SignUpAnotherCopy.candidates(family: family, signedUp: [], optionId: "o1")
        #expect(SignUpAnotherCopy.label(candidates: two, rejoin: false) == "Sign up another child")
        #expect(SignUpAnotherCopy.label(candidates: two, rejoin: true) == "Sign up another child")
        let none = SignUpAnotherCopy.candidates(family: family, signedUp: ["leo", "noah"], optionId: "o1")
        #expect(SignUpAnotherCopy.label(candidates: none, rejoin: false) == nil)
    }

    private func registration(playerId: String, status: String) -> RegistrationView {
        let json = """
        {"id": "r1", "eventId": "e1", "optionId": "o1", "optionLabel": "Camp", "playerId": "\(playerId)", "playerName": "Leo Kim", "status": "\(status)", "processingFeeCents": 0, "priceCents": 0, "paymentStatus": "paid", "createdAt": "2026-12-01T00:00:00.000Z"}
        """
        return try! VamoJSON.decoder().decode(RegistrationView.self, from: Data(json.utf8))
    }

    @Test func droppedOutNeedsACancelledSignUpAndNoActiveOne() {
        #expect(SignUpAnotherCopy.droppedOut(registrations: [registration(playerId: "leo", status: "cancelled")], playerId: "leo"))
        #expect(SignUpAnotherCopy.droppedOut(registrations: [registration(playerId: "leo", status: "late_cancelled")], playerId: "leo"))
        #expect(!SignUpAnotherCopy.droppedOut(registrations: [], playerId: "leo"))
        #expect(!SignUpAnotherCopy.droppedOut(registrations: [registration(playerId: "leo", status: "cancelled"), registration(playerId: "leo", status: "confirmed")], playerId: "leo"))
        #expect(!SignUpAnotherCopy.droppedOut(registrations: [registration(playerId: "noah", status: "cancelled")], playerId: "leo"))
        for status in ["declined", "expired", "invited", "withdrawn"] {
            #expect(!SignUpAnotherCopy.droppedOut(registrations: [registration(playerId: "leo", status: status)], playerId: "leo"), "\(status)")
        }
    }

    @Test func skipsAdultsAndIneligible() {
        let family = [member(id: "dave", name: "Dave Kim", junior: false, eligible: true), member(id: "leo", name: "Leo Kim", junior: true, eligible: false)]
        #expect(SignUpAnotherCopy.candidates(family: family, signedUp: [], optionId: "o1").isEmpty)
    }

    @Test(.enabled(if: SignUpAnotherCopyTests.appSources != nil)) func theReceiptOpensTheFormWithNobodyPicked() {
        let page = Self.source("EventSignup.swift")
        guard let from = page.range(of: "if let title = SignUpAnotherCopy.label(candidates: candidates, rejoin: rejoin) {"),
              let to = page.range(of: ".accessibilityIdentifier(\"registration.another\")", range: from.upperBound..<page.endIndex) else {
            Issue.record("receipt button not found")
            return
        }
        let button = String(page[from.lowerBound..<to.lowerBound])
        #expect(button.contains("anotherPlayerIds = rejoin ? [candidates[0].playerId] : []"))
        #expect(page.contains("SignUpAnotherCopy.droppedOut(registrations: page.myRegistrations, playerId: candidates[0].playerId)"))
    }
}
