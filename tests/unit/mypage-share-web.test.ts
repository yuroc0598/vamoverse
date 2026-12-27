import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }) }))

const sharePage = readFileSync('src/app/(app)/me/share/page.tsx', 'utf8')
const shareView = readFileSync('src/app/(app)/me/share/share-buttons.tsx', 'utf8')
const shareCard = readFileSync('src/app/(app)/me/share/share-card.tsx', 'utf8')
const textInvite = readFileSync('src/app/(app)/me/share/text-invite-sheet.tsx', 'utf8')
const trigger = readFileSync('src/app/(app)/me/me-header.tsx', 'utf8')
const providerView = readFileSync('src/app/(public)/p/[slug]/provider-view.tsx', 'utf8')
const profileRows = readFileSync('src/app/(app)/settings/profile/profile-rows.tsx', 'utf8')

describe('my page share + courts (83 E-web)', () => {
  it('the share button opens the standalone share page, with no inline QR or native share', () => {
    expect(trigger).toContain('href="/me/share"')
    expect(trigger).toContain('data-log="me.share"')
    expect(trigger).not.toContain('<Sheet')
    expect(trigger).not.toContain('ShareButton')
    expect(sharePage).toContain('ask(getMePage)')
    expect(sharePage).toContain('qrSvg(share.url)')
  })
  it('the share page shows QR, Copy link and Text invite together on first tap — no menu, no QR-only view', () => {
    expect(shareView).toContain('{C.copy}')
    expect(shareView).toContain('TextInviteShare')
    expect(shareCard).toContain('role="img"')
    expect(shareCard).toContain('data-log="share.qr"')
    expect(shareView).toContain('data-log={log}')
    expect(shareView).toContain('log="share.copy"')
    expect(shareView).toContain('log="share.save"')
    expect(shareView).toContain('log="share.scan"')
    expect(shareView).toContain('<TextInviteShare')
    expect(textInvite).toContain('data-log="share.textInvite"')
    expect(shareView).not.toContain('{C.qrCode}')
    expect(shareView).not.toContain('{C.back}')
    expect(shareView).not.toContain('ShareButton')
    expect(shareView).not.toContain('navigator.share')
    expect(shareView).not.toContain('aria-label={C.link}')
  })
  it('text invite sends one phone number through sendShareText', () => {
    expect(textInvite).toContain('send(sendShareText, { body: { phone:')
    expect(textInvite).toContain('crypto.randomUUID()')
    expect(textInvite).toContain('textInviteFootnote')
  })
  it('a wrong number says it needs 10 digits instead of paling Send', () => {
    expect(textInvite).toContain('disabled={sending}')
    expect(textInvite).not.toContain('digits === 10 ||')
    expect(textInvite).toContain('if (!validInvitePhone(phone)) {')
    expect(textInvite).toContain('setError(C.badDigits)')
    expect(textInvite).toContain("onChange={(e) => { setPhone(e.target.value); setError(null) }}")
  })
  it('the provider page shows Where-teach court rows with a pin for self and visitors', () => {
    expect(providerView).toContain('whereTitle')
    expect(providerView).toContain('<MapPin')
    expect(providerView).toContain('coachPage.court')
    expect(providerView).toContain('<CoachMenu')
  })
  it('identity stays split in the profile editor: photo, name, username rows with their own editors', () => {
    expect(profileRows).toContain('<AccountPhoto')
    expect(profileRows).toContain("profileLeafHref('name', from)")
    expect(profileRows).toContain("profileLeafHref('username', from)")
    expect(profileRows).toContain('FAMILY_PATH')
    expect(profileRows).toContain('dataLog="profile.family"')
  })
})

describe('validInvitePhone', () => {
  it('takes 10 digits, or 11 with a 1 in front, and nothing else', async () => {
    const { validInvitePhone } = await import('@/app/(app)/me/share/text-invite-sheet')
    expect(validInvitePhone('(415) 555-0101')).toBe(true)
    expect(validInvitePhone('14155550101')).toBe(true)
    expect(validInvitePhone('14155550101111')).toBe(false)
    expect(validInvitePhone('415555')).toBe(false)
    expect(validInvitePhone('24155550101')).toBe(false)
    expect(validInvitePhone('')).toBe(false)
  })
})
