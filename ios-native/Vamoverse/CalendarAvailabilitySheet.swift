import SwiftUI
import VamoKit

enum AvailabilitySheetMode: Equatable {
    case make, summary, edit
}

struct AvailabilityInstantField: View {
    let title: String
    let value: Date?
    let frame: DayFrame
    let zoneId: String
    let includesDayEnd: Bool
    let error: String?
    let identifier: String
    let set: (Date?) -> Void

    private var labels: RepeatedHourLabels? { RepeatedHourLabels(identifier: zoneId) }

    private func text(_ instant: Date) -> String { labels?.time(instant) ?? VamoFormat.time(instant, timeZone: zoneId) }

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Picker(title, selection: Binding(get: { value }, set: { set($0) })) {
                if value == nil { Text("").tag(Date?.none) }
                ForEach(AvailabilityInstantChoices.options(frame: frame, including: value, includesDayEnd: includesDayEnd), id: \.self) { instant in
                    Text(text(instant)).tag(Optional(instant))
                }
            }
            .pickerStyle(.menu)
            .accessibilityHint(error ?? "")
            .accessibilityIdentifier(identifier)
            if let error {
                Text(error).font(.caption).foregroundStyle(.red).accessibilityHidden(true)
                    .accessibilityIdentifier("\(identifier).error")
            }
        }
    }
}

struct AvailabilityFormView: View {
    @Binding var form: CalendarForm
    let layout: DayModelLayout
    let save: () -> Void
    let routeToOffer: () -> Void

    private var frame: DayFrame? { DayFrame.make(date: form.date, timeZoneId: layout.timezone) }

    private var courtSelection: Binding<String?> {
        Binding(
            get: {
                switch form.court {
                case .explicit(let id): id
                case .defaultCourt: layout.courts.list.first?.id
                case .needsChoice: nil
                }
            },
            set: { id in if let id { form.setCourt(.explicit(id)) } })
    }

    var body: some View {
        Form {
            if let frame {
                Section {
                    Text(VamoFormat.date(frame.start, timeZone: layout.timezone)).font(.subheadline).foregroundStyle(.secondary)
                    AvailabilityInstantField(title: "Start", value: form.start, frame: frame, zoneId: layout.timezone, includesDayEnd: false,
                                             error: form.errors[.start]?.message, identifier: "calendar.form.start") { form.setStart($0) }
                    AvailabilityInstantField(title: "End", value: form.end, frame: frame, zoneId: layout.timezone, includesDayEnd: true,
                                             error: form.errors[.end]?.message, identifier: "calendar.form.end") { form.setEnd($0) }
                    VStack(alignment: .leading, spacing: 4) {
                        Picker("Court", selection: courtSelection) {
                            if form.court == .needsChoice { Text("").tag(String?.none) }
                            ForEach(layout.courts.list) { court in Text(court.name).tag(Optional(court.id)) }
                        }
                        .pickerStyle(.menu)
                        .disabled(layout.courts.list.isEmpty)
                        .accessibilityHint(form.errors[.court]?.message ?? "")
                        .accessibilityIdentifier("calendar.form.court")
                        if let message = form.errors[.court]?.message {
                            Text(message).font(.caption).foregroundStyle(.red).accessibilityHidden(true).accessibilityIdentifier("calendar.form.court.error")
                        }
                    }
                    VStack(alignment: .leading, spacing: 4) {
                        Picker("Repeat", selection: Binding(get: { form.repeatChoice }, set: { _ = form.setRepeat($0) })) {
                            ForEach(form.repeatChoices, id: \.self) { choice in
                                Text(choice == .once ? "Once" : "Every week").tag(choice)
                            }
                        }
                        .pickerStyle(.segmented)
                        .accessibilityValue(form.repeatChoice == .once ? "Once" : "Every week")
                        .accessibilityHint(form.errors[.recurrence]?.message ?? "")
                        .accessibilityIdentifier("calendar.form.repeat")
                        if let message = form.errors[.recurrence]?.message {
                            Text(message).font(.caption).foregroundStyle(.red).accessibilityHidden(true).accessibilityIdentifier("calendar.form.repeat.error")
                        }
                    }
                }
            }
            if let message = form.formError {
                Section {
                    Text(message).foregroundStyle(.red).accessibilityIdentifier("calendar.form.formError")
                    if form.routeToOffer {
                        Button("What I offer", action: routeToOffer).accessibilityIdentifier("calendar.form.routeToOffer")
                    }
                }
            }
            Section {
                Button("Save", action: save)
                    .disabled(form.saveBlock(controls: layout.controls) != nil)
                    .accessibilityIdentifier("calendar.form.save")
            }
        }
    }
}

struct AvailabilitySheet: View {
    let mode: AvailabilitySheetMode
    let target: GridTarget
    let layout: DayModelLayout?
    @Binding var form: CalendarForm?
    let removeReady: Bool
    let edit: () -> Void
    let remove: (CalendarForm.RepeatChoice?) -> Void
    let save: () -> Void
    let routeToOffer: () -> Void
    let done: () -> Void

    @State private var confirmingRemove = false
    @AccessibilityFocusState private var titleFocused: Bool

    private var entry: GridEntry? { layout?.layout.entries.first { $0.fragment?.fragmentId == target.id } }

    private var title: String {
        switch mode {
        case .make: "Make available"
        case .edit: "Edit time"
        case .summary: GridCopy.available
        }
    }

    var body: some View {
        NavigationStack {
            Group {
                if let layout {
                    if let binding = Binding($form), mode != .summary {
                        AvailabilityFormView(form: binding, layout: layout, save: save, routeToOffer: routeToOffer)
                    } else {
                        summary(layout)
                    }
                } else {
                    ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
                }
            }
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .principal) {
                    Text(title).font(.headline).accessibilityAddTraits(.isHeader).accessibilityFocused($titleFocused)
                }
                ToolbarItem(placement: .cancellationAction) { Button("Cancel", action: done) }
            }
        }
        .onAppear { titleFocused = true }
        .accessibilityIdentifier("calendar.availabilitySheet")
    }

    @ViewBuilder
    private func summary(_ layout: DayModelLayout) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            if let entry {
                Text(GridTimeText.range(of: entry, timeZoneId: layout.timezone)).font(.headline)
                if entry.fragment?.recurrence == .weekly { Text("Every week").foregroundStyle(.secondary) }
                if let court = entry.fragment?.courtName { Text(court).foregroundStyle(.secondary) }
            }
            if let message = form?.formError {
                Text(message).foregroundStyle(.red).accessibilityIdentifier("calendar.form.formError")
            }
            if layout.controls.edit == .enabled {
                Button("Edit time", action: edit).buttonStyle(.bordered).frame(maxWidth: .infinity).accessibilityIdentifier("calendar.availableEdit")
            }
            if layout.controls.remove == .enabled {
                Button("Remove", role: .destructive) {
                    if removeReady || entry?.fragment?.recurrence != .weekly { remove(nil) } else { confirmingRemove = true }
                }
                .buttonStyle(.bordered).frame(maxWidth: .infinity).accessibilityIdentifier("calendar.availableRemove")
            }
            Spacer()
        }
        .padding()
        .frame(maxWidth: .infinity, alignment: .leading)
        .confirmationDialog("Remove available time?", isPresented: $confirmingRemove, titleVisibility: .visible) {
            Button("Just this time") { remove(.once) }
            Button("Every week") { remove(.everyWeek) }
        }
    }
}
