import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const screen = readFileSync('ios-native/Vamoverse/SingleLessonScreen.swift', 'utf8')
const lengthRow = readFileSync('ios-native/Vamoverse/FormLengthRow.swift', 'utf8')
const rows = readFileSync('ios-native/Vamoverse/FormDateTimeRow.swift', 'utf8')
const pearl = readFileSync('ios-native/Vamoverse/EmeraldPearl.swift', 'utf8')

describe('05/105 single-lesson screen (#28)', () => {
  it('renders every locked field with stable identifiers', () => {
    for (const token of [
      'EPPageScreen(title: nil, header:',
      'EPPageHeader(title: "New lesson", back: { dismiss() }, bandHeight: 60, backSize: 41, backLeading: 11, titleSize: 20, titleWeight: .semibold, gap: 12)',
      '.toolbar(.hidden, for: .navigationBar)',
      'EPSegmented(selection: $kind, options: initialKind == "hitting" || kind == "hitting" ? [("private", "Private"), ("group", "Group"), ("hitting", "Hitting")]',
      ': [("private", "Private"), ("group", "Group")], label: "Type", identifier: "lessonForm.kind", buttonHeight: 44)',
      'PlayerPickerField(title: "For", placeholder: "Search a player",',
      'if isGroup {',
      'PlayerPickerField(title: "For", placeholder: "Search players",',
      'FormBoxedDate(label: "Date", selection: $day, identifier: "lessonForm.day", labelWeight: .regular, compact: true, inCard: true, smallCalendar: true, timeZone: TimeZone(identifier: timezone) ?? .current)',
      'FormBoxedDate(label: "Starts", selection: $starts, components: .hourAndMinute, identifier: "lessonForm.starts", labelWeight: .regular, compact: true, inCard: true, customWheel: true, timeZone: TimeZone(identifier: timezone) ?? .current)',
      'FormLengthRow(selection: $length, identifier: "lessonForm.length", labelWeight: .regular, inCard: true)',
      'Toggle("Repeat weekly", isOn: $repeatWeekly)',
      '.toggleStyle(EPToggleStyle())',
      'isGroup ? "Price per player" : "Price"',
      'LessonPickerRow(label: "Level", selection: $levelSystem, identifier: "lessonForm.level", labelWeight: .regular',
      'AgeRangeSlider(lo: $ageLo, hi: $ageHi)',
      'FormField("Players", text: $players',
      'CourtPicker(courtId: $courtId, place: $locationName',
      '.accessibilityIdentifier("lessonForm.submit")',
      'Text(saving ? "Publishing…" : "Publish")',
    ]) expect(screen).toContain(token)
  })

  it('sizes the Type segmented control to the 43pt mock via taller buttons (frame 05)', () => {
    expect(screen).toContain('identifier: "lessonForm.kind", buttonHeight: 44)')
    expect(pearl).toContain('var buttonHeight: CGFloat? = nil')
    expect(pearl).toContain('.buttonStyle(EPSegmentStyle(selected: selection == option.value, buttonHeight: buttonHeight))')
    expect(pearl).toContain('.frame(maxWidth: .infinity, minHeight: buttonHeight ?? EmeraldPearl.Geometry.segmentButtonHeight)')
  })

  it('lays out full-width with 17pt margins, no Form hairlines, on white', () => {
    expect(screen).toContain('ScrollView {')
    expect(screen).toContain('VStack(alignment: .leading, spacing: 16) {')
    expect(screen).toContain('.padding(.horizontal, 17)')
    expect(screen).toContain('.background(EP.white)')
    expect(screen).not.toContain('Form {')
    expect(screen).not.toMatch(/^\s*Section \{$/m)
  })

  it('clears every local error flag through one clearErrors on every change', () => {
    expect(screen).toContain('private func clearErrors()')
    expect(screen).toContain('pastStart = false')
    expect(screen).toContain('inviteNameMissing = false')
    for (const st of ['day', 'starts', 'length', 'repeatWeekly', 'price', 'playerId', 'invitePhone', 'inviteName', 'groupPlayers', 'players', 'courtId', 'locationName', 'levelSystem', 'ageLo', 'ageHi']) {
      expect(screen).toContain(`.onChange(of: ${st}) { clearErrors() }`)
    }
    expect(screen).toContain('.onChange(of: kind) { clearErrors(); refillPrice() }')
  })

  it('clears the publish banner from the form-owned state every picker writes to', () => {
    expect(screen).toContain('FormBoxedDate(label: "Date", selection: $day')
    expect(screen).toContain('FormBoxedDate(label: "Starts", selection: $starts')
    expect(rows).toContain('selection = date')
    expect(screen).toContain('selection: $kind')
    expect(screen).toContain('text: $price')
    expect(screen).toContain('text: $players')
    expect(screen).toContain('playerId = pick.playerId ?? ""')
    const rootAt = screen.indexOf('.background(EP.white)')
    expect(screen.indexOf('.onChange(of: day)', rootAt)).toBeGreaterThan(rootAt)
  })

  it('creates a one-time offering and opens the session', () => {
    expect(screen).toContain('try await session.api.run(.createOffering, input)')
    expect(screen).toContain('slotsPerDay: 1')
    expect(screen).toContain('input.forPlayerId = !isGroup && !playerId.isEmpty ? playerId : nil')
    expect(screen).toContain('.onChange(of: day) { clearErrors() }')
    expect(screen).toContain('.onChange(of: starts) { clearErrors() }')
    expect(screen).toContain('.onChange(of: length) { clearErrors() }')
    expect(screen).toContain('.onChange(of: kind) { clearErrors(); refillPrice() }')
    expect(screen).toContain('.onChange(of: price) { clearErrors() }')
    expect(screen).toContain('.onChange(of: playerId) { clearErrors() }')
    expect(screen).toContain('.onChange(of: invitePhone) { clearErrors() }')
    expect(screen).toContain('.onChange(of: inviteName) { clearErrors() }')
    expect(screen).toContain('.onChange(of: groupPlayers) { clearErrors() }')
    expect(screen).toContain('publishError = error.plainMessage')
    expect(screen).toContain('.accessibilityIdentifier("lessonForm.publishError")')
    expect(screen).toContain("Couldn't add \\(failed.joined(separator: \", \")) to the session.")
    expect(screen).toContain('payHow.methodChoices.filter(\\.allowed).map(\\.value)')
    expect(screen).not.toContain('methods: [], cardTiming: nil')
    expect(screen).toContain('navigator.open(.session(id: sessionId)')
    expect(screen).toContain('start > Business.now()')
    expect(screen).toContain('var initialDate: String? = nil')
    expect(screen).toContain('var initialTime: String? = nil')
    expect(screen).toContain('Zoned.date(initialDate, initialTime, timeZone: timezone)')
    expect(screen).toContain('capacity: isGroup ? (Int(players) ?? 4) : 1')
    expect(screen).toContain('try await session.api.allPages(.listCourts, NoInput())')
    expect(screen).toContain('courtId: courtId.isEmpty ? nil : courtId')
    expect(screen).toContain('CourtPicker(courtId: $courtId, place: $locationName, courts: courts.map(CourtOption.init), scope: "lessonForm.where", labelCaps: false)')
    expect(screen).toContain('locationName: courtId.isEmpty && !locationName.isEmpty ? locationName : nil')
    expect(screen).toContain('FormBoxedDate(label: "Date", selection: $day, identifier: "lessonForm.day", labelWeight: .regular, compact: true, inCard: true, smallCalendar: true, timeZone: TimeZone(identifier: timezone) ?? .current)')
    expect(screen).toContain('FormBoxedDate(label: "Starts", selection: $starts, components: .hourAndMinute, identifier: "lessonForm.starts", labelWeight: .regular, compact: true, inCard: true, customWheel: true, timeZone: TimeZone(identifier: timezone) ?? .current)')
    expect(screen.match(/boxed: true/g)?.length).toBe(3)
    expect(screen).not.toContain('FormField("From"')
    expect(screen).not.toContain('FormField("To"')
  })

  it('defaults repeat off, keeps the decimal price pad and suggests home courts', () => {
    expect(screen).toContain('@State private var repeatWeekly = false')
    expect(screen).toContain('keyboard: .decimalPad, identifier: "lessonForm.price"')
    expect(screen).toContain('Text("UTR").tag("utr")')
    expect(screen).toContain('try await session.api.allPages(.listCourts, NoInput())')
    expect(screen).toContain('courts: data.2')
    expect(screen).toContain('courtId: courtId.isEmpty ? nil : courtId')
    expect(screen).toContain('CourtPicker(courtId: $courtId, place: $locationName, courts: courts.map(CourtOption.init), scope: "lessonForm.where", labelCaps: false)')
  })

  it('renders Level as a picker row, not a boxed input', () => {
    const row = readFileSync('ios-native/Vamoverse/LessonPickerRow.swift', 'utf8')
    expect(row).toContain('Menu {')
    expect(row).toContain('Picker(label, selection: $selection)')
    expect(row).toContain('Image(systemName: "chevron.up.chevron.down")')
    expect(row).toContain('Rectangle().fill(EP.hairline)')
    expect(row).not.toContain('RoundedRectangle')
    expect(screen).not.toContain('FormBoxedPicker(label: "Level"')
  })

  it('uses the sentence-case Court label (frame 160)', () => {
    expect(screen).toContain('scope: "lessonForm.where", labelCaps: false)')
  })

  it('renders the Length pill gray closed and mint open at 48 pitch (frames 05/159/160)', () => {
    expect(lengthRow).toContain('.background(expanded ? EP.tintMint : Color(hex: 0xEEF1F0)')
    expect(lengthRow).toContain('.frame(minHeight: 48)')
    expect(lengthRow).toContain('.frame(maxWidth: .infinity, minHeight: 53, alignment: .leading)')
    expect(lengthRow).not.toContain('.frame(minHeight: 52)')
  })

  it('collapses the other pills when Length opens (6.3 single-open rule)', () => {
    expect(lengthRow).toContain('private var rowID: String { identifier ?? "Length" }')
    expect(lengthRow).toContain('if expanded { NotificationCenter.default.post(name: .formRowExpanded, object: rowID) }')
    expect(lengthRow).toContain('.onReceive(NotificationCenter.default.publisher(for: .formRowExpanded))')
  })

  it('renders the Length options with a small selected check, inset hairlines and a 13pt tail (frame 159)', () => {
    expect(lengthRow).toContain('.font(.footnote.weight(.semibold))')
    expect(lengthRow).toContain('.padding(.horizontal, inCard ? 13 : 0)')
    expect(lengthRow).toContain('Color.clear.frame(height: 13)')
    expect(lengthRow).not.toContain('Color.clear.frame(height: 55)')
    expect(lengthRow).not.toContain('.current")')
  })

  it('defaults Day from the viewed day and Starts from the app clock, grouped in one card (frames 05/157)', () => {
    expect(screen).toContain('@State private var day = Business.now()')
    expect(screen).toContain('@State private var starts = Business.now()')
    expect(screen).toContain('navigator.coachNav?.today')
    expect(screen).toContain('Zoned.date(today, "12:00", timeZone: timezone)')
    expect(screen).toContain('.background(EP.white, in: RoundedRectangle(cornerRadius: EmeraldPearl.Geometry.cardRadius')
    expect(rows).toContain('MonthGrid')
    expect(rows).toContain('compactTimeWheel')
    expect(rows).toContain('identifier + ".calendar"')
    expect(rows).toContain('rowID + ".wheel"')
  })

  it('renders Repeat weekly as a plain labeled Toggle on the fixed style (frame 160)', () => {
    expect(screen).toContain('Toggle("Repeat weekly", isOn: $repeatWeekly)')
    expect(screen).toContain('.toggleStyle(EPToggleStyle())')
    expect(screen).not.toContain('labelsHidden')
    expect(screen).not.toContain('Text("Repeat weekly")')
    expect(pearl).toContain('var showLabel = true')
  })

  it('publishes groups with chips only: no forPhone create, phone chips via one nameless invites.text send, no name field', () => {
    expect(screen).toContain('if !isGroup, !invitePhone.isEmpty {')
    expect(screen.match(/input\.forPhone/g)?.length).toBe(1)
    expect(screen.match(/input\.forName/g)?.length).toBe(1)
    expect(screen).toContain('PickedPlayer.invite(digits: digits)')
    expect(screen).toContain('if !groupPlayers.contains(where: { $0.key == chip.key }) {')
    expect(screen).toContain('groupPlayers.append(chip)')
    expect(screen).toContain('onRemoveChip: toggleGroup')
    expect(screen).toContain('groupPlayers.filter(\\.isPhoneInvite)')
    expect(screen).toContain('try await session.api.run(.textInvites, TextInvitesInput(people:')
    expect(screen).toContain('TextInvitesInput.Person(name: nil, phone:')
    expect(screen).toContain('toasts.success(sent.message)')
    expect(screen).toContain('.onChange(of: groupPlayers) { clearErrors() }')
  })
})
