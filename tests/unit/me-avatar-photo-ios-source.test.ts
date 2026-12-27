import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const me = readFileSync('ios-native/Vamoverse/MeScreen.swift', 'utf8')
const profile = readFileSync('ios-native/Vamoverse/MeProfile.swift', 'utf8')
const edit = readFileSync('ios-native/Vamoverse/EditProfileScreen.swift', 'utf8')

describe('iOS Me shows a plain avatar while Edit profile owns the photo button', () => {
  it('renders the Me header avatar as a static portrait that opens nothing', () => {
    expect(profile).toContain('Avatar(name: liveName, photoUrl: details.photoUrl, size: MeProfileLook.photo, light: true)')
    expect(profile).not.toContain('PhotoButton(')
  })

  it('edits the photo from Edit profile with the shared photo button', () => {
    expect(edit).toContain('PhotoButton(playerId: nil, name: details.displayName, photoUrl: details.photoUrl, size: 96, badge: true, badgeLight: true, saved: reload)')
  })

  it('reuses the shared sheet rows for the account photo', () => {
    const photo = me.slice(me.indexOf('struct PhotoButton: View {'), me.indexOf('private struct AvatarKey'))
    expect(photo).toContain('.sheet(isPresented: $choosing) {')
    expect(photo).toContain('let rows = PhotoSourceRows.rows(hasPhoto: photoUrl != nil, cameraAvailable: Self.cameraAvailable)')
    expect(photo).toContain('Button("Take photo") { dismissThen { takePhoto() } }')
    expect(photo).toContain('Button("Choose from library") { dismissThen { picking = true } }')
  })
})
