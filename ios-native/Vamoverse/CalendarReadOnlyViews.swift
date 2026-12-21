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
    @Environment(\.colorScheme) private var scheme
    @Environment(\.epActive) private var epActive
    @Environment(Navigator.self) private var navigator
    @Environment(SessionStore.self) private var session

    private var light: Bool { scheme == .light }
    private var slot: Int { CalendarAgenda.slot(item?.whose.color ?? 0) }
    private var dashed: Bool { item.map(CalendarAgenda.isDashed) ?? false }
    private var showsPending: Bool { item?.status?.key == "invited" }

    var body: some View {
        if let route = item?.route {
            Button { navigator.open(route, isProvider: session.account?.isProvider ?? false) } label: { card }
                .buttonStyle(.plain)
                .accessibilityLabel(GridTimeText.spoken(of: entry, timeZoneId: zone))
                .accessibilityIdentifier("calendar.readonly.item.\(entry.sourceId)")
        } else {
            card
                .accessibilityElement(children: .ignore)
                .accessibilityLabel(GridTimeText.spoken(of: entry, timeZoneId: zone))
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
            Text(entry.visibleLabel).font(compact ? .caption2.weight(.semibold) : .caption.weight(.semibold)).strikethrough(entry.cancelled).lineLimit(1)
            if let who = entry.who, !who.isEmpty {
                Text(who).font(.caption2).foregroundStyle(EP.readable).lineLimit(1)
            }
            if showsPending {
                Text("Pending").font(.caption2.weight(.bold)).foregroundStyle(EP.readable).lineLimit(1)
            }
            if !compact {
                Text(GridTimeText.shortRange(of: entry, timeZoneId: zone)).font(.caption2).foregroundStyle(EP.readable).lineLimit(1)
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
                ForEach(layout.entries) { entry in
                    let frame = metrics.frame(for: entry)
                    let columnWidth = content / CGFloat(max(1, entry.columnCount))
                    ReadOnlyEntryCard(entry: entry, item: items[entry.sourceId], zone: zone, compact: false)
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
    var onToday: (() -> Void)? = nil
    @Environment(\.colorScheme) private var scheme
    @Environment(\.epActive) private var epActive

    private var light: Bool { scheme == .light }

    var body: some View {
        HStack(spacing: 4) {
            arrow("chevron.left", label: "Earlier", target: previous)
            Spacer(minLength: 0)
            Text(title).font(.headline).multilineTextAlignment(.center).accessibilityAddTraits(.isHeader).accessibilityIdentifier("\(idPrefix).title")
            Spacer(minLength: 0)
            Button { if let onToday { onToday() } else { onMove(today) } } label: { Text("Today").font(.subheadline.weight(.semibold)).frame(minHeight: AgendaLook.target).padding(.horizontal, 8).contentShape(Rectangle()) }
                .accessibilityIdentifier("\(idPrefix).today")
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
    var onToday: (() -> Void)? = nil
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
        let dayItems = items.filter { $0.date == date }
        let live = dayItems.filter { !$0.isCancelled }
        VStack(spacing: 8) {
            if part != .sheet {
                if !hideStrip {
                    CalendarWeekStrip(date: date, today: scope.today, hasMarks: { AgendaWeek.marks(on: $0, in: items) > 0 }, hop: { hop($0) }, onDate: onDate)
                }
                ReadOnlyDateNav(title: CalendarAgenda.title(date, today: scope.today), previous: hop(-1), next: hop(1), today: scope.today, onMove: onDate, idPrefix: "calendar.day", onToday: onToday)
            }
            if part != .header {
                if let empty = scope.empty {
                    AgendaEmpty(empty: empty)
                } else if live.isEmpty {
                    if let layout = DayGridLayout.agenda(date: date, timeZoneId: zone, items: live) {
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
    var onToday: (() -> Void)? = nil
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
        let items = scope.visibleItems(selected)
        let model = AgendaWeek.model(date: date, zone: zone, today: scope.today, items: items)
        let lookup = Dictionary(items.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
        VStack(spacing: 8) {
            if part != .sheet {
                ReadOnlyDateNav(title: AgendaWeek.title(of: date), previous: hop(-7), next: hop(7), today: scope.today, onMove: onDate, idPrefix: "calendar.week", onToday: onToday)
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
                let columnWidth = max(0, outer.size.width / 3)
                ScrollViewReader { hproxy in
                    weekPages(model: model, lookup: lookup, height: height, columnWidth: columnWidth)
                        .onAppear { hproxy.scrollTo(weekWindowStartID(model), anchor: .leading) }
                        .onChange(of: model.days.map(\.date), initial: true) { _, _ in hproxy.scrollTo(weekWindowStartID(model), anchor: .leading) }
                        .onChange(of: todayTick) { _, _ in hproxy.scrollTo(weekWindowStartID(model), anchor: .leading) }
                }
            }
            .frame(height: height + ReadOnlyGrid.weekHeader)
        }
        .accessibilityElement(children: .contain)
        .accessibilityLabel(AgendaWeek.title(of: date))
        .accessibilityIdentifier("calendar.readonly.weekGrid")
    }

    private func weekWindowStartID(_ model: AgendaWeekModel) -> String {
        let dates = model.days.map(\.date)
        guard !dates.isEmpty else { return "" }
        let idx = model.days.firstIndex(where: \.isToday) ?? 0
        return dates[max(0, min(idx, dates.count - 3))]
    }

    @ViewBuilder private func weekPages(model: AgendaWeekModel, lookup: [String: CalendarListItem], height: CGFloat, columnWidth: CGFloat) -> some View {
        if #available(iOS 17, *) {
            weekPageContent(model: model, lookup: lookup, height: height, columnWidth: columnWidth)
                .scrollTargetBehavior(DaySnapPaging(columnWidth: columnWidth, maxStart: max(0, model.days.count - 3)))
        } else {
            weekPageContent(model: model, lookup: lookup, height: height, columnWidth: columnWidth)
        }
    }

    private func weekPageContent(model: AgendaWeekModel, lookup: [String: CalendarListItem], height: CGFloat, columnWidth: CGFloat) -> some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(alignment: .top, spacing: 0) {
                ForEach(model.days) { day in
                    column(day, model: model, lookup: lookup, height: height)
                        .frame(width: columnWidth)
                        .id(day.date)
                }
            }
            .scrollTargetLayout()
        }
        .contentMargins(0, for: .scrollContent)
    }

    private func column(_ day: AgendaWeekDay, model: AgendaWeekModel, lookup: [String: CalendarListItem], height: CGFloat) -> some View {
        let index = CalendarAgenda.weekday(day.date) ?? 0
        return VStack(spacing: 0) {
            Button { onDay(day.date) } label: {
                VStack(spacing: 0) {
                    Text(names[index]).font(.system(size: 10)).foregroundStyle(GridInk.gutter(epActive))
                    Text("\(CivilDate.parse(day.date)?.day ?? 0)").font(.subheadline.weight(.bold))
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
                        ForEach(layout.entries) { entry in
                            let top = CGFloat(layout.windowStartMinutes + entry.topMinutes - model.windowStartMinutes) / 60 * ReadOnlyGrid.weekHourHeight
                            let entryHeight = max(CGFloat(DayGridMetrics.minimumEntryHeight), CGFloat(entry.heightMinutes) / 60 * ReadOnlyGrid.weekHourHeight)
                            let columnWidth = geometry.size.width / CGFloat(max(1, entry.columnCount))
                            ReadOnlyEntryCard(entry: entry, item: lookup[entry.sourceId], zone: zone, compact: true)
                                .frame(width: max(0, columnWidth - 1), height: max(0, entryHeight - 1), alignment: .topLeading)
                                .offset(x: columnWidth * CGFloat(entry.column), y: top)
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
