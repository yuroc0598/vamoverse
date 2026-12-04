import { z } from 'zod'
import { command } from '../../commands/define'
import { openSearchHit } from './search-jump'
import { searchThread, THREAD_SEARCH_MAX, THREAD_SEARCH_QUERY_MAX } from './thread-search'

export const threadSearchCommands = {
  'messages.searchThread': command({
    summary: 'Search the text messages of ONE conversation you are in (a group or a 1:1; not Chat-list search, which is messages.search). Matches stored message text only, case-insensitive; sender names, handles and projected mention labels are not searched. Newest first; each hit has messageId (use it, never the text, with messages.openSearchHit), a text snippet of at most 240 characters (with mentionSpans {start, end, label} for the fully included @member mentions, offsets in the snippet text, label as messages.read shows it to you; absent when none), sentAt and sender {label, shownAs, mine} shown exactly as messages.read shows that sender to you (real name or made-up group name; no photo, handle, profile or id). q is 1 to 80 characters; limit defaults to 20, at most 50; next is the cursor for the next page (after). It reads only: it does not mark the chat read, notify or write anything. A chat you are not in, were removed from or are blocked from reading is not found, and a failed read is an error, never an empty list.',
    access: 'user',
    mutates: false,
    chatBoundary: 'web-session',
    input: z.object({
      threadId: z.string(), q: z.string().trim().min(1).max(THREAD_SEARCH_QUERY_MAX),
      after: z.string().max(120).nullish(), limit: z.number().int().min(1).max(THREAD_SEARCH_MAX).optional(),
      chatBoundary: z.unknown().optional(),
    }),
    run: ({ actor, db }, { threadId, q, after, limit }) => searchThread(db, actor, threadId, q, after, limit),
  }),

  'messages.openSearchHit': command({
    summary: 'Open a bounded window of the conversation around one message returned by messages.searchThread, for the match jump. Works in a group or a 1:1 you may read; it returns anchorId, the thread view and messages oldest first in the same shape as messages.readAround (before and after default 25, at most 100 each) and hasOlder and hasNewer. It reads only: no mark-read, notification or write. A message that is not a visible text message of this conversation, or a conversation you can no longer read, is not found, and never opens a different message. messages.readAround stays group-only for pins and announcements.',
    access: 'user',
    mutates: false,
    chatBoundary: 'web-session',
    input: z.object({ threadId: z.string(), messageId: z.string(), before: z.number().int().min(0).max(100).optional(), after: z.number().int().min(0).max(100).optional(), chatBoundary: z.unknown().optional() }),
    run: ({ actor, db }, { threadId, messageId, before, after }) => openSearchHit(db, actor, threadId, messageId, before, after),
  }),
}
