import { describe, expect, it } from 'vitest'
import type { z } from 'zod'
import { commands } from '@/server/commands/registry'
import { COMMAND_EVENTS, commandEvent } from '@/server/activity/events'
import { isEventName } from '@/lib/activity'

const fields = (name: string): string[] => {
  const input = (commands as Record<string, { input: z.ZodType }>)[name].input as unknown as { shape?: Record<string, unknown>; options?: { shape: Record<string, unknown> }[] }
  if (input.shape) return Object.keys(input.shape)
  return (input.options ?? []).flatMap((o) => Object.keys(o.shape ?? {}))
}

describe('the command to event map', () => {
  it('only names real commands and only real input fields', () => {
    for (const [name, spec] of Object.entries(COMMAND_EVENTS)) {
      expect(name in commands, `${name} is not a command`).toBe(true)
      const known = fields(name)
      for (const key of [...(spec!.keep ?? []), ...(spec!.count ? [spec!.count] : []), ...(spec!.text ? [spec!.text] : [])]) {
        expect(known, `${name} has no input field ${key}`).toContain(key)
      }
    }
  })

  it('uses area.action event names', () => {
    for (const spec of Object.values(COMMAND_EVENTS)) {
      if (typeof spec!.event === 'string') expect(isEventName(spec!.event) && spec!.event.includes('.'), spec!.event).toBe(true)
    }
  })

  it('keeps ids and chosen fields, counts lists, and never keeps text', () => {
    expect(commandEvent('bookings.create', { sessionId: 'ses_1a', playerIds: ['ply_2b', 'ply_3c'], method: 'venmo', requestId: '6f1c9a52-1111-4222-8333-944455556666' }, { booking: { id: 'bkg_4d' } }))
      .toEqual({ name: 'booking.created', props: { sessionId: 'ses_1a', playerIds: ['ply_2b', 'ply_3c'], bookingId: 'bkg_4d', method: 'venmo', repeat: false } })
    expect(commandEvent('bookings.create', { sessionId: 'ses_1a', requestPlayerIds: ['ply_2b'] }, {})?.name).toBe('booking.requested')
    expect(commandEvent('messages.send', { threadId: 'cnv_9z', body: 'SENTINEL text' }, { id: 'msg_1' })).toEqual({ name: 'message.sent', props: { threadId: 'cnv_9z' } })
    expect(commandEvent('players.search', { query: '@maya' }, { players: [{ id: 'usr_1' }, { id: 'usr_2' }] })).toEqual({ name: 'search.players', props: { queryLength: 5, atQuery: true, results: 2 } })
    expect(commandEvent('connections.request', { userId: 'usr_5e', note: 'Hi from the club' }, {})).toEqual({ name: 'connection.requested', props: { userId: 'usr_5e', withNote: true } })
    expect(commandEvent('messages.start', { offeringId: 'off_7g' }, { threadId: 'cnv_8h' })).toEqual({ name: 'chat.opened', props: { offeringId: 'off_7g', threadId: 'cnv_8h', with: 'offering' } })
    expect(commandEvent('account.me', {}, {})).toBeNull()
  })
})
