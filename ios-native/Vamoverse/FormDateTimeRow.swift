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
    var icon: String? = nil
    var labelWeight: Font.Weight = .semibold
    var compact = false
    var inCard = false
    var smallCalendar = false
    var customWheel = false
    var timeZone: TimeZone? = nil
    var open: Binding<Bool>? = nil
    var showsPicker = true
    @State private var expanded = false

    private var isOpen: Binding<Bool> { open ?? $expanded }

    private var showsDate: Bool { components.contains(.date) }
    private var showsTime: Bool { components.contains(.hourAndMinute) }
    private var symbol: String { showsDate && !showsTime ? "calendar" : "clock" }
    private var valueText: String { FormDateValue.text(selection, showsDate: showsDate, showsTime: showsTime, timeZone: timeZone ?? .current) }
    private var rowID: String { identifier ?? label }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 8) {
                if let icon {
                    Image(systemName: icon)
                        .font(.system(size: 14, weight: labelWeight))
                        .foregroundStyle(EP.green)
                        .accessibilityHidden(true)
                }
                Text(label)
                    .font(.system(size: 14, weight: labelWeight))
                    .foregroundStyle(EP.text(.primary, on: .white))
                    .lineLimit(1)
                    .frame(maxWidth: .infinity, alignment: .leading)
                Button {
                    isOpen.wrappedValue.toggle()
                    if isOpen.wrappedValue { NotificationCenter.default.post(name: .formRowExpanded, object: rowID) }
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
                    .background(compact ? (isOpen.wrappedValue ? EP.tintMint : Color(hex: 0xEEF1F0)) : EP.white, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
                    .overlay {
                        if !compact {
                            RoundedRectangle(cornerRadius: 8, style: .continuous).strokeBorder(EP.hairline, lineWidth: 1)
                        }
                    }
                }
                .buttonStyle(.plain)
                .accessibilityLabel(label)
                .accessibilityIdentifier(identifier ?? label)
                .accessibilityAddTraits(isOpen.wrappedValue ? .isSelected : [])
                .onReceive(NotificationCenter.default.publisher(for: .formRowExpanded)) { note in
                    if (note.object as? String) != rowID { isOpen.wrappedValue = false }
                }
            }
            .frame(minHeight: 48)
            .padding(.horizontal, inCard ? 13 : 0)
            if showsPicker && isOpen.wrappedValue {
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
        FormDatePicker(selection: $selection, components: components, lowerBound: lowerBound, upperBound: upperBound, rowID: rowID, smallCalendar: smallCalendar, customWheel: customWheel, compact: compact, timeZone: timeZone)
    }
}

struct FormDatePicker: View {
    @Binding var selection: Date
    var components: DatePickerComponents = [.date]
    var lowerBound: Date? = nil
    var upperBound: Date? = nil
    var rowID: String
    var smallCalendar = false
    var customWheel = false
    var compact = false
    var timeZone: TimeZone? = nil

    private var showsDate: Bool { components.contains(.date) }
    private var showsTime: Bool { components.contains(.hourAndMinute) }

    var body: some View {
        if showsDate {
            if smallCalendar {
                MonthGrid(selection: $selection, lowerBound: lowerBound, identifier: rowID, timeZone: timeZone)
            } else {
                zoned(datePicker).datePickerStyle(.graphical)
            }
        }
        if showsTime {
            if customWheel || compact {
                compactTimeWheel
            } else {
                zoned(timePicker).datePickerStyle(.wheel).labelsHidden()
            }
        }
    }

    private typealias WheelTime = FormWheelTime
    @Environment(\.timeZone) private var environmentTimeZone
    @Environment(\.calendar) private var environmentCalendar

    private var zonedEnvironmentCalendar: Calendar? {
        guard let timeZone else { return nil }
        var calendar = environmentCalendar
        calendar.timeZone = timeZone
        return calendar
    }

    @ViewBuilder private func zoned<Content: View>(_ content: Content) -> some View {
        if let timeZone, let calendar = zonedEnvironmentCalendar {
            content.environment(\.timeZone, timeZone).environment(\.calendar, calendar)
        } else {
            content
        }
    }

    private var wheelCalendar: Calendar {
        FormMonthGrid.zoned(timeZone: timeZone ?? environmentTimeZone)
    }

    private func readWheel(_ date: Date) -> WheelTime {
        FormWheelClock.read(date, calendar: wheelCalendar)
    }

    private func writeWheel(_ value: WheelTime) {
        guard let date = FormWheelClock.write(value, keepingDayFrom: selection, calendar: wheelCalendar, lowerBound: lowerBound, upperBound: upperBound) else { return }
        selection = date
    }

    private var wheelHour: Binding<Int> {
        Binding(get: { readWheel(selection).hour }, set: { var w = readWheel(selection); w.hour = $0; writeWheel(w) })
    }

    private var wheelMinute: Binding<Int> {
        Binding(get: { readWheel(selection).minute }, set: { var w = readWheel(selection); w.minute = $0; writeWheel(w) })
    }

    private var wheelPeriod: Binding<Int> {
        Binding(get: { readWheel(selection).period }, set: { var w = readWheel(selection); w.period = $0; writeWheel(w) })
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
        var timeZone: TimeZone? = nil
        @State private var visibleMonth: Date

        init(selection: Binding<Date>, lowerBound: Date? = nil, identifier: String, timeZone: TimeZone? = nil) {
            _selection = selection
            self.lowerBound = lowerBound
            self.identifier = identifier
            self.timeZone = timeZone
            _visibleMonth = State(initialValue: FormMonthGrid.monthStart(selection.wrappedValue, calendar: FormMonthGrid.zoned(timeZone: timeZone)))
        }

        private static let initials = ["S", "M", "T", "W", "T", "F", "S"]

        private var calendar: Calendar { FormMonthGrid.zoned(timeZone: timeZone) }

        private func monthTitle(_ date: Date) -> String {
            FormMonthGrid.monthTitle(date, timeZone: calendar.timeZone)
        }

        private var weeks: [[Date?]] {
            FormMonthGrid.weeks(visibleMonth: visibleMonth, calendar: calendar)
        }

        private func pick(_ day: Date) {
            if let at = FormMonthGrid.pick(day: day, keepingTimeFrom: selection, calendar: calendar) { selection = at }
        }

        private func disabled(_ day: Date) -> Bool {
            FormMonthGrid.isDisabled(day: day, lowerBound: lowerBound, calendar: calendar)
        }

        var body: some View {
            VStack(spacing: 0) {
                HStack(spacing: 0) {
                    Text(monthTitle(visibleMonth))
                        .font(.system(size: 16, weight: .semibold))
                        .foregroundStyle(EP.text(.primary, on: .white))
                        .frame(maxWidth: .infinity, alignment: .leading)
                    Button {
                        visibleMonth = FormMonthGrid.shift(visibleMonth, byMonths: -1, calendar: calendar)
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
                        visibleMonth = FormMonthGrid.shift(visibleMonth, byMonths: 1, calendar: calendar)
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
                                let selected = FormMonthGrid.isSelected(day: day, selection: selection, calendar: calendar)
                                Button { pick(day) } label: {
                                    Text("\(FormMonthGrid.dayNumber(day, calendar: calendar))")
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
                                .accessibilityLabel(monthTitle(day))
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

}
