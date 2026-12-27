import { describe, expect, it } from 'vitest'
import { chatOwnDate } from '@/app/(app)/messages/[id]/page'

const row = (over = {}) => ({ date: '2026-12-02', threadId: null, sessionId: null, ...over })

describe('a date chat knows its date without ?date= (25)', () => {
  it('takes the chat’s own row, then its session, else nothing', () => {
    const dates = [row({ date: '2026-12-02', threadId: 'c_dec2', sessionId: 'ses_dec2' }), row({ date: '2026-12-09', threadId: 'c_dec9', sessionId: 'ses_dec9' })]
    expect(chatOwnDate(dates, 'c_dec2', 'ses_dec2', null, null)).toBe('2026-12-02')
    expect(chatOwnDate(dates, 'c_series', null, null, null)).toBeNull()
    expect(chatOwnDate([], 'c_dec2', 'ses_dec2', '2026-12-02T18:00:00-08:00', 'America/Los_Angeles')).toBe('2026-12-02')
    expect(chatOwnDate(null, 'c_dec2', 'ses_dec2', '2026-12-02T18:00:00-08:00', 'America/Los_Angeles')).toBe('2026-12-02')
    expect(chatOwnDate([], 'c_series', null, null, null)).toBeNull()
  })
})
