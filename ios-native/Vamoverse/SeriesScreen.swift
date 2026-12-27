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
        try await session.api.run(.getSeries, SeriesViewInput(offeringId: offeringId))
    }
}

private struct SeriesContent: View {
    let data: SeriesView
    @Environment(Navigator.self) private var navigator
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @State private var words: [String: String] = [:]
    @State private var confirmStop = false
    @State private var stopPreview: StopPreview?

    private var timeZone: String { data.series.timezone ?? TimeZone.current.identifier }
    private var isOwner: Bool {
        guard let mine = session.account?.providerId else { return false }
        return data.sessions.first?.providerId == mine
    }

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
                                    Text("\(VamoFormat.seatsLabel(taken: item.seatsTaken, capacity: item.capacity, waitlist: item.waitlistCount)) · \(VamoFormat.money(item.priceCents))").font(.caption).foregroundStyle(SagePaint.secondaryText)
                                }
                                Spacer(minLength: 8)
                                if let mine = words[item.id] ?? SeriesWords.legacy(mine: item.mine, child: item.mineChild?.child?.firstName), !mine.isEmpty {
                                    Text(mine).font(.caption.weight(.semibold)).foregroundStyle(EP.green)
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
        .task { await loadMine() }
        .toolbar {
            if isOwner {
                ToolbarItem(placement: .topBarTrailing) {
                    Menu {
                        Button("Stop series", role: .destructive) { Task { await previewStop() } }
                            .accessibilityIdentifier("series.stopSeries")
                    } label: {
                        Image(systemName: "ellipsis")
                    }
                    .accessibilityIdentifier("series.menu")
                }
            }
        }
        .overlay {
            if confirmStop {
                if let preview = stopPreview {
                    StopSeriesCard(preview: preview, cardId: "series.stop.card",
                                   onStop: { cancel in confirmStop = false; Task { await stop(cancelBooked: cancel) } },
                                   onBack: { confirmStop = false })
                }
            }
        }
    }

    private func previewStop() async {
        do throws(APIError) {
            stopPreview = try await session.api.run(.previewStopOffering, OfferingIdInput(offeringId: data.series.id))
            confirmStop = true
        } catch {
            session.handle(error)
            toasts.error(error)
        }
    }

    private func stop(cancelBooked: Bool) async {
        guard let result = await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.stopOffering, ArchiveInput(offeringId: data.series.id, cancelBooked: cancelBooked)) }) else { return }
        if let message = result.message {
            toasts.success(message)
        } else if result.keptWithBookings > 0 {
            toasts.success("\(result.keptWithBookings) booked time(s) stay on your calendar. Cancel each one to tell the players.")
        } else {
            toasts.success("Series stopped")
        }
        let goTo = result.goTo ?? (data.series.kind == "hitting" ? "hitting" : "lessons")
        navigator.replaceTop(with: goTo == "hitting" ? .hitting() : .lessons(), isProvider: true)
    }

    private func loadMine() async {
        guard let me = session.account?.playerId else { return }
        guard let bookings: [MyBooking] = try? await session.api.allPages(.listBookings, BookingsMineInput(scope: "upcoming")) else { return }
        var grouped: [String: [SeriesWords.Mine]] = [:]
        for mine in bookings where mine.booking.isOpen {
            grouped[mine.booking.sessionId, default: []].append(SeriesWords.Mine(playerId: mine.booking.playerId, playerName: mine.booking.playerName, status: mine.booking.status))
        }
        var found: [String: String] = [:]
        for (id, mine) in grouped {
            if let words = SeriesWords.state(for: mine, myPlayerId: me) { found[id] = words }
        }
        words = found
    }
}
