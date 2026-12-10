import { z } from 'zod'
import { command } from '../../commands/define'
import { acceptRequest, blockRequest, declineRequest, hideInvitation, listRequests, requestConnection } from './connections'

const requestInput = z.object({ requestId: z.string() })

export const connectionCommands = {
  'connections.request': command({
    summary: 'From Find → Players: ask someone to connect, with an optional note. Needs a verified phone; 20 a day. Refused if you’re already connected, if they asked you first (accept theirs), or if you can’t see them in Players. One request per pair at a time. A request lasts 30 days: until then it shows as sent to you whether or not they declined (declining is silent), and after that it’s gone and you can ask again.',
    access: 'user',
    mutates: true,
    input: z.object({ userId: z.string(), note: z.string().trim().max(300).transform((v) => v || null).nullish() }),
    run: ({ actor, db }, { userId, note }) => requestConnection(db, actor, userId, note ?? null),
  }),

  'connections.requests': command({
    summary: 'The Requests filter in Chat: requests people sent you (Accept, Decline, Block, Report), and the ones you sent that are still waiting.',
    access: 'user',
    mutates: false,
    input: z.object({}),
    run: ({ actor, db }) => listRequests(db, actor),
  }),

  'connections.accept': command({
    summary: 'Accept a request: you’re connected, and your 1:1 opens with one first line. The other person is told.',
    access: 'user',
    mutates: true,
    input: requestInput,
    run: ({ actor, db }, { requestId }) => acceptRequest(db, actor, requestId),
  }),

  'connections.decline': command({
    summary: 'Decline a request. The other person isn’t told: to them it looks the same as a request nobody answered, and they can ask again 30 days after they sent it.',
    access: 'user',
    mutates: true,
    input: requestInput,
    run: async ({ actor, db }, { requestId }) => {
      await declineRequest(db, actor, requestId)
      return { declined: true }
    },
  }),

  'connections.block': command({
    summary: 'Block the person who sent you a request: the request is declined and neither of you can find or message the other.',
    access: 'user',
    mutates: true,
    input: requestInput,
    run: async ({ actor, db }, { requestId }) => {
      await blockRequest(db, actor, requestId, null)
      return { blocked: true }
    },
  }),

  'connections.report': command({
    summary: 'Report the person who sent you a request. We save the report, decline the request and block them.',
    access: 'user',
    mutates: true,
    input: requestInput.extend({ reason: z.string().trim().max(500).optional() }),
    run: async ({ actor, db }, { requestId, reason }) => {
      await blockRequest(db, actor, requestId, { reason: reason ?? null })
      return { reported: true, blocked: true }
    },
  }),

  'connections.hideInvitation': command({
    summary: 'Delete an invitation from your Invitations list only. Pending invitations stop showing to you (answering still works from the request itself), past ones stay until you delete them, and the other person is never affected.',
    access: 'user',
    mutates: true,
    input: requestInput,
    run: ({ actor, db }, { requestId }) => hideInvitation(db, actor, requestId),
  }),
}
