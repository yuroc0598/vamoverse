import SwiftUI
import VamoKit

struct ChatScreen: View {
    let account: Account

    var body: some View {
        MessagesScreen()
            .navigationTitle("Chat")
            .toolbar {
                if account.isProvider {
                    ToolbarItem(placement: .topBarLeading) {
                        NavigationLink(value: AppLink.invite) { Text("Invite").frame(minWidth: 44, minHeight: 44) }
                            .accessibilityIdentifier("chat.invite")
                    }
                }
            }
    }
}

struct LessonsScreen: View {
    let kind: String
    @Environment(SessionStore.self) private var session
    @Environment(Navigator.self) private var navigator

    struct Data: Sendable {
        let all: AllOfferings
        let upcomingEvents: [EventCard]
        let draftEvents: [EventCard]
        let pastEvents: [EventCard]
    }

    private enum Entry: Identifiable {
        case offering(OfferingSummary)
        case event(EventCard)

        var id: String {
            switch self {
            case .offering(let o): "o:\(o.id)"
            case .event(let e): "e:\(e.id)"
            }
        }
    }

    private var hitting: Bool { kind == "hitting" }
    private var addLink: AppLink { hitting ? .newOffering(kind: "hitting") : .newOffering() }
    private var addLabel: String { hitting ? "Add paid hitting" : "Add a lesson" }

    var body: some View {
        Loaded(load: load) { data, reload in
            let current = data.all.current.map(Entry.offering) + (data.upcomingEvents + data.draftEvents).map(Entry.event)
            let past = data.all.past.map(Entry.offering) + data.pastEvents.map(Entry.event)
            List {
                Section("Current") {
                    if current.isEmpty { Text("Nothing yet.").foregroundStyle(.secondary).accessibilityIdentifier("lessons.empty") }
                    ForEach(current) { row($0) }
                }
                if !past.isEmpty {
                    Section("Past") { ForEach(past) { row($0) } }
                }
                Section {
                    Button { navigator.open(addLink, isProvider: true) } label: {
                        Label(addLabel, systemImage: "plus.circle").frame(maxWidth: .infinity, minHeight: 44)
                    }
                    .buttonStyle(.bordered)
                    .accessibilityIdentifier("offerings.add")
                }
            }
            .refreshable { await reload() }
        }
        .navigationTitle(hitting ? "Paid hitting" : "Lessons")
        .navigationBarTitleDisplayMode(.inline)
    }

    @ViewBuilder
    private func row(_ entry: Entry) -> some View {
        switch entry {
        case .offering(let o):
            NavigationLink(value: AppLink.offering(id: o.id)) {
                VStack(alignment: .leading, spacing: 3) {
                    HStack {
                        Text(o.title).fontWeight(.medium)
                        Spacer()
                        if let status = o.statusLabel { StatusBadge(text: status, variant: "muted") }
                    }
                    Text(o.summary).font(.subheadline).foregroundStyle(.secondary)
                    if let series = o.seriesText { Text(series).font(.caption).foregroundStyle(.secondary) }
                }
            }
            .accessibilityIdentifier("offerings.row")
        case .event(let e):
            NavigationLink(value: AppLink.manageEvent(id: e.id)) { EventRow(event: e) }
                .accessibilityIdentifier("lessons.event")
        }
    }

    private func load() async throws(APIError) -> Data {
        let api = session.api
        let kind = kind
        async let all = attempt { () async throws(APIError) in try await api.run(.offeringsAll, OfferingsAllInput(kind: kind)) }
        if hitting { return Data(all: try await all.get(), upcomingEvents: [], draftEvents: [], pastEvents: []) }
        async let upcoming = attempt { () async throws(APIError) in try await api.run(.eventsHosting, HostingInput(scope: "upcoming")) }
        async let drafts = attempt { () async throws(APIError) in try await api.run(.eventsHosting, HostingInput(scope: "drafts")) }
        async let past = attempt { () async throws(APIError) in try await api.run(.eventsHosting, HostingInput(scope: "past")) }
        return Data(all: try await all.get(), upcomingEvents: try await upcoming.get().events, draftEvents: try await drafts.get().events, pastEvents: try await past.get().events)
    }
}
