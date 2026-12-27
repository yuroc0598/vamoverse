import { describe, expect, it } from 'vitest'
import { REACTION_EMOJI, deleteConfirmCopy, hasMenu, menuActions, showReactionCount } from '@/lib/message-actions'

describe('message actions (304)', () => {
  it('offers the six approved reactions', () => {
    expect([...REACTION_EMOJI]).toEqual(['👍', '❤️', '😂', '👏', '🎾', '😮'])
  })

  it('cards follow the server flags: others quote, copy and report', () => {
    expect(menuActions({ quote: true, react: true, edit: false, delete: false, pin: false, report: true }))
      .toEqual(['quote', 'copy', 'report'])
  })

  it('own messages add edit and delete, never report', () => {
    expect(menuActions({ quote: true, react: true, edit: true, delete: true, pin: false, report: false }))
      .toEqual(['quote', 'copy', 'edit', 'delete'])
  })

  it('the host also gets pin; a chat without a field keeps copy and report', () => {
    expect(menuActions({ quote: true, react: true, edit: false, delete: false, pin: true, report: true }))
      .toEqual(['quote', 'copy', 'report', 'pin'])
    expect(menuActions({ quote: false, react: false, edit: false, delete: false, pin: false, report: true }))
      .toEqual(['copy', 'report'])
  })

  it('delete asks first and names who loses the message', () => {
    expect(deleteConfirmCopy(false, 'Maya')).toEqual({ title: 'Delete this message?', body: 'It’s deleted for you and Maya.' })
    expect(deleteConfirmCopy(true, 'Maya')).toEqual({ title: 'Delete this message?', body: 'It’s deleted for everyone in this chat.' })
  })

  it('app lines, invites and change cards have no menu', () => {
    const none = { quote: false, react: false, edit: false, delete: false, pin: false, report: false }
    expect(hasMenu(none, { kind: 'system', body: 'Maya booked.' })).toBe(false)
    expect(hasMenu({ ...none, report: true }, { kind: 'system', body: 'Maya booked.' })).toBe(true)
  })

  it('after a block your own text keeps Copy, deleted and empty keep nothing (304)', () => {
    const none = { quote: false, react: false, edit: false, delete: false, pin: false, report: false }
    expect(hasMenu(none, { kind: 'text', body: 'Hello!' })).toBe(true)
    expect(hasMenu(none, { kind: 'text', body: 'Hello!', deleted: true })).toBe(false)
    expect(hasMenu(none, { kind: 'text', body: '   ' })).toBe(false)
    expect(menuActions(none)).toEqual(['copy'])
  })

  it('the badge counts from two people on', () => {
    expect(showReactionCount(1)).toBe(false)
    expect(showReactionCount(2)).toBe(true)
  })
})
