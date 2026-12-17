import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'

// Build-79 icon audit fixes: every row below is an audit verdict (W1-W5, I2, I3, I5 + hand-drawn chevron).
const read = (p: string) => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8')

describe('icon audit fixes (79-6)', () => {
  it('settings rows use meaning-matched icons (W1-W3, I3)', () => {
    const src = read('src/app/(app)/settings/page.tsx')
    expect(src).toContain('notifications: Bell')
    expect(src).toContain('password: KeyRound')
    expect(src).toContain('legal: FileText')
    expect(src).toContain('delete: Trash2')
    expect(src).not.toMatch(/notifications: Settings[^a-z]/)
  })

  it('paid hitting rows use the training mark and money uses the card mark (W4, W5, I2)', () => {
    const me = read('src/app/(app)/me/page.tsx')
    expect(me).toContain('sessions: CalendarDays')
    expect(me).not.toContain('GraduationCap')
    expect(me).toContain('icon={CreditCard}')
    const card = read('src/components/calendar-card.tsx')
    expect(card).toContain('hitting: CircleDot')
    expect(card).not.toContain('Zap')
  })

  it('the chat + menu matches the side nav glyph (I5) and no icon is hand-drawn', () => {
    const menu = read('src/components/chat/new-menu.tsx')
    expect(menu).toContain('<MessageCircle className="h-4 w-4"')
    expect(menu).not.toContain('MessageSquare')
    const controls = read('src/components/emerald/controls.tsx')
    expect(controls).not.toContain('m5.5 6 6.5 12L18.5 6')
  })
})
