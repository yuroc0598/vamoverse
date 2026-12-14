import SwiftUI
import VamoKit

struct AgendaChipBar: View {
    let scope: CalendarAgendaScope
    @Binding var choice: CalendarChipChoice
    var minHeight: CGFloat = 31

    var typeFilter: Binding<CalendarTypeFilter>? = nil

    var body: some View {
        if scope.chips.count > 1 || typeFilter != nil {
            let selected = choice.selected(in: scope)
            if typeFilter != nil {
                // Build-72 item 5: one scrollable row — the type chip trails the person chips, never a second row.
                ScrollView(.horizontal, showsIndicators: false) {
                    AgendaFlow {
                        chipButtons(selected: selected)
                        if let typeFilter {
                            CalendarTypeChip(filter: typeFilter, minHeight: minHeight)
                        }
                    }
                }
                .accessibilityElement(children: .contain)
                .accessibilityIdentifier("calendar.chips")
            } else {
                AgendaFlow {
                    chipButtons(selected: selected)
                }
                .accessibilityElement(children: .contain)
                .accessibilityIdentifier("calendar.chips")
            }
        }
    }

    @ViewBuilder
    private func chipButtons(selected: String) -> some View {
        ForEach(scope.chips, id: \.key) { chip in
            Button { choice.pick(chip.key, in: scope) } label: { chipLabel(chip).agendaChipLook(selected: selected == chip.key, minHeight: minHeight) }
                .accessibilityLabel(chip.label)
                .buttonStyle(.plain)
                .accessibilityAddTraits(selected == chip.key ? .isSelected : [])
                .accessibilityIdentifier("calendar.chip.\(chip.key)")
        }
    }
}

/// Build-72 item 5: trailing type-filter chip (confirmationDialog menu per the AFTER frame).
struct CalendarTypeChip: View {
    @Binding var filter: CalendarTypeFilter
    var minHeight: CGFloat = 31
    @State private var open = false

    var body: some View {
        Button { open = true } label: {
            HStack(spacing: 4) {
                if filter == .all {
                    Text(filter.short)
                    Text("▾").font(.caption2)
                } else {
                    Text(filter.short)
                }
            }
            .agendaChipLook(selected: filter != .all, minHeight: minHeight)
            .lineLimit(1)
            .fixedSize(horizontal: true, vertical: false)
            .layoutPriority(1)
        }
        .buttonStyle(.plain)
        // 44pt hit with the 31pt visual AND rail: the clear background extends touch + AX
        // past the painted chip from BEHIND, so nothing sits above the pill.
        .background {
            Color.clear
                .frame(minWidth: 44, minHeight: 44)
                .contentShape(Rectangle())
                .accessibilityHidden(true)
        }
        .accessibilityLabel("Show: \(filter.label)")
        .accessibilityIdentifier("calendar.typeFilter")
        .confirmationDialog("Filter by type", isPresented: $open, titleVisibility: .visible) {
            ForEach(CalendarTypeFilter.allCases, id: \.self) { option in
                Button(option.label) { filter = option }
            }
            Button("Cancel", role: .cancel) {}
        }
    }
}

extension AgendaChipBar {
    @ViewBuilder fileprivate func chipLabel(_ chip: CalendarChip) -> some View {
        if chip.key.hasPrefix("kid") {
            HStack(spacing: 6) {
                Avatar(name: chip.label, photoUrl: chip.photoUrl, size: 20)
                Text(chip.label)
            }
        } else {
            Text(chip.label)
        }
    }
}

struct AgendaPayTag: View {
    let pay: CalendarTag

    var body: some View {
        Text(pay.label).agendaPayTagLook(notPaid: pay.key == "not_paid")
    }
}

struct AgendaRow: View {
    let item: CalendarListItem
    let zone: String
    let notes: [String]
    @Environment(CapabilitiesStore.self) private var capabilities
    @Environment(\.colorScheme) private var scheme
    @Environment(\.epActive) private var epActive
    @Environment(Navigator.self) private var navigator
    @Environment(SessionStore.self) private var session

    private var light: Bool { scheme == .light }

    private var subColor: Color { epActive ? EP.readable : AgendaLook.sub(light) }

    private var clashColor: Color { epActive ? EP.ink : AgendaLook.clash(light) }

    private var sub: String {
        [item.place, item.who].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " · ")
    }

    // E3: camp-day rows (eventId present) open the event-details page when the
    // capability is on; Attendance stays for flag OFF and from within the page.
    // The route carries the day id (camp days have no ses_ row; the loader
    // resolves roster/thread/price from the event id, ses_ only via view echo).
    private var effectiveRoute: AppLink? {
        if session.account?.isProvider == true, capabilities.enabled(.eventDetails), item.link.eventId != nil,
           let id = item.link.dayId ?? item.link.sessionId {
            return .manageSession(id: id)
        }
        return item.route
    }

    var body: some View {
        if let route = effectiveRoute {
            Button { navigator.open(route, isProvider: session.account?.isProvider ?? false) } label: { content }
                .buttonStyle(.plain)
                .accessibilityIdentifier("calendar.agenda.row.\(item.id)")
        } else {
            content.accessibilityIdentifier("calendar.agenda.row.\(item.id)")
        }
    }

    @ViewBuilder private var content: some View {
        if epActive { epContent } else { legacyContent }
    }

    private var shortTagSet: Set<String> { ["Paid", "Prepaid", "Invited", "Not paid", "Cancelled"] }

    private var rightPay: CalendarTag? {
        guard let pay = item.pay, shortTagSet.contains(pay.label) else { return nil }
        return pay
    }

    private var rightStatus: CalendarTag? {
        guard let status = item.status, shortTagSet.contains(status.label) else { return nil }
        return status
    }

    private var longPay: CalendarTag? {
        guard let pay = item.pay, !shortTagSet.contains(pay.label) else { return nil }
        return pay
    }

    private var longStatus: CalendarTag? {
        guard let status = item.status, !shortTagSet.contains(status.label) else { return nil }
        return status
    }

    private var hasRightContent: Bool { rightPay != nil || rightStatus != nil }

    private var epContent: some View {
        HStack(alignment: .top, spacing: AgendaLook.epColumnGap) {
            VStack(alignment: .leading, spacing: 0) {
                Text(CalendarAgenda.clock(item.startsAt, zone: zone)).font(.footnote.weight(.bold)).lineLimit(1).fixedSize(horizontal: true, vertical: false)
                Text(CalendarAgenda.clock(item.endsAt, zone: zone)).font(.footnote).foregroundStyle(EP.readable).lineLimit(1).fixedSize(horizontal: true, vertical: false)
            }
            .monospacedDigit()
            .frame(minWidth: AgendaLook.epTimeColumn, alignment: .leading)
            Image(systemName: KindStyle(item.kind).icon)
                .font(.footnote.weight(.semibold))
                .foregroundStyle(EP.green)
                .frame(width: AgendaLook.epIconColumn, height: AgendaLook.epIconColumn)
                .background(EP.tintMint, in: Circle())
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 0) {
                Text(item.title).font(.footnote.weight(.bold)).strikethrough(item.isCancelled).lineLimit(1).truncationMode(.tail)
                if !sub.isEmpty { Text(sub).font(.footnote).foregroundStyle(EP.readable).lineLimit(1).truncationMode(.tail) }
                if let pay = longPay { Text(pay.label).font(.footnote).foregroundStyle(EP.readable).lineLimit(2).truncationMode(.tail).accessibilityIdentifier("calendar.agenda.paylong.\(item.id)") }
                if let status = longStatus { Text(status.label).font(.footnote).foregroundStyle(item.isCancelled ? EP.red : EP.readable).lineLimit(2).truncationMode(.tail) }
                if let waiting = item.waitingTag { Text(waiting).font(.footnote).foregroundStyle(EP.readable).lineLimit(1).truncationMode(.tail).accessibilityIdentifier("calendar.agenda.waiting.\(item.id)") }
                if let zoneNote = item.zoneNote { Text(zoneNote).font(.footnote).foregroundStyle(EP.readable).lineLimit(1).truncationMode(.tail) }
                if let clash = item.clash { Text(clash).font(.footnote.weight(.bold)).foregroundStyle(EP.ink).lineLimit(1).truncationMode(.tail) }
                ForEach(notes, id: \.self) { note in Text(note).font(.footnote.weight(.medium)) }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            if hasRightContent {
                VStack(alignment: .trailing, spacing: 0) {
                    if let pay = rightPay { Text(pay.label).font(.footnote.weight(.bold)).foregroundStyle(EP.readable).fixedSize(horizontal: true, vertical: false) }
                    if let status = rightStatus { Text(status.label).font(.footnote.weight(.bold)).foregroundStyle(item.isCancelled ? EP.red : EP.readable).fixedSize(horizontal: true, vertical: false) }
                }
                .multilineTextAlignment(.trailing)
                .fixedSize(horizontal: true, vertical: false)
            }
        }
        .agendaRowSurface(slot: CalendarAgenda.slot(item.whose.color), dashed: CalendarAgenda.isDashed(item), cancelled: item.isCancelled, bar: KindStyle.typeColor(item.kind))
        .accessibilityElement(children: .combine)
    }

    private var legacyContent: some View {
        HStack(alignment: .top, spacing: 10) {
            VStack(alignment: .leading, spacing: 0) {
                Text(CalendarAgenda.clock(item.startsAt, zone: zone)).font(.footnote.weight(.bold)).lineLimit(1).fixedSize(horizontal: true, vertical: false)
                Text(CalendarAgenda.clock(item.endsAt, zone: zone)).font(.caption).lineLimit(1).fixedSize(horizontal: true, vertical: false)
            }
            .monospacedDigit()
            .frame(minWidth: AgendaLook.timeColumn, alignment: .leading)
            VStack(alignment: .leading, spacing: 2) {
                HStack(alignment: .top, spacing: 6) {
                    Text(item.title).font(.subheadline.weight(epActive ? .bold : .semibold)).strikethrough(item.isCancelled).lineLimit(1).truncationMode(.tail).frame(maxWidth: .infinity, alignment: .leading)
                    if let pay = item.pay { AgendaPayTag(pay: pay) }
                }
                if !sub.isEmpty { Text(sub).font(.caption).foregroundStyle(subColor).lineLimit(1).truncationMode(.tail) }
                if let zoneNote = item.zoneNote { Text(zoneNote).font(.caption).foregroundStyle(subColor) }
                if let status = item.status, epActive || !item.isCancelled { Text(status.label).font(.caption.weight(.medium)) }
                if let clash = item.clash { Text(clash).font(.caption.weight(epActive ? .bold : .semibold)).foregroundStyle(clashColor) }
                ForEach(notes, id: \.self) { note in Text(note).font(.caption.weight(.medium)) }
            }
        }
        .agendaRowSurface(slot: CalendarAgenda.slot(item.whose.color), dashed: CalendarAgenda.isDashed(item), cancelled: item.isCancelled, bar: KindStyle.typeColor(item.kind))
        .accessibilityElement(children: .combine)
    }
}

struct AgendaEmpty: View {
    let empty: CalendarListEmpty
    @Environment(\.epActive) private var epActive
    @Environment(Navigator.self) private var navigator
    @Environment(SessionStore.self) private var session

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(empty.text).font(.headline)
            let link = AppLink.parse(empty.action.path)
            if case .web = link {
                EmptyView()
            } else {
                let open = { navigator.open(link, isProvider: session.account?.isProvider ?? false) }
                if epActive {
                    Button(action: open) { Text(empty.action.label) }
                        .buttonStyle(EPButtonStyle(role: .primary, fillsWidth: false))
                } else {
                    Button(action: open) { Text(empty.action.label).frame(minHeight: AgendaLook.target) }
                        .buttonStyle(.borderedProminent)
                }
            }
        }
        .padding(.vertical, 6)
        .accessibilityIdentifier("calendar.agenda.empty")
    }
}

struct AgendaSections: View {
    let scope: CalendarAgendaScope
    let selected: String
    let zone: String
    let notes: [String: [String]]
    var rowBottomPad: CGFloat = 0
    var typeFilter: CalendarTypeFilter = .all
    @Environment(\.colorScheme) private var scheme
    @Environment(\.epActive) private var epActive

    var body: some View {
        if let empty = scope.empty {
            AgendaEmpty(empty: empty).listRowSeparator(.hidden)
        } else {
            let days = CalendarAgenda.agenda(scope.visibleItems(selected, matching: typeFilter), today: scope.today)
            ForEach(Array(days.enumerated()), id: \.element.id) { index, day in
                Section {
                    if day.emptyToday {
                        Text(CalendarAgenda.nothingToday).font(.subheadline).foregroundStyle(epActive ? EP.ink : AgendaLook.sub(scheme == .light)).listRowSeparator(.hidden)
                    } else {
                        ForEach(day.items) { item in
                            AgendaRow(item: item, zone: zone, notes: notes[item.id] ?? [])
                                .listRowInsets(EdgeInsets(top: epActive ? 0 : 4, leading: 16, bottom: epActive ? rowBottomPad : 4, trailing: 16))
                                .listRowSeparator(.hidden)
                                .listRowBackground(Color.clear)
                        }
                    }
                } header: { SageCopy {
                    if epActive {
                        Text(day.title).font(.footnote.weight(.bold)).foregroundStyle(EP.ink).textCase(nil).accessibilityAddTraits(.isHeader)
                            .frame(maxWidth: .infinity, alignment: .leading).padding(.top, 0).padding(.bottom, index == 0 ? -8 : 0).background(EP.white)
                    } else {
                        Text(day.title).font(.subheadline.weight(.semibold)).textCase(nil).accessibilityAddTraits(.isHeader)
                    }
                } }
                .id("agenda.section.\(index)")
            }
        }
    }
}

struct AgendaMonthView: View {
    let model: CalendarMonthModel
    let today: String
    let anchor: String
    let onMove: (String) -> Void
    let onDate: (String) -> Void
    var onToday: (() -> Void)? = nil
    var part = Part.all
    @Environment(\.colorScheme) private var scheme
    @Environment(\.epActive) private var epActive

    enum Part { case all, header, grid }

    private var light: Bool { scheme == .light }
    private let columns = Array(repeating: GridItem(.flexible(), spacing: 2), count: 7)
    private let weekdays = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]

    private func dot(_ slot: Int) -> Color {
        guard epActive else { return AgendaLook.dotColor(slot, light: light) }
        return EP.sage
    }

    private func markDot(_ kind: String, slot: Int) -> Color {
        guard epActive else { return AgendaLook.dotColor(slot, light: light) }
        return KindStyle.typeColor(kind) ?? EP.sage
    }

    private func markKind(at index: Int, in cell: CalendarMonthCell) -> String {
        guard index < cell.markKinds.count else { return "" }
        return cell.markKinds[index]
    }
    private var cellHeight: CGFloat { epActive ? 52 : AgendaLook.target }

    var body: some View {
        VStack(spacing: 8) {
            if part != .grid { header }
            if part != .header { grid }
        }
        .padding(.horizontal, part == .header ? 0 : 16)
        .padding(.vertical, part == .all ? 8 : 0)
    }

    private var grid: some View {
        VStack(spacing: 8) {
            LazyVGrid(columns: columns, spacing: 2) {
                ForEach(weekdays, id: \.self) { day in
                    Text(day).font(epActive ? Font.caption2 : Font.caption.weight(.semibold)).foregroundStyle(epActive ? EP.readable : AgendaLook.sub(light)).frame(maxWidth: .infinity, minHeight: 24).accessibilityHidden(true)
                }
                ForEach(Array(model.weeks.joined().enumerated()), id: \.offset) { _, cell in
                    if let cell { dayCell(cell) } else { Color.clear.frame(minHeight: cellHeight).accessibilityHidden(true) }
                }
            }
            .accessibilityElement(children: .contain)
            .accessibilityLabel(model.title)
        }
        .padding(.top, part == .grid ? 8 : 0)
    }

    private var header: some View {
        let previous = CalendarAgenda.previousMonth(anchor)
        let next = CalendarAgenda.nextMonth(anchor)
        return HStack(spacing: 4) {
            if CalendarAgenda.inRange(previous, today: today) {
                Button { onMove(previous) } label: { Image(systemName: "chevron.left").frame(width: AgendaLook.target, height: AgendaLook.target).contentShape(Rectangle()) }
                    .accessibilityLabel("Earlier")
                    .accessibilityIdentifier("calendar.month.previous")
            } else {
                Image(systemName: "chevron.left").frame(width: AgendaLook.target, height: AgendaLook.target).opacity(0.3).accessibilityHidden(true)
            }
            Spacer(minLength: 0)
            Text(model.title).font(.headline).accessibilityAddTraits(.isHeader).accessibilityIdentifier("calendar.month.title")
            Spacer(minLength: 0)
            Button { if let onToday { onToday() } else { onMove(today) } } label: { Text("Today").font(.subheadline.weight(.semibold)).frame(minHeight: AgendaLook.target).padding(.horizontal, 8).contentShape(Rectangle()) }
                .accessibilityIdentifier("calendar.month.today")
            if CalendarAgenda.inRange(next, today: today) {
                Button { onMove(next) } label: { Image(systemName: "chevron.right").frame(width: AgendaLook.target, height: AgendaLook.target).contentShape(Rectangle()) }
                    .accessibilityLabel("Later")
                    .accessibilityIdentifier("calendar.month.next")
            } else {
                Image(systemName: "chevron.right").frame(width: AgendaLook.target, height: AgendaLook.target).opacity(0.3).accessibilityHidden(true)
            }
        }
        .tint(epActive ? nil : (light ? CalendarPalette.accent : nil))
    }

    private func dayCell(_ cell: CalendarMonthCell) -> some View {
        Button { onDate(cell.date) } label: {
            VStack(spacing: epActive ? 4 : 2) {
                Text("\(cell.day)").font(epActive ? Font.footnote.weight(cell.isToday ? .semibold : .regular) : Font.subheadline.weight(cell.isToday ? .bold : .regular))
                HStack(spacing: 2) {
                    ForEach(Array(cell.marks.enumerated()), id: \.offset) { index, slot in
                        Circle().fill(markDot(markKind(at: index, in: cell), slot: slot)).frame(width: AgendaLook.dot, height: AgendaLook.dot)                    }
                }
                .frame(height: AgendaLook.dot)
                .accessibilityHidden(true)
            }
            .foregroundStyle(epActive ? (cell.isToday ? EP.green : EP.ink) : (cell.isToday ? (light ? CalendarPalette.accent : Color.accentColor) : (light ? CalendarPalette.ink : Color.primary)))
            .padding(.vertical, epActive ? 4 : 0)
            .frame(maxWidth: .infinity, minHeight: cellHeight)
            .background(epActive ? (cell.isToday ? EP.tintMint : Color.clear) : (cell.isToday ? (light ? CalendarPalette.tint : Color.accentColor.opacity(0.15)) : Color.clear), in: RoundedRectangle(cornerRadius: 8))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(label(cell))
        .accessibilityIdentifier("calendar.month.cell.\(cell.date)")
    }

    private func label(_ cell: CalendarMonthCell) -> String {
        var parts = [CalendarAgenda.label(cell.date)]
        if cell.isToday { parts.append("today") }
        if cell.itemCount > 0 { parts.append(cell.itemCount == 1 ? "1 item" : "\(cell.itemCount) items") }
        return parts.joined(separator: ", ")
    }
}

struct CalendarViewSwitch: View {
    @Binding var selection: CalendarViewTab
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        HStack(spacing: 0) {
            ForEach(CalendarViewTab.allCases, id: \.self) { tab in
                Button { selection = tab } label: { Text(tab.label).agendaTabLook(selected: selection == tab) }
                    .buttonStyle(.plain)
                    .accessibilityAddTraits(selection == tab ? .isSelected : [])
                    .accessibilityIdentifier("calendar.view.\(tab.rawValue)")
            }
        }
        .background(.bar)
        .overlay(alignment: .bottom) {
            Rectangle().fill(scheme == .light ? CalendarPalette.line : Color(.separator)).frame(height: 1).accessibilityHidden(true)
        }
        .accessibilityElement(children: .contain)
        .accessibilityLabel("View")
        .accessibilityIdentifier("calendar.view")
    }
}

struct CoachAgendaHost: View {
    enum Mode: Equatable { case list, month }

    let mode: Mode
    @Binding var choice: CalendarChipChoice
    @Binding var monthDate: String?
    let onDate: (String) -> Void
    var scrollToken: Int = 0
    var onToday: (() -> Void)? = nil
    var typeFilter: Binding<CalendarTypeFilter> = .constant(.all)

    @Environment(SessionStore.self) private var session
    @Environment(\.scenePhase) private var scenePhase
    @State private var read = ScopedRead<Snapshot>()
    @State private var loadError: APIError?

    struct Snapshot: Sendable {
        let mode: Mode
        let month: String
        let zone: String
        let result: CalendarListResult
    }

    private struct LoadKey: Equatable {
        let viewer: String?
        let mode: Mode
        let month: String?
        let version: Int
    }

    private var loadKey: LoadKey {
        LoadKey(viewer: checkoutScope(session), mode: mode, month: mode == .month ? monthDate : nil, version: session.dataVersion)
    }

    private func matches(_ snapshot: Snapshot) -> Bool {
        snapshot.mode == mode && (mode == .list || monthDate == nil || snapshot.month == monthDate)
    }

    var body: some View {
        let viewer = checkoutScope(session)
        Group {
            if let snapshot = read.visible(for: viewer), matches(snapshot) {
                content(snapshot, viewer: viewer ?? "")
            } else if let loadError {
                EPSheet {
                    VStack(spacing: 8) {
                        Text(loadError.message).font(.subheadline).multilineTextAlignment(.center)
                        Button("Try again") { Task { await load(loadKey) } }.buttonStyle(EPButtonStyle(role: .primary, fillsWidth: false))
                    }
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                    .padding()
                }
                .accessibilityIdentifier("calendar.agenda.error")
            } else {
                EPSheet { ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity).accessibilityLabel("Loading").accessibilityIdentifier("calendar.agenda.loading") }
            }
        }
        .task(id: loadKey) { await load(loadKey) }
        .onChange(of: scenePhase) { _, phase in if phase == .active { Task { await load(loadKey) } } }
    }

    @ViewBuilder private func content(_ snapshot: Snapshot, viewer: String) -> some View {
        let scope = CalendarAgendaScope(snapshot.result, viewer: viewer)
        let selected = choice.selected(in: scope)
        let month = CalendarAgenda.month(snapshot.month, today: scope.today, items: scope.visibleItems(selected), zone: snapshot.zone)
        switch mode {
        case .list:
            VStack(spacing: 0) {
                if scope.chips.count > 1 {
                    EPGreenRegion(content: { AgendaChipBar(scope: scope, choice: $choice, typeFilter: typeFilter) }, bottomPadding: 12)
                        .padding(.top, EmeraldPearl.Geometry.controlsGap)
                        .overlay(alignment: .bottom) {
                            Rectangle()
                                .fill(EP.hairline)
                                .frame(height: 1)
                                .accessibilityHidden(true)
                        }
                }
                EPSheet {
                    ScrollViewReader { proxy in
                        List {
                            AgendaSections(scope: scope, selected: selected, zone: snapshot.zone, notes: [:], rowBottomPad: 15, typeFilter: typeFilter.wrappedValue)
                        }
                        .listStyle(.plain)
                        .padding(.top, -16)
                        .refreshable { await load(loadKey) }
                        .onChange(of: scrollToken) { _, _ in
                            if !scope.visibleItems(selected).isEmpty {
                                proxy.scrollTo("agenda.section.0", anchor: .top)
                            }
                        }
                    }
                }
            }
        case .month:
            VStack(spacing: 0) {
                EPGreenRegion(content: {
                    VStack(alignment: .leading, spacing: 8) {
                        AgendaChipBar(scope: scope, choice: $choice)
                        AgendaMonthView(model: month, today: scope.today, anchor: snapshot.month, onMove: { monthDate = $0 }, onDate: onDate, onToday: onToday, part: .header)
                    }
                }, bottomPadding: 10)
                .padding(.top, EmeraldPearl.Geometry.controlsGap)
                .overlay(alignment: .bottom) {
                    Rectangle()
                        .fill(EP.hairline)
                        .frame(height: 1)
                        .accessibilityHidden(true)
                }
                EPSheet {
                    ScrollView {
                        AgendaMonthView(model: month, today: scope.today, anchor: snapshot.month, onMove: { monthDate = $0 }, onDate: onDate, onToday: onToday, part: .grid)
                    }
                    .refreshable { await load(loadKey) }
                }
            }
        }
    }

    private func load(_ key: LoadKey) async {
        let ticket = read.begin(for: key.viewer)
        loadError = nil
        do throws(APIError) {
            let day = CalendarDates.phoneToday
            let proof = try await session.api.run(.calendarDays, DateRangeInput(from: day, to: day))
            let anchor = key.month ?? proof.today
            let input: CalendarListInput?
            switch key.mode {
            case .list: input = CalendarAgenda.agendaInput(today: proof.today, zone: proof.timezone)
            case .month: input = CalendarAgenda.monthInput(date: anchor, zone: proof.timezone)
            }
            guard let input else { throw APIError(code: "client", message: "Can’t read this calendar’s dates.", status: 0) }
            let result = try await session.api.run(.calendarList, input)
            read.finish(ticket, with: Snapshot(mode: key.mode, month: CalendarAgenda.monthStart(anchor), zone: proof.timezone, result: result), startedFor: key.viewer, current: checkoutScope(session))
        } catch {
            if Task.isCancelled { return }
            session.handle(error)
            if read.owns(ticket, startedFor: key.viewer, current: checkoutScope(session)) { loadError = error }
        }
    }
}
