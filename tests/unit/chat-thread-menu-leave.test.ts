import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'

const menu = readFileSync('src/components/chat/thread-menu.tsx', 'utf8')
const page = readFileSync('src/app/(app)/messages/[id]/page.tsx', 'utf8')

describe('thread menu leave and coach details (85, settings)', () => {
  it('offers Leave below Settings, grey with the booking reason when booked', () => {
    expect(menu).toContain('leave?: { threadId: string; canLeave: boolean }')
    expect(menu).toContain('data-log="thread.leave"')
    expect(menu).toContain('disabled={!leave.canLeave || leaving}')
    expect(menu).toContain('{I.leaveWait}')
    expect(menu).toContain('leaveThread')
    expect(menu).toContain("router.push('/messages')")
  })

  it('sends the coach to the date or event page with a way back', () => {
    expect(page).toContain("detailsHref = `/events/${thread.eventId}?from=")
    expect(page).toContain("detailsHref = `/sessions/${sessionId}?from=")
    expect(page).toContain('nextOccurrenceSessionId')
  })
})
