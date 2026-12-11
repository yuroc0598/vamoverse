import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const read = (name: string) => readFileSync(`ios-native/Vamoverse/${name}`, 'utf8')
const prefs = read('NotificationPreferenceScreens.swift')
const picker = read('NewGroupScreens.swift')
const mobile = read('ChangeMobileScreens.swift')
const family = read('FamilyScreen.swift')

describe('Native settings-family strict-layout source contract', () => {
  it('draws the Notifications rows at a 48 pitch with bold ink labels on a borderless card and the Reminders rows bordered', () => {
    expect(prefs).toContain('var minHeight: CGFloat = EmeraldPearl.Geometry.cardRowHeight')
    expect(prefs).toContain('EPRowLabel(title: title, emphasis: true, minHeight: minHeight)')
    expect(prefs).toContain('struct BorderlessCard<Content: View>: View {')
    expect(prefs.match(/BorderlessCard {/g)).toHaveLength(1)
    expect(prefs).not.toContain('.strokeBorder')
    expect(prefs).toContain('EPRowLabel(title: NotificationPreferenceCopy.remindersTitle, emphasis: true, minHeight: EmeraldPearl.Geometry.cardRowHeight)')
    expect(prefs).toContain('EPRowLabel(title: NotificationPreferenceCopy.quietTitle, subtitle: preferences.quietSummary, emphasis: true, minHeight: EmeraldPearl.Geometry.cardRowHeight)')
    expect(prefs.match(/\.toolbar\(\.hidden, for: \.navigationBar\)/g)).toHaveLength(2)
  })

  it('keeps the Quiet hours card bordered with a 49 toggle row and shows From and To as date-time pill rows', () => {
    expect(prefs.match(/EPGroupedCard {/g)).toHaveLength(2)
    expect(prefs).toContain('identifier: "quiet.toggle", change:')
    expect(prefs).toContain('.toggleStyle(EPToggleStyle(showLabel: false))')
    expect(prefs).not.toContain('.frame(maxWidth: .infinity, alignment: .trailing)')
    expect(prefs).toContain('.frame(width: 51)')
    expect(prefs).not.toContain('.padding(.trailing, 16)')
    expect(prefs).toContain('}, minHeight: 49)')
    expect(prefs).toContain('FormDateTimeRow(label: title, selection: Binding(get: { Self.date(clock) }, set: { store.set(patch(Self.clock($0)), session: session, toasts: toasts) }),')
    expect(prefs).toContain('components: [.hourAndMinute], identifier: identifier, compact: true)')
    expect(prefs).not.toContain('EPFieldBox')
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

  it('draws the Add-a-child fields in the boxed style with no card', () => {
    const add = family.slice(family.indexOf('private struct AddJuniorSection'), family.indexOf('struct PlayerProfileForm'))
    expect(add).toContain('FormField("Junior’s name", text: $name, contentType: .name, capitalization: .words, boxed: true)')
    expect(add).toContain('FormField("Birth year", text: $year, keyboard: .numberPad, boxed: true)')
    expect(add).not.toContain('FormBoxedDate(label: "Birth date"')
    expect(add).not.toContain('GenderPicker(selection: $gender)')
    expect(add).not.toContain('LevelFields(draft: $level')
    expect(add).toContain('.accessibilityIdentifier("family.consent")')
    expect(add).not.toContain('EPCardDivider')
    expect(add).toContain('.accessibilityIdentifier("family.consent")')
    expect(readFileSync('ios-native/Vamoverse/JuniorEditScreen.swift', 'utf8')).toContain('PhotoButton(playerId: junior.id, name: junior.displayName, photoUrl: junior.photoUrl, size: 56, saved: saved)')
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
