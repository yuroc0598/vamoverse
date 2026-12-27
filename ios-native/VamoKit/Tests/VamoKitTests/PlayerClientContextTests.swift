import Foundation
import Testing
@testable import VamoKit

struct PlayerClientContextTests {
    private static let withPrepaid = #"{"client":{"playerId":"pl_maya","prepaid":{"title":"Prepaid","rows":[{"id":"pur_1","label":"Private lessons · 60 min","kinds":["private"],"durationMinutes":60,"left":6,"of":10,"text":"6 of 10 left","useByText":"Use by Dec 20, 2026","expiresAt":"2026-12-21T07:59:59.000Z"}]}}}"#
    private static let noPrepaid = #"{"client":{"playerId":"pl_maya","prepaid":null}}"#
    private static let notClient = #"{"client":null}"#

    private static func decode(_ json: String) throws -> PlayerClientContext { try VamoJSON.decoder().decode(PlayerClientContext.self, from: Data(json.utf8)) }

    @Test func aClientReadCarriesTheStudentIdAndThePrepaidSharedWithClientsGet() throws {
        let context = try Self.decode(Self.withPrepaid)
        #expect(context.client?.playerId == "pl_maya" && PlayerClientContextRules.showsActions(context))
        let prepaid = try #require(PlayerClientContextRules.prepaid(context))
        #expect(prepaid.title == "Prepaid" && prepaid.rows.count == 1 && prepaid.rows[0].text == "6 of 10 left" && prepaid.rows[0].useByText == "Use by Dec 20, 2026")
        let student: ClientDetail.Prepaid? = context.client?.prepaid
        #expect(student == prepaid, "one decoder and one type serve the Student screen and the profile")
    }

    @Test func aClientWithNothingUsableStillGetsActionsButNoPrepaidCard() throws {
        let context = try Self.decode(Self.noPrepaid)
        #expect(PlayerClientContextRules.showsActions(context) && PlayerClientContextRules.prepaid(context) == nil)
        let empty = try Self.decode(#"{"client":{"playerId":"pl","prepaid":{"title":"Prepaid","rows":[]}}}"#)
        #expect(PlayerClientContextRules.prepaid(empty) == nil, "an empty list also hides the section")
    }

    @Test func aNonClientAndAnAbsentContextFailClosed() throws {
        let none = try Self.decode(Self.notClient)
        #expect(!PlayerClientContextRules.showsActions(none) && PlayerClientContextRules.prepaid(none) == nil)
        #expect(!PlayerClientContextRules.showsActions(nil) && PlayerClientContextRules.prepaid(nil) == nil)
    }

    @Test func onlyASignedInProviderMayAskAndAStaleContextIsNeverCurrent() {
        #expect(PlayerClientContextRules.mayRead(isProvider: true, signedIn: true) && !PlayerClientContextRules.mayRead(isProvider: false, signedIn: true) && !PlayerClientContextRules.mayRead(isProvider: true, signedIn: false))
        #expect(PlayerClientContextRules.isCurrent(loadedFor: "usr_a", userId: "usr_a") && !PlayerClientContextRules.isCurrent(loadedFor: "usr_a", userId: "usr_b") && !PlayerClientContextRules.isCurrent(loadedFor: nil, userId: "usr_a"))
    }

    @Test func theInputAndCommandUseTheContractNames() throws {
        #expect(Call<PlayerClientContextInput, PlayerClientContext>.getClientContext.operation.name == "getClientContext")
        let keys = Set((try JSONSerialization.jsonObject(with: JSONEncoder().encode(PlayerClientContextInput(userId: "usr_1"))) as? [String: Any] ?? [:]).keys)
        #expect(keys == ["userId"])
        #expect(PlayerClientContextRules.inviteLabel == "Invite" && PlayerClientContextRules.messageLabel == "Message")
    }

    private static let fixtures: URL = {
        if let override = ProcessInfo.processInfo.environment["VAMO_FIXTURES_DIR"] { return URL(fileURLWithPath: override, isDirectory: true) }
        return URL(fileURLWithPath: #filePath).deletingLastPathComponent().appendingPathComponent("Fixtures", isDirectory: true)
    }()

    private static func recorded(_ name: String) -> Data? { try? Data(contentsOf: fixtures.appendingPathComponent(name)) }

    @Test(.enabled(if: PlayerClientContextTests.recorded("players.clientContext.coach.json") != nil)) func theRecordedCoachFixturesDecodeWithTheDocumentedShapes() throws {
        let withPrepaid: PlayerClientContext = try APIClient.decode(try #require(Self.recorded("players.clientContext.coach.json")), status: 200, label: "fixture")
        #expect(withPrepaid.client != nil && PlayerClientContextRules.prepaid(withPrepaid)?.rows.first?.of == 10)
        let none: PlayerClientContext = try APIClient.decode(try #require(Self.recorded("players.clientContext.coach.no-prepaid.json")), status: 200, label: "fixture")
        #expect(none.client != nil && PlayerClientContextRules.prepaid(none) == nil)
        for name in ["players.clientContext.coach.family.json", "players.clientContext.coach.not-client.json"] {
            let c: PlayerClientContext = try APIClient.decode(try #require(Self.recorded(name)), status: 200, label: "fixture")
            #expect(c.client == nil, "\(name)")
        }
    }

    @Test(.enabled(if: PlayerClientContextTests.recorded("players.clientContext.coach.error-not-found.json") != nil)) func theRecordedErrorsAreTypedAndFailClosed() throws {
        do { let _: PlayerClientContext = try APIClient.decode(try #require(Self.recorded("players.clientContext.coach.error-not-found.json")), status: 404, label: "fixture"); Issue.record("expected 404") } catch let error as APIError { #expect(error.status == 404 && error.code == "not_found") }
        do { let _: PlayerClientContext = try APIClient.decode(try #require(Self.recorded("players.clientContext.player.error-forbidden.json")), status: 403, label: "fixture"); Issue.record("expected 403") } catch let error as APIError { #expect(error.status == 403 && error.code == "forbidden") }
    }

    private static let directory: URL = {
        var url = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { url.deleteLastPathComponent() }
        return url.appendingPathComponent("Vamoverse", isDirectory: true)
    }()

    private static func source(_ name: String) -> String { (try? String(contentsOf: directory.appendingPathComponent(name), encoding: .utf8)) ?? "" }

    @Test(.enabled(if: !PlayerClientContextTests.source("PrepaidRowsView.swift").isEmpty)) func theProfileMountsTheCoachActionsInFrame57OrderAndFailsClosed() {
        let host = Self.source("CoachProfileContext.swift")
        for token in ["guard PlayerClientContextRules.mayRead(isProvider: account.isProvider, signedIn: session.account != nil) else { store.clear(); return }", "try await api.run(.getClientContext, PlayerClientContextInput(userId: userId))",
                      "if let client = store.current(for: userId)?.client {", "Button { Task { await openInvite() } }", "private func openInvite() async {", "if store.settings != nil { store.inviting = true }", "if store.settings != nil {", "InviteSheet(playerId: client.playerId, finished: { store.tick += 1 }, onPrivate: { store.inviteBook = $0 })", "try await session.api.run(.startThread, StartThreadInput(playerId: playerId))",
                      ".onChange(of: scenePhase) { _, phase in if phase == .active { store.tick += 1 } }", ".onChange(of: userId) { _, _ in store.clear() }", "} catch {\n            if Task.isCancelled { return }\n            store.clear()\n        }", "PrepaidRowsView(prepaid: prepaid, showUseBy: false)"] {
            #expect(host.contains(token), "\(token)")
        }
        let screen = Self.source("PlayerProfileScreen.swift")
        #expect(screen.contains("StudentScreen(playerId: student.playerId)"), "a coach sees their student on the student page (115)")
        let student = Self.source("StudentScreen.swift")
        let invite = student.range(of: ".accessibilityIdentifier(\"student.invite\")")?.lowerBound
        let message = student.range(of: ".accessibilityIdentifier(\"student.message\")")?.lowerBound
        let prepaid = student.range(of: "PrepaidRowsView(prepaid: prepaid, showUseBy: false)")?.lowerBound
        #expect(invite != nil && message != nil && prepaid != nil, "Invite and Message, PREPAID")
        #expect(screen.contains(".coachProfileContext(coach, userId: userId, account: account)") && !screen.contains("playersClientContext") && !host.contains("toasts.error"))
        #expect(host.range(of: ".accessibilityIdentifier(\"player.invite\")")!.lowerBound < host.range(of: ".accessibilityIdentifier(\"player.message\")")!.lowerBound)
        #expect(Self.source("StudentScreen.swift").contains("PrepaidRowsView(prepaid: prepaid, showUseBy: false)") && Self.source("PrepaidRowsView.swift").contains(".accessibilityIdentifier(\"student.prepaid\")"))
    }
}
