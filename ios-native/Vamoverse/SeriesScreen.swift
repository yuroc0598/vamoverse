import SwiftUI
import VamoKit

struct SeriesScreen: View {
    let offeringId: String
    @Environment(SessionStore.self) private var session

    var body: some View {
        Loaded(load: load) { data, _ in
            SeriesContent(data: data)
                .navigationTitle(data.series.title)
        }
        .navigationBarTitleDisplayMode(.inline)
    }

    private func load() async throws(APIError) -> SeriesView {
        try await session.api.run(.seriesView, SeriesViewInput(offeringId: offeringId))
    }
}

private struct SeriesContent: View {
    let data: SeriesView
    @Environment(Navigator.self) private var navigator

    private var timeZone: String { data.series.timezone ?? TimeZone.current.identifier }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                if let coach = data.series.providerName, !coach.isEmpty {
                    Text(coach).font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                        .accessibilityIdentifier("series.coach")
                }
                if let desc = data.series.description, !desc.isEmpty {
                    Text(desc).font(.subheadline)
                        .accessibilityIdentifier("series.description")
                }
                Section {
                    ForEach(data.sessions) { item in
                        Button { navigator.open(.session(id: item.id), isProvider: false) } label: {
                            HStack {
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(VamoFormat.date(item.startsAt, timeZone: item.timezone)).font(.subheadline.weight(.semibold))
                                    Text(VamoFormat.sessionRange(start: item.startsAt, end: item.endsAt, timeZone: item.timezone)).font(.caption).foregroundStyle(SagePaint.secondaryText)
                                }
                                Spacer(minLength: 8)
                                if let mine = item.mine, !mine.isEmpty {
                                    Text(mine.capitalized).font(.caption.weight(.semibold)).foregroundStyle(EP.green)
                                        .accessibilityLabel("Your spot: \(mine)")
                                }
                            }
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        .accessibilityIdentifier("series.session.\(item.id)")
                    }
                } header: {
                    SageHeader("Upcoming dates")
                }
                if let note = data.signedOutNote, !note.isEmpty {
                    Text(note).font(.caption).foregroundStyle(SagePaint.secondaryText)
                        .accessibilityIdentifier("series.signedOutNote")
                }
            }
            .padding()
        }
    }
}
