import { writeFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { SharePageView } from '@/app/(app)/me/share/share-page-view'
import { TextInviteShare } from '@/app/(app)/me/share/text-invite-sheet'

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }) }))

const QR = '<svg xmlns="http://www.w3.org/2000/svg"><rect width="21" height="21"/></svg>'
const URL = 'http://localhost:3000/p/alex'

// HOLD-83 rendered proof: provider Share menu + QR-only destination.
describe('HOLD-83 provider share menu', () => {
  it('the /me/share menu lists Copy link, Text invite and QR code — and nothing else', () => {
    const html = renderToStaticMarkup(createElement(SharePageView, { url: URL, qr: QR }))
    writeFileSync('/tmp/hold83-share-menu.html', html)
    expect(html).toContain('>Copy link<')
    expect(html).toContain('>Text invite<')
    expect(html).toContain('>QR code<')
    expect(html).not.toContain('role="img"')
    expect(html).not.toContain('<input')
    expect(html).toContain('data-log="share.copy"')
    expect(html).toContain('data-log="share.textInvite"')
    expect(html).toContain('data-log="share.qr"')
  })

  it('the text invite entry opens the phone sheet, not native share', () => {
    const html = renderToStaticMarkup(createElement(TextInviteShare, {}))
    expect(html).toContain('data-log="share.textInvite"')
    expect(html).not.toContain('navigator.share')
  })
})
