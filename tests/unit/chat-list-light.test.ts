import { describe, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }) }))
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }))

const { ChatList } = await import('@/components/chat/chat-list')
const { Avatar } = await import('@/components/avatar')

const PHOTO = '/api/photos/pho_0123456789abcdef0123456789abcdef'
const thread = (over: Record<string, unknown> = {}) => ({
  id: 'cnv_1', kind: 'direct', title: 'Dave Kim', subtitle: '@davekim', lastMessage: 'Leo can bring his own racquet', lastMessageAt: new Date('2030-06-12T20:37:00Z'),
  unread: 0, past: false, photoUrl: null, swipeLeft: 'mute', muted: false, ...over,
})
const requests = { incoming: [], outgoing: [] }
const html = (threads: unknown[], view: 'chat' | 'requests' = 'chat', req: unknown = requests) =>
  renderToStaticMarkup(createElement(ChatList, { threads: threads as never, requests: req as never, timeZone: 'America/Los_Angeles', view }))

describe('Chat list: r4 light rows', () => {
  it('rows are flat 69px links with a 48px rounded-square thumbnail, no chevron, one-line title and preview', () => {
    const m = html([thread()])
    expect(m).toMatch(/<a [^>]*min-h-\[69px\][^>]*gap-\[11px\][^>]*px-3\.5 py-2\.5[^>]*href="\/messages\/cnv_1"/)
    expect(m).toContain('width:48px;height:48px;border-radius:7px')
    expect(m).toContain('text-[15px] leading-[1.35]')
    expect(m).toContain('text-[13px] leading-[1.45]')
    expect(m).not.toContain('rounded-full')
    expect(m).not.toContain('lucide-chevron-right')
    expect(m).toContain('Dave Kim')
    expect(m).toContain('Leo can bring his own racquet')
  })

  it('the unread count sits on the thumbnail corner, keeps its number, and the title gets the heavier weight', () => {
    const m = html([thread({ unread: 3 })])
    const from = m.indexOf('<span class="relative shrink-0">')
    const wrap = m.slice(from, m.indexOf('<span class="min-w-0 flex-1">', from))
    expect(wrap).toContain('bg-alert')
    expect(wrap).toContain('absolute -right-1.5 -top-[5px]')
    expect(wrap).toContain('>3</span>')
    expect(wrap.indexOf('width:48px')).toBeLessThan(wrap.indexOf('>3</span>'))
    expect(m).toContain('font-[760]')
    const read = html([thread({ unread: 0 })])
    expect(read).not.toContain('bg-alert')
    expect(read).toMatch(/block truncate text-\[15px\] leading-\[1\.35\] font-semibold/)
    expect(read).not.toContain('font-[760]')
    expect(m.match(/>3</g)).toHaveLength(1)
  })

  it('group threads keep their initials (no invented mosaic or member photos) and direct threads show only the authorized photo', () => {
    const group = html([thread({ id: 'cnv_g', kind: 'group', title: 'Junior Camp', photoUrl: PHOTO })])
    expect(group).not.toContain('<img')
    expect(group).not.toContain(PHOTO)
    expect(group).toContain('>JC<')
    const direct = html([thread({ photoUrl: PHOTO })])
    expect(direct).toContain('<img')
    expect(direct).toContain('border-radius:7px')
  })

  it('the time is a quiet tabular value on the right and a row without a last message shows none', () => {
    expect(html([thread()])).toMatch(/self-stretch[^>]*tabular-nums[^>]*>\s*<span>[^<]*PM<\/span>/)
    expect(html([thread({ lastMessageAt: null })])).not.toMatch(/<span>[^<]*(AM|PM)<\/span>/)
  })

  it('swipe and menu actions are unchanged: left read/unread, right mute, same labels', () => {
    const unread = html([thread({ unread: 2 })])
    expect(unread).toContain('Read')
    expect(html([thread()])).toContain('Unread')
    expect(html([thread()])).toContain('Mute')
    expect(html([thread({ swipeLeft: 'delete' })])).toContain('Delete')
  })

  it('the search is a 53px grey band with a search icon and an inset white input; the Requests entry is a flat 57px row without a chevron', () => {
    const m = html([thread()])
    expect(m).toContain('role="search" class="flex h-[53px] items-center gap-2 bg-[#f0f0f1] px-3.5 py-2 text-[#67686d]"')
    expect(m).toContain('lucide-search')
    expect(m).toMatch(/id="chat-search"[^>]*min-w-0 flex-1 rounded-\[7px\] border-0 bg-white px-2\.5 py-\[7px\] text-base/)
    expect(m).not.toMatch(/id="chat-search"[^>]*h-11/)
    expect(m).toContain('href="/messages?view=requests"')
    expect(m).toMatch(/min-h-\[57px\][^>]*after:left-\[74px\]/)
    expect(m).toMatch(/mr-\[9px\] flex h-\[39px\] w-\[39px\][^>]*rounded-\[7px\] bg-\[#f3e6dd\]/)
    expect(m).not.toContain('lucide-chevron-right')
    expect(m).not.toContain('space-y-3')
  })

  it('the hairline under each row starts after the thumbnail, at 74px, in the quiet divider colour', () => {
    const m = html([thread()])
    expect(m).toContain('after:left-[74px]')
    expect(m).toContain('after:bg-[#ededee]')
    expect(m).not.toContain('after:left-[84px]')
  })

  it('the Requests view has no search band and no in-list back link (the page header carries Back)', () => {
    const person = { requestId: 'rq_1', note: null, person: { name: 'Sam Okafor', username: 'sam', roleLabel: 'Player', photoUrl: null } }
    const req = html([thread()], 'requests', { incoming: [person], outgoing: [] })
    expect(req).not.toContain('role="search"')
    expect(req).not.toContain('chat.requestsBack')
    expect(req).not.toContain('lucide-chevron-left')
    expect(req).toContain('Sam Okafor')
  })

  it('the Requests page header is a Back chevron with the title Requests, and the Chat header keeps the title and the New menu', async () => {
    const { readFileSync } = await import('fs')
    const page = readFileSync('src/app/(app)/messages/page.tsx', 'utf8')
    expect(page).toMatch(/view === 'requests' \? \(\s*<div className="flex items-center gap-2">\s*<Link href="\/messages" aria-label=\{CHAT_LIST_COPY\.back\} data-log="chat\.requestsBack"/)
    expect(page).toContain('{CHAT_LIST_COPY.requests}</h1>')
    expect(page).toMatch(/\) : \(\s*<div className="flex items-center justify-between gap-3">\s*<h1[^>]*>\{ME_TABS_COPY\.chat\}<\/h1>\s*<NewMenu \/>/)
  })

  it('section labels are grey bands: People, Requests, Sent and the past list', () => {
    const past = html([thread(), thread({ id: 'cnv_p', title: 'Old Camp', past: true })])
    expect(past).toMatch(/<h2 class="bg-muted px-4 pb-1.5 pt-2 text-sm font-medium text-muted-foreground">[^<]*<\/h2>/)
    const person = { requestId: 'rq_1', note: null, person: { name: 'Sam Okafor', username: 'sam', roleLabel: 'Player', photoUrl: null } }
    const req = html([], 'requests', { incoming: [person], outgoing: [person] })
    expect((req.match(/<h2 class="bg-muted/g) ?? []).length).toBe(2)
    expect(req).toContain('width:44px;height:44px;border-radius:7px')
    expect(req).toContain('Accept')
  })
})

describe('Avatar shapes', () => {
  const render = (props: Record<string, unknown>) => renderToStaticMarkup(createElement(Avatar, { name: 'Dave Kim', ...props } as never))

  it('round stays the default everywhere; square is opt-in with a radius that scales with size', () => {
    expect(render({})).toContain('rounded-full')
    expect(render({ shape: 'square', size: 56 })).toContain('border-radius:9px')
    expect(render({ shape: 'square', size: 44 })).toContain('border-radius:7px')
    expect(render({ shape: 'square', size: 72 })).toContain('border-radius:12px')
    expect(render({ shape: 'square', size: 56 })).not.toContain('rounded-full')
    expect(render({ photoUrl: PHOTO })).toContain('rounded-full')
    expect(render({ photoUrl: PHOTO, shape: 'square', size: 56 })).toContain('border-radius:9px')
  })

  it('only the Chat list, the Me profile band and the Me kid rows opt in; every other screen keeps round avatars', async () => {
    const { readFileSync, readdirSync, statSync } = await import('fs')
    const { join } = await import('path')
    const files: string[] = []
    const walk = (dir: string) => {
      for (const n of readdirSync(dir)) {
        const p = join(dir, n)
        if (statSync(p).isDirectory()) walk(p)
        else if (/\.tsx$/.test(n)) files.push(p)
      }
    }
    walk('src')
    expect(files.filter((f) => /shape="square"/.test(readFileSync(f, 'utf8'))).sort()).toEqual(['src/app/(app)/me/me-profile.tsx', 'src/app/(app)/me/page.tsx', 'src/app/(app)/players/[userId]/page.tsx', 'src/components/chat/chat-list.tsx', 'src/components/find/find-parts.tsx'])
  })
})
