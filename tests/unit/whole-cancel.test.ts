import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const flow = readFileSync('src/app/(app)/r/[id]/camp-day-cancel.tsx', 'utf8')
const actions = readFileSync('src/app/(app)/r/[id]/registration-actions.tsx', 'utf8')

describe('whole sign-up cancel', () => {
  it('asks the bulk preview and cancels in bulk', () => {
    expect(flow).toContain('previewCancelRegistrations')
    expect(flow).toContain('cancelRegistrations')
  })
  it('titles the question per 1b', () => {
    expect(flow).toContain("Cancel this sign-up?")
    expect(flow).toContain('’s sign-up?')
  })
  it('labels the free button Cancel sign-up', () => {
    expect(flow).toContain("money.freeBecause ? 'Cancel sign-up'")
  })
  it('opens the flow from camps only', () => {
    expect(actions).toContain('WholeCancelFlow')
    expect(actions).toContain('Cancel sign-up')
  })
})
