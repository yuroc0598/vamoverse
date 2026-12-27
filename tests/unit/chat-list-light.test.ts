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
  renderToStaticMarkup(createElement(ChatList, { threads: threads as never, requests: req as never, timeZone: 'America/Los_Angeles', now: new Date('2026-12-24T16:00:00.000Z'), view, chatBoundary: null }))

describe('Chat list: r4 light rows', () => {
  it('rows are flat 74px links with a 48px round thumbnail, no chevron, one-line title and preview', () => {
    const m = html([thread()])
    expect(m).toMatch(/<a [^>]*min-h-\[74px\][^>]*gap-3 py-2[^>]*href="\/messages\/cnv_1"/)
    expect(m).toContain('width:48px;height:48px')
    expect(m).toContain('rounded-full')
    expect(m).toContain('text-[15.68px] leading-[1.35]')
    expect(m).toContain('text-[13px] leading-[1.45]')
    expect(m).not.toContain('lucide-chevron-right')
    expect(m).toContain('Dave Kim')
    expect(m).toContain('Leo can bring his own racquet')
  })

  it('the unread count sits on the thumbnail corner, keeps its number, and the title gets the heavier weight', () => {
    const m = html([thread({ unread: 3 })])
    const from = m.indexOf('<span class="relative shrink-0">')
    const wrap = m.slice(from, m.indexOf('<span class="min-w-0 flex-1">', from))
    expect(wrap).toContain('bg-emerald-pearl-alert-red')
    expect(wrap).toContain('absolute -right-1.5 -top-[5px]')
    expect(wrap).toContain('>3</span>')
    expect(wrap.indexOf('width:48px')).toBeLessThan(wrap.indexOf('>3</span>'))
    expect(m).toContain('font-[760]')
    const read = html([thread({ unread: 0 })])
    expect(read).not.toContain('bg-emerald-pearl-alert-red')
    expect(read).toMatch(/text-\[15\.68px\] leading-\[1\.35\] line-clamp-2 text-emerald-pearl-text-on-white font-semibold/)
    expect(read.slice(read.indexOf('href="/messages/cnv_1"'))).not.toContain('font-[760]')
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
    expect(direct).toContain('rounded-full')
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
    expect(muted).toContain('bg-emerald-pearl-alert-red')
    expect(muted).toContain('lucide-bell-off')
    expect(muted).toContain('aria-label="Muted"')
    expect(html([thread({ muted: false, unread: 4 })])).not.toContain('lucide-bell-off')
  })

  it('the time is a quiet tabular value on the right and a row without a last message shows none', () => {
    expect(html([thread()])).toMatch(/self-stretch[^>]*tabular-nums[^>]*>\s*<span>[^<]*PM<\/span>/)
    expect(html([thread({ lastMessageAt: null })])).not.toMatch(/<span>[^<]*(AM|PM)<\/span>/)
  })

  it('shows the message time on event rows, never the scheduled range (296)', () => {
    const eventDates = { startDate: '2026-12-30', endDate: '2027-01-02' }
    const dated = thread({ id: 'cnv_event', kind: 'event', title: 'Open', eventDates, muted: true, unread: 4 })
    const current = html([dated, thread({ id: 'cnv_direct', eventDates })])
    const eventRow = current.slice(current.indexOf('href="/messages/cnv_event"'), current.indexOf('href="/messages/cnv_direct"'))
    expect(eventRow).toMatch(/tabular-nums[^>]*><span>[^<]*PM<\/span>/)
    expect(eventRow).not.toContain('Dec 30, 2026')
    expect(eventRow).toContain('Leo can bring his own racquet')
    expect(eventRow).toContain('>4</span>')
    expect(eventRow).toContain('aria-label="Muted"')
    expect(current.slice(current.indexOf('href="/messages/cnv_direct"'))).toMatch(/<span>[^<]*PM<\/span>/)
    expect(html([{ ...dated, past: true, lastMessageAt: null }])).not.toContain('Dec 30, 2026')
  })

  it('keeps existing message time when an event has no valid scheduled dates', () => {
    for (const eventDates of [undefined, { startDate: '2026-02-29', endDate: '2026-03-02' }]) {
      const event = html([thread({ kind: 'event', eventDates })])
      expect(event).toMatch(/tabular-nums[^>]*><span>[^<]*PM<\/span>/)
      expect(event).not.toContain('whitespace-normal text-right')
    }
  })

  it('a pinned chat keeps its green row with the grip at the right instead of the time', () => {
    const m = html([thread({ pinned: true })])
    expect(m).toContain('bg-[#E8F6EF]')
    expect(m).toContain('data-log="chat.pinHandle"')
    expect(m.indexOf('data-log="chat.pinHandle"')).toBeGreaterThan(m.indexOf('href="/messages/cnv_1"'))
    expect(m).not.toMatch(/<span>[^<]*PM<\/span>/)
    expect(m).not.toContain('>Pinned<')
  })

  it('swipe and menu actions are unchanged: left read/unread, right mute, same labels', () => {
    const unread = html([thread({ unread: 2 })])
    expect(unread).toContain('Read')
    expect(html([thread()])).toContain('Unread')
    expect(html([thread()])).toContain('Mute')
    expect(html([thread({ swipeLeft: 'delete' })])).toContain('Delete')
  })

  it('the search is the white field with a search icon in the header controls; the Requests card is gone from the chat list', () => {
    const m = html([thread()])
    expect(m).toContain('<div role="search">')
    expect(m).toContain('lucide-search')
    expect(m).toMatch(/class="min-h-11 w-full rounded-xl border border-emerald-pearl-line bg-white py-\[7px\] pl-10 pr-2\.5[^"]*"[^>]*id="chat-search"/)
    expect(m).not.toContain('/messages?view=requests')
    expect(m).not.toContain('lucide-chevron-right')
  })

  it('the hairline under each row is full width in the r6 Mint line colour', () => {
    const m = html([thread()])
    expect(m).toContain('after:left-0')
    expect(m).toContain('after:bg-emerald-pearl-jade-mint/30')
    expect(m).not.toContain('after:left-[74px]')
  })

  it('the Requests view has no search field and carries Back in its green header', () => {
    const person = { requestId: 'rq_1', note: null, person: { name: 'Sam Okafor', username: 'sam', roleLabel: 'Player', photoUrl: null } }
    const req = html([thread()], 'requests', { incoming: [person], outgoing: [] })
    expect(req).not.toContain('role="search"')
    expect(req.match(/chat\.requestsBack/g)).toHaveLength(1)
    expect(req).toContain('lucide-chevron-left')
    expect(req).toContain('Sam Okafor')
  })

  it('the pin slot puts the BE1 To do entry first in the sheet, above every thread row, and is absent when not passed', () => {
    const withPin = renderToStaticMarkup(createElement(ChatList, { threads: [thread()] as never, requests: requests as never, timeZone: 'America/Los_Angeles', now: new Date('2026-12-24T16:00:00.000Z'), view: 'chat', pin: createElement('a', { id: 'todo-pin', href: '/messages/todo' }, 'To do'), chatBoundary: null }))
    const at = (needle: string) => withPin.indexOf(needle)
    expect(at('id="todo-pin"')).toBeGreaterThan(-1)
    expect(at('id="todo-pin"')).toBeLessThan(at('href="/messages/cnv_1"'))
    expect(withPin.match(/id="todo-pin"/g)).toHaveLength(1)
    expect(html([thread()])).not.toContain('todo-pin')
    expect(withPin).not.toContain('>Past<')
  })

  it('the Chat and Requests pages hand the title and the New menu with the pending count to the shared Emerald page', async () => {
    const { readFileSync } = await import('fs')
    const page = readFileSync('src/app/(app)/messages/page.tsx', 'utf8')
    expect(page).toContain('title={requestsView ? CHAT_LIST_COPY.requests : ME_TABS_COPY.chat}')
    expect(page).toContain('<NewMenu groups={adultGroupsCreationEnabled()} pendingInvitations={requests.incoming.length} />')
    expect(page).not.toContain('PageTitle')
  })

  it('section labels are the shared sheet headings, and there is no Past section: ended chats stay in the one list', () => {
    const past = html([thread(), thread({ id: 'cnv_p', title: 'Old Camp', past: true })])
    expect(past).not.toContain('>Past<')
    expect(past).toContain('Old Camp')
    expect((past.match(/<ul aria-label=/g) ?? []).length).toBe(1)
    const person = { requestId: 'rq_1', note: null, person: { name: 'Sam Okafor', username: 'sam', roleLabel: 'Player', photoUrl: null } }
    const req = html([], 'requests', { incoming: [person], outgoing: [person] })
    expect((req.match(/<h2 class="pb-1\.5 pt-4 text-\[13px\] font-bold/g) ?? []).length).toBe(2)
    expect(req).toContain('width:44px;height:44px')
    expect(req).toContain('rounded-full')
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

  it('a needs-answer thread shows the 9pt orange dot under the time, read or unread; others show none', () => {
    const dot = html([thread({ needsAction: true })])
    expect(dot).toContain('aria-label="Needs your answer"')
    expect(dot).toContain('bg-[#D9730D]')
    expect(dot.indexOf('bg-[#D9730D]')).toBeGreaterThan(dot.indexOf('2026'))
    const read = html([thread({ needsAction: true, unread: 0 })])
    expect(read).toContain('bg-[#D9730D]')
    expect(read).not.toContain('bg-emerald-pearl-alert-red')
    expect(html([thread()])).not.toContain('bg-[#D9730D]')
  })

  it('only the Chat list and its thumbnail opt in to square; every other screen keeps round avatars', async () => {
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
    expect(files.filter((f) => /shape="square"/.test(readFileSync(f, 'utf8'))).sort()).toEqual([])
  })

  it('two chats with the same name show @username on both titles, single names stay plain (302)', () => {
    const a = thread({ id: 'cnv_a', subtitle: null, username: 'davekim', showUsername: true })
    const b = thread({ id: 'cnv_b', subtitle: null, username: 'davekim2', showUsername: true })
    const m = html([a, b, thread({ id: 'cnv_c', title: 'Maya Chen', subtitle: null })])
    expect(m).toContain('Dave Kim · @davekim')
    expect(m).toContain('Dave Kim · @davekim2')
    expect(m).toContain('Maya Chen')
    expect(m).not.toContain('Maya Chen · @')
  })
})
