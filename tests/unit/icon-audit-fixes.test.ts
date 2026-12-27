import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'

// Build-79 icon audit fixes: every row below is an audit verdict (W1-W5, I2, I3, I5 + hand-drawn chevron).
const read = (p: string) => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8')

describe('icon audit fixes (79-6)', () => {
  it('settings rows use meaning-matched icons (W1-W3, I3)', () => {
    const src = read('src/app/(app)/settings/page.tsx')
    expect(src).toContain('notifications: Bell')
    expect(src).toContain('password: KeyRound')
    expect(src).toContain('terms: ScrollText')
    expect(src).toContain('privacyPolicy: FileText')
    expect(src).toContain('delete: Trash2')
    expect(src).not.toMatch(/notifications: Settings[^a-z]/)
  })

  it('Me rows use history, wallet, students and whistle marks; paid hitting rows the tennis ball and lessons the racket (W4, W5, I2)', () => {
    const me = read('src/app/(app)/me/page.tsx')
    expect(me).toContain('icon: History')
    expect(me).toContain('icon: Wallet')
    expect(me).toContain('GraduationCap')
    expect(me).toContain('WhistleIcon')
    expect(me).not.toContain('CalendarDays')
    expect(me).not.toContain('CreditCard')
    const card = read('src/components/calendar-card.tsx')
    expect(card).toContain('SessionKindIcon')
    expect(card).not.toContain('CircleDot')
    expect(card).not.toContain('Zap')
    const glyphs = read('src/components/session-kind-icon.tsx')
    expect(glyphs).toContain('hitting: BallGlyph')
    expect(glyphs).toContain('lesson: RacketGlyph')
  })

  it('the chat + menu matches the side nav glyph (I5) and no icon is hand-drawn', () => {
    const menu = read('src/components/chat/new-menu.tsx')
    expect(menu).toContain('<MessageCircle className="h-4 w-4"')
    expect(menu).not.toContain('MessageSquare')
    const controls = read('src/components/emerald/controls.tsx')
    expect(controls).not.toContain('m5.5 6 6.5 12L18.5 6')
  })
})
