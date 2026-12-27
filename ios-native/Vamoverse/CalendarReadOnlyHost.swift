import SwiftUI
import UIKit
import VamoKit

private struct SheetScrollTracker: UIViewRepresentable {
    var onOffset: (CGFloat) -> Void
    func makeCoordinator() -> Coordinator { Coordinator(onOffset: onOffset) }
    func makeUIView(context: Context) -> TrackerView {
        let view = TrackerView()
        view.backgroundColor = .clear
        view.isUserInteractionEnabled = false
        view.coordinator = context.coordinator
        return view
    }
    func updateUIView(_ uiView: TrackerView, context: Context) {
        context.coordinator.onOffset = onOffset
    }
    final class Coordinator: NSObject {
        var onOffset: (CGFloat) -> Void
        weak var scroll: UIScrollView?
        var baseY: CGFloat?
        init(onOffset: @escaping (CGFloat) -> Void) {
            self.onOffset = onOffset
            super.init()
        }
        func attach(_ scrollView: UIScrollView) {
            guard scroll == nil else { return }
            scroll = scrollView
            scrollView.addObserver(self, forKeyPath: "contentOffset", options: [.new, .initial], context: nil)
            onOffset(0)
        }
        override func observeValue(forKeyPath keyPath: String?, of object: Any?, change: [NSKeyValueChangeKey: Any]?, context: UnsafeMutableRawPointer?) {
            guard keyPath == "contentOffset", let point = (change?[.newKey] as? NSValue)?.cgPointValue else { return }
            if baseY == nil { baseY = point.y }
            onOffset(point.y - (baseY ?? 0))
        }
        deinit {
            scroll?.removeObserver(self, forKeyPath: "contentOffset")
        }
    }
    final class TrackerView: UIView {
        weak var coordinator: Coordinator?
        override func didMoveToWindow() {
            super.didMoveToWindow()
            guard window != nil, coordinator?.scroll == nil else { return }
            var ancestor: UIView? = superview
            while let view = ancestor {
                if let scroll = view as? UIScrollView { coordinator?.attach(scroll); return }
                ancestor = view.superview
            }
        }
    }
}

struct PlayerRangeHost: View {
    let tab: CalendarViewTab
    let anchor: String
    @Binding var choice: CalendarChipChoice
    let onAnchor: (String) -> Void
    let onDay: (String) -> Void
    var todayToken: Int = 0

    @Environment(SessionStore.self) private var session
    @Environment(\.scenePhase) private var scenePhase
    @State private var read = ScopedRead<Snapshot>()
    @State private var loadError: APIError?
    @State private var scrollNow = 0
    @State private var monthDay: String?
    @State private var roCollapsed = false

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
        .onChange(of: todayToken) { _, _ in goToday() }
    }

    private func goToday() {
        let today = read.value?.result.today ?? anchor
        onAnchor(today)
        if tab == .month { monthDay = today }
        scrollNow += 1
    }

    @ViewBuilder private func content(_ snapshot: Snapshot, viewer: String) -> some View {
        let scope = CalendarAgendaScope(snapshot.result, viewer: viewer)
        let selected = choice.selected(in: scope)
        let month = CalendarAgenda.month(CalendarAgenda.monthStart(anchor), today: scope.today, items: scope.visibleItems(selected), zone: snapshot.zone)
        let shownMonth = CalendarAgenda.monthStart(anchor)
        let shownDay: String = {
            if let day = monthDay, CalendarAgenda.monthStart(day) == shownMonth { return day }
            if shownMonth == CalendarAgenda.monthStart(scope.today) { return scope.today }
            return shownMonth
        }()
        VStack(spacing: 0) {
            EPGreenRegion {
                VStack(alignment: .leading, spacing: 8) {
                    AgendaChipBar(scope: scope, choice: $choice)
                    switch tab {
                    case .month:
                        AgendaMonthView(model: month, today: scope.today, anchor: CalendarAgenda.monthStart(anchor), onMove: { monthDay = nil; onAnchor($0) }, onDate: { tapped in monthDay = tapped }, selectedDay: shownDay, part: .header)
                    case .week:
                        ReadOnlyWeekView(scope: scope, selected: selected, zone: snapshot.zone, date: anchor, onDate: onAnchor, onDay: onDay, part: .header, todayTick: scrollNow)
                    case .day, .list:
                        ReadOnlyDayView(scope: scope, selected: selected, zone: snapshot.zone, date: anchor, onDate: onAnchor, part: .header, hideStrip: roCollapsed)
                    }
                }
                .animation(.easeInOut(duration: 0.2), value: roCollapsed)
            }
            EPSheet {
                ScrollViewReader { proxy in
                ScrollView {
                    VStack(spacing: 0) {
                        switch tab {
                        case .month:
                            AgendaMonthView(model: month, today: scope.today, anchor: CalendarAgenda.monthStart(anchor), onMove: { monthDay = nil; onAnchor($0) }, onDate: { tapped in monthDay = tapped }, selectedDay: shownDay, part: .grid)
                            MonthDayDetails(date: shownDay, items: scope.visibleItems(selected).filter { $0.date == shownDay }, zone: snapshot.zone, today: scope.today)
                        case .week:
                            ReadOnlyWeekView(scope: scope, selected: selected, zone: snapshot.zone, date: anchor, onDate: onAnchor, onDay: onDay, part: .sheet, todayTick: scrollNow)
                        case .day, .list:
                            ReadOnlyDayView(scope: scope, selected: selected, zone: snapshot.zone, date: anchor, onDate: onAnchor, part: .sheet)
                        }
                    }
                    .background(SheetScrollTracker { roCollapsed = $0 > ReadOnlyGrid.collapseOffset })
                }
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
            let result = try await session.api.run(.getCalendar, input)
            read.finish(ticket, with: Snapshot(rangeKey: key.rangeKey, zone: zone, result: result), startedFor: key.viewer, current: checkoutScope(session))
        } catch {
            if Task.isCancelled { return }
            session.handle(error)
            if read.owns(ticket, startedFor: key.viewer, current: checkoutScope(session)) { loadError = error }
        }
    }
}
