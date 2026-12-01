import { z } from 'zod'
import { command } from '../../commands/define'
import { clientUpdateInput, contactRow, getStudent, importInviteText, importInvites, previewInviteText, joinCrew, leaveCrew, listClients, listInvites, listMyCoaches, removeInvite, updateClient } from './clients'

export const clientCommands = {
  'clients.list': command({
    summary: 'Your students: contact, upcoming bookings, last session, and anything owed. Optional name search.',
    access: 'provider',
    mutates: false,
    input: z.object({ search: z.string().max(80).optional(), includeArchived: z.boolean().default(false) }),
    run: ({ actor, db }, input) => listClients(db, actor.providerId, input),
  }),

  'clients.get': command({
    summary: 'One student’s page: their upcoming lessons and camps, anything not paid, and who to message.',
    access: 'provider',
    mutates: false,
    input: z.object({ playerId: z.string() }),
    run: ({ actor, db }, { playerId }) => getStudent(db, actor.providerId, playerId),
  }),

  'clients.import': command({
    summary: 'Save students you want to invite (name plus email or phone), as rows or as pasted text with one person per line. You send the invite from your own phone or email; they join your crew from your link.',
    access: 'provider',
    mutates: true,
    input: z.object({
      contacts: z.array(contactRow).min(1).max(500).optional(),
      text: z.string().max(100_000).optional().describe('Pasted lines like "Maya Chen, maya@example.com" or "Sam Lee, (415) 555-0100"'),
    }).refine((v) => (v.contacts === undefined) !== (v.text === undefined), 'Send either contacts or text.'),
    run: ({ actor, db }, { contacts, text }) => (text !== undefined ? importInviteText(db, actor.providerId, text) : importInvites(db, actor.providerId, contacts!)),
  }),

  'clients.preview': command({
    summary: 'Preview pasted contacts (one person per line) before saving them as invites: who is ready to add and which lines need an email or phone.',
    access: 'provider',
    mutates: false,
    input: z.object({ text: z.string().max(100_000) }),
    run: async (_ctx, { text }) => previewInviteText(text),
  }),

  'clients.invites': command({
    summary: 'People you’ve invited who haven’t joined your crew yet, with the invite text to send them.',
    access: 'provider',
    mutates: false,
    input: z.object({}),
    run: ({ actor, db }) => listInvites(db, actor.providerId),
  }),

  'clients.removeInvite': command({
    summary: 'Remove a pending invite.',
    access: 'provider',
    mutates: true,
    input: z.object({ inviteId: z.string() }),
    run: async ({ actor, db }, { inviteId }) => {
      await removeInvite(db, actor.providerId, inviteId)
      return { removed: true }
    },
  }),

  'clients.update': command({
    summary: 'Add private notes about a student, or archive/restore them.',
    access: 'provider',
    mutates: true,
    input: clientUpdateInput,
    run: async ({ actor, db }, input) => {
      await updateClient(db, actor.providerId, input)
      return { updated: true }
    },
  }),

  'clients.join': command({
    summary: 'Join a coach’s students from their invite link or QR (code), yourself or a junior you manage. Someone the coach removed comes back only by booking.',
    access: 'user',
    mutates: true,
    assistant: false,
    input: z.object({ code: z.string().min(1).max(40), playerId: z.string().optional() }),
    run: ({ actor, db }, { code, playerId }) => joinCrew(db, actor, code, playerId),
  }),

  'clients.leave': command({
    summary: 'Leave a coach’s crew (stops their messages and invites).',
    access: 'user',
    mutates: true,
    input: z.object({ providerId: z.string() }),
    run: async ({ actor, db }, { providerId }) => {
      await leaveCrew(db, actor, providerId)
      return { left: true }
    },
  }),

  'coaches.mine': command({
    summary: 'The coaches and hitters you (or your juniors) train with.',
    access: 'user',
    mutates: false,
    input: z.object({}),
    run: ({ actor, db }) => listMyCoaches(db, actor),
  }),
}
