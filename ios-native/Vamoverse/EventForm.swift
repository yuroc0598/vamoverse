import SwiftUI
import VamoKit

struct FormDayPair: View {
    let firstLabel: String
    @Binding var first: Date
    let lastLabel: String
    @Binding var last: Date
    var lowerBoundLast: Date? = nil
    var timeZone: TimeZone? = nil
    @State private var openID: String? = nil

    private func binding(for id: String) -> Binding<Bool> {
        Binding(get: { openID == id }, set: { if $0 { openID = id } else if openID == id { openID = nil } })
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 16) {
                FormBoxedDate(label: firstLabel, selection: $first, compact: true, timeZone: timeZone, open: binding(for: firstLabel), showsPicker: false)
                FormBoxedDate(label: lastLabel, selection: $last, lowerBound: lowerBoundLast, compact: true, timeZone: timeZone, open: binding(for: lastLabel), showsPicker: false)
            }
            if openID == firstLabel {
                FormDatePicker(selection: $first, rowID: firstLabel, compact: true, timeZone: timeZone)
                    .accessibilityIdentifier(firstLabel + ".picker")
            } else if openID == lastLabel {
                FormDatePicker(selection: $last, lowerBound: lowerBoundLast, rowID: lastLabel, compact: true, timeZone: timeZone)
                    .accessibilityIdentifier(lastLabel + ".picker")
            }
        }
    }
}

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
            var id = eventId
            if id == nil, defaults.canCreate {
                let list: HostingList? = try? await session.api.run(.listHostedEvents, HostingInput(scope: "drafts", kind: kind ?? "camp"))
                id = list?.items.first(where: { $0.role != "cohost" })?.id
            }
            if let id { detail = try await session.api.run(.getHostedEvent, EventIdInput(eventId: id)) }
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
    @State private var missingMarks: [String: String] = [:]
    @State private var showMoreOptions = false
    @State private var savedDraft = false

    struct OptionDraft: Identifiable, Equatable {
        let id = UUID()
        var serverId: String?
        var label = "Whole camp"
        var price = ""
        var priceFull = false
        var savedDayCount: Int?
        var savedPriceCents: Int?
        var savedPerDayCents: Int?
        var savedFull = true
        var priceEdited = false
        var early = false
        var earlyPrice = ""
        var savedEarlyCents: Int?
        var earlyEdited = false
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
        var bring = ""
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
    private var zone: TimeZone { TimeZone(identifier: tz) ?? .current }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
            draftLine
            if d.kind == "camp" {
                campShortForm
                campMoreOptions
            } else {
                VStack(alignment: .leading, spacing: 8) {
                    FormField("Title", text: $d.title, prompt: d.kind == "match" ? "Fremont Junior Open" : "Junior Camp", capitalization: .words, identifier: "eventForm.title", boxed: true)
                    MissingMark(marks: missingMarks, field: "title")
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
                    MissingMark(marks: missingMarks, field: "place")
                    FormField("Location notes (optional)", text: $d.locationNote, prompt: "Meet at the clubhouse", boxed: true)
                }
                if setsDays {
                    VStack(alignment: .leading, spacing: 8) {
                        SageCopy {
                            Text("Days and times")
                        }
                        FormDayPair(firstLabel: "First day", first: $d.startDate, lastLabel: "Last day", last: $d.endDate, lowerBoundLast: d.startDate, timeZone: zone)
                        HStack {
                            ForEach(0..<7, id: \.self) { day in
                                let on = d.weekdays.contains(day)
                                Button(String(Labels.shared.weekdays[day].prefix(2))) { if on { d.weekdays.remove(day) } else { d.weekdays.insert(day) } }
                                    .buttonStyle(.bordered).tint(on ? .accentColor : .secondary).font(.caption)
                            }
                        }
                        HStack(spacing: 16) {
                            FormBoxedDate(label: "Starts daily", selection: $d.startTime, components: .hourAndMinute, compact: true, timeZone: zone)
                            FormBoxedDate(label: "Ends daily", selection: $d.endTime, components: .hourAndMinute, compact: true, timeZone: zone)
                        }
                        SageCopy {
                            Text("\(campDates.count) days, \(tz) time.")
                        }
                        MissingMark(marks: missingMarks, field: "days")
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
                    MissingMark(marks: missingMarks, field: "capacity")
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
                            MissingMark(marks: missingMarks, field: "options.\(index).priceCents")
                            Toggle("Early-bird price (optional)", isOn: $option.early)
                                .toggleStyle(EPToggleStyle())
                            if option.early {
                                FormField("Early-bird price (optional)", text: $option.earlyPrice, keyboard: .decimalPad, boxed: true)
                                FieldErrorText(error: fieldError, field: "options.\(index).earlyPriceCents")
                                FormBoxedDate(label: "Early bird until", selection: $option.earlyUntil, compact: true, timeZone: zone)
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
                                FormDayPair(firstLabel: "From day (optional)", first: $option.from, lastLabel: "To day (optional)", last: $option.to, lowerBoundLast: option.from, timeZone: zone)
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
                    if d.hasDeadline { FormBoxedDate(label: "Deadline", selection: $d.deadline, components: [.date, .hourAndMinute], compact: true, timeZone: zone) }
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
                if d.kind == "camp" { familiesBox }
                if d.kind == "camp" {
                    SageHeader("What to bring")
                    MultilineField(label: "What to bring", placeholder: "Racquet, water, snack", text: $d.bring, lines: 3...8)
                        .accessibilityIdentifier("eventForm.bring")
                }
                if isNew || detail?.event.status == "draft" {
                    Button { startSave(publish: true) } label: { Text(saving ? "Saving…" : "Publish").frame(maxWidth: .infinity).transaction { $0.animation = nil } }
                        .buttonStyle(EPProminent())
                        .disabled(saving)
                        .accessibilityIdentifier("eventForm.publish")
                }
                Button { startSave(publish: false) } label: { Text(saving ? "Saving…" : isNew ? "Save as draft" : "Save changes").frame(maxWidth: .infinity).transaction { $0.animation = nil } }
                    .buttonStyle(.bordered)
                    .disabled(saving)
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
                        .disabled(saving)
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
        .overlay {
            if confirmDiscard {
                EPConfirmCard(
                    title: "Discard changes?",
                    message: nil,
                    actionLabel: "Discard",
                    cardId: "eventForm.discard.card",
                    goId: "eventForm.discard.go",
                    backId: "eventForm.discard.back",
                    onAction: { dismiss() },
                    onBack: { confirmDiscard = false },
                    backLabel: "Keep editing"
                )
            }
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
            MissingMark(marks: missingMarks, field: "title")
            CourtPicker(courtId: $d.courtId, place: $d.locationName, courts: defaults.courts.map(CourtOption.init), scope: "eventForm.place", labelCaps: false)
            MissingMark(marks: missingMarks, field: "place")
        }
        if setsDays {
            VStack(alignment: .leading, spacing: 8) {
                SageCopy {
                    Text("SCHEDULE")
                }
                FormDayPair(firstLabel: "First day", first: $d.startDate, lastLabel: "Last day", last: $d.endDate, lowerBoundLast: d.startDate, timeZone: zone)
                HStack(spacing: 16) {
                    FormBoxedDate(label: "Starts daily", selection: $d.startTime, components: .hourAndMinute, compact: true, timeZone: zone)
                    FormBoxedDate(label: "Ends daily", selection: $d.endTime, components: .hourAndMinute, compact: true, timeZone: zone)
                }
                MissingMark(marks: missingMarks, field: "days")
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
            MissingMark(marks: missingMarks, field: "capacity")
            Toggle("Free", isOn: $d.free)
                .toggleStyle(EPToggleStyle())
            if !d.free { PayMethodsFields(choices: defaults.methodChoices, methods: $d.methods) }
            ForEach($d.options) { $option in
                if !d.free {
                    let index = d.options.firstIndex { $0.id == option.id } ?? 0
                    if d.kind == "camp" {
                        Picker("Price", selection: Binding { option.priceFull } set: { full in
                            setPriceFull(full, for: option.id)
                        }) {
                            Text("Per day").tag(false)
                            Text("Full camp").tag(true)
                        }
                        .pickerStyle(.segmented)
                        .accessibilityIdentifier("eventForm.priceMode")
                    }
                    FormField(option.priceFull && d.kind == "camp" ? "Full camp price ($)" : "Price per day ($)", text: Binding { $option.price.wrappedValue } set: { text in
                        $option.price.wrappedValue = text
                        $option.priceEdited.wrappedValue = true
                    }, prompt: "$350", keyboard: .decimalPad, boxed: true)
                    FieldErrorText(error: fieldError, field: "options.\(index).priceCents")
                    MissingMark(marks: missingMarks, field: "options.\(index).priceCents")
                }
            }
            SageCopy {
                Text("Spots count per day: a whole-camp sign-up uses a spot every day.")
            }
        }
        if d.kind == "camp", !d.free {
            VStack(alignment: .leading, spacing: 8) {
                SageCopy {
                    Text("CANCELLING")
                }
                Stepper("Free to cancel until \(d.fullRefundDaysBefore) days before the first day", value: $d.fullRefundDaysBefore, in: 0...60)
                    .foregroundStyle(d.lateRefundPct == 100 ? SagePaint.secondaryText : .primary)
                    .accessibilityIdentifier("eventForm.freeDays")
                Text("Late fee after that").font(.subheadline.weight(.semibold))
                Picker("Late fee after that", selection: feeChoice) {
                    Text("Nothing").tag(FeeChoice.nothing)
                    Text("Half").tag(FeeChoice.half)
                    Text("Full price").tag(FeeChoice.full)
                    if let legacy = legacyFeeChoice {
                        Text("\(legacy)%").tag(FeeChoice.legacy(legacy))
                    }
                }
                .pickerStyle(.segmented)
                .accessibilityIdentifier("eventForm.lateFee")
                cancellingSentenceText
                    .accessibilityIdentifier("eventForm.cancellingSentence")
                Text(cancellingNote).font(.caption).foregroundStyle(SagePaint.secondaryText)
                    .accessibilityIdentifier("eventForm.cancellingNote")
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
            MissingMark(marks: missingMarks, field: "place")
            FormField("Location notes (optional)", text: $d.locationNote, prompt: "Meet at the clubhouse", boxed: true)
            if setsDays {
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
            if !pricedAsWhole {
                ForEach($d.options) { $option in
                    FormField("\(VamoFormat.upperFirst(Labels.shared.eventOptionNoun(d.kind))) name", text: $option.label, prompt: d.kind == "match" ? "Open singles" : "Whole camp, Week 1…", boxed: true)
                    if !d.free {
                        let index = d.options.firstIndex { $0.id == option.id } ?? 0
                        Toggle("Early-bird price (optional)", isOn: $option.early)
                            .toggleStyle(EPToggleStyle())
                        if option.early {
                            FormField(option.priceFull || d.kind != "camp" ? "Early-bird price (optional)" : "Early-bird price per day (optional)", text: Binding { $option.earlyPrice.wrappedValue } set: { text in
                                $option.earlyPrice.wrappedValue = text
                                $option.earlyEdited.wrappedValue = true
                            }, keyboard: .decimalPad, boxed: true)
                            FieldErrorText(error: fieldError, field: "options.\(index).earlyPriceCents")
                            FormBoxedDate(label: "Early bird until", selection: $option.earlyUntil, compact: true, timeZone: zone)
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
                            FormDayPair(firstLabel: "From day (optional)", first: $option.from, lastLabel: "To day (optional)", last: $option.to, lowerBoundLast: option.from, timeZone: zone)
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
            }
            SageCopy {
                Text("Sign-ups and money back")
            }
            Toggle("Sign-up deadline (optional)", isOn: $d.hasDeadline)
                .toggleStyle(EPToggleStyle())
            if d.hasDeadline { FormBoxedDate(label: "Deadline", selection: $d.deadline, components: [.date, .hourAndMinute], compact: true, timeZone: zone) }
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

    private func setPriceFull(_ full: Bool, for id: UUID) {
        guard let index = d.options.firstIndex(where: { $0.id == id }), d.options[index].priceFull != full else { return }
        let option = d.options[index], days = max(1, groupDays(option))
        func shown(_ text: String, saved: Int?, perDay: Int?, edited: Bool) -> String {
            if !edited, let saved, saved > 0 { return cents(CampPrice.shownCents(totalCents: saved, perDayCents: perDay, full: full, days: days)) }
            guard let typed = parseCents(text), typed > 0 else { return text }
            return cents(full ? typed * days : CampPrice.shownCents(totalCents: typed, perDayCents: nil, full: false, days: days))
        }
        d.options[index].price = shown(option.price, saved: option.savedPriceCents, perDay: option.savedPerDayCents, edited: option.priceEdited)
        d.options[index].earlyPrice = shown(option.earlyPrice, saved: option.savedEarlyCents, perDay: nil, edited: option.earlyEdited)
        d.options[index].priceFull = full
    }

    private func groupDays(_ o: OptionDraft) -> Int {
        if let saved = o.savedDayCount, !setsDays || !o.allDays { return saved }
        if !setsDays, let days = detail?.days.filter({ $0.status == "scheduled" }), !days.isEmpty { return days.count }
        return ownDates(o)?.count ?? campDates.count
    }

    private func ownDates(_ o: OptionDraft) -> [String]? {
        guard isNew, d.kind == "camp", !o.allDays else { return nil }
        let from = Zoned.strings(o.from, timeZone: tz).date, to = Zoned.strings(o.to, timeZone: tz).date
        let picked = campDates.filter { $0 >= from && $0 <= to }
        return picked.isEmpty ? nil : picked
    }

    private var familiesBox: some View {
        Group {
            Text("Families will see").font(.subheadline.weight(.semibold))
            Text(familiesText).font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                .accessibilityIdentifier("eventForm.familiesPreview")
        }
    }

    private var familiesText: String {
        if d.title.trimmingCharacters(in: .whitespaces).isEmpty || (d.courtId.isEmpty && d.locationName.trimmingCharacters(in: .whitespaces).isEmpty) {
            return "Add a camp name and place."
        }
        let days = campDates.count
        if days < 1 { return "Pick the first and last day." }
        let dayWord = days == 1 ? "1 day" : "\(days) days"
        let start = CalendarAgenda.label(campDates.first ?? Zoned.strings(d.startDate, timeZone: tz).date)
        let end = CalendarAgenda.label(campDates.last ?? Zoned.strings(d.endDate, timeZone: tz).date)
        let range = start == end ? start : "\(start) – \(end)"
        let when = "\(dayWord) · \(range) · \(campTimeRange)"
        if d.free { return "\(when) · Free." }
        if d.options.count > 1 || d.options.first.map({ ownDates($0) != nil }) == true {
            guard let lowest = d.options.filter({ (parseCents($0.price) ?? 0) > 0 }).map({ campPrice($0).totalCents }).min() else { return when }
            return "\(when) · from $\(self.cents(lowest)). \(cancelSentence(full: nil))"
        }
        guard let first = d.options.first, let cents = parseCents(first.price), cents > 0 else { return when }
        let full = campPrice(first).totalCents
        if days == 1 { return "\(when) · $\(self.cents(full)) for the day. \(cancelSentence(full: full))" }
        let perDay = first.priceFull ? CampPrice.shownCents(totalCents: full, perDayCents: nil, full: false, days: days) : cents
        return "\(when) · $\(self.cents(full)) for all \(days) days ($\(self.cents(perDay)) a day). \(cancelSentence(full: full))"
    }

    private var campTimeRange: String {
        var cal = Calendar(identifier: .gregorian)
        cal.timeZone = TimeZone(identifier: tz) ?? .current
        func parts(_ d: Date) -> (String, String) {
            let h = cal.component(.hour, from: d), m = cal.component(.minute, from: d)
            let h12 = h % 12 == 0 ? 12 : h % 12
            return ("\(h12)\(m == 0 ? "" : String(format: ":%02d", m))", h < 12 ? "AM" : "PM")
        }
        let (s, sm) = parts(d.startTime)
        let (e, em) = parts(d.endTime)
        if sm == em { return "\(s)–\(e) \(em)" }
        return "\(s) \(sm)–\(e) \(em)"
    }

    private enum FeeChoice: Hashable {
        case nothing, half, full, legacy(Int)
    }

    private var feePct: Int { max(0, 100 - d.lateRefundPct) }

    private var legacyFeeChoice: Int? {
        [100, 50, 0].contains(d.lateRefundPct) ? nil : feePct
    }

    private var feeChoice: Binding<FeeChoice> {
        Binding {
            switch d.lateRefundPct {
            case 100: .nothing
            case 50: .half
            case 0: .full
            default: .legacy(feePct)
            }
        } set: { choice in
            switch choice {
            case .nothing: d.lateRefundPct = 100
            case .half: d.lateRefundPct = 50
            case .full: d.lateRefundPct = 0
            case .legacy: break
            }
        }
    }

    private func campFullPrice() -> Int? {
        guard d.options.count == 1, let first = d.options.first, let cents = parseCents(first.price), cents > 0 else { return nil }
        return campPrice(first).totalCents
    }

    private var cancellingSentenceText: Text {
        let full = campFullPrice()
        switch feePct {
        case 0:
            return Text("Families can cancel for free until it starts.")
        case 50:
            if let full {
                return Text("A family that cancels late owes ") + Text("$\(cents(full * 50 / 100)) of $\(cents(full))").bold() + Text(" for each child.")
            }
            return Text("A family that cancels late owes half the price.")
        case 100:
            if let full {
                return Text("A family that cancels late owes the full ") + Text("$\(cents(full))").bold() + Text(" for each child.")
            }
            return Text("A family that cancels late owes the full price.")
        default:
            if let full {
                return Text("A family that cancels late owes ") + Text("$\(cents(full * feePct / 100)) of $\(cents(full))").bold() + Text(" for each child.")
            }
            return Text("A family that cancels late owes \(feePct)% of the price.")
        }
    }

    private var cancellingNote: String {
        let signed = detail?.counts.confirmed ?? 0
        if !isNew, signed > 0 {
            if signed == 1 { return "Only new sign-ups get the new rule. The 1 child who is signed up keeps theirs." }
            return "Only new sign-ups get the new rule. The \(signed) children who are signed up keep theirs."
        }
        return "This counts from the moment a family signs up. If you change it later, only new sign-ups get the new rule."
    }

    private func cancelSentence(full: Int?) -> String {
        if feePct == 0 { return "Free to cancel until it starts." }
        let dayWord = d.fullRefundDaysBefore == 1 ? "1 day" : "\(d.fullRefundDaysBefore) days"
        let amount = full.map { ": $\(cents($0 * feePct / 100))" } ?? ""
        let feePart: String
        switch feePct {
        case 50: feePart = "the late fee is half the price\(amount). The rest comes back."
        case 100: feePart = "the late fee is the full price. Nothing comes back."
        default: feePart = "the late fee is \(feePct)% of the price\(amount). The rest comes back."
        }
        if d.fullRefundDaysBefore <= 0 { return "Free to cancel until the first day starts. After that, \(feePart)" }
        return "Free to cancel until \(dayWord) before the first day. After that, \(feePart)"
    }

    private func audienceLabel(_ value: String) -> String {
        switch value {
        case "adults": "Adults"
        case "juniors": "Juniors"
        default: "Adults and juniors"
        }
    }

    private var isDraft: Bool { savedDraft || detail?.event.status == "draft" }

    private var setsDays: Bool { isNew || detail?.event.status == "draft" }

    private var daysChanged: Bool {
        guard setsDays, let was = pristine, detail?.days.isEmpty == false else { return setsDays }
        return was.startDate != d.startDate || was.endDate != d.endDate || was.weekdays != d.weekdays || was.startTime != d.startTime || was.endTime != d.endTime
    }

    @ViewBuilder
    private var draftLine: some View {
        if isDraft {
            Text(d.kind == "match" ? "Draft · not visible to players" : "Draft · not visible to families")
                .font(.caption).foregroundStyle(SagePaint.secondaryText)
                .accessibilityIdentifier("eventForm.draftLine")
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
        if let nine = Zoned.date(Zoned.today(tz), "09:00", timeZone: tz) { d.startTime = nine }
        if let noon = Zoned.noon(Zoned.today(tz), timeZone: tz) { d.endTime = noon }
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
        let liveDays = detail.days.sorted { $0.date < $1.date }
        if let firstDay = liveDays.first, let lastDay = liveDays.last {
            var calendar = Calendar(identifier: .gregorian)
            calendar.timeZone = TimeZone(identifier: tz) ?? .current
            if let start = Zoned.noon(firstDay.date, timeZone: tz) { d.startDate = start }
            if let end = Zoned.noon(lastDay.date, timeZone: tz) { d.endDate = end }
            d.weekdays = Set(liveDays.compactMap { Zoned.noon($0.date, timeZone: tz) }.map { calendar.component(.weekday, from: $0) - 1 })
            let span = calendar.dateComponents([.day], from: d.startDate, to: d.endDate).day.map { $0 + 1 }
            if setsDays, span == Set(liveDays.map(\.date)).count { d.weekdays.formUnion([1, 2, 3, 4, 5]) }
            d.startTime = firstDay.startsAt
            d.endTime = firstDay.endsAt
        }
        d.kind = e.kind
        d.title = e.title; d.description = e.description ?? ""; d.bring = e.bring ?? ""; d.audience = e.audience
        d.courtId = e.courtId ?? ""; d.locationName = e.courtId == nil ? (e.locationName ?? "") : ""; d.locationNote = e.locationNote ?? ""
        d.free = e.methods.isEmpty; d.methods = e.methods.isEmpty ? d.methods : e.methods; d.capacity = e.capacity ?? d.capacity
        d.ageMin = e.ageMin.map(String.init) ?? ""; d.ageMax = e.ageMax.map(String.init) ?? ""
        d.levelSystem = e.level?.system ?? ""; d.levelMin = e.level?.min.map(VamoFormat.number) ?? ""; d.levelMax = e.level?.max.map(VamoFormat.number) ?? ""
        d.levelTiers = Set(e.level?.tiers ?? [])
        if let deadline = e.signupDeadline { d.hasDeadline = true; d.deadline = deadline }
        d.fullRefundDaysBefore = e.refund.fullRefundDaysBefore; d.lateRefundPct = e.refund.lateRefundPct; d.listed = e.listed
        d.options = detail.options.map { o in
            var draft = OptionDraft()
            draft.serverId = o.id; draft.label = o.label; draft.price = o.priceCents == 0 ? "" : cents(o.priceCents)
            if e.kind == "camp" {
                draft.savedPerDayCents = e.pricing?.mode == "per_day" ? e.pricing?.pricePerDayCents : nil
                draft.priceFull = e.pricing?.mode == "full" || draft.savedPerDayCents == nil && o.priceCents > 0; draft.savedFull = draft.priceFull
                if let perDay = draft.savedPerDayCents, perDay > 0 { draft.price = cents(perDay) }
                draft.savedDayCount = o.dayIds.count; draft.savedPriceCents = o.priceCents; draft.savedEarlyCents = o.earlyPriceCents
            }
            if let early = o.earlyPriceCents { draft.early = true; draft.earlyPrice = cents(early); draft.earlyUntil = o.earlyUntil.flatMap { Zoned.noon($0, timeZone: tz) } ?? .now }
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
        if d.options.isEmpty { d.options = [OptionDraft(label: d.kind == "match" ? "" : "Whole camp", from: d.startDate, to: d.endDate)] }
    }

    private func cents(_ value: Int) -> String { value % 100 == 0 ? String(value / 100) : String(format: "%.2f", Double(value) / 100) }
    private func parseCents(_ text: String) -> Int? { Double(text.replacingOccurrences(of: "$", with: "").trimmingCharacters(in: .whitespaces)).map { Int(($0 * 100).rounded()) } }

    private func campPrice(_ o: OptionDraft) -> CampPrice {
        CampPrice(typedCents: parseCents(o.price), full: o.priceFull, days: groupDays(o), savedCents: o.savedPriceCents, edited: o.priceEdited || perDayOverOtherDays(o))
    }

    private func perDayOverOtherDays(_ o: OptionDraft) -> Bool { !o.priceFull && o.savedDayCount.map { $0 != groupDays(o) } == true }

    private func groupPriceCents(_ o: OptionDraft) -> Int { d.kind == "camp" ? campPrice(o).totalCents : parseCents(o.price) ?? 0 }

    private func groupEarlyCents(_ o: OptionDraft) -> Int? {
        guard o.early, !d.free, let typed = parseCents(o.earlyPrice) else { return nil }
        guard d.kind == "camp" else { return typed }
        return CampPrice(typedCents: typed, full: o.priceFull, days: groupDays(o), savedCents: o.savedEarlyCents, edited: o.earlyEdited || perDayOverOtherDays(o)).totalCents
    }

    private var pricedAsWhole: Bool { !isNew && ["full", "per_day"].contains(detail?.event.pricing?.mode) }

    private var priceSent: CampPriceSent {
        guard d.kind == "camp", let first = d.options.first else { return .groups }
        let plain = !first.early && first.allDays && first.groupCapacity.isEmpty && ["", "Whole camp"].contains(first.label.trimmingCharacters(in: .whitespaces))
        return CampPriceSent.choose(savedMode: isNew ? nil : detail?.event.pricing?.mode ?? "options", groups: d.options.count, plain: plain, free: d.free,
                                    price: campPrice(first), modeChanged: first.priceFull != first.savedFull)
    }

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

    private func markMissing(_ error: APIError) {
        guard error.reason == "incomplete", let keys = error.detailStrings("missing") else { return }
        let fields = ["title": "title", "days": "days", "place": "place", "spots": "capacity", "price": "options.0.priceCents"]
        let sentences = error.plainMessage.components(separatedBy: ". ").map { $0.hasSuffix(".") ? $0 : $0 + "." }
        var marks: [String: String] = [:]
        for (key, sentence) in zip(keys, sentences) {
            if let field = fields[key] { marks[field] = sentence }
        }
        missingMarks = marks
    }

    private func startSave(publish: Bool) {
        guard !saving else { return }
        let isCamp = d.kind != "match"
        let noName = d.title.trimmingCharacters(in: .whitespaces).isEmpty
        if noName {
            let message: String
            if publish {
                message = isCamp ? "Add a camp name and place." : "Add a tournament title."
            } else {
                message = isCamp ? "Add a camp name to save a draft." : "Add a tournament title to save a draft."
            }
            toasts.error(APIError(code: "invalid_input", message: message, status: 400))
            return
        }
        saving = true
        publishAfterSave = publish
        endEditingThen {
            saving = false
            save()
        }
    }

    private func save() {
        let price = priceSent
        let options = d.options.map { o -> EventInput.Option in
            EventInput.Option(id: o.serverId, label: o.label.trimmingCharacters(in: .whitespaces), priceCents: d.free ? 0 : groupPriceCents(o),
                                     earlyPriceCents: groupEarlyCents(o),
                                     earlyUntil: o.early && !d.free ? Zoned.strings(o.earlyUntil, timeZone: tz).date : nil,
                                     dates: ownDates(o),
                                     capacity: groupLimit(o),
                                     division: d.kind == "match" ? EventInput.Division(
                                        format: o.format, gender: o.gender, ageMin: Int(o.divAgeMin), ageMax: Int(o.divAgeMax),
                                        level: o.divLevelSystem.isEmpty ? nil : EventInput.Level(system: o.divLevelSystem, min: Double(o.divLevelMin), max: Double(o.divLevelMax), tiers: nil)) : nil)
        }
        let level: EventInput.Level? = d.levelSystem.isEmpty && d.levelTiers.isEmpty ? nil : EventInput.Level(
            system: d.levelSystem.isEmpty ? nil : d.levelSystem,
            min: d.levelSystem.isEmpty ? nil : Double(d.levelMin), max: d.levelSystem.isEmpty ? nil : Double(d.levelMax),
            tiers: tiers.filter { d.levelTiers.contains($0.value) && (d.audience != "adults" || !$0.juniorsOnly) }.map(\.value))
        let schedule = daysChanged ? EventInput.Schedule(startDate: Zoned.strings(d.startDate, timeZone: tz).date, endDate: Zoned.strings(d.endDate, timeZone: tz).date,
                                                   weekdays: d.weekdays.count == 7 ? nil : d.weekdays.sorted(),
                                                   startTime: Zoned.strings(d.startTime, timeZone: tz).time, endTime: Zoned.strings(d.endTime, timeZone: tz).time) : nil
        let input = EventInput(
            eventId: detail?.event.id, kind: isNew ? d.kind : nil, title: d.title, description: d.description.isEmpty ? nil : d.description,
            audience: d.audience, courtId: d.courtId.isEmpty ? nil : d.courtId, locationName: d.courtId.isEmpty && !d.locationName.isEmpty ? d.locationName : nil,
            locationNote: d.locationNote.isEmpty ? nil : d.locationNote, bring: d.kind == "camp" ? (d.bring.isEmpty ? nil : d.bring) : nil, schedule: schedule, methods: d.free ? [] : d.methods, capacity: d.capacity,
            ageMin: Int(d.ageMin), ageMax: Int(d.ageMax), level: level,
            signupDeadline: d.hasDeadline ? ISO8601DateFormatter().string(from: d.deadline) : nil,
            refund: .init(fullRefundDaysBefore: d.fullRefundDaysBefore, lateRefundPct: d.lateRefundPct), listed: d.listed, options: options,
            waiverBody: isNew && !d.waiver.trimmingCharacters(in: .whitespaces).isEmpty ? d.waiver : nil,
            pricing: price.pricing, keepsPrice: price == .untouched)
        saving = true
        fieldError = nil
        missingMarks = [:]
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
            let publish = publishAfterSave && (isNew || detail?.event.status == "draft")
            guard let saved = await perform(session, toasts, onError: { fieldError = FieldError($0) }, { () async throws(APIError) in
                try await (isNew ? api.run(.createEvent, input) : api.run(.updateEvent, input))
            }) else { return }
            pristine = d
            if !publish {
                if isNew { savedDraft = true }
                toasts.success(isNew ? "Draft saved." : "Saved")
            }
            var published = false
            if publish {
                if await perform(session, toasts, onError: { markMissing($0) }, { () async throws(APIError) in _ = try await api.run(.publishEvent, EventIdInput(eventId: saved.event.id)) }) != nil {
                    toasts.success(d.kind == "camp" ? "Camp published." : "Published")
                    published = true
                } else if isNew {
                    _ = try? await api.run(.deleteEvent, EventIdInput(eventId: saved.event.id))
                }
            }
            if isNew, published {
                navigator.replaceTop(with: .manageEvent(id: saved.event.id), isProvider: session.account?.isProvider ?? false)
            } else if !isNew, !publishAfterSave || published {
                let id = saved.event.id
                navigator.pop(showing: .manageEvent(id: id)) { if case .manageEvent(id, _) = $0 { true } else { false } }
            }
        }
    }
}
