import { z } from 'zod'
import { command } from '../../commands/define'
import { fail } from '../../errors'
import { block, blockUser, unblock, unblockUser } from '../clients/blocks'
import { groupDetails, groupRecords } from './group-details'
import { addGroupMembers, leaveAdultGroup, newGroup, newGroupPeople, removeGroupMember, renameGroup, setGroupMode } from './adult-group'
import { MEMBER_REF_FORMAT } from './adult-group-ref'
import { updateGroupDetails } from './group-details-edit'
import { announce, pinMessage, unpin } from './group-actions'
import { readAround } from './anchored-read'
import { eventThread, groupThread, hideThreadDate, leaveThread, listMembers, listThreads, moveThreadPin, pinThread, restoreThreadDate, startOfferingThread, startSessionThread, threadDates, threadLocations, unpinThread, userBlockTarget, readThread, requireCoachThread, sendMessage, setMode, setMuted, setNotify, setShowName, setUnread, hideThread, startForRegistration, startWithClient, startWithProvider, startWithUser } from './messages'
import { threadEvents } from './thread-events'
import { fixtureBusinessNow } from '../../business-clock'
import { maybeOne, tx } from '../../db'
import { runEffects } from '../payments/settlement'
import { GROUP_REPORT_REASONS, reportGroupConversation, reportThread } from './reports'
import { bookDraft } from './book-draft'
import { listContacts, searchChat } from './contacts'
import { ERROR_REASONS, MESSAGE_COPY } from '@/lib/format'
import { chatBoundaryOf, chatBoundaryMatches } from '../../auth/chat-boundary'
import { MENTIONS_MAX } from './mentions'
import { startForBooking } from '../bookings/request-chat'

const threadInput = z.object({ threadId: z.string() })
const boundary = z.unknown().optional()

export const messagingCommands = {
  'messages.threads': command({
    summary: 'Your conversations, newest first: one per family with each coach, plus every group you’re in (lesson groups, clinics, camps, tournaments, groups a coach made). Each says whether it is a question from someone who hasn’t booked yet, whether you muted it, and for groups a live subtitle (“Tue/Thu 4 PM · 8 kids”, “Dec 21–23”), whether it is past, and whether it is an announcement or a chat.',
    access: 'user',
    mutates: false,
    input: z.object({}),
    run: ({ actor, db }) => listThreads(db, actor, fixtureBusinessNow()),
  }),

  'messages.read': command({
    summary: 'Messages in one conversation (marks it read). A 1:1 starts with one grey line saying how it began (first booking or joining through the coach’s link); nothing else is posted automatically. In groups other families show under a made-up two-word name with a plain avatar unless they chose to show their name and photo in that group; the coach sees real names. Also the group’s live subtitle and what you can do here: why you can’t send, where a private reply goes, the family’s players and Book. Each text message also says shownAs (real if the sender’s real name is shown to you, alias if they show under a made-up name) and senderProfile (where the sender’s real profile can be opened by you, or null). System lines and updates have no sender, so both are null. senderProfile is {type: provider, slug} for a coach’s public page, or {type: person, playerId} when you are a coach and the sender’s own adult profile is an active, not removed, person on your client list (the existing coach-only person page, web only for now; the iPhone app leaves it inactive and must not substitute another page); in every other case, including aliases, parents of kids and members you have no page for, it is null and no other identifier is given. A child is never a target. In a 1:1 (direct or pair) thread.peer is the other person: label, photoUrl, shownAs (always real in a 1:1) and profile (the same provider page or person target a sender gets, or null); it is null in groups and never carries a child, a handle or an id.',
    access: 'user',
    mutates: false,
    chatBoundary: 'web-session',
    input: threadInput.extend({ chatBoundary: boundary }),
    run: async ({ actor, db, authKind, authSessionKey }, { threadId }) => ({
      ...(await readThread(db, actor, threadId, fixtureBusinessNow())),
      chatBoundary: authKind === 'web' && authSessionKey ? chatBoundaryOf(authSessionKey) : null,
    }),
  }),

  'messages.threadEvents': command({
    summary: 'A direct thread’s event summary for the day: how many update events happened today, the top labels, and the booking recap rows. Today follows the business clock.',
    access: 'user',
    mutates: false,
    input: threadInput,
    run: async ({ actor, db }, { threadId }) => threadEvents(db, actor, threadId, fixtureBusinessNow()),
  }),

  'messages.threadLocations': command({
    summary: 'Venue pins for one thread you are in: sessions plus scheduled camp/event days with a shared venue that has real map coordinates — {locations: [{id, title, startsAt, endsAt, timezone, lat, lng}]} with ISO instants and the venue label. Same shape for coach and family. Only occurrences with a confirmed enrollment count (your household, kids included, on the family side); invited, held, waitlisted, withdrawn and cancelled never appear, and neither do roster or child ids. Live-now first, then future in time order.',
    access: 'user',
    mutates: false,
    input: threadInput,
    run: async ({ actor, db }, { threadId }) => ({ locations: await threadLocations(db, actor, threadId, fixtureBusinessNow()) }),
  }),

  'messages.threadDates': command({
    summary: 'Date-specific chats: the series dates at or after today for one thread you are in — upcoming lesson dates with the per-date thread when one exists, or upcoming camp days. Each row is {date, sessionId, dayId, threadId}. Dates you removed for yourself are left out.',
    access: 'user',
    mutates: false,
    input: threadInput,
    run: async ({ actor, db }, { threadId }) => ({ dates: await threadDates(db, actor, threadId, fixtureBusinessNow()) }),
  }),

  'messages.hideThreadDate': command({
    summary: 'Delete one date row for yourself only (any viewer): the date stays for everyone else, and the thread and its history are untouched. Hiding again changes nothing.',
    access: 'user',
    mutates: true,
    input: threadInput.extend({ date: z.string() }),
    run: async ({ actor, db }, { threadId, date }) => hideThreadDate(db, actor, threadId, date),
  }),

  'messages.restoreThreadDate': command({
    summary: 'Bring back a date row you deleted for yourself. Restoring a date you never deleted changes nothing.',
    access: 'user',
    mutates: true,
    input: threadInput.extend({ date: z.string() }),
    run: async ({ actor, db }, { threadId, date }) => restoreThreadDate(db, actor, threadId, date),
  }),

  'messages.send': command({
    summary: 'Send a message in a conversation. The reply’s senderShownAs is always real and senderProfile is always null; read the conversation again (messages.read) to get a profile target. To mention people in a group, pass mentions: the opaque mention values from messages.members for the members you picked; a value that is stale, belongs to another chat, or is not for a member you can mention is refused with mention_invalid and nothing is sent. Typed @text never mentions anyone. Optional mentionSpans says where each picked member sits in the body: a list of {ref, start, end} (ref as in mentions) with 0-based UTF-16 half-open positions in the trimmed body you send, each covering the exact text @member, in order, not overlapping, naming exactly the members in mentions; anything else is refused with mention_invalid and nothing is sent. Without it a mention still notifies but the text shows a neutral @member. The reply and later reads carry optional mentionSpans [{start, end, label}] (label has no @, is how that reader may see that member, or Me for the reader’s own mention); a span with no label this reader may see is left out. To share a place, pass location {lat (-90 to 90), lng (-180 to 180), label? (up to 120 chars)} instead of text: the chat shows a map card. To share a person, pass contact with exactly one of playerId (an adult player — juniors are refused with contact_junior) or providerId (a coach): the chat shows their name with a link to their page. location and contact take no body (one is made for you), no mentions and no mentionSpans.',
    access: 'user',
    mutates: true,
    chatBoundary: 'web-session',
    input: z.object({ threadId: z.string(), body: z.string().trim().max(4000).optional(), mentions: z.array(z.string()).max(MENTIONS_MAX).optional(), mentionSpans: z.unknown().optional(), chatBoundary: boundary, location: z.strictObject({ lat: z.number(), lng: z.number(), label: z.string().trim().min(1).max(120).optional() }).optional(), contact: z.strictObject({ playerId: z.string().optional(), providerId: z.string().optional() }).optional() })
      .refine((v) => (v.location ? 1 : 0) + (v.contact ? 1 : 0) <= 1, 'Send text, a location, or a contact — not more than one.')
      .superRefine((v, ctx) => {
        if (!v.location && !v.contact && !v.body) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['body'], message: 'Write a message, or share a location or a contact.' })
      }),
    run: ({ actor, db }, { threadId, body, mentions, mentionSpans, location, contact }) => sendMessage(db, actor, threadId, body ?? '', mentions, mentionSpans, location || contact ? { location, contact } : undefined),
  }),

  'messages.start': command({
    summary: 'Open a conversation. A coach: with a family on your client list (playerId), a lesson group (offeringId), a camp or tournament (eventId), a group you made (groupId), or the family of one sign-up (registrationId). Anyone: with a coach (providerId) or a person (userId) you’re connected with. A 1:1 needs a connection (booking, joining through an invite, or an accepted request); otherwise it’s refused with reason not_connected. A coach can also open the 1:1 with the adult behind a pending paid-hitting request (bookingId): the adult who booked, never the child. A repeating lesson series opens per booked date (sessionId). It only opens or creates the chat; it sends nothing, answers nothing and fills in no text.',
    access: 'user',
    mutates: true,
    input: z.union([
      z.strictObject({ bookingId: z.string().min(1).max(128) }),
      z.object({
        bookingId: z.never().optional(),
        playerId: z.string().optional(), offeringId: z.string().optional(), providerId: z.string().optional(), eventId: z.string().optional(),
        registrationId: z.string().optional(), groupId: z.string().optional(), userId: z.string().optional(), sessionId: z.string().optional(),
      }).refine((v) => [v.playerId, v.offeringId, v.providerId, v.eventId, v.registrationId, v.groupId, v.userId, v.sessionId].filter(Boolean).length === 1, 'Choose who to message'),
    ]),
    run: async ({ actor, db }, input) => {
      if (input.bookingId !== undefined) return { threadId: await startForBooking(actor, input.bookingId) }
      if (input.userId) return { threadId: await startWithUser(db, actor, input.userId) }
      if (input.providerId) return { threadId: await startWithProvider(db, actor, input.providerId) }
      if (input.registrationId) return { threadId: await startForRegistration(db, actor, input.registrationId) }
      if (input.eventId) {
        const host = await maybeOne(db, `SELECT 1 FROM event_hosts WHERE event_id = $1 AND user_id = $2 AND status = 'accepted'`, [input.eventId, actor.userId])
        if (!host) throw fail.notFound('Event')
        return { threadId: await eventThread(db, input.eventId) }
      }
      if (input.offeringId) return { threadId: await startOfferingThread(db, actor, input.offeringId) }
      if (input.sessionId) return { threadId: await startSessionThread(db, actor, input.sessionId) }
      if (!actor.providerId) throw fail.forbidden()
      const provider = { ...actor, providerId: actor.providerId }
      if (input.playerId) return { threadId: await startWithClient(db, provider, input.playerId) }
      if (input.groupId) return { threadId: await groupThread(db, actor.providerId, input.groupId) }
      throw fail.badRequest('Choose who to message.')
    },
  }),

  'messages.search': command({
    summary: 'Search Chat: your conversations by name, plus people you can message. A coach finds any family on their client list, even ones only in a group; anyone finds their coaches. Other families in your groups never show.',
    access: 'user',
    mutates: false,
    input: z.object({ q: z.string().trim().min(1).max(80) }),
    run: ({ actor, db }, { q }) => searchChat(db, actor, q),
  }),

  'messages.newGroupPeople': command({
    summary: 'The adults you are connected with who can be added to a new group of people you know: their name, username and photo where allowed. Never children or guardians’ children.',
    access: 'user',
    mutates: false,
    chatBoundary: 'web-session',
    input: z.object({ chatBoundary: boundary }),
    run: ({ actor, db }) => newGroupPeople(db, actor),
  }),

  'messages.newGroup': command({
    summary: 'Create a group of people you know: a name and the adults you pick from your connections. You become its admin. Sending the same requestId again returns the same group; reusing it for something else is refused.',
    access: 'user',
    mutates: true,
    pumpsDelivery: false,
    chatBoundary: 'web-session',
    input: z.object({ requestId: z.string().trim().min(1).max(128), name: z.string().trim().min(1).max(60), userIds: z.array(z.string().min(1).max(128)).min(1).max(99), chatBoundary: boundary }),
    run: ({ actor }, input) => newGroup(actor, input),
  }),

  'messages.addGroupMembers': command({
    summary: 'Admin: add adults from your connections to a group of people you know. Replies only with how many people are in the group; anyone who cannot be added fails the whole request.',
    access: 'user',
    mutates: true,
    pumpsDelivery: false,
    chatBoundary: 'web-session',
    input: z.object({ threadId: z.string().max(64), userIds: z.array(z.string().min(1).max(128)).min(1).max(99), chatBoundary: boundary }),
    run: ({ actor }, input) => addGroupMembers(actor, input),
  }),

  'messages.removeGroupMember': command({
    summary: 'Admin: remove one person from a group of people you know, using the memberRef from messages.members. A removed person can be added again.',
    access: 'user',
    mutates: true,
    pumpsDelivery: false,
    chatBoundary: 'web-session',
    input: z.object({ threadId: z.string().max(64), memberRef: z.string().regex(MEMBER_REF_FORMAT), chatBoundary: boundary }),
    run: ({ actor }, input) => removeGroupMember(actor, input),
  }),

  'messages.renameGroup': command({
    summary: 'Admin: rename a group of people you know (1 to 60 characters).',
    access: 'user',
    mutates: true,
    pumpsDelivery: false,
    chatBoundary: 'web-session',
    input: z.object({ threadId: z.string().max(64), name: z.string().trim().min(1).max(60), chatBoundary: boundary }),
    run: ({ actor }, input) => renameGroup(actor, input),
  }),

  'messages.members': command({
    summary: 'Who is in a conversation (other families show under their made-up group name unless they chose to show their name and photo; the coach sees real names and each family’s players), whether you muted it, whether you show your name in this group, whether you can leave it (not while you’re booked in that group), and showNameParentWarning: true only when your place in this group comes from your child’s booking, sign-up or being added by the coach (so the app can ask before you show your name and photo), and false when you are only here for yourself, are the coach, or are in a 1:1. Each member also says shownAs (real or alias) and profile, with the same meaning and rules as senderProfile in messages.read: {type: provider, slug}, or {type: person, playerId} for a coach’s own active client, or null (aliases, parents of kids, members you have no page for); a child is never a target. In a group, each member you can mention carries mention (an opaque value for this chat and you; null for yourself, anyone you cannot mention, and 1:1 chats).',
    access: 'user',
    mutates: false,
    input: threadInput.extend({ mentionPicker: z.literal(true).optional(), chatBoundary: boundary }),
    run: ({ actor, db, authKind, authSessionKey }, { threadId, mentionPicker, chatBoundary }) => {
      if (mentionPicker && authKind === 'web' && (!authSessionKey || !chatBoundaryMatches(authSessionKey, chatBoundary))) {
        throw fail.unauthorized(ERROR_REASONS.session_expired, { reason: 'session_changed' })
      }
      return listMembers(db, actor, threadId, mentionPicker)
    },
  }),

  'messages.mute': command({
    summary: 'Mute or unmute a conversation. Muted chats send no phone notifications and don’t count toward the Chat badge.',
    access: 'user',
    mutates: true,
    input: z.object({ threadId: z.string(), muted: z.boolean() }),
    run: async ({ actor, db }, { threadId, muted }) => {
      await setMuted(db, actor, threadId, muted)
      return { muted }
    },
  }),

  'messages.groupDetails': command({
    summary: 'Group details for one group chat you are in: title, time, place, description and plan (each null when there is no source; the coach’s own description and plan if set, else the published lesson or event description), the first page of pinned items and of announcements (more through messages.groupRecords), the members (name or made-up name, photo, whether it is you or the coach, shownAs and profile as in messages.members plus tap for photo taps (the coach’s own active client by player id, a visible adult by user id, coaches by profile link, made-up names, else null), at most 100 with membersTruncated and an exact memberCount; no children and no handles), whether the group has ended, and what you can do (can.edit is false until the reviewed edit ships; can.announce and can.pin are true for the coach only). Photos are not available yet (unavailable lists them). 1:1 chats are refused.',
    access: 'user',
    mutates: false,
    input: threadInput,
    run: ({ actor, db }, { threadId }) => groupDetails(db, actor, threadId, fixtureBusinessNow()),
  }),

  'messages.updateGroupDetails': command({
    summary: 'Coach: save the displayed Time, Place, Description and Plan of one group chat you own (all five fields every time; Description, Plan and the place note clear with null). Time and Place are display text only and never change the schedule, courts, map target, bookings, members, posting or notifications. Only the group’s current owner, and not once the group has ended; refusals write nothing. Returns only { changed }: a Save with the values already shown changes nothing. Refresh with messages.groupDetails afterwards.',
    access: 'user',
    mutates: true,
    pumpsDelivery: false,
    input: z.object({
      threadId: z.string(),
      time: z.string().trim().min(1).max(120),
      place: z.object({ name: z.string().trim().min(1).max(120), note: z.string().trim().max(500).nullable().transform((v) => v || null) }).strict(),
      description: z.string().trim().max(4000).nullable().transform((v) => v || null),
      plan: z.string().trim().max(2000).nullable().transform((v) => v || null),
    }).strict(),
    run: ({ actor }, input) => updateGroupDetails(actor, input),
  }),

  'messages.readAround': command({
    summary: 'A bounded window of one group chat around a message you can see, for jumping to it from Details → Announcements or a pin (newest-200 reads cannot reach old messages). Returns anchorId, the messages oldest first (before and after default 25, at most 100 each) in the same shape as messages.read, and hasOlder and hasNewer. It does not mark the chat read and sends nothing. A message that is not in this chat, is not visible to you, or is not a text message is not found; 1:1 chats are refused.',
    access: 'user',
    mutates: false,
    chatBoundary: 'web-session',
    input: z.object({ threadId: z.string(), messageId: z.string(), before: z.number().int().min(0).max(100).optional(), after: z.number().int().min(0).max(100).optional(), chatBoundary: boundary }),
    run: ({ actor, db }, { threadId, messageId, before, after }) => readAround(db, actor, threadId, messageId, before, after),
  }),

  'messages.announce': command({
    summary: 'Coach: announce to a group chat. One step posts the message, pins it at the top and sends a push to every member who is not muted and counts it in their Chat badge, whatever their notification setting (All, Only @mentions or Updates only). Never email or text, and a member with an active timed or Always mute gets no alert and no badge count but can still read the announcement and its pin. Ended groups refuse. Returns the new announcement, pin and message ids and the first page of pins.',
    access: 'user',
    mutates: true,
    chatBoundary: 'web-session',
    input: z.object({ threadId: z.string(), body: z.string().trim().min(1).max(4000), chatBoundary: boundary }),
    run: ({ actor, db }, { threadId, body }) => announce(db, actor, threadId, body),
  }),

  'messages.pin': command({
    summary: 'Coach: pin a message of a group chat (any text message, including a member’s). The newest pin shows first and nobody is notified. Pinning a message that is already pinned changes nothing. Returns the first page of pins.',
    access: 'user',
    mutates: true,
    input: z.object({ threadId: z.string(), messageId: z.string() }),
    run: ({ actor, db }, { threadId, messageId }) => pinMessage(db, actor, threadId, messageId),
  }),

  'messages.unpin': command({
    summary: 'Coach: remove a pin from a group chat by its pin id. A pin that is already gone changes nothing. Returns the first page of pins.',
    access: 'user',
    mutates: true,
    input: z.object({ threadId: z.string(), pinId: z.string() }),
    run: ({ actor, db }, { threadId, pinId }) => unpin(db, actor, threadId, pinId),
  }),

  'messages.groupRecords': command({
    summary: 'One page of a group chat’s pinned items (which: pins, newest pinned first) or announcements (which: announcements, newest first) for a group you are in. Each record has its text, time and author as you are allowed to see them (a deleted account shows as Deleted account) and jump: the id of its source message in this chat when you can load that message (use messages.readAround to open it), otherwise null. after is the cursor from the previous page; limit is at most 50.',
    access: 'user',
    mutates: false,
    input: z.object({ threadId: z.string(), which: z.enum(['pins', 'announcements']), after: z.string().max(120).nullish(), limit: z.number().int().min(1).max(50).optional() }),
    run: ({ actor, db }, { threadId, which, after, limit }) => groupRecords(db, actor, threadId, which, after, limit),
  }),

  'messages.notify': command({
    summary: 'A group’s notification setting for you: pick `tier` All, Only @mentions or Updates only, or `mute` for 1h, 8h, 1w or always. A tier decides push and the Chat badge for ordinary messages: All counts everything; Only @mentions counts a message that mentions you and announcements; Updates only counts typed updates and announcements and never a plain message. Email and text handling is unchanged. A mute (timed or always) silences push, email, text and the badge and wins over any tier; it ends by itself and then you are back on All. Picking a tier or unmuting ends a mute.',
    access: 'user',
    mutates: true,
    input: z.object({ threadId: z.string(), tier: z.enum(['all', 'mentions', 'updates']).optional(), mute: z.enum(['1h', '8h', '1w', 'always']).optional() })
      .refine((v) => Boolean(v.tier) !== Boolean(v.mute), 'Send either tier or mute.'),
    run: async ({ actor, db }, { threadId, tier, mute }) => setNotify(db, actor, threadId, tier ? { tier } : { mute: mute! }),
  }),

  'messages.markUnread': command({
    summary: 'Swipe right on a chat: mark it unread (unread: true) or read (unread: false), for you only. An unread chat counts as 1 in the list and the Chat badge until you open it or mark it read.',
    access: 'user',
    mutates: true,
    input: z.object({ threadId: z.string(), unread: z.boolean() }),
    run: async ({ actor, db }, { threadId, unread }) => {
      await setUnread(db, actor, threadId, unread)
      return { unread }
    },
  }),

  'messages.pinThread': command({
    summary: 'Pin a conversation to the bottom of your pinned section in Chat, for you only. Pinned chats come first in your list in your manual order (reorder with messages.moveThreadPin); everyone else’s order is untouched. Pinning again changes nothing.',
    access: 'user',
    mutates: true,
    input: threadInput,
    run: async ({ actor, db }, { threadId }) => pinThread(db, actor, threadId),
  }),

  'messages.unpinThread': command({
    summary: 'Unpin a conversation from the top of your Chat list, for you only. Unpinning a chat you never pinned changes nothing.',
    access: 'user',
    mutates: true,
    input: threadInput,
    run: async ({ actor, db }, { threadId }) => unpinThread(db, actor, threadId),
  }),

  'messages.moveThreadPin': command({
    summary: 'Move one of your pinned chats directly above another of your pinned chats (beforeThreadId), or to the bottom of your pinned section when null. Both chats must be pinned by you or nothing moves (not_pinned); already there returns moved false. Your order only — everyone else is untouched.',
    access: 'user',
    mutates: true,
    input: threadInput.extend({ beforeThreadId: z.string().nullable() }),
    run: async ({ actor, db }, { threadId, beforeThreadId }) => moveThreadPin(db, actor, threadId, beforeThreadId),
  }),

  'messages.hide': command({
    summary: 'Swipe left Delete: hide any conversation from your Chat list, for you only — 1:1s, questions and groups, active or past. It comes back when a new message arrives in that thread. Hiding never changes your mute or notification setting for it; each row’s swipeLeft says which action it gets.',
    access: 'user',
    mutates: true,
    input: z.object({ threadId: z.string() }),
    run: async ({ actor, db }, { threadId }) => {
      await hideThread(db, actor, threadId)
      return { hidden: true }
    },
  }),

  'messages.setShowName': command({
    summary: 'In one group, show your real name and photo to the other families instead of your made-up group name. Off by default.',
    access: 'user',
    mutates: true,
    input: z.object({ threadId: z.string(), show: z.boolean() }),
    run: async ({ actor, db }, { threadId, show }) => {
      await setShowName(db, actor, threadId, show)
      return { show }
    },
  }),

  'messages.leave': command({
    summary: 'Leave a group chat. You come back if you book or sign up again.',
    access: 'user',
    mutates: true,
    chatBoundary: 'web-session-if-sent',
    input: threadInput.extend({ chatBoundary: boundary }),
    run: async ({ actor, db, authKind, authSessionKey }, { threadId, chatBoundary }) => {
      if (!(await leaveAdultGroup(actor, threadId, { authKind, authSessionKey, chatBoundary }))) await leaveThread(db, actor, threadId)
      return { left: true }
    },
  }),

  'messages.setMode': command({
    summary: 'Coach: make a group chat an announcement (only you post; replies go to you privately) or a group chat (everyone talks). The admin of a group of people you know can switch it between everyone talking and only the admin posting.',
    access: 'user',
    mutates: true,
    chatBoundary: 'web-session',
    input: z.object({ threadId: z.string(), mode: z.enum(['chat', 'announcement']), chatBoundary: boundary }),
    run: async ({ actor, db }, { threadId, mode }) => {
      if (!(await setGroupMode(actor, threadId, mode))) await setMode(db, actor, threadId, mode)
      return { mode }
    },
  }),

  'messages.block': command({
    summary: 'Block the other person in a 1:1 chat. A coach blocking a family: they can’t message you, book with you, or join your client list, and their waitlist spots, offers, holds, invites and requests with you are cancelled (money taken goes back). Between two players, or a player blocking a coach: neither can message or find the other.',
    access: 'user',
    mutates: true,
    input: threadInput,
    run: async ({ actor, db }, { threadId }) => {
      const other = await userBlockTarget(db, actor, threadId)
      if (other) {
        await tx((t) => blockUser(t, actor.userId, other))
        return { blocked: true }
      }
      const convo = await requireCoachThread(db, actor, threadId)
      if (!convo.directUserId) throw fail.badRequest(MESSAGE_COPY.oneToOneOnly)
      const directUserId = convo.directUserId
      await runEffects(db, await tx((t) => block(t, convo.providerId, directUserId)))
      return { blocked: true }
    },
  }),

  'messages.unblock': command({
    summary: 'Undo your block from that chat.',
    access: 'user',
    mutates: true,
    input: threadInput,
    run: async ({ actor, db }, { threadId }) => {
      const other = await userBlockTarget(db, actor, threadId)
      if (other) {
        await unblockUser(db, actor.userId, other)
        return { blocked: false }
      }
      const convo = await requireCoachThread(db, actor, threadId)
      if (convo.directUserId) await unblock(db, convo.providerId, convo.directUserId)
      return { blocked: false }
    },
  }),

  'messages.report': command({
    summary: 'Report the other person in a 1:1 chat (either side). With reportV3 on: reason + 1-20 evidence messages, a pending report, and a pairwise block. Off: 6.5 report-only behavior.',
    access: 'user',
    mutates: true,
    input: z.object({
      threadId: z.string(),
      reason: z.string().trim().max(500).optional(),
      evidenceMessageIds: z.array(z.string()).optional(),
    }),
    run: async ({ actor, db }, { threadId, reason, evidenceMessageIds }) => {
      const res = await reportThread(db, actor, threadId, reason ?? null, evidenceMessageIds)
      // Flag OFF returns the exact 6.5 shape.
      if (!res.blocked) return { reported: true, blocked: false }
      return { reported: true, alreadyReported: res.alreadyReported, blocked: res.blocked }
    },
  }),

  'messages.reportGroup': command({
    summary: 'Report a group chat you are in, with one of three reasons (spam, harassment, other; no free text). Allowed for current members who are not the group’s admin (the coach, an accepted event host or the adult group’s owner), for lesson-group, event, coach-made group and adult-group chats; never for a 1:1. We save one report for you and that group: nobody is blocked and your membership does not change. Reporting the same group again returns alreadyReported true and keeps the first reason. The reply says nothing about the group. Check canReportGroup on messages.read or messages.members before showing the option.',
    access: 'user',
    mutates: true,
    pumpsDelivery: false,
    input: z.object({ threadId: z.string(), reason: z.enum(GROUP_REPORT_REASONS) }).strict(),
    run: ({ actor, db }, { threadId, reason }) => reportGroupConversation(db, actor, threadId, reason),
  }),

  'messages.bookDraft': command({
    summary: 'Coach: what to pre-fill when you tap Book in a 1:1 chat (the Lesson form with For). The family’s players, plus the day and time if the chat mentions one (like “Sat 9”), in your time zone.',
    access: 'provider',
    mutates: false,
    input: threadInput,
    run: ({ actor, db }, { threadId }) => bookDraft(db, actor, threadId),
  }),

  'messages.contacts': command({
    summary: 'People you can start a chat with from the pencil: your coaches, for coaches each family on your client list (also used to pick someone for a lesson or a new group), and your other connections (others). Student entries carry junior: true when the whole family is juniors — those can still start a chat, but they must be left out of contact-share pickers (sharing a junior is refused).',
    access: 'user',
    mutates: false,
    input: z.object({}),
    run: ({ actor, db }) => listContacts(db, actor),
  }),
}
