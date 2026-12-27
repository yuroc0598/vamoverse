import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const store = readFileSync('src/components/layout/narrow.tsx', 'utf8')
const page = readFileSync('src/app/(app)/messages/[id]/page.tsx', 'utf8')
const list = readFileSync('src/components/chat/chat-list.tsx', 'utf8')
const series = readFileSync('src/components/chat/series-thread-row.tsx', 'utf8')
const GREEN = 'bg-[#E8F6EF] shadow-[inset_3px_0_0_#4F7463]'

describe('the menu narrows while a chat stands beside the list (letters-1)', () => {
  it('the split view mounts the narrow switch through the shared call', () => {
    expect(page).toContain("import { NarrowMenuWhileSplit } from '@/components/layout/narrow'")
    expect(page).toContain('<NarrowMenuWhileSplit />')
    expect(store).toContain('export function NarrowMenuWhileSplit()')
    expect(store).toContain('setNarrowMenu(mq.matches)')
  })

  it('switches only from 768 px on and clears when the chat closes or the page is left', () => {
    expect(store).toContain("window.matchMedia('(min-width: 768px)')")
    expect(store).toContain("mq.addEventListener('change', sync)")
    expect(store).toContain('mq.removeEventListener')
    expect(store).toContain('setNarrowMenu(false)')
  })
})

describe('the open chat keeps its green over the whole row (letters-1)', () => {
  it('pinned rows carry the green on the wrapper, so the dots sit inside it', () => {
    expect(list).toContain(`pinned && t.id === activeId && '${GREEN}'`)
    expect(series).toContain(`pin?.pinned && active && '${GREEN}'`)
  })

  it('the row itself keeps the green only when it is not pinned', () => {
    expect(list).toContain(`!pinned && t.id === activeId && '${GREEN}'`)
    expect(series).toContain(`!pin?.pinned && active && '${GREEN}'`)
  })
})
