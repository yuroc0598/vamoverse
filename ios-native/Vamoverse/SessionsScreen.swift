import SwiftUI
import VamoKit

struct SessionsData: Sendable {
    let offeredUp: [OfferedSession]
    let offeredPast: [OfferedSession]
    let playUpcoming: [MyBooking]
    let playPast: [MyBooking]
}

enum SessionsScope: String, Hashable, CaseIterable {
    case all, offer, play
    var label: String {
        switch self {
        case .all: "All"
        case .offer: "I offer"
        case .play: "I play"
        }
    }
}

struct SessionsScreen: View {
    @Environment(SessionStore.self) private var session
    @State private var scope: SessionsScope = .all

    private var isProvider: Bool { session.account?.isProvider ?? false }

    var body: some View {
        Loaded(load: load) { data, reload in
            let showChips = isProvider || !data.offeredUp.isEmpty || !data.offeredPast.isEmpty
            let effective: SessionsScope = showChips ? scope : .play
            if showChips {
                EPScreen(controls: { ScopeChips(selection: $scope) }, content: {
                    listBody(data: data, reload: reload, active: effective, showChips: showChips)
                })
            } else {
                EPScreen {
                    listBody(data: data, reload: reload, active: effective, showChips: showChips)
                }
            }
        }
        .epNavigationBar()
        .tint(EP.ink)
        .navigationTitle("Sessions")
        .navigationBarTitleDisplayMode(.inline)
    }

    @ViewBuilder
    private func listBody(data: SessionsData, reload: @escaping @MainActor () async -> Void, active: SessionsScope, showChips: Bool) -> some View {
        List {
            if active == .all || (!showChips && data.offeredUp.isEmpty && data.playUpcoming.isEmpty && data.offeredPast.isEmpty && data.playPast.isEmpty) {
                if !data.offeredUp.isEmpty {
                    offerSection(data.offeredUp, title: "I OFFER", emptyId: "sessions.offer.empty", showEmpty: false)
                }
                if !data.playUpcoming.isEmpty {
                    playSection(data.playUpcoming, title: "I PLAY", prefix: "Next:", emptyId: "sessions.play.empty", showEmpty: false)
                }
                if !data.offeredPast.isEmpty || !data.playPast.isEmpty {
                    pastSection(data.offeredPast, playPast: data.playPast)
                }
                if data.offeredUp.isEmpty && data.playUpcoming.isEmpty && data.offeredPast.isEmpty && data.playPast.isEmpty {
                    Text("Nothing yet.").epText(.secondary).epRow()
                        .accessibilityIdentifier("sessions.empty")
                }
            } else if active == .offer {
                if isProvider || !data.offeredUp.isEmpty || !data.offeredPast.isEmpty {
                    offerSection(data.offeredUp, title: "CURRENT", emptyId: "sessions.offer.empty", showEmpty: data.offeredUp.isEmpty)
                    if isProvider { toolsSection() }
                    if !data.offeredPast.isEmpty {
                        offerSection(data.offeredPast, title: "PAST", past: true, emptyId: "sessions.offer.past.empty", showEmpty: false)
                    }
                } else {
                    Text("You don't offer any sessions here yet.").epText(.secondary).epRow()
                        .accessibilityIdentifier("sessions.offer.empty")
                }
            } else {
                playSection(data.playUpcoming, title: "CURRENT", prefix: "Next:", emptyId: "sessions.play.empty", showEmpty: true)
                if !data.playPast.isEmpty {
                    playSection(data.playPast, title: "PAST", prefix: nil, emptyId: "sessions.play.past.empty", showEmpty: false)
                }
            }
        }
        .refreshable { await reload() }
    }

    private func load() async throws(APIError) -> SessionsData {
        let offeredUp = try await offeredOrEmpty("upcoming")
        let offeredPast = try await offeredOrEmpty("past")
        let upcoming: [MyBooking] = try await session.api.run(.bookingsMine, BookingsMineInput(scope: "upcoming"))
        let past: [MyBooking] = try await session.api.run(.bookingsMine, BookingsMineInput(scope: "past"))
        return SessionsData(offeredUp: offeredUp, offeredPast: offeredPast, playUpcoming: upcoming, playPast: past)
    }

    private func offeredOrEmpty(_ scope: String) async throws(APIError) -> [OfferedSession] {
        guard isProvider else { return [] }
        do {
            return try await session.api.run(.sessionsOffered, SessionsOfferedInput(scope: scope))
        } catch where error.code == "not_found" || error.code == "forbidden" {
            return []
        }
    }

    @ViewBuilder
    private func offerSection(_ rows: [OfferedSession], title: String, past: Bool = false, emptyId: String, showEmpty: Bool) -> some View {
        Section {
            if rows.isEmpty {
                if showEmpty {
                    Text("You don't offer any sessions here yet.").epText(.secondary).epRow()
                        .accessibilityIdentifier(emptyId)
                }
            }
            ForEach(Array(rows.enumerated()), id: \.element.id) { index, row in offerRow(row, past: past, soonest: !past && index == 0).epRow().listRowSeparator(.hidden).overlay(alignment: .bottomLeading) { EPHairline().padding(.leading, 1).padding(.trailing, 2).allowsHitTesting(false) } }
        } header: { sectionHeader(title) }
    }

    @ViewBuilder
    private func playSection(_ items: [MyBooking], title: String, prefix: String?, emptyId: String, showEmpty: Bool) -> some View {
        Section {
            if items.isEmpty {
                if showEmpty {
                    Text("You haven't booked any sessions here yet.").epText(.secondary).epRow()
                        .accessibilityIdentifier(emptyId)
                }
            }
            ForEach(Array(items.enumerated()), id: \.element.id) { index, item in playRow(item, prefix: index == 0 ? prefix : nil).epRow().listRowSeparator(.hidden).overlay(alignment: .bottomLeading) { EPHairline().padding(.leading, 1).padding(.trailing, 2).allowsHitTesting(false) } }
        } header: { sectionHeader(title) }
    }

    @ViewBuilder
    private func pastSection(_ offers: [OfferedSession], playPast: [MyBooking]) -> some View {
        Section {
            ForEach(offers) { offerRow($0, past: true).epRow().listRowSeparator(.hidden).overlay(alignment: .bottomLeading) { EPHairline().padding(.leading, 1).padding(.trailing, 2).allowsHitTesting(false) } }
            ForEach(playPast) { playRow($0, prefix: nil).epRow().listRowSeparator(.hidden).overlay(alignment: .bottomLeading) { EPHairline().padding(.leading, 1).padding(.trailing, 2).allowsHitTesting(false) } }
        } header: { sectionHeader("PAST") }
    }

    @ViewBuilder
    private func toolsSection() -> some View {
        LessonsPacksHost()
    }

    private func sectionHeader(_ title: String) -> some View {
        SageCopy {
            Text(title).font(.footnote.weight(.bold)).tracking(0.5).textCase(.uppercase).foregroundStyle(SagePaint.secondaryText).padding(.leading, -9.5).accessibilityAddTraits(.isHeader)
        }.frame(maxWidth: .infinity, alignment: .leading).background(EP.white)
    }

    @ViewBuilder
    private func offerRow(_ row: OfferedSession, past: Bool, soonest: Bool = false) -> some View {
        NavigationLink(value: AppLink.manageSession(id: row.id)) {
            HStack(alignment: .top, spacing: 8) {
                Avatar(name: row.counterpart ?? row.title, photoUrl: nil, size: 32)
                    .accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 3) {
                    HStack {
                        Text(row.isOneToOne ? (row.counterpart ?? row.title) : row.title).fontWeight(.bold).epText(.primary)
                        Spacer()
                        if row.hasIncome {
                            Text("$").fontWeight(.bold).foregroundStyle(EP.green)
                                .accessibilityLabel("Earns income")
                        }
                    }
                    Text(SessionsRows.serviceLabel(kind: row.kind)).font(.subheadline).epText(.primary)
                    Text(rowDetail(row, past: past, soonest: soonest)).font(.subheadline).epText(.secondary)
                }
            }
            .padding(.vertical, 10)
        }
        .accessibilityIdentifier("sessions.offer.row")
    }

    private func rowDetail(_ row: OfferedSession, past: Bool, soonest: Bool = false) -> String {
        let zone = TimeZone(identifier: row.timezone) ?? .current
        let prefix = past ? nil : (soonest ? "Next:" : nil)
        return SessionsRows.detailLine(start: row.startsAt, end: row.endsAt, timeZone: zone, prefix: prefix)
    }

    private func playRow(_ item: MyBooking, prefix: String?) -> some View {
        NavigationLink(value: AppLink.booking(id: item.booking.id, token: nil)) {
            HStack(alignment: .top, spacing: 8) {
                Avatar(name: item.session.providerName, photoUrl: nil, size: 32)
                    .accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 3) {
                    HStack {
                        Text(item.session.title).fontWeight(.bold).epText(.primary)
                        if item.booking.status == "cancelled" || item.booking.status == "late_cancelled" {
                            Text("Cancelled").font(.footnote.weight(.bold)).foregroundStyle(EP.red).fixedSize(horizontal: true, vertical: false)
                        }
                        Spacer()
                    }
                    Text(playSubtitle(item)).font(.subheadline).epText(.primary)
                    Text(playDetail(item, prefix: prefix)).font(.subheadline).epText(.secondary)
                }
            }
            .padding(.vertical, 10)
        }
        .accessibilityIdentifier("sessions.play.row")
    }

    private func playSubtitle(_ item: MyBooking) -> String {
        let name = item.session.providerName
        guard let pid = item.booking.playerId, let mine = session.account?.playerId, pid != mine else { return name }
        let first = item.booking.playerName.split(separator: " ").first.map(String.init) ?? ""
        return first.isEmpty ? name : "\(name) · \(first)"
    }

    private func playDetail(_ item: MyBooking, prefix: String?) -> String {
        let zone = TimeZone(identifier: item.session.timezone) ?? .current
        return SessionsRows.detailLine(start: item.session.startsAt, end: item.session.endsAt, timeZone: zone, prefix: prefix)
    }
}

private struct ScopeChips: View {
    @Binding var selection: SessionsScope
    var body: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 8) {
                ForEach(SessionsScope.allCases, id: \.self) { scope in
                    EPChip(title: scope.label, selected: scope == selection) { selection = scope }
                        .accessibilityIdentifier("sessions.scope.\(scope.rawValue)")
                }
            }
        }
        .listRowInsets(EdgeInsets(top: 4, leading: 16, bottom: 4, trailing: 16))
    }
}
