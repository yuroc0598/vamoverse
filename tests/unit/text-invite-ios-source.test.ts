import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const read = (name: string) => readFileSync(`ios-native/Vamoverse/${name}`, 'utf8')
const me = read('MeScreen.swift')
const qr = read('AdultQRScreen.swift')
const sheet = read('TextInviteSheet.swift')

describe('Share-my-page Text invite (frame 250)', () => {
  it('offers Text invite on the coach share screen next to Copy link and Share', () => {
    expect(me).toContain('Button("Text invite") { textInvite = true }')
    expect(me).toContain('.accessibilityIdentifier("share.textInvite")')
    expect(me).toContain('.sheet(isPresented: $textInvite) { TextInviteSheet() }')
  })

  it('offers Text invite on the hitter QR share screen next to Copy link', () => {
    expect(qr).toContain('Button("Text invite") { textInvite = true }')
    expect(qr).toContain('.accessibilityIdentifier("share.textInvite")')
    expect(qr).toContain('.sheet(isPresented: $textInvite) { TextInviteSheet() }')
  })

  it('sends the sheet through the existing Invite-by-phone call with no new backend path', () => {
    expect(sheet).toContain('.navigationTitle("Text invite")')
    expect(sheet).toContain('FormField("Phone", text: $phone, keyboard: .phonePad, contentType: .telephoneNumber')
    expect(sheet).toContain('session.api.run(.textInvites, TextInvitesInput(people: [.init(phone:')
    expect(sheet).toContain('.disabled(sending || digits < 10)')
    expect(sheet).not.toContain('getInvitePage')
  })
})
