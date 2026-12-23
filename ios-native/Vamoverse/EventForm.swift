import SwiftUI
import VamoKit

struct EventFormScreen: View {
    let eventId: String?
    var kind: String? = nil
    var date: String? = nil
    @Environment(SessionStore.self) private var session

    struct Data: Sendable {
        let defaults: EventNewDefaults
        let detail: EventDetail?
        let tiers: [TierOptions.Option]
    }

    var body: some View {
        Loaded(load: { () async throws(APIError) in
            let defaults = try await session.api.run(.getEventDefaults, NoInput())
            var detail: EventDetail?
            if let eventId { detail = try await session.api.run(.getHostedEvent, EventIdInput(eventId: eventId)) }
            let tiers = try await session.api.run(.listLevels, TierOptionsInput(junior: true)).tiers
            return Data(defaults: defaults, detail: detail, tiers: tiers)
        }, reloadsOnDataChange: false) { data, _ in
            if eventId == nil && !data.defaults.canCreate {
                ContentUnavailableView("You can’t create camps or tournaments yet", systemImage: "calendar.badge.exclamationmark",
                                       description: Text(data.defaults.message ?? ""))
            } else {
                EventForm(defaults: data.defaults, detail: data.detail, tiers: data.tiers, initialKind: kind, initialDate: date)
            }
        }
        .navigationTitle(eventId == nil ? (kind == "match" ? "New tournament" : "New camp") : "Edit")
        .navigationBarTitleDisplayMode(.inline)
    }
}

private struct EventForm: View {
    let defaults: EventNewDefaults
    let detail: EventDetail?
    let tiers: [TierOptions.Option]
    var initialKind: String?
    var initialDate: String? = nil
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @Environment(Navigator.self) private var navigator
    @State private var d = Draft()
    @State private var filled = false
    @State private var pristine: Draft?
    @State private var confirmDiscard = false
    @Environment(\.dismiss) private var dismiss
    private var dirty: Bool { pristine != nil && d != pristine }
    @State private var saving = false
    @State private var moveIn: String?
    @State private var publishAfterSave = false
    @State private var confirmedMoveIn = false
    @State private var fieldError: FieldError?
    @State private var showMoreOptions = false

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
        var groupCapacity = ""
        var savedGroupCapacity: Int?
        var divAgeMin = ""
        var divAgeMax = ""
        var divLevelSystem = ""
        var divLevelMin = ""
        var divLevelMax = ""
    }

    struct Draft: Equatable {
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
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
            if d.kind == "camp" {
                campShortForm
                campMoreOptions
            } else {
                VStack(alignment: .leading, spacing: 8) {
                    FormField("Title", text: $d.title, prompt: d.kind == "match" ? "Fremont Junior Open" : "Junior Camp", capitalization: .words, identifier: "eventForm.title", boxed: true)
                    FormField("Description (optional)", text: $d.description, multiline: true, boxed: true, multilineHeight: 65, lines: 2...8)
                }
                VStack(alignment: .leading, spacing: 8) {
                    SageHeader("WHO CAN SIGN UP")
                    FormBoxedPicker(label: "For", selection: $d.audience, options: defaults.audiences.map { FormBoxedPicker<String>.Option(value: $0.value, label: audienceLabel($0.value), enabled: $0.allowed) })
                    ForEach(defaults.audiences.filter { !$0.allowed }) { choice in
                        if let message = choice.message { Text("\(audienceLabel(choice.value)): \(message)").font(.caption).foregroundStyle(SagePaint.secondaryText) }
                    }
                    VStack(alignment: .leading, spacing: 8) {
                        FormField("Min age (optional)", text: $d.ageMin, keyboard: .numberPad, boxed: true)
                        FormField("Max age (optional)", text: $d.ageMax, keyboard: .numberPad, boxed: true)
                    }
                    FormBoxedPicker(label: d.kind == "match" ? "\(VamoFormat.upperFirst(Labels.shared.eventNoun(d.kind))) level" : "Rating range", selection: $d.levelSystem, options: [
                        FormBoxedPicker<String>.Option(value: "", label: "None"),
                        FormBoxedPicker<String>.Option(value: "utr", label: "UTR"),
                        FormBoxedPicker<String>.Option(value: "ntrp", label: "NTRP"),
                        FormBoxedPicker<String>.Option(value: "wtn", label: "WTN")
                    ])
                    if !d.levelSystem.isEmpty {
                        HStack(spacing: 11) {
                            FormField("From", text: $d.levelMin, keyboard: .decimalPad, boxed: true)
                            FormField("To", text: $d.levelMax, keyboard: .decimalPad, boxed: true)
                        }
                    }
                }
                VStack(alignment: .leading, spacing: 8) {
                    SageHeader("WHERE")
                    CourtPicker(courtId: $d.courtId, place: $d.locationName, courts: defaults.courts.map(CourtOption.init), scope: "eventForm.court", labelCaps: false)
                    FormField("Location notes (optional)", text: $d.locationNote, prompt: "Meet at the clubhouse", boxed: true)
                }
                if isNew {
                    VStack(alignment: .leading, spacing: 8) {
                        SageCopy {
                            Text("Days and times")
                        }
                        HStack(spacing: 16) {
                            FormBoxedDate(label: "First day", selection: $d.startDate, compact: true)
                            FormBoxedDate(label: "Last day", selection: $d.endDate, lowerBound: d.startDate, compact: true)
                        }
                        HStack {
                            ForEach(0..<7, id: \.self) { day in
                                let on = d.weekdays.contains(day)
                                Button(String(Labels.shared.weekdays[day].prefix(2))) { if on { d.weekdays.remove(day) } else { d.weekdays.insert(day) } }
                                    .buttonStyle(.bordered).tint(on ? .accentColor : .secondary).font(.caption)
                            }
                        }
                        HStack(spacing: 16) {
                            FormBoxedDate(label: "Starts daily", selection: $d.startTime, components: .hourAndMinute, compact: true)
                            FormBoxedDate(label: "Ends daily", selection: $d.endTime, components: .hourAndMinute, compact: true)
                        }
                        SageCopy {
                            Text("\(campDates.count) days, \(tz) time.")
                        }
                    }
                }
                VStack(alignment: .leading, spacing: 8) {
                    SageCopy {
                        Text("Price and spots")
                    }
                    Toggle("Free", isOn: $d.free)
                        .toggleStyle(EPToggleStyle())
                    if !d.free { PayMethodsFields(choices: defaults.methodChoices, methods: $d.methods) }
                    Stepper("Spots (per day): \(d.capacity)", value: $d.capacity, in: 1...defaults.limits.maxCapacity)
                    SageCopy {
                        Text("Spots count per day: a whole-camp sign-up uses a spot every day.")
                    }
                }
                ForEach($d.options) { $option in
                    VStack(alignment: .leading, spacing: 8) {
                        SageCopy {
                            Text(VamoFormat.upperFirst(Labels.shared.eventOptionNoun(d.kind)))
                        }
                        FormField("\(VamoFormat.upperFirst(Labels.shared.eventOptionNoun(d.kind))) name", text: $option.label, prompt: d.kind == "match" ? "Open singles" : "Whole camp, Week 1…", boxed: true)
                        if d.kind == "match" {
                            FormBoxedPicker(label: "Format", selection: $option.format, options: [
                                FormBoxedPicker<String>.Option(value: "singles", label: Labels.shared.divisionFormat("singles")),
                                FormBoxedPicker<String>.Option(value: "doubles", label: Labels.shared.divisionFormat("doubles"))
                            ])
                            FormBoxedPicker(label: "Who", selection: $option.gender, options: ["boys", "girls", "men", "women", "mixed", "open"].map { FormBoxedPicker<String>.Option(value: $0, label: Labels.shared.divisionGender($0)) })
                            Stepper("Players: \(option.divisionCapacity)", value: $option.divisionCapacity, in: 2...128, step: option.format == "doubles" ? 2 : 1)
                            HStack(spacing: 11) {
                                FormField("Min age (optional)", text: $option.divAgeMin, keyboard: .numberPad, boxed: true)
                                FormField("Max age (Dec 31)", text: $option.divAgeMax, keyboard: .numberPad, boxed: true)
                            }
                            FormBoxedPicker(label: "Rating (seeding uses it)", selection: $option.divLevelSystem, options: [
                                FormBoxedPicker<String>.Option(value: "", label: "None"),
                                FormBoxedPicker<String>.Option(value: "utr", label: "UTR"),
                                FormBoxedPicker<String>.Option(value: "ntrp", label: "NTRP"),
                                FormBoxedPicker<String>.Option(value: "wtn", label: "WTN")
                            ])
                            if !option.divLevelSystem.isEmpty {
                                HStack(spacing: 11) {
                                    FormField("From", text: $option.divLevelMin, keyboard: .decimalPad, boxed: true)
                                    FormField("To", text: $option.divLevelMax, keyboard: .decimalPad, boxed: true)
                                }
                            }
                        }
                        if !d.free {
                            let index = d.options.firstIndex { $0.id == option.id } ?? 0
                            FormField("Price", text: $option.price, prompt: "$350", keyboard: .decimalPad, boxed: true)
                            FieldErrorText(error: fieldError, field: "options.\(index).priceCents")
                            Toggle("Early-bird price (optional)", isOn: $option.early)
                                .toggleStyle(EPToggleStyle())
                            if option.early {
                                FormField("Early-bird price (optional)", text: $option.earlyPrice, keyboard: .decimalPad, boxed: true)
                                FieldErrorText(error: fieldError, field: "options.\(index).earlyPriceCents")
                                FormBoxedDate(label: "Early bird until", selection: $option.earlyUntil, compact: true)
                            }
                        }
                        if d.kind == "camp" {
                            FormField("Spots in this group (optional)", text: $option.groupCapacity, keyboard: .numberPad, boxed: true)
                            FieldErrorText(error: fieldError, field: "options.\(d.options.firstIndex { $0.id == option.id } ?? 0).capacity")
                        }
                        if isNew && d.kind == "camp" {
                            Toggle("Every day of the camp", isOn: $option.allDays)
                                .toggleStyle(EPToggleStyle())
                            if !option.allDays {
                                HStack(spacing: 16) {
                                    FormBoxedDate(label: "From day (optional)", selection: $option.from, compact: true)
                                    FormBoxedDate(label: "To day (optional)", selection: $option.to, lowerBound: option.from, compact: true)
                                }
                            }
                        }
                        if d.options.count > 1 {
                            Button(role: .destructive) { d.options.removeAll { $0.id == option.id } } label: { Text("Remove \(Labels.shared.eventOptionNoun(d.kind))").foregroundStyle(SagePaint.destructive) }
                        }
                    }
                }
                if d.options.count < defaults.limits.maxOptions {
                    VStack(alignment: .leading, spacing: 8) {
                        Button(d.kind == "match" ? "Add a \(Labels.shared.eventOptionNoun(d.kind))" : "Add a \(Labels.shared.eventOptionNoun(d.kind)) (e.g. one week)") {
                            d.options.append(OptionDraft(label: "", allDays: d.kind == "match", from: d.startDate, to: d.endDate))
                        }
                    }
                }
                VStack(alignment: .leading, spacing: 8) {
                    SageCopy {
                        Text("Sign-ups and money back")
                    }
                    Toggle("Sign-up deadline (optional)", isOn: $d.hasDeadline)
                        .toggleStyle(EPToggleStyle())
                    if d.hasDeadline { FormBoxedDate(label: "Deadline", selection: $d.deadline, components: [.date, .hourAndMinute], compact: true) }
                    Stepper("Full refund until (days before the first day): \(d.fullRefundDaysBefore)", value: $d.fullRefundDaysBefore, in: 0...60)
                    Stepper("Money back after that (%): \(d.lateRefundPct)", value: $d.lateRefundPct, in: 0...100, step: 5)
                    Toggle("Show in Find", isOn: $d.listed)
                        .toggleStyle(EPToggleStyle())
                    SageCopy {
                        Text("No money goes back once the \(Labels.shared.eventNoun(d.kind)) starts. If it isn’t shown in Find, anyone with the link can still sign up.")
                    }
                }
                if isNew {
                    VStack(alignment: .leading, spacing: 8) {
                        SageCopy {
                            Text("Waiver (each parent or adult agrees when signing up)")
                        }
                        MultilineField(label: "Waiver", placeholder: "The waiver parents (or adult players) agree to at sign-up", text: $d.waiver, lines: 4...16)
                    }
                }
            }
            VStack(alignment: .leading, spacing: 8) {
                if isNew {
                    Button { startSave(publish: true) } label: { Text(saving ? "Saving…" : "Publish").frame(maxWidth: .infinity).transaction { $0.animation = nil } }
                        .buttonStyle(.borderedProminent)
                        .disabled(saving || d.title.trimmingCharacters(in: .whitespaces).isEmpty)
                        .accessibilityIdentifier("eventForm.publish")
                }
                Button { startSave(publish: false) } label: { Text(saving ? "Saving…" : isNew ? "Save as draft" : "Save changes").frame(maxWidth: .infinity).transaction { $0.animation = nil } }
                    .buttonStyle(.bordered)
                    .disabled(saving || d.title.trimmingCharacters(in: .whitespaces).isEmpty)
                    .accessibilityIdentifier("eventForm.save")
            }
            }
            .padding(.horizontal, 17)
            .background(EP.white)
        }
        .scrollDismissesKeyboard(.interactively)
        .dismissKeyboardOnTapOutside()
        .environment(\.timeZone, TimeZone(identifier: tz) ?? .current)
        .environment(\.calendar, Zoned.calendar(tz))
        .toolbar {
            if !isNew {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Save") { startSave(publish: false) }
                        .disabled(saving || d.title.trimmingCharacters(in: .whitespaces).isEmpty)
                        .accessibilityIdentifier("eventForm.saveTop")
                }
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
        .onChange(of: d.hasDeadline) { _, on in
            if on && detail?.event.signupDeadline == nil, let deadline = defaultDeadline { d.deadline = deadline }
        }
        .alert(moveIn ?? "", isPresented: Binding { moveIn != nil } set: { if !$0 { moveIn = nil } }) {
            Button("Cancel", role: .cancel) {}
            Button("Save") {
                confirmedMoveIn = true
                save()
            }
        }
    }

    @ViewBuilder
    private var campShortForm: some View {
        VStack(alignment: .leading, spacing: 8) {
            SageHeader("CAMP")
            FormField("Name", text: $d.title, prompt: d.kind == "match" ? "Fremont Junior Open" : "Junior Camp", capitalization: .words, identifier: "eventForm.title", boxed: true)
            CourtPicker(courtId: $d.courtId, place: $d.locationName, courts: defaults.courts.map(CourtOption.init), scope: "eventForm.place", labelCaps: false)
        }
        if isNew {
            VStack(alignment: .leading, spacing: 8) {
                SageCopy {
                    Text("SCHEDULE")
                }
                HStack(spacing: 16) {
                    FormBoxedDate(label: "First day", selection: $d.startDate, compact: true)
                    FormBoxedDate(label: "Last day", selection: $d.endDate, lowerBound: d.startDate, compact: true)
                }
                HStack(spacing: 16) {
                    FormBoxedDate(label: "Starts daily", selection: $d.startTime, components: .hourAndMinute, compact: true)
                    FormBoxedDate(label: "Ends daily", selection: $d.endTime, components: .hourAndMinute, compact: true)
                }
            }
        }
        VStack(alignment: .leading, spacing: 8) {
            SageHeader("PLAYERS")
            HStack(spacing: 11) {
                FormField("Min age", text: $d.ageMin, keyboard: .numberPad, boxed: true)
                FormField("Max age", text: $d.ageMax, keyboard: .numberPad, boxed: true)
            }
            FormBoxedPicker(label: d.kind == "match" ? "\(VamoFormat.upperFirst(Labels.shared.eventNoun(d.kind))) level" : "Level", selection: $d.levelSystem, options: [
                FormBoxedPicker<String>.Option(value: "", label: d.kind == "match" ? "None" : "Any level"),
                FormBoxedPicker<String>.Option(value: "utr", label: "UTR"),
                FormBoxedPicker<String>.Option(value: "ntrp", label: "NTRP"),
                FormBoxedPicker<String>.Option(value: "wtn", label: "WTN")
            ])
            if !d.levelSystem.isEmpty {
                HStack(spacing: 11) {
                    FormField("From", text: $d.levelMin, keyboard: .decimalPad, boxed: true)
                    FormField("To", text: $d.levelMax, keyboard: .decimalPad, boxed: true)
                }
            }
        }
        VStack(alignment: .leading, spacing: 8) {
            SageCopy {
                Text("PRICE")
            }
            Stepper("Spots (per day): \(d.capacity)", value: $d.capacity, in: 1...defaults.limits.maxCapacity)
            Toggle("Free", isOn: $d.free)
                .toggleStyle(EPToggleStyle())
            if !d.free { PayMethodsFields(choices: defaults.methodChoices, methods: $d.methods) }
            ForEach($d.options) { $option in
                if !d.free {
                    let index = d.options.firstIndex { $0.id == option.id } ?? 0
                    FormField("Price", text: $option.price, prompt: "$350", keyboard: .decimalPad, boxed: true)
                    FieldErrorText(error: fieldError, field: "options.\(index).priceCents")
                }
            }
            SageCopy {
                Text("Spots count per day: a whole-camp sign-up uses a spot every day.")
            }
        }
    }

    @ViewBuilder
    private var campMoreOptions: some View {
        DisclosureGroup("More options", isExpanded: $showMoreOptions) {
            FormField("Description (optional)", text: $d.description, multiline: true, boxed: true)
            SageHeader("Who can sign up")
            FormBoxedPicker(label: "For", selection: $d.audience, options: defaults.audiences.map { FormBoxedPicker<String>.Option(value: $0.value, label: audienceLabel($0.value), enabled: $0.allowed) })
            ForEach(defaults.audiences.filter { !$0.allowed }) { choice in
                if let message = choice.message { Text("\(audienceLabel(choice.value)): \(message)").font(.caption).foregroundStyle(SagePaint.secondaryText) }
            }
            SageHeader("Where")
            CourtPicker(courtId: $d.courtId, place: $d.locationName, courts: defaults.courts.map(CourtOption.init), scope: "eventForm.moreCourt", labelCaps: false)
            FormField("Location notes (optional)", text: $d.locationNote, prompt: "Meet at the clubhouse", boxed: true)
            if isNew {
                HStack {
                    ForEach(0..<7, id: \.self) { day in
                        let on = d.weekdays.contains(day)
                        Button(String(Labels.shared.weekdays[day].prefix(2))) { if on { d.weekdays.remove(day) } else { d.weekdays.insert(day) } }
                            .buttonStyle(.bordered).tint(on ? .accentColor : .secondary).font(.caption)
                    }
                }
                SageCopy {
                    Text("\(campDates.count) days, \(tz) time.")
                }
            }
            ForEach($d.options) { $option in
                FormField("\(VamoFormat.upperFirst(Labels.shared.eventOptionNoun(d.kind))) name", text: $option.label, prompt: d.kind == "match" ? "Open singles" : "Whole camp, Week 1…", boxed: true)
                if !d.free {
                    let index = d.options.firstIndex { $0.id == option.id } ?? 0
                    Toggle("Early-bird price (optional)", isOn: $option.early)
                        .toggleStyle(EPToggleStyle())
                    if option.early {
                        FormField("Early-bird price (optional)", text: $option.earlyPrice, keyboard: .decimalPad, boxed: true)
                        FieldErrorText(error: fieldError, field: "options.\(index).earlyPriceCents")
                        FormBoxedDate(label: "Early bird until", selection: $option.earlyUntil, compact: true)
                    }
                }
                if d.kind == "camp" {
                    FormField("Spots in this group (optional)", text: $option.groupCapacity, keyboard: .numberPad, boxed: true)
                    FieldErrorText(error: fieldError, field: "options.\(d.options.firstIndex { $0.id == option.id } ?? 0).capacity")
                }
                if isNew && d.kind == "camp" {
                    Toggle("Every day of the camp", isOn: $option.allDays)
                        .toggleStyle(EPToggleStyle())
                    if !option.allDays {
                        HStack(spacing: 16) {
                            FormBoxedDate(label: "From day (optional)", selection: $option.from, compact: true)
                            FormBoxedDate(label: "To day (optional)", selection: $option.to, lowerBound: option.from, compact: true)
                        }
                    }
                }
                if d.options.count > 1 {
                    Button(role: .destructive) { d.options.removeAll { $0.id == option.id } } label: { Text("Remove \(Labels.shared.eventOptionNoun(d.kind))").foregroundStyle(SagePaint.destructive) }
                }
            }
            if d.options.count < defaults.limits.maxOptions {
                Button(d.kind == "match" ? "Add a \(Labels.shared.eventOptionNoun(d.kind))" : "Add a \(Labels.shared.eventOptionNoun(d.kind)) (e.g. one week)") {
                    d.options.append(OptionDraft(label: "", allDays: d.kind == "match", from: d.startDate, to: d.endDate))
                }
            }
            SageCopy {
                Text("Sign-ups and money back")
            }
            Toggle("Sign-up deadline (optional)", isOn: $d.hasDeadline)
                .toggleStyle(EPToggleStyle())
            if d.hasDeadline { FormBoxedDate(label: "Deadline", selection: $d.deadline, components: [.date, .hourAndMinute], compact: true) }
            Stepper("Full refund until (days before the first day): \(d.fullRefundDaysBefore)", value: $d.fullRefundDaysBefore, in: 0...60)
            Stepper("Money back after that (%): \(d.lateRefundPct)", value: $d.lateRefundPct, in: 0...100, step: 5)
            Toggle("Show in Find", isOn: $d.listed)
                .toggleStyle(EPToggleStyle())
            SageCopy {
                Text("No money goes back once the \(Labels.shared.eventNoun(d.kind)) starts. If it isn’t shown in Find, anyone with the link can still sign up.")
            }
            if isNew {
                SageCopy {
                    Text("Waiver (each parent or adult agrees when signing up)")
                }
                MultilineField(label: "Waiver", placeholder: "The waiver parents (or adult players) agree to at sign-up", text: $d.waiver, lines: 4...16)
            }
        }
        .accessibilityIdentifier("eventForm.moreOptions")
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
        fillDraft()
        pristine = d
    }

    private func fillDraft() {
        filled = true
        d.waiver = defaults.lastWaiverBody ?? ""
        if let initialKind { d.kind = initialKind }
        if detail == nil, let court = defaults.defaultCourtId { d.courtId = court }
        if detail == nil, initialDate == nil, d.kind != "match", let camp = defaults.camp,
           let start = Zoned.date(camp.startDate, camp.startTime, timeZone: tz), let end = Zoned.date(camp.endDate, camp.endTime, timeZone: tz) {
            d.startDate = start
            d.endDate = end
            d.weekdays = Set(camp.weekdays)
            d.startTime = start
            if let endTime = Zoned.date(camp.startDate, camp.endTime, timeZone: tz) { d.endTime = endTime }
        }
        if let day = initialDate, day >= Zoned.today(tz), let first = Zoned.date(day, "12:00", timeZone: tz) {
            d.startDate = first
            d.endDate = d.kind == "match" ? first : first.addingTimeInterval(4 * 86_400)
        }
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
            if o.division == nil { draft.savedGroupCapacity = o.groupCapacity; draft.groupCapacity = o.groupCapacity.map(String.init) ?? "" }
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

    private func groupLimit(_ o: OptionDraft) -> EventInput.GroupLimit {
        if d.kind == "match" { return .spots(o.divisionCapacity) }
        let text = o.groupCapacity.trimmingCharacters(in: .whitespaces)
        if text.isEmpty { return o.serverId == nil || o.savedGroupCapacity == nil ? .keep : .unlimited }
        guard let typed = Int(text) else { return .keep }
        if o.serverId != nil && typed == o.savedGroupCapacity { return .keep }
        return .spots(typed)
    }

    private var defaultDeadline: Date? {
        let first = detail?.days.map(\.date).min() ?? Zoned.strings(d.startDate, timeZone: tz).date
        guard let lastMinute = Zoned.date(first, "23:59", timeZone: tz) else { return nil }
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: tz) ?? .current
        return calendar.date(byAdding: .day, value: -1, to: lastMinute)
    }

    private func startSave(publish: Bool) {
        guard !saving else { return }
        saving = true
        publishAfterSave = publish
        endEditingThen {
            saving = false
            save()
        }
    }

    private func save() {
        if !d.free, let bad = d.options.firstIndex(where: { (parseCents($0.price) ?? 0) <= 0 }) {
            let message = "Add a price, or make it free."
            fieldError = FieldError(field: "options.\(bad).priceCents", message: message)
            toasts.error(APIError(code: "invalid_input", message: message, status: 400))
            return
        }
        if d.kind == "camp", let bad = d.options.firstIndex(where: { o in
            let text = o.groupCapacity.trimmingCharacters(in: .whitespaces)
            return !text.isEmpty && (Int(text) ?? 0) < 1
        }) {
            let message = "Enter a number of spots, or leave it empty for no limit"
            fieldError = FieldError(field: "options.\(bad).capacity", message: message)
            toasts.error(APIError(code: "invalid_input", message: message, status: 400))
            return
        }
        let dates = campDates
        let options = d.options.map { o -> EventInput.Option in
            let from = Zoned.strings(o.from, timeZone: tz).date, to = Zoned.strings(o.to, timeZone: tz).date
            return EventInput.Option(id: o.serverId, label: o.label.trimmingCharacters(in: .whitespaces), priceCents: d.free ? 0 : (parseCents(o.price) ?? 0),
                                     earlyPriceCents: o.early && !d.free ? parseCents(o.earlyPrice) : nil,
                                     earlyUntil: o.early && !d.free ? Zoned.strings(o.earlyUntil, timeZone: tz).date : nil,
                                     dates: isNew && d.kind == "camp" && !o.allDays ? dates.filter { $0 >= from && $0 <= to } : nil,
                                     capacity: groupLimit(o),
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
            if !isNew && !confirmedMoveIn {
                guard let preview = await perform(session, toasts, onError: { fieldError = FieldError($0) }, refresh: false, { () async throws(APIError) in try await api.run(.previewEventUpdate, input) }) else { return }
                if let text = preview.text {
                    moveIn = text
                    return
                }
            }
            confirmedMoveIn = false
            let publish = isNew && publishAfterSave
            guard let saved = await perform(session, toasts, onError: { fieldError = FieldError($0) }, { () async throws(APIError) in
                try await (isNew ? api.run(.createEvent, input) : api.run(.updateEvent, input))
            }) else { return }
            pristine = d
            if !publish { toasts.success(isNew ? "Draft saved" : "Saved") }
            if publish, await perform(session, toasts, { () async throws(APIError) in _ = try await api.run(.publishEvent, EventIdInput(eventId: saved.event.id)) }) != nil {
                toasts.success("Published")
            }
            if isNew {
                navigator.replaceTop(with: .manageEvent(id: saved.event.id), isProvider: session.account?.isProvider ?? false)
            } else {
                let id = saved.event.id
                navigator.pop(showing: .manageEvent(id: id)) { if case .manageEvent(id, _) = $0 { true } else { false } }
            }
        }
    }
}
