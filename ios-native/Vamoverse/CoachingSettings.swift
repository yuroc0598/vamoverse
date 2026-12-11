import SwiftUI
import VamoKit

enum CoachingChrome {
    static let courtsTitle = "Home courts"
    static let courtsNote = "These show first when I create a lesson or make time available."
    static let courtsUnavailable = "Home courts aren’t available here."
    static let renameTitle = "Rename court"
    static let gapTitle = "Time between lessons"
    static let gapNote = "Time I keep free between back-to-back lessons."
    static let gapUnavailable = "Time between lessons isn’t available here."
}

struct CoachingCourtsScreen: View {
    @Environment(SessionStore.self) private var session
    @Environment(Navigator.self) private var navigator

    var body: some View {
        if session.account?.isProvider == true, let scope = checkoutScope(session) {
            EPPageScreen(title: nil, header: {
                EPPageHeader(title: CoachingChrome.courtsTitle, back: { navigator.pop() })
            }) {
                Loaded(load: { () async throws(APIError) in
                    try await session.api.run(.courtsList)
                }, reloadsOnDataChange: false) { courts, reload in
                    ScrollView {
                        SageCopy { Text(CoachingChrome.courtsNote) }
                            .padding(.horizontal, EmeraldPearl.Geometry.sheetPadding)
                            .padding(.top, 12)
                        CoachingCourtsSection(courts: courts, reload: reload)
                    }
                    .refreshable { await reload() }
                }
            }
            .id(scope)
            .navigationBarBackButtonHidden(true)
        .toolbar(.hidden, for: .navigationBar)
        } else {
            ContentUnavailableView(CoachingChrome.courtsUnavailable, systemImage: "lock")
                .navigationTitle(CoachingChrome.courtsTitle)
                .navigationBarTitleDisplayMode(.inline)
        }
    }
}

private struct CoachingCourtsSection: View {
    let courts: [Court]
    let reload: @MainActor () async -> Void
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @State private var name = ""
    @State private var saving = false
    @State private var moving = false
    @State private var adding = false

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            if courts.isEmpty {
                SageCopy { Text("No home courts yet.") }
                    .padding(.horizontal, EmeraldPearl.Geometry.sheetPadding)
                    .accessibilityIdentifier("coaching.courts.empty")
            } else {
            ForEach(Array(courts.enumerated()), id: \.element.id) { index, court in
                if index > 0 { Divider().padding(.leading, 16) }
                    VStack(alignment: .leading, spacing: 8) {
                        HStack(spacing: 8) {
                            Image(systemName: "line.3.horizontal")
                                .font(.footnote)
                                .foregroundStyle(EP.hairline)
                                .accessibilityHidden(true)
                            Text(court.name).fontWeight(.semibold)
                            Spacer()
                        }
                        HStack(spacing: 6) {
                            Button("Up") { move(index, -1) }
                                .buttonStyle(.plain)
                                .font(.footnote.weight(.semibold))
                                .foregroundStyle(index == 0 ? SagePaint.secondaryText : EP.ink)
                                .padding(.horizontal, 12)
                                .padding(.vertical, 6)
                                .background(EP.white, in: Capsule())
                                .overlay(Capsule().strokeBorder(index == 0 ? Color.clear : EP.green, lineWidth: 1))
                                .disabled(moving || index == 0)
                                .accessibilityIdentifier("coaching.courts.up.\(court.id)")
                            Button("Down") { move(index, 1) }
                                .buttonStyle(.plain)
                                .font(.footnote.weight(.semibold))
                                .foregroundStyle(index == courts.count - 1 ? SagePaint.secondaryText : EP.ink)
                                .padding(.horizontal, 12)
                                .padding(.vertical, 6)
                                .background(EP.white, in: Capsule())
                                .overlay(Capsule().strokeBorder(index == courts.count - 1 ? Color.clear : EP.green, lineWidth: 1))
                                .disabled(moving || index == courts.count - 1)
                                .accessibilityIdentifier("coaching.courts.down.\(court.id)")
                            NavigationLink(value: AppLink.renameCourt(id: court.id)) { Text("Rename") }
                                .buttonStyle(.plain)
                                .foregroundStyle(EP.ink)
                                .accessibilityIdentifier("coaching.courts.rename.\(court.id)")
                            Button("Remove") { Task { await remove(court) } }
                                .buttonStyle(.plain)
                                .foregroundStyle(EP.ink)
                                .accessibilityIdentifier("coaching.courts.remove.\(court.id)")
                        }
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.vertical, 12)
                }
            .padding(.horizontal, EmeraldPearl.Geometry.sheetPadding)
            }
            if adding {
                FormField("Add a court", text: $name, identifier: "coaching.courts.name", boxed: true)
                    .padding(.horizontal, EmeraldPearl.Geometry.sheetPadding)
                    .padding(.top, 12)
                Button("Add court", action: add)
                    .buttonStyle(EPButtonStyle(role: .outlined))
                    .disabled(saving || name.trimmingCharacters(in: .whitespaces).isEmpty)
                    .padding(.horizontal, EmeraldPearl.Geometry.sheetPadding)
                    .padding(.top, 8)
                    .accessibilityIdentifier("coaching.courts.add")
            } else {
                Button("+ Add a court") { adding = true }
                    .buttonStyle(.plain)
                    .fontWeight(.semibold)
                    .padding(.horizontal, EmeraldPearl.Geometry.sheetPadding)
                    .padding(.top, 12)
                    .accessibilityIdentifier("coaching.courts.showAdd")
            }
        }
        .padding(.vertical, 12)
    }

    private func add() {
        saving = true
        Task {
            defer { saving = false }
            let trimmed = name.trimmingCharacters(in: .whitespaces)
            guard !trimmed.isEmpty else { return }
            let input = CourtInput(name: trimmed, address: nil, notes: nil, bookingUrl: nil, bookingNote: nil, id: nil, active: nil)
            if await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.courtsSave, input) }) != nil {
                toasts.success("Court saved")
                name = ""
                adding = false
                await reload()
            }
        }
    }

    private func move(_ index: Int, _ delta: Int) {
        let target = index + delta
        guard target >= 0, target < courts.count else { return }
        moving = true
        Task {
            defer { moving = false }
            var ids = courts.map(\.id)
            ids.swapAt(index, target)
            if await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.courtsReorder, CourtsReorderInput(courtIds: ids)) }) != nil {
                await reload()
            }
        }
    }

    private func remove(_ court: Court) async {
        if await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.courtsDelete, CourtIdInput(courtId: court.id)) }) != nil {
            toasts.success("Court removed.")
            await reload()
        }
    }
}

struct RenameCourtScreen: View {
    let courtId: String
    @Environment(SessionStore.self) private var session
    @Environment(Navigator.self) private var navigator

    var body: some View {
        if session.account?.isProvider == true {
            Loaded(load: { () async throws(APIError) in
                try await session.api.run(.courtsList)
            }, reloadsOnDataChange: false) { courts, reload in
                if let court = courts.first(where: { $0.id == courtId }) {
                    RenameCourtForm(court: court, reload: reload)
                } else {
                    ContentUnavailableView("That court is gone.", systemImage: "tennis.racket")
                        .navigationTitle(CoachingChrome.renameTitle)
                        .navigationBarTitleDisplayMode(.inline)
                }
            }
        } else {
            ContentUnavailableView(CoachingChrome.courtsUnavailable, systemImage: "lock")
                .navigationTitle(CoachingChrome.renameTitle)
                .navigationBarTitleDisplayMode(.inline)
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
        Form {
            FormField("Court name", text: Binding { name ?? court.name } set: { name = $0 }, identifier: "coaching.courts.rename.name")
            Section {
                Button(saving ? "Saving…" : "Rename") { endEditingThen { save() } }
                    .buttonStyle(EPButtonStyle(role: .primary))
                    .frame(maxWidth: .infinity, minHeight: 44)
                    .disabled(saving || (name ?? court.name).trimmingCharacters(in: .whitespaces).isEmpty)
                    .transaction { $0.animation = nil }
                    .accessibilityIdentifier("coaching.courts.rename.save")
                Button("Cancel") { navigator.pop() }
                    .buttonStyle(.plain)
                    .epText(.accent)
                    .frame(maxWidth: .infinity, minHeight: 44)
                    .accessibilityIdentifier("coaching.courts.rename.cancel")
            }
        }
        .scrollContentBackground(.hidden)
        .navigationTitle(CoachingChrome.renameTitle)
        .navigationBarTitleDisplayMode(.inline)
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
            if await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.courtsSave, input) }) != nil {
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

    var body: some View {
        if session.account?.isProvider == true, let scope = checkoutScope(session), let date = navigator.coachNav?.today {
            EPPageScreen(title: nil, header: {
                EPPageHeader(title: CoachingChrome.gapTitle, back: { navigator.pop() })
            }) {
                CoachingGapContent(scope: scope, date: date).id("\(scope)#\(date)")
            }
            .navigationBarBackButtonHidden(true)
        .toolbar(.hidden, for: .navigationBar)
        } else {
            ContentUnavailableView(CoachingChrome.gapUnavailable, systemImage: "lock")
                .navigationTitle(CoachingChrome.gapTitle)
                .navigationBarTitleDisplayMode(.inline)
        }
    }
}

private struct CoachingGapContent: View {
    let scope: String
    let date: String
    @Environment(SessionStore.self) private var session
    @Environment(Navigator.self) private var navigator
    @Environment(Toasts.self) private var toasts
    @State private var machine = AvailabilityGapMachine()

    private var window: String { "\(scope)#\(date)" }

    private func live() -> String? {
        guard session.account?.isProvider == true, let current = navigator.coachNav?.today else { return nil }
        return checkoutScope(session).map { "\($0)#\(current)" }
    }

    var body: some View {
        let reread = machine.rereadToken
        ScrollView {
            SageCopy { Text(CoachingChrome.gapNote) }
                .padding(.horizontal, 16)
                .padding(.top, 12)
                .accessibilityIdentifier("coaching.gap.note")
            VStack(alignment: .leading, spacing: 0) {
                ForEach(Array(GapSnapshot.choices.enumerated()), id: \.element) { index, choice in
                    if index > 0 {
                        Rectangle().fill(EP.hairline).frame(height: EmeraldPearl.Geometry.hairline)
                            .accessibilityHidden(true)
                    }
                    Button { choose(choice) } label: {
                        HStack {
                            Text("\(choice) min")
                            Spacer(minLength: 8)
                            if machine.selection == choice { Image(systemName: "checkmark").accessibilityHidden(true) }
                        }
                        .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .disabled(machine.phase != .ready || machine.busy)
                    .accessibilityAddTraits(machine.selection == choice ? .isSelected : [])
                    .accessibilityIdentifier("coaching.gap.\(choice)")
                }
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 4)
            .background(EP.white, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(EP.hairline, lineWidth: 1))
            .padding(.horizontal, 16)
            .padding(.top, 12)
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
        .onDisappear { machine.open(scope: nil) }
    }

    private func start() async {
        guard machine.scope != window, live() == window else { return }
        machine.open(scope: window)
        await read()
    }

    private func read() async {
        guard let token = machine.beginRead(current: live()) else { return }
        do throws(APIError) {
            let result = try await session.api.run(.availabilityDays, AvailabilityInput(from: date, to: date, role: nil))
            machine.applyRead(result, token: token, current: live())
        } catch {
            let effect = machine.readFailed(token: token, current: live())
            guard effect == .needsReread || effect == .keptCurrent else { return }
            session.handle(error)
            toasts.error(error)
        }
    }

    private func choose(_ choice: Int) {
        guard let dispatch = machine.begin(choice, current: live()) else { return }
        Task { await write(dispatch) }
    }

    private func write(_ dispatch: AvailabilityGapMachine.Dispatch) async {
        guard machine.mayDispatch(dispatch, current: live()) else {
            machine.abandon(dispatch)
            return
        }
        let result: Result<AvailabilityGapResult, APIError>
        do throws(APIError) {
            result = .success(try await session.api.run(.availabilitySetGap, AvailabilitySetGapInput(gapMinutes: dispatch.gapMinutes, revision: dispatch.revision, range: AvailabilityRange(from: date, to: date))))
        } catch {
            result = .failure(error)
        }
        let effect = machine.finish(id: dispatch.id, outcome: AvailabilityGapMachine.classify(result), current: live())
        if effect == .saved { toasts.success("Saved") }
        if case .failure(let error) = result, effect == .needsReread {
            session.handle(error)
            toasts.error(error)
        }
    }
}

struct CoachingCancelScreen: View {
    @Environment(SessionStore.self) private var session
    @Environment(Navigator.self) private var navigator

    var body: some View {
        if session.account?.isProvider == true {
            EPPageScreen(title: nil, header: {
                EPPageHeader(title: "Cancellation rules", back: { navigator.pop() })
            }) {
                CoachingCancelContent()
            }
            .navigationBarBackButtonHidden(true)
        .toolbar(.hidden, for: .navigationBar)
        } else {
            ContentUnavailableView("Cancellation rules aren’t available here.", systemImage: "lock")
                .navigationTitle("Cancellation rules")
                .navigationBarTitleDisplayMode(.inline)
        }
    }
}

private struct CoachingCancelContent: View {
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @State private var settings: ProviderSettings?
    @State private var busy = false

    private var window: Int? { settings?.cancelWindowHours }
    private var fee: Int? { settings?.lateCancelFeePct }

    private let windows = [12, 24, 48]
    private let fees = [(0, "Nothing"), (50, "Half"), (100, "Full")]

    var body: some View {
        ScrollView {
            SageCopy { Text("How late I allow free cancellation, and what I charge after that.") }
                .padding(.horizontal, 16)
                .padding(.top, 12)
                .accessibilityIdentifier("coaching.cancel.note")
            Text("Free until").font(.subheadline.weight(.bold)).foregroundStyle(EP.ink)
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.horizontal, 16)
                .padding(.top, 12)
            optionCard(options: windows.map { ($0, "\($0) hours") }, selection: window, identifier: "coaching.cancel.window") { choose(window: $0) }
            Text("Late fee").font(.subheadline.weight(.bold)).foregroundStyle(EP.ink)
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.horizontal, 16)
                .padding(.top, 12)
            optionCard(options: fees, selection: fee, identifier: "coaching.cancel.fee") { choose(fee: $0) }
        }
        .task { await load() }
    }

    private func optionCard(options: [(Int, String)], selection: Int?, identifier: String, choose: @escaping (Int) -> Void) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            ForEach(Array(options.enumerated()), id: \.element.0) { index, option in
                if index > 0 { Rectangle().fill(EP.hairline).frame(height: EmeraldPearl.Geometry.hairline) }
                Button { choose(option.0) } label: {
                    HStack {
                        Text(option.1)
                        Spacer(minLength: 8)
                        if selection == option.0 { Image(systemName: "checkmark").accessibilityHidden(true) }
                    }
                    .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                    .padding(.horizontal, 16)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .disabled(busy || selection == nil)
                .accessibilityAddTraits(selection == option.0 ? .isSelected : [])
                .accessibilityIdentifier("\(identifier).\(option.0)")
            }
        }
        .padding(.vertical, 4)
        .background(EP.white, in: RoundedRectangle(cornerRadius: EmeraldPearl.Geometry.cardRadius, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: EmeraldPearl.Geometry.cardRadius, style: .continuous).strokeBorder(EP.hairline, lineWidth: EmeraldPearl.Geometry.hairline))
        .padding(.horizontal, 16)
    }

    private func load() async {
        do throws(APIError) {
            let loaded: ProviderSettings = try await session.api.run(.providerSettings)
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

    private func save(_ input: ProviderUpdateInput) {
        guard !busy else { return }
        busy = true
        Task {
            defer { busy = false }
            do throws(APIError) {
                _ = try await session.api.run(.providerUpdate, input)
                guard !Task.isCancelled else { return }
                if let loaded: ProviderSettings = try? await session.api.run(.providerSettings) { settings = loaded }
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
            let loaded: NotificationPreferences = try await session.api.run(.notificationsPreferences)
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
                let saved: NotificationPreferences = try await session.api.run(.notificationsSetPreferences, patch)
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
