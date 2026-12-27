import SwiftUI
import VamoKit

enum ReadOnlyPart {
    case all, header, sheet
}

enum ReadOnlyGrid {
    static let now = "calendar.readonly.now"
    static let gutter: CGFloat = 44
    static let weekGutter: CGFloat = 30
    static let weekHeader: CGFloat = 44
    static let weekHourHeight: CGFloat = 34
    static let collapseOffset: CGFloat = 132
}

struct ReadOnlyEntryCard: View {
    let entry: GridEntry
    let item: CalendarListItem?
    let zone: String
    let compact: Bool
    var clash = false
    @Environment(\.colorScheme) private var scheme
    @Environment(\.epActive) private var epActive
    @Environment(Navigator.self) private var navigator
    @Environment(SessionStore.self) private var session

    private var light: Bool { scheme == .light }
    private var slot: Int { CalendarAgenda.slot(item?.whose.color ?? 0) }
    private var dashed: Bool { item.map(CalendarAgenda.isDashed) ?? false }
    private var showsPending: Bool { item?.status?.key == "invited" }

    private var waiting: CalendarPendingMove? {
        guard let move = entry.pendingMove, move.hasTimeChange else { return nil }
        return move
    }

    private var waitingLine: String? {
        guard let move = waiting else { return nil }
        if compact { return PendingMoveCopy.whichWord(move.which) }
        let label = PendingMoveCopy.whichLabel(move.which)
        if let answer = PendingMoveCopy.answerWord(move) { return "\(label) · \(answer)" }
        return label
    }

    private var titleText: String {
        guard compact else { return entry.visibleLabel }
        return WeekLabel.short(title: entry.visibleLabel, who: item?.who ?? entry.who, kind: item?.kind ?? "", kindDetail: item?.kindDetail, teach: item?.whose.key == "teach")
    }

    var body: some View {
        if let route = item?.route {
            Button { navigator.open(route, isProvider: session.account?.isProvider ?? false) } label: { card }
                .buttonStyle(.plain)
                .accessibilityLabel(GridTimeText.spoken(of: entry, timeZoneId: zone) + (clash ? ", Clash" : "") + GridEntryView.waitingSpoken(entry.pendingMove))
                .accessibilityIdentifier("calendar.readonly.item.\(entry.sourceId)")
        } else {
            card
                .accessibilityElement(children: .ignore)
                .accessibilityLabel(GridTimeText.spoken(of: entry, timeZoneId: zone) + (clash ? ", Clash" : "") + GridEntryView.waitingSpoken(entry.pendingMove))
                .accessibilityIdentifier("calendar.readonly.item.\(entry.sourceId)")
        }
    }

    @ViewBuilder private var card: some View {
        if epActive { epCard } else { legacyCard }
    }

    private var epCard: some View {
        let shape = RoundedRectangle(cornerRadius: 6, style: .continuous)
        let fill: Color
        if entry.kind == .available {
            fill = EP.white
        } else if let kind = item?.kind, let mixed = KindStyle.typeFillMixed(kind) {
            fill = mixed
        } else {
            fill = EP.tintMint
        }
        return VStack(alignment: .leading, spacing: 1) {
            Text(titleText).font(compact ? .caption2.weight(.semibold) : .caption.weight(.semibold)).strikethrough(entry.cancelled).lineLimit(1)
            if let who = entry.who, !who.isEmpty {
                Text(who).font(.caption2).foregroundStyle(EP.readable).lineLimit(1)
            }
            if showsPending {
                Text("Pending").font(.caption2.weight(.bold)).foregroundStyle(EP.readable).lineLimit(1)
            }
            if !compact {
                Text(GridTimeText.shortRange(of: entry, timeZoneId: zone)).font(.caption2).foregroundStyle(EP.readable).lineLimit(1)
            }
            if clash, !compact, entry.heightMinutes >= 60 {
                Text("Clash · tap for details").font(.caption2.weight(.semibold)).foregroundStyle(EP.readable).lineLimit(1)
            }
            if let waiting = waitingLine, entry.heightMinutes >= (compact ? 45 : 60) {
                Text(waiting).font(.caption2.weight(.semibold)).foregroundStyle(EP.readable).lineLimit(1)
            }
        }
        .foregroundStyle(entry.cancelled ? EP.readable : EP.ink)
        .padding(.horizontal, compact ? 3 : 6).padding(.vertical, 3)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .background(fill, in: shape)
        .overlay {
            if entry.kind != .available {
                RoundedRectangle(cornerRadius: 2).fill(item.flatMap { KindStyle.typeColor($0.kind) } ?? EP.sage).frame(width: 3).frame(maxWidth: .infinity, alignment: .leading)
            }
        }
        .overlay {
            if clash, !compact {
                shape.strokeBorder(Color.secondary, lineWidth: 1.5)
            }
        }
        .overlay {
            if waiting != nil {
                shape.strokeBorder(EP.ink, style: StrokeStyle(lineWidth: 1.5, dash: AgendaLook.dash))
            }
        }
        .overlay {
            if dashed {
                shape.strokeBorder(entry.cancelled ? EP.readable : EP.ink, style: StrokeStyle(lineWidth: 1.5, dash: AgendaLook.dash))
            }
        }
        .overlay {
            if item?.clash != nil { shape.inset(by: 1).stroke(EP.readable, lineWidth: 2) }
        }
    }

    private var legacyCard: some View {
        let ink = AgendaLook.ink(slot, light: light)
        return VStack(alignment: .leading, spacing: 1) {
            Text(entry.visibleLabel).font(compact ? .caption2.weight(.semibold) : .caption.weight(.semibold)).strikethrough(entry.cancelled).lineLimit(1)
            if let who = entry.who, !who.isEmpty {
                Text(who).font(.caption2).foregroundStyle(AgendaLook.sub(light)).lineLimit(1)
            }
            if !compact {
                Text(GridTimeText.shortRange(of: entry, timeZoneId: zone)).font(.caption2).lineLimit(1)
            }
        }
        .foregroundStyle(ink)
        .padding(.horizontal, compact ? 3 : 6).padding(.vertical, 3)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .background(dashed ? (light ? CalendarPalette.surface : Color.clear) : AgendaLook.fill(slot, light: light), in: RoundedRectangle(cornerRadius: 6))
        .overlay {
            if dashed {
                RoundedRectangle(cornerRadius: 6).strokeBorder(ink, style: StrokeStyle(lineWidth: 1.5, dash: AgendaLook.dash))
            }
        }
        .overlay {
            if entry.kind != .available {
                RoundedRectangle(cornerRadius: 2).fill(item.flatMap { KindStyle.typeColor($0.kind) } ?? ink).frame(width: 3).frame(maxWidth: .infinity, alignment: .leading)
            }
        }
        .opacity(entry.cancelled ? 0.5 : 1)
    }
}

struct ReadOnlyDayGrid: View {
    let layout: DayGridLayout
    let items: [String: CalendarListItem]
    let zone: String
    @Environment(\.epActive) private var epActive

    var body: some View {
        let metrics = DayGridMetrics(layout: layout)
        let now = Business.now()
        let nowRow: Int? = (now >= layout.dayStart && now < layout.dayEnd)
            ? metrics.anchorRow(entries: layout.entries, now: now, isToday: true) : nil
        let labels = RepeatedHourLabels(identifier: zone)
        ZStack(alignment: .topLeading) {
            VStack(spacing: 0) {
                ForEach(Array(layout.rows.enumerated()), id: \.element.id) { index, row in
                    HStack(alignment: .top, spacing: 0) {
                        Text(labels?.label(row.label, at: row.start) ?? row.label)
                            .font(.caption2).foregroundStyle(GridInk.gutter(epActive))
                            .frame(width: ReadOnlyGrid.gutter, alignment: .trailing)
                            .padding(.trailing, 6)
                            .accessibilityHidden(true)
                        Rectangle().fill(GridInk.line(epActive)).frame(height: 1)
                    }
                    .frame(height: metrics.hourHeight, alignment: .top)
                    .id(nowRow == index ? ReadOnlyGrid.now : "cal-ro-row-\(index)")
                }
            }
            GeometryReader { geometry in
                let content = max(0, geometry.size.width - ReadOnlyGrid.gutter - 8)
                let clash = GridClash.clashingIds(in: layout.entries)
                ForEach(layout.entries) { entry in
                    let frame = metrics.frame(for: entry)
                    let columnWidth = content / CGFloat(max(1, entry.columnCount))
                    ReadOnlyEntryCard(entry: entry, item: items[entry.sourceId], zone: zone, compact: false, clash: clash.contains(entry.id))
                        .frame(width: max(0, columnWidth - 3), height: max(0, frame.height - 2), alignment: .topLeading)
                        .offset(x: ReadOnlyGrid.gutter + 4 + columnWidth * CGFloat(entry.column), y: frame.top + 1)
                }
            }
        }
        .frame(height: metrics.contentHeight)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("calendar.readonly.dayGrid")
    }
}

struct ReadOnlyDateNav: View {
    let title: String
    let previous: String?
    let next: String?
    let today: String
    let onMove: (String) -> Void
    let idPrefix: String
    @Environment(\.colorScheme) private var scheme
    @Environment(\.epActive) private var epActive

    private var light: Bool { scheme == .light }

    var body: some View {
        HStack(spacing: 4) {
            arrow("chevron.left", label: "Earlier", target: previous)
            Spacer(minLength: 0)
            Text(title).font(.headline).multilineTextAlignment(.center).accessibilityAddTraits(.isHeader).accessibilityIdentifier("\(idPrefix).title")
            Spacer(minLength: 0)
            arrow("chevron.right", label: "Later", target: next)
        }
        .tint(epActive ? nil : (light ? CalendarPalette.accent : nil))
    }

    @ViewBuilder private func arrow(_ symbol: String, label: String, target: String?) -> some View {
        if let target {
            Button { onMove(target) } label: { Image(systemName: symbol).frame(width: AgendaLook.target, height: AgendaLook.target).contentShape(Rectangle()) }
                .accessibilityLabel(label)
                .accessibilityIdentifier("\(idPrefix).\(label.lowercased())")
        } else {
            Button {} label: { Image(systemName: symbol).frame(width: AgendaLook.target, height: AgendaLook.target).contentShape(Rectangle()) }
                .buttonStyle(.plain)
                .disabled(true)
                .opacity(0.3)
                .accessibilityLabel("\(label), not available")
                .accessibilityIdentifier("\(idPrefix).\(label.lowercased())")
        }
    }
}

struct ReadOnlyDayView: View {
    let scope: CalendarAgendaScope
    let selected: String
    let zone: String
    let date: String
    let onDate: (String) -> Void
    var part = ReadOnlyPart.all
    var hideStrip = false
    @Environment(\.colorScheme) private var scheme
    @Environment(\.epActive) private var epActive

    private var light: Bool { scheme == .light }

    private func hop(_ days: Int) -> String? {
        guard let target = CivilDate.add(date, days: days), CalendarAgenda.inRange(target, today: scope.today) else { return nil }
        return target
    }

    var body: some View {
        let items = scope.visibleItems(selected)
        let dayItems = items.filter { $0.date == date && !$0.isCancelled }
        VStack(spacing: 8) {
            if part != .sheet {
                if !hideStrip {
                    CalendarWeekStrip(date: date, today: scope.today, hasMarks: { AgendaWeek.marks(on: $0, in: items) > 0 }, hop: { hop($0) }, onDate: onDate)
                }
                ReadOnlyDateNav(title: CalendarAgenda.title(date, today: scope.today), previous: hop(-1), next: hop(1), today: scope.today, onMove: onDate, idPrefix: "calendar.day")
            }
            if part != .header {
                if let empty = scope.empty {
                    AgendaEmpty(empty: empty)
                } else if dayItems.isEmpty {
                    if let layout = DayGridLayout.agenda(date: date, timeZoneId: zone, items: dayItems) {
                        ReadOnlyDayGrid(layout: layout, items: [:], zone: zone)
                    }
                    Text(CalendarReadOnlyCopy.nothingOnDay).font(.subheadline).foregroundStyle(epActive ? EP.readable : AgendaLook.sub(light)).frame(maxWidth: .infinity, alignment: .leading)
                        .accessibilityIdentifier("calendar.day.empty")
                } else if let layout = DayGridLayout.agenda(date: date, timeZoneId: zone, items: dayItems) {
                    ReadOnlyDayGrid(layout: layout, items: Dictionary(dayItems.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first }), zone: zone)
                } else {
                    VStack(spacing: 8) {
                        ForEach(dayItems) { item in AgendaRow(item: item, zone: zone, notes: []) }
                    }
                }
            }
        }
        .padding(.horizontal, part == .header ? 0 : 16)
        .padding(.vertical, part == .all ? 8 : 0)
    }
}

struct ReadOnlyWeekView: View {
    let scope: CalendarAgendaScope
    let selected: String
    let zone: String
    let date: String
    let onDate: (String) -> Void
    let onDay: (String) -> Void
    var part = ReadOnlyPart.all
    var todayTick = 0
    @Environment(\.colorScheme) private var scheme
    @Environment(\.epActive) private var epActive

    private var light: Bool { scheme == .light }
    private let names = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]

    private func hop(_ days: Int) -> String? {
        guard let target = CivilDate.add(date, days: days), CalendarAgenda.inRange(target, today: scope.today) else { return nil }
        return target
    }

    var body: some View {
        let items = scope.visibleItems(selected).filter { !$0.isCancelled }
        let model = AgendaWeek.model(date: date, zone: zone, today: scope.today, items: items)
        let lookup = Dictionary(items.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
        VStack(spacing: 8) {
            if part != .sheet {
                ReadOnlyDateNav(title: AgendaWeek.title(of: date), previous: hop(-7), next: hop(7), today: scope.today, onMove: onDate, idPrefix: "calendar.week")
            }
            if part != .header {
                if let empty = scope.empty {
                    AgendaEmpty(empty: empty)
                }
                grid(model, lookup: lookup)
                if !model.hasItems && scope.empty == nil {
                    Text(CalendarReadOnlyCopy.nothingThisWeek).font(.subheadline).foregroundStyle(epActive ? EP.readable : AgendaLook.sub(light)).frame(maxWidth: .infinity, alignment: .leading)
                        .accessibilityIdentifier("calendar.week.empty")
                }
            }
        }
        .padding(.horizontal, part == .header ? 0 : 16)
        .padding(.vertical, part == .all ? 8 : 0)
    }

    private func grid(_ model: AgendaWeekModel, lookup: [String: CalendarListItem]) -> some View {
        let anchor = model.days.compactMap(\.layout).first { $0.dayLengthMinutes == 1440 }
        let labels = RepeatedHourLabels(identifier: zone)
        let height = CGFloat(model.windowMinutes) / 60 * ReadOnlyGrid.weekHourHeight
        return HStack(alignment: .top, spacing: 0) {
            VStack(alignment: .trailing, spacing: 0) {
                Color.clear.frame(height: ReadOnlyGrid.weekHeader)
                ZStack(alignment: .topTrailing) {
                    ForEach(anchor?.rows.filter { $0.offsetMinutes >= model.windowStartMinutes && $0.offsetMinutes < model.windowEndMinutes } ?? []) { row in
                        Text(labels?.label(row.label, at: row.start) ?? row.label)
                            .font(.system(size: epActive ? 10 : 9)).foregroundStyle(GridInk.gutter(epActive)).lineLimit(1).minimumScaleFactor(0.7)
                            .offset(y: CGFloat(row.offsetMinutes - model.windowStartMinutes) / 60 * ReadOnlyGrid.weekHourHeight)
                    }
                }
                .frame(width: ReadOnlyGrid.weekGutter, height: height, alignment: .topTrailing)
            }
            .frame(width: ReadOnlyGrid.weekGutter)
            .background(epActive ? EP.white : Color.clear)
            .overlay(alignment: .trailing) {
                if epActive { Rectangle().fill(EP.hairline).frame(width: 1) }
            }
            .accessibilityHidden(true)
            GeometryReader { outer in
                let columnWidth = max(0, outer.size.width / 7)
                weekPages(model: model, lookup: lookup, height: height, columnWidth: columnWidth)
            }
            .frame(height: height + ReadOnlyGrid.weekHeader)
        }
        .accessibilityElement(children: .contain)
        .accessibilityLabel(AgendaWeek.title(of: date))
        .accessibilityIdentifier("calendar.readonly.weekGrid")
    }

    private func weekPages(model: AgendaWeekModel, lookup: [String: CalendarListItem], height: CGFloat, columnWidth: CGFloat) -> some View {
        HStack(alignment: .top, spacing: 0) {
            ForEach(model.days) { day in
                column(day, model: model, lookup: lookup, height: height)
                    .frame(width: columnWidth)
                    .id(day.date)
            }
        }
        .gesture(DragGesture(minimumDistance: 60).onEnded { value in
            let dx = value.translation.width, dy = value.translation.height
            guard abs(dx) > 80, abs(dx) > abs(dy) else { return }
            if dx < 0, let next = hop(7) { onDate(next) }
            else if dx > 0, let prev = hop(-7) { onDate(prev) }
        })
    }

    private func column(_ day: AgendaWeekDay, model: AgendaWeekModel, lookup: [String: CalendarListItem], height: CGFloat) -> some View {
        let index = CalendarAgenda.weekday(day.date) ?? 0
        return VStack(spacing: 0) {
            Button { onDay(day.date) } label: {
                VStack(spacing: 0) {
                    Text(names[index]).font(.system(size: 10)).foregroundStyle(GridInk.gutter(epActive)).lineLimit(1)
                    Text("\(CivilDate.parse(day.date)?.day ?? 0)").font(.subheadline.weight(.bold)).lineLimit(1)
                        .foregroundStyle(todayInk(day.isToday))
                }
                .frame(maxWidth: .infinity, minHeight: ReadOnlyGrid.weekHeader)
                .background(headerFill(day.isToday), in: RoundedRectangle(cornerRadius: 8))
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel(CalendarAgenda.title(day.date, today: scope.today))
            .accessibilityIdentifier("calendar.week.day.\(day.date)")
            ZStack(alignment: .topLeading) {
                if epActive { hourLines(model) }
                if let layout = day.layout, layout.dayLengthMinutes == 1440 {
                    if !epActive {
                        Rectangle().fill(Color.secondary.opacity(0.08)).frame(width: 1).frame(maxWidth: .infinity, alignment: .leading)
                    }
                    GeometryReader { geometry in
                        let waitingIdx = Set(layout.entries.indices.filter { layout.entries[$0].pendingMove?.hasTimeChange == true })
                        let boxes = layout.entries.enumerated().map { WeekBox(top: $0.element.topMinutes, bottom: $0.element.topMinutes + $0.element.heightMinutes, count: waitingIdx.contains($0.offset) ? 1 : $0.element.columnCount) }
                        let merged = WeekOverlap.merges(boxes)
                        let mergedSet = Set(merged.flatMap { $0 })
                        let waitingItems = waitingIdx.sorted().map { PendingMoveWeek.Item(index: $0, changeId: layout.entries[$0].pendingMove?.changeId ?? layout.entries[$0].id, top: layout.entries[$0].topMinutes, bottom: layout.entries[$0].topMinutes + layout.entries[$0].heightMinutes) }
                        let waitingMerged = PendingMoveWeek.merges(waitingItems)
                        let waitingMergedSet = Set(waitingMerged.flatMap { $0 })
                        ForEach(Array(layout.entries.enumerated()).filter { !mergedSet.contains($0.offset) && !waitingMergedSet.contains($0.offset) }, id: \.element.id) { _, entry in
                            let top = CGFloat(layout.windowStartMinutes + entry.topMinutes - model.windowStartMinutes) / 60 * ReadOnlyGrid.weekHourHeight
                            let entryHeight = max(CGFloat(DayGridMetrics.minimumEntryHeight), CGFloat(entry.heightMinutes) / 60 * ReadOnlyGrid.weekHourHeight)
                            let columnWidth = geometry.size.width / CGFloat(max(1, entry.columnCount))
                            ReadOnlyEntryCard(entry: entry, item: lookup[entry.sourceId], zone: zone, compact: true)
                                .frame(width: max(0, columnWidth - 1), height: max(0, entryHeight - 1), alignment: .topLeading)
                                .offset(x: columnWidth * CGFloat(entry.column), y: top)
                        }
                        ForEach(merged, id: \.self) { group in
                            let tops = group.map { layout.entries[$0].topMinutes }
                            let bottoms = group.map { layout.entries[$0].topMinutes + layout.entries[$0].heightMinutes }
                            let top = CGFloat(layout.windowStartMinutes + (tops.min() ?? 0) - model.windowStartMinutes) / 60 * ReadOnlyGrid.weekHourHeight
                            let height = max(CGFloat(DayGridMetrics.minimumEntryHeight), CGFloat((bottoms.max() ?? 0) - (tops.min() ?? 0)) / 60 * ReadOnlyGrid.weekHourHeight)
                            WeekMergedBox(count: group.count, date: day.date, top: tops.min() ?? 0) { onDay(day.date) }
                                .frame(width: max(0, geometry.size.width - 1), height: max(0, height - 1), alignment: .topLeading)
                                .offset(y: top)
                        }
                        ForEach(waitingMerged, id: \.self) { group in
                            let picks = group.map { layout.entries[$0] }
                            let current = picks.first { $0.pendingMove?.isNewTime != true } ?? picks[0]
                            let newest = picks.first { $0.pendingMove?.isNewTime == true } ?? picks[picks.count - 1]
                            let tops = group.map { layout.entries[$0].topMinutes }
                            let bottoms = group.map { layout.entries[$0].topMinutes + layout.entries[$0].heightMinutes }
                            let top = CGFloat(layout.windowStartMinutes + (tops.min() ?? 0) - model.windowStartMinutes) / 60 * ReadOnlyGrid.weekHourHeight
                            let height = max(CGFloat(DayGridMetrics.minimumEntryHeight), CGFloat((bottoms.max() ?? 0) - (tops.min() ?? 0)) / 60 * ReadOnlyGrid.weekHourHeight)
                            WeekWaitingBox(text: waitingMergeText(current: current, newest: newest, lookup: lookup), spoken: waitingMergeSpoken(current: current, newest: newest), date: day.date, top: tops.min() ?? 0, route: lookup[current.sourceId]?.route)
                                .frame(width: max(0, geometry.size.width - 1), height: max(0, height - 1), alignment: .topLeading)
                                .offset(y: top)
                        }
                    }
                } else {
                    Button { onDay(day.date) } label: { Text("Day").font(.caption2).frame(maxWidth: .infinity, minHeight: AgendaLook.target) }
                        .accessibilityLabel("Open \(CalendarAgenda.label(day.date))")
                        .accessibilityIdentifier("calendar.week.fallback.\(day.date)")
                }
                if day.isToday, let top = weekNowTop(model: model, zone: zone) {
                    Rectangle().fill(EP.sage).frame(height: 2)
                        .offset(y: top)
                        .accessibilityHidden(true)
                        .allowsHitTesting(false)
                        .accessibilityIdentifier("calendar.readonly.week.nowLine")
                }
            }
            .frame(height: height)
        }
        .frame(maxWidth: .infinity)
        .background(columnFill(day.isToday), in: RoundedRectangle(cornerRadius: 6))
    }

    private func hourLines(_ model: AgendaWeekModel) -> some View {
        VStack(spacing: 0) {
            ForEach(0..<max(0, model.windowMinutes / 60), id: \.self) { _ in
                Rectangle().fill(GridInk.line(epActive)).frame(height: 1).frame(height: ReadOnlyGrid.weekHourHeight, alignment: .top)
            }
        }
        .accessibilityHidden(true)
    }

    private func headerFill(_ isToday: Bool) -> Color { epActive && isToday ? EP.tintMint : Color.clear }

    private func waitingMergeText(current: GridEntry, newest: GridEntry, lookup: [String: CalendarListItem]) -> String {
        let found = lookup[current.sourceId]
        let short = WeekLabel.short(title: current.visibleLabel, who: found?.who ?? current.who, kind: found?.kind ?? "", kindDetail: found?.kindDetail, teach: false)
        if newest.start == current.start {
            return "\(short) to \(PendingMoveCopy.hourLabel(newest.end, zone: zone))"
        }
        return PendingMoveCopy.weekMerge(short: short, oldStart: current.start, newStart: newest.start, zone: zone)
    }

    private func waitingMergeSpoken(current: GridEntry, newest: GridEntry) -> String {
        let newBits = newest.start == current.start ? "ends \(CalendarAgenda.clock(newest.end, zone: zone))" : CalendarAgenda.clock(newest.start, zone: zone)
        var text = "\(current.accessibilityLabel), current time \(CalendarAgenda.clock(current.start, zone: zone)), new time \(newBits)"
        if let move = current.pendingMove, let answer = PendingMoveCopy.answerWord(move) { text += ", \(answer)" }
        return text
    }

    private func todayInk(_ isToday: Bool) -> Color {
        if epActive { return isToday ? EP.green : EP.ink }
        if isToday { return light ? CalendarPalette.accent : Color.accentColor }
        return Color.primary
    }

    private func columnFill(_ isToday: Bool) -> Color {
        if epActive { return Color.clear }
        if !isToday { return Color.clear }
        return light ? CalendarPalette.tint.opacity(0.5) : Color.accentColor.opacity(0.08)
    }

    private func weekNowTop(model: AgendaWeekModel, zone: String) -> CGFloat? {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: zone) ?? TimeZone(identifier: "America/Los_Angeles")!
        let now = Business.now()
        let minutes = calendar.component(.hour, from: now) * 60 + calendar.component(.minute, from: now)
        guard minutes >= model.windowStartMinutes && minutes < model.windowEndMinutes else { return nil }
        return CGFloat(minutes - model.windowStartMinutes) / 60 * ReadOnlyGrid.weekHourHeight
    }
}
