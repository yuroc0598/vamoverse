import SwiftUI
import VamoKit

enum CoachingChrome {
    static let courtsTitle = "Home courts"
    static let courtsNote = "The top court is picked first for new lessons and open times. Tap a name to rename it."
    static let courtsUnavailable = "Home courts aren’t available here."
    static let renameTitle = "Rename court"
    static let gapTitle = "Time between lessons"
    static let gapSessionsTitle = "Time between sessions"
    static let gapUnavailable = "Time between lessons isn’t available here."
    static let cancelTitle = "Cancellation rules"
    static let cancelNote = "Until when cancelling is free, and what a late one costs."
    static let cancelUnavailable = "Cancellation rules aren’t available here."
    static let removeMessage = "It’s gone from your profile. You can add it again later."
    static let courtsSpace = "coaching.courts"
}

private struct CoachingHeader: View {
    let title: String
    let back: () -> Void

    var body: some View {
        HStack(spacing: 0) {
            Button(action: back) {
                Image(systemName: "chevron.left")
                    .font(.system(size: 17, weight: .semibold))
                    .foregroundStyle(Color.primary)
                    .frame(width: 44, height: 44)
                    .accessibilityHidden(true)
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Back")
            .accessibilityIdentifier("coaching.back")
            Spacer(minLength: 0)
            Text(title)
                .font(.system(size: 17, weight: .bold))
                .foregroundStyle(Color.primary)
                .accessibilityIdentifier("epPageTitle")
            Spacer(minLength: 0)
            Color.clear.frame(width: 44, height: 44).accessibilityHidden(true)
        }
        .frame(maxWidth: .infinity, minHeight: 52)
    }
}

private struct CoachingPage<Content: View>: View {
    let title: String
    let back: () -> Void
    let content: () -> Content

    var body: some View {
        VStack(spacing: 0) {
            CoachingHeader(title: title, back: back)
            content()
        }
        .tint(EP.ink)
        .environment(\.colorScheme, .light)
        .background(EP.syslineCard.ignoresSafeArea())
        .navigationBarBackButtonHidden(true)
        .toolbar(.hidden, for: .navigationBar)
    }
}

private struct CourtTops: PreferenceKey {
    static let defaultValue: [String: CGRect] = [:]
    static func reduce(value: inout [String: CGRect], nextValue: () -> [String: CGRect]) {
        value.merge(nextValue()) { _, next in next }
    }
}

struct CoachingCourtsScreen: View {
    @Environment(SessionStore.self) private var session
    @Environment(Navigator.self) private var navigator

    var body: some View {
        if session.account?.isProvider == true, let scope = checkoutScope(session) {
            CoachingPage(title: CoachingChrome.courtsTitle, back: { navigator.pop() }) {
                Loaded(load: { () async throws(APIError) in
                    let courts: [Court] = try await session.api.allPages(.listCourts, NoInput())
                    return courts
                }, reloadsOnDataChange: false) { courts, reload in
                    ScrollView {
                        SageCopy { Text(CoachingChrome.courtsNote).accessibilityIdentifier("coaching.courts.note") }
                            .padding(.horizontal, EmeraldPearl.Geometry.sheetPadding)
                            .padding(.top, 12)
                        CoachingCourtsSection(courts: courts, reload: reload)
                    }
                    .refreshable { await reload() }
                }
            }
            .id(scope)
        } else {
            CoachingPage(title: CoachingChrome.courtsTitle, back: { navigator.pop() }) {
                ContentUnavailableView(CoachingChrome.courtsUnavailable, systemImage: "lock")
            }
        }
    }
}

private struct CourtRow: View {
    let court: Court
    let index: Int
    let count: Int
    let moving: Bool
    let dragging: Bool
    let dragOffset: CGFloat
    @Binding var openId: String?
    let onRename: () -> Void
    let onRemoveConfirmed: () -> Void
    let onMove: (Int) -> Void
    let onDragChanged: (CGFloat) -> Void
    let onDragEnded: () -> Void

    var body: some View {
        HStack(spacing: 0) {
            Image(systemName: "line.3.horizontal")
                .font(.footnote)
                .foregroundStyle(SagePaint.secondaryText)
                .frame(width: 44, height: 44)
                .accessibilityHidden(true)
                .gesture(
                    DragGesture(minimumDistance: 8)
                        .onChanged { onDragChanged($0.translation.height) }
                        .onEnded { _ in onDragEnded() }
                )
            CourtSwipeRow(openId: $openId, courtId: court.id, onTap: onRename, onRemoveTap: onRemoveConfirmed, content: {
                VStack(alignment: .leading, spacing: 2) {
                    Text(court.name).fontWeight(.semibold)
                    if index == 0 && count >= 2 {
                        Text("First choice").font(.footnote).foregroundStyle(SagePaint.secondaryText)
                    }
                }
                .padding(.vertical, 10)
            }, confirmTitle: "Remove \(court.name)?", removeMessage: CoachingChrome.removeMessage)
            .accessibilityLabel("\(court.name), edit")
            .accessibilityIdentifier("coaching.courts.row.\(court.id)")
            Button { onMove(-1) } label: {
                Image(systemName: "chevron.up")
                    .font(.system(size: 17, weight: .semibold))
                    .frame(width: 44, height: 44)
                    .accessibilityHidden(true)
            }
            .buttonStyle(.plain)
            .foregroundStyle(index == 0 ? EP.hairline : EP.ink)
            .disabled(moving || index == 0)
            .accessibilityLabel("Move \(court.name) up")
            .accessibilityIdentifier("coaching.courts.up.\(court.id)")
            Button { onMove(1) } label: {
                Image(systemName: "chevron.down")
                    .font(.system(size: 17, weight: .semibold))
                    .frame(width: 44, height: 44)
                    .accessibilityHidden(true)
            }
            .buttonStyle(.plain)
            .foregroundStyle(index == count - 1 ? EP.hairline : EP.ink)
            .disabled(moving || index == count - 1)
            .accessibilityLabel("Move \(court.name) down")
            .accessibilityIdentifier("coaching.courts.down.\(court.id)")
        }
        .offset(y: dragging ? dragOffset : 0)
        .zIndex(dragging ? 1 : 0)
        .background(GeometryReader { proxy in
            Color.clear.preference(key: CourtTops.self, value: [court.id: proxy.frame(in: .named(CoachingChrome.courtsSpace))])
        })
    }
}

private struct CoachingCourtsSection: View {
    let courts: [Court]
    let reload: @MainActor () async -> Void
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @State private var moving = false
    @State private var finding = false
    @State private var openCourtRow: String?
    @State private var order: [String]?
    @State private var frames: [String: CGRect] = [:]
    @State private var dragging: String?
    @State private var dragOffset: CGFloat = 0

    private var serverIds: [String] { courts.map(\.id) }
    private var shown: [Court] {
        guard let order else { return courts }
        let byId = Dictionary(uniqueKeysWithValues: courts.map { ($0.id, $0) })
        return order.compactMap { byId[$0] }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            if courts.isEmpty {
                SageCopy { Text("No home courts yet.") }
                    .padding(.horizontal, EmeraldPearl.Geometry.sheetPadding)
                    .accessibilityIdentifier("coaching.courts.empty")
            } else {
                WhiteCard(rows: Array(shown.enumerated()).map { index, court in
                    AnyView(CourtRow(court: court, index: index, count: shown.count, moving: moving,
                        dragging: dragging == court.id, dragOffset: dragOffset, openId: $openCourtRow,
                        onRename: { navigatorOpenRename(court) },
                        onRemoveConfirmed: { Task { await remove(court) } },
                        onMove: { move(index, $0) },
                        onDragChanged: { dragChanged(court.id, $0) },
                        onDragEnded: { dragEnded() }))
                }, dividerLeading: 16)
                .coordinateSpace(name: CoachingChrome.courtsSpace)
                .onPreferenceChange(CourtTops.self) { frames = $0 }
            }
            Button("+ Add a court") { finding = true }
                .buttonStyle(EPButtonStyle(role: .primary))
                .padding(.horizontal, EmeraldPearl.Geometry.sheetPadding)
                .padding(.top, 12)
                .accessibilityIdentifier("coaching.courts.find")
                .sheet(isPresented: $finding) {
                    FindCourtSheet(scope: "coaching", useSaved: { _ in _ = Task { await resync() } }, usePlace: { _ in })
                }
        }
        .padding(.vertical, 12)
    }

    @Environment(Navigator.self) private var navigator

    private func navigatorOpenRename(_ court: Court) {
        navigator.open(.renameCourt(id: court.id), isProvider: session.account?.isProvider ?? true)
    }

    private func move(_ index: Int, _ delta: Int) {
        let ids = order ?? serverIds
        let target = index + delta
        guard target >= 0, target < ids.count else { return }
        var next = ids
        next.swapAt(index, target)
        withAnimation(.spring(response: 0.25)) { order = next }
        persist(next)
    }

    private func dragChanged(_ id: String, _ dy: CGFloat) {
        dragging = id
        guard let frame = frames[id] else { return }
        let ids = order ?? serverIds
        var spans: [(String, CGRect)] = []
        for courtId in ids {
            if let rect = frames[courtId] { spans.append((courtId, rect)) }
        }
        spans.sort { $0.1.minY < $1.1.minY }
        guard spans.count >= 2, let first = spans.first, let last = spans.last else { return }
        let clamped = min(max(frame.minY + dy + frame.height / 2, first.1.minY + frame.height / 2), last.1.maxY - frame.height / 2)
        dragOffset = clamped - frame.minY - frame.height / 2
        let sortedIds = spans.map(\.0)
        guard let current = sortedIds.firstIndex(of: id) else { return }
        var target = current
        for (index, span) in spans.enumerated() where span.1.minY <= clamped { target = index }
        if target != current {
            var next = sortedIds
            next.move(fromOffsets: IndexSet(integer: current), toOffset: target > current ? target + 1 : target)
            withAnimation(.spring(response: 0.25)) { order = next }
        }
    }

    private func dragEnded() {
        dragging = nil
        dragOffset = 0
        let ids = order ?? serverIds
        if ids != serverIds { persist(ids) }
    }

    private func persist(_ ids: [String]) {
        guard !moving else { return }
        moving = true
        Task {
            defer { moving = false }
            if await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.orderCourts, CourtsReorderInput(courtIds: ids)) }) != nil {
                await resync()
            } else {
                order = nil
            }
        }
    }

    private func resync() async {
        order = nil
        await reload()
    }

    private func remove(_ court: Court) async {
        if await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.removeCourt, CourtIdInput(courtId: court.id)) }) != nil {
            toasts.success("Court removed.")
            await resync()
        }
    }
}

struct RenameCourtScreen: View {
    let courtId: String
    @Environment(SessionStore.self) private var session
    @Environment(Navigator.self) private var navigator

    var body: some View {
        if session.account?.isProvider == true {
            CoachingPage(title: CoachingChrome.renameTitle, back: { navigator.pop() }) {
                Loaded(load: { () async throws(APIError) in
                    let courts: [Court] = try await session.api.allPages(.listCourts, NoInput())
                    return courts
                }, reloadsOnDataChange: false) { courts, reload in
                    if let court = courts.first(where: { $0.id == courtId }) {
                        RenameCourtForm(court: court, reload: reload)
                    } else {
                        ContentUnavailableView("That court is gone.", systemImage: "mappin.slash")
                    }
                }
            }
        } else {
            CoachingPage(title: CoachingChrome.renameTitle, back: { navigator.pop() }) {
                ContentUnavailableView(CoachingChrome.courtsUnavailable, systemImage: "lock")
            }
        }
    }
}

private struct RenameCourtForm: View {
    let court: Court
    let reload: @MainActor () async -> Void
    @Environment(SessionStore.self) private var session
    @Environment(Navigator.self) private var navigator
    @Environment(Toasts.self) private var toasts
    @State private var name: String?
    @State private var saving = false

    var body: some View {
        ScrollView {
            WhiteCard(rows: [
                AnyView(VStack(alignment: .leading, spacing: 6) {
                    Text("Court name")
                        .font(.subheadline)
                        .foregroundStyle(SagePaint.secondaryText)
                    TextField("", text: Binding { name ?? court.name } set: { name = $0 })
                        .font(.system(size: 17))
                        .foregroundStyle(Color.primary)
                        .accessibilityIdentifier("coaching.courts.rename.name")
                    Rectangle().fill(EP.hairline).frame(height: EmeraldPearl.Geometry.hairline)
                }
                .padding(.vertical, 8))
            ])
            .padding(.top, 12)
            Button(saving ? "Saving…" : "Rename") { endEditingThen { save() } }
                .buttonStyle(EPButtonStyle(role: .primary))
                .padding(.horizontal, EmeraldPearl.Geometry.sheetPadding)
                .padding(.top, 12)
                .disabled(saving || (name ?? court.name).trimmingCharacters(in: .whitespaces).isEmpty)
                .transaction { $0.animation = nil }
                .accessibilityIdentifier("coaching.courts.rename.save")
            Button { navigator.pop() } label: {
                Text("Cancel")
                    .epText(.accent)
                    .frame(maxWidth: .infinity, minHeight: 44)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("coaching.courts.rename.cancel")
        }
    }

    private func save() {
        let trimmed = (name ?? court.name).trimmingCharacters(in: .whitespaces)
        guard !trimmed.isEmpty else {
            toasts.error(APIError(code: "court_name_required", message: "Enter a court name.", status: 400))
            return
        }
        saving = true
        Task {
            defer { saving = false }
            let input = CourtInput(name: trimmed, address: court.address, notes: court.notes, bookingUrl: court.bookingUrl, bookingNote: court.bookingNote, id: court.id, active: court.active)
            if await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.changeCourt, input) }) != nil {
                toasts.success("Court renamed.")
                await reload()
                navigator.pop()
            }
        }
    }
}

struct CoachingGapScreen: View {
    @Environment(SessionStore.self) private var session
    @Environment(Navigator.self) private var navigator
    @State private var hitter = false

    var body: some View {
        if session.account?.isProvider == true, let scope = checkoutScope(session) {
            let date = navigator.coachNav?.today ?? CoachingGapContent.todayString()
            CoachingPage(title: hitter ? CoachingChrome.gapSessionsTitle : CoachingChrome.gapTitle, back: { navigator.pop() }) {
                CoachingGapContent(scope: scope, date: date, hitter: hitter).id("\(scope)#\(date)#\(hitter)")
            }
            .task {
                if let loaded: ProviderSettings = try? await session.api.run(.getCoachSettings, NoInput()) {
                    hitter = loaded.offersHitting && !loaded.offersCoaching
                }
            }
        } else {
            CoachingPage(title: CoachingChrome.gapTitle, back: { navigator.pop() }) {
                ContentUnavailableView(CoachingChrome.gapUnavailable, systemImage: "lock")
            }
        }
    }
}

private struct CoachingGapContent: View {
    let scope: String
    let date: String
    let hitter: Bool
    @Environment(SessionStore.self) private var session
    @Environment(Navigator.self) private var navigator
    @Environment(Toasts.self) private var toasts
    @State private var machine = AvailabilityGapMachine()
    @State private var hours = 0
    @State private var minutes = 0
    @State private var saveTask: Task<Void, Never>?

    private static let clock: DateFormatter = {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.dateFormat = "h:mm a"
        return formatter
    }()

    static func todayString() -> String {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.dateFormat = "yyyy-MM-dd"
        return formatter.string(from: Date())
    }

    private var window: String { "\(scope)#\(date)" }
    private var total: Int { hours * 60 + minutes }

    private func live() -> String? {
        guard session.account?.isProvider == true else { return nil }
        return checkoutScope(session).map { "\($0)#\(navigator.coachNav?.today ?? Self.todayString())" }
    }

    private func valueText(_ total: Int) -> String {
        if total == 0 { return "None" }
        if hours == 0 { return "\(minutes) min" }
        if minutes == 0 { return "\(hours) h" }
        return "\(hours) h \(minutes) min"
    }

    private func exampleText(_ total: Int) -> String {
        let unit = hitter ? "session" : "lesson"
        let units = hitter ? "Sessions" : "Lessons"
        if total == 0 { return "\(units) can follow each other without a break." }
        let start = Calendar.current.date(bySettingHour: 16, minute: 0, second: 0, of: Date()) ?? Date()
        let next = Calendar.current.date(byAdding: .minute, value: total, to: start) ?? start
        return "After a \(unit) that ends at 4 PM, the next one can start at \(Self.clock.string(from: next)). Bookings you already have don’t change."
    }

    var body: some View {
        let reread = machine.rereadToken
        ScrollView {
            VStack(spacing: 8) {
                Text(valueText(total))
                    .font(.system(size: 22, weight: .bold))
                    .foregroundStyle(Color.primary)
                    .accessibilityIdentifier("coaching.gap.value")
                HStack(spacing: 0) {
                    Picker("Hours", selection: $hours) {
                        ForEach(0...2, id: \.self) { hour in
                            Text("\(hour) h").tag(hour)
                        }
                    }
                    .pickerStyle(.wheel)
                    .accessibilityIdentifier("coaching.gap.hours")
                    Picker("Minutes", selection: $minutes) {
                        ForEach(Array(stride(from: 0, through: 55, by: 5)), id: \.self) { minute in
                            Text("\(minute) min").tag(minute)
                        }
                    }
                    .pickerStyle(.wheel)
                    .accessibilityIdentifier("coaching.gap.minutes")
                }
            }
            .padding(.vertical, 16)
            .background(RoundedRectangle(cornerRadius: 16, style: .continuous).fill(EP.white))
            .padding(.horizontal, 16)
            .padding(.top, 12)
            SageCopy { Text(exampleText(total)).accessibilityIdentifier("coaching.gap.example") }
                .padding(.horizontal, 16)
                .padding(.top, 8)
            if let message = machine.message {
                SageCopy { Text(message).accessibilityIdentifier("coaching.gap.message") }
                    .padding(.horizontal, 16)
                    .padding(.top, 8)
            }
        }
        .overlay { if machine.phase == .loading { ProgressView() } }
        .refreshable { if machine.requestReread(current: live()) { await read() } }
        .task { await start() }
        .task(id: reread) { if reread > 0 { await read() } }
        .onChange(of: live()) { _, now in if now != window { machine.open(scope: nil) } }
        .onChange(of: hours) { scheduleSave() }
        .onChange(of: minutes) { scheduleSave() }
        .onChange(of: machine.selection) { resyncWheels() }
        .onDisappear { machine.open(scope: nil) }
    }

    private func resyncWheels() {
        guard saveTask == nil, let selection = machine.selection else { return }
        hours = selection / 60
        minutes = selection % 60
    }

    private func scheduleSave() {
        saveTask?.cancel()
        saveTask = Task { @MainActor in
            defer { saveTask = nil }
            try? await Task.sleep(for: .milliseconds(600))
            guard !Task.isCancelled else { return }
            saveWheels()
        }
    }

    private func saveWheels() {
        guard total != machine.selection, machine.phase == .ready else { return }
        guard let dispatch = machine.begin(total, current: live()) else { return }
        Task { await write(dispatch) }
    }

    private func start() async {
        guard machine.scope != window, live() == window else { return }
        machine.open(scope: window)
        await read()
    }

    private func read() async {
        guard let token = machine.beginRead(current: live()) else { return }
        do throws(APIError) {
            let result = try await session.api.run(.listAvailability, AvailabilityInput(from: date, to: date, role: nil))
            machine.applyRead(result, token: token, current: live())
        } catch {
            let effect = machine.readFailed(token: token, current: live())
            guard effect == .needsReread || effect == .keptCurrent else { return }
            session.handle(error)
            toasts.error(error)
        }
    }

    private func write(_ dispatch: AvailabilityGapMachine.Dispatch) async {
        guard machine.mayDispatch(dispatch, current: live()) else {
            machine.abandon(dispatch)
            return
        }
        let result: Result<AvailabilityGapResult, APIError>
        do throws(APIError) {
            result = .success(try await session.api.run(.setLessonGap, AvailabilitySetGapInput(gapMinutes: dispatch.gapMinutes, revision: dispatch.revision, range: AvailabilityRange(from: date, to: date))))
        } catch {
            result = .failure(error)
        }
        let effect = machine.finish(id: dispatch.id, outcome: AvailabilityGapMachine.classify(result), current: live())
        if case .failure(let error) = result, effect == .needsReread {
            session.handle(error)
            toasts.error(error)
        }
        if effect == .saved || effect == .applied, total != machine.selection {
            saveWheels()
        }
    }
}

struct CoachingCancelScreen: View {
    @Environment(SessionStore.self) private var session
    @Environment(Navigator.self) private var navigator

    var body: some View {
        if session.account?.isProvider == true {
            CoachingPage(title: CoachingChrome.cancelTitle, back: { navigator.pop() }) {
                CoachingCancelContent()
            }
        } else {
            CoachingPage(title: CoachingChrome.cancelTitle, back: { navigator.pop() }) {
                ContentUnavailableView(CoachingChrome.cancelUnavailable, systemImage: "lock")
            }
        }
    }
}

private struct CoachingCancelContent: View {
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @State private var settings: ProviderSettings?
    @State private var busy = false

    private static let exampleDay: DateFormatter = {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.dateFormat = "E, MMM d 'at' h a"
        return formatter
    }()

    private var window: Int? { settings?.cancelWindowHours }
    private var fee: Int? { settings?.lateCancelFeePct }
    private var noShow: Int? { settings?.noShowFeePct }
    private var hitter: Bool {
        guard let settings else { return false }
        return settings.offersHitting && !settings.offersCoaching
    }

    private var windowOptions: [(Int, String)] {
        var options = [(12, "12 hours"), (24, "24 hours"), (48, "48 hours")]
        if let window, ![12, 24, 48].contains(window) {
            options.append((window, window == 0 ? "Any time" : "\(window) hours"))
        }
        return options.sorted { $0.0 < $1.0 }
    }

    private func feeOptions(_ selection: Int?) -> [(Int, String)] {
        var options = [(0, "Nothing"), (50, "Half"), (100, "Full")]
        if let selection, ![0, 50, 100].contains(selection) {
            options.append((selection, "\(selection)%"))
        }
        return options.sorted { $0.0 < $1.0 }
    }

    private var example: String? {
        guard let window, let fee else { return nil }
        let unit = hitter ? "session" : "lesson"
        if fee == 0 || window == 0 {
            return "Example: a Wed, Dec 2, 3 PM \(unit) is free to cancel until it starts."
        }
        return "Example: a Wed, Dec 2, 3 PM \(unit) is free to cancel until \(cutoff(window)). After that the player pays \(price(fee))."
    }

    private func cutoff(_ window: Int) -> String {
        let anchor = Calendar.current.date(from: DateComponents(year: 2026, month: 12, day: 2, hour: 15)) ?? Date()
        let date = Calendar.current.date(byAdding: .hour, value: -window, to: anchor) ?? anchor
        return Self.exampleDay.string(from: date)
    }

    private func price(_ fee: Int) -> String {
        if fee == 100 { return "the full price" }
        if fee == 50 { return "half the price" }
        return "\(fee)% of the price"
    }

    private var rules: String {
        hitter
            ? "New bookings and invites use these rules. Sessions already booked keep the ones they were booked with."
            : "New bookings and invites use these rules. Lessons already booked keep the ones they were booked with."
    }

    var body: some View {
        ScrollView {
            SageCopy { Text(CoachingChrome.cancelNote) }
                .padding(.horizontal, 16)
                .padding(.top, 12)
                .accessibilityIdentifier("coaching.cancel.note")
            cancelLabel("Free until")
            WhiteCard(rows: optionRows(options: windowOptions, selection: window, identifier: "coaching.cancel.window") { choose(window: $0) }, dividerLeading: 0)
            cancelLabel("Late fee")
            WhiteCard(rows: optionRows(options: feeOptions(fee), selection: fee, identifier: "coaching.cancel.fee") { choose(fee: $0) }, dividerLeading: 0)
            cancelLabel("No-show")
            WhiteCard(rows: optionRows(options: feeOptions(noShow), selection: noShow, identifier: "coaching.cancel.noshow") { choose(noShow: $0) }, dividerLeading: 0)
            if let example {
                SageCopy { Text(example).accessibilityIdentifier("coaching.cancel.example") }
                    .padding(.horizontal, 16)
                    .padding(.top, 8)
            }
            SageCopy { Text(rules).accessibilityIdentifier("coaching.cancel.rules") }
                .padding(.horizontal, 16)
                .padding(.top, 8)
                .padding(.bottom, 12)
        }
        .task { await load() }
    }

    private func cancelLabel(_ text: String) -> some View {
        Text(text).font(.subheadline).foregroundStyle(SagePaint.secondaryText)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.horizontal, 16)
            .padding(.top, 12)
            .padding(.bottom, 6)
    }

    private func optionRows(options: [(Int, String)], selection: Int?, identifier: String, choose: @escaping (Int) -> Void) -> [AnyView] {
        options.map { option in
            AnyView(
                Button { choose(option.0) } label: {
                    HStack {
                        Text(option.1)
                        Spacer(minLength: 8)
                        if selection == option.0 { Image(systemName: "checkmark").accessibilityHidden(true) }
                    }
                    .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .disabled(busy || selection == nil)
                .accessibilityAddTraits(selection == option.0 ? .isSelected : [])
                .accessibilityIdentifier("\(identifier).\(option.0)")
            )
        }
    }

    private func load() async {
        do throws(APIError) {
            let loaded: ProviderSettings = try await session.api.run(.getCoachSettings, NoInput())
            guard !Task.isCancelled else { return }
            settings = loaded
        } catch {
            if !Task.isCancelled { session.handle(error) }
        }
    }

    private func choose(window newValue: Int) {
        guard var input = settings.map(ProviderUpdateInput.init) else { return }
        input.cancelWindowHours = newValue
        save(input)
    }

    private func choose(fee newValue: Int) {
        guard var input = settings.map(ProviderUpdateInput.init) else { return }
        input.lateCancelFeePct = newValue
        save(input)
    }

    private func choose(noShow newValue: Int) {
        guard var input = settings.map(ProviderUpdateInput.init) else { return }
        input.noShowFeePct = newValue
        save(input)
    }

    private func save(_ input: ProviderUpdateInput) {
        guard !busy else { return }
        busy = true
        Task {
            defer { busy = false }
            do throws(APIError) {
                _ = try await session.api.run(.updateCoachSettings, input)
                guard !Task.isCancelled else { return }
                if let loaded: ProviderSettings = try? await session.api.run(.getCoachSettings, NoInput()) { settings = loaded }
                toasts.success("Saved")
            } catch {
                session.handle(error)
                toasts.error(error)
            }
        }
    }
}

struct CoachingQuietScreen: View {
    @Environment(SessionStore.self) private var session
    @Environment(Navigator.self) private var navigator

    var body: some View {
        EPPageScreen(title: nil, header: {
            EPPageHeader(title: "Quiet hours", back: { navigator.pop() })
        }) {
            CoachingQuietContent()
        }
        .navigationBarBackButtonHidden(true)
        .toolbar(.hidden, for: .navigationBar)
    }
}

private struct CoachingQuietContent: View {
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @State private var prefs: NotificationPreferences?
    @State private var updated = false
    @State private var busy = false

    var body: some View {
        ScrollView {
            EPGroupedCard {
                if let prefs {
                    HStack(spacing: 8) {
                        Text("Quiet hours")
                            .font(.system(size: 14, weight: .regular))
                            .foregroundStyle(EP.text(.primary, on: .white))
                            .lineLimit(1)
                        Spacer(minLength: 8)
                        Toggle("Quiet hours", isOn: Binding(get: { prefs.quietHours }, set: { set(NotificationPreferencesPatch(quietHours: $0)) }))
                            .labelsHidden()
                            .tint(EP.green)
                            .toggleStyle(EPToggleStyle(showLabel: false))
                            .fixedSize()
                            .accessibilityIdentifier("coaching.quiet.toggle")
                    }
                    .frame(minHeight: EmeraldPearl.Geometry.cardRowHeight)
                    if prefs.quietHours {
                        EPCardDivider()
                        FormDateTimeRow(label: "From", selection: Binding(get: { Self.date(prefs.quietFrom) }, set: { set(NotificationPreferencesPatch(quietFrom: Self.clock($0))) }),
                                        components: [.hourAndMinute], identifier: "coaching.quiet.from", labelWeight: .regular, compact: true)
                        EPCardDivider()
                        FormDateTimeRow(label: "To", selection: Binding(get: { Self.date(prefs.quietTo) }, set: { set(NotificationPreferencesPatch(quietTo: Self.clock($0))) }),
                                        components: [.hourAndMinute], identifier: "coaching.quiet.to", labelWeight: .regular, compact: true)
                    }
                }
            }
            .padding(.horizontal, EmeraldPearl.Geometry.sheetPadding)
            .padding(.vertical, 12)
            if updated {
                SageCopy { Text("Updated.").accessibilityIdentifier("coaching.quiet.updated") }
                    .padding(.horizontal, EmeraldPearl.Geometry.sheetPadding)
            }
        }
        .task { await load() }
    }

    private func load() async {
        do throws(APIError) {
            let loaded: NotificationPreferences = try await session.api.run(.getNotificationPreferences, NoInput())
            guard !Task.isCancelled else { return }
            prefs = loaded
        } catch {
            if !Task.isCancelled { session.handle(error) }
        }
    }

    private func set(_ patch: NotificationPreferencesPatch) {
        guard !busy else { return }
        busy = true
        Task {
            defer { busy = false }
            do throws(APIError) {
                let saved: NotificationPreferences = try await session.api.run(.updateNotificationPreferences, patch)
                guard !Task.isCancelled else { return }
                prefs = saved
                updated = true
            } catch {
                session.handle(error)
                toasts.error(error)
            }
        }
    }

    private static func date(_ clock: String) -> Date {
        let minutes = NotificationPreferences.minutes(clock) ?? 0
        return Calendar.current.date(bySettingHour: minutes / 60, minute: minutes % 60, second: 0, of: Date()) ?? Date()
    }

    private static func clock(_ date: Date) -> String {
        let parts = Calendar.current.dateComponents([.hour, .minute], from: date)
        return NotificationPreferences.clock(minutes: (parts.hour ?? 0) * 60 + (parts.minute ?? 0))
    }
}
