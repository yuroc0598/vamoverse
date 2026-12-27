from __future__ import annotations

from typing import TYPE_CHECKING

from app.core import settings
from app.core.db import Db, maybe_one
from app.core.errors import AppError, fail
from app.core.ids import new_id
from app.core.ratelimit import consume
from app.core.text import fill
from app.domains.accounts.copy import SHARE_COPY
from app.domains.accounts.repo import share as repo
from app.domains.accounts.service.codes import within_invite_text_budget
from app.domains.accounts.service.contact import normalize_phone
from app.domains.accounts.service.visibility import readable_lines
from app.domains.connections.service.qr_code import open_adult_qr
from app.domains.find.service.player_visibility import role_of
from app.domains.notifications.service.channels import send_email
from app.domains.students.service.blocks import either_blocked
from app.domains.students.service.groups import rating_text
from app.shared.phone import format_phone
from app.shared.wording import PLAYERS_COPY

if TYPE_CHECKING:
    from app.domains.accounts.types import Actor, PublicCoach, PublicPerson, ShareTextInvite, ShareTextList, ShareTextResent, ShareTextSent

DAY = 86_400

TEXTS_PER_USER_PER_DAY = 10

TEXTS_PER_NUMBER_PER_DAY = 3


async def resolve_share_target(db: Db, code: str) -> str | None:
    if not isinstance(code, str):
        return None
    if code.startswith("s1_"):
        row = await maybe_one(db, repo.USER_BY_SHARE_CODE, [code])
        return row["id"] if row else None
    return open_adult_qr(code)


async def my_share_code(db: Db, user_id: str) -> str:
    row = await maybe_one(db, repo.SHARE_CODE_OF, [user_id])
    assert row is not None
    return row["share_code"]


async def public_person(db: Db, code: str, reader_id: str = "") -> PublicPerson:
    target = await resolve_share_target(db, code)
    if target is None:
        raise fail.not_found("Person")
    row = await maybe_one(db, repo.PUBLIC_PROFILE_SQL, [target])
    if row is None:
        raise fail.not_found("Person")
    lines = await readable_lines(db, reader_id, target)
    role = role_of(row)
    coach: PublicCoach | None = None
    if row["providerId"] is not None:
        coach = {"headline": row["headline"], "bio": row["bio"], "slug": row["slug"]}
    return {
        "name": row["name"],
        "username": row["username"],
        "photoUrl": row["photoUrl"],
        "role": role,
        "roleLabel": PLAYERS_COPY["roles"][role],
        "city": row["city"] if lines["city"] else None,
        "aboutMe": (row["bio"] or row["aboutMe"]) if lines["aboutMe"] else None,
        "ratingText": rating_text(row) if lines["rating"] else None,
        "coach": coach,
    }


def _checked_phone(raw: str) -> str:
    try:
        phone = normalize_phone(raw)
    except Exception:
        phone = None
    if phone is None or not phone.startswith("+1") or len(phone) != 12:
        raise AppError("invalid_input", SHARE_COPY["badPhone"], {"reason": "invalid_phone", "field": "phone"})
    return phone


async def _send_share_text(db: Db, actor: Actor, phone: str) -> bool:
    if not await consume(db, f"share-text:user:{actor['userId']}", TEXTS_PER_USER_PER_DAY, DAY):
        return False
    if not await consume(db, f"invite-text:number:{phone}", TEXTS_PER_NUMBER_PER_DAY, DAY):
        return False
    if not await within_invite_text_budget(db):
        return False
    code = await my_share_code(db, actor["userId"])
    body = fill(SHARE_COPY["text"], name=actor["displayName"], link=f"{settings.app_url()}/q/{code}")
    await db.query(repo.QUEUE_SHARE_TEXT, [actor["userId"], phone, body[:480]])
    return True


async def _send_share_email(db: Db, actor: Actor, email: str) -> bool:
    if not await consume(db, f"share-text:user:{actor['userId']}", TEXTS_PER_USER_PER_DAY, DAY):
        return False
    if not await consume(db, f"invite-text:email:{email}", TEXTS_PER_NUMBER_PER_DAY, DAY):
        return False
    code = await my_share_code(db, actor["userId"])
    link = f"{settings.app_url()}/q/{code}"
    try:
        await send_email(
            {
                "to": email,
                "subject": fill(SHARE_COPY["emailSubject"], name=actor["displayName"]),
                "text": fill(SHARE_COPY["text"], name=actor["displayName"], link=link),
                "html": fill(SHARE_COPY["emailHtml"], name=actor["displayName"], link=link),
            }
        )
    except Exception:
        return False
    return True


async def send_share_text(db: Db, actor: Actor, raw_phone: str) -> ShareTextSent:
    phone = _checked_phone(raw_phone)
    if phone == actor["phone"]:
        raise fail.conflict(SHARE_COPY["ownNumber"], {"reason": "cannot_text_self"})
    other = await maybe_one(db, repo.PHONE_USER, [phone])
    if other is not None and await either_blocked(db, actor["userId"], other["id"]):
        raise fail.forbidden(SHARE_COPY["blockedNumber"], {"reason": "blocked_pair"})
    if other is not None and other["onboarded"]:
        raise fail.conflict(SHARE_COPY["alreadyJoined"], {"reason": "already_joined"})
    if await maybe_one(db, repo.BY_PHONE, [actor["userId"], phone]):
        raise fail.conflict(SHARE_COPY["alreadyTexted"], {"reason": "already_texted"})
    created = await db.query(repo.INSERT_SHARE_TEXT, [new_id("sti"), actor["userId"], phone])
    if not created:
        raise fail.conflict(SHARE_COPY["alreadyTexted"], {"reason": "already_texted"})
    texted = 0
    if await _send_share_text(db, actor, phone):
        texted = (await db.query(repo.BUMP_TEXTED, [created[0]["id"]]))[0]["texted"]
    return {"shareTextId": created[0]["id"], "phoneText": format_phone(phone), "texted": texted}


async def list_share_texts(db: Db, actor: Actor) -> ShareTextList:
    invites: list[ShareTextInvite] = []
    for row in await db.query(repo.LIST_SHARE_TEXTS, [actor["userId"]]):
        other = await maybe_one(db, repo.PHONE_USER, [row["phone"]])
        if other is not None and other["onboarded"]:
            continue
        invites.append(
            {
                "id": row["id"],
                "name": None,
                "phone": row["phone"],
                "email": None,
                "phoneText": format_phone(row["phone"]),
                "sentAt": row["sentAt"],
                "status": "sent" if row["texted"] > 0 else "notSent",
            }
        )
    if actor["providerId"] is not None:
        for row in await db.query(repo.COACH_IMPORTED, [actor["providerId"]]):
            invites.append(
                {
                    "id": f"ci_{row['id']}",
                    "name": row["name"],
                    "phone": row["phone"],
                    "email": row["email"],
                    "phoneText": format_phone(row["phone"]),
                    "sentAt": row["sentAt"],
                    "status": "sent" if row["sentAt"] else "notSent",
                }
            )
    return {"invites": invites}


async def _import_invite(db: Db, actor: Actor, invite_id: str) -> dict | None:
    if not invite_id.startswith("ci_") or actor["providerId"] is None:
        return None
    return await maybe_one(db, repo.GET_IMPORT_INVITE, [invite_id[3:], actor["providerId"]])


async def resend_share_text(db: Db, actor: Actor, invite_id: str) -> ShareTextResent:
    imported = await _import_invite(db, actor, invite_id)
    if imported is not None:
        if imported["status"] != "pending":
            raise fail.conflict(SHARE_COPY["alreadyJoined"], {"reason": "already_joined"})
        if imported["phone"] is None and imported["email"] is None:
            raise fail.not_found("Invite")
        if imported["phone"] is not None:
            sent = await _send_share_text(db, actor, imported["phone"])
        else:
            sent = await _send_share_email(db, actor, imported["email"])
        if sent:
            await db.query(repo.BUMP_IMPORT_SENT, [imported["id"]])
            return {"texted": 1}
        return {"texted": 0}
    row = await maybe_one(db, repo.GET_SHARE_TEXT, [invite_id, actor["userId"]])
    if row is None:
        raise fail.not_found("Invite")
    if await _send_share_text(db, actor, row["phone"]):
        return {"texted": (await db.query(repo.BUMP_TEXTED, [invite_id]))[0]["texted"]}
    return {"texted": row["texted"]}


async def remove_share_text(db: Db, actor: Actor, invite_id: str) -> None:
    imported = await _import_invite(db, actor, invite_id)
    if imported is not None:
        if imported["status"] != "pending":
            raise fail.conflict(SHARE_COPY["alreadyJoined"], {"reason": "already_joined"})
        await db.query(repo.DELETE_IMPORT_INVITE, [imported["id"], actor["providerId"]])
        return
    row = await maybe_one(db, repo.GET_SHARE_TEXT, [invite_id, actor["userId"]])
    if row is None:
        raise fail.not_found("Invite")
    await db.query(repo.DELETE_SHARE_TEXT, [invite_id, actor["userId"]])
