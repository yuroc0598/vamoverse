import SwiftUI
import VamoKit

struct SessionsData: Sendable {
    let offeredUp: [OfferedSession]
    let offeredPast: [OfferedSession]
    let playUpcoming: [MyBooking]
    let playPast: [MyBooking]
    let regUpcoming: [MyRegistration]
    let regPast: [MyRegistration]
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
            if active == .all || (!showChips && data.offeredUp.isEmpty && data.playUpcoming.isEmpty && data.regUpcoming.isEmpty && data.offeredPast.isEmpty && data.playPast.isEmpty && data.regPast.isEmpty) {
                if !data.offeredUp.isEmpty {
                    offerSection(data.offeredUp, title: "I OFFER", emptyId: "sessions.offer.empty", showEmpty: false)
                }
                if !data.playUpcoming.isEmpty || !data.regUpcoming.isEmpty {
                    playSection(data.playUpcoming, title: "I PLAY", prefix: "Next:", regs: data.regUpcoming, emptyId: "sessions.play.empty", showEmpty: false)
                }
                if !data.offeredPast.isEmpty || !data.playPast.isEmpty || !data.regPast.isEmpty {
                    pastSection(data.offeredPast, playPast: data.playPast, regPast: data.regPast)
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
                playSection(data.playUpcoming, title: "CURRENT", prefix: "Next:", regs: data.regUpcoming, emptyId: "sessions.play.empty", showEmpty: true)
                if !data.playPast.isEmpty || !data.regPast.isEmpty {
                    playSection(filteredPlayPast(data.playPast), title: "PAST", prefix: nil, past: true, kids: pastKids(data.playPast, regs: data.regPast), regs: filteredRegPast(data.regPast), emptyId: "sessions.play.past.empty", showEmpty: false)
                }
            }
        }
        .refreshable { await reload() }
    }

    private func load() async throws(APIError) -> SessionsData {
        let offeredUp = try await offeredOrEmpty("upcoming")
        let offeredPast = try await offeredOrEmpty("past")
        let upcoming: [MyBooking] = try await session.api.allPages(.listBookings, BookingsMineInput(scope: "upcoming"))
        let past: [MyBooking] = try await session.api.allPages(.listBookings, BookingsMineInput(scope: "past"))
        return SessionsData(offeredUp: offeredUp, offeredPast: offeredPast, playUpcoming: upcoming, playPast: past, regUpcoming: try await regsOrEmpty("upcoming"), regPast: try await regsOrEmpty("past"))
    }

    private func regsOrEmpty(_ scope: String) async throws(APIError) -> [MyRegistration] {
        do {
            let rows: [MyRegistration] = try await session.api.allPages(.listRegistrations, MineInput(scope: scope))
            return rows
        } catch where error.code == "not_found" || error.code == "forbidden" {
            return []
        }
    }

    private func offeredOrEmpty(_ scope: String) async throws(APIError) -> [OfferedSession] {
        guard isProvider else { return [] }
        do {
            let rows: [OfferedSession] = try await session.api.allPages(.listOfferedSessions, SessionsOfferedInput(scope: scope))
            return rows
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
    private func playSection(_ items: [MyBooking], title: String, prefix: String?, past: Bool = false, kids: [PastKid] = [], regs: [MyRegistration] = [], emptyId: String, showEmpty: Bool) -> some View {
        Section {
            if past {
                pastFilterBar(kids: kids)
            }
            if items.isEmpty && regs.isEmpty {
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
            ForEach(regs) { reg in
                regRow(reg).epRow().listRowSeparator(.hidden).overlay(alignment: .bottomLeading) { EPHairline().padding(.leading, 1).padding(.trailing, 2).allowsHitTesting(false) }
            }
        } header: { sectionHeader(title) }
    }

    @ViewBuilder
    private func pastSection(_ offers: [OfferedSession], playPast: [MyBooking], regPast: [MyRegistration] = []) -> some View {
        let kids = pastKids(playPast, regs: regPast)
        let pastOffers = filteredOfferPast(offers)
        let pastPlays = filteredPlayPast(playPast)
        let pastRegs = filteredRegPast(regPast)
        Section {
            pastFilterBar(kids: kids)
            ForEach(pastMerged(pastOffers, pastPlays, pastRegs), id: \.offset) { entry in
                if let offer = entry.offer {
                    pastOfferRow(offer).epRow().listRowSeparator(.hidden).overlay(alignment: .bottomLeading) { EPHairline().padding(.leading, 1).padding(.trailing, 2).allowsHitTesting(false) }
                } else if let play = entry.play {
                    pastPlayRow(play).epRow().listRowSeparator(.hidden).overlay(alignment: .bottomLeading) { EPHairline().padding(.leading, 1).padding(.trailing, 2).allowsHitTesting(false) }
                } else if let reg = entry.reg {
                    regRow(reg).epRow().listRowSeparator(.hidden).overlay(alignment: .bottomLeading) { EPHairline().padding(.leading, 1).padding(.trailing, 2).allowsHitTesting(false) }
                }
            }
            if pastOffers.isEmpty && pastPlays.isEmpty && pastRegs.isEmpty && (pastKid != nil || pastType != "all") {
                Text("No past sessions match these filters.").epText(.secondary).epRow()
                    .accessibilityIdentifier("sessions.past.nomatch")
            }
        } header: { sectionHeader("PAST") }
    }

    private struct PastEntry {
        let offset: Int
        let offer: OfferedSession?
        let play: MyBooking?
        let reg: MyRegistration?
    }

    private func pastMerged(_ offers: [OfferedSession], _ plays: [MyBooking], _ regs: [MyRegistration]) -> [PastEntry] {
        let dated: [(Date, PastEntry)] = offers.map { ($0.startsAt, PastEntry(offset: 0, offer: $0, play: nil, reg: nil)) }
            + plays.map { ($0.session.startsAt, PastEntry(offset: 0, offer: nil, play: $0, reg: nil)) }
            + regs.map { (regStart($0), PastEntry(offset: 0, offer: nil, play: nil, reg: $0)) }
        return dated.sorted { $0.0 > $1.0 }.enumerated().map { n, pair in
            PastEntry(offset: n, offer: pair.1.offer, play: pair.1.play, reg: pair.1.reg)
        }
    }

    private struct PastKid: Hashable {
        let id: String
        let name: String
    }

    private func pastKids(_ items: [MyBooking], regs: [MyRegistration] = []) -> [PastKid] {
        var seen: [String: String] = [:]
        for item in items {
            let pid = item.booking.playerId ?? item.booking.playerName
            if seen[pid] == nil { seen[pid] = item.booking.playerName }
        }
        for reg in regs {
            let pid = reg.registration.playerId ?? reg.registration.playerName
            if seen[pid] == nil { seen[pid] = reg.registration.playerName }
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

    private func filteredRegPast(_ regs: [MyRegistration]) -> [MyRegistration] {
        regs.filter { reg in
            guard pastTypeMatches(reg.event.kind) else { return false }
            if let kid = pastKid { return (reg.registration.playerId ?? reg.registration.playerName) == kid }
            return true
        }.sorted { regStart($0) > regStart($1) }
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
                        if item.booking.status == "invited" {
                            Text("Pending").font(.footnote.weight(.bold)).foregroundStyle(EP.readable).fixedSize(horizontal: true, vertical: false)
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

    private func regRow(_ reg: MyRegistration) -> some View {
        NavigationLink(value: AppLink.registration(id: reg.registration.id, token: nil)) {
            HStack(alignment: .top, spacing: 8) {
                Avatar(name: reg.registration.playerName, photoUrl: reg.registration.photoUrl, size: 32)
                    .accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 3) {
                    Text(reg.event.title).fontWeight(.bold).epText(.primary)
                    Text(regSubtitle(reg)).font(.subheadline).epText(.primary)
                    Text(regDetail(reg)).font(.subheadline).epText(.secondary)
                }
            }
            .padding(.vertical, 10)
        }
        .accessibilityIdentifier("sessions.reg.row")
    }

    private func regSubtitle(_ reg: MyRegistration) -> String {
        var bits: [String] = []
        if let pid = reg.registration.playerId, let mine = session.account?.playerId, pid != mine {
            bits.append(reg.registration.playerName.split(separator: " ").first.map(String.init) ?? reg.registration.playerName)
        }
        if let group = reg.groupLine, !group.isEmpty { bits.append(group) }
        return bits.joined(separator: " · ")
    }

    private func regStart(_ reg: MyRegistration) -> Date {
        reg.days.sorted { $0.startsAt < $1.startsAt }.first?.startsAt ?? reg.event.firstStartsAt ?? .distantPast
    }

    private func regDetail(_ reg: MyRegistration) -> String {
        let zone = TimeZone(identifier: reg.event.timezone) ?? .current
        let day = reg.days.sorted { $0.startsAt < $1.startsAt }.first
        let when: String
        if let day {
            when = SessionsRows.detailLine(start: day.startsAt, end: day.endsAt, timeZone: zone, prefix: nil)
        } else if let first = reg.event.firstStartsAt {
            when = SessionsRows.detailLine(start: first, end: first, timeZone: zone, prefix: nil)
        } else {
            when = ""
        }
        if let status = reg.statusText, !status.isEmpty {
            return when.isEmpty ? status : "\(when) · \(status)"
        }
        return when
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
