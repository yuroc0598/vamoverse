import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const sharePage = readFileSync('src/app/(app)/me/share/page.tsx', 'utf8')
const shareView = readFileSync('src/app/(app)/me/share/share-page-view.tsx', 'utf8')
const textInvite = readFileSync('src/app/(app)/me/share/text-invite-sheet.tsx', 'utf8')
const trigger = readFileSync('src/app/(app)/me/provider-share.tsx', 'utf8')
const providerView = readFileSync('src/app/(public)/p/[slug]/provider-view.tsx', 'utf8')
const profileRows = readFileSync('src/app/(app)/settings/profile/profile-rows.tsx', 'utf8')

describe('my page share + courts (83 E-web)', () => {
  it('the share trigger opens the standalone share page, with no inline QR or native share', () => {
    expect(trigger).toContain('href="/me/share"')
    expect(trigger).not.toContain('Sheet')
    expect(trigger).not.toContain('ShareButton')
    expect(sharePage).toContain('ask(getMePage)')
    expect(sharePage).toContain('qrSvg(share.url)')
  })
  it('the share page shows QR, Copy link and Text invite together on first tap — no menu, no QR-only view', () => {
    expect(shareView).toContain('{C.copy}')
    expect(shareView).toContain('TextInviteShare')
    expect(shareView).toContain('role="img"')
    expect(shareView).toContain('data-log="share.qr"')
    expect(shareView).toContain('data-log="share.copy"')
    expect(shareView).toContain('<TextInviteShare')
    expect(textInvite).toContain('data-log="share.textInvite"')
    expect(shareView).not.toContain('{C.qrCode}')
    expect(shareView).not.toContain('{C.back}')
    expect(shareView).not.toContain('ShareButton')
    expect(shareView).not.toContain('navigator.share')
    expect(shareView).not.toContain('aria-label={C.link}')
  })
  it('text invite sends one phone number through textInvites', () => {
    expect(textInvite).toContain('send(textInvites, { body: { people: [{ phone:')
    expect(textInvite).toContain('textInviteFootnote')
  })
  it('the provider page shows Where-teach court rows with a pin for self and visitors', () => {
    expect(providerView).toContain('whereTeachSelf')
    expect(providerView).toContain('whereTeachOther')
    expect(providerView).toContain('<MapPin')
    expect(providerView).toContain('coachPage.court')
    expect(providerView).toContain('href="/me/share"')
  })
  it('identity stays split in the profile editor: photo, name, username rows with their own editors', () => {
    expect(profileRows).toContain('<AccountPhoto')
    expect(profileRows).toContain("profileLeafHref('name', from)")
    expect(profileRows).toContain("profileLeafHref('username', from)")
    expect(profileRows).toContain('icon={UserPlus}')
  })
})
