import SwiftUI
import VamoKit

struct ArchivedChatsScreen: View {
    let offeringId: String
    let title: String
    let dates: [ThreadDate]
    @Environment(SessionStore.self) private var session
    @Environment(Navigator.self) private var navigator
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        EPPageScreen(title: nil, header: {
            EPPageHeader(title: ClassChats.archivedName, back: { dismiss() }, subtitle: title)
        }) {
            List(dates) { row in
                archivedRow(row)
                    .listRowSeparator(.hidden)
                    .accessibilityIdentifier("archived.row.\(row.date)")
            }
            .listStyle(.plain)
        }
        .toolbar(.hidden, for: .navigationBar)
    }

    @ViewBuilder
    private func archivedRow(_ row: ThreadDate) -> some View {
        let content = HStack(spacing: 10) {
            VStack(alignment: .leading, spacing: 2) {
                Text(Self.rowTitle(row)).font(.subheadline.weight(.semibold)).epText(.primary).lineLimit(1)
                Text(row.preview?.trimmingCharacters(in: .whitespacesAndNewlines) ?? "").font(.subheadline).foregroundStyle(SagePaint.secondaryText).lineLimit(2)
            }
            Spacer(minLength: 0)
            Image(systemName: "chevron.right").font(.subheadline).foregroundStyle(SagePaint.secondaryText)
        }
        .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
        .contentShape(Rectangle())
        if let threadId = row.threadId {
            Button { navigator.open(.conversation(id: threadId), isProvider: session.account?.isProvider ?? false) } label: { content }
                .buttonStyle(.plain)
        } else {
            content
        }
    }

    static func rowTitle(_ row: ThreadDate) -> String {
        if let start = row.startsAt {
            let zone = row.timezone ?? TimeZone.current.identifier
            return "\(VamoFormat.date(start, timeZone: zone)) · \(VamoFormat.compactRange(start: start, end: row.endsAt ?? start, timeZone: zone))"
        }
        return ThreadDates.shortLabel(row.date) ?? row.date
    }
}
