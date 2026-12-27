import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const convo = readFileSync('src/app/(app)/messages/[id]/conversation.tsx', 'utf8')

describe('the first join answer of a request is the card, later ones a line (285)', () => {
  it('tracks the first message per request', () => {
    expect(convo).toContain('const firstJoinMsg = useMemo(() => {')
    expect(convo).toContain('joinOf(m.update.join)?.requestId')
    expect(convo).toContain('if (!firstJoinMsg.has(m.id)) {')
  })

  it('draws the server text with the update link and the time', () => {
    expect(convo).toContain('{m.updateAction?.label ?? \'View booking\'}')
    expect(convo).toContain('data-log="chat.updateAction"')
  })
})
