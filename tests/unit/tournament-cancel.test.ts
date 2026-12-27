import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const cancel = readFileSync('src/app/(app)/r/[id]/camp-day-cancel.tsx', 'utf8')
const page = readFileSync('src/app/(app)/r/[id]/page.tsx', 'utf8')

describe('tournament cancel', () => {
  it('uses spot words for tournaments', () => {
    expect(cancel).toContain('cancelSpotTitle(names[0]')
    expect(cancel).toContain('cancelOwnSpotTitle(eventTitle)')
    expect(cancel).toContain("{kind === 'tournament' ? 'Cancel spot' : 'Cancel'}")
    expect(cancel).toContain("Cancelled. ${coachFirst} is told.")
  })
  it('passes the kind and reddens a cancelled tournament', () => {
    expect(page).toContain("kind={e.kind === 'match' ? 'tournament' : 'camp'}")
    expect(page).toContain("(e.kind === 'match' && r.status === 'cancelled') ? 'danger'")
  })
})
