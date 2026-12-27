import SwiftUI
import VamoKit

enum FindSheet: String, Identifiable {
    case dates, times, price, myLevel

    var id: String { rawValue }

    var sheetHeight: CGFloat {
        switch self {
        case .dates: 542
        case .times: 417
        case .price: 313
        case .myLevel: 430
        }
    }
}

struct FindFilterSheet: View {
    let kind: FindSheet
    @Binding var filters: FindFilters
    let today: String

    var body: some View {
        switch kind {
        case .dates: FindDateSheet(filters: $filters, today: today)
        case .times: FindTimeSheet(filters: $filters, today: today)
        case .price: FindPriceSheet(filters: $filters)
        case .myLevel: EmptyView()
        }
    }
}

private struct FindSheetFrame<Content: View>: View {
    let title: String
    var height: CGFloat
    @ViewBuilder var content: () -> Content

    var body: some View {
        VStack(spacing: 0) {
            EPModalTitleBand(title: title)
            ScrollView {
                content()
                    .padding(.horizontal, 20)
                    .padding(.top, 16)
                    .padding(.bottom, 20)
            }
            .frame(height: height - 51, alignment: .top)
        }
        .frame(height: height)
    }
}

private struct FindQuickChips: View {
    let options: [(String, Bool, () -> Void)]
    let label: String

    var body: some View {
        FindFlow {
            ForEach(Array(options.enumerated()), id: \.offset) { _, option in
                FindPill(title: option.0, selected: option.1, wraps: true, action: option.2)
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityLabel(label)
    }
}

struct FindDateSheet: View {
    @Binding var filters: FindFilters
    let today: String
    @Environment(\.dismiss) private var dismiss
    @State private var pick: FindDateSelection

    init(filters: Binding<FindFilters>, today: String) {
        _filters = filters
        self.today = today
        _pick = State(initialValue: FindDateSelection(saved: filters.wrappedValue.dates, today: today))
    }

    private func apply(_ range: FindDateRange?) {
        filters.dates = range
        dismiss()
    }

    var body: some View {
        FindSheetFrame(title: "Day", height: 542) {
            FindQuickChips(options: [(FindDateRange.anyLabel, filters.dates == nil, { apply(nil) })] + FindDateRange.Quick.allCases.map { quick in
                (quick.label, filters.dates?.quick == quick, { apply(FindDateRange.quick(quick, today: today)) })
            }, label: "Quick dates")
            HStack {
                Button { pick.move(-1, today: today) } label: { Image(systemName: "chevron.left").frame(width: 44, height: 44) }
                    .disabled(!pick.canGoBack(today: today))
                    .accessibilityLabel("Previous month")
                    .accessibilityIdentifier("find.dates.previous")
                Spacer()
                Text(FindCalendar.monthTitle(pick.month)).font(.headline).epText(.primary).accessibilityAddTraits(.isHeader)
                Spacer()
                Button { pick.move(1, today: today) } label: { Image(systemName: "chevron.right").frame(width: 44, height: 44) }
                    .disabled(!pick.canGoForward(today: today))
                    .accessibilityLabel("Next month")
                    .accessibilityIdentifier("find.dates.next")
            }
            .buttonStyle(.plain)
            .foregroundStyle(EP.ink)
            calendarGrid
            Text(pick.hint(today: today))
                .font(.footnote)
                .epText(.secondary)
                .accessibilityIdentifier("find.dates.hint")
            Button("Apply dates") { apply(pick.range) }
                .buttonStyle(EPButtonStyle(role: .primary, minHeight: 46))
                .disabled(!pick.canApply)
                .accessibilityIdentifier("find.dates.apply")
        }
    }

    @ViewBuilder private var calendarGrid: some View {
        let columns = Array(repeating: GridItem(.flexible(), spacing: 0), count: 7)
        LazyVGrid(columns: columns, spacing: 4) {
            ForEach(FindCalendar.weekdayInitials, id: \.self) { name in
                Text(name).font(.caption2).epText(.secondary).accessibilityHidden(true)
            }
            ForEach(FindCalendar.monthGrid(pick.month) ?? [], id: \.self) { date in
                FindDayCell(date: date, month: pick.month, today: today, selected: pick.isSelected(date)) { pick.tap(date, today: today) }
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Choose a date or date range")
    }
}

private struct FindDayCell: View {
    let date: String
    let month: String
    let today: String
    let selected: Bool
    let action: () -> Void

    private var day: Int { CivilDate.parse(date)?.day ?? 0 }
    private var pickable: Bool { FindCalendar.isPickable(date, today: today) }
    private var outside: Bool { FindCalendar.monthKey(date) != month }

    var body: some View {
        Button(action: action) {
            Text("\(day)")
                .font(.subheadline.weight(date == today ? .semibold : .regular))
                .foregroundStyle(selected ? EP.ink : (pickable && !outside ? EP.ink : Color.secondary))
                .frame(maxWidth: .infinity, minHeight: 40)
                .background {
                    if selected || date == today {
                        RoundedRectangle(cornerRadius: 10, style: .continuous).fill(EP.tintMint)
                    }
                }
                .overlay {
                    if selected {
                        RoundedRectangle(cornerRadius: 10, style: .continuous).stroke(EP.green, lineWidth: 1)
                    }
                }
                .overlay { if date == today && !selected { RoundedRectangle(cornerRadius: 10, style: .continuous).stroke(EP.hairline, lineWidth: 1) } }
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .disabled(!pickable)
        .accessibilityLabel(FindCalendar.longLabel(date))
        .accessibilityAddTraits(selected ? .isSelected : [])
        .accessibilityIdentifier("find.dates.day.\(date)")
    }
}

private enum FindTimePick: String, Identifiable {
    case from, to
    var id: String { rawValue }
}

struct FindTimeSheet: View {
    @Binding var filters: FindFilters
    let today: String
    @Environment(\.dismiss) private var dismiss
    @State private var from: Date
    @State private var to: Date
    @State private var notice: String?
    @State private var picking: FindTimePick?
    private var calendar: Calendar {
        var calendar = Calendar.current
        calendar.timeZone = Business.timeZone
        return calendar
    }

    init(filters: Binding<FindFilters>, today: String) {
        _filters = filters
        self.today = today
        let saved = filters.wrappedValue.times
        var calendar = Calendar.current
        calendar.timeZone = Business.timeZone
        _from = State(initialValue: FindTimeRange.date(minutes: saved?.fromMinutes ?? FindTimeRange.defaultFrom, on: Business.now(), calendar: calendar))
        _to = State(initialValue: FindTimeRange.date(minutes: saved?.toMinutes ?? FindTimeRange.defaultTo, on: Business.now(), calendar: calendar))
    }

    private func apply(_ range: FindTimeRange?) {
        filters.times = range
        dismiss()
    }

    private static func boxClock(_ minutes: Int) -> String {
        var hour = minutes / 60
        let minute = minutes % 60
        let suffix = hour >= 12 ? "PM" : "AM"
        hour = hour % 12 == 0 ? 12 : hour % 12
        return "\(hour < 10 ? "0" : "")\(hour):\(minute < 10 ? "0" : "")\(minute) \(suffix)"
    }

    private func timeBoxRow(title: String, minutes: Int, identifier: String, pick: @escaping () -> Void) -> some View {
        HStack {
            Text(title).font(.subheadline).epText(.primary)
            Spacer()
            Button(action: pick) {
                HStack(spacing: 6) {
                    Text(Self.boxClock(minutes)).font(.subheadline.weight(.medium)).epText(.primary)
                    Image(systemName: "clock").font(.subheadline).epText(.primary).accessibilityHidden(true)
                }
                .padding(.horizontal, 4)
                .padding(.vertical, 8)
            }
            .buttonStyle(.plain)
            .accessibilityLabel("\(title) time")
            .accessibilityIdentifier(identifier)
        }
        .frame(minHeight: 44)
    }

    var body: some View {
        FindSheetFrame(title: "Time", height: 417) {
            FindQuickChips(options: [(FindTimeRange.anyLabel, filters.times == nil, { apply(nil) })] + FindTimeRange.Quick.allCases.map { quick in
                (quick.label, filters.times?.quick == quick, { apply(FindTimeRange(quick)) })
            }, label: "Quick times")
            if filters.dates == nil {
                Button {
                    filters.applyTomorrowAfternoon(today: today)
                    dismiss()
                } label: {
                    Text(FindTimeRange.shortcutLabel)
                        .font(.subheadline.weight(.medium))
                        .foregroundStyle(EP.green)
                        .frame(maxWidth: .infinity, minHeight: 48, alignment: .leading)
                        .padding(.horizontal, 12)
                        .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(EP.tintMint))
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("find.times.shortcut")
            }
            VStack(spacing: 0) {
                timeBoxRow(title: "From", minutes: FindTimeRange.minutes(of: from, calendar: calendar), identifier: "find.times.from") { picking = .from }
                Divider().overlay(EP.hairline)
                timeBoxRow(title: "To", minutes: FindTimeRange.minutes(of: to, calendar: calendar), identifier: "find.times.to") { picking = .to }
            }
            .padding(.horizontal, 12)
            .onChange(of: from) { _, _ in notice = nil }
            .onChange(of: to) { _, _ in notice = nil }
            .sheet(item: $picking) { target in
                VStack(spacing: 12) {
                    DatePicker(target == .from ? "From" : "To", selection: target == .from ? $from : $to, displayedComponents: .hourAndMinute)
                        .datePickerStyle(.wheel)
                        .labelsHidden()
                    Button("Done") { picking = nil }
                        .buttonStyle(EPButtonStyle(role: .primary))
                        .accessibilityIdentifier("find.times.done")
                }
                .padding(20)
                .epSheetPresentation(height: 320)
            }
            if let notice {
                Text(notice).font(.footnote).epText(.destructive).accessibilityIdentifier("find.times.error")
            }
            Button("Apply time") {
                switch FindTimeRange.validated(from: FindTimeRange.minutes(of: from, calendar: calendar), to: FindTimeRange.minutes(of: to, calendar: calendar)) {
                case .success(let range): apply(range)
                case .failure(let error): notice = error.message
                }
            }
            .buttonStyle(EPButtonStyle(role: .primary, minHeight: 46))
            .accessibilityIdentifier("find.times.apply")
        }
    }
}

struct FindPriceSheet: View {
    @Binding var filters: FindFilters
    @Environment(\.dismiss) private var dismiss
    @State private var low: Int
    @State private var high: Int

    init(filters: Binding<FindFilters>) {
        _filters = filters
        _low = State(initialValue: filters.wrappedValue.price?.low ?? FindPriceRange.floor)
        _high = State(initialValue: filters.wrappedValue.price?.high ?? FindPriceRange.ceiling)
    }

    var body: some View {
        FindSheetFrame(title: "Price", height: 313) {
            Text(FindPriceRange.text(low: low, high: high))
                .font(.title3.weight(.semibold))
                .epText(.primary)
                .accessibilityIdentifier("find.price.value")
            FindPriceSlider(low: $low, high: $high)
            HStack {
                Text("$\(FindPriceRange.floor)")
                Spacer()
                Text("$\(FindPriceRange.ceiling)+")
            }
            .font(.footnote)
            .epText(.secondary)
            .accessibilityHidden(true)
            HStack(spacing: 12) {
                Button("Reset") {
                    low = FindPriceRange.floor
                    high = FindPriceRange.ceiling
                    filters.resetPrice()
                }
                .buttonStyle(EPButtonStyle(role: .secondary))
                .accessibilityIdentifier("find.price.reset")
                Button("Apply price") { dismiss() }
                    .buttonStyle(EPButtonStyle(role: .primary, minHeight: 46))
                    .accessibilityIdentifier("find.price.apply")
            }
        }
        .onChange(of: low) { _, _ in filters.setPrice(low: low, high: high) }
        .onChange(of: high) { _, _ in filters.setPrice(low: low, high: high) }
    }
}

struct FindPriceSlider: View {
    @Binding var low: Int
    @Binding var high: Int
    private let thumb: CGFloat = 28
    private let space = "findPriceSlider"

    private func range() -> FindPriceRange? { FindPriceRange(low: low, high: high) }

    private func apply(_ next: FindPriceRange?) {
        guard let next else { return }
        low = next.low
        high = next.high
    }

    var body: some View {
        GeometryReader { geometry in
            let span = max(geometry.size.width - thumb, 1)
            let position: (Int) -> CGFloat = { CGFloat($0) / CGFloat(FindPriceRange.ceiling) * span }
            let value: (CGFloat) -> Int = { Int(((($0 - thumb / 2) / span) * CGFloat(FindPriceRange.ceiling)).rounded()) }
            ZStack(alignment: .leading) {
                Capsule().fill(EP.hairline).frame(height: 4).padding(.horizontal, thumb / 2)
                Capsule().fill(EP.green).frame(width: max(position(high) - position(low), 0), height: 4).offset(x: thumb / 2 + position(low))
                handle(label: "Minimum price", amount: low, open: false)
                    .offset(x: position(low) - (44 - thumb) / 2)
                    .gesture(DragGesture(minimumDistance: 0, coordinateSpace: .named(space)).onChanged { apply(range()?.moving(low: value($0.location.x))) })
                    .accessibilityAdjustableAction { direction in apply(range()?.moving(low: low + (direction == .increment ? FindPriceRange.step : -FindPriceRange.step))) }
                    .accessibilityIdentifier("find.price.low")
                handle(label: "Maximum price", amount: high, open: high == FindPriceRange.ceiling)
                    .offset(x: position(high) - (44 - thumb) / 2)
                    .gesture(DragGesture(minimumDistance: 0, coordinateSpace: .named(space)).onChanged { apply(range()?.moving(high: value($0.location.x))) })
                    .accessibilityAdjustableAction { direction in apply(range()?.moving(high: high + (direction == .increment ? FindPriceRange.step : -FindPriceRange.step))) }
                    .accessibilityIdentifier("find.price.high")
            }
            .coordinateSpace(name: space)
        }
        .frame(height: 44)
    }

    private func handle(label: String, amount: Int, open: Bool) -> some View {
        Circle()
            .fill(Color.white)
            .overlay(Circle().stroke(EP.green, lineWidth: 2))
            .frame(width: thumb, height: thumb)
            .frame(width: 44, height: 44)
            .contentShape(Rectangle())
            .accessibilityElement()
            .accessibilityLabel(label)
            .accessibilityValue(VamoFormat.money(amount * 100) + (open ? "+" : ""))
    }
}
