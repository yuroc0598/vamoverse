from typing import Any

from app.commands.adopt import adopt
from app.commands.registry import Context, NoInput, command
from app.core.errors import AppError, fail
from app.domains.students import inputs
from app.domains.students.schemas import ClientChanges, NewClientInvites, SendInvites, TextInvites
from app.domains.students.service import client_list, groups, importing, invite_targets, invites, my_coaches, people, text_invites
from app.domains.students.service import students as student_service
from app.domains.students.service.student_page import get_student


@command(
    "people.get",
    access="provider",
    mutates=False,
    summary="A person\u2019s page, opened from a chat or a group\u2019s member list: their family\u2019s kids, rating, coming up, history (came / didn\u2019t come), paid or not, your private notes, and the targets for Message, Book and Invite to.",
)
async def get_person(ctx: Context, data: inputs.PlayerId) -> Any:
    return await people.person_page(ctx.db, ctx.me, data.player_id)


@command(
    "invites.page",
    access="provider",
    mutates=False,
    summary="Your invite page: the link and QR that add someone to your client list, and the people you invited who haven\u2019t joined yet.",
)
async def get_invite_page(ctx: Context, data: NoInput) -> Any:
    return await people.invite_page(ctx.db, ctx.provider_id)


@command(
    "clients.remove",
    access="provider",
    mutates=True,
    summary="Remove someone from your client list: they no longer show in your chats and groups and can\u2019t message you, except about lessons already booked. They come back if they book again.",
)
async def remove_client(ctx: Context, data: inputs.PlayerId) -> Any:
    await student_service.remove_client(ctx.db, ctx.provider_id, data.player_id)
    return {"removed": True}


@command(
    "groups.create",
    access="provider",
    mutates=True,
    summary="Make a group of people you coach, like \u201cSaturday drills\u201d. Returns the group and its chat.",
)
async def create_group(ctx: Context, data: inputs.GroupCreate) -> Any:
    return await people.create_group(ctx.db, ctx.provider_id, data.name, data.player_ids)


@command("groups.rename", access="provider", mutates=True, summary="Rename a group you made.")
async def rename_group(ctx: Context, data: inputs.GroupRename) -> Any:
    await groups.rename_group(ctx.db, ctx.provider_id, data.group_id, data.name)
    return {"renamed": True}


@command(
    "groups.delete",
    access="provider",
    mutates=True,
    summary="Delete a group you made, and its chat. Everyone in it stays on your client list.",
)
async def delete_group(ctx: Context, data: inputs.GroupId) -> Any:
    await groups.delete_group(ctx.db, ctx.provider_id, data.group_id)
    return {"deleted": True}


@command("groups.add", access="provider", mutates=True, summary="Add people to a group you made.")
async def add_group_members(ctx: Context, data: inputs.GroupMembers) -> Any:
    await groups.add_to_group(ctx.db, ctx.provider_id, data.group_id, data.player_ids)
    return {"added": True}


@command("groups.remove", access="provider", mutates=True, summary="Take people out of a group you made. They stay on your client list.")
async def remove_group_members(ctx: Context, data: inputs.GroupMembers) -> Any:
    await groups.remove_from_group(ctx.db, ctx.provider_id, data.group_id, data.player_ids)
    return {"removed": True}


@command(
    "invites.send",
    access="provider",
    mutates=True,
    summary="Invite people you coach to a camp (eventId) or lesson group (offeringId). Each family gets one notification and text with a sign-up link, their kids already picked. Says who was skipped and why.",
)
async def send_invites(ctx: Context, data: inputs.InviteSend) -> Any:
    return await invites.send_invites(ctx.db, ctx.provider_id, adopt(SendInvites, data))


@command(
    "invites.targets",
    access="provider",
    mutates=False,
    summary="What you can invite one of your clients (or their child) to: a private time, your lesson groups with a free seat, and your open camps and tournaments. Only choices that person is eligible for are listed; a camp or group invite sends the sign-up link.",
)
async def get_invite_targets(ctx: Context, data: inputs.InviteTargetsInput) -> Any:
    return await invite_targets.invite_targets(ctx.db, {"providerId": ctx.provider_id, "userId": ctx.user_id}, data.player_id)


@command(
    "clients.list",
    access="provider",
    mutates=False,
    summary="Your client list: contact and their @username, upcoming bookings, last session, and anything owed. includeArchived adds past ones (archived, or a kid their parent removed). booked keeps only people with at least one lesson booking or camp sign-up with you, current or past (the Me row: booked plus includeArchived). Optional search by name or @username.",
)
async def list_clients(ctx: Context, data: inputs.ClientsList) -> Any:
    return await client_list.list_clients(ctx.db, ctx.provider_id, search=data.search, include_archived=data.include_archived, booked=data.booked)


@command(
    "clients.get",
    access="provider",
    mutates=False,
    summary="One person\u2019s page: their upcoming lessons and camps, anything not paid, and who to message.",
)
async def get_client(ctx: Context, data: inputs.PlayerId) -> Any:
    return await get_student(ctx.db, ctx.provider_id, data.player_id)


@command(
    "invites.text",
    access="provider",
    mutates=True,
    assistant=False,
    summary="Invite page: text a plain join invite (your invite link) to up to 10 phone numbers, each with an optional name (without one, the text has no greeting name and Not joined yet shows the number). Each number shows under Not joined yet; joining with that number connects you. You can send 10 invite texts a day; texted counts the numbers that fit in that, and the message says when some have to wait for tomorrow. Nothing else changes the answer: a number with an account (they get an app notice instead of a text), one that has blocked you (nothing is sent), or one held back by the per-number limits (3 a day from all coaches, one per coach every 30 days) all count as texted.",
)
async def send_text_invites(ctx: Context, data: inputs.TextInvitesInput) -> Any:
    try:
        return await text_invites.text_invites(ctx.db, {"providerId": ctx.provider_id, "userId": ctx.user_id}, adopt(TextInvites, data))
    except AppError as error:
        if error.code == "invalid_input" and error.reason == "invalid_phone":
            raise fail.bad_request(error.message, error.details) from error
        raise


@command(
    "clients.import",
    access="provider",
    mutates=True,
    summary="Save people you want to invite (name plus email or phone), as rows or as pasted text with one person per line. You send the invite from your own phone or email; they join your client list from your invite link.",
)
async def import_clients(ctx: Context, data: inputs.ClientsImport) -> Any:
    return await importing.add_client_invites(ctx.db, ctx.provider_id, adopt(NewClientInvites, data))


@command(
    "clients.preview",
    access="provider",
    mutates=False,
    summary="Preview pasted contacts (one person per line) before saving them as invites: who is ready to add and which lines need an email or phone.",
)
async def preview_clients(ctx: Context, data: inputs.ClientsPreview) -> Any:
    return importing.preview_invite_text(data.text)


@command(
    "clients.invites",
    access="provider",
    mutates=False,
    summary="People you\u2019ve invited who haven\u2019t joined your client list yet, with the invite text to send them.",
)
async def list_client_invites(ctx: Context, data: NoInput) -> Any:
    return await importing.list_invites(ctx.db, ctx.provider_id)


@command("clients.removeInvite", access="provider", mutates=True, summary="Remove a pending invite.")
async def remove_client_invite(ctx: Context, data: inputs.ClientsInviteId) -> Any:
    await importing.remove_invite(ctx.db, ctx.provider_id, data.invite_id)
    return {"removed": True}


@command(
    "clients.update",
    access="provider",
    mutates=True,
    summary="Add private notes about someone on your client list, or archive/restore them.",
)
async def update_client(ctx: Context, data: inputs.ClientUpdateInput) -> Any:
    given: dict[str, Any] = {"note": data.notes} if data.given("notes") else {}
    if data.status is not None:
        given["status"] = data.status
    await student_service.update_client(ctx.db, ctx.provider_id, data.player_id, ClientChanges.model_construct(_fields_set=set(given), **given))
    return {"updated": True}


@command(
    "clients.join",
    access="user",
    mutates=True,
    assistant=False,
    summary="Join a coach\u2019s client list from their invite link or QR (code), yourself or a junior you manage. Someone the coach removed comes back only by booking. Lessons the coach set up for your verified phone number arrive as invites in your To do (invitedLessons says how many).",
)
async def join_clients(ctx: Context, data: inputs.ClientsJoin) -> Any:
    return await my_coaches.join_coach(ctx.me, data.code, data.player_id)


@command("clients.leave", access="user", mutates=True, summary="Leave a coach\u2019s client list.")
async def leave_clients(ctx: Context, data: inputs.ClientsLeave) -> Any:
    await student_service.leave_crew(ctx.db, ctx.me, data.provider_id)
    return {"left": True}


@command(
    "coaches.mine",
    access="user",
    mutates=False,
    summary="The coaches and hitters you (or your juniors) train with.",
)
async def list_my_coaches(ctx: Context, data: NoInput) -> Any:
    return await student_service.list_my_coaches(ctx.db, ctx.me)
