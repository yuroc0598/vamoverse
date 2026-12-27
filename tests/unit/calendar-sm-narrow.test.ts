import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const pane = readFileSync('src/app/(app)/calendar/page.tsx', 'utf8')
const family = readFileSync('src/app/(public)/b/[id]/move-request.tsx', 'utf8')
const coach = readFileSync('src/components/move-coach-panel.tsx', 'utf8')

describe('narrow menu with an entry open (letters)', () => {
  it('narrows the menu while the calendar entry pane is open', () => {
    expect(pane).toContain('<NarrowMenuWhileOpen />')
  })

  it('stacks Accept/Decline instead of cutting them', () => {
    for (const src of [family, coach]) {
      expect(src).toContain('flex flex-wrap gap-2')
      expect(src).toContain('min-w-[140px] flex-1')
      expect(src).not.toContain('grid grid-cols-2 gap-2')
    }
  })
})
