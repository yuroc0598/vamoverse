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
  it('rows are flat 74px links with a 56px rounded-square thumbnail, no chevron, one-line title and preview', () => {
    const m = html([thread()])
    expect(m).toMatch(/<a [^>]*min-h-\[74px\][^>]*href="\/messages\/cnv_1"/)
    expect(m).toContain('width:56px;height:56px;border-radius:9px')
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
    expect(wrap).toContain('absolute -right-1.5 -top-1.5')
    expect(wrap).toContain('>3</span>')
    expect(wrap.indexOf('width:56px')).toBeLessThan(wrap.indexOf('>3</span>'))
    expect(m).toContain('font-[760]')
    const read = html([thread({ unread: 0 })])
    expect(read).not.toContain('bg-alert')
    expect(read).toContain('font-[680]')
    expect(m.match(/>3</g)).toHaveLength(1)
  })

  it('group threads keep their initials (no invented mosaic or member photos) and direct threads show only the authorized photo', () => {
    const group = html([thread({ id: 'cnv_g', kind: 'group', title: 'Junior Camp', photoUrl: PHOTO })])
    expect(group).not.toContain('<img')
    expect(group).not.toContain(PHOTO)
    expect(group).toContain('>JC<')
    const direct = html([thread({ photoUrl: PHOTO })])
    expect(direct).toContain('<img')
    expect(direct).toContain('border-radius:9px')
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

  it('the search is a grey band with a 44px white input; the Requests entry is a flat row without a chevron', () => {
    const m = html([thread()])
    expect(m).toContain('role="search" class="border-b bg-muted px-4 py-1.5"')
    expect(m).toMatch(/id="chat-search"[^>]*h-11[^>]*bg-white/)
    expect(m).toContain('href="/messages?view=requests"')
    expect(m).toContain('bg-[#f3e6dd]')
    expect(m).not.toContain('lucide-chevron-right')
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
    expect(files.filter((f) => /shape="square"/.test(readFileSync(f, 'utf8'))).sort()).toEqual(['src/app/(app)/me/me-profile.tsx', 'src/app/(app)/me/page.tsx', 'src/components/chat/chat-list.tsx'])
  })
})
