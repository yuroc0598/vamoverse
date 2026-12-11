import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const picker = readFileSync('ios-native/Vamoverse/PlayerPicker.swift', 'utf8')
const model = readFileSync('ios-native/VamoKit/Sources/VamoKit/PlayerPickerModel.swift', 'utf8')
const lesson = readFileSync('ios-native/Vamoverse/SingleLessonScreen.swift', 'utf8')
const manage = readFileSync('ios-native/Vamoverse/ManageSessionScreen.swift', 'utf8')
const find = readFileSync('ios-native/VamoKit/Sources/VamoKit/PlayersFind.swift', 'utf8')
const providers = readFileSync('ios-native/VamoKit/Sources/VamoKit/ProviderModels.swift', 'utf8')
const adults = readFileSync('ios-native/VamoKit/Sources/VamoKit/AdultGroup.swift', 'utf8')
const chats = readFileSync('ios-native/VamoKit/Sources/VamoKit/ChatList.swift', 'utf8')
const me = readFileSync('ios-native/Vamoverse/MeScreen.swift', 'utf8')
const emerald = readFileSync('ios-native/Vamoverse/EmeraldPearl.swift', 'utf8')

describe('unified player picker (mock overlay-pk.js)', () => {
  it('searches name or phone in a magnifier field: 44pt inset-17 sage in sheets, 50pt full-bleed gray inline', () => {
    expect(picker).toContain('PlayerPickerModel.searchPlaceholder')
    expect(model).toContain('public static let searchPlaceholder = "Search name or phone"')
    expect(picker).toContain('.frame(height: inSheet ? 44 : 50)')
    expect(picker).toContain('.padding(.horizontal, inSheet ? 1 : 12)')
    expect(picker).toContain('strokeBorder(inSheet ? EP.sage : EP.line, lineWidth: 1)')
    expect(picker).toContain('Image(systemName: "magnifyingglass")')
  })

  it('renders 56pt rows with a bold 15.5pt name, a Student tag and a 13pt subtitle', () => {
    expect(picker).toContain('.frame(height: 56)')
    expect(picker).toContain('.font(.system(size: 15.5, weight: .bold))')
    expect(picker).toContain('PlayerPickerModel.studentTag')
    expect(model).toContain('public static let studentTag = "Student"')
    expect(picker).toContain('.background(EP.tintMint, in: Capsule())')
    expect(picker).toContain('.foregroundStyle(EP.green)')
    expect(picker).toContain('.font(.system(size: 13))')
    expect(picker).toContain('Avatar(name: row.name, photoUrl: row.photoUrl, size: 36)')
  })

  it('multi-selects with a 20pt circle check and mint chips with a remove button', () => {
    expect(picker).toContain('.frame(width: 20, height: 20)')
    expect(picker).toContain('strokeBorder(EP.sage, lineWidth: 1.5)')
    expect(picker).toContain('.frame(height: 32)')
    expect(picker).toContain('.background(EP.tintMint, in: Capsule())')
    expect(picker).toContain('identifier + ".chip."')
    expect(picker).toContain('identifier + ".chipRemove."')
    expect(picker).toContain('PlayerPickerModel.isSelectedRow(selectedRows: chips, row: row)')
    expect(model).toContain('public static func isSelectedRow(selectedRows: [PickedPlayer], row: PickedPlayer) -> Bool')
  })

  it('offers a text-an-invite row only for an unmatched 10-digit number', () => {
    expect(model).toContain('public static let inviteTitlePrefix = "Text an invite to "')
    expect(model).toContain('They get a link to join Vamoverse')
    expect(picker).toContain('PlayerPickerModel.inviteTitlePrefix')
    expect(picker).toContain('identifier + ".invite"')
    expect(picker).toContain('guard typing, onInvitePhone != nil else { return nil }')
  })

  it('orders the pre-typing list by recent chat titles and typed results students-first', () => {
    expect(model).toContain('orderedBeforeTyping(students:')
    expect(model).toContain('mergedTyping(students:')
    expect(picker).toContain('.messagesThreads')
    expect(model).toContain('if $0.isStudent != $1.isStudent { return $0.isStudent }')
  })

  it('decodes the server isStudent flag and player id without breaking old payloads', () => {
    expect(find).toContain('public let playerId: String?')
    expect(find).toContain('public let isStudent: Bool?')
    expect(find).toContain('decodeIfPresent(Bool.self, forKey: .isStudent)')
    expect(model).toContain('result.isStudent ?? false')
  })
})

describe('unified player picker call sites (payload contract kept)', () => {
  it('picker rows match the locked pitch with 36 avatars, an 18 tag, 20 check discs and a mint invite card', () => {
    expect(picker).toContain('Avatar(name: row.name, photoUrl: row.photoUrl, size: 36)')
    expect(picker).toContain('.frame(height: 56)')
    expect(picker).toContain('.padding(.vertical, 2)')
    expect(picker).toContain('.strokeBorder(EP.sage, lineWidth: 1.5)')
    expect(picker).toContain('.frame(width: 20, height: 20)')
    expect(picker).toContain('.font(.system(size: 12, weight: .bold))')
    expect(picker).toContain('identifier + ".invite"')
    expect(picker).not.toContain('EP.headerMint')
  })

  it('lesson For keeps playerId/forPhone/forName on the same offering input', () => {
    expect(lesson).toContain('PlayerPickerField(title: "For", placeholder: "Search a player"')
    expect(lesson).toContain('identifier: "lessonForm.for"')
    expect(lesson).toContain('input.playerId = !isGroup && !playerId.isEmpty ? playerId : nil')
    expect(lesson).toContain('input.forPhone = invitePhone')
    expect(lesson).toContain('input.forName = inviteName')
    expect(lesson).toContain('PlayerPickerField(title: "For", placeholder: "Search players"')
    expect(lesson).toContain('identifier: "lessonForm.forGroup"')
  })

  it('the For field opens a content-height sheet with a tappable focused search and an Add button', () => {
    expect(picker).toContain('struct PlayerPickerField: View')
    expect(picker).toContain('EPModalTitleBand(title: sheetTitle, close: onClose)')
    expect(picker).toContain('.epSheetPresentation(height: sheetHeight)')
    expect(picker).toContain('.contentShape(Rectangle())')
    expect(picker).toContain('.focused($searchFocused)')
    expect(picker).toContain('.onTapGesture { searchFocused = true }')
    expect(picker).toContain('if autoFocus { searchFocused = true }')
    expect(picker).toContain('Text("Add \\(addCount)")')
    expect(picker).toContain('identifier + ".add"')
    expect(picker).toContain('identifier + ".fieldChip."')
    expect(model).toContain('public static func fieldChips(_ chips: [PickedPlayer])')
    expect(model).toContain('public static func sheetHeight(rowUnits:')
    expect(model).toContain('CGFloat(units) * 56 - 8')
  })

  it('group lessons multi-select and add the picked players after creation', () => {
    expect(lesson).toContain('multi: true')
    expect(lesson).toContain('groupPlayers')
    expect(lesson).toContain('.bookingsAddPlayer, AddPlayerInput(sessionId: sessionId, playerId: pid, allFuture: false)')
  })

  it('session roster adds go through the same picker and the same addPlayer command', () => {
    expect(manage).toContain('PlayerPicker(students: clients.map(PickedPlayer.init(student:))')
    expect(manage).toContain('onPick: { pick in\n                add(pick)\n            }')
    expect(manage).toContain('.bookingsAddPlayer, input)')
  })

  it('picker subtitles join area, NTRP, UTR and role from decoded server keys', () => {
    expect(model).toContain('public static func personSubtitle(area: String?, ntrp: Double?, utr: Double? = nil, roleLabel: String?)')
    expect(model).toContain('parts.append("UTR "')
    expect(model).toContain("joined(separator: \" · \")")
    expect(providers).toContain('PlayerPickerModel.decodeNtrp(c, forKey: .ntrp)')
    expect(adults).toContain('PlayerPickerModel.decodeNtrp(c, forKey: .ntrp)')
    expect(chats).toContain('PlayerPickerModel.decodeNtrp(c, forKey: .ntrp)')
    expect(providers).toContain('public let area: String?')
    expect(providers).toContain('public let ntrp: Double?')
    expect(providers).toContain('public let utr: Double?')
    expect(providers).toContain('public let roleLabel: String?')
    expect(find).toContain('decodeIfPresent(String.self, forKey: .area)')
    expect(adults).toContain('public let roleLabel: String?')
    expect(adults).toContain('public let isStudent: Bool?')
    expect(adults).toContain('decodeIfPresent(Bool.self, forKey: .isStudent)')
    expect(model).toContain('isStudent: person.isStudent ?? false')
    expect(chats).toContain('public let roleLabel: String?')
  })

  it('open picker, type, select 2, Add 2, chips land on the form', () => {
    expect(picker).toContain('Button { open = true }')
    expect(picker).toContain('PlayerPickerModel.orderedBeforeTyping(students: students, recentTitles: titles)')
    expect(picker).toContain('PlayerPickerModel.mergedTyping(students: students, server: serverRows, query: query)')
    expect(lesson).toContain('chips: groupPlayers, onRemoveChip: toggleGroup')
    expect(lesson).toContain('selected: Set(groupPlayers.map(\\.key))')
    expect(picker).toContain('Text("Add \\(addCount)")')
    expect(picker).toContain('onAdd: { onAdd?(); open = false }')
    expect(lesson).toContain('onPick: toggleGroup, onToggle: toggleGroup,')
    expect(picker).toContain('identifier + ".fieldChip."')
  })

  it('the sheet opens unfocused with tap-to-focus, chips above search and Add applying the group selection', () => {
    expect(picker).toContain('autoFocus: false')
    expect(picker).toContain('if multi && !chips.isEmpty {')
    expect(picker).toContain('showAdd: multi, addCount: selected.count')
    expect(picker).toContain('onAdd: { onAdd?(); open = false }')
    expect(picker).toContain('private var rowsBlock: some View')
    expect(picker).toContain('ScrollView { rowsBlock }')
    expect(lesson).toContain('multi: true, selected: Set(groupPlayers.map(\\.key))')
    expect(lesson).toContain('onPick: toggleGroup, onToggle: toggleGroup,')
  })

  it('group mode offers the same phone-invite row and files it through the text-invite path', () => {
    expect(lesson).toContain('identifier: "lessonForm.forGroup"')
    expect(lesson).toContain('onPick: toggleGroup, onToggle: toggleGroup,')
    expect(lesson).toContain('if !invitePhone.isEmpty && (isGroup || playerId.isEmpty) {')
    expect(lesson).toContain('input.forPhone = invitePhone')
    expect(lesson).toContain('input.forName = inviteName')
    expect(lesson.match(/if !invitePhone\.isEmpty \{/g)).toHaveLength(1)
  })

  it('single- and group-select rows are split by sheet-width hairlines from a full-bleed ScrollView and Add N is a 46pt button inset to 17', () => {
    expect(picker).toContain('ForEach(Array(rows.enumerated()), id: \\.offset)')
    expect(picker).toContain('if index < rows.count - 1 {')
    expect(picker).toContain("Rectangle().fill(EP.hairline).frame(height: 1)\n            }")
    expect(picker).not.toContain('.overlay(alignment: .bottom)')
    expect(picker).not.toContain('-28')
    expect(picker).toContain('ScrollView { rowsBlock }')
    expect(picker).toContain('.padding(.horizontal, inSheet ? -16 : 0)')
    const blockStart = picker.indexOf('@ViewBuilder private var rowsBlock')
    const blockEnd = picker.indexOf('var body: some View')
    const block = picker.slice(blockStart, blockEnd)
    expect(block).toContain('}\n        }\n    }\n\n    ')
    expect(block).not.toContain('.padding(.horizontal')
    expect(block).not.toContain('.padding(.trailing')
    expect(picker).toContain('.frame(height: 56)\n            .padding(.leading, inSheet ? 28 : 0)')
    expect(picker).toContain('.padding(.horizontal, inSheet ? 16 : 0)')
    expect(picker).toContain('.padding(.horizontal, inSheet ? 1 : 12)')
    expect(picker).toContain('Text("Add \\(addCount)").frame(maxWidth: .infinity, minHeight: 42)')
    expect(picker).toContain('.buttonStyle(EPButtonStyle(role: .primary, minHeight: 46))')
    expect(picker).toContain('.padding(.horizontal, inSheet ? 1 : 4)')
    expect(picker).toContain('.padding(.top, 8)')
    expect(picker).toContain('.padding(.horizontal, inSheet ? 1 : 4)')
    expect(picker).toContain('identifier + ".add"')
  })

  it('avatars fill the 36pt circle in both the photo and the initials branch', () => {
    expect(me).toContain('.scaledToFill().frame(width: size, height: size).clipped()')
    expect(me).toContain('placeholder.frame(width: size, height: size)')
  })

  it('the sheet band paints an exact 51pt with the background after the frame', () => {
    expect(emerald).toContain('.frame(maxWidth: .infinity, minHeight: 51, maxHeight: 51, alignment: .leading)')
    expect(emerald).toContain('.background(EP.hero)')
  })

  it('band, rows and dividers take one unconditional code path in both keyboard states', () => {
    expect(picker.toLowerCase()).not.toContain('keyboard')
    expect(picker).not.toContain('presentationDetents')
    expect(picker).not.toContain('ViewThatFits')
    expect(picker).not.toContain('searchFocused ?')
    expect(picker).toContain('.frame(height: 56)')
    expect(emerald).toContain('minHeight: 51, maxHeight: 51')
  })
})
