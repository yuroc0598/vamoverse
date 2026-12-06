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
  unread: 0, past: false, photoUrl: null, photoTiles: [], lastMessageMine: false, swipeLeft: 'mute', muted: false, ...over,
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

  it('a group without authorized tiles keeps its initials, and a group never borrows a photo from its own photoUrl', () => {
    const group = html([thread({ id: 'cnv_g', kind: 'group', title: 'Junior Camp', photoUrl: PHOTO })])
    expect(group).not.toContain('<img')
    expect(group).not.toContain(PHOTO)
    expect(group).not.toContain('data-thumb="group"')
    expect(group).toContain('>JC<')
    const direct = html([thread({ photoUrl: PHOTO })])
    expect(direct).toContain('<img')
    expect(direct).toContain('border-radius:7px')
  })

  it('a group with tiles shows the capped grid: real photos where the server gave one, anonymous tiles where it gave none', () => {
    const tile = (n: number) => `/api/photos/pho_${String(n).padStart(32, '0')}`
    const four = html([thread({ id: 'cnv_g', kind: 'offering', title: 'Clinic', photoTiles: [{ photoUrl: tile(1) }, { photoUrl: null }, { photoUrl: tile(3) }, { photoUrl: null }] })])
    expect(four).toContain('data-thumb="group"')
    expect(four).toContain('grid-cols-2 grid-rows-2')
    expect(four).toContain('width:48px;height:48px')
    expect((four.match(/<img/g) ?? []).length).toBe(2)
    expect((four.match(/data-tile="anonymous"/g) ?? []).length).toBe(2)
    expect(four).toContain(tile(1))
    expect(four).toContain(tile(3))
    expect(four).not.toContain('>CL<')
    const one = html([thread({ id: 'cnv_g', kind: 'event', title: 'Camp', photoTiles: [{ photoUrl: null }] })])
    expect(one).toContain('grid-cols-1 grid-rows-1')
    expect(one).toContain('data-tile="anonymous"')
    const direct = html([thread({ photoTiles: [{ photoUrl: tile(9) }] })])
    expect(direct).not.toContain('data-thumb="group"')
    expect(direct).not.toContain(tile(9))
  })

  it('the preview is the latest message with one Me marker only for the viewer’s own text, never the event subtitle; no message says so', () => {
    const group = (over: Record<string, unknown>) => html([thread({ id: 'cnv_g', kind: 'offering', title: 'Clinic', subtitle: 'Tue/Thu 4 PM · 6 kids', ...over })])
    const other = group({ lastMessage: 'Bring water', lastMessageMine: false })
    expect(other).toContain('Bring water')
    expect(other).not.toContain('Tue/Thu 4 PM')
    expect(other).not.toContain('Me: ')
    const mine = group({ lastMessage: 'See you there', lastMessageMine: true })
    expect(mine).toContain('Me: See you there')
    expect(mine.match(/Me: /g)).toHaveLength(1)
    const none = group({ lastMessage: null, lastMessageAt: null })
    expect(none).toContain('No messages yet')
    expect(none).not.toContain('Tue/Thu 4 PM')
    expect(html([thread({ lastMessage: 'Leo can bring his own racquet', lastMessageMine: true })])).toContain('Me: Leo can bring his own racquet')
  })

  it('a muted row keeps its unread count on the thumbnail and gains a quiet muted icon under the time; an unmuted row has none', () => {
    const muted = html([thread({ muted: true, unread: 4 })])
    expect(muted).toContain('>4</span>')
    expect(muted).toContain('bg-alert')
    expect(muted).toContain('lucide-bell-off')
    expect(muted).toContain('aria-label="Muted"')
    expect(html([thread({ muted: false, unread: 4 })])).not.toContain('lucide-bell-off')
  })

  it('the time is a quiet tabular value on the right and a row without a last message shows none', () => {
    expect(html([thread()])).toMatch(/self-stretch[^>]*tabular-nums[^>]*>\s*<span>[^<]*PM<\/span>/)
    expect(html([thread({ lastMessageAt: null })])).not.toMatch(/<span>[^<]*(AM|PM)<\/span>/)
  })

  it('puts the scheduled civil range in the trailing cell of dated current and past event rows, even without a message', () => {
    const eventDates = { startDate: '2026-12-30', endDate: '2027-01-02' }
    const dated = thread({ id: 'cnv_event', kind: 'event', title: 'Open', eventDates, muted: true, unread: 4 })
    const current = html([dated, thread({ id: 'cnv_direct', eventDates })])
    const eventRow = current.slice(current.indexOf('href="/messages/cnv_event"'), current.indexOf('href="/messages/cnv_direct"'))
    expect(eventRow).toMatch(/tabular-nums[^>]*><span class="[^"]*whitespace-normal[^"]*">Dec 30, 2026–Jan 2, 2027<\/span>/)
    expect(eventRow).toContain('Leo can bring his own racquet')
    expect(eventRow).toContain('>4</span>')
    expect(eventRow).toContain('aria-label="Muted"')
    expect(eventRow).not.toMatch(/<span>[^<]*PM<\/span>/)
    expect(current.slice(current.indexOf('href="/messages/cnv_direct"'))).toMatch(/<span>[^<]*PM<\/span>/)
    expect(html([{ ...dated, past: true, lastMessageAt: null }])).toContain('Dec 30, 2026–Jan 2, 2027')
  })

  it('keeps existing message time when an event has no valid scheduled dates', () => {
    for (const eventDates of [undefined, { startDate: '2026-02-29', endDate: '2026-03-02' }]) {
      const event = html([thread({ kind: 'event', eventDates })])
      expect(event).toMatch(/tabular-nums[^>]*><span>[^<]*PM<\/span>/)
      expect(event).not.toContain('whitespace-normal text-right')
    }
  })

  it('swipe and menu actions are unchanged: left read/unread, right mute, same labels', () => {
    const unread = html([thread({ unread: 2 })])
    expect(unread).toContain('Read')
    expect(html([thread()])).toContain('Unread')
    expect(html([thread()])).toContain('Mute')
    expect(html([thread({ swipeLeft: 'delete' })])).toContain('Delete')
  })

  it('the search is a 53px grey band with a search icon and the 44px bordered white input; the Requests entry is a flat 57px row without a chevron', () => {
    const m = html([thread()])
    expect(m).toContain('role="search" class="flex h-[53px] items-center gap-2 bg-[#f0f0f1] px-3.5 py-2 text-[#67686d]"')
    expect(m).toContain('lucide-search')
    expect(m).toMatch(/id="chat-search"[^>]*h-11 min-w-0 max-w-\[46rem\] flex-1 rounded-lg border border-\[#d9d9dd\] bg-white px-2\.5 py-\[7px\] text-base/)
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
    expect(page).toMatch(/\) : \(\s*<div className="flex items-center justify-between gap-3">\s*<PageTitle className="px-1">\{ME_TABS_COPY\.chat\}<\/PageTitle>\s*<NewMenu groups=\{adultGroupsCreationEnabled\(\)\} \/>/)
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

  it('only the Chat list (and its thumbnail), the Me profile band, My page and the Me kid rows opt in; every other screen keeps round avatars', async () => {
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
    expect(files.filter((f) => /shape="square"/.test(readFileSync(f, 'utf8'))).sort()).toEqual(['src/app/(app)/me/me-profile.tsx', 'src/app/(app)/players/[userId]/page.tsx', 'src/app/(app)/settings/family/family-hub.tsx', 'src/app/(app)/settings/profile/profile-rows.tsx', 'src/components/chat/chat-list.tsx', 'src/components/chat/thread-thumb.tsx', 'src/components/find/find-parts.tsx'])
  })
})
