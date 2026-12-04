import { describe, expect, it } from 'vitest'
import { activeMention, editBindings, insertMention, matchMembers, mentionPayload } from '@/lib/mentions'

const sam = { ref: 'opaque-a', label: 'Sam Lee', photoUrl: null }
const sameLabel = { ...sam, ref: 'opaque-b' }
const maya = { ref: 'opaque-c', label: 'Maya Chen', photoUrl: null }

describe('the group composer mention draft', () => {
  it('opens only on an active query and filters existing labels by word prefix', () => {
    expect(activeMention('hi @s', 5)).toEqual({ start: 3, end: 5, query: 's' })
    expect(activeMention('mail@ex', 7)).toBeNull()
    expect(activeMention('@sam', null)).toBeNull()
    expect(matchMembers([sam, sameLabel, maya], 'sa.le')).toEqual([sam, sameLabel])
    expect(matchMembers([sam, maya], 'no match')).toEqual([])
  })

  it('never binds a typed or pasted lookalike', () => {
    const text = '@Sam.Lee hi @Sa'
    const draft = insertMention(text, activeMention(text, text.length)!, sam, [])
    expect(draft.text).toBe('@Sam.Lee hi @Sam.Lee ')
    expect(activeMention(draft.text, draft.caret, draft.bindings)).toBeNull()
    expect(mentionPayload(draft.text, draft.bindings)).toEqual({ mentions: [sam.ref], body: '@Sam.Lee hi @member' })
    const removed = '@Sam.Lee hi '
    const bindings = editBindings(draft.bindings, { text: draft.text, start: 12, end: 21, kind: 'deleteByCut' }, removed)
    expect(mentionPayload(removed, bindings!)).toEqual({ body: '@Sam.Lee hi' })
  })

  it('tracks duplicate names by their selected occurrences, not by name', () => {
    const first = insertMention('@s @s', activeMention('@s @s', 2)!, sam, [])
    const second = insertMention(first.text, activeMention(first.text, first.text.length, first.bindings)!, sameLabel, first.bindings)
    expect(mentionPayload(second.text, second.bindings)).toEqual({ body: '@member @member', mentions: [sam.ref, sameLabel.ref] })
    const pasted = editBindings(second.bindings, { text: second.text, start: 0, end: 8, kind: 'insertFromPaste' }, second.text)
    expect(mentionPayload(second.text, pasted!)).toEqual({ body: '@Sam.Lee @member', mentions: [sameLabel.ref] })
  })

  it('deduplicates the same member without losing either occurrence', () => {
    const first = insertMention('@s @s', activeMention('@s @s', 2)!, sam, [])
    const second = insertMention(first.text, activeMention(first.text, first.text.length, first.bindings)!, sam, first.bindings)
    expect(mentionPayload(second.text, second.bindings)).toEqual({ body: '@member @member', mentions: [sam.ref] })
  })

  it('uses UTF-16 positions and never guesses after an unproven edit', () => {
    const draft = insertMention('🎾 @Ma', activeMention('🎾 @Ma', 6)!, maya, [])
    const shifted = '🙂 ' + draft.text
    const bindings = editBindings(draft.bindings, { text: draft.text, start: 0, end: 0, kind: 'insertText' }, shifted)
    expect(mentionPayload(shifted, bindings!)).toEqual({ body: '🙂 🎾 @member', mentions: [maya.ref] })
    expect(editBindings(draft.bindings, { text: draft.text, start: 0, end: 0, kind: 'historyUndo' }, shifted)).toBeNull()
    expect(editBindings(draft.bindings, null, shifted)).toBeNull()
  })
})
