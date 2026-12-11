import { z } from 'zod'
import { command } from '../../commands/define'
import { clientUpdateInput, contactRow, getStudent, importInviteText, importInvites, previewInviteText, joinCrew, leaveCrew, listClients, listInvites, listMyCoaches, removeInvite, updateClient } from './clients'
import { addToGroup, createGroup, deleteGroup, invitePage, personPage, removeFromGroup, renameGroup } from './people'
import { inviteTo } from './invites'
import { inviteTargets, inviteTargetsInput } from './invite-targets'
import { textInvites, textInvitesInput } from './text-invites'
import { tx } from '../../db'
import { deliverWaitingLessons } from '../schedule/phone-invites'
import { deliverWaitingEvents } from '../events/registrations'

const groupName = z.string().trim().min(1).max(60)
const playerIds = z.array(z.string()).min(1).max(500)

export const clientCommands = {
  'people.get': command({
    summary: 'A person’s page, opened from a chat or a group’s member list: their family’s kids, rating, coming up, history (came / didn’t come), paid or not, your private notes, and the targets for Message, Book and Invite to.',
    access: 'provider',
    mutates: false,
    input: z.object({ playerId: z.string() }),
    run: ({ actor, db }, { playerId }) => personPage(db, actor, playerId),
  }),

  'invites.page': command({
    summary: 'Your invite page: the link and QR that add someone to your client list, and the people you invited who haven’t joined yet.',
    access: 'provider',
    mutates: false,
    input: z.object({}),
    run: ({ actor, db }) => invitePage(db, actor.providerId),
  }),

  'clients.remove': command({
    summary: 'Remove someone from your client list: they no longer show in your chats and groups and can’t message you, except about lessons already booked. They come back if they book again.',
    access: 'provider',
    mutates: true,
    input: z.object({ playerId: z.string() }),
    run: async ({ actor, db }, { playerId }) => {
      await updateClient(db, actor.providerId, { playerId, status: 'archived' })
      return { removed: true }
    },
  }),

  'groups.create': command({
    summary: 'Make a group of people you coach, like “Saturday drills”. Returns the group and its chat.',
    access: 'provider',
    mutates: true,
    input: z.object({ name: groupName, playerIds }),
    run: ({ actor, db }, input) => createGroup(db, actor.providerId, input.name, input.playerIds),
  }),

  'groups.rename': command({
    summary: 'Rename a group you made.',
    access: 'provider',
    mutates: true,
    input: z.object({ groupId: z.string(), name: groupName }),
    run: async ({ actor, db }, input) => {
      await renameGroup(db, actor.providerId, input.groupId, input.name)
      return { renamed: true }
    },
  }),

  'groups.delete': command({
    summary: 'Delete a group you made, and its chat. Everyone in it stays on your client list.',
    access: 'provider',
    mutates: true,
    input: z.object({ groupId: z.string() }),
    run: async ({ actor, db }, { groupId }) => {
      await deleteGroup(db, actor.providerId, groupId)
      return { deleted: true }
    },
  }),

  'groups.add': command({
    summary: 'Add people to a group you made.',
    access: 'provider',
    mutates: true,
    input: z.object({ groupId: z.string(), playerIds }),
    run: async ({ actor, db }, input) => {
      await addToGroup(db, actor.providerId, input.groupId, input.playerIds)
      return { added: true }
    },
  }),

  'groups.remove': command({
    summary: 'Take people out of a group you made. They stay on your client list.',
    access: 'provider',
    mutates: true,
    input: z.object({ groupId: z.string(), playerIds }),
    run: async ({ actor, db }, input) => {
      await removeFromGroup(db, actor.providerId, input.groupId, input.playerIds)
      return { removed: true }
    },
  }),

  'invites.send': command({
    summary: 'Invite people you coach to a camp (eventId) or lesson group (offeringId). Each family gets one notification and text with a sign-up link, their kids already picked. Says who was skipped and why.',
    access: 'provider',
    mutates: true,
    input: z.object({ playerIds, offeringId: z.string().optional(), eventId: z.string().optional() })
      .refine((v) => Boolean(v.offeringId) !== Boolean(v.eventId), 'Pick a camp or a lesson group'),
    run: ({ actor, db }, input) => inviteTo(db, actor.providerId, input.playerIds, input.offeringId ? { offeringId: input.offeringId } : { eventId: input.eventId! }),
  }),

  'invites.targets': command({
    summary: 'What you can invite one of your clients (or their child) to: a private time, your lesson groups with a free seat, and your open camps and tournaments. Only choices that person is eligible for are listed; a camp or group invite sends the sign-up link.',
    access: 'provider',
    mutates: false,
    input: inviteTargetsInput,
    run: ({ actor, db }, input) => inviteTargets(db, { providerId: actor.providerId, userId: actor.userId }, input),
  }),

  'clients.list': command({
    summary: 'Your client list: contact and their @username, upcoming bookings, last session, and anything owed. includeArchived adds past ones (archived, or a kid their parent removed). booked keeps only people with at least one lesson booking or camp sign-up with you, current or past (the Me row: booked plus includeArchived). Optional search by name or @username.',
    access: 'provider',
    mutates: false,
    input: z.object({ search: z.string().max(80).optional(), includeArchived: z.boolean().default(false), booked: z.boolean().default(false) }),
    run: ({ actor, db }, input) => listClients(db, actor.providerId, input),
  }),

  'clients.get': command({
    summary: 'One person’s page: their upcoming lessons and camps, anything not paid, and who to message.',
    access: 'provider',
    mutates: false,
    input: z.object({ playerId: z.string() }),
    run: ({ actor, db }, { playerId }) => getStudent(db, actor.providerId, playerId),
  }),

  'invites.text': command({
    summary: 'Invite page: text a plain join invite (your invite link) to up to 10 phone numbers, each with an optional name (without one, the text has no greeting name and Not joined yet shows the number). Each number shows under Not joined yet; joining with that number connects you. You can send 10 invite texts a day; texted counts the numbers that fit in that, and the message says when some have to wait for tomorrow. Nothing else changes the answer: a number with an account (they get an app notice instead of a text), one that has blocked you (nothing is sent), or one held back by the per-number limits (3 a day from all coaches, one per coach every 30 days) all count as texted.',
    access: 'provider',
    mutates: true,
    assistant: false,
    input: textInvitesInput,
    run: ({ actor, db }, input) => textInvites(db, actor, input),
  }),

  'clients.import': command({
    summary: 'Save people you want to invite (name plus email or phone), as rows or as pasted text with one person per line. You send the invite from your own phone or email; they join your client list from your invite link.',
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
    summary: 'People you’ve invited who haven’t joined your client list yet, with the invite text to send them.',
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
    summary: 'Add private notes about someone on your client list, or archive/restore them.',
    access: 'provider',
    mutates: true,
    input: clientUpdateInput,
    run: async ({ actor, db }, input) => {
      await updateClient(db, actor.providerId, input)
      return { updated: true }
    },
  }),

  'clients.join': command({
    summary: 'Join a coach’s client list from their invite link or QR (code), yourself or a junior you manage. Someone the coach removed comes back only by booking. Lessons the coach set up for your verified phone number arrive as invites in your To do (invitedLessons says how many).',
    access: 'user',
    mutates: true,
    assistant: false,
    input: z.object({ code: z.string().min(1).max(40), playerId: z.string().optional() }),
    run: ({ actor }, { code, playerId }) => tx(async (t) => {
      const joined = await joinCrew(t, actor, code, playerId)
      return { providerName: joined.providerName, invitedLessons: await deliverWaitingLessons(t, joined.providerId, actor.userId, joined.joinedInviteIds), invitedEvents: await deliverWaitingEvents(t, joined.providerId, actor.userId, joined.joinedInviteIds) }
    }),
  }),

  'clients.leave': command({
    summary: 'Leave a coach’s client list.',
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
