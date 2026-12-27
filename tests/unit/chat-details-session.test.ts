import { describe, expect, it } from 'vitest'
import { chatDetailsSession } from '@/app/(app)/messages/[id]/page'

const row = (over = {}) => ({ date: '2026-12-02', threadId: null, sessionId: null, past: false, ...over })

describe('lesson details opens the chat’s own date (85)', () => {
  const dates = [
    row({ date: '2026-12-02', threadId: 'c_dec2', sessionId: 'ses_dec2' }),
    row({ date: '2026-12-09', threadId: 'c_dec9', sessionId: 'ses_dec9' }),
  ]

  it('takes the chat’s own session first, even when the date list drops it', () => {
    const noDec2 = [row({ date: '2026-12-09', threadId: null, sessionId: 'ses_dec9' })]
    expect(chatDetailsSession(noDec2, '2026-12-02', 'c_dec2', 'ses_dec9', 'ses_dec2')).toBe('ses_dec2')
    expect(chatDetailsSession(noDec2, null, 'c_dec2', 'ses_dec9', 'ses_dec2')).toBe('ses_dec2')
  })

  it('takes the viewed date first, not the next session', () => {
    expect(chatDetailsSession(dates, '2026-12-02', 'c_series', 'ses_dec9')).toBe('ses_dec2')
  })

  it('falls back to the chat’s own row, then next, then the last past date', () => {
    expect(chatDetailsSession(dates, null, 'c_dec9', 'ses_other')).toBe('ses_dec9')
    expect(chatDetailsSession(dates, null, 'c_series', 'ses_dec9')).toBe('ses_dec9')
    const past = [row({ date: '2026-11-20', sessionId: 'ses_old', past: true }), row({ date: '2026-11-27', sessionId: 'ses_last', past: true })]
    expect(chatDetailsSession(past, null, 'c_series', null)).toBe('ses_last')
    expect(chatDetailsSession([], null, 'c_series', null)).toBeNull()
  })
})
