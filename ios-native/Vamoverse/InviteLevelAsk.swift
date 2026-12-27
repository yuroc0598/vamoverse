import SwiftUI
import VamoKit

enum InviteLevelAsk {
    static func player(session: SessionStore, error: APIError) async -> Player? {
        guard error.reason == "rating_or_tier_missing", let id = error.detail("playerId") else { return nil }
        return try? await session.api.allPages(.listPlayers, NoInput()).first(where: { $0.id == id })
    }
}

private struct InviteLevelAskSheet: ViewModifier {
    @Binding var player: Player?
    let onSaved: @MainActor () async -> Void

    func body(content: Content) -> some View {
        content.sheet(item: $player) { p in
            NavigationStack {
                Form { PlayerProfileForm(player: p) { player = nil; await onSaved() } }
                    .sagePush()
                    .navigationTitle(p.displayName)
                    .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Cancel") { player = nil } } }
            }
        }
    }
}

extension View {
    func inviteLevelAskSheet(player: Binding<Player?>, onSaved: @escaping @MainActor () async -> Void) -> some View {
        modifier(InviteLevelAskSheet(player: player, onSaved: onSaved))
    }
}
