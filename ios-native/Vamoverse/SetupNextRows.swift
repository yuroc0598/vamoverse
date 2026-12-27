import SwiftUI
import VamoKit

struct SetupNextRows: View {
    let next: SetupNext
    let open: (AppLink) -> Void

    var body: some View {
        ForEach(next.rows, id: \.self) { row in
            Button { open(.findStart(row.start)) } label: {
                HStack(spacing: 12) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(title(row)).font(.system(size: 17, weight: .semibold))
                        Text(hint(row)).font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                    }
                    Spacer(minLength: 0)
                    Image(systemName: "chevron.right").foregroundStyle(EP.hairline)
                }
                .padding(.vertical, 10)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("setup.next.\(row == .groups ? "lessons" : row.rawValue)")
        }
    }

    private func copy(_ key: String, _ fallback: String) -> String { Labels.shared.onboardingCopy(key, fallback: fallback) }

    private func title(_ row: SetupNext.Row) -> String {
        switch row {
        case .coaches: copy("nextFind", "Find coaches")
        case .camps: copy("nextCamps", "Browse camps")
        case .players: copy("nextPlayers", "Find players")
        case .tournaments: copy("nextTournaments", "Find tournaments")
        case .groups: copy("nextGroups", "Group lessons")
        }
    }

    private func hint(_ row: SetupNext.Row) -> String {
        switch row {
        case .coaches: copy("nextFindHint", "Compare rates and message a coach.")
        case .camps: next.campsHint
        case .players: copy("nextPlayersHint", "Message a practice partner.")
        case .tournaments: copy("nextTournamentsHint", "See upcoming events.")
        case .groups: copy("nextGroupsHint", "See times, levels and open spots.")
        }
    }
}
