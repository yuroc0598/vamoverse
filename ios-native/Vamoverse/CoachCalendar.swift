import SwiftUI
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
        let parts = Calendar.current.dateComponents([.year, .month, .day], from: Date())
        return String(format: "%04d-%02d-%02d", parts.year ?? 2000, parts.month ?? 1, parts.day ?? 1)
    }

    static let weekStart = 0

    static func startOfWeek(_ date: String) -> String {
        guard let d = formatter().date(from: date) else { return date }
        let weekday = utc.component(.weekday, from: d) - 1
        return add(-((weekday - weekStart + 7) % 7), to: date)
    }
}

struct KindStyle {
    let color: Color
    let icon: String

    init(_ kind: String) {
        switch kind {
        case "lesson": color = .blue; icon = "person.fill"
        case "group_lesson": color = .teal; icon = "person.3.fill"
        case "hitting": color = .green; icon = "tennisball.fill"
        case "camp": color = .orange; icon = "tent.fill"
        case "tournament": color = .purple; icon = "trophy.fill"
        default: color = .gray; icon = "person.crop.circle"
        }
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
    var appLink: AppLink? {
        if let id = link.sessionId { return .manageSession(id: id) }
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
                    KindTag(kind: item.kind, label: item.kindLabel)
                }
                Text(item.title).font(.headline).strikethrough(item.cancelled)
                if let status = item.statusLabel { StatusBadge(text: status, variant: item.cancelled ? "error" : "muted") }
                if let dayText = item.dayText { Text(dayText).font(.caption).foregroundStyle(.secondary) }
                if let place = item.place { Text(place).font(.subheadline).foregroundStyle(.secondary) }
                if let who = item.who { Text(who).font(.subheadline) }
                if let notPaid = item.notPaid {
                    Text(notPaid).font(.caption.weight(.medium)).foregroundStyle(.orange).accessibilityIdentifier("calendar.notPaid")
                }
                ForEach(item.alerts, id: \.self) { alert in
                    Label(alert, systemImage: "exclamationmark.circle.fill").font(.caption.weight(.medium)).foregroundStyle(.orange)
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

    var body: some View {
        if let link = item.appLink {
            NavigationLink(value: link) { CalendarItemCard(item: item) }
        } else {
            CalendarItemCard(item: item)
        }
    }
}

struct CoachAddMenu: View {
    var date: String? = nil
    var time: String? = nil
    @Environment(Navigator.self) private var navigator

    private func link(_ key: String) -> AppLink? {
        switch key {
        case "lesson": .newOffering(date: date, time: time)
        case "hitting": .newOffering(kind: "hitting", date: date, time: time)
        case "camp": .newEvent(kind: "camp", date: date)
        case "tournament": .newEvent(kind: "match", date: date)
        default: nil
        }
    }

    var body: some View {
        if let add = navigator.coachNav?.add, !add.isEmpty {
            Menu {
                ForEach(add, id: \.key) { item in
                    if let link = link(item.key) {
                        Button { navigator.open(link, isProvider: true) } label: { Label(item.label, systemImage: KindStyle(item.key == "lesson" ? "lesson" : item.key).icon) }
                    }
                }
            } label: {
                Image(systemName: "plus").frame(width: 44, height: 44).contentShape(Rectangle())
            }
            .accessibilityLabel(date == nil ? "Add" : "Add on \(date ?? "")")
            .accessibilityIdentifier(date.map { "calendar.add.\($0)" } ?? "calendar.add")
        }
    }
}

struct CoachCalendarScreen: View {
    @AppStorage(CoachPrefs.calendarView) private var view = "day"
    @Environment(Navigator.self) private var navigator
    @Environment(SessionStore.self) private var session
    @State private var setup: CoachSetup?

    private var today: String { navigator.coachNav?.today ?? CalendarDates.phoneToday }

    var body: some View {
        Group {
            if view == "week" {
                CalendarWeeksList(today: today, setup: $setup)
            } else {
                TodayAndTomorrow(today: today, setup: $setup)
            }
        }
        .task { setup = (try? await session.api.run(.coachSetup)) ?? nil }
        .safeAreaInset(edge: .top) {
            Picker("View", selection: $view) {
                Text(Labels.shared.coachCalendar("todayAndTomorrow")).tag("day")
                Text(Labels.shared.coachCalendar("byWeek")).tag("week")
            }
            .pickerStyle(.segmented)
            .padding(.horizontal)
            .padding(.vertical, 6)
            .background(.bar)
            .accessibilityIdentifier("calendar.view")
        }
        .navigationTitle(navigator.coachNav?.tabs.first { $0.key == "calendar" }?.label ?? "Calendar")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar { ToolbarItem(placement: .topBarTrailing) { CoachAddMenu() } }
    }
}

struct TodayAndTomorrow: View {
    let today: String
    @Binding var setup: CoachSetup?
    @Environment(SessionStore.self) private var session

    var body: some View {
        Loaded(load: { () async throws(APIError) in
            (try await session.api.run(.calendarDays, DateRangeInput(from: today, to: CalendarDates.add(1, to: today))), try? await session.api.run(.todoList))
        }) { loaded, reload in
            let (data, todo) = loaded
            List {
                CoachSetupSection(setup: $setup)
                if let todo { TodoSection(list: todo, reload: reload) }
                ForEach(data.days) { day in
                    Section {
                        if day.items.isEmpty {
                            Text(day.emptyText).foregroundStyle(.secondary).accessibilityIdentifier("calendar.empty")
                        }
                        ForEach(day.items) { item in CalendarItemRow(item: item) }
                    } header: {
                        HStack {
                            Text(day.title).foregroundStyle(day.isToday ? Color.accentColor : .secondary)
                            Spacer()
                            if !day.items.isEmpty { CancelDayLink(date: day.date) }
                        }
                    }
                }
                Section {
                    NavigationLink(value: AppLink.calendarWeek(start: CalendarDates.startOfWeek(data.today))) {
                        Label(Labels.shared.coachCalendar("seeThisWeek"), systemImage: "calendar")
                    }
                    .accessibilityIdentifier("calendar.seeWeek")
                }
            }
            .refreshable { await reload() }
        }
        .id(today)
    }
}

struct CalendarWeeksList: View {
    let today: String
    @Binding var setup: CoachSetup?
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @State private var weeks: [CalendarWeek] = []
    @State private var todo: TodoList?
    @State private var hidden = false
    @State private var error: APIError?
    @State private var busy = false

    var body: some View {
        List {
            CoachSetupSection(setup: $setup)
            if let todo { TodoSection(list: todo, reload: loadTodo) }
            if !weeks.isEmpty {
                Section {
                    Button { Task { await earlier() } } label: { Label(Labels.shared.coachCalendar("earlierWeeks"), systemImage: "chevron.up") }
                        .disabled(busy)
                        .accessibilityIdentifier("calendar.earlier")
                }
            }
            ForEach(weeks) { week in
                NavigationLink(value: AppLink.calendarWeek(start: week.start)) { WeekCard(week: week) }
                    .onAppear { if week == weeks.last { Task { await later() } } }
            }
        }
        .overlay {
            if weeks.isEmpty {
                if let error {
                    ContentUnavailableView {
                        Label(error.code == "network" ? "Can’t reach Vamoverse" : "Something went wrong", systemImage: "exclamationmark.triangle")
                    } description: {
                        Text(error.message)
                    } actions: {
                        Button("Try again") { Task { await later() } }.buttonStyle(.borderedProminent)
                    }
                } else {
                    ProgressView()
                }
            }
        }
        .task {
            if weeks.isEmpty { await later() }
            await loadTodo()
        }
        .onDisappear { hidden = true }
        .onAppear {
            guard hidden, !weeks.isEmpty else { return }
            hidden = false
            Task {
                await refresh()
                await loadTodo()
            }
        }
        .onChange(of: session.dataVersion) { _, _ in
            Task {
                if !weeks.isEmpty { await refresh() }
                await loadTodo()
            }
        }
        .refreshable {
            weeks = []
            await later()
            await loadTodo()
        }
    }

    @MainActor
    private func loadTodo() async {
        if let fresh = try? await session.api.run(.todoList), fresh != todo { todo = fresh }
    }

    private func fetch(from: String) async -> [CalendarWeek]? {
        do {
            let result = try await session.api.run(.calendarWeeks, CalendarWeeksInput(from: from, count: 8, weekStart: CalendarDates.weekStart))
            error = nil
            return result.weeks
        } catch {
            session.handle(error)
            if weeks.isEmpty { self.error = error } else { toasts.error(error) }
            return nil
        }
    }

    private func refresh() async {
        guard !busy, let first = weeks.first else { return }
        busy = true
        defer { busy = false }
        do {
            let fresh = try await session.api.run(.calendarWeeks, CalendarWeeksInput(from: first.start, count: min(26, weeks.count), weekStart: CalendarDates.weekStart))
            weeks = fresh.weeks
        } catch {
            session.handle(error)
        }
    }

    private func later() async {
        guard !busy else { return }
        busy = true
        defer { busy = false }
        let from = weeks.last.map { CalendarDates.add(7, to: $0.start) } ?? CalendarDates.startOfWeek(today)
        guard let more = await fetch(from: from) else { return }
        let known = Set(weeks.map(\.start))
        weeks += more.filter { !known.contains($0.start) }
    }

    private func earlier() async {
        guard !busy, let first = weeks.first else { return }
        busy = true
        defer { busy = false }
        guard let more = await fetch(from: CalendarDates.add(-56, to: first.start)) else { return }
        let known = Set(weeks.map(\.start))
        weeks = more.filter { !known.contains($0.start) } + weeks
    }
}

struct WeekCard: View {
    let week: CalendarWeek

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(week.title).font(.headline)
            if let emptyText = week.emptyText {
                Text(emptyText).font(.subheadline).foregroundStyle(.secondary)
            }
            if Features.courtHours, let hours = week.hours { Text(hours).font(.subheadline.weight(.medium)) }
            if let notBooked = week.notBooked { Text(notBooked).font(.subheadline).foregroundStyle(.orange) }
            if let counts = week.counts { Text(counts).font(.subheadline).foregroundStyle(.secondary) }
            if let events = week.events { Text(events).font(.subheadline).foregroundStyle(.secondary) }
        }
        .padding(.vertical, 4)
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("calendar.week")
    }
}

struct CalendarWeekScreen: View {
    let start: String
    @State private var shown: String?
    @Environment(SessionStore.self) private var session

    private var week: String { shown ?? start }

    var body: some View {
        Loaded(load: { () async throws(APIError) in
            try await session.api.run(.calendarDays, DateRangeInput(from: week, to: CalendarDates.add(6, to: week)))
        }) { data, reload in
            List {
                ForEach(data.days) { day in
                    Section {
                        if day.items.isEmpty {
                            Text(Labels.shared.coachCalendar("free")).foregroundStyle(.secondary)
                        }
                        ForEach(day.items) { item in CalendarItemRow(item: item) }
                    } header: {
                        HStack {
                            Text(day.title).foregroundStyle(day.isToday ? Color.accentColor : .secondary).fontWeight(day.isToday ? .bold : .regular)
                            Spacer()
                            if !day.items.isEmpty { CancelDayLink(date: day.date) }
                            if day.canAdd == true, let start = day.addStart { CoachAddMenu(date: start.date, time: start.time).textCase(nil) }
                        }
                    }
                    .listRowBackground(day.isToday ? Color.accentColor.opacity(0.08) : nil)
                }
            }
            .refreshable { await reload() }
            .safeAreaInset(edge: .top) {
                HStack {
                    Button { shown = CalendarDates.add(-7, to: week) } label: { Image(systemName: "chevron.left").frame(width: 44, height: 44).contentShape(Rectangle()) }
                        .accessibilityLabel("Previous week")
                        .accessibilityIdentifier("week.previous")
                    Spacer()
                    Text(data.title).font(.headline).accessibilityIdentifier("week.title")
                    Spacer()
                    Button { shown = CalendarDates.add(7, to: week) } label: { Image(systemName: "chevron.right").frame(width: 44, height: 44).contentShape(Rectangle()) }
                        .accessibilityLabel("Next week")
                        .accessibilityIdentifier("week.next")
                }
                .padding(.horizontal)
                .padding(.vertical, 8)
                .background(.bar)
            }
        }
        .id(week)
        .navigationTitle("")
        .navigationBarTitleDisplayMode(.inline)
    }
}

struct OfferingsTabScreen: View {
    let kind: String
    @AppStorage(CoachPrefs.lessonsSchedule) private var lessonsSchedule = "weekly"
    @AppStorage(CoachPrefs.hittingSchedule) private var hittingSchedule = "weekly"
    @Environment(SessionStore.self) private var session
    @Environment(Navigator.self) private var navigator

    private var schedule: Binding<String> { kind == "hitting" ? $hittingSchedule : $lessonsSchedule }
    private var addLink: AppLink { kind == "hitting" ? .newOffering(kind: "hitting") : .newOffering() }

    var body: some View {
        Loaded(load: { () async throws(APIError) in
            try await session.api.run(.offeringsTab, OfferingsTabInput(kind: kind, schedule: schedule.wrappedValue))
        }) { data, reload in
            List {
                if let empty = data.emptyText {
                    Section { Text(empty).foregroundStyle(.secondary).accessibilityIdentifier("offerings.empty") }
                } else if data.upcoming.isEmpty {
                    Section { Text(data.upcomingEmpty).foregroundStyle(.secondary) }
                }
                ForEach(data.upcoming) { day in
                    Section(day.title) {
                        ForEach(day.items) { item in CalendarItemRow(item: item) }
                    }
                }
                Section {
                    if data.offerings.isEmpty && data.emptyText == nil, let empty = data.offeringsEmpty { Text(empty).foregroundStyle(.secondary) }
                    ForEach(data.offerings) { o in
                        NavigationLink(value: AppLink.offering(id: o.id)) {
                            VStack(alignment: .leading, spacing: 3) {
                                HStack {
                                    Text(o.title).fontWeight(.medium)
                                    Spacer()
                                    if let status = o.statusLabel { StatusBadge(text: status, variant: "muted") }
                                }
                                Text(o.summary).font(.subheadline).foregroundStyle(.secondary)
                                if let series = o.seriesText { Text(series).font(.caption).foregroundStyle(.secondary) }
                            }
                        }
                        .accessibilityIdentifier("offerings.row")
                    }
                    Button { navigator.open(addLink, isProvider: true) } label: {
                        Label(data.addLabel, systemImage: "plus.circle").frame(maxWidth: .infinity)
                    }
                    .buttonStyle(.bordered)
                    .accessibilityIdentifier("offerings.add")
                }
            }
            .refreshable { await reload() }
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button { navigator.open(addLink, isProvider: true) } label: { Image(systemName: "plus") }.accessibilityLabel(data.addLabel)
                }
            }
        }
        .id(schedule.wrappedValue)
        .safeAreaInset(edge: .top) {
            Picker("Schedule", selection: schedule) {
                Text("Weekly").tag("weekly")
                Text("One-time").tag("once")
            }
            .pickerStyle(.segmented)
            .padding(.horizontal)
            .padding(.vertical, 6)
            .background(.bar)
            .accessibilityIdentifier("offerings.schedule")
        }
        .navigationTitle(navigator.coachNav?.tabs.first { $0.key == kind }?.label ?? (kind == "hitting" ? "Hitting" : "Lessons"))
        .navigationBarTitleDisplayMode(.inline)
    }
}

struct CancelDayLink: View {
    let date: String

    var body: some View {
        NavigationLink { CancelDayScreen(date: date) } label: {
            Text(Labels.shared.coachLesson("cancelDay", fallback: "Cancel day")).font(.caption.weight(.medium)).frame(minHeight: 44)
        }
        .textCase(nil)
        .accessibilityIdentifier("calendar.cancelDay.\(date)")
    }
}
