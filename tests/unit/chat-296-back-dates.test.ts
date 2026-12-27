import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const convo = readFileSync('src/app/(app)/messages/[id]/conversation.tsx', 'utf8')
const lesson = readFileSync('src/components/lesson-card.tsx', 'utf8')
const eventPage = readFileSync('src/app/(app)/events/[id]/page.tsx', 'utf8')
const body = readFileSync('src/components/chat/thread-row-body.tsx', 'utf8')

describe('back from a card lands in the chat where Alex left it (296)', () => {
  it('every link out of a chat carries the chat with the message anchor', () => {
    expect(convo).toContain('const fromChatFor = (id: string) => `${fromChat}#msg-${id}`')
    expect(convo).toContain('withFrom(m.updateAction.path, fromChatFor(m.id))')
    expect(convo).toContain('withFrom(`/moves/${change.changeId}/answers`, fromChat)')
    expect(convo).toContain('fromPath={fromChatFor(m.id)}')
    expect(lesson).toContain('withFrom(`/b/${bookingId}`, fromPath)')
  })

  it('the chat scrolls back to the anchored message once, search jumps win', () => {
    expect(convo).toContain("if (!hash.startsWith('#msg-')) return")
    expect(convo).toContain('hashJumped')
    expect(convo).toContain('if (hashJumped.current || anchorId) return')
  })

  it('jumps again when React runs the effects a second time, as npm run dev does', () => {
    const reset = convo.indexOf('useEffect(() => () => { hashJumped.current = false }, [])')
    expect(reset).toBeGreaterThan(convo.indexOf('const hashJumped = useRef(false)'))
    expect(reset).toBeLessThan(convo.indexOf('hashJumped.current = true'))
  })

  it('event details keep lessons, calendar and money, and take any other from', () => {
    expect(eventPage).toContain('validLessonsOrigin(from) ? lessonsBack(from) : originBack(from, lessonsBack(undefined))')
  })
})

describe('camps and tournaments keep their dates under the time (296)', () => {
  it('plain rows fetch the event badge, card rows keep their own', () => {
    expect(body).toContain('<EventDatesBadge threadId={thread.id} chatBoundary={chatBoundary} />')
    expect(body).toContain("thread.kind === 'event' && chatBoundary !== undefined")
  })
})
