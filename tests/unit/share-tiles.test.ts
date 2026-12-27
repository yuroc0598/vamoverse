import { createElement, type ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'

vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }),
  usePathname: () => '/me/share',
  useSearchParams: () => new URLSearchParams(''),
}))
vi.mock('next/link', () => ({
  default: ({ children, href }: { children: ReactNode; href: string }) => createElement('a', { href }, children),
}))
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }))

const { ShareActions } = await import('@/app/(app)/me/share/share-buttons')
const { SHARE_PAGE_COPY } = await import('@/lib/client/share-link')

describe('share tiles', () => {
  it('reads each tile once and taps by its words', () => {
    const html = renderToStaticMarkup(createElement(ShareActions as never, {
      url: 'https://vamoverse.test/q/abc',
      card: { name: 'Ken Ito', username: null, line: null, photoUrl: null, qr: null },
    }))
    for (const label of [SHARE_PAGE_COPY.sendByText, SHARE_PAGE_COPY.copy, SHARE_PAGE_COPY.savePicture, SHARE_PAGE_COPY.scanACode]) {
      const open = html.indexOf(`aria-label="${label}"`)
      expect(open).toBeGreaterThan(-1)
      expect(html.indexOf(`<span aria-hidden="true" class="text-center text-[12.5px] font-medium text-[#1D2124]">${label}</span>`, open)).toBeGreaterThan(open)
    }
    expect(html.match(/<button[^>]*class="flex flex-col items-center gap-1"/g)?.length).toBe(4)
  })
})
