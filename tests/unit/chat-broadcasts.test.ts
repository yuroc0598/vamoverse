import { describe, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }) }))
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }))

const { broadcastBar, broadcastChatTag, broadcastDeleteLine, broadcastEditExplainer, broadcastEditTitle, broadcastLateLine, broadcastReachCount, broadcastUnreached, changedLine, childrenLine, firstNameOf, groupContinueError, groupNotInLine, groupSendCopy, joinNames, notSentLine, recipientsCount, refusalToast, sendRouteFor, sentLine, sentPartialToast, sentToast, sendSets, splitAudience, uniqueRecipients, unsentNames } = await import('@/lib/broadcasts')
const { ApiError } = await import('@/lib/api')
const { BroadcastPin } = await import('@/components/chat/broadcast-pin')
const { BroadcastRecipients } = await import('@/components/chat/broadcast-recipients')
const { AllStudentsView } = await import('@/components/chat/all-students-view')
const { Conversation } = await import('@/app/(app)/messages/[id]/conversation')

const person = (userId: string, name: string, active = true, connected = true, children: { playerId: string; name: string }[] = []) => ({ userId, name, username: userId, photoUrl: null, connected, children, active })
const A = person('a', 'Ana Silva')
const B = person('b', 'Raj Mehta')
const C = person('c', 'Zoe Park', false, false)

describe('broadcast copy (286, 293)', () => {
  it('joins names with and', () => {
    expect(joinNames(['Ana Silva'])).toBe('Ana Silva')
    expect(joinNames(['Ana Silva', 'Raj Mehta'])).toBe('Ana Silva and Raj Mehta')
    expect(joinNames(['A', 'B', 'C'])).toBe('A, B and C')
    expect(childrenLine([{ name: 'Ava' }, { name: 'Leo' }])).toBe('Ava and Leo')
    expect(childrenLine([])).toBeNull()
    expect(firstNameOf('Ana Silva')).toBe('Ana')
  })

  it('labels the bar: one, all, some', () => {
    expect(broadcastBar([A], 21, 'Ana', 'students')).toBe('Message to Ana')
    expect(broadcastBar([A, B], 2, '', 'students')).toBe('Broadcast to all 2 students')
    expect(broadcastBar([A], 1, 'Ana', 'players')).toBe('Message to Ana')
    expect(broadcastBar([A, B], 21, '', 'students')).toBe('Broadcast to 2 of 21 students')
    expect(recipientsCount(20, 21)).toBe('20 of 21')
  })

  it('labels sent lines and toasts', () => {
    expect(sentLine(21, 0)).toBe('sent to 21')
    expect(sentLine(19, 2)).toBe('sent to 19 of 21')
    expect(notSentLine(['Ana Silva', 'Raj Mehta'])).toBe('Not sent: Ana Silva and Raj Mehta')
    expect(notSentLine([])).toBeNull()
    expect(sentToast(21, null)).toBe('Sent to 21 people.')
    expect(sentToast(1, null)).toBe('Sent to 1 person.')
    expect(sentToast(20, "Alex's players")).toBe("Sent to 20 people in Alex's players.")
    expect(sentPartialToast(19, 21)).toBe('Sent to 19 of 21 people. 2 not sent.')
    expect(changedLine(21, 21, null)).toBe('Changed for all 21 people.')
    expect(changedLine(20, 21, null)).toBe('Changed for 20 of 21 people.')
    expect(changedLine(1, 1, 'Maya')).toBe('Changed for Maya.')
    expect(changedLine(1, 21, 'Maya')).toBe('Changed for Maya.')
    expect(changedLine(1, 21, 'Maya Chen')).toBe('Changed for Maya.')
  })

  it('splits the audience and computes send sets', () => {
    expect(splitAudience([A, B, C])).toEqual({ active: [A, B], former: [C] })
    expect(sendSets(new Set(['a', 'c']), [A, B, C])).toEqual({ excludedUserIds: ['b'], includedUserIds: ['c'] })
    expect(sendSets(new Set(['a', 'b']), [A, B, C])).toEqual({ excludedUserIds: [], includedUserIds: [] })
  })

  it('blocks a group nobody connected can join', () => {
    expect(groupSendCopy([], 3)).toEqual({ sub: 'Everyone sees the replies.', possible: true })
    expect(groupSendCopy(['Ana'], 3)).toEqual({ sub: "Everyone sees the replies. Not possible for Ana: you aren’t connected.", possible: true })
    expect(groupSendCopy(['Ana', 'Raj'], 2).possible).toBe(false)
    expect(groupSendCopy(['Ana', 'Raj'], 2).sub).toContain('either of them')
    expect(groupSendCopy(['A', 'B', 'C'], 3).sub).toContain('any of them')
  })

  it('routes one person to their own chat, two or all to the choice, never a group of one (293)', () => {
    expect(sendRouteFor(1)).toBe('solo')
    expect(sendRouteFor(2)).toBe('ask')
    expect(sendRouteFor(21)).toBe('ask')
    expect(uniqueRecipients([A, A, B])).toEqual([A, B])
    expect(groupContinueError(0)).toBe('Pick at least two people for a group.')
    expect(groupContinueError(1)).toBe('Pick at least two people for a group.')
    expect(groupContinueError(2)).toBeNull()
    expect(unsentNames({ failed: [], gone: [{ userId: 'a', name: 'Ana Silva' }] })).toEqual(['Ana Silva'])
    expect(notSentLine(unsentNames({ failed: [{ userId: 'a', name: 'Ana Silva' }], gone: [] }))).toBe('Not sent: Ana Silva')
  })

  it('names the picked when the server says nobody is left, keeps other refusals word for word (293)', () => {
    const gone = new ApiError('Pick at least one person.', 400, 'invalid_input', { reason: 'no_recipients' })
    expect(refusalToast(gone, [{ userId: 'a', name: 'Ana Silva' }])).toBe('Not sent: Ana Silva')
    expect(refusalToast(gone, [])).toBe('Not sent.')
    const other = new ApiError('Name the group.', 400, 'invalid_input', { reason: 'name_invalid' })
    expect(refusalToast(other, [{ userId: 'a', name: 'Ana Silva' }])).toBe('Name the group.')
    expect(refusalToast(new Error('Down.'), [{ userId: 'a', name: 'Ana Silva' }])).toBe('Down.')
    expect(refusalToast(null, [{ userId: 'a', name: 'Ana Silva' }])).toBe('Something went wrong.')
  })

  it('names who lost the connection when the group send refuses them (293)', () => {
    const to = [{ userId: 'a', name: 'Ana Silva' }, { userId: 'b', name: 'Raj Mehta' }]
    const left = new ApiError('Some people can’t be in a group yet.', 422, 'invalid_input', { reason: 'broadcast_group_unconnected', userIds: ['b'] })
    expect(refusalToast(left, to)).toBe('Not possible for Raj: you aren’t connected.')
    expect(refusalToast(new ApiError('Some people can’t be in a group yet.', 422, 'invalid_input', { reason: 'broadcast_group_unconnected', userIds: ['a', 'b'] }), to)).toBe('Not possible for Ana and Raj: you aren’t connected.')
    expect(refusalToast(new ApiError('Some people can’t be in a group yet.', 422, 'invalid_input', { reason: 'broadcast_group_unconnected', userIds: ['z'] }), to)).toBe('Some people can’t be in a group yet.')
    expect(refusalToast(new ApiError('Some people can’t be in a group yet.', 422, 'invalid_input', { reason: 'broadcast_group_unconnected' }), to)).toBe('Some people can’t be in a group yet.')
  })

  it('names the unconnected in full on the group pick page, nothing when all are connected (293)', () => {
    expect(groupNotInLine(['Maya Chen'])).toBe('Everyone sees the replies. Not in it: Maya Chen, because you’re not connected.')
    expect(groupNotInLine(['Maya Chen', 'Rae Outsider'])).toBe('Everyone sees the replies. Not in it: Maya Chen and Rae Outsider, because you’re not connected.')
    expect(groupNotInLine([])).toBe('Everyone sees the replies.')
    expect(groupSendCopy(['Maya'], 21).possible).toBe(true)
    expect(groupSendCopy([], 21).possible).toBe(true)
    expect(groupSendCopy(Array.from({ length: 21 }, (_, i) => `P${i}`), 21).possible).toBe(false)
  })
})

describe('broadcast views (286, 293)', () => {
  it('pins the row on the chat list', () => {
    const m = renderToStaticMarkup(createElement(BroadcastPin, { title: 'All students', preview: 'Broadcast to all 21 students' }))
    expect(m).toContain('All students')
    expect(m).toContain('Broadcast to all 21 students')
    expect(m).toContain('/messages/students')
  })

  it('lists current and former students with checks', () => {
    const noop = () => undefined
    const m = renderToStaticMarkup(createElement(BroadcastRecipients, { audience: [A, B, C], selected: new Set(['a']), max: 2, word: 'students', onToggle: noop, onDone: noop }))
    expect(m).toContain('1 of 2')
    expect(m).toContain('Ana Silva')
    expect(m).toContain('Raj Mehta')
    expect(m).toContain('Former students')
    expect(m).toContain('Zoe Park')
    expect(m).toContain('aria-checked="true"')
    expect(m).toContain('>Done</button>')
  })

  it('shows the bar, empty state and composer', () => {
    const m = renderToStaticMarkup(createElement(AllStudentsView, { audience: [A, B], initialItems: [], players: false, chatBoundary: null, zone: 'UTC' }))
    expect(m).toContain('Broadcast to all 2 students')
    expect(m).toContain('No broadcasts yet')
    expect(m).toContain('Message everyone')
    expect(m).toContain('>Send</button>')
  })

  it('shows sent rows with counts and retry', () => {
    const items = [
      { id: 'x', body: 'Courts are wet today.', mode: 'private', threadId: null, createdAt: '2026-12-24T00:25:00Z', editedAt: null, deleted: false, sent: 19, failed: 2, gone: 0 },
      { id: 'y', body: 'Old one.', mode: 'private', threadId: null, createdAt: '2026-12-23T00:25:00Z', editedAt: null, deleted: true, sent: 2, failed: 0, gone: 0 },
    ] as never
    const m = renderToStaticMarkup(createElement(AllStudentsView, { audience: [A, B], initialItems: items, players: false, chatBoundary: null, zone: 'UTC' }))
    expect(m).toContain('Courts are wet today.')
    expect(m).toContain('sent to 19 of 21')
    expect(m).toContain('Try again')
    expect(m).toContain('Message deleted')
  })
})

describe('group pick leaves the unconnected out (293)', () => {
  it('source: picked and listed are the connected, the others named in full above', async () => {
    const { readFileSync } = await import('fs')
    const view = readFileSync('src/components/chat/all-students-view.tsx', 'utf8')
    expect(view).toContain('setGroupPicked(new Set(ask.to.filter((r) => r.connected).map((r) => r.userId)))')
    expect(view).toContain('{ask.to.filter((r) => r.connected).map((r) => (')
    expect(view).toContain('{groupOut && <p className="text-sm text-emerald-pearl-readable">{groupOut}</p>}')
  })
})

describe('late chats after a change (286)', () => {
  const item = (over: Record<string, unknown> = {}) => ({
    id: 'b1', body: 'Rain plan', mode: 'private', threadId: null, createdAt: '2026-12-24T00:25:00Z',
    editedAt: null, deleted: false, sent: 21, failed: 0, gone: 0, ...over,
  })

  it('the list names how many have the new state, edited or deleted', () => {
    expect(broadcastLateLine(item({ editedAt: '2026-12-24T01:00:00Z', late: 1 }))).toBe('edited for 20 of 21')
    expect(broadcastLateLine(item({ deleted: true, late: 1 }))).toBe('deleted for 20 of 21')
    expect(broadcastLateLine(item({ editedAt: '2026-12-24T01:00:00Z', late: 0 }))).toBeNull()
    expect(broadcastLateLine(item({ editedAt: '2026-12-24T01:00:00Z' }))).toBeNull()
    expect(broadcastLateLine(item({ late: 1 }))).toBeNull()
  })

  it('a deleted message hides the failed line and keeps only Delete on its menu', async () => {
    const { readFileSync } = await import('fs')
    const view = readFileSync('src/components/chat/all-students-view.tsx', 'utf8')
    expect(view).toContain('{item.failed > 0 && !item.deleted && (')
    expect(view).toContain('{sentBad.length > 0 && !sentItem.deleted && (')
    expect(view).toContain('{(!item.deleted || late !== null) && (')
    expect(view).toContain('{!menuFor.deleted && (')
  })

  it('the delete question names who still has it', async () => {
    const { readFileSync } = await import('fs')
    const view = readFileSync('src/components/chat/all-students-view.tsx', 'utf8')
    expect(view).toContain('You deleted it for ${done} of ${sent.length}')
    expect(view).toContain('This deletes it for ${joinNames(stale.map((d) => firstNameOf(d.name)))}, too.')
  })

  it('a stale delivery reads Earlier text, or Not deleted once taken back', async () => {
    const { readFileSync } = await import('fs')
    const view = readFileSync('src/components/chat/all-students-view.tsx', 'utf8')
    expect(view).toContain("!delivery.current ? (deleted ? 'Not deleted' : 'Earlier text') : ''")
  })

  it('the 1:1 chat tags the stale message for the sender only', () => {
    expect(broadcastChatTag('All students', false, false)).toBe(' · All students')
    expect(broadcastChatTag('All students', true, false)).toBe(' · All students · Earlier text')
    expect(broadcastChatTag('All students', true, true)).toBe(' · All students · Deleted for the others')
    const msg = (current: boolean | undefined, deleted: boolean, mine: boolean) => ({
      id: 'm1', kind: 'text' as const, senderName: 'Alex', senderPhotoUrl: null, body: 'Rain plan',
      createdAt: '2026-12-04T07:00:00.000Z', mine, fromCoach: true, senderShownAs: 'real', senderProfile: null,
      broadcast: { id: 'b1', deleted, current },
    })
    const props = { threadId: 'cnv_1', chatBoundary: null, group: false, cantSend: null, replyPrivately: null }
    const stale = renderToStaticMarkup(createElement(Conversation, { ...props, initial: [msg(false, false, true)] }))
    expect(stale).toContain('All students · Earlier text')
    const gone = renderToStaticMarkup(createElement(Conversation, { ...props, initial: [msg(false, true, true)] }))
    expect(gone).toContain('All students · Deleted for the others')
    const fresh = renderToStaticMarkup(createElement(Conversation, { ...props, initial: [msg(true, false, true)] }))
    expect(fresh).not.toContain('Earlier text')
    const theirs = renderToStaticMarkup(createElement(Conversation, { ...props, initial: [msg(false, false, false)] }))
    expect(theirs).not.toContain('All students')
  })

  it('a deleted broadcast loses Edit in the menu', async () => {
    const { readFileSync } = await import('fs')
    const conv = readFileSync('src/app/(app)/messages/[id]/conversation.tsx', 'utf8')
    expect(conv).toContain('can: found.broadcast?.deleted ? { ...can, edit: false } : can')
  })

  it('the edit question names the now-text and who is behind, and the field starts there', () => {
    expect(broadcastEditExplainer('All students', 'Dry plan', [])).toBe('You sent it from All students.')
    expect(broadcastEditExplainer('All students', 'Dry plan', ['Maya'])).toBe('You sent it from All students. The text is now “Dry plan”. Maya has an earlier one.')
    expect(broadcastEditExplainer('All students', 'Dry plan', ['Maya', 'Raj'])).toBe('You sent it from All students. The text is now “Dry plan”. Maya and Raj have earlier ones.')
    expect(broadcastDeleteLine(21, null, [])).toBe('It’s deleted for all 21 people.')
    expect(broadcastDeleteLine(1, 'Maya Chen', [])).toBe('It’s deleted for Maya Chen.')
    expect(broadcastDeleteLine(21, null, ['Maya'])).toBe('It’s deleted for 20 of 21 people. You can’t write to Maya any more, so that chat keeps it.')
    expect(broadcastUnreached([{ name: 'Maya Chen', state: 'sent', reachable: false }, { name: 'Raj Mehta', state: 'sent', reachable: true }, { name: 'Zoe Park', state: 'sent' }, { name: 'Noa Hale', state: 'failed', reachable: false }])).toEqual(['Maya'])
    expect(broadcastEditExplainer('All students', 'Dry plan', ['Maya'], ['Maya'])).toBe('You sent it from All students. The text is now “Dry plan”. Maya has an earlier one. You can’t write to Maya any more, so that chat keeps the text it has.')
  })

  it('source: the editor compares with the message text, and deleted rows drop the failed count', async () => {
    const { readFileSync } = await import('fs')
    expect(readFileSync('src/components/chat/message-editor.tsx', 'utf8')).toContain('if (text === (against ?? initial)) {')
    const conv = readFileSync('src/app/(app)/messages/[id]/conversation.tsx', 'utf8')
    expect(conv).toContain('against={m.body}')
    expect(readFileSync('src/components/chat/all-students-view.tsx', 'utf8')).toContain('{sentLine(item.sent, item.deleted ? 0 : item.failed)}')
  })

  it('the edit title counts only who can still be reached', () => {
    expect(broadcastReachCount([{ userId: 'a', reachable: true }, { userId: 'b' }])).toBe(2)
    expect(broadcastReachCount([{ userId: 'a', reachable: true }, { userId: 'b', reachable: false }, { userId: 'c', reachable: null }])).toBe(2)
    expect(broadcastEditTitle(21, null, 21)).toBe('Edit for all 21 people?')
    expect(broadcastEditTitle(21, null, 20)).toBe('Edit for 20 of 21 people?')
    expect(broadcastEditTitle(1, 'Maya', 1)).toBe('Edit for Maya?')
  })

  it('a save that reaches one person names them', () => {
    expect(changedLine(1, 21, 'Maya')).toBe('Changed for Maya.')
  })

  it('source: both save paths single out the one updated delivery', async () => {
    const { readFileSync } = await import('fs')
    for (const file of ['src/components/chat/all-students-view.tsx', 'src/app/(app)/messages/[id]/conversation.tsx']) {
      const src = readFileSync(file, 'utf8')
      expect(src).toContain('const updated = result.deliveries.filter((d) => d.updated)')
      expect(src).toContain('const single = updated.length === 1 ? (updated[0].name ?? null) : null')
    }
  })
})
