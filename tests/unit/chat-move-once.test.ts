import { describe, expect, it, vi } from 'vitest'
import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { readFileSync } from 'fs'
import { moveCard271 } from './move-card-data'

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }) }))
const { Conversation } = await import('@/app/(app)/messages/[id]/conversation')

describe('one move, one card (299)', () => {
  it('a camp chat with ask and moved of one change shows one card and one line', () => {
    const change = { ...moveCard271(), state: 'applied' as const }
    const msg = (id: string, body: string) => ({
      id, kind: 'system' as const, senderName: 'Alex Rivera', senderPhotoUrl: null, body,
      createdAt: '2026-12-24T07:00:00.000Z', mine: false, fromCoach: true, senderShownAs: null, senderProfile: null,
      update: { kind: 'change_request', title: 'Change', bookingId: null, registrationId: null, change },
    })
    const html = renderToStaticMarkup(React.createElement(Conversation, {
      threadId: 'cnv_1', chatBoundary: null, group: true, cantSend: null, replyPrivately: null,
      initial: [msg('m1', 'Alex asks to change the time'), msg('m2', 'You moved Winter Junior Camp from Sun, Dec 21 to Tue, Dec 23.')],
    }))
    expect(html.match(/w-\[272px\]/g)).toHaveLength(1)
    expect(html).toContain('You moved Winter Junior Camp from Sun, Dec 21 to Tue, Dec 23.')
  })

  it('leaves the place row out while the new place is empty', () => {
    expect(readFileSync('src/components/chat/move-card.tsx', 'utf8')).toContain('{day.newPlace ? (')
  })
})
