import SwiftUI
import VamoKit

struct JuniorEditScreen: View {
    let junior: Player
    let saved: @MainActor () async -> Void
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        EPPageScreen(title: nil, header: {
            EPPageHeader(title: first, back: { dismiss() })
        }) {
            List {
                Section {
                    HStack(spacing: 12) {
                        PhotoButton(playerId: junior.id, name: junior.displayName, photoUrl: junior.photoUrl, size: 56, saved: saved)
                        Text("Only \(first)’s coaches see this photo.").font(.caption).foregroundStyle(SagePaint.secondaryText)
                    }
                    PlayerProfileForm(player: junior, showName: true, hidesRatingPromptWhenLevelSet: true, saved: saved)
                }
            }
        }
        .accessibilityIdentifier("family.editScreen")
    }

    private var first: String { String(junior.displayName.split(separator: " ").first ?? Substring(junior.displayName)) }
}
