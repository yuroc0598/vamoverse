import { readFileSync } from 'fs'
import postcss from 'postcss'
import tailwindcss from 'tailwindcss'
import { describe, expect, it } from 'vitest'
import config from '../../tailwind.config'
import { EP } from '@/components/emerald/styles'
import { EP_THREAD_FRAME } from '@/lib/thread-frame'

const shell = readFileSync('src/components/layout/AppShell.tsx', 'utf8')
const side = EP.nav.side.split(' ')

describe('the desktop sidebar stays in view and reachable', () => {
  it('is sticky at the top, viewport height and self-aligned from md up, with its own vertical overflow', () => {
    for (const token of ['md:sticky', 'md:top-0', 'md:h-screen', 'md:self-start', 'md:overflow-y-auto', 'md:flex']) expect(side, token).toContain(token)
  })

  it('keeps its r6 geometry and the light colours', () => {
    for (const token of ['w-[166px]', 'shrink-0', 'flex-col', 'border-r', 'border-emerald-pearl-line', 'bg-[#F7FAF8]', 'px-[10px]', 'pb-3', 'pt-[18px]', 'text-emerald-pearl-pine']) expect(side, token).toContain(token)
  })

  it('is hidden below md, so no sidebar and no scroll container exist on a phone', () => {
    expect(side).toContain('hidden')
    expect(side.filter((t) => /^(sticky|h-screen|overflow|top-0)/.test(t))).toEqual([])
  })

  it('keeps the sidebar markup, the account footer and the mobile tab bar', () => {
    expect(shell).toContain('<aside className={cn(EP.nav.side, narrow && EP.nav.sideNarrow)}>')
    expect(shell).toContain('<Avatar name={user.displayName} photoUrl={user.photoUrl} size={32} />')
    expect(shell).toContain('<div className={EP.nav.sideName}>{user.displayName}</div>')
    expect(shell).toContain('<div className={EP.nav.sideHandle}>{user.role ?? `@${user.username}`}</div>')
    expect(shell).toContain('<nav className="flex-1 space-y-[5px]" aria-label="Main">')
    expect(shell).toContain('<nav className={EP.nav.bar} ref={tabBar}')
    expect(EP.nav.bar).toBe('fixed inset-x-0 bottom-0 z-20 grid min-h-[66px] gap-[3px] border-t border-emerald-pearl-line bg-white px-[5px] pb-[max(12px,env(safe-area-inset-bottom))] pt-1.5 md:hidden')
    expect(shell).not.toContain('sideSignOut')
  })

  it('narrows through the shared store: pages call setNarrowMenu, the shell subscribes with useNarrowMenu', () => {
    expect(shell).toContain("import { useNarrowMenu } from '@/components/layout/narrow'")
    expect(shell).toContain('const narrow = useNarrowMenu()')
    const store = readFileSync('src/components/layout/narrow.tsx', 'utf8')
    expect(store).toContain('export function setNarrowMenu(value: boolean): void')
    expect(store).toContain('export function useNarrowMenu(): boolean')
    expect(EP.nav.sideNarrow).toContain('max-[905px]:w-[65px]')
    expect(EP.nav.sideLabelNarrow).toContain('max-[905px]:hidden')
  })

  it('keeps room for the focus ring: the items sit inside the 10px padding of the scroll container, wider than the 4px ring', () => {
    expect(EP.nav.side).toContain('px-[10px]')
    expect(EP.nav.sideItem).toContain('focus-visible:outline-2')
    expect(EP.nav.sideItem).toContain('focus-visible:outline-offset-2')
    expect(EP.nav.side).toContain('pb-3')
  })

  it('emits the sticky, viewport-height and overflow rules only inside the 768px query', async () => {
    const css = (await postcss([tailwindcss({ ...config, content: [{ raw: EP.nav.side, extension: 'html' }] })]).process('@tailwind utilities;', { from: undefined })).css
    const media = /@media \(min-width: 768px\)\s*\{([\s\S]*?)\n\}/g
    const inside = [...css.matchAll(media)].map((m) => m[1]).join('\n')
    for (const cls of ['md\\:sticky', 'md\\:top-0', 'md\\:h-screen', 'md\\:self-start', 'md\\:overflow-y-auto']) expect(inside, cls).toContain(`.${cls}`)
    const outside = css.replace(media, '')
    for (const cls of ['md\\:sticky', 'md\\:h-screen', 'md\\:overflow-y-auto']) expect(outside, cls).not.toContain(`.${cls}`)
    expect(inside).toMatch(/position:\s*sticky/)
    expect(inside).toMatch(/height:\s*100vh/)
    expect(inside).toMatch(/overflow-y:\s*auto/)
  })

  it('does not touch the thread frame, which keeps its own fixed height and its one message scroller', () => {
    expect(EP_THREAD_FRAME).toContain('md:h-screen')
    expect(readFileSync('src/app/(app)/messages/[id]/conversation.tsx', 'utf8')).toContain('overflow-y-auto')
  })

  it('caps tab badges at 9+ on the sidebar and the tab bar', () => {
    expect(shell.split("{t.badge > 9 ? '9+' : t.badge}").length - 1).toBe(2)
  })
})
