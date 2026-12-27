import { readFileSync } from 'fs'
import { describe, expect, it, vi } from 'vitest'

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }) }))
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }))

const { cancelDetailIcon } = await import('@/app/(app)/messages/[id]/conversation')
const { Bandage, Briefcase, CloudRain, Landmark, MoreHorizontal, Thermometer } = await import('lucide-react')

const convo = readFileSync('src/app/(app)/messages/[id]/conversation.tsx', 'utf8')
const page = readFileSync('src/app/(app)/messages/[id]/page.tsx', 'utf8')

describe('cancel lines say why (283)', () => {
  it('matches the reason icon by label, like the session page', () => {
    expect(cancelDetailIcon('Sick · Fever Tuesday night')).toBe(Thermometer)
    expect(cancelDetailIcon('Weather')).toBe(CloudRain)
    expect(cancelDetailIcon('Court availability')).toBe(Landmark)
    expect(cancelDetailIcon('Injury')).toBe(Bandage)
    expect(cancelDetailIcon('Work or school')).toBe(Briefcase)
    expect(cancelDetailIcon('Other')).toBe(MoreHorizontal)
    expect(cancelDetailIcon('Something else')).toBeNull()
  })

  it('carries the update detail from the server into the item, first load and later', () => {
    expect(readFileSync('src/app/(app)/messages/[id]/to-item.ts', 'utf8')).toContain('lessonRequest: m.update.lessonRequest ?? null, detail: m.update.detail ?? null } : null')
    expect(page).toContain('initial={messages.map((m) => toItem(m))}')
  })

  it('draws the detail with its icon below the line, in direct and group chats', () => {
    expect(convo.match(/\{m\.update\?\.detail && <UpdateDetailLine detail=\{m\.update\.detail\} \/>\}/g)).toHaveLength(2)
    expect(convo).toContain('text-[14px] text-[#61686B]')
  })
})
