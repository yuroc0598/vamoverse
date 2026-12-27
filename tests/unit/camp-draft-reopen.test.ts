import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const fresh = readFileSync('src/app/(app)/events/new/page.tsx', 'utf8')
const edit = readFileSync('src/app/(app)/events/[id]/edit/page.tsx', 'utf8')

describe('drafts reopen (43, 228)', () => {
  it('New camp opens the saved own draft', () => {
    expect(fresh).toContain("ask(listHostedEvents, { query: { scope: 'drafts', kind } })")
    expect(fresh).toContain("find((e) => e.role !== 'cohost')")
    expect(fresh).toContain('redirect(`/events/${draft.id}/edit`)')
  })

  it('draft edit reads New camp with the draft line', () => {
    expect(edit).toContain("event.status === 'draft' ? (event.kind === 'match' ? 'New tournament' : 'New camp') : 'Edit'")
    expect(edit).toContain('Draft · not visible to families')
    expect(edit).toContain('Draft · not visible to players')
  })
})
