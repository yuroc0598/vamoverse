import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const read = (name: string) => readFileSync(`ios-native/Vamoverse/${name}`, 'utf8')
const share = read('ShareProfileScreen.swift')
const sheet = read('TextInviteSheet.swift')
const kit = readFileSync('ios-native/VamoKit/Sources/VamoKit/ShareInvites.swift', 'utf8')

describe('Share profile Send by text', () => {
  it('offers texting first on the Share screen with the link in the sheet', () => {
    expect(share).toContain('"share.text"')
    expect(share).toContain('.sheet(isPresented: $textSheet) { TextInviteSheet(link: data.qrUrl) }')
  })

  it('keeps no separate hitter QR share screen', () => {
    const qr = read('AdultQRScreen.swift')
    expect(qr).not.toContain('AdultQRShareScreen')
  })

  it('sends the sheet through the share invite call and shows the error in place', () => {
    expect(sheet).toContain('.navigationTitle("Send by text")')
    expect(sheet).toContain('FormField("Phone", text: $phone, keyboard: .phonePad, contentType: .telephoneNumber')
    expect(sheet).toContain('session.api.run(.sendShareTextInvite, ShareTextInviteInput(phone:')
    expect(sheet).toContain('.accessibilityIdentifier("share.textInvite.send")')
    expect(sheet).toContain('.accessibilityIdentifier("share.textInvite.error")')
    expect(sheet).not.toContain('getInvitePage')
  })

  it('shows the server refusal in place, fallback only without an answer', () => {
    expect(sheet).toContain('phoneError = ShareTextText.message(error)')
    expect(kit).toContain('"Check the number. It needs 10 digits."')
    expect(kit).toContain('error.status == 409 || error.status == 403')
    expect(kit).toContain('return error.plainMessage')
    expect(kit).toContain('return sendFailed')
  })
})
