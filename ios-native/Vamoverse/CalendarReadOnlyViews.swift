import SwiftUI
import VamoKit

private enum ReadOnlyGrid {
    static let gutter: CGFloat = 52
    static let weekHeader: CGFloat = 44
    static let hourHeight = DayGridMetrics.defaultHourHeight
}

struct ReadOnlyEntryCard: View {
    let entry: GridEntry
    let item: CalendarListItem?
    let zone: String
    let compact: Bool
    @Environment(\.colorScheme) private var scheme
    @Environment(Navigator.self) private var navigator
    @Environment(SessionStore.self) private var session

    private var light: Bool { scheme == .light }
    private var slot: Int { CalendarAgenda.slot(item?.whose.color ?? 0) }
    private var dashed: Bool { item.map(CalendarAgenda.isDashed) ?? false }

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

    private var card: some View {
        let ink = AgendaLook.ink(slot, light: light)
        return VStack(alignment: .leading, spacing: 1) {
            Text(entry.visibleLabel).font(compact ? .caption2.weight(.semibold) : .caption.weight(.semibold)).strikethrough(entry.cancelled).lineLimit(compact ? 2 : 1)
            if !compact {
                Text(GridTimeText.range(of: entry, timeZoneId: zone)).font(.caption2).lineLimit(1)
            }
        }
        .foregroundStyle(ink)
        .padding(.horizontal, compact ? 3 : 6).padding(.vertical, 3)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .background(dashed ? (light ? CalendarPalette.surface : Color.clear) : AgendaLook.fill(slot, light: light), in: RoundedRectangle(cornerRadius: 6))
        .overlay {
            if dashed {
                RoundedRectangle(cornerRadius: 6).strokeBorder(ink, style: StrokeStyle(lineWidth: 1.5, dash: AgendaLook.dash))
            } else {
                RoundedRectangle(cornerRadius: 2).fill(ink).frame(width: 3).frame(maxWidth: .infinity, alignment: .leading)
            }
        }
        .opacity(entry.cancelled ? 0.5 : 1)
    }
}

struct ReadOnlyDayGrid: View {
    let layout: DayGridLayout
    let items: [String: CalendarListItem]
    let zone: String

    var body: some View {
        let metrics = DayGridMetrics(layout: layout)
        let labels = RepeatedHourLabels(identifier: zone)
        ZStack(alignment: .topLeading) {
            VStack(spacing: 0) {
                ForEach(layout.rows) { row in
                    HStack(alignment: .top, spacing: 0) {
                        Text(labels?.label(row.label, at: row.start) ?? row.label)
                            .font(.caption2).foregroundStyle(.secondary)
                            .frame(width: ReadOnlyGrid.gutter, alignment: .trailing)
                            .padding(.trailing, 6)
                            .accessibilityHidden(true)
                        Rectangle().fill(Color.secondary.opacity(0.25)).frame(height: 1)
                    }
                    .frame(height: metrics.hourHeight, alignment: .top)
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
    @Environment(\.colorScheme) private var scheme

    private var light: Bool { scheme == .light }

    var body: some View {
        HStack(spacing: 4) {
            arrow("chevron.left", label: "Earlier", target: previous)
            Spacer(minLength: 0)
            Text(title).font(.headline).multilineTextAlignment(.center).accessibilityAddTraits(.isHeader).accessibilityIdentifier("\(idPrefix).title")
            Spacer(minLength: 0)
            Button { onMove(today) } label: { Text("Today").font(.subheadline.weight(.semibold)).frame(minHeight: AgendaLook.target).padding(.horizontal, 8).contentShape(Rectangle()) }
                .accessibilityIdentifier("\(idPrefix).today")
            arrow("chevron.right", label: "Later", target: next)
        }
        .tint(light ? CalendarPalette.accent : nil)
    }

    @ViewBuilder private func arrow(_ symbol: String, label: String, target: String?) -> some View {
        if let target {
            Button { onMove(target) } label: { Image(systemName: symbol).frame(width: AgendaLook.target, height: AgendaLook.target).contentShape(Rectangle()) }
                .accessibilityLabel(label)
                .accessibilityIdentifier("\(idPrefix).\(label.lowercased())")
        } else {
            Image(systemName: symbol).frame(width: AgendaLook.target, height: AgendaLook.target).opacity(0.3).accessibilityHidden(true)
        }
    }
}

struct ReadOnlyDayView: View {
    let scope: CalendarAgendaScope
    let selected: String
    let zone: String
    let date: String
    let onDate: (String) -> Void
    @Environment(\.colorScheme) private var scheme

    private var light: Bool { scheme == .light }
    private let letters = ["S", "M", "T", "W", "T", "F", "S"]

    private func hop(_ days: Int) -> String? {
        guard let target = CivilDate.add(date, days: days), CalendarAgenda.inRange(target, today: scope.today) else { return nil }
        return target
    }

    var body: some View {
        let items = scope.visibleItems(selected)
        let dayItems = items.filter { $0.date == date }
        let live = dayItems.filter { !$0.isCancelled }
        VStack(spacing: 8) {
            strip(items)
            ReadOnlyDateNav(title: CalendarAgenda.title(date, today: scope.today), previous: hop(-1), next: hop(1), today: scope.today, onMove: onDate, idPrefix: "calendar.day")
            if let empty = scope.empty {
                AgendaEmpty(empty: empty)
            } else if live.isEmpty {
                Text(CalendarReadOnlyCopy.nothingOnDay).font(.subheadline).foregroundStyle(AgendaLook.sub(light)).frame(maxWidth: .infinity, alignment: .leading)
                    .accessibilityIdentifier("calendar.day.empty")
            } else if let layout = DayGridLayout.agenda(date: date, timeZoneId: zone, items: dayItems) {
                ReadOnlyDayGrid(layout: layout, items: Dictionary(dayItems.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first }), zone: zone)
            } else {
                VStack(spacing: 8) {
                    ForEach(dayItems) { item in AgendaRow(item: item, zone: zone, notes: []) }
                }
            }
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 8)
    }

    private func strip(_ items: [CalendarListItem]) -> some View {
        let week = AgendaWeek.dates(of: date)
        return HStack(spacing: 2) {
            weekArrow("chevron.left", label: "Earlier week", target: hop(-7))
            ForEach(Array(week.enumerated()), id: \.element) { index, day in
                let chosen = day == date
                Button { onDate(day) } label: {
                    VStack(spacing: 1) {
                        Text(letters[index]).font(.caption2)
                        Text("\(CivilDate.parse(day)?.day ?? 0)").font(.subheadline.weight(.bold))
                        Text(AgendaWeek.marks(on: day, in: items) > 0 ? "•" : " ").font(.caption2).accessibilityHidden(true)
                    }
                    .foregroundStyle(stripInk(chosen: chosen, isToday: day == scope.today))
                    .frame(maxWidth: .infinity, minHeight: AgendaLook.target)
                    .background(stripFill(chosen: chosen, isToday: day == scope.today), in: RoundedRectangle(cornerRadius: 8))
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel(CalendarAgenda.label(day) + (day == scope.today ? ", today" : ""))
                .accessibilityAddTraits(chosen ? .isSelected : [])
                .accessibilityIdentifier("calendar.day.strip.\(day)")
            }
            weekArrow("chevron.right", label: "Later week", target: hop(7))
        }
    }

    private func stripInk(chosen: Bool, isToday: Bool) -> Color {
        if chosen { return Color.white }
        if isToday { return light ? CalendarPalette.accent : Color.accentColor }
        return Color.primary
    }

    private func stripFill(chosen: Bool, isToday: Bool) -> Color {
        if chosen { return Color(hex: 0x111827) }
        if isToday { return light ? CalendarPalette.tint : Color.accentColor.opacity(0.15) }
        return Color.clear
    }

    @ViewBuilder private func weekArrow(_ symbol: String, label: String, target: String?) -> some View {
        if let target {
            Button { onDate(target) } label: { Image(systemName: symbol).frame(width: 32, height: AgendaLook.target).contentShape(Rectangle()) }
                .accessibilityLabel(label)
                .accessibilityIdentifier("calendar.day.\(label.lowercased().replacingOccurrences(of: " ", with: "."))")
        } else {
            Image(systemName: symbol).frame(width: 32, height: AgendaLook.target).opacity(0.3).accessibilityHidden(true)
        }
    }
}

struct ReadOnlyWeekView: View {
    let scope: CalendarAgendaScope
    let selected: String
    let zone: String
    let date: String
    let onDate: (String) -> Void
    let onDay: (String) -> Void
    @Environment(\.colorScheme) private var scheme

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
            ReadOnlyDateNav(title: AgendaWeek.title(of: date), previous: hop(-7), next: hop(7), today: scope.today, onMove: onDate, idPrefix: "calendar.week")
            if let empty = scope.empty {
                AgendaEmpty(empty: empty)
            }
            grid(model, lookup: lookup)
            if !model.hasItems && scope.empty == nil {
                Text(CalendarReadOnlyCopy.nothingThisWeek).font(.subheadline).foregroundStyle(AgendaLook.sub(light)).frame(maxWidth: .infinity, alignment: .leading)
                    .accessibilityIdentifier("calendar.week.empty")
            }
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 8)
    }

    private func grid(_ model: AgendaWeekModel, lookup: [String: CalendarListItem]) -> some View {
        let anchor = model.days.compactMap(\.layout).first { $0.dayLengthMinutes == 1440 }
        let labels = RepeatedHourLabels(identifier: zone)
        let height = CGFloat(model.windowMinutes) / 60 * ReadOnlyGrid.hourHeight
        return HStack(alignment: .top, spacing: 0) {
            VStack(alignment: .trailing, spacing: 0) {
                Color.clear.frame(height: ReadOnlyGrid.weekHeader)
                ZStack(alignment: .topTrailing) {
                    ForEach(anchor?.rows.filter { $0.offsetMinutes >= model.windowStartMinutes && $0.offsetMinutes < model.windowEndMinutes } ?? []) { row in
                        Text(labels?.label(row.label, at: row.start) ?? row.label)
                            .font(.system(size: 9)).foregroundStyle(.secondary).lineLimit(1).minimumScaleFactor(0.7)
                            .offset(y: CGFloat(row.offsetMinutes - model.windowStartMinutes) / 60 * ReadOnlyGrid.hourHeight)
                    }
                }
                .frame(width: 40, height: height, alignment: .topTrailing)
            }
            .frame(width: 40)
            .accessibilityHidden(true)
            HStack(alignment: .top, spacing: 1) {
                ForEach(model.days) { day in column(day, model: model, lookup: lookup, height: height) }
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityLabel(AgendaWeek.title(of: date))
        .accessibilityIdentifier("calendar.readonly.weekGrid")
    }

    private func column(_ day: AgendaWeekDay, model: AgendaWeekModel, lookup: [String: CalendarListItem], height: CGFloat) -> some View {
        let index = CalendarAgenda.weekday(day.date) ?? 0
        return VStack(spacing: 0) {
            Button { onDay(day.date) } label: {
                VStack(spacing: 0) {
                    Text(names[index]).font(.system(size: 10)).foregroundStyle(.secondary)
                    Text("\(CivilDate.parse(day.date)?.day ?? 0)").font(.subheadline.weight(.bold))
                        .foregroundStyle(todayInk(day.isToday))
                }
                .frame(maxWidth: .infinity, minHeight: ReadOnlyGrid.weekHeader)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel(CalendarAgenda.title(day.date, today: scope.today))
            .accessibilityIdentifier("calendar.week.day.\(day.date)")
            ZStack(alignment: .topLeading) {
                if let layout = day.layout, layout.dayLengthMinutes == 1440 {
                    Rectangle().fill(Color.secondary.opacity(0.08)).frame(width: 1).frame(maxWidth: .infinity, alignment: .leading)
                    GeometryReader { geometry in
                        ForEach(layout.entries) { entry in
                            let top = CGFloat(layout.windowStartMinutes + entry.topMinutes - model.windowStartMinutes) / 60 * ReadOnlyGrid.hourHeight
                            let entryHeight = max(CGFloat(DayGridMetrics.minimumEntryHeight), CGFloat(entry.heightMinutes) / 60 * ReadOnlyGrid.hourHeight)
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
            }
            .frame(height: height)
        }
        .frame(maxWidth: .infinity)
        .background(columnFill(day.isToday), in: RoundedRectangle(cornerRadius: 6))
    }

    private func todayInk(_ isToday: Bool) -> Color {
        if isToday { return light ? CalendarPalette.accent : Color.accentColor }
        return Color.primary
    }

    private func columnFill(_ isToday: Bool) -> Color {
        if !isToday { return Color.clear }
        return light ? CalendarPalette.tint.opacity(0.5) : Color.accentColor.opacity(0.08)
    }
}
