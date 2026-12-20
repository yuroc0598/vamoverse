import SwiftUI
import VamoKit

struct PlayerRangeHost: View {
    let tab: CalendarViewTab
    let anchor: String
    @Binding var choice: CalendarChipChoice
    let onAnchor: (String) -> Void
    let onDay: (String) -> Void
    var onToday: (() -> Void)? = nil

    @Environment(SessionStore.self) private var session
    @Environment(\.scenePhase) private var scenePhase
    @State private var read = ScopedRead<Snapshot>()
    @State private var loadError: APIError?
    @State private var scrollNow = 0
    @State private var monthDay: String?
    /// Dave strip collapse: sheet scroll state shared with the header part.
    @State private var roCollapsed = false
    /// Item-23: live global origins (grid content top, sheet viewport top);
    /// their difference is pure scroll distance in one stable space.
    @State private var gridTopY: CGFloat = 0
    @State private var viewTopY: CGFloat = 0

    struct Snapshot: Sendable {
        let rangeKey: String
        let zone: String
        let result: CalendarListResult
    }

    private struct LoadKey: Equatable {
        let viewer: String?
        let rangeKey: String
        let version: Int
    }

    private var rangeKey: String {
        tab == .month ? "m:\(CalendarAgenda.monthStart(anchor))" : "w:\(AgendaWeek.start(of: anchor) ?? anchor)"
    }

    private var loadKey: LoadKey { LoadKey(viewer: checkoutScope(session), rangeKey: rangeKey, version: session.dataVersion) }

    /// Item-23: both origins share .global, so their difference is scroll only.
    private func updateCollapseFromTops() {
        roCollapsed = (viewTopY - gridTopY) > ReadOnlyGrid.collapseOffset
    }

    var body: some View {
        let viewer = checkoutScope(session)
        Group {
            if let snapshot = read.visible(for: viewer), snapshot.rangeKey == rangeKey {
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
                .accessibilityIdentifier("calendar.readonly.error")
            } else {
                EPSheet { ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity).accessibilityLabel("Loading").accessibilityIdentifier("calendar.readonly.loading") }
            }
        }
        .task(id: loadKey) { await load(loadKey) }
        .onChange(of: scenePhase) { _, phase in if phase == .active { Task { await load(loadKey) } } }
        .onChange(of: tab) { _, _ in monthDay = nil; roCollapsed = false }
        .onChange(of: anchor) { _, _ in roCollapsed = false }
    }

    @ViewBuilder private func content(_ snapshot: Snapshot, viewer: String) -> some View {
        let scope = CalendarAgendaScope(snapshot.result, viewer: viewer)
        let selected = choice.selected(in: scope)
        let month = CalendarAgenda.month(CalendarAgenda.monthStart(anchor), today: scope.today, items: scope.visibleItems(selected), zone: snapshot.zone)
        VStack(spacing: 0) {
            EPGreenRegion {
                VStack(alignment: .leading, spacing: 8) {
                    AgendaChipBar(scope: scope, choice: $choice)
                    switch tab {
                    case .month:
                        AgendaMonthView(model: month, today: scope.today, anchor: CalendarAgenda.monthStart(anchor), onMove: { monthDay = nil; onAnchor($0) }, onDate: { tapped in monthDay = tapped }, onToday: { onToday?(); monthDay = scope.today; scrollNow += 1 }, selectedDay: monthDay, onClearDay: { monthDay = nil }, part: .header)
                    case .week:
                        ReadOnlyWeekView(scope: scope, selected: selected, zone: snapshot.zone, date: anchor, onDate: onAnchor, onDay: onDay, part: .header, onToday: { onAnchor(scope.today); scrollNow += 1 }, todayTick: scrollNow)
                    case .day, .list:
                        ReadOnlyDayView(scope: scope, selected: selected, zone: snapshot.zone, date: anchor, onDate: onAnchor, part: .header, onToday: { onAnchor(scope.today); scrollNow += 1 }, hideStrip: roCollapsed)
                    }
                }
                .animation(.easeInOut(duration: 0.2), value: roCollapsed)
            }
            EPSheet {
                ScrollViewReader { proxy in
                ScrollView {
                    VStack(spacing: 0) {
                        Color.clear.frame(height: 0)
                            .background(GeometryReader { gridProxy in
                                Color.clear.preference(key: ReadOnlyOffsetKey.self, value: gridProxy.frame(in: .global).minY)
                            })
                            .accessibilityHidden(true)
                        switch tab {
                        case .month:
                            AgendaMonthView(model: month, today: scope.today, anchor: CalendarAgenda.monthStart(anchor), onMove: { monthDay = nil; onAnchor($0) }, onDate: { tapped in monthDay = tapped }, onToday: { onToday?(); monthDay = scope.today; scrollNow += 1 }, selectedDay: monthDay, onClearDay: { monthDay = nil }, part: .grid)
                            if let day = monthDay {
                                MonthDayDetails(date: day, items: scope.visibleItems(selected).filter { $0.date == day }, zone: snapshot.zone, today: scope.today)
                            }
                        case .week:
                            ReadOnlyWeekView(scope: scope, selected: selected, zone: snapshot.zone, date: anchor, onDate: onAnchor, onDay: onDay, part: .sheet, todayTick: scrollNow)
                        case .day, .list:
                            ReadOnlyDayView(scope: scope, selected: selected, zone: snapshot.zone, date: anchor, onDate: onAnchor, part: .sheet)
                        }
                    }
                }
                .background(GeometryReader { viewProxy in
                    Color.clear.preference(key: ReadOnlyViewTopKey.self, value: viewProxy.frame(in: .global).minY)
                })
                .onPreferenceChange(ReadOnlyOffsetKey.self) { gridTopY = $0; updateCollapseFromTops() }
                .onPreferenceChange(ReadOnlyViewTopKey.self) { viewTopY = $0; updateCollapseFromTops() }
                .onChange(of: scrollNow) {
                    let id = ReadOnlyGrid.now
                    Task { @MainActor in proxy.scrollTo(id, anchor: .top) }
                }
                }
            }
        }
    }

    private func load(_ key: LoadKey) async {
        let ticket = read.begin(for: key.viewer)
        loadError = nil
        let zone = TimeZone.current.identifier
        let input: CalendarListInput? = tab == .month ? CalendarAgenda.monthInput(date: anchor, zone: zone) : AgendaWeek.input(date: anchor, zone: zone)
        guard let input else {
            loadError = APIError(code: "client", message: "Can’t read this calendar’s dates.", status: 0)
            return
        }
        do throws(APIError) {
            let result = try await session.api.run(.calendarList, input)
            read.finish(ticket, with: Snapshot(rangeKey: key.rangeKey, zone: zone, result: result), startedFor: key.viewer, current: checkoutScope(session))
        } catch {
            if Task.isCancelled { return }
            session.handle(error)
            if read.owns(ticket, startedFor: key.viewer, current: checkoutScope(session)) { loadError = error }
        }
    }
}
