import { describe, expect, it } from 'vitest'
import { THREAD_COPY, threadDetailsLabel } from '@/lib/format'

describe('threadDetailsLabel (76-12)', () => {
  it('names Event details on event threads, Lesson details elsewhere', () => {
    expect(threadDetailsLabel('evt_1')).toBe('Event details')
    expect(threadDetailsLabel(null)).toBe('Lesson details')
    expect(THREAD_COPY.eventDetails).toBe('Event details')
    expect(THREAD_COPY.lessonDetails).toBe('Lesson details')
    expect(THREAD_COPY.settings).toBe('Chat settings')
  })
})
