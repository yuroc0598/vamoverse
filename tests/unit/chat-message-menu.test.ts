import { describe, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }) }))
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }))

const { MessageMenu, QuoteLine, ReactionBadge } = await import('@/components/chat/message-menu')
import type { MenuMessage } from '@/components/chat/message-menu'

const message = (over: Record<string, unknown> = {}): MenuMessage => ({
  id: 'msg_1', body: 'See you at 4!', mine: false,
  can: { quote: true, react: true, edit: false, delete: false, pin: false, report: true },
  reactions: [], pinned: false, pinId: null, ...over,
} as MenuMessage)
const noop = () => undefined
const menu = (m: MenuMessage, over: Record<string, unknown> = {}) =>
  renderToStaticMarkup(createElement(MessageMenu, {
    threadId: 'c_1', chatBoundary: null, message: m, group: false, peerFirst: 'Maya',
    reportHref: '/messages/c_1/settings/report', onQuote: noop, onEdit: noop, onPin: noop, onChanged: noop, onClose: noop, ...over,
  }))

describe('message menu (304)', () => {
  it('another person’s message offers reactions plus Quote, Copy and Report', () => {
    const m = menu(message())
    expect(m).toContain('aria-label="Reactions"')
    expect(m).toContain('>Quote</button>')
    expect(m).toContain('>Copy</button>')
    expect(m).toContain('>Report</a>')
    expect(m).not.toContain('>Edit</button>')
    expect(m).not.toContain('>Delete</button>')
    expect(m).not.toContain('>Pin</button>')
  })

  it('your own message offers Quote, Copy, Edit and Delete, never Report', () => {
    const m = menu(message({ mine: true, can: { quote: true, react: true, edit: true, delete: true, pin: false, report: false } }))
    expect(m).toContain('>Quote</button>')
    expect(m).toContain('>Copy</button>')
    expect(m).toContain('>Edit</button>')
    expect(m).toContain('>Delete</button>')
    expect(m).not.toContain('>Report</a>')
  })

  it('the host gets Pin or Unpin', () => {
    const pin = menu(message({ can: { quote: true, react: true, edit: false, delete: false, pin: true, report: true } }))
    expect(pin).toContain('>Pin</button>')
    const unpin = menu(message({ can: { quote: true, react: true, edit: false, delete: false, pin: true, report: true }, pinned: true, pinId: 'pin_1' }))
    expect(unpin).toContain('>Unpin</button>')
  })

  it('without a message field only Copy and Report stay, with no reactions', () => {
    const m = menu(message({ can: { quote: false, react: false, edit: false, delete: false, pin: false, report: true } }))
    expect(m).not.toContain('aria-label="Reactions"')
    expect(m).toContain('>Copy</button>')
    expect(m).toContain('>Report</a>')
    expect(m).not.toContain('>Quote</button>')
  })

  it('a limited chat forces Copy and Report even when the flags allow more', () => {
    const m = menu(message({ can: { quote: true, react: true, edit: true, delete: true, pin: true, report: true } }), { limited: true })
    expect(m).not.toContain('aria-label="Reactions"')
    expect(m).toContain('>Copy</button>')
    expect(m).toContain('>Report</a>')
    expect(m).not.toContain('>Quote</button>')
    expect(m).not.toContain('>Delete</button>')
    const own = menu(message({ mine: true, can: { quote: true, react: true, edit: true, delete: true, pin: true, report: false } }), { limited: true })
    expect(own).toContain('>Copy</button>')
    expect(own).not.toContain('>Report</a>')
  })

  it('the menu sits next to the message with Delete in red', () => {
    const m = menu(message({ mine: true, can: { quote: true, react: true, edit: true, delete: true, pin: false, report: false } }), { at: { x: 100, y: 200 } })
    expect(m).toContain('role="menu"')
    expect(m).toContain('fixed z-50 w-[300px]')
    expect(m).toContain('text-emerald-pearl-alert-red')
    expect(m).not.toContain('>Close</button>')
  })

  it('your own reaction is marked in the menu', () => {
    const m = menu(message({ reactions: [{ emoji: '❤️', count: 2, mine: true }] }))
    expect(m).toContain('aria-pressed="true"')
  })
})

describe('reaction badge and quote line (304)', () => {
  it('the badge counts from two people on', () => {
    expect(renderToStaticMarkup(createElement(ReactionBadge, { emoji: '❤️', count: 1 }))).not.toContain('>1<')
    expect(renderToStaticMarkup(createElement(ReactionBadge, { emoji: '❤️', count: 2 }))).toContain('>2<')
  })

  it('the quote shows one line and names a deleted message', () => {
    const m = renderToStaticMarkup(createElement(QuoteLine, { name: 'Maya', oneLine: 'See you at 4!', deleted: false, mine: false, onOpen: noop }))
    expect(m).toContain('Maya')
    expect(m).toContain('See you at 4!')
    const gone = renderToStaticMarkup(createElement(QuoteLine, { name: 'Maya', oneLine: 'old', deleted: true, mine: true, onOpen: noop }))
    expect(gone).toContain('Message deleted')
  })
})
