import SwiftUI
import VamoKit

struct NewOfferingScreen: View {
    var kind: String? = nil
    var date: String? = nil
    var time: String? = nil
    @Environment(SessionStore.self) private var session

    var body: some View {
        Loaded(load: { () async throws(APIError) in
            let settings: ProviderSettings = try await session.api.run(.getCoachSettings, NoInput())
            let courts: [Court] = try await session.api.allPages(.listCourts, NoInput())
            return (settings, courts)
        }, reloadsOnDataChange: false) { data, _ in
            OfferingForm(settings: data.0, courts: data.1, offering: nil, initialKind: kind, initialDate: date, initialTime: time, saved: { _ in }) {
                Section { } footer: { SageCopy { Text("Weekly group lessons, open times for private lessons, or a one-off.") } }
            }
        }
        .navigationTitle(kind == "hitting" ? "Add hitting times" : "Add a lesson")
    }
}

enum SeriesLine: Identifiable {
    case session(SessionView)
    case gap(Offering.Gap)

    var id: String {
        switch self {
        case .session(let s): s.id
        case .gap(let g): "gap-\(g.startsAt.timeIntervalSince1970)"
        }
    }

    var date: Date {
        switch self {
        case .session(let s): s.startsAt
        case .gap(let g): g.startsAt
        }
    }

    static func merge(_ sessions: [SessionView], _ gaps: [Offering.Gap]) -> [SeriesLine] {
        (sessions.map(SeriesLine.session) + gaps.map(SeriesLine.gap)).sorted { $0.date < $1.date }
    }
}

struct OfferingScreen: View {
    let offeringId: String
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @Environment(Navigator.self) private var navigator
    @State private var confirmStop = false
    @State private var stopPreview: StopPreview?
    @State private var notice: String?
    @State private var confirmEmpty = false

    struct Data: Sendable {
        let offering: Offering
        let settings: ProviderSettings
        let courts: [Court]
        let upcoming: [SessionView]
    }

    var body: some View {
        Loaded(load: load, reloadsOnDataChange: false) { data, reload in
            let once = data.offering.repeatWeekdays == nil && data.offering.slotsPerDay <= 1
            OfferingForm(settings: data.settings, courts: data.courts, offering: data.offering, saved: { kept in
                if let kept, kept > 0 { notice = "\(kept) booked time(s) kept their original time. Move each one if needed." }
                Task { await reload() }
            }) {
                Section {
                    if let status = data.offering.statusText { Text(status).font(.subheadline.weight(.medium)) }
                    if let invite = data.offering.inviteText { Text(invite).font(.subheadline).foregroundStyle(SagePaint.secondaryText) }
                    if let empty = data.offering.emptyDates, empty.count > 0 {
                        Button(role: .destructive) { confirmEmpty = true } label: { Text(empty.label).foregroundStyle(SagePaint.destructive) }
                            .accessibilityIdentifier("offering.removeEmpty")
                            .alert(empty.confirm, isPresented: $confirmEmpty) {
                                Button("Keep them", role: .cancel) {}
                                Button(empty.label, role: .destructive) { Task { await removeEmpty(reload) } }
                            }
                    }
                    if data.upcoming.isEmpty { Text("Nothing coming up.").font(.subheadline).foregroundStyle(SagePaint.secondaryText) }
                    ForEach(SeriesLine.merge(data.upcoming, data.offering.gaps ?? [])) { line in
                        switch line {
                        case .session(let s): NavigationLink(value: AppLink.manageSession(id: s.id)) { SessionRow(session: s, showPrice: false) }
                        case .gap(let gap):
                            HStack {
                                Text(gap.text).font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                                Spacer()
                                if let label = gap.addBackLabel, let date = gap.date {
                                    Button(label) { Task { await addBack(date, reload) } }.buttonStyle(.bordered).controlSize(.small)
                                }
                            }
                            .accessibilityIdentifier("offering.gap")
                        }
                    }
                } header: { SageCopy {
                    Text(data.offering.upcomingTitle ?? "Upcoming").accessibilityIdentifier("offering.upcoming")
                } } footer: { SageCopy {
                    if !once { Text(data.offering.status == "archived" ? "This series is stopped." : "Changes apply from now on.") }
                } }
            }
            .navigationTitle(data.offering.title)
            .toolbar {
                if data.offering.status == "active" && !once {
                    ToolbarItem(placement: .topBarTrailing) {
                        Button(role: .destructive) { Task { await previewStop() } } label: { Text("Stop series").foregroundStyle(SagePaint.destructive) }
                            .accessibilityIdentifier("offering.stopSeries")
                    }
                }
            }
            .alert(stopPreview?.title ?? "Stop this series?", isPresented: $confirmStop) {
                if let cancel = stopPreview?.cancelLabel {
                    Button(cancel, role: .destructive) { Task { await stop(cancelBooked: true, kind: data.offering.kind) } }
                }
                if let keep = stopPreview?.keepLabel {
                    Button(keep) { Task { await stop(cancelBooked: false, kind: data.offering.kind) } }
                } else if stopPreview?.cancelLabel == nil {
                    Button("Stop series") { Task { await stop(cancelBooked: false, kind: data.offering.kind) } }
                }
                Button(stopPreview?.backLabel ?? "Back", role: .cancel) {}
            } message: {
                Text(stopPreview?.body ?? "Future times nobody booked are removed. Booked ones stay until you cancel them.")
            }
        }
        .alert(notice ?? "", isPresented: Binding { notice != nil } set: { if !$0 { notice = nil } }) { Button("OK") {} }
        .navigationBarTitleDisplayMode(.inline)
    }

    private func load() async throws(APIError) -> Data {
        let offering = try await session.api.run(.getOffering, OfferingIdInput(offeringId: offeringId))
        let sessions = try await session.api.run(.listCoachSessions, SessionsListInput(days: 60))
        return Data(offering: offering, settings: try await session.api.run(.getCoachSettings, NoInput()), courts: try await session.api.allPages(.listCourts, NoInput()) as [Court],
                    upcoming: offering.upcoming ?? Array(sessions.filter { $0.offeringId == offering.id }.prefix(8)))
    }

    private func addBack(_ date: String, _ reload: @MainActor () async -> Void) async {
        guard let result = await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.addOfferingDate, AddDateInput(offeringId: offeringId, date: date)) }) else { return }
        if let message = result.message { toasts.success(message) }
        await reload()
    }

    private func removeEmpty(_ reload: @MainActor () async -> Void) async {
        guard let result = await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.removeEmptyDates, OfferingIdInput(offeringId: offeringId)) }) else { return }
        if let message = result.message { toasts.success(message) }
        await reload()
    }

    private func previewStop() async {
        do throws(APIError) {
            stopPreview = try await session.api.run(.previewStopOffering, OfferingIdInput(offeringId: offeringId))
            confirmStop = true
        } catch {
            session.handle(error)
            toasts.error(error)
        }
    }

    private func stop(cancelBooked: Bool, kind: String) async {
        guard let result = await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.stopOffering, ArchiveInput(offeringId: offeringId, cancelBooked: cancelBooked)) }) else { return }
        if let message = result.message {
            toasts.success(message)
        } else if result.keptWithBookings > 0 {
            toasts.success("\(result.keptWithBookings) booked time(s) stay on your calendar. Cancel each one to tell the players.")
        } else {
            toasts.success("Series stopped")
        }
        let goTo = result.goTo ?? (kind == "hitting" ? "hitting" : "lessons")
        navigator.replaceTop(with: goTo == "hitting" ? .hitting() : .lessons(), isProvider: true)
    }
}

struct OfferingForm<Header: View>: View {
    let settings: ProviderSettings
    let courts: [Court]
    let offering: Offering?
    var initialKind: String? = nil
    var initialDate: String? = nil
    var initialTime: String? = nil
    let saved: (_ keptWithBookings: Int?) -> Void
    @ViewBuilder var header: () -> Header
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @Environment(Navigator.self) private var navigator
    @State private var form = Draft()
    @State private var filled = false
    @State private var pristine: Draft?
    @State private var confirmDiscard = false
    @Environment(\.dismiss) private var dismiss
    private var dirty: Bool { pristine != nil && form != pristine }
    @State private var saving = false
    @State private var fieldError: FieldError?
    @State private var tiers: [TierOptions.Option] = []
    @State private var students: [Client] = []
    @State private var pastStart = false
    @State private var overlap: String?
    @State private var overlapChoices: OverlapChoices?
    @State private var overlapRequest: OfferingInput?
    @State private var overlapMove = false
    @State private var moveRequest: OfferingInput?
    @State private var movePrompt: String?
    @State private var eventClash: String?
    @State private var eventClashSkip: String?
    @State private var eventClashCancel: String?
    @State private var holidays: String?
    @State private var holidaysSkip: String?
    @State private var holidaysKeep: String?

    struct Draft: Equatable {
        var kind = "group"
        var title = ""
        var description = ""
        var repeatMode = "weekly"
        var startDate = Date()
        var startTime = Date()
        var durationMinutes = 60
        var slotsPerDay = 4
        var repeatWeekdays: Set<Int> = []
        var repeatEveryWeeks = 1
        var hasEnd = false
        var endDate = Date()
        var capacity = 8
        var free = false
        var methods: [PayMethod] = []
        var cardTiming = "at_booking"
        var price = ""
        var acceptsCredits = false
        var levelSystem = ""
        var levelMin = ""
        var levelMax = ""
        var levelTiers: Set<String> = []
        var discipline = ""
        var audience = "adults"
        var ageMin: Int?
        var ageMax: Int?
        var visibility = "public"
        var invitePhone = ""
        var inviteName = ""
        var inviteNameMissing = false
        var courtId = ""
        var locationName = ""
        var locationNote = ""
        var playerId = ""

        mutating func setAge(lo: Int, hi: Int) {
            let clamped = AgeRange.clamp(lo: lo, hi: hi)
            ageMin = clamped.lo
            ageMax = clamped.hi
            audience = AgeRange.audience(lo: clamped.lo, hi: clamped.hi, fallback: audience)
        }
    }

    private var kinds: [String] {
        Labels.shared.selectableOfferingKinds.filter { $0 == "hitting" ? settings.offersHitting : settings.offersCoaching }
    }
    private var oneOnOne: Bool { form.kind == "private" || form.kind == "hitting" }
    private var canPickStudent: Bool { offering == nil && form.repeatMode != "slots" && (form.kind == "private" || form.kind == "semi_private") }
    private var forHitting: Bool { offering == nil && form.kind == "hitting" }
    private var hittingPick: PickedPlayer? { students.first(where: { $0.playerId == form.playerId }).map(PickedPlayer.init(student:)) }
    private var hittingForChips: [PickedPlayer] {
        if let pick = hittingPick { return [pick] }
        if !form.invitePhone.isEmpty { return [PickedPlayer.invite(digits: form.invitePhone)] }
        return []
    }
    private var forStudent: Bool { canPickStudent && !form.playerId.isEmpty }
    private var isOnce: Bool { offering.map { $0.repeatWeekdays == nil && $0.slotsPerDay <= 1 } ?? (form.repeatMode == "once") }

    private var howOften: Binding<String> {
        Binding {
            form.repeatMode == "weekly" ? "weekly\(form.repeatEveryWeeks)" : form.repeatMode
        } set: { value in
            if value.hasPrefix("weekly") {
                form.repeatMode = "weekly"
                form.repeatEveryWeeks = Int(value.dropFirst(6)) ?? 1
            } else {
                form.repeatMode = value
                form.repeatEveryWeeks = 1
            }
        }
    }

    var body: some View {
        Form {
            header()
            Section {
                if offering == nil && kinds.count > 1 {
                    Picker("What are you offering?", selection: Binding { form.kind } set: { choose($0) }) {
                        ForEach(kinds, id: \.self) { Text(Labels.shared.offeringKindSelectable($0)).tag($0) }
                    }
                }
                FormField("Title", text: $form.title)
            } header: { SageCopy {
                if offering != nil { Text(isOnce ? "Edit details" : "Edit series") }
            } }
            whenSection
            priceSection
            whoSection
            whereSection
            Section(header: HStack(spacing: 4) { Image(systemName: "text.alignleft").foregroundStyle(EP.green).accessibilityHidden(true); SageHeader("Description (optional)") }) { MultilineField(label: "Description (optional)", text: $form.description) }
            Section {
                Button(offering == nil ? (saving ? "Publishing…" : "Publish") : (saving ? "Saving…" : "Save changes")) { guard !saving else { return }; endEditingThen { submit() } }
                    .frame(maxWidth: .infinity).disabled(saving).transaction { $0.animation = nil }
            }
        }
        .scrollDismissesKeyboard(.interactively)
        .dismissKeyboardOnTapOutside()
        .environment(\.timeZone, coachCalendar.timeZone)
        .environment(\.calendar, coachCalendar)
        .toolbar {
            ToolbarItem(placement: .confirmationAction) {
                Button(offering == nil ? "Publish" : "Save") { guard !saving else { return }; endEditingThen { submit() } }
                    .disabled(saving)
                    .accessibilityIdentifier("offering.submitTop")
            }
        }
        .onAppear(perform: fill)
        .navigationBarBackButtonHidden(dirty)
        .toolbar {
            if dirty {
                ToolbarItem(placement: .topBarLeading) {
                    Button { confirmDiscard = true } label: { Image(systemName: "chevron.backward") }
                        .accessibilityLabel("Back")
                        .accessibilityIdentifier("form.back")
                }
            }
        }
        .confirmationDialog("Discard changes?", isPresented: $confirmDiscard, titleVisibility: .visible) {
            Button("Discard", role: .destructive) { dismiss() }
            Button("Keep editing", role: .cancel) {}
        }
        .alert(holidays ?? "", isPresented: Binding { holidays != nil } set: { if !$0 { holidays = nil } }) {
            Button(holidaysSkip ?? "Skip them") { resendHolidays("skip") }
            Button(holidaysKeep ?? "Keep them") { resendHolidays("keep") }
            Button("Cancel", role: .cancel) {}
        }
        .alert(eventClash ?? "", isPresented: Binding { eventClash != nil } set: { if !$0 { eventClash = nil } }) {
            if let skip = eventClashSkip {
                Button(skip) {
                    guard var request = overlapRequest else { return }
                    request.skipEventDays = true
                    send(request, move: overlapMove)
                }
            }
            Button(eventClashCancel ?? "Pick another time", role: .cancel) {}
        }
        .alert(movePrompt ?? "", isPresented: Binding { movePrompt != nil } set: { if !$0 { movePrompt = nil } }) {
            Button("Cancel", role: .cancel) {
                if let pristine {
                    form.startDate = pristine.startDate
                    form.startTime = pristine.startTime
                    form.durationMinutes = pristine.durationMinutes
                    form.repeatWeekdays = pristine.repeatWeekdays
                    form.repeatEveryWeeks = pristine.repeatEveryWeeks
                }
            }
            Button("Move") { if let moveRequest { send(moveRequest, move: true) } }
        }
        .alert(overlap ?? "", isPresented: Binding { overlap != nil } set: { if !$0 { overlap = nil } }) {
            if let remove = overlapChoices?.remove {
                Button(remove, role: .destructive) { retry(removeEmpty: true) }
            }
            Button(overlapChoices?.keep ?? (offering == nil ? "Publish anyway" : "Save anyway")) { retry(removeEmpty: false) }
            Button(overlapChoices?.cancel ?? "Cancel", role: .cancel) {}
        }
        .task {
            tiers = (try? await session.api.run(.listLevels, TierOptionsInput(junior: true)).tiers) ?? []
            if offering == nil { students = (try? await session.api.allPages(.listClients, ClientsListInput())) ?? [] }
        }
    }

    private var whenSection: some View {
        Section(header: SageHeader("When")) {
            if form.repeatMode != "slots" {
            Picker("How often", selection: howOften) {
                Text(Labels.shared.offeringRepeat("once")).tag("once")
                Text(Labels.shared.offeringRepeat("weekly")).tag("weekly1")
                Text(Labels.shared.offeringRepeat("biweekly")).tag("weekly2")
                if form.repeatMode == "weekly" && form.repeatEveryWeeks > 2 { Text("Every \(form.repeatEveryWeeks) weeks").tag("weekly\(form.repeatEveryWeeks)") }
            }
            .accessibilityIdentifier("offering.howOften")
            }
            if oneOnOne {
                Toggle(Labels.shared.offeringRepeat("slots"), isOn: Binding { form.repeatMode == "slots" } set: { on in
                    form.repeatMode = on ? "slots" : "weekly"
                    form.repeatEveryWeeks = 1
                })
                .accessibilityIdentifier("offering.slots")
            }
            if form.repeatMode == "slots" { Text("Players pick a time inside your window").font(.caption).foregroundStyle(SagePaint.secondaryText) }
            FormDateTimeRow(label: form.repeatMode == "once" ? "Date" : "Starting", selection: $form.startDate, icon: "clock")
            FormDateTimeRow(label: form.repeatMode == "slots" ? "First slot starts" : "Start time", selection: $form.startTime, components: [.hourAndMinute], icon: "clock")
            if pastStart && form.repeatMode == "once" {
                Text("Pick a time that hasn’t passed yet.").font(.caption).foregroundStyle(SagePaint.error).accessibilityIdentifier("offering.pastStart")
            }
            Picker(form.repeatMode == "slots" ? "Each slot" : "Length", selection: $form.durationMinutes) {
                ForEach([30, 45, 60, 75, 90, 120, 180], id: \.self) { Text("\($0) minutes").tag($0) }
            }
            if form.repeatMode == "slots" {
                Picker("Slots per day", selection: $form.slotsPerDay) { ForEach(1...12, id: \.self) { Text("\($0)").tag($0) } }
            }
            if form.repeatMode != "once" {
                HStack(spacing: 6) {
                    ForEach(0..<7, id: \.self) { day in
                        let on = form.repeatWeekdays.contains(day)
                        Button(Labels.shared.weekdays[day]) {
                            if on { form.repeatWeekdays.remove(day) } else { form.repeatWeekdays.insert(day) }
                        }
                        .font(.caption.weight(.medium))
                        .frame(maxWidth: .infinity, minHeight: 34)
                        .foregroundStyle(on ? Color.white : Color.primary)
                        .background(on ? Color.accentColor : SagePaint.fill, in: RoundedRectangle(cornerRadius: 8))
                        .buttonStyle(.plain)
                        .accessibilityAddTraits(on ? .isSelected : [])
                    }
                }
                Toggle("Ends (optional)", isOn: $form.hasEnd)
                if form.hasEnd { FormDateTimeRow(label: "Ends on", selection: $form.endDate, icon: "clock") }
            }
        }
    }

    private var priceSection: some View {
        Section {
            Toggle("Free", isOn: $form.free)
            if !form.free {
                LabeledContent {
                    KeypadField(label: oneOnOne ? "Price" : "Price per player", placeholder: "$0", text: $form.price)
                } label: {
                    HStack(spacing: 4) {
                        Image(systemName: "creditcard").foregroundStyle(EP.green).accessibilityHidden(true)
                        Text(oneOnOne ? "Price" : "Price per player")
                    }
                }
                FieldErrorText(error: fieldError, field: "priceCents")
                if let preview = MoneyParse.cents(form.price) {
                    Text(MoneyParse.savedLine(preview)).font(.footnote).foregroundStyle(SagePaint.secondaryText)
                        .accessibilityIdentifier("offering.price.savedAs")
                }
                Toggle("Packages can be used", isOn: $form.acceptsCredits)
                PayMethodsFields(choices: settings.payHow.methodChoices, methods: $form.methods, cardTiming: $form.cardTiming,
                                 atBookingLabel: form.repeatMode == "weekly" && forStudent ? settings.weeklyCardText : nil)
            }
        } header: { SageCopy {
            Text("Price")
        } }
    }

    private var whoSection: some View {
        Section {
            if forHitting {
                PlayerPickerField(title: "For", placeholder: "Search a player",
                    text: hittingPick?.name ?? (form.invitePhone.isEmpty ? "" : "Text an invite to " + PickedPlayer.formatInvitePhone(form.invitePhone)),
                    chips: hittingForChips, onRemoveChip: { _ in form.playerId = ""; form.invitePhone = ""; form.inviteName = "" },
                    students: students.map(PickedPlayer.init(student:)), identifier: "offering.for",
                    onPick: { pick in
                        form.playerId = pick.playerId ?? ""
                        form.invitePhone = ""
                        form.inviteName = ""
                    }, onInvitePhone: { digits in
                        form.playerId = ""
                        form.invitePhone = digits
                        form.inviteName = ""
                        toasts.success("Invite text ready for \(PickedPlayer.formatInvitePhone(digits)).")
                    })
                if !form.invitePhone.isEmpty {
                    FormField("Name for text", text: $form.inviteName, prompt: "Their name", identifier: "offering.forName", boxed: true, labelWeight: .regular)
                    if form.inviteNameMissing {
                        Text("Add their name for the text.").font(.caption).foregroundStyle(Color.red)
                            .accessibilityIdentifier("offering.forNameMissing")
                    }
                }
            }
            if canPickStudent && !students.isEmpty {
                Picker("Student (optional)", selection: $form.playerId) {
                    Text("Anyone can book").tag("")
                    ForEach(students) { Text($0.pickerName).tag($0.playerId) }
                }
                .accessibilityIdentifier("offering.student")
            }
            if forStudent, let name = students.first(where: { $0.playerId == form.playerId })?.playerName {
                Text(Labels.shared.offeringCopy("onlyForStudent", ["name": name])).font(.subheadline).foregroundStyle(SagePaint.secondaryText).accessibilityIdentifier("offering.onlyFor")
            }
            if !oneOnOne && form.repeatMode != "slots" {
                Stepper(value: $form.capacity, in: (form.kind == "semi_private" ? 2 : 1)...(form.kind == "semi_private" ? 4 : 40)) {
                    HStack(spacing: 4) {
                        Image(systemName: "person.2").foregroundStyle(EP.green).accessibilityHidden(true)
                        Text("Players per \(Labels.shared.offeringNoun(form.kind)): \(form.capacity)")
                    }
                }
            }
            if !oneOnOne {
                Picker("Format", selection: $form.discipline) {
                    Text("Any").tag("")
                    Text("Singles").tag("singles")
                    Text("Doubles").tag("doubles")
                    Text("Women’s doubles").tag("womens_doubles")
                    Text("Men’s doubles").tag("mens_doubles")
                    Text("Mixed doubles").tag("mixed_doubles")
                }
            }
            if !forStudent {
            Picker("Level guide", selection: $form.levelSystem) {
                Text("All levels").tag("")
                Text("NTRP").tag("ntrp")
                Text("UTR").tag("utr")
                Text("WTN").tag("wtn")
            }
            if !form.levelSystem.isEmpty {
                HStack(spacing: 16) {
                    FormField("From", text: $form.levelMin, keyboard: .decimalPad)
                    FormField("To", text: $form.levelMax, keyboard: .decimalPad)
                }
            }
            if !tiers.isEmpty {
                DisclosureGroup("Levels for players without a rating (optional)") {
                    ForEach(tiers.filter { form.audience != "adults" || !$0.juniorsOnly }) { tier in
                        Toggle(tier.label, isOn: Binding { form.levelTiers.contains(tier.value) } set: { on in
                            if on { form.levelTiers.insert(tier.value) } else { form.levelTiers.remove(tier.value) }
                        })
                    }
                    Text("Players with a matching rating or one of these levels book straight away; others ask and you approve.")
                        .font(.caption).foregroundStyle(SagePaint.secondaryText)
                }
                .accessibilityIdentifier("offering.levelTiers")
            }
            AgeRangeSlider(
                lo: Binding(get: { form.ageMin ?? AgeRange.min }, set: { form.setAge(lo: $0, hi: form.ageMax ?? AgeRange.max) }),
                hi: Binding(get: { form.ageMax ?? AgeRange.max }, set: { form.setAge(lo: form.ageMin ?? AgeRange.min, hi: $0) }),
                identifier: "offering.ages")
            Picker("Who can see it", selection: $form.visibility) {
                Text("Anyone with your page link").tag("public")
                Text("Only your students").tag("clients")
                Text("Only players you add").tag("invite")
            }
            }
        } header: { SageCopy {
            Text("Who")
        } } footer: { SageCopy {
            if !forStudent {
                Text("Players outside the range can request to join; you approve."
                     + (settings.safetyStatus != "verified" ? " Junior lessons unlock after your safety check." : ""))
            }
        } }
    }

    private var whereSection: some View {
        Section(header: SageHeader("Where")) {
            CourtPicker(courtId: $form.courtId, place: $form.locationName, courts: courts.map(CourtOption.init), scope: "offeringForm.court", icon: "mappin.and.ellipse")
            FormField("Note for players (optional)", text: $form.locationNote, prompt: "Bring water; balls provided")
        }
    }

    private func choose(_ kind: String) {
        let defaultTitles = Set(["private", "semi_private", "group", "hitting"].map { Labels.shared.offeringKind($0) })
        form.kind = kind
        form.playerId = ""
        form.invitePhone = ""
        form.inviteName = ""
        form.capacity = offeringDefaultCapacity[kind] ?? 1
        form.price = settings.rate(for: kind).map(dollars) ?? ""
        if form.title.isEmpty || defaultTitles.contains(form.title) { form.title = Labels.shared.offeringKind(kind) }
        if form.repeatMode == "slots" && !(kind == "private" || kind == "hitting") { form.repeatMode = "weekly" }
    }

    private func fill() {
        guard !filled else { return }
        fillDraft()
        pristine = form
    }

    private func fillDraft() {
        filled = true
        let tz = settings.timezone
        if let o = offering {
            form.kind = o.kind; form.title = o.title; form.description = o.description ?? ""
            form.repeatMode = o.slotsPerDay > 1 ? "slots" : (o.repeatWeekdays != nil ? "weekly" : "once")
            if let start = Zoned.date(o.startDate, o.startTime, timeZone: tz) { form.startDate = start; form.startTime = start }
            form.durationMinutes = o.durationMinutes; form.slotsPerDay = o.slotsPerDay
            form.repeatWeekdays = Set(o.repeatWeekdays ?? []); form.repeatEveryWeeks = o.repeatEveryWeeks
            if let end = o.endDate.flatMap({ Zoned.date($0, "12:00", timeZone: tz) }) { form.hasEnd = true; form.endDate = end }
            form.capacity = o.capacity; form.price = dollars(o.priceCents); form.acceptsCredits = o.acceptsCredits
            form.free = o.priceCents == 0; form.methods = o.methods; form.cardTiming = o.cardTiming ?? "at_booking"
            form.levelSystem = o.levelSystem ?? ""; form.levelMin = o.levelMin.map(number) ?? ""; form.levelMax = o.levelMax.map(number) ?? ""
            form.levelTiers = Set(o.levelTiers ?? [])
            form.discipline = o.discipline ?? ""; form.audience = o.audience; form.ageMin = o.ageMin; form.ageMax = o.ageMax; form.visibility = o.visibility
            form.courtId = o.courtId ?? ""; form.locationName = o.locationName ?? ""; form.locationNote = o.locationNote ?? ""
        } else {
            let kind = initialKind.map { Labels.shared.presentedOfferingKind($0) }.flatMap { kinds.contains($0) ? $0 : nil } ?? kinds.first ?? "group"
            form.kind = kind
            if initialDate != nil { form.repeatMode = "once" }
            form.title = Labels.shared.offeringKind(kind)
            form.capacity = offeringDefaultCapacity[kind] ?? 1
            form.price = settings.rate(for: kind).map(dollars) ?? ""
            form.methods = settings.payHow.methodChoices.filter(\.allowed).map(\.value)
            let today = Zoned.today(tz)
            let tomorrow = Zoned.strings(Date.now.addingTimeInterval(86_400), timeZone: tz).date
            let fallback = Zoned.date(today, "18:00", timeZone: tz).map { $0.timeIntervalSinceNow >= 3_600 } == true ? today : tomorrow
            let start = settings.defaultStart ?? ProviderSettings.DefaultStart(date: fallback, time: "18:00")
            let picked = initialDate.flatMap { day in initialTime.flatMap { Zoned.date(day, $0, timeZone: tz) } }
            let day = initialDate.flatMap { $0 > start.date ? $0 : nil } ?? start.date
            if let first = picked ?? Zoned.date(day, start.time, timeZone: tz) { form.startDate = first; form.startTime = first }
            form.repeatWeekdays = [Zoned.calendar(tz).component(.weekday, from: form.startDate) - 1]
            form.courtId = courts.first?.id ?? ""
        }
    }

    private var coachCalendar: Calendar { Zoned.calendar(settings.timezone) }

    private func dollars(_ cents: Int) -> String { cents % 100 == 0 ? String(cents / 100) : String(format: "%.2f", Double(cents) / 100) }
    private func number(_ value: Double) -> String { value == value.rounded() ? String(Int(value)) : String(value) }
    private func cents(_ text: String) -> Int? { MoneyParse.cents(text) }

    private func submit() {
        if !form.free && (cents(form.price) ?? 0) <= 0 {
            let message = "Add a price, or make it free."
            fieldError = FieldError(field: "priceCents", message: message)
            toasts.error(APIError(code: "invalid_input", message: message, status: 400))
            return
        }
        let tz = settings.timezone
        let day = Zoned.strings(form.startDate, timeZone: tz).date
        let time = Zoned.strings(form.startTime, timeZone: tz).time
        let input = OfferingInput(
            offeringId: offering?.id, kind: offering == nil ? form.kind : nil, title: form.title,
            description: form.description.isEmpty ? nil : form.description,
            discipline: form.discipline.isEmpty ? nil : form.discipline, audience: form.audience,
            capacity: form.repeatMode == "slots" ? 1 : form.capacity,
            priceCents: form.free ? 0 : (cents(form.price) ?? 0), methods: form.free ? [] : form.methods,
            cardTiming: !form.free && form.methods.contains("card") ? form.cardTiming : nil,
            acceptsCredits: !form.free && form.acceptsCredits,
            levelSystem: form.levelSystem.isEmpty ? nil : form.levelSystem,
            levelMin: form.levelSystem.isEmpty ? nil : Double(form.levelMin), levelMax: form.levelSystem.isEmpty ? nil : Double(form.levelMax),
            levelTiers: tiers.filter { form.levelTiers.contains($0.value) && (form.audience != "adults" || !$0.juniorsOnly) }.map(\.value),
            visibility: form.visibility, courtId: form.courtId.isEmpty ? nil : form.courtId,
            locationName: form.courtId.isEmpty && !form.locationName.isEmpty ? form.locationName : nil,
            locationNote: form.locationNote.isEmpty ? nil : form.locationNote,
            startDate: day, startTime: time, durationMinutes: form.durationMinutes,
            slotsPerDay: form.repeatMode == "slots" ? form.slotsPerDay : 1,
            repeatWeekdays: form.repeatMode == "once" ? nil : form.repeatWeekdays.sorted(),
            repeatEveryWeeks: form.repeatEveryWeeks,
            endDate: form.repeatMode != "once" && form.hasEnd ? Zoned.strings(form.endDate, timeZone: tz).date : nil,
            ageMin: form.ageMin, ageMax: form.ageMax)
        var request = input
        request.forPlayerId = (canPickStudent || forHitting) && !form.playerId.isEmpty ? form.playerId : nil
        if forHitting, !form.invitePhone.isEmpty {
            guard !form.inviteName.trimmingCharacters(in: .whitespaces).isEmpty else { form.inviteNameMissing = true; return }
            form.inviteNameMissing = false
            request.forPhone = form.invitePhone
            request.forName = form.inviteName.trimmingCharacters(in: .whitespaces)
        }
        if offering == nil && form.repeatMode == "once", let start = Zoned.date(day, time, timeZone: tz), start <= .now {
            pastStart = true
            return
        }
        pastStart = false
        send(request)
    }

    private func resendHolidays(_ choice: String) {
        guard var request = overlapRequest else { return }
        request.holidays = choice
        send(request, move: overlapMove)
    }

    private func retry(removeEmpty: Bool) {
        guard var request = overlapRequest else { return }
        request.allowOverlap = true
        request.removeEmpty = removeEmpty ? true : nil
        send(request, move: overlapMove)
    }

    private func send(_ request: OfferingInput, move: Bool = false) {
        overlapMove = move
        saving = true
        fieldError = nil
        Task {
            defer { saving = false }
            let api = session.api
            let isNew = offering == nil
            let result: OfferingSaved
            do throws(APIError) {
                result = isNew ? try await api.run(.createOffering, request) : try await api.run(move ? .moveOffering : .updateOffering, request)
                session.dataChanged()
            } catch {
                if error.reason == "move_needed" {
                    do throws(APIError) {
                        let text = try await api.run(.previewMoveOffering, request).text
                        moveRequest = request
                        movePrompt = text
                        return
                    } catch {
                        send(failed: error, request)
                        return
                    }
                }
                send(failed: error, request)
                return
            }
            finish(result, isNew: isNew)
        }
    }

    private func send(failed error: APIError, _ request: OfferingInput) {
        if error.reason == "holidays" {
            overlapRequest = request
            holidaysSkip = error.choice("skip")
            holidaysKeep = error.choice("keep")
            holidays = error.message
            return
        }
        if error.reason == "overlap_event" {
            overlapRequest = request
            eventClashSkip = error.choice("skip")
            eventClashCancel = error.choice("cancel")
            eventClash = error.message
            return
        }
        if error.reason == "overlap_empty" {
            overlapRequest = request
            overlapChoices = error.overlapChoices
            overlap = SessionMoveClash.message(for: error)
            return
        }
        session.handle(error)
        fieldError = FieldError(error)
        toasts.error(error)
    }

    private func finish(_ result: OfferingSaved, isNew: Bool) {
        if let overlaps = result.eventOverlaps, !overlaps.isEmpty {
            toasts.success((isNew ? "Published" : "Saved") + ". Heads-up: it overlaps " + overlaps.map { "\($0.title) on \(VamoFormat.eventDateRange($0.date, $0.date))" }.joined(separator: ", ") + ".")
        } else {
            toasts.success([result.message, result.notice].compactMap { $0 }.joined(separator: " ").nonEmpty ?? (isNew ? "Published" : "Saved"))
        }
        pristine = form
        if isNew {
            navigator.replaceTop(with: result.sessionId.map { .manageSession(id: $0) } ?? .offering(id: result.offering.id), isProvider: true)
        } else {
            saved(result.keptWithBookings)
        }
    }
}

private let offeringDefaultCapacity = ["private": 1, "semi_private": 2, "group": 8, "hitting": 1]

extension OfferingForm where Header == EmptyView {
    init(settings: ProviderSettings, courts: [Court], offering: Offering?, saved: @escaping (Int?) -> Void) {
        self.init(settings: settings, courts: courts, offering: offering, saved: saved) { EmptyView() }
    }
}

private extension String {
    var nonEmpty: String? { isEmpty ? nil : self }
}
