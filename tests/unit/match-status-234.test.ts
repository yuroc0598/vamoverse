import { describe, expect, it } from 'vitest'
import { MATCH_STATUS_LABELS } from '@/lib/events-format'

describe('234 unstarted match words', () => {
  it('names time and court', () => {
    expect(MATCH_STATUS_LABELS.pending).toBe('Time and court to be set')
  })
})
