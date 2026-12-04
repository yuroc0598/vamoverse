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

private enum GridConstants {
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
    let onDismissMenu: () -> Void

    @State private var viewport = GridViewport()

    private var layout: DayGridLayout { model.layout }
    private var metrics: DayGridMetrics { DayGridMetrics(layout: layout) }

    var body: some View {
        GeometryReader { outer in
            ScrollView {
                ZStack(alignment: .topLeading) {
                    hourRows
                    slotButtons(width: outer.size.width)
                    entryBlocks(width: outer.size.width)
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
            .onPreferenceChange(GridOffsetKey.self) { viewport.offset = $0 }
            .onChange(of: outer.size.height, initial: true) { _, height in viewport.height = height }
        }
        .accessibilityIdentifier("calendar.dayGrid")
    }

    private var hourRows: some View {
        VStack(spacing: 0) {
            ForEach(layout.rows) { row in
                HStack(alignment: .top, spacing: 0) {
                    Text(gutter[row.offsetMinutes] ?? row.label)
                        .font(.caption2).foregroundStyle(.secondary)
                        .frame(width: GridConstants.gutter, alignment: .trailing)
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
                .frame(width: max(0, width - GridConstants.gutter - 8), height: metrics.hourHeight - 2)
                .offset(x: GridConstants.gutter + 4, y: metrics.slotTop(atRow: index) + 1)
                .accessibilityLabel(GridTimeText.slot(target.start, target.end, timeZoneId: model.timezone))
                .accessibilityAddTraits(isSelected ? .isSelected : [])
                .accessibilityFocused(focusedTarget, equals: target)
                .accessibilityIdentifier("calendar.slot")
            }
        }
    }

    private func target(for entry: GridEntry) -> GridTarget? {
        guard entry.kind == .available, let fragment = entry.fragment else { return nil }
        return GridTarget(kind: .available, id: fragment.fragmentId, start: entry.start, end: entry.end)
    }

    private func entryBlocks(width: CGFloat) -> some View {
        let contentWidth = max(0, width - GridConstants.gutter - 8)
        return ForEach(layout.entries) { entry in
            let frame = metrics.frame(for: entry)
            let columnWidth = contentWidth / CGFloat(max(1, entry.columnCount))
            entryView(entry)
                .frame(width: max(0, columnWidth - 3), height: max(0, frame.height - 2), alignment: .topLeading)
                .offset(x: GridConstants.gutter + 4 + columnWidth * CGFloat(entry.column), y: frame.top + 1)
        }
    }

    @ViewBuilder
    private func entryView(_ entry: GridEntry) -> some View {
        let spoken = GridTimeText.spoken(of: entry, timeZoneId: model.timezone)
        let card = entryCard(entry)
        switch entry.kind {
        case .available:
            if tappableAvailable, let target = target(for: entry) {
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
            if let link = item(entry.sourceId)?.appLink {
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

    private func entryCard(_ entry: GridEntry) -> some View {
        let linked = (entry.kind == .booked || entry.kind == .occupied) ? item(entry.sourceId) : nil
        let tint: Color = switch entry.kind {
        case .available: .green
        case .busy: .gray
        case .occupied: linked.map { KindStyle($0.kind).color } ?? .gray
        case .booked: linked.map { KindStyle($0.kind).color } ?? .accentColor
        }
        return VStack(alignment: .leading, spacing: 1) {
            Text(entry.visibleLabel).font(.caption.weight(.semibold)).strikethrough(entry.cancelled).lineLimit(1)
            Text(GridTimeText.range(of: entry, timeZoneId: model.timezone)).font(.caption2).foregroundStyle(.secondary).lineLimit(1)
        }
        .padding(.horizontal, 6).padding(.vertical, 3)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .background(tint.opacity(entry.kind == .available ? 0.08 : 0.2), in: RoundedRectangle(cornerRadius: 6))
        .overlay {
            if entry.kind == .available {
                RoundedRectangle(cornerRadius: 6).strokeBorder(tint, style: StrokeStyle(lineWidth: 1.5, dash: [5, 3]))
            } else {
                RoundedRectangle(cornerRadius: 2).fill(tint).frame(width: 3).frame(maxWidth: .infinity, alignment: .leading)
            }
        }
        .overlay {
            if let target = target(for: entry), highlighted == target {
                RoundedRectangle(cornerRadius: 6).stroke(Color.accentColor, lineWidth: 2)
            }
        }
        .opacity(entry.cancelled ? 0.6 : 1)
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
            VStack(spacing: 0) {
                ForEach(Array(menuActions.enumerated()), id: \.element.id) { position, action in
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
            .frame(width: GridConstants.menuWidth)
            .background(.regularMaterial, in: RoundedRectangle(cornerRadius: 12))
            .shadow(radius: 8, y: 2)
            .offset(x: min(max(GridConstants.gutter, width - GridConstants.menuWidth - 12), GridConstants.gutter + 12), y: placement.y)
            .accessibilityElement(children: .contain)
            .accessibilityIdentifier("calendar.slotMenu")
            .onAppear { menuFocused.wrappedValue = true }
        }
    }
}

struct CalendarDayGridScreen: View {
    @State var date: String
    var makeAvailable: ((GridTarget, DayModelLayout) -> Void)?
    var blockTime: ((GridTarget, DayModelLayout) -> Void)?

    @Environment(SessionStore.self) private var session
    @State private var model = CalendarModel()
    @State private var role: AvailabilityRole?
    @State private var selection = GridSelection()
    @AccessibilityFocusState private var focusedTarget: GridTarget?
    @AccessibilityFocusState private var menuFocused: Bool

    private var scope: CalendarScope {
        let confirmed = session.account != nil && session.confirmedGeneration == session.signInGeneration
        return CalendarScope(userId: confirmed ? session.account?.userId : nil, signInGeneration: session.signInGeneration,
                             providerKey: session.account?.providerId ?? "", date: date, view: .day)
    }

    private var dayTitle: String { model.calendar.displayValue?.days.first { $0.date == date }?.title ?? date }

    var body: some View {
        VStack(spacing: 0) {
            header
            content
        }
        .task(id: scope) { await load() }
        .onChange(of: scope) { _, current in
            selection.scopeChanged(current: current)
            model.scopeChanged(current: current)
        }
        .sheet(isPresented: sheetBinding) {
            if let target = selection.target { AvailableSummarySheet(target: target, layout: renderedLayout) }
        }
    }

    private var header: some View {
        HStack {
            Button { move(-1) } label: { Image(systemName: "chevron.left").frame(width: 44, height: 44) }
                .accessibilityLabel("Previous day")
            Spacer()
            Text(dayTitle).font(.headline).accessibilityAddTraits(.isHeader).accessibilityIdentifier("calendar.dayTitle")
            Spacer()
            Button { move(1) } label: { Image(systemName: "chevron.right").frame(width: 44, height: 44) }
                .accessibilityLabel("Next day")
        }
        .padding(.horizontal, 8)
    }

    private var renderedLayout: DayModelLayout? {
        if case .layout(let layout) = model.renderDay(date) { return layout }
        return nil
    }

    private func createEnabled(_ layout: DayModelLayout) -> Bool { layout.controls.create == .enabled }

    private func changeEnabled(_ layout: DayModelLayout) -> Bool { layout.controls.edit == .enabled || layout.controls.remove == .enabled }

    private func candidates(_ layout: DayModelLayout) -> [GridTarget] {
        createEnabled(layout) ? DayGridMetrics(layout: layout.layout).emptySlots(entries: layout.layout.entries, now: Date()) : []
    }

    @ViewBuilder
    private var content: some View {
        switch model.renderDay(date) {
        case .layout(let layout):
            if let gutter = GutterLabels.labels(for: layout.layout.rows, timeZoneId: layout.timezone) {
                DayGridCanvas(model: layout, gutter: gutter, item: { model.item(id: $0) }, candidates: candidates(layout), tappableAvailable: changeEnabled(layout),
                              highlighted: selection.highlighted, menuTarget: selection.stage == .menu ? selection.target : nil, menuActions: menuActions(layout),
                              focusedTarget: $focusedTarget, menuFocused: $menuFocused,
                              onSlotTap: { target in _ = selection.openMenu(on: target, scope: scope, current: scope) },
                              onAvailableTap: { target in _ = selection.openSheet(on: target, scope: scope, current: scope) },
                              onDismissMenu: { selection.dismissMenu(current: scope) })
            } else {
                fallbackList
            }
        case .useList:
            fallbackList
        }
    }

    private var fallbackList: some View {
        List {
            ForEach(model.calendar.displayValue?.days.first { $0.date == date }?.items ?? []) { item in CalendarItemRow(item: item) }
        }
        .listStyle(.plain)
    }

    private func menuActions(_ layout: DayModelLayout) -> [DayGridMenuAction] {
        var actions: [DayGridMenuAction] = []
        if createEnabled(layout), let makeAvailable {
            actions.append(DayGridMenuAction(id: "make", title: "Make available") {
                guard let target = selection.target else { return }
                if selection.menuAction(current: scope) { makeAvailable(target, layout) }
            })
        }
        if createEnabled(layout), let blockTime {
            actions.append(DayGridMenuAction(id: "block", title: "Block this time") {
                guard let target = selection.target else { return }
                selection.dismissMenu(current: scope)
                blockTime(target, layout)
            })
        }
        return actions
    }

    private var sheetBinding: Binding<Bool> {
        Binding(
            get: { selection.stage == .sheet },
            set: { shown in
                guard !shown, let closed = selection.finalClose(current: scope) else { return }
                focusedTarget = GridFocus.restoreTarget(original: closed, visible: visibleTargets())
            })
    }

    private func visibleTargets() -> [GridTarget] {
        guard let layout = renderedLayout else { return [] }
        let available = layout.layout.entries.compactMap { entry -> GridTarget? in
            guard entry.kind == .available, let fragment = entry.fragment else { return nil }
            return GridTarget(kind: .available, id: fragment.fragmentId, start: entry.start, end: entry.end)
        }
        return candidates(layout) + available
    }

    private func move(_ days: Int) {
        date = CalendarDates.add(days, to: date)
    }

    private func fetch(_ started: CalendarScope, role requested: AvailabilityRole?) async {
        guard let ticket = model.begin(scope: started, role: requested) else { return }
        let requests = model.requests(for: ticket)
        let availability = await attempt { () async throws(APIError) in try await session.api.run(.availabilityDays, requests.availability) }
        switch availability {
        case .success(let read): _ = model.applyAvailability(read, ticket: ticket, current: scope, cancelled: Task.isCancelled)
        case .failure(let error): if model.failAvailability(error, ticket: ticket, current: scope, cancelled: Task.isCancelled) { session.handle(error) }
        }
        let calendar = await attempt { () async throws(APIError) in try await session.api.run(.calendarDays, requests.calendar) }
        switch calendar {
        case .success(let days): _ = model.applyCalendar(days, ticket: ticket, current: scope, cancelled: Task.isCancelled)
        case .failure(let error): if model.failCalendar(error, ticket: ticket, current: scope, cancelled: Task.isCancelled) { session.handle(error) }
        }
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

struct AvailableSummarySheet: View {
    let target: GridTarget
    let layout: DayModelLayout?

    @Environment(\.dismiss) private var dismiss

    private var entry: GridEntry? { layout?.layout.entries.first { $0.fragment?.fragmentId == target.id } }

    var body: some View {
        NavigationStack {
            VStack(alignment: .leading, spacing: 12) {
                if let entry, let layout {
                    Text(GridTimeText.range(of: entry, timeZoneId: layout.timezone)).font(.headline)
                    if entry.fragment?.recurrence == .weekly { Text("Every week").foregroundStyle(.secondary) }
                    if let court = entry.fragment?.courtName { Text(court).foregroundStyle(.secondary) }
                }
                Spacer()
            }
            .padding()
            .frame(maxWidth: .infinity, alignment: .leading)
            .navigationTitle(GridCopy.available)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } } }
        }
        .accessibilityIdentifier("calendar.availableSheet")
    }
}
