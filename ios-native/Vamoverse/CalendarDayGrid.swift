import SwiftUI
import VamoKit

private struct GridViewport: Equatable {
    var offset: CGFloat = 0
    var height: CGFloat = 0
}

/// Build-72 item 6: snap by whole day columns; last window shows 3 full columns.
@available(iOS 17, *)
private struct GridOffsetKey: PreferenceKey {
    static let defaultValue: CGFloat = 0
    static func reduce(value: inout CGFloat, nextValue: () -> CGFloat) { value = nextValue() }
}

private struct GridOffsetTracker: ViewModifier {
    @Binding var offset: CGFloat
    var onOffset: ((CGFloat) -> Void)? = nil

    func body(content: Content) -> some View {
        if #available(iOS 18, *) {
            content.onScrollGeometryChange(for: CGFloat.self, of: { $0.contentOffset.y }) { _, new in
                offset = new
                onOffset?(new)
            }
        } else {
            content
        }
    }
}

private enum GridConstants {
    static let dayGutter: CGFloat = 44
    static let weekGutter: CGFloat = 30
    static let menuWidth: CGFloat = 220
    static let menuRow: CGFloat = 48
    static let weekHeader: CGFloat = 38
    static let weekHourHeight: CGFloat = 34
    static let avatarSize: CGFloat = 24
    static let avatarGap: CGFloat = 5
    static let collapseOffset: CGFloat = 132
}

enum GridInk {
    static func gutter(_ ep: Bool) -> Color { ep ? EP.readable : Color.secondary }
    static func line(_ ep: Bool) -> Color { ep ? EP.hairline : Color.secondary.opacity(0.25) }
    static func ring(_ ep: Bool) -> Color { ep ? EP.green : Color.accentColor }
}

struct DayGridMenuAction: Identifiable {
    let id: String
    let title: String
    let run: () -> Void
}

struct GridEntryCard: View {
    static func isCount(_ who: String) -> Bool {
        let parts = who.split(separator: " ")
        return parts.count == 3 && parts[0].allSatisfy(\.isNumber) && parts[2].allSatisfy(\.isNumber)
    }

    let entry: GridEntry
    let item: CalendarItem?
    let timeZoneId: String
    let highlighted: Bool
    var compact = false
    var clash = false
    @Environment(\.colorScheme) private var scheme
    @Environment(\.epActive) private var epActive

    private var isTeaching: Bool { !entry.cancelled && CoachScopeProjection.isConfirmedTeaching(kind: entry.kind, item: item) }
    private var teachInk: Color { scheme == .light ? Color(hex: CoachCalendarChrome.teachInk) : Color.primary }
    private var teachFill: Color { scheme == .light ? Color(hex: CoachCalendarChrome.teachFill) : Color.green.opacity(0.22) }

    private var isAvailable: Bool { entry.kind == .available }
    private var availableInk: Color { scheme == .light ? Color(hex: CalendarAvailableLook.ink) : Color.secondary }
    private var availableLine: Color { scheme == .light ? Color(hex: CalendarAvailableLook.line) : Color.secondary }
    private var availableFill: Color { scheme == .light ? Color(hex: CalendarAvailableLook.fill) : Color.secondary.opacity(0.12) }

    private var tint: Color {
        switch entry.kind {
        case .available: .gray
        case .busy: .gray
        case .occupied: item.map { KindStyle($0.kind).color } ?? .gray
        case .booked: item.map { KindStyle($0.kind).color } ?? .accentColor
        }
    }

    private var isPending: Bool {
        guard !isAvailable else { return false }
        return item?.state == "pending"
    }

    private var openPrivate: Bool {
        guard !isAvailable else { return false }
        return item?.open == true && item?.offeringKind == "private"
    }

    private var epTitleInk: Color { entry.cancelled ? EP.readable : ((isAvailable || isTeaching) ? EP.green : EP.ink) }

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
        if isAvailable { return GridCopy.available }
        if compact {
            return WeekLabel.short(title: entry.visibleLabel, who: item?.who ?? entry.who, kind: item?.kind ?? "", kindDetail: item?.offeringKind, teach: true)
        }
        return entry.visibleLabel
    }

    private var compactHidesTime: Bool {
        guard compact else { return false }
        return Self.hidesTime(heightMinutes: entry.heightMinutes)
    }

    static func hidesTime(heightMinutes: Int) -> Bool {
        DayGridMetrics.hidesTime(heightMinutes: heightMinutes, hourHeight: Double(GridConstants.weekHourHeight))
    }

    @ViewBuilder
    var body: some View {
        if epActive {
            epCard
        } else {
            legacyCard
        }
    }

    private var epCard: some View {
        let shape = RoundedRectangle(cornerRadius: 6, style: .continuous)
        let kind = item?.kind
        let fill = kind.flatMap { KindStyle.typeFillMixed($0) } ?? EP.tintMint
        let ink: Color? = kind.flatMap { KindStyle.typeInkForFill($0) } ?? kind.flatMap { KindStyle.typeColor($0) }
        return HStack(alignment: .top, spacing: GridConstants.avatarGap) {
            if !isAvailable, !compact, let item {
                if (item.kind == "lesson" || item.kind == "booking"), let who = item.who, !who.isEmpty, !who.hasPrefix("No one"), !item.open, !GridEntryCard.isCount(who) {
                    Avatar(name: who, photoUrl: item.photoUrl, size: GridConstants.avatarSize)
                        .accessibilityHidden(true)
                        .accessibilityIdentifier("calendar.gridWho")
                } else {
                    Image(systemName: KindStyle(item.kind).icon)
                    .font(.caption2.weight(.semibold))
                    .foregroundStyle(ink ?? EP.green)
                    .frame(width: GridConstants.avatarSize, height: GridConstants.avatarSize)
                    .background(EP.white, in: Circle())
                    .accessibilityHidden(true)
                }
            }
            VStack(alignment: .leading, spacing: 1) {
                Text(titleText).font(.caption.weight(.semibold)).strikethrough(entry.cancelled).lineLimit(1).minimumScaleFactor(compact ? 0.85 : 1).foregroundStyle(entry.cancelled ? EP.readable : (ink ?? epTitleInk))
                if !compactHidesTime {
                    Text(GridTimeText.shortRange(of: entry, timeZoneId: timeZoneId)).font(.caption2).foregroundStyle(entry.cancelled ? EP.readable : (isAvailable || isTeaching ? EP.green : EP.readable)).lineLimit(1)
                }
                if let waiting = waitingLine, entry.heightMinutes >= (compact ? 45 : 60) {
                    Text(waiting).font(.caption2.weight(.semibold)).foregroundStyle(EP.readable).lineLimit(1)
                }
                if clash, !compact, entry.heightMinutes >= 60 {
                    Text("Clash · tap for details").font(.caption2.weight(.semibold)).foregroundStyle(EP.readable).lineLimit(1)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            if !isAvailable, !compact {
                if let tag = item?.payTag { PayTagView(tag: tag) }
            }
        }
        .padding(.horizontal, 6).padding(.vertical, 3)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .background((isAvailable || openPrivate) ? EP.white : fill, in: shape)
        .overlay {
            if !isAvailable && !openPrivate {
                RoundedRectangle(cornerRadius: 2).fill(item.flatMap { KindStyle.typeColor($0.kind) } ?? EP.sage).frame(width: 3).frame(maxWidth: .infinity, alignment: .leading)
            }
        }
        .overlay {
            if isAvailable || openPrivate {
                shape.strokeBorder(EP.green, style: StrokeStyle(lineWidth: CalendarAvailableLook.lineWidth, dash: CalendarAvailableLook.dash.map { CGFloat($0) }))
            }
        }
        .overlay {
            if isPending {
                shape.strokeBorder(entry.cancelled ? EP.readable : EP.ink, style: StrokeStyle(lineWidth: 1.5, dash: AgendaLook.dash))
            }
        }
        .overlay {
            if waiting != nil {
                shape.strokeBorder(EP.ink, style: StrokeStyle(lineWidth: 1.5, dash: AgendaLook.dash))
            }
        }
        .overlay {
            if clash, !compact {
                shape.strokeBorder(Color.secondary, lineWidth: 1.5)
            }
        }
        .overlay {
            if highlighted { shape.stroke(EP.green, lineWidth: 2) }
        }
    }

    private var legacyCard: some View {
        VStack(alignment: .leading, spacing: 1) {
            Text(entry.visibleLabel).font(.caption.weight(.semibold)).strikethrough(entry.cancelled).lineLimit(1)
                .foregroundStyle(isAvailable ? availableInk : (isTeaching ? teachInk : Color.primary))
            Text(GridTimeText.shortRange(of: entry, timeZoneId: timeZoneId)).font(.caption2).foregroundStyle(isAvailable ? availableInk : (isTeaching ? teachInk : SagePaint.secondaryText)).lineLimit(1)
        }
        .padding(.horizontal, 6).padding(.vertical, 3)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .background(isAvailable ? availableFill : (isTeaching ? teachFill : tint.opacity(0.2)), in: RoundedRectangle(cornerRadius: 6))
        .overlay {
            if entry.kind == .available {
                RoundedRectangle(cornerRadius: 6).strokeBorder(availableLine, style: StrokeStyle(lineWidth: CalendarAvailableLook.lineWidth, dash: CalendarAvailableLook.dash.map { CGFloat($0) }))
            } else {
                RoundedRectangle(cornerRadius: 2).fill(item.flatMap { KindStyle.typeColor($0.kind) } ?? (isTeaching ? teachInk : tint)).frame(width: 3).frame(maxWidth: .infinity, alignment: .leading)
            }
        }
        .overlay {
            if highlighted { RoundedRectangle(cornerRadius: 6).stroke(Color.accentColor, lineWidth: 2) }
        }
        .opacity(entry.cancelled ? 0.6 : 1)
    }
}

struct GridEntryView: View {
    let entry: GridEntry
    let item: CalendarItem?
    let timeZoneId: String
    let tappableAvailable: Bool
    let highlighted: GridTarget?
    var compact = false
    var clash = false
    let focusedTarget: AccessibilityFocusState<GridTarget?>.Binding
    let onAvailableTap: (GridTarget) -> Void
    var onOpenSession: ((CalendarItem) -> Void)? = nil
    @Environment(CapabilitiesStore.self) private var capabilities

    private var availableTarget: GridTarget? {
        guard entry.kind == .available, let fragment = entry.fragment else { return nil }
        return GridTarget(kind: .available, id: fragment.fragmentId, start: entry.start, end: entry.end)
    }

    static func waitingSpoken(_ move: CalendarPendingMove?) -> String {
        guard let move, move.hasTimeChange else { return "" }
        let label = PendingMoveCopy.whichLabel(move.which)
        if let answer = PendingMoveCopy.answerWord(move) { return ", \(label), \(answer)" }
        return ", \(label)"
    }

    var body: some View {
        let spoken = GridTimeText.spoken(of: entry, timeZoneId: timeZoneId) + (clash ? ", Clash" : "") + Self.waitingSpoken(entry.pendingMove)
        let card = GridEntryCard(entry: entry, item: item, timeZoneId: timeZoneId, highlighted: availableTarget != nil && highlighted == availableTarget, compact: compact, clash: clash)
        switch entry.kind {
        case .available:
            if tappableAvailable, let target = availableTarget {
                Button { onAvailableTap(target) } label: { card }
                    .buttonStyle(.plain)
                    .accessibilityLabel(spoken)
                    .accessibilityAddTraits(highlighted == target ? .isSelected : [])
                    .accessibilityFocused(focusedTarget, equals: target)
                    .accessibilityIdentifier("calendar.gridAvailable")
            } else {
                card.accessibilityElement(children: .ignore).accessibilityLabel(spoken).accessibilityIdentifier("calendar.gridAvailable")
            }
        case .booked, .occupied:
            if let item, item.open, item.link.sessionId != nil, let open = onOpenSession {
                Button { open(item) } label: { card }
                    .buttonStyle(.plain)
                    .accessibilityLabel(spoken)
                    .accessibilityIdentifier("calendar.gridOpenAvailable")
            } else if let link = item?.link.appLink() {
                NavigationLink(value: link) { card }
                    .buttonStyle(.plain)
                    .accessibilityLabel(spoken)
                    .accessibilityIdentifier("calendar.gridItem")
            } else {
                card.accessibilityElement(children: .ignore).accessibilityLabel(spoken)
                    .accessibilityIdentifier(entry.kind == .occupied ? "calendar.gridBusy" : "calendar.gridItem")
            }
        case .busy:
            card.accessibilityElement(children: .ignore).accessibilityLabel(spoken).accessibilityIdentifier("calendar.gridBusy")
        }
    }
}

struct GridSlotButton: View {
    let target: GridTarget
    let selected: Bool
    let timeZoneId: String
    let focusedTarget: AccessibilityFocusState<GridTarget?>.Binding
    let tap: () -> Void
    @Environment(\.epActive) private var epActive

    var body: some View {
        Button(action: tap) {
            RoundedRectangle(cornerRadius: 6)
                .fill(selected ? GridInk.ring(epActive).opacity(0.18) : Color.clear)
                .overlay(RoundedRectangle(cornerRadius: 6).stroke(selected ? GridInk.ring(epActive) : Color.clear, lineWidth: 2))
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(GridTimeText.slot(target.start, target.end, timeZoneId: timeZoneId))
        .accessibilityAddTraits(selected ? .isSelected : [])
        .accessibilityFocused(focusedTarget, equals: target)
        .accessibilityIdentifier("calendar.slot")
    }
}

struct GridMenuView: View {
    let actions: [DayGridMenuAction]
    let menuFocused: AccessibilityFocusState<Bool>.Binding
    var width: CGFloat = GridConstants.menuWidth

    var body: some View {
        VStack(spacing: 0) {
            ForEach(Array(actions.enumerated()), id: \.element.id) { position, action in
                if position == 0 {
                    Button(action.title, action: action.run)
                        .frame(maxWidth: .infinity, minHeight: GridConstants.menuRow, alignment: .leading)
                        .accessibilityFocused(menuFocused)
                } else {
                    Divider()
                    Button(action.title, action: action.run)
                        .frame(maxWidth: .infinity, minHeight: GridConstants.menuRow, alignment: .leading)
                }
            }
        }
        .padding(.horizontal, 14).padding(.vertical, 4)
        .frame(width: width)
        .background(.regularMaterial, in: RoundedRectangle(cornerRadius: 12))
        .shadow(radius: 8, y: 2)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("calendar.slotMenu")
        .onAppear { menuFocused.wrappedValue = true }
    }
}

struct WeekMergedBox: View {
    let count: Int
    let date: String
    let top: Int
    let tap: () -> Void
    @Environment(\.epActive) private var epActive

    var body: some View {
        Button(action: tap) {
            Text("\(count) evt")
                .font(.caption2.weight(.semibold))
                .foregroundStyle(epActive ? EP.ink : Color.primary)
                .lineLimit(1)
                .minimumScaleFactor(0.7)
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .background(epActive ? EP.white : Color(.secondarySystemBackground), in: RoundedRectangle(cornerRadius: 6, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: 6, style: .continuous).strokeBorder(epActive ? EP.readable : Color.secondary, lineWidth: 1.5))
        }
        .buttonStyle(.plain)
        .accessibilityLabel("View \(count) events")
        .accessibilityIdentifier("calendar.week.merged.\(date).\(top)")
    }
}

struct WeekWaitingBox: View {
    let text: String
    let spoken: String
    let date: String
    let top: Int
    let route: AppLink?
    @Environment(\.epActive) private var epActive

    var body: some View {
        Group {
            if let route {
                NavigationLink(value: route) { box }
            } else {
                box
            }
        }
        .buttonStyle(.plain)
        .accessibilityLabel(spoken)
        .accessibilityIdentifier("calendar.week.waiting.\(date).\(top)")
    }

    private var box: some View {
        Text(text)
            .font(.caption2.weight(.semibold))
            .foregroundStyle(epActive ? EP.ink : Color.primary)
            .lineLimit(1)
            .minimumScaleFactor(0.7)
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .background(epActive ? EP.white : Color(.secondarySystemBackground), in: RoundedRectangle(cornerRadius: 6, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 6, style: .continuous).strokeBorder(epActive ? EP.ink : Color.secondary, style: StrokeStyle(lineWidth: 1.5, dash: AgendaLook.dash)))
    }
}

struct DayGridCanvas: View {
    let model: DayModelLayout
    let gutter: [Int: String]
    let item: (String) -> CalendarItem?
    let candidates: [GridTarget]
    let tappableAvailable: Bool
    let highlighted: GridTarget?
    let menuTarget: GridTarget?
    let menuActions: [DayGridMenuAction]
    let focusedTarget: AccessibilityFocusState<GridTarget?>.Binding
    let menuFocused: AccessibilityFocusState<Bool>.Binding
    let onSlotTap: (GridTarget) -> Void
    let onAvailableTap: (GridTarget) -> Void
    var onOpenSession: ((CalendarItem) -> Void)? = nil
    let onDismissMenu: () -> Void
    var onOffsetChange: ((CGFloat) -> Void)? = nil

    @State private var viewport = GridViewport()
    @State private var anchoredDay: Date?
    @Environment(\.coachScope) private var coachScope
    @Environment(\.epActive) private var epActive

    private var layout: DayGridLayout { model.layout }
    private var metrics: DayGridMetrics { DayGridMetrics(layout: layout) }

    var body: some View {
        GeometryReader { outer in
            ScrollViewReader { reader in
            ScrollView {
                ZStack(alignment: .topLeading) {
                    hourRows
                    slotButtons(width: outer.size.width)
                    entryBlocks(width: outer.size.width)
                    if let nowTop = nowLineTop {
                        Rectangle().fill(EP.sage).frame(height: 2)
                            .padding(.leading, GridConstants.dayGutter)
                            .offset(y: nowTop)
                            .accessibilityHidden(true)
                            .accessibilityIdentifier("calendar.nowLine")
                        Text(CalendarAgenda.clock(Business.now(), zone: model.timezone))
                            .font(.caption2.weight(.semibold))
                            .foregroundStyle(EP.green)
                            .lineLimit(1)
                            .fixedSize(horizontal: true, vertical: false)
                            .frame(width: GridConstants.dayGutter, alignment: .trailing)
                            .padding(.trailing, 6)
                            .offset(y: nowTop - 7)
                            .accessibilityHidden(true)
                    }
                    if menuTarget != nil, !menuActions.isEmpty {
                        dismissLayer
                        menu(width: outer.size.width)
                    }
                }
                .frame(height: metrics.contentHeight)
                .background(GeometryReader { proxy in
                    Color.clear.preference(key: GridOffsetKey.self, value: -proxy.frame(in: .named("daygrid.scroll")).minY)
                })
            }
            .coordinateSpace(name: "daygrid.scroll")
            .modifier(GridOffsetTracker(offset: $viewport.offset, onOffset: onOffsetChange))
            .onAppear { anchorOnce(reader) }
            .onChange(of: layout.dayStart) { _, _ in anchorOnce(reader) }
            .onChange(of: layout.entries.isEmpty) { _, empty in
                if !empty { anchoredDay = nil; anchorOnce(reader) }
            }
            }
            .onPreferenceChange(GridOffsetKey.self) { if #available(iOS 18, *) {} else { viewport.offset = $0; onOffsetChange?($0) } }
            .onChange(of: outer.size.height, initial: true) { _, height in viewport.height = height }
        }
        .accessibilityIdentifier("calendar.dayGrid")
    }

    private var nowLineTop: Double? {
        let now = Business.now()
        guard now >= layout.dayStart && now < layout.dayEnd else { return nil }
        let minutes = Int(now.timeIntervalSince(layout.dayStart) / 60) - layout.windowStartMinutes
        let top = metrics.y(minutes: minutes)
        guard top >= 0 && top <= metrics.contentHeight else { return nil }
        return top
    }

    private func anchorOnce(_ reader: ScrollViewProxy) {
        guard anchoredDay != layout.dayStart else { return }
        anchoredDay = layout.dayStart
        let now = Business.now()
        let isToday = now >= layout.dayStart && now < layout.dayEnd
        if let row = metrics.anchorRow(entries: layout.entries, now: now, isToday: isToday) {
            reader.scrollTo(layout.rows[row].id, anchor: .top)
        }
    }

    private var hourRows: some View {
        VStack(spacing: 0) {
            ForEach(layout.rows) { row in
                HStack(alignment: .top, spacing: 0) {
                    Text(gutter[row.offsetMinutes] ?? row.label)
                        .font(.caption2).foregroundStyle(GridInk.gutter(epActive))
                        .frame(width: GridConstants.dayGutter, alignment: .trailing)
                        .padding(.trailing, 6)
                        .accessibilityHidden(true)
                    Rectangle().fill(GridInk.line(epActive)).frame(height: 1)
                }
                .frame(height: metrics.hourHeight, alignment: .top)
                .id(row.id)
            }
        }
    }

    private func slotButtons(width: CGFloat) -> some View {
        ForEach(candidates, id: \.start) { target in
            if let index = layout.rows.firstIndex(where: { $0.start == target.start }) {
                GridSlotButton(target: target, selected: highlighted == target, timeZoneId: model.timezone, focusedTarget: focusedTarget) { onSlotTap(target) }
                    .frame(width: max(0, width - GridConstants.dayGutter - 8), height: metrics.hourHeight - 2)
                    .offset(x: GridConstants.dayGutter + 4, y: metrics.slotTop(atRow: index) + 1)
            }
        }
    }

    private func entryBlocks(width: CGFloat) -> some View {
        let contentWidth = max(0, width - GridConstants.dayGutter - 8)
        let shown = layout.entries.filter { coachScope.keeps(kind: $0.kind, item: item($0.sourceId)) && GridLiveness.isLive(kind: $0.kind, start: $0.start, end: $0.end, timeZoneId: model.timezone, now: Business.now()) }
        let clash = GridClash.clashingIds(in: shown)
        return ForEach(shown) { entry in
            let frame = metrics.frame(for: entry)
            let columnWidth = contentWidth / CGFloat(max(1, entry.columnCount))
            GridEntryView(entry: entry, item: item(entry.sourceId), timeZoneId: model.timezone, tappableAvailable: tappableAvailable, highlighted: highlighted, compact: false, clash: clash.contains(entry.id),
                          focusedTarget: focusedTarget, onAvailableTap: onAvailableTap, onOpenSession: onOpenSession)
                .frame(width: max(0, columnWidth - 3), height: max(0, frame.height - 2), alignment: .topLeading)
                .offset(x: GridConstants.dayGutter + 4 + columnWidth * CGFloat(entry.column), y: frame.top + 1)
        }
    }

    private var dismissLayer: some View {
        Color.clear
            .contentShape(Rectangle())
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .onTapGesture(perform: onDismissMenu)
            .accessibilityHidden(true)
    }

    @ViewBuilder
    private func menu(width: CGFloat) -> some View {
        if let target = menuTarget, let index = layout.rows.firstIndex(where: { $0.start == target.start }) {
            let slotTop = metrics.slotTop(atRow: index)
            let height = GridConstants.menuRow * Double(menuActions.count) + 8
            let placement = AnchoredMenu.place(slotTop: slotTop, slotBottom: slotTop + metrics.hourHeight, menuHeight: height,
                                               visibleTop: viewport.offset, visibleBottom: viewport.offset + viewport.height)
            GridMenuView(actions: menuActions, menuFocused: menuFocused)
                .offset(x: min(max(GridConstants.dayGutter, width - GridConstants.menuWidth - 12), GridConstants.dayGutter + 12), y: placement.y)
        }
    }
}

struct WeekGridCanvas: View {
    let week: WeekGridLayout
    let item: (String) -> CalendarItem?
    let now: Date
    let highlighted: GridTarget?
    let menuTarget: GridTarget?
    let menuActions: [DayGridMenuAction]
    let focusedTarget: AccessibilityFocusState<GridTarget?>.Binding
    let menuFocused: AccessibilityFocusState<Bool>.Binding
    let onSlotTap: (GridTarget) -> Void
    let onAvailableTap: (GridTarget) -> Void
    var onOpenSession: ((CalendarItem) -> Void)? = nil
    let onDismissMenu: () -> Void
    var onDayTap: ((String) -> Void)? = nil
    var onWeekSwipe: ((Int) -> Void)? = nil

    @State private var viewport = GridViewport()
    @State private var weekAnchor: String?
    @Environment(\.coachScope) private var coachScope
    @Environment(\.epActive) private var epActive
    @Environment(CapabilitiesStore.self) private var capabilities

    private var gridMinutes: Int { week.windowEndMinute - week.windowStartMinute }

    private func weekNowTop() -> CGFloat? {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: week.timezone) ?? TimeZone(identifier: "America/Los_Angeles")!
        let minutes = calendar.component(.hour, from: now) * 60 + calendar.component(.minute, from: now)
        guard minutes >= week.windowStartMinute && minutes < week.windowEndMinute else { return nil }
        return y(minutes - week.windowStartMinute)
    }

    private var gridHeight: CGFloat { CGFloat(gridMinutes) / 60 * GridConstants.weekHourHeight }
    private var totalHeight: CGFloat { GridConstants.weekHeader + gridHeight }

    private func y(_ minutes: Int) -> CGFloat { GridConstants.weekHeader + CGFloat(minutes) / 60 * GridConstants.weekHourHeight }

    private func isToday(_ column: WeekColumn) -> Bool { column.day.day.frame.start <= now && now < column.day.day.frame.end }

    private func anchorNow() {
        guard week.columns.contains(where: { isToday($0) }) else { return }
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: week.timezone) ?? TimeZone(identifier: "America/Los_Angeles")!
        let minutes = calendar.component(.hour, from: now) * 60 + calendar.component(.minute, from: now)
        guard minutes >= week.windowStartMinute && minutes < week.windowEndMinute else { return }
        weekAnchor = "week.hour.\(week.windowStartMinute + ((minutes - week.windowStartMinute) / 60) * 60)"
    }

    private func weekHeaderParts(_ date: Date) -> (dow: String, day: String) {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: week.timezone) ?? TimeZone(identifier: "America/Los_Angeles")!
        let weekday = calendar.component(.weekday, from: date)
        let day = calendar.component(.day, from: date)
        return (["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][(weekday - 1 + 7) % 7], "\(day)")
    }

    private func compactWeekGutter(_ label: String) -> String {
        let parts = label.split(separator: " ")
        guard parts.count == 2, let meridiem = parts.last, (meridiem == "AM" || meridiem == "PM") else { return label }
        return "\(parts[0])\(meridiem.prefix(1).lowercased())"
    }

    private func headerInk(_ column: WeekColumn) -> Color {
        guard epActive else { return Color.primary }
        return isToday(column) ? EP.green : EP.ink
    }

    var body: some View {
        GeometryReader { outer in
            let columnWidth = max(0, (outer.size.width - GridConstants.weekGutter - 6) / 7)
            VStack(spacing: 0) {
                HStack(alignment: .top, spacing: 0) {
                    Color.clear.frame(width: GridConstants.weekGutter + 6, height: GridConstants.weekHeader)
                    ForEach(week.columns) { column in weekDayHeader(column, width: columnWidth) }
                }
                .accessibilityElement(children: .contain)
                ScrollView(.vertical) {
                    ZStack(alignment: .topLeading) {
                        HStack(alignment: .top, spacing: 0) {
                            gutterColumn
                            weekPages(columnWidth: columnWidth)
                        }
                        if menuTarget != nil, !menuActions.isEmpty {
                            dismissLayer
                            menu(width: columnWidth)
                        }
                    }
                    .frame(height: totalHeight)
                    .background(GeometryReader { proxy in
                        Color.clear.preference(key: GridOffsetKey.self, value: -proxy.frame(in: .named("weekgrid.scroll")).minY)
                    })
                }
                .coordinateSpace(name: "weekgrid.scroll")
                .modifier(GridOffsetTracker(offset: $viewport.offset))
                .onPreferenceChange(GridOffsetKey.self) { if #available(iOS 18, *) {} else { viewport.offset = $0 } }
                .onChange(of: outer.size.height, initial: true) { _, height in viewport.height = height }
                .scrollPosition(id: $weekAnchor, anchor: .center)
                .onAppear { anchorNow() }
            }
        }
        .accessibilityIdentifier("calendar.weekGrid")
    }

    private var gutterColumn: some View {
        VStack(spacing: 0) {
            Color.clear.frame(height: GridConstants.weekHeader)
            ForEach(week.gutter, id: \.wallMinute) { row in
                Text(compactWeekGutter(row.label))
                    .font(.caption2).foregroundStyle(GridInk.gutter(epActive))
                    .frame(width: GridConstants.weekGutter, height: GridConstants.weekHourHeight, alignment: .topTrailing)
                    .padding(.trailing, 6)
                    .accessibilityHidden(true)
                    .id("week.hour.\(row.wallMinute)")
            }
        }
        .frame(width: GridConstants.weekGutter + 6)
        .background(epActive ? EP.white : Color.clear)
        .overlay(alignment: .trailing) {
            if epActive { Rectangle().fill(EP.hairline).frame(width: 1).accessibilityHidden(true) }
        }
    }

    private func weekDayHeader(_ column: WeekColumn, width: CGFloat) -> some View {
        let parts = weekHeaderParts(column.day.day.frame.start)
        return Button { onDayTap?(column.date) } label: {
            VStack(spacing: 0) {
                Text(parts.dow)
                    .font(.caption)
                    .foregroundStyle(headerInk(column))
                    .lineLimit(1)
                Text(parts.day)
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(headerInk(column))
                    .lineLimit(1)
            }
            .frame(width: width - 6, height: GridConstants.weekHeader - 8)
            .frame(width: width, height: GridConstants.weekHeader)
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(.isHeader)
        .accessibilityLabel("\(parts.dow) \(parts.day)")
        .accessibilityIdentifier("calendar.weekHeader.\(column.date)")
    }

    private func columnView(_ column: WeekColumn, width: CGFloat) -> some View {
        let canChange = coachScope.editable && (column.day.controls.edit == .enabled || column.day.controls.remove == .enabled)
        let canCreate = coachScope.editable && (column.day.controls.create == .enabled || column.day.blockControl == .enabled)
        let shown = column.entries.filter { coachScope.keeps(kind: $0.entry.kind, item: item($0.entry.sourceId)) && GridLiveness.isLive(kind: $0.entry.kind, start: $0.entry.start, end: $0.entry.end, timeZoneId: week.timezone, now: Business.now()) }
        let waitingIdx = Set(shown.indices.filter { shown[$0].entry.pendingMove?.hasTimeChange == true })
        let steady = shown.enumerated().filter { !waitingIdx.contains($0.offset) }
        let mergeable = steady.filter { $0.element.entry.kind == .booked || $0.element.entry.kind == .occupied }
        let merged = WeekOverlap.merges(mergeable.map { WeekBox(top: $0.element.topMinutes, bottom: $0.element.topMinutes + $0.element.heightMinutes, count: $0.element.columnCount) })
        let mergedShown = Set(merged.flatMap { $0 }.map { mergeable[$0].offset })
        let waitingItems = waitingIdx.sorted().map { PendingMoveWeek.Item(index: $0, changeId: shown[$0].entry.pendingMove?.changeId ?? shown[$0].entry.id, top: shown[$0].topMinutes, bottom: shown[$0].topMinutes + shown[$0].heightMinutes) }
        let waitingMerged = PendingMoveWeek.merges(waitingItems)
        let waitingMergedShown = Set(waitingMerged.flatMap { $0 })
        return ZStack(alignment: .topLeading) {
            Color.clear.frame(width: width, height: GridConstants.weekHeader)
            ForEach(Array(week.gutter.enumerated()), id: \.offset) { index, _ in
                Rectangle().fill(GridInk.line(epActive)).frame(width: width, height: 1)
                    .offset(y: y(index * 60))
            }
            if canCreate {
                ForEach(Array(column.slots.enumerated()), id: \.offset) { index, slot in
                    if slot.free, slot.instants.count == 1, let start = slot.instants.first {
                        let end = min(start.addingTimeInterval(3600), column.day.day.frame.end)
                        if start >= GridLiveness.cutoff(after: now, timeZoneId: week.timezone) {
                            let target = GridTarget(kind: .empty, id: nil, start: start, end: end)
                            GridSlotButton(target: target, selected: highlighted == target, timeZoneId: week.timezone, focusedTarget: focusedTarget) { onSlotTap(target) }
                                .frame(width: width - 6, height: GridConstants.weekHourHeight - 2)
                                .offset(x: 3, y: y(index * 60) + 1)
                        }
                    }
                }
            }
            ForEach(Array(shown.enumerated()).filter { !mergedShown.contains($0.offset) && !waitingMergedShown.contains($0.offset) }, id: \.element.id) { _, weekEntry in
                let columnWidth = (width - 6) / CGFloat(max(1, weekEntry.columnCount))
                let height = max(CGFloat(DayGridMetrics.minimumEntryHeight), CGFloat(weekEntry.heightMinutes) / 60 * GridConstants.weekHourHeight)
                GridEntryView(entry: weekEntry.entry, item: item(weekEntry.entry.sourceId), timeZoneId: week.timezone, tappableAvailable: canChange, highlighted: highlighted, compact: true,
                              focusedTarget: focusedTarget, onAvailableTap: onAvailableTap, onOpenSession: onOpenSession)
                    .frame(width: max(0, columnWidth - 3), height: max(0, height - 2), alignment: .topLeading)
                    .offset(x: 3 + columnWidth * CGFloat(weekEntry.column), y: y(weekEntry.topMinutes) + 1)
            }
            ForEach(merged, id: \.self) { group in
                let tops = group.map { mergeable[$0].element.topMinutes }
                let bottoms = group.map { mergeable[$0].element.topMinutes + mergeable[$0].element.heightMinutes }
                let top = tops.min() ?? 0
                let height = max(CGFloat(DayGridMetrics.minimumEntryHeight), CGFloat((bottoms.max() ?? top) - top) / 60 * GridConstants.weekHourHeight)
                WeekMergedBox(count: group.count, date: column.date, top: top) { onDayTap?(column.date) }
                    .frame(width: max(0, width - 9), height: max(0, height - 2), alignment: .topLeading)
                    .offset(x: 3, y: y(top) + 1)
            }
            ForEach(waitingMerged, id: \.self) { group in
                let picks = group.map { shown[$0] }
                let current = picks.first { $0.entry.pendingMove?.isNewTime != true } ?? picks[0]
                let newest = picks.first { $0.entry.pendingMove?.isNewTime == true } ?? picks[picks.count - 1]
                let top = picks.map(\.topMinutes).min() ?? 0
                let bottom = picks.map { $0.topMinutes + $0.heightMinutes }.max() ?? top
                let height = max(CGFloat(DayGridMetrics.minimumEntryHeight), CGFloat(bottom - top) / 60 * GridConstants.weekHourHeight)
                WeekWaitingBox(text: waitingMergeText(current: current, newest: newest), spoken: waitingMergeSpoken(current: current, newest: newest), date: column.date, top: top, route: item(current.entry.sourceId)?.link.appLink())
                    .frame(width: max(0, width - 9), height: max(0, height - 2), alignment: .topLeading)
                    .offset(x: 3, y: y(top) + 1)
            }
            if isToday(column), let top = weekNowTop() {
                Rectangle().fill(EP.sage).frame(height: 2)
                    .offset(y: top)
                    .accessibilityHidden(true)
                    .allowsHitTesting(false)
                    .accessibilityIdentifier("calendar.week.nowLine")
            }
        }
        .frame(width: width, height: totalHeight, alignment: .topLeading)
        .accessibilityElement(children: .contain)
    }

    private func waitingMergeText(current: WeekEntry, newest: WeekEntry) -> String {
        let found = item(current.entry.sourceId)
        let short = WeekLabel.short(title: current.entry.visibleLabel, who: found?.who ?? current.entry.who, kind: found?.kind ?? "", kindDetail: found?.offeringKind, teach: true)
        if newest.entry.start == current.entry.start {
            return "\(short) to \(PendingMoveCopy.hourLabel(newest.entry.end, zone: week.timezone))"
        }
        return PendingMoveCopy.weekMerge(short: short, oldStart: current.entry.start, newStart: newest.entry.start, zone: week.timezone)
    }

    private func waitingMergeSpoken(current: WeekEntry, newest: WeekEntry) -> String {
        let newBits = newest.entry.start == current.entry.start ? "ends \(CalendarAgenda.clock(newest.entry.end, zone: week.timezone))" : CalendarAgenda.clock(newest.entry.start, zone: week.timezone)
        var text = "\(current.entry.accessibilityLabel), current time \(CalendarAgenda.clock(current.entry.start, zone: week.timezone)), new time \(newBits)"
        if let move = current.entry.pendingMove, let answer = PendingMoveCopy.answerWord(move) { text += ", \(answer)" }
        return text
    }

    private var dismissLayer: some View {
        Color.clear
            .contentShape(Rectangle())
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .onTapGesture(perform: onDismissMenu)
            .accessibilityHidden(true)
    }

    private func weekPages(columnWidth: CGFloat) -> some View {
        HStack(alignment: .top, spacing: 0) {
            ForEach(week.columns) { column in columnView(column, width: columnWidth) }
        }
        .gesture(DragGesture(minimumDistance: 60).onEnded { value in
            let dx = value.translation.width, dy = value.translation.height
            guard abs(dx) > 80, abs(dx) > abs(dy) else { return }
            if dx < 0 { onWeekSwipe?(1) }
            else { onWeekSwipe?(-1) }
        })
    }

    @ViewBuilder
    private func menu(width: CGFloat, visibleLeft: Double? = nil, visibleRight: Double? = nil) -> some View {
        if let target = menuTarget, let columnIndex = week.columns.firstIndex(where: { $0.day.day.frame.start <= target.start && target.start < $0.day.day.frame.end }),
           let slotIndex = week.columns[columnIndex].slots.firstIndex(where: { $0.instants.contains(target.start) }) {
            let slotTop = Double(y(slotIndex * 60))
            let height = GridConstants.menuRow * Double(menuActions.count) + 8
            let placement = AnchoredMenu.place(slotTop: slotTop, slotBottom: slotTop + Double(GridConstants.weekHourHeight), menuHeight: height,
                                               visibleTop: viewport.offset, visibleBottom: viewport.offset + viewport.height)
            let across = AnchoredMenu.placeHorizontally(slotLeft: Double(width) * Double(columnIndex), menuWidth: Double(GridConstants.menuWidth),
                                                        visibleLeft: visibleLeft ?? 0, visibleRight: visibleRight ?? Double(width) * Double(max(1, week.columns.count)))
            GridMenuView(actions: menuActions, menuFocused: menuFocused, width: CGFloat(across.width))
                .offset(x: CGFloat(across.x), y: placement.y)
        }
    }
}

struct CalendarDayGridScreen: View {
    @State var date: String
    var view: CalendarGridView = .day
    var onDate: (String) -> Void = { _ in }
    var onDay: ((String) -> Void)? = nil
    var onSides: (CoachSidesRead) -> Void = { _ in }

    @Environment(SessionStore.self) private var session
    @Environment(Navigator.self) private var navigator
    @Environment(Toasts.self) private var toasts
    @Environment(\.coachScope) private var rawCoachScope
    @State private var model = CalendarModel()
    @State private var retrying = false
    @State private var role: AvailabilityRole?
    @State private var selection = GridSelection()
    @State private var form: CalendarForm?
    @State private var editError: String?
    @State private var write = CalendarWriteSession()
    @State private var sheetMode: AvailabilitySheetMode = .summary
    @State private var sheetDetent: PresentationDetent = .medium
    @State private var presentedTarget: GridTarget?
    @State private var openItem: CalendarItem?
    @AccessibilityFocusState private var focusedTarget: GridTarget?
    @AccessibilityFocusState private var menuFocused: Bool
    @State private var secondaryCollapsed = false

    private var coachScope: CoachScopeProjection { rawCoachScope.gated(by: sidesRead) }

    private var sidesRead: CoachSidesRead { model.calendar.sidesRead }

    private var scope: CalendarScope {
        let confirmed = session.account != nil && session.confirmedGeneration == session.signInGeneration
        return CalendarScope(userId: confirmed ? session.account?.userId : nil, signInGeneration: session.signInGeneration,
                             providerKey: session.account?.providerId ?? "", date: date, view: view)
    }

    private var title: String {
        if view == .day {
            return CalendarDayTitle.resolve(date: date, loadedTitle: model.calendar.displayValue?.days.first { $0.date == date }?.title,
                                            loadedToday: model.calendar.displayValue?.today, navToday: navigator.coachNav?.today,
                                            zone: model.providerTimezone, deviceZone: Business.timeZone.identifier, now: Business.now())
        }
        guard let zone = model.providerTimezone, let first = model.dates.first, let last = model.dates.last,
              let a = DayFrame.make(date: first, timeZoneId: zone), let b = DayFrame.make(date: last, timeZoneId: zone) else { return date }
        return "\(VamoFormat.date(a.start, timeZone: zone)) \u{2013} \(VamoFormat.date(b.start, timeZone: zone))"
    }

    var body: some View {
        VStack(spacing: 0) {
            EPGreenRegion(content: {
                VStack(alignment: .leading, spacing: 6) {
                    if view == .day, !secondaryCollapsed {
                        CalendarWeekStrip(date: date, today: navigator.coachNav?.today ?? CalendarDates.phoneToday, hasMarks: { layout(for: $0)?.layout.entries.contains { $0.kind != .available } == true },
                                          hop: { CalendarDates.add($0, to: date) }, onDate: { setDate($0) })
                    }
                    header
                    if !secondaryCollapsed || status.showsRetry {
                        statusBar
                    }
                }
                .animation(.easeInOut(duration: 0.2), value: secondaryCollapsed)
            }, bottomPadding: view == .day ? 4 : 11)
            .overlay(alignment: .bottom) {
                Rectangle()
                    .fill(EP.hairline)
                    .frame(height: 1)
                    .accessibilityHidden(true)
            }
            EPSheet { content }
        }
        .task(id: scope) { await load() }
        .onChange(of: sidesRead, initial: true) { _, read in onSides(read) }
        .onChange(of: awaitingReselect) { _, waiting in
            if waiting { sheetDetent = .medium }
        }
        .onChange(of: form?.start) { _, _ in refreshDraft() }
        .onChange(of: form?.end) { _, _ in refreshDraft() }
        .onChange(of: scope) { _, current in
            selection.scopeChanged(current: current)
            model.scopeChanged(current: current)
        }
        .sheet(isPresented: sheetBinding, onDismiss: sheetDismissed) {
            sheetContent
        }
        .sheet(item: $openItem) { item in
            AvailableSessionSheet(item: item, done: { openItem = nil })
        }
    }

    @ViewBuilder private var sheetContent: some View {
        if let target = effectiveTarget() {
            AvailabilitySheet(mode: sheetMode, target: target, layout: dayOf(target).flatMap { layout(for: $0) }, form: $form, removeReady: removeReady(target),
                              edit: { openEdit(target) }, remove: { choice in Task { await removeTarget(target, choice: choice) } },
                              save: { Task { await submit() } }, routeToOffer: routeToWhatIOffer, done: { closeSheet() }, editError: editError)
                .epSheetPresentation(height: 534)
                .presentationBackgroundInteraction(.enabled(upThrough: .medium))
        }
    }

    private var header: some View {
        HStack {
            Button { move(-1) } label: { EPHeaderCircleFace(systemName: "chevron.left").frame(width: 44, height: 44) }
                .accessibilityLabel(view == .day ? "Previous day" : "Previous week")
                .accessibilityIdentifier("calendar.grid.previous")
            Spacer()
            Text(title).font(.headline).foregroundStyle(EP.text(.primary, on: .green)).accessibilityAddTraits(.isHeader).accessibilityIdentifier("calendar.gridTitle")
            Spacer()
            Button { move(1) } label: { EPHeaderCircleFace(systemName: "chevron.right").frame(width: 44, height: 44) }
                .accessibilityLabel(view == .day ? "Next day" : "Next week")
                .accessibilityIdentifier("calendar.grid.next")
        }
        .padding(.horizontal, -8)
    }

    private func layout(for date: String) -> DayModelLayout? {
        if case .layout(let layout) = model.renderDay(date) { return layout }
        return nil
    }

    private func dayOf(_ target: GridTarget) -> String? {
        if view == .day { return date }
        return model.dates.first { candidate in
            guard let frame = layout(for: candidate)?.day.frame else { return false }
            return frame.start <= target.start && target.start < frame.end
        }
    }

    private func createEnabled(_ layout: DayModelLayout) -> Bool { layout.controls.create == .enabled }

    private func blockEnabled(_ layout: DayModelLayout) -> Bool { layout.blockControl == .enabled }

    private func changeEnabled(_ layout: DayModelLayout) -> Bool { layout.controls.edit == .enabled || layout.controls.remove == .enabled }

    private func candidates(_ layout: DayModelLayout) -> [GridTarget] {
        (createEnabled(layout) || blockEnabled(layout)) ? DayGridMetrics(layout: layout.layout).emptySlots(entries: layout.layout.entries, now: Business.now(), timeZoneId: model.providerTimezone ?? Business.timeZone.identifier) : []
    }

    private func targeting(_ layout: DayModelLayout) -> CalendarForm.Targeting? {
        layout.revision.map { CalendarForm.Targeting(revision: $0, role: layout.role, scope: scope) }
    }

    private var status: CalendarGridStatus { CalendarGridStatus.of(availability: model.availability, calendar: model.calendar) }

    @ViewBuilder
    private var statusBar: some View {
        if let line = status.line {
            HStack(spacing: 8) {
                Text(line).font(.footnote).foregroundStyle(EP.text(.secondary, on: .green)).frame(maxWidth: .infinity, alignment: .leading)
                    .accessibilityIdentifier("calendar.gridStatus")
                if status.showsRetry {
                    Button(CalendarGridCopy.retry) { retry() }
                        .font(.footnote.weight(.semibold))
                        .frame(minWidth: 44, minHeight: 44)
                        .disabled(retrying)
                        .accessibilityIdentifier("calendar.gridRetry")
                }
            }
            .accessibilityElement(children: .contain)
        }
    }

    @ViewBuilder
    private var content: some View {
        if status.showsContent {
            Group { if view == .week { weekContent } else { dayContent } }
                .environment(\.coachScope, coachScope)
        } else {
            Spacer(minLength: 0)
        }
    }

    private func retry() {
        guard !retrying else { return }
        retrying = true
        Task {
            await load()
            retrying = false
        }
    }

    @ViewBuilder
    private var dayContent: some View {
        switch model.renderDay(date) {
        case .layout(let layout):
            if let gutter = GutterLabels.labels(for: layout.layout.rows, timeZoneId: layout.timezone) {
                DayGridCanvas(model: layout, gutter: gutter, item: { model.item(id: $0) }, candidates: coachScope.editable ? candidates(layout) : [], tappableAvailable: coachScope.editable && changeEnabled(layout),
                              highlighted: selection.highlighted, menuTarget: selection.stage == .menu ? selection.target : nil, menuActions: selectionMenuActions(),
                              focusedTarget: $focusedTarget, menuFocused: $menuFocused,
                              onSlotTap: { slotTapped($0) }, onAvailableTap: { availableTapped($0) }, onOpenSession: { openItem = $0 },
                              onDismissMenu: { selection.dismissMenu(current: scope) },
                              onOffsetChange: { secondaryCollapsed = $0 > GridConstants.collapseOffset })
            } else {
                fallbackList
            }
        case .useList:
            fallbackList
        }
    }

    @ViewBuilder
    private var weekContent: some View {
        switch model.renderWeek() {
        case .grid(let week):
            WeekGridCanvas(week: week, item: { model.item(id: $0) }, now: Business.now(), highlighted: selection.highlighted,
                           menuTarget: selection.stage == .menu ? selection.target : nil, menuActions: selectionMenuActions(),
                           focusedTarget: $focusedTarget, menuFocused: $menuFocused,
                           onSlotTap: { slotTapped($0) }, onAvailableTap: { availableTapped($0) }, onOpenSession: { openItem = $0 },
                           onDismissMenu: { selection.dismissMenu(current: scope) }, onDayTap: onDay, onWeekSwipe: { move($0) })
            .padding(.top, 10)
        case .useList:
            weekFallbackList
        }
    }

    private var fallbackList: some View {
        List {
            ForEach((model.calendar.displayValue?.days.first { $0.date == date }?.items ?? []).filter { coachScope.keepsItem($0) }) { item in CalendarItemRow(item: item) }
        }
        .listStyle(.plain)
    }

    private var weekFallbackList: some View {
        List {
            ForEach(model.calendar.displayValue?.days ?? []) { day in
                Section(header: SageHeader(day.title)) {
                    ForEach(day.items.filter { coachScope.keepsItem($0) }) { item in CalendarItemRow(item: item) }
                }
            }
        }
        .listStyle(.plain)
    }

    private func selectionMenuActions() -> [DayGridMenuAction] {
        guard let target = selection.target, let day = dayOf(target), let layout = layout(for: day) else { return [] }
        var actions: [DayGridMenuAction] = []
        if createEnabled(layout) {
            actions.append(DayGridMenuAction(id: "make", title: "Make available") { openMake() })
        }
        if blockEnabled(layout) {
            actions.append(DayGridMenuAction(id: "block", title: BlockCopy.title) { openBlock() })
        }
        return actions
    }

    private func slotTapped(_ target: GridTarget) {
        _ = selection.openMenu(on: target, scope: scope, current: scope)
    }

    private func availableTapped(_ target: GridTarget) {
        guard let day = dayOf(target), let layout = layout(for: day) else { return }
        if let current = form, current.kind == .edit || current.kind == .remove, current.phase == .staleNeedsReselect {
            guard let fresh = targeting(layout), let entry = layout.layout.entries.first(where: { $0.fragment?.fragmentId == target.id }),
                  let next = CalendarForm.target(of: entry) else { return }
            _ = form?.reselect(targeting: fresh, target: next)
            return
        }
        guard selection.openSheet(on: target, scope: scope, current: scope) else { return }
        form = nil
        sheetMode = .summary
        presentedTarget = target
    }

    private func openMake() {
        guard let target = selection.target, let day = dayOf(target), let layout = layout(for: day), let fresh = targeting(layout),
              selection.menuAction(current: scope) else { return }
        form = CalendarForm.make(date: day, startingAt: target.start, layout: layout, targeting: fresh)
        sheetMode = .make
        presentedTarget = target
    }

    private func openBlock() {
        guard let target = selection.target, let day = dayOf(target), let layout = layout(for: day), blockEnabled(layout), let fresh = targeting(layout),
              selection.menuAction(current: scope) else { return }
        form = CalendarForm.block(date: day, startingAt: target.start, layout: layout, targeting: fresh)
        sheetMode = .block
        presentedTarget = target
    }

    private func openEdit(_ target: GridTarget) {
        guard let day = dayOf(target),
              let layout = layout(for: day),
              let fresh = targeting(layout),
              let entry = layout.layout.entries.first(where: { $0.fragment?.fragmentId == target.id }),
              let built = CalendarForm.edit(date: day, entry: entry, targeting: fresh) else {
            editError = "This time is no longer there."
            return
        }
        editError = nil
        form = built
        sheetMode = .edit
    }

    private func removeReady(_ target: GridTarget) -> Bool {
        guard let held = form, held.kind == .remove, held.phase == .editing, let day = dayOf(target), let layout = layout(for: day) else { return false }
        return held.saveBlock(layout: layout) == nil
    }

    private func removeTarget(_ target: GridTarget, choice: CalendarForm.RepeatChoice?) async {
        if choice == nil, removeReady(target) {
            await submit()
            return
        }
        guard let day = dayOf(target), let layout = layout(for: day), let fresh = targeting(layout),
              let entry = layout.layout.entries.first(where: { $0.fragment?.fragmentId == target.id }),
              var removal = CalendarForm.remove(date: day, entry: entry, targeting: fresh) else {
            editError = "This time is no longer there."
            return
        }
        if let choice { _ = removal.setRepeat(choice) }
        editError = nil
        form = removal
        sheetMode = .summary
        await submit()
    }

    private func routeToWhatIOffer() {
        closeSheet()
        navigator.open(AppLink.parse("/me/prices"), isProvider: true)
    }

    private var awaitingReselect: Bool {
        guard let current = form else { return false }
        return (current.kind == .edit || current.kind == .remove) && current.phase == .staleNeedsReselect
    }

    private func effectiveTarget() -> GridTarget? {
        if let current = form, current.kind == .edit || current.kind == .remove, let reselected = current.target {
            return GridTarget(kind: .available, id: reselected.fragmentId, start: reselected.visible.startsAt, end: reselected.visible.endsAt)
        }
        return selection.target ?? presentedTarget
    }

    private func refreshDraft() {
        guard var working = form, working.kind == .make || working.kind == .block else { return }
        let outcome = working.refresh(layout: layout(for: working.date), scope: scope)
        if outcome != .notStale { form = working }
    }

    private func submit() async {
        guard var working = form, let begun = write.begin(form: &working, model: model, scope: scope) else { return }
        form = working
        let result: Result<AvailabilityWriteResult, APIError>
        switch begun.request {
        case .add(let input): result = await attempt { () async throws(APIError) in try await session.api.run(.addAvailability, input) }
        case .edit(let input): result = await attempt { () async throws(APIError) in try await session.api.run(.editAvailability, input) }
        case .remove(let input): result = await attempt { () async throws(APIError) in try await session.api.run(.removeAvailability, input) }
        case .block(let input): result = await attempt { () async throws(APIError) in try await session.api.run(.blockTime, input) }
        }
        var updated = form ?? working
        let outcome = write.finish(begun.ticket, result: result, current: scope, cancelled: Task.isCancelled, form: &updated, model: &model)
        if form != nil { form = updated }
        switch outcome {
        case .applied:
            await fetch(scope, role: role)
            if let line = form?.successLine { toasts.success(line) }
            closeSheet()
        case .refused:
            await fetch(scope, role: role)
        case .failed(let error):
            session.handle(error)
            await fetch(scope, role: role)
        case .dropped:
            break
        }
    }

    private var sheetBinding: Binding<Bool> {
        Binding(get: { selection.stage == .sheet }, set: { shown in if !shown { closeSheet() } })
    }

    private func clearSheetState() {
        form = nil
        editError = nil
        sheetMode = .summary
        presentedTarget = nil
    }

    private func sheetDismissed() {
        guard selection.stage != .sheet else { return }
        clearSheetState()
    }

    private func closeSheet() {
        guard let closed = selection.finalClose(current: scope) else { return }
        focusedTarget = GridFocus.restoreTarget(original: closed, visible: visibleTargets())
    }

    private func visibleTargets() -> [GridTarget] {
        var targets: [GridTarget] = []
        for day in model.dates {
            guard let layout = layout(for: day) else { continue }
            let available = layout.layout.entries.compactMap { entry -> GridTarget? in
                guard entry.kind == .available, let fragment = entry.fragment else { return nil }
                return GridTarget(kind: .available, id: fragment.fragmentId, start: entry.start, end: entry.end)
            }
            targets += candidates(layout) + available
        }
        return targets
    }

    private func setDate(_ target: String) {
        date = target
        onDate(date)
    }

    private func move(_ steps: Int) {
        date = CalendarDates.add(view == .day ? steps : steps * 7, to: date)
        onDate(date)
    }

    private func fetch(_ started: CalendarScope, role requested: AvailabilityRole?) async {
        guard let ticket = model.begin(scope: started, role: requested) else { return }
        let requests = model.requests(for: ticket)
        let availability = await attempt { () async throws(APIError) in try await session.api.run(.listAvailability, requests.availability) }
        switch availability {
        case .success(let read): _ = model.applyAvailability(read, ticket: ticket, current: scope, cancelled: Task.isCancelled)
        case .failure(let error): if model.failAvailability(error, ticket: ticket, current: scope, cancelled: Task.isCancelled) { session.handle(error) }
        }
        let calendar = await attempt { () async throws(APIError) in try await session.api.run(.getCoachDays, requests.calendar) }
        switch calendar {
        case .success(let days): _ = model.applyCalendar(days, ticket: ticket, current: scope, cancelled: Task.isCancelled)
        case .failure(let error): if model.failCalendar(error, ticket: ticket, current: scope, cancelled: Task.isCancelled) { session.handle(error) }
        }
        refreshDraft()
    }

    private func load() async {
        let started = scope
        await fetch(started, role: role)
        if role == nil, model.availability.knownValue?.prerequisite?.reason == .roleRequired {
            role = .private
            await fetch(started, role: .private)
        }
    }
}
