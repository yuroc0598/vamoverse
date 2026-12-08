import SwiftUI
import VamoKit

struct LessonsScreen: View {
    let kind: String
    @Environment(SessionStore.self) private var session
    @Environment(Navigator.self) private var navigator
    @Environment(\.dismiss) private var dismiss
    @State private var editing: LessonItem?
    @State private var typeFilter: LessonTypeFilter = .all
    @State private var yearFilter: LessonYearFilter = .all

    private static let quickKinds: Set<String> = ["private", "semi_private", "hitting"]
    private var hitting: Bool { kind == "hitting" }
    private var addLink: AppLink { hitting ? .newOffering(kind: "hitting") : .newOffering() }
    private var addLabel: String { hitting ? "Add paid hitting" : "Add a lesson" }

    var body: some View {
        Loaded(load: { () async throws(APIError) in try await session.api.run(.offeringsAll, OfferingsAllInput(kind: kind)) }) { data, reload in
            Group {
                if !hitting && !data.current.isEmpty {
                    EPScreen(controls: {
                        LessonChips(label: LessonFilters.currentGroup, options: LessonTypeFilter.allCases.map { ($0, $0.label) }, selection: $typeFilter, identifier: "lessons.type")
                    }, content: { lessonList(data, reload) })
                } else {
                    EPScreen { lessonList(data, reload) }
                }
            }
            .sheet(item: $editing) { item in
                LessonPriceSheet(item: item) { await reload() }
                    .epModalSheet()
            }
        }
        .epNavigationBar()
        .tint(EP.ink)
        .navigationTitle(title)
        .navigationBarTitleDisplayMode(.inline)
        .navigationBarBackButtonHidden(true)
        .toolbar {
            LessonsBackToolbar(title: title)
            ToolbarItem(placement: .principal) { Text("") }
        }
    }

    @ViewBuilder
    private func lessonList(_ data: AllOfferings, _ reload: @escaping @MainActor () async -> Void) -> some View {
        List {
            Section {
                Button { navigator.open(.coachCalendar(), isProvider: true) } label: {
                    HStack {
                        VStack(alignment: .leading, spacing: 2) {
                            Text("Calendar").fontWeight(.bold).epText(.primary)
                            Text("Set when I’m available").font(.caption).epText(.secondary)
                        }
                        Spacer()
                        Image(systemName: "chevron.right").font(.caption).epText(.accent)
                    }
                    .frame(minHeight: 44)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .epRow()
                .accessibilityIdentifier("lessons.calendar")
            } header: { SageCopy {
                Text("When and where").font(.subheadline.weight(.bold)).epText(.primary).textCase(nil)
            } }
            Section {
                if data.current.isEmpty { Text("Nothing yet.").epText(.secondary).epRow().accessibilityIdentifier("lessons.empty") }
                let currentRows = hitting ? data.current : LessonFilters.current(data.current, type: typeFilter)
                if !data.current.isEmpty && currentRows.isEmpty {
                    Text(LessonFilters.noCurrent).epText(.secondary).epRow().accessibilityIdentifier("lessons.current.empty")
                }
                ForEach(currentRows) { row($0).epRow() }
            } header: { SageCopy {
                Text("Current").font(.subheadline.weight(.bold)).epText(.primary).textCase(nil)
            } }
            Section {
                NavigationLink(value: AppLink.parse("/settings/payouts")) { Text("Packages").epText(.primary).frame(minHeight: 44, alignment: .leading) }
                    .epRow()
                    .accessibilityIdentifier("me.packages")
                NavigationLink(value: AppLink.prices) { Text("Prices").epText(.primary).frame(minHeight: 44, alignment: .leading) }
                    .epRow()
                    .accessibilityIdentifier("me.prices")
                NavigationLink(value: AppLink.cancelRules) { Text("Cancel rules").epText(.primary).frame(minHeight: 44, alignment: .leading) }
                    .epRow()
                    .accessibilityIdentifier("me.cancelRules")
            }
            Section {
                Button { navigator.open(addLink, isProvider: true) } label: {
                    Text(addLabel).frame(maxWidth: .infinity, minHeight: 44)
                }
                .buttonStyle(EPButtonStyle(role: .secondary))
                .epRow()
                .listRowSeparator(.hidden)
                .accessibilityIdentifier("offerings.add")
            }
            if !data.past.isEmpty {
                Section {
                    if !hitting {
                        LessonChips(label: LessonFilters.pastGroup, options: [(LessonYearFilter.all, LessonFilters.allYears)] + LessonFilters.years(data.past).map { (LessonYearFilter.year($0), String($0)) }, selection: $yearFilter, identifier: "lessons.year")
                    }
                    let pastRows = hitting ? data.past : LessonFilters.past(data.past, year: yearFilter)
                    if pastRows.isEmpty {
                        Text(LessonFilters.noPast).epText(.secondary).epRow().accessibilityIdentifier("lessons.past.empty")
                    }
                    ForEach(pastRows) { row($0).epRow() }
                } header: { SageCopy {
                    Text("Past").font(.subheadline.weight(.bold)).epText(.primary).textCase(nil)
                } }
            }
        }
        .refreshable { await reload() }
    }

    private var title: String { hitting ? "Paid hitting" : "Lessons" }

    @ViewBuilder
    private func row(_ item: LessonItem) -> some View {
        if !item.isEvent && Self.quickKinds.contains(item.kind) {
            Button {
                editing = item
            } label: {
                if item.kind == "private" {
                    HStack(spacing: 8) {
                        rowLabel(item)
                        Image(systemName: "chevron.right").font(.caption).epText(.accent).accessibilityHidden(true)
                    }
                    .contentShape(Rectangle())
                } else {
                    rowLabel(item).contentShape(Rectangle())
                }
            }
                .buttonStyle(.plain)
                .accessibilityIdentifier("offerings.row")
        } else {
            NavigationLink(value: item.isEvent ? AppLink.manageEvent(id: item.id) : AppLink.offering(id: item.id)) { rowLabel(item) }
                .accessibilityIdentifier(item.isEvent ? "lessons.event" : "offerings.row")
        }
    }

    private func rowLabel(_ item: LessonItem) -> some View {
            VStack(alignment: .leading, spacing: 3) {
                HStack {
                    Text(item.shownTitle).fontWeight(.bold).epText(.primary)
                    Spacer()
                    if let status = item.statusLabel { StatusBadge(text: status, variant: "muted") }
                }
                if item.isEvent {
                    Text("\(item.kindLabel) · \(item.summary)").font(.subheadline).epText(.secondary)
                } else if let lines = item.factLines {
                    ForEach(lines, id: \.self) { line in
                        Text(LessonDetailLines.bindSeparators(line)).font(.subheadline).epText(.secondary)
                            .fixedSize(horizontal: false, vertical: true)
                            .accessibilityLabel(line)
                    }
                } else {
                    Text(item.summary).font(.subheadline).epText(.secondary)
                    if let series = item.seriesText { Text(series).font(.caption).epText(.secondary) }
                }
                Text(item.shownCancel).font(.caption).epText(.secondary)
            }
    }
}

private struct LessonChips<Value: Hashable>: View {
    let label: String
    let options: [(Value, String)]
    @Binding var selection: Value
    let identifier: String

    var body: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 8) {
                ForEach(Array(options.enumerated()), id: \.offset) { _, option in
                    let on = option.0 == selection
                    EPChip(title: option.1, selected: on) { selection = option.0 }
                        .accessibilityIdentifier("\(identifier).\(option.1)")
                }
            }
        }
        .listRowInsets(EdgeInsets(top: 4, leading: 16, bottom: 4, trailing: 16))
        .accessibilityElement(children: .contain)
        .accessibilityLabel(label)
    }
}

struct LessonPriceSheet: View {
    let item: LessonItem
    let saved: @MainActor () async -> Void
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @Environment(Navigator.self) private var navigator
    @Environment(\.dismiss) private var dismiss

    struct Data: Sendable {
        let offering: Offering
        let settings: ProviderSettings
    }

    var body: some View {
        NavigationStack {
            Loaded(load: { () async throws(APIError) in
                Data(offering: try await session.api.run(.offeringsGet, OfferingIdInput(offeringId: item.id)), settings: try await session.api.run(.providerSettings))
            }, reloadsOnDataChange: false) { data, _ in
                LessonPriceForm(item: item, data: data) { await saved() } openDetails: {
                    dismiss()
                    navigator.open(.offering(id: item.id), isProvider: true)
                }
            }
            .navigationTitle(item.shownTitle)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() }.accessibilityIdentifier("price.cancel") } }
        }
        .presentationDetents([.large])
        .toastLayer(toasts)
    }
}

private struct LessonPriceForm: View {
    let item: LessonItem
    let data: LessonPriceSheet.Data
    let saved: @MainActor () async -> Void
    let openDetails: @MainActor () -> Void
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @Environment(\.dismiss) private var dismiss
    @State private var price = ""
    @State private var window = 24
    @State private var filled = false
    @State private var error: FieldError?
    @State private var busy = false

    private static let windows = [0, 12, 24, 48, 72]

    var body: some View {
        Form {
            Section {
                LabeledContent("Price") {
                    KeypadField(label: "Price", text: $price, identifier: "price.amount")
                }
                FieldErrorText(error: error, field: "priceCents")
                LabeledContent("Length", value: "\(data.offering.durationMinutes) min")
                    .accessibilityIdentifier("price.length")
                Picker("Free to cancel until", selection: $window) {
                    ForEach(Self.windows, id: \.self) { Text($0 == 0 ? "Any time before start" : "\($0) hours before").tag($0) }
                }
                .accessibilityIdentifier("price.window")
            } footer: { SageCopy {
                Text("Free to cancel until applies to all your lessons.")
            } }
            Section {
                Button(busy ? "Saving…" : "Save") { endEditingThen { Task { await save() } } }
                    .buttonStyle(EPButtonStyle(role: .primary))
                    .frame(maxWidth: .infinity, minHeight: 44)
                    .disabled(busy)
                    .transaction { $0.animation = nil }
                    .accessibilityIdentifier("price.save")
                Button { openDetails() } label: { Text("All details").frame(maxWidth: .infinity, minHeight: 44) }
                    .buttonStyle(.plain)
                    .epText(.accent)
                    .accessibilityIdentifier("price.details")
            }
        }
        .scrollContentBackground(.hidden)
        .onChange(of: price) { _, _ in error = nil }
        .onAppear {
            guard !filled else { return }
            filled = true
            let cents = data.offering.priceCents
            price = cents % 100 == 0 ? String(cents / 100) : String(format: "%.2f", Double(cents) / 100)
            window = Self.windows.contains(data.settings.cancelWindowHours) ? data.settings.cancelWindowHours : 24
        }
    }

    private func save() async {
        let cleaned = price.replacingOccurrences(of: "$", with: "").replacingOccurrences(of: ",", with: "").trimmingCharacters(in: .whitespaces)
        guard let dollars = Double(cleaned) else { error = FieldError(field: "priceCents", message: "Add a price."); return }
        let cents = Int((dollars * 100).rounded())
        busy = true
        defer { busy = false }
        do throws(APIError) {
            if cents != data.offering.priceCents {
                _ = try await session.api.run(.offeringsSetPrice, OfferingPriceInput(offeringId: item.id, priceCents: cents))
            }
            if window != data.settings.cancelWindowHours {
                var input = ProviderUpdateInput(data.settings)
                input.cancelWindowHours = window
                _ = try await session.api.run(.providerUpdate, input)
            }
            session.dataChanged()
            dismiss()
            try? await Task.sleep(for: .milliseconds(400))
            toasts.success("Saved. New bookings use this.")
            await saved()
        } catch {
            session.handle(error)
            if let field = FieldError(error), field.field == "priceCents" { self.error = field } else { toasts.error(error) }
        }
    }
}

private struct LessonsBackToolbar: ToolbarContent {
    let title: String
    @Environment(\.dismiss) private var dismiss

    var body: some ToolbarContent {
        backless
    }

    @ToolbarContentBuilder private var standard: some ToolbarContent {
        ToolbarItem(placement: .topBarLeading) { backButton }
    }

    @ToolbarContentBuilder private var backless: some ToolbarContent {
        #if compiler(>=6.2)
        if #available(iOS 26.0, *) {
            ToolbarItem(placement: .topBarLeading) { backButton }
                .sharedBackgroundVisibility(.hidden)
        } else {
            standard
        }
        #else
        standard
        #endif
    }

    private var backButton: some View {
        Button { dismiss() } label: {
            HStack(spacing: 4) {
                Image(systemName: "chevron.left").font(.body.weight(.semibold))
                Text(title).font(.headline)
            }
            .foregroundStyle(EP.text(.primary, on: .green))
        }
        .accessibilityLabel("Back")
        .accessibilityIdentifier("lessons.back")
    }
}
