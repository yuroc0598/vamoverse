import Foundation
import Testing
@testable import VamoKit

struct ConnectorTests {
    private static let appSources: URL? = {
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { directory.deleteLastPathComponent() }
        let candidate = directory.appendingPathComponent("Vamoverse", isDirectory: true)
        if FileManager.default.fileExists(atPath: candidate.appendingPathComponent("ConnectorScreens.swift").path) { return candidate }
        var overlay = URL(fileURLWithPath: #filePath)
        overlay.deleteLastPathComponent()
        let app = overlay.appendingPathComponent("app", isDirectory: true)
        return FileManager.default.fileExists(atPath: app.appendingPathComponent("ConnectorScreens.swift").path) ? app : nil
    }()

    private static func source(_ name: String) -> String {
        guard let root = appSources else { return "" }
        return (try? String(contentsOf: root.appendingPathComponent(name), encoding: .utf8)) ?? ""
    }

    @Test func allowSendsOnlyReadWithoutAnotherTap() {
        #expect(ConnectorAccess.readOnly.scopes == ["read"])
        #expect(ConnectorAccess.readWrite.scopes == ["read", "write"])
    }

    @Test func allowStartsAtReadOnly() throws {
        try #require(Self.appSources != nil)
        let screens = Self.source("ConnectorScreens.swift")
        guard let allow = screens.range(of: "private struct ConnectorAllowView: View {"),
              let edit = screens.range(of: "private struct ConnectorManageView: View {", range: allow.upperBound..<screens.endIndex) else {
            Issue.record("ConnectorAllowView not found")
            return
        }
        #expect(String(screens[allow.lowerBound..<edit.lowerBound]).contains("@State private var level: ConnectorAccess = .readOnly"))
    }
    @Test func agentCopyMatchesTheMock() {
        #expect(ConnectorAgent.allCases.map(\.rawValue) == ["claude", "chatgpt", "other"])
        #expect(ConnectorAgent.claude.steps.count == 3 && ConnectorAgent.chatgpt.steps.count == 3 && ConnectorAgent.other.steps.count == 3)
        #expect(ConnectorCopy.allowTitle(.claude) == "Allow Claude?")
        #expect(ConnectorCopy.allowTitle(.other) == "Allow your assistant?")
        #expect(ConnectorCopy.connectedToast(.claude) == "Claude connected")
        #expect(ConnectorCopy.connectedToast(.other) == "Assistant connected")
        #expect(ConnectorCopy.viaLabel == "Sent via your AI agent")
    }

    @Test func accessMapsWriteScopeToReadAndChange() {
        #expect(ConnectorAccess.of(scopes: ["read"]) == .readOnly)
        #expect(ConnectorAccess.of(scopes: ["read", "write"]) == .readWrite)
        #expect(ConnectorAccess.readWrite.name == "Read and change")
    }

    @Test func roleCopyCoversAllFourViewerRoles() {
        #expect(ConnectorRole.of(offersCoaching: true, offersHitting: false, hasJunior: false) == .coach)
        #expect(ConnectorRole.of(offersCoaching: false, offersHitting: true, hasJunior: false) == .hitter)
        #expect(ConnectorRole.of(offersCoaching: false, offersHitting: false, hasJunior: true) == .parent)
        #expect(ConnectorRole.of(offersCoaching: false, offersHitting: false, hasJunior: false) == .player)
        #expect(ConnectorRole.of(offersCoaching: true, offersHitting: false, hasJunior: true) == .coach)
        #expect(ConnectorRole.of(offersCoaching: false, offersHitting: true, hasJunior: true) == .parent)
        #expect(ConnectorRole.coach.see == "See your calendar, students and messages")
        #expect(ConnectorRole.parent.act == "Book and cancel your children’s lessons")
        #expect(ConnectorRole.player.act == "Book and cancel your lessons")
        #expect(ConnectorRole.hitter.act == "Set your hitting hours and block time")
    }

    @Test func grantAndClientPayloadsReadItemsAndFailLoudly() throws {
        let grants = try VamoJSON.decoder().decode(ConnectorGrantList.self, from: Data(#"{"items":[{"clientId":"claude","clientName":"Claude","scopes":["read","write"],"connectedAt":"2026-12-23T19:43:39.569Z","lastUsedAt":null,"state":"preapproved"}]}"#.utf8))
        #expect(grants.grants.count == 1 && grants.grants[0].access == .readWrite && grants.grants[0].lastUsedAt == nil && grants.grants[0].isPreApproved)
        let empty = try VamoJSON.decoder().decode(ConnectorGrantList.self, from: Data(#"{"items":[]}"#.utf8))
        #expect(empty.grants.isEmpty)
        for shape in ["{}", #"{"grants":[]}"#] {
            do { _ = try VamoJSON.decoder().decode(ConnectorGrantList.self, from: Data(shape.utf8)); Issue.record("grants must fail loudly: \(shape)") } catch {}
        }
        let clients = try VamoJSON.decoder().decode(ConnectorClientList.self, from: Data(#"{"items":[{"key":"claude","name":"Claude","mcpUrl":"http://localhost:3000/api/mcp","clientId":"claude","connectUrl":null},{"key":"chatgpt","name":"ChatGPT","mcpUrl":"http://localhost:3000/api/mcp","clientId":"chatgpt","connectUrl":null},{"key":"other","name":"Other","mcpUrl":"http://localhost:3000/api/mcp","clientId":"other","connectUrl":null}]}"#.utf8))
        #expect(clients.clients.count == 3 && clients.clients[0].agent == .claude && clients.clients[0].connectUrl == nil)
        #expect(clients.clients[0].mcpUrl?.hasSuffix("/api/mcp") == true)
        do { _ = try VamoJSON.decoder().decode(ConnectorClientList.self, from: Data(#"{"clients":[]}"#.utf8)); Issue.record("clients must fail loudly") } catch {}
        let noAddress = try VamoJSON.decoder().decode(ConnectorClientList.self, from: Data(#"{"items":[{"key":"claude","name":"Claude"}]}"#.utf8))
        #expect(noAddress.clients.count == 1 && noAddress.clients[0].mcpUrl == nil)
    }

    @Test func sentViaMarkerSurvivesDecode() throws {
        let message = try VamoJSON.decoder().decode(ChatMessage.self, from: Data(#"{"id":"v1","senderName":"","body":"Hi","createdAt":"2026-12-04T18:00:00Z","mine":true,"kind":"text","sentVia":"mcp:Claude"}"#.utf8))
        #expect(message.sentViaAgent == "mcp:Claude")
        let plain = try VamoJSON.decoder().decode(ChatMessage.self, from: Data(#"{"id":"v2","senderName":"","body":"Hi","createdAt":"2026-12-04T18:00:00Z","mine":false,"kind":"text"}"#.utf8))
        #expect(plain.sentViaAgent == nil)
    }

    @Test func plusMenuEndsWithTheConnectorEntry() {
        #expect(ChatPlusItem.items().last == .connectAgent)
    }

    @Test func allowSendsClientKeyAndScopesAndInsertsTheGrantDirectly() throws {
        let input = ConnectAllowInput(clientKey: "claude", scopes: ["read", "write"])
        let json = try JSONSerialization.jsonObject(with: JSONEncoder().encode(input)) as? [String: Any]
        #expect(json?["clientKey"] as? String == "claude")
        #expect((json?["scopes"] as? [String]) == ["read", "write"])
        let result = try VamoJSON.decoder().decode(ConnectAllowResult.self, from: Data(#"{"preApproved":true,"clientId":"claude","clientName":"Claude","scopes":["read"],"expiresAt":"2026-12-12T01:00:00Z"}"#.utf8))
        #expect(result.preApproved && result.clientId == "claude" && result.expiresAt != nil)
        let row = ConnectorGrant(clientId: result.clientId, clientName: result.clientName, scopes: result.scopes, connectedAt: Date(), lastUsedAt: nil, state: "preapproved")
        #expect(row.access == .readOnly && row.lastUsedAt == nil && row.isPreApproved)
        let denied = try VamoJSON.decoder().decode(ConnectAllowResult.self, from: Data(#"{}"#.utf8))
        #expect(!denied.preApproved && denied.scopes.isEmpty)
    }

    @Test func grantStateDecodesPreapprovedAndDefaultsToConnected() throws {
        let pre = try VamoJSON.decoder().decode(ConnectorGrant.self, from: Data(#"{"clientId":"claude","clientName":"Claude","scopes":["read"],"connectedAt":"2026-12-11T17:00:00Z","lastUsedAt":null,"state":"preapproved"}"#.utf8))
        #expect(pre.isPreApproved)
        let plain = try VamoJSON.decoder().decode(ConnectorGrant.self, from: Data(#"{"clientId":"c1","clientName":"Claude","scopes":["read","write"]}"#.utf8))
        #expect(!plain.isPreApproved && plain.state == "connected")
    }

    @Test func handoffCarriesTheChosenLevelAsScopeHint() {        #expect(ConnectorCopy.handoffUrl("https://agent.example/connect", level: .readOnly)?.absoluteString == "https://agent.example/connect?scope=read")
        #expect(ConnectorCopy.handoffUrl("https://agent.example/connect?x=1", level: .readWrite)?.absoluteString == "https://agent.example/connect?x=1&scope=read%20write")
        #expect(ConnectorRole.coach.title == "Coach" && ConnectorRole.hitter.title == "Paid hitter")
    }

    @Test func revokeResponseDecodesBothOutcomes() throws {
        let burned = try VamoJSON.decoder().decode(ConnectorRevoked.self, from: Data(#"{"revoked":true}"#.utf8))
        #expect(burned.revoked)
        let nothingGranted = try VamoJSON.decoder().decode(ConnectorRevoked.self, from: Data(#"{"revoked":false}"#.utf8))
        #expect(!nothingGranted.revoked)
    }

    @Test func revokeNoticeDecodesWhenPresentAndAbsentsOnOldServers() throws {
        let withNotice = try VamoJSON.decoder().decode(ConnectorRevoked.self, from: Data(#"{"revoked":true,"notice":{"title":"Claude disconnected","body":"Access revoked — Claude can no longer reach your account."}}"#.utf8))
        #expect(withNotice.revoked && withNotice.notice?.title == "Claude disconnected" && withNotice.notice?.body == "Access revoked — Claude can no longer reach your account.")
        let legacy = try VamoJSON.decoder().decode(ConnectorRevoked.self, from: Data(#"{"revoked":true}"#.utf8))
        #expect(legacy.revoked && legacy.notice == nil)
    }

    @Test(.enabled(if: ConnectorTests.appSources != nil)) func aBrokenAssistantListShowsAnErrorWithRetryInsteadOfLookingEmpty() {
        let page = Self.source("ConnectorScreens.swift")
        #expect(page.contains("async let fetchedClients = attempting { () throws(APIError) in try await api.run(.listAvailableAgents, NoInput()) }"))
        #expect(page.contains("async let fetchedGrants = attempting { () throws(APIError) in try await api.run(.listAgents, NoInput()) }"))
        #expect(page.contains("case .failure(let error): clients = []; loadError = error"))
        #expect(page.contains("case .failure(let error): grants = []; loadError = error"))
        #expect(page.contains("if let loadFailure = loadError {"))
        #expect(page.contains(".accessibilityIdentifier(\"connect.loadError\")"))
        #expect(page.contains("Button(\"Try again\") { Task { await refresh() } }"))
    }
}
