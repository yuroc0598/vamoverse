import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const convo = readFileSync('src/app/(app)/messages/[id]/conversation.tsx', 'utf8')

describe('the first invite of a booking is the card, later ones a line (138)', () => {
  it('tracks the first message per invite', () => {
    expect(convo).toContain('const firstInviteMsg = useMemo(() => {')
    expect(convo).toContain("inviteOf(m.update)?.inviteId")
    expect(convo).toContain('if (!firstInviteMsg.has(m.id)) {')
  })

  it('draws the server text with the update link and the time, or nothing', () => {
    expect(convo).toContain('if (!laterInviteDrawsLine(invite.state)) return null')
    expect(convo).toContain('{m.body}')
    expect(convo).toContain('data-log="chat.updateAction"')
    expect(convo).toContain('{m.updateAction?.label ?? \'View invite\'}')
  })
})
