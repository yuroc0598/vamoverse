import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const LAYER = "after:absolute after:inset-x-0 after:top-1/2 after:h-11 after:-translate-y-1/2 after:content-['']"
const src = (p: string) => readFileSync(p, 'utf8')

describe('small actions tap 44 high, look unchanged (264)', () => {
  it('field labels grow only where asked', () => {
    const field = src('src/components/ui/field.tsx')
    expect(field).toContain(`tap44 ? "relative text-sm font-medium ${LAYER}"`)
    expect(field).toContain('if (tap44) {')
    expect(src('src/app/(app)/sessions/[id]/session-manage.tsx')).toContain("label={hitting ? 'Add a player' : 'Add a student'}")
    expect(src('src/app/(app)/sessions/[id]/session-manage.tsx')).toContain('<CheckboxField label="Every week" checked={allFuture} onChange={(e) => setAllFuture(e.target.checked)} tap44 />')
    expect(src('src/components/session-invite-field.tsx')).toContain('onChange={(e) => setQuery(e.target.value)} tap44 />')
  })

  it('Announce keeps its row and taps 44', () => {
    expect(src('src/app/(app)/sessions/[id]/session-manage.tsx')).toContain(`relative flex w-full items-center justify-between py-2 text-sm text-muted-foreground disabled:opacity-50 ${LAYER}`)
  })

  it('bill pills tap 44', () => {
    const row = src('src/app/(app)/money/money-ledger-row.tsx')
    expect(row).toContain(`"relative h-9 min-h-0 rounded-full border-transparent bg-clay px-4 text-[15px] font-semibold text-white ${LAYER}"`)
    expect(row).toContain(`"relative h-9 min-h-0 rounded-full border-transparent bg-clay-50 px-4 text-[15px] font-semibold text-clay-700 ${LAYER}"`)
  })

  it('camp Edit, coach name and Remind tap 44', () => {
    const page = src('src/app/(app)/events/[id]/page.tsx')
    expect(page).toContain(`relative flex h-10 items-center rounded-full bg-white px-4 text-sm font-semibold text-[#335C4A] ${LAYER}`)
    expect(page).toContain(`relative flex items-center gap-1 font-medium ${LAYER}`)
    expect(src('src/app/(app)/events/[id]/signups.tsx')).toContain(`relative text-xs font-semibold text-[#335C4A] underline underline-offset-2 disabled:no-underline disabled:opacity-50 ${LAYER}`)
  })

  it('Proof grows both ways, public names grow tall', () => {
    expect(src('src/app/(public)/p/[slug]/provider-view.tsx')).toContain('after:absolute after:left-1/2 after:top-1/2 after:h-11 after:min-w-11 after:-translate-x-1/2 after:-translate-y-1/2')
    expect(src('src/app/(public)/e/[id]/page.tsx')).toContain(`relative hover:underline ${LAYER}`)
    expect(src('src/app/(public)/e/[id]/signup-form.tsx')).toContain(`relative underline ${LAYER}`)
    expect(src('src/app/(public)/s/[id]/book-panel.tsx')).toContain(`relative underline ${LAYER}`)
  })

  it('Week scope chips tap 44', () => {
    expect(src('src/components/calendar-day/day-scope.tsx')).toContain(`className: "relative ${LAYER}"`)
  })
})
