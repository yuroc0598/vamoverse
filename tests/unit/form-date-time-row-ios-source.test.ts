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

  it('renders the lesson month grid and unified time wheel behind opt-in flags (frames 157/158)', () => {
    const rows = read('FormDateTimeRow.swift')
    expect(rows).toContain('var inCard = false')
    expect(rows).toContain('var smallCalendar = false')
    expect(rows).toContain('var customWheel = false')
    expect(rows).toContain('private struct MonthGrid: View')
    expect(rows).toContain('Circle().fill(EP.green).frame(width: 36, height: 36)')
    expect(rows).toContain('private struct TimeWheel: View')
    expect(rows).toContain('RoundedRectangle(cornerRadius: 8, style: .continuous)')
    expect(rows).toContain('.fill(Color(hex: 0xEEF1F0))')
    expect(rows).toContain('WheelColumn(values: (1...12)')
    expect(rows).toContain('WheelColumn(values: [0, 15, 30, 45]')
    expect(rows).toContain('label: rowID + ".hour"')
    expect(rows).toContain('label: rowID + ".minute"')
    expect(rows).toContain('label: rowID + ".period"')
  })

  it('opens the time wheel on the bound value with a centered anchor and a settled writeback guard (fix-#10 158 readback loop)', () => {
    const rows = read('FormDateTimeRow.swift')
    expect(rows).toContain('self._wheel = State(initialValue: Self.initialWheel(for: selection.wrappedValue))')
    expect(rows).toContain('self._centered = State(initialValue: index.wrappedValue)')
    expect(rows).toContain('.scrollPosition(id: $centered, anchor: .center)')
    expect(rows).toContain('.contentMargins(.vertical, (Self.height - Self.rowHeight) / 2, for: .scrollContent)')
    expect(rows).not.toContain('Color.clear.frame(height: (Self.height - Self.rowHeight) / 2)')
    expect(rows).toContain('.defaultScrollAnchor(.center)')
    expect(rows).toContain('@State private var settled = false')
    expect(rows).toContain('try? await Task.sleep(nanoseconds: 350_000_000)')
    expect(rows).toContain('if !Task.isCancelled { settled = true }')
    expect(rows).toContain('if settled, let value, value != index { index = value }')
    expect(rows).not.toContain('.onChange(of: centered) { _, value in if let value')
    expect(rows).toContain('init(selection: Binding<Date>, lowerBound: Date? = nil, upperBound: Date? = nil, rowID: String)')
    expect(rows).not.toContain('.onAppear { centered = index }')
    expect(rows).toContain('ForEach([0, 15, 30, 45], id: \\.self)')
    expect(rows.match(/minute: min\(\(\(parts\.minute \?\? 0\) \+ 7\) \/ 15, 3\) \* 15/g)).toHaveLength(3)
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
