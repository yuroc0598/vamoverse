import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const read = (name: string) => readFileSync(`ios-native/Vamoverse/${name}`, 'utf8')
const prefs = read('NotificationPreferenceScreens.swift')
const picker = read('NewGroupScreens.swift')
const mobile = read('ChangeMobileScreens.swift')
const family = read('FamilyScreen.swift')

describe('Native settings-family strict-layout source contract', () => {
  it('draws Notifications and Quiet hours as white cards with rows of 56 and the values below the names', () => {
    expect(prefs).toContain('var minHeight: CGFloat = 56')
    expect(prefs).toContain('WhiteCard(rows: NotificationActivity.allCases.map { row in')
    expect(prefs).toContain('EPRowLabel(title: NotificationPreferenceCopy.remindersTitle, subtitle: preferences.remindersSummary, minHeight: 56) { SvgChevron() }')
    expect(prefs).toContain('EPRowLabel(title: NotificationPreferenceCopy.quietTitle, subtitle: preferences.quietSummary, minHeight: 56) { SvgChevron() }')
    expect(prefs).toContain('WhiteCard(rows: quietRows(preferences), dividerLeading: 16)')
    expect(prefs).not.toContain('.strokeBorder')
  })

  it('shows From and To of Quiet hours as date-time pill rows', () => {
    expect(prefs).toContain('identifier: "quiet.toggle", change:')
    expect(prefs).toContain('.toggleStyle(EPToggleStyle(showLabel: false))')
    expect(prefs).toContain('FormDateTimeRow(label: title, selection: Binding(get: { Self.date(clock) }, set: { store.set(patch(Self.clock($0)), session: session, toasts: toasts) }),')
    expect(prefs).toContain('components: [.hourAndMinute], identifier: identifier, compact: true)')
    expect(prefs).not.toMatch(/DatePicker\(title, selection:/)
  })

  it('wires the shared picker into New group with multi-select toggles', () => {
    expect(picker).toContain('PlayerPicker(students: draft.people.map(PickedPlayer.init(person:)), multi: true,')
    expect(picker).toContain('selected: Set(draft.selected.map { "user:" + $0 })')
    expect(picker).toContain('identifier: "newgroup.picker"')
    expect(picker).toContain('onPick: { pick in if let id = pick.userId { draft.toggle(id) } }')
    expect(picker).toContain('onToggle: { pick in if let id = pick.userId { draft.toggle(id) } }')
    expect(picker).not.toContain('personRow(person)')
    expect(readFileSync('ios-native/VamoKit/Sources/VamoKit/PlayerPickerModel.swift', 'utf8')).toContain('public init(person: AdultGroupPerson)')
  })

  it('never renders the reminder/quiet screens on placeholder defaults: they gate on loaded preferences with a retry', () => {
    expect(prefs).not.toContain('?? .defaults')
    expect(prefs).toContain('if let preferences = store.preferences {')
    expect(prefs).toContain('} else if store.loadFailed {')
    expect(prefs).toContain('"reminders.retry"')
    expect(prefs).toContain('"quiet.retry"')
  })

  it('never autofocuses the change-mobile entry fields, while the verify code field focuses on appear and tap-to-focus still works', () => {
    expect(mobile.match(/focusOnAppear: true/g)).toHaveLength(1)
    expect(mobile).toContain('identifier: "mobile.new", format: formatPhone, isFocused: $numberFocused)')
    expect(mobile).toContain('identifier: "mobile.code", format: ChangeMobileFlow.normalizeCode, isFocused: $codeFocused)')
    expect(mobile).toContain('@State private var numberFocused = false')
    expect(mobile).toContain('@State private var codeFocused = false')
  })

  it('draws the Add-a-child fields as plain label rows with a year list, fixed consent words and red errors', () => {
    const add = family.slice(family.indexOf('private struct AddJuniorSection'), family.indexOf('struct PlayerProfileForm'))
    expect(add).toContain('FormField("Name", text: $name, contentType: .name, capitalization: .words, identifier: "family.name")')
    expect(add).toContain('Text("Birth year")')
    expect(add).toContain('Text("Choose")')
    expect(add).toContain('BirthYearSheet(years: years, selected: year) { year = $0 }')
    expect(add).toContain('Array((current - 17 ... current - 1).reversed())')
    expect(add).toContain('Toggle("I can manage this child’s tennis", isOn: $consent)')
    expect(add).not.toContain('parent or legal guardian')
    for (const err of ['Enter the child’s name.', 'You already have a child called \\(typedFirst). Use a nickname.', 'Choose the birth year.', 'Turn this on to add the child.']) expect(add).toContain(err)
    expect(add).toContain('error.reason == "junior_duplicate_name"')
    expect(add).toContain('Text(adding ? "Adding…" : "Continue")')
    expect(add).toContain('.buttonStyle(EPButtonStyle(role: .primary))')
    expect(add).toContain('.accessibilityIdentifier("family.addJunior")')
    expect(add).toContain('FamilyField(error: nameError)')
    expect(add).toContain('.padding(12)')
    expect(add).not.toContain('FormBoxedDate(label: "Birth date"')
    expect(add).not.toContain('GenderPicker(selection: $gender)')
    expect(add).not.toContain('LevelFields(draft: $level')
    expect(add).toContain('.accessibilityIdentifier("family.consent")')
    expect(add).not.toContain('EPCardDivider')
    expect(family).toContain('PhotoButton(playerId: junior.id, name: junior.displayName, photoUrl: junior.photoUrl, size: 96, saved: reload)')
  })
})

describe('New group mounts the EPPageHeader route per step (frames 21/117, 22)', () => {
  it('shows each step in an EPPageScreen with the shared leading header', () => {
    expect(picker).toContain('EPPageScreen(title: AdultGroupCopy.pickerTitle, header: {')
    expect(picker).toContain('EPPageScreen(title: AdultGroupCopy.nameTitle, header: {')
    expect(picker).toContain('EPPageHeader(title: AdultGroupCopy.newGroup, back: { cancel() }, subtitle: AdultGroupCopy.stepPeople')
    expect(picker).toContain('EPPageHeader(title: AdultGroupCopy.newGroup, back: { if draft.step == .name, !draft.fixed { draft.back() } else { cancel() } }, subtitle: AdultGroupCopy.stepName')
  })
})
