import SwiftUI
import VamoKit

enum CalendarGridFlag {
    static let key = "VamoCalendarGrid"
    static var enabled: Bool { UserDefaults.standard.bool(forKey: key) }
}

private struct GridViewport: Equatable {
    var offset: CGFloat = 0
    var height: CGFloat = 0
}

private struct GridOffsetKey: PreferenceKey {
    static let defaultValue: CGFloat = 0
    static func reduce(value: inout CGFloat, nextValue: () -> CGFloat) { value = nextValue() }
}

private enum GridLayoutConstants {
    static let gutter: CGFloat = 64
    static let menuWidth: CGFloat = 220
    static let menuRow: CGFloat = 48
}

struct DayGridMenuAction: Identifiable {
    let id: String
    let title: String
    let run: () -> Void
}

struct DayGridCanvas: View {
    let layout: DayGridLayout
    let items: [String: CalendarItem]
    let candidates: [GridTarget]
    let highlighted: GridTarget?
    let menuTarget: GridTarget?
    let menuActions: [DayGridMenuAction]
    let focusedSlot: AccessibilityFocusState<GridTarget?>.Binding
    let menuFocused: AccessibilityFocusState<Bool>.Binding
    let onSlotTap: (GridTarget) -> Void
    let onDismissMenu: () -> Void

    @State private var viewport = GridViewport()

    private var metrics: DayGridMetrics { DayGridMetrics(layout: layout) }
    private var labels: RepeatedHourLabels? { RepeatedHourLabels(identifier: layout.timeZoneId) }

    private func rangeText(_ start: Date, _ end: Date) -> String {
        labels?.range(from: start, to: end) ?? "\(VamoFormat.time(start, timeZone: layout.timeZoneId)) – \(VamoFormat.time(end, timeZone: layout.timeZoneId))"
    }

    private func gutterText(_ row: GridHourRow) -> String { labels?.label(row.label, at: row.start) ?? row.label }

    var body: some View {
        GeometryReader { outer in
            ScrollView {
                ZStack(alignment: .topLeading) {
                    hourRows
                    slotButtons(width: outer.size.width)
                    entryBlocks(width: outer.size.width)
                    if menuTarget != nil, !menuActions.isEmpty { dismissLayer; menu(width: outer.size.width) }
                }
                .frame(height: metrics.contentHeight)
                .background(GeometryReader { proxy in
                    Color.clear.preference(key: GridOffsetKey.self, value: -proxy.frame(in: .named("daygrid.scroll")).minY)
                })
            }
            .coordinateSpace(name: "daygrid.scroll")
            .onPreferenceChange(GridOffsetKey.self) { viewport.offset = $0 }
            .onChange(of: outer.size.height, initial: true) { _, height in viewport.height = height }
        }
        .accessibilityIdentifier("calendar.dayGrid")
    }

    private var hourRows: some View {
        VStack(spacing: 0) {
            ForEach(Array(layout.rows.enumerated()), id: \.element.id) { _, row in
                HStack(alignment: .top, spacing: 0) {
                    Text(gutterText(row))
                        .font(.caption2).foregroundStyle(.secondary)
                        .frame(width: GridLayoutConstants.gutter, alignment: .trailing)
                        .padding(.trailing, 6)
                        .accessibilityHidden(true)
                    Rectangle().fill(Color.secondary.opacity(0.25)).frame(height: 1)
                }
                .frame(height: metrics.hourHeight, alignment: .top)
            }
        }
    }

    private func slotButtons(width: CGFloat) -> some View {
        ForEach(candidates, id: \.start) { target in
            if let index = layout.rows.firstIndex(where: { $0.start == target.start }) {
                let isSelected = highlighted == target
                Button { onSlotTap(target) } label: {
                    RoundedRectangle(cornerRadius: 6)
                        .fill(isSelected ? Color.accentColor.opacity(0.18) : Color.clear)
                        .overlay(RoundedRectangle(cornerRadius: 6).stroke(isSelected ? Color.accentColor : Color.clear, lineWidth: 2))
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .frame(width: max(0, width - GridLayoutConstants.gutter - 8), height: metrics.hourHeight - 2)
                .offset(x: GridLayoutConstants.gutter + 4, y: metrics.slotTop(atRow: index) + 1)
                .accessibilityLabel(rangeText(target.start, target.end))
                .accessibilityAddTraits(isSelected ? .isSelected : [])
                .accessibilityFocused(focusedSlot, equals: target)
                .accessibilityIdentifier("calendar.slot")
            }
        }
    }

    private func entryBlocks(width: CGFloat) -> some View {
        let contentWidth = max(0, width - GridLayoutConstants.gutter - 8)
        return ForEach(layout.entries) { entry in
            let frame = metrics.frame(for: entry)
            let columnWidth = contentWidth / CGFloat(max(1, entry.columnCount))
            let item = items[entry.sourceId]
            entryBody(entry, item: item)
                .frame(width: max(0, columnWidth - 3), height: max(0, frame.height - 2), alignment: .topLeading)
                .offset(x: GridLayoutConstants.gutter + 4 + columnWidth * CGFloat(entry.column), y: frame.top + 1)
        }
    }

    @ViewBuilder
    private func entryBody(_ entry: GridEntry, item: CalendarItem?) -> some View {
        let tint: Color = entry.kind == .busy ? .gray : (item.map { KindStyle($0.kind).color } ?? .accentColor)
        let card = VStack(alignment: .leading, spacing: 1) {
            Text(entry.visibleLabel).font(.caption.weight(.semibold)).strikethrough(entry.cancelled).lineLimit(1)
            Text(entry.timeText).font(.caption2).foregroundStyle(.secondary).lineLimit(1)
        }
        .padding(.horizontal, 6).padding(.vertical, 3)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .background(tint.opacity(entry.kind == .busy ? 0.18 : 0.22), in: RoundedRectangle(cornerRadius: 6))
        .overlay(alignment: .leading) { RoundedRectangle(cornerRadius: 2).fill(tint).frame(width: 3) }
        .opacity(entry.cancelled ? 0.6 : 1)
        if entry.kind == .booked, let link = item?.appLink {
            NavigationLink(value: link) { card }
                .buttonStyle(.plain)
                .accessibilityLabel(entry.accessibilityLabel)
                .accessibilityIdentifier("calendar.gridItem")
        } else {
            card
                .accessibilityElement(children: .ignore)
                .accessibilityLabel(entry.accessibilityLabel)
                .accessibilityIdentifier(entry.kind == .busy ? "calendar.gridBusy" : "calendar.gridItem")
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
            let height = GridLayoutConstants.menuRow * Double(menuActions.count) + 8
            let placement = AnchoredMenu.place(slotTop: slotTop, slotBottom: slotTop + metrics.hourHeight, menuHeight: height,
                                               visibleTop: viewport.offset, visibleBottom: viewport.offset + viewport.height)
            VStack(spacing: 0) {
                ForEach(Array(menuActions.enumerated()), id: \.element.id) { position, action in
                    if position == 0 {
                        Button(action.title, action: action.run)
                            .frame(maxWidth: .infinity, minHeight: GridLayoutConstants.menuRow, alignment: .leading)
                            .accessibilityFocused(menuFocused)
                    } else {
                        Divider()
                        Button(action.title, action: action.run)
                            .frame(maxWidth: .infinity, minHeight: GridLayoutConstants.menuRow, alignment: .leading)
                    }
                }
            }
            .padding(.horizontal, 14).padding(.vertical, 4)
            .frame(width: GridLayoutConstants.menuWidth)
            .background(.regularMaterial, in: RoundedRectangle(cornerRadius: 12))
            .shadow(radius: 8, y: 2)
            .offset(x: min(max(GridLayoutConstants.gutter, width - GridLayoutConstants.menuWidth - 12), GridLayoutConstants.gutter + 12), y: placement.y)
            .accessibilityElement(children: .contain)
            .accessibilityIdentifier("calendar.slotMenu")
            .onAppear { menuFocused.wrappedValue = true }
        }
    }
}

struct CalendarDayGridScreen<Sheet: View>: View {
    @State var date: String
    var canCreate = false
    var makeAvailable: ((GridTarget) -> Void)?
    var blockTime: ((GridTarget) -> Void)?
    @ViewBuilder let sheet: (GridTarget) -> Sheet

    @Environment(SessionStore.self) private var session
    @State private var day = CalendarDaySession()
    @State private var dayTitle: String?
    @State private var selection = GridSelection()
    @State private var advertised: DayBounds?
    @AccessibilityFocusState private var focusedSlot: GridTarget?
    @AccessibilityFocusState private var menuFocused: Bool

    private var scope: CalendarScope {
        let confirmed = session.account != nil && session.confirmedGeneration == session.signInGeneration
        return CalendarScope(userId: confirmed ? session.account?.userId : nil, signInGeneration: session.signInGeneration,
                             providerKey: session.account?.providerId ?? "", date: date, view: .day)
    }

    var body: some View {
        VStack(spacing: 0) {
            header
            content
        }
        .task(id: scope) { await load() }
        .onChange(of: scope) { _, current in
            selection.scopeChanged(current: current)
            day.scopeChanged(current: current)
        }
        .sheet(isPresented: sheetBinding) {
            if let target = selection.target { sheet(target) }
        }
    }

    private var header: some View {
        HStack {
            Button { move(-1) } label: { Image(systemName: "chevron.left").frame(width: 44, height: 44) }
                .accessibilityLabel("Previous day")
            Spacer()
            Text(dayTitle ?? date).font(.headline).accessibilityAddTraits(.isHeader).accessibilityIdentifier("calendar.dayTitle")
            Spacer()
            Button { move(1) } label: { Image(systemName: "chevron.right").frame(width: 44, height: 44) }
                .accessibilityLabel("Next day")
        }
        .padding(.horizontal, 8)
    }

    @ViewBuilder
    private var content: some View {
        switch day.render(advertised: advertised) {
        case .layout(let layout, _):
            let items = Dictionary(uniqueKeysWithValues: (day.items.displayValue ?? []).map { ($0.id, $0) })
            let candidates = canCreate ? DayGridMetrics(layout: layout).emptySlots(entries: layout.entries, now: Date()) : []
            DayGridCanvas(layout: layout, items: items, candidates: candidates, highlighted: selection.highlighted,
                          menuTarget: selection.stage == .menu ? selection.target : nil, menuActions: menuActions,
                          focusedSlot: $focusedSlot, menuFocused: $menuFocused,
                          onSlotTap: { target in _ = selection.openMenu(on: target, scope: scope, current: scope) },
                          onDismissMenu: { selection.dismissMenu(current: scope) })
        case .useList:
            List {
                ForEach(day.items.displayValue ?? []) { item in CalendarItemRow(item: item) }
            }
            .listStyle(.plain)
        }
    }

    private var menuActions: [DayGridMenuAction] {
        var actions: [DayGridMenuAction] = []
        if let makeAvailable {
            actions.append(DayGridMenuAction(id: "make", title: "Make available") {
                guard let target = selection.target else { return }
                if selection.menuAction(current: scope) { makeAvailable(target) }
            })
        }
        if let blockTime {
            actions.append(DayGridMenuAction(id: "block", title: "Block this time") {
                guard let target = selection.target else { return }
                selection.dismissMenu(current: scope)
                blockTime(target)
            })
        }
        return actions
    }

    private var sheetBinding: Binding<Bool> {
        Binding(
            get: { selection.stage == .sheet },
            set: { shown in
                guard !shown, let closed = selection.finalClose(current: scope) else { return }
                focusedSlot = GridFocus.restoreTarget(original: closed, visible: visibleTargets())
            })
    }

    private func visibleTargets() -> [GridTarget] {
        guard case .layout(let layout, _) = day.render(advertised: advertised), canCreate else { return [] }
        return DayGridMetrics(layout: layout).emptySlots(entries: layout.entries, now: Date())
    }

    private func move(_ days: Int) {
        date = CalendarDates.add(days, to: date)
        dayTitle = nil
    }

    private func load() async {
        let started = scope
        guard let ticket = day.begin(scope: started) else { return }
        do throws(APIError) {
            let days = try await session.api.run(.calendarDays, DateRangeInput(from: started.date, to: started.date))
            if day.apply(days, ticket: ticket, current: scope, cancelled: Task.isCancelled) {
                dayTitle = days.days.first { $0.date == started.date }?.title
            }
        } catch {
            if day.fail(error, ticket: ticket, current: scope, cancelled: Task.isCancelled) { session.handle(error) }
        }
    }
}
