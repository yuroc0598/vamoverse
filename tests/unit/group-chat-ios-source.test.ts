import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const details = readFileSync('ios-native/Vamoverse/GroupDetailsScreen.swift', 'utf8')
const records = readFileSync('ios-native/VamoKit/Sources/VamoKit/GroupRecords.swift', 'utf8')

describe('iOS pin strip and full pinned record show the projected author', () => {
  it('puts the author face between the pin icon and the message in the strip, and above the text in the full record, Next pin and Back unchanged', () => {
    const bar = details.slice(details.indexOf('struct PinBarView'))
    expect(bar.indexOf('Text(GroupDetailsCopy.pinIcon).accessibilityHidden(true)')).toBeGreaterThan(-1)
    expect(bar.indexOf('Text(GroupDetailsCopy.pinIcon)')).toBeLessThan(bar.indexOf('RecordAvatar(author: pin.author, size: 28)'))
    expect(bar.indexOf('RecordAvatar(author: pin.author, size: 28)')).toBeLessThan(bar.indexOf('Text(pin.displayText)'))
    expect(bar).toContain('.accessibilityLabel("\\(pin.label): \\(pin.displayString)")')
    expect(bar).toContain('GroupDetailsCopy.nextPin(index: shown, count: count)')
    const full = details.slice(details.indexOf('struct PinnedMessageScreen'), details.indexOf('struct AnchoredMessagesScreen'))
    expect(full).toContain('RecordAvatar(author: record.author, size: 32)')
    expect(full.indexOf('RecordAvatar(author: record.author, size: 32)')).toBeLessThan(full.indexOf('Text(record.author.label)'))
    expect(full).toContain('Button(GroupDetailsCopy.backToChat) { dismiss() }')
    expect(full).toContain('Text(record.displayText)')
  })

  it('draws only the projected author with no tap, no lookup and no photo for an alias or a deleted author', () => {
    const view = details.slice(details.indexOf('struct RecordAvatar'), details.indexOf('struct PinnedMessageScreen'))
    expect(view).toContain('switch author.face {')
    expect(view).toContain('case .generated(let name): Avatar(name: name, photoUrl: nil, size: size)')
    expect(view).toContain('case .photo(let name, let url): Avatar(name: name, photoUrl: url, size: size)')
    expect(view).toContain('.accessibilityHidden(true)')
    expect(view).not.toMatch(/Button|NavigationLink|onTapGesture|session\.api|\.run\(/)
    expect(records).toContain('guard shownAs == "real", let url = photoUrl, !url.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return .generated(name: name) }')
    expect(records).toContain('return .photo(name: name, url: url)')
  })
})
