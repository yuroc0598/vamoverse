import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const read = (name: string) => readFileSync(`ios-native/Vamoverse/${name}`, 'utf8')
const readKit = (name: string) => readFileSync(`ios-native/VamoKit/Sources/VamoKit/${name}`, 'utf8')
const readKitTest = (name: string) => readFileSync(`ios-native/VamoKit/Tests/VamoKitTests/${name}`, 'utf8')
const row = read('FormDateTimeRow.swift')
const components = read('Components.swift')

describe('6.3 iOS-style date/time rows (compact pill + inline picker)', () => {
  it('builds one reusable row: label left, compact pill right, inline graphical/wheel picker', () => {
    expect(row).toContain('struct FormDateTimeRow: View {')
    expect(row).toContain('Text(label)')
    expect(row).toContain('expanded.toggle()')
    expect(row).toContain('if expanded {')
    expect(row).toContain('.datePickerStyle(.graphical)')
    expect(row).toContain('.datePickerStyle(.wheel)')
    expect(row).toContain('FormDateValue.text(selection')
    expect(row).not.toContain('.sheet(isPresented')
    expect(row).not.toContain('formDate.done')
  })

  it('sizes the row and pill from the mock time-field rules (48pt row, 44pt pill, 8pt radius, hairline)', () => {
    expect(row).toContain('.frame(minHeight: 48)')
    expect(row).toContain('.frame(minHeight: compact ? 32 : 44)')
    expect(row).toContain('RoundedRectangle(cornerRadius: 8, style: .continuous)')
    expect(row).toContain('.strokeBorder(EP.hairline')
  })

  it('renders the quiet-hours compact pill gray with no icon (frame 172)', () => {
    expect(row).toContain('var compact = false')
    expect(row).toContain('if !compact {')
    expect(row).toContain('.background(compact ? (expanded ? EP.tintMint : Color(hex: 0xEEF1F0)) : EP.white')
    expect(row).toContain('.padding(.horizontal, compact ? 12 : 8)')
  })

  it('collapses the other pill when one opens (6.3 single-open rule)', () => {
    expect(row).toContain('static let formRowExpanded = Notification.Name("VamoFormRowExpanded")')
    expect(row).toContain('private var rowID: String { identifier ?? label }')
    expect(row).toContain('if expanded { NotificationCenter.default.post(name: .formRowExpanded, object: rowID) }')
    expect(row).toContain('.onReceive(NotificationCenter.default.publisher(for: .formRowExpanded))')
  })

  it('supports every range shape used by the forms (closed, lower-only, upper-only, unbounded)', () => {
    expect(row).toContain('in: lowerBound...upperBound, displayedComponents: [.date]')
    expect(row).toContain('in: lowerBound..., displayedComponents: [.date]')
    expect(row).toContain('in: ...upperBound, displayedComponents: [.date]')
    expect(row).toContain('in: lowerBound...upperBound, displayedComponents: [.hourAndMinute]')
    expect(row).toContain('in: lowerBound..., displayedComponents: [.hourAndMinute]')
    expect(row).toContain('in: ...upperBound, displayedComponents: [.hourAndMinute]')
  })

  it('renders both pickers for combined date+time values (deadline)', () => {
    expect(row).toContain('if showsDate {')
    expect(row).toContain('if showsTime {')
    expect(row).toContain('components.contains(.date)')
    expect(row).toContain('components.contains(.hourAndMinute)')
    expect(read('DrawScreen.swift')).toContain('components: [.date, .hourAndMinute]')
  })

  it('keeps the pill identifier contract: identifier on the button, .picker on the expanded picker', () => {
    expect(row).toContain('.accessibilityIdentifier(identifier ?? label)')
    expect(row).toContain('.accessibilityIdentifier((identifier ?? label) + ".picker")')
    expect(row).toContain('.accessibilityAddTraits(expanded ? .isSelected : [])')
  })

  it('re-implements FormBoxedDate by delegating with an unchanged init signature', () => {
    expect(components).toContain('struct FormBoxedDate: View {')
    expect(components).toContain('var components: DatePickerComponents = [.date]')
    expect(components).toContain('var lowerBound: Date? = nil')
    expect(components).toContain('var labelWeight: Font.Weight = .semibold')
    expect(components).toContain('FormDateTimeRow(label: label, selection: $selection, components: components, lowerBound: lowerBound, identifier: identifier, labelWeight: labelWeight, compact: compact, inCard: inCard, smallCalendar: smallCalendar, customWheel: customWheel)')
    const start = components.indexOf('struct FormBoxedDate: View {')
    const structBody = components.slice(start, components.indexOf('\nstruct ', start + 1))
    expect(structBody).not.toContain('.sheet(')
    expect(structBody).not.toContain('formDate.done')
    expect(structBody).not.toContain('DatePicker(')
  })

  it('draws a single down chevron on the boxed picker menu label (frame 07)', () => {
    expect(components).toContain('Image(systemName: "chevron.down")')
  })

  it('formats pill values in VamoKit with the same strings the boxed rows always showed', () => {
    const formatter = readKit('FormDateValue.swift')
    expect(formatter).toContain('public enum FormDateValue {')
    expect(formatter).toContain('formatter.dateFormat = "E, MMM d"')
    expect(formatter).toContain('formatter.dateFormat = "h:mm a"')
    expect(formatter).toContain('parts.joined(separator: " ")')
    const kitTests = readKitTest('FormDateValueTests.swift')
    expect(kitTests).toContain('dateOnlyRendersWeekdayMonthDay')
    expect(kitTests).toContain('timeOnlyRendersTwelveHourClock')
    expect(kitTests).toContain('dateAndTimeJoinWithASpace')
    expect(kitTests).toContain('midnightIsTwelveAMAndNoonIsTwelvePM')
  })

  it('converts the profile birth-date row, keeping the birth-date binding and the upper bound', () => {
    const family = read('FamilyScreen.swift')
    expect(family).toContain('FormDateTimeRow(label: "Birth date", selection: $birthDate, upperBound: .now)')
    expect(family).not.toContain('DatePicker("Birth date", selection: $birthDate, in: ...Date.now')
    expect(family).toContain('FormBoxedDate(label: "Birth date", selection: $birthDate, identifier: "family.birthDate")')
  })

  it('converts the onboarding birth-date row, keeping the kid binding and identifier', () => {
    const onboarding = read('OnboardingScreen.swift')
    expect(onboarding).toContain('FormDateTimeRow(label: copy("kidBirth", "Birth date"), selection: Binding { date } set: { kid.wrappedValue.birthDate = $0 }, upperBound: .now)')
    expect(onboarding).toContain('.accessibilityIdentifier("setup.kid.\\(index).birth")')
    expect(onboarding).not.toContain('DatePicker(copy("kidBirth"')
  })

  it('converts the manage-session date and time rows, keeping the manage.time identifier', () => {
    const manage = read('ManageSessionScreen.swift')
    expect(manage).toContain('FormDateTimeRow(label: "Date", selection: $start)')
    expect(manage).toContain('FormDateTimeRow(label: "Time", selection: $start, components: [.hourAndMinute]).accessibilityIdentifier("manage.time")')
    expect(manage).not.toContain('DatePicker(')
  })

  it('converts the offering date rows, keeping the repeat-mode labels', () => {
    const offering = read('OfferingScreens.swift')
    expect(offering).toContain('FormDateTimeRow(label: form.repeatMode == "once" ? "Date" : "Starting", selection: $form.startDate)')
    expect(offering).toContain('FormDateTimeRow(label: form.repeatMode == "slots" ? "First slot starts" : "Start time", selection: $form.startTime, components: [.hourAndMinute])')
    expect(offering).toContain('FormDateTimeRow(label: "Ends on", selection: $form.endDate)')
    expect(offering).not.toContain('DatePicker(')
  })

  it('converts the certification expiry, the availability until-date, and the draw start', () => {
    const certs = read('CertificationViews.swift')
    expect(certs).toContain('FormDateTimeRow(label: "Expires (optional)", selection: $draft.expiresOn)')
    expect(certs).not.toContain('DatePicker(')
    const block = read('CalendarAvailabilitySheet.swift')
    expect(block).toContain('FormDateTimeRow(label: BlockCopy.untilLabel, selection: untilDate, lowerBound: untilRange.lowerBound)')
    expect(block).toContain('.accessibilityIdentifier("calendar.block.until")')
    expect(block).not.toContain('DatePicker(BlockCopy.untilLabel')
    const draw = read('DrawScreen.swift')
    expect(draw).toContain('FormDateTimeRow(label: "Starts", selection: $when, components: [.date, .hourAndMinute])')
    expect(draw).not.toContain('DatePicker("Starts"')
  })

  it('leaves the other FormBoxedDate call sites untouched so existing pins keep aiming', () => {
    expect(read('SingleLessonScreen.swift')).toContain('FormBoxedDate(label: "Date", selection: $day, identifier: "lessonForm.day", labelWeight: .regular, compact: true, inCard: true, smallCalendar: true)')
    expect(read('EventForm.swift')).toContain('FormBoxedDate(label: "First day"')
  })

  it('renders the lesson month grid and the native wheel behind opt-in flags (frames 157/158, fix-#13 native swap)', () => {
    const rows = read('FormDateTimeRow.swift')
    expect(rows).toContain('var inCard = false')
    expect(rows).toContain('var smallCalendar = false')
    expect(rows).toContain('var customWheel = false')
    expect(rows).toContain('private struct MonthGrid: View')
    expect(rows).toContain('Circle().fill(EP.green).frame(width: 36, height: 36)')
    expect(rows).toContain('if customWheel || compact {')
    expect(rows).toContain('compactTimeWheel')
    expect(rows).toContain('Picker("Hour", selection: wheelHour)')
    expect(rows).toContain('Picker("Minute", selection: wheelMinute)')
    expect(rows).toContain('Picker("Period", selection: wheelPeriod)')
    expect(rows).toContain('.pickerStyle(.wheel)')
    expect(rows).toContain('ForEach(1...12, id: \\.self)')
    expect(rows).toContain('Text("AM").tag(0)')
    expect(rows).toContain('Text("PM").tag(1)')
    expect(rows).toContain('.accessibilityIdentifier(rowID + ".wheel")')
    expect(rows).not.toContain('private struct TimeWheel: View')
    expect(rows).not.toContain('private struct WheelColumn: View')
    expect(rows).not.toContain('scrollPosition')
  })

  it('binds the native wheel directly to the selection, one source of truth (fix-#13 158 native swap)', () => {
    const rows = read('FormDateTimeRow.swift')
    expect(rows).toContain('Binding(get: { readWheel(selection).hour }, set: { var w = readWheel(selection); w.hour = $0; writeWheel(w) })')
    expect(rows).toContain('Binding(get: { readWheel(selection).minute }, set: { var w = readWheel(selection); w.minute = $0; writeWheel(w) })')
    expect(rows).toContain('Binding(get: { readWheel(selection).period }, set: { var w = readWheel(selection); w.period = $0; writeWheel(w) })')
    expect(rows).not.toContain('@State private var wheel')
    expect(rows).not.toContain('wheel = readWheel(selection)')
    expect(rows).toContain('ForEach([0, 15, 30, 45], id: \\.self)')
    expect(rows.match(/minute: min\(\(\(parts\.minute \?\? 0\) \+ 7\) \/ 15, 3\) \* 15/g)).toHaveLength(1)
    expect(rows).not.toContain('private struct TimeWheel: View')
    expect(rows).not.toContain('private struct WheelColumn: View')
    expect(rows).not.toContain('scrollPosition')
    expect(rows).not.toContain('scrollTarget')
    expect(rows).not.toContain('contentMargins')
  })

  it('leaves the find time sheet on its pinned deferred-commit pattern', () => {
    const find = read('FindFilterSheets.swift')
    expect(find).toContain('timeBoxRow(title: "From"')
    expect(find).toContain('"find.times.done"')
  })

  it('pins the F9 content-height sheets and 46pt apply fills', () => {
    const find = read('FindFilterSheets.swift')
    expect(find).toContain('case .dates: 542')
    expect(find).toContain('case .times: 417')
    expect(find).toContain('case .price: 313')
    expect(find).toContain('FindSheetFrame(title: "Price", height: 313)')
    expect(find).not.toContain('.stroke(EP.sage')
    expect(find.match(/EPButtonStyle\(role: \.primary, minHeight: 46\)/g)).toHaveLength(3)
    expect(find).not.toContain('.frame(minHeight: 49)')
    expect(find).toContain('.epSheetPresentation(height: 320)')
    expect(find).not.toContain('presentationDetents(')
  })

  it('applies the detent at the sheet call site, not inside the frame', () => {
    const screen = read('FindScreen.swift')
    expect(screen).toContain('.epSheetPresentation(height: kind.sheetHeight)')
  })

  it('forwards the line range from FormField to the multiline text view (frame 07 description height)', () => {
    expect(components).toContain('var lines: ClosedRange<Int> = 3...8')
    expect(components).toContain('MultilineField(label: label, placeholder: prompt, text: $text, lines: lines, identifier: identifier)')
  })
})
