import Testing
import Foundation
@testable import VamoKit

struct EventInviteFilterTests {
    private func client(id: String, name: String, contact: String, junior: Bool = false) -> Client {
        let json = """
        {"playerId": "\(id)", "playerName": "\(name)", "junior": \(junior), "contactName": "\(contact)", "status": "active", "upcoming": 0, "owedCents": 0}
        """
        return try! JSONDecoder().decode(Client.self, from: Data(json.utf8))
    }

    @Test func nameAndParentMatchWithExclusionsAndLimit() {
        let clients = [
            client(id: "a", name: "Omar Haddad", contact: "Omar Haddad"),
            client(id: "b", name: "Noah Kim", contact: "Dave Kim", junior: true),
            client(id: "c", name: "Maya Chen", contact: "Maya Chen"),
        ]
        #expect(EventInviteFilter.suggestions(clients: clients, query: "oma", excludedIds: []).map(\.playerId) == ["a"])
        #expect(EventInviteFilter.suggestions(clients: clients, query: "dave", excludedIds: []).map(\.playerId) == ["b"])
        #expect(EventInviteFilter.suggestions(clients: clients, query: "dave", excludedIds: ["b"]).isEmpty)
        #expect(EventInviteFilter.suggestions(clients: clients, query: "e", excludedIds: [], limit: 1).count == 1)
        #expect(EventInviteFilter.suggestions(clients: clients, query: "15551234567", excludedIds: []).isEmpty)
        #expect(EventInviteFilter.isPhoneQuery("555-1234") == true)
        #expect(EventInviteFilter.isPhoneQuery("Maya") == false)
        #expect(EventInviteFilter.parentLine(clients[1]) == "Parent Dave Kim")
        #expect(EventInviteFilter.parentLine(clients[0]) == nil)
    }
}
