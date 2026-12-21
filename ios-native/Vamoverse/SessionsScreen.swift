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
    @State private var pastKid: String? = nil
    @State private var pastType = "all"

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
                        offerSection(filteredOfferPast(data.offeredPast), title: "PAST", past: true, emptyId: "sessions.offer.past.empty", showEmpty: false)
                    }
                } else {
                    Text("You don't offer any sessions here yet.").epText(.secondary).epRow()
                        .accessibilityIdentifier("sessions.offer.empty")
                }
            } else {
                playSection(data.playUpcoming, title: "CURRENT", prefix: "Next:", emptyId: "sessions.play.empty", showEmpty: true)
                if !data.playPast.isEmpty {
                    playSection(filteredPlayPast(data.playPast), title: "PAST", prefix: nil, past: true, kids: pastKids(data.playPast), emptyId: "sessions.play.past.empty", showEmpty: false)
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
            if past {
                pastTypeMenu
            }
            if rows.isEmpty {
                if showEmpty {
                    Text("You don't offer any sessions here yet.").epText(.secondary).epRow()
                        .accessibilityIdentifier(emptyId)
                }
            }
            ForEach(Array(rows.enumerated()), id: \.element.id) { index, row in
                if past {
                    pastOfferRow(row).epRow().listRowSeparator(.hidden).overlay(alignment: .bottomLeading) { EPHairline().padding(.leading, 1).padding(.trailing, 2).allowsHitTesting(false) }
                } else {
                    offerRow(row, past: past, soonest: !past && index == 0).epRow().listRowSeparator(.hidden).overlay(alignment: .bottomLeading) { EPHairline().padding(.leading, 1).padding(.trailing, 2).allowsHitTesting(false) }
                }
            }
        } header: { sectionHeader(title) }
    }

    @ViewBuilder
    private func playSection(_ items: [MyBooking], title: String, prefix: String?, past: Bool = false, kids: [PastKid] = [], emptyId: String, showEmpty: Bool) -> some View {
        Section {
            if past {
                pastFilterBar(kids: kids)
            }
            if items.isEmpty {
                if showEmpty {
                    Text("You haven't booked any sessions here yet.").epText(.secondary).epRow()
                        .accessibilityIdentifier(emptyId)
                }
            }
            ForEach(Array(items.enumerated()), id: \.element.id) { index, item in
                if past {
                    pastPlayRow(item).epRow().listRowSeparator(.hidden).overlay(alignment: .bottomLeading) { EPHairline().padding(.leading, 1).padding(.trailing, 2).allowsHitTesting(false) }
                } else {
                    playRow(item, prefix: index == 0 ? prefix : nil).epRow().listRowSeparator(.hidden).overlay(alignment: .bottomLeading) { EPHairline().padding(.leading, 1).padding(.trailing, 2).allowsHitTesting(false) }
                }
            }
        } header: { sectionHeader(title) }
    }

    @ViewBuilder
    private func pastSection(_ offers: [OfferedSession], playPast: [MyBooking]) -> some View {
        let kids = pastKids(playPast)
        let pastOffers = filteredOfferPast(offers)
        let pastPlays = filteredPlayPast(playPast)
        Section {
            pastFilterBar(kids: kids)
            ForEach(pastMerged(pastOffers, pastPlays), id: \.offset) { entry in
                if let offer = entry.offer {
                    pastOfferRow(offer).epRow().listRowSeparator(.hidden).overlay(alignment: .bottomLeading) { EPHairline().padding(.leading, 1).padding(.trailing, 2).allowsHitTesting(false) }
                } else if let play = entry.play {
                    pastPlayRow(play).epRow().listRowSeparator(.hidden).overlay(alignment: .bottomLeading) { EPHairline().padding(.leading, 1).padding(.trailing, 2).allowsHitTesting(false) }
                }
            }
            if pastOffers.isEmpty && pastPlays.isEmpty && (pastKid != nil || pastType != "all") {
                Text("No past sessions match these filters.").epText(.secondary).epRow()
                    .accessibilityIdentifier("sessions.past.nomatch")
            }
        } header: { sectionHeader("PAST") }
    }

    private struct PastEntry {
        let offset: Int
        let offer: OfferedSession?
        let play: MyBooking?
    }

    private func pastMerged(_ offers: [OfferedSession], _ plays: [MyBooking]) -> [PastEntry] {
        var out: [PastEntry] = []
        var i = 0, j = 0
        var n = 0
        while i < offers.count || j < plays.count {
            let takeOffer: Bool
            if i >= offers.count { takeOffer = false }
            else if j >= plays.count { takeOffer = true }
            else { takeOffer = offers[i].startsAt >= plays[j].session.startsAt }
            if takeOffer {
                out.append(PastEntry(offset: n, offer: offers[i], play: nil))
                i += 1
            } else {
                out.append(PastEntry(offset: n, offer: nil, play: plays[j]))
                j += 1
            }
            n += 1
        }
        return out
    }

    private struct PastKid: Hashable {
        let id: String
        let name: String
    }

    private func pastKids(_ items: [MyBooking]) -> [PastKid] {
        var seen: [String: String] = [:]
        for item in items {
            let pid = item.booking.playerId ?? item.booking.playerName
            if seen[pid] == nil { seen[pid] = item.booking.playerName }
        }
        return seen.map { PastKid(id: $0.key, name: $0.value) }.sorted { $0.name < $1.name }
    }

    private func pastTypeMatches(_ kind: String) -> Bool {
        pastType == "all" || PastSessionKind.key(kind) == pastType
    }

    private func filteredOfferPast(_ offers: [OfferedSession]) -> [OfferedSession] {
        offers.filter { $0.status != "cancelled" && pastTypeMatches($0.kind) }.sorted { $0.startsAt > $1.startsAt }
    }

    private func filteredPlayPast(_ items: [MyBooking]) -> [MyBooking] {
        items.filter { item in
            guard pastTypeMatches(item.session.kind) else { return false }
            guard item.booking.status != "cancelled" && item.booking.status != "late_cancelled" && !item.session.isCancelled else { return false }
            if let kid = pastKid { return (item.booking.playerId ?? item.booking.playerName) == kid }
            return true
        }.sorted { $0.session.startsAt > $1.session.startsAt }
    }

    private func pastDue(_ item: MyBooking) -> Bool {
        item.session.priceCents > 0 && !["paid", "paid_external", "credit"].contains(item.booking.paymentStatus)
    }

    @ViewBuilder
    private func pastFilterBar(kids: [PastKid]) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            if kids.count > 1 {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 8) {
                        ForEach(kids, id: \.id) { kid in
                            EPChip(title: kid.name, selected: pastKid == kid.id) { pastKid = pastKid == kid.id ? nil : kid.id }
                                .accessibilityIdentifier("sessions.past.kid.\(kid.id)")
                        }
                    }
                }
            }
            pastTypeMenu
        }
        .listRowSeparator(.hidden)
    }

    @ViewBuilder
    private var pastTypeMenu: some View {
        Menu {
                Button("All types") { pastType = "all" }
                ForEach(PastSessionKind.order, id: \.self) { key in
                    Button { pastType = key } label: {
                        HStack {
                            Circle().fill(PastSessionKind.ink(key)).frame(width: 8, height: 8)
                            Text(PastSessionKind.label(key))
                            if pastType == key {
                                Image(systemName: "checkmark")
                            }
                        }
                    }
                }
            } label: {
                Text(pastType == "all" ? "All types" : PastSessionKind.short(pastType))
                    .modifier(EPChipLook(selected: pastType != "all"))
            }
            .accessibilityIdentifier("sessions.past.type")
        .listRowSeparator(.hidden)
    }

    private func pastKindDot(kind: String) -> some View {
        Circle()
            .fill(PastSessionKind.ink(kind))
            .frame(width: 8, height: 8)
            .padding(.top, 6)
            .accessibilityHidden(true)
    }

    @ViewBuilder
    private func pastOfferRow(_ row: OfferedSession) -> some View {
        pastOfferDestination(row) {
            HStack(alignment: .top, spacing: 8) {
                pastKindDot(kind: row.kind)
                Avatar(name: row.counterpart ?? row.title, photoUrl: nil, size: 32)
                    .accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 3) {
                    Text(row.isOneToOne ? (row.counterpart ?? row.title) : row.title).fontWeight(.bold).epText(.primary)
                    Text(PastSessionKind.label(row.kind)).font(.subheadline).epText(.primary)
                    Text(SessionsRows.detailLine(start: row.startsAt, end: row.endsAt, timeZone: TimeZone(identifier: row.timezone) ?? .current)).font(.subheadline).epText(.secondary)
                }
                Spacer(minLength: 4)
                PastFlowMark(income: row.isOneToOne ? (row.bookingAmountCents ?? 0) > 0 : row.hasIncome, expense: false, pending: row.unsettled)
            }
            .padding(.vertical, 10)
        }
        .accessibilityIdentifier("sessions.offer.row")
    }

    private func pastOfferDestination<Content: View>(_ row: OfferedSession, label: () -> Content) -> some View {
        Group {
            if let eventId = row.eventId {
                NavigationLink(value: AppLink.event(id: eventId)) { label() }
            } else {
                NavigationLink(value: AppLink.manageSession(id: row.id)) { label() }
            }
        }
    }

    private func offerKindLabel(kind: String) -> String {
        kind == "camp" || kind == "tournament" ? PastSessionKind.label(kind) : SessionsRows.serviceLabel(kind: kind)
    }

    @ViewBuilder
    private func pastPlayRow(_ item: MyBooking) -> some View {
        NavigationLink(value: AppLink.booking(id: item.booking.id, token: nil)) {
            HStack(alignment: .top, spacing: 8) {
                pastKindDot(kind: item.session.kind)
                Avatar(name: item.session.providerName, photoUrl: nil, size: 32)
                    .accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 3) {
                    Text(item.session.title).fontWeight(.bold).epText(.primary)
                    Text(playSubtitle(item)).font(.subheadline).epText(.primary)
                    Text(playDetail(item, prefix: nil)).font(.subheadline).epText(.secondary)
                }
                Spacer(minLength: 4)
                PastFlowMark(income: false, expense: item.session.priceCents > 0, pending: pastDue(item))
            }
            .padding(.vertical, 10)
        }
        .accessibilityIdentifier("sessions.play.row")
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
        Group {
            if let eventId = row.eventId {
                NavigationLink(value: AppLink.event(id: eventId)) {
                    offerRowLabel(row, past: past, soonest: soonest)
                }
            } else {
                NavigationLink(value: AppLink.manageSession(id: row.id)) {
                    offerRowLabel(row, past: past, soonest: soonest)
                }
            }
        }
    }

    private func offerRowLabel(_ row: OfferedSession, past: Bool, soonest: Bool = false) -> some View {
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
                    Text(offerKindLabel(kind: row.kind)).font(.subheadline).epText(.primary)
                    Text(rowDetail(row, past: past, soonest: soonest)).font(.subheadline).epText(.secondary)
                }
            }
            .padding(.vertical, 10)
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
