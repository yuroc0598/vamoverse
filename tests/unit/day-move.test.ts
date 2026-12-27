import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'
import { originBack } from '@/lib/return-origin'

const page = readFileSync('src/app/(app)/events/[id]/days/[dayId]/page.tsx', 'utf8')
const button = readFileSync('src/app/(app)/events/[id]/days/[dayId]/day-move-button.tsx', 'utf8')

describe('camp day move', () => {
  it('renders a Move button with the day target', () => {
    expect(page).toContain('<DayMoveButton eventId={id} dayId={dayId}')
    expect(page).toContain("detail.event.kind === 'camp'")
    expect(button).toContain("sessionKind: 'camp'")
    expect(button).toContain('repeats: false')
  })
  it('goes back to the chat it was opened from, else to the camp', () => {
    const camp = { href: '/events/evt_1', label: 'Back to the camp' }
    expect(originBack('/messages/cnv_1', camp)).toMatchObject({ href: '/messages/cnv_1' })
    expect(originBack(undefined, camp)).toBe(camp)
    expect(originBack('https://elsewhere.example', camp)).toBe(camp)
    expect(page).toContain('const origin = originBack(from, event)')
    expect(page).toContain('<Link href={back.href} className="text-sm underline">{back.label}</Link>')
  })
})
