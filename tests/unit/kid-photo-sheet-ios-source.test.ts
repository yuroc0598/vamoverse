import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const me = readFileSync('ios-native/Vamoverse/MeScreen.swift', 'utf8')
const family = readFileSync('ios-native/Vamoverse/FamilyScreen.swift', 'utf8')
const rows = readFileSync('ios-native/VamoKit/Sources/VamoKit/PhotoSourceRows.swift', 'utf8')

describe('iOS kid photo sheet offers take, library and remove from the kid avatar', () => {
  it('drives the sheet rows from one helper so kids get the same three rows as the account photo', () => {
    expect(rows).toContain('public static func rows(hasPhoto: Bool, cameraAvailable: Bool) -> [PhotoSourceRow]')
    expect(rows).toContain('[cameraAvailable ? .takePhoto : .cameraUnavailable, .chooseFromLibrary]')
    expect(rows).toContain('if hasPhoto { rows.append(.remove) }')
    const photo = me.slice(me.indexOf('struct PhotoButton: View {'), me.indexOf('private struct AvatarKey'))
    expect(photo).toContain('.sheet(isPresented: $choosing) {')
    expect(photo).toContain('let rows = PhotoSourceRows.rows(hasPhoto: photoUrl != nil, cameraAvailable: Self.cameraAvailable)')
    expect(photo).toContain('Button("Take photo") { dismissThen { takePhoto() } }')
    expect(photo).toContain('Button("Choose from library") { dismissThen { picking = true } }')
    expect(photo).toContain('.alert(mine ? "Remove photo?" : "Remove \\(first)’s photo?", isPresented: $confirmRemove) {')
    expect(photo).toContain('Button("Cancel", role: .cancel) {}')
    expect(photo).toContain('Text("Your initials will appear in place of your photo.")')
  })

  it('opens that same sheet from the kid avatar on the kid page, titled for the kid', () => {
    const junior = family.slice(family.indexOf('private struct JuniorSection: View {'), family.indexOf('private struct BirthYearSheet'))
    expect(junior).toContain('PhotoButton(playerId: junior.id, name: junior.displayName, photoUrl: junior.photoUrl, size: 96, saved: reload)')
    expect(me).toContain('.sheet(isPresented: $choosing) {')
  })
})
