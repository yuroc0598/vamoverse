import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const me = readFileSync('ios-native/Vamoverse/MeScreen.swift', 'utf8')

describe('iOS Me tab avatar opens the shared My photo sheet', () => {
  it('renders the header avatar as the shared photo button instead of a static portrait', () => {
    const header = me.slice(me.indexOf('private var header: some View {'), me.indexOf('private func sectioned'))
    expect(header).toContain('PhotoButton(playerId: nil, name: data.details.displayName, photoUrl: data.details.photoUrl, size: EmeraldPearl.Geometry.avatarColumn, saved: reload)')
    expect(header).not.toContain('MePortrait(')
  })

  it('reuses the shared sheet rows for the account photo', () => {
    const photo = me.slice(me.indexOf('struct PhotoButton: View {'), me.indexOf('private struct AvatarKey'))
    expect(photo).toContain('ForEach(PhotoSourceRows.rows(hasPhoto: photoUrl != nil, cameraAvailable: Self.cameraAvailable), id: \\.self) { row in')
    expect(photo).toContain('Button("Take photo") { takePhoto() }')
    expect(photo).toContain('Button("Choose from library") { picking = true }')
    expect(photo).toContain('.confirmationDialog(mine ? "My photo" : "\\(first)’s photo", isPresented: $choosing, titleVisibility: .visible) {')
  })
})
