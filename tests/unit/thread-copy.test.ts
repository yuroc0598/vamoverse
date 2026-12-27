import { describe, expect, it } from 'vitest'
import { THREAD_COPY, threadDetailsLabel } from '@/lib/format'
import { isDatedChatView } from '@/app/(app)/messages/[id]/page'

describe('threadDetailsLabel (76-12)', () => {
  it('names Event details everywhere', () => {
    expect(threadDetailsLabel('evt_1')).toBe('Event details')
    expect(threadDetailsLabel(null)).toBe('Event details')
    expect(THREAD_COPY.eventDetails).toBe('Event details')
    expect(THREAD_COPY.lessonDetails).toBe('Lesson details')
    expect(THREAD_COPY.settings).toBe('Settings')
  })

  it('calls the menu Details on dated chats (86)', () => {
    expect(isDatedChatView('2026-12-02', 'Doubles Clinic')).toBe(true)
    expect(isDatedChatView(null, 'Doubles Clinic · Wed Dec 2')).toBe(true)
    expect(isDatedChatView(null, 'Doubles Clinic')).toBe(false)
    expect(isDatedChatView(null, 'Weekend Hits')).toBe(false)
    expect(THREAD_COPY.details).toBe('Details')
  })
})
