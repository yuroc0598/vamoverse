import SwiftUI
import VamoKit

struct EventFormScreen: View {
    let eventId: String?
    var kind: String? = nil
    @Environment(SessionStore.self) private var session

    struct Data: Sendable {
        let defaults: EventNewDefaults
        let detail: EventDetail?
        let tiers: [TierOptions.Option]
    }

    var body: some View {
        Loaded(load: { () async throws(APIError) in
            let defaults = try await session.api.run(.eventsNewDefaults)
            var detail: EventDetail?
            if let eventId { detail = try await session.api.run(.eventsGet, EventIdInput(eventId: eventId)) }
            let tiers = try await session.api.run(.profileTierOptions, TierOptionsInput(junior: true)).tiers
            return Data(defaults: defaults, detail: detail, tiers: tiers)
        }) { data, _ in
            if eventId == nil && !data.defaults.canCreate {
                ContentUnavailableView("You can’t create events yet", systemImage: "calendar.badge.exclamationmark",
                                       description: Text(data.defaults.message ?? ""))
            } else {
                EventForm(defaults: data.defaults, detail: data.detail, tiers: data.tiers, initialKind: kind)
            }
        }
        .navigationTitle(eventId == nil ? "New event" : "Edit event")
        .navigationBarTitleDisplayMode(.inline)
    }
}

private struct EventForm: View {
    let defaults: EventNewDefaults
    let detail: EventDetail?
    let tiers: [TierOptions.Option]
    var initialKind: String?
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @Environment(Navigator.self) private var navigator
    @State private var d = Draft()
    @State private var filled = false
    @State private var saving = false
    @State private var fieldError: FieldError?

    struct OptionDraft: Identifiable, Equatable {
        let id = UUID()
        var serverId: String?
        var label = "Whole camp"
        var price = ""
        var early = false
        var earlyPrice = ""
        var earlyUntil = Date()
        var allDays = true
        var from = Date()
        var to = Date()
        var format = "singles"
        var gender = "open"
        var divisionCapacity = 16
        var divAgeMin = ""
        var divAgeMax = ""
        var divLevelSystem = ""
        var divLevelMin = ""
        var divLevelMax = ""
    }

    struct Draft {
        var kind = "camp"
        var title = ""
        var description = ""
        var audience = "juniors"
        var courtId = ""
        var locationName = ""
        var locationNote = ""
        var startDate = Calendar.current.date(byAdding: .day, value: 30, to: .now) ?? .now
        var endDate = Calendar.current.date(byAdding: .day, value: 34, to: .now) ?? .now
        var weekdays: Set<Int> = [1, 2, 3, 4, 5]
        var startTime = Calendar.current.date(bySettingHour: 9, minute: 0, second: 0, of: .now) ?? .now
        var endTime = Calendar.current.date(bySettingHour: 12, minute: 0, second: 0, of: .now) ?? .now
        var free = false
        var methods: [PayMethod] = []
        var capacity = 20
        var ageMin = ""
        var ageMax = ""
        var levelSystem = ""
        var levelMin = ""
        var levelMax = ""
        var levelTiers: Set<String> = []
        var hasDeadline = false
        var deadline = Date()
        var fullRefundDaysBefore = 7
        var lateRefundPct = 50
        var listed = true
        var options: [OptionDraft] = [OptionDraft()]
        var waiver = ""
    }

    private var isNew: Bool { detail == nil }
    private var tz: String { detail?.event.timezone ?? defaults.timezone }

    var body: some View {
        Form {
            if isNew {
                Picker("Type", selection: $d.kind) {
                    Text(Labels.shared.eventKind("camp")).tag("camp")
                    Text(Labels.shared.eventKind("match")).tag("match")
                }
                .pickerStyle(.segmented)
                .accessibilityIdentifier("eventForm.kind")
            }
            Section {
                FormField("Title", text: $d.title, prompt: d.kind == "match" ? "Fall Open" : "Summer Junior Camp").accessibilityIdentifier("eventForm.title")
                FormField("Description (optional)", text: $d.description, multiline: true)
            }
            Section("Who can sign up") {
                Picker("For", selection: $d.audience) {
                    ForEach(defaults.audiences) { choice in Text(audienceLabel(choice.value)).tag(choice.value).selectionDisabled(!choice.allowed) }
                }
                ForEach(defaults.audiences.filter { !$0.allowed }) { choice in
                    if let message = choice.message { Text("\(audienceLabel(choice.value)): \(message)").font(.caption).foregroundStyle(.secondary) }
                }
                HStack(spacing: 16) {
                    FormField("Min age (optional)", text: $d.ageMin, keyboard: .numberPad)
                    FormField("Max age (optional)", text: $d.ageMax, keyboard: .numberPad)
                }
                Picker(d.kind == "match" ? "Event’s level" : "Rating range", selection: $d.levelSystem) {
                    Text("None").tag("")
                    Text("UTR").tag("utr")
                    Text("NTRP").tag("ntrp")
                    Text("WTN").tag("wtn")
                }
                if !d.levelSystem.isEmpty {
                    HStack(spacing: 16) {
                        FormField("From", text: $d.levelMin, keyboard: .decimalPad)
                        FormField("To", text: $d.levelMax, keyboard: .decimalPad)
                    }
                }
                DisclosureGroup("Levels for players without a rating (optional)") {
                    ForEach(tiers.filter { d.audience != "adults" || !$0.juniorsOnly }) { tier in
                        Toggle(tier.label, isOn: Binding { d.levelTiers.contains(tier.value) } set: { on in
                            if on { d.levelTiers.insert(tier.value) } else { d.levelTiers.remove(tier.value) }
                        })
                    }
                }
            }
            Section("Where") {
                Picker("Court", selection: $d.courtId) {
                    Text("Somewhere else").tag("")
                    ForEach(defaults.courts) { Text($0.name).tag($0.id) }
                }
                if d.courtId.isEmpty { FormField("Place", text: $d.locationName, prompt: "Mitchell Park, courts 1–4") }
                FormField("Location notes (optional)", text: $d.locationNote, prompt: "Meet at the clubhouse")
            }
            if isNew {
                Section {
                    DatePicker("First day", selection: $d.startDate, displayedComponents: .date)
                    DatePicker("Last day", selection: $d.endDate, in: d.startDate..., displayedComponents: .date)
                    HStack {
                        ForEach(0..<7, id: \.self) { day in
                            let on = d.weekdays.contains(day)
                            Button(String(Labels.shared.weekdays[day].prefix(2))) { if on { d.weekdays.remove(day) } else { d.weekdays.insert(day) } }
                                .buttonStyle(.bordered).tint(on ? .accentColor : .secondary).font(.caption)
                        }
                    }
                    DatePicker("Starts", selection: $d.startTime, displayedComponents: .hourAndMinute)
                    DatePicker("Ends", selection: $d.endTime, displayedComponents: .hourAndMinute)
                } header: {
                    Text("Days and times")
                } footer: {
                    Text("\(campDates.count) days, \(tz) time. Add or move single days after creating it.")
                }
            }
            Section {
                Toggle("Free", isOn: $d.free)
                if !d.free { PayMethodsFields(choices: defaults.methodChoices, methods: $d.methods) }
                Stepper("Spots (per day): \(d.capacity)", value: $d.capacity, in: 1...defaults.limits.maxCapacity)
            } header: {
                Text("Price and spots")
            } footer: {
                Text("Spots count per day: a whole-camp sign-up uses a spot every day.")
            }
            ForEach($d.options) { $option in
                Section {
                    FormField(d.kind == "match" ? "Division name" : "Option name", text: $option.label, prompt: d.kind == "match" ? "Open singles" : "Whole camp, Week 1…")
                    if d.kind == "match" {
                        Picker("Format", selection: $option.format) {
                            Text(Labels.shared.divisionFormat("singles")).tag("singles")
                            Text(Labels.shared.divisionFormat("doubles")).tag("doubles")
                        }
                        Picker("Who", selection: $option.gender) {
                            ForEach(["boys", "girls", "men", "women", "mixed", "open"], id: \.self) { Text(Labels.shared.divisionGender($0)).tag($0) }
                        }
                        Stepper("Players: \(option.divisionCapacity)", value: $option.divisionCapacity, in: 2...128, step: option.format == "doubles" ? 2 : 1)
                        HStack(spacing: 16) {
                            FormField("Min age (optional)", text: $option.divAgeMin, keyboard: .numberPad)
                            FormField("Max age (Dec 31)", text: $option.divAgeMax, keyboard: .numberPad)
                        }
                        Picker("Rating (seeding uses it)", selection: $option.divLevelSystem) {
                            Text("None").tag("")
                            Text("UTR").tag("utr")
                            Text("NTRP").tag("ntrp")
                            Text("WTN").tag("wtn")
                        }
                        if !option.divLevelSystem.isEmpty {
                            HStack(spacing: 16) {
                                FormField("From", text: $option.divLevelMin, keyboard: .decimalPad)
                                FormField("To", text: $option.divLevelMax, keyboard: .decimalPad)
                            }
                        }
                    }
                    if !d.free {
                        let index = d.options.firstIndex { $0.id == option.id } ?? 0
                        FormField("Price", text: $option.price, prompt: "$350", keyboard: .decimalPad)
                        FieldErrorText(error: fieldError, field: "options.\(index).priceCents")
                        Toggle("Early-bird price (optional)", isOn: $option.early)
                        if option.early {
                            FormField("Early-bird price (optional)", text: $option.earlyPrice, keyboard: .decimalPad)
                            FieldErrorText(error: fieldError, field: "options.\(index).earlyPriceCents")
                            DatePicker("Early bird until", selection: $option.earlyUntil, displayedComponents: .date)
                        }
                    }
                    if isNew && d.kind == "camp" {
                        Toggle("Every day of the camp", isOn: $option.allDays)
                        if !option.allDays {
                            DatePicker("From day (optional)", selection: $option.from, displayedComponents: .date)
                            DatePicker("To day (optional)", selection: $option.to, in: option.from..., displayedComponents: .date)
                        }
                    }
                    if d.options.count > 1 {
                        Button("Remove option", role: .destructive) { d.options.removeAll { $0.id == option.id } }
                    }
                } header: {
                    Text(d.kind == "match" ? "Division" : "Price option")
                }
            }
            if d.options.count < defaults.limits.maxOptions {
                Section {
                    Button(d.kind == "match" ? "Add a division" : "Add an option (e.g. one week)") {
                        d.options.append(OptionDraft(label: "", allDays: d.kind == "match", from: d.startDate, to: d.endDate))
                    }
                }
            }
            Section {
                Toggle("Sign-up deadline (optional)", isOn: $d.hasDeadline)
                if d.hasDeadline { DatePicker("Deadline", selection: $d.deadline, displayedComponents: [.date, .hourAndMinute]) }
                Stepper("Full refund until (days before the first day): \(d.fullRefundDaysBefore)", value: $d.fullRefundDaysBefore, in: 0...60)
                Stepper("Refund after that (%): \(d.lateRefundPct)", value: $d.lateRefundPct, in: 0...100, step: 5)
                Toggle("Show in Find", isOn: $d.listed)
            } header: {
                Text("Sign-ups and refunds")
            } footer: {
                Text("Nothing is refunded once the event starts. Unlisted events are open to anyone with the link.")
            }
            if isNew {
                Section {
                    TextField("The waiver parents (or adult players) agree to at sign-up", text: $d.waiver, axis: .vertical).lineLimit(4...16)
                } header: {
                    Text("Waiver (each parent or adult agrees when signing up)")
                }
            }
            Section {
                Button(saving ? "Saving…" : isNew ? "Save as draft" : "Save changes", action: save)
                    .frame(maxWidth: .infinity).disabled(saving || d.title.trimmingCharacters(in: .whitespaces).isEmpty)
                    .accessibilityIdentifier("eventForm.save")
            } footer: {
                if isNew { Text("Saved as a draft; publish it when it’s ready.") }
            }
        }
        .environment(\.timeZone, TimeZone(identifier: tz) ?? .current)
        .onAppear(perform: fill)
    }

    private func audienceLabel(_ value: String) -> String {
        switch value {
        case "adults": "Adults"
        case "juniors": "Juniors"
        default: "Adults and juniors"
        }
    }

    private var campDates: [String] {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: tz) ?? .current
        var out: [String] = []
        var day = calendar.startOfDay(for: d.startDate)
        let last = calendar.startOfDay(for: d.endDate)
        while day <= last && out.count < 200 {
            if d.weekdays.isEmpty || d.weekdays.contains(calendar.component(.weekday, from: day) - 1) { out.append(Zoned.strings(day, timeZone: tz).date) }
            day = calendar.date(byAdding: .day, value: 1, to: day)!
        }
        return out
    }

    private func fill() {
        guard !filled else { return }
        filled = true
        d.waiver = defaults.lastWaiverBody ?? ""
        if let initialKind { d.kind = initialKind }
        if let first = defaults.audiences.first(where: { $0.allowed && $0.value == "juniors" }) ?? defaults.audiences.first(where: \.allowed) { d.audience = first.value }
        d.methods = defaults.methodChoices.filter(\.allowed).map(\.value)
        guard let detail else { return }
        let e = detail.event
        d.kind = e.kind
        d.title = e.title; d.description = e.description ?? ""; d.audience = e.audience
        d.courtId = e.courtId ?? ""; d.locationName = e.courtId == nil ? (e.locationName ?? "") : ""; d.locationNote = e.locationNote ?? ""
        d.free = e.methods.isEmpty; d.methods = e.methods.isEmpty ? d.methods : e.methods; d.capacity = e.capacity ?? d.capacity
        d.ageMin = e.ageMin.map(String.init) ?? ""; d.ageMax = e.ageMax.map(String.init) ?? ""
        d.levelSystem = e.level?.system ?? ""; d.levelMin = e.level?.min.map(VamoFormat.number) ?? ""; d.levelMax = e.level?.max.map(VamoFormat.number) ?? ""
        d.levelTiers = Set(e.level?.tiers ?? [])
        if let deadline = e.signupDeadline { d.hasDeadline = true; d.deadline = deadline }
        d.fullRefundDaysBefore = e.refund.fullRefundDaysBefore; d.lateRefundPct = e.refund.lateRefundPct; d.listed = e.listed
        d.options = detail.options.map { o in
            var draft = OptionDraft()
            draft.serverId = o.id; draft.label = o.label; draft.price = cents(o.priceCents)
            if let early = o.earlyPriceCents { draft.early = true; draft.earlyPrice = cents(early); draft.earlyUntil = o.earlyUntil.flatMap(dateFromCalendarString) ?? .now }
            draft.allDays = o.dayIds.count == detail.days.count
            if let division = o.division {
                draft.format = division.format; draft.gender = division.gender; draft.divisionCapacity = o.capacity
                draft.divAgeMin = division.ageMin.map(String.init) ?? ""; draft.divAgeMax = division.ageMax.map(String.init) ?? ""
                draft.divLevelSystem = division.level?.system ?? ""
                draft.divLevelMin = division.level?.min.map(VamoFormat.number) ?? ""; draft.divLevelMax = division.level?.max.map(VamoFormat.number) ?? ""
            }
            return draft
        }
    }

    private func cents(_ value: Int) -> String { value % 100 == 0 ? String(value / 100) : String(format: "%.2f", Double(value) / 100) }
    private func parseCents(_ text: String) -> Int? { Double(text.replacingOccurrences(of: "$", with: "").trimmingCharacters(in: .whitespaces)).map { Int(($0 * 100).rounded()) } }

    private func save() {
        let dates = campDates
        let options = d.options.map { o -> EventInput.Option in
            let from = Zoned.strings(o.from, timeZone: tz).date, to = Zoned.strings(o.to, timeZone: tz).date
            return EventInput.Option(id: o.serverId, label: o.label.trimmingCharacters(in: .whitespaces), priceCents: d.free ? 0 : (parseCents(o.price) ?? 0),
                                     earlyPriceCents: o.early && !d.free ? parseCents(o.earlyPrice) : nil,
                                     earlyUntil: o.early && !d.free ? Zoned.strings(o.earlyUntil, timeZone: tz).date : nil,
                                     dates: isNew && d.kind == "camp" && !o.allDays ? dates.filter { $0 >= from && $0 <= to } : nil,
                                     capacity: d.kind == "match" ? o.divisionCapacity : nil,
                                     division: d.kind == "match" ? EventInput.Division(
                                        format: o.format, gender: o.gender, ageMin: Int(o.divAgeMin), ageMax: Int(o.divAgeMax),
                                        level: o.divLevelSystem.isEmpty ? nil : EventInput.Level(system: o.divLevelSystem, min: Double(o.divLevelMin), max: Double(o.divLevelMax), tiers: nil)) : nil)
        }
        let level: EventInput.Level? = d.levelSystem.isEmpty && d.levelTiers.isEmpty ? nil : EventInput.Level(
            system: d.levelSystem.isEmpty ? nil : d.levelSystem,
            min: d.levelSystem.isEmpty ? nil : Double(d.levelMin), max: d.levelSystem.isEmpty ? nil : Double(d.levelMax),
            tiers: tiers.filter { d.levelTiers.contains($0.value) && (d.audience != "adults" || !$0.juniorsOnly) }.map(\.value))
        let schedule = isNew ? EventInput.Schedule(startDate: Zoned.strings(d.startDate, timeZone: tz).date, endDate: Zoned.strings(d.endDate, timeZone: tz).date,
                                                   weekdays: d.weekdays.count == 7 ? nil : d.weekdays.sorted(),
                                                   startTime: Zoned.strings(d.startTime, timeZone: tz).time, endTime: Zoned.strings(d.endTime, timeZone: tz).time) : nil
        let input = EventInput(
            eventId: detail?.event.id, kind: isNew ? d.kind : nil, title: d.title, description: d.description.isEmpty ? nil : d.description,
            audience: d.audience, courtId: d.courtId.isEmpty ? nil : d.courtId, locationName: d.courtId.isEmpty && !d.locationName.isEmpty ? d.locationName : nil,
            locationNote: d.locationNote.isEmpty ? nil : d.locationNote, schedule: schedule, methods: d.free ? [] : d.methods, capacity: d.capacity,
            ageMin: Int(d.ageMin), ageMax: Int(d.ageMax), level: level,
            signupDeadline: d.hasDeadline ? ISO8601DateFormatter().string(from: d.deadline) : nil,
            refund: .init(fullRefundDaysBefore: d.fullRefundDaysBefore, lateRefundPct: d.lateRefundPct), listed: d.listed, options: options,
            waiverBody: isNew && !d.waiver.trimmingCharacters(in: .whitespaces).isEmpty ? d.waiver : nil)
        saving = true
        fieldError = nil
        Task {
            defer { saving = false }
            let api = session.api
            guard let saved = await perform(session, toasts, onError: { fieldError = FieldError($0) }, { () async throws(APIError) in
                try await (isNew ? api.run(.eventsCreate, input) : api.run(.eventsUpdate, input))
            }) else { return }
            toasts.success(isNew ? "Draft saved" : "Saved")
            navigator.open(.manageEvent(id: saved.event.id), isProvider: session.account?.isProvider ?? false)
        }
    }
}
