from __future__ import annotations

from typing import Any

from app.commands.registry import Context, command
from app.domains.chat import inputs
from app.domains.chat.service.search_jump import open_search_hit
from app.domains.chat.service.thread_search import search_thread

SEARCH_THREAD_SUMMARY = (
    "Search the text messages of ONE conversation you are in (a group or a 1:1; not Chat-list search, which is messages.search). "
    "Matches stored message text only, case-insensitive; sender names, handles and projected mention labels are not searched. "
    "Newest first; each hit has messageId (use it, never the text, with messages.openSearchHit), a text snippet of at most 240 characters "
    "(with mentionSpans {start, end, label} for the fully included @member mentions, offsets in the snippet text, label as messages.read shows it "
    "to you; absent when none), sentAt and sender {label, shownAs, mine} shown exactly as messages.read shows that sender to you (real name or "
    "made-up group name; no photo, handle, profile or id). q is 1 to 80 characters; limit defaults to 20, at most 50; next is the cursor for the "
    "next page (after). It reads only: it does not mark the chat read, notify or write anything. A chat you are not in, were removed from or are "
    "blocked from reading is not found, and a failed read is an error, never an empty list."
)

OPEN_SEARCH_HIT_SUMMARY = (
    "Open a bounded window of the conversation around one message returned by messages.searchThread, for the match jump. Works in a group or a 1:1 "
    "you may read; it returns anchorId, the thread view and messages oldest first in the same shape as messages.readAround (before and after default 25, "
    "at most 100 each) and hasOlder and hasNewer. It reads only: no mark-read, notification or write. A message that is not a visible text message of "
    "this conversation, or a conversation you can no longer read, is not found, and never opens a different message. messages.readAround stays group-only "
    "for pins and announcements."
)


@command("messages.searchThread", access="user", mutates=False, chat_boundary="web-session", summary=SEARCH_THREAD_SUMMARY)
async def search_thread_cmd(ctx: Context, data: inputs.SearchThreadInput) -> Any:
    return await search_thread(ctx.db, ctx.me, data.thread_id, data.q, data.after, data.limit)


@command("messages.openSearchHit", access="user", mutates=False, chat_boundary="web-session", summary=OPEN_SEARCH_HIT_SUMMARY)
async def open_search_hit_cmd(ctx: Context, data: inputs.OpenSearchHitInput) -> Any:
    return await open_search_hit(ctx.db, ctx.me, data.thread_id, data.message_id, data.before, data.after)
