import SwiftUI
import UIKit
import VamoKit

enum CalendarDates {
    private static var utc: Calendar {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "UTC")!
        return calendar
    }

    private static func formatter() -> DateFormatter {
        let f = DateFormatter()
        f.calendar = utc
        f.timeZone = utc.timeZone
        f.locale = Locale(identifier: "en_US_POSIX")
        f.dateFormat = "yyyy-MM-dd"
        return f
    }

    static func add(_ days: Int, to date: String) -> String {
        let f = formatter()
        guard let d = f.date(from: date), let moved = utc.date(byAdding: .day, value: days, to: d) else { return date }
        return f.string(from: moved)
    }

    static var phoneToday: String {
        let parts = Business.calendar.dateComponents([.year, .month, .day], from: Business.now())
        return String(format: "%04d-%02d-%02d", parts.year ?? 2000, parts.month ?? 1, parts.day ?? 1)
    }

    static let weekStart = 0

    static func startOfWeek(_ date: String) -> String {
        guard let d = formatter().date(from: date) else { return date }
        let weekday = utc.component(.weekday, from: d) - 1
        return add(-((weekday - weekStart + 7) % 7), to: date)
    }
}

struct AddMenuCopy {
    static func label(for key: String, fallback: String) -> String {
        switch key {
        case "lesson": return "Lesson"
        case "group": return "Group lesson"
        case "hitting": return "Paid hitting"
        case "camp": return "Camp"
        case "tournament": return "Tournament"
        default: return fallback
        }
    }

    static func icon(for key: String, fallback: String) -> String {
        switch key {
        case "lesson": return Self.lessonIconName
        case "group": return "person.3"
        case "hitting": return "tennisball"
        case "camp": return "tent"
        case "tournament": return "trophy"
        default: return fallback.replacingOccurrences(of: ".fill", with: "")
        }
    }

    private static var lessonIconName: String {
        if UIImage(systemName: "tennis.racket") != nil { return "tennis.racket" }
        return "figure.tennis"
    }
}

struct KindStyle {
    let color: Color
    let icon: String

    static func typeColor(_ kind: String) -> Color? {
        switch kind {
        case "lesson": Color(hex: 0x1F5FA8)
        case "group", "group_lesson": Color(hex: 0x6B3FA0)
        case "hitting": Color(hex: 0x8A5A00)
        case "camp": Color(hex: 0x0B6E73)
        case "tournament": Color(hex: 0x93348F)
        default: nil
        }
    }

    /// Color parity (mock VVTYPE fills): full event-type card fills.
    static func typeFill(_ kind: String) -> Color? { typeFillInk(kind)?.fill }

    static func typeInkForFill(_ kind: String) -> Color? { typeFillInk(kind)?.ink }

    static func typeFillInk(_ kind: String) -> (fill: Color, ink: Color)? {
        switch kind {
        case "lesson", "private", "semi_private": (Color(hex: 0xE7F0FB), Color(hex: 0x1F5FA8))
        case "group", "group_lesson", "clinic": (Color(hex: 0xF0EAFA), Color(hex: 0x6B3FA0))
        case "hitting": (Color(hex: 0xFBF1DA), Color(hex: 0x8A5A00))
        case "camp": (Color(hex: 0xDFF3F2), Color(hex: 0x0B6E73))
        case "tournament", "event", "match": (Color(hex: 0xF7E8F6), Color(hex: 0x93348F))
        default: nil
        }
    }

    /// Mock `color-mix(fill 91%, ink)`: the type fill deepened slightly.
    static func typeFillMixed(_ kind: String) -> Color? {
        guard let pair = typeFillInk(kind) else { return nil }
        let a = UIColor(pair.fill), b = UIColor(pair.ink)
        var ar: CGFloat = 0, ag: CGFloat = 0, ab: CGFloat = 0, aa: CGFloat = 0
        var br: CGFloat = 0, bg: CGFloat = 0, bb: CGFloat = 0, ba: CGFloat = 0
        a.getRed(&ar, green: &ag, blue: &ab, alpha: &aa)
        b.getRed(&br, green: &bg, blue: &bb, alpha: &ba)
        let t: CGFloat = 0.09
        return Color(red: ar + (br - ar) * t, green: ag + (bg - ag) * t, blue: ab + (bb - ab) * t)
    }

    init(_ kind: String) {
        switch kind {
        case "lesson": color = Color.epRole(EP.green, dark: .blue); icon = "tennis.racket"
        case "group_lesson": color = Color.epRole(EP.green, dark: .teal); icon = "person.3.fill"
        case "hitting": color = Color.epRole(EP.green, dark: .green); icon = "tennisball.fill"
        case "camp": color = Color.epRole(EP.green, dark: .orange); icon = "tent.fill"
        case "tournament": color = Color.epRole(EP.green, dark: .purple); icon = "trophy.fill"
        default: color = Color.epRole(EP.readable, dark: .gray); icon = "person.crop.circle"
        }
    }
}

extension CalendarTypeFilter {
    var kindKey: String? {
        switch self {
        case .all: nil
        case .private: "lesson"
        case .group: "group"
        case .hitting: "hitting"
        case .camp: "camp"
        case .tournament: "tournament"
        }
    }

    /// Item-2 palette: mock VVTYPE inks (verified identical to `typeColor`)
    /// exposed for the dropdown rows + filtered chip.
    var ink: Color {
        guard let key = kindKey else { return EP.ink }
        return KindStyle.typeColor(key) ?? EP.ink
    }

    /// Item-2 palette: mock VVTYPE fills for the filtered chip.
    var fill: Color {
        switch self {
        case .all: .clear
        case .private: Color(hex: 0xE7F0FB)
        case .group: Color(hex: 0xF0EAFA)
        case .hitting: Color(hex: 0xFBF1DA)
        case .camp: Color(hex: 0xDFF3F2)
        case .tournament: Color(hex: 0xF7E8F6)
        }
    }

    /// Item-2: Tabler glyph per option (mock `vvSymbols`).
    var typeGlyph: VamoTypeGlyphKind {
        switch self {
        case .all: .apps
        case .private: .user
        case .group: .users
        case .hitting: .ballTennis
        case .camp: .tent
        case .tournament: .trophy
        }
    }
}

struct PayTagView: View {
    let tag: PayTag

    var body: some View {
        Text(tag.text)
            .font(.caption2.weight(.semibold))
            .lineLimit(1)
            .fixedSize(horizontal: true, vertical: false)
            .foregroundStyle(EP.ink)
            .padding(.horizontal, 7).padding(.vertical, 2)
            .background(EP.white, in: Capsule())
            .accessibilityIdentifier("calendar.paytag")
    }
}

struct KindTag: View {
    let kind: String
    let label: String

    var body: some View {
        let style = KindStyle(kind)
        Label(label, systemImage: style.icon)
            .font(.caption.weight(.semibold))
            .foregroundStyle(style.color)
            .padding(.horizontal, 8).padding(.vertical, 3)
            .background(style.color.opacity(0.14), in: Capsule())
            .accessibilityIdentifier("calendar.kind")
    }
}

extension CalendarItem {
    /// Build-72 item 3 hole: camp day blocks (eventId, no ses_) must reach the camp day page,
    /// mirroring the E3 list rule — never the live attendance list.
    func appLink(eventDetails: Bool) -> AppLink? {
        if let id = link.sessionId { return .manageSession(id: id) }
        if eventDetails, link.eventId != nil, let dayId = link.dayId { return .manageSession(id: dayId) }
        if let eventId = link.eventId, let dayId = link.dayId { return .eventAttendance(eventId: eventId, dayId: dayId) }
        if let id = link.bookingId { return .booking(id: id, token: nil) }
        if let id = link.registrationId { return .registration(id: id, token: nil) }
        return nil
    }
}

struct CalendarItemCard: View {
    let item: CalendarItem

    var body: some View {
        let style = KindStyle(item.kind)
        HStack(alignment: .top, spacing: 10) {
            RoundedRectangle(cornerRadius: 2).fill(style.color).frame(width: 4)
            VStack(alignment: .leading, spacing: 4) {
                HStack(alignment: .firstTextBaseline) {
                    Text(item.timeText).font(.subheadline.weight(.semibold))
                    Spacer(minLength: 8)
                    if let tag = item.payTag { PayTagView(tag: tag) }
                    KindTag(kind: item.kind, label: item.kindLabel)
                }
                Text(item.title).font(.headline).strikethrough(item.cancelled)
                if let status = item.statusLabel { StatusBadge(text: status, variant: item.cancelled ? "error" : "muted") }
                if let dayText = item.dayText { Text(dayText).font(.caption).foregroundStyle(SagePaint.secondaryText) }
                if let place = item.place { Text(place).font(.subheadline).foregroundStyle(SagePaint.secondaryText) }
                if let who = item.who { Text(who).font(.subheadline) }
                if let notPaid = item.notPaid {
                    Text(notPaid).font(.caption.weight(.medium)).foregroundStyle(SagePaint.attention).accessibilityIdentifier("calendar.notPaid")
                }
                ForEach(item.alerts, id: \.self) { alert in
                    Label(alert, systemImage: "exclamationmark.circle.fill").font(.caption.weight(.medium)).foregroundStyle(SagePaint.attention)
                }
            }
        }
        .padding(.vertical, 4)
        .opacity(item.open || item.cancelled ? 0.6 : 1)
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("calendar.item")
    }
}

struct CalendarItemRow: View {
    let item: CalendarItem
    @State private var showOpen = false
    @Environment(CapabilitiesStore.self) private var capabilities

    var body: some View {
        if item.open, item.link.sessionId != nil {
            Button { showOpen = true } label: { CalendarItemCard(item: item) }
                .buttonStyle(.plain)
                .accessibilityIdentifier("calendar.openAvailable")
                .sheet(isPresented: $showOpen) {
                    AvailableSessionSheet(item: item, done: { showOpen = false })
                }
        } else if let link = item.appLink(eventDetails: capabilities.enabled(.eventDetails)) {
            NavigationLink(value: link) { CalendarItemCard(item: item) }
        } else {
            CalendarItemCard(item: item)
        }
    }
}

struct AvailableSessionSheet: View {
    let item: CalendarItem
    let done: () -> Void
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @State private var view: SessionView?
    @State private var editing = false
    @State private var start = Date()
    @State private var end = Date()
    @State private var saving = false
    @State private var confirmingRemove = false
    @State private var courts: [Court] = []
    @State private var courtId = ""
    @State private var courtPlace = ""
    @State private var repeatWeekly = false

    private var line: String {
        [item.dayText, item.timeText].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " · ")
    }

    var body: some View {
        VStack(spacing: 0) {
            EPModalTitleBand(title: "Available", close: done)
            VStack(alignment: .leading, spacing: 12) {
                Text(line).font(.headline).accessibilityIdentifier("calendar.openAvailable.line")
                if view?.oneTime != true { Text("Every week").foregroundStyle(SagePaint.secondaryText).accessibilityIdentifier("calendar.openAvailable.weekly") }
                Button("Edit time") { editing = true }
                    .buttonStyle(.bordered).frame(maxWidth: .infinity)
                    .accessibilityIdentifier("calendar.openAvailable.edit")
                Button(role: .destructive) {
                    if view?.oneTime != true { confirmingRemove = true } else { Task { await remove() } }
                } label: { Text("Remove").foregroundStyle(SagePaint.destructive) }
                    .buttonStyle(.bordered).frame(maxWidth: .infinity)
                    .accessibilityIdentifier("calendar.openAvailable.remove")
                Spacer()
            }
            .padding()
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .accessibilityIdentifier("calendar.openAvailableSheet")
        .task { await load() }
        .confirmationDialog("Remove available time?", isPresented: $confirmingRemove, titleVisibility: .visible) {
            Button("Just this time", role: .destructive) { Task { await remove() } }
            Button("Every week", role: .destructive) { Task { await removeSeries() } }
            Button("Back", role: .cancel) {}
        }
        .sheet(isPresented: $editing) {
            VStack(spacing: 0) {
                EPModalTitleBand(title: "Edit time", close: { editing = false })
                Form {
                    FormDateTimeRow(label: "Start", selection: $start)
                    FormDateTimeRow(label: "End", selection: $end)
                    CourtPicker(courtId: $courtId, place: $courtPlace,
                                courts: courts.map(CourtOption.init), scope: "calendar.openAvailable.court", labelCaps: false)
                        .accessibilityIdentifier("calendar.openAvailable.court")
                    Picker("Repeat", selection: Binding(get: { repeatWeekly ? "weekly" : "once" }, set: { repeatWeekly = $0 == "weekly" })) {
                        Text("Once").tag("once")
                        Text("Every week").tag("weekly")
                    }
                    .accessibilityIdentifier("calendar.openAvailable.repeat")
                    Button(saving ? "Saving…" : "Save") { Task { await save() } }.disabled(saving)
                        .accessibilityIdentifier("calendar.openAvailable.save")
                }
            }
            .epSheetPresentation(height: 420)
        }
    }

    private func load() async {
        guard let sid = item.link.sessionId else { return }
        if let got = await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.sessionsGet, SessionIdInput(sessionId: sid)) }) {
            view = got
            start = got.startsAt
            end = got.endsAt
            repeatWeekly = got.oneTime != true
        }
        if let list = await perform(session, toasts, refresh: false, { () async throws(APIError) in try await session.api.run(.courtsList) }) {
            courts = list
        }
    }

    private func save() async {
        guard let v = view, let sid = item.link.sessionId else { return }
        saving = true
        defer { saving = false }
        let local = Zoned.strings(start, timeZone: v.timezone)
        let minutes = max(15, Int(end.timeIntervalSince(start) / 60))
        var input = UpdateSessionInput(sessionId: sid, date: local.date, startTime: local.time, durationMinutes: minutes, capacity: v.capacity,
                                       note: v.note, courtStatus: v.courtStatus ?? "unknown", courtConfirmation: v.courtConfirmation)
        input.courtId = courtId.isEmpty ? nil : courtId
        input.repeatChoice = repeatWeekly ? "every_week" : "once"
        guard await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.sessionsUpdate, input) }) != nil else { return }
        session.dataChanged()
        editing = false
        done()
    }

    private func remove() async {
        guard let sid = item.link.sessionId else { return }
        guard await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.sessionsCancel, CancelSessionInput(sessionId: sid, reason: nil)) }) != nil else { return }
        session.dataChanged()
        done()
    }

    private func removeSeries() async {
        guard let sid = item.link.sessionId else { return }
        guard await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.sessionsRemoveSeries, RemoveSeriesInput(sessionId: sid)) }) != nil else { return }
        session.dataChanged()
        done()
    }
}

struct CoachMenuRequest {
    var date: String?
    var time: String?
}

fileprivate var coachMenuCardTop: CGFloat {
    21 + CoachCalendarChrome.target + 17 + CGFloat(EmeraldPearl.Geometry.segmentButtonHeight + 2 * EmeraldPearl.Geometry.segmentInset) - 4
}

struct CoachAddMenuCard: View {
    let items: [(key: String, label: String, link: AppLink)]
    var onPick: (AppLink) -> Void
    var onDismiss: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            ForEach(Array(items.enumerated()), id: \.element.key) { index, item in
                Button {
                    onDismiss()
                    onPick(item.link)
                } label: {
                    HStack(spacing: 7) {
                        Image(systemName: AddMenuCopy.icon(for: item.key, fallback: KindStyle(item.key == "lesson" ? "lesson" : item.key).icon))
                            .font(.footnote)
                            .foregroundStyle(KindStyle.typeColor(item.key == "lesson" ? "lesson" : item.key) ?? EP.ink)
                            .frame(width: 24)
                            .accessibilityHidden(true)
                        Text(AddMenuCopy.label(for: item.key, fallback: item.label))
                            .font(.subheadline)
                            .foregroundStyle(EP.text(.primary, on: .white))
                        Spacer(minLength: 24)
                    }
                    .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                    .padding(.horizontal, 12)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("calendar.add.\(item.key)")
            }
        }
        .padding(.vertical, 4)
        .frame(width: 205)
        .background(EP.white, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(EP.hairline, lineWidth: 1))
        .padding(.trailing, 29)
    }
}

struct CoachAddMenu: View {
    var date: String? = nil
    var time: String? = nil
    var framed = false
    var onMenuRequest: ((String?, String?)) -> Void
    @Environment(Navigator.self) private var navigator
    @Environment(\.colorScheme) private var scheme
    @Environment(\.epActive) private var epActive

    static func link(_ key: String, date: String?, time: String?) -> AppLink? {
        CoachAddLink.route(key, date: date, time: time)
    }

    static func items(navigator: Navigator, date: String?, time: String?) -> [(key: String, label: String, link: AppLink)] {
        (navigator.coachNav?.add ?? []).compactMap { item in Self.link(item.key, date: date, time: time).map { (item.key, item.label, $0) } }
    }

    private func link(_ key: String) -> AppLink? { Self.link(key, date: date, time: time) }

    private var choices: [(key: String, label: String, link: AppLink)] {
        Self.items(navigator: navigator, date: date, time: time)
    }

    @ViewBuilder private var plusFace: some View {
        if framed && epActive {
            EPHeaderCircleFace(systemName: "plus")
        } else if framed {
            let light = scheme == .light
            Image(systemName: "plus").font(.body.weight(.semibold))
                .foregroundStyle(light ? EP.green : Color.accentColor)
                .frame(width: CoachCalendarChrome.target, height: CoachCalendarChrome.target)
                .background(light ? EP.white : Color.accentColor.opacity(0.15), in: RoundedRectangle(cornerRadius: CoachCalendarChrome.plusRadius))
                .contentShape(Rectangle())
        } else {
            Image(systemName: "plus").frame(width: 44, height: 44).contentShape(Rectangle())
        }
    }

    var body: some View {
        let items = choices
        switch SingleActionChoice.resolve(count: items.count) {
        case .hidden:
            EmptyView()
        case .direct:
            Button { navigator.open(items[0].link, isProvider: true) } label: { plusFace }
                .accessibilityLabel(date == nil ? "Add" : "Add on \(date ?? "")")
                .accessibilityHint(items[0].label)
                .accessibilityIdentifier(date.map { "calendar.add.\($0)" } ?? "calendar.add")
        case .menu:
            Button { onMenuRequest((date, time)) } label: { plusFace }
                .buttonStyle(.plain)
                .accessibilityLabel(date == nil ? "Add" : "Add on \(date ?? "")")
                .accessibilityIdentifier(date.map { "calendar.add.\($0)" } ?? "calendar.add")
        }
    }
}

struct CoachCalendarMoreMenu: View {
    var body: some View {
        EmptyView()
    }
}

struct CoachCalendarScreen: View {
    let tabRoot: Bool
    @AppStorage(CoachPrefs.calendarView) private var stored = "list"
    @State private var choice = CalendarChipChoice()
    @State private var typeFilter = CalendarTypeFilter.all
    @State private var dayDate: String?
    @State private var anchor: String?
    @State private var monthAnchor: String?
    @State private var monthDay: String?
    @State private var todayStamp = 0
    @State private var menuRequest: CoachMenuRequest?
    @State private var sides = CoachSidesRead.loading
    @State private var gridChoice = CalendarChipChoice()
    @Environment(Navigator.self) private var navigator
    @Environment(SessionStore.self) private var session
    @Environment(\.colorScheme) private var scheme

    init(tabRoot: Bool = false) {
        self.tabRoot = tabRoot
    }

    private var today: String { navigator.coachNav?.today ?? CalendarDates.phoneToday }

    private var headerTitle: String { navigator.coachNav?.tabs.first { $0.key == "calendar" }?.label ?? "Calendar" }

    private var coachHeader: some View {
        HStack(alignment: .center, spacing: 8) {
            Text(headerTitle)
                .font(.system(size: EmeraldPearl.Geometry.pageTitleSize, weight: .bold))
                .frame(maxWidth: .infinity, alignment: .leading)
                .layoutPriority(1)
                .accessibilityAddTraits(.isHeader)
                .accessibilityIdentifier("calendar.heading")
            EPTodayPill(action: goToday)
                .fixedSize()
            CoachAddMenu(date: tab == .week ? CalendarDates.startOfWeek(current) : current, framed: true) { date, time in menuRequest = CoachMenuRequest(date: date, time: time) }.fixedSize()
        }
        .frame(minHeight: CoachCalendarChrome.target)
    }

    private var tab: CalendarViewTab { CalendarViewTab(stored: stored) }

    private var current: String { anchor ?? dayDate ?? today }

    private var gridIdentity: String { "\(tab == .week ? "week" : "day:\(dayDate ?? today)"):\(todayStamp)" }

    private func goToday() {
        // BUILD 77-14: Today stays in the current view; it never switches views.
        switch tab {
        case .list:
            todayStamp += 1
        case .day, .week:
            dayDate = today
            anchor = today
            todayStamp += 1
        case .month:
            monthAnchor = nil
            monthDay = today
        }
    }

    private var selection: Binding<CalendarViewTab> {
        Binding(get: { tab }, set: { chosen in
            let target = CoachCalendarAnchor.target(from: tab, to: chosen, current: current, today: today)
            dayDate = target
            anchor = target
            stored = chosen.rawValue
            if chosen != .month { monthDay = nil }
            if !chosen.honorsChips { choice.reset() }
        })
    }

    var body: some View {
        VStack(spacing: 0) {
            EPGreenRegion(content: {
                VStack(alignment: .leading, spacing: 16) {
                    coachHeader
                        .padding(.top, 21)
                    EPSegmented(selection: selection, options: CalendarViewTab.allCases.map { (value: $0, label: $0.label) },
                                label: "View", identifier: "calendar.view",
                                buttonHeight: 46,
                                optionIdentifier: { "calendar.view.\($0.rawValue)" })
                        .padding(.horizontal, 2)
                }
            }, bottomPadding: 0)
            .overlay(alignment: .bottom) {
                Rectangle()
                    .fill(EP.hairline)
                    .frame(height: 1)
                    .accessibilityHidden(true)
            }
            switch tab {
            case .list:
                CoachAgendaHost(mode: .list, choice: $choice, monthDate: $monthAnchor, onDate: { _ in }, scrollToken: todayStamp, typeFilter: $typeFilter)
            case .month:
                CoachAgendaHost(mode: .month, choice: $choice, monthDate: $monthAnchor, monthDay: $monthDay, onDate: { _ in }, onToday: goToday)
            case .day, .week:
                CoachScopeHost(sides: sides, choice: $gridChoice) { projection in
                    CalendarDayGridScreen(date: tab == .week ? CalendarDates.startOfWeek(current) : (dayDate ?? today), view: tab == .week ? .week : .day,
                                          onDate: { anchor = $0 }, onSides: { read in if read != .loading { sides = read } })
                        .id(gridIdentity)
                        .environment(\.coachScope, projection)
                }
            }
        }
        .overlay(alignment: .topTrailing) {
            if let req = menuRequest {
                ZStack(alignment: .topTrailing) {
                    Color.clear
                        .frame(width: 2000, height: 2000)
                        .contentShape(Rectangle())
                        .onTapGesture { menuRequest = nil }
                    CoachAddMenuCard(
                        items: CoachAddMenu.items(navigator: navigator, date: req.date, time: req.time),
                        onPick: { navigator.open($0, isProvider: true) },
                        onDismiss: { menuRequest = nil }
                    )
                    .offset(y: coachMenuCardTop)
                }
            }
        }
        .onChange(of: checkoutScope(session)) { _, _ in
            sides = .loading
            gridChoice.reset()
        }
        .onChange(of: sides) { old, new in
            if CoachScopeBuilder.resetsChoice(from: old, to: new) { gridChoice.reset() }
        }
        .background(EP.hero.ignoresSafeArea())
        .epNavigationBar()
        .navigationTitle("")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar(CoachCalendarChrome.hidesNavigationBar(tabRoot: tabRoot, assistantEnabled: session.assistantEnabled) ? Visibility.hidden : Visibility.automatic, for: .navigationBar)
    }
}

struct CalendarWeekScreen: View {
    let start: String
    @State private var shown: String?
    @State private var menuRequest: CoachMenuRequest?
    @Environment(SessionStore.self) private var session
    @Environment(Navigator.self) private var navigator

    private var week: String { shown ?? start }

    var body: some View {
        Loaded(load: { () async throws(APIError) in
            try await session.api.run(.calendarDays, DateRangeInput(from: week, to: CalendarDates.add(6, to: week)))
        }) { data, reload in
            EPScreen(controls: {
                HStack {
                    Button { shown = CalendarDates.add(-7, to: week) } label: { EPHeaderCircleFace(systemName: "chevron.left").frame(width: 44, height: 44).contentShape(Rectangle()) }
                        .accessibilityLabel("Previous week")
                        .accessibilityIdentifier("week.previous")
                    Spacer()
                    Text(data.title).font(.headline).epText(.primary).accessibilityIdentifier("week.title")
                    Spacer()
                    Button { shown = CalendarDates.add(7, to: week) } label: { EPHeaderCircleFace(systemName: "chevron.right").frame(width: 44, height: 44).contentShape(Rectangle()) }
                        .accessibilityLabel("Next week")
                        .accessibilityIdentifier("week.next")
                }
            }, content: {
                List {
                    ForEach(data.days) { day in
                        Section {
                            if day.items.isEmpty {
                                Text(Labels.shared.coachCalendar("free")).epText(.secondary).epRow()
                            }
                            ForEach(day.items) { item in CalendarItemRow(item: item).epRow() }
                        } header: { SageCopy {
                            HStack {
                                Text(day.title).fontWeight(day.isToday ? .bold : .regular).epText(day.isToday ? .accent : .secondary)
                                Spacer()
                                if !day.items.isEmpty, day.date >= data.today { CancelDayLink(date: day.date) }
                                if day.canAdd == true, let start = day.addStart { CoachAddMenu(date: start.date, time: start.time) { date, time in menuRequest = CoachMenuRequest(date: date, time: time) }.textCase(nil) }
                            }
                        } }
                    }
                }
                .refreshable { await reload() }
            })
        }
        .overlay(alignment: .topTrailing) {
            if let req = menuRequest {
                ZStack(alignment: .topTrailing) {
                    Color.clear
                        .frame(width: 2000, height: 2000)
                        .contentShape(Rectangle())
                        .onTapGesture { menuRequest = nil }
                    CoachAddMenuCard(
                        items: CoachAddMenu.items(navigator: navigator, date: req.date, time: req.time),
                        onPick: { navigator.open($0, isProvider: true) },
                        onDismiss: { menuRequest = nil }
                    )
                    .offset(y: coachMenuCardTop)
                }
            }
        }
        .id(week)
        .epNavigationBar()
        .navigationTitle("")
        .navigationBarTitleDisplayMode(.inline)
    }
}

struct CancelDayLink: View {
    let date: String

    var body: some View {
        NavigationLink(value: AppLink.cancelDay(date: date)) {
            Text(Labels.shared.coachLesson("cancelDay", fallback: "Cancel day")).font(.caption.weight(.medium)).frame(minHeight: 44)
        }
        .textCase(nil)
        .accessibilityIdentifier("calendar.cancelDay.\(date)")
    }
}
