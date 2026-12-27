import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { WhichDateButtons } from '@/app/(public)/s/[id]/which-date-buttons'

const sessions = [
  { id: 'ses_aaa111', startsAt: '2026-12-27T16:30:00-08:00', endsAt: '2026-12-27T17:45:00-08:00' },
  { id: 'ses_bbb222', startsAt: '2026-12-28T16:30:00-08:00', endsAt: '2026-12-28T17:45:00-08:00' },
] as never

describe('which-date buttons keep the picked player', () => {
  it('carries for= to every date and drops it when absent', () => {
    const html = renderToStaticMarkup(WhichDateButtons({ sessions, pickedId: 'ses_aaa111', timeZone: 'America/Los_Angeles', query: { from: '/find', for: 'ply_noah1' } }))
    expect(html).toContain('/s/ses_bbb222?sheet=1&amp;from=%2Ffind&amp;for=ply_noah1')
    const bare = renderToStaticMarkup(WhichDateButtons({ sessions, pickedId: 'ses_aaa111', timeZone: 'America/Los_Angeles', query: { from: '/find' } }))
    expect(bare).toContain('/s/ses_bbb222?sheet=1&amp;from=%2Ffind')
    expect(bare).not.toContain('for=')
  })
})
