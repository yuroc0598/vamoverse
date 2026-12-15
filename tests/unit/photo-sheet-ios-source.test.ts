import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const me = readFileSync('ios-native/Vamoverse/MeScreen.swift', 'utf8')
const settings = readFileSync('ios-native/Vamoverse/SettingsScreens.swift', 'utf8')
const family = readFileSync('ios-native/Vamoverse/FamilyScreen.swift', 'utf8')
const junior = readFileSync('ios-native/Vamoverse/JuniorEditScreen.swift', 'utf8')
const journeys = readFileSync('ios-native/VamoverseUITests/Journeys.swift', 'utf8')

describe("Every photo entry opens the one My photo sheet (release 6.5 #262)", () => {
  it('routes the Me avatar, Settings Profile photo and both kid photos through the shared PhotoButton', () => {
    expect(me).toContain('PhotoButton(playerId: nil, name: data.details.displayName, photoUrl: data.details.photoUrl, size: EmeraldPearl.Geometry.avatarColumn, saved: reload)')
    expect(settings).toContain('PhotoButton(playerId: nil, name: details.displayName, photoUrl: details.photoUrl, size: 96, badge: false, saved: reload)')
    expect(family).toContain('PhotoButton(playerId: junior.id, name: junior.displayName, photoUrl: junior.photoUrl, size: 56, saved: reload)')
    expect(junior).toContain('PhotoButton(playerId: junior.id, name: junior.displayName, photoUrl: junior.photoUrl, size: 56, saved: saved)')
  })

  it('presents the rows as a sheet with the mock title, never a confirmation dialog', () => {
    const photo = me.slice(me.indexOf('struct PhotoButton: View {'), me.indexOf('private struct AvatarKey'))
    expect(photo).toContain('.sheet(isPresented: $choosing) {')
    expect(photo).not.toContain('.confirmationDialog(mine ? "My photo"')
    expect(photo).not.toContain('"Your photo"')
    expect(photo).toContain('Text("\\(first)’s photo")')
    expect(photo).toContain('.presentationDetents([.medium])')
  })

  it('renders every PhotoSourceRows row with a stable identifier and dismisses before follow-on presentation', () => {
    const photo = me.slice(me.indexOf('struct PhotoButton: View {'), me.indexOf('private struct AvatarKey'))
    expect(photo).toContain('let rows = PhotoSourceRows.rows(hasPhoto: photoUrl != nil, cameraAvailable: Self.cameraAvailable)')
    for (const id of ['photo.source.takePhoto', 'photo.source.cameraUnavailable', 'photo.source.chooseFromLibrary', 'photo.source.remove', 'photo.source.cancel']) {
      expect(photo).toContain(`.accessibilityIdentifier("${id}")`)
    }
    expect(photo).toContain('Button("Choose from library") { dismissThen { picking = true } }')
    expect(photo).toContain('private func dismissThen(_ work: @escaping @MainActor () -> Void)')
  })

  it('drives the photo E2E through Choose from library to the saved and removed toasts', () => {
    expect(journeys).not.toContain('app.buttons["Photo library"]')
    expect(journeys).toContain('app.buttons["Choose from library"]')
    expect(journeys).toContain('"Photo saved."')
    expect(journeys).toContain('"Photo removed."')
  })
})
