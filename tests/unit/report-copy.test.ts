import { describe, expect, it } from 'vitest'
import { CHAT_LIST_COPY, GROUP_REPORT_COPY } from '@/lib/format'

// Reporting never blocks: no Report-path string may tell the reporter the
// other person can't reach them (curly or straight quotes).
describe('report copy never claims a block', () => {
  it("says 'Report sent.'", () => {
    expect(CHAT_LIST_COPY.reported).toBe('Report sent.')
  })
  it('no report string mentions unreachable contact', () => {
    const texts = [CHAT_LIST_COPY.reported, ...Object.values(GROUP_REPORT_COPY ?? {})].flatMap((v) =>
      typeof v === 'string' ? [v] : [])
    for (const t of texts) expect(t).not.toMatch(/can.t reach you/i)
  })
})
