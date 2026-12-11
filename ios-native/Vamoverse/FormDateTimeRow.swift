import SwiftUI
import VamoKit

extension Notification.Name {
    static let formRowExpanded = Notification.Name("VamoFormRowExpanded")
}

struct FormDateTimeRow: View {
    let label: String
    @Binding var selection: Date
    var components: DatePickerComponents = [.date]
    var lowerBound: Date? = nil
    var upperBound: Date? = nil
    var identifier: String? = nil
    var labelWeight: Font.Weight = .semibold
    var compact = false
    var inCard = false
    var smallCalendar = false
    var customWheel = false
    @State private var expanded = false

    private var showsDate: Bool { components.contains(.date) }
    private var showsTime: Bool { components.contains(.hourAndMinute) }
    private var symbol: String { showsDate && !showsTime ? "calendar" : "clock" }
    private var valueText: String { FormDateValue.text(selection, showsDate: showsDate, showsTime: showsTime) }
    private var rowID: String { identifier ?? label }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 8) {
                Text(label)
                    .font(.system(size: 14, weight: labelWeight))
                    .foregroundStyle(EP.text(.primary, on: .white))
                    .lineLimit(1)
                    .frame(maxWidth: .infinity, alignment: .leading)
                Button {
                    expanded.toggle()
                    if expanded { NotificationCenter.default.post(name: .formRowExpanded, object: rowID) }
                } label: {
                    HStack(spacing: 6) {
                        Text(valueText)
                            .font(.subheadline.weight(.medium))
                            .foregroundStyle(EP.text(.primary, on: .white))
                            .lineLimit(1)
                            .fixedSize(horizontal: true, vertical: false)
                        if !compact {
                            Image(systemName: symbol)
                                .font(.subheadline)
                                .foregroundStyle(Color(ep: EmeraldPearl.placeholder(on: .white)))
                                .accessibilityHidden(true)
                        }
                    }
                    .padding(.horizontal, compact ? 12 : 8)
                    .padding(.vertical, 4)
                    .frame(minHeight: compact ? 32 : 44)
                    .background(compact ? (expanded ? EP.tintMint : Color(hex: 0xEEF1F0)) : EP.white, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
                    .overlay {
                        if !compact {
                            RoundedRectangle(cornerRadius: 8, style: .continuous).strokeBorder(EP.hairline, lineWidth: 1)
                        }
                    }
                }
                .buttonStyle(.plain)
                .accessibilityLabel(label)
                .accessibilityIdentifier(identifier ?? label)
                .accessibilityAddTraits(expanded ? .isSelected : [])
                .onReceive(NotificationCenter.default.publisher(for: .formRowExpanded)) { note in
                    if (note.object as? String) != rowID { expanded = false }
                }
            }
            .frame(minHeight: 48)
            .padding(.horizontal, inCard ? 13 : 0)
            if expanded {
                if inCard {
                    Rectangle().fill(EP.hairline).frame(height: EmeraldPearl.Geometry.hairline)
                        .accessibilityHidden(true)
                }
                picker
                    .accessibilityIdentifier((identifier ?? label) + ".picker")
            }
        }
    }

    @ViewBuilder private var picker: some View {
        if showsDate {
            if smallCalendar {
                MonthGrid(selection: $selection, lowerBound: lowerBound, identifier: rowID)
            } else {
                datePicker.datePickerStyle(.graphical)
            }
        }
        if showsTime {
            if customWheel {
                TimeWheel(selection: $selection, lowerBound: lowerBound, upperBound: upperBound, rowID: rowID)
            } else if compact {
                compactTimeWheel
            } else {
                timePicker.datePickerStyle(.wheel).labelsHidden()
            }
        }
    }

    private struct WheelTime { var hour: Int; var minute: Int; var period: Int }
    @State private var wheel = WheelTime(hour: 9, minute: 0, period: 0)
    @Environment(\.timeZone) private var timeZone

    private var wheelCalendar: Calendar {
        var calendar = Calendar.current
        calendar.timeZone = timeZone
        return calendar
    }

    private func readWheel(_ date: Date) -> WheelTime {
        let parts = wheelCalendar.dateComponents([.hour, .minute], from: date)
        let hour24 = parts.hour ?? 9
        var hour12 = hour24 % 12
        if hour12 == 0 { hour12 = 12 }
        return WheelTime(hour: hour12, minute: min(((parts.minute ?? 0) + 7) / 15, 3) * 15, period: hour24 < 12 ? 0 : 1)
    }

    private func writeWheel(_ value: WheelTime) {
        var parts = wheelCalendar.dateComponents([.year, .month, .day], from: selection)
        parts.hour = (value.hour % 12) + value.period * 12
        parts.minute = value.minute
        parts.second = 0
        guard let date = wheelCalendar.date(from: parts) else { return }
        if let lowerBound, date < lowerBound { selection = lowerBound; wheel = readWheel(lowerBound); return }
        if let upperBound, date > upperBound { selection = upperBound; wheel = readWheel(upperBound); return }
        selection = date
    }

    private var wheelHour: Binding<Int> {
        Binding(get: { wheel.hour }, set: { wheel.hour = $0; writeWheel(wheel) })
    }

    private var wheelMinute: Binding<Int> {
        Binding(get: { wheel.minute }, set: { wheel.minute = $0; writeWheel(wheel) })
    }

    private var wheelPeriod: Binding<Int> {
        Binding(get: { wheel.period }, set: { wheel.period = $0; writeWheel(wheel) })
    }

    private var compactTimeWheel: some View {
        HStack(spacing: 0) {
            Picker("Hour", selection: wheelHour) {
                ForEach(1...12, id: \.self) { hour in Text("\(hour)").tag(hour) }
            }
            .pickerStyle(.wheel)
            .frame(maxWidth: .infinity)
            .accessibilityIdentifier(rowID + ".hour")
            Picker("Minute", selection: wheelMinute) {
                ForEach([0, 15, 30, 45], id: \.self) { minute in Text(String(format: "%02d", minute)).tag(minute) }
            }
            .pickerStyle(.wheel)
            .frame(maxWidth: .infinity)
            .accessibilityIdentifier(rowID + ".minute")
            Picker("Period", selection: wheelPeriod) {
                Text("AM").tag(0)
                Text("PM").tag(1)
            }
            .pickerStyle(.wheel)
            .frame(maxWidth: .infinity)
            .accessibilityIdentifier(rowID + ".period")
        }
        .frame(height: 132)
        .accessibilityIdentifier(rowID + ".wheel")
        .onAppear { wheel = readWheel(selection) }
    }

    @ViewBuilder private var datePicker: some View {
        if let lowerBound {
            if let upperBound {
                DatePicker("", selection: $selection, in: lowerBound...upperBound, displayedComponents: [.date])
            } else {
                DatePicker("", selection: $selection, in: lowerBound..., displayedComponents: [.date])
            }
        } else if let upperBound {
            DatePicker("", selection: $selection, in: ...upperBound, displayedComponents: [.date])
        } else {
            DatePicker("", selection: $selection, displayedComponents: [.date])
        }
    }

    @ViewBuilder private var timePicker: some View {
        if let lowerBound {
            if let upperBound {
                DatePicker("", selection: $selection, in: lowerBound...upperBound, displayedComponents: [.hourAndMinute])
            } else {
                DatePicker("", selection: $selection, in: lowerBound..., displayedComponents: [.hourAndMinute])
            }
        } else if let upperBound {
            DatePicker("", selection: $selection, in: ...upperBound, displayedComponents: [.hourAndMinute])
        } else {
            DatePicker("", selection: $selection, displayedComponents: [.hourAndMinute])
        }
    }

    private struct MonthGrid: View {
        @Binding var selection: Date
        var lowerBound: Date? = nil
        var identifier: String
        @State private var visibleMonth: Date

        init(selection: Binding<Date>, lowerBound: Date? = nil, identifier: String) {
            _selection = selection
            self.lowerBound = lowerBound
            self.identifier = identifier
            let calendar = Calendar.current
            let comps = calendar.dateComponents([.year, .month], from: selection.wrappedValue)
            _visibleMonth = State(initialValue: calendar.date(from: comps) ?? selection.wrappedValue)
        }

        private static let initials = ["S", "M", "T", "W", "T", "F", "S"]
        private static var monthFormatter: DateFormatter {
            let formatter = DateFormatter()
            formatter.calendar = Calendar(identifier: .gregorian)
            formatter.locale = Locale.current
            formatter.dateFormat = "MMMM yyyy"
            return formatter
        }

        private var weeks: [[Date?]] {
            let calendar = Calendar.current
            guard let start = calendar.date(from: calendar.dateComponents([.year, .month], from: visibleMonth)),
                  let range = calendar.range(of: .day, in: .month, for: start) else { return [] }
            let leading = calendar.component(.weekday, from: start) - 1
            var cells: [Date?] = Array(repeating: nil, count: leading)
            for day in range { cells.append(calendar.date(byAdding: .day, value: day - 1, to: start)) }
            while cells.count % 7 != 0 { cells.append(nil) }
            return stride(from: 0, to: cells.count, by: 7).map { Array(cells[$0..<min($0 + 7, cells.count)]) }
        }

        private func pick(_ day: Date) {
            let calendar = Calendar.current
            var comps = calendar.dateComponents([.year, .month, .day], from: day)
            let time = calendar.dateComponents([.hour, .minute, .second], from: selection)
            comps.hour = time.hour
            comps.minute = time.minute
            comps.second = time.second
            if let at = calendar.date(from: comps) { selection = at }
        }

        private func disabled(_ day: Date) -> Bool {
            guard let lowerBound else { return false }
            let calendar = Calendar.current
            let edge = calendar.startOfDay(for: lowerBound)
            return calendar.startOfDay(for: day) < edge
        }

        var body: some View {
            VStack(spacing: 0) {
                HStack(spacing: 0) {
                    Text(Self.monthFormatter.string(from: visibleMonth))
                        .font(.system(size: 16, weight: .semibold))
                        .foregroundStyle(EP.text(.primary, on: .white))
                        .frame(maxWidth: .infinity, alignment: .leading)
                    Button {
                        if let prev = Calendar.current.date(byAdding: .month, value: -1, to: visibleMonth) { visibleMonth = prev }
                    } label: {
                        Image(systemName: "chevron.left")
                            .font(.system(size: 13, weight: .semibold))
                            .foregroundStyle(EP.text(.primary, on: .white))
                            .frame(width: 44, height: 44)
                            .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Previous month")
                    .accessibilityIdentifier(identifier + ".prevMonth")
                    Button {
                        if let next = Calendar.current.date(byAdding: .month, value: 1, to: visibleMonth) { visibleMonth = next }
                    } label: {
                        Image(systemName: "chevron.right")
                            .font(.system(size: 13, weight: .semibold))
                            .foregroundStyle(EP.text(.primary, on: .white))
                            .frame(width: 44, height: 44)
                            .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Next month")
                    .accessibilityIdentifier(identifier + ".nextMonth")
                }
                .padding(.horizontal, 13)
                .padding(.top, 22)
                HStack(spacing: 0) {
                    ForEach(Self.initials, id: \.self) { mark in
                        Text(mark)
                            .font(.system(size: 12, weight: .semibold))
                            .foregroundStyle(EP.text(.primary, on: .white))
                            .frame(maxWidth: .infinity, minHeight: 30)
                    }
                }
                .padding(.horizontal, 0)
                ForEach(0..<weeks.count, id: \.self) { row in
                    HStack(spacing: 0) {
                        ForEach(0..<7, id: \.self) { col in
                            if let day = weeks[row][col] {
                                let selected = Calendar.current.isDate(day, inSameDayAs: selection)
                                Button { pick(day) } label: {
                                    Text("\(Calendar.current.component(.day, from: day))")
                                        .font(.system(size: 16, weight: selected ? .semibold : .regular))
                                        .foregroundStyle(selected ? Color.white : EP.text(.primary, on: .white))
                                        .frame(maxWidth: .infinity, minHeight: 42)
                                        .background {
                                            if selected { Circle().fill(EP.green).frame(width: 36, height: 36) }
                                        }
                                        .contentShape(Rectangle())
                                }
                                .buttonStyle(.plain)
                                .disabled(disabled(day))
                                .opacity(disabled(day) ? 0.35 : 1)
                                .accessibilityLabel(Self.monthFormatter.string(from: day))
                                .accessibilityAddTraits(selected ? .isSelected : [])
                            } else {
                                Color.clear.frame(maxWidth: .infinity, minHeight: 42)
                            }
                        }
                    }
                }
                Color.clear.frame(height: 28)
            }
            .accessibilityIdentifier(identifier + ".calendar")
        }
    }

    private struct WheelColumn: View {
        static let rowHeight: CGFloat = 37
        static let height: CGFloat = 203
        let values: [String]
        @Binding var index: Int
        var label: String
        @State private var centered: Int?
        @State private var settled = false

        init(values: [String], index: Binding<Int>, label: String) {
            self.values = values
            self._index = index
            self.label = label
            self._centered = State(initialValue: index.wrappedValue)
        }

        private func wheelCell(_ i: Int) -> some View {
            let active = i == index
            let weight: Font.Weight = active ? .medium : .regular
            return Text(values[i])
                .font(.system(size: 18, weight: weight))
                .foregroundStyle(EP.text(.primary, on: .white))
                .frame(maxWidth: .infinity, minHeight: Self.rowHeight)
                .contentShape(Rectangle())
                .onTapGesture { index = i }
        }

        var body: some View {
            ScrollView(.vertical, showsIndicators: false) {
                VStack(spacing: 0) {
                    ForEach(values.indices, id: \.self) { i in
                        wheelCell(i)
                    }
                }
                .scrollTargetLayout()
            }
            .contentMargins(.vertical, (Self.height - Self.rowHeight) / 2, for: .scrollContent)
            .scrollTargetBehavior(.viewAligned)
            .scrollPosition(id: $centered, anchor: .center)
            .defaultScrollAnchor(.center)
            .onAppear {
                Task {
                    try? await Task.sleep(nanoseconds: 350_000_000)
                    if !Task.isCancelled { settled = true }
                }
            }
            .frame(width: 84, height: Self.height)
            .onChange(of: centered) { _, value in if settled, let value, value != index { index = value } }
            .onChange(of: index) { _, value in if value != centered { centered = value } }
            .accessibilityElement(children: .combine)
            .accessibilityLabel(label)
            .accessibilityValue(values[max(0, min(index, values.count - 1))])
            .accessibilityAdjustableAction { direction in
                switch direction {
                case .increment: index = min(index + 1, values.count - 1)
                case .decrement: index = max(index - 1, 0)
                @unknown default: break
                }
            }
            .accessibilityIdentifier(label)
        }
    }

    private struct TimeWheel: View {
        @Binding var selection: Date
        var lowerBound: Date? = nil
        var upperBound: Date? = nil
        var rowID: String
        @Environment(\.timeZone) private var timeZone
        @State private var wheel: WheelTime

        init(selection: Binding<Date>, lowerBound: Date? = nil, upperBound: Date? = nil, rowID: String) {
            self._selection = selection
            self.lowerBound = lowerBound
            self.upperBound = upperBound
            self.rowID = rowID
            self._wheel = State(initialValue: Self.initialWheel(for: selection.wrappedValue))
        }

        private static func initialWheel(for date: Date) -> WheelTime {
            let parts = Calendar.current.dateComponents([.hour, .minute], from: date)
            let hour24 = parts.hour ?? 9
            var hour12 = hour24 % 12
            if hour12 == 0 { hour12 = 12 }
            return WheelTime(hour: hour12, minute: min(((parts.minute ?? 0) + 7) / 15, 3) * 15, period: hour24 < 12 ? 0 : 1)
        }

        private var calendar: Calendar {
            var calendar = Calendar.current
            calendar.timeZone = timeZone
            return calendar
        }

        private func read() -> WheelTime {
            let parts = calendar.dateComponents([.hour, .minute], from: selection)
            let hour24 = parts.hour ?? 9
            var hour12 = hour24 % 12
            if hour12 == 0 { hour12 = 12 }
            return WheelTime(hour: hour12, minute: min(((parts.minute ?? 0) + 7) / 15, 3) * 15, period: hour24 < 12 ? 0 : 1)
        }

        private func write(_ value: WheelTime) {
            var parts = calendar.dateComponents([.year, .month, .day], from: selection)
            parts.hour = (value.hour % 12) + value.period * 12
            parts.minute = value.minute
            parts.second = 0
            guard let date = calendar.date(from: parts) else { return }
            if let lowerBound, date < lowerBound { selection = lowerBound; wheel = read(); return }
            if let upperBound, date > upperBound { selection = upperBound; wheel = read(); return }
            selection = date
        }

        var body: some View {
            ZStack {
                RoundedRectangle(cornerRadius: 8, style: .continuous)
                    .fill(Color(hex: 0xEEF1F0))
                    .frame(height: 35)
                    .padding(.horizontal, 22)
                HStack(spacing: 1) {
                    WheelColumn(values: (1...12).map { "\($0)" }, index: Binding(get: { wheel.hour - 1 }, set: { wheel.hour = $0 + 1; write(wheel) }), label: rowID + ".hour")
                    WheelColumn(values: [0, 15, 30, 45].map { String(format: "%02d", $0) }, index: Binding(get: { wheel.minute / 15 }, set: { wheel.minute = $0 * 15; write(wheel) }), label: rowID + ".minute")
                    WheelColumn(values: ["AM", "PM"], index: Binding(get: { wheel.period }, set: { wheel.period = $0; write(wheel) }), label: rowID + ".period")
                    Spacer(minLength: 0)
                }
                .padding(.leading, 23)
            }
            .frame(height: WheelColumn.height)
            .accessibilityIdentifier(rowID + ".wheel")
            .onAppear { wheel = read() }
        }
    }
}
