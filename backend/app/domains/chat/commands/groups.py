from __future__ import annotations

from typing import TYPE_CHECKING, Any

from app.commands.adopt import adopt
from app.commands.registry import Context, NoInput, command
from app.core import clock
from app.domains.chat import inputs
from app.domains.chat.group_schemas import (
    AddedMembers,
    Announcement,
    DetailsEdit,
    GroupReportForm,
    MessagePin,
    NewChatGroup,
    NotifyChange,
    PersonReport,
    PinMove,
    ThreadMode,
    ThreadMuted,
    ThreadName,
    ThreadShowName,
    ThreadUnread,
)
from app.domains.chat.service import adult_group as groups
from app.domains.chat.service.anchored_read import read_around
from app.domains.chat.service.blocks import block_thread, unblock_thread
from app.domains.chat.service.book_draft import book_draft
from app.domains.chat.service.contacts import list_contacts
from app.domains.chat.service.group_actions import announce, pin_message, unpin
from app.domains.chat.service.group_details import group_details, group_records
from app.domains.chat.service.group_details_edit import update_group_details
from app.domains.chat.service.members import leave_group, list_members, set_show_name
from app.domains.chat.service.reports import report_group_conversation, report_person
from app.domains.chat.service.thread_settings import hide_thread, move_thread_pin, pin_thread, set_muted, set_notify, set_thread_mode, set_unread, unpin_thread

if TYPE_CHECKING:
    from app.domains.chat.types import NotifyPayload, WebBinding


@command(
    "messages.newGroupPeople",
    access="user",
    mutates=False,
    chat_boundary="web-session",
    summary="The adults you are connected with who can be added to a new group of people you know: their name, username and photo where allowed. Never children or guardians’ children.",
)
async def new_group_people_cmd(ctx: Context, _data: inputs.BoundaryInput) -> Any:
    return await groups.new_group_people(ctx.db, ctx.me)


@command(
    "messages.newGroup",
    access="user",
    mutates=True,
    pumps_delivery=False,
    chat_boundary="web-session",
    summary="Create a group of people you know: a name and the adults you pick from your connections. You become its admin. Sending the same requestId again returns the same group; reusing it for something else is refused.",
)
async def new_group(ctx: Context, data: inputs.NewGroupInput) -> Any:
    group = adopt(NewChatGroup, data)
    return await groups.new_group(ctx.me, {"requestId": data.request_id, "name": group.name, "userIds": group.user_ids})


@command(
    "messages.addGroupMembers",
    access="user",
    mutates=True,
    pumps_delivery=False,
    chat_boundary="web-session",
    summary="Admin: add adults from your connections to a group of people you know. Replies only with how many people are in the group; anyone who cannot be added fails the whole request.",
)
async def add_group_members(ctx: Context, data: inputs.AddGroupMembersInput) -> Any:
    added = adopt(AddedMembers, data)
    return await groups.add_group_members(ctx.me, {"threadId": data.thread_id, "userIds": added.user_ids})


@command(
    "messages.removeGroupMember",
    access="user",
    mutates=True,
    pumps_delivery=False,
    chat_boundary="web-session",
    summary="Admin: remove one person from a group of people you know, using the memberRef from messages.members. A removed person can be added again.",
)
async def remove_group_member(ctx: Context, data: inputs.RemoveGroupMemberInput) -> Any:
    return await groups.remove_group_member(ctx.me, {"threadId": data.thread_id, "memberRef": data.member_ref})


@command(
    "messages.renameGroup",
    access="user",
    mutates=True,
    pumps_delivery=False,
    chat_boundary="web-session",
    summary="Admin: rename a group of people you know (1 to 60 characters).",
)
async def rename_group(ctx: Context, data: inputs.RenameGroupInput) -> Any:
    return await groups.rename_group(ctx.me, {"threadId": data.thread_id, "name": adopt(ThreadName, data).name})


@command(
    "messages.members",
    access="user",
    mutates=False,
    summary="Who is in a conversation (other families show under their made-up group name unless they chose to show their name and photo; the coach sees real names and each family’s players), whether you muted it, whether you show your name in this group, whether you can leave it (not while you’re booked in that group), and showNameParentWarning: true only when your place in this group comes from your child’s booking, sign-up or being added by the coach (so the app can ask before you show your name and photo), and false when you are only here for yourself, are the coach, or are in a 1:1. Each member also says shownAs (real or alias) and profile, with the same meaning and rules as senderProfile in messages.read: {type: provider, slug}, or {type: person, playerId} for a coach’s own active client, or null (aliases, parents of kids, members you have no page for); a child is never a target. In a group, each member you can mention carries mention (an opaque value for this chat and you; null for yourself, anyone you cannot mention, and 1:1 chats).",
)
async def members(ctx: Context, data: inputs.MembersInput) -> Any:
    web: WebBinding = {"authKind": ctx.auth_kind, "authSessionKey": ctx.auth_session_key, "chatBoundary": data.chat_boundary}
    return await list_members(ctx.db, ctx.me, data.thread_id, data.mention_picker is True, web)


@command(
    "messages.mute",
    access="user",
    mutates=True,
    summary="Mute or unmute a conversation. Muted chats send no phone notifications and don’t count toward the Chat badge.",
)
async def mute(ctx: Context, data: inputs.MuteInput) -> Any:
    muted = adopt(ThreadMuted, data).muted
    await set_muted(ctx.db, ctx.me, data.thread_id, muted)
    return {"muted": muted}


@command(
    "messages.groupDetails",
    access="user",
    mutates=False,
    summary="Group details for one group chat you are in: title, time, place, description and plan (each null when there is no source; the coach’s own description and plan if set, else the published lesson or event description), the first page of pinned items and of announcements (more through messages.groupRecords), the members (name or made-up name, photo, whether it is you or the coach, shownAs and profile as in messages.members plus tap for photo taps (the coach’s own active client by player id, a visible adult by user id, coaches by profile link, made-up names, else null), at most 100 with membersTruncated and an exact memberCount; no children and no handles), whether the group has ended, and what you can do (can.edit is false until the reviewed edit ships; can.announce and can.pin are true for the coach only). Photos are not available yet (unavailable lists them). 1:1 chats are refused.",
)
async def group_details_cmd(ctx: Context, data: inputs.ThreadInput) -> Any:
    return await group_details(ctx.db, ctx.me, data.thread_id, clock.fixture_business_now())


@command(
    "messages.updateGroupDetails",
    access="user",
    mutates=True,
    pumps_delivery=False,
    summary="Coach: save the displayed Time, Place, Description and Plan of one group chat you own (all five fields every time; Description, Plan and the place note clear with null). Time and Place are display text only and never change the schedule, courts, map target, bookings, members, posting or notifications. Only the group’s current owner, and not once the group has ended; refusals write nothing. Returns only { changed }: a Save with the values already shown changes nothing. Refresh with messages.groupDetails afterwards.",
)
async def update_group_details_cmd(ctx: Context, data: inputs.UpdateGroupDetailsInput) -> Any:
    edit = adopt(DetailsEdit, data)
    return await update_group_details(
        ctx.me,
        {
            "threadId": data.thread_id,
            "time": edit.time,
            "place": {"name": edit.place.name, "note": edit.place.note},
            "description": edit.description,
            "plan": edit.plan,
        },
    )


@command(
    "messages.readAround",
    access="user",
    mutates=False,
    chat_boundary="web-session",
    summary="A bounded window of one group chat around a message you can see, for jumping to it from Details → Announcements or a pin (newest-200 reads cannot reach old messages). Returns anchorId, the messages oldest first (before and after default 25, at most 100 each) in the same shape as messages.read, and hasOlder and hasNewer. It does not mark the chat read and sends nothing. A message that is not in this chat, is not visible to you, or is not a text message is not found; 1:1 chats are refused.",
)
async def read_around_cmd(ctx: Context, data: inputs.ReadAroundInput) -> Any:
    return await read_around(ctx.db, ctx.me, data.thread_id, data.message_id, data.before, data.after)


@command(
    "messages.announce",
    access="user",
    mutates=True,
    chat_boundary="web-session",
    summary="Coach: announce to a group chat. One step posts the message, pins it at the top and sends a push to every member who is not muted and counts it in their Chat badge, whatever their notification setting (All, Only @mentions or Updates only). Never email or text, and a member with an active timed or Always mute gets no alert and no badge count but can still read the announcement and its pin. Ended groups refuse. Returns the new announcement, pin and message ids and the first page of pins.",
)
async def announce_cmd(ctx: Context, data: inputs.AnnounceInput) -> Any:
    return await announce(ctx.db, ctx.me, data.thread_id, adopt(Announcement, data).body)


@command(
    "messages.pin",
    access="user",
    mutates=True,
    summary="Coach: pin a message of a group chat (any text message, including a member’s). The newest pin shows first and nobody is notified. Pinning a message that is already pinned changes nothing. Returns the first page of pins.",
)
async def pin_cmd(ctx: Context, data: inputs.PinInput) -> Any:
    return await pin_message(ctx.db, ctx.me, data.thread_id, adopt(MessagePin, data).message_id)


@command(
    "messages.unpin",
    access="user",
    mutates=True,
    summary="Coach: remove a pin from a group chat by its pin id. A pin that is already gone changes nothing. Returns the first page of pins.",
)
async def unpin_cmd(ctx: Context, data: inputs.UnpinInput) -> Any:
    return await unpin(ctx.db, ctx.me, data.thread_id, data.pin_id)


@command(
    "messages.groupRecords",
    access="user",
    mutates=False,
    summary="One page of a group chat’s pinned items (which: pins, newest pinned first) or announcements (which: announcements, newest first) for a group you are in. Each record has its text, time and author as you are allowed to see them (a deleted account shows as Deleted account) and jump: the id of its source message in this chat when you can load that message (use messages.readAround to open it), otherwise null. after is the cursor from the previous page; limit is at most 50.",
)
async def group_records_cmd(ctx: Context, data: inputs.GroupRecordsInput) -> Any:
    return await group_records(ctx.db, ctx.me, data.thread_id, data.which, data.after, data.limit)


@command(
    "messages.notify",
    access="user",
    mutates=True,
    summary="A group’s notification setting for you: pick `tier` All, Only @mentions or Updates only, or `mute` for 1h, 8h, 1w or always. A tier decides push and the Chat badge for ordinary messages: All counts everything; Only @mentions counts a message that mentions you and announcements; Updates only counts typed updates and announcements and never a plain message. Email and text handling is unchanged. A mute (timed or always) silences push, email, text and the badge and wins over any tier; it ends by itself and then you are back on All. Picking a tier or unmuting ends a mute.",
)
async def notify(ctx: Context, data: inputs.NotifyInput) -> Any:
    change = adopt(NotifyChange, data)
    if change.tier is not None:
        payload: NotifyPayload = {"tier": change.tier}
    else:
        assert change.mute is not None
        payload = {"mute": change.mute}
    return await set_notify(ctx.db, ctx.me, data.thread_id, payload)


@command(
    "messages.markUnread",
    access="user",
    mutates=True,
    summary="Swipe right on a chat: mark it unread (unread: true) or read (unread: false), for you only. An unread chat counts as 1 in the list and the Chat badge until you open it or mark it read.",
)
async def mark_unread(ctx: Context, data: inputs.MarkUnreadInput) -> Any:
    unread = adopt(ThreadUnread, data).unread
    await set_unread(ctx.db, ctx.me, data.thread_id, unread)
    return {"unread": unread}


@command(
    "messages.pinThread",
    access="user",
    mutates=True,
    summary="Pin a conversation to the bottom of your pinned section in Chat, for you only. Pinned chats come first in your list in your manual order (reorder with messages.moveThreadPin); everyone else’s order is untouched. Pinning again changes nothing.",
)
async def pin_thread_cmd(ctx: Context, data: inputs.ThreadInput) -> Any:
    return await pin_thread(ctx.db, ctx.me, data.thread_id)


@command(
    "messages.unpinThread",
    access="user",
    mutates=True,
    summary="Unpin a conversation from the top of your Chat list, for you only. Unpinning a chat you never pinned changes nothing.",
)
async def unpin_thread_cmd(ctx: Context, data: inputs.ThreadInput) -> Any:
    return await unpin_thread(ctx.db, ctx.me, data.thread_id)


@command(
    "messages.moveThreadPin",
    access="user",
    mutates=True,
    summary="Move one of your pinned chats directly above another of your pinned chats (beforeThreadId), or to the bottom of your pinned section when null. Both chats must be pinned by you or nothing moves (not_pinned); already there returns moved false. Your order only — everyone else is untouched.",
)
async def move_thread_pin_cmd(ctx: Context, data: inputs.MoveThreadPinInput) -> Any:
    return await move_thread_pin(ctx.db, ctx.me, data.thread_id, adopt(PinMove, data).before_thread_id)


@command(
    "messages.hide",
    access="user",
    mutates=True,
    summary="Swipe left Delete: hide any conversation from your Chat list, for you only — 1:1s, questions and groups, active or past. It comes back when a new message arrives in that thread. Hiding never changes your mute or notification setting for it; each row’s swipeLeft says which action it gets.",
)
async def hide(ctx: Context, data: inputs.ThreadInput) -> Any:
    await hide_thread(ctx.db, ctx.me, data.thread_id)
    return {"hidden": True}


@command(
    "messages.setShowName",
    access="user",
    mutates=True,
    summary="In one group, show your real name and photo to the other families instead of your made-up group name. Off by default.",
)
async def set_show_name_cmd(ctx: Context, data: inputs.SetShowNameInput) -> Any:
    show = adopt(ThreadShowName, data).show
    await set_show_name(ctx.db, ctx.me, data.thread_id, show)
    return {"show": show}


@command(
    "messages.leave",
    access="user",
    mutates=True,
    chat_boundary="web-session-if-sent",
    summary="Leave a group chat. You come back if you book or sign up again.",
)
async def leave(ctx: Context, data: inputs.LeaveInput) -> Any:
    return await leave_group(
        ctx.db, ctx.me, data.thread_id, {"authKind": ctx.auth_kind, "authSessionKey": ctx.auth_session_key, "chatBoundary": data.chat_boundary}
    )


@command(
    "messages.setMode",
    access="user",
    mutates=True,
    chat_boundary="web-session",
    summary="Coach: make a group chat an announcement (only you post; replies go to you privately) or a group chat (everyone talks). The admin of a group of people you know can switch it between everyone talking and only the admin posting.",
)
async def set_mode_cmd(ctx: Context, data: inputs.SetModeInput) -> Any:
    return await set_thread_mode(ctx.db, ctx.me, data.thread_id, adopt(ThreadMode, data).mode)


@command(
    "messages.block",
    access="user",
    mutates=True,
    summary="Block the other person in a 1:1 chat. A coach blocking a family: they can’t message you, book with you, or join your client list, and their waitlist spots, offers, holds, invites and requests with you are cancelled (money taken goes back). Between two players, or a player blocking a coach: neither can message or find the other.",
)
async def block_cmd(ctx: Context, data: inputs.BlockInput) -> Any:
    return await block_thread(ctx.db, ctx.me, data.thread_id)


@command("messages.unblock", access="user", mutates=True, summary="Undo your block from that chat.")
async def unblock_cmd(ctx: Context, data: inputs.BlockInput) -> Any:
    return await unblock_thread(ctx.db, ctx.me, data.thread_id)


@command(
    "messages.report",
    access="user",
    mutates=True,
    summary="Report the other person in a 1:1 chat (either side). With reportV3 on: reason + 1-20 evidence messages, a pending report, and a pairwise block. Off: 6.5 report-only behavior.",
)
async def report(ctx: Context, data: inputs.ReportInput) -> Any:
    made = adopt(PersonReport, data)
    return await report_person(ctx.db, ctx.me, data.thread_id, made.reason, made.evidence_message_ids)


@command(
    "messages.reportGroup",
    access="user",
    mutates=True,
    pumps_delivery=False,
    summary="Report a group chat you are in, with one of three reasons (spam, harassment, other; no free text). Allowed for current members who are not the group’s admin (the coach, an accepted event host or the adult group’s owner), for lesson-group, event, coach-made group and adult-group chats; never for a 1:1. We save one report for you and that group: nobody is blocked and your membership does not change. Reporting the same group again returns alreadyReported true and keeps the first reason. The reply says nothing about the group. Check canReportGroup on messages.read or messages.members before showing the option.",
)
async def report_group(ctx: Context, data: inputs.ReportGroupInput) -> Any:
    return await report_group_conversation(ctx.db, ctx.me, data.thread_id, adopt(GroupReportForm, data).reason)


@command(
    "messages.bookDraft",
    access="provider",
    mutates=False,
    summary="Coach: what to pre-fill when you tap Book in a 1:1 chat (the Lesson form with For). The family’s players, plus the day and time if the chat mentions one (like “Sat 9”), in your time zone.",
)
async def book_draft_cmd(ctx: Context, data: inputs.ThreadInput) -> Any:
    return await book_draft(ctx.db, ctx.me, data.thread_id)


@command(
    "messages.contacts",
    access="user",
    mutates=False,
    summary="People you can start a chat with from the pencil: your coaches, for coaches each family on your client list (also used to pick someone for a lesson or a new group), and your other connections (others). Student entries carry junior: true when the whole family is juniors — those can still start a chat, but they must be left out of contact-share pickers (sharing a junior is refused).",
)
async def contacts(ctx: Context, _data: NoInput) -> Any:
    return await list_contacts(ctx.db, ctx.me)
