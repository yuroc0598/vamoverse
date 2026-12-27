import SwiftUI
import VamoKit

struct SessionsData: Sendable {
    let offeredUp: [OfferedSession]
    let offeredPast: [OfferedSession]
    let playUpcoming: [MyBooking]
    let playPast: [MyBooking]
    let regUpcoming: [MyRegistration]
    let regPast: [MyRegistration]
    let offerMonths: [PastMonth]
    let playMonths: [PastMonth]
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
    @State private var pastYear: Int? = nil
    @State private var pastMonth: PastMonth? = nil
    @State private var meShare: MePage.Row.Share? = nil

    private static let pastMonths = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"]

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
                let hasPast = !data.offeredPast.isEmpty || !data.playPast.isEmpty || !data.regPast.isEmpty
                if !data.offeredUp.isEmpty {
                    offerSection(data.offeredUp, title: "I OFFER", emptyId: "sessions.offer.empty", showEmpty: false)
                }
                if !data.playUpcoming.isEmpty || !data.regUpcoming.isEmpty {
                    playSection(data.playUpcoming, title: "I PLAY", prefix: "Next:", regs: data.regUpcoming, emptyId: "sessions.play.empty", showEmpty: false)
                }
                if hasPast {
                    pastSection(data.offeredPast, playPast: data.playPast, regPast: data.regPast, months: unionMonths(data.offerMonths, data.playMonths))
                }
                if data.offeredUp.isEmpty && data.playUpcoming.isEmpty && data.regUpcoming.isEmpty && !hasPast {
                    Text("Nothing yet.").epText(.secondary).epRow()
                        .accessibilityIdentifier("sessions.empty")
                } else if !hasPast {
                    pastEmptyView()
                }
            } else if active == .offer {
                if isProvider || !data.offeredUp.isEmpty || !data.offeredPast.isEmpty {
                    offerSection(data.offeredUp, title: "CURRENT", emptyId: "sessions.offer.empty", showEmpty: data.offeredUp.isEmpty)
                    if isProvider { toolsSection() }
                    if !data.offeredPast.isEmpty {
                        offerSection(data.offeredPast, title: "PAST", past: true, emptyId: "sessions.offer.past.empty", showEmpty: false, months: data.offerMonths)
                    } else {
                        pastEmptyView()
                    }
                } else {
                    Text("You don't offer any sessions here yet.").epText(.secondary).epRow()
                        .accessibilityIdentifier("sessions.offer.empty")
                }
            } else {
                playSection(data.playUpcoming, title: "CURRENT", prefix: "Next:", regs: data.regUpcoming, emptyId: "sessions.play.empty", showEmpty: true)
                if !data.playPast.isEmpty || !data.regPast.isEmpty {
                    playSection(data.playPast, title: "PAST", prefix: nil, past: true, kids: pastKids(data.playPast, regs: data.regPast), regs: data.regPast, emptyId: "sessions.play.past.empty", showEmpty: false, months: data.playMonths)
                } else {
                    pastEmptyView()
                }
            }
        }
        .refreshable { await reload() }
        .onChange(of: pastMonth) { _, _ in Task { await reload() } }
    }

    private func load() async throws(APIError) -> SessionsData {
        let range = pastRange()
        let offeredUp = try await offeredOrEmpty("upcoming")
        let offeredPast = try await offeredPastOrEmpty(from: range?.0, to: range?.1)
        let upcoming: [MyBooking] = try await session.api.allPages(.listBookings, BookingsMineInput(scope: "upcoming"))
        let playPast = try await playPastOrEmpty(from: range?.0, to: range?.1)
        return SessionsData(offeredUp: offeredUp, offeredPast: offeredPast.items, playUpcoming: upcoming, playPast: playPast.items, regUpcoming: try await regsOrEmpty("upcoming"), regPast: try await regsOrEmpty("past", from: range?.0, to: range?.1), offerMonths: offeredPast.months, playMonths: playPast.months)
    }

    private func offeredPastOrEmpty(from: String?, to: String?) async throws(APIError) -> (items: [OfferedSession], months: [PastMonth]) {
        guard isProvider else { return ([], []) }
        do {
            return try await session.api.allPagesWithMonths(.listOfferedSessions, SessionsOfferedInput(scope: "past", from: from, to: to))
        } catch where error.code == "not_found" || error.code == "forbidden" {
            return ([], [])
        }
    }

    private func playPastOrEmpty(from: String?, to: String?) async throws(APIError) -> (items: [MyBooking], months: [PastMonth]) {
        do {
            return try await session.api.allPagesWithMonths(.listBookings, BookingsMineInput(scope: "past", from: from, to: to))
        } catch where error.code == "not_found" || error.code == "forbidden" {
            return ([], [])
        }
    }

    private func regsOrEmpty(_ scope: String, from: String? = nil, to: String? = nil) async throws(APIError) -> [MyRegistration] {
        do {
            let rows: [MyRegistration] = try await session.api.allPages(.listRegistrations, MineInput(scope: scope, from: from, to: to))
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
    private func offerSection(_ rows: [OfferedSession], title: String, past: Bool = false, emptyId: String, showEmpty: Bool, months: [PastMonth] = []) -> some View {
        Section {
            if past {
                pastFilterBar(kids: [], years: pastYears(offers: rows, plays: [], regs: []), months: months)
            }
            let shown = past ? filteredOfferPast(rows) : rows
            if shown.isEmpty {
                if showEmpty {
                    Text("You don't offer any sessions here yet.").epText(.secondary).epRow()
                        .accessibilityIdentifier(emptyId)
                }
            }
            ForEach(Array(shown.enumerated()), id: \.element.id) { index, row in
                if past {
                    if pastMonthKey(row.startsAt) != (index > 0 ? pastMonthKey(shown[index - 1].startsAt) : nil) {
                        pastMonthHeader(pastMonthKey(row.startsAt))
                    }
                    pastOfferRow(row).epRow().listRowSeparator(.hidden).overlay(alignment: .bottomLeading) { EPHairline().padding(.leading, 1).padding(.trailing, 2).allowsHitTesting(false) }
                } else {
                    offerRow(row, past: past, soonest: !past && index == 0).epRow().listRowSeparator(.hidden).overlay(alignment: .bottomLeading) { EPHairline().padding(.leading, 1).padding(.trailing, 2).allowsHitTesting(false) }
                }
            }
            if past && shown.isEmpty && (pastKid != nil || pastType != "all" || pastYear != nil) {
                Text("No past sessions match these filters.").epText(.secondary).epRow()
                    .accessibilityIdentifier("sessions.past.nomatch")
            }
        } header: { sectionHeader(title) }
    }

    @ViewBuilder
    private func playSection(_ items: [MyBooking], title: String, prefix: String?, past: Bool = false, kids: [PastKid] = [], regs: [MyRegistration] = [], emptyId: String, showEmpty: Bool, months: [PastMonth] = []) -> some View {
        Section {
            if past {
                pastFilterBar(kids: kids, years: pastYears(offers: [], plays: items, regs: regs), months: months)
                pastPlayPast(items: filteredPlayPast(items), regs: filteredRegPast(regs))
            } else {
                if items.isEmpty && regs.isEmpty {
                    if showEmpty {
                        Text("You haven't booked any sessions here yet.").epText(.secondary).epRow()
                            .accessibilityIdentifier(emptyId)
                    }
                }
                ForEach(Array(items.enumerated()), id: \.element.id) { index, item in
                    playRow(item, prefix: index == 0 ? prefix : nil).epRow().listRowSeparator(.hidden).overlay(alignment: .bottomLeading) { EPHairline().padding(.leading, 1).padding(.trailing, 2).allowsHitTesting(false) }
                }
                ForEach(regs) { reg in
                    regRow(reg).epRow().listRowSeparator(.hidden).overlay(alignment: .bottomLeading) { EPHairline().padding(.leading, 1).padding(.trailing, 2).allowsHitTesting(false) }
                }
            }
        } header: { sectionHeader(title) }
    }

    private func mergedPlays(_ items: [MyBooking]) -> [[MyBooking]] {
        var order: [String] = []
        var groups: [String: [MyBooking]] = [:]
        for item in items {
            let key = item.session.id
            if groups[key] == nil { order.append(key); groups[key] = [] }
            groups[key]?.append(item)
        }
        return order.compactMap { groups[$0] }
    }

    @ViewBuilder
    private func pastPlayPast(items: [MyBooking], regs: [MyRegistration]) -> some View {
        let merged = (mergedPlays(items).map { ($0[0].session.startsAt, $0 as [MyBooking]?, nil as MyRegistration?) } + regs.map { (regStart($0), nil as [MyBooking]?, $0 as MyRegistration?) }).sorted { $0.0 > $1.0 }
        ForEach(Array(merged.enumerated()), id: \.offset) { index, entry in
            if pastMonthKey(entry.0) != (index > 0 ? pastMonthKey(merged[index - 1].0) : nil) {
                pastMonthHeader(pastMonthKey(entry.0))
            }
            if let group = entry.1 {
                pastPlayGroupRow(group).epRow().listRowSeparator(.hidden).overlay(alignment: .bottomLeading) { EPHairline().padding(.leading, 1).padding(.trailing, 2).allowsHitTesting(false) }
            } else if let reg = entry.2 {
                pastRegRow(reg).epRow().listRowSeparator(.hidden).overlay(alignment: .bottomLeading) { EPHairline().padding(.leading, 1).padding(.trailing, 2).allowsHitTesting(false) }
            }
        }
        if merged.isEmpty && (pastKid != nil || pastType != "all" || pastYear != nil) {
            Text("No past sessions match these filters.").epText(.secondary).epRow()
                .accessibilityIdentifier("sessions.past.nomatch")
        }
    }

    @ViewBuilder
    private func pastEmptyView() -> some View {
        Section {
            Text("Your lessons and events will appear here after they end.").epText(.secondary).epRow()
                .accessibilityIdentifier("sessions.past.empty")
            if !isProvider {
                NavigationLink(value: AppLink.findStart(.coaches)) {
                    Text("Find coaches")
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(EP.green)
                        .frame(maxWidth: .infinity, minHeight: 44)
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("sessions.past.findCoaches")
            } else if let share = meShare, let url = URL(string: share.url) {
                ShareLink(item: url, message: Text(share.text)) {
                    Text("Share my profile")
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(EP.green)
                        .frame(maxWidth: .infinity, minHeight: 44)
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("sessions.past.share")
            }
        } header: { sectionHeader("PAST") }
        .task { if isProvider { await loadShare() } }
    }

    private func loadShare() async {
        guard meShare == nil else { return }
        guard let page: MePage = try? await session.api.run(.getMePage, NoInput()) else { return }
        meShare = MeLayout(page).share
    }

    @ViewBuilder
    private func pastSection(_ offers: [OfferedSession], playPast: [MyBooking], regPast: [MyRegistration] = [], months: [PastMonth] = []) -> some View {
        let kids = pastKids(playPast, regs: regPast)
        let pastOffers = filteredOfferPast(offers)
        let pastPlays = filteredPlayPast(playPast)
        let pastRegs = filteredRegPast(regPast)
        let merged = pastMerged(pastOffers, pastPlays, pastRegs)
        Section {
            pastFilterBar(kids: kids, years: pastYears(offers: offers, plays: playPast, regs: regPast), months: months)
            ForEach(Array(merged.enumerated()), id: \.element.offset) { index, entry in
                if pastMonthKey(pastEntryDate(entry)) != (index > 0 ? pastMonthKey(pastEntryDate(merged[index - 1])) : nil) {
                    pastMonthHeader(pastMonthKey(pastEntryDate(entry)))
                }
                if let offer = entry.offer {
                    pastOfferRow(offer).epRow().listRowSeparator(.hidden).overlay(alignment: .bottomLeading) { EPHairline().padding(.leading, 1).padding(.trailing, 2).allowsHitTesting(false) }
                } else if let group = entry.plays {
                    pastPlayGroupRow(group).epRow().listRowSeparator(.hidden).overlay(alignment: .bottomLeading) { EPHairline().padding(.leading, 1).padding(.trailing, 2).allowsHitTesting(false) }
                } else if let reg = entry.reg {
                    pastRegRow(reg).epRow().listRowSeparator(.hidden).overlay(alignment: .bottomLeading) { EPHairline().padding(.leading, 1).padding(.trailing, 2).allowsHitTesting(false) }
                }
            }
            if pastOffers.isEmpty && pastPlays.isEmpty && pastRegs.isEmpty && (pastKid != nil || pastType != "all" || pastYear != nil) {
                Text("No past sessions match these filters.").epText(.secondary).epRow()
                    .accessibilityIdentifier("sessions.past.nomatch")
            }
        } header: { sectionHeader("PAST") }
    }

    private func pastEntryDate(_ entry: PastEntry) -> Date {
        if let offer = entry.offer { return offer.startsAt }
        if let group = entry.plays, let first = group.first { return first.session.startsAt }
        if let reg = entry.reg { return regStart(reg) }
        return .distantPast
    }

    private struct PastEntry {
        let offset: Int
        let offer: OfferedSession?
        let plays: [MyBooking]?
        let reg: MyRegistration?
    }

    private func pastMerged(_ offers: [OfferedSession], _ plays: [MyBooking], _ regs: [MyRegistration]) -> [PastEntry] {
        let dated: [(Date, PastEntry)] = offers.map { ($0.startsAt, PastEntry(offset: 0, offer: $0, plays: nil, reg: nil)) }
            + mergedPlays(plays).map { ($0[0].session.startsAt, PastEntry(offset: 0, offer: nil, plays: $0, reg: nil)) }
            + regs.map { (regStart($0), PastEntry(offset: 0, offer: nil, plays: nil, reg: $0)) }
        return dated.sorted { $0.0 > $1.0 }.enumerated().map { n, pair in
            PastEntry(offset: n, offer: pair.1.offer, plays: pair.1.plays, reg: pair.1.reg)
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

    private func pastYearMatches(_ date: Date) -> Bool {
        guard let year = pastYear else { return true }
        return Calendar.current.component(.year, from: date) == year
    }

    private func pastYears(offers: [OfferedSession], plays: [MyBooking], regs: [MyRegistration]) -> [Int] {
        let dates = offers.map(\.startsAt) + plays.map(\.session.startsAt) + regs.map(regStart)
        return Array(Set(dates.map { Calendar.current.component(.year, from: $0) })).sorted(by: >)
    }

    private func pastMonthKey(_ date: Date) -> String {
        let parts = Calendar.current.dateComponents([.year, .month], from: date)
        return String(format: "%04d-%02d", parts.year ?? 0, parts.month ?? 0)
    }

    private func pastMonthTitle(_ key: String) -> String {
        let parts = key.split(separator: "-").compactMap { Int($0) }
        guard parts.count == 2, (1...12).contains(parts[1]) else { return key }
        return "\(Self.pastMonths[parts[1] - 1]) \(parts[0])"
    }

    private func pastMonthHeader(_ key: String) -> some View {
        Text(pastMonthTitle(key))
            .font(.footnote.weight(.semibold))
            .foregroundStyle(SagePaint.secondaryText)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.top, 8)
            .accessibilityAddTraits(.isHeader)
            .accessibilityIdentifier("sessions.past.month.\(key)")
    }

    private func pastRange() -> (String, String)? {
        guard let m = pastMonth else { return nil }
        let from = String(format: "%04d-%02d-01", m.year, m.month)
        let next = m.month == 12 ? "\(m.year + 1)-01-01" : String(format: "%04d-%02d-01", m.year, m.month + 1)
        guard let to = CivilDate.add(next, days: -1) else { return nil }
        return (from, to)
    }

    private static let civilDay: DateFormatter = {
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_US_POSIX")
        f.dateFormat = "yyyy-MM-dd"
        return f
    }()

    private func pastMonthMatches(_ date: Date, zone: String) -> Bool {
        guard let range = pastRange() else { return true }
        let f = Self.civilDay
        f.timeZone = TimeZone(identifier: zone) ?? .current
        let day = f.string(from: date)
        return day >= range.0 && day <= range.1
    }

    private static func pastMonthLabel(_ m: PastMonth) -> String {
        guard (1...12).contains(m.month) else { return "\(m.year)" }
        return "\(pastMonths[m.month - 1]) \(m.year)"
    }

    private func pastMonthButtonLabel(_ m: PastMonth) -> String {
        guard (1...12).contains(m.month) else { return "\(m.year)" }
        if pastYear != nil { return Self.pastMonths[m.month - 1] }
        return "\(Self.pastMonths[m.month - 1]) \(m.year)"
    }

    private func unionMonths(_ a: [PastMonth], _ b: [PastMonth]) -> [PastMonth] {
        var seen = Set<String>()
        var out: [PastMonth] = []
        for m in a + b {
            if seen.insert("\(m.year)-\(m.month)").inserted { out.append(m) }
        }
        return out.sorted { ($0.year, $0.month) > ($1.year, $1.month) }
    }

    private func filteredOfferPast(_ offers: [OfferedSession]) -> [OfferedSession] {
        offers.filter { $0.status != "cancelled" && pastTypeMatches($0.kind) && pastYearMatches($0.startsAt) }.sorted { $0.startsAt > $1.startsAt }
    }

    private func filteredPlayPast(_ items: [MyBooking]) -> [MyBooking] {
        items.filter { item in
            guard pastTypeMatches(item.session.kind) && pastYearMatches(item.session.startsAt) else { return false }
            guard item.booking.status != "cancelled" && item.booking.status != "late_cancelled" && !item.session.isCancelled else { return false }
            if let kid = pastKid { return (item.booking.playerId ?? item.booking.playerName) == kid }
            return true
        }.sorted { $0.session.startsAt > $1.session.startsAt }
    }

    private func filteredRegPast(_ regs: [MyRegistration]) -> [MyRegistration] {
        regs.filter { reg in
            guard pastTypeMatches(reg.event.kind) && pastYearMatches(regStart(reg)) else { return false }
            if let kid = pastKid { return (reg.registration.playerId ?? reg.registration.playerName) == kid }
            return true
        }.sorted { regStart($0) > regStart($1) }
    }

    private func pastDue(_ item: MyBooking) -> Bool {
        item.session.priceCents > 0 && !["paid", "paid_external", "credit"].contains(item.booking.paymentStatus)
    }

    @ViewBuilder
    private func pastFilterBar(kids: [PastKid], years: [Int], months: [PastMonth]) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            if kids.count > 1 {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 8) {
                        ForEach(kids, id: \.id) { kid in
                            Button { pastKid = pastKid == kid.id ? nil : kid.id } label: {
                                HStack(spacing: 6) {
                                    Avatar(name: kid.name, photoUrl: nil, size: 20)
                                    Text(kid.name)
                                }
                            }
                            .buttonStyle(.plain)
                            .modifier(EPChipLook(selected: pastKid == kid.id))
                            .accessibilityIdentifier("sessions.past.kid.\(kid.id)")
                        }
                    }
                }
            }
            HStack(spacing: 8) {
                pastTypeMenu
                pastYearMenu(years: years)
                pastMonthMenu(months: months)
            }
        }
        .listRowSeparator(.hidden)
    }

    private struct PastMenuLook: ViewModifier {
        let tint: String?

        func body(content: Content) -> some View {
            if let tint {
                content
                    .font(.subheadline.weight(.medium))
                    .foregroundStyle(PastSessionKind.ink(tint))
                    .padding(.horizontal, 12)
                    .frame(minHeight: EmeraldPearl.Geometry.sheetChipHeight)
                    .background(RoundedRectangle(cornerRadius: EmeraldPearl.Geometry.chipRadius, style: .continuous).fill(PastSessionKind.fill(tint)))
                    .contentShape(Rectangle())
            } else {
                content.modifier(EPChipLook(selected: false))
            }
        }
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
                HStack(spacing: 4) {
                    Text(pastType == "all" ? "All types" : PastSessionKind.short(pastType))
                    Image(systemName: "chevron.down").font(.caption.weight(.semibold))
                }
                .modifier(PastMenuLook(tint: pastType == "all" ? nil : pastType))
            }
            .accessibilityLabel(pastType == "all" ? "Show: All types" : "Show: \(PastSessionKind.label(pastType))")
            .accessibilityIdentifier("sessions.past.type")
        .listRowSeparator(.hidden)
    }

    private func pastYearMenu(years: [Int]) -> some View {
        Menu {
            Button("All years") { pastYear = nil }
            ForEach(years, id: \.self) { year in
                Button {
                    pastYear = year
                    if pastMonth?.year != year { pastMonth = nil }
                } label: {
                    HStack {
                        Text(String(year))
                        if pastYear == year {
                            Image(systemName: "checkmark")
                        }
                    }
                }
            }
        } label: {
            HStack(spacing: 4) {
                Text(pastYear.map(String.init) ?? "All years")
                Image(systemName: "chevron.down").font(.caption.weight(.semibold))
            }
            .modifier(EPChipLook(selected: false))
        }
        .accessibilityLabel(pastYear.map { "Year: \($0)" } ?? "Year: All years")
        .accessibilityIdentifier("sessions.past.year")
        .listRowSeparator(.hidden)
    }

    private func pastMonthMenu(months: [PastMonth]) -> some View {
        let scoped = months.filter { pastYear == nil || $0.year == pastYear }
        return Menu {
            Button("All months") { pastMonth = nil }
            ForEach(scoped, id: \.self) { m in
                Button {
                    pastMonth = m
                } label: {
                    HStack {
                        Text(pastMonthButtonLabel(m))
                        if pastMonth == m {
                            Image(systemName: "checkmark")
                        }
                    }
                }
            }
        } label: {
            HStack(spacing: 4) {
                Text(pastMonth.map(pastMonthButtonLabel) ?? "All months")
                Image(systemName: "chevron.down").font(.caption.weight(.semibold))
            }
            .modifier(EPChipLook(selected: false))
        }
        .accessibilityLabel(pastMonth.map { "Month: \(Self.pastMonthLabel($0))" } ?? "Month: All months")
        .accessibilityIdentifier("sessions.past.month")
        .listRowSeparator(.hidden)
    }

    private func pastKindIcon(kind: String) -> some View {
        Image(systemName: PastSessionKind.symbol(kind))
            .font(.footnote.weight(.semibold))
            .foregroundStyle(PastSessionKind.ink(kind))
            .frame(width: 34, height: 34)
            .background(PastSessionKind.fill(kind), in: Circle())
            .accessibilityHidden(true)
    }

    @ViewBuilder
    private func pastOfferRow(_ row: OfferedSession) -> some View {
        pastOfferDestination(row) {
            HStack(alignment: .top, spacing: 8) {
                pastKindIcon(kind: row.kind)
                VStack(alignment: .leading, spacing: 3) {
                    Text(row.isOneToOne ? (row.counterpart ?? row.title) : row.title).fontWeight(.bold).epText(.primary)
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
                pastKindIcon(kind: item.session.kind)
                VStack(alignment: .leading, spacing: 3) {
                    Text(item.session.title).fontWeight(.bold).epText(.primary)
                    Text(pastPlayLine(item)).font(.subheadline).epText(.secondary)
                }
                Spacer(minLength: 4)
                PastFlowMark(income: false, expense: item.session.priceCents > 0, pending: pastDue(item))
            }
            .padding(.vertical, 10)
        }
        .accessibilityIdentifier("sessions.play.row")
    }

    @ViewBuilder
    private func pastPlayGroupRow(_ group: [MyBooking]) -> some View {
        if group.count == 1, let item = group.first {
            pastPlayRow(item)
        } else if let first = group.first {
            NavigationLink(value: AppLink.booking(id: first.booking.id, token: nil)) {
                HStack(alignment: .top, spacing: 8) {
                    pastKindIcon(kind: first.session.kind)
                    VStack(alignment: .leading, spacing: 3) {
                        Text(first.session.title).fontWeight(.bold).epText(.primary)
                        Text(pastPlayGroupLine(group)).font(.subheadline).epText(.secondary)
                    }
                    Spacer(minLength: 4)
                    PastFlowMark(income: false, expense: group.contains { $0.session.priceCents > 0 }, pending: group.contains { pastDue($0) })
                }
                .padding(.vertical, 10)
            }
            .accessibilityIdentifier("sessions.play.row")
        }
    }

    private func pastPlayGroupLine(_ group: [MyBooking]) -> String {
        guard let first = group.first else { return "" }
        var bits: [String] = []
        let mine = session.account?.playerId
        let others = group.filter { $0.booking.playerId != nil && $0.booking.playerId != mine }
        if !others.isEmpty {
            bits.append(others.map { $0.booking.playerName.split(separator: " ").first.map(String.init) ?? $0.booking.playerName }.joined(separator: " and "))
        }
        bits.append(first.session.providerName)
        bits.append(playDetail(first, prefix: nil))
        return bits.joined(separator: " · ")
    }

    private func pastPlayLine(_ item: MyBooking) -> String {
        var bits: [String] = []
        if let pid = item.booking.playerId, let mine = session.account?.playerId, pid != mine {
            bits.append(item.booking.playerName.split(separator: " ").first.map(String.init) ?? item.booking.playerName)
        }
        bits.append(item.session.providerName)
        bits.append(playDetail(item, prefix: nil))
        return bits.joined(separator: " · ")
    }

    private func pastRegDue(_ reg: MyRegistration) -> Bool {
        reg.registration.priceCents > 0 && !["paid", "paid_external", "credit"].contains(reg.registration.paymentStatus)
    }

    @ViewBuilder
    private func pastRegRow(_ reg: MyRegistration) -> some View {
        NavigationLink(value: AppLink.registration(id: reg.registration.id, token: nil)) {
            HStack(alignment: .top, spacing: 8) {
                pastKindIcon(kind: reg.event.kind)
                VStack(alignment: .leading, spacing: 3) {
                    Text(reg.event.title).fontWeight(.bold).epText(.primary)
                    Text(pastRegLine(reg)).font(.subheadline).epText(.secondary)
                }
                Spacer(minLength: 4)
                PastFlowMark(income: false, expense: reg.registration.priceCents > 0, pending: pastRegDue(reg))
            }
            .padding(.vertical, 10)
        }
        .accessibilityIdentifier("sessions.reg.row")
    }

    private func pastRegLine(_ reg: MyRegistration) -> String {
        var bits: [String] = []
        if let pid = reg.registration.playerId, let mine = session.account?.playerId, pid != mine {
            bits.append(reg.registration.playerName.split(separator: " ").first.map(String.init) ?? reg.registration.playerName)
        }
        if let group = reg.groupLine, !group.isEmpty { bits.append(group) }
        bits.append(regDetail(reg))
        return bits.joined(separator: " · ")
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
