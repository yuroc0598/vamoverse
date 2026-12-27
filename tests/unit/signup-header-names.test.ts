import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const page = readFileSync('src/app/(app)/r/[id]/page.tsx', 'utf8')

describe('signup header names (163)', () => {
  it('names the children who are still signed up, and on a cancelled page only its own child', () => {
    expect(page).toContain('{d.ownLine ?? `${d.groupPlayers} · ${d.groupLine}`}')
    expect(page).not.toContain('billPlayers ?? r.playerName')
  })
})
